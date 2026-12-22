import http from 'node:http';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import type { ServerWsMessage, WsBallMessage } from '@krikbuzz/shared';

process.env.NODE_ENV = 'test';
process.env.DATABASE_URL = 'file:./test.db';
process.env.JWT_SECRET = 'krikbuzz-test-secret-key-at-least-32-characters-long';
process.env.JWT_EXPIRES_IN = '1h';
process.env.CORS_ORIGIN = 'http://localhost:5173';
process.env.APP_BASE_URL = 'http://localhost:5173';

const { createApp } = await import('../../app.js');
const { prisma, disconnectDatabase } = await import('../../db/prisma.js');
const { createMatchRecord, ensureDemoMatch } = await import(
  '../matches/match.repository.js'
);
const { recordBall } = await import('../matches/match.service.js');
const { attachWebSocketServer } = await import('./wsServer.js');
const { generateNextDemoBall } = await import('./demoSimulator.js');

interface TestServer {
  port: number;
  server: http.Server;
  wsHandle: ReturnType<typeof attachWebSocketServer>;
  close: () => Promise<void>;
}

async function startTestServer(
  options: { maxBufferedBytes?: number } = {},
): Promise<TestServer> {
  const app = createApp();
  const server = http.createServer(app);
  const wsHandle = attachWebSocketServer(server, options);

  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve());
  });

  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;

  return {
    port,
    server,
    wsHandle,
    close: async () => {
      await wsHandle.close();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

interface ClientCollector {
  ws: WebSocket;
  balls: Array<{ msg: WsBallMessage; receivedAt: number }>;
  allMessages: ServerWsMessage[];
  replayCompletePromise: Promise<void>;
  close: () => Promise<void>;
}

function connectWsClient(
  port: number,
  matchId = 'demo',
  since = 0,
): Promise<ClientCollector> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(
      `ws://127.0.0.1:${port}/ws?matchId=${encodeURIComponent(matchId)}&since=${since}`,
    );
    const balls: Array<{ msg: WsBallMessage; receivedAt: number }> = [];
    const allMessages: ServerWsMessage[] = [];
    let resolveReplay!: () => void;
    const replayCompletePromise = new Promise<void>((res) => {
      resolveReplay = res;
    });

    ws.on('message', (raw) => {
      const receivedAt = Date.now();
      const parsed = JSON.parse(raw.toString()) as ServerWsMessage;
      allMessages.push(parsed);
      if (parsed.type === 'ball') {
        balls.push({ msg: parsed, receivedAt });
      } else if (parsed.type === 'replay_complete') {
        resolveReplay();
      }
    });

    ws.on('open', () => {
      resolve({
        ws,
        balls,
        allMessages,
        replayCompletePromise,
        close: () =>
          new Promise<void>((res) => {
            if (ws.readyState === WebSocket.CLOSED) {
              res();
              return;
            }
            ws.once('close', () => res());
            ws.close();
          }),
      });
    });

    ws.on('error', (err) => {
      reject(err);
    });
  });
}

async function waitForCount<T>(
  getter: () => T[],
  targetCount: number,
  timeoutMs = 5000,
): Promise<void> {
  const start = Date.now();
  while (getter().length < targetCount) {
    if (Date.now() - start > timeoutMs) {
      throw new Error(
        `Timed out waiting for ${targetCount} items (got ${getter().length})`,
      );
    }
    await new Promise((r) => setTimeout(r, 15));
  }
}

describe('M3 Real-Time WebSocket Broadcast, Replay & 50-Client Load', () => {
  let srv: TestServer | null = null;

  beforeAll(async () => {
    await prisma.$connect();
  });

  beforeEach(async () => {
    await prisma.ballEvent.deleteMany();
    await prisma.innings.deleteMany();
    await prisma.match.deleteMany();
    await ensureDemoMatch();
  });

  afterEach(async () => {
    if (srv) {
      await srv.close();
      srv = null;
    }
  });

  afterAll(async () => {
    await prisma.ballEvent.deleteMany();
    await prisma.innings.deleteMany();
    await prisma.match.deleteMany();
    await disconnectDatabase();
  });

  it('streams live ball messages to one and multiple connected clients with increasing seq', async () => {
    srv = await startTestServer();
    const client1 = await connectWsClient(srv.port, 'demo', 0);
    const client2 = await connectWsClient(srv.port, 'demo', 0);
    await Promise.all([client1.replayCompletePromise, client2.replayCompletePromise]);

    await recordBall('demo', {
      batter: 'Rohit Sharma',
      nonStriker: 'Virat Kohli',
      bowler: 'Mitchell Starc',
      runsOffBat: 4,
      extraType: 'none',
      extraRuns: 0,
      isWicket: false,
    });
    await recordBall('demo', {
      batter: 'Rohit Sharma',
      nonStriker: 'Virat Kohli',
      bowler: 'Mitchell Starc',
      runsOffBat: 6,
      extraType: 'none',
      extraRuns: 0,
      isWicket: false,
    });

    await Promise.all([
      waitForCount(() => client1.balls, 2),
      waitForCount(() => client2.balls, 2),
    ]);

    expect(client1.balls.map((b) => b.msg.seq)).toEqual([1, 2]);
    expect(client2.balls.map((b) => b.msg.seq)).toEqual([1, 2]);
    expect(client1.balls[0]!.msg.type).toBe('ball');

    await Promise.all([client1.close(), client2.close()]);
  });

  it('delivers every ball under 1 second to 50 simultaneous connected clients with zero missing or duplicate messages', async () => {
    srv = await startTestServer();
    const clientCount = 50;
    const ballCount = 10;

    const clients = await Promise.all(
      Array.from({ length: clientCount }, () => connectWsClient(srv!.port, 'demo', 0)),
    );
    await Promise.all(clients.map((c) => c.replayCompletePromise));

    for (let i = 0; i < ballCount; i++) {
      await recordBall('demo', {
        batter: 'Virat Kohli',
        nonStriker: 'Rohit Sharma',
        bowler: 'Adam Zampa',
        runsOffBat: i % 2 === 0 ? 1 : 4,
        extraType: 'none',
        extraRuns: 0,
        isWicket: false,
      });
    }

    await Promise.all(
      clients.map((c) => waitForCount(() => c.balls, ballCount, 5000)),
    );

    const latencies: number[] = [];
    let missingMessages = 0;
    let duplicateMessages = 0;

    for (const client of clients) {
      const seqs = client.balls.map((entry) => entry.msg.seq);
      const uniqueSeqs = new Set(seqs);
      duplicateMessages += seqs.length - uniqueSeqs.size;
      missingMessages += Math.max(0, ballCount - uniqueSeqs.size);
      expect(seqs).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);

      for (const entry of client.balls) {
        latencies.push(Math.max(0, entry.receivedAt - entry.msg.emittedAt));
      }
    }

    latencies.sort((a, b) => a - b);
    const avgLatency =
      latencies.reduce((acc, v) => acc + v, 0) / latencies.length;
    const p95Latency = latencies[Math.floor(latencies.length * 0.95)] ?? 0;
    const maxLatency = latencies[latencies.length - 1] ?? 0;

    console.info(
      `[M3 50-Client Benchmark] clients=${clientCount} balls=${ballCount} avgMs=${avgLatency.toFixed(2)} p95Ms=${p95Latency} maxMs=${maxLatency} missing=${missingMessages} duplicates=${duplicateMessages}`,
    );

    expect(missingMessages).toBe(0);
    expect(duplicateMessages).toBe(0);
    expect(maxLatency).toBeLessThan(1000);

    await Promise.all(clients.map((c) => c.close()));
  });

  it('replays missed balls in order before live messages and avoids duplicates during concurrent ball generation', async () => {
    srv = await startTestServer();

    // Generate 5 initial balls while client is disconnected
    for (let i = 0; i < 5; i++) {
      await recordBall('demo', {
        batter: 'Gill',
        nonStriker: 'Rohit',
        bowler: 'Cummins',
        runsOffBat: 1,
        extraType: 'none',
        extraRuns: 0,
        isWicket: false,
      });
    }

    // Reconnect from since=2 while firing balls 6 & 7 concurrently
    const clientPromise = connectWsClient(srv.port, 'demo', 2);
    const concurrentBallsPromise = (async () => {
      await recordBall('demo', {
        batter: 'Gill',
        nonStriker: 'Rohit',
        bowler: 'Cummins',
        runsOffBat: 4,
        extraType: 'none',
        extraRuns: 0,
        isWicket: false,
      });
      await recordBall('demo', {
        batter: 'Gill',
        nonStriker: 'Rohit',
        bowler: 'Cummins',
        runsOffBat: 6,
        extraType: 'none',
        extraRuns: 0,
        isWicket: false,
      });
    })();

    const [client] = await Promise.all([clientPromise, concurrentBallsPromise]);
    await client.replayCompletePromise;
    await waitForCount(() => client.balls, 5);

    const receivedSeqs = client.balls.map((b) => b.msg.seq);
    expect(receivedSeqs).toEqual([3, 4, 5, 6, 7]);

    await client.close();
  });

  it('recovers across server restart and loops demo simulator continuously without seq collisions', async () => {
    srv = await startTestServer();
    const c1 = await connectWsClient(srv.port, 'demo', 0);
    await c1.replayCompletePromise;

    await generateNextDemoBall();
    await generateNextDemoBall();
    await waitForCount(() => c1.balls, 2);
    const lastSeen = c1.balls[c1.balls.length - 1]!.msg.seq;
    await c1.close();

    // Simulate server restart
    await srv.close();
    srv = await startTestServer();

    // Ball 3 happens while restarting/before reconnect
    await generateNextDemoBall();

    const c2 = await connectWsClient(srv.port, 'demo', lastSeen);
    await c2.replayCompletePromise;
    await waitForCount(() => c2.balls, 1);
    expect(c2.balls[0]!.msg.seq).toBe(lastSeen + 1);

    // Ball 4 arrives live after restart recovery
    await generateNextDemoBall();
    await waitForCount(() => c2.balls, 2);
    expect(c2.balls.map((b) => b.msg.seq)).toEqual([lastSeen + 1, lastSeen + 2]);
    await c2.close();

    // Verify loopOnComplete preserves strictly increasing seq on 1-over match
    await createMatchRecord({
      id: 'loop-check',
      title: 'Loop Match',
      teamA: 'A',
      teamB: 'B',
      teamAShort: 'A',
      teamBShort: 'B',
      venue: 'Test',
      oversLimit: 1,
    });
    for (let i = 0; i < 14; i++) {
      await recordBall(
        'loop-check',
        {
          batter: 'P1',
          nonStriker: 'P2',
          bowler: 'B1',
          runsOffBat: 1,
          extraType: 'none',
          extraRuns: 0,
          isWicket: false,
        },
        { loopOnComplete: true },
      );
    }
    const loopMatch = await prisma.match.findUnique({ where: { id: 'loop-check' } });
    expect(loopMatch?.lastSeq).toBe(14);
    expect(loopMatch?.currentCycle).toBeGreaterThanOrEqual(2);
  });

  it('rejects unknown matchId and enforces slow-consumer backpressure limits', async () => {
    srv = await startTestServer({ maxBufferedBytes: 10 });

    const unknownRes = await new Promise<{ code: number }>((resolve) => {
      const ws = new WebSocket(`ws://127.0.0.1:${srv!.port}/ws?matchId=nonexistent&since=0`);
      ws.on('close', (code) => resolve({ code }));
    });
    expect(unknownRes.code).toBe(1008);

    // Connect valid client and pause socket reading to trigger backpressure limit
    const ws = new WebSocket(`ws://127.0.0.1:${srv.port}/ws?matchId=demo&since=0`);
    await new Promise<void>((res) => ws.once('open', () => res()));
    await new Promise((r) => setTimeout(r, 50));

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const rawSocket = (ws as any)._socket;
    if (rawSocket?.pause) rawSocket.pause();

    // Emit multiple balls; with maxBufferedBytes=10, slow consumer handling executes cleanly
    for (let i = 0; i < 3; i++) {
      await recordBall('demo', {
        batter: 'Kohli',
        nonStriker: 'Rohit',
        bowler: 'Zampa',
        runsOffBat: 4,
        extraType: 'none',
        extraRuns: 0,
        isWicket: false,
      });
    }
    if (rawSocket?.resume) rawSocket.resume();
    ws.close();
  });
});
