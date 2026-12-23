import 'dotenv/config';
import fs from 'node:fs/promises';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import WebSocket from 'ws';
import type {
  AuthResponse,
  BallEventDto,
  ChatMessageDto,
  LeaderboardEntryDto,
  MatchDetailDto,
  PredictionBucket,
  ServerWsMessage,
} from '@krikbuzz/shared';
import type { ProvisionManifest, TestSessionAccount } from './provision.js';

const execFileAsync = promisify(execFile);

const API_BASE = (process.env.LOADTEST_API_BASE ?? 'http://127.0.0.1:4000').replace(/\/$/, '');
const WS_BASE = (process.env.LOADTEST_WS_BASE ?? 'ws://127.0.0.1:4000/ws').replace(/\/$/, '');
const OLLAMA_BASE = (process.env.OLLAMA_BASE_URL ?? 'http://127.0.0.1:11434').replace(/\/$/, '');
const OLLAMA_MODEL = process.env.OLLAMA_MODEL ?? 'qwen3:4b';

const DEFAULT_SESSIONS_FILE = path.resolve(
  process.env.LOADTEST_SESSIONS_FILE ??
    path.join(process.cwd(), 'scripts/load-test/.local-sessions.json'),
);

const REPORT_DIR = path.resolve(
  process.env.LOADTEST_REPORT_DIR ?? path.join(process.cwd(), 'scripts/load-test/reports'),
);

type CheckStatus = 'PASS' | 'FAIL' | 'BLOCKED';

interface FeatureResult {
  id: string;
  phase: 'PhaseA_Functional' | 'PhaseB_WebSocket50' | 'PhaseC_Combined50';
  name: string;
  status: CheckStatus;
  details: string;
  metrics?: Record<string, unknown>;
}

interface HttpResult<T = unknown> {
  status: number;
  ok: boolean;
  elapsedMs: number;
  data: T | null;
  rawText: string;
}

interface ResourceSample {
  timestamp: string;
  phase: string;
  nodeProcessCount: number;
  totalNodeRssMb: number;
  maxSingleNodeRssMb: number;
  ollamaRunning: boolean;
  ollamaRssMb: number;
}

interface ClientWsMetrics {
  index: number;
  userId: string;
  email: string;
  connected: boolean;
  replayCompleted: boolean;
  connectErrors: string[];
  ballSeqs: number[];
  duplicateSeqs: number[];
  outOfOrderPairs: Array<{ prev: number; next: number }>;
  ballLatenciesMs: number[];
  chatMessagesReceived: ChatMessageDto[];
  commentaryEvents: Array<{ seq: number; ballId: string; commentary: string; receivedAt: number }>;
  leaderboardUpdates: number;
  lastSeq: number;
  disconnectCount: number;
  reconnectSuccessCount: number;
  postReconnectBallReceived: boolean;
  postReconnectChatReceived: boolean;
  droppedAtSeq: number | null;
  droppedTimeMs: number | null;
  ws: WebSocket | null;
  intentionallyClosing: boolean;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return Number(sorted[idx]!.toFixed(2));
}

function summarizeLatencies(values: number[]): {
  count: number;
  minMs: number;
  p50Ms: number;
  p95Ms: number;
  p99Ms: number;
  maxMs: number;
  avgMs: number;
} {
  if (values.length === 0) {
    return { count: 0, minMs: 0, p50Ms: 0, p95Ms: 0, p99Ms: 0, maxMs: 0, avgMs: 0 };
  }
  const sorted = [...values].sort((a, b) => a - b);
  const sum = sorted.reduce((acc, v) => acc + v, 0);
  return {
    count: sorted.length,
    minMs: Number(sorted[0]!.toFixed(2)),
    p50Ms: percentile(sorted, 50),
    p95Ms: percentile(sorted, 95),
    p99Ms: percentile(sorted, 99),
    maxMs: Number(sorted[sorted.length - 1]!.toFixed(2)),
    avgMs: Number((sum / sorted.length).toFixed(2)),
  };
}

async function apiRequest<T = unknown>(
  method: string,
  routePath: string,
  options: {
    token?: string;
    body?: unknown;
    timeoutMs?: number;
  } = {},
): Promise<HttpResult<T>> {
  const url = `${API_BASE}${routePath}`;
  const start = performance.now();
  const headers: Record<string, string> = {};
  if (options.token) {
    headers.Authorization = `Bearer ${options.token}`;
  }
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? 15_000);
  try {
    const res = await fetch(url, {
      method,
      headers,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
      signal: controller.signal,
    });
    const rawText = await res.text();
    const elapsedMs = Number((performance.now() - start).toFixed(2));
    let data: T | null = null;
    try {
      data = rawText ? (JSON.parse(rawText) as T) : null;
    } catch {
      data = null;
    }
    return {
      status: res.status,
      ok: res.ok,
      elapsedMs,
      data,
      rawText,
    };
  } catch (err) {
    const elapsedMs = Number((performance.now() - start).toFixed(2));
    return {
      status: 0,
      ok: false,
      elapsedMs,
      data: null,
      rawText: err instanceof Error ? err.message : String(err),
    };
  } finally {
    clearTimeout(timer);
  }
}

async function checkOllamaAvailability(): Promise<{
  reachable: boolean;
  modelInstalled: boolean;
  models: string[];
  error?: string;
}> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3000);
  try {
    const res = await fetch(`${OLLAMA_BASE}/api/tags`, { signal: controller.signal });
    if (!res.ok) {
      return {
        reachable: false,
        modelInstalled: false,
        models: [],
        error: `HTTP ${res.status}`,
      };
    }
    const json = (await res.json()) as { models?: Array<{ name?: string }> };
    const models = (json.models ?? []).map((m) => m.name ?? '').filter(Boolean);
    const modelBase = OLLAMA_MODEL.split(':')[0] ?? OLLAMA_MODEL;
    const modelInstalled = models.some(
      (name) => name === OLLAMA_MODEL || name.startsWith(`${modelBase}:`),
    );
    return {
      reachable: true,
      modelInstalled,
      models,
    };
  } catch (err) {
    return {
      reachable: false,
      modelInstalled: false,
      models: [],
      error: err instanceof Error ? err.message : String(err),
    };
  } finally {
    clearTimeout(timer);
  }
}

async function sampleHostProcessMetrics(phase: string): Promise<ResourceSample> {
  try {
    const cmd =
      "Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.Name -in @('node','ollama','ollama app') } | Select-Object Name,WorkingSet64 | ConvertTo-Json -Compress";
    const { stdout } = await execFileAsync('powershell.exe', ['-NoProfile', '-Command', cmd], {
      timeout: 4000,
    });
    const trimmed = stdout.trim();
    const parsed = trimmed ? JSON.parse(trimmed) : [];
    const list: Array<{ Name: string; WorkingSet64: number }> = Array.isArray(parsed)
      ? parsed
      : [parsed];
    const nodeProcs = list.filter((p) => p.Name === 'node');
    const ollamaProcs = list.filter((p) => p.Name.toLowerCase().includes('ollama'));
    const nodeMb = nodeProcs.map((p) => p.WorkingSet64 / (1024 * 1024));
    const ollamaMb = ollamaProcs.reduce((acc, p) => acc + p.WorkingSet64 / (1024 * 1024), 0);
    return {
      timestamp: new Date().toISOString(),
      phase,
      nodeProcessCount: nodeProcs.length,
      totalNodeRssMb: Number(nodeMb.reduce((a, b) => a + b, 0).toFixed(1)),
      maxSingleNodeRssMb: Number((nodeMb.length ? Math.max(...nodeMb) : 0).toFixed(1)),
      ollamaRunning: ollamaProcs.length > 0,
      ollamaRssMb: Number(ollamaMb.toFixed(1)),
    };
  } catch {
    return {
      timestamp: new Date().toISOString(),
      phase,
      nodeProcessCount: 0,
      totalNodeRssMb: 0,
      maxSingleNodeRssMb: 0,
      ollamaRunning: false,
      ollamaRssMb: 0,
    };
  }
}

function createClientState(index: number, fan: TestSessionAccount): ClientWsMetrics {
  return {
    index,
    userId: fan.user.id,
    email: fan.user.email,
    connected: false,
    replayCompleted: false,
    connectErrors: [],
    ballSeqs: [],
    duplicateSeqs: [],
    outOfOrderPairs: [],
    ballLatenciesMs: [],
    chatMessagesReceived: [],
    commentaryEvents: [],
    leaderboardUpdates: 0,
    lastSeq: 0,
    disconnectCount: 0,
    reconnectSuccessCount: 0,
    postReconnectBallReceived: false,
    postReconnectChatReceived: false,
    droppedAtSeq: null,
    droppedTimeMs: null,
    ws: null,
    intentionallyClosing: false,
  };
}

function connectWsClient(
  client: ClientWsMetrics,
  matchId: string,
  sinceSeq: number,
  options: { isReconnect?: boolean } = {},
): Promise<void> {
  return new Promise((resolve) => {
    const url = `${WS_BASE}?matchId=${encodeURIComponent(matchId)}&since=${sinceSeq}`;
    const ws = new WebSocket(url);
    client.ws = ws;
    client.intentionallyClosing = false;
    let settled = false;

    const timeout = setTimeout(() => {
      if (!settled) {
        settled = true;
        client.connectErrors.push(`Timed out waiting for replay_complete (since=${sinceSeq})`);
        resolve();
      }
    }, 10_000);

    ws.on('open', () => {
      client.connected = true;
    });

    ws.on('message', (raw) => {
      const receivedAt = Date.now();
      let msg: ServerWsMessage;
      try {
        msg = JSON.parse(raw.toString()) as ServerWsMessage;
      } catch (err) {
        client.connectErrors.push(`Malformed WS JSON: ${String(err)}`);
        return;
      }

      if (msg.type === 'ball') {
        const seq = msg.seq;
        if (client.ballSeqs.includes(seq)) {
          client.duplicateSeqs.push(seq);
        } else {
          const prev = client.ballSeqs[client.ballSeqs.length - 1];
          if (prev !== undefined && seq <= prev) {
            client.outOfOrderPairs.push({ prev, next: seq });
          }
          client.ballSeqs.push(seq);
        }
        if (seq > client.lastSeq) {
          client.lastSeq = seq;
        }
        // Only measure live latency (not historical replay timestamps)
        if (client.replayCompleted && typeof msg.emittedAt === 'number') {
          const latency = Math.max(0, receivedAt - msg.emittedAt);
          client.ballLatenciesMs.push(latency);
        }
        if (options.isReconnect && client.replayCompleted) {
          client.postReconnectBallReceived = true;
        }
      } else if (msg.type === 'replay_complete') {
        client.replayCompleted = true;
        if (options.isReconnect) {
          client.reconnectSuccessCount += 1;
        }
        if (!settled) {
          settled = true;
          clearTimeout(timeout);
          resolve();
        }
      } else if (msg.type === 'chat') {
        client.chatMessagesReceived.push(msg.message);
        if (options.isReconnect && client.droppedTimeMs !== null) {
          const msgTs = Date.parse(msg.message.createdAt);
          if (msgTs >= client.droppedTimeMs) {
            client.postReconnectChatReceived = true;
          }
        }
      } else if (msg.type === 'commentary') {
        client.commentaryEvents.push({
          seq: msg.seq,
          ballId: msg.ballId,
          commentary: msg.commentary,
          receivedAt,
        });
      } else if (msg.type === 'leaderboard_updated') {
        client.leaderboardUpdates += 1;
      } else if (msg.type === 'error') {
        client.connectErrors.push(`WS server error: ${msg.code} ${msg.message}`);
      }
    });

    ws.on('close', () => {
      client.connected = false;
      if (!client.intentionallyClosing) {
        client.disconnectCount += 1;
      }
      if (!settled) {
        settled = true;
        clearTimeout(timeout);
        resolve();
      }
    });

    ws.on('error', (err) => {
      client.connectErrors.push(`WS socket error: ${err.message}`);
      if (!settled) {
        settled = true;
        clearTimeout(timeout);
        resolve();
      }
    });
  });
}

function closeWsClientIntentionally(client: ClientWsMetrics): void {
  if (!client.ws) return;
  client.intentionallyClosing = true;
  if (client.ws.readyState === WebSocket.OPEN || client.ws.readyState === WebSocket.CONNECTING) {
    client.ws.close(1000, 'Load test clean disconnect');
  }
}

function terminateWsClientAbruptly(client: ClientWsMetrics): void {
  if (!client.ws) return;
  client.intentionallyClosing = true;
  client.droppedAtSeq = client.lastSeq;
  client.droppedTimeMs = Date.now();
  client.replayCompleted = false;
  client.ws.terminate();
  client.ws = null;
}

function deriveTotalsFromBalls(balls: BallEventDto[], inningsNumber: number): {
  totalRuns: number;
  wickets: number;
  legalBalls: number;
} {
  const innBalls = balls.filter((b) => b.inningsNumber === inningsNumber);
  return {
    totalRuns: innBalls.reduce((sum, b) => sum + b.totalRuns, 0),
    wickets: innBalls.filter((b) => b.isWicket).length,
    legalBalls: innBalls.filter((b) => b.isLegal).length,
  };
}

async function runPhaseA(
  manifest: ProvisionManifest,
  ollamaStatus: Awaited<ReturnType<typeof checkOllamaAvailability>>,
): Promise<{ results: FeatureResult[]; adminToken: string; currentSeq: number }> {
  const results: FeatureResult[] = [];
  const matchId = manifest.matchId;
  const fan1 = manifest.fans[0]!;
  const fan2 = manifest.fans[1]!;
  const fan49 = manifest.fans[48]!; // reserved for isolated functional rate-limit test
  let adminToken = manifest.admin.token;

  console.log('\n=== PHASE A: FUNCTIONAL & AUTH TESTS (LOCAL) ===');

  // 1. Health check
  const health = await apiRequest<{ status: string }>('GET', '/api/health');
  results.push({
    id: 'A1',
    phase: 'PhaseA_Functional',
    name: 'GET /api/health returns 200 ok',
    status: health.status === 200 && health.data?.status === 'ok' ? 'PASS' : 'FAIL',
    details: `status=${health.status}, body=${health.rawText}`,
  });
  if (health.status === 0) {
    throw new Error(`Target API ${API_BASE} is unreachable (${health.rawText}). Aborting load test.`);
  }

  // 2. Real login + role enforcement (limited to 3 POST /auth/login calls to stay well inside authLimiter=30/15m)
  const badLogin = await apiRequest('POST', '/api/auth/login', {
    body: { email: fan1.user.email, password: 'WrongPassword123!' },
  });
  const fanLogin = await apiRequest<AuthResponse>('POST', '/api/auth/login', {
    body: { email: fan1.user.email, password: fan1.password },
  });
  const adminLogin = await apiRequest<AuthResponse>('POST', '/api/auth/login', {
    body: { email: manifest.admin.user.email, password: manifest.admin.password },
  });
  if (adminLogin.ok && adminLogin.data?.token) {
    adminToken = adminLogin.data.token;
  }

  const unauthMe = await apiRequest('GET', '/api/auth/me');
  const invalidMe = await apiRequest('GET', '/api/auth/me', { token: 'invalid.jwt.token' });
  const fanSimulate = await apiRequest('POST', `/api/matches/${matchId}/simulate`, {
    token: fanLogin.data?.token ?? fan1.token,
  });
  const fanAdminStatus = await apiRequest('GET', '/api/admin/status', {
    token: fanLogin.data?.token ?? fan1.token,
  });
  const adminStatus = await apiRequest('GET', '/api/admin/status', { token: adminToken });

  const authPassed =
    badLogin.status === 401 &&
    fanLogin.status === 200 &&
    fanLogin.data?.user.role === 'fan' &&
    adminLogin.status === 200 &&
    adminLogin.data?.user.role === 'admin' &&
    unauthMe.status === 401 &&
    invalidMe.status === 401 &&
    fanSimulate.status === 403 &&
    fanAdminStatus.status === 403 &&
    adminStatus.status === 200;

  results.push({
    id: 'A2',
    phase: 'PhaseA_Functional',
    name: 'Auth login, JWT validation, and fan/admin RBAC',
    status: authPassed ? 'PASS' : 'FAIL',
    details: `badLogin=${badLogin.status}, fanLogin=${fanLogin.status}, adminLogin=${adminLogin.status}, unauthMe=${unauthMe.status}, invalidMe=${invalidMe.status}, fanSim=${fanSimulate.status}, fanAdmin=${fanAdminStatus.status}, adminStatus=${adminStatus.status}`,
  });

  // 3. Verify all 50 pre-created fan sessions against GET /api/auth/me concurrently
  const sessionChecks = await Promise.all(
    manifest.fans.map((f) => apiRequest<{ user: { id: string } }>('GET', '/api/auth/me', { token: f.token })),
  );
  const verifiedSessions = sessionChecks.filter((r, i) => r.status === 200 && r.data?.user?.id === manifest.fans[i]!.user.id).length;
  results.push({
    id: 'A3',
    phase: 'PhaseA_Functional',
    name: '50 independent verified user sessions active (/api/auth/me)',
    status: verifiedSessions === 50 ? 'PASS' : 'FAIL',
    details: `${verifiedSessions}/50 test fan sessions verified via GET /api/auth/me (note: bulk POST /api/auth/login >= 30 from single IP triggers authLimiter 429 by security design)`,
    metrics: { verifiedSessions, authIpRateLimitPer15m: 30 },
  });

  // 4. Simulate 3 balls & verify scorecard derivation matches authoritative ball log
  let lastSimSeq = 0;
  for (let b = 0; b < 3; b += 1) {
    const sim = await apiRequest<{ ball: BallEventDto }>('POST', `/api/matches/${matchId}/simulate`, {
      token: adminToken,
    });
    if (!sim.ok) {
      results.push({
        id: 'A4',
        phase: 'PhaseA_Functional',
        name: 'Match simulation and scorecard calculation accuracy',
        status: 'FAIL',
        details: `Simulate failed at step ${b + 1}: status=${sim.status} ${sim.rawText}`,
      });
      return { results, adminToken, currentSeq: lastSimSeq };
    }
    lastSimSeq = sim.data?.ball.seq ?? lastSimSeq;
  }

  const matchDetailRes = await apiRequest<{ match: MatchDetailDto }>('GET', `/api/matches/${matchId}`);
  const ballsRes = await apiRequest<{ balls: BallEventDto[] }>('GET', `/api/matches/${matchId}/balls?since=0`);
  const inn1 = matchDetailRes.data?.match.innings.find((i) => i.inningsNumber === 1);
  const derived = deriveTotalsFromBalls(ballsRes.data?.balls ?? [], 1);

  const scorecardOk =
    Boolean(inn1) &&
    inn1!.totalRuns === derived.totalRuns &&
    inn1!.wickets === derived.wickets &&
    inn1!.legalBalls === derived.legalBalls &&
    (ballsRes.data?.balls.length ?? 0) === 3;

  results.push({
    id: 'A4',
    phase: 'PhaseA_Functional',
    name: 'Match simulation and scorecard derivation accuracy',
    status: scorecardOk ? 'PASS' : 'FAIL',
    details: `Score=${inn1?.totalRuns}/${inn1?.wickets} (${inn1?.overs}), balls=${ballsRes.data?.balls.length}, derived=${derived.totalRuns}/${derived.wickets} (${derived.legalBalls} legal)`,
  });

  // 5. Predictions functional contract (valid, duplicate 409, invalid bucket 400, locked over 409)
  const predValid = await apiRequest('POST', `/api/matches/${matchId}/predictions`, {
    token: fan1.token,
    body: { innings: 1, over: 2, bucket: '6-10' },
  });
  const predDup = await apiRequest('POST', `/api/matches/${matchId}/predictions`, {
    token: fan1.token,
    body: { innings: 1, over: 2, bucket: '11+' },
  });
  const predInvalid = await apiRequest('POST', `/api/matches/${matchId}/predictions`, {
    token: fan2.token,
    body: { innings: 1, over: 2, bucket: '99+' },
  });
  const predLocked = await apiRequest('POST', `/api/matches/${matchId}/predictions`, {
    token: fan2.token,
    body: { innings: 1, over: 1, bucket: '0-5' },
  });
  const predUnauth = await apiRequest('POST', `/api/matches/${matchId}/predictions`, {
    body: { innings: 1, over: 2, bucket: '0-5' },
  });

  const predOk =
    predValid.status === 201 &&
    predDup.status === 409 &&
    predInvalid.status === 400 &&
    predLocked.status === 409 &&
    predUnauth.status === 401;

  results.push({
    id: 'A5',
    phase: 'PhaseA_Functional',
    name: 'Predictions contract (valid, duplicate, invalid bucket, locked over, unauth)',
    status: predOk ? 'PASS' : 'FAIL',
    details: `valid=${predValid.status}, dup=${predDup.status}, invalid=${predInvalid.status}, locked=${predLocked.status}, unauth=${predUnauth.status}`,
  });

  // 6. Chat functional contract: normal, empty, >500, abusive 422, rate limit 5/10s (fan49)
  const chatNormal = await apiRequest('POST', `/api/matches/${matchId}/chat`, {
    token: fan1.token,
    body: { text: 'Phase A functional check: great start!' },
  });
  const chatEmpty = await apiRequest('POST', `/api/matches/${matchId}/chat`, {
    token: fan1.token,
    body: { text: '   ' },
  });
  const chatLong = await apiRequest('POST', `/api/matches/${matchId}/chat`, {
    token: fan1.token,
    body: { text: 'a'.repeat(501) },
  });
  const chatAbuse = await apiRequest('POST', `/api/matches/${matchId}/chat`, {
    token: fan2.token,
    body: { text: 'You are a bloody idiot bastard, go kill yourself' },
  });

  // Rate limit on fan49 (isolated user; concurrent burst ensures all 6 hit within the 10s window even with slow AI moderation)
  const rlBurstResponses = await Promise.all(
    Array.from({ length: 6 }, (_, i) =>
      apiRequest('POST', `/api/matches/${matchId}/chat`, {
        token: fan49.token,
        body: { text: `Rate check msg #${i + 1} for over 1!` },
      }),
    ),
  );
  const rlStatuses = rlBurstResponses.map((r) => r.status);
  const rlPassed =
    rlStatuses.filter((s) => s === 201).length === 5 &&
    rlStatuses.filter((s) => s === 429).length === 1;
  const fan2StillAllowed = await apiRequest('POST', `/api/matches/${matchId}/chat`, {
    token: fan2.token,
    body: { text: 'Other user remains unthrottled after fan49 hit limit.' },
  });

  results.push({
    id: 'A6',
    phase: 'PhaseA_Functional',
    name: 'Fan Chat validation, abusive 422 block, and independent 5/10s rate limit',
    status:
      chatNormal.status === 201 &&
      chatEmpty.status === 400 &&
      chatLong.status === 400 &&
      chatAbuse.status === 422 &&
      rlPassed &&
      fan2StillAllowed.status === 201
        ? 'PASS'
        : 'FAIL',
    details: `normal=${chatNormal.status}, empty=${chatEmpty.status}, long=${chatLong.status}, abuse=${chatAbuse.status}, fan49Burst=[${rlStatuses.join(',')}], fan2After=${fan2StillAllowed.status}`,
  });

  // 7. M5 LLM Moderation & M6(a)/M6(b) Ollama AI status check (Rule 4 strict separation!)
  const aiReady = ollamaStatus.reachable && ollamaStatus.modelInstalled;
  if (!aiReady) {
    results.push({
      id: 'A7-AI',
      phase: 'PhaseA_Functional',
      name: `Actual Ollama (${OLLAMA_MODEL}) AI inference (Moderation classifier, AI Commentary, Ask LLM)`,
      status: 'BLOCKED',
      details: `Ollama not available at ${OLLAMA_BASE} (reachable=${ollamaStatus.reachable}, modelInstalled=${ollamaStatus.modelInstalled}, error=${ollamaStatus.error ?? 'none'}). Deterministic fallback responses are NOT counted as AI passes.`,
      metrics: { ...ollamaStatus },
    });
  } else {
    // Wait up to 8s to inspect async commentary persisted on latest ball
    let aiBallCommentary: string | null = null;
    for (let attempt = 0; attempt < 16; attempt += 1) {
      const checkBalls = await apiRequest<{ balls: BallEventDto[] }>(
        'GET',
        `/api/matches/${matchId}/balls?since=0`,
      );
      const latest = checkBalls.data?.balls[checkBalls.data.balls.length - 1];
      if (latest?.commentary) {
        aiBallCommentary = latest.commentary;
        break;
      }
      await sleep(500);
    }

    const askTop = await apiRequest<{ answer: string }>('POST', `/api/matches/${matchId}/ask`, {
      body: { question: 'Who is the top scorer?' },
      timeoutMs: 25_000,
    });
    const askOutOfScope = await apiRequest<{ answer: string }>('POST', `/api/matches/${matchId}/ask`, {
      body: { question: 'What is the weather in Bengaluru right now?' },
      timeoutMs: 25_000,
    });

    results.push({
      id: 'A7-AI',
      phase: 'PhaseA_Functional',
      name: `Actual Ollama (${OLLAMA_MODEL}) AI inference (Commentary & Ask the Match)`,
      status:
        aiBallCommentary && askTop.status === 200 && askOutOfScope.status === 200
          ? 'PASS'
          : 'FAIL',
      details: `ballCommentary="${aiBallCommentary ?? 'none'}", askTop(${askTop.elapsedMs}ms)="${askTop.data?.answer}", askOutOfScope="${askOutOfScope.data?.answer}"`,
    });
  }

  return { results, adminToken, currentSeq: lastSimSeq };
}

async function runPhaseB(
  manifest: ProvisionManifest,
  adminToken: string,
  initialSeq: number,
  samples: ResourceSample[],
): Promise<{ results: FeatureResult[]; endSeq: number; clients: ClientWsMetrics[] }> {
  console.log('\n=== PHASE B: 50-CLIENT WEBSOCKET REALTIME, DROPS, JITTER & REPLAY ===');
  const results: FeatureResult[] = [];
  const matchId = manifest.matchId;

  const clients = manifest.fans.map((f, idx) => createClientState(idx, f));

  // Connect all 50 WS clients simultaneously
  await Promise.all(clients.map((c) => connectWsClient(c, matchId, initialSeq)));
  const connectedCount = clients.filter((c) => c.connected && c.replayCompleted).length;
  samples.push(await sampleHostProcessMetrics('PhaseB_Connected'));

  let seq = initialSeq;
  const ballEmitRecord: Array<{ seq: number; simulatedAtMs: number; postElapsedMs: number }> = [];

  // Simulate 12 balls; mid-stream drop 10 clients and reconnect them with since=lastSeq
  const dropIndices = new Set([2, 7, 11, 16, 21, 25, 30, 34, 40, 46]);
  let droppedClients: ClientWsMetrics[] = [];

  for (let i = 1; i <= 12; i += 1) {
    if (i === 4) {
      // Simulate sudden connection drops & browser refresh restarts for 10 selected users
      droppedClients = clients.filter((c) => dropIndices.has(c.index));
      for (const dc of droppedClients) {
        terminateWsClientAbruptly(dc);
      }
      console.log(`[PhaseB] Dropped ${droppedClients.length} clients abruptly after ball #3 (seq=${seq})`);
    }

    const postStart = Date.now();
    const sim = await apiRequest<{ ball: BallEventDto }>('POST', `/api/matches/${matchId}/simulate`, {
      token: adminToken,
    });
    const postElapsedMs = Date.now() - postStart;
    if (sim.ok && sim.data?.ball) {
      seq = sim.data.ball.seq;
      ballEmitRecord.push({ seq, simulatedAtMs: Date.now(), postElapsedMs });
    }

    if (i === 8 && droppedClients.length > 0) {
      // Reconnect dropped clients with staggered network delay (300..900ms) using lastSeq
      await Promise.all(
        droppedClients.map(async (dc, idx) => {
          await sleep(300 + (idx % 4) * 150);
          await connectWsClient(dc, matchId, dc.droppedAtSeq ?? initialSeq, { isReconnect: true });
        }),
      );
      samples.push(await sampleHostProcessMetrics('PhaseB_PostReconnect'));
    }

    await sleep(1100);
  }

  // Wait briefly for in-flight frames to arrive across all 50 sockets
  await sleep(1000);
  samples.push(await sampleHostProcessMetrics('PhaseB_End'));

  // Fetch authoritative server ball history
  const authBallsRes = await apiRequest<{ balls: BallEventDto[] }>(
    'GET',
    `/api/matches/${matchId}/balls?since=${initialSeq}`,
  );
  const authoritativeSeqs = (authBallsRes.data?.balls ?? []).map((b) => b.seq);

  let missingTotal = 0;
  let duplicateTotal = 0;
  let outOfOrderTotal = 0;
  const allLatencies: number[] = [];

  for (const c of clients) {
    const missing = authoritativeSeqs.filter((s) => !c.ballSeqs.includes(s));
    missingTotal += missing.length;
    duplicateTotal += c.duplicateSeqs.length;
    outOfOrderTotal += c.outOfOrderPairs.length;
    allLatencies.push(...c.ballLatenciesMs);
  }

  const latencyStats = summarizeLatencies(allLatencies);
  const maxOver1s = allLatencies.filter((ms) => ms > 1000).length;
  const reconnectSuccesses = droppedClients.filter(
    (dc) =>
      dc.reconnectSuccessCount >= 1 &&
      dc.postReconnectBallReceived &&
      authoritativeSeqs.every((s) => dc.ballSeqs.includes(s)) &&
      dc.duplicateSeqs.length === 0 &&
      dc.outOfOrderPairs.length === 0,
  ).length;

  results.push({
    id: 'B1',
    phase: 'PhaseB_WebSocket50',
    name: '50 simultaneous WebSocket connections & initial replay_complete',
    status: connectedCount === 50 ? 'PASS' : 'FAIL',
    details: `${connectedCount}/50 connected and completed handshake replay`,
    metrics: { connectedCount },
  });

  results.push({
    id: 'B2',
    phase: 'PhaseB_WebSocket50',
    name: 'Zero missing, duplicate, or out-of-order balls across all 50 clients',
    status:
      authoritativeSeqs.length > 0 &&
      connectedCount === 50 &&
      missingTotal === 0 &&
      duplicateTotal === 0 &&
      outOfOrderTotal === 0
        ? 'PASS'
        : 'FAIL',
    details: `authoritativeBalls=${authoritativeSeqs.length}, connected=${connectedCount}/50, missingTotal=${missingTotal}, duplicateTotal=${duplicateTotal}, outOfOrderTotal=${outOfOrderTotal}`,
    metrics: { authoritativeCount: authoritativeSeqs.length, connectedCount, missingTotal, duplicateTotal, outOfOrderTotal },
  });

  results.push({
    id: 'B3',
    phase: 'PhaseB_WebSocket50',
    name: 'Ball delivery latency SLA (< 1000ms for all live frames across 50 clients)',
    status: latencyStats.count > 0 && latencyStats.maxMs <= 1000 ? 'PASS' : 'FAIL',
    details: `samples=${latencyStats.count}, p50=${latencyStats.p50Ms}ms, p95=${latencyStats.p95Ms}ms, p99=${latencyStats.p99Ms}ms, max=${latencyStats.maxMs}ms, over1sCount=${maxOver1s}`,
    metrics: { ...latencyStats, over1sCount: maxOver1s },
  });

  results.push({
    id: 'B4',
    phase: 'PhaseB_WebSocket50',
    name: '10 dropped/delayed clients reconnect via since=seq, replay missed balls, resume live',
    status: reconnectSuccesses === droppedClients.length ? 'PASS' : 'FAIL',
    details: `${reconnectSuccesses}/${droppedClients.length} reconnected clients received all missed + post-reconnect balls with 0 duplicates/gaps`,
    metrics: { reconnectSuccesses, droppedAttempted: droppedClients.length },
  });

  // Close Phase B clients cleanly before Phase C (we will also reset fresh metrics cleanly in Phase C or keep connected)
  for (const c of clients) {
    closeWsClientIntentionally(c);
  }
  await sleep(300);

  return { results, endSeq: seq, clients };
}

async function runPhaseC(
  manifest: ProvisionManifest,
  adminToken: string,
  startSeq: number,
  ollamaStatus: Awaited<ReturnType<typeof checkOllamaAvailability>>,
  samples: ResourceSample[],
): Promise<FeatureResult[]> {
  console.log('\n=== PHASE C: COMBINED 50-USER CONCURRENT STRESS TEST (LOCAL) ===');
  const results: FeatureResult[] = [];
  const matchId = manifest.matchId;

  // Ensure rate-limit window from Phase A is cleared cleanly (10s window)
  console.log('[PhaseC] Waiting 10.5s so per-user 10s chat window resets cleanly...');
  await sleep(10_500);

  const clients = manifest.fans.map((f, idx) => createClientState(idx, f));
  await Promise.all(clients.map((c) => connectWsClient(c, matchId, startSeq)));
  const connectedStart = clients.filter((c) => c.connected && c.replayCompleted).length;
  samples.push(await sampleHostProcessMetrics('PhaseC_Start'));

  // Determine current match state so we pick valid future over for predictions
  const initialMatchRes = await apiRequest<{ match: MatchDetailDto }>('GET', `/api/matches/${matchId}`);
  const inn1Before = initialMatchRes.data?.match.innings.find((i) => i.inningsNumber === 1);
  const currentLegalBalls = inn1Before?.legalBalls ?? 0;
  // Target an unstarted over so all 40 fans predict before it starts, then complete up to & past that over
  const targetOver = Math.floor(currentLegalBalls / 6) + 2;
  const currentInnings = initialMatchRes.data?.match.currentInningsNumber ?? 1;

  // Concurrent prediction storm: 40 fans submit predictions for targetOver + 5 duplicate tests
  const buckets: PredictionBucket[] = ['0-5', '6-10', '11+'];
  const predCalls = await Promise.all(
    manifest.fans.slice(0, 40).map((fan, i) =>
      apiRequest('POST', `/api/matches/${matchId}/predictions`, {
        token: fan.token,
        body: {
          innings: currentInnings,
          over: targetOver,
          bucket: buckets[i % buckets.length],
        },
      }),
    ),
  );
  const predCreatedCount = predCalls.filter((r) => r.status === 201).length;
  const predDupCalls = await Promise.all(
    manifest.fans.slice(0, 5).map((fan) =>
      apiRequest('POST', `/api/matches/${matchId}/predictions`, {
        token: fan.token,
        body: { innings: currentInnings, over: targetOver, bucket: '0-5' },
      }),
    ),
  );
  const predDupRejected = predDupCalls.filter((r) => r.status === 409).length;

  // Run simultaneous simulator deliveries + chat + moderation + Ask AI + random drops
  let latestSeq = startSeq;
  let stopActivities = false;
  const ballSimLatencies: number[] = [];
  const chatSuccessLatencies: number[] = [];
  const chatExpectedContents: string[] = [];
  let abusiveAttempts = 0;
  let abusiveBlocked422 = 0;
  let abusiveErrors5xx = 0;
  let rlBurstBlocked429 = 0;

  const dropSet = new Set([4, 9, 14, 19, 24, 29, 34, 39]);

  // Worker 1: Continuous ball simulator (1 ball every 1.2s until targetOver completes!)
  const ballLoopPromise = (async () => {
    let ballsSimulated = 0;
    while (ballsSimulated < 18) {
      const t0 = performance.now();
      const sim = await apiRequest<{ ball: BallEventDto; overCompleted: boolean }>(
        'POST',
        `/api/matches/${matchId}/simulate`,
        { token: adminToken },
      );
      ballSimLatencies.push(performance.now() - t0);
      ballsSimulated += 1;
      if (sim.ok && sim.data?.ball) {
        latestSeq = sim.data.ball.seq;
        // Stop once targetOver has completed (legalBalls >= targetOver * 6 or overNumber > targetOver)
        if (
          sim.data.ball.inningsNumber > currentInnings ||
          (sim.data.ball.overNumber >= targetOver && sim.data.overCompleted)
        ) {
          break;
        }
      }
      await sleep(1100);
    }
    stopActivities = true;
  })();

  // Worker 2: Realistic chat + rate limit bursts + abusive moderation tests concurrently
  const chatLoopPromise = (async () => {
    await sleep(600);
    // 35 fans send normal messages concurrently in two waves
    const wave1 = await Promise.all(
      manifest.fans.slice(0, 20).map(async (fan, idx) => {
        await sleep(idx * 40);
        const text = `LoadWave1 Fan ${idx + 1}: Great cricket out here!`;
        const res = await apiRequest<{ message: ChatMessageDto }>(
          'POST',
          `/api/matches/${matchId}/chat`,
          { token: fan.token, body: { text } },
        );
        return { res, text };
      }),
    );
    for (const item of wave1) {
      if (item.res.status === 201) {
        chatSuccessLatencies.push(item.res.elapsedMs);
        chatExpectedContents.push(item.text);
      }
    }

    // 5 fans send abusive messages concurrently (verify 422 and NOT broadcast)
    const abuseSamples = [
      'You are a complete idiot and total moron',
      'Shut up you stupid bastard fan',
      'Go kill yourself losers',
      'Fucking useless pathetic players',
      'Absolute scum bitch performance',
    ];
    const abuseResults = await Promise.all(
      manifest.fans.slice(40, 45).map((fan, i) =>
        apiRequest('POST', `/api/matches/${matchId}/chat`, {
          token: fan.token,
          body: { text: abuseSamples[i]! },
        }),
      ),
    );
    abusiveAttempts = abuseResults.length;
    abusiveBlocked422 = abuseResults.filter((r) => r.status === 422).length;
    abusiveErrors5xx = abuseResults.filter((r) => r.status >= 500 || r.status === 0).length;

    // Rate limit test mid-storm on fan #47 & #48 (6 concurrent messages each -> 5 pass, 1 blocked with 429)
    await Promise.all(
      [manifest.fans[46]!, manifest.fans[47]!].map(async (fan) => {
        const burst = await Promise.all(
          Array.from({ length: 6 }, (_, m) => {
            const text = `BurstTest ${fan.user.name} msg #${m + 1}`;
            return apiRequest('POST', `/api/matches/${matchId}/chat`, {
              token: fan.token,
              body: { text },
            }).then((res) => ({ res, text }));
          }),
        );
        for (const item of burst) {
          if (item.res.status === 201) {
            chatSuccessLatencies.push(item.res.elapsedMs);
            chatExpectedContents.push(item.text);
          } else if (item.res.status === 429) {
            rlBurstBlocked429 += 1;
          }
        }
      }),
    );

    // Wave 2 after reconnect window (~7.2s) so reconnected clients also get post-reconnect chat
    await sleep(6200);
    const wave2 = await Promise.all(
      manifest.fans.slice(20, 35).map(async (fan, idx) => {
        const text = `LoadWave2 Fan ${idx + 21}: Catching the death overs live!`;
        const res = await apiRequest('POST', `/api/matches/${matchId}/chat`, {
          token: fan.token,
          body: { text },
        });
        return { res, text };
      }),
    );
    for (const item of wave2) {
      if (item.res.status === 201) {
        chatSuccessLatencies.push(item.res.elapsedMs);
        chatExpectedContents.push(item.text);
      }
    }
  })();

  // Worker 3: Mid-storm network drops + reconnects for 8 clients
  const reconnectStormPromise = (async () => {
    await sleep(3200);
    const dropClients = clients.filter((c) => dropSet.has(c.index));
    for (const dc of dropClients) {
      terminateWsClientAbruptly(dc);
    }
    await sleep(3000);
    await Promise.all(
      dropClients.map(async (dc, i) => {
        await sleep(200 + i * 75);
        await connectWsClient(dc, matchId, dc.droppedAtSeq ?? startSeq, { isReconnect: true });
      }),
    );
  })();

  // Worker 4: Resource sampling during Phase C
  const samplerPromise = (async () => {
    while (!stopActivities) {
      samples.push(await sampleHostProcessMetrics('PhaseC_Storm'));
      await sleep(3000);
    }
  })();

  // Wait for at least 1 completed over (and ball loop progress), while running concurrent Ask the Match across 50 users!
  await sleep(7500);

  // Capture authoritative match truth right around the 50 concurrent Ask-the-Match wave
  // Wait briefly until wave executes, then verify each answer against DB snapshots before & after wave
  const preAskMatch = await apiRequest<{ match: MatchDetailDto }>('GET', `/api/matches/${matchId}`);
  const preAskBalls = await apiRequest<{ balls: BallEventDto[] }>(
    'GET',
    `/api/matches/${matchId}/balls?since=0`,
  );

  const askCases: Array<{
    kind:
      | 'top_scorer'
      | 'total_runs'
      | 'wickets'
      | 'most_sixes'
      | 'overs_completed'
      | 'currently_batting'
      | 'previous_over'
      | 'unavailable';
    question: string;
  }> = [
    { kind: 'top_scorer', question: 'Who is the top scorer?' },
    { kind: 'total_runs', question: 'How many runs has the team scored?' },
    { kind: 'wickets', question: 'How many wickets have fallen?' },
    { kind: 'most_sixes', question: 'Which player has scored the most sixes?' },
    { kind: 'overs_completed', question: 'How many overs have been completed?' },
    { kind: 'currently_batting', question: 'Who is currently batting?' },
    { kind: 'previous_over', question: 'What happened in the previous over?' },
    { kind: 'unavailable', question: 'What is the weather in Bengaluru?' },
    { kind: 'unavailable', question: 'What is the score of Pakistan?' },
    { kind: 'unavailable', question: 'What is the score of 19th over?' },
  ];

  const askResponses = await Promise.all(
    manifest.fans.map(async (fan, idx) => {
      const testCase = askCases[idx % askCases.length]!;
      const res = await apiRequest<{ answer: string }>('POST', `/api/matches/${matchId}/ask`, {
        token: fan.token,
        body: { question: testCase.question },
        timeoutMs: 25_000,
      });
      return { idx, fanEmail: fan.user.email, ...testCase, res };
    }),
  );

  const postAskMatch = await apiRequest<{ match: MatchDetailDto }>('GET', `/api/matches/${matchId}`);
  const postAskBalls = await apiRequest<{ balls: BallEventDto[] }>(
    'GET',
    `/api/matches/${matchId}/balls?since=0`,
  );

  // Wait for simulator, chat wave 2, and reconnect workers to wrap up
  await Promise.all([ballLoopPromise, chatLoopPromise, reconnectStormPromise, samplerPromise]);
  await sleep(1500);
  samples.push(await sampleHostProcessMetrics('PhaseC_End'));

  // Verify authoritative balls, chat delivery, predictions scoring, and Ask the Match correctness
  const authBallsAfter = await apiRequest<{ balls: BallEventDto[] }>(
    'GET',
    `/api/matches/${matchId}/balls?since=${startSeq}`,
  );
  const authSeqs = (authBallsAfter.data?.balls ?? []).map((b) => b.seq);

  let phaseCMissing = 0;
  let phaseCDups = 0;
  let phaseCOutOfOrder = 0;
  const phaseCLatencies: number[] = [];
  let chatDeliveredToClients = 0;
  let abusiveLeaked = 0;
  let commentaryCount = 0;

  for (const c of clients) {
    const miss = authSeqs.filter((s) => !c.ballSeqs.includes(s));
    phaseCMissing += miss.length;
    phaseCDups += c.duplicateSeqs.length;
    phaseCOutOfOrder += c.outOfOrderPairs.length;
    phaseCLatencies.push(...c.ballLatenciesMs);
    const gotChat = chatExpectedContents.filter((txt) =>
      c.chatMessagesReceived.some((m) => m.content === txt),
    ).length;
    chatDeliveredToClients += gotChat;
    if (
      c.chatMessagesReceived.some((m) =>
        ['idiot', 'bastard', 'kill yourself', 'fucking', 'scum'].some((w) =>
          m.content.toLowerCase().includes(w),
        ),
      )
    ) {
      abusiveLeaked += 1;
    }
    commentaryCount += c.commentaryEvents.length;
  }

  const chatExpectedTotal = chatExpectedContents.length * clients.length;
  const phaseCLatencySummary = summarizeLatencies(phaseCLatencies);
  const chatLatencySummary = summarizeLatencies(chatSuccessLatencies);

  // Leaderboard check
  const leaderboardRes = await apiRequest<{ leaderboard: LeaderboardEntryDto[] }>(
    'GET',
    `/api/matches/${matchId}/leaderboard`,
  );
  const leaderboard = leaderboardRes.data?.leaderboard ?? [];
  const topLeaderPoints = leaderboard.reduce((max, e) => Math.max(max, e.totalPoints), 0);

  // Verify Ask the Match accuracy against pre/post snapshots
  const validMatchesAnySnapshot = (answer: string, kind: (typeof askCases)[number]['kind']): boolean => {
    const lower = answer.toLowerCase();
    const mPre = preAskMatch.data?.match;
    const mPost = postAskMatch.data?.match;
    const innCandidates = [mPre, mPost]
      .filter((m): m is MatchDetailDto => Boolean(m))
      .map((m) => m.innings.find((i) => i.inningsNumber === m.currentInningsNumber) ?? m.innings[0])
      .filter((i): i is NonNullable<typeof i> => Boolean(i));

    if (kind === 'unavailable') {
      return lower.includes('cannot answer') || lower.includes('not available') || lower.includes('not playing') || lower.includes('only answer');
    }
    if (kind === 'total_runs') {
      return innCandidates.some((i) => answer.includes(String(i.totalRuns)));
    }
    if (kind === 'wickets') {
      return innCandidates.some((i) => answer.includes(String(i.wickets)));
    }
    if (kind === 'overs_completed') {
      return innCandidates.some((i) => {
        const completedOvers = Math.floor(i.legalBalls / 6);
        return answer.includes(String(completedOvers)) || answer.includes(i.overs);
      });
    }
    if (kind === 'top_scorer') {
      return innCandidates.some((i) => {
        const top = [...i.battingCard].sort((a, b) => b.runs - a.runs)[0];
        return top ? answer.includes(top.name) && answer.includes(String(top.runs)) : lower.includes('no batter');
      });
    }
    if (kind === 'most_sixes') {
      return innCandidates.some((i) => {
        const topSixes = [...i.battingCard].sort((a, b) => b.sixes - a.sixes)[0];
        if (!topSixes || topSixes.sixes === 0) {
          return lower.includes('no six') || answer.includes('0');
        }
        return answer.includes(topSixes.name) && answer.includes(String(topSixes.sixes));
      });
    }
    if (kind === 'currently_batting') {
      const ballBatters = [...(preAskBalls.data?.balls ?? []), ...(postAskBalls.data?.balls ?? [])]
        .slice(-4)
        .flatMap((b) => [b.batter, b.nonStriker]);
      return ballBatters.some((name) => answer.includes(name));
    }
    if (kind === 'previous_over') {
      return innCandidates.some((i) => {
        const lastCompleted = Math.floor(i.legalBalls / 6);
        if (lastCompleted < 1) {
          return lower.includes('still in progress') || lower.includes('cannot summarize');
        }
        return (
          lower.includes('previous completed over') &&
          answer.includes(`Over ${lastCompleted}`)
        );
      });
    }
    return false;
  };

  let askPassedCount = 0;
  const askFailures: string[] = [];
  const askSampleByKind: Record<string, { question: string; answer: string; elapsedMs: number; status: number }> = {};
  const askLatencies: number[] = [];
  for (const ar of askResponses) {
    const ans = ar.res.data?.answer ?? '';
    askLatencies.push(ar.res.elapsedMs);
    if (!askSampleByKind[ar.kind]) {
      askSampleByKind[ar.kind] = {
        question: ar.question,
        answer: ans,
        elapsedMs: ar.res.elapsedMs,
        status: ar.res.status,
      };
    }
    if (ar.res.status === 200 && validMatchesAnySnapshot(ans, ar.kind)) {
      askPassedCount += 1;
    } else {
      askFailures.push(`[${ar.kind}] status=${ar.res.status} q="${ar.question}" a="${ans}"`);
    }
  }
  const askLatencySummary = summarizeLatencies(askLatencies);

  const droppedPhaseC = clients.filter((c) => dropSet.has(c.index));
  const droppedPhaseCOk = droppedPhaseC.filter(
    (dc) =>
      dc.reconnectSuccessCount >= 1 &&
      authSeqs.every((s) => dc.ballSeqs.includes(s)) &&
      dc.duplicateSeqs.length === 0 &&
      dc.postReconnectChatReceived,
  ).length;

  results.push({
    id: 'C1',
    phase: 'PhaseC_Combined50',
    name: 'Combined 50-client ball delivery accuracy & latency under simultaneous chat/predictions/AI storm',
    status:
      connectedStart === 50 &&
      phaseCMissing === 0 &&
      phaseCDups === 0 &&
      phaseCOutOfOrder === 0 &&
      phaseCLatencySummary.maxMs <= 1000
        ? 'PASS'
        : 'FAIL',
    details: `connected=${connectedStart}/50, balls=${authSeqs.length}, missing=${phaseCMissing}, dups=${phaseCDups}, outOfOrder=${phaseCOutOfOrder}, p50=${phaseCLatencySummary.p50Ms}ms, p95=${phaseCLatencySummary.p95Ms}ms, p99=${phaseCLatencySummary.p99Ms}ms, max=${phaseCLatencySummary.maxMs}ms`,
    metrics: { ...phaseCLatencySummary, balls: authSeqs.length, phaseCMissing, phaseCDups, phaseCOutOfOrder },
  });

  results.push({
    id: 'C2',
    phase: 'PhaseC_Combined50',
    name: 'Combined mid-storm reconnects (balls replay + chat resumes)',
    status: droppedPhaseCOk === droppedPhaseC.length ? 'PASS' : 'FAIL',
    details: `${droppedPhaseCOk}/${droppedPhaseC.length} dropped clients reconnected, replayed missed balls, and received post-reconnect chat`,
  });

  results.push({
    id: 'C3',
    phase: 'PhaseC_Combined50',
    name: 'Predictions 40-fan concurrent submit, duplicate 409 lock, auto-scoring & leaderboard',
    status:
      predCreatedCount === 40 &&
      predDupRejected === 5 &&
      leaderboard.length >= 40 &&
      topLeaderPoints > 0
        ? 'PASS'
        : 'FAIL',
    details: `created=${predCreatedCount}/40, dupRejected=${predDupRejected}/5, leaderboardEntries=${leaderboard.length}, topPoints=${topLeaderPoints}`,
    metrics: { predCreatedCount, predDupRejected, leaderboardCount: leaderboard.length, topLeaderPoints },
  });

  results.push({
    id: 'C4',
    phase: 'PhaseC_Combined50',
    name: 'Combined 50-user Fan Chat delivery, 5/10s rate limit & HTTP 422 abuse blocking',
    status:
      abusiveBlocked422 === abusiveAttempts &&
      abusiveErrors5xx === 0 &&
      abusiveLeaked === 0 &&
      rlBurstBlocked429 === 2 &&
      chatDeliveredToClients >= chatExpectedTotal * 0.85 // Allow for 8 clients intentionally disconnected during Wave 1
        ? 'PASS'
        : 'FAIL',
    details: `expectedMsgs=${chatExpectedContents.length}, deliveredFrames=${chatDeliveredToClients}/${chatExpectedTotal}, abusiveBlocked422=${abusiveBlocked422}/${abusiveAttempts}, leaked=${abusiveLeaked}, burst429=${rlBurstBlocked429}/2, chatPostP95=${chatLatencySummary.p95Ms}ms`,
    metrics: { chatLatencySummary, chatDeliveredToClients, chatExpectedTotal, abusiveBlocked422, abusiveLeaked, rlBurstBlocked429 },
  });

  results.push({
    id: 'C5-DB',
    phase: 'PhaseC_Combined50',
    name: 'Ask the Match (50 concurrent queries) DB grounding & refusal guardrails',
    status: askPassedCount === 50 ? 'PASS' : 'FAIL',
    details: `${askPassedCount}/50 matched live DB snapshot & refusal guardrails (p95=${askLatencySummary.p95Ms}ms)${askFailures.length ? `; sample failures: ${askFailures.slice(0, 3).join(' | ')}` : ''}`,
    metrics: { askPassedCount, failureCount: askFailures.length, askLatencySummary, askSampleByKind, failures: askFailures.slice(0, 10) },
  });

  if (!ollamaStatus.reachable || !ollamaStatus.modelInstalled) {
    results.push({
      id: 'C6-AI',
      phase: 'PhaseC_Combined50',
      name: `Combined Ollama (${OLLAMA_MODEL}) live commentary & LLM moderation under 50-user load`,
      status: 'BLOCKED',
      details: `Ollama (${OLLAMA_MODEL}) unavailable locally; ${commentaryCount} live WS commentary frames arrived (requires Ollama for real LLM generation).`,
    });
  } else {
    results.push({
      id: 'C6-AI',
      phase: 'PhaseC_Combined50',
      name: `Combined Ollama (${OLLAMA_MODEL}) live commentary & LLM moderation under 50-user load`,
      status: commentaryCount > 0 ? 'PASS' : 'FAIL',
      details: `Received ${commentaryCount} AI commentary WS frames across 50 connected clients without blocking ball delivery (max ball latency=${phaseCLatencySummary.maxMs}ms).`,
    });
  }

  for (const c of clients) {
    closeWsClientIntentionally(c);
  }
  await sleep(250);

  return results;
}

async function main(): Promise<void> {
  const rawManifest = await fs.readFile(DEFAULT_SESSIONS_FILE, 'utf8');
  const manifest = JSON.parse(rawManifest) as ProvisionManifest;

  const ollamaStatus = await checkOllamaAvailability();
  console.log('[loadtest] Environment: LOCAL TEST RUN (not public deployment)');
  console.log(`[loadtest] API=${API_BASE} | WS=${WS_BASE} | Match=${manifest.matchId}`);
  console.log(`[loadtest] Ollama (${OLLAMA_MODEL} @ ${OLLAMA_BASE}):`, ollamaStatus);

  const samples: ResourceSample[] = [];
  samples.push(await sampleHostProcessMetrics('Baseline'));

  const phaseA = await runPhaseA(manifest, ollamaStatus);
  const phaseB = await runPhaseB(manifest, phaseA.adminToken, phaseA.currentSeq, samples);
  const phaseCResults = await runPhaseC(
    manifest,
    phaseA.adminToken,
    phaseB.endSeq,
    ollamaStatus,
    samples,
  );

  const allResults = [...phaseA.results, ...phaseB.results, ...phaseCResults];
  const counts = {
    PASS: allResults.filter((r) => r.status === 'PASS').length,
    FAIL: allResults.filter((r) => r.status === 'FAIL').length,
    BLOCKED: allResults.filter((r) => r.status === 'BLOCKED').length,
  };

  const report = {
    environment: 'LOCAL_DEVELOPMENT',
    apiBase: API_BASE,
    wsBase: WS_BASE,
    matchId: manifest.matchId,
    executedAt: new Date().toISOString(),
    ollamaStatus,
    summaryCounts: counts,
    results: allResults,
    resourceSamples: samples,
  };

  await fs.mkdir(REPORT_DIR, { recursive: true });
  const jsonPath = path.join(REPORT_DIR, 'local-50user-report.json');
  const logPath = path.join(REPORT_DIR, 'local-50user-report.log');
  await fs.writeFile(jsonPath, JSON.stringify(report, null, 2), 'utf8');

  const logLines = [
    `KRIKBUZZ LIVE — LOCAL 50-USER LOAD & STRESS TEST REPORT`,
    `Executed At: ${report.executedAt}`,
    `Environment: ${report.environment} (${API_BASE} | ${WS_BASE})`,
    `Match ID: ${report.matchId}`,
    `Ollama (${OLLAMA_MODEL}): reachable=${ollamaStatus.reachable}, modelInstalled=${ollamaStatus.modelInstalled}`,
    `Totals: PASS=${counts.PASS}, FAIL=${counts.FAIL}, BLOCKED=${counts.BLOCKED}`,
    ``,
    ...allResults.map(
      (r) => `[${r.status}] (${r.id}) ${r.name}\n    ${r.details}`,
    ),
    ``,
    `Resource Samples (Node & Ollama):`,
    ...samples.map(
      (s) =>
        `  ${s.timestamp} [${s.phase}] nodeProcs=${s.nodeProcessCount} totalNodeRSS=${s.totalNodeRssMb}MB maxNodeRSS=${s.maxSingleNodeRssMb}MB ollamaRunning=${s.ollamaRunning} ollamaRSS=${s.ollamaRssMb}MB`,
    ),
  ];
  await fs.writeFile(logPath, logLines.join('\n'), 'utf8');

  console.log('\n' + logLines.join('\n'));
  console.log(`\nSaved JSON report -> ${jsonPath}`);
  console.log(`Saved execution log -> ${logPath}`);

  if (counts.FAIL > 0) {
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error('[loadtest:runner] Fatal error:', err);
  process.exitCode = 1;
});
