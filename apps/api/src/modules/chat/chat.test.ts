import http from 'node:http';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { WebSocket } from 'ws';
import type { ServerWsMessage } from '@krikbuzz/shared';

process.env.NODE_ENV = 'test';
process.env.DATABASE_URL = 'file:./test.db';
process.env.JWT_SECRET = 'krikbuzz-test-secret-key-at-least-32-characters-long';
process.env.JWT_EXPIRES_IN = '1h';
process.env.CORS_ORIGIN = 'http://localhost:5173';
process.env.APP_BASE_URL = 'http://localhost:5173';
process.env.GOOGLE_CLIENT_ID = 'test-google-client-id.apps.googleusercontent.com';

const { createApp } = await import('../../app.js');
const { prisma, disconnectDatabase } = await import('../../db/prisma.js');
const { setGoogleVerifierForTesting } = await import(
  '../../services/googleAuth.service.js'
);
const { setEmailProviderForTesting } = await import('../../services/email.service.js');
const { setAiClientForTesting } = await import('../../services/aiClient.service.js');
const { setModerationEvaluatorForTesting } = await import(
  '../../services/moderation.service.js'
);
const { createMatchRecord, ensureDemoMatch } = await import(
  '../matches/match.repository.js'
);
const { attachWebSocketServer } = await import('../realtime/wsServer.js');
const { resetChatRateLimitsForTesting } = await import('./chat.service.js');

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

describe('M5 Fan Chat, Match Rooms, Rate Limiting & AI Moderation', () => {
  let fanToken = '';
  let fan2Token = '';
  let wsSrv: {
    port: number;
    close: () => Promise<void>;
  } | null = null;

  beforeAll(async () => {
    await prisma.$connect();
  });

  beforeEach(async () => {
    resetChatRateLimitsForTesting();
    setAiClientForTesting({
      provider: 'custom',
      isConfigured: () => false,
      generateText: async () => '',
    });
    setModerationEvaluatorForTesting(null);
    setEmailProviderForTesting({
      async sendVerificationEmail() {},
      async sendPasswordResetEmail() {},
    });

    await prisma.chatMessage.deleteMany();
    await prisma.prediction.deleteMany();
    await prisma.ballEvent.deleteMany();
    await prisma.innings.deleteMany();
    await prisma.match.deleteMany();
    await prisma.user.deleteMany();
    await ensureDemoMatch();

    fanToken = await createVerifiedFan('chatfan1@example.com', 'Chat Fan 1');
    fan2Token = await createVerifiedFan('chatfan2@example.com', 'Chat Fan 2');
  });

  afterEach(async () => {
    if (wsSrv) {
      await wsSrv.close();
      wsSrv = null;
    }
  });

  afterAll(async () => {
    setAiClientForTesting(null);
    setModerationEvaluatorForTesting(null);
    setGoogleVerifierForTesting(null);
    setEmailProviderForTesting(null);
    await prisma.chatMessage.deleteMany();
    await prisma.ballEvent.deleteMany();
    await prisma.innings.deleteMany();
    await prisma.match.deleteMany();
    await prisma.user.deleteMany();
    await disconnectDatabase();
  });

  it('rejects unauthorized and unverified users from posting chat', async () => {
    const noAuth = await request(app)
      .post('/api/matches/demo/chat')
      .send({ content: 'Go India!' });
    expect(noAuth.status).toBe(401);

    const signupRes = await request(app).post('/api/auth/signup').send({
      email: 'unverified.chat@example.com',
      password: 'Password123!',
      name: 'Unverified',
    });
    const unverifiedRes = await request(app)
      .post('/api/matches/demo/chat')
      .set('Authorization', `Bearer ${signupRes.body.token}`)
      .send({ content: 'Hello!' });
    expect(unverifiedRes.status).toBe(403);
    expect(unverifiedRes.body.error?.code).toBe('EMAIL_NOT_VERIFIED');
  });

  it('validates empty and excessively long chat messages', async () => {
    const emptyRes = await request(app)
      .post('/api/matches/demo/chat')
      .set('Authorization', `Bearer ${fanToken}`)
      .send({ content: '   ' });
    expect(emptyRes.status).toBe(400);

    const tooLong = await request(app)
      .post('/api/matches/demo/chat')
      .set('Authorization', `Bearer ${fanToken}`)
      .send({ content: 'A'.repeat(501) });
    expect(tooLong.status).toBe(400);
  });

  it('persists normal messages and broadcasts them only to the matching room in real time', async () => {
    await createMatchRecord({
      id: 'other-match',
      title: 'Other Match',
      teamA: 'SA',
      teamB: 'NZ',
      teamAShort: 'SA',
      teamBShort: 'NZ',
      venue: 'Cape Town',
      oversLimit: 20,
    });

    const server = http.createServer(app);
    const wsHandle = attachWebSocketServer(server);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const port = (server.address() as { port: number }).port;
    wsSrv = {
      port,
      close: async () => {
        await wsHandle.close();
        await new Promise<void>((res) => server.close(() => res()));
      },
    };

    const demoMessages: ServerWsMessage[] = [];
    const otherMessages: ServerWsMessage[] = [];

    const demoWs = new WebSocket(`ws://127.0.0.1:${port}/ws?matchId=demo&since=0`);
    const otherWs = new WebSocket(
      `ws://127.0.0.1:${port}/ws?matchId=other-match&since=0`,
    );

    const demoReady = new Promise<void>((resolve) => {
      demoWs.on('message', (raw) => {
        const msg = JSON.parse(raw.toString()) as ServerWsMessage;
        demoMessages.push(msg);
        if (msg.type === 'replay_complete') resolve();
      });
    });
    const otherReady = new Promise<void>((resolve) => {
      otherWs.on('message', (raw) => {
        const msg = JSON.parse(raw.toString()) as ServerWsMessage;
        otherMessages.push(msg);
        if (msg.type === 'replay_complete') resolve();
      });
    });

    await Promise.all([demoReady, otherReady]);

    const postRes = await request(app)
      .post('/api/matches/demo/chat')
      .set('Authorization', `Bearer ${fanToken}`)
      .send({ content: 'What a cracking cover drive by Kohli!' });

    expect(postRes.status).toBe(201);
    expect(postRes.body.message.content).toBe('What a cracking cover drive by Kohli!');

    await new Promise((r) => setTimeout(r, 80));

    const demoChats = demoMessages.filter((m) => m.type === 'chat');
    const otherChats = otherMessages.filter((m) => m.type === 'chat');

    expect(demoChats).toHaveLength(1);
    expect(otherChats).toHaveLength(0);

    const historyRes = await request(app).get('/api/matches/demo/chat');
    expect(historyRes.status).toBe(200);
    expect(historyRes.body.messages).toHaveLength(1);

    demoWs.close();
    otherWs.close();
  });

  it('blocks abusive messages with HTTP 422 and fails closed with HTTP 503 when AI moderation fails', async () => {
    // 1. Deterministic abusive block -> 422
    const profane = await request(app)
      .post('/api/matches/demo/chat')
      .set('Authorization', `Bearer ${fanToken}`)
      .send({ content: 'You are a fucking idiot' });
    expect(profane.status).toBe(422);
    expect(profane.body.error?.code).toBe('MODERATION_BLOCKED');

    const harassment = await request(app)
      .post('/api/matches/demo/chat')
      .set('Authorization', `Bearer ${fanToken}`)
      .send({ content: 'you are stupid and an idiot' });
    expect(harassment.status).toBe(422);
    expect(harassment.body.error?.code).toBe('MODERATION_BLOCKED');

    // 2. AI moderation block -> 422
    setModerationEvaluatorForTesting(async () => ({
      allowed: false,
      reason: 'Harassment detected by AI moderator.',
    }));
    const aiBlocked = await request(app)
      .post('/api/matches/demo/chat')
      .set('Authorization', `Bearer ${fanToken}`)
      .send({ content: 'Subtly toxic harassment phrase' });
    expect(aiBlocked.status).toBe(422);
    expect(aiBlocked.body.error?.code).toBe('MODERATION_BLOCKED');

    // 3. AI moderation service failure -> fail closed with 503, NEVER silently allow!
    setModerationEvaluatorForTesting(async () => {
      throw new Error('Gemini upstream timeout');
    });
    const aiOutage = await request(app)
      .post('/api/matches/demo/chat')
      .set('Authorization', `Bearer ${fan2Token}`)
      .send({ content: 'Hello everyone!' });
    expect(aiOutage.status).toBe(503);
    expect(aiOutage.body.error?.code).toBe('MODERATION_UNAVAILABLE');

    const count = await prisma.chatMessage.count({ where: { matchId: 'demo' } });
    expect(count).toBe(0);
  });

  it('enforces 5 messages per 10 seconds per user sequentially and under concurrent requests', async () => {
    const concurrent = await Promise.all(
      Array.from({ length: 8 }, (_, idx) =>
        request(app)
          .post('/api/matches/demo/chat')
          .set('Authorization', `Bearer ${fanToken}`)
          .send({ content: `Cheer number ${idx + 1}!` }),
      ),
    );

    const statuses = concurrent.map((r) => r.status);
    expect(statuses.filter((s) => s === 201)).toHaveLength(5);
    expect(statuses.filter((s) => s === 429)).toHaveLength(3);

    // Different user has their own independent 5/10s quota
    const otherUserRes = await request(app)
      .post('/api/matches/demo/chat')
      .set('Authorization', `Bearer ${fan2Token}`)
      .send({ content: 'Fan 2 checking in!' });
    expect(otherUserRes.status).toBe(201);

    // Evaluator contract payload shape { text } works equivalently to { content }
    const textShapeRes = await request(app)
      .post('/api/matches/demo/chat')
      .set('Authorization', `Bearer ${fan2Token}`)
      .send({ text: 'Clean cover drive via { text } payload!' });
    expect(textShapeRes.status).toBe(201);
    expect(textShapeRes.body.message.content).toBe(
      'Clean cover drive via { text } payload!',
    );

    const emptyTextRes = await request(app)
      .post('/api/matches/demo/chat')
      .set('Authorization', `Bearer ${fan2Token}`)
      .send({ text: '   ' });
    expect(emptyTextRes.status).toBe(400);
  });
});
