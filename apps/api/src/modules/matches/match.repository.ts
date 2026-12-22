import type {
  BallEventDto,
  ExtraType,
  MatchDetailDto,
  MatchSummaryDto,
  RecordBallInput,
  WicketType,
} from '@krikbuzz/shared';
import { prisma } from '../../db/prisma.js';
import { BadRequestError, NotFoundError } from '../../utils/errors.js';
import { computeDeliveryOutcome, deriveInningsScorecard } from './scorecard.js';

export const DEMO_MATCH_ID = 'demo';

const matchWriteLocks = new Map<string, Promise<unknown>>();

function withMatchWriteLock<T>(
  matchId: string,
  fn: () => Promise<T>,
): Promise<T> {
  const prev = matchWriteLocks.get(matchId) ?? Promise.resolve();
  const next = prev.then(fn, fn);
  let tracked!: Promise<void>;
  const cleanup = () => {
    if (matchWriteLocks.get(matchId) === tracked) {
      matchWriteLocks.delete(matchId);
    }
  };
  tracked = next.then(cleanup, cleanup);
  matchWriteLocks.set(matchId, tracked);
  return next;
}

export function toBallEventDto(row: {
  id: string;
  matchId: string;
  inningsId: string;
  cycle: number;
  inningsNumber: number;
  seq: number;
  overNumber: number;
  ballInOver: number;
  overDisplay: string;
  batter: string;
  nonStriker: string;
  bowler: string;
  runsOffBat: number;
  extras: number;
  extraType: string;
  totalRuns: number;
  isLegal: boolean;
  isBoundary: boolean;
  isWicket: boolean;
  wicketType: string | null;
  dismissedBatter: string | null;
  commentary: string | null;
  createdAt: Date;
}): BallEventDto {
  return {
    id: row.id,
    matchId: row.matchId,
    inningsId: row.inningsId,
    cycle: row.cycle,
    inningsNumber: row.inningsNumber,
    seq: row.seq,
    overNumber: row.overNumber,
    ballInOver: row.ballInOver,
    overDisplay: row.overDisplay,
    batter: row.batter,
    nonStriker: row.nonStriker,
    bowler: row.bowler,
    runsOffBat: row.runsOffBat,
    extras: row.extras,
    extraType: row.extraType as ExtraType,
    totalRuns: row.totalRuns,
    isLegal: row.isLegal,
    isBoundary: row.isBoundary,
    isWicket: row.isWicket,
    wicketType: (row.wicketType as WicketType | null) ?? null,
    dismissedBatter: row.dismissedBatter,
    commentary: row.commentary,
    createdAt: row.createdAt.toISOString(),
  };
}

export async function ensureDemoMatch(): Promise<void> {
  const existing = await prisma.match.findUnique({
    where: { id: DEMO_MATCH_ID },
    select: { id: true },
  });

  if (existing) {
    return;
  }

  await prisma.$transaction(async (tx) => {
    const doubleCheck = await tx.match.findUnique({
      where: { id: DEMO_MATCH_ID },
      select: { id: true },
    });
    if (doubleCheck) return;

    await tx.match.create({
      data: {
        id: DEMO_MATCH_ID,
        title: 'India vs Australia — Krikbuzz Live T20',
        format: 'T20',
        teamA: 'India',
        teamB: 'Australia',
        teamAShort: 'IND',
        teamBShort: 'AUS',
        venue: 'M. Chinnaswamy Stadium, Bengaluru',
        oversLimit: 20,
        status: 'live',
        currentInningsNumber: 1,
        currentCycle: 1,
        lastSeq: 0,
      },
    });

    await tx.innings.create({
      data: {
        matchId: DEMO_MATCH_ID,
        cycle: 1,
        inningsNumber: 1,
        battingTeam: 'India',
        bowlingTeam: 'Australia',
        status: 'live',
      },
    });
  });
}

export async function createMatchRecord(params: {
  id: string;
  title: string;
  teamA: string;
  teamB: string;
  teamAShort: string;
  teamBShort: string;
  venue: string;
  oversLimit: number;
}): Promise<void> {
  await prisma.$transaction(async (tx) => {
    await tx.match.create({
      data: {
        id: params.id,
        title: params.title,
        format: 'T20',
        teamA: params.teamA,
        teamB: params.teamB,
        teamAShort: params.teamAShort,
        teamBShort: params.teamBShort,
        venue: params.venue,
        oversLimit: params.oversLimit,
        status: 'live',
        currentInningsNumber: 1,
        currentCycle: 1,
        lastSeq: 0,
      },
    });

    await tx.innings.create({
      data: {
        matchId: params.id,
        cycle: 1,
        inningsNumber: 1,
        battingTeam: params.teamA,
        bowlingTeam: params.teamB,
        status: 'live',
      },
    });
  });
}

async function buildMatchSummary(matchId: string): Promise<MatchSummaryDto | null> {
  const match = await prisma.match.findUnique({
    where: { id: matchId },
  });
  if (!match) {
    return null;
  }

  const inningsRows = await prisma.innings.findMany({
    where: { matchId: match.id, cycle: match.currentCycle },
    orderBy: { inningsNumber: 'asc' },
    include: {
      balls: {
        orderBy: { seq: 'asc' },
      },
    },
  });

  const innings = inningsRows.map((inn) =>
    deriveInningsScorecard(
      {
        id: inn.id,
        inningsNumber: inn.inningsNumber,
        battingTeam: inn.battingTeam,
        bowlingTeam: inn.bowlingTeam,
        status: inn.status,
        targetRuns: inn.targetRuns,
      },
      inn.balls.map(toBallEventDto),
    ),
  );

  return {
    id: match.id,
    title: match.title,
    format: match.format,
    teamA: match.teamA,
    teamB: match.teamB,
    teamAShort: match.teamAShort,
    teamBShort: match.teamBShort,
    venue: match.venue,
    oversLimit: match.oversLimit,
    status: match.status,
    currentInningsNumber: match.currentInningsNumber,
    currentCycle: match.currentCycle,
    lastSeq: match.lastSeq,
    resultText: match.resultText,
    innings,
  };
}

export async function listAllMatches(): Promise<MatchSummaryDto[]> {
  await ensureDemoMatch();
  const rows = await prisma.match.findMany({
    orderBy: { createdAt: 'asc' },
    select: { id: true },
  });

  const results: MatchSummaryDto[] = [];
  for (const row of rows) {
    const summary = await buildMatchSummary(row.id);
    if (summary) results.push(summary);
  }
  return results;
}

export async function getMatchDetailById(
  matchId: string,
): Promise<MatchDetailDto | null> {
  if (matchId === DEMO_MATCH_ID) {
    await ensureDemoMatch();
  }

  const summary = await buildMatchSummary(matchId);
  if (!summary) {
    return null;
  }

  const recentRows = await prisma.ballEvent.findMany({
    where: { matchId, cycle: summary.currentCycle },
    orderBy: { seq: 'desc' },
    take: 24,
  });

  return {
    ...summary,
    recentBalls: recentRows.reverse().map(toBallEventDto),
  };
}

export async function getMatchBallsSince(
  matchId: string,
  sinceSeq: number,
): Promise<BallEventDto[]> {
  if (matchId === DEMO_MATCH_ID) {
    await ensureDemoMatch();
  }

  const matchExists = await prisma.match.findUnique({
    where: { id: matchId },
    select: { id: true },
  });
  if (!matchExists) {
    throw new NotFoundError(`Match '${matchId}' not found`);
  }

  const rows = await prisma.ballEvent.findMany({
    where: {
      matchId,
      seq: { gt: sinceSeq },
    },
    orderBy: { seq: 'asc' },
  });

  return rows.map(toBallEventDto);
}

export interface RecordedBallOutcome {
  ball: BallEventDto;
  overCompleted: boolean;
  completedOverNumber: number | null;
  inningsCompleted: boolean;
  matchCompleted: boolean;
}

export async function recordDeliveryTransaction(
  matchId: string,
  input: RecordBallInput,
  options: { loopOnComplete?: boolean } = {},
): Promise<RecordedBallOutcome> {
  if (matchId === DEMO_MATCH_ID) {
    await ensureDemoMatch();
  }

  return withMatchWriteLock(matchId, () =>
    prisma.$transaction(async (tx) => {
    let match = await tx.match.findUnique({
      where: { id: matchId },
    });

    if (!match) {
      throw new NotFoundError(`Match '${matchId}' not found`);
    }

    if (match.status === 'completed') {
      if (!options.loopOnComplete) {
        throw new BadRequestError(
          'MATCH_COMPLETED',
          'This match has already completed.',
        );
      }

      const nextCycle = match.currentCycle + 1;
      match = await tx.match.update({
        where: { id: match.id },
        data: {
          status: 'live',
          currentInningsNumber: 1,
          currentCycle: nextCycle,
          resultText: null,
        },
      });

      await tx.innings.create({
        data: {
          matchId: match.id,
          cycle: nextCycle,
          inningsNumber: 1,
          battingTeam: match.teamA,
          bowlingTeam: match.teamB,
          status: 'live',
        },
      });
    }

    const activeInnings = await tx.innings.findUnique({
      where: {
        matchId_cycle_inningsNumber: {
          matchId: match.id,
          cycle: match.currentCycle,
          inningsNumber: match.currentInningsNumber,
        },
      },
      include: {
        balls: {
          orderBy: { seq: 'asc' },
        },
      },
    });

    if (!activeInnings || activeInnings.status !== 'live') {
      throw new BadRequestError(
        'NO_LIVE_INNINGS',
        'There is no live innings currently active for this match.',
      );
    }

    const priorBalls = activeInnings.balls;
    let currentLegalBalls = 0;
    let currentWickets = 0;
    let currentTotalRuns = 0;

    for (const b of priorBalls) {
      if (b.isLegal) currentLegalBalls += 1;
      if (b.isWicket) currentWickets += 1;
      currentTotalRuns += b.totalRuns;
    }

    const computed = computeDeliveryOutcome(input, currentLegalBalls);
    const nextSeq = match.lastSeq + 1;

    const createdBall = await tx.ballEvent.create({
      data: {
        matchId: match.id,
        inningsId: activeInnings.id,
        cycle: match.currentCycle,
        inningsNumber: activeInnings.inningsNumber,
        seq: nextSeq,
        overNumber: computed.overNumber,
        ballInOver: computed.ballInOver,
        overDisplay: computed.overDisplay,
        batter: input.batter,
        nonStriker: input.nonStriker,
        bowler: input.bowler,
        runsOffBat: computed.runsOffBat,
        extras: computed.extras,
        extraType: computed.extraType,
        totalRuns: computed.totalRuns,
        isLegal: computed.isLegal,
        isBoundary: computed.isBoundary,
        isWicket: computed.isWicket,
        wicketType: computed.wicketType,
        dismissedBatter: computed.dismissedBatter,
        commentary: input.commentary ?? null,
      },
    });

    const newLegalBalls = currentLegalBalls + (computed.isLegal ? 1 : 0);
    const newWickets = currentWickets + (computed.isWicket ? 1 : 0);
    const newTotalRuns = currentTotalRuns + computed.totalRuns;
    const maxLegalBalls = match.oversLimit * 6;

    const overCompleted = computed.isLegal && newLegalBalls % 6 === 0;
    const completedOverNumber = overCompleted ? computed.overNumber : null;

    let inningsCompleted = false;
    let matchCompleted = false;

    if (activeInnings.inningsNumber === 1) {
      const innings1Ended =
        newLegalBalls >= maxLegalBalls || newWickets >= 10;

      if (innings1Ended) {
        inningsCompleted = true;
        await tx.innings.update({
          where: { id: activeInnings.id },
          data: { status: 'completed' },
        });

        await tx.innings.create({
          data: {
            matchId: match.id,
            cycle: match.currentCycle,
            inningsNumber: 2,
            battingTeam: match.teamB,
            bowlingTeam: match.teamA,
            status: 'live',
            targetRuns: newTotalRuns + 1,
          },
        });

        await tx.match.update({
          where: { id: match.id },
          data: {
            lastSeq: nextSeq,
            currentInningsNumber: 2,
          },
        });
      } else {
        await tx.match.update({
          where: { id: match.id },
          data: { lastSeq: nextSeq },
        });
      }
    } else {
      const target = activeInnings.targetRuns;
      const targetChased = target !== null && newTotalRuns >= target;
      const innings2Ended =
        targetChased || newLegalBalls >= maxLegalBalls || newWickets >= 10;

      if (innings2Ended) {
        inningsCompleted = true;
        matchCompleted = true;
        await tx.innings.update({
          where: { id: activeInnings.id },
          data: { status: 'completed' },
        });

        let resultText = 'Match completed';
        if (target !== null) {
          const innings1Total = target - 1;
          if (newTotalRuns > innings1Total) {
            const wicketsRemaining = Math.max(0, 10 - newWickets);
            resultText = `${activeInnings.battingTeam} won by ${wicketsRemaining} wicket${wicketsRemaining === 1 ? '' : 's'}`;
          } else if (newTotalRuns === innings1Total) {
            resultText = 'Match tied';
          } else {
            const margin = innings1Total - newTotalRuns;
            resultText = `${activeInnings.bowlingTeam} won by ${margin} run${margin === 1 ? '' : 's'}`;
          }
        }

        await tx.match.update({
          where: { id: match.id },
          data: {
            lastSeq: nextSeq,
            status: 'completed',
            resultText,
          },
        });
      } else {
        await tx.match.update({
          where: { id: match.id },
          data: { lastSeq: nextSeq },
        });
      }
    }

    return {
      ball: toBallEventDto(createdBall),
      overCompleted,
      completedOverNumber,
      inningsCompleted,
      matchCompleted,
    };
    }),
  );
}
