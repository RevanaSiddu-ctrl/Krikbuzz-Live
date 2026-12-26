import { FormEvent, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  ArrowRight,
  CheckCircle2,
  KeyRound,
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
import { setPasswordSchema, type MatchSummaryDto } from '@krikbuzz/shared';
import { WicketAlertsControl } from '../components/WicketAlertsControl';
import { useAuth } from '../context/AuthContext';
import { ApiClientError, apiClient } from '../lib/api';

export function LandingPage() {
  const { user, token, hasPassword, isInitializing, logout, markPasswordConfigured } =
    useAuth();
  const navigate = useNavigate();

  const [matches, setMatches] = useState<MatchSummaryDto[]>([]);
  const [simMatchId, setSimMatchId] = useState('demo');
  const [simulating, setSimulating] = useState(false);
  const [simFeedback, setSimFeedback] = useState<{
    kind: 'success' | 'error';
    message: string;
  } | null>(null);

  const [showChangePassword, setShowChangePassword] = useState(false);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmNewPassword, setConfirmNewPassword] = useState('');
  const [savingPassword, setSavingPassword] = useState(false);
  const [passwordFeedback, setPasswordFeedback] = useState<{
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

  async function handleSavePassword(e: FormEvent) {
    e.preventDefault();
    if (!token) return;
    setPasswordFeedback(null);

    const parsed = setPasswordSchema.safeParse({
      currentPassword: hasPassword ? currentPassword : undefined,
      newPassword,
      confirmPassword: confirmNewPassword,
    });
    if (!parsed.success) {
      setPasswordFeedback({
        kind: 'error',
        message: parsed.error.issues[0]?.message ?? 'Please check your password fields.',
      });
      return;
    }
    if (newPassword !== confirmNewPassword) {
      setPasswordFeedback({
        kind: 'error',
        message: 'Passwords do not match',
      });
      return;
    }

    setSavingPassword(true);
    try {
      const res = await apiClient.setPassword(parsed.data, token);
      markPasswordConfigured();
      setCurrentPassword('');
      setNewPassword('');
      setConfirmNewPassword('');
      setShowChangePassword(false);
      setPasswordFeedback({
        kind: 'success',
        message: res.message,
      });
    } catch (err) {
      setPasswordFeedback({
        kind: 'error',
        message:
          err instanceof ApiClientError ? err.message : 'Unable to save password.',
      });
    } finally {
      setSavingPassword(false);
    }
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

          {/* Email & Password Sign-In Setup / Update (enables Google users to also log in via email + password) */}
          <section
            aria-label="Email and password sign-in"
            data-testid="account-password-section"
            className="broadcast-card p-6"
          >
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <div className="inline-flex items-center gap-1.5 font-mono text-[11px] font-semibold uppercase tracking-wider text-[#A3E635]">
                  <KeyRound className="h-3.5 w-3.5" />
                  Email &amp; Password Sign-In
                </div>
                <h2 className="mt-1 font-display text-lg font-bold text-white">
                  {hasPassword === false
                    ? 'Set a password for email sign-in'
                    : 'Password sign-in is enabled'}
                </h2>
                <p className="mt-1 text-xs text-zinc-400">
                  {hasPassword === false
                    ? `You signed in with Google (${user.email}). Set a password here so you can also sign in directly with your email and password.`
                    : `You can sign in to ${user.email} using either Google or your email and password.`}
                </p>
              </div>

              {hasPassword !== false && (
                <button
                  type="button"
                  onClick={() => {
                    setShowChangePassword((prev) => !prev);
                    setPasswordFeedback(null);
                  }}
                  className="inline-flex shrink-0 items-center justify-center rounded-xl border border-[#242F25] bg-[#0D120E] px-4 py-2 text-xs font-semibold text-zinc-200 transition hover:border-[#A3E635]/50 hover:text-white"
                >
                  {showChangePassword ? 'Cancel' : 'Change password'}
                </button>
              )}
            </div>

            {passwordFeedback && (
              <p
                role={passwordFeedback.kind === 'error' ? 'alert' : 'status'}
                className={`mt-4 rounded-xl border px-3.5 py-2.5 text-xs ${
                  passwordFeedback.kind === 'success'
                    ? 'border-[#A3E635]/35 bg-[#A3E635]/10 text-[#A3E635]'
                    : 'border-red-500/35 bg-red-500/10 text-red-300'
                }`}
              >
                {passwordFeedback.message}
              </p>
            )}

            {(hasPassword === false || showChangePassword) && (
              <form
                onSubmit={(e) => void handleSavePassword(e)}
                className="mt-4 grid gap-3 border-t border-[#1E2720] pt-4 sm:grid-cols-2"
              >
                {hasPassword && (
                  <div className="sm:col-span-2">
                    <label
                      htmlFor="account-current-password"
                      className="block text-xs font-medium text-zinc-400"
                    >
                      Current password
                    </label>
                    <input
                      id="account-current-password"
                      type="password"
                      value={currentPassword}
                      onChange={(e) => setCurrentPassword(e.target.value)}
                      autoComplete="current-password"
                      placeholder="Enter your current password"
                      disabled={savingPassword}
                      className="mt-1 w-full rounded-xl border border-[#242F25] bg-[#0D120E] px-3.5 py-2.5 text-xs text-zinc-100 placeholder-zinc-500 focus:border-[#A3E635] focus:outline-none"
                    />
                  </div>
                )}

                <div>
                  <label
                    htmlFor="account-new-password"
                    className="block text-xs font-medium text-zinc-400"
                  >
                    New password
                  </label>
                  <input
                    id="account-new-password"
                    type="password"
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    autoComplete="new-password"
                    placeholder="Minimum 8 characters"
                    disabled={savingPassword}
                    className="mt-1 w-full rounded-xl border border-[#242F25] bg-[#0D120E] px-3.5 py-2.5 text-xs text-zinc-100 placeholder-zinc-500 focus:border-[#A3E635] focus:outline-none"
                  />
                </div>

                <div>
                  <label
                    htmlFor="account-confirm-password"
                    className="block text-xs font-medium text-zinc-400"
                  >
                    Confirm password
                  </label>
                  <input
                    id="account-confirm-password"
                    type="password"
                    value={confirmNewPassword}
                    onChange={(e) => setConfirmNewPassword(e.target.value)}
                    autoComplete="new-password"
                    placeholder="Re-enter password"
                    disabled={savingPassword}
                    className="mt-1 w-full rounded-xl border border-[#242F25] bg-[#0D120E] px-3.5 py-2.5 text-xs text-zinc-100 placeholder-zinc-500 focus:border-[#A3E635] focus:outline-none"
                  />
                </div>

                <div className="sm:col-span-2 flex justify-end pt-1">
                  <button
                    type="submit"
                    disabled={savingPassword || !newPassword || !confirmNewPassword}
                    className="inline-flex items-center justify-center gap-2 rounded-xl bg-[#A3E635] px-4 py-2.5 text-xs font-bold text-[#0B0E0C] transition hover:bg-[#B4F04E] disabled:opacity-60"
                  >
                    {savingPassword ? (
                      <>
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        Saving password...
                      </>
                    ) : hasPassword ? (
                      'Update Password'
                    ) : (
                      'Save Password for Email Sign-In'
                    )}
                  </button>
                </div>
              </form>
            )}
          </section>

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
