import React from 'react';
import { Link, Navigate, useLocation } from 'react-router-dom';
import { RefreshCw, ShieldAlert } from 'lucide-react';
import type { UserRole } from '@krikbuzz/shared';
import { useAuth } from '../context/AuthContext';

interface RequireAuthProps {
  children: React.ReactNode;
  allowedRoles?: UserRole[];
}

export function RequireAuth({ children, allowedRoles }: RequireAuthProps) {
  const { user, isInitializing } = useAuth();
  const location = useLocation();

  if (isInitializing) {
    return (
      <main className="mx-auto flex min-h-[calc(100vh-4rem)] max-w-6xl items-center justify-center px-4">
        <div
          role="status"
          className="flex items-center gap-3 rounded-2xl border border-white/10 bg-pitch-900 px-5 py-3.5 text-sm text-slate-300"
        >
          <RefreshCw className="h-4 w-4 animate-spin text-emerald-400" />
          Verifying broadcast session...
        </div>
      </main>
    );
  }

  if (!user) {
    return <Navigate to="/login" state={{ from: location }} replace />;
  }

  if (allowedRoles && !allowedRoles.includes(user.role)) {
    return (
      <main className="mx-auto max-w-xl px-4 py-12 sm:px-6">
        <div className="broadcast-card p-6 text-center sm:p-8">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-red-500/15 text-red-400 ring-1 ring-red-500/35">
            <ShieldAlert className="h-6 w-6" />
          </div>
          <h1 className="mt-4 font-display text-2xl font-bold text-white">
            Admin access required
          </h1>
          <p className="mt-2 text-sm text-slate-300">
            Your account (<code className="text-emerald-300">{user.role}</code>) does not
            have permission to access match administration tools.
          </p>
          <Link
            to="/matches"
            className="mt-6 inline-flex items-center justify-center rounded-xl bg-emerald-500 px-5 py-2.5 text-sm font-semibold text-pitch-950 transition hover:bg-emerald-400"
          >
            Back to Matches
          </Link>
        </div>
      </main>
    );
  }

  return <>{children}</>;
}
