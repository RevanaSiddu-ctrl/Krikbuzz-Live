import type { RecordBallInput } from '@krikbuzz/shared';
import { NotFoundError } from '../../utils/errors.js';
import { getFixtureForCycle, getTeamSquad } from '../matches/fixtures.js';
import {
  DEMO_MATCH_ID,
  ensureDemoMatch,
  getMatchDetailById,
  syncDemoOversLimitForSimulator,
} from '../matches/match.repository.js';
import { recordBall, type RecordedBallOutcome } from '../matches/match.service.js';

interface SimulatorState {
  strikerIdx: number;
  nonStrikerIdx: number;
  nextBatterIdx: number;
  bowlerIdx: number;
  lastCycle: number;
  lastInnings: number;
}

const matchStates = new Map<string, SimulatorState>();

function getOrCreateState(matchId: string): SimulatorState {
  let s = matchStates.get(matchId);
  if (!s) {
    s = {
      strikerIdx: 0,
      nonStrikerIdx: 1,
      nextBatterIdx: 2,
      bowlerIdx: 0,
      lastCycle: 1,
      lastInnings: 1,
    };
    matchStates.set(matchId, s);
  }
  return s;
}

function resetInningsLineup(
  s: SimulatorState,
  cycle: number,
  inningsNumber: number,
): void {
  s.strikerIdx = 0;
  s.nonStrikerIdx = 1;
  s.nextBatterIdx = 2;
  s.bowlerIdx = 0;
  s.lastCycle = cycle;
  s.lastInnings = inningsNumber;
}

function generateRealisticDelivery(
  batter: string,
  nonStriker: string,
  bowler: string,
): RecordBallInput {
  const roll = Math.random();

  if (roll < 0.30) {
    return {
      batter,
      nonStriker,
      bowler,
      runsOffBat: 0,
      extraType: 'none',
      extraRuns: 0,
      isWicket: false,
    };
  }
  if (roll < 0.62) {
    return {
      batter,
      nonStriker,
      bowler,
      runsOffBat: 1,
      extraType: 'none',
      extraRuns: 0,
      isWicket: false,
    };
  }
  if (roll < 0.72) {
    return {
      batter,
      nonStriker,
      bowler,
      runsOffBat: 2,
      extraType: 'none',
      extraRuns: 0,
      isWicket: false,
    };
  }
  if (roll < 0.84) {
    return {
      batter,
      nonStriker,
      bowler,
      runsOffBat: 4,
      extraType: 'none',
      extraRuns: 0,
      isWicket: false,
    };
  }
  if (roll < 0.90) {
    return {
      batter,
      nonStriker,
      bowler,
      runsOffBat: 6,
      extraType: 'none',
      extraRuns: 0,
      isWicket: false,
    };
  }
  if (roll < 0.93) {
    return {
      batter,
      nonStriker,
      bowler,
      runsOffBat: 0,
      extraType: 'wide',
      extraRuns: 0,
      isWicket: false,
    };
  }
  if (roll < 0.95) {
    return {
      batter,
      nonStriker,
      bowler,
      runsOffBat: 1,
      extraType: 'no_ball',
      extraRuns: 0,
      isWicket: false,
    };
  }
  if (roll < 0.965) {
    return {
      batter,
      nonStriker,
      bowler,
      runsOffBat: 0,
      extraType: 'leg_bye',
      extraRuns: 1,
      isWicket: false,
    };
  }

  return {
    batter,
    nonStriker,
    bowler,
    runsOffBat: 0,
    extraType: 'none',
    extraRuns: 0,
    isWicket: true,
    wicketType: Math.random() < 0.5 ? 'caught' : 'bowled',
    dismissedBatter: batter,
  };
}

/**
 * Simulates and persists one realistic cricket delivery for the specified match.
 * Used both by the continuous `demo` background loop and the admin-only
 * `POST /api/matches/:id/simulate` contract endpoint.
 */
export async function simulateMatchDelivery(
  matchId: string,
): Promise<RecordedBallOutcome> {
  if (matchId === DEMO_MATCH_ID) {
    await ensureDemoMatch();
  }
  const match = await getMatchDetailById(matchId);
  if (!match) {
    throw new NotFoundError(`Match "${matchId}" was not found`);
  }

  const s = getOrCreateState(matchId);
  const isStartingNewCycle = match.status === 'completed';
  const effectiveCycle = isStartingNewCycle
    ? match.currentCycle + 1
    : match.currentCycle;
  const effectiveInnings = isStartingNewCycle ? 1 : match.currentInningsNumber;

  if (effectiveCycle !== s.lastCycle || effectiveInnings !== s.lastInnings) {
    resetInningsLineup(s, effectiveCycle, effectiveInnings);
  }

  const fixtureForBall =
    isStartingNewCycle && matchId === DEMO_MATCH_ID
      ? getFixtureForCycle(effectiveCycle)
      : match;
  const battingTeam =
    effectiveInnings === 1 ? fixtureForBall.teamA : fixtureForBall.teamB;
  const bowlingTeam =
    effectiveInnings === 1 ? fixtureForBall.teamB : fixtureForBall.teamA;
  const batters = getTeamSquad(battingTeam).batters;
  const bowlers = getTeamSquad(bowlingTeam).bowlers;

  const batter = batters[s.strikerIdx] ?? batters[0]!;
  const nonStriker = batters[s.nonStrikerIdx] ?? batters[1]!;
  const bowler = bowlers[s.bowlerIdx % bowlers.length] ?? bowlers[0]!;

  const input = generateRealisticDelivery(batter, nonStriker, bowler);
  const outcome = await recordBall(matchId, input, {
    loopOnComplete: matchId === DEMO_MATCH_ID,
  });

  if (outcome.inningsCompleted) {
    resetInningsLineup(
      s,
      outcome.ball.cycle,
      outcome.ball.inningsNumber === 1 ? 2 : 1,
    );
    return outcome;
  }

  if (outcome.ball.isWicket) {
    s.strikerIdx = Math.min(s.nextBatterIdx, batters.length - 1);
    s.nextBatterIdx = Math.min(s.nextBatterIdx + 1, batters.length - 1);
  } else if (outcome.ball.runsOffBat % 2 === 1) {
    const tmp = s.strikerIdx;
    s.strikerIdx = s.nonStrikerIdx;
    s.nonStrikerIdx = tmp;
  }

  if (outcome.overCompleted) {
    const tmp = s.strikerIdx;
    s.strikerIdx = s.nonStrikerIdx;
    s.nonStrikerIdx = tmp;
    s.bowlerIdx = (s.bowlerIdx + 1) % bowlers.length;
  }

  return outcome;
}

import { config } from '../../config/env.js';
import { tryAcquireDemoSimulatorLease } from './realtimeBus.js';

export async function generateNextDemoBall(): Promise<void> {
  await simulateMatchDelivery(DEMO_MATCH_ID);
}

export interface DemoSimulatorHandle {
  stop: () => void;
}

export interface StartDemoSimulatorOptions {
  intervalMs?: number;
  enabledMode?: 'auto' | 'true' | 'false';
  useLeaderLease?: boolean;
  leaseTtlMs?: number;
  leaseCheck?: (ttlMs: number) => Promise<boolean>;
}

export function startDemoSimulator(
  intervalOrOptions: number | StartDemoSimulatorOptions = 2500,
): DemoSimulatorHandle {
  const options: StartDemoSimulatorOptions =
    typeof intervalOrOptions === 'number'
      ? { intervalMs: intervalOrOptions }
      : intervalOrOptions;

  const intervalMs = options.intervalMs ?? 2500;
  const enabledMode = options.enabledMode ?? config.ENABLE_DEMO_SIMULATOR;
  const useLeaderLease = options.useLeaderLease ?? false;
  const leaseTtlMs = options.leaseTtlMs ?? Math.max(10_000, intervalMs * 4);
  const leaseCheck = options.leaseCheck ?? tryAcquireDemoSimulatorLease;

  if (enabledMode === 'false') {
    console.info(
      '[krikbuzz-simulator] Demo simulator disabled via ENABLE_DEMO_SIMULATOR=false.',
    );
    return { stop: () => undefined };
  }

  let running = false;
  let stopped = false;

  const tick = async () => {
    if (stopped || running) return;
    running = true;
    try {
      if (useLeaderLease) {
        const isLeader = await leaseCheck(leaseTtlMs);
        if (!isLeader) {
          return;
        }
      }
      await generateNextDemoBall();
    } catch (err) {
      console.error(
        '[krikbuzz-simulator] Failed to generate demo delivery:',
        err instanceof Error ? err.message : err,
      );
    } finally {
      running = false;
    }
  };

  // Sync local demo match format to crisp 5-over rotating fixtures on startup
  void syncDemoOversLimitForSimulator();
  const timer = setInterval(() => {
    void tick();
  }, intervalMs);
  timer.unref?.();

  return {
    stop: () => {
      stopped = true;
      clearInterval(timer);
    },
  };
}
