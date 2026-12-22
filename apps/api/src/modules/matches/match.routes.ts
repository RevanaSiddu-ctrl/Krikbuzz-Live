import { Router } from 'express';
import { recordBallSchema } from '@krikbuzz/shared';
import { authenticate, authorizeRole } from '../../middleware/auth.js';
import { validateBody } from '../../middleware/validate.js';
import {
  handleGetMatch,
  handleGetMatchBalls,
  handleListMatches,
  handleRecordBall,
} from './match.controller.js';

export const matchRouter = Router();

matchRouter.get('/', handleListMatches);
matchRouter.get('/:id', handleGetMatch);
matchRouter.get('/:id/balls', handleGetMatchBalls);
matchRouter.post(
  '/:id/balls',
  authenticate,
  authorizeRole('admin'),
  validateBody(recordBallSchema),
  handleRecordBall,
);
