import type {
  BallEventDto,
  MatchDetailDto,
  RecordBallInput,
} from '@krikbuzz/shared';
import {
  cacheKeyLeaderboard,
  invalidateCacheKeys,
  invalidateMatchCachesOnDelivery,
} from '../../utils/cache.js';
import { NotFoundError } from '../../utils/errors.js';
import { scheduleBallCommentary } from '../ai/commentary.service.js';
import { scheduleWicketPushNotifications } from '../notifications/push.service.js';
import { scoreCompletedOverPredictions } from '../predictions/prediction.service.js';
import { getRealtimeBus } from '../realtime/realtimeBus.js';
import {
  getMatchBallsSince,
  getMatchDetailById,
  listAllMatches,
  recordDeliveryTransaction,
  type ListMatchesOptions,
  type ListMatchesResult,
  type RecordedBallOutcome,
} from './match.repository.js';

export type { RecordedBallOutcome } from './match.repository.js';
export type BallEventListener = (outcome: RecordedBallOutcome) => void;

const ballListeners = new Set<BallEventListener>();

export function subscribeBallEvents(listener: BallEventListener): () => void {
  ballListeners.add(listener);
  return () => {
    ballListeners.delete(listener);
  };
}

export async function getMatches(
  options?: ListMatchesOptions,
): Promise<ListMatchesResult> {
  return listAllMatches(options);
}

export async function getMatchById(matchId: string): Promise<MatchDetailDto> {
  const match = await getMatchDetailById(matchId);
  if (!match) {
    throw new NotFoundError(`Match '${matchId}' not found`);
  }
  return match;
}

export async function getBallsSince(
  matchId: string,
  sinceSeq: number,
): Promise<BallEventDto[]> {
  return getMatchBallsSince(matchId, sinceSeq);
}

export async function recordBall(
  matchId: string,
  input: RecordBallInput,
  options: { loopOnComplete?: boolean } = {},
): Promise<RecordedBallOutcome> {
  const outcome = await recordDeliveryTransaction(matchId, input, options);
  const startedNewCycle =
    outcome.ball.cycle > 1 &&
    outcome.ball.inningsNumber === 1 &&
    outcome.ball.overNumber === 1 &&
    outcome.ball.ballInOver === 1;

  await invalidateMatchCachesOnDelivery({
    matchId: outcome.ball.matchId,
    includeLeaderboard: outcome.matchCompleted || startedNewCycle,
    includeChat: outcome.matchCompleted || startedNewCycle,
  });

  if (outcome.overCompleted && outcome.completedOverNumber !== null) {
    await scoreCompletedOverPredictions({
      matchId: outcome.ball.matchId,
      cycle: outcome.ball.cycle,
      inningsId: outcome.ball.inningsId,
      inningsNumber: outcome.ball.inningsNumber,
      overNumber: outcome.completedOverNumber,
    });
    await invalidateCacheKeys([cacheKeyLeaderboard(outcome.ball.matchId)]);
    void getRealtimeBus().publish(outcome.ball.matchId, {
      type: 'leaderboard_updated',
      matchId: outcome.ball.matchId,
      inningsNumber: outcome.ball.inningsNumber,
      overNumber: outcome.completedOverNumber,
    });
  }

  for (const listener of ballListeners) {
    try {
      listener(outcome);
    } catch (err) {
      console.error(
        '[krikbuzz-match] Ball listener error:',
        err instanceof Error ? err.message : err,
      );
    }
  }

  // Non-blocking AI commentary & wicket push notifications: never delays ball broadcast or simulator
  void scheduleBallCommentary(outcome.ball);
  if (outcome.ball.isWicket) {
    void scheduleWicketPushNotifications(outcome);
  }

  return outcome;
}
