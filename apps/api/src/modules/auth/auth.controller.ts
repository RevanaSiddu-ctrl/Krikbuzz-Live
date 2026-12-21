import type { NextFunction, Request, Response } from 'express';
import type { LoginInput, SignupInput } from '@krikbuzz/shared';
import { UnauthorizedError } from '../../utils/errors.js';
import { getAuthenticatedProfile, loginUser, signupFan } from './auth.service.js';

export async function handleSignup(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const result = await signupFan(req.body as SignupInput);
    res.status(201).json(result);
  } catch (err) {
    next(err);
  }
}

export async function handleLogin(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const result = await loginUser(req.body as LoginInput);
    res.status(200).json(result);
  } catch (err) {
    next(err);
  }
}

export async function handleMe(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    if (!req.user) {
      throw new UnauthorizedError('Authentication required');
    }
    const user = await getAuthenticatedProfile(req.user.id);
    res.status(200).json({ user });
  } catch (err) {
    next(err);
  }
}
