import http from 'node:http';
import { EventEmitter } from 'node:events';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { WebSocket } from 'ws';
import type { ServerWsMessage } from '@krikbuzz/shared';

process.env.NODE_ENV = 'test';
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'file:./test.db';
process.env.JWT_SECRET = 'krikbuzz-test-secret-key-at-least-32-characters-long';
process.env.JWT_EXPIRES_IN = '1h';
process.env.CORS_ORIGIN = 'http://localhost:5173';
process.env.APP_BASE_URL = 'http://localhost:5173';

const { disconnectDatabase, prisma } = await import('../../db/prisma.js');
const { ensureDemoMatch } = await import('../matches/match.repository.js');
const { simulateMatchDelivery } = await import('./demoSimulator.js');
const {
  getRealtimeBusStatus,
  initializeRealtimeBus,
  shutdownRealtimeBus,
} = await import('./realtimeBus.js');
const { RedisRealtimeBus } = await import('./redisBus.js');
type RedisPubClient = import('./redisBus.js').RedisPubClient;
type RedisSubClient = import('./redisBus.js').RedisSubClient;
const { attachWebSocketServer } = await import('./wsServer.js');
type AttachedWsHandle = import('./wsServer.js').AttachedWsHandle;

interface LeaseEntry {
  value: string;
  expiresAt: number;
}

/**
 * Simulates a real Redis broker implementing PSUBSCRIBE / PUBLISH / SET PX NX /
 * Lua lease renewal across multiple independent backend connections.
 */
class InProcessRedisBroker {
  private readonly subscribers = new Set<{
    patternRegex: RegExp;
    emitter: EventEmitter;
  }>();
  private readonly leases = new Map<string, LeaseEntry>();

  private patternToRegex(pattern: string): RegExp {
    const escaped = pattern
      .replace(/[.+?^${}()|[\]\\]/g, '\\$&')
      .replace(/\*/g, '.*');
    return new RegExp(`^${escaped}$`);
  }

  createConnectionPair(): { pubClient: RedisPubClient; subClient: RedisSubClient } {
    const emitter = new EventEmitter();
    emitter.setMaxListeners(0);
    let activeEntry: { patternRegex: RegExp; emitter: EventEmitter } | null = null;
    let closed = false;

    const pubClient: RedisPubClient = {
      publish: async (channel: string, message: string) => {
        if (closed) {
          throw new Error('Connection is closed');
        }
        let delivered = 0;
        for (const sub of this.subscribers) {
          if (sub.patternRegex.test(channel)) {
            delivered += 1;
            const target = sub;
            // Deliver asynchronously like a real TCP Redis Pub/Sub socket
            queueMicrotask(() => {
              target.emitter.emit('pmessage', '*', channel, message);
            });
          }
        }
        return delivered;
      },
      set: async (key, value, _px, ttlMs, _nx) => {
        if (closed) {
          throw new Error('Connection is closed');
        }
        const now = Date.now();
        const existing = this.leases.get(key);
        if (existing && existing.expiresAt > now) {
          return null;
        }
        this.leases.set(key, { value, expiresAt: now + ttlMs });
        return 'OK';
      },
      eval: async (_script, _numkeys, ...args) => {
        if (closed) {
          throw new Error('Connection is closed');
        }
        const key = String(args[0]);
        const value = String(args[1]);
        const ttlMs = Number(args[2]);
        const now = Date.now();
        const existing = this.leases.get(key);
        if (existing && existing.expiresAt > now && existing.value === value) {
          existing.expiresAt = now + ttlMs;
          return 1;
        }
        return 0;
      },
      quit: async () => {
        closed = true;
        return 'OK';
      },
      disconnect: () => {
        closed = true;
      },
    };

    const subClient: RedisSubClient = {
      psubscribe: async (pattern: string) => {
        if (closed) {
          throw new Error('Connection is closed');
        }
        activeEntry = {
          patternRegex: this.patternToRegex(pattern),
          emitter,
        };
        this.subscribers.add(activeEntry);
        return 1;
      },
      on: (event: string, listener: (...args: unknown[]) => void) => {
        emitter.on(event, listener);
        return subClient;
      },
      off: (event: string, listener: (...args: unknown[]) => void) => {
        emitter.off(event, listener);
        return subClient;
      },
      quit: async () => {
        closed = true;
        if (activeEntry) {
          this.subscribers.delete(activeEntry);
          activeEntry = null;
        }
        emitter.removeAllListeners();
        return 'OK';
      },
      disconnect: () => {
        closed = true;
        if (activeEntry) {
          this.subscribers.delete(activeEntry);
          activeEntry = null;
        }
        emitter.removeAllListeners();
      },
    };

    return { pubClient, subClient };
  }
}

interface WsClientHandle {
  ws: WebSocket;
  messages: ServerWsMessage[];
  ballSeqs: () => number[];
  replayComplete: () => boolean;
  close: () => Promise<void>;
}

async function connectWsClient(
  port: number,
  matchId: string,
  sinceSeq = 0,
): Promise<WsClientHandle> {
  const ws = new WebSocket(
    `ws://127.0.0.1:${port}/ws?matchId=${encodeURIComponent(matchId)}&since=${sinceSeq}`,
  );
  const messages: ServerWsMessage[] = [];
  let replayed = false;

  await new Promise<void>((resolve, reject) => {
    ws.on('message', (data) => {
      const parsed = JSON.parse(data.toString()) as ServerWsMessage;
      messages.push(parsed);
      if (parsed.type === 'replay_complete') {
        replayed = true;
        resolve();
      }
    });
    ws.on('error', reject);
  });

  return {
    ws,
    messages,
    ballSeqs: () =>
      messages
        .filter((m): m is Extract<ServerWsMessage, { type: 'ball' }> => m.type === 'ball')
        .map((m) => m.seq),
    replayComplete: () => replayed,
    close: async () => {
      if (ws.readyState === WebSocket.CLOSED) return;
      await new Promise<void>((resolve) => {
        ws.once('close', () => resolve());
        ws.close();
      });
    },
  };
}

async function waitUntil(
  predicate: () => boolean,
  timeoutMs = 5000,
  label = 'condition',
): Promise<void> {
  const start = Date.now();
  while (!predicate()) {
    if (Date.now() - start > timeoutMs) {
      throw new Error(`Timed out waiting for ${label}`);
    }
    await new Promise((r) => setTimeout(r, 15));
  }
}

interface SimulatedBackendInstance {
  port: number;
  bus: RedisRealtimeBus;
  wsHandle: AttachedWsHandle;
  close: () => Promise<void>;
}

async function startBackendInstance(
  broker: InProcessRedisBroker,
  instanceId: string,
  options: { subscribeToLocalRecordings: boolean },
): Promise<SimulatedBackendInstance> {
  const { pubClient, subClient } = broker.createConnectionPair();
  const bus = new RedisRealtimeBus({
    pubClient,
    subClient,
    channelPrefix: 'krikbuzz-test',
    instanceId,
  });
  await bus.init();

  const server = http.createServer((_req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ status: 'ok', instanceId }));
  });
  const wsHandle = attachWebSocketServer(server, {
    bus,
    subscribeToLocalRecordings: options.subscribeToLocalRecordings,
  });

  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve());
  });
  const address = server.address();
  if (!address || typeof address === 'string') {
    throw new Error('Failed to bind test HTTP/WS port');
  }

  return {
    port: address.port,
    bus,
    wsHandle,
    close: async () => {
      await wsHandle.close();
      await bus.close();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

describe('G1 Horizontal Scaling — Multi-Instance Redis Pub/Sub', () => {
  let instances: SimulatedBackendInstance[] = [];
  let clients: WsClientHandle[] = [];

  beforeAll(async () => {
    await prisma.$connect();
  });

  beforeEach(async () => {
    await prisma.wicketNotificationDispatch.deleteMany();
    await prisma.chatMessage.deleteMany();
    await prisma.prediction.deleteMany();
    await prisma.ballEvent.deleteMany();
    await prisma.innings.deleteMany();
    await prisma.match.deleteMany();
    await ensureDemoMatch();
  });

  afterEach(async () => {
    await Promise.all(clients.map((c) => c.close().catch(() => undefined)));
    clients = [];
    await Promise.all(instances.map((i) => i.close().catch(() => undefined)));
    instances = [];
    await shutdownRealtimeBus();
  });

  afterAll(async () => {
    await prisma.ballEvent.deleteMany();
    await prisma.innings.deleteMany();
    await prisma.match.deleteMany();
    await disconnectDatabase();
  });

  it('fans out every persisted ball once to clients across two backend instances in increasing seq order', async () => {
    const broker = new InProcessRedisBroker();
    // Instance A commits deliveries & publishes to Redis; Instance B only receives via Redis Pub/Sub
    const instanceA = await startBackendInstance(broker, 'api-1', {
      subscribeToLocalRecordings: true,
    });
    const instanceB = await startBackendInstance(broker, 'api-2', {
      subscribeToLocalRecordings: false,
    });
    instances.push(instanceA, instanceB);

    const clientA1 = await connectWsClient(instanceA.port, 'demo', 0);
    const clientB1 = await connectWsClient(instanceB.port, 'demo', 0);
    const clientB2 = await connectWsClient(instanceB.port, 'demo', 0);
    clients.push(clientA1, clientB1, clientB2);

    const generatedSeqs: number[] = [];
    for (let i = 0; i < 6; i += 1) {
      const outcome = await simulateMatchDelivery('demo');
      generatedSeqs.push(outcome.ball.seq);
    }

    await waitUntil(
      () =>
        clientA1.ballSeqs().length === 6 &&
        clientB1.ballSeqs().length === 6 &&
        clientB2.ballSeqs().length === 6,
      5000,
      'all 6 balls delivered across Instance A & Instance B',
    );

    // Extra settle wait to ensure zero duplicate deliveries arrive
    await new Promise((r) => setTimeout(r, 40));

    expect(generatedSeqs).toEqual([1, 2, 3, 4, 5, 6]);
    expect(clientA1.ballSeqs()).toEqual([1, 2, 3, 4, 5, 6]);
    expect(clientB1.ballSeqs()).toEqual([1, 2, 3, 4, 5, 6]);
    expect(clientB2.ballSeqs()).toEqual([1, 2, 3, 4, 5, 6]);
  });

  it('replays missed balls from DB before switching to Redis live stream across instance reconnects', async () => {
    const broker = new InProcessRedisBroker();
    const instanceA = await startBackendInstance(broker, 'api-1', {
      subscribeToLocalRecordings: true,
    });
    const instanceB = await startBackendInstance(broker, 'api-2', {
      subscribeToLocalRecordings: false,
    });
    instances.push(instanceA, instanceB);

    const client = await connectWsClient(instanceA.port, 'demo', 0);
    clients.push(client);

    // Receive balls 1 and 2 on Instance A
    await simulateMatchDelivery('demo');
    await simulateMatchDelivery('demo');
    await waitUntil(() => client.ballSeqs().length === 2, 3000, 'initial 2 balls');
    expect(client.ballSeqs()).toEqual([1, 2]);

    // Disconnect from Instance A while balls 3, 4, 5 are persisted
    await client.close();
    await simulateMatchDelivery('demo');
    await simulateMatchDelivery('demo');
    await simulateMatchDelivery('demo');

    // Reconnect to Instance B with since=2 while firing concurrent ball 6
    const reconnectPromise = connectWsClient(instanceB.port, 'demo', 2);
    const liveConcurrentPromise = simulateMatchDelivery('demo');
    const [reconnected] = await Promise.all([
      reconnectPromise,
      liveConcurrentPromise,
    ]);
    clients.push(reconnected);

    await simulateMatchDelivery('demo'); // ball 7 after replay_complete
    await waitUntil(
      () => reconnected.ballSeqs().length >= 5,
      5000,
      'replayed + live balls 3..7 on Instance B',
    );
    await new Promise((r) => setTimeout(r, 40));

    expect(reconnected.replayComplete()).toBe(true);
    expect(reconnected.ballSeqs()).toEqual([3, 4, 5, 6, 7]);
  });

  it('distributes chat and commentary messages across backend instances via Redis', async () => {
    const broker = new InProcessRedisBroker();
    const instanceA = await startBackendInstance(broker, 'api-1', {
      subscribeToLocalRecordings: true,
    });
    const instanceB = await startBackendInstance(broker, 'api-2', {
      subscribeToLocalRecordings: false,
    });
    instances.push(instanceA, instanceB);

    const clientOnB = await connectWsClient(instanceB.port, 'demo', 0);
    clients.push(clientOnB);

    await instanceA.bus.publish('demo', {
      type: 'chat',
      matchId: 'demo',
      message: {
        id: 'chat-cross-1',
        matchId: 'demo',
        userId: 'u1',
        userName: 'Fan One',
        userRole: 'fan',
        text: 'Hello from instance A!',
        createdAt: new Date().toISOString(),
      },
    });
    await instanceA.bus.publish('demo', {
      type: 'commentary',
      matchId: 'demo',
      ballId: 'ball-cross-1',
      seq: 1,
      commentary: 'Crisp drive through extra cover for four.',
    });

    await waitUntil(
      () =>
        clientOnB.messages.some((m) => m.type === 'chat') &&
        clientOnB.messages.some((m) => m.type === 'commentary'),
      3000,
      'cross-instance chat and commentary',
    );

    const chatMsg = clientOnB.messages.find((m) => m.type === 'chat');
    const commMsg = clientOnB.messages.find((m) => m.type === 'commentary');
    expect(chatMsg && chatMsg.type === 'chat' ? chatMsg.message.text : null).toBe(
      'Hello from instance A!',
    );
    expect(
      commMsg && commMsg.type === 'commentary' ? commMsg.commentary : null,
    ).toBe('Crisp drive through extra cover for four.');
  });

  it('prevents dual demo-simulator execution using Redis leader lease and supports failover', async () => {
    const broker = new InProcessRedisBroker();
    const { pubClient: pubA, subClient: subA } = broker.createConnectionPair();
    const { pubClient: pubB, subClient: subB } = broker.createConnectionPair();
    const busA = new RedisRealtimeBus({
      pubClient: pubA,
      subClient: subA,
      instanceId: 'sim-leader-1',
    });
    const busB = new RedisRealtimeBus({
      pubClient: pubB,
      subClient: subB,
      instanceId: 'sim-leader-2',
    });
    await Promise.all([busA.init(), busB.init()]);

    try {
      expect(await busA.tryAcquireLeaderLease('krikbuzz:leader:demo-simulator', 80)).toBe(
        true,
      );
      expect(await busB.tryAcquireLeaderLease('krikbuzz:leader:demo-simulator', 80)).toBe(
        false,
      );
      // Leader renewal works while follower stays blocked
      expect(await busA.tryAcquireLeaderLease('krikbuzz:leader:demo-simulator', 80)).toBe(
        true,
      );
      expect(await busB.tryAcquireLeaderLease('krikbuzz:leader:demo-simulator', 80)).toBe(
        false,
      );

      // Simulate leader stopping -> TTL expires -> standby takes over cleanly
      await new Promise((r) => setTimeout(r, 110));
      expect(await busB.tryAcquireLeaderLease('krikbuzz:leader:demo-simulator', 80)).toBe(
        true,
      );
    } finally {
      await Promise.all([busA.close(), busB.close()]);
    }
  });

  it('falls back cleanly to InMemoryRealtimeBus with warning when REDIS_URL is unset or unreachable', async () => {
    const warnSpy = vi.fn();
    const mockLogger = {
      info: vi.fn(),
      warn: warnSpy,
      error: vi.fn(),
    };

    const unsetStatus = await initializeRealtimeBus({
      redisUrl: '',
      instanceId: 'single-dev',
      logger: mockLogger,
    });
    expect(unsetStatus.mode).toBe('in-memory');
    expect(unsetStatus.multiInstanceReady).toBe(false);
    expect(warnSpy).toHaveBeenCalledWith(
      expect.stringContaining('Multi-instance WebSocket scaling is unavailable'),
    );

    warnSpy.mockClear();
    const unreachableStatus = await initializeRealtimeBus({
      redisUrl: 'redis://127.0.0.1:6399',
      connectTimeoutMs: 150,
      instanceId: 'degraded-dev',
      logger: mockLogger,
    });
    expect(unreachableStatus.mode).toBe('in-memory');
    expect(unreachableStatus.redisConfigured).toBe(true);
    expect(unreachableStatus.redisConnected).toBe(false);
    expect(unreachableStatus.multiInstanceReady).toBe(false);
    expect(getRealtimeBusStatus().mode).toBe('in-memory');
    expect(warnSpy).toHaveBeenCalledWith(
      expect.stringContaining('Multi-instance WebSocket scaling is unavailable'),
    );
  });
});
