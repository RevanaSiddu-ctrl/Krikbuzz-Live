import { useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Activity,
  ArrowLeft,
  CheckCircle2,
  Lock,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { AdminStatusResponse, ApiClientError, apiClient } from '../lib/api';

interface VerificationResult {
  kind: 'success' | 'error';
  statusCode: number;
  summary: string;
  payload: unknown;
}

/**
 * Developer-only authentication & RBAC verification console (/dev/rbac).
 * Kept separate from the end-user Profile page (/account).
 */
export function DevAuthTestPage() {
  const { user, token, logout, refreshProfile } = useAuth();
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

  return (
    <main className="mx-auto max-w-5xl px-4 py-8 sm:px-6 sm:py-10">
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <span className="font-mono text-[11px] uppercase tracking-wider text-[#A3E635]">
              Developer Diagnostics
            </span>
            <h1 className="mt-1 font-display text-2xl font-bold text-white">
              Auth &amp; RBAC Testing Console
            </h1>
            <p className="mt-1 text-xs text-zinc-400">
              Active account: {user?.email} ({user?.role})
            </p>
          </div>
          <Link
            to="/account"
            className="inline-flex items-center gap-1.5 rounded-xl border border-[#242F25] bg-[#111612] px-3.5 py-2 text-xs font-semibold text-zinc-200 transition hover:border-[#A3E635]/50 hover:text-white"
          >
            <ArrowLeft className="h-3.5 w-3.5 text-[#A3E635]" />
            Back to Profile
          </Link>
        </div>

        <section className="grid gap-6 md:grid-cols-2">
          <div className="broadcast-card p-6">
            <div className="flex items-start justify-between gap-3">
              <div>
                <span className="font-mono text-[11px] uppercase tracking-wider text-[#A3E635]">
                  Live Verification
                </span>
                <h2 className="mt-1 font-display text-lg font-bold text-white">
                  Test Backend Auth &amp; RBAC
                </h2>
              </div>
              <Lock className="h-5 w-5 text-zinc-500" />
            </div>

            <p className="mt-2 text-sm text-zinc-400">
              Trigger authenticated requests against the Express API to verify JWT
              validation and server-enforced Fan vs. Admin role boundaries.
            </p>

            <div className="mt-5 flex flex-col gap-3">
              <button
                type="button"
                onClick={handleVerifySession}
                disabled={checkingProfile}
                className="inline-flex items-center justify-center gap-2 rounded-xl border border-[#242F25] bg-[#0D120E] px-4 py-2.5 text-sm font-medium text-zinc-100 transition hover:border-[#A3E635]/50 hover:text-white disabled:opacity-60"
              >
                <RefreshCw
                  className={`h-4 w-4 text-[#A3E635] ${checkingProfile ? 'animate-spin' : ''}`}
                />
                {checkingProfile ? 'Verifying token...' : 'Verify Session (GET /api/auth/me)'}
              </button>

              <button
                type="button"
                onClick={handleTestAdminEndpoint}
                disabled={checkingAdmin}
                className="inline-flex items-center justify-center gap-2 rounded-xl border border-amber-500/35 bg-amber-500/10 px-4 py-2.5 text-sm font-semibold text-amber-300 transition hover:bg-amber-500/20 disabled:opacity-60"
              >
                <ShieldCheck className="h-4 w-4 text-amber-400" />
                {checkingAdmin
                  ? 'Checking admin RBAC...'
                  : 'Test Admin Route (GET /api/admin/status)'}
              </button>

              <button
                type="button"
                onClick={logout}
                className="inline-flex items-center justify-center rounded-xl border border-[#242F25] bg-[#0D120E] px-4 py-2 text-xs font-medium text-zinc-300 transition hover:border-red-500/40 hover:bg-red-500/10 hover:text-red-300"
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
                      ? 'bg-[#A3E635]/15 text-[#A3E635]'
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
                      ? 'border-[#A3E635]/35 bg-[#A3E635]/10 text-[#A3E635]'
                      : 'border-red-500/35 bg-red-500/10 text-red-300'
                  }`}
                >
                  {verification.kind === 'success' ? (
                    <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
                  ) : (
                    <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
                  )}
                  <span>{verification.summary}</span>
                </div>
                <pre className="flex-1 overflow-x-auto rounded-xl border border-[#1E2720] bg-[#0A0E0B] p-3.5 font-mono text-xs leading-relaxed text-zinc-200">
                  {JSON.stringify(verification.payload, null, 2)}
                </pre>
              </div>
            ) : (
              <div className="mt-4 flex flex-1 flex-col items-center justify-center rounded-xl border border-dashed border-[#243025] bg-[#0D120E] p-6 text-center">
                <Activity className="h-6 w-6 text-zinc-500" />
                <p className="mt-2 text-sm text-zinc-400">
                  Click either verification button to inspect the live response from the
                  backend API.
                </p>
              </div>
            )}
          </div>
        </section>
      </div>
    </main>
  );
}
