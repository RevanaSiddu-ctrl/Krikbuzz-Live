import {
  deriveInningsScorecard,
  type BallEventDto,
  type MatchDetailDto,
} from '@krikbuzz/shared';

export type WsConnectionStatus =
  | 'connecting'
  | 'live'
  | 'reconnecting'
  | 'disconnected';

export type InteractiveTab = 'ask' | 'predictions';

export interface AskThreadEntry {
  id: string;
  question: string;
  answer: string;
}

export interface OverFeedGroup {
  key: string;
  inningsNumber: number;
  overNumber: number;
  overRuns: number;
  overWickets: number;
  ballsNewestFirst: BallEventDto[];
  timelineOldestFirst: BallEventDto[];
}

/** Builds a concise deterministic summary pulse from live innings and latest ball data. */
export function buildLiveCommentaryPulse(
  match: MatchDetailDto,
  activeInnings: MatchDetailDto['innings'][number] | undefined,
  latestBall: BallEventDto | undefined,
): string {
  if (!activeInnings) {
    return `${match.title} is awaiting its opening delivery at ${match.venue}.`;
  }

  const parts: string[] = [
    `${activeInnings.battingTeam} are ${activeInnings.totalRuns}/${activeInnings.wickets} in ${activeInnings.overs}/${match.oversLimit} overs (RR ${activeInnings.runRate.toFixed(2)}).`,
  ];

  if (match.resultText) {
    parts.push(`Result: ${match.resultText}.`);
  } else if (activeInnings.targetRuns !== null) {
    const needed = Math.max(
      0,
      activeInnings.targetRuns - activeInnings.totalRuns,
    );
    parts.push(
      `Chasing ${activeInnings.targetRuns} — ${needed} run${needed === 1 ? '' : 's'} required.`,
    );
  }

  const notOutBatters = activeInnings.battingCard
    .filter((b) => !b.isOut)
    .slice(0, 2);
  if (notOutBatters.length > 0) {
    parts.push(
      `At the crease: ${notOutBatters.map((b) => `${b.name} ${b.runs}*(${b.balls})`).join(', ')}.`,
    );
  }

  if (latestBall?.commentary) {
    parts.push(`Latest ball: ${latestBall.commentary}`);
  }

  return parts.join(' ');
}

export function getBallBadgeStyle(ball: BallEventDto): string {
  if (ball.isWicket) {
    return 'bg-red-500/15 text-red-300 ring-1 ring-red-500/40';
  }
  if (ball.runsOffBat === 6) {
    return 'bg-[#A3E635] text-[#0B0E0C] ring-1 ring-[#A3E635]/60';
  }
  if (ball.runsOffBat === 4) {
    return 'bg-[#A3E635]/15 text-[#A3E635] ring-1 ring-[#A3E635]/40';
  }
  if (ball.extraType !== 'none') {
    return 'bg-sky-500/15 text-sky-300 ring-1 ring-sky-500/35';
  }
  if (ball.runsOffBat === 0) {
    return 'bg-[#171E18] text-zinc-500 ring-1 ring-[#253027]';
  }
  return 'bg-[#1B241C] text-zinc-200 ring-1 ring-[#2A382C]';
}

export function getBallBadgeText(ball: BallEventDto): string {
  if (ball.isWicket) return 'W';
  if (ball.extraType === 'wide') return `${ball.extras}wd`;
  if (ball.extraType === 'no_ball') return `${ball.totalRuns}nb`;
  if (ball.extraType === 'bye') return `${ball.extras}b`;
  if (ball.extraType === 'leg_bye') return `${ball.extras}lb`;
  if (ball.runsOffBat === 0) return '•';
  return String(ball.runsOffBat);
}

/** Groups balls newest-first by innings + over while tracking an oldest-first over summary strip. */
export function groupBallsByOver(
  ballsNewestFirst: BallEventDto[],
): OverFeedGroup[] {
  const groups: OverFeedGroup[] = [];
  const groupMap = new Map<string, OverFeedGroup>();

  for (const ball of ballsNewestFirst) {
    const key = `${ball.inningsNumber}-${ball.overNumber}`;
    let group = groupMap.get(key);
    if (!group) {
      group = {
        key,
        inningsNumber: ball.inningsNumber,
        overNumber: ball.overNumber,
        overRuns: 0,
        overWickets: 0,
        ballsNewestFirst: [],
        timelineOldestFirst: [],
      };
      groupMap.set(key, group);
      groups.push(group);
    }
    group.ballsNewestFirst.push(ball);
    group.overRuns += ball.totalRuns;
    if (ball.isWicket) group.overWickets += 1;
  }

  for (const group of groups) {
    group.timelineOldestFirst = [...group.ballsNewestFirst].reverse();
  }

  return groups;
}

/**
 * Re-derives live innings scorecards immediately in memory when a WebSocket
 * ball arrives so runs, wickets, overs, RR, batting, and bowling update in 0ms.
 */
export function applyBallsToMatchDetail(
  match: MatchDetailDto,
  allBalls: BallEventDto[],
): { match: MatchDetailDto; needsServerMetadataSync: boolean } {
  if (allBalls.length === 0) {
    return { match, needsServerMetadataSync: false };
  }

  const latestBall = allBalls[allBalls.length - 1]!;
  if (latestBall.cycle > match.currentCycle) {
    return { match, needsServerMetadataSync: true };
  }

  const cycleBalls = allBalls.filter((b) => b.cycle === match.currentCycle);
  const maxSeq = Math.max(match.lastSeq, latestBall.seq);

  const updatedInnings = match.innings.map((inn) => {
    const innBalls = cycleBalls.filter(
      (b) => b.inningsNumber === inn.inningsNumber,
    );
    return deriveInningsScorecard(
      {
        id: inn.id,
        inningsNumber: inn.inningsNumber,
        battingTeam: inn.battingTeam,
        bowlingTeam: inn.bowlingTeam,
        status: inn.status,
        targetRuns: inn.targetRuns,
      },
      innBalls,
    );
  });

  const needsInningsSync = !match.innings.some(
    (inn) => inn.inningsNumber === latestBall.inningsNumber,
  );
  const activeDerived = updatedInnings.find(
    (i) => i.inningsNumber === latestBall.inningsNumber,
  );
  const maybeEnded =
    activeDerived !== undefined &&
    (activeDerived.legalBalls >= match.oversLimit * 6 ||
      activeDerived.wickets >= 10 ||
      (activeDerived.targetRuns !== null &&
        activeDerived.totalRuns >= activeDerived.targetRuns));

  return {
    match: {
      ...match,
      lastSeq: maxSeq,
      currentInningsNumber: Math.max(
        match.currentInningsNumber,
        latestBall.inningsNumber,
      ),
      innings: updatedInnings,
    },
    needsServerMetadataSync: needsInningsSync || maybeEnded,
  };
}
