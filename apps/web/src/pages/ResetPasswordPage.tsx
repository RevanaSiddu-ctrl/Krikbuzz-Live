import { FormEvent, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { AlertCircle, ArrowRight, CheckCircle2, KeyRound, Loader2 } from 'lucide-react';
import { resetPasswordFormSchema } from '@krikbuzz/shared';
import { AuthFormField } from '../components/AuthFormField';
import { ApiClientError, apiClient } from '../lib/api';

export function ResetPasswordPage() {
  const [searchParams] = useSearchParams();
  const token = searchParams.get('token')?.trim() ?? '';

  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [serverError, setServerError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setServerError(null);

    if (!token) {
      setServerError('Reset token is missing from the URL. Request a new reset link.');
      return;
    }

    const parsed = resetPasswordFormSchema.safeParse({ password, confirmPassword });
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
      const res = await apiClient.resetPassword({
        token,
        password: parsed.data.password,
        confirmPassword: parsed.data.confirmPassword,
      });
      setSuccessMessage(res.message);
    } catch (err) {
      if (err instanceof ApiClientError) {
        setServerError(err.message);
      } else {
        setServerError('Unable to reset password right now.');
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main className="mx-auto flex min-h-[calc(100vh-4rem)] max-w-md items-center px-4 py-10 sm:px-6">
      <div className="broadcast-card w-full p-6 sm:p-8">
        <div className="space-y-2">
          <div className="inline-flex items-center gap-1.5 rounded-full border border-amber-500/30 bg-amber-500/10 px-2.5 py-1 text-[11px] font-medium text-amber-300">
            <KeyRound className="h-3.5 w-3.5" />
            Set New Password
          </div>
          <h1 className="font-display text-2xl font-bold text-white">
            Reset your password
          </h1>
          <p className="text-sm text-slate-400">
            Choose a strong password of at least 8 characters.
          </p>
        </div>

        {!token && (
          <div
            role="alert"
            className="mt-5 flex items-start gap-2.5 rounded-xl border border-red-500/35 bg-red-500/10 p-3.5 text-sm text-red-200"
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-400" />
            <span>Reset token is missing. Please request a new password reset link.</span>
          </div>
        )}

        {serverError && (
          <div
            role="alert"
            className="mt-5 flex items-start gap-2.5 rounded-xl border border-red-500/35 bg-red-500/10 p-3.5 text-sm text-red-200"
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-400" />
            <span>{serverError}</span>
          </div>
        )}

        {successMessage ? (
          <div className="mt-6 space-y-4">
            <div
              role="status"
              className="flex items-start gap-2.5 rounded-xl border border-emerald-500/35 bg-emerald-500/10 p-4 text-sm text-emerald-200"
            >
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
              <span>{successMessage}</span>
            </div>
            <Link
              to="/login"
              className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-500 px-5 py-3 text-sm font-semibold text-pitch-950 shadow-emeraldGlow transition hover:bg-emerald-400"
            >
              Sign in with new password
              <ArrowRight className="h-4 w-4" />
            </Link>
          </div>
        ) : (
          <form onSubmit={handleSubmit} noValidate className="mt-6 space-y-4">
            <AuthFormField
              id="new-password"
              label="New password"
              type="password"
              value={password}
              onChange={(val) => {
                setPassword(val);
                if (fieldErrors.password)
                  setFieldErrors((prev) => ({ ...prev, password: '' }));
              }}
              placeholder="Minimum 8 characters"
              autoComplete="new-password"
              error={fieldErrors.password}
              disabled={submitting || !token}
            />

            <AuthFormField
              id="confirm-new-password"
              label="Confirm new password"
              type="password"
              value={confirmPassword}
              onChange={(val) => {
                setConfirmPassword(val);
                if (fieldErrors.confirmPassword)
                  setFieldErrors((prev) => ({ ...prev, confirmPassword: '' }));
              }}
              placeholder="Re-enter your new password"
              autoComplete="new-password"
              error={fieldErrors.confirmPassword}
              disabled={submitting || !token}
            />

            <button
              type="submit"
              disabled={submitting || !token}
              className="mt-2 inline-flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-500 px-5 py-3 text-sm font-semibold text-pitch-950 shadow-emeraldGlow transition hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {submitting ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Updating password...
                </>
              ) : (
                <>
                  Update password
                  <ArrowRight className="h-4 w-4" />
                </>
              )}
            </button>
          </form>
        )}

        <p className="mt-6 border-t border-white/10 pt-5 text-center text-sm text-slate-400">
          Need a new reset link?{' '}
          <Link
            to="/forgot-password"
            className="font-semibold text-emerald-400 transition hover:text-emerald-300"
          >
            Request reset
          </Link>
        </p>
      </div>
    </main>
  );
}
