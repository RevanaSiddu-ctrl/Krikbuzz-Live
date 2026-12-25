import cors from 'cors';
import express, { type Express } from 'express';
import helmet from 'helmet';
import type { HealthResponse } from '@krikbuzz/shared';
import { config } from './config/env.js';
import { errorHandler, notFoundHandler } from './middleware/errorHandler.js';
import { adminRouter } from './modules/admin/admin.routes.js';
import { authRouter } from './modules/auth/auth.routes.js';
import { matchRouter } from './modules/matches/match.routes.js';
import { pushRouter } from './modules/notifications/push.routes.js';
import { ForbiddenError } from './utils/errors.js';
import {
  getElapsedMs,
  getPerfStore,
  logPerfSummaryIfNeeded,
  runWithPerfContext,
} from './utils/perfContext.js';

export function createApp(): Express {
  const app = express();

  app.set('trust proxy', 1);
  app.disable('x-powered-by');

  app.use(helmet());

  const allowedOrigins = config.CORS_ORIGIN.split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);

  app.use(
    cors({
      origin: (origin, callback) => {
        // Allow server-to-server / curl / test clients without Origin header
        if (!origin) {
          callback(null, true);
          return;
        }
        if (allowedOrigins.includes(origin)) {
          callback(null, true);
          return;
        }
        callback(new ForbiddenError('Origin not allowed by CORS'));
      },
      methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
      allowedHeaders: ['Content-Type', 'Authorization'],
    }),
  );

  app.use(express.json({ limit: '16kb' }));

  app.use((req, res, next) => {
    const label = `${req.method} ${req.path}`;
    runWithPerfContext(label, () => {
      const store = getPerfStore();
      if (store) {
        const origWriteHead = res.writeHead.bind(res);
        res.writeHead = ((...args: Parameters<typeof res.writeHead>) => {
          if (!res.headersSent) {
            const totalMs = getElapsedMs(store);
            res.setHeader(
              'Server-Timing',
              `total;dur=${totalMs.toFixed(1)}, db;dur=${store.dbDurationMs.toFixed(1)};desc="queries=${store.dbQueryCount}"`,
            );
          }
          return origWriteHead(...args);
        }) as typeof res.writeHead;

        res.on('finish', () => {
          logPerfSummaryIfNeeded(store, res.statusCode);
        });
      }
      next();
    });
  });

  app.get('/api/health', (_req, res) => {
    const body: HealthResponse = { status: 'ok' };
    res.status(200).json(body);
  });

  app.use('/api/auth', authRouter);
  app.use('/api/admin', adminRouter);
  app.use('/api/matches', matchRouter);
  app.use('/api/notifications', pushRouter);

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
