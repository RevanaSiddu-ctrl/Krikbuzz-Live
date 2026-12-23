import { useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Activity,
  ArrowRight,
  CheckCircle2,
  Lock,
  Radio,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  UserCheck,
} from 'lucide-react';
import { WicketAlertsControl } from '../components/WicketAlertsControl';
import { useAuth } from '../context/AuthContext';
import { AdminStatusResponse, ApiClientError, apiClient } from '../lib/api';
import { usePwaInstallPrompt } from '../lib/pwa';

interface VerificationResult {
  kind: 'success' | 'error';
  statusCode: number;
  summary: string;
  payload: unknown;
}

export function LandingPage() {
  const { user, token, isInitializing, logout, refreshProfile } = useAuth();
  const { canInstall, isInstalled, triggerInstall } = usePwaInstallPrompt();
  const [checkingProfile, setCheckingProfile] = useState(false);
  const [checkingAdmin, setCheckingAdmin] = useState(false);
  const [verification, setVerification] = useState<VerificationResult | null>(null);

  async function handleVerifySession() {
    if (!token) return;
    setCheckingProfile(true);
    try {
      const profile = await refreshProfile();
      setVerification({
        kind: profile ? 'success' : 'error',
        statusCode: profile ? 200 : 401,
        summary: profile
          ? 'Session verified against GET /api/auth/me'
          : 'Session rejected or expired',
        payload: profile ? { user: profile } : { error: 'Unauthorized' },
      });
    } finally {
      setCheckingProfile(false);
    }
  }

  async function handleTestAdminEndpoint() {
    if (!token) return;
    setCheckingAdmin(true);
    try {
      const data: AdminStatusResponse = await apiClient.getAdminStatus(token);
      setVerification({
        kind: 'success',
        statusCode: 200,
        summary: 'Admin authorization granted by GET /api/admin/status',
        payload: data,
      });
    } catch (err) {
      if (err instanceof ApiClientError) {
        setVerification({
          kind: 'error',
          statusCode: err.status,
          summary:
            err.status === 403
              ? 'Access denied (403 Forbidden) — fan accounts cannot access admin routes'
              : err.message,
          payload: { error: { code: err.code, message: err.message } },
        });
      }
    } finally {
      setCheckingAdmin(false);
    }
  }

  if (isInitializing) {
    return (
      <div className="mx-auto flex min-h-[calc(100vh-4rem)] max-w-6xl items-center justify-center px-4">
        <div className="flex items-center gap-3 rounded-2xl border border-white/10 bg-pitch-900 px-5 py-3.5 text-sm text-slate-300">
          <RefreshCw className="h-4 w-4 animate-spin text-emerald-400" />
          Verifying broadcast session...
        </div>
      </div>
    );
  }

  if (user) {
    return (
      <main className="mx-auto max-w-5xl px-4 py-8 sm:px-6 sm:py-12">
        <div className="space-y-6">
          {/* Broadcast Session Header */}
          <section className="broadcast-card stadium-grid relative overflow-hidden p-6 sm:p-8">
            <div className="flex flex-col gap-6 md:flex-row md:items-center md:justify-between">
              <div className="space-y-3">
                <div className="inline-flex items-center gap-2 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-3 py-1 text-xs font-medium text-emerald-300">
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  Authenticated Broadcast Session Active
                </div>
                <h1 className="font-display text-2xl font-bold tracking-tight text-white sm:text-3xl">
                  Welcome back, {user.name}
                </h1>
                <p className="max-w-xl text-sm leading-relaxed text-slate-300">
                  You are signed in to <strong className="text-white">Krikbuzz Live</strong>.
                  Your identity and role are verified server-side via Argon2id credentials and
                  signed JWT claims backed by persistent storage.
                </p>
              </div>

              <div className="rounded-2xl border border-white/10 bg-pitch-950/90 p-4 sm:min-w-[260px]">
                <p className="font-mono text-[11px] uppercase tracking-wider text-slate-400">
                  Verified Identity
                </p>
                <p className="mt-1.5 text-sm font-semibold text-white">{user.email}</p>
                <div className="mt-3 flex items-center justify-between border-t border-white/10 pt-3">
                  <span className="text-xs text-slate-400">Server Role</span>
                  <span
                    className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 font-mono text-xs font-semibold uppercase ${
                      user.role === 'admin'
                        ? 'bg-amber-500/15 text-amber-300 ring-1 ring-amber-500/30'
                        : 'bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-500/30'
                    }`}
                  >
                    {user.role === 'admin' ? (
                      <ShieldCheck className="h-3.5 w-3.5" />
                    ) : (
                      <UserCheck className="h-3.5 w-3.5" />
                    )}
                    {user.role}
                  </span>
                </div>
              </div>
            </div>
          </section>

          {/* Live Security & RBAC Verification Console */}
          <section className="grid gap-6 md:grid-cols-2">
            <div className="broadcast-card p-6">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <span className="font-mono text-[11px] uppercase tracking-wider text-emerald-400">
                    Milestone 1 · Live Verification
                  </span>
                  <h2 className="mt-1 font-display text-lg font-bold text-white">
                    Test Backend Auth & RBAC
                  </h2>
                </div>
                <Lock className="h-5 w-5 text-slate-400" />
              </div>

              <p className="mt-2 text-sm text-slate-300">
                Trigger real authenticated requests against the Express API to verify JWT
                validation and server-enforced Fan vs. Admin role boundaries.
              </p>

              <div className="mt-5 flex flex-col gap-3">
                <button
                  type="button"
                  onClick={handleVerifySession}
                  disabled={checkingProfile}
                  className="inline-flex items-center justify-center gap-2 rounded-xl border border-white/15 bg-pitch-850 px-4 py-2.5 text-sm font-medium text-white transition hover:border-emerald-400/50 hover:bg-pitch-800 disabled:opacity-60"
                >
                  <RefreshCw
                    className={`h-4 w-4 text-emerald-400 ${checkingProfile ? 'animate-spin' : ''}`}
                  />
                  {checkingProfile ? 'Verifying token...' : 'Verify Session (GET /api/auth/me)'}
                </button>

                <button
                  type="button"
                  onClick={handleTestAdminEndpoint}
                  disabled={checkingAdmin}
                  className="inline-flex items-center justify-center gap-2 rounded-xl bg-amber-500/15 px-4 py-2.5 text-sm font-semibold text-amber-200 ring-1 ring-amber-500/35 transition hover:bg-amber-500/25 disabled:opacity-60"
                >
                  <ShieldCheck className="h-4 w-4 text-amber-400" />
                  {checkingAdmin
                    ? 'Checking admin RBAC...'
                    : 'Test Admin Route (GET /api/admin/status)'}
                </button>

                <button
                  type="button"
                  onClick={logout}
                  className="inline-flex items-center justify-center rounded-xl border border-white/10 px-4 py-2 text-xs font-medium text-slate-400 transition hover:text-white"
                >
                  Sign out to switch accounts
                </button>
              </div>
            </div>

            <div className="broadcast-card flex flex-col p-6">
              <div className="flex items-center justify-between">
                <h2 className="font-display text-lg font-bold text-white">
                  Server Response Inspector
                </h2>
                {verification && (
                  <span
                    className={`rounded-md px-2 py-0.5 font-mono text-xs font-semibold ${
                      verification.kind === 'success'
                        ? 'bg-emerald-500/15 text-emerald-300'
                        : 'bg-red-500/15 text-red-300'
                    }`}
                  >
                    HTTP {verification.statusCode}
                  </span>
                )}
              </div>

              {verification ? (
                <div className="mt-4 flex flex-1 flex-col gap-3">
                  <div
                    className={`flex items-start gap-2.5 rounded-xl border p-3 text-xs ${
                      verification.kind === 'success'
                        ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200'
                        : 'border-red-500/30 bg-red-500/10 text-red-200'
                    }`}
                  >
                    {verification.kind === 'success' ? (
                      <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
                    ) : (
                      <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
                    )}
                    <span>{verification.summary}</span>
                  </div>
                  <pre className="flex-1 overflow-x-auto rounded-xl border border-white/10 bg-pitch-950 p-3.5 font-mono text-xs leading-relaxed text-slate-300">
                    {JSON.stringify(verification.payload, null, 2)}
                  </pre>
                </div>
              ) : (
                <div className="mt-4 flex flex-1 flex-col items-center justify-center rounded-xl border border-dashed border-white/10 bg-pitch-950/60 p-6 text-center">
                  <Activity className="h-6 w-6 text-slate-500" />
                  <p className="mt-2 text-sm text-slate-400">
                    Click either verification button to inspect the live response from the
                    backend API.
                  </p>
                </div>
              )}
            </div>
          </section>

          {/* M7 Wicket Push Notification Settings & M8 PWA Install */}
          <WicketAlertsControl />

          {/* Broadcast Features Status */}
          <section className="rounded-2xl border border-white/10 bg-pitch-900/60 px-5 py-4 text-xs text-slate-400 sm:flex sm:items-center sm:justify-between">
            <span>
              <strong className="text-slate-200">Krikbuzz Live Broadcast Settings:</strong>{' '}
              Offline scorecards sync automatically to IndexedDB when viewing live matches.
            </span>
            <div className="mt-2 flex flex-wrap items-center gap-3 sm:mt-0">
              {canInstall && (
                <button
                  type="button"
                  onClick={() => void triggerInstall()}
                  className="rounded-lg bg-emerald-500 px-3 py-1 font-semibold text-pitch-950 transition hover:bg-emerald-400"
                >
                  Install App
                </button>
              )}
              {isInstalled && (
                <span className="rounded bg-emerald-500/15 px-2 py-0.5 font-mono text-[11px] text-emerald-300">
                  PWA Installed
                </span>
              )}
              <span className="font-mono text-emerald-400">USER_ID: {user.id}</span>
            </div>
          </section>
        </div>
      </main>
    );
  }

  return (
    <main className="mx-auto max-w-6xl px-4 py-10 sm:px-6 lg:py-16">
      <div className="grid items-center gap-8 lg:grid-cols-12 lg:gap-12">
        {/* Hero Column */}
        <section className="space-y-6 lg:col-span-7">
          <div className="inline-flex items-center gap-2 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-1.5 text-xs font-medium text-emerald-300">
            <Radio className="h-3.5 w-3.5 animate-pulse" />
            Milestone 1 · Broadcast Authentication Gateway
          </div>

          <h1 className="font-display text-3xl font-bold leading-tight tracking-tight text-white sm:text-5xl">
            Every ball. Every call.{' '}
            <span className="bg-gradient-to-r from-emerald-400 via-emerald-300 to-amber-300 bg-clip-text text-transparent">
              Real-time cricket.
            </span>
          </h1>

          <p className="max-w-xl text-base leading-relaxed text-slate-300 sm:text-lg">
            Krikbuzz Live brings broadcast-grade ball-by-ball telemetry, live fan predictions,
            moderated stadium chat, and grounded AI match insights together in one match
            centre.
          </p>

          <div className="flex flex-col gap-3 pt-2 sm:flex-row">
            <Link
              to="/signup"
              className="inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-500 px-6 py-3.5 text-sm font-semibold text-pitch-950 shadow-emeraldGlow transition hover:bg-emerald-400"
            >
              Create Fan Account
              <ArrowRight className="h-4 w-4" />
            </Link>
            <Link
              to="/login"
              className="inline-flex items-center justify-center gap-2 rounded-xl border border-white/15 bg-pitch-900 px-6 py-3.5 text-sm font-semibold text-white transition hover:border-white/30 hover:bg-pitch-850"
            >
              Sign in to Match Centre
            </Link>
          </div>

          <div className="grid grid-cols-1 gap-3 pt-4 sm:grid-cols-3">
            {[
              {
                label: 'Password Security',
                value: 'Argon2id',
                detail: 'Salted memory-hard hashing',
              },
              {
                label: 'Access Control',
                value: 'Server RBAC',
                detail: 'Fan & Admin isolation',
              },
              {
                label: 'Validation',
                value: 'Strict Zod',
                detail: 'Shared API contracts',
              },
            ].map((item) => (
              <div
                key={item.label}
                className="rounded-xl border border-white/10 bg-pitch-900/75 p-3.5"
              >
                <p className="text-[11px] uppercase tracking-wider text-slate-400">
                  {item.label}
                </p>
                <p className="mt-1 font-display text-base font-bold text-white">
                  {item.value}
                </p>
                <p className="mt-0.5 text-xs text-slate-400">{item.detail}</p>
              </div>
            ))}
          </div>
        </section>

        {/* Broadcast Preview Card */}
        <aside className="lg:col-span-5">
          <div className="broadcast-card stadium-grid overflow-hidden p-6">
            <div className="flex items-center justify-between border-b border-white/10 pb-4">
              <div className="flex items-center gap-2">
                <span className="h-2.5 w-2.5 rounded-full bg-emerald-400" />
                <span className="font-mono text-xs font-semibold uppercase tracking-wider text-slate-200">
                  Krikbuzz Access Control
                </span>
              </div>
              <span className="rounded bg-white/5 px-2 py-0.5 font-mono text-[11px] text-slate-400">
                M1 READY
              </span>
            </div>

            <div className="mt-5 space-y-4">
              <div className="rounded-xl border border-emerald-500/25 bg-emerald-500/5 p-4">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-white">Continue with Google (OIDC)</span>
                  <span className="rounded bg-emerald-500/15 px-2 py-0.5 font-mono text-[10px] font-semibold text-emerald-300">
                    POST /api/auth/google
                  </span>
                </div>
                <p className="mt-1.5 text-xs leading-relaxed text-slate-300">
                  Verifies Google ID token signature, issuer, audience, and verified email
                  on the backend with instant account linking.
                </p>
              </div>

              <div className="rounded-xl border border-white/10 bg-pitch-950/80 p-4">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-white">Verified Email &amp; Password</span>
                  <span className="rounded bg-white/10 px-2 py-0.5 font-mono text-[10px] font-semibold text-slate-300">
                    POST /api/auth/signup
                  </span>
                </div>
                <p className="mt-1.5 text-xs leading-relaxed text-slate-400">
                  Argon2id password hashing, single-use expiring verification links, resend
                  throttling, and full password reset flow.
                </p>
              </div>

              <div className="rounded-xl border border-amber-500/20 bg-amber-500/5 p-4">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-white">Protected Admin Scope</span>
                  <span className="rounded bg-amber-500/15 px-2 py-0.5 font-mono text-[10px] font-semibold text-amber-300">
                    GET /api/admin/status
                  </span>
                </div>
                <p className="mt-1.5 text-xs leading-relaxed text-slate-300">
                  Enforced via database-backed role checks. Only locally bootstrapped admins
                  receive <code className="text-amber-300">200 OK</code>.
                </p>
              </div>
            </div>
          </div>
        </aside>
      </div>
    </main>
  );
}
