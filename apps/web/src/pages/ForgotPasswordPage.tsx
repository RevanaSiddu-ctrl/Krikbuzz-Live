import { FormEvent, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertCircle, ArrowRight, CheckCircle2, KeyRound, Loader2 } from 'lucide-react';
import { forgotPasswordSchema } from '@krikbuzz/shared';
import { AuthFormField } from '../components/AuthFormField';
import { ApiClientError, apiClient } from '../lib/api';

export function ForgotPasswordPage() {
  const [email, setEmail] = useState('');
  const [fieldError, setFieldError] = useState<string | undefined>();
  const [submitting, setSubmitting] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);
  const [submittedMessage, setSubmittedMessage] = useState<string | null>(null);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setServerError(null);
    setSubmittedMessage(null);

    const parsed = forgotPasswordSchema.safeParse({ email });
    if (!parsed.success) {
      setFieldError(parsed.error.issues[0]?.message ?? 'Enter a valid email address');
      return;
    }

    setFieldError(undefined);
    setSubmitting(true);
    try {
      const res = await apiClient.forgotPassword(parsed.data);
      setSubmittedMessage(res.message);
    } catch (err) {
      if (err instanceof ApiClientError) {
        setServerError(err.message);
      } else {
        setServerError('Unable to process password reset request right now.');
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main className="mx-auto flex min-h-[calc(100vh-4rem)] max-w-md items-center px-4 py-10 sm:px-6">
      <div className="broadcast-card w-full p-6 sm:p-8">
        <div className="space-y-2">
          <div className="inline-flex items-center gap-1.5 rounded-full border border-amber-200 bg-amber-50 px-2.5 py-1 text-[11px] font-medium text-amber-800">
            <KeyRound className="h-3.5 w-3.5" />
            Account Recovery
          </div>
          <h1 className="font-display text-2xl font-bold text-slate-900">
            Forgot your password?
          </h1>
          <p className="text-sm text-slate-500">
            Enter your email address and we&apos;ll send a single-use password reset link if an
            account exists.
          </p>
        </div>

        {serverError && (
          <div
            role="alert"
            className="mt-5 flex items-start gap-2.5 rounded-xl border border-red-200 bg-red-50 p-3.5 text-sm text-red-700"
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
            <span>{serverError}</span>
          </div>
        )}

        {submittedMessage && (
          <div
            role="status"
            className="mt-5 flex items-start gap-2.5 rounded-xl border border-emerald-200 bg-emerald-50 p-3.5 text-sm text-emerald-800"
          >
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
            <span>{submittedMessage}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} noValidate className="mt-6 space-y-4">
          <AuthFormField
            id="forgot-email"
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
            disabled={submitting}
          />

          <button
            type="submit"
            disabled={submitting}
            className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-600 px-5 py-3 text-sm font-semibold text-white transition hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {submitting ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                Sending reset link...
              </>
            ) : (
              <>
                Send reset link
                <ArrowRight className="h-4 w-4" />
              </>
            )}
          </button>
        </form>

        <p className="mt-6 border-t border-slate-200 pt-5 text-center text-sm text-slate-500">
          Remembered your password?{' '}
          <Link
            to="/login"
            className="font-semibold text-emerald-700 transition hover:text-emerald-800"
          >
            Back to Sign in
          </Link>
        </p>
      </div>
    </main>
  );
}
