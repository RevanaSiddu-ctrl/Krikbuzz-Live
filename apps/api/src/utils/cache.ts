import type {
  BallEventDto,
  ChatMessageDto,
  LeaderboardEntryDto,
  MatchDetailDto,
} from '@krikbuzz/shared';
import { config } from '../config/env.js';
import { registerPrismaTestResetListener } from '../db/prisma.js';
import {
  getRedisCacheClient,
  publishCacheInvalidation,
  subscribeCacheInvalidation,
} from '../modules/realtime/realtimeBus.js';
import type { ListMatchesOptions, ListMatchesResult } from '../modules/matches/match.repository.js';

interface L1Entry {
  value: unknown;
  expiresAt: number;
}

export interface RecentBallsCachePayload {
  minSeq: number;
  maxSeq: number;
  completeFromZero: boolean;
  balls: BallEventDto[];
}

export const RECENT_BALLS_CACHE_LIMIT = 100;

const l1Cache = new Map<string, L1Entry>();
const inFlightLoads = new Map<string, Promise<unknown>>();
const keyEpochs = new Map<string, number>();

let localMatchListGeneration = 1;
let redisMatchListGenCache: { value: number; expiresAt: number } | null = null;
let warnedRedisCacheFailure = false;
let cacheHitsForTesting = 0;
let cacheMissesForTesting = 0;

function redisPrefix(): string {
  return `${config.REDIS_CHANNEL_PREFIX}:cache`;
}

function toRedisKey(key: string): string {
  return `${redisPrefix()}:${key}`;
}

function matchListGenRedisKey(): string {
  return `${redisPrefix()}:gen:matches_list`;
}

function bumpKeyEpoch(key: string): number {
  const next = (keyEpochs.get(key) ?? 0) + 1;
  keyEpochs.set(key, next);
  return next;
}

function getKeyEpoch(key: string): number {
  return keyEpochs.get(key) ?? 0;
}

function setL1(key: string, value: unknown, ttlMs: number): void {
  const maxEntries = config.CACHE_L1_MAX_ENTRIES;
  if (l1Cache.has(key)) {
    l1Cache.delete(key);
  }
  while (l1Cache.size >= maxEntries) {
    const oldestKey = l1Cache.keys().next().value;
    if (oldestKey === undefined) break;
    l1Cache.delete(oldestKey);
  }
  l1Cache.set(key, {
    value,
    expiresAt: Date.now() + ttlMs,
  });
}

function getL1<T>(key: string): { hit: true; value: T } | { hit: false } {
  const entry = l1Cache.get(key);
  if (!entry) {
    return { hit: false };
  }
  if (entry.expiresAt <= Date.now()) {
    l1Cache.delete(key);
    return { hit: false };
  }
  // Refresh LRU order
  l1Cache.delete(key);
  l1Cache.set(key, entry);
  return { hit: true, value: entry.value as T };
}

function clearMatchListL1Entries(): void {
  for (const key of Array.from(l1Cache.keys())) {
    if (key.startsWith('matches:list:')) {
      l1Cache.delete(key);
    }
  }
  for (const key of Array.from(inFlightLoads.keys())) {
    if (key.startsWith('matches:list:')) {
      inFlightLoads.delete(key);
      bumpKeyEpoch(key);
    }
  }
}

// Keep L1 caches synchronized across instances via the existing Redis Pub/Sub bus
subscribeCacheInvalidation((payload) => {
  if (payload.matchListGenBump) {
    localMatchListGeneration += 1;
    redisMatchListGenCache = null;
    clearMatchListL1Entries();
  }
  if (Array.isArray(payload.keys)) {
    for (const key of payload.keys) {
      bumpKeyEpoch(key);
      l1Cache.delete(key);
      inFlightLoads.delete(key);
    }
  }
});

function logRedisFallbackOnce(err: unknown): void {
  if (warnedRedisCacheFailure || process.env.NODE_ENV === 'test') {
    return;
  }
  warnedRedisCacheFailure = true;
  console.warn(
    '[krikbuzz-cache] Redis cache unavailable; falling back cleanly:',
    err instanceof Error ? err.message : String(err),
  );
}

async function resolveMatchListGeneration(): Promise<number> {
  const redis = getRedisCacheClient();
  if (!redis?.get) {
    return localMatchListGeneration;
  }

  if (redisMatchListGenCache && redisMatchListGenCache.expiresAt > Date.now()) {
    return redisMatchListGenCache.value;
  }

  try {
    const raw = await redis.get(matchListGenRedisKey());
    const parsed = raw ? Number.parseInt(raw, 10) : 0;
    const effective = Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
    redisMatchListGenCache = {
      value: effective,
      expiresAt: Date.now() + Math.min(config.CACHE_TTL_MATCH_LIST_MS, 2000),
    };
    return effective;
  } catch (err) {
    logRedisFallbackOnce(err);
    return localMatchListGeneration;
  }
}

export function cacheKeyMatchDetail(matchId: string): string {
  return `match:${matchId}`;
}

export function cacheKeyLeaderboard(matchId: string): string {
  return `leaderboard:${matchId}`;
}

export function cacheKeyChat(matchId: string): string {
  return `chat:${matchId}`;
}

export function cacheKeyRecentBalls(matchId: string): string {
  return `balls-recent:${matchId}`;
}

export function cacheKeyMatchList(
  generation: number,
  options: ListMatchesOptions = {},
): string {
  const limit = Math.min(Math.max(1, Math.trunc(options.limit ?? 24)), 50);
  const offset = Math.max(0, Math.trunc(options.offset ?? 0));
  const status = options.status ?? 'all';
  const search = encodeURIComponent(options.search?.trim() ?? '');
  return `matches:list:g=${generation}:l=${limit}:o=${offset}:st=${status}:q=${search}`;
}

export async function getOrLoadCached<T>(
  key: string,
  ttlMs: number,
  loader: () => Promise<T>,
  options: { skipRedis?: boolean } = {},
): Promise<T> {
  if (!config.CACHE_ENABLED) {
    return loader();
  }

  const l1Hit = getL1<T>(key);
  if (l1Hit.hit) {
    cacheHitsForTesting += 1;
    return l1Hit.value;
  }

  const existingLoad = inFlightLoads.get(key) as Promise<T> | undefined;
  if (existingLoad) {
    cacheHitsForTesting += 1;
    return existingLoad;
  }

  const startEpoch = getKeyEpoch(key);

  const loadPromise = (async (): Promise<T> => {
    const redis = options.skipRedis ? null : getRedisCacheClient();

    if (redis?.get) {
      try {
        const raw = await redis.get(toRedisKey(key));
        if (raw !== null) {
          cacheHitsForTesting += 1;
          const parsed = JSON.parse(raw) as T;
          if (getKeyEpoch(key) === startEpoch) {
            setL1(key, parsed, ttlMs);
          }
          return parsed;
        }
      } catch (err) {
        logRedisFallbackOnce(err);
      }
    }

    cacheMissesForTesting += 1;
    const fresh = await loader();

    // Never poison L1 or Redis if an invalidation occurred while DB query was in flight
    if (getKeyEpoch(key) === startEpoch) {
      setL1(key, fresh, ttlMs);
      if (redis?.psetex) {
        try {
          await redis.psetex(toRedisKey(key), ttlMs, JSON.stringify(fresh));
        } catch (err) {
          logRedisFallbackOnce(err);
        }
      }
    }

    return fresh;
  })().finally(() => {
    if (inFlightLoads.get(key) === loadPromise) {
      inFlightLoads.delete(key);
    }
  });

  inFlightLoads.set(key, loadPromise);
  return loadPromise;
}

export async function getCachedMatchList(
  options: ListMatchesOptions,
  loader: () => Promise<ListMatchesResult>,
): Promise<ListMatchesResult> {
  if (!config.CACHE_ENABLED) {
    return loader();
  }
  const gen = await resolveMatchListGeneration();
  const key = cacheKeyMatchList(gen, options);
  // Skip Redis for arbitrary free-text search queries to avoid unbounded Redis key cardinality
  const hasSearch = Boolean(options.search?.trim());
  return getOrLoadCached(key, config.CACHE_TTL_MATCH_LIST_MS, loader, {
    skipRedis: hasSearch,
  });
}

export function getCachedMatchDetail(
  matchId: string,
  loader: () => Promise<MatchDetailDto | null>,
): Promise<MatchDetailDto | null> {
  return getOrLoadCached(
    cacheKeyMatchDetail(matchId),
    config.CACHE_TTL_MATCH_MS,
    loader,
  );
}

export function getCachedLeaderboard(
  matchId: string,
  loader: () => Promise<LeaderboardEntryDto[]>,
): Promise<LeaderboardEntryDto[]> {
  return getOrLoadCached(
    cacheKeyLeaderboard(matchId),
    config.CACHE_TTL_LEADERBOARD_MS,
    loader,
  );
}

export function getCachedChatMessages(
  matchId: string,
  loader: () => Promise<ChatMessageDto[]>,
): Promise<ChatMessageDto[]> {
  return getOrLoadCached(cacheKeyChat(matchId), config.CACHE_TTL_CHAT_MS, loader);
}

export function getCachedRecentBallsWindow(
  matchId: string,
  loader: () => Promise<RecentBallsCachePayload>,
): Promise<RecentBallsCachePayload> {
  return getOrLoadCached(
    cacheKeyRecentBalls(matchId),
    config.CACHE_TTL_BALLS_MS,
    loader,
  );
}

export async function invalidateCacheKeys(keys: string[]): Promise<void> {
  if (keys.length === 0) return;

  for (const key of keys) {
    bumpKeyEpoch(key);
    l1Cache.delete(key);
    inFlightLoads.delete(key);
  }

  const redis = getRedisCacheClient();
  if (redis?.del) {
    try {
      await redis.del(...keys.map(toRedisKey));
    } catch (err) {
      logRedisFallbackOnce(err);
    }
  }

  await publishCacheInvalidation({ keys });
}

export async function invalidateMatchListCache(): Promise<void> {
  localMatchListGeneration += 1;
  redisMatchListGenCache = null;
  clearMatchListL1Entries();

  const redis = getRedisCacheClient();
  if (redis?.incr) {
    try {
      await redis.incr(matchListGenRedisKey());
    } catch (err) {
      logRedisFallbackOnce(err);
    }
  }

  await publishCacheInvalidation({ matchListGenBump: true });
}

export async function invalidateMatchCachesOnDelivery(params: {
  matchId: string;
  includeLeaderboard?: boolean;
  includeChat?: boolean;
  extraMatchIds?: string[];
}): Promise<void> {
  const keys = [
    cacheKeyMatchDetail(params.matchId),
    cacheKeyRecentBalls(params.matchId),
  ];
  if (params.includeLeaderboard) {
    keys.push(cacheKeyLeaderboard(params.matchId));
  }
  if (params.includeChat) {
    keys.push(cacheKeyChat(params.matchId));
  }
  for (const extraId of params.extraMatchIds ?? []) {
    keys.push(
      cacheKeyMatchDetail(extraId),
      cacheKeyRecentBalls(extraId),
      cacheKeyChat(extraId),
    );
  }

  await Promise.all([
    invalidateCacheKeys(keys),
    invalidateMatchListCache(),
  ]);
}

export function clearPublicCacheL1(): void {
  for (const key of Array.from(l1Cache.keys())) {
    bumpKeyEpoch(key);
  }
  for (const key of Array.from(inFlightLoads.keys())) {
    bumpKeyEpoch(key);
  }
  l1Cache.clear();
  inFlightLoads.clear();
  localMatchListGeneration += 1;
  redisMatchListGenCache = null;
  warnedRedisCacheFailure = false;
  cacheHitsForTesting = 0;
  cacheMissesForTesting = 0;
}

registerPrismaTestResetListener(clearPublicCacheL1);

export function getPublicCacheStatsForTesting(): {
  l1Size: number;
  inFlightSize: number;
  matchListGeneration: number;
  hits: number;
  misses: number;
} {
  return {
    l1Size: l1Cache.size,
    inFlightSize: inFlightLoads.size,
    matchListGeneration: localMatchListGeneration,
    hits: cacheHitsForTesting,
    misses: cacheMissesForTesting,
  };
}
