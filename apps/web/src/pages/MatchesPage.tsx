import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  Radio,
  RefreshCw,
  ShieldCheck,
  Tv,
  UserCheck,
} from 'lucide-react';
import type { MatchSummaryDto, ServerWsMessage } from '@krikbuzz/shared';
import { MatchCard } from '../components/MatchCard';
import { useAuth } from '../context/AuthContext';
import { ApiClientError, apiClient } from '../lib/api';
import { buildMatchWsUrl } from '../lib/ws';

type MatchesLoadState =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; matches: MatchSummaryDto[] };

export function MatchesPage() {
  const { user } = useAuth();
  const [state, setState] = useState<MatchesLoadState>({ status: 'loading' });
  const [refreshing, setRefreshing] = useState(false);

  const fetchMatches = useCallback(async (isBackgroundRefresh = false) => {
    if (isBackgroundRefresh) {
      setRefreshing(true);
    } else {
      setState({ status: 'loading' });
    }

    try {
      const data = await apiClient.getMatches();
      setState({ status: 'ready', matches: data.matches });
    } catch (err) {
      const message =
        err instanceof ApiClientError
          ? err.message
          : 'Failed to load matches from Krikbuzz Live API.';
      setState({ status: 'error', message });
    } finally {
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void fetchMatches(false);
  }, [fetchMatches]);

  // Subscribe to WebSocket updates for live matches so match cards update automatically
  const liveMatchKey =
    state.status === 'ready'
      ? state.matches
          .filter((m) => m.status.trim().toLowerCase() === 'live')
          .map((m) => `${m.id}:${m.lastSeq}`)
          .join('|')
      : '';

  useEffect(() => {
    if (state.status !== 'ready') return;
    const liveMatches = state.matches.filter(
      (m) => m.status.trim().toLowerCase() === 'live',
    );
    if (liveMatches.length === 0) return;

    const sockets: WebSocket[] = [];
    let disposed = false;

    for (const m of liveMatches) {
      const ws = new WebSocket(buildMatchWsUrl(m.id, m.lastSeq));
      sockets.push(ws);
      ws.onmessage = (event) => {
        if (disposed) return;
        try {
          const msg = JSON.parse(String(event.data)) as ServerWsMessage;
          if (msg.type === 'ball') {
            apiClient
              .getMatches()
              .then((res) => {
                if (!disposed) {
                  setState({ status: 'ready', matches: res.matches });
                }
              })
              .catch(() => undefined);
          }
        } catch {
          // Ignore non-JSON frames
        }
      };
    }

    return () => {
      disposed = true;
      for (const ws of sockets) {
        ws.close();
      }
    };
    // Intentionally keyed on live match IDs so sockets stay connected across live ball updates
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.status, liveMatchKey ? liveMatchKey.split('|').map((s) => s.split(':')[0]).join(',') : '']);

  const matches = state.status === 'ready' ? state.matches : [];
  const liveCount = matches.filter(
    (m) => m.status.trim().toLowerCase() === 'live',
  ).length;

  return (
    <main className="mx-auto max-w-6xl px-4 py-6 sm:px-6 sm:py-10">
      {/* Broadcast Hero Header */}
      <section className="broadcast-card stadium-grid relative overflow-hidden p-5 sm:p-8">
        <div className="flex flex-col gap-5 md:flex-row md:items-center md:justify-between">
          <div className="space-y-2.5">
            <div className="inline-flex items-center gap-2 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-3 py-1 text-xs font-medium text-emerald-300">
              <Radio className="h-3.5 w-3.5 animate-pulse" />
              {state.status === 'ready'
                ? `${liveCount} Live Match${liveCount === 1 ? '' : 'es'} Broadcasting`
                : 'Krikbuzz Live Match Centre'}
            </div>

            <h1 className="font-display text-2xl font-bold tracking-tight text-white sm:text-4xl">
              Live Cricket Match Centre
            </h1>
            <p className="max-w-2xl text-sm leading-relaxed text-slate-300 sm:text-base">
              Select any match below to open real-time ball-by-ball commentary,
              predictions, live fan chat, and grounded match insights.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={() => void fetchMatches(state.status === 'ready')}
              disabled={state.status === 'loading' || refreshing}
              className="inline-flex items-center gap-2 rounded-xl border border-white/15 bg-pitch-850 px-4 py-2.5 text-sm font-medium text-slate-100 transition hover:border-emerald-400/40 hover:bg-pitch-800 disabled:opacity-60"
            >
              <RefreshCw
                className={`h-4 w-4 text-emerald-400 ${
                  state.status === 'loading' || refreshing ? 'animate-spin' : ''
                }`}
              />
              Refresh Feed
            </button>

            {user?.role === 'admin' && (
              <Link
                to="/admin"
                className="inline-flex items-center gap-2 rounded-xl border border-amber-500/35 bg-amber-500/15 px-4 py-2.5 text-sm font-semibold text-amber-200 transition hover:bg-amber-500/25"
              >
                <ShieldCheck className="h-4 w-4 text-amber-400" />
                Admin Console
              </Link>
            )}

            {user && (
              <Link
                to="/account"
                className="inline-flex items-center gap-2 rounded-xl border border-white/15 bg-pitch-950 px-4 py-2.5 text-sm font-medium text-slate-200 transition hover:border-white/30"
              >
                <UserCheck className="h-4 w-4 text-emerald-400" />
                Account
              </Link>
            )}
          </div>
        </div>
      </section>

      {/* Match Feed Section */}
      <section className="mt-7" aria-label="Available matches">
        {state.status === 'loading' && (
          <div className="space-y-4" role="status" aria-label="Loading matches">
            <p className="text-sm font-medium text-slate-400">
              Fetching live matches from backend...
            </p>
            <div className="grid gap-5 md:grid-cols-2">
              {[0, 1].map((idx) => (
                <div
                  key={idx}
                  className="h-56 animate-pulse rounded-2xl border border-white/10 bg-pitch-900/70 p-5"
                >
                  <div className="h-4 w-1/3 rounded bg-white/10" />
                  <div className="mt-6 space-y-4">
                    <div className="h-8 rounded bg-white/10" />
                    <div className="h-8 rounded bg-white/10" />
                  </div>
                  <div className="mt-6 h-8 rounded bg-white/5" />
                </div>
              ))}
            </div>
          </div>
        )}

        {state.status === 'error' && (
          <div
            role="alert"
            className="broadcast-card flex flex-col items-center justify-center px-6 py-12 text-center"
          >
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-red-500/15 text-red-400 ring-1 ring-red-500/30">
              <AlertTriangle className="h-6 w-6" />
            </div>
            <h2 className="mt-4 font-display text-xl font-bold text-white">
              Unable to load matches
            </h2>
            <p className="mt-2 max-w-md text-sm text-red-200">{state.message}</p>
            <button
              type="button"
              onClick={() => void fetchMatches(false)}
              className="mt-6 inline-flex items-center gap-2 rounded-xl bg-emerald-500 px-5 py-2.5 text-sm font-semibold text-pitch-950 shadow-emeraldGlow transition hover:bg-emerald-400"
            >
              <RefreshCw className="h-4 w-4" />
              Retry
            </button>
          </div>
        )}

        {state.status === 'ready' && state.matches.length === 0 && (
          <div className="broadcast-card flex flex-col items-center justify-center px-6 py-14 text-center">
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-white/5 text-slate-400 ring-1 ring-white/10">
              <Tv className="h-6 w-6" />
            </div>
            <h2 className="mt-4 font-display text-xl font-bold text-white">
              No matches available right now
            </h2>
            <p className="mt-2 max-w-md text-sm text-slate-400">
              There are currently no active or scheduled matches returned by the API.
            </p>
            <button
              type="button"
              onClick={() => void fetchMatches(false)}
              className="mt-6 inline-flex items-center gap-2 rounded-xl border border-white/15 bg-pitch-850 px-5 py-2.5 text-sm font-medium text-white transition hover:border-emerald-400/50"
            >
              <RefreshCw className="h-4 w-4 text-emerald-400" />
              Check again
            </button>
          </div>
        )}

        {state.status === 'ready' && state.matches.length > 0 && (
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-lg font-bold text-white sm:text-xl">
                All Matches ({state.matches.length})
              </h2>
              <span className="font-mono text-xs text-slate-400">
                Click any match card to open live stream
              </span>
            </div>
            <div className="grid gap-5 md:grid-cols-2">
              {state.matches.map((match) => (
                <MatchCard key={match.id} match={match} />
              ))}
            </div>
          </div>
        )}
      </section>
    </main>
  );
}
