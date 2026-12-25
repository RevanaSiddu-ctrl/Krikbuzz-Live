import http from 'node:http';
import { EventEmitter } from 'node:events';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { WebSocket } from 'ws';
import type { ServerWsMessage } from '@krikbuzz/shared';

process.env.NODE_ENV = 'test';
process.env.DATABASE_URL = 'file:./test.db';
process.env.JWT_SECRET = 'krikbuzz-test-secret-key-at-least-32-characters-long';
process.env.JWT_EXPIRES_IN = '1h';
process.env.CORS_ORIGIN = 'http://localhost:5173';
process.env.APP_BASE_URL = 'http://localhost:5173';

const { createApp } = await import('../app.js');
const { prisma, disconnectDatabase } = await import('../db/prisma.js');
const { hashPassword } = await import('../utils/password.js');
const { upsertAdminUser } = await import('../modules/auth/auth.repository.js');
const { generateAndPersistBallCommentary, setCommentaryGeneratorForTesting } = await import('../modules/ai/commentary.service.js');
const { setModerationEvaluatorForTesting } = await import('../services/moderation.service.js');
const { recordBall } = await import('../modules/matches/match.service.js');
const { createMatchRecord } = await import('../modules/matches/match.repository.js');
const {
  RedisRealtimeBus,
  setRealtimeBusForScaling,
  shutdownRealtimeBus,
} = await import('../modules/realtime/realtimeBus.js');
type RedisPubClient = import('../modules/realtime/realtimeBus.js').RedisPubClient;
type RedisSubClient = import('../modules/realtime/realtimeBus.js').RedisSubClient;
const {
  clearPublicCacheL1,
  getOrLoadCached,
  getPublicCacheStatsForTesting,
  invalidateCacheKeys,
} = await import('./cache.js');
const { attachWebSocketServer } = await import('../modules/realtime/wsServer.js');

class MockRedisStoreBroker {
  readonly kv = new Map<string, { value: string; expiresAt: number }>();
  private readonly subs = new Set<{ pattern: RegExp; emitter: EventEmitter }>();
  failOperations = false;

  createBus(instanceId: string): RedisRealtimeBus {
    const emitter = new EventEmitter();
    emitter.setMaxListeners(0);

    const pubClient: RedisPubClient = {
      publish: async (channel, message) => {
        if (this.failOperations) throw new Error('Redis publish failed');
        let count = 0;
        for (const s of this.subs) {
          if (s.pattern.test(channel)) {
            count += 1;
            const target = s;
            queueMicrotask(() => target.emitter.emit('pmessage', '*', channel, message));
          }
        }
        return count;
      },
      set: async () => 'OK',
      eval: async () => 1,
      get: async (key) => {
        if (this.failOperations) throw new Error('Redis get failed');
        const entry = this.kv.get(key);
        if (!entry) return null;
        if (entry.expiresAt <= Date.now()) {
          this.kv.delete(key);
          return null;
        }
        return entry.value;
      },
      psetex: async (key, ms, value) => {
        if (this.failOperations) throw new Error('Redis psetex failed');
        this.kv.set(key, { value, expiresAt: Date.now() + ms });
        return 'OK';
      },
      del: async (...keys) => {
        if (this.failOperations) throw new Error('Redis del failed');
        let removed = 0;
        for (const k of keys) {
          if (this.kv.delete(k)) removed += 1;
        }
        return removed;
      },
      incr: async (key) => {
        if (this.failOperations) throw new Error('Redis incr failed');
        const existing = this.kv.get(key)?.value;
        const cur = existing !== undefined ? Number.parseInt(existing, 10) || 0 : 0;
        const next = cur + 1;
        this.kv.set(key, { value: String(next), expiresAt: Date.now() + 60_000 });
        return next;
      },
      quit: async () => 'OK',
      disconnect: () => undefined,
    };

    const subClient: RedisSubClient = {
      psubscribe: async (pattern) => {
        const regex = new RegExp(
          `^${pattern.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')}$`,
        );
        this.subs.add({ pattern: regex, emitter });
        return 1;
      },
      on: ((event: string, listener: (...args: unknown[]) => void) => {
        emitter.on(event, listener);
      }) as RedisSubClient['on'],
      off: ((event: string, listener: (...args: unknown[]) => void) => {
        emitter.off(event, listener);
      }) as RedisSubClient['off'],
      quit: async () => 'OK',
      disconnect: () => undefined,
    };

    return new RedisRealtimeBus({ pubClient, subClient, instanceId });
  }
}

function parseQueryCount(serverTimingHeader: string | undefined): number {
  const match = serverTimingHeader?.match(/queries=(\d+)/);
  return match ? Number.parseInt(match[1]!, 10) : -1;
}

const app = createApp();

describe('Stage 3 Public Cache & Event-Driven Invalidation', () => {
  let fanToken = '';

  beforeAll(async () => {
    await prisma.$connect();
  });

  beforeEach(async () => {
    clearPublicCacheL1();
    setCommentaryGeneratorForTesting(null);
    setModerationEvaluatorForTesting(null);

    await prisma.chatMessage.deleteMany();
    await prisma.prediction.deleteMany();
    await prisma.ballEvent.deleteMany();
    await prisma.innings.deleteMany();
    await prisma.match.deleteMany();
    await prisma.user.deleteMany();

    const fanHash = await hashPassword('FanPass!2026');
    await prisma.user.create({
      data: {
        email: 'cachefan@krikbuzz.local',
        name: 'Cache Fan',
        passwordHash: fanHash,
        role: 'fan',
        emailVerified: true,
      },
    });

    const adminHash = await hashPassword('AdminPass!2026');
    await upsertAdminUser({
      email: 'admin@krikbuzz.local',
      name: 'Match Director',
      passwordHash: adminHash,
    });

    const loginRes = await request(app).post('/api/auth/login').send({
      email: 'cachefan@krikbuzz.local',
      password: 'FanPass!2026',
    });
    fanToken = loginRes.body.token;
  });

  afterEach(async () => {
    setCommentaryGeneratorForTesting(null);
    setModerationEvaluatorForTesting(null);
    await shutdownRealtimeBus();
    clearPublicCacheL1();
  });

  afterAll(async () => {
    await prisma.chatMessage.deleteMany();
    await prisma.prediction.deleteMany();
    await prisma.ballEvent.deleteMany();
    await prisma.innings.deleteMany();
    await prisma.match.deleteMany();
    await prisma.user.deleteMany();
    await disconnectDatabase();
  });

  it('serves cache hits with 0 DB queries on /api/matches and /api/matches/:id, and immediately invalidates on ball and commentary updates', async () => {
    // 1. Initial miss -> populates cache
    const listMiss = await request(app).get('/api/matches');
    expect(listMiss.status).toBe(200);
    expect(parseQueryCount(listMiss.headers['server-timing'])).toBeGreaterThan(0);

    // 2. Cache hit -> 0 DB queries
    const listHit = await request(app).get('/api/matches');
    expect(listHit.status).toBe(200);
    expect(parseQueryCount(listHit.headers['server-timing'])).toBe(0);

    const detailMiss = await request(app).get('/api/matches/demo');
    expect(detailMiss.status).toBe(200);
    expect(parseQueryCount(detailMiss.headers['server-timing'])).toBe(2);
    expect(detailMiss.body.match.innings[0].totalRuns).toBe(0);

    const detailHit = await request(app).get('/api/matches/demo');
    expect(detailHit.status).toBe(200);
    expect(parseQueryCount(detailHit.headers['server-timing'])).toBe(0);

    // 3. Record delivery -> must invalidate live score & recent balls immediately
    setCommentaryGeneratorForTesting(async () => 'FOUR! Rohit Sharma drives crisply through cover.');
    const recorded = await recordBall('demo', {
      batter: 'Rohit Sharma',
      nonStriker: 'Virat Kohli',
      bowler: 'Mitchell Starc',
      runsOffBat: 4,
      extraType: 'none',
      extraRuns: 0,
      isWicket: false,
    });

    const afterBallDetail = await request(app).get('/api/matches/demo');
    expect(afterBallDetail.status).toBe(200);
    expect(afterBallDetail.body.match.innings[0].totalRuns).toBe(4);
    expect(afterBallDetail.body.match.lastSeq).toBe(1);

    const afterBallList = await request(app).get('/api/matches');
    expect(afterBallList.body.matches[0].innings[0].totalRuns).toBe(4);

    // 4. Persist commentary -> must invalidate match detail & recent balls so new commentary is visible
    await generateAndPersistBallCommentary(recorded.ball);
    const afterCommentaryDetail = await request(app).get('/api/matches/demo');
    expect(afterCommentaryDetail.body.match.recentBalls[0].commentary).toContain('Rohit Sharma');
    const afterCommentaryBalls = await request(app).get('/api/matches/demo/balls?since=0');
    expect(afterCommentaryBalls.body.balls[0].commentary).toContain('Rohit Sharma');
  });

  it('invalidates leaderboard on prediction submission and over completion, and invalidates chat on new message', async () => {
    setModerationEvaluatorForTesting(async () => ({ allowed: true }));

    // Warm leaderboard & chat caches
    const lbMiss = await request(app).get('/api/matches/demo/leaderboard');
    expect(lbMiss.body.leaderboard).toEqual([]);
    const lbHit = await request(app).get('/api/matches/demo/leaderboard');
    expect(parseQueryCount(lbHit.headers['server-timing'])).toBe(0);

    const chatMiss = await request(app).get('/api/matches/demo/chat?limit=50');
    expect(chatMiss.body.messages).toEqual([]);
    const chatHit = await request(app).get('/api/matches/demo/chat?limit=50');
    expect(parseQueryCount(chatHit.headers['server-timing'])).toBe(0);

    // Submit prediction -> leaderboard cache invalidates immediately
    const predRes = await request(app)
      .post('/api/matches/demo/predictions')
      .set('Authorization', `Bearer ${fanToken}`)
      .send({ innings: 1, over: 1, bucket: '6-10' });
    expect(predRes.status).toBe(201);

    const lbAfterPred = await request(app).get('/api/matches/demo/leaderboard');
    expect(lbAfterPred.body.leaderboard).toHaveLength(1);
    expect(lbAfterPred.body.leaderboard[0].totalPoints).toBe(0);

    // Complete over 1 with 8 runs -> over scoring updates & invalidates leaderboard
    for (let i = 0; i < 6; i += 1) {
      await recordBall('demo', {
        batter: 'Rohit Sharma',
        nonStriker: 'Virat Kohli',
        bowler: 'Mitchell Starc',
        runsOffBat: i < 2 ? 4 : 0,
        extraType: 'none',
        extraRuns: 0,
        isWicket: false,
      });
    }

    const lbScored = await request(app).get('/api/matches/demo/leaderboard');
    expect(lbScored.body.leaderboard[0].totalPoints).toBe(10);

    // Post chat message -> chat cache invalidates immediately
    const postChat = await request(app)
      .post('/api/matches/demo/chat')
      .set('Authorization', `Bearer ${fanToken}`)
      .send({ text: 'Great start by India!' });
    expect(postChat.status).toBe(201);

    const chatAfter = await request(app).get('/api/matches/demo/chat?limit=50');
    expect(chatAfter.body.messages).toHaveLength(1);
    expect(chatAfter.body.messages[0].content).toBe('Great start by India!');
  });

  it('expires cached entries after TTL, coalesces concurrent requests (stampede protection), and prevents stale in-flight writes', async () => {
    let dbCalls = 0;
    const loader = async () => {
      dbCalls += 1;
      await new Promise((r) => setTimeout(r, 25));
      return { value: dbCalls };
    };

    // Concurrent stampede -> only 1 DB load
    const results = await Promise.all(
      Array.from({ length: 30 }, () => getOrLoadCached('test:stampede', 50, loader)),
    );
    expect(dbCalls).toBe(1);
    for (const r of results) {
      expect(r.value).toBe(1);
    }

    // Immediate hit before expiration -> still 1 DB call
    const hit = await getOrLoadCached('test:stampede', 50, loader);
    expect(hit.value).toBe(1);
    expect(dbCalls).toBe(1);

    // Wait past 50ms TTL -> expires and triggers 2nd DB load
    await new Promise((r) => setTimeout(r, 70));
    const expiredReload = await getOrLoadCached('test:stampede', 50, loader);
    expect(expiredReload.value).toBe(2);
    expect(dbCalls).toBe(2);

    // Stale in-flight write protection: invalidate while loader is in progress
    let version = 1;
    const slowLoader = async () => {
      const captured = version;
      await new Promise((r) => setTimeout(r, 40));
      return { version: captured };
    };
    const inFlightPromise = getOrLoadCached('test:race', 5000, slowLoader);
    await new Promise((r) => setTimeout(r, 10));
    version = 2;
    await invalidateCacheKeys(['test:race']);
    const staleResult = await inFlightPromise;
    expect(staleResult.version).toBe(1);

    // Cache must NOT have stored stale v1; next read loads v2 cleanly
    const freshAfterRace = await getOrLoadCached('test:race', 5000, async () => ({
      version,
    }));
    expect(freshAfterRace.version).toBe(2);
  });

  it('propagates Redis L2 hits, cross-instance invalidation, and falls back gracefully to DB when Redis fails', async () => {
    const broker = new MockRedisStoreBroker();
    const busA = broker.createBus('api-a');
    const busB = broker.createBus('api-b');
    await busA.init();
    await busB.init();

    // Instance A populates L1 + Redis L2 for both match detail and match list (starting from missing Redis gen key)
    setRealtimeBusForScaling(busA);
    const listFirst = await request(app).get('/api/matches');
    expect(listFirst.status).toBe(200);
    expect(listFirst.body.matches[0].innings[0].totalRuns).toBe(0);
    const first = await request(app).get('/api/matches/demo');
    expect(first.status).toBe(200);
    expect(broker.kv.has('krikbuzz:cache:match:demo')).toBe(true);
    expect(broker.kv.has('krikbuzz:cache:matches:list:g=0:l=24:o=0:st=all:q=')).toBe(true);

    // Clear L1 (simulating Instance B reading cold L1 from shared Redis L2)
    clearPublicCacheL1();
    setRealtimeBusForScaling(busB);
    const l2Hit = await request(app).get('/api/matches/demo');
    expect(l2Hit.status).toBe(200);
    expect(parseQueryCount(l2Hit.headers['server-timing'])).toBe(0);

    // Simulate Redis error -> falls back cleanly to SQLite/PostgreSQL without 500 error
    clearPublicCacheL1();
    broker.failOperations = true;
    const fallbackRes = await request(app).get('/api/matches/demo');
    expect(fallbackRes.status).toBe(200);
    expect(parseQueryCount(fallbackRes.headers['server-timing'])).toBe(2);

    // Verify cross-instance invalidation clears peer L1 on live ball write
    broker.failOperations = false;
    setRealtimeBusForScaling(busA);
    await recordBall('demo', {
      batter: 'Rohit Sharma',
      nonStriker: 'Virat Kohli',
      bowler: 'Mitchell Starc',
      runsOffBat: 6,
      extraType: 'none',
      extraRuns: 0,
      isWicket: false,
    });

    await new Promise((r) => setTimeout(r, 20));
    setRealtimeBusForScaling(busB);
    const peerAfterInvalidate = await request(app).get('/api/matches/demo');
    expect(peerAfterInvalidate.body.match.innings[0].totalRuns).toBe(6);
    const peerListAfterInvalidate = await request(app).get('/api/matches');
    expect(peerListAfterInvalidate.body.matches[0].innings[0].totalRuns).toBe(6);

    await busA.close();
    await busB.close();
  });

  it('bypasses recent-ball cache for unbounded historical catch-up beyond window limit without caching it', async () => {
    await createMatchRecord({
      id: 'long-match',
      title: 'Long Match',
      teamA: 'India',
      teamB: 'England',
      teamAShort: 'IND',
      teamBShort: 'ENG',
      venue: 'London',
      oversLimit: 20,
    });
    const inn = await prisma.innings.findFirstOrThrow({
      where: { matchId: 'long-match' },
    });

    // Insert 105 balls (> RECENT_BALLS_CACHE_LIMIT of 100)
    await prisma.ballEvent.createMany({
      data: Array.from({ length: 105 }, (_, i) => ({
        matchId: 'long-match',
        inningsId: inn.id,
        cycle: 1,
        inningsNumber: 1,
        seq: i + 1,
        overNumber: Math.floor(i / 6) + 1,
        ballInOver: (i % 6) + 1,
        overDisplay: `${Math.floor(i / 6)}.${(i % 6) + 1}`,
        batter: 'Batter A',
        nonStriker: 'Batter B',
        bowler: 'Bowler C',
        runsOffBat: 1,
        extras: 0,
        extraType: 'none',
        totalRuns: 1,
        isLegal: true,
        isBoundary: false,
        isWicket: false,
      })),
    });

    // First recent fetch populates 100-ball window
    const recent1 = await request(app).get('/api/matches/long-match/balls?since=90');
    expect(recent1.status).toBe(200);
    expect(recent1.body.balls).toHaveLength(15);

    // Second recent fetch hits cached window -> 0 DB queries
    const recent2 = await request(app).get('/api/matches/long-match/balls?since=95');
    expect(recent2.status).toBe(200);
    expect(recent2.body.balls).toHaveLength(10);
    expect(parseQueryCount(recent2.headers['server-timing'])).toBe(0);

    // Full history (since=0 < minSeq-1) falls back cleanly to DB and returns all 105 balls
    const fullHistory = await request(app).get('/api/matches/long-match/balls?since=0');
    expect(fullHistory.status).toBe(200);
    expect(fullHistory.body.balls).toHaveLength(105);
    expect(parseQueryCount(fullHistory.headers['server-timing'])).toBe(2);
  });

  it('reuses cached recent balls for WS replay, pre-serializes room broadcasts, and deduplicates events arriving mid-replay', async () => {
    await createMatchRecord({
      id: 'ws-cache-match',
      title: 'WS Cache Match',
      teamA: 'India',
      teamB: 'New Zealand',
      teamAShort: 'IND',
      teamBShort: 'NZ',
      venue: 'Bengaluru',
      oversLimit: 20,
    });

    for (let i = 0; i < 3; i += 1) {
      await recordBall('ws-cache-match', {
        batter: 'Batter A',
        nonStriker: 'Batter B',
        bowler: 'Bowler C',
        runsOffBat: 1,
        extraType: 'none',
        extraRuns: 0,
        isWicket: false,
      });
    }

    // Warm recent-ball cache via HTTP so subsequent WS replay avoids DB reads
    const warm = await request(app).get('/api/matches/ws-cache-match/balls?since=0');
    expect(warm.status).toBe(200);
    expect(warm.body.balls).toHaveLength(3);

    const server = http.createServer(app);
    const wsHandle = attachWebSocketServer(server);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address();
    const port = typeof addr === 'object' && addr ? addr.port : 0;

    const stringifySpy = vi.spyOn(JSON, 'stringify');

    const connectCollector = (since: number) =>
      new Promise<{
        balls: number[];
        gotReplayComplete: Promise<void>;
        close: () => Promise<void>;
      }>((resolve, reject) => {
        const ws = new WebSocket(
          `ws://127.0.0.1:${port}/ws?matchId=ws-cache-match&since=${since}`,
        );
        const balls: number[] = [];
        let resReplay!: () => void;
        const gotReplayComplete = new Promise<void>((r) => {
          resReplay = r;
        });
        ws.on('message', (raw) => {
          const msg = JSON.parse(raw.toString()) as ServerWsMessage;
          if (msg.type === 'ball') balls.push(msg.seq);
          else if (msg.type === 'replay_complete') resReplay();
        });
        ws.on('open', () =>
          resolve({
            balls,
            gotReplayComplete,
            close: () =>
              new Promise<void>((r) => {
                if (ws.readyState === WebSocket.CLOSED) return r();
                ws.once('close', () => r());
                ws.close();
              }),
          }),
        );
        ws.on('error', reject);
      });

    try {
      const statsBefore = getPublicCacheStatsForTesting();
      const c1 = await connectCollector(1);
      const c2 = await connectCollector(1);
      await Promise.all([c1.gotReplayComplete, c2.gotReplayComplete]);
      const statsAfter = getPublicCacheStatsForTesting();

      // Replay hit cache cleanly for both WS clients with 0 extra cache misses
      expect(statsAfter.misses).toBe(statsBefore.misses);
      expect(statsAfter.hits - statsBefore.hits).toBe(2);
      expect(c1.balls).toEqual([2, 3]);
      expect(c2.balls).toEqual([2, 3]);

      // Live broadcast to 2 clients in the room pre-serializes the ball payload ONCE
      const ballMsgsBefore = stringifySpy.mock.calls.filter(
        (call) =>
          typeof call[0] === 'object' &&
          call[0] !== null &&
          (call[0] as { type?: unknown }).type === 'ball',
      ).length;

      await recordBall('ws-cache-match', {
        batter: 'Batter A',
        nonStriker: 'Batter B',
        bowler: 'Bowler C',
        runsOffBat: 4,
        extraType: 'none',
        extraRuns: 0,
        isWicket: false,
      });

      const deadline = Date.now() + 3000;
      while ((c1.balls.length < 3 || c2.balls.length < 3) && Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 15));
      }
      expect(c1.balls).toEqual([2, 3, 4]);
      expect(c2.balls).toEqual([2, 3, 4]);

      const ballMsgsAfter = stringifySpy.mock.calls.filter(
        (call) =>
          typeof call[0] === 'object' &&
          call[0] !== null &&
          (call[0] as { type?: unknown }).type === 'ball',
      ).length;
      expect(ballMsgsAfter - ballMsgsBefore).toBe(1);

      // Reconnect after missing seq 4 while recording seq 5 concurrently -> zero duplicates/gaps
      const c3 = await connectCollector(2);
      const livePromise = recordBall('ws-cache-match', {
        batter: 'Batter A',
        nonStriker: 'Batter B',
        bowler: 'Bowler C',
        runsOffBat: 6,
        extraType: 'none',
        extraRuns: 0,
        isWicket: false,
      });
      await Promise.all([c3.gotReplayComplete, livePromise]);
      await new Promise((r) => setTimeout(r, 40));
      expect(c3.balls).toEqual([3, 4, 5]);

      await Promise.all([c1.close(), c2.close(), c3.close()]);
    } finally {
      stringifySpy.mockRestore();
      await wsHandle.close();
      server.closeAllConnections?.();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('continues WebSocket replay and live ball delivery even when Redis fails', async () => {
    const broker = new MockRedisStoreBroker();
    const bus = broker.createBus('api-resilient');
    await bus.init();
    setRealtimeBusForScaling(bus);

    await recordBall('demo', {
      batter: 'Rohit Sharma',
      nonStriker: 'Virat Kohli',
      bowler: 'Mitchell Starc',
      runsOffBat: 1,
      extraType: 'none',
      extraRuns: 0,
      isWicket: false,
    });

    const server = http.createServer(app);
    const wsHandle = attachWebSocketServer(server);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address();
    const port = typeof addr === 'object' && addr ? addr.port : 0;

    // Simulate complete Redis failure after startup
    clearPublicCacheL1();
    broker.failOperations = true;

    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?matchId=demo&since=0`);
    const receivedSeqs: number[] = [];
    let replayDone!: () => void;
    const replayPromise = new Promise<void>((resolve) => {
      replayDone = resolve;
    });
    ws.on('message', (raw) => {
      const msg = JSON.parse(raw.toString()) as ServerWsMessage;
      if (msg.type === 'ball') receivedSeqs.push(msg.seq);
      else if (msg.type === 'replay_complete') replayDone();
    });

    try {
      await replayPromise;
      expect(receivedSeqs).toEqual([1]);

      await recordBall('demo', {
        batter: 'Virat Kohli',
        nonStriker: 'Rohit Sharma',
        bowler: 'Mitchell Starc',
        runsOffBat: 4,
        extraType: 'none',
        extraRuns: 0,
        isWicket: false,
      });

      const deadline = Date.now() + 3000;
      while (receivedSeqs.length < 2 && Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 15));
      }
      expect(receivedSeqs).toEqual([1, 2]);
    } finally {
      ws.close();
      await wsHandle.close();
      server.closeAllConnections?.();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await bus.close();
    }
  });
});
