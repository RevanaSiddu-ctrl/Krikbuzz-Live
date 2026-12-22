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
import { DEMO_OVERS_LIMIT, getFixtureForCycle } from './fixtures.js';
import { computeDeliveryOutcome, deriveInningsScorecard } from './scorecard.js';

export const DEMO_MATCH_ID = 'demo';

const matchWriteLocks = new Map<string, Promise<unknown>>();

function withMatchWriteLock<T>(
  matchId: string,
  fn: () => Promise<T>,
): Promise<T> {
  const prev = matchWriteLocks.get(matchId) ?? Promise.resolve();
  const next = prev.then(fn, fn);
  const cleanup = () => {
    if (matchWriteLocks.get(matchId) === tracked) {
      matchWriteLocks.delete(matchId);
    }
  };
  const tracked = next.then(cleanup, cleanup);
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

    const initialFixture = getFixtureForCycle(1);

    await tx.match.create({
      data: {
        id: DEMO_MATCH_ID,
        title: initialFixture.title,
        format: initialFixture.format,
        teamA: initialFixture.teamA,
        teamB: initialFixture.teamB,
        teamAShort: initialFixture.teamAShort,
        teamBShort: initialFixture.teamBShort,
        venue: initialFixture.venue,
        oversLimit: initialFixture.oversLimit,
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
        battingTeam: initialFixture.teamA,
        bowlingTeam: initialFixture.teamB,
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
    orderBy: [{ status: 'desc' }, { createdAt: 'desc' }],
    select: { id: true },
  });

  // Always place the primary live `demo` match first, followed by remaining matches
  rows.sort((a, b) => {
    if (a.id === DEMO_MATCH_ID) return -1;
    if (b.id === DEMO_MATCH_ID) return 1;
    return 0;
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
      if (match.id === DEMO_MATCH_ID) {
        // Archive the finished cycle so /matches retains recent completed match results
        const archiveId = `demo-history-c${match.currentCycle}`;
        const existingArchive = await tx.match.findUnique({
          where: { id: archiveId },
          select: { id: true },
        });

        if (!existingArchive) {
          const completedInnings = await tx.innings.findMany({
            where: { matchId: match.id, cycle: match.currentCycle },
            orderBy: { inningsNumber: 'asc' },
            include: {
              balls: { orderBy: { seq: 'asc' } },
            },
          });

          if (completedInnings.some((inn) => inn.balls.length > 0)) {
            await tx.match.create({
              data: {
                id: archiveId,
                title: match.title,
                format: match.format,
                teamA: match.teamA,
                teamB: match.teamB,
                teamAShort: match.teamAShort,
                teamBShort: match.teamBShort,
                venue: match.venue,
                oversLimit: match.oversLimit,
                status: 'completed',
                currentInningsNumber: match.currentInningsNumber,
                currentCycle: 1,
                lastSeq: completedInnings.reduce(
                  (acc, inn) => acc + inn.balls.length,
                  0,
                ),
                resultText: match.resultText,
              },
            });

            let archiveSeq = 0;
            for (const inn of completedInnings) {
              const createdInn = await tx.innings.create({
                data: {
                  matchId: archiveId,
                  cycle: 1,
                  inningsNumber: inn.inningsNumber,
                  battingTeam: inn.battingTeam,
                  bowlingTeam: inn.bowlingTeam,
                  status: 'completed',
                  targetRuns: inn.targetRuns,
                },
              });

              if (inn.balls.length > 0) {
                await tx.ballEvent.createMany({
                  data: inn.balls.map((b) => {
                    archiveSeq += 1;
                    return {
                      matchId: archiveId,
                      inningsId: createdInn.id,
                      cycle: 1,
                      inningsNumber: b.inningsNumber,
                      seq: archiveSeq,
                      overNumber: b.overNumber,
                      ballInOver: b.ballInOver,
                      overDisplay: b.overDisplay,
                      batter: b.batter,
                      nonStriker: b.nonStriker,
                      bowler: b.bowler,
                      runsOffBat: b.runsOffBat,
                      extras: b.extras,
                      extraType: b.extraType,
                      totalRuns: b.totalRuns,
                      isLegal: b.isLegal,
                      isBoundary: b.isBoundary,
                      isWicket: b.isWicket,
                      wicketType: b.wicketType,
                      dismissedBatter: b.dismissedBatter,
                      commentary: b.commentary,
                    };
                  }),
                });
              }
            }

            // Retain only the 3 most recent archived demo fixtures
            const staleArchives = await tx.match.findMany({
              where: { id: { startsWith: 'demo-history-c' } },
              orderBy: { createdAt: 'desc' },
              skip: 3,
              select: { id: true },
            });
            if (staleArchives.length > 0) {
              const staleIds = staleArchives.map((m) => m.id);
              await tx.ballEvent.deleteMany({ where: { matchId: { in: staleIds } } });
              await tx.innings.deleteMany({ where: { matchId: { in: staleIds } } });
              await tx.match.deleteMany({ where: { id: { in: staleIds } } });
            }
          }
        }

        const nextFixture = getFixtureForCycle(nextCycle);
        match = await tx.match.update({
          where: { id: match.id },
          data: {
            title: nextFixture.title,
            format: nextFixture.format,
            teamA: nextFixture.teamA,
            teamB: nextFixture.teamB,
            teamAShort: nextFixture.teamAShort,
            teamBShort: nextFixture.teamBShort,
            venue: nextFixture.venue,
            oversLimit: nextFixture.oversLimit,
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
            battingTeam: nextFixture.teamA,
            bowlingTeam: nextFixture.teamB,
            status: 'live',
          },
        });
      } else {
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

/**
 * Upgrades an existing pre-existing 20-over local dev `demo` match to the brisk
 * 5-over format so consecutive fixtures complete and rotate every ~2 minutes.
 */
export async function syncDemoOversLimitForSimulator(): Promise<void> {
  await ensureDemoMatch();
  const match = await prisma.match.findUnique({
    where: { id: DEMO_MATCH_ID },
  });
  if (!match || match.oversLimit <= DEMO_OVERS_LIMIT) {
    return;
  }

  await withMatchWriteLock(DEMO_MATCH_ID, () =>
    prisma.$transaction(async (tx) => {
      const current = await tx.match.findUnique({
        where: { id: DEMO_MATCH_ID },
      });
      if (!current || current.oversLimit <= DEMO_OVERS_LIMIT) {
        return;
      }

      const nextCycle = current.currentCycle + 1;
      const nextFixture = getFixtureForCycle(nextCycle);

      await tx.innings.updateMany({
        where: { matchId: DEMO_MATCH_ID, status: 'live' },
        data: { status: 'completed' },
      });

      await tx.match.update({
        where: { id: DEMO_MATCH_ID },
        data: {
          title: nextFixture.title,
          format: nextFixture.format,
          teamA: nextFixture.teamA,
          teamB: nextFixture.teamB,
          teamAShort: nextFixture.teamAShort,
          teamBShort: nextFixture.teamBShort,
          venue: nextFixture.venue,
          oversLimit: nextFixture.oversLimit,
          status: 'live',
          currentInningsNumber: 1,
          currentCycle: nextCycle,
          resultText: null,
        },
      });

      await tx.innings.create({
        data: {
          matchId: DEMO_MATCH_ID,
          cycle: nextCycle,
          inningsNumber: 1,
          battingTeam: nextFixture.teamA,
          bowlingTeam: nextFixture.teamB,
          status: 'live',
        },
      });
    }),
  );
}
