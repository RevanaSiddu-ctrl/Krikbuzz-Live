import http from 'k6/http';
import ws from 'k6/ws';
import { check, sleep } from 'k6';
import { Counter, Rate, Trend } from 'k6/metrics';

/**
 * Krikbuzz Live — Read-Only Public Load & Stress Test (Grafana k6)
 *
 * Targets: https://krikbuzz-live-0340.onrender.com (override via -e BASE_URL=... -e WS_URL=...)
 * Strictly read-only: public GET endpoints + WebSocket live/replay stream.
 * Never logs in, registers users, triggers AI Ask, sends chat, or mutates data.
 *
 * Modes:
 *   1. Full progressive ramp (10 -> 50 -> 100 -> 250 -> 500 VUs):
 *      k6 run .\load-testing\stress-test.js
 *
 *   2. Individual stage execution (recommended when watching Render Metrics):
 *      k6 run -e TARGET_VUS=10  .\load-testing\stress-test.js
 *      k6 run -e TARGET_VUS=50  .\load-testing\stress-test.js
 *      k6 run -e TARGET_VUS=100 .\load-testing\stress-test.js
 *      k6 run -e TARGET_VUS=250 .\load-testing\stress-test.js
 *      k6 run -e TARGET_VUS=500 .\load-testing\stress-test.js
 */

const BASE_URL = (__ENV.BASE_URL || 'https://krikbuzz-live-0340.onrender.com').replace(/\/+$/, '');
const WS_URL = (__ENV.WS_URL || BASE_URL.replace(/^http/i, 'ws')).replace(/\/+$/, '');
const MATCH_ID = __ENV.MATCH_ID || 'demo';
const WS_HOLD_MS = Number(__ENV.WS_HOLD_MS || 6500);
const TIER_HOLD = __ENV.TIER_HOLD || '20s';
const TARGET_VUS = __ENV.TARGET_VUS ? Number(__ENV.TARGET_VUS) : 0;
const FORCE_SINCE_ZERO = __ENV.FORCE_SINCE_ZERO === '1';

// Custom HTTP + WebSocket observability metrics
const httpValidJsonRate = new Rate('http_valid_json_rate');
const wsConnectSuccessRate = new Rate('ws_connect_success_rate');
const wsReplayCompleteRate = new Rate('ws_replay_complete_rate');
const wsSequenceOrderedRate = new Rate('ws_sequence_ordered_rate');
const wsErrors = new Counter('ws_socket_errors');
const wsBallEvents = new Counter('ws_ball_events_received');
const wsFirstMsgLatency = new Trend('ws_first_msg_ms', true);

function buildTierScenarios(totalVus) {
  const wsVus = Math.max(1, Math.round(totalVus * 0.2));
  const httpVus = Math.max(1, totalVus - wsVus);
  const rampUp = totalVus >= 250 ? '10s' : '5s';

  return {
    http_fans: {
      executor: 'ramping-vus',
      exec: 'httpFan',
      startVUs: 0,
      stages: [
        { duration: rampUp, target: httpVus },
        { duration: TIER_HOLD, target: httpVus },
        { duration: '5s', target: 0 },
      ],
      gracefulRampDown: '5s',
      gracefulStop: '5s',
    },
    ws_viewers: {
      executor: 'ramping-vus',
      exec: 'wsViewer',
      startVUs: 0,
      stages: [
        { duration: rampUp, target: wsVus },
        { duration: TIER_HOLD, target: wsVus },
        { duration: '5s', target: 0 },
      ],
      gracefulRampDown: '10s',
      gracefulStop: '10s',
    },
  };
}

function buildProgressiveScenarios() {
  // Progressive total VUs: 10 -> 50 -> 100 -> 250 -> 500 (80% HTTP, 20% WS)
  return {
    http_fans: {
      executor: 'ramping-vus',
      exec: 'httpFan',
      startVUs: 0,
      stages: [
        { duration: '10s', target: 8 },
        { duration: '20s', target: 8 },    // Total: 10 VUs
        { duration: '10s', target: 40 },
        { duration: '20s', target: 40 },   // Total: 50 VUs
        { duration: '10s', target: 80 },
        { duration: '20s', target: 80 },   // Total: 100 VUs
        { duration: '15s', target: 200 },
        { duration: '25s', target: 200 },  // Total: 250 VUs
        { duration: '15s', target: 400 },
        { duration: '25s', target: 400 },  // Total: 500 VUs
        { duration: '10s', target: 0 },
      ],
      gracefulRampDown: '5s',
      gracefulStop: '5s',
    },
    ws_viewers: {
      executor: 'ramping-vus',
      exec: 'wsViewer',
      startVUs: 0,
      stages: [
        { duration: '10s', target: 2 },
        { duration: '20s', target: 2 },    // Total: 10 VUs
        { duration: '10s', target: 10 },
        { duration: '20s', target: 10 },   // Total: 50 VUs
        { duration: '10s', target: 20 },
        { duration: '20s', target: 20 },   // Total: 100 VUs
        { duration: '15s', target: 50 },
        { duration: '25s', target: 50 },   // Total: 250 VUs
        { duration: '15s', target: 100 },
        { duration: '25s', target: 100 },  // Total: 500 VUs
        { duration: '10s', target: 0 },
      ],
      gracefulRampDown: '10s',
      gracefulStop: '10s',
    },
  };
}

export const options = {
  scenarios: TARGET_VUS > 0 ? buildTierScenarios(TARGET_VUS) : buildProgressiveScenarios(),
  setupTimeout: '60s',
  thresholds: {
    http_req_failed: ['rate<0.05'],
    http_req_duration: ['p(95)<1500'],
    ws_connect_success_rate: ['rate>0.95'],
  },
  discardResponseBodies: false,
};

function safeJson(body) {
  try {
    return JSON.parse(body);
  } catch {
    return null;
  }
}

export function setup() {
  if (FORCE_SINCE_ZERO) {
    return { httpSince: 0, wsSince: 0 };
  }

  let lastSeq = null;
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    const res = http.get(`${BASE_URL}/api/matches/${encodeURIComponent(MATCH_ID)}`, {
      timeout: '25s',
    });
    const parsed = safeJson(res.body);
    if (res.status === 200 && parsed && parsed.match && typeof parsed.match.lastSeq === 'number') {
      lastSeq = parsed.match.lastSeq;
      break;
    }
    sleep(2);
  }

  if (lastSeq === null) {
    throw new Error(`setup() failed to fetch ${MATCH_ID} lastSeq after 3 attempts`);
  }

  // Use a realistic catch-up window (last 24 balls for HTTP, last 6 balls for WS replay)
  // so long-running demo history (>1.6 MB at since=0) does not distort bandwidth.
  return {
    httpSince: Math.max(0, lastSeq - 24),
    wsSince: Math.max(0, lastSeq - 6),
  };
}

function pickWeightedEndpoint(httpSince) {
  const r = Math.random();
  if (r < 0.30) {
    return { name: 'match_detail', path: `/api/matches/${MATCH_ID}` };
  }
  if (r < 0.55) {
    return { name: 'match_balls', path: `/api/matches/${MATCH_ID}/balls?since=${httpSince}` };
  }
  if (r < 0.75) {
    return { name: 'matches_list', path: '/api/matches' };
  }
  if (r < 0.85) {
    return { name: 'leaderboard', path: `/api/matches/${MATCH_ID}/leaderboard` };
  }
  if (r < 0.95) {
    return { name: 'chat_history', path: `/api/matches/${MATCH_ID}/chat?limit=50` };
  }
  return { name: 'health', path: '/api/health' };
}

export function httpFan(data) {
  const httpSince = data && typeof data.httpSince === 'number' ? data.httpSince : 0;
  const endpoint = pickWeightedEndpoint(httpSince);
  const res = http.get(`${BASE_URL}${endpoint.path}`, {
    tags: { endpoint: endpoint.name },
    timeout: '15s',
  });

  const parsed = safeJson(res.body);
  let validPayload = false;

  if (parsed !== null) {
    switch (endpoint.name) {
      case 'match_detail':
        validPayload = Boolean(parsed.match && parsed.match.id);
        break;
      case 'match_balls':
        validPayload = Array.isArray(parsed.balls);
        break;
      case 'matches_list':
        validPayload = Array.isArray(parsed.matches);
        break;
      case 'leaderboard':
        validPayload = Array.isArray(parsed.leaderboard);
        break;
      case 'chat_history':
        validPayload = Array.isArray(parsed.messages);
        break;
      case 'health':
        validPayload = parsed.status === 'ok';
        break;
      default:
        validPayload = true;
    }
  }

  httpValidJsonRate.add(validPayload ? 1 : 0);

  check(res, {
    'HTTP status is 200': (r) => r.status === 200,
    'HTTP response is valid expected JSON': () => validPayload,
  });

  sleep(0.5 + Math.random() * 1.0);
}

export function wsViewer(data) {
  const wsSince = data && typeof data.wsSince === 'number' ? data.wsSince : 0;
  const url = `${WS_URL}/ws?matchId=${encodeURIComponent(MATCH_ID)}&since=${wsSince}`;
  const startedAt = Date.now();
  let gotFirstMsg = false;
  let gotReplayComplete = false;
  let lastSeq = wsSince;
  let seqOrdered = true;

  const res = ws.connect(url, { timeout: '15s' }, function (socket) {
    socket.on('message', function (raw) {
      if (!gotFirstMsg) {
        gotFirstMsg = true;
        wsFirstMsgLatency.add(Date.now() - startedAt);
      }

      const msg = safeJson(raw);
      if (!msg || typeof msg.type !== 'string') {
        return;
      }

      if (msg.type === 'ball') {
        wsBallEvents.add(1);
        if (typeof msg.seq === 'number') {
          if (msg.seq <= lastSeq) {
            seqOrdered = false;
          } else {
            lastSeq = msg.seq;
          }
        }
      } else if (msg.type === 'replay_complete') {
        gotReplayComplete = true;
      }
    });

    socket.on('error', function () {
      wsErrors.add(1);
    });

    socket.setTimeout(function () {
      socket.close();
    }, WS_HOLD_MS);
  });

  const connected = Boolean(res && res.status === 101);
  wsConnectSuccessRate.add(connected ? 1 : 0);
  if (connected) {
    wsReplayCompleteRate.add(gotReplayComplete ? 1 : 0);
    wsSequenceOrderedRate.add(seqOrdered ? 1 : 0);
  }

  check(res, {
    'WS status is 101 Switching Protocols': (r) => Boolean(r && r.status === 101),
    'WS received replay_complete': () => !connected || gotReplayComplete,
    'WS ball sequence strictly ordered': () => !connected || seqOrdered,
  });

  sleep(0.5);
}
