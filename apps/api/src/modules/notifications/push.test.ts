import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import * as webpush from 'web-push';
import type { WicketPushPayload } from '@krikbuzz/shared';

process.env.NODE_ENV = 'test';
process.env.DATABASE_URL = 'file:./test.db';
process.env.JWT_SECRET = 'krikbuzz-test-secret-key-at-least-32-characters-long';
process.env.JWT_EXPIRES_IN = '1h';
process.env.CORS_ORIGIN = 'http://localhost:5173';
process.env.APP_BASE_URL = 'http://localhost:5173';
process.env.GOOGLE_CLIENT_ID = 'test-google-client-id.apps.googleusercontent.com';

const { createApp } = await import('../../app.js');
const { prisma, disconnectDatabase } = await import('../../db/prisma.js');
const { setAiClientForTesting } = await import('../../services/aiClient.service.js');
const { setGoogleVerifierForTesting } = await import(
  '../../services/googleAuth.service.js'
);
const { setEmailProviderForTesting } = await import('../../services/email.service.js');
const { ensureDemoMatch } = await import('../matches/match.repository.js');
const { recordBall } = await import('../matches/match.service.js');
const {
  dispatchWicketPushNotifications,
  setPushSenderForTesting,
  setVapidConfigForTesting,
} = await import('./push.service.js');

const app = createApp();

async function createVerifiedFan(email: string, name: string): Promise<string> {
  setGoogleVerifierForTesting(async () => ({
    googleId: `sub-${email}`,
    email,
    name,
  }));
  const res = await request(app).post('/api/auth/google').send({
    idToken: `token-${email}`,
  });
  return res.body.token as string;
}

describe('M7 Wicket Push Notifications (VAPID, Deduplication & Cleanup)', () => {
  const generatedKeys = webpush.generateVAPIDKeys();
  let fanToken = '';

  beforeAll(async () => {
    await prisma.$connect();
  });

  beforeEach(async () => {
    setAiClientForTesting({
      provider: 'custom',
      isConfigured: () => false,
      generateText: async () => '',
    });
    setEmailProviderForTesting({
      async sendVerificationEmail() {},
      async sendPasswordResetEmail() {},
    });
    setPushSenderForTesting(null);
    setVapidConfigForTesting({
      publicKey: generatedKeys.publicKey,
      privateKey: generatedKeys.privateKey,
      subject: 'mailto:test@krikbuzz.local',
    });

    await prisma.wicketNotificationDispatch.deleteMany();
    await prisma.pushSubscription.deleteMany();
    await prisma.chatMessage.deleteMany();
    await prisma.prediction.deleteMany();
    await prisma.ballEvent.deleteMany();
    await prisma.innings.deleteMany();
    await prisma.match.deleteMany();
    await prisma.user.deleteMany();

    await ensureDemoMatch();
    fanToken = await createVerifiedFan('pushfan@example.com', 'Push Fan');
  });

  afterAll(async () => {
    setAiClientForTesting(null);
    setPushSenderForTesting(null);
    setVapidConfigForTesting(null);
    setGoogleVerifierForTesting(null);
    setEmailProviderForTesting(null);
    await prisma.wicketNotificationDispatch.deleteMany();
    await prisma.pushSubscription.deleteMany();
    await prisma.ballEvent.deleteMany();
    await prisma.innings.deleteMany();
    await prisma.match.deleteMany();
    await prisma.user.deleteMany();
    await disconnectDatabase();
  });

  it('exposes VAPID public config without leaking private key and enforces auth on subscribe/preferences', async () => {
    const cfg = await request(app).get('/api/notifications/config');
    expect(cfg.status).toBe(200);
    expect(cfg.body).toEqual({
      configured: true,
      publicKey: generatedKeys.publicKey,
    });
    expect(JSON.stringify(cfg.body)).not.toContain(generatedKeys.privateKey);

    const unauth = await request(app).get('/api/notifications/status');
    expect(unauth.status).toBe(401);

    const unverifiedSignup = await request(app).post('/api/auth/signup').send({
      email: 'unverified.push@example.com',
      password: 'Password123!',
      name: 'Unverified Push',
    });
    const unverifiedSub = await request(app)
      .post('/api/notifications/subscribe')
      .set('Authorization', `Bearer ${unverifiedSignup.body.token}`)
      .send({
        endpoint: 'https://push.example.test/sub/unverified',
        keys: { p256dh: 'p256dh-test-key-1234567890', auth: 'auth-test-1234' },
      });
    expect(unverifiedSub.status).toBe(403);
  });

  it('subscribes, updates preferences, unsubscribes, and dispatches non-blocking wicket alerts with full match data', async () => {
    const subRes = await request(app)
      .post('/api/notifications/subscribe')
      .set('Authorization', `Bearer ${fanToken}`)
      .send({
        endpoint: 'https://push.example.test/sub/fan1',
        keys: { p256dh: 'p256dh-key-fan1-1234567890', auth: 'auth-fan1-1234' },
        matchId: 'demo',
      });
    expect(subRes.status).toBe(201);
    expect(subRes.body.subscribed).toBe(true);
    expect(subRes.body.enabled).toBe(true);

    const delivered: Array<{ endpoint: string; payload: WicketPushPayload }> = [];
    setPushSenderForTesting(async ({ subscription, payload }) => {
      await new Promise((r) => setTimeout(r, 220));
      delivered.push({
        endpoint: subscription.endpoint,
        payload: JSON.parse(payload) as WicketPushPayload,
      });
    });

    // Non-wicket ball triggers 0 notifications
    await recordBall('demo', {
      batter: 'Rohit Sharma',
      nonStriker: 'Yashasvi Jaiswal',
      bowler: 'Mitchell Starc',
      runsOffBat: 4,
      extraType: 'none',
      extraRuns: 0,
      isWicket: false,
    });
    await new Promise((r) => setTimeout(r, 260));
    expect(delivered).toHaveLength(0);

    // Wicket ball must NOT block live scoring pipeline
    const t0 = Date.now();
    const wicketOutcome = await recordBall('demo', {
      batter: 'Rohit Sharma',
      nonStriker: 'Yashasvi Jaiswal',
      bowler: 'Mitchell Starc',
      runsOffBat: 0,
      extraType: 'none',
      extraRuns: 0,
      isWicket: true,
      wicketType: 'bowled',
      dismissedBatter: 'Rohit Sharma',
    });
    const recordDurationMs = Date.now() - t0;
    expect(recordDurationMs).toBeLessThan(150);

    await new Promise((r) => setTimeout(r, 320));
    expect(delivered).toHaveLength(1);
    expect(delivered[0]!.payload).toMatchObject({
      type: 'wicket',
      matchId: 'demo',
      batsmanDismissed: 'Rohit Sharma',
      teamScore: '4/1',
      overs: '0.2/5',
      url: '/matches/demo',
    });
    expect(delivered[0]!.payload.title).toContain('Rohit Sharma');
    expect(delivered[0]!.payload.body).toContain('4/1');

    // Duplicate prevention for the same wicket
    const dupCheck = await dispatchWicketPushNotifications(wicketOutcome);
    expect(dupCheck).toEqual({
      sent: 0,
      skippedDuplicates: 1,
      removedExpired: 0,
    });
    expect(delivered).toHaveLength(1);

    // Preference disable stops future wicket alerts
    const prefRes = await request(app)
      .patch('/api/notifications/preferences')
      .set('Authorization', `Bearer ${fanToken}`)
      .send({ enabled: false, matchId: null });
    expect(prefRes.status).toBe(200);
    expect(prefRes.body.enabled).toBe(false);

    await recordBall('demo', {
      batter: 'Yashasvi Jaiswal',
      nonStriker: 'Virat Kohli',
      bowler: 'Mitchell Starc',
      runsOffBat: 0,
      extraType: 'none',
      extraRuns: 0,
      isWicket: true,
      wicketType: 'caught',
      dismissedBatter: 'Yashasvi Jaiswal',
    });
    await new Promise((r) => setTimeout(r, 260));
    expect(delivered).toHaveLength(1);

    // Unsubscribe removes subscription
    const unsub = await request(app)
      .delete('/api/notifications/subscribe')
      .set('Authorization', `Bearer ${fanToken}`)
      .send({ endpoint: 'https://push.example.test/sub/fan1' });
    expect(unsub.status).toBe(200);
    expect(unsub.body.subscribed).toBe(false);
    expect(unsub.body.subscriptionCount).toBe(0);
  });

  it('automatically removes expired or invalid push subscriptions (HTTP 410 / 404)', async () => {
    await request(app)
      .post('/api/notifications/subscribe')
      .set('Authorization', `Bearer ${fanToken}`)
      .send({
        endpoint: 'https://push.example.test/sub/expired',
        keys: { p256dh: 'p256dh-expired-key-12345678', auth: 'auth-exp-1234' },
      });

    setPushSenderForTesting(async () => {
      const err = new Error('Subscription expired') as Error & { statusCode: number };
      err.statusCode = 410;
      throw err;
    });

    const wicketOutcome = await recordBall('demo', {
      batter: 'Rohit Sharma',
      nonStriker: 'Virat Kohli',
      bowler: 'Pat Cummins',
      runsOffBat: 0,
      extraType: 'none',
      extraRuns: 0,
      isWicket: true,
      wicketType: 'lbw',
      dismissedBatter: 'Rohit Sharma',
    });

    // Wait for non-blocking dispatch cleanup
    await new Promise((r) => setTimeout(r, 150));

    const statusRes = await request(app)
      .get('/api/notifications/status')
      .set('Authorization', `Bearer ${fanToken}`);
    expect(statusRes.status).toBe(200);
    expect(statusRes.body.subscribed).toBe(false);
    expect(statusRes.body.subscriptionCount).toBe(0);

    // Direct call confirms 0 remaining active subscriptions
    const repeat = await dispatchWicketPushNotifications(wicketOutcome);
    expect(repeat).toEqual({ sent: 0, skippedDuplicates: 0, removedExpired: 0 });
  });
});
