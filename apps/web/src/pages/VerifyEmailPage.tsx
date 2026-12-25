import { useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { AlertCircle, ArrowRight, CheckCircle2, Loader2 } from 'lucide-react';
import { AuthBroadcastLayout } from '../components/AuthBroadcastLayout';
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
    <AuthBroadcastLayout
      eyebrow="Email Verification"
      title={
        state.status === 'verifying'
          ? 'Verifying your email...'
          : state.status === 'success'
            ? 'Email verified!'
            : 'Verification link invalid'
      }
      subtitle={
        state.status === 'verifying'
          ? 'Validating your single-use verification link with Krikbuzz Live.'
          : state.status === 'success'
            ? `${state.message} Verified for ${state.email}.`
            : state.message
      }
      stepTag="06 / VERIFY LINK"
    >
      {state.status === 'verifying' && (
        <div className="flex items-center gap-3 rounded-xl border border-[#222823] bg-[#131814] p-4 text-sm text-zinc-300">
          <Loader2 className="h-5 w-5 animate-spin text-[#A3E635]" />
          <span>Confirming single-use token...</span>
        </div>
      )}

      {state.status === 'success' && (
        <div className="space-y-4">
          <div className="flex items-center gap-3 rounded-xl border border-[#A3E635]/30 bg-[#A3E635]/10 p-4 text-sm text-[#D9F99D]">
            <CheckCircle2 className="h-5 w-5 shrink-0 text-[#A3E635]" />
            <span>Your fan account is verified and ready for live broadcast access.</span>
          </div>
          <div className="flex flex-col gap-2.5">
            <Link
              to="/matches"
              className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-[#A3E635] px-5 py-3 text-sm font-semibold text-[#0B0E0C] transition hover:bg-[#B4F04E]"
            >
              Continue to Match Centre
              <ArrowRight className="h-4 w-4" />
            </Link>
            <Link
              to="/login"
              className="inline-flex w-full items-center justify-center rounded-xl border border-[#262C27] bg-[#141715] px-5 py-2.5 text-sm font-medium text-zinc-200 transition hover:bg-[#1B201C]"
            >
              Go to Sign in
            </Link>
          </div>
        </div>
      )}

      {state.status === 'error' && (
        <div className="space-y-4">
          <div className="flex items-center gap-3 rounded-xl border border-red-500/30 bg-red-500/10 p-4 text-sm text-red-200">
            <AlertCircle className="h-5 w-5 shrink-0 text-red-400" />
            <span>{state.message}</span>
          </div>
          <div className="flex flex-col gap-2.5">
            <Link
              to="/verify-pending"
              className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-[#A3E635] px-5 py-3 text-sm font-semibold text-[#0B0E0C] transition hover:bg-[#B4F04E]"
            >
              Request a new verification link
              <ArrowRight className="h-4 w-4" />
            </Link>
            <Link
              to="/login"
              className="inline-flex w-full items-center justify-center rounded-xl border border-[#262C27] bg-[#141715] px-5 py-2.5 text-sm font-medium text-zinc-200 transition hover:bg-[#1B201C]"
            >
              Back to Sign in
            </Link>
          </div>
        </div>
      )}
    </AuthBroadcastLayout>
  );
}
