import type {
  BallEventDto,
  BatterStat,
  BowlerStat,
  ExtraType,
  InningsScorecard,
  RecordBallInput,
  WicketType,
} from '@krikbuzz/shared';
import { BadRequestError } from '../../utils/errors.js';

export function formatOvers(legalBalls: number): string {
  const completedOvers = Math.floor(legalBalls / 6);
  const ballsInOver = legalBalls % 6;
  return `${completedOvers}.${ballsInOver}`;
}

export interface ComputedDelivery {
  overNumber: number;
  ballInOver: number;
  overDisplay: string;
  runsOffBat: number;
  extras: number;
  extraType: ExtraType;
  totalRuns: number;
  isLegal: boolean;
  isBoundary: boolean;
  isWicket: boolean;
  wicketType: WicketType | null;
  dismissedBatter: string | null;
}

export function computeDeliveryOutcome(
  input: RecordBallInput,
  currentLegalBalls: number,
): ComputedDelivery {
  const overIndex = Math.floor(currentLegalBalls / 6);
  const overNumber = overIndex + 1;
  const ballInOver = (currentLegalBalls % 6) + 1;
  const overDisplay = `${overIndex}.${ballInOver}`;

  let isLegal = true;
  let runsOffBat = input.runsOffBat;
  let extras = 0;

  switch (input.extraType) {
    case 'none': {
      isLegal = true;
      extras = 0;
      break;
    }
    case 'wide': {
      isLegal = false;
      runsOffBat = 0;
      extras = 1 + input.extraRuns;
      break;
    }
    case 'no_ball': {
      isLegal = false;
      extras = 1 + input.extraRuns;
      break;
    }
    case 'bye':
    case 'leg_bye': {
      isLegal = true;
      runsOffBat = 0;
      extras = input.extraRuns > 0 ? input.extraRuns : 1;
      break;
    }
  }

  if (input.isWicket && !input.wicketType) {
    throw new BadRequestError(
      'INVALID_WICKET_PAYLOAD',
      'wicketType is required when isWicket is true',
    );
  }

  const totalRuns = runsOffBat + extras;
  const isBoundary = runsOffBat === 4 || runsOffBat === 6;

  return {
    overNumber,
    ballInOver,
    overDisplay,
    runsOffBat,
    extras,
    extraType: input.extraType,
    totalRuns,
    isLegal,
    isBoundary,
    isWicket: input.isWicket,
    wicketType: input.isWicket ? (input.wicketType ?? 'caught') : null,
    dismissedBatter: input.isWicket
      ? (input.dismissedBatter ?? input.batter)
      : null,
  };
}

export interface InningsMetaInput {
  id: string;
  inningsNumber: number;
  battingTeam: string;
  bowlingTeam: string;
  status: string;
  targetRuns: number | null;
}

export function deriveInningsScorecard(
  innings: InningsMetaInput,
  balls: BallEventDto[],
): InningsScorecard {
  let totalRuns = 0;
  let wickets = 0;
  let legalBalls = 0;
  let wides = 0;
  let noBalls = 0;
  let byes = 0;
  let legByes = 0;

  const battersMap = new Map<
    string,
    {
      runs: number;
      balls: number;
      fours: number;
      sixes: number;
      isOut: boolean;
      dismissal: string | null;
    }
  >();

  const bowlersMap = new Map<
    string,
    {
      legalBalls: number;
      runsConceded: number;
      wickets: number;
    }
  >();

  const ensureBatter = (name: string) => {
    let entry = battersMap.get(name);
    if (!entry) {
      entry = {
        runs: 0,
        balls: 0,
        fours: 0,
        sixes: 0,
        isOut: false,
        dismissal: null,
      };
      battersMap.set(name, entry);
    }
    return entry;
  };

  const ensureBowler = (name: string) => {
    let entry = bowlersMap.get(name);
    if (!entry) {
      entry = { legalBalls: 0, runsConceded: 0, wickets: 0 };
      bowlersMap.set(name, entry);
    }
    return entry;
  };

  for (const ball of balls) {
    totalRuns += ball.totalRuns;
    if (ball.isLegal) {
      legalBalls += 1;
    }
    if (ball.isWicket) {
      wickets += 1;
    }

    switch (ball.extraType) {
      case 'wide':
        wides += ball.extras;
        break;
      case 'no_ball':
        noBalls += ball.extras;
        break;
      case 'bye':
        byes += ball.extras;
        break;
      case 'leg_bye':
        legByes += ball.extras;
        break;
    }

    const batterEntry = ensureBatter(ball.batter);
    ensureBatter(ball.nonStriker);

    batterEntry.runs += ball.runsOffBat;
    if (ball.extraType !== 'wide') {
      batterEntry.balls += 1;
    }
    if (ball.runsOffBat === 4) {
      batterEntry.fours += 1;
    } else if (ball.runsOffBat === 6) {
      batterEntry.sixes += 1;
    }

    if (ball.isWicket) {
      const dismissedName = ball.dismissedBatter ?? ball.batter;
      const dismissedEntry = ensureBatter(dismissedName);
      dismissedEntry.isOut = true;
      dismissedEntry.dismissal = `${ball.wicketType ?? 'out'} b ${ball.bowler}`;
    }

    const bowlerEntry = ensureBowler(ball.bowler);
    if (ball.isLegal) {
      bowlerEntry.legalBalls += 1;
    }
    if (ball.extraType !== 'bye' && ball.extraType !== 'leg_bye') {
      bowlerEntry.runsConceded += ball.totalRuns;
    }
    if (ball.isWicket && ball.wicketType !== 'run_out') {
      bowlerEntry.wickets += 1;
    }
  }

  const battingCard: BatterStat[] = Array.from(battersMap.entries()).map(
    ([name, stat]) => ({
      name,
      runs: stat.runs,
      balls: stat.balls,
      fours: stat.fours,
      sixes: stat.sixes,
      strikeRate:
        stat.balls > 0 ? Number(((stat.runs / stat.balls) * 100).toFixed(2)) : 0,
      isOut: stat.isOut,
      dismissal: stat.dismissal,
    }),
  );

  const bowlingCard: BowlerStat[] = Array.from(bowlersMap.entries()).map(
    ([name, stat]) => ({
      name,
      overs: formatOvers(stat.legalBalls),
      legalBalls: stat.legalBalls,
      runsConceded: stat.runsConceded,
      wickets: stat.wickets,
      economy:
        stat.legalBalls > 0
          ? Number(((stat.runsConceded / stat.legalBalls) * 6).toFixed(2))
          : 0,
    }),
  );

  const totalExtras = wides + noBalls + byes + legByes;
  const runRate =
    legalBalls > 0 ? Number(((totalRuns / legalBalls) * 6).toFixed(2)) : 0;

  return {
    id: innings.id,
    inningsNumber: innings.inningsNumber,
    battingTeam: innings.battingTeam,
    bowlingTeam: innings.bowlingTeam,
    status: innings.status,
    targetRuns: innings.targetRuns,
    totalRuns,
    wickets,
    legalBalls,
    overs: formatOvers(legalBalls),
    runRate,
    extras: {
      total: totalExtras,
      wides,
      noBalls,
      byes,
      legByes,
    },
    battingCard,
    bowlingCard,
  };
}
