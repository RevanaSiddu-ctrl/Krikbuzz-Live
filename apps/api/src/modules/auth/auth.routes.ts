import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { loginSchema, signupSchema } from '@krikbuzz/shared';
import { config } from '../../config/env.js';
import { authenticate } from '../../middleware/auth.js';
import { validateBody } from '../../middleware/validate.js';
import { handleLogin, handleMe, handleSignup } from './auth.controller.js';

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

export const authRouter = Router();

authRouter.post('/signup', authLimiter, validateBody(signupSchema), handleSignup);
authRouter.post('/login', authLimiter, validateBody(loginSchema), handleLogin);
authRouter.get('/me', authenticate, handleMe);
