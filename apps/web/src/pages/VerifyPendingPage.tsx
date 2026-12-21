import { FormEvent, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertCircle, CheckCircle2, Loader2, MailCheck, RefreshCw } from 'lucide-react';
import { resendVerificationSchema } from '@krikbuzz/shared';
import { AuthFormField } from '../components/AuthFormField';
import { useAuth } from '../context/AuthContext';
import { ApiClientError, apiClient } from '../lib/api';

const RESEND_COOLDOWN_SECONDS = 60;

export function VerifyPendingPage() {
  const { pendingVerificationEmail, setPendingVerificationEmail } = useAuth();

  const [email, setEmail] = useState(pendingVerificationEmail ?? '');
  const [fieldError, setFieldError] = useState<string | undefined>();
  const [feedback, setFeedback] = useState<{
    kind: 'success' | 'error';
    message: string;
  } | null>(null);
  const [sending, setSending] = useState(false);
  const [cooldown, setCooldown] = useState(0);

  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = window.setInterval(() => {
      setCooldown((prev) => (prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [cooldown]);

  async function handleResend(e: FormEvent) {
    e.preventDefault();
    setFeedback(null);

    const parsed = resendVerificationSchema.safeParse({ email });
    if (!parsed.success) {
      setFieldError(parsed.error.issues[0]?.message ?? 'Enter a valid email address');
      return;
    }

    setFieldError(undefined);
    setSending(true);
    try {
      const res = await apiClient.resendVerification(parsed.data);
      setPendingVerificationEmail(parsed.data.email);
      setFeedback({ kind: 'success', message: res.message });
      setCooldown(RESEND_COOLDOWN_SECONDS);
    } catch (err) {
      if (err instanceof ApiClientError) {
        setFeedback({ kind: 'error', message: err.message });
      } else {
        setFeedback({
          kind: 'error',
          message: 'Unable to resend verification email right now.',
        });
      }
    } finally {
      setSending(false);
    }
  }

  return (
    <main className="mx-auto flex min-h-[calc(100vh-4rem)] max-w-md items-center px-4 py-10 sm:px-6">
      <div className="broadcast-card w-full p-6 sm:p-8">
        <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-emerald-500/15 text-emerald-400 ring-1 ring-emerald-500/30">
          <MailCheck className="h-6 w-6" />
        </div>

        <h1 className="mt-4 font-display text-2xl font-bold text-white">
          Verify your email address
        </h1>
        <p className="mt-2 text-sm leading-relaxed text-slate-300">
          We sent a single-use verification link{' '}
          {pendingVerificationEmail ? (
            <>
              to <strong className="text-white">{pendingVerificationEmail}</strong>
            </>
          ) : (
            'to your email address'
          )}
          . Click the link in your inbox to unlock full Krikbuzz Live access.
        </p>

        <div className="mt-4 rounded-xl border border-white/10 bg-pitch-950 p-3.5 text-xs text-slate-400">
          Unverified accounts hold a restricted pre-verification token only and cannot access
          protected match features until verified.
        </div>

        {feedback && (
          <div
            role="status"
            className={`mt-5 flex items-start gap-2.5 rounded-xl border p-3.5 text-sm ${
              feedback.kind === 'success'
                ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-200'
                : 'border-red-500/35 bg-red-500/10 text-red-200'
            }`}
          >
            {feedback.kind === 'success' ? (
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
            ) : (
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-400" />
            )}
            <span>{feedback.message}</span>
          </div>
        )}

        <form onSubmit={handleResend} noValidate className="mt-6 space-y-4">
          <AuthFormField
            id="resend-email"
            label="Email address"
            type="email"
            value={email}
            onChange={(val) => {
              setEmail(val);
              if (fieldError) setFieldError(undefined);
            }}
            placeholder="you@example.com"
            autoComplete="email"
            error={fieldError}
            disabled={sending}
          />

          <button
            type="submit"
            disabled={sending || cooldown > 0}
            className="inline-flex w-full items-center justify-center gap-2 rounded-xl border border-emerald-500/35 bg-emerald-500/15 px-5 py-3 text-sm font-semibold text-emerald-200 transition hover:bg-emerald-500/25 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {sending ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                Sending verification link...
              </>
            ) : cooldown > 0 ? (
              <>
                <RefreshCw className="h-4 w-4" />
                Resend available in {cooldown}s
              </>
            ) : (
              <>
                <RefreshCw className="h-4 w-4" />
                Resend verification email
              </>
            )}
          </button>
        </form>

        <div className="mt-6 flex items-center justify-between border-t border-white/10 pt-5 text-xs text-slate-400">
          <Link to="/login" className="font-semibold text-emerald-400 hover:text-emerald-300">
            Back to Sign in
          </Link>
          <Link to="/signup" className="hover:text-slate-200">
            Use a different email
          </Link>
        </div>
      </div>
    </main>
  );
}
