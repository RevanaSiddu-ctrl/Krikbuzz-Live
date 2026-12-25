import { Prisma } from '@prisma/client';
import type {
  CreatePredictionInput,
  LeaderboardEntryDto,
  PredictionBucket,
  PredictionDto,
} from '@krikbuzz/shared';
import { prisma } from '../../db/prisma.js';
import {
  cacheKeyLeaderboard,
  getCachedLeaderboard,
  invalidateCacheKeys,
} from '../../utils/cache.js';
import {
  BadRequestError,
  ConflictError,
  NotFoundError,
} from '../../utils/errors.js';
import {
  DEMO_MATCH_ID,
  ensureDemoMatch,
  withMatchWriteLock,
} from '../matches/match.repository.js';
import { runsToBucket, scorePredictionBucket } from './prediction.scoring.js';

function toPredictionDto(row: {
  id: string;
  matchId: string;
  cycle: number;
  inningsNumber: number;
  overNumber: number;
  userId: string;
  bucket: string;
  actualRuns: number | null;
  actualBucket: string | null;
  pointsAwarded: number | null;
  scoredAt: Date | null;
  createdAt: Date;
}): PredictionDto {
  return {
    id: row.id,
    matchId: row.matchId,
    cycle: row.cycle,
    inningsNumber: row.inningsNumber,
    overNumber: row.overNumber,
    userId: row.userId,
    bucket: row.bucket as PredictionBucket,
    actualRuns: row.actualRuns,
    actualBucket: (row.actualBucket as PredictionBucket | null) ?? null,
    pointsAwarded: row.pointsAwarded,
    scoredAt: row.scoredAt ? row.scoredAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
  };
}

export async function submitPrediction(
  matchId: string,
  userId: string,
  input: CreatePredictionInput,
): Promise<PredictionDto> {
  if (matchId === DEMO_MATCH_ID) {
    await ensureDemoMatch();
  }

  return withMatchWriteLock(matchId, async () => {
    try {
      const match = await prisma.match.findUnique({
        where: { id: matchId },
      });
      if (!match) {
        throw new NotFoundError(`Match '${matchId}' not found`);
      }

      if (match.status !== 'live') {
        throw new ConflictError('Predictions are closed because the match has ended.');
      }

      const targetInnings = input.inningsNumber ?? match.currentInningsNumber;

      if (input.overNumber < 1 || input.overNumber > match.oversLimit) {
        throw new BadRequestError(
          'INVALID_OVER_NUMBER',
          `Over number must be between 1 and ${match.oversLimit}.`,
        );
      }

      if (targetInnings < match.currentInningsNumber) {
        throw new ConflictError(
          `Innings ${targetInnings} has already finished; predictions are locked.`,
        );
      }

      if (targetInnings === match.currentInningsNumber) {
        const activeInnings = await prisma.innings.findUnique({
          where: {
            matchId_cycle_inningsNumber: {
              matchId: match.id,
              cycle: match.currentCycle,
              inningsNumber: targetInnings,
            },
          },
          select: { id: true, status: true },
        });

        if (!activeInnings || activeInnings.status !== 'live') {
          throw new ConflictError(
            `Innings ${targetInnings} is not open for predictions.`,
          );
        }

        const startedBall = await prisma.ballEvent.findFirst({
          where: {
            inningsId: activeInnings.id,
            overNumber: { gte: input.overNumber },
          },
          select: { id: true },
        });

        if (startedBall) {
          throw new ConflictError(
            `Predictions for over ${input.overNumber} are locked because the over has already started.`,
          );
        }
      }

      const created = await prisma.prediction.create({
        data: {
          matchId: match.id,
          cycle: match.currentCycle,
          inningsNumber: targetInnings,
          overNumber: input.overNumber,
          userId,
          bucket: input.bucket,
        },
      });

      await invalidateCacheKeys([cacheKeyLeaderboard(match.id)]);
      return toPredictionDto(created);
    } catch (err) {
      if (
        err instanceof Prisma.PrismaClientKnownRequestError &&
        err.code === 'P2002'
      ) {
        throw new ConflictError(
          'You have already submitted a prediction for this over.',
        );
      }
      throw err;
    }
  });
}

export async function scoreCompletedOverPredictions(params: {
  matchId: string;
  cycle: number;
  inningsId: string;
  inningsNumber: number;
  overNumber: number;
}): Promise<void> {
  await withMatchWriteLock(params.matchId, async () => {
    await prisma.$transaction(async (tx) => {
      const overBalls = await tx.ballEvent.findMany({
        where: {
          inningsId: params.inningsId,
          overNumber: params.overNumber,
        },
        select: { totalRuns: true },
      });

      const actualRuns = overBalls.reduce((sum, b) => sum + b.totalRuns, 0);
      const actualBucket = runsToBucket(actualRuns);

      const pendingCount = await tx.prediction.count({
        where: {
          matchId: params.matchId,
          cycle: params.cycle,
          inningsNumber: params.inningsNumber,
          overNumber: params.overNumber,
          scoredAt: null,
        },
      });

      if (pendingCount === 0) {
        return;
      }

      const now = new Date();
      for (const bucket of ['0-5', '6-10', '11+'] as const) {
        const points = scorePredictionBucket(bucket, actualBucket);
        await tx.prediction.updateMany({
          where: {
            matchId: params.matchId,
            cycle: params.cycle,
            inningsNumber: params.inningsNumber,
            overNumber: params.overNumber,
            bucket,
            scoredAt: null,
          },
          data: {
            actualRuns,
            actualBucket,
            pointsAwarded: points,
            scoredAt: now,
          },
        });
      }
    });
  });

  await invalidateCacheKeys([cacheKeyLeaderboard(params.matchId)]);
}

export async function getMatchLeaderboard(
  matchId: string,
): Promise<LeaderboardEntryDto[]> {
  return getCachedLeaderboard(matchId, () => getMatchLeaderboardFromDb(matchId));
}

async function getMatchLeaderboardFromDb(
  matchId: string,
): Promise<LeaderboardEntryDto[]> {
  let match = await prisma.match.findUnique({
    where: { id: matchId },
    select: { id: true, currentCycle: true },
  });

  if (!match && matchId === DEMO_MATCH_ID) {
    await ensureDemoMatch();
    match = await prisma.match.findUnique({
      where: { id: matchId },
      select: { id: true, currentCycle: true },
    });
  }

  if (!match) {
    throw new NotFoundError(`Match '${matchId}' not found`);
  }

  const rows = await prisma.prediction.findMany({
    where: {
      matchId: match.id,
      cycle: match.currentCycle,
    },
    select: {
      userId: true,
      pointsAwarded: true,
      user: {
        select: { name: true },
      },
    },
  });

  const statsMap = new Map<
    string,
    {
      userId: string;
      userName: string;
      totalPoints: number;
      predictionsCount: number;
      exactHits: number;
      adjacentHits: number;
    }
  >();

  for (const row of rows) {
    let entry = statsMap.get(row.userId);
    if (!entry) {
      entry = {
        userId: row.userId,
        userName: row.user.name,
        totalPoints: 0,
        predictionsCount: 0,
        exactHits: 0,
        adjacentHits: 0,
      };
      statsMap.set(row.userId, entry);
    }

    entry.predictionsCount += 1;
    if (row.pointsAwarded !== null) {
      entry.totalPoints += row.pointsAwarded;
      if (row.pointsAwarded === 10) entry.exactHits += 1;
      else if (row.pointsAwarded === 3) entry.adjacentHits += 1;
    }
  }

  const sorted = Array.from(statsMap.values()).sort((a, b) => {
    if (b.totalPoints !== a.totalPoints) return b.totalPoints - a.totalPoints;
    if (b.exactHits !== a.exactHits) return b.exactHits - a.exactHits;
    if (b.adjacentHits !== a.adjacentHits) return b.adjacentHits - a.adjacentHits;
    return a.userName.localeCompare(b.userName);
  });

  return sorted.map((entry, idx) => ({
    rank: idx + 1,
    ...entry,
  }));
}

export async function getUserMatchPredictions(
  matchId: string,
  userId: string,
): Promise<PredictionDto[]> {
  if (matchId === DEMO_MATCH_ID) {
    await ensureDemoMatch();
  }

  const match = await prisma.match.findUnique({
    where: { id: matchId },
    select: { id: true, currentCycle: true },
  });

  if (!match) {
    throw new NotFoundError(`Match '${matchId}' not found`);
  }

  const rows = await prisma.prediction.findMany({
    where: {
      matchId: match.id,
      cycle: match.currentCycle,
      userId,
    },
    orderBy: [{ inningsNumber: 'asc' }, { overNumber: 'asc' }],
  });

  return rows.map(toPredictionDto);
}
