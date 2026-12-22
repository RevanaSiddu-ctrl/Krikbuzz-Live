import type { NextFunction, Request, Response } from 'express';
import { ballsQuerySchema, type RecordBallInput } from '@krikbuzz/shared';
import { ValidationError } from '../../utils/errors.js';
import {
  getBallsSince,
  getMatchById,
  getMatches,
  recordBall,
} from './match.service.js';
import { simulateMatchDelivery } from '../realtime/demoSimulator.js';

export async function handleListMatches(
  _req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const matches = await getMatches();
    res.status(200).json({ matches });
  } catch (err) {
    next(err);
  }
}

export async function handleGetMatch(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const matchId = String(req.params.id ?? '');
    const match = await getMatchById(matchId);
    res.status(200).json({ match });
  } catch (err) {
    next(err);
  }
}

export async function handleGetMatchBalls(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const matchId = String(req.params.id ?? '');
    const parsed = ballsQuerySchema.safeParse({ since: req.query.since ?? 0 });
    if (!parsed.success) {
      throw new ValidationError(
        parsed.error.issues[0]?.message ?? 'Invalid since query parameter',
      );
    }

    const balls = await getBallsSince(matchId, parsed.data.since);
    res.status(200).json({
      matchId,
      since: parsed.data.since,
      balls,
    });
  } catch (err) {
    next(err);
  }
}

export async function handleRecordBall(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const matchId = String(req.params.id ?? '');
    const outcome = await recordBall(matchId, req.body as RecordBallInput);
    res.status(201).json(outcome);
  } catch (err) {
    next(err);
  }
}

export async function handleSimulateMatch(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const matchId = String(req.params.id ?? '');
    const outcome = await simulateMatchDelivery(matchId);
    res.status(201).json(outcome);
  } catch (err) {
    next(err);
  }
}
