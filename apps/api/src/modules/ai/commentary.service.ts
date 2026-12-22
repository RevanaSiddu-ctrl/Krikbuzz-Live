import type { BallEventDto } from '@krikbuzz/shared';
import { prisma } from '../../db/prisma.js';
import { getGeminiClient } from '../../services/gemini.service.js';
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

const defaultAiCommentaryGenerator: BallCommentaryGenerator = async (
  ball: BallEventDto,
): Promise<string> => {
  const gemini = getGeminiClient();
  if (!gemini.isConfigured()) {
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

  const text = await gemini.generateText({
    systemInstruction:
      'You are a concise cricket broadcaster. Write ONE single short commentary sentence (max 160 characters) describing ONLY the provided ball data. Do not invent any player, run, score, or event not present in the JSON.',
    userPrompt: `Ball facts: ${JSON.stringify(ballFacts)}`,
    timeoutMs: 2500,
    temperature: 0.3,
    maxOutputTokens: 80,
  });

  const singleLine = text.replace(/\s+/g, ' ').trim();
  if (!singleLine || singleLine.length > 220) {
    return buildDeterministicCommentary(ball);
  }
  return singleLine;
};

let customCommentaryGenerator: BallCommentaryGenerator | null = null;

export function setCommentaryGeneratorForTesting(
  generator: BallCommentaryGenerator | null,
): void {
  customCommentaryGenerator = generator;
}

export async function generateAndPersistBallCommentary(
  ball: BallEventDto,
): Promise<string> {
  if (ball.commentary && ball.commentary.trim().length > 0) {
    return ball.commentary;
  }

  const generator = customCommentaryGenerator ?? defaultAiCommentaryGenerator;

  let line: string;
  try {
    line = await generator(ball);
    if (!line || !line.trim()) {
      line = buildDeterministicCommentary(ball);
    }
  } catch (err) {
    console.warn(
      '[krikbuzz-ai] Commentary generation fallback triggered:',
      err instanceof Error ? err.message : err,
    );
    line = buildDeterministicCommentary(ball);
  }

  try {
    const updated = await prisma.ballEvent.updateMany({
      where: { id: ball.id },
      data: { commentary: line },
    });

    if (updated.count > 0) {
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

/**
 * Fires commentary generation asynchronously so slow/failing AI never delays
 * WebSocket ball broadcasts or halts the match simulator.
 */
export function scheduleBallCommentary(ball: BallEventDto): Promise<string> {
  return generateAndPersistBallCommentary(ball).catch((err) => {
    console.warn(
      '[krikbuzz-ai] Async commentary error:',
      err instanceof Error ? err.message : err,
    );
    return buildDeterministicCommentary(ball);
  });
}
