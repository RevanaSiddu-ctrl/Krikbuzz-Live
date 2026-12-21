import { FormEvent, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { AlertCircle, ArrowRight, Loader2, UserPlus } from 'lucide-react';
import { signupSchema } from '@krikbuzz/shared';
import { AuthFormField } from '../components/AuthFormField';
import { useAuth } from '../context/AuthContext';
import { ApiClientError } from '../lib/api';

export function SignupPage() {
  const { user, signup } = useAuth();
  const navigate = useNavigate();

  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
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

    const parsed = signupSchema.safeParse({ name, email, password });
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
      navigate('/', { replace: true });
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
    <main className="mx-auto flex min-h-[calc(100vh-4rem)] max-w-md items-center px-4 py-10 sm:px-6">
      <div className="broadcast-card w-full p-6 sm:p-8">
        <div className="space-y-2">
          <div className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 text-[11px] font-medium text-emerald-300">
            <UserPlus className="h-3.5 w-3.5" />
            Fan Account Registration
          </div>
          <h1 className="font-display text-2xl font-bold text-white">
            Join Krikbuzz Live
          </h1>
          <p className="text-sm text-slate-400">
            Create your fan pass. Public registration always provisions a standard{' '}
            <code className="text-emerald-300">fan</code> role.
          </p>
        </div>

        {serverError && (
          <div
            role="alert"
            className="mt-5 flex items-start gap-2.5 rounded-xl border border-red-500/35 bg-red-500/10 p-3.5 text-sm text-red-200"
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-400" />
            <span>{serverError}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} noValidate className="mt-6 space-y-4">
          <AuthFormField
            id="name"
            label="Display name"
            type="text"
            value={name}
            onChange={(val) => {
              setName(val);
              if (fieldErrors.name) setFieldErrors((prev) => ({ ...prev, name: '' }));
            }}
            placeholder="e.g. Rohit Sharma Fan"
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
            hint="Hashed with Argon2id before storage. Never stored in plain text."
            error={fieldErrors.password}
            disabled={submitting}
          />

          <button
            type="submit"
            disabled={submitting}
            className="mt-2 inline-flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-500 px-5 py-3 text-sm font-semibold text-pitch-950 shadow-emeraldGlow transition hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {submitting ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                Creating account...
              </>
            ) : (
              <>
                Create Fan Account
                <ArrowRight className="h-4 w-4" />
              </>
            )}
          </button>
        </form>

        <p className="mt-6 border-t border-white/10 pt-5 text-center text-sm text-slate-400">
          Already have an account?{' '}
          <Link
            to="/login"
            className="font-semibold text-emerald-400 transition hover:text-emerald-300"
          >
            Sign in instead
          </Link>
        </p>
      </div>
    </main>
  );
}
