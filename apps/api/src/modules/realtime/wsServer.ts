/**
 * Real-Time Match WebSocket Hub (`/ws?matchId=<id>&since=<seq>`).
 * Reconnect guarantee: subscribes to the match bus BEFORE querying historical balls
 * so concurrent live deliveries buffer in `pendingLiveQueue`, replays DB balls
 * strictly in ascending `seq` order, drains queued frames while deduplicating on
 * `lastSentSeq`, and switches cleanly to live streaming with slow-consumer drops.
 */
import type { Server as HttpServer, IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';
import { URL } from 'node:url';
import { WebSocket, WebSocketServer } from 'ws';
import type { BallEventDto, ServerWsMessage } from '@krikbuzz/shared';
import {
  DEMO_MATCH_ID,
  getMatchBallsSince,
} from '../matches/match.repository.js';
import { subscribeBallEvents } from '../matches/match.service.js';
import { NotFoundError } from '../../utils/errors.js';
import {
  getPerfStore,
  logPerfSummaryIfNeeded,
  runWithPerfContext,
} from '../../utils/perfContext.js';
import { getRealtimeBus, type RealtimeBus } from './realtimeBus.js';

const MAX_BUFFERED_BYTES = 1_048_576; // 1 MB backpressure limit per client
const HEARTBEAT_INTERVAL_MS = 25_000;

interface QueuedLiveFrame {
  message: ServerWsMessage;
  serialized: string;
}

interface ClientSession {
  ws: WebSocket;
  matchId: string;
  phase: 'replaying' | 'live';
  lastSentSeq: number;
  pendingLiveQueue: QueuedLiveFrame[];
  isAlive: boolean;
}

interface MatchRoom {
  matchId: string;
  sessions: Set<ClientSession>;
  unsubscribeBus: () => void;
}

function sendJson(ws: WebSocket, payload: ServerWsMessage): boolean {
  if (ws.readyState !== WebSocket.OPEN) {
    return false;
  }

  if (ws.bufferedAmount > MAX_BUFFERED_BYTES) {
    ws.close(1008, 'Slow consumer backpressure limit exceeded');
    return false;
  }

  ws.send(JSON.stringify(payload));
  return true;
}

export interface AttachedWsHandle {
  wss: WebSocketServer;
  close: () => Promise<void>;
  getConnectedCount: (matchId?: string) => number;
}

export interface AttachWebSocketOptions {
  maxBufferedBytes?: number;
  bus?: RealtimeBus;
  subscribeToLocalRecordings?: boolean;
}

export function attachWebSocketServer(
  httpServer: HttpServer,
  options: AttachWebSocketOptions = {},
): AttachedWsHandle {
  const maxBuffered = options.maxBufferedBytes ?? MAX_BUFFERED_BYTES;
  const resolveBus = (): RealtimeBus => options.bus ?? getRealtimeBus();
  const subscribeLocal = options.subscribeToLocalRecordings ?? true;
  const wss = new WebSocketServer({ noServer: true });
  const sessions = new Set<ClientSession>();
  const rooms = new Map<string, MatchRoom>();
  // Pre-serializes shared BallEventDto instances from the recent-ball cache across concurrent replays
  const replayFrameCache = new WeakMap<BallEventDto, string>();

  const unsubscribeBalls = subscribeLocal
    ? subscribeBallEvents((outcome) => {
        const msg: ServerWsMessage = {
          type: 'ball',
          seq: outcome.ball.seq,
          matchId: outcome.ball.matchId,
          ball: outcome.ball,
          emittedAt: Date.now(),
        };
        void resolveBus().publish(outcome.ball.matchId, msg);
      })
    : () => undefined;

  const heartbeatTimer = setInterval(() => {
    for (const session of sessions) {
      if (!session.isAlive) {
        session.ws.terminate();
        continue;
      }
      session.isAlive = false;
      if (session.ws.readyState === WebSocket.OPEN) {
        session.ws.ping();
      }
    }
  }, HEARTBEAT_INTERVAL_MS);
  heartbeatTimer.unref?.();

  function deliverMessage(
    session: ClientSession,
    message: ServerWsMessage,
    preSerialized?: string,
  ): void {
    if (session.ws.readyState !== WebSocket.OPEN) {
      return;
    }

    if (session.ws.bufferedAmount > maxBuffered) {
      session.ws.close(1008, 'Slow consumer backpressure limit exceeded');
      return;
    }

    if (message.type === 'ball') {
      if (message.seq <= session.lastSentSeq) {
        return; // Deduplicate replayed vs live balls
      }
      session.lastSentSeq = message.seq;
    }

    session.ws.send(preSerialized ?? JSON.stringify(message));
  }

  function serializeReplayBall(ball: BallEventDto): string {
    const cached = replayFrameCache.get(ball);
    if (cached !== undefined) {
      return cached;
    }
    const serialized = JSON.stringify({
      type: 'ball',
      seq: ball.seq,
      matchId: ball.matchId,
      ball,
      emittedAt: Date.now(),
    } satisfies ServerWsMessage);
    replayFrameCache.set(ball, serialized);
    return serialized;
  }

  function joinRoom(session: ClientSession): void {
    let room = rooms.get(session.matchId);
    if (!room) {
      const matchId = session.matchId;
      const roomSessions = new Set<ClientSession>();
      const unsubscribeBus = resolveBus().subscribe(matchId, (message) => {
        if (roomSessions.size === 0) {
          return;
        }
        // Pre-serialize once per room broadcast instead of once per connected fan
        const serialized = JSON.stringify(message);
        for (const member of roomSessions) {
          if (member.phase === 'replaying') {
            member.pendingLiveQueue.push({ message, serialized });
            continue;
          }
          deliverMessage(member, message, serialized);
        }
      });
      room = { matchId, sessions: roomSessions, unsubscribeBus };
      rooms.set(matchId, room);
    }
    room.sessions.add(session);
  }

  function leaveRoom(session: ClientSession): void {
    sessions.delete(session);
    const room = rooms.get(session.matchId);
    if (!room) {
      return;
    }
    room.sessions.delete(session);
    if (room.sessions.size === 0) {
      room.unsubscribeBus();
      rooms.delete(session.matchId);
    }
  }

  async function handleConnection(
    ws: WebSocket,
    matchId: string,
    sinceSeq: number,
  ): Promise<void> {
    const session: ClientSession = {
      ws,
      matchId,
      phase: 'replaying',
      lastSentSeq: sinceSeq,
      pendingLiveQueue: [],
      isAlive: true,
    };

    sessions.add(session);
    // Subscribe to the match room BEFORE querying DB so no ball emitted mid-replay is lost
    joinRoom(session);

    ws.on('pong', () => {
      session.isAlive = true;
    });

    ws.on('close', () => {
      leaveRoom(session);
    });

    ws.on('error', () => {
      leaveRoom(session);
    });

    try {
      const missedBalls = await getMatchBallsSince(matchId, sinceSeq);
      for (const ball of missedBalls) {
        if (ws.readyState !== WebSocket.OPEN) {
          return;
        }
        deliverMessage(
          session,
          {
            type: 'ball',
            seq: ball.seq,
            matchId: ball.matchId,
            ball,
            emittedAt: Date.now(),
          },
          serializeReplayBall(ball),
        );
      }

      // Drain any live events buffered during DB replay, preserving increasing ball seq & deduplicating
      if (session.pendingLiveQueue.length > 1) {
        session.pendingLiveQueue.sort((a, b) =>
          a.message.type === 'ball' && b.message.type === 'ball'
            ? a.message.seq - b.message.seq
            : 0,
        );
      }
      while (session.pendingLiveQueue.length > 0) {
        if (ws.readyState !== WebSocket.OPEN) {
          return;
        }
        const queued = session.pendingLiveQueue.shift()!;
        deliverMessage(session, queued.message, queued.serialized);
      }

      session.phase = 'live';
      sendJson(ws, {
        type: 'replay_complete',
        matchId,
        lastSeq: session.lastSentSeq,
      });
    } catch (err) {
      leaveRoom(session);
      if (err instanceof NotFoundError) {
        sendJson(ws, {
          type: 'error',
          code: 'MATCH_NOT_FOUND',
          message: `Match '${matchId}' not found`,
        });
        ws.close(1008, 'Match not found');
        return;
      }
      if (process.env.NODE_ENV !== 'test') {
        console.error(
          '[krikbuzz-ws] Replay error:',
          err instanceof Error ? err.message : err,
        );
      }
      ws.close(1011, 'Failed to replay missed balls');
    }
  }

  function handleUpgrade(
    request: IncomingMessage,
    socket: Duplex,
    head: Buffer,
  ): void {
    const rawUrl = request.url ?? '/';
    const parsed = new URL(rawUrl, 'http://localhost');

    if (parsed.pathname !== '/ws') {
      socket.destroy();
      return;
    }

    const matchId = parsed.searchParams.get('matchId')?.trim() || DEMO_MATCH_ID;
    const rawSince = parsed.searchParams.get('since') ?? '0';
    const sinceNum = Number(rawSince);

    if (!Number.isInteger(sinceNum) || sinceNum < 0) {
      socket.write('HTTP/1.1 400 Bad Request\r\n\r\n');
      socket.destroy();
      return;
    }

    wss.handleUpgrade(request, socket, head, (ws) => {
      void runWithPerfContext(`WS /ws?matchId=${matchId}`, async () => {
        await handleConnection(ws, matchId, sinceNum);
        const store = getPerfStore();
        if (store) {
          logPerfSummaryIfNeeded(store, 101);
        }
      });
    });
  }

  httpServer.on('upgrade', handleUpgrade);

  return {
    wss,
    getConnectedCount: (matchId?: string) => {
      if (!matchId) return sessions.size;
      let count = 0;
      for (const s of sessions) {
        if (s.matchId === matchId) count += 1;
      }
      return count;
    },
    close: async () => {
      clearInterval(heartbeatTimer);
      unsubscribeBalls();
      httpServer.off('upgrade', handleUpgrade);
      for (const room of rooms.values()) {
        room.unsubscribeBus();
      }
      rooms.clear();
      for (const session of sessions) {
        session.ws.terminate();
      }
      sessions.clear();
      await new Promise<void>((resolve) => {
        wss.close(() => resolve());
      });
    },
  };
}
