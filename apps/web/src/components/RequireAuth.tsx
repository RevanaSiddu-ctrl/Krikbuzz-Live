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
          className="flex items-center gap-3 rounded-xl border border-slate-200 bg-white px-5 py-3.5 text-sm text-slate-600 shadow-sm"
        >
          <RefreshCw className="h-4 w-4 animate-spin text-emerald-600" />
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
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-red-50 text-red-600 ring-1 ring-red-200">
            <ShieldAlert className="h-6 w-6" />
          </div>
          <h1 className="mt-4 font-display text-2xl font-bold text-slate-900">
            Admin access required
          </h1>
          <p className="mt-2 text-sm text-slate-600">
            Your account (<code className="text-emerald-700">{user.role}</code>) does not
            have permission to access match administration tools.
          </p>
          <Link
            to="/matches"
            className="mt-6 inline-flex items-center justify-center rounded-xl bg-emerald-600 px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-emerald-700"
          >
            Back to Matches
          </Link>
        </div>
      </main>
    );
  }

  return <>{children}</>;
}
