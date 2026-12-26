import express, { Router } from 'express';
import {
  askMatchSchema,
  createPredictionSchema,
  recordBallSchema,
  sendChatMessageSchema,
} from '@krikbuzz/shared';
import { authenticate, authorizeRole } from '../../middleware/auth.js';
import { validateBody } from '../../middleware/validate.js';
import {
  handleAskMatch,
  handleTranscribeMatchAudio,
} from '../ai/ai.controller.js';
import {
  handleGetChatMessages,
  handlePostChatMessage,
} from '../chat/chat.controller.js';
import {
  handleCreatePrediction,
  handleGetLeaderboard,
  handleGetMyPredictions,
} from '../predictions/prediction.controller.js';
import {
  handleGetMatch,
  handleGetMatchBalls,
  handleListMatches,
  handleRecordBall,
  handleSimulateMatch,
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
matchRouter.post(
  '/:id/simulate',
  authenticate,
  authorizeRole('admin'),
  handleSimulateMatch,
);
matchRouter.post(
  '/:id/predictions',
  authenticate,
  validateBody(createPredictionSchema),
  handleCreatePrediction,
);
matchRouter.get('/:id/predictions/me', authenticate, handleGetMyPredictions);
matchRouter.get('/:id/leaderboard', handleGetLeaderboard);
matchRouter.get('/:id/chat', handleGetChatMessages);
matchRouter.post(
  '/:id/chat',
  authenticate,
  validateBody(sendChatMessageSchema),
  handlePostChatMessage,
);
matchRouter.post('/:id/ask', validateBody(askMatchSchema), handleAskMatch);
matchRouter.post(
  '/:id/transcribe',
  express.raw({ type: 'audio/*', limit: '768kb' }),
  handleTranscribeMatchAudio,
);
