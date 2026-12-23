import { Prisma } from '@prisma/client';
import * as webpush from 'web-push';
import {
  deriveInningsScorecard,
  type PushPreferencesInput,
  type PushStatusResponse,
  type PushSubscriptionInput,
  type PushSubscriptionSummaryDto,
  type PushVapidConfigResponse,
  type WicketPushPayload,
} from '@krikbuzz/shared';
import { config } from '../../config/env.js';
import { prisma } from '../../db/prisma.js';
import {
  toBallEventDto,
  type RecordedBallOutcome,
} from '../matches/match.repository.js';

export interface PushSenderParams {
  subscription: {
    endpoint: string;
    keys: {
      p256dh: string;
      auth: string;
    };
  };
  payload: string;
  vapidDetails: {
    subject: string;
    publicKey: string;
    privateKey: string;
  };
}

export type PushSender = (params: PushSenderParams) => Promise<void>;

interface VapidOverride {
  publicKey?: string;
  privateKey?: string;
  subject?: string;
}

let customPushSender: PushSender | null = null;
let customVapidOverride: VapidOverride | null = null;

export function setPushSenderForTesting(sender: PushSender | null): void {
  customPushSender = sender;
}

export function setVapidConfigForTesting(override: VapidOverride | null): void {
  customVapidOverride = override;
}

function resolveVapidKeys(): {
  configured: boolean;
  publicKey: string | null;
  privateKey: string | null;
  subject: string;
} {
  const publicKey = customVapidOverride
    ? customVapidOverride.publicKey ?? null
    : config.VAPID_PUBLIC_KEY ?? null;
  const privateKey = customVapidOverride
    ? customVapidOverride.privateKey ?? null
    : config.VAPID_PRIVATE_KEY ?? null;
  const subject = customVapidOverride?.subject ?? config.VAPID_SUBJECT;

  const configured = Boolean(publicKey && privateKey);
  return {
    configured,
    publicKey: configured ? publicKey : null,
    privateKey: configured ? privateKey : null,
    subject,
  };
}

const defaultPushSender: PushSender = async ({
  subscription,
  payload,
  vapidDetails,
}) => {
  await webpush.sendNotification(subscription, payload, {
    vapidDetails,
    TTL: 60,
    urgency: 'high',
  });
};

export function getVapidPublicConfig(): PushVapidConfigResponse {
  const vapid = resolveVapidKeys();
  return {
    configured: vapid.configured,
    publicKey: vapid.publicKey,
  };
}

function toSummaryDto(row: {
  id: string;
  endpoint: string;
  matchId: string | null;
  enabled: boolean;
  wicketsOnly: boolean;
  updatedAt: Date;
}): PushSubscriptionSummaryDto {
  return {
    id: row.id,
    endpoint: row.endpoint,
    matchId: row.matchId,
    enabled: row.enabled,
    wicketsOnly: row.wicketsOnly,
    updatedAt: row.updatedAt.toISOString(),
  };
}

export async function getUserPushStatus(userId: string): Promise<PushStatusResponse> {
  const vapid = resolveVapidKeys();
  const rows = await prisma.pushSubscription.findMany({
    where: { userId },
    orderBy: { updatedAt: 'desc' },
  });

  const primary = rows[0];
  return {
    configured: vapid.configured,
    publicKey: vapid.publicKey,
    subscribed: rows.length > 0,
    enabled: rows.some((r) => r.enabled),
    wicketsOnly: primary?.wicketsOnly ?? true,
    matchId: primary?.matchId ?? null,
    subscriptionCount: rows.length,
    subscriptions: rows.map(toSummaryDto),
  };
}

export async function upsertUserPushSubscription(
  userId: string,
  input: PushSubscriptionInput,
): Promise<PushStatusResponse> {
  await prisma.pushSubscription.upsert({
    where: { endpoint: input.endpoint },
    update: {
      userId,
      p256dh: input.keys.p256dh,
      auth: input.keys.auth,
      matchId: input.matchId ?? null,
      wicketsOnly: input.wicketsOnly ?? true,
      enabled: true,
    },
    create: {
      userId,
      endpoint: input.endpoint,
      p256dh: input.keys.p256dh,
      auth: input.keys.auth,
      matchId: input.matchId ?? null,
      wicketsOnly: input.wicketsOnly ?? true,
      enabled: true,
    },
  });

  return getUserPushStatus(userId);
}

export async function updateUserPushPreferences(
  userId: string,
  input: PushPreferencesInput,
): Promise<PushStatusResponse> {
  await prisma.pushSubscription.updateMany({
    where: { userId },
    data: {
      enabled: input.enabled,
      ...(input.wicketsOnly !== undefined ? { wicketsOnly: input.wicketsOnly } : {}),
      ...(input.matchId !== undefined ? { matchId: input.matchId } : {}),
    },
  });

  return getUserPushStatus(userId);
}

export async function unsubscribeUserPush(
  userId: string,
  endpoint?: string,
): Promise<PushStatusResponse> {
  if (endpoint) {
    await prisma.pushSubscription.deleteMany({
      where: { userId, endpoint },
    });
  } else {
    await prisma.pushSubscription.deleteMany({
      where: { userId },
    });
  }

  return getUserPushStatus(userId);
}

async function buildWicketNotificationPayload(
  outcome: RecordedBallOutcome,
): Promise<WicketPushPayload | null> {
  const { ball } = outcome;
  if (!ball.isWicket) {
    return null;
  }

  const inningsRow = await prisma.innings.findUnique({
    where: { id: ball.inningsId },
    include: {
      match: {
        select: { id: true, title: true, oversLimit: true, teamA: true },
      },
      balls: {
        where: { seq: { lte: ball.seq } },
        orderBy: { seq: 'asc' },
      },
    },
  });

  if (!inningsRow) {
    return null;
  }

  const scorecard = deriveInningsScorecard(
    {
      id: inningsRow.id,
      inningsNumber: inningsRow.inningsNumber,
      battingTeam: inningsRow.battingTeam,
      bowlingTeam: inningsRow.bowlingTeam,
      status: inningsRow.status,
      targetRuns: inningsRow.targetRuns,
    },
    inningsRow.balls.map(toBallEventDto),
  );

  const batsmanDismissed = ball.dismissedBatter ?? ball.batter;
  const wicketTypeLabel = ball.wicketType?.replace('_', ' ') ?? 'out';
  const battingTeam = scorecard.battingTeam;
  const teamScore = `${scorecard.totalRuns}/${scorecard.wickets}`;
  const overs = `${scorecard.overs}/${inningsRow.match.oversLimit}`;

  return {
    type: 'wicket',
    matchId: inningsRow.match.id,
    matchTitle: inningsRow.match.title,
    ballId: ball.id,
    seq: ball.seq,
    batsmanDismissed,
    wicketType: wicketTypeLabel,
    bowler: ball.bowler,
    battingTeam,
    teamScore,
    overs,
    title: `WICKET! ${batsmanDismissed} out (${battingTeam} ${teamScore})`,
    body: `${inningsRow.match.title} · ${batsmanDismissed} ${wicketTypeLabel} b ${ball.bowler}. Score ${teamScore} in ${overs} ov.`,
    tag: `wicket-${inningsRow.match.id}-${ball.id}`,
    url: `/matches/${encodeURIComponent(inningsRow.match.id)}`,
  };
}

function isExpiredSubscriptionError(err: unknown): boolean {
  if (typeof err === 'object' && err !== null && 'statusCode' in err) {
    const code = (err as { statusCode?: unknown }).statusCode;
    return code === 404 || code === 410;
  }
  return false;
}

export async function dispatchWicketPushNotifications(
  outcome: RecordedBallOutcome,
): Promise<{ sent: number; skippedDuplicates: number; removedExpired: number }> {
  const payload = await buildWicketNotificationPayload(outcome);
  if (!payload) {
    return { sent: 0, skippedDuplicates: 0, removedExpired: 0 };
  }

  const vapid = resolveVapidKeys();
  if (!vapid.configured || !vapid.publicKey || !vapid.privateKey) {
    return { sent: 0, skippedDuplicates: 0, removedExpired: 0 };
  }

  const subscriptions = await prisma.pushSubscription.findMany({
    where: {
      enabled: true,
      OR: [{ matchId: null }, { matchId: outcome.ball.matchId }],
    },
  });

  if (subscriptions.length === 0) {
    return { sent: 0, skippedDuplicates: 0, removedExpired: 0 };
  }

  const sender = customPushSender ?? defaultPushSender;
  const serializedPayload = JSON.stringify(payload);
  let sent = 0;
  let skippedDuplicates = 0;
  let removedExpired = 0;

  await Promise.all(
    subscriptions.map(async (sub) => {
      // Atomic dedup record ensures the same wicket never sends twice to a subscription
      try {
        await prisma.wicketNotificationDispatch.create({
          data: {
            subscriptionId: sub.id,
            ballId: outcome.ball.id,
          },
        });
      } catch (err) {
        if (
          err instanceof Prisma.PrismaClientKnownRequestError &&
          err.code === 'P2002'
        ) {
          skippedDuplicates += 1;
          return;
        }
        throw err;
      }

      try {
        await sender({
          subscription: {
            endpoint: sub.endpoint,
            keys: { p256dh: sub.p256dh, auth: sub.auth },
          },
          payload: serializedPayload,
          vapidDetails: {
            subject: vapid.subject,
            publicKey: vapid.publicKey!,
            privateKey: vapid.privateKey!,
          },
        });
        sent += 1;
      } catch (err) {
        if (isExpiredSubscriptionError(err)) {
          await prisma.pushSubscription.deleteMany({ where: { id: sub.id } });
          removedExpired += 1;
        } else {
          // Remove dispatch log if delivery failed transiently (non-410) so future explicit retry isn't poisoned
          await prisma.wicketNotificationDispatch.deleteMany({
            where: { subscriptionId: sub.id, ballId: outcome.ball.id },
          });
          console.warn(
            '[krikbuzz-push] Delivery failed:',
            err instanceof Error ? err.message : 'Push endpoint error',
          );
        }
      }
    }),
  );

  return { sent, skippedDuplicates, removedExpired };
}

/**
 * Non-blocking async hook invoked after ball persistence & WebSocket broadcast.
 */
export function scheduleWicketPushNotifications(
  outcome: RecordedBallOutcome,
): Promise<void> {
  if (!outcome.ball.isWicket) {
    return Promise.resolve();
  }

  return dispatchWicketPushNotifications(outcome)
    .then(() => undefined)
    .catch((err) => {
      console.warn(
        '[krikbuzz-push] Wicket push dispatch error:',
        err instanceof Error ? err.message : err,
      );
    });
}
