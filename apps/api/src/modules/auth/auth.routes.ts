import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import {
  forgotPasswordSchema,
  googleAuthSchema,
  loginSchema,
  resendVerificationSchema,
  resetPasswordSchema,
  setPasswordSchema,
  signupSchema,
  verifyEmailSchema,
} from '@krikbuzz/shared';
import { config } from '../../config/env.js';
import { authenticate } from '../../middleware/auth.js';
import { validateBody } from '../../middleware/validate.js';
import {
  handleAuthConfig,
  handleForgotPassword,
  handleGoogleAuth,
  handleLogin,
  handleMe,
  handleResendVerification,
  handleResetPassword,
  handleSetPassword,
  handleSignup,
  handleVerifyEmail,
} from './auth.controller.js';

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: config.NODE_ENV === 'test' ? 1000 : 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    error: {
      code: 'RATE_LIMITED',
      message: 'Too many authentication attempts. Please try again shortly.',
    },
  },
});

export function createEmailActionLimiter(maxRequests = 5) {
  return rateLimit({
    windowMs: 15 * 60 * 1000,
    max: maxRequests,
    standardHeaders: true,
    legacyHeaders: false,
    message: {
      error: {
        code: 'RATE_LIMITED',
        message: 'Too many email requests. Please wait a few minutes before retrying.',
      },
    },
  });
}

const emailActionLimiter = createEmailActionLimiter(
  config.NODE_ENV === 'test' ? 500 : 5,
);

export const authRouter = Router();

authRouter.get('/config', handleAuthConfig);
authRouter.post('/signup', authLimiter, validateBody(signupSchema), handleSignup);
authRouter.post('/login', authLimiter, validateBody(loginSchema), handleLogin);
authRouter.post('/google', authLimiter, validateBody(googleAuthSchema), handleGoogleAuth);
authRouter.post(
  '/verify-email',
  authLimiter,
  validateBody(verifyEmailSchema),
  handleVerifyEmail,
);
authRouter.post(
  '/resend-verification',
  emailActionLimiter,
  validateBody(resendVerificationSchema),
  handleResendVerification,
);
authRouter.post(
  '/forgot-password',
  emailActionLimiter,
  validateBody(forgotPasswordSchema),
  handleForgotPassword,
);
authRouter.post(
  '/reset-password',
  authLimiter,
  validateBody(resetPasswordSchema),
  handleResetPassword,
);
authRouter.get('/me', authenticate, handleMe);
authRouter.post(
  '/password',
  authenticate,
  validateBody(setPasswordSchema),
  handleSetPassword,
);
