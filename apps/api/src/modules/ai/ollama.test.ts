import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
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
process.env.AI_PROVIDER = 'ollama';
process.env.OLLAMA_MODEL = 'qwen3:4b';

const { createApp } = await import('../../app.js');
const { prisma, disconnectDatabase } = await import('../../db/prisma.js');
const { createOllamaClient, setAiClientForTesting, stripThinkingTags } = await import(
  '../../services/aiClient.service.js'
);
const {
  setModerationEvaluatorForTesting,
  setRequireAiModerationForTesting,
} = await import('../../services/moderation.service.js');
const { setGoogleVerifierForTesting } = await import(
  '../../services/googleAuth.service.js'
);
const { ensureDemoMatch } = await import('../matches/match.repository.js');
const { recordBall } = await import('../matches/match.service.js');
const { attachWebSocketServer } = await import('../realtime/wsServer.js');
const {
  isCommentaryGroundedInBall,
  setCommentaryGeneratorForTesting,
} = await import('./commentary.service.js');
const { setAskMatchResponderForTesting } = await import('./askMatch.service.js');

const app = createApp();

interface RecordedOllamaRequest {
  model: string;
  think?: boolean;
  stream?: boolean;
  format?: string;
  system: string;
  user: string;
}

async function startMockOllamaServer(
  handler: (
    reqBody: RecordedOllamaRequest,
  ) => Promise<{ status?: number; content: string }> | { status?: number; content: string },
): Promise<{
  baseUrl: string;
  requests: RecordedOllamaRequest[];
  close: () => Promise<void>;
}> {
  const requests: RecordedOllamaRequest[] = [];
  const server = http.createServer(async (req, res) => {
    if (req.method !== 'POST' || req.url !== '/api/chat') {
      res.writeHead(404);
      res.end();
      return;
    }

    const chunks: Buffer[] = [];
    for await (const chunk of req) {
      chunks.push(Buffer.from(chunk));
    }
    const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8')) as {
      model: string;
      think?: boolean;
      stream?: boolean;
      format?: string;
      messages?: Array<{ role: string; content: string }>;
    };

    const recorded: RecordedOllamaRequest = {
      model: parsed.model,
      think: parsed.think,
      stream: parsed.stream,
      format: parsed.format,
      system: parsed.messages?.find((m) => m.role === 'system')?.content ?? '',
      user: parsed.messages?.find((m) => m.role === 'user')?.content ?? '',
    };
    requests.push(recorded);

    try {
      const outcome = await handler(recorded);
      res.writeHead(outcome.status ?? 200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          model: parsed.model,
          done: true,
          message: { role: 'assistant', content: outcome.content },
        }),
      );
    } catch {
      res.writeHead(500);
      res.end('Mock Ollama failure');
    }
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const port = (server.address() as { port: number }).port;

  return {
    baseUrl: `http://127.0.0.1:${port}`,
    requests,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

async function getOfflinePortUrl(): Promise<string> {
  const tmp = http.createServer();
  await new Promise<void>((resolve) => tmp.listen(0, '127.0.0.1', () => resolve()));
  const port = (tmp.address() as { port: number }).port;
  await new Promise<void>((resolve) => tmp.close(() => resolve()));
  return `http://127.0.0.1:${port}`;
}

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

describe('Ollama Qwen3 4B AI Integration (M5 Fan Chat & M6 Commentary / Ask)', () => {
  let mockOllama: Awaited<ReturnType<typeof startMockOllamaServer>> | null = null;
  let wsSrv: { port: number; close: () => Promise<void> } | null = null;
  let fanToken = '';

  beforeAll(async () => {
    await prisma.$connect();
  });

  beforeEach(async () => {
    setAiClientForTesting(null);
    setModerationEvaluatorForTesting(null);
    setRequireAiModerationForTesting(null);
    setCommentaryGeneratorForTesting(null);
    setAskMatchResponderForTesting(null);
    await prisma.chatMessage.deleteMany();
    await prisma.prediction.deleteMany();
    await prisma.ballEvent.deleteMany();
    await prisma.innings.deleteMany();
    await prisma.match.deleteMany();
    await prisma.user.deleteMany();
    await ensureDemoMatch();
    fanToken = await createVerifiedFan('ollama.fan@example.com', 'Ollama Fan');
  });

  afterEach(async () => {
    setAiClientForTesting(null);
    setModerationEvaluatorForTesting(null);
    setRequireAiModerationForTesting(null);
    setCommentaryGeneratorForTesting(null);
    setAskMatchResponderForTesting(null);
    setGoogleVerifierForTesting(null);
    if (mockOllama) {
      await mockOllama.close();
      mockOllama = null;
    }
    if (wsSrv) {
      await wsSrv.close();
      wsSrv = null;
    }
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

  it('calls local Ollama /api/chat with Qwen3 4B, disables think tags, and strips <think> blocks', async () => {
    expect(stripThinkingTags('<think>internal reasoning</think>\nFinal answer')).toBe(
      'Final answer',
    );

    mockOllama = await startMockOllamaServer(() => ({
      content: '<think>checking facts</think>Clean response from Qwen3 4B',
    }));

    const client = createOllamaClient({
      baseUrl: mockOllama.baseUrl,
      model: 'qwen3:4b',
      think: false,
    });

    const out = await client.generateText({
      systemInstruction: 'Test system prompt',
      userPrompt: 'Test prompt',
      responseMimeType: 'application/json',
    });

    expect(out).toBe('Clean response from Qwen3 4B');
    expect(mockOllama.requests).toHaveLength(1);
    expect(mockOllama.requests[0]).toMatchObject({
      model: 'qwen3:4b',
      think: false,
      stream: false,
      format: 'json',
    });
  });

  it('moderates M5 Fan Chat via Ollama safety classifier, enforces 5/10s limit, blocks abuse with 422, and stays functional offline', async () => {
    mockOllama = await startMockOllamaServer(async (req) => {
      if (req.user.includes('disguised hate')) {
        return {
          content: JSON.stringify({
            allowed: false,
            category: 'harassment',
            reason: 'Abusive language detected by Qwen3 safety classifier.',
          }),
        };
      }
      if (req.user.includes('slow-chat')) {
        await new Promise((r) => setTimeout(r, 220));
      }
      return {
        content: JSON.stringify({ allowed: true, category: 'safe', reason: '' }),
      };
    });

    setAiClientForTesting(
      createOllamaClient({ baseUrl: mockOllama.baseUrl, model: 'qwen3:4b', think: false }),
    );

    // Attach WS to prove slow chat moderation never blocks unrelated live score delivery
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

    const wsMessages: ServerWsMessage[] = [];
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?matchId=demo&since=0`);
    await new Promise<void>((resolve) => {
      ws.on('message', (raw) => {
        const msg = JSON.parse(raw.toString()) as ServerWsMessage;
        wsMessages.push(msg);
        if (msg.type === 'replay_complete') resolve();
      });
    });

    // Safe message moderated by Ollama -> 201 and broadcast
    const safeRes = await request(app)
      .post('/api/matches/demo/chat')
      .set('Authorization', `Bearer ${fanToken}`)
      .send({ text: 'Brilliant yorker by Bumrah!' });
    expect(safeRes.status).toBe(201);

    // Abusive message detected by Ollama classifier -> 422
    const abuseRes = await request(app)
      .post('/api/matches/demo/chat')
      .set('Authorization', `Bearer ${fanToken}`)
      .send({ text: 'This is disguised hate aimed at you' });
    expect(abuseRes.status).toBe(422);
    expect(abuseRes.body.error?.code).toBe('MODERATION_BLOCKED');

    // Slow chat moderation running concurrently must NOT block live score delivery
    const slowChatPromise = request(app)
      .post('/api/matches/demo/chat')
      .set('Authorization', `Bearer ${fanToken}`)
      .send({ text: 'slow-chat cheer message' });

    const ballStart = Date.now();
    await recordBall('demo', {
      batter: 'Rohit Sharma',
      nonStriker: 'Virat Kohli',
      bowler: 'Mitchell Starc',
      runsOffBat: 4,
      extraType: 'none',
      extraRuns: 0,
      isWicket: false,
    });
    const ballDuration = Date.now() - ballStart;
    expect(ballDuration).toBeLessThan(120);

    await slowChatPromise;

    // 2 more safe messages reach 5 total attempts in the 10s window -> next blocked with 429
    for (let i = 0; i < 2; i++) {
      const ok = await request(app)
        .post('/api/matches/demo/chat')
        .set('Authorization', `Bearer ${fanToken}`)
        .send({ text: `Cheer ${i + 1}!` });
      expect(ok.status).toBe(201);
    }
    const rateLimited = await request(app)
      .post('/api/matches/demo/chat')
      .set('Authorization', `Bearer ${fanToken}`)
      .send({ text: 'Too fast 6th cheer!' });
    expect(rateLimited.status).toBe(429);

    // Point AI client to an offline port -> benign message still works for another fan, profanity still 422
    const offlineUrl = await getOfflinePortUrl();
    setAiClientForTesting(
      createOllamaClient({ baseUrl: offlineUrl, model: 'qwen3:4b', think: false }),
    );
    const fan2Token = await createVerifiedFan('offline.fan@example.com', 'Offline Fan');

    const offlineSafe = await request(app)
      .post('/api/matches/demo/chat')
      .set('Authorization', `Bearer ${fan2Token}`)
      .send({ text: 'Still cheering while Ollama is offline!' });
    expect(offlineSafe.status).toBe(201);

    const offlineAbuse = await request(app)
      .post('/api/matches/demo/chat')
      .set('Authorization', `Bearer ${fan2Token}`)
      .send({ text: 'you are stupid and an idiot' });
    expect(offlineAbuse.status).toBe(422);

    // With MODERATION_REQUIRE_AI=true, offline Ollama fails closed with HTTP 503
    setRequireAiModerationForTesting(true);
    const strictFail = await request(app)
      .post('/api/matches/demo/chat')
      .set('Authorization', `Bearer ${fan2Token}`)
      .send({ text: 'Requires strict live classifier' });
    expect(strictFail.status).toBe(503);

    ws.close();
  });

  it('generates grounded M6(a) ball commentary via Ollama worker asynchronously and rejects hallucinated commentary', async () => {
    mockOllama = await startMockOllamaServer(async (req) => {
      await new Promise((r) => setTimeout(r, 150));
      if (req.user.includes('"batter":"Virat Kohli"')) {
        // Deliberately hallucinate wrong runs & non-existent wicket to trigger guardrail
        return {
          content: 'Virat Kohli hit 999 runs and is WICKET bowled out!',
        };
      }
      return {
        content: '0.1 Crisp boundary! Rohit Sharma drives Mitchell Starc for 4 runs.',
      };
    });

    setAiClientForTesting(
      createOllamaClient({ baseUrl: mockOllama.baseUrl, model: 'qwen3:4b', think: false }),
    );

    const t0 = Date.now();
    const first = await recordBall('demo', {
      batter: 'Rohit Sharma',
      nonStriker: 'Virat Kohli',
      bowler: 'Mitchell Starc',
      runsOffBat: 4,
      extraType: 'none',
      extraRuns: 0,
      isWicket: false,
    });
    expect(Date.now() - t0).toBeLessThan(120);

    const second = await recordBall('demo', {
      batter: 'Virat Kohli',
      nonStriker: 'Rohit Sharma',
      bowler: 'Mitchell Starc',
      runsOffBat: 1,
      extraType: 'none',
      extraRuns: 0,
      isWicket: false,
    });

    expect(
      isCommentaryGroundedInBall('Virat Kohli hit 999 runs and is WICKET out!', second.ball),
    ).toBe(false);

    // Wait for background commentary worker to finish both deliveries sequentially
    let stored1: { commentary: string | null } | null = null;
    let stored2: { commentary: string | null } | null = null;
    const deadline = Date.now() + 2500;
    while (Date.now() < deadline) {
      stored1 = await prisma.ballEvent.findUnique({ where: { id: first.ball.id } });
      stored2 = await prisma.ballEvent.findUnique({ where: { id: second.ball.id } });
      if (stored1?.commentary && stored2?.commentary) {
        break;
      }
      await new Promise((r) => setTimeout(r, 30));
    }
    expect(stored1?.commentary).toContain('Rohit Sharma drives Mitchell Starc for 4');
    // Hallucinated line rejected -> deterministic grounded commentary used
    expect(stored2?.commentary).not.toContain('999');
    expect(stored2?.commentary).toContain('1 run worked away');
  });

  it('answers M6(b) Ask the Match via Ollama using stored DB facts and handles unavailable or hallucinated answers safely', async () => {
    await recordBall('demo', {
      batter: 'Rohit Sharma',
      nonStriker: 'Virat Kohli',
      bowler: 'Pat Cummins',
      runsOffBat: 6,
      extraType: 'none',
      extraRuns: 0,
      isWicket: false,
    });
    await recordBall('demo', {
      batter: 'Virat Kohli',
      nonStriker: 'Rohit Sharma',
      bowler: 'Pat Cummins',
      runsOffBat: 0,
      extraType: 'none',
      extraRuns: 0,
      isWicket: true,
      wicketType: 'bowled',
      dismissedBatter: 'Virat Kohli',
    });

    mockOllama = await startMockOllamaServer((req) => {
      if (req.user.includes('Hallucinate check') || req.user.includes('top scorer')) {
        return {
          content:
            '<think>checking</think>Verified match statistics: Rohit Sharma leads with 6 runs off 1 ball.',
        };
      }
      if (req.user.includes('wickets')) {
        return {
          content: 'Verified match statistics: India is 6/1 (Pat Cummins took 1 wicket).',
        };
      }
      return {
        content: 'Verified match statistics: John Doe scored 888 runs!',
      };
    });

    setAiClientForTesting(
      createOllamaClient({ baseUrl: mockOllama.baseUrl, model: 'qwen3:4b', think: false }),
    );

    const topRes = await request(app)
      .post('/api/matches/demo/ask')
      .send({ question: 'Who is the top scorer?' });
    expect(topRes.status).toBe(200);
    expect(topRes.body.answer).toContain('Rohit Sharma');
    expect(topRes.body.answer).toContain('6 runs');

    // Fabricated stats returned by Ollama must be rejected by grounding check
    const hallucinatedRes = await request(app)
      .post('/api/matches/demo/ask')
      .send({ question: 'Give a quick match summary' });
    expect(hallucinatedRes.status).toBe(200);
    expect(hallucinatedRes.body.answer).not.toContain('888');
    expect(hallucinatedRes.body.answer).not.toContain('John Doe');
    expect(hallucinatedRes.body.answer).toContain('6/1');

    const wicketRes = await request(app)
      .post('/api/matches/demo/ask')
      .send({ question: 'How many total runs and wickets?' });
    expect(wicketRes.status).toBe(200);
    expect(wicketRes.body.answer).toContain('6/1');

    // Unavailable query refused deterministically without letting LLM guess from pretraining
    const unavailableRes = await request(app)
      .post('/api/matches/demo/ask')
      .send({ question: 'What is the weather forecast tomorrow?' });
    expect(unavailableRes.status).toBe(200);
    expect(unavailableRes.body.answer).toMatch(/cannot answer/i);

    // Offline Ollama falls back gracefully to deterministic DB answer
    const offlineUrl = await getOfflinePortUrl();
    setAiClientForTesting(
      createOllamaClient({ baseUrl: offlineUrl, model: 'qwen3:4b', think: false }),
    );
    const offlineAsk = await request(app)
      .post('/api/matches/demo/ask')
      .send({ question: 'Who is the top scorer?' });
    expect(offlineAsk.status).toBe(200);
    expect(offlineAsk.body.answer).toContain('Rohit Sharma');
  });

  it('never exposes Ollama base URL or model config to frontend client files', () => {
    const webSrcDir = path.resolve(
      path.dirname(fileURLToPath(import.meta.url)),
      '../../../../web/src',
    );
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (/\.(ts|tsx)$/.test(entry.name)) files.push(full);
      }
    };
    walk(webSrcDir);

    expect(files.length).toBeGreaterThan(5);
    for (const file of files) {
      const content = fs.readFileSync(file, 'utf8');
      expect(content).not.toMatch(/11434/);
      expect(content).not.toMatch(/OLLAMA_/);
    }
  });
});
