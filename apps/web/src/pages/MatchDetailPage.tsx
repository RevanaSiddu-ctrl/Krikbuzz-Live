import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  MapPin,
  Radio,
  RefreshCw,
  Trophy,
  Wifi,
  WifiOff,
} from 'lucide-react';
import type {
  BallEventDto,
  MatchDetailDto,
  ServerWsMessage,
} from '@krikbuzz/shared';
import { ApiClientError, apiClient } from '../lib/api';
import { buildMatchWsUrl, mergeBallEvents } from '../lib/ws';

type PageState =
  | { status: 'loading' }
  | { status: 'not_found'; message: string }
  | { status: 'error'; message: string }
  | { status: 'ready'; match: MatchDetailDto };

type WsConnectionStatus = 'connecting' | 'connected' | 'disconnected';

function getBallBadgeStyle(ball: BallEventDto): string {
  if (ball.isWicket) {
    return 'bg-red-500/20 text-red-300 ring-1 ring-red-500/50';
  }
  if (ball.runsOffBat === 6) {
    return 'bg-amber-500/20 text-amber-300 ring-1 ring-amber-500/50';
  }
  if (ball.runsOffBat === 4) {
    return 'bg-emerald-500/20 text-emerald-300 ring-1 ring-emerald-500/50';
  }
  if (ball.extraType !== 'none') {
    return 'bg-sky-500/15 text-sky-300 ring-1 ring-sky-500/35';
  }
  return 'bg-white/10 text-slate-200 ring-1 ring-white/15';
}

function getBallBadgeText(ball: BallEventDto): string {
  if (ball.isWicket) return 'W';
  if (ball.extraType === 'wide') return `${ball.extras}wd`;
  if (ball.extraType === 'no_ball') return `${ball.totalRuns}nb`;
  if (ball.extraType === 'bye') return `${ball.extras}b`;
  if (ball.extraType === 'leg_bye') return `${ball.extras}lb`;
  return String(ball.runsOffBat);
}

export function MatchDetailPage() {
  const { matchId } = useParams<{ matchId: string }>();
  const resolvedMatchId = matchId?.trim() ?? '';

  const [pageState, setPageState] = useState<PageState>({ status: 'loading' });
  const [balls, setBalls] = useState<BallEventDto[]>([]);
  const [wsStatus, setWsStatus] = useState<WsConnectionStatus>('connecting');
  const [reconnectTrigger, setReconnectTrigger] = useState(0);

  const lastSeqRef = useRef<number>(0);
  const wsRef = useRef<WebSocket | null>(null);
  const reconnectTimerRef = useRef<number | null>(null);
  const refreshInFlightRef = useRef<boolean>(false);
  const refreshQueuedRef = useRef<boolean>(false);

  const refreshMatchScorecard = useCallback(async (id: string) => {
    if (refreshInFlightRef.current) {
      refreshQueuedRef.current = true;
      return;
    }
    refreshInFlightRef.current = true;
    try {
      const res = await apiClient.getMatch(id);
      setPageState((prev) =>
        prev.status === 'ready' ? { status: 'ready', match: res.match } : prev,
      );
    } catch {
      // Non-fatal background scorecard sync
    } finally {
      refreshInFlightRef.current = false;
      if (refreshQueuedRef.current) {
        refreshQueuedRef.current = false;
        void refreshMatchScorecard(id);
      }
    }
  }, []);

  const loadInitialMatch = useCallback(async () => {
    if (!resolvedMatchId) {
      setPageState({ status: 'not_found', message: 'Match ID is missing.' });
      return;
    }

    setPageState({ status: 'loading' });
    setBalls([]);
    lastSeqRef.current = 0;

    try {
      const [matchRes, ballsRes] = await Promise.all([
        apiClient.getMatch(resolvedMatchId),
        apiClient.getMatchBalls(resolvedMatchId, 0),
      ]);

      const merged = mergeBallEvents([], ballsRes.balls);
      const maxSeq =
        merged.length > 0
          ? merged[merged.length - 1]!.seq
          : matchRes.match.lastSeq;
      lastSeqRef.current = maxSeq;

      setBalls(merged);
      setPageState({ status: 'ready', match: matchRes.match });
    } catch (err) {
      if (err instanceof ApiClientError && err.status === 404) {
        setPageState({ status: 'not_found', message: err.message });
      } else {
        setPageState({
          status: 'error',
          message:
            err instanceof ApiClientError
              ? err.message
              : 'Unable to load match details.',
        });
      }
    }
  }, [resolvedMatchId]);

  useEffect(() => {
    void loadInitialMatch();
  }, [loadInitialMatch]);

  const readyMatchId = pageState.status === 'ready' ? pageState.match.id : '';

  // WebSocket lifecycle (connects after match loads; reconnects using lastSeqRef)
  useEffect(() => {
    if (!readyMatchId) {
      return;
    }

    const activeMatchId = readyMatchId;
    let disposed = false;
    let reconnectAttempt = 0;

    const connect = () => {
      if (disposed) return;

      setWsStatus('connecting');
      const wsUrl = buildMatchWsUrl(activeMatchId, lastSeqRef.current);
      const socket = new WebSocket(wsUrl);
      wsRef.current = socket;

      socket.onopen = () => {
        if (disposed) {
          socket.close();
          return;
        }
        reconnectAttempt = 0;
        setWsStatus('connected');
      };

      socket.onmessage = (event) => {
        if (disposed) return;
        try {
          const payload = JSON.parse(String(event.data)) as ServerWsMessage;

          if (payload.type === 'ball') {
            if (payload.ball.seq > lastSeqRef.current) {
              lastSeqRef.current = payload.ball.seq;
            }
            setBalls((prev) => mergeBallEvents(prev, [payload.ball]));
            void refreshMatchScorecard(activeMatchId);
          } else if (payload.type === 'commentary') {
            setBalls((prev) =>
              prev.map((b) =>
                b.id === payload.ballId || b.seq === payload.seq
                  ? { ...b, commentary: payload.commentary }
                  : b,
              ),
            );
          }
        } catch {
          // Ignore malformed WS frame
        }
      };

      socket.onerror = () => {
        if (!disposed) {
          setWsStatus('disconnected');
        }
      };

      socket.onclose = () => {
        if (wsRef.current === socket) {
          wsRef.current = null;
        }
        if (disposed) return;

        setWsStatus('disconnected');
        const delayMs = Math.min(1000 * 2 ** reconnectAttempt, 8000);
        reconnectAttempt += 1;
        reconnectTimerRef.current = window.setTimeout(() => {
          connect();
        }, delayMs);
      };
    };

    connect();

    return () => {
      disposed = true;
      if (reconnectTimerRef.current !== null) {
        window.clearTimeout(reconnectTimerRef.current);
        reconnectTimerRef.current = null;
      }
      if (wsRef.current) {
        wsRef.current.close();
        wsRef.current = null;
      }
    };
  }, [readyMatchId, reconnectTrigger, refreshMatchScorecard]);

  function handleManualReconnect() {
    if (reconnectTimerRef.current !== null) {
      window.clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }
    if (wsRef.current) {
      wsRef.current.close();
      wsRef.current = null;
    }
    setReconnectTrigger((n) => n + 1);
  }

  if (pageState.status === 'loading') {
    return (
      <main className="mx-auto max-w-5xl px-4 py-8 sm:px-6">
        <div
          className="broadcast-card flex items-center justify-center gap-3 p-12 text-sm text-slate-300"
          role="status"
        >
          <RefreshCw className="h-5 w-5 animate-spin text-emerald-400" />
          Loading match centre and ball history...
        </div>
      </main>
    );
  }

  if (pageState.status === 'not_found') {
    return (
      <main className="mx-auto max-w-3xl px-4 py-10 sm:px-6">
        <div className="broadcast-card px-6 py-12 text-center">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-amber-500/15 text-amber-300 ring-1 ring-amber-500/35">
            <AlertTriangle className="h-6 w-6" />
          </div>
          <h1 className="mt-4 font-display text-2xl font-bold text-white">
            Match not found
          </h1>
          <p className="mt-2 text-sm text-slate-300">{pageState.message}</p>
          <Link
            to="/matches"
            className="mt-6 inline-flex items-center gap-2 rounded-xl bg-emerald-500 px-5 py-2.5 text-sm font-semibold text-pitch-950 transition hover:bg-emerald-400"
          >
            <ArrowLeft className="h-4 w-4" />
            Back to Matches
          </Link>
        </div>
      </main>
    );
  }

  if (pageState.status === 'error') {
    return (
      <main className="mx-auto max-w-3xl px-4 py-10 sm:px-6">
        <div role="alert" className="broadcast-card px-6 py-12 text-center">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-red-500/15 text-red-400 ring-1 ring-red-500/35">
            <AlertTriangle className="h-6 w-6" />
          </div>
          <h1 className="mt-4 font-display text-2xl font-bold text-white">
            Failed to load match
          </h1>
          <p className="mt-2 text-sm text-red-200">{pageState.message}</p>
          <div className="mt-6 flex flex-wrap justify-center gap-3">
            <button
              type="button"
              onClick={() => void loadInitialMatch()}
              className="inline-flex items-center gap-2 rounded-xl bg-emerald-500 px-5 py-2.5 text-sm font-semibold text-pitch-950 transition hover:bg-emerald-400"
            >
              <RefreshCw className="h-4 w-4" />
              Retry
            </button>
            <Link
              to="/matches"
              className="inline-flex items-center gap-2 rounded-xl border border-white/15 bg-pitch-850 px-5 py-2.5 text-sm font-medium text-white"
            >
              <ArrowLeft className="h-4 w-4" />
              All Matches
            </Link>
          </div>
        </div>
      </main>
    );
  }

  const { match } = pageState;
  const activeInnings =
    match.innings.find((inn) => inn.inningsNumber === match.currentInningsNumber) ??
    match.innings[match.innings.length - 1];
  const isLive = match.status.trim().toLowerCase() === 'live';
  const currentCycleBalls = balls.filter((b) => b.cycle === match.currentCycle);
  const orderedBallsNewestFirst = [...currentCycleBalls].reverse();

  return (
    <main className="mx-auto max-w-5xl px-4 py-6 sm:px-6 sm:py-8">
      {/* Top Breadcrumb + WebSocket Connection Badge */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Link
          to="/matches"
          className="inline-flex items-center gap-2 rounded-xl border border-white/10 bg-pitch-900 px-3.5 py-2 text-xs font-medium text-slate-300 transition hover:border-white/25 hover:text-white"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          All Matches
        </Link>

        <div className="flex items-center gap-2">
          <div
            data-testid="ws-status-badge"
            className={`inline-flex items-center gap-2 rounded-full border px-3 py-1.5 font-mono text-xs font-semibold ${
              wsStatus === 'connected'
                ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-300'
                : wsStatus === 'connecting'
                  ? 'border-amber-500/35 bg-amber-500/10 text-amber-300'
                  : 'border-red-500/35 bg-red-500/10 text-red-300'
            }`}
          >
            {wsStatus === 'connected' ? (
              <Wifi className="h-3.5 w-3.5" />
            ) : wsStatus === 'connecting' ? (
              <RefreshCw className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <WifiOff className="h-3.5 w-3.5" />
            )}
            <span>
              WS:{' '}
              {wsStatus === 'connected'
                ? 'LIVE'
                : wsStatus === 'connecting'
                  ? 'CONNECTING'
                  : 'DISCONNECTED'}
            </span>
          </div>

          {wsStatus === 'disconnected' && (
            <button
              type="button"
              onClick={handleManualReconnect}
              className="rounded-full bg-emerald-500 px-3 py-1.5 text-xs font-semibold text-pitch-950 transition hover:bg-emerald-400"
            >
              Reconnect
            </button>
          )}
        </div>
      </div>

      {/* Main Broadcast Scoreboard */}
      <section className="broadcast-card stadium-grid mt-5 p-5 sm:p-7">
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-white/10 pb-4">
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded bg-white/10 px-2 py-0.5 font-mono text-[11px] font-semibold uppercase text-slate-200">
                {match.format}
              </span>
              <span className="font-mono text-xs text-slate-400">
                ID: {match.id}
              </span>
            </div>
            <h1 className="font-display text-xl font-bold text-white sm:text-3xl">
              {match.title}
            </h1>
            <p className="flex items-center gap-1.5 text-xs text-slate-400">
              <MapPin className="h-3.5 w-3.5 shrink-0" />
              {match.venue}
            </p>
          </div>

          <span
            className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 font-mono text-xs font-semibold uppercase ${
              isLive
                ? 'bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-500/40'
                : 'bg-white/10 text-slate-200 ring-1 ring-white/15'
            }`}
          >
            {isLive && <Radio className="h-3.5 w-3.5 animate-pulse" />}
            {match.status.toUpperCase()}
          </span>
        </div>

        {activeInnings && (
          <div className="mt-5 grid gap-4 md:grid-cols-12 md:items-center">
            <div className="space-y-1.5 md:col-span-7">
              <p className="font-mono text-xs uppercase tracking-wider text-emerald-400">
                Innings {activeInnings.inningsNumber} · {activeInnings.battingTeam}{' '}
                vs {activeInnings.bowlingTeam}
              </p>
              <div className="flex flex-wrap items-baseline gap-3">
                <span
                  data-testid="live-score"
                  className="font-display text-4xl font-bold tracking-tight text-white sm:text-5xl"
                >
                  {activeInnings.totalRuns}/{activeInnings.wickets}
                </span>
                <span className="font-mono text-lg text-slate-300">
                  ({activeInnings.overs} / {match.oversLimit} ov)
                </span>
              </div>
              {match.resultText && (
                <p className="inline-flex items-center gap-2 pt-1 text-sm font-semibold text-amber-300">
                  <Trophy className="h-4 w-4" />
                  {match.resultText}
                </p>
              )}
            </div>

            <div className="grid grid-cols-3 gap-2.5 md:col-span-5">
              <div className="rounded-xl border border-white/10 bg-pitch-950/80 p-3">
                <p className="text-[11px] uppercase text-slate-400">Run Rate</p>
                <p className="mt-1 font-mono text-lg font-bold text-white">
                  {activeInnings.runRate.toFixed(2)}
                </p>
              </div>
              <div className="rounded-xl border border-white/10 bg-pitch-950/80 p-3">
                <p className="text-[11px] uppercase text-slate-400">Extras</p>
                <p className="mt-1 font-mono text-lg font-bold text-white">
                  {activeInnings.extras.total}
                </p>
              </div>
              <div className="rounded-xl border border-white/10 bg-pitch-950/80 p-3">
                <p className="text-[11px] uppercase text-slate-400">
                  {activeInnings.targetRuns !== null ? 'Target' : 'Cycle'}
                </p>
                <p className="mt-1 font-mono text-lg font-bold text-white">
                  {activeInnings.targetRuns !== null
                    ? activeInnings.targetRuns
                    : `#${match.currentCycle}`}
                </p>
              </div>
            </div>
          </div>
        )}
      </section>

      {/* Batting & Bowling Summary */}
      {activeInnings &&
        (activeInnings.battingCard.length > 0 ||
          activeInnings.bowlingCard.length > 0) && (
          <section className="mt-6 grid gap-5 lg:grid-cols-2">
            <div className="broadcast-card overflow-hidden p-5">
              <h2 className="font-display text-base font-bold text-white">
                Batting — {activeInnings.battingTeam}
              </h2>
              <div className="mt-3 overflow-x-auto">
                <table className="w-full min-w-[320px] text-left text-xs">
                  <thead>
                    <tr className="border-b border-white/10 font-mono text-slate-400">
                      <th className="pb-2 font-medium">Batter</th>
                      <th className="pb-2 text-right font-medium">R</th>
                      <th className="pb-2 text-right font-medium">B</th>
                      <th className="pb-2 text-right font-medium">4s</th>
                      <th className="pb-2 text-right font-medium">6s</th>
                      <th className="pb-2 text-right font-medium">SR</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/5">
                    {activeInnings.battingCard.map((batter) => (
                      <tr key={batter.name} className="text-slate-200">
                        <td className="py-2 pr-2">
                          <p className="font-medium text-white">{batter.name}</p>
                          <p className="text-[11px] text-slate-400">
                            {batter.isOut ? batter.dismissal : 'not out'}
                          </p>
                        </td>
                        <td className="py-2 text-right font-mono font-bold text-white">
                          {batter.runs}
                        </td>
                        <td className="py-2 text-right font-mono text-slate-300">
                          {batter.balls}
                        </td>
                        <td className="py-2 text-right font-mono text-slate-400">
                          {batter.fours}
                        </td>
                        <td className="py-2 text-right font-mono text-slate-400">
                          {batter.sixes}
                        </td>
                        <td className="py-2 text-right font-mono text-slate-300">
                          {batter.strikeRate.toFixed(1)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="broadcast-card overflow-hidden p-5">
              <h2 className="font-display text-base font-bold text-white">
                Bowling — {activeInnings.bowlingTeam}
              </h2>
              <div className="mt-3 overflow-x-auto">
                <table className="w-full min-w-[300px] text-left text-xs">
                  <thead>
                    <tr className="border-b border-white/10 font-mono text-slate-400">
                      <th className="pb-2 font-medium">Bowler</th>
                      <th className="pb-2 text-right font-medium">O</th>
                      <th className="pb-2 text-right font-medium">R</th>
                      <th className="pb-2 text-right font-medium">W</th>
                      <th className="pb-2 text-right font-medium">ECON</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/5">
                    {activeInnings.bowlingCard.map((bowler) => (
                      <tr key={bowler.name} className="text-slate-200">
                        <td className="py-2 pr-2 font-medium text-white">
                          {bowler.name}
                        </td>
                        <td className="py-2 text-right font-mono text-slate-300">
                          {bowler.overs}
                        </td>
                        <td className="py-2 text-right font-mono text-slate-300">
                          {bowler.runsConceded}
                        </td>
                        <td className="py-2 text-right font-mono font-bold text-emerald-300">
                          {bowler.wickets}
                        </td>
                        <td className="py-2 text-right font-mono text-slate-300">
                          {bowler.economy.toFixed(2)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </section>
        )}

      {/* Live Ball-by-Ball Feed */}
      <section className="broadcast-card mt-6 p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 pb-3.5">
          <div className="flex items-center gap-2">
            <Activity className="h-4 w-4 text-emerald-400" />
            <h2 className="font-display text-lg font-bold text-white">
              Ball-by-Ball Feed
            </h2>
          </div>
          <span className="font-mono text-xs text-slate-400">
            {currentCycleBalls.length} deliver{currentCycleBalls.length === 1 ? 'y' : 'ies'} loaded
          </span>
        </div>

        {orderedBallsNewestFirst.length === 0 ? (
          <div className="py-10 text-center text-sm text-slate-400">
            Waiting for the first delivery on the live stream...
          </div>
        ) : (
          <ul className="mt-4 space-y-3" data-testid="ball-feed-list">
            {orderedBallsNewestFirst.map((ball) => (
              <li
                key={ball.seq}
                className="flex items-start gap-3 rounded-xl border border-white/10 bg-pitch-950/80 p-3.5 transition"
              >
                <div className="flex shrink-0 flex-col items-center gap-1">
                  <span
                    className={`flex h-9 w-9 items-center justify-center rounded-xl font-mono text-xs font-bold ${getBallBadgeStyle(
                      ball,
                    )}`}
                  >
                    {getBallBadgeText(ball)}
                  </span>
                  <span className="font-mono text-[10px] text-slate-500">
                    #{ball.seq}
                  </span>
                </div>

                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-mono text-xs font-semibold text-emerald-300">
                      Ov {ball.overDisplay} · Inn {ball.inningsNumber}
                    </span>
                    <span className="text-xs text-slate-400">
                      {ball.bowler} to {ball.batter}
                    </span>
                  </div>
                  <p className="text-sm leading-relaxed text-slate-200">
                    {ball.commentary ??
                      `${ball.bowler} to ${ball.batter}, ${ball.totalRuns} run${ball.totalRuns === 1 ? '' : 's'}.`}
                  </p>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </main>
  );
}
