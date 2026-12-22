import {
  deriveInningsScorecard,
  formatOvers,
  type ExtraType,
  type RecordBallInput,
  type WicketType,
} from '@krikbuzz/shared';
import { BadRequestError } from '../../utils/errors.js';

export { deriveInningsScorecard, formatOvers };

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
