import type { ChatMessageDto, PublicUser, UserRole } from '@krikbuzz/shared';
import { prisma } from '../../db/prisma.js';
import { moderateChatContent } from '../../services/moderation.service.js';
import {
  cacheKeyChat,
  getCachedChatMessages,
  invalidateCacheKeys,
} from '../../utils/cache.js';
import { NotFoundError, TooManyRequestsError } from '../../utils/errors.js';
import { DEMO_MATCH_ID, ensureDemoMatch } from '../matches/match.repository.js';
import { getRealtimeBus } from '../realtime/realtimeBus.js';

const CHAT_RATE_LIMIT_MAX = 5;
const CHAT_RATE_WINDOW_MS = 10_000;

const userRateWindows = new Map<string, number[]>();
const userChatLocks = new Map<string, Promise<unknown>>();

function withUserChatLock<T>(userId: string, fn: () => Promise<T>): Promise<T> {
  const prev = userChatLocks.get(userId) ?? Promise.resolve();
  const next = prev.then(fn, fn);
  const cleanup = () => {
    if (userChatLocks.get(userId) === tracked) {
      userChatLocks.delete(userId);
    }
  };
  const tracked = next.then(cleanup, cleanup);
  userChatLocks.set(userId, tracked);
  return next;
}

export function resetChatRateLimitsForTesting(): void {
  userRateWindows.clear();
}

function enforceUserChatRateLimit(userId: string, now = Date.now()): void {
  const existing = userRateWindows.get(userId) ?? [];
  const withinWindow = existing.filter((ts) => now - ts < CHAT_RATE_WINDOW_MS);

  if (withinWindow.length >= CHAT_RATE_LIMIT_MAX) {
    userRateWindows.set(userId, withinWindow);
    throw new TooManyRequestsError(
      'Rate limit exceeded: maximum 5 chat messages per 10 seconds.',
    );
  }

  withinWindow.push(now);
  userRateWindows.set(userId, withinWindow);
}

export async function postMatchChatMessage(params: {
  matchId: string;
  user: PublicUser;
  content: string;
}): Promise<ChatMessageDto> {
  let match = await prisma.match.findUnique({
    where: { id: params.matchId },
    select: { id: true },
  });

  if (!match && params.matchId === DEMO_MATCH_ID) {
    await ensureDemoMatch();
    match = await prisma.match.findUnique({
      where: { id: params.matchId },
      select: { id: true },
    });
  }

  if (!match) {
    throw new NotFoundError(`Match '${params.matchId}' not found`);
  }

  await withUserChatLock(params.user.id, async () => {
    enforceUserChatRateLimit(params.user.id);
  });

  // Run moderation BEFORE persistence or broadcast; throws 422 if blocked or 503 if unavailable
  await moderateChatContent(params.content);

  const saved = await prisma.chatMessage.create({
    data: {
      matchId: params.matchId,
      userId: params.user.id,
      content: params.content,
    },
    include: {
      user: {
        select: { id: true, name: true, role: true },
      },
    },
  });

  const dto: ChatMessageDto = {
    id: saved.id,
    matchId: saved.matchId,
    userId: saved.userId,
    userName: saved.user.name,
    userRole: saved.user.role as UserRole,
    content: saved.content,
    createdAt: saved.createdAt.toISOString(),
  };

  await Promise.all([
    invalidateCacheKeys([cacheKeyChat(params.matchId)]),
    getRealtimeBus().publish(params.matchId, {
      type: 'chat',
      matchId: params.matchId,
      message: dto,
    }),
  ]);

  return dto;
}

export async function getMatchChatMessages(
  matchId: string,
  limit = 50,
): Promise<ChatMessageDto[]> {
  const cappedLimit = Math.min(Math.max(1, limit), 100);
  const allRecent = await getCachedChatMessages(matchId, () =>
    getMatchChatMessagesFromDb(matchId, 100),
  );
  return allRecent.slice(-cappedLimit);
}

async function getMatchChatMessagesFromDb(
  matchId: string,
  limit = 100,
): Promise<ChatMessageDto[]> {
  const cappedLimit = Math.min(Math.max(1, limit), 100);
  const [match, rows] = await Promise.all([
    prisma.match.findUnique({
      where: { id: matchId },
      select: { id: true },
    }),
    prisma.chatMessage.findMany({
      where: { matchId },
      orderBy: { createdAt: 'desc' },
      take: cappedLimit,
      select: {
        id: true,
        matchId: true,
        userId: true,
        content: true,
        createdAt: true,
        user: {
          select: { name: true, role: true },
        },
      },
    }),
  ]);

  if (!match) {
    if (matchId === DEMO_MATCH_ID) {
      await ensureDemoMatch();
      return [];
    }
    throw new NotFoundError(`Match '${matchId}' not found`);
  }

  return rows.reverse().map((row) => ({
    id: row.id,
    matchId: row.matchId,
    userId: row.userId,
    userName: row.user.name,
    userRole: row.user.role as UserRole,
    content: row.content,
    createdAt: row.createdAt.toISOString(),
  }));
}
