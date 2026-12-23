import type { NextFunction, Request, Response } from 'express';
import type {
  PushPreferencesInput,
  PushSubscriptionInput,
  PushUnsubscribeInput,
} from '@krikbuzz/shared';
import { UnauthorizedError } from '../../utils/errors.js';
import {
  getUserPushStatus,
  getVapidPublicConfig,
  unsubscribeUserPush,
  updateUserPushPreferences,
  upsertUserPushSubscription,
} from './push.service.js';

export function handleGetPushConfig(_req: Request, res: Response): void {
  res.status(200).json(getVapidPublicConfig());
}

export async function handleGetPushStatus(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    if (!req.user) throw new UnauthorizedError('Authentication required');
    const status = await getUserPushStatus(req.user.id);
    res.status(200).json(status);
  } catch (err) {
    next(err);
  }
}

export async function handleSubscribePush(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    if (!req.user) throw new UnauthorizedError('Authentication required');
    const status = await upsertUserPushSubscription(
      req.user.id,
      req.body as PushSubscriptionInput,
    );
    res.status(201).json(status);
  } catch (err) {
    next(err);
  }
}

export async function handleUpdatePushPreferences(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    if (!req.user) throw new UnauthorizedError('Authentication required');
    const status = await updateUserPushPreferences(
      req.user.id,
      req.body as PushPreferencesInput,
    );
    res.status(200).json(status);
  } catch (err) {
    next(err);
  }
}

export async function handleUnsubscribePush(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    if (!req.user) throw new UnauthorizedError('Authentication required');
    const body = (req.body ?? {}) as PushUnsubscribeInput;
    const status = await unsubscribeUserPush(req.user.id, body.endpoint);
    res.status(200).json(status);
  } catch (err) {
    next(err);
  }
}
