import { createApp } from './app.js';
import { config } from './config/env.js';
import { disconnectDatabase } from './db/prisma.js';

const app = createApp();

const server = app.listen(config.PORT, () => {
  console.log(
    `[krikbuzz-api] running in ${config.NODE_ENV} mode on http://localhost:${config.PORT}`,
  );
});

async function shutdown(signal: string): Promise<void> {
  console.log(`[krikbuzz-api] received ${signal}, shutting down...`);
  server.close(async () => {
    await disconnectDatabase();
    process.exit(0);
  });
}

process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));
