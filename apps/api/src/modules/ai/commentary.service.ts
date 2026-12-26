import type { BallEventDto } from '@krikbuzz/shared';
import { prisma } from '../../db/prisma.js';
import { getAiClient } from '../../services/aiClient.service.js';
import {
  cacheKeyMatchDetail,
  cacheKeyRecentBalls,
  invalidateCacheKeys,
} from '../../utils/cache.js';
import { getRealtimeBus } from '../realtime/realtimeBus.js';

export type BallCommentaryGenerator = (ball: BallEventDto) => Promise<string>;

export function buildDeterministicCommentary(ball: BallEventDto): string {
  const prefix = `${ball.overDisplay} ${ball.bowler} to ${ball.batter}:`;

  if (ball.isWicket) {
    const typeLabel = ball.wicketType?.replace('_', ' ') ?? 'out';
    return `${prefix} WICKET! ${ball.dismissedBatter ?? ball.batter} is ${typeLabel}.`;
  }

  if (ball.extraType === 'wide') {
    return `${prefix} Wide ball, ${ball.extras} extra${ball.extras === 1 ? '' : 's'} added.`;
  }

  if (ball.extraType === 'no_ball') {
    return `${prefix} No-ball! ${ball.totalRuns} total run${ball.totalRuns === 1 ? '' : 's'} scored.`;
  }

  if (ball.extraType === 'bye' || ball.extraType === 'leg_bye') {
    const label = ball.extraType === 'bye' ? 'Bye' : 'Leg-bye';
    return `${prefix} ${label}, ${ball.extras} run${ball.extras === 1 ? '' : 's'} taken.`;
  }

  if (ball.runsOffBat === 6) {
    return `${prefix} SIX! ${ball.batter} launches it cleanly over the boundary.`;
  }

  if (ball.runsOffBat === 4) {
    return `${prefix} FOUR! Crisp boundary off ${ball.bowler}.`;
  }

  if (ball.runsOffBat === 0) {
    return `${prefix} Dot ball, tidy delivery with no run scored.`;
  }

  return `${prefix} ${ball.runsOffBat} run${ball.runsOffBat === 1 ? '' : 's'} worked away.`;
}

/**
 * Guards against LLM hallucinations in ball commentary by ensuring generated lines
 * do not invent numbers or contradict wicket/boundary facts on the delivery.
 */
export function isCommentaryGroundedInBall(
  line: string,
  ball: BallEventDto,
): boolean {
  const trimmed = line.replace(/\s+/g, ' ').trim();
  if (!trimmed || trimmed.length > 220) {
    return false;
  }

  const lower = trimmed.toLowerCase();

  if (!ball.isWicket && /\b(wicket|out|bowled|caught|lbw|stumped)\b/i.test(lower)) {
    return false;
  }
  if (ball.runsOffBat !== 6 && /\bsix\b/i.test(lower)) {
    return false;
  }
  if (ball.runsOffBat !== 4 && /\bfour\b/i.test(lower)) {
    return false;
  }

  const allowedNumbers = new Set<string>([
    ball.overDisplay,
    String(ball.overNumber),
    String(ball.ballInOver),
    String(ball.runsOffBat),
    String(ball.extras),
    String(ball.totalRuns),
  ]);

  const numericTokens = trimmed.match(/\b\d+(?:\.\d+)?\b/g) ?? [];
  for (const num of numericTokens) {
    if (!allowedNumbers.has(num)) {
      return false;
    }
  }

  const nameTokens = [
    ...ball.batter.toLowerCase().split(/\s+/),
    ...ball.bowler.toLowerCase().split(/\s+/),
    ...(ball.dismissedBatter?.toLowerCase().split(/\s+/) ?? []),
  ].filter((t) => t.length >= 3);

  return nameTokens.some((tok) => lower.includes(tok));
}

const defaultAiCommentaryGenerator: BallCommentaryGenerator = async (
  ball: BallEventDto,
): Promise<string> => {
  const aiClient = getAiClient();
  if (!aiClient.isConfigured()) {
    return buildDeterministicCommentary(ball);
  }

  const ballFacts = {
    overDisplay: ball.overDisplay,
    batter: ball.batter,
    bowler: ball.bowler,
    runsOffBat: ball.runsOffBat,
    extras: ball.extras,
    extraType: ball.extraType,
    totalRuns: ball.totalRuns,
    isWicket: ball.isWicket,
    wicketType: ball.wicketType,
    dismissedBatter: ball.dismissedBatter,
  };

  const text = await aiClient.generateText({
    systemInstruction:
      'You are a concise cricket broadcaster. Write ONE single short commentary line (max 160 characters) describing ONLY the provided ball JSON. Mention the batter and/or bowler, and NEVER invent scores, team totals, match situations, or player actions absent from the JSON.',
    userPrompt: `Ball facts: ${JSON.stringify(ballFacts)}`,
    timeoutMs: 3500,
    temperature: 0.2,
    maxOutputTokens: 80,
  });

  const singleLine = text.replace(/\s+/g, ' ').trim();
  if (!isCommentaryGroundedInBall(singleLine, ball)) {
    return buildDeterministicCommentary(ball);
  }
  return singleLine;
};

let customCommentaryGenerator: BallCommentaryGenerator | null = null;

interface MatchCommentaryWorker {
  chain: Promise<unknown>;
  pendingCount: number;
}

const MAX_QUEUED_PER_MATCH = 2;
const RATE_LIMIT_COOLDOWN_MS = 60_000;
const DEMO_LLM_MIN_INTERVAL_MS = 30_000;
const matchCommentaryWorkers = new Map<string, MatchCommentaryWorker>();
let commentaryRateLimitedUntil = 0;
let lastDemoLlmCallAt = 0;

export function setCommentaryGeneratorForTesting(
  generator: BallCommentaryGenerator | null,
): void {
  customCommentaryGenerator = generator;
  commentaryRateLimitedUntil = 0;
  lastDemoLlmCallAt = 0;
}

async function generateCommentaryLine(
  ball: BallEventDto,
  useFallbackOnly = false,
): Promise<string> {
  const aiClient = getAiClient();
  const isDemoCloudThrottle =
    customCommentaryGenerator === null &&
    aiClient.provider === 'gemini' &&
    ball.matchId === 'demo' &&
    !ball.isWicket &&
    !ball.isBoundary &&
    Date.now() - lastDemoLlmCallAt < DEMO_LLM_MIN_INTERVAL_MS;

  if (
    useFallbackOnly ||
    isDemoCloudThrottle ||
    (customCommentaryGenerator === null && Date.now() < commentaryRateLimitedUntil)
  ) {
    return buildDeterministicCommentary(ball);
  }

  if (customCommentaryGenerator === null && ball.matchId === 'demo') {
    lastDemoLlmCallAt = Date.now();
  }

  const generator = customCommentaryGenerator ?? defaultAiCommentaryGenerator;
  try {
    const line = await generator(ball);
    if (!line || !line.trim()) {
      return buildDeterministicCommentary(ball);
    }
    return line;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (customCommentaryGenerator === null && /\b429\b|rate.?limit|resource_exhausted/i.test(msg)) {
      commentaryRateLimitedUntil = Date.now() + RATE_LIMIT_COOLDOWN_MS;
    }
    console.warn(
      '[krikbuzz-ai] Commentary generation fallback triggered:',
      msg,
    );
    return buildDeterministicCommentary(ball);
  }
}

async function persistAndPublishCommentary(
  ball: BallEventDto,
  line: string,
): Promise<string> {
  try {
    const updated = await prisma.ballEvent.updateMany({
      where: { id: ball.id },
      data: { commentary: line },
    });

    if (updated.count > 0) {
      await invalidateCacheKeys([
        cacheKeyMatchDetail(ball.matchId),
        cacheKeyRecentBalls(ball.matchId),
      ]);
      await getRealtimeBus().publish(ball.matchId, {
        type: 'commentary',
        matchId: ball.matchId,
        seq: ball.seq,
        ballId: ball.id,
        commentary: line,
      });
    }
  } catch (err) {
    console.warn(
      '[krikbuzz-ai] Commentary persistence skipped:',
      err instanceof Error ? err.message : err,
    );
  }

  return line;
}

export async function generateAndPersistBallCommentary(
  ball: BallEventDto,
  options: { useFallbackOnly?: boolean } = {},
): Promise<string> {
  if (ball.commentary && ball.commentary.trim().length > 0) {
    return ball.commentary;
  }

  const line = await generateCommentaryLine(ball, options.useFallbackOnly);
  return persistAndPublishCommentary(ball, line);
}

/**
 * Enqueues commentary generation per `matchId` so a slow match (e.g., `demo`) never
 * starves other live matches, and sheds AI backlog (>2 queued balls) onto deterministic
 * commentary so live commentary frames never fall behind.
 */
export function scheduleBallCommentary(ball: BallEventDto): Promise<string> {
  let worker = matchCommentaryWorkers.get(ball.matchId);
  if (!worker) {
    worker = { chain: Promise.resolve(), pendingCount: 0 };
    matchCommentaryWorkers.set(ball.matchId, worker);
  }

  const shedAiForBacklog = worker.pendingCount >= MAX_QUEUED_PER_MATCH;
  worker.pendingCount += 1;

  const runTask = async () => {
    try {
      return await generateAndPersistBallCommentary(ball, {
        useFallbackOnly: shedAiForBacklog,
      });
    } finally {
      worker!.pendingCount = Math.max(0, worker!.pendingCount - 1);
      if (worker!.pendingCount === 0 && matchCommentaryWorkers.get(ball.matchId) === worker) {
        matchCommentaryWorkers.delete(ball.matchId);
      }
    }
  };

  const job = worker.chain.then(runTask, runTask);
  worker.chain = job.catch((err) => {
    console.warn(
      '[krikbuzz-ai] Async commentary worker error:',
      err instanceof Error ? err.message : err,
    );
    return buildDeterministicCommentary(ball);
  });
  return job;
}
