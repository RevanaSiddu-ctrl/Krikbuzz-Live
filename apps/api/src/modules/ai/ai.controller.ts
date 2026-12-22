import type { NextFunction, Request, Response } from 'express';
import type { AskMatchInput, AskMatchResponse } from '@krikbuzz/shared';
import { askMatchQuestion } from './askMatch.service.js';

export async function handleAskMatch(
  req: Request,
  res: Response<AskMatchResponse>,
  next: NextFunction,
): Promise<void> {
  try {
    const matchId = String(req.params.id ?? '');
    const { question } = req.body as AskMatchInput;
    const answer = await askMatchQuestion(matchId, question);
    res.status(200).json({ answer });
  } catch (err) {
    next(err);
  }
}
