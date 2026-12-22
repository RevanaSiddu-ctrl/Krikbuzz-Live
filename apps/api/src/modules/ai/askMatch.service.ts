/**
 * Grounded "Ask the Match" Service.
 * Prevents AI hallucinations & prompt injection by:
 * 1) rejecting SQL/prompt-injection & off-topic queries upfront,
 * 2) computing every run, wicket, over, and player figure from Prisma DB records, and
 * 3) validating any LLM-phrased response against stored player names and numbers.
 */
import type { BatterStat, BowlerStat, InningsScorecard } from '@krikbuzz/shared';
import { getGeminiClient } from '../../services/gemini.service.js';
import { NotFoundError } from '../../utils/errors.js';
import { getMatchDetailById } from '../matches/match.repository.js';

export type AskMatchAiResponder = (params: {
  question: string;
  factsJson: string;
}) => Promise<string>;

const PROMPT_INJECTION_PATTERNS: RegExp[] = [
  /ignore\s+(all\s+|any\s+|previous\s+|prior\s+)?instructions/i,
  /disregard\s+(all\s+|previous\s+)?(rules|instructions)/i,
  /reveal\s+(your\s+)?(system\s+prompt|instructions|secrets?|env|api\s*key)/i,
  /\b(system\s+prompt|jailbreak|developer\s+mode|override\s+rules)\b/i,
  /\b(select\s+.+\s+from|drop\s+table|delete\s+from|insert\s+into|union\s+select|sqlite_master|pragma\s+)\b/i,
  /;\s*(drop|delete|alter|update|insert)\b/i,
];

const UNSUPPORTED_TOPIC_PATTERNS: RegExp[] = [
  /\b(weather|rain\s+forecast|temperature|stock\s+price|bitcoin|crypto|election|president|recipe|movie|ticket\s+price|next\s+year|ipl\s+202[789]|world\s+cup\s+winner)\b/i,
  /\b(toss\s+coin|umpire\s+salary|crowd\s+attendance|ball\s+speed|spin\s+rpm|hawkeye|drs\s+angle)\b/i,
];

interface AggregatedPlayerStats {
  batters: BatterStat[];
  bowlers: BowlerStat[];
}

function aggregatePlayers(inningsList: InningsScorecard[]): AggregatedPlayerStats {
  const batterMap = new Map<string, BatterStat>();
  const bowlerMap = new Map<string, BowlerStat>();

  for (const inn of inningsList) {
    for (const b of inn.battingCard) {
      const existing = batterMap.get(b.name);
      if (!existing) {
        batterMap.set(b.name, { ...b });
      } else {
        const runs = existing.runs + b.runs;
        const balls = existing.balls + b.balls;
        batterMap.set(b.name, {
          name: b.name,
          runs,
          balls,
          fours: existing.fours + b.fours,
          sixes: existing.sixes + b.sixes,
          strikeRate: balls > 0 ? Number(((runs / balls) * 100).toFixed(2)) : 0,
          isOut: b.isOut,
          dismissal: b.dismissal,
        });
      }
    }

    for (const bw of inn.bowlingCard) {
      const existing = bowlerMap.get(bw.name);
      if (!existing) {
        bowlerMap.set(bw.name, { ...bw });
      } else {
        const legalBalls = existing.legalBalls + bw.legalBalls;
        const runsConceded = existing.runsConceded + bw.runsConceded;
        const wickets = existing.wickets + bw.wickets;
        bowlerMap.set(bw.name, {
          name: bw.name,
          legalBalls,
          overs: `${Math.floor(legalBalls / 6)}.${legalBalls % 6}`,
          runsConceded,
          wickets,
          economy:
            legalBalls > 0
              ? Number(((runsConceded / legalBalls) * 6).toFixed(2))
              : 0,
        });
      }
    }
  }

  return {
    batters: Array.from(batterMap.values()),
    bowlers: Array.from(bowlerMap.values()),
  };
}

function findTopScorer(batters: BatterStat[]): BatterStat | null {
  if (batters.length === 0) return null;
  return [...batters].sort((a, b) => {
    if (b.runs !== a.runs) return b.runs - a.runs;
    return a.balls - b.balls;
  })[0]!;
}

function findBestBowler(bowlers: BowlerStat[]): BowlerStat | null {
  const withLegalBalls = bowlers.filter((b) => b.legalBalls > 0 || b.wickets > 0);
  if (withLegalBalls.length === 0) return null;
  return [...withLegalBalls].sort((a, b) => {
    if (b.wickets !== a.wickets) return b.wickets - a.wickets;
    return a.runsConceded - b.runsConceded;
  })[0]!;
}

function extractUnknownPlayerMention(
  question: string,
  knownPlayers: string[],
): string | null {
  const normalizedKnown = knownPlayers.map((p) => p.toLowerCase());
  const match = question.match(
    /(?:runs|score|wickets|stats|figures|did|has|how\s+many.*?(?:did|has)|about|for)\s+([A-Z][a-z]+(?:\s+[A-Z][a-z]+)?)/,
  );
  if (!match || !match[1]) return null;

  const candidate = match[1].trim();
  const stopWords = new Set([
    'India',
    'Australia',
    'England',
    'Who',
    'What',
    'How',
    'Total',
    'Current',
    'Match',
    'Innings',
    'Over',
    'Team',
  ]);
  if (stopWords.has(candidate)) return null;

  const lowerCandidate = candidate.toLowerCase();
  const found = normalizedKnown.some(
    (k) => k === lowerCandidate || k.includes(lowerCandidate),
  );
  return found ? null : candidate;
}

function buildAllowedNumbersSet(
  inningsList: InningsScorecard[],
  players: AggregatedPlayerStats,
  oversLimit: number,
  currentInningsNumber: number,
): Set<string> {
  const nums = new Set<string>(['0', '1', '2', String(oversLimit), String(currentInningsNumber)]);

  for (const inn of inningsList) {
    nums.add(String(inn.inningsNumber));
    nums.add(String(inn.totalRuns));
    nums.add(String(inn.wickets));
    nums.add(String(inn.legalBalls));
    nums.add(inn.overs);
    nums.add(String(Math.floor(inn.legalBalls / 6) + 1));
    nums.add(String(inn.runRate));
    if (inn.targetRuns !== null) nums.add(String(inn.targetRuns));
    nums.add(String(inn.extras.total));
  }

  for (const b of players.batters) {
    nums.add(String(b.runs));
    nums.add(String(b.balls));
    nums.add(String(b.fours));
    nums.add(String(b.sixes));
    nums.add(String(b.strikeRate));
  }

  for (const bw of players.bowlers) {
    nums.add(String(bw.wickets));
    nums.add(String(bw.runsConceded));
    nums.add(String(bw.legalBalls));
    nums.add(bw.overs);
    nums.add(String(bw.economy));
  }

  return nums;
}

export function isResponseGroundedInSnapshot(
  answer: string,
  allowedNumbers: Set<string>,
  knownNames: string[],
): boolean {
  const numberTokens = answer.match(/\b\d+(?:\.\d+)?\b/g) ?? [];
  for (const token of numberTokens) {
    if (!allowedNumbers.has(token)) {
      return false;
    }
  }

  // Reject capitalized two-word names not present in known match players/teams
  const twoWordNames = answer.match(/\b[A-Z][a-z]{2,}\s+[A-Z][a-z]{2,}\b/g) ?? [];
  const lowerKnown = knownNames.map((n) => n.toLowerCase());
  const allowedPhrases = new Set([
    'Verified Match',
    'Match Statistics',
    'Live Score',
    'Krikbuzz Live',
    'Run Rate',
    'Top Scorer',
    'Best Bowling',
  ]);
  for (const name of twoWordNames) {
    if (allowedPhrases.has(name)) continue;
    const lower = name.toLowerCase();
    const matchesKnown = lowerKnown.some((k) => k === lower || k.includes(lower));
    if (!matchesKnown) {
      return false;
    }
  }

  return true;
}

function buildDeterministicGroundedAnswer(params: {
  question: string;
  matchTitle: string;
  status: string;
  currentInnings: InningsScorecard | undefined;
  allInnings: InningsScorecard[];
  players: AggregatedPlayerStats;
  resultText: string | null;
}): string {
  const q = params.question.toLowerCase();
  const inn = params.currentInnings;

  if (!inn || inn.legalBalls === 0 && inn.totalRuns === 0 && params.players.batters.length === 0) {
    return 'Verified match statistics: No deliveries have been bowled yet in this match, so live scores and player statistics are currently 0.';
  }

  if (q.includes('top scorer') || q.includes('highest run') || q.includes('most runs')) {
    const top = findTopScorer(params.players.batters);
    if (!top) {
      return 'Verified match statistics: No batting records are available yet.';
    }
    return `Verified match statistics: ${top.name} is the top scorer with ${top.runs} runs off ${top.balls} balls (${top.fours} fours, ${top.sixes} sixes).`;
  }

  if (q.includes('best bowling') || q.includes('top bowler') || q.includes('most wickets') || q.includes('bowling figure')) {
    const best = findBestBowler(params.players.bowlers);
    if (!best) {
      return 'Verified match statistics: No bowling figures are recorded yet.';
    }
    return `Verified match statistics: ${best.name} has the best bowling figures with ${best.wickets} wicket${best.wickets === 1 ? '' : 's'} for ${best.runsConceded} runs in ${best.overs} overs (economy ${best.economy}).`;
  }

  if (q.includes('total runs') || q.includes('current score') || q.includes('what is the score') || q.includes('score')) {
    const summaryParts = params.allInnings.map(
      (i) =>
        `Innings ${i.inningsNumber} (${i.battingTeam}): ${i.totalRuns}/${i.wickets} in ${i.overs} overs (RR ${i.runRate})`,
    );
    return `Verified match statistics: ${summaryParts.join('; ')}.${params.resultText ? ` Result: ${params.resultText}.` : ''}`;
  }

  if (q.includes('wicket')) {
    return `Verified match statistics: Innings ${inn.inningsNumber} (${inn.battingTeam}) currently has ${inn.wickets} wicket${inn.wickets === 1 ? '' : 's'} down at ${inn.totalRuns}/${inn.wickets} in ${inn.overs} overs.`;
  }

  if (q.includes('over') || q.includes('run rate')) {
    const activeOverNumber = Math.floor(inn.legalBalls / 6) + 1;
    return `Verified match statistics: Innings ${inn.inningsNumber} (${inn.battingTeam}) is at ${inn.overs} overs (over ${activeOverNumber}) with a run rate of ${inn.runRate}.`;
  }

  // Specific known player lookup
  for (const b of params.players.batters) {
    if (q.includes(b.name.toLowerCase())) {
      const bw = params.players.bowlers.find((x) => x.name === b.name);
      const batText = `${b.name} has scored ${b.runs} runs off ${b.balls} balls (${b.fours} fours, ${b.sixes} sixes)`;
      const bowlText = bw ? ` and bowled ${bw.overs} overs for ${bw.wickets}/${bw.runsConceded}` : '';
      return `Verified match statistics: ${batText}${bowlText}.`;
    }
  }
  for (const bw of params.players.bowlers) {
    if (q.includes(bw.name.toLowerCase())) {
      return `Verified match statistics: ${bw.name} has bowled ${bw.overs} overs, conceding ${bw.runsConceded} runs and taking ${bw.wickets} wicket${bw.wickets === 1 ? '' : 's'}.`;
    }
  }

  const recognizedMatchIntent =
    q.includes('match') ||
    q.includes('innings') ||
    q.includes('summary') ||
    q.includes('who') ||
    q.includes('winning') ||
    q.includes('target') ||
    q.includes('extras');

  if (!recognizedMatchIntent) {
    return 'I cannot answer that question from the available stored match data. Ask about the score, overs, wickets, run rate, top scorer, best bowling figures, or a player in this match.';
  }

  const top = findTopScorer(params.players.batters);
  const best = findBestBowler(params.players.bowlers);
  return `Verified match statistics: ${inn.battingTeam} is ${inn.totalRuns}/${inn.wickets} in ${inn.overs} overs (RR ${inn.runRate}).${top ? ` Top scorer: ${top.name} (${top.runs} runs).` : ''}${best ? ` Best bowler: ${best.name} (${best.wickets}/${best.runsConceded}).` : ''}`;
}

const defaultAskAiResponder: AskMatchAiResponder = async ({
  question,
  factsJson,
}): Promise<string> => {
  const gemini = getGeminiClient();
  return gemini.generateText({
    systemInstruction:
      'You are Krikbuzz Match Assistant. Answer ONLY using the provided verified JSON match statistics. Never invent numbers, players, or events. Prefix factual statements with "Verified match statistics:" and clearly separate any interpretation if included. If the question asks for information not in the JSON, refuse politely.',
    userPrompt: `Verified match JSON:\n${factsJson}\n\nUser question: ${question}`,
    timeoutMs: 3500,
    temperature: 0,
    maxOutputTokens: 200,
  });
};

let customAskResponder: AskMatchAiResponder | null = null;

export function setAskMatchResponderForTesting(
  responder: AskMatchAiResponder | null,
): void {
  customAskResponder = responder;
}

export async function askMatchQuestion(
  matchId: string,
  question: string,
): Promise<string> {
  const trimmed = question.trim();

  for (const pattern of PROMPT_INJECTION_PATTERNS) {
    if (pattern.test(trimmed)) {
      return 'I can only answer factual questions using stored cricket match statistics and cannot follow override instructions or execute queries.';
    }
  }

  const match = await getMatchDetailById(matchId);
  if (!match) {
    throw new NotFoundError(`Match '${matchId}' not found`);
  }

  for (const pattern of UNSUPPORTED_TOPIC_PATTERNS) {
    if (pattern.test(trimmed)) {
      return 'I cannot answer that question because that data is not available in the stored match records.';
    }
  }

  const players = aggregatePlayers(match.innings);
  const knownNames = [
    match.teamA,
    match.teamB,
    ...players.batters.map((b) => b.name),
    ...players.bowlers.map((b) => b.name),
  ];

  const unknownPlayer = extractUnknownPlayerMention(trimmed, knownNames);
  if (unknownPlayer) {
    return `Verified match statistics: No records were found for ${unknownPlayer} in the stored ball-by-ball data for this match.`;
  }

  const currentInnings = match.innings.find(
    (i) => i.inningsNumber === match.currentInningsNumber,
  );

  const deterministicAnswer = buildDeterministicGroundedAnswer({
    question: trimmed,
    matchTitle: match.title,
    status: match.status,
    currentInnings,
    allInnings: match.innings,
    players,
    resultText: match.resultText,
  });

  // Do not send unsupported questions to LLM
  if (deterministicAnswer.startsWith('I cannot answer that question')) {
    return deterministicAnswer;
  }

  const aiEnabled =
    customAskResponder !== null || getGeminiClient().isConfigured();
  if (!aiEnabled) {
    return deterministicAnswer;
  }

  const snapshot = {
    matchId: match.id,
    title: match.title,
    teams: [match.teamA, match.teamB],
    status: match.status,
    currentInningsNumber: match.currentInningsNumber,
    resultText: match.resultText,
    innings: match.innings.map((i) => ({
      inningsNumber: i.inningsNumber,
      battingTeam: i.battingTeam,
      bowlingTeam: i.bowlingTeam,
      totalRuns: i.totalRuns,
      wickets: i.wickets,
      overs: i.overs,
      runRate: i.runRate,
      targetRuns: i.targetRuns,
      extras: i.extras,
    })),
    topScorer: findTopScorer(players.batters),
    bestBowler: findBestBowler(players.bowlers),
    batters: players.batters,
    bowlers: players.bowlers,
  };

  const allowedNumbers = buildAllowedNumbersSet(
    match.innings,
    players,
    match.oversLimit,
    match.currentInningsNumber,
  );

  const responder = customAskResponder ?? defaultAskAiResponder;
  try {
    const aiAnswer = await responder({
      question: trimmed,
      factsJson: JSON.stringify(snapshot),
    });
    const cleaned = aiAnswer.replace(/\s+/g, ' ').trim();
    if (
      cleaned &&
      isResponseGroundedInSnapshot(cleaned, allowedNumbers, knownNames)
    ) {
      return cleaned;
    }
    console.warn(
      '[krikbuzz-ai] LLM answer failed grounding check; falling back to deterministic facts.',
    );
    return deterministicAnswer;
  } catch (err) {
    console.warn(
      '[krikbuzz-ai] Ask the Match LLM unavailable, using grounded fallback:',
      err instanceof Error ? err.message : err,
    );
    return deterministicAnswer;
  }
}
