import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowRight,
  MapPin,
  Radio,
  RefreshCw,
  Search,
  ShieldCheck,
  Trophy,
  Tv,
  WifiOff,
} from 'lucide-react';
import type {
  BallEventDto,
  MatchSummaryDto,
  ServerWsMessage,
} from '@krikbuzz/shared';
import { MatchCard } from '../components/MatchCard';
import { TeamFlag } from '../components/TeamFlag';
import { getBallBadgeStyle, getBallBadgeText } from '../components/match/matchHelpers';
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

function mergeHeroBalls(
  existing: BallEventDto[],
  incoming: BallEventDto[],
): BallEventDto[] {
  const bySeq = new Map<number, BallEventDto>();
  for (const b of existing) bySeq.set(b.seq, b);
  for (const b of incoming) bySeq.set(b.seq, b);
  return Array.from(bySeq.values()).sort((a, b) => a.seq - b.seq);
}

function formatBallHeadline(ball: BallEventDto): string {
  if (ball.isWicket) {
    return `WICKET! ${ball.dismissedBatter ?? ball.batter} out`;
  }
  if (ball.runsOffBat === 6) return 'SIX! Over the ropes';
  if (ball.runsOffBat === 4) return 'FOUR! Crisp boundary';
  if (ball.extraType === 'wide') return `Wide (+${ball.totalRuns})`;
  if (ball.extraType === 'no_ball') return `No ball (+${ball.totalRuns})`;
  if (ball.totalRuns === 0) return 'Dot ball';
  return `${ball.totalRuns} run${ball.totalRuns === 1 ? '' : 's'} to ${ball.batter}`;
}

export function MatchesPage() {
  const { user } = useAuth();
  const [state, setState] = useState<MatchesLoadState>({ status: 'loading' });
  const [refreshing, setRefreshing] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [visibleActiveCount, setVisibleActiveCount] = useState(ACTIVE_PAGE_SIZE);
  const [visiblePreviousCount, setVisiblePreviousCount] = useState(PREVIOUS_PAGE_SIZE);
  const [searchInput, setSearchInput] = useState('');
  const [activeSearch, setActiveSearch] = useState('');
  const [featuredBalls, setFeaturedBalls] = useState<BallEventDto[]>([]);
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
        if (
          cached &&
          (!navigator.onLine || (err instanceof ApiClientError && err.status === 0))
        ) {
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
  const featuredMatch = activeMatches[0] ?? matches[0] ?? null;
  const featuredMatchId = featuredMatch?.id ?? null;
  const featuredMatchCycle = featuredMatch?.currentCycle ?? null;

  // Fetch latest balls for the featured match mini commentary widget
  useEffect(() => {
    if (!featuredMatchId || isBrowserOffline) return;
    let cancelled = false;
    apiClient
      .getMatchBalls(featuredMatchId, 0)
      .then((res) => {
        if (cancelled) return;
        const current =
          featuredMatchCycle !== null
            ? res.balls.filter((b) => b.cycle === featuredMatchCycle)
            : res.balls;
        setFeaturedBalls(current.slice(-24));
      })
      .catch(() => {
        if (!cancelled) setFeaturedBalls([]);
      });
    return () => {
      cancelled = true;
    };
  }, [featuredMatchId, featuredMatchCycle, isBrowserOffline]);

  // Subscribe to WebSocket updates for a bounded number of live matches
  const liveMatchKey =
    state.status === 'ready'
      ? state.matches
          .filter((m) => m.status.trim().toLowerCase() === 'live')
          .slice(0, MAX_BACKGROUND_LIVE_SOCKETS)
          .map((m) => `${m.id}:${m.lastSeq}`)
          .join('|')
      : '';
  const liveMatchIdsKey = liveMatchKey
    ? liveMatchKey
        .split('|')
        .map((s) => s.split(':')[0])
        .join(',')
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
            if (m.id === featuredMatchId) {
              setFeaturedBalls((prev) => {
                const sameCycle = prev.filter((b) => b.cycle === msg.ball.cycle);
                return mergeHeroBalls(sameCycle, [msg.ball]).slice(-24);
              });
            }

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
                    if (
                      prev.status !== 'ready' ||
                      prev.matches.length <= res.matches.length
                    ) {
                      return {
                        status: 'ready',
                        matches: res.matches,
                        total: res.total ?? res.matches.length,
                        hasMore: res.hasMore ?? false,
                      };
                    }
                    const refreshedById = new Map(
                      res.matches.map((item) => [item.id, item]),
                    );
                    const merged = prev.matches.map(
                      (item) => refreshedById.get(item.id) ?? item,
                    );
                    return {
                      status: 'ready',
                      matches: merged,
                      total: res.total ?? prev.total,
                      hasMore: prev.hasMore,
                    };
                  });
                }
              })
              .catch(() => undefined);
          } else if (msg.type === 'commentary' && m.id === featuredMatchId) {
            setFeaturedBalls((prev) =>
              prev.map((b) =>
                b.id === msg.ballId || b.seq === msg.seq
                  ? { ...b, commentary: msg.commentary }
                  : b,
              ),
            );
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
  }, [state.status, activeSearch, featuredMatchId, liveMatchIdsKey]);

  const featuredInnings = featuredMatch
    ? (featuredMatch.innings.find(
        (inn) => inn.inningsNumber === featuredMatch.currentInningsNumber,
      ) ?? featuredMatch.innings[featuredMatch.innings.length - 1])
    : undefined;

  const featuredTeamAInn = featuredMatch
    ? featuredMatch.innings.find(
        (inn) => inn.battingTeam.toLowerCase() === featuredMatch.teamA.toLowerCase(),
      )
    : undefined;
  const featuredTeamBInn = featuredMatch
    ? featuredMatch.innings.find(
        (inn) => inn.battingTeam.toLowerCase() === featuredMatch.teamB.toLowerCase(),
      )
    : undefined;

  const featuredLastSix = featuredBalls.slice(-6);
  const featuredRecentFeed = [...featuredBalls].reverse().slice(0, 4);
  const todayLabel = new Date()
    .toLocaleDateString('en-IN', {
      weekday: 'long',
      day: '2-digit',
      month: 'short',
    })
    .toUpperCase();

  return (
    <main className="mx-auto max-w-7xl px-4 py-6 sm:px-6 sm:py-8">
      {/* Editorial Header Strip */}
      <section className="flex flex-col gap-4 border-b border-[#1A211B] pb-5 md:flex-row md:items-end md:justify-between">
        <div className="space-y-1.5">
          <div className="flex items-center gap-2 font-mono text-[11px] uppercase tracking-[0.18em] text-[#A3E635]">
            <span className="inline-block h-[1px] w-4 bg-[#A3E635]" />
            The Cricket Desk
          </div>
          <h1 className="font-display text-3xl font-bold tracking-tight text-white sm:text-4xl">
            Live Match Centre
          </h1>
          <p className="text-xs text-zinc-400 sm:text-sm">
            Live scores, ball-by-ball coverage, and the day&apos;s fixtures.
          </p>
        </div>

        <div className="flex flex-col items-start gap-2.5 md:items-end">
          <div className="flex flex-wrap items-center gap-2">
            {isBrowserOffline || isOfflineSnapshot ? (
              <span className="inline-flex items-center gap-1.5 font-mono text-[11px] font-semibold uppercase tracking-wider text-amber-300">
                <WifiOff className="h-3.5 w-3.5" />
                Offline · Cached Snapshot
              </span>
            ) : (
              <span className="inline-flex items-center gap-2 font-mono text-[11px] font-semibold uppercase tracking-wider text-zinc-200">
                <span className="h-2 w-2 animate-pulse rounded-full bg-red-400" />
                {state.status === 'ready'
                  ? `${liveCount} Match${liveCount === 1 ? '' : 'es'} Live`
                  : 'Krikbuzz Live'}
              </span>
            )}
            <span className="font-mono text-[11px] uppercase tracking-wider text-zinc-500">
              · {todayLabel}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void fetchMatches(state.status === 'ready')}
              disabled={state.status === 'loading' || refreshing}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[#242F25] bg-[#111612] px-3 py-1.5 text-xs font-medium text-zinc-200 transition hover:border-[#A3E635]/50 hover:text-white disabled:opacity-60"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 text-[#A3E635] ${
                  state.status === 'loading' || refreshing ? 'animate-spin' : ''
                }`}
              />
              Refresh Feed
            </button>

            {user?.role === 'admin' && (
              <Link
                to="/admin"
                className="inline-flex items-center gap-1.5 rounded-xl border border-amber-500/35 bg-amber-500/10 px-3 py-1.5 text-xs font-semibold text-amber-300 transition hover:bg-amber-500/20"
              >
                <ShieldCheck className="h-3.5 w-3.5 text-amber-400" />
                Admin Console
              </Link>
            )}
          </div>
        </div>
      </section>

      {/* Offline Banner */}
      {(isBrowserOffline || isOfflineSnapshot) && (
        <div
          role="status"
          className="mt-5 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/35 bg-amber-500/10 px-4 py-3 text-xs text-amber-200"
        >
          <span className="flex items-center gap-2 font-medium">
            <WifiOff className="h-4 w-4 shrink-0 text-amber-400" />
            OFFLINE — Viewing cached match list. Live updates resume automatically once back online.
          </span>
          {lastSyncedAt && (
            <span className="font-mono text-[11px] text-amber-300">
              Last synced: {new Date(lastSyncedAt).toLocaleString()}
            </span>
          )}
        </div>
      )}

      {/* Loading State */}
      {state.status === 'loading' && (
        <div className="mt-6 space-y-6" role="status" aria-label="Loading matches">
          <p className="text-sm font-medium text-zinc-400">
            Fetching live matches from backend...
          </p>
          <div className="h-72 animate-pulse rounded-2xl border border-[#1E2720] bg-[#111612]" />
          <div className="grid gap-6 lg:grid-cols-12">
            <div className="h-64 animate-pulse rounded-2xl border border-[#1E2720] bg-[#111612] lg:col-span-7" />
            <div className="h-64 animate-pulse rounded-2xl border border-[#1E2720] bg-[#111612] lg:col-span-5" />
          </div>
        </div>
      )}

      {/* Error State */}
      {state.status === 'error' && (
        <section
          role="alert"
          className="mt-6 rounded-2xl border border-red-500/35 bg-red-500/5 px-6 py-12 text-center"
        >
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl border border-red-500/35 bg-red-500/10 text-red-400">
            <AlertTriangle className="h-6 w-6" />
          </div>
          <h2 className="mt-4 font-display text-xl font-bold text-white">
            Unable to load matches
          </h2>
          <p className="mt-2 text-sm text-red-300">{state.message}</p>
          <button
            type="button"
            onClick={() => void fetchMatches(false)}
            className="mt-6 inline-flex items-center gap-2 rounded-xl bg-[#A3E635] px-5 py-2.5 text-sm font-bold text-[#0B0E0C] transition hover:bg-[#B4F04E]"
          >
            <RefreshCw className="h-4 w-4" />
            Retry
          </button>
        </section>
      )}

      {/* Empty State */}
      {state.status === 'ready' && state.matches.length === 0 && (
        <section className="broadcast-card mt-6 flex flex-col items-center justify-center px-6 py-14 text-center">
          <div className="flex h-12 w-12 items-center justify-center rounded-2xl border border-[#263529] bg-[#151E16] text-[#A3E635]">
            <Tv className="h-6 w-6" />
          </div>
          <h2 className="mt-4 font-display text-xl font-bold text-white">
            {activeSearch ? 'No matching fixtures' : 'No matches available right now'}
          </h2>
          <p className="mt-2 max-w-md text-sm text-zinc-400">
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
            className="mt-6 inline-flex items-center gap-2 rounded-xl border border-[#263327] bg-[#141A15] px-5 py-2.5 text-sm font-semibold text-zinc-200 transition hover:border-[#A3E635]/50 hover:text-white"
          >
            <RefreshCw className="h-4 w-4 text-[#A3E635]" />
            {activeSearch ? 'Clear filter' : 'Check again'}
          </button>
        </section>
      )}

      {/* Editorial Hero + Lower Schedule & Ball-by-Ball Split */}
      {state.status === 'ready' && state.matches.length > 0 && (
        <div className="mt-6 space-y-8">
          {/* Featured Match Split Hero */}
          {featuredMatch && (
            <section
              aria-label="Featured live match"
              className="grid overflow-hidden rounded-2xl border border-[#243A26] bg-[#0E1610] shadow-2xl lg:grid-cols-12"
            >
              {/* Left Scoreboard Panel */}
              <div className="flex flex-col justify-between bg-gradient-to-br from-[#132615] via-[#0F1B10] to-[#0B110C] p-5 sm:p-7 lg:col-span-7">
                <div>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2.5">
                      <span className="inline-flex items-center gap-1.5 rounded-full border border-red-500/35 bg-red-500/15 px-2.5 py-0.5 font-mono text-[10px] font-bold uppercase tracking-wider text-red-400">
                        {featuredMatch.status.toLowerCase() === 'live' && (
                          <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-red-400" />
                        )}
                        {featuredMatch.status.toUpperCase()}
                      </span>
                      <span className="font-mono text-[11px] uppercase tracking-wider text-zinc-400">
                        {featuredMatch.format} · {featuredMatch.id}
                      </span>
                    </div>

                    {featuredInnings && (
                      <span className="font-mono text-[11px] uppercase tracking-wider text-[#A3E635]">
                        {featuredInnings.inningsNumber === 1 ? '1ST' : '2ND'} INNINGS
                      </span>
                    )}
                  </div>

                  {/* Two Team Score Lines */}
                  <div className="mt-5 divide-y divide-[#1E2E20]">
                    {[
                      {
                        name: featuredMatch.teamA,
                        short: featuredMatch.teamAShort,
                        innings: featuredTeamAInn,
                      },
                      {
                        name: featuredMatch.teamB,
                        short: featuredMatch.teamBShort,
                        innings: featuredTeamBInn,
                      },
                    ].map((team) => {
                      const isBatting =
                        featuredMatch.status.toLowerCase() === 'live' &&
                        featuredInnings?.battingTeam.toLowerCase() ===
                          team.name.toLowerCase();

                      return (
                        <div
                          key={team.name}
                          className="flex items-center justify-between gap-4 py-3.5 first:pt-0 last:pb-0"
                        >
                          <div className="flex min-w-0 items-center gap-3.5">
                            <TeamFlag
                              teamName={team.name}
                              shortCode={team.short}
                              size="lg"
                            />
                            <div className="min-w-0">
                              <p className="truncate font-display text-lg font-bold text-white sm:text-xl">
                                {team.name}
                              </p>
                              <p className="font-mono text-[11px] uppercase tracking-wider text-zinc-400">
                                {team.short}
                              </p>
                            </div>
                          </div>

                          <div className="shrink-0 text-right">
                            {team.innings ? (
                              <div className="flex items-baseline gap-2.5 font-mono tabular-nums">
                                <span
                                  className={`text-2xl font-bold sm:text-3xl ${
                                    isBatting ? 'text-[#A3E635]' : 'text-white'
                                  }`}
                                >
                                  {team.innings.totalRuns}/{team.innings.wickets}
                                </span>
                                <span className="text-xs text-zinc-400">
                                  {team.innings.overs} ov
                                </span>
                              </div>
                            ) : (
                              <span className="font-mono text-xs text-zinc-500">
                                Yet to bat
                              </span>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  {/* Chase / Status Box */}
                  <div className="mt-5 rounded-xl border border-[#1E2E20] bg-[#0A100B]/90 px-4 py-3">
                    {featuredMatch.resultText ? (
                      <div className="flex items-center gap-2 text-xs font-semibold text-amber-300 sm:text-sm">
                        <Trophy className="h-4 w-4 shrink-0" />
                        <span>{featuredMatch.resultText}</span>
                      </div>
                    ) : featuredInnings ? (
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <p className="text-xs font-semibold text-white sm:text-sm">
                            {featuredInnings.targetRuns !== null
                              ? `${featuredInnings.battingTeam} need ${Math.max(
                                  0,
                                  featuredInnings.targetRuns - featuredInnings.totalRuns,
                                )} off ${Math.max(
                                  0,
                                  featuredMatch.oversLimit * 6 - featuredInnings.legalBalls,
                                )} balls`
                              : `Innings ${featuredInnings.inningsNumber} · ${featuredInnings.battingTeam} batting`}
                          </p>
                          <p className="mt-0.5 font-mono text-[11px] text-zinc-400">
                            CRR {featuredInnings.runRate.toFixed(2)} ·{' '}
                            {featuredInnings.overs} / {featuredMatch.oversLimit} overs
                          </p>
                        </div>
                        {featuredInnings.targetRuns !== null && (
                          <span className="font-mono text-xs font-semibold uppercase tracking-wider text-[#A3E635]">
                            Target {featuredInnings.targetRuns}
                          </span>
                        )}
                      </div>
                    ) : (
                      <p className="text-xs text-zinc-400">
                        Match awaiting opening delivery
                      </p>
                    )}
                  </div>
                </div>

                {/* Bottom Watch CTA + Venue */}
                <div className="mt-5 flex flex-wrap items-center justify-between gap-3">
                  <Link
                    to={`/matches/${encodeURIComponent(featuredMatch.id)}`}
                    className="inline-flex items-center gap-2 rounded-xl bg-[#A3E635] px-4 py-2.5 text-xs font-bold text-[#0B0E0C] transition hover:bg-[#B4F04E]"
                  >
                    Watch live score
                    <ArrowRight className="h-3.5 w-3.5" />
                  </Link>
                  <span className="flex min-w-0 items-center gap-1.5 text-xs text-zinc-400">
                    <MapPin className="h-3.5 w-3.5 shrink-0 text-zinc-500" />
                    <span className="truncate">{featuredMatch.venue}</span>
                  </span>
                </div>
              </div>

              {/* Right Atmospheric Stadium Artwork */}
              <div className="relative min-h-[220px] overflow-hidden bg-[#090E0A] lg:col-span-5 lg:min-h-full">
                <img
                  src="/images/stadium-hero.jpg"
                  alt={`${featuredMatch.teamA} vs ${featuredMatch.teamB} under floodlights`}
                  className="h-full w-full object-cover object-center"
                />
                <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#080C09] via-[#080C09]/35 to-transparent lg:bg-gradient-to-r lg:from-[#0E1610] lg:via-[#0E1610]/20 lg:to-transparent" />
                <div className="absolute right-4 top-4 rounded-md border border-white/15 bg-[#0B0E0C]/75 px-2.5 py-1 font-mono text-[10px] font-semibold uppercase tracking-wider text-zinc-200 backdrop-blur-sm">
                  Featured Match
                </div>
                <div className="absolute inset-x-5 bottom-5">
                  <p className="font-mono text-[10px] uppercase tracking-[0.18em] text-[#A3E635]">
                    {featuredMatch.teamA} / {featuredMatch.teamB}
                  </p>
                  <h2 className="mt-1 font-display text-2xl font-bold tracking-tight text-white">
                    Under the lights
                  </h2>
                  <p className="mt-0.5 text-xs text-zinc-300">
                    {featuredMatch.venue} · {featuredMatch.format}
                  </p>
                </div>
              </div>
            </section>
          )}

          {/* Lower Split: Today's Matches Schedule (Left) + Ball by Ball Live Feed (Right) */}
          <div className="grid gap-6 lg:grid-cols-12 lg:items-start">
            {/* Left 7 cols: Fixtures & Schedule */}
            <section className="space-y-4 lg:col-span-7" aria-label="Available matches">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="font-display text-xl font-bold text-white">
                    Live &amp; Active Matches ({activeMatches.length})
                  </h2>
                  <p className="font-mono text-[11px] text-zinc-400">
                    Click any match row to open full scorecard &amp; fan chat
                    {totalCount > matches.length
                      ? ` · Showing ${matches.length} of ${totalCount}`
                      : ''}
                  </p>
                </div>
              </div>

              <div className="overflow-hidden rounded-2xl border border-[#1E2720] bg-[#111612]">
                {(totalCount > 4 || activeSearch.length > 0) && (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      setVisibleActiveCount(ACTIVE_PAGE_SIZE);
                      setVisiblePreviousCount(PREVIOUS_PAGE_SIZE);
                      setActiveSearch(searchInput.trim());
                      void fetchMatches(false, searchInput.trim());
                    }}
                    className="flex flex-wrap items-center gap-2 border-b border-[#1A221B] bg-[#0D120E] px-4 py-3"
                  >
                    <div className="relative flex-1">
                      <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-500" />
                      <input
                        type="search"
                        value={searchInput}
                        onChange={(e) => setSearchInput(e.target.value)}
                        placeholder="Filter team or venue..."
                        aria-label="Filter matches"
                        className="w-full rounded-lg border border-[#242F25] bg-[#111612] py-1.5 pl-8 pr-2.5 text-xs text-zinc-100 placeholder-zinc-500 focus:border-[#A3E635] focus:outline-none"
                      />
                    </div>
                    <button
                      type="submit"
                      className="rounded-lg border border-[#263529] bg-[#162018] px-3 py-1.5 text-xs font-semibold text-[#A3E635] hover:bg-[#1D2B20]"
                    >
                      Find
                    </button>
                  </form>
                )}

                {visibleActiveMatches.length > 0 ? (
                  <div className="divide-y divide-[#1A221B]">
                    {visibleActiveMatches.map((match) => (
                      <MatchCard key={match.id} match={match} variant="row" />
                    ))}
                  </div>
                ) : (
                  <div className="px-5 py-8 text-center text-sm text-zinc-400">
                    No live matches running right now.
                  </div>
                )}
              </div>

              {activeMatches.length > visibleActiveMatches.length && (
                <div className="flex justify-center">
                  <button
                    type="button"
                    onClick={() =>
                      setVisibleActiveCount((prev) => prev + ACTIVE_PAGE_SIZE)
                    }
                    className="rounded-xl border border-[#242F25] bg-[#111612] px-4 py-2 text-xs font-semibold text-zinc-200 transition hover:border-[#A3E635]/50 hover:text-white"
                  >
                    Show more live matches (
                    {activeMatches.length - visibleActiveMatches.length} more)
                  </button>
                </div>
              )}

              {completedMatches.length > 0 && (
                <div className="space-y-3 border-t border-[#1D261F] pt-5">
                  <h3 className="font-display text-base font-semibold text-zinc-200">
                    Previous Matches ({completedMatches.length})
                  </h3>
                  <div className="divide-y divide-[#1A221B] overflow-hidden rounded-2xl border border-[#1E2720] bg-[#111612]">
                    {visibleCompletedMatches.map((match) => (
                      <MatchCard key={match.id} match={match} variant="row" />
                    ))}
                  </div>
                  {completedMatches.length > visibleCompletedMatches.length && (
                    <div className="flex justify-center pt-1">
                      <button
                        type="button"
                        onClick={() =>
                          setVisiblePreviousCount((prev) => prev + PREVIOUS_PAGE_SIZE)
                        }
                        className="rounded-xl border border-[#242F25] bg-[#111612] px-4 py-2 text-xs font-semibold text-zinc-200 transition hover:border-[#A3E635]/50 hover:text-white"
                      >
                        Show more previous matches (
                        {completedMatches.length - visibleCompletedMatches.length} more)
                      </button>
                    </div>
                  )}
                </div>
              )}

              {hasMoreFromServer && (
                <div className="flex justify-center border-t border-[#1D261F] pt-4">
                  <button
                    type="button"
                    disabled={loadingMore}
                    onClick={() => void loadMoreMatches()}
                    className="inline-flex items-center gap-2 rounded-xl border border-[#263529] bg-[#141D16] px-4 py-2 text-xs font-semibold text-[#A3E635] transition hover:bg-[#1A281D] disabled:opacity-60"
                  >
                    {loadingMore ? (
                      <>
                        <RefreshCw className="h-3.5 w-3.5 animate-spin text-[#A3E635]" />
                        Loading older matches...
                      </>
                    ) : (
                      `Load more matches (${totalCount - matches.length} remaining on server)`
                    )}
                  </button>
                </div>
              )}
            </section>

            {/* Right 5 cols: Live Ball-by-Ball Commentary Summary */}
            <aside className="space-y-4 lg:col-span-5" aria-label="Ball by ball preview">
              <div className="flex items-center justify-between gap-2">
                <h2 className="font-display text-xl font-bold text-white">
                  Ball by ball
                </h2>
                {featuredMatch && (
                  <span className="font-mono text-xs uppercase tracking-wider text-zinc-400">
                    {featuredMatch.teamAShort} / {featuredMatch.teamBShort}
                  </span>
                )}
              </div>

              <div className="overflow-hidden rounded-2xl border border-[#1E2720] bg-[#111612]">
                {/* Last 6 Balls Strip */}
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#1A221B] bg-[#0D120E] px-4 py-3">
                  <span className="font-mono text-[10px] uppercase tracking-wider text-zinc-400">
                    Last 6 balls
                  </span>
                  <div className="flex items-center gap-1.5">
                    {featuredLastSix.length === 0 ? (
                      <span className="font-mono text-[11px] text-zinc-500">
                        Awaiting balls
                      </span>
                    ) : (
                      featuredLastSix.map((ball, idx) => {
                        const isNewest = idx === featuredLastSix.length - 1;
                        return (
                          <span
                            key={ball.seq}
                            className={`inline-flex h-6 min-w-[24px] items-center justify-center rounded-md px-1 font-mono text-[11px] font-bold ${
                              isNewest
                                ? 'bg-[#A3E635] text-[#0B0E0C]'
                                : getBallBadgeStyle(ball)
                            }`}
                          >
                            {getBallBadgeText(ball)}
                          </span>
                        );
                      })
                    )}
                  </div>
                </div>

                {/* Latest Deliveries */}
                {featuredRecentFeed.length === 0 ? (
                  <div className="px-5 py-10 text-center">
                    <Radio className="mx-auto h-5 w-5 text-[#A3E635]" />
                    <p className="mt-2 text-xs text-zinc-400">
                      Open the live match centre to view real-time ball commentary.
                    </p>
                  </div>
                ) : (
                  <ul className="divide-y divide-[#1A221B]">
                    {featuredRecentFeed.map((ball) => (
                      <li key={ball.seq} className="flex items-start gap-3 px-4 py-3.5">
                        <span className="mt-0.5 w-8 shrink-0 font-mono text-xs text-zinc-500">
                          {ball.overDisplay}
                        </span>
                        <span
                          className={`mt-0.5 flex h-6 min-w-[24px] shrink-0 items-center justify-center rounded-md px-1 font-mono text-[11px] font-bold ${getBallBadgeStyle(
                            ball,
                          )}`}
                        >
                          {getBallBadgeText(ball)}
                        </span>
                        <div className="min-w-0 flex-1">
                          <p className="text-xs font-semibold text-white">
                            {formatBallHeadline(ball)}
                          </p>
                          <p className="mt-0.5 line-clamp-2 text-xs leading-relaxed text-zinc-400">
                            {ball.commentary ??
                              `${ball.bowler} to ${ball.batter}, ${ball.totalRuns} run${ball.totalRuns === 1 ? '' : 's'}.`}
                          </p>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}

                {featuredMatch && (
                  <div className="border-t border-[#1A221B] bg-[#0D120E] px-4 py-3">
                    <Link
                      to={`/matches/${encodeURIComponent(featuredMatch.id)}`}
                      className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#A3E635] transition hover:text-[#B4F04E]"
                    >
                      Full commentary
                      <ArrowRight className="h-3.5 w-3.5" />
                    </Link>
                  </div>
                )}
              </div>
            </aside>
          </div>
        </div>
      )}
    </main>
  );
}
