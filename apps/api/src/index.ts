import http from 'node:http';
import { createApp } from './app.js';
import { config } from './config/env.js';
import { disconnectDatabase, ensureSqliteConfigured } from './db/prisma.js';
import { startDemoSimulator } from './modules/realtime/demoSimulator.js';
import { attachWebSocketServer } from './modules/realtime/wsServer.js';

await ensureSqliteConfigured();

const app = createApp();
const server = http.createServer(app);
const wsHandle = attachWebSocketServer(server);
const simulator = startDemoSimulator(2500);

server.listen(config.PORT, () => {
  console.log(
    `[krikbuzz-api] HTTP + WS running in ${config.NODE_ENV} mode on http://localhost:${config.PORT} (ws://localhost:${config.PORT}/ws)`,
  );
});

async function shutdown(signal: string): Promise<void> {
  console.log(`[krikbuzz-api] received ${signal}, shutting down...`);
  simulator.stop();
  await wsHandle.close();
  server.close(async () => {
    await disconnectDatabase();
    process.exit(0);
  });
}

process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));
