import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  ArrowRight,
  CheckCircle2,
  Loader2,
  LogOut,
  Mail,
  Play,
  Radio,
  RefreshCw,
  ShieldCheck,
  Tv,
  UserCheck,
} from 'lucide-react';
import type { MatchSummaryDto } from '@krikbuzz/shared';
import { WicketAlertsControl } from '../components/WicketAlertsControl';
import { useAuth } from '../context/AuthContext';
import { ApiClientError, apiClient } from '../lib/api';

export function LandingPage() {
  const { user, token, isInitializing, logout } = useAuth();
  const navigate = useNavigate();

  const [matches, setMatches] = useState<MatchSummaryDto[]>([]);
  const [simMatchId, setSimMatchId] = useState('demo');
  const [simulating, setSimulating] = useState(false);
  const [simFeedback, setSimFeedback] = useState<{
    kind: 'success' | 'error';
    message: string;
  } | null>(null);

  const isAdmin = user?.role === 'admin';

  useEffect(() => {
    if (!isAdmin) {
      return;
    }

    let mounted = true;
    apiClient
      .getMatches()
      .then((res) => {
        if (!mounted) return;
        setMatches(res.matches);
        const preferred =
          res.matches.find((m) => m.id === 'demo') ?? res.matches[0];
        if (preferred) {
          setSimMatchId(preferred.id);
        }
      })
      .catch(() => {
        if (mounted) setMatches([]);
      });

    return () => {
      mounted = false;
    };
  }, [isAdmin]);

  function handleSignOut() {
    logout();
    navigate('/login', { replace: true });
  }

  async function handleQuickSimulate() {
    if (!token || !isAdmin || !simMatchId) return;
    setSimulating(true);
    setSimFeedback(null);
    try {
      const res = await apiClient.simulateMatch(simMatchId, token);
      setSimFeedback({
        kind: 'success',
        message: `Ball #${res.ball.seq} (${res.ball.overDisplay}) simulated on ${simMatchId}: ${res.ball.bowler} to ${res.ball.batter}, ${res.ball.totalRuns} run${res.ball.totalRuns === 1 ? '' : 's'}${res.ball.isWicket ? ' (WICKET!)' : ''}.`,
      });
    } catch (err) {
      setSimFeedback({
        kind: 'error',
        message:
          err instanceof ApiClientError
            ? err.message
            : 'Unable to simulate match delivery.',
      });
    } finally {
      setSimulating(false);
    }
  }

  if (isInitializing) {
    return (
      <div className="mx-auto flex min-h-[calc(100vh-4rem)] max-w-6xl items-center justify-center px-4">
        <div className="flex items-center gap-3 rounded-xl border border-[#1E2720] bg-[#111612] px-5 py-3.5 text-sm text-zinc-300 shadow-xl">
          <RefreshCw className="h-4 w-4 animate-spin text-[#A3E635]" />
          Loading profile...
        </div>
      </div>
    );
  }

  if (user) {
    const roleLabel = isAdmin ? 'Admin' : 'Fan';

    return (
      <main className="mx-auto max-w-5xl px-4 py-8 sm:px-6 sm:py-10">
        <div className="space-y-6">
          {/* Clean Profile Header */}
          <section className="relative overflow-hidden rounded-2xl border border-[#243A26] bg-gradient-to-br from-[#132615] via-[#101B11] to-[#0D130E] p-6 shadow-2xl sm:p-8">
            <div className="pointer-events-none absolute inset-0 stadium-grid opacity-25" />
            <div className="relative flex flex-col gap-6 md:flex-row md:items-center md:justify-between">
              <div className="space-y-3">
                <div className="inline-flex items-center gap-2 rounded-full border border-[#A3E635]/35 bg-[#A3E635]/10 px-3 py-1 text-xs font-semibold text-[#A3E635]">
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  Verified Broadcast Member
                </div>
                <h1 className="font-display text-2xl font-bold tracking-tight text-white sm:text-3xl">
                  {user.name}
                </h1>
                <p className="max-w-xl text-sm leading-relaxed text-zinc-300">
                  Manage your Krikbuzz Live account profile, match wicket notifications,
                  and offline scorecard preferences.
                </p>

                <div className="flex flex-wrap items-center gap-3 pt-1">
                  <Link
                    to="/matches"
                    className="inline-flex items-center gap-2 rounded-xl bg-[#A3E635] px-4 py-2 text-xs font-bold text-[#0B0E0C] transition hover:bg-[#B4F04E]"
                  >
                    <Tv className="h-3.5 w-3.5" />
                    Go to Live Matches
                  </Link>
                  <button
                    type="button"
                    onClick={handleSignOut}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-[#2A362C] bg-[#0D120E] px-4 py-2 text-xs font-semibold text-zinc-200 transition hover:border-red-500/40 hover:bg-red-500/10 hover:text-red-300"
                  >
                    <LogOut className="h-3.5 w-3.5" />
                    Sign out
                  </button>
                </div>
              </div>

              {/* Account Details Card */}
              <div className="rounded-xl border border-[#243326] bg-[#0B100C]/90 p-5 sm:min-w-[280px]">
                <p className="font-mono text-[11px] uppercase tracking-wider text-zinc-400">
                  Profile Information
                </p>
                <div className="mt-3 space-y-2.5 text-xs">
                  <div className="flex items-center justify-between gap-4">
                    <span className="text-zinc-400">Name</span>
                    <span className="font-semibold text-white">{user.name}</span>
                  </div>
                  <div className="flex items-center justify-between gap-4">
                    <span className="inline-flex items-center gap-1 text-zinc-400">
                      <Mail className="h-3 w-3" />
                      Email
                    </span>
                    <span className="truncate font-medium text-zinc-200">
                      {user.email}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-4 border-t border-[#1E2B20] pt-2.5">
                    <span className="text-zinc-400">Account Role</span>
                    <span
                      data-testid="profile-role-badge"
                      className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 font-mono text-xs font-semibold uppercase ${
                        isAdmin
                          ? 'border border-amber-500/35 bg-amber-500/15 text-amber-300'
                          : 'border border-[#A3E635]/35 bg-[#A3E635]/10 text-[#A3E635]'
                      }`}
                    >
                      {isAdmin ? (
                        <ShieldCheck className="h-3.5 w-3.5" />
                      ) : (
                        <UserCheck className="h-3.5 w-3.5" />
                      )}
                      {roleLabel}
                    </span>
                  </div>
                </div>
              </div>
            </div>
          </section>

          {/* Admin-only Dashboard Section (never rendered for fan accounts) */}
          {isAdmin && (
            <section
              aria-label="Admin Dashboard"
              data-testid="admin-profile-dashboard"
              className="broadcast-card border-amber-500/30 p-6"
            >
              <div className="flex flex-col gap-4 border-b border-[#1E2720] pb-4 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <div className="inline-flex items-center gap-1.5 rounded-full border border-amber-500/35 bg-amber-500/10 px-2.5 py-0.5 font-mono text-[11px] font-semibold uppercase text-amber-300">
                    <ShieldCheck className="h-3.5 w-3.5" />
                    Admin Dashboard
                  </div>
                  <h2 className="mt-2 font-display text-lg font-bold text-white">
                    Match Operations &amp; Simulation
                  </h2>
                  <p className="mt-1 text-xs text-zinc-400">
                    Simulate live deliveries or open the Match Director Console to record
                    official balls. All actions are authorized by the backend.
                  </p>
                </div>

                <Link
                  to="/admin"
                  className="inline-flex shrink-0 items-center gap-2 rounded-xl border border-amber-500/40 bg-amber-500/15 px-4 py-2.5 text-xs font-semibold text-amber-300 transition hover:bg-amber-500/25"
                >
                  Open Admin Console
                  <ArrowRight className="h-3.5 w-3.5" />
                </Link>
              </div>

              <div className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-end">
                <div className="flex-1">
                  <label
                    htmlFor="profile-sim-match"
                    className="block text-xs font-medium text-zinc-400"
                  >
                    Target Match for Simulation
                  </label>
                  <select
                    id="profile-sim-match"
                    value={simMatchId}
                    onChange={(e) => setSimMatchId(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-[#242F25] bg-[#0D120E] px-3.5 py-2.5 text-xs text-zinc-100 focus:border-[#A3E635] focus:outline-none"
                  >
                    {matches.length === 0 ? (
                      <option value="demo">demo — Live Match</option>
                    ) : (
                      matches.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.title} ({m.id})
                        </option>
                      ))
                    )}
                  </select>
                </div>

                <button
                  type="button"
                  onClick={() => void handleQuickSimulate()}
                  disabled={simulating || !simMatchId}
                  className="inline-flex items-center justify-center gap-2 rounded-xl bg-[#A3E635] px-4 py-2.5 text-xs font-bold text-[#0B0E0C] transition hover:bg-[#B4F04E] disabled:opacity-60"
                >
                  {simulating ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      Simulating...
                    </>
                  ) : (
                    <>
                      <Play className="h-3.5 w-3.5" />
                      Simulate Next Ball
                    </>
                  )}
                </button>
              </div>

              {simFeedback && (
                <p
                  role={simFeedback.kind === 'error' ? 'alert' : 'status'}
                  className={`mt-3 rounded-xl border px-3.5 py-2.5 text-xs ${
                    simFeedback.kind === 'success'
                      ? 'border-[#A3E635]/35 bg-[#A3E635]/10 text-[#A3E635]'
                      : 'border-red-500/35 bg-red-500/10 text-red-300'
                  }`}
                >
                  {simFeedback.message}
                </p>
              )}
            </section>
          )}

          {/* M7 Wicket Push Notification Settings */}
          <WicketAlertsControl />
        </div>
      </main>
    );
  }

  return (
    <main className="mx-auto max-w-6xl px-4 py-10 sm:px-6 lg:py-16">
      <div className="grid items-center gap-8 lg:grid-cols-12 lg:gap-12">
        <section className="space-y-6 lg:col-span-7">
          <div className="inline-flex items-center gap-2 rounded-full border border-[#A3E635]/35 bg-[#A3E635]/10 px-3.5 py-1.5 text-xs font-medium text-[#A3E635]">
            <Radio className="h-3.5 w-3.5 animate-pulse" />
            Krikbuzz Live Match Centre
          </div>

          <h1 className="font-display text-3xl font-bold leading-tight tracking-tight text-white sm:text-5xl">
            Every ball. Every call.{' '}
            <span className="text-[#A3E635]">Real-time cricket.</span>
          </h1>

          <p className="max-w-xl text-base leading-relaxed text-zinc-400 sm:text-lg">
            Follow ball-by-ball live scores, over predictions, moderated fan chat, and
            grounded AI match Q&amp;A in one unified cricket broadcast experience.
          </p>

          <div className="flex flex-col gap-3 pt-2 sm:flex-row">
            <Link
              to="/signup"
              className="inline-flex items-center justify-center gap-2 rounded-xl bg-[#A3E635] px-6 py-3.5 text-sm font-bold text-[#0B0E0C] transition hover:bg-[#B4F04E]"
            >
              Create Fan Account
              <ArrowRight className="h-4 w-4" />
            </Link>
            <Link
              to="/login"
              className="inline-flex items-center justify-center gap-2 rounded-xl border border-[#242F25] bg-[#111612] px-6 py-3.5 text-sm font-semibold text-white transition hover:border-[#364738]"
            >
              Sign in to Match Centre
            </Link>
          </div>
        </section>
      </div>
    </main>
  );
}
