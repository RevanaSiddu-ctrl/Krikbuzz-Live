import { FormEvent, useEffect, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { AlertCircle, ArrowRight, Loader2, MailWarning, Shield } from 'lucide-react';
import { loginSchema } from '@krikbuzz/shared';
import { AuthFormField } from '../components/AuthFormField';
import { GoogleAuthButton } from '../components/GoogleAuthButton';
import { useAuth } from '../context/AuthContext';
import { ApiClientError } from '../lib/api';

function resolveRedirectTarget(state: unknown): string {
  if (
    typeof state === 'object' &&
    state !== null &&
    'from' in state &&
    typeof (state as { from?: unknown }).from === 'object' &&
    (state as { from?: { pathname?: unknown } }).from !== null
  ) {
    const from = (state as { from: { pathname?: unknown; search?: unknown } }).from;
    if (
      typeof from.pathname === 'string' &&
      from.pathname.startsWith('/') &&
      !from.pathname.startsWith('/login') &&
      !from.pathname.startsWith('/signup')
    ) {
      const search = typeof from.search === 'string' ? from.search : '';
      return `${from.pathname}${search}`;
    }
  }
  return '/matches';
}

export function LoginPage() {
  const { user, login, sessionNotice, clearSessionNotice, setPendingVerificationEmail } =
    useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const redirectTarget = resolveRedirectTarget(location.state);

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [serverError, setServerError] = useState<string | null>(null);
  const [needsVerification, setNeedsVerification] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (user) {
      navigate(redirectTarget, { replace: true });
    }
  }, [user, navigate, redirectTarget]);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setServerError(null);
    setNeedsVerification(false);
    clearSessionNotice();

    const parsed = loginSchema.safeParse({ email, password });
    if (!parsed.success) {
      const errors: Record<string, string> = {};
      for (const issue of parsed.error.issues) {
        const key = String(issue.path[0] ?? 'form');
        if (!errors[key]) {
          errors[key] = issue.message;
        }
      }
      setFieldErrors(errors);
      return;
    }

    setFieldErrors({});
    setSubmitting(true);

    try {
      await login(parsed.data);
      navigate(redirectTarget, { replace: true });
    } catch (err) {
      if (err instanceof ApiClientError) {
        setServerError(err.message);
        if (err.code === 'EMAIL_NOT_VERIFIED') {
          setPendingVerificationEmail(parsed.data.email);
          setNeedsVerification(true);
        }
      } else {
        setServerError('Unable to sign in right now. Please try again.');
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main className="mx-auto flex min-h-[calc(100vh-4rem)] max-w-md items-center px-4 py-10 sm:px-6">
      <div className="broadcast-card w-full p-6 sm:p-8">
        <div className="space-y-2">
          <div className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 text-[11px] font-medium text-emerald-300">
            <Shield className="h-3.5 w-3.5" />
            Verified Broadcast Access
          </div>
          <h1 className="font-display text-2xl font-bold text-white">
            Sign in to Krikbuzz Live
          </h1>
          <p className="text-sm text-slate-400">
            Sign in as a fan or admin to enter the live match centre.
          </p>
        </div>

        {sessionNotice && !serverError && (
          <div
            role="status"
            className="mt-5 flex items-start gap-2.5 rounded-xl border border-amber-500/35 bg-amber-500/10 p-3.5 text-sm text-amber-200"
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
            <span>{sessionNotice}</span>
          </div>
        )}

        {serverError && (
          <div
            role="alert"
            className="mt-5 space-y-2.5 rounded-xl border border-red-500/35 bg-red-500/10 p-3.5 text-sm text-red-200"
          >
            <div className="flex items-start gap-2.5">
              {needsVerification ? (
                <MailWarning className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
              ) : (
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-400" />
              )}
              <span>{serverError}</span>
            </div>
            {needsVerification && (
              <Link
                to="/verify-pending"
                className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500/20 px-3 py-1.5 text-xs font-semibold text-amber-200 ring-1 ring-amber-500/40 transition hover:bg-amber-500/30"
              >
                Verify email or resend link
                <ArrowRight className="h-3.5 w-3.5" />
              </Link>
            )}
          </div>
        )}

        <div className="mt-6">
          <GoogleAuthButton
            onSuccessRedirect={() => navigate(redirectTarget, { replace: true })}
            onErrorMessage={(msg) => {
              setNeedsVerification(false);
              setServerError(msg);
            }}
          />
        </div>

        <div className="my-5 flex items-center gap-3">
          <div className="h-px flex-1 bg-white/10" />
          <span className="font-mono text-[11px] uppercase tracking-wider text-slate-500">
            or sign in with email
          </span>
          <div className="h-px flex-1 bg-white/10" />
        </div>

        <form onSubmit={handleSubmit} noValidate className="space-y-4">
          <AuthFormField
            id="email"
            label="Email address"
            type="email"
            value={email}
            onChange={(val) => {
              setEmail(val);
              if (fieldErrors.email) setFieldErrors((prev) => ({ ...prev, email: '' }));
            }}
            placeholder="you@example.com"
            autoComplete="email"
            error={fieldErrors.email}
            disabled={submitting}
          />

          <div className="space-y-1">
            <AuthFormField
              id="password"
              label="Password"
              type="password"
              value={password}
              onChange={(val) => {
                setPassword(val);
                if (fieldErrors.password)
                  setFieldErrors((prev) => ({ ...prev, password: '' }));
              }}
              placeholder="Enter your password"
              autoComplete="current-password"
              error={fieldErrors.password}
              disabled={submitting}
            />
            <div className="flex justify-end">
              <Link
                to="/forgot-password"
                className="text-xs font-medium text-emerald-400 transition hover:text-emerald-300"
              >
                Forgot password?
              </Link>
            </div>
          </div>

          <button
            type="submit"
            disabled={submitting}
            className="mt-2 inline-flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-500 px-5 py-3 text-sm font-semibold text-pitch-950 shadow-emeraldGlow transition hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {submitting ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                Signing in...
              </>
            ) : (
              <>
                Sign in
                <ArrowRight className="h-4 w-4" />
              </>
            )}
          </button>
        </form>

        <p className="mt-6 border-t border-white/10 pt-5 text-center text-sm text-slate-400">
          New to Krikbuzz Live?{' '}
          <Link
            to="/signup"
            className="font-semibold text-emerald-400 transition hover:text-emerald-300"
          >
            Create a fan account
          </Link>
        </p>
      </div>
    </main>
  );
}
