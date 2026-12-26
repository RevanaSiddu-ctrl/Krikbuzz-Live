import type { NextFunction, Request, Response } from 'express';
import type {
  ForgotPasswordInput,
  GoogleAuthInput,
  LoginInput,
  ResendVerificationInput,
  ResetPasswordInput,
  SetPasswordInput,
  SignupInput,
  VerifyEmailInput,
} from '@krikbuzz/shared';
import { config } from '../../config/env.js';
import { UnauthorizedError } from '../../utils/errors.js';
import {
  getAuthenticatedProfile,
  loginUser,
  loginWithGoogle,
  requestPasswordReset,
  resendVerificationEmail,
  resetPasswordWithToken,
  setAccountPassword,
  signupFan,
  verifyEmailWithToken,
} from './auth.service.js';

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

export async function handleGoogleAuth(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const { idToken } = req.body as GoogleAuthInput;
    const result = await loginWithGoogle(idToken);
    res.status(200).json(result);
  } catch (err) {
    next(err);
  }
}

export async function handleVerifyEmail(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const { token } = req.body as VerifyEmailInput;
    const result = await verifyEmailWithToken(token);
    res.status(200).json(result);
  } catch (err) {
    next(err);
  }
}

export async function handleResendVerification(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const { email } = req.body as ResendVerificationInput;
    const result = await resendVerificationEmail(email);
    res.status(200).json(result);
  } catch (err) {
    next(err);
  }
}

export async function handleForgotPassword(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const { email } = req.body as ForgotPasswordInput;
    const result = await requestPasswordReset(email);
    res.status(200).json(result);
  } catch (err) {
    next(err);
  }
}

export async function handleResetPassword(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const result = await resetPasswordWithToken(req.body as ResetPasswordInput);
    res.status(200).json(result);
  } catch (err) {
    next(err);
  }
}

export function handleAuthConfig(_req: Request, res: Response): void {
  res.status(200).json({
    googleEnabled: Boolean(config.GOOGLE_CLIENT_ID),
    googleClientId: config.GOOGLE_CLIENT_ID ?? null,
    emailConfigured: Boolean(config.RESEND_API_KEY),
  });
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
    const profile = await getAuthenticatedProfile(req.user.id);
    res.status(200).json(profile);
  } catch (err) {
    next(err);
  }
}

export async function handleSetPassword(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    if (!req.user) {
      throw new UnauthorizedError('Authentication required');
    }
    const result = await setAccountPassword(req.user.id, req.body as SetPasswordInput);
    res.status(200).json(result);
  } catch (err) {
    next(err);
  }
}
