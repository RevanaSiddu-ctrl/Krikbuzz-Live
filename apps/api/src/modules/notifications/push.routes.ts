import { Router } from 'express';
import {
  pushPreferencesInputSchema,
  pushSubscriptionInputSchema,
  pushUnsubscribeInputSchema,
} from '@krikbuzz/shared';
import { authenticate } from '../../middleware/auth.js';
import { validateBody } from '../../middleware/validate.js';
import {
  handleGetPushConfig,
  handleGetPushStatus,
  handleSubscribePush,
  handleUnsubscribePush,
  handleUpdatePushPreferences,
} from './push.controller.js';

export const pushRouter = Router();

pushRouter.get('/config', handleGetPushConfig);
pushRouter.get('/status', authenticate, handleGetPushStatus);
pushRouter.post(
  '/subscribe',
  authenticate,
  validateBody(pushSubscriptionInputSchema),
  handleSubscribePush,
);
pushRouter.patch(
  '/preferences',
  authenticate,
  validateBody(pushPreferencesInputSchema),
  handleUpdatePushPreferences,
);
pushRouter.delete(
  '/subscribe',
  authenticate,
  validateBody(pushUnsubscribeInputSchema),
  handleUnsubscribePush,
);
