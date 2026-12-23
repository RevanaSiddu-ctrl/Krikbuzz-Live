import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  History,
  Radio,
  RefreshCw,
  Search,
  ShieldCheck,
  Tv,
  UserCheck,
  WifiOff,
} from 'lucide-react';
import type { MatchSummaryDto, ServerWsMessage } from '@krikbuzz/shared';
import { MatchCard } from '../components/MatchCard';
import { useAuth } from '../context/AuthContext';
import { ApiClientError, apiClient } from '../lib/api';
import {
  loadCachedMatchesList,
  saveCachedMatchesList,
} from '../lib/offlineScorecardDb';
import { buildMatchWsUrl } from '../lib/ws';

const ACTIVE_PAGE_SIZE = 6;
const PREVIOUS_PAGE_SIZE = 4;
const SERVER_PAGE_LIMIT = 24;
const MAX_BACKGROUND_LIVE_SOCKETS = 8;

type MatchesLoadState =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | {
      status: 'ready';
      matches: MatchSummaryDto[];
      total: number;
      hasMore: boolean;
    };

export function MatchesPage() {
  const { user } = useAuth();
  const [state, setState] = useState<MatchesLoadState>({ status: 'loading' });
  const [refreshing, setRefreshing] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [showPreviousMatches, setShowPreviousMatches] = useState(false);
  const [visibleActiveCount, setVisibleActiveCount] = useState(ACTIVE_PAGE_SIZE);
  const [visiblePreviousCount, setVisiblePreviousCount] = useState(PREVIOUS_PAGE_SIZE);
  const [searchInput, setSearchInput] = useState('');
  const [activeSearch, setActiveSearch] = useState('');
  const [isBrowserOffline, setIsBrowserOffline] = useState(
    typeof navigator !== 'undefined' ? !navigator.onLine : false,
  );
  const [isOfflineSnapshot, setIsOfflineSnapshot] = useState(false);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);

  const fetchMatches = useCallback(
    async (isBackgroundRefresh = false, searchOverride?: string) => {
      if (isBackgroundRefresh) {
        setRefreshing(true);
      } else {
        setState({ status: 'loading' });
      }

      const queryText = (searchOverride ?? activeSearch).trim();
      try {
        const data = queryText
          ? await apiClient.getMatches({
              limit: SERVER_PAGE_LIMIT,
              offset: 0,
              search: queryText,
            })
          : await apiClient.getMatches();

        const syncedAt = new Date().toISOString();
        setIsOfflineSnapshot(false);
        setLastSyncedAt(syncedAt);
        if (!queryText) {
          void saveCachedMatchesList({
            matches: data.matches,
            total: data.total ?? data.matches.length,
            hasMore: data.hasMore ?? false,
            lastSyncedAt: syncedAt,
          });
        }
        setState({
          status: 'ready',
          matches: data.matches,
          total: data.total ?? data.matches.length,
          hasMore: data.hasMore ?? false,
        });
      } catch (err) {
        const cached = await loadCachedMatchesList();
        if (cached && (!navigator.onLine || (err instanceof ApiClientError && err.status === 0))) {
          setIsOfflineSnapshot(true);
          setLastSyncedAt(cached.lastSyncedAt);
          setState({
            status: 'ready',
            matches: cached.matches,
            total: cached.total,
            hasMore: false,
          });
        } else {
          const message =
            err instanceof ApiClientError
              ? err.message
              : 'Failed to load matches from Krikbuzz Live API.';
          setState({ status: 'error', message });
        }
      } finally {
        setRefreshing(false);
      }
    },
    [activeSearch],
  );

  useEffect(() => {
    const onOnline = () => {
      setIsBrowserOffline(false);
      void fetchMatches(true);
    };
    const onOffline = () => {
      setIsBrowserOffline(true);
    };
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, [fetchMatches]);

  const loadMoreMatches = useCallback(async () => {
    if (state.status !== 'ready' || loadingMore || !state.hasMore) return;
    setLoadingMore(true);
    try {
      const data = await apiClient.getMatches({
        limit: SERVER_PAGE_LIMIT,
        offset: state.matches.length,
        search: activeSearch.trim() || undefined,
      });
      setState((prev) => {
        if (prev.status !== 'ready') return prev;
        const seen = new Set(prev.matches.map((m) => m.id));
        const appended = data.matches.filter((m) => !seen.has(m.id));
        return {
          status: 'ready',
          matches: [...prev.matches, ...appended],
          total: data.total ?? prev.total,
          hasMore: data.hasMore ?? false,
        };
      });
    } catch {
      // Non-fatal pagination fetch failure
    } finally {
      setLoadingMore(false);
    }
  }, [activeSearch, loadingMore, state]);

  useEffect(() => {
    void fetchMatches(false);
  }, [fetchMatches]);

  // Subscribe to WebSocket updates for a bounded number of live matches
  const liveMatchKey =
    state.status === 'ready'
      ? state.matches
          .filter((m) => m.status.trim().toLowerCase() === 'live')
          .slice(0, MAX_BACKGROUND_LIVE_SOCKETS)
          .map((m) => `${m.id}:${m.lastSeq}`)
          .join('|')
      : '';

  useEffect(() => {
    if (state.status !== 'ready') return;
    const liveMatches = state.matches
      .filter((m) => m.status.trim().toLowerCase() === 'live')
      .slice(0, MAX_BACKGROUND_LIVE_SOCKETS);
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
            const refreshCall = activeSearch.trim()
              ? apiClient.getMatches({
                  limit: SERVER_PAGE_LIMIT,
                  offset: 0,
                  search: activeSearch.trim(),
                })
              : apiClient.getMatches();
            refreshCall
              .then((res) => {
                if (!disposed) {
                  setState((prev) => {
                    if (prev.status !== 'ready' || prev.matches.length <= res.matches.length) {
                      return {
                        status: 'ready',
                        matches: res.matches,
                        total: res.total ?? res.matches.length,
                        hasMore: res.hasMore ?? false,
                      };
                    }
                    // Preserve already-paginated extra matches while updating page 0 live scores
                    const refreshedById = new Map(res.matches.map((item) => [item.id, item]));
                    const merged = prev.matches.map((item) => refreshedById.get(item.id) ?? item);
                    return {
                      ...prev,
                      matches: merged,
                      total: res.total ?? prev.total,
                    };
                  });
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
    // Intentionally keyed on bounded live match IDs so sockets stay connected across live balls
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.status, activeSearch, liveMatchKey ? liveMatchKey.split('|').map((s) => s.split(':')[0]).join(',') : '']);

  const matches = state.status === 'ready' ? state.matches : [];
  const totalCount = state.status === 'ready' ? state.total : 0;
  const hasMoreFromServer = state.status === 'ready' ? state.hasMore : false;
  const activeMatches = matches.filter((m) => {
    const s = m.status.trim().toLowerCase();
    return s !== 'completed' && s !== 'finished';
  });
  const completedMatches = matches.filter((m) => {
    const s = m.status.trim().toLowerCase();
    return s === 'completed' || s === 'finished';
  });
  const visibleActiveMatches = activeMatches.slice(0, visibleActiveCount);
  const visibleCompletedMatches = completedMatches.slice(0, visiblePreviousCount);
  const liveCount = activeMatches.filter(
    (m) => m.status.trim().toLowerCase() === 'live',
  ).length;

  return (
    <main className="mx-auto max-w-6xl px-4 py-6 sm:px-6 sm:py-10">
      {/* Broadcast Hero Header */}
      <section className="broadcast-card stadium-grid relative overflow-hidden p-5 sm:p-8">
        <div className="flex flex-col gap-5 md:flex-row md:items-center md:justify-between">
          <div className="space-y-2.5">
            <div
              className={`inline-flex items-center gap-2 rounded-full border px-3 py-1 text-xs font-medium ${
                isBrowserOffline || isOfflineSnapshot
                  ? 'border-amber-500/35 bg-amber-500/10 text-amber-300'
                  : 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
              }`}
            >
              {isBrowserOffline || isOfflineSnapshot ? (
                <>
                  <WifiOff className="h-3.5 w-3.5" />
                  OFFLINE · Cached Match Snapshot
                </>
              ) : (
                <>
                  <Radio className="h-3.5 w-3.5 animate-pulse" />
                  {state.status === 'ready'
                    ? `${liveCount} Live Match${liveCount === 1 ? '' : 'es'} Broadcasting`
                    : 'Krikbuzz Live Match Centre'}
                </>
              )}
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
      {(isBrowserOffline || isOfflineSnapshot) && (
        <div
          role="status"
          className="mt-5 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-amber-500/35 bg-amber-500/10 px-4 py-3 text-xs text-amber-200"
        >
          <span className="flex items-center gap-2 font-medium">
            <WifiOff className="h-4 w-4 shrink-0" />
            OFFLINE — Viewing cached match list. Live updates resume automatically once back online.
          </span>
          {lastSyncedAt && (
            <span className="font-mono text-[11px] text-amber-300">
              Last synced: {new Date(lastSyncedAt).toLocaleString()}
            </span>
          )}
        </div>
      )}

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
              {activeSearch ? 'No matching fixtures' : 'No matches available right now'}
            </h2>
            <p className="mt-2 max-w-md text-sm text-slate-400">
              {activeSearch
                ? `No matches matched "${activeSearch}". Clear the filter to return to all matches.`
                : 'There are currently no active or scheduled matches returned by the API.'}
            </p>
            <button
              type="button"
              onClick={() => {
                if (activeSearch) {
                  setSearchInput('');
                  setActiveSearch('');
                  void fetchMatches(false, '');
                } else {
                  void fetchMatches(false);
                }
              }}
              className="mt-6 inline-flex items-center gap-2 rounded-xl border border-white/15 bg-pitch-850 px-5 py-2.5 text-sm font-medium text-white transition hover:border-emerald-400/50"
            >
              <RefreshCw className="h-4 w-4 text-emerald-400" />
              {activeSearch ? 'Clear filter' : 'Check again'}
            </button>
          </div>
        )}

        {state.status === 'ready' && state.matches.length > 0 && (
          <div className="space-y-6">
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="font-display text-lg font-bold text-white sm:text-xl">
                    Live &amp; Active Matches ({activeMatches.length})
                  </h2>
                  <p className="font-mono text-xs text-slate-400">
                    Click any match card to open the live match centre
                    {totalCount > matches.length
                      ? ` · Showing ${matches.length} of ${totalCount} matches`
                      : ''}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {(totalCount > 4 || activeSearch.length > 0) && (
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        setVisibleActiveCount(ACTIVE_PAGE_SIZE);
                        setVisiblePreviousCount(PREVIOUS_PAGE_SIZE);
                        setActiveSearch(searchInput.trim());
                        void fetchMatches(false, searchInput.trim());
                      }}
                      className="flex items-center gap-1.5"
                    >
                      <div className="relative">
                        <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                        <input
                          type="search"
                          value={searchInput}
                          onChange={(e) => setSearchInput(e.target.value)}
                          placeholder="Filter team or venue..."
                          aria-label="Filter matches"
                          className="w-44 rounded-lg border border-slate-700/80 bg-pitch-900 py-1.5 pl-8 pr-2.5 text-xs text-white placeholder-slate-500 focus:border-emerald-400 focus:outline-none sm:w-52"
                        />
                      </div>
                      <button
                        type="submit"
                        className="rounded-lg border border-slate-700/80 bg-pitch-850 px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:border-slate-600"
                      >
                        Find
                      </button>
                    </form>
                  )}

                  {completedMatches.length > 0 && (
                    <button
                      type="button"
                      aria-expanded={showPreviousMatches}
                      onClick={() => setShowPreviousMatches((prev) => !prev)}
                      className="inline-flex items-center gap-2 rounded-lg border border-slate-700/80 bg-pitch-900 px-3.5 py-2 text-xs font-semibold text-slate-200 transition hover:border-slate-600 hover:bg-pitch-850"
                    >
                      <History className="h-3.5 w-3.5 text-slate-400" />
                      {showPreviousMatches
                        ? `Hide previous matches (${completedMatches.length})`
                        : `Show previous matches (${completedMatches.length})`}
                      {showPreviousMatches ? (
                        <ChevronUp className="h-3.5 w-3.5 text-slate-400" />
                      ) : (
                        <ChevronDown className="h-3.5 w-3.5 text-slate-400" />
                      )}
                    </button>
                  )}
                </div>
              </div>

              {visibleActiveMatches.length > 0 ? (
                <>
                  <div className="grid gap-5 md:grid-cols-2">
                    {visibleActiveMatches.map((match) => (
                      <MatchCard key={match.id} match={match} />
                    ))}
                  </div>
                  {activeMatches.length > visibleActiveMatches.length && (
                    <div className="flex justify-center pt-1">
                      <button
                        type="button"
                        onClick={() =>
                          setVisibleActiveCount((prev) => prev + ACTIVE_PAGE_SIZE)
                        }
                        className="rounded-lg border border-slate-700/80 bg-pitch-900 px-4 py-2 text-xs font-semibold text-slate-200 transition hover:border-slate-600 hover:bg-pitch-850"
                      >
                        Show more live matches (
                        {activeMatches.length - visibleActiveMatches.length} more)
                      </button>
                    </div>
                  )}
                </>
              ) : (
                <div className="broadcast-card px-5 py-8 text-center text-sm text-slate-400">
                  No live matches running right now. Use &ldquo;Show previous matches&rdquo; to view completed results.
                </div>
              )}
            </div>

            {showPreviousMatches && completedMatches.length > 0 && (
              <div className="space-y-4 border-t border-slate-800/80 pt-6">
                <h3 className="font-display text-base font-semibold text-slate-200">
                  Previous Matches ({completedMatches.length})
                </h3>
                <div className="grid gap-5 md:grid-cols-2">
                  {visibleCompletedMatches.map((match) => (
                    <MatchCard key={match.id} match={match} />
                  ))}
                </div>
                {completedMatches.length > visibleCompletedMatches.length && (
                  <div className="flex justify-center pt-1">
                    <button
                      type="button"
                      onClick={() =>
                        setVisiblePreviousCount((prev) => prev + PREVIOUS_PAGE_SIZE)
                      }
                      className="rounded-lg border border-slate-700/80 bg-pitch-900 px-4 py-2 text-xs font-semibold text-slate-200 transition hover:border-slate-600 hover:bg-pitch-850"
                    >
                      Show more previous matches (
                      {completedMatches.length - visibleCompletedMatches.length} more)
                    </button>
                  </div>
                )}
              </div>
            )}

            {hasMoreFromServer && (
              <div className="flex justify-center border-t border-slate-800/80 pt-4">
                <button
                  type="button"
                  disabled={loadingMore}
                  onClick={() => void loadMoreMatches()}
                  className="inline-flex items-center gap-2 rounded-lg border border-slate-700/80 bg-pitch-900 px-4 py-2 text-xs font-semibold text-slate-200 transition hover:border-slate-600 hover:bg-pitch-850 disabled:opacity-60"
                >
                  {loadingMore ? (
                    <>
                      <RefreshCw className="h-3.5 w-3.5 animate-spin text-emerald-400" />
                      Loading older matches...
                    </>
                  ) : (
                    `Load more matches (${totalCount - matches.length} remaining on server)`
                  )}
                </button>
              </div>
            )}
          </div>
        )}
      </section>
    </main>
  );
}
