import { EventEmitter } from 'node:events';
import type { ServerWsMessage } from '@krikbuzz/shared';

export interface RealtimeBusLike {
  publish(matchId: string, message: ServerWsMessage): Promise<void>;
  subscribe(
    matchId: string,
    handler: (message: ServerWsMessage) => void,
  ): () => void;
  close(): Promise<void>;
}

export interface RedisPubClient {
  publish(channel: string, message: string): Promise<number>;
  set(
    key: string,
    value: string,
    pxToken: 'PX',
    ttlMs: number,
    nxToken: 'NX',
  ): Promise<string | null>;
  eval(
    script: string,
    numkeys: number,
    ...args: Array<string | number>
  ): Promise<unknown>;
  get?(key: string): Promise<string | null>;
  psetex?(key: string, milliseconds: number, value: string): Promise<unknown>;
  del?(...keys: string[]): Promise<number>;
  incr?(key: string): Promise<number>;
  quit(): Promise<unknown>;
  disconnect?(): void;
  on?(event: string, listener: (...args: unknown[]) => void): unknown;
}

export interface RedisSubClient {
  psubscribe(pattern: string): Promise<unknown>;
  on(
    event: 'pmessage',
    listener: (pattern: string, channel: string, message: string) => void,
  ): unknown;
  on(event: string, listener: (...args: unknown[]) => void): unknown;
  off?(
    event: 'pmessage',
    listener: (pattern: string, channel: string, message: string) => void,
  ): unknown;
  off?(event: string, listener: (...args: unknown[]) => void): unknown;
  quit(): Promise<unknown>;
  disconnect?(): void;
}

interface RedisPubSubEnvelope {
  originInstanceId: string;
  matchId: string;
  message: ServerWsMessage;
}

export interface CacheInvalidationPayload {
  originInstanceId: string;
  keys?: string[];
  matchListGenBump?: boolean;
}

const RENEW_LEASE_LUA = `
if redis.call("get", KEYS[1]) == ARGV[1] then
  return redis.call("pexpire", KEYS[1], ARGV[2])
else
  return 0
end
`;

export interface RedisRealtimeBusOptions {
  pubClient: RedisPubClient;
  subClient: RedisSubClient;
  channelPrefix?: string;
  instanceId: string;
  logger?: Pick<Console, 'info' | 'warn' | 'error'>;
}

/**
 * Redis Pub/Sub backed RealtimeBus.
 * Every backend instance subscribes to `${channelPrefix}:match:*`.
 * Publishers send serialized events solely to Redis so Redis fans them out
 * once to every backend instance (including the publisher) before local WS broadcast.
 */
export class RedisRealtimeBus implements RealtimeBusLike {
  private readonly emitter = new EventEmitter();
  private readonly pubClient: RedisPubClient;
  private readonly subClient: RedisSubClient;
  private readonly channelPrefix: string;
  readonly instanceId: string;
  private readonly logger: Pick<Console, 'info' | 'warn' | 'error'>;
  private initialized = false;
  private closed = false;

  private readonly handlePMessage = (
    _pattern: string,
    channel: string,
    rawPayload: string,
  ): void => {
    if (this.closed) return;
    if (channel === this.cacheInvalidateChannel) {
      try {
        const payload = JSON.parse(rawPayload) as CacheInvalidationPayload;
        if (payload && payload.originInstanceId !== this.instanceId) {
          this.emitter.emit('cache:invalidate', payload);
        }
      } catch {
        // Ignore malformed cache invalidation frames
      }
      return;
    }

    let parsed: RedisPubSubEnvelope;
    try {
      parsed = JSON.parse(rawPayload) as RedisPubSubEnvelope;
    } catch (error) {
      this.logger.warn(
        `[krikbuzz-realtime] ignoring malformed Redis message on ${channel}:`,
        error instanceof Error ? error.message : String(error),
      );
      return;
    }

    if (!parsed || typeof parsed.matchId !== 'string' || !parsed.message) {
      return;
    }

    this.emitter.emit(`match:${parsed.matchId}`, parsed.message);
  };

  constructor(options: RedisRealtimeBusOptions) {
    this.emitter.setMaxListeners(0);
    this.pubClient = options.pubClient;
    this.subClient = options.subClient;
    this.channelPrefix = options.channelPrefix ?? 'krikbuzz';
    this.instanceId = options.instanceId;
    this.logger = options.logger ?? console;
  }

  get pattern(): string {
    return `${this.channelPrefix}:match:*`;
  }

  get cacheInvalidateChannel(): string {
    return `${this.channelPrefix}:cache:invalidate`;
  }

  channelForMatch(matchId: string): string {
    return `${this.channelPrefix}:match:${matchId}`;
  }

  async init(): Promise<void> {
    if (this.initialized || this.closed) return;
    this.subClient.on('pmessage', this.handlePMessage);
    await this.subClient.psubscribe(this.pattern);
    await this.subClient.psubscribe(this.cacheInvalidateChannel);
    this.initialized = true;
  }

  getCacheClient(): RedisPubClient | null {
    if (this.closed) return null;
    if (
      typeof this.pubClient.get === 'function' &&
      typeof this.pubClient.psetex === 'function' &&
      typeof this.pubClient.del === 'function'
    ) {
      return this.pubClient;
    }
    return null;
  }

  async publishCacheInvalidation(
    payload: Omit<CacheInvalidationPayload, 'originInstanceId'>,
  ): Promise<void> {
    if (this.closed) return;
    try {
      const envelope: CacheInvalidationPayload = {
        originInstanceId: this.instanceId,
        ...payload,
      };
      await this.pubClient.publish(
        this.cacheInvalidateChannel,
        JSON.stringify(envelope),
      );
    } catch {
      // Cache invalidation broadcast failure must never break writes or live broadcast
    }
  }

  onCacheInvalidation(
    handler: (payload: CacheInvalidationPayload) => void,
  ): () => void {
    this.emitter.on('cache:invalidate', handler);
    return () => {
      this.emitter.off('cache:invalidate', handler);
    };
  }

  async publish(matchId: string, message: ServerWsMessage): Promise<void> {
    if (this.closed) return;
    const envelope: RedisPubSubEnvelope = {
      originInstanceId: this.instanceId,
      matchId,
      message,
    };
    const channel = this.channelForMatch(matchId);

    try {
      await this.pubClient.publish(channel, JSON.stringify(envelope));
    } catch (error) {
      this.logger.warn(
        `[krikbuzz-realtime] Redis publish failed (${error instanceof Error ? error.message : String(error)}); falling back to local delivery for match '${matchId}'.`,
      );
      this.emitter.emit(`match:${matchId}`, message);
    }
  }

  subscribe(
    matchId: string,
    handler: (message: ServerWsMessage) => void,
  ): () => void {
    const localEvent = `match:${matchId}`;
    this.emitter.on(localEvent, handler);
    return () => {
      this.emitter.off(localEvent, handler);
    };
  }

  /**
   * Acquires or renews a short-lived leader lease so only one backend instance
   * drives the demo match simulator at a time when connected to shared Redis.
   */
  async tryAcquireLeaderLease(
    leaseKey: string,
    ttlMs: number,
  ): Promise<boolean> {
    if (this.closed) return false;
    try {
      const acquired = await this.pubClient.set(
        leaseKey,
        this.instanceId,
        'PX',
        ttlMs,
        'NX',
      );
      if (acquired === 'OK') {
        return true;
      }
      const renewed = await this.pubClient.eval(
        RENEW_LEASE_LUA,
        1,
        leaseKey,
        this.instanceId,
        String(ttlMs),
      );
      return Number(renewed) === 1;
    } catch (error) {
      this.logger.warn(
        `[krikbuzz-realtime] Redis simulator lease check failed (${error instanceof Error ? error.message : String(error)}).`,
      );
      return false;
    }
  }

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    this.subClient.off?.('pmessage', this.handlePMessage);
    this.emitter.removeAllListeners();

    await Promise.allSettled([
      this.pubClient.quit().catch(() => {
        this.pubClient.disconnect?.();
      }),
      this.subClient.quit().catch(() => {
        this.subClient.disconnect?.();
      }),
    ]);
  }
}
