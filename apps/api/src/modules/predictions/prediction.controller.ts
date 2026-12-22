import type { NextFunction, Request, Response } from 'express';
import type { CreatePredictionInput } from '@krikbuzz/shared';
import { UnauthorizedError } from '../../utils/errors.js';
import {
  getMatchLeaderboard,
  getUserMatchPredictions,
  submitPrediction,
} from './prediction.service.js';

export async function handleCreatePrediction(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    if (!req.user) {
      throw new UnauthorizedError('Authentication required');
    }
    const matchId = String(req.params.id ?? '');
    const prediction = await submitPrediction(
      matchId,
      req.user.id,
      req.body as CreatePredictionInput,
    );
    res.status(201).json({ prediction });
  } catch (err) {
    next(err);
  }
}

export async function handleGetLeaderboard(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const matchId = String(req.params.id ?? '');
    const leaderboard = await getMatchLeaderboard(matchId);
    res.status(200).json({ matchId, leaderboard });
  } catch (err) {
    next(err);
  }
}

export async function handleGetMyPredictions(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    if (!req.user) {
      throw new UnauthorizedError('Authentication required');
    }
    const matchId = String(req.params.id ?? '');
    const predictions = await getUserMatchPredictions(matchId, req.user.id);
    res.status(200).json({ matchId, predictions });
  } catch (err) {
    next(err);
  }
}
