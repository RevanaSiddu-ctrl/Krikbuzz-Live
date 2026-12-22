import { useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { AlertCircle, ArrowRight, CheckCircle2, Loader2 } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { ApiClientError } from '../lib/api';

type VerifyState =
  | { status: 'verifying' }
  | { status: 'success'; message: string; email: string }
  | { status: 'error'; message: string };

export function VerifyEmailPage() {
  const [searchParams] = useSearchParams();
  const token = searchParams.get('token')?.trim() ?? '';
  const { completeEmailVerification } = useAuth();

  const attemptedTokenRef = useRef<string | null>(null);
  const [state, setState] = useState<VerifyState>(() =>
    token
      ? { status: 'verifying' }
      : {
          status: 'error',
          message: 'Verification token is missing from the link.',
        },
  );

  useEffect(() => {
    if (!token) {
      setState({
        status: 'error',
        message: 'Verification token is missing from the link.',
      });
      return;
    }

    // Prevent React StrictMode double-mount from consuming the single-use token twice
    if (attemptedTokenRef.current === token) {
      return;
    }
    attemptedTokenRef.current = token;

    setState({ status: 'verifying' });
    completeEmailVerification(token)
      .then((res) => {
        setState({
          status: 'success',
          message: res.message,
          email: res.user.email,
        });
      })
      .catch((err) => {
        if (err instanceof ApiClientError) {
          setState({ status: 'error', message: err.message });
        } else {
          setState({
            status: 'error',
            message: 'Unable to verify your email right now. Please request a new link.',
          });
        }
      });
  }, [token, completeEmailVerification]);

  return (
    <main className="mx-auto flex min-h-[calc(100vh-4rem)] max-w-md items-center px-4 py-10 sm:px-6">
      <div className="broadcast-card w-full p-6 text-center sm:p-8">
        {state.status === 'verifying' && (
          <div className="space-y-4 py-4">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-emerald-500/15 text-emerald-400">
              <Loader2 className="h-6 w-6 animate-spin" />
            </div>
            <h1 className="font-display text-2xl font-bold text-white">
              Verifying your email...
            </h1>
            <p className="text-sm text-slate-400">
              Validating your single-use verification link with Krikbuzz Live.
            </p>
          </div>
        )}

        {state.status === 'success' && (
          <div className="space-y-4">
            <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-emerald-500/15 text-emerald-400 ring-1 ring-emerald-500/30">
              <CheckCircle2 className="h-7 w-7" />
            </div>
            <h1 className="font-display text-2xl font-bold text-white">
              Email verified!
            </h1>
            <p className="text-sm leading-relaxed text-slate-300">
              {state.message} Verified for{' '}
              <strong className="text-white">{state.email}</strong>.
            </p>
            <div className="flex flex-col gap-2.5 pt-3">
              <Link
                to="/matches"
                className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-500 px-5 py-3 text-sm font-semibold text-pitch-950 shadow-emeraldGlow transition hover:bg-emerald-400"
              >
                Continue to Match Centre
                <ArrowRight className="h-4 w-4" />
              </Link>
              <Link
                to="/login"
                className="inline-flex w-full items-center justify-center rounded-xl border border-white/10 px-5 py-2.5 text-sm font-medium text-slate-300 transition hover:text-white"
              >
                Go to Sign in
              </Link>
            </div>
          </div>
        )}

        {state.status === 'error' && (
          <div className="space-y-4">
            <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-red-500/15 text-red-400 ring-1 ring-red-500/30">
              <AlertCircle className="h-7 w-7" />
            </div>
            <h1 className="font-display text-2xl font-bold text-white">
              Verification link invalid
            </h1>
            <p className="text-sm leading-relaxed text-red-200">{state.message}</p>
            <div className="flex flex-col gap-2.5 pt-3">
              <Link
                to="/verify-pending"
                className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-500 px-5 py-3 text-sm font-semibold text-pitch-950 transition hover:bg-emerald-400"
              >
                Request a new verification link
                <ArrowRight className="h-4 w-4" />
              </Link>
              <Link
                to="/login"
                className="inline-flex w-full items-center justify-center rounded-xl border border-white/10 px-5 py-2.5 text-sm font-medium text-slate-300 transition hover:text-white"
              >
                Back to Sign in
              </Link>
            </div>
          </div>
        )}
      </div>
    </main>
  );
}
