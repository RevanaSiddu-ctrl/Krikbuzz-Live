import { EventEmitter } from 'node:events';
import os from 'node:os';
import { Redis } from 'ioredis';
import type { ServerWsMessage } from '@krikbuzz/shared';
import { config } from '../../config/env.js';
import {
  type CacheInvalidationPayload,
  type RedisPubClient,
  RedisRealtimeBus,
} from './redisBus.js';

export {
  type CacheInvalidationPayload,
  type RedisPubClient,
  RedisRealtimeBus,
} from './redisBus.js';

/**
 * Abstraction for match-room event pub/sub so a Redis Pub/Sub adapter can be
 * plugged in for multi-instance horizontal scaling without changing WS handlers.
 */
export interface RealtimeBus {
  publish(matchId: string, message: ServerWsMessage): Promise<void>;
  subscribe(
    matchId: string,
    handler: (message: ServerWsMessage) => void,
  ): () => void;
  close(): Promise<void>;
}

export class InMemoryRealtimeBus implements RealtimeBus {
  private readonly emitter = new EventEmitter();

  constructor() {
    this.emitter.setMaxListeners(0);
  }

  async publish(matchId: string, message: ServerWsMessage): Promise<void> {
    this.emitter.emit(`match:${matchId}`, message);
  }

  subscribe(
    matchId: string,
    handler: (message: ServerWsMessage) => void,
  ): () => void {
    const channel = `match:${matchId}`;
    this.emitter.on(channel, handler);
    return () => {
      this.emitter.off(channel, handler);
    };
  }

  async close(): Promise<void> {
    this.emitter.removeAllListeners();
  }
}

export type RealtimeBusMode = 'in-memory' | 'redis';

export interface RealtimeBusStatus {
  mode: RealtimeBusMode;
  redisConfigured: boolean;
  redisConnected: boolean;
  multiInstanceReady: boolean;
  channelPrefix: string;
  instanceId: string;
  warning?: string;
}

function resolveInstanceId(override?: string): string {
  return (
    override?.trim() ||
    config.INSTANCE_ID ||
    `${os.hostname()}-${process.pid}`
  );
}

let activeBus: RealtimeBus = new InMemoryRealtimeBus();
let unsubscribeBusCacheInvalidation: (() => void) | null = null;
const cacheInvalidationListeners = new Set<
  (payload: CacheInvalidationPayload) => void
>();

function attachBusCacheInvalidation(bus: RealtimeBus): void {
  unsubscribeBusCacheInvalidation?.();
  unsubscribeBusCacheInvalidation = null;
  if (bus instanceof RedisRealtimeBus) {
    unsubscribeBusCacheInvalidation = bus.onCacheInvalidation((payload) => {
      for (const listener of cacheInvalidationListeners) {
        try {
          listener(payload);
        } catch {
          // Ignore listener errors
        }
      }
    });
  }
}

export function getRedisCacheClient(): RedisPubClient | null {
  return activeBus instanceof RedisRealtimeBus ? activeBus.getCacheClient() : null;
}

export function subscribeCacheInvalidation(
  listener: (payload: CacheInvalidationPayload) => void,
): () => void {
  cacheInvalidationListeners.add(listener);
  return () => {
    cacheInvalidationListeners.delete(listener);
  };
}

export async function publishCacheInvalidation(
  payload: Omit<CacheInvalidationPayload, 'originInstanceId'>,
): Promise<void> {
  if (activeBus instanceof RedisRealtimeBus) {
    await activeBus.publishCacheInvalidation(payload);
  }
}
let busStatus: RealtimeBusStatus = {
  mode: 'in-memory',
  redisConfigured: Boolean(config.REDIS_URL),
  redisConnected: false,
  multiInstanceReady: false,
  channelPrefix: config.REDIS_CHANNEL_PREFIX,
  instanceId: resolveInstanceId(),
  warning:
    'Realtime bus not initialized; defaulting to single-instance in-memory mode.',
};

export function getRealtimeBus(): RealtimeBus {
  return activeBus;
}

export function getRealtimeBusStatus(): RealtimeBusStatus {
  return { ...busStatus };
}

export function setRealtimeBusForScaling(bus: RealtimeBus): void {
  activeBus = bus;
  attachBusCacheInvalidation(bus);
  if (bus instanceof RedisRealtimeBus) {
    busStatus = {
      mode: 'redis',
      redisConfigured: true,
      redisConnected: true,
      multiInstanceReady: true,
      channelPrefix: config.REDIS_CHANNEL_PREFIX,
      instanceId: bus.instanceId,
    };
  } else {
    busStatus = {
      mode: 'in-memory',
      redisConfigured: Boolean(config.REDIS_URL),
      redisConnected: false,
      multiInstanceReady: false,
      channelPrefix: config.REDIS_CHANNEL_PREFIX,
      instanceId: resolveInstanceId(),
    };
  }
}

export interface InitializeRealtimeBusOptions {
  redisUrl?: string;
  channelPrefix?: string;
  connectTimeoutMs?: number;
  instanceId?: string;
  logger?: Pick<Console, 'info' | 'warn' | 'error'>;
}

/**
 * Initializes the process-wide realtime bus. Uses Redis Pub/Sub when REDIS_URL
 * is configured and reachable; otherwise falls back cleanly to single-instance
 * InMemoryRealtimeBus and logs clearly that multi-instance scaling is unavailable.
 */
export async function initializeRealtimeBus(
  options: InitializeRealtimeBusOptions = {},
): Promise<RealtimeBusStatus> {
  const logger = options.logger ?? console;
  const redisUrl = options.redisUrl ?? config.REDIS_URL;
  const channelPrefix =
    options.channelPrefix ?? config.REDIS_CHANNEL_PREFIX ?? 'krikbuzz';
  const connectTimeoutMs =
    options.connectTimeoutMs ?? config.REDIS_CONNECT_TIMEOUT_MS;
  const instanceId = resolveInstanceId(options.instanceId);

  if (!redisUrl) {
    await activeBus.close().catch(() => undefined);
    activeBus = new InMemoryRealtimeBus();
    attachBusCacheInvalidation(activeBus);
    const warning =
      'REDIS_URL is not configured; using single-instance InMemoryRealtimeBus. Multi-instance WebSocket scaling is unavailable.';
    logger.warn(`[krikbuzz-realtime] ${warning} (instance=${instanceId})`);
    busStatus = {
      mode: 'in-memory',
      redisConfigured: false,
      redisConnected: false,
      multiInstanceReady: false,
      channelPrefix,
      instanceId,
      warning,
    };
    return getRealtimeBusStatus();
  }

  let pubClient: Redis | undefined;
  let subClient: Redis | undefined;

  try {
    const clientOptions = {
      lazyConnect: true,
      connectTimeout: connectTimeoutMs,
      family: 0,
      maxRetriesPerRequest: 1,
      enableReadyCheck: true,
      ...(redisUrl.toLowerCase().startsWith('rediss://') ? { tls: {} } : {}),
      retryStrategy: (times: number) =>
        times <= 3 ? Math.min(times * 200, 1000) : null,
    };

    pubClient = new Redis(redisUrl, clientOptions);
    subClient = new Redis(redisUrl, clientOptions);

    // Attach error handlers immediately so failed connections don't throw unhandled events
    pubClient.on('error', (err) => {
      logger.warn(
        `[krikbuzz-realtime] Redis pub client error (instance=${instanceId}):`,
        err.message,
      );
    });
    subClient.on('error', (err) => {
      logger.warn(
        `[krikbuzz-realtime] Redis sub client error (instance=${instanceId}):`,
        err.message,
      );
    });

    await Promise.all([pubClient.connect(), subClient.connect()]);

    const redisBus = new RedisRealtimeBus({
      pubClient,
      subClient,
      channelPrefix,
      instanceId,
      logger,
    });
    await redisBus.init();

    await activeBus.close().catch(() => undefined);
    activeBus = redisBus;
    attachBusCacheInvalidation(redisBus);
    busStatus = {
      mode: 'redis',
      redisConfigured: true,
      redisConnected: true,
      multiInstanceReady: true,
      channelPrefix,
      instanceId,
    };
    logger.info(
      `[krikbuzz-realtime] Redis Pub/Sub active (instance=${instanceId}, pattern=${redisBus.pattern}) — multi-instance horizontal scaling enabled.`,
    );
    return getRealtimeBusStatus();
  } catch (error) {
    pubClient?.disconnect();
    subClient?.disconnect();

    await activeBus.close().catch(() => undefined);
    activeBus = new InMemoryRealtimeBus();
    attachBusCacheInvalidation(activeBus);

    const reason = error instanceof Error ? error.message : String(error);
    const warning = `Redis unavailable (${reason}); falling back to single-instance InMemoryRealtimeBus. Multi-instance WebSocket scaling is unavailable.`;
    logger.warn(`[krikbuzz-realtime] ${warning} (instance=${instanceId})`);
    busStatus = {
      mode: 'in-memory',
      redisConfigured: true,
      redisConnected: false,
      multiInstanceReady: false,
      channelPrefix,
      instanceId,
      warning,
    };
    return getRealtimeBusStatus();
  }
}

export async function tryAcquireDemoSimulatorLease(
  ttlMs = 10_000,
): Promise<boolean> {
  if (activeBus instanceof RedisRealtimeBus) {
    return activeBus.tryAcquireLeaderLease(
      `${busStatus.channelPrefix}:leader:demo-simulator`,
      ttlMs,
    );
  }
  return true;
}

export async function shutdownRealtimeBus(): Promise<void> {
  unsubscribeBusCacheInvalidation?.();
  unsubscribeBusCacheInvalidation = null;
  await activeBus.close().catch(() => undefined);
  activeBus = new InMemoryRealtimeBus();
  busStatus = {
    mode: 'in-memory',
    redisConfigured: Boolean(config.REDIS_URL),
    redisConnected: false,
    multiInstanceReady: false,
    channelPrefix: config.REDIS_CHANNEL_PREFIX,
    instanceId: resolveInstanceId(),
  };
}
