import type { NextFunction, Request, Response } from 'express';
import type { SendChatMessageInput } from '@krikbuzz/shared';
import { UnauthorizedError } from '../../utils/errors.js';
import { getMatchChatMessages, postMatchChatMessage } from './chat.service.js';

export async function handlePostChatMessage(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    if (!req.user) {
      throw new UnauthorizedError('Authentication required');
    }
    const matchId = String(req.params.id ?? '');
    const { content } = req.body as SendChatMessageInput;
    const message = await postMatchChatMessage({
      matchId,
      user: req.user,
      content,
    });
    res.status(201).json({ message });
  } catch (err) {
    next(err);
  }
}

export async function handleGetChatMessages(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const matchId = String(req.params.id ?? '');
    const rawLimit = Number(req.query.limit ?? 50);
    const limit = Number.isFinite(rawLimit) ? rawLimit : 50;
    const messages = await getMatchChatMessages(matchId, limit);
    res.status(200).json({ matchId, messages });
  } catch (err) {
    next(err);
  }
}
