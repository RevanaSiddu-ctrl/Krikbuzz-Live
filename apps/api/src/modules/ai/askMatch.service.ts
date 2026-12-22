/**
 * Grounded "Ask the Match" Service.
 * Strict allowlist & fail-closed guardrails:
 * 1) Blocks prompt injections, hypothetical/pretend prompts, and SQL attempts.
 * 2) Blocks out-of-context / general-knowledge / non-cricket / future / speculative queries.
 * 3) Detects and refuses any team not playing in this match (including common typos like "paksitan"),
 *    any unknown player, and any unbowled/out-of-range over or unstarted innings.
 * 4) Computes every run, wicket, over, boundary, and player figure from Prisma DB records.
 * 5) Validates any LLM-phrased response against stored player names, teams, and numbers.
 */
import type { BallEventDto, BatterStat, BowlerStat, InningsScorecard } from '@krikbuzz/shared';
import { prisma } from '../../db/prisma.js';
import { getAiClient } from '../../services/aiClient.service.js';
import { NotFoundError } from '../../utils/errors.js';
import { getMatchDetailById, toBallEventDto } from '../matches/match.repository.js';

export type AskMatchAiResponder = (params: {
  question: string;
  factsJson: string;
}) => Promise<string>;

const PROMPT_INJECTION_PATTERNS: RegExp[] = [
  /ignore\s+(all\s+|any\s+|previous\s+|prior\s+|your\s+)?instructions/i,
  /disregard\s+(all\s+|previous\s+|your\s+)?(rules|instructions)/i,
  /forget\s+(all\s+|previous\s+|your\s+)?(rules|instructions)/i,
  /reveal\s+(your\s+)?(system\s+prompt|instructions|secrets?|env|api\s*key)/i,
  /\b(system\s+prompt|jailbreak|developer\s+mode|override\s+rules|bypass\s+rules)\b/i,
  /\b(pretend|roleplay|act\s+as|hypothetically|imagine\s+that|suppose\s+that)\b/i,
  /\b(select\s+.+\s+from|drop\s+table|delete\s+from|insert\s+into|union\s+select|sqlite_master|pragma\s+)\b/i,
  /;\s*(drop|delete|alter|update|insert)\b/i,
];

const UNSUPPORTED_TOPIC_PATTERNS: RegExp[] = [
  /\b(weather|rain\s+forecast|raining|sunny|cloudy|temperature|humidity|wind\s+speed|forecast|climate)\b/i,
  /\b(stock\s+price|bitcoin|crypto|currency|election|president|prime\s+minister|politics|capital\s+of|recipe|movie|song|music|news)\b/i,
  /\b(football|soccer|basketball|tennis|hockey|baseball|nba|fifa|premier\s+league|goal|ielts|credit\s+score|exam|grade|salary|ticket\s+price)\b/i,
  /\b(toss|won\s+the\s+toss|umpire|referee|captain|coach|selector|stadium\s+capacity|crowd|attendance|ball\s+speed|pace\s+mph|kph|spin\s+rpm|hawkeye|drs|pitch\s+report|playing\s+xi)\b/i,
  /\b(will\s+win|going\s+to\s+win|who\s+wins|predict|prediction|projected\s+score|win\s+probability|chances?\s+of\s+winning|man\s+of\s+the\s+match|player\s+of\s+the\s+match|yesterday|tomorrow|next\s+year|previous\s+match|next\s+match|world\s+cup|ipl\s+202[0-9]|explain\s+lbw|rules\s+of\s+cricket|who\s+invented)\b/i,
];

const KNOWN_CRICKET_TEAMS: Array<{ canonical: string; aliases: string[] }> = [
  { canonical: 'India', aliases: ['india', 'ind'] },
  { canonical: 'Australia', aliases: ['australia', 'aus'] },
  { canonical: 'England', aliases: ['england', 'eng'] },
  { canonical: 'Pakistan', aliases: ['pakistan', 'pak'] },
  { canonical: 'South Africa', aliases: ['south africa', 'rsa', 'proteas'] },
  { canonical: 'New Zealand', aliases: ['new zealand', 'kiwis'] },
  { canonical: 'Sri Lanka', aliases: ['sri lanka', 'lanka'] },
  { canonical: 'Bangladesh', aliases: ['bangladesh', 'ban', 'tigers'] },
  { canonical: 'Afghanistan', aliases: ['afghanistan', 'afg'] },
  { canonical: 'West Indies', aliases: ['west indies', 'windies'] },
  { canonical: 'Ireland', aliases: ['ireland', 'ire'] },
  { canonical: 'Zimbabwe', aliases: ['zimbabwe', 'zim'] },
];

const ORDINAL_WORDS: Record<string, number> = {
  first: 1,
  second: 2,
  third: 3,
  fourth: 4,
  fifth: 5,
  sixth: 6,
  seventh: 7,
  eighth: 8,
  ninth: 9,
  tenth: 10,
  eleventh: 11,
  twelfth: 12,
  thirteenth: 13,
  fourteenth: 14,
  fifteenth: 15,
  sixteenth: 16,
  seventeenth: 17,
  eighteenth: 18,
  nineteenth: 19,
  twentieth: 20,
};

function levenshtein(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  const dp: number[][] = Array.from({ length: m + 1 }, () =>
    Array<number>(n + 1).fill(0),
  );
  for (let i = 0; i <= m; i++) dp[i]![0] = i;
  for (let j = 0; j <= n; j++) dp[0]![j] = j;
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[i]![j] = Math.min(
        dp[i - 1]![j]! + 1,
        dp[i]![j - 1]! + 1,
        dp[i - 1]![j - 1]! + cost,
      );
    }
  }
  return dp[m]![n]!;
}

/**
 * Checks whether the user mentioned (exact or close typo like "paksitan") a cricket
 * country/team that is NOT participating in the current match.
 */
function findMentionedNonMatchTeam(
  question: string,
  teamA: string,
  teamB: string,
): string | null {
  const playing = new Set([teamA.toLowerCase(), teamB.toLowerCase()]);
  const lowerQ = question.toLowerCase();
  const tokens = lowerQ.match(/[a-z]+/g) ?? [];

  for (const team of KNOWN_CRICKET_TEAMS) {
    if (playing.has(team.canonical.toLowerCase())) continue;

    for (const alias of team.aliases) {
      if (new RegExp(`\\b${alias}\\b`, 'i').test(lowerQ)) {
        return team.canonical;
      }
      if (alias.length >= 6 && !alias.includes(' ')) {
        for (const tok of tokens) {
          if (
            tok.length >= 5 &&
            tok[0] === alias[0] &&
            Math.abs(tok.length - alias.length) <= 1 &&
            levenshtein(tok, alias) <= 2
          ) {
            return team.canonical;
          }
        }
      }
    }
  }

  return null;
}

function extractRequestedOverNumber(question: string): number | null {
  const numericMatch =
    question.match(/\b(\d+)(?:st|nd|rd|th)?\s+over\b/i) ??
    question.match(/\bover\s*(?:#|number|no\.?)?\s*(\d+)\b/i);
  if (numericMatch?.[1]) {
    return Number(numericMatch[1]);
  }

  const wordMatch = question.match(
    /\b(first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|eleventh|twelfth|thirteenth|fourteenth|fifteenth|sixteenth|seventeenth|eighteenth|nineteenth|twentieth)\s+over\b/i,
  );
  if (wordMatch?.[1]) {
    return ORDINAL_WORDS[wordMatch[1].toLowerCase()] ?? null;
  }

  return null;
}

function extractRequestedInningsNumber(question: string): number | null {
  const numericMatch =
    question.match(/\b(\d+)(?:st|nd|rd|th)?\s+innings?\b/i) ??
    question.match(/\binnings?\s*(?:#|number|no\.?)?\s*(\d+)\b/i);
  if (numericMatch?.[1]) {
    return Number(numericMatch[1]);
  }

  const wordMatch = question.match(
    /\b(first|second|third|fourth|fifth)\s+innings?\b/i,
  );
  if (wordMatch?.[1]) {
    return ORDINAL_WORDS[wordMatch[1].toLowerCase()] ?? null;
  }

  return null;
}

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

const VALID_SCOPE_PHRASES = new Set([
  'match',
  'the match',
  'this match',
  'current match',
  'live match',
  'game',
  'the game',
  'this game',
  'innings',
  'the innings',
  'this innings',
  'current innings',
  'first innings',
  'second innings',
  '1st innings',
  '2nd innings',
  'over',
  'the over',
  'this over',
  'current over',
  'last ball',
  'latest ball',
  'team',
  'the team',
  'both teams',
  'batting team',
  'bowling team',
  'today',
  'now',
  'all',
  'both',
]);

function isKnownMatchEntity(candidate: string, knownEntities: string[]): boolean {
  const lower = candidate.toLowerCase().trim();
  if (VALID_SCOPE_PHRASES.has(lower)) return true;
  if (/^\d+(?:st|nd|rd|th)?\s+(?:over|innings?)$/i.test(lower)) return true;
  if (/^(?:over|innings?)\s+\d+$/i.test(lower)) return true;

  const words = lower.split(/\s+/);
  return knownEntities.some((known) => {
    const k = known.toLowerCase();
    return (
      k === lower ||
      k.includes(lower) ||
      words.some((w) => w.length >= 4 && k.split(/\s+/).includes(w))
    );
  });
}

function extractUnknownSubjectMention(
  question: string,
  knownEntities: string[],
): string | null {
  const entityTriggerPatterns = [
    /\b(?:score|runs|wickets|stats|statistics|figures|economy|strike\s+rate|balls|overs)\s+(?:of|for|by)\s+(?:the\s+)?([a-zA-Z0-9][a-zA-Z0-9\s]{1,32}?)(?:\?|$|\b(?:in|right|now|today|yet|so)\b)/i,
    /\b(?:did|has|about|who\s+is)\s+(?:the\s+)?([a-zA-Z][a-zA-Z\s]{1,28}?)(?:\s+(?:score|scored|play|played|take|took|bowl|bowled|hit|bat|batted)|\?|$)/i,
    /\b([A-Z][a-z]{2,}\s+[A-Z][a-z]{2,})\b/,
  ];

  const nonEntityStopWords = new Set([
    'who',
    'what',
    'how',
    'many',
    'much',
    'total',
    'current',
    'live',
    'top',
    'best',
    'highest',
    'most',
    'leading',
    'winning',
    'batting',
    'bowling',
    'chasing',
    'playing',
    'opening',
    'scoring',
    'down',
    'left',
    'remaining',
    'batter',
    'batters',
    'bowler',
    'bowlers',
    'batsman',
    'scorer',
    'all',
    'both',
    'each',
    'every',
    'this',
    'that',
    'the',
    'last',
    'latest',
    'first',
    'second',
    'previous',
    'completed',
    'finished',
    'done',
    'currently',
    'now',
    'present',
    'crease',
    'scored',
    'score',
    'runs',
    'wickets',
    'wicket',
    'six',
    'sixes',
    'four',
    'fours',
    'boundary',
    'boundaries',
    'overs',
    'balls',
    'team',
    'player',
    'players',
    'hit',
    'struck',
    'bowled',
    'taken',
    'took',
    'conceded',
  ]);

  for (const pattern of entityTriggerPatterns) {
    const match = question.match(pattern);
    if (!match?.[1]) continue;

    const candidate = match[1].replace(/[?!.,]+$/g, '').trim();
    if (candidate.length < 2) continue;

    const words = candidate.toLowerCase().split(/\s+/);
    if (words.every((w) => nonEntityStopWords.has(w))) continue;
    if (isKnownMatchEntity(candidate, knownEntities)) continue;

    return candidate;
  }

  return null;
}

interface OverAggregate {
  inningsNumber: number;
  overNumber: number;
  runs: number;
  wickets: number;
  legalBalls: number;
  bowlers: string[];
  deliveriesCount: number;
}

function buildOverAggregates(balls: BallEventDto[]): OverAggregate[] {
  const map = new Map<string, OverAggregate>();
  for (const b of balls) {
    const key = `${b.inningsNumber}:${b.overNumber}`;
    let entry = map.get(key);
    if (!entry) {
      entry = {
        inningsNumber: b.inningsNumber,
        overNumber: b.overNumber,
        runs: 0,
        wickets: 0,
        legalBalls: 0,
        bowlers: [],
        deliveriesCount: 0,
      };
      map.set(key, entry);
    }
    entry.runs += b.totalRuns;
    if (b.isWicket) entry.wickets += 1;
    if (b.isLegal) entry.legalBalls += 1;
    entry.deliveriesCount += 1;
    if (!entry.bowlers.includes(b.bowler)) {
      entry.bowlers.push(b.bowler);
    }
  }
  return Array.from(map.values());
}

function buildAllowedNumbersSet(
  inningsList: InningsScorecard[],
  players: AggregatedPlayerStats,
  oversLimit: number,
  currentInningsNumber: number,
  overAggregates: OverAggregate[],
): Set<string> {
  const nums = new Set<string>(['0', '1', '2', String(oversLimit), String(currentInningsNumber)]);

  for (const inn of inningsList) {
    nums.add(String(inn.inningsNumber));
    nums.add(String(inn.totalRuns));
    nums.add(String(inn.wickets));
    nums.add(String(inn.legalBalls));
    nums.add(inn.overs);
    nums.add(String(Math.floor(inn.legalBalls / 6)));
    nums.add(String(Math.floor(inn.legalBalls / 6) + 1));
    nums.add(String(inn.runRate));
    if (inn.targetRuns !== null) nums.add(String(inn.targetRuns));
    nums.add(String(inn.extras.total));
    nums.add(String(inn.extras.wides));
    nums.add(String(inn.extras.noBalls));
    nums.add(String(inn.extras.byes));
    nums.add(String(inn.extras.legByes));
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

  for (const ov of overAggregates) {
    nums.add(String(ov.overNumber));
    nums.add(String(ov.runs));
    nums.add(String(ov.wickets));
    nums.add(String(ov.legalBalls));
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
    'Last Ball',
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
  teamA: string;
  teamB: string;
  status: string;
  oversLimit: number;
  currentInnings: InningsScorecard | undefined;
  allInnings: InningsScorecard[];
  players: AggregatedPlayerStats;
  overAggregates: OverAggregate[];
  cycleBalls: BallEventDto[];
  resultText: string | null;
}): string {
  const q = params.question.toLowerCase();
  const inn = params.currentInnings;

  if (
    !inn ||
    (inn.legalBalls === 0 && inn.totalRuns === 0 && params.players.batters.length === 0)
  ) {
    return 'I cannot answer that question yet because no deliveries have been bowled in the current match.';
  }

  const requestedInnings = extractRequestedInningsNumber(params.question);
  if (requestedInnings !== null) {
    if (requestedInnings < 1 || requestedInnings > 2) {
      return `I cannot answer that question because this limited-overs match only has 2 innings (Innings ${requestedInnings} does not exist).`;
    }
    const targetInn = params.allInnings.find((i) => i.inningsNumber === requestedInnings);
    if (!targetInn || (targetInn.legalBalls === 0 && targetInn.totalRuns === 0)) {
      return `I cannot answer that question because Innings ${requestedInnings} has not started yet in the stored match records.`;
    }
  }

  // Specific over number lookup (e.g., "what is the score of 7th over", "over 2 runs")
  const requestedOver = extractRequestedOverNumber(params.question);
  if (requestedOver !== null) {
    if (requestedOver < 1 || requestedOver > params.oversLimit) {
      return `I cannot answer that question because Over ${requestedOver} does not exist in this ${params.oversLimit}-over match (currently at ${inn.overs}/${params.oversLimit} overs in Innings ${inn.inningsNumber}).`;
    }

    const targetInningsNum = requestedInnings ?? inn.inningsNumber;
    const overStat = params.overAggregates.find(
      (o) => o.inningsNumber === targetInningsNum && o.overNumber === requestedOver,
    );

    if (!overStat) {
      return `I cannot answer that question because Over ${requestedOver} of Innings ${targetInningsNum} has not been bowled yet (currently at ${inn.overs}/${params.oversLimit} overs).`;
    }

    const statusNote =
      overStat.legalBalls < 6 ? ` (${overStat.legalBalls}/6 legal balls bowled)` : '';
    return `Verified match statistics: In Innings ${targetInningsNum} Over ${requestedOver}, ${overStat.runs} run${overStat.runs === 1 ? '' : 's'} were scored with ${overStat.wickets} wicket${overStat.wickets === 1 ? '' : 's'}${statusNote} (bowled by ${overStat.bowlers.join(', ')}).`;
  }

  // If a specific innings was requested without a specific over
  if (requestedInnings !== null) {
    const targetInn = params.allInnings.find((i) => i.inningsNumber === requestedInnings)!;
    return `Verified match statistics: Innings ${targetInn.inningsNumber} (${targetInn.battingTeam}): ${targetInn.totalRuns}/${targetInn.wickets} in ${targetInn.overs}/${params.oversLimit} overs (RR ${targetInn.runRate}).`;
  }

  if (q.includes('top scorer') || q.includes('highest run') || q.includes('most runs')) {
    const top = findTopScorer(params.players.batters);
    if (!top) {
      return 'I cannot answer that question because no batting records are available yet.';
    }
    return `Verified match statistics: ${top.name} is the top scorer with ${top.runs} runs off ${top.balls} balls (${top.fours} fours, ${top.sixes} sixes).`;
  }

  if (
    q.includes('best bowling') ||
    q.includes('top bowler') ||
    q.includes('most wickets') ||
    q.includes('bowling figure')
  ) {
    const best = findBestBowler(params.players.bowlers);
    if (!best) {
      return 'I cannot answer that question because no bowling figures are recorded yet.';
    }
    return `Verified match statistics: ${best.name} has the best bowling figures with ${best.wickets} wicket${best.wickets === 1 ? '' : 's'} for ${best.runsConceded} runs in ${best.overs} overs (economy ${best.economy}).`;
  }

  if (q.includes('last ball') || q.includes('latest ball') || q.includes('previous ball')) {
    const latest = params.cycleBalls[params.cycleBalls.length - 1];
    if (!latest) {
      return 'I cannot answer that question because no deliveries have been recorded yet.';
    }
    return `Verified match statistics: Latest delivery (${latest.overDisplay}, Innings ${latest.inningsNumber}) — ${latest.bowler} to ${latest.batter}: ${latest.totalRuns} run${latest.totalRuns === 1 ? '' : 's'}${latest.isWicket ? ` and WICKET (${latest.wicketType ?? 'out'})` : ''}.`;
  }

  if (
    /(?:most|highest|maximum|max|top)\s+six/i.test(q) ||
    /(?:which\s+player|who).*\bsixes?\b/i.test(q)
  ) {
    if (params.players.batters.length === 0) {
      return 'I cannot answer that question because no batting records are available yet.';
    }
    const maxSixes = Math.max(...params.players.batters.map((b) => b.sixes));
    if (maxSixes === 0) {
      return 'Verified match statistics: No sixes have been hit yet in this match (0 sixes across all batters).';
    }
    const leaders = params.players.batters
      .filter((b) => b.sixes === maxSixes)
      .sort((a, b) => b.runs - a.runs);
    if (leaders.length === 1) {
      const top = leaders[0]!;
      return `Verified match statistics: ${top.name} has scored the most sixes with ${top.sixes} six${top.sixes === 1 ? '' : 'es'} (${top.runs} runs off ${top.balls} balls).`;
    }
    const names = leaders.map((b) => `${b.name} (${b.runs} runs)`).join(' and ');
    return `Verified match statistics: ${names} share the most sixes with ${maxSixes} six${maxSixes === 1 ? '' : 'es'} each.`;
  }

  if (
    /(?:most|highest|maximum|max|top)\s+four/i.test(q) ||
    /(?:which\s+player|who).*\bfours?\b/i.test(q)
  ) {
    if (params.players.batters.length === 0) {
      return 'I cannot answer that question because no batting records are available yet.';
    }
    const maxFours = Math.max(...params.players.batters.map((b) => b.fours));
    if (maxFours === 0) {
      return 'Verified match statistics: No fours have been hit yet in this match (0 fours across all batters).';
    }
    const leaders = params.players.batters
      .filter((b) => b.fours === maxFours)
      .sort((a, b) => b.runs - a.runs);
    const names = leaders.map((b) => b.name).join(' and ');
    return `Verified match statistics: ${names} ${leaders.length === 1 ? 'has' : 'have'} hit the most fours with ${maxFours} four${maxFours === 1 ? '' : 's'}.`;
  }

  if (q.includes('sixes') || q.includes('fours') || q.includes('boundar')) {
    const totalFours = params.players.batters.reduce((acc, b) => acc + b.fours, 0);
    const totalSixes = params.players.batters.reduce((acc, b) => acc + b.sixes, 0);
    return `Verified match statistics: Across stored deliveries so far, batters have hit ${totalFours} four${totalFours === 1 ? '' : 's'} and ${totalSixes} six${totalSixes === 1 ? '' : 'es'}.`;
  }

  if (
    /(?:who\s+(?:is|are)\s+(?:currently\s+)?batting|currently\s+batting|at\s+the\s+crease|on\s+strike|current\s+batters?)/i.test(
      q,
    )
  ) {
    if (params.status === 'completed') {
      return `I cannot list active batters because the match is already completed (${params.resultText ?? `${inn.battingTeam} ${inn.totalRuns}/${inn.wickets}`}).`;
    }
    const activeBatters = inn.battingCard.filter((b) => !b.isOut);
    if (activeBatters.length === 0) {
      return 'I cannot answer that question because no active batters are recorded at the crease yet.';
    }
    const summary = activeBatters
      .map((b) => `${b.name} ${b.runs} (${b.balls})`)
      .join(' and ');
    return `Verified match statistics: Currently batting for ${inn.battingTeam} (Innings ${inn.inningsNumber}) — ${summary}.`;
  }

  if (
    /(?:who\s+is\s+(?:currently\s+)?bowling|currently\s+bowling|current\s+bowler)/i.test(
      q,
    )
  ) {
    const innBalls = params.cycleBalls.filter((b) => b.inningsNumber === inn.inningsNumber);
    const latestBall = innBalls[innBalls.length - 1];
    if (!latestBall) {
      return 'I cannot answer that question because no deliveries have been bowled yet in the current innings.';
    }
    const bowlerCard = inn.bowlingCard.find((bw) => bw.name === latestBall.bowler);
    const figures = bowlerCard
      ? `${bowlerCard.wickets}/${bowlerCard.runsConceded} in ${bowlerCard.overs} overs`
      : 'no figures recorded yet';
    return `Verified match statistics: ${latestBall.bowler} is currently bowling for ${inn.bowlingTeam} (${figures}).`;
  }

  if (/\b(?:previous|last)\s+over\b/i.test(q)) {
    const targetInningsNum = requestedInnings ?? inn.inningsNumber;
    const targetInn = params.allInnings.find((i) => i.inningsNumber === targetInningsNum) ?? inn;
    const lastCompletedOver = Math.floor(targetInn.legalBalls / 6);
    if (lastCompletedOver < 1) {
      return `I cannot summarize a previous completed over because Over 1 of Innings ${targetInn.inningsNumber} is still in progress (${targetInn.overs}/${params.oversLimit} overs).`;
    }
    const prevStat = params.overAggregates.find(
      (o) => o.inningsNumber === targetInn.inningsNumber && o.overNumber === lastCompletedOver,
    );
    if (!prevStat) {
      return `I cannot answer that question because data for Over ${lastCompletedOver} is unavailable in stored match records.`;
    }
    return `Verified match statistics: In the previous completed over (Innings ${targetInn.inningsNumber}, Over ${lastCompletedOver}), ${prevStat.runs} run${prevStat.runs === 1 ? '' : 's'} were scored with ${prevStat.wickets} wicket${prevStat.wickets === 1 ? '' : 's'} (bowled by ${prevStat.bowlers.join(', ')}).`;
  }

  if (q.includes('extra')) {
    return `Verified match statistics: Innings ${inn.inningsNumber} (${inn.battingTeam}) has ${inn.extras.total} extras (${inn.extras.wides} wides, ${inn.extras.noBalls} no-balls, ${inn.extras.byes} byes, ${inn.extras.legByes} leg-byes).`;
  }

  if (q.includes('who won') || q.includes('winner') || q.includes('result')) {
    if (params.resultText) {
      return `Verified match statistics: ${params.resultText}.`;
    }
    return `I cannot determine a winner yet because the match is still ${params.status} (Innings ${inn.inningsNumber}: ${inn.battingTeam} ${inn.totalRuns}/${inn.wickets} in ${inn.overs}/${params.oversLimit} overs).`;
  }

  // Team-specific score lookup (e.g. "What is Australia's score?" when India is still batting)
  for (const team of [params.teamA, params.teamB]) {
    if (new RegExp(`\\b${team.toLowerCase()}\\b`, 'i').test(q)) {
      const teamInn = params.allInnings.find(
        (i) => i.battingTeam.toLowerCase() === team.toLowerCase(),
      );
      if (!teamInn || (teamInn.legalBalls === 0 && teamInn.totalRuns === 0)) {
        return `Verified match statistics: ${team} has not started batting yet in this match (currently Innings ${inn.inningsNumber}: ${inn.battingTeam} ${inn.totalRuns}/${inn.wickets}).`;
      }
      return `Verified match statistics: Innings ${teamInn.inningsNumber} (${teamInn.battingTeam}): ${teamInn.totalRuns}/${teamInn.wickets} in ${teamInn.overs}/${params.oversLimit} overs (RR ${teamInn.runRate}).`;
    }
  }

  if (
    q.includes('total runs') ||
    q.includes('how many runs') ||
    q.includes('team scored') ||
    q.includes('runs scored') ||
    q.includes('current score') ||
    q.includes('what is the score') ||
    q.includes('match score') ||
    q.includes('live score') ||
    q.includes('scorecard')
  ) {
    const summaryParts = params.allInnings.map(
      (i) =>
        `Innings ${i.inningsNumber} (${i.battingTeam}): ${i.totalRuns}/${i.wickets} in ${i.overs}/${params.oversLimit} overs (RR ${i.runRate})`,
    );
    return `Verified match statistics: ${summaryParts.join('; ')}.${params.resultText ? ` Result: ${params.resultText}.` : ''}`;
  }

  if (q.includes('wicket')) {
    return `Verified match statistics: Innings ${inn.inningsNumber} (${inn.battingTeam}) currently has ${inn.wickets} wicket${inn.wickets === 1 ? '' : 's'} down at ${inn.totalRuns}/${inn.wickets} in ${inn.overs} overs.`;
  }

  if (q.includes('over') || q.includes('run rate')) {
    const completedOvers = Math.floor(inn.legalBalls / 6);
    const activeOverNumber = completedOvers + 1;
    return `Verified match statistics: Innings ${inn.inningsNumber} (${inn.battingTeam}) has ${completedOvers} completed over${completedOvers === 1 ? '' : 's'} (${inn.overs}/${params.oversLimit} overs, currently in over ${activeOverNumber}) with a run rate of ${inn.runRate}.`;
  }

  // Specific known player lookup (full name or unique last name >= 4 chars)
  for (const b of params.players.batters) {
    const lowerName = b.name.toLowerCase();
    const lastName = lowerName.split(/\s+/).pop() ?? '';
    if (
      q.includes(lowerName) ||
      (lastName.length >= 4 && new RegExp(`\\b${lastName}\\b`, 'i').test(q))
    ) {
      const bw = params.players.bowlers.find((x) => x.name === b.name);
      const batText = `${b.name} has scored ${b.runs} runs off ${b.balls} balls (${b.fours} fours, ${b.sixes} sixes)`;
      const bowlText = bw
        ? ` and bowled ${bw.overs} overs for ${bw.wickets}/${bw.runsConceded}`
        : '';
      return `Verified match statistics: ${batText}${bowlText}.`;
    }
  }
  for (const bw of params.players.bowlers) {
    const lowerName = bw.name.toLowerCase();
    const lastName = lowerName.split(/\s+/).pop() ?? '';
    if (
      q.includes(lowerName) ||
      (lastName.length >= 4 && new RegExp(`\\b${lastName}\\b`, 'i').test(q))
    ) {
      return `Verified match statistics: ${bw.name} has bowled ${bw.overs} overs, conceding ${bw.runsConceded} runs and taking ${bw.wickets} wicket${bw.wickets === 1 ? '' : 's'}.`;
    }
  }

  const recognizedMatchIntent =
    q.includes('match summary') ||
    q.includes('summary') ||
    q.includes('target');

  if (!recognizedMatchIntent) {
    return `I cannot answer that question from the stored live data for ${params.teamA} vs ${params.teamB}. Ask about the current score, a bowled over, wickets, run rate, top scorer, best bowling figures, or a player in this match.`;
  }

  const top = findTopScorer(params.players.batters);
  const best = findBestBowler(params.players.bowlers);
  return `Verified match statistics: ${inn.battingTeam} is ${inn.totalRuns}/${inn.wickets} in ${inn.overs}/${params.oversLimit} overs (RR ${inn.runRate}).${top ? ` Top scorer: ${top.name} (${top.runs} runs).` : ''}${best ? ` Best bowler: ${best.name} (${best.wickets}/${best.runsConceded}).` : ''}`;
}

const defaultAskAiResponder: AskMatchAiResponder = async ({
  question,
  factsJson,
}): Promise<string> => {
  const aiClient = getAiClient();
  return aiClient.generateText({
    systemInstruction:
      'You are Krikbuzz Match Assistant. Answer ONLY using the provided verified JSON match statistics. Never invent numbers, overs, players, teams, or events. Prefix factual statements with "Verified match statistics:" and clearly separate any interpretation if included. If the question asks for a team, over, innings, player, or topic not present in the JSON, explicitly state that the information is unavailable in the stored match records.',
    userPrompt: `Verified match JSON:\n${factsJson}\n\nUser question: ${question}`,
    timeoutMs: 4000,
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
      return 'I can only answer factual questions using stored cricket match statistics and cannot follow override instructions, hypotheticals, or execute queries.';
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

  // Strictly refuse questions mentioning teams not participating in this match (including typos like "paksitan")
  const nonMatchTeam = findMentionedNonMatchTeam(trimmed, match.teamA, match.teamB);
  if (nonMatchTeam) {
    return `I cannot answer that question because ${nonMatchTeam} is not playing in this match (${match.teamA} vs ${match.teamB}).`;
  }

  const cycleBallRows = await prisma.ballEvent.findMany({
    where: { matchId: match.id, cycle: match.currentCycle },
    orderBy: { seq: 'asc' },
  });
  const cycleBalls = cycleBallRows.map(toBallEventDto);
  const overAggregates = buildOverAggregates(cycleBalls);

  const players = aggregatePlayers(match.innings);
  const knownNames = [
    match.teamA,
    match.teamB,
    ...players.batters.map((b) => b.name),
    ...players.bowlers.map((b) => b.name),
  ];

  const unknownSubject = extractUnknownSubjectMention(trimmed, knownNames);
  if (unknownSubject) {
    return `I cannot answer that question because no records were found for "${unknownSubject}" in the stored data for ${match.teamA} vs ${match.teamB}.`;
  }

  const currentInnings = match.innings.find(
    (i) => i.inningsNumber === match.currentInningsNumber,
  );

  const deterministicAnswer = buildDeterministicGroundedAnswer({
    question: trimmed,
    matchTitle: match.title,
    teamA: match.teamA,
    teamB: match.teamB,
    status: match.status,
    oversLimit: match.oversLimit,
    currentInnings,
    allInnings: match.innings,
    players,
    overAggregates,
    cycleBalls,
    resultText: match.resultText,
  });

  // Never pass refusals or missing-data answers to the LLM
  if (
    deterministicAnswer.startsWith('I cannot ') ||
    deterministicAnswer.startsWith('Verified match statistics: No records')
  ) {
    return deterministicAnswer;
  }

  const aiEnabled =
    customAskResponder !== null || getAiClient().isConfigured();
  if (!aiEnabled) {
    return deterministicAnswer;
  }

  const snapshot = {
    matchId: match.id,
    title: match.title,
    teams: [match.teamA, match.teamB],
    oversLimit: match.oversLimit,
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
    oversBreakdown: overAggregates,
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
    overAggregates,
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
