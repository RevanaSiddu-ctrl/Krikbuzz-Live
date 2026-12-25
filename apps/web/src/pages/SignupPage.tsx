import { FormEvent, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { AlertCircle, ArrowRight, Loader2 } from 'lucide-react';
import { signupFormSchema } from '@krikbuzz/shared';
import { AuthBroadcastLayout } from '../components/AuthBroadcastLayout';
import { AuthFormField } from '../components/AuthFormField';
import { GoogleAuthButton } from '../components/GoogleAuthButton';
import { useAuth } from '../context/AuthContext';
import { ApiClientError } from '../lib/api';

export function SignupPage() {
  const { user, signup } = useAuth();
  const navigate = useNavigate();

  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [serverError, setServerError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (user) {
      navigate('/', { replace: true });
    }
  }, [user, navigate]);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setServerError(null);

    const parsed = signupFormSchema.safeParse({
      name,
      email,
      password,
      confirmPassword,
    });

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
      await signup(parsed.data);
      navigate('/verify-pending', { replace: true });
    } catch (err) {
      if (err instanceof ApiClientError) {
        setServerError(err.message);
        if (err.details) {
          const nextErrors: Record<string, string> = {};
          for (const [k, msgs] of Object.entries(err.details)) {
            if (msgs[0]) nextErrors[k] = msgs[0];
          }
          setFieldErrors(nextErrors);
        }
      } else {
        setServerError('Unable to create account right now. Please try again.');
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <AuthBroadcastLayout
      eyebrow="Fan Account Registration"
      title="Join Krikbuzz Live"
      subtitle="Continue instantly with Google or register with email verification."
      stepTag="02 / FAN REGISTRATION"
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

      <div>
        <GoogleAuthButton
          onSuccessRedirect={() => navigate('/', { replace: true })}
          onErrorMessage={setServerError}
        />
      </div>

      <div className="my-5 flex items-center gap-3">
        <div className="h-px flex-1 bg-[#222823]" />
        <span className="font-mono text-[10px] uppercase tracking-[0.18em] text-zinc-500">
          or sign up with email
        </span>
        <div className="h-px flex-1 bg-[#222823]" />
      </div>

      <form onSubmit={handleSubmit} noValidate className="space-y-3.5">
        <AuthFormField
          id="name"
          label="Full name"
          type="text"
          value={name}
          onChange={(val) => {
            setName(val);
            if (fieldErrors.name) setFieldErrors((prev) => ({ ...prev, name: '' }));
          }}
          placeholder="e.g. Rohit Sharma"
          autoComplete="name"
          error={fieldErrors.name}
          disabled={submitting}
        />

        <AuthFormField
          id="email"
          label="Email address"
          type="email"
          value={email}
          onChange={(val) => {
            setEmail(val);
            if (fieldErrors.email) setFieldErrors((prev) => ({ ...prev, email: '' }));
          }}
          placeholder="fan@example.com"
          autoComplete="email"
          error={fieldErrors.email}
          disabled={submitting}
        />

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
          placeholder="Minimum 8 characters"
          autoComplete="new-password"
          hint="Hashed with Argon2id. We'll email a one-time link to verify ownership."
          error={fieldErrors.password}
          disabled={submitting}
        />

        <AuthFormField
          id="confirmPassword"
          label="Confirm password"
          type="password"
          value={confirmPassword}
          onChange={(val) => {
            setConfirmPassword(val);
            if (fieldErrors.confirmPassword)
              setFieldErrors((prev) => ({ ...prev, confirmPassword: '' }));
          }}
          placeholder="Re-enter your password"
          autoComplete="new-password"
          error={fieldErrors.confirmPassword}
          disabled={submitting}
        />

        <button
          type="submit"
          disabled={submitting}
          className="mt-2 inline-flex w-full items-center justify-center gap-2 rounded-xl bg-[#A3E635] px-5 py-3 text-sm font-semibold text-[#0B0E0C] transition hover:bg-[#B4F04E] disabled:cursor-not-allowed disabled:opacity-60"
        >
          {submitting ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" />
              Sending verification email...
            </>
          ) : (
            <>
              Create Fan Account
              <ArrowRight className="h-4 w-4" />
            </>
          )}
        </button>
      </form>

      <p className="mt-6 border-t border-[#1D231E] pt-5 text-center text-xs text-zinc-400">
        Already have an account?{' '}
        <Link
          to="/login"
          className="font-semibold text-[#A3E635] transition hover:text-[#BEF264]"
        >
          Sign in instead
        </Link>
      </p>
    </AuthBroadcastLayout>
  );
}
