import { FormEvent, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertCircle, ArrowRight, CheckCircle2, Loader2 } from 'lucide-react';
import { forgotPasswordSchema } from '@krikbuzz/shared';
import { AuthBroadcastLayout } from '../components/AuthBroadcastLayout';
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
    <AuthBroadcastLayout
      eyebrow="Account Recovery"
      title="Forgot your password?"
      subtitle="Enter your email address and we'll send a single-use password reset link if an account exists."
      stepTag="03 / ACCOUNT RECOVERY"
    >
      {serverError && (
        <div
          role="alert"
          className="mb-5 flex items-start gap-2.5 rounded-xl border border-red-500/30 bg-red-500/10 p-3.5 text-sm text-red-200"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-400" />
          <span>{serverError}</span>
        </div>
      )}

      {submittedMessage && (
        <div
          role="status"
          className="mb-5 flex items-start gap-2.5 rounded-xl border border-[#A3E635]/30 bg-[#A3E635]/10 p-3.5 text-sm text-[#D9F99D]"
        >
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[#A3E635]" />
          <span>{submittedMessage}</span>
        </div>
      )}

      <form onSubmit={handleSubmit} noValidate className="space-y-4">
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
          className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-[#A3E635] px-5 py-3 text-sm font-semibold text-[#0B0E0C] transition hover:bg-[#B4F04E] disabled:cursor-not-allowed disabled:opacity-60"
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

      <p className="mt-6 border-t border-[#1D231E] pt-5 text-center text-xs text-zinc-400">
        Remembered your password?{' '}
        <Link
          to="/login"
          className="font-semibold text-[#A3E635] transition hover:text-[#BEF264]"
        >
          Back to Sign in
        </Link>
      </p>
    </AuthBroadcastLayout>
  );
}
