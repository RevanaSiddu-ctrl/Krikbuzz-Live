import { Suspense, lazy } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { RefreshCw } from 'lucide-react';
import { ErrorBoundary } from './components/ErrorBoundary';
import { Navbar } from './components/Navbar';
import { RequireAuth } from './components/RequireAuth';
import { AuthProvider } from './context/AuthContext';
import { LoginPage } from './pages/LoginPage';
import { MatchesPage } from './pages/MatchesPage';
import { LandingPage } from './pages/LandingPage';
import { SignupPage } from './pages/SignupPage';
import { VerifyPendingPage } from './pages/VerifyPendingPage';
import { VerifyEmailPage } from './pages/VerifyEmailPage';
import { ForgotPasswordPage } from './pages/ForgotPasswordPage';
import { ResetPasswordPage } from './pages/ResetPasswordPage';

const MatchDetailPage = lazy(() =>
  import('./pages/MatchDetailPage').then((m) => ({ default: m.MatchDetailPage })),
);
const AdminPage = lazy(() =>
  import('./pages/AdminPage').then((m) => ({ default: m.AdminPage })),
);
const DevAuthTestPage = lazy(() =>
  import('./pages/DevAuthTestPage').then((m) => ({ default: m.DevAuthTestPage })),
);

function RouteLoadingFallback() {
  return (
    <main className="mx-auto flex min-h-[calc(100vh-4rem)] max-w-6xl items-center justify-center px-4">
      <div
        role="status"
        className="flex items-center gap-3 rounded-xl border border-[#1F2D21] bg-[#111612] px-5 py-3.5 text-sm text-zinc-300 shadow-2xl"
      >
        <RefreshCw className="h-4 w-4 animate-spin text-[#A3E635]" />
        Loading view...
      </div>
    </main>
  );
}

export function AppRoutes() {
  return (
    <div className="min-h-screen overflow-x-hidden bg-[#0B0E0C] text-zinc-100">
      <Navbar />
      <ErrorBoundary>
        <Suspense fallback={<RouteLoadingFallback />}>
          <Routes>
            <Route
              path="/"
              element={
                <RequireAuth>
                  <MatchesPage />
                </RequireAuth>
              }
            />
            <Route
              path="/matches"
              element={
                <RequireAuth>
                  <MatchesPage />
                </RequireAuth>
              }
            />
            <Route
              path="/matches/:matchId"
              element={
                <RequireAuth>
                  <MatchDetailPage />
                </RequireAuth>
              }
            />
            <Route
              path="/account"
              element={
                <RequireAuth>
                  <LandingPage />
                </RequireAuth>
              }
            />
            <Route
              path="/admin"
              element={
                <RequireAuth allowedRoles={['admin']}>
                  <AdminPage />
                </RequireAuth>
              }
            />
            <Route
              path="/dev/rbac"
              element={
                <RequireAuth>
                  <DevAuthTestPage />
                </RequireAuth>
              }
            />
            <Route path="/login" element={<LoginPage />} />
            <Route path="/signup" element={<SignupPage />} />
            <Route path="/verify-pending" element={<VerifyPendingPage />} />
            <Route path="/verify-email" element={<VerifyEmailPage />} />
            <Route path="/forgot-password" element={<ForgotPasswordPage />} />
            <Route path="/reset-password" element={<ResetPasswordPage />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </Suspense>
      </ErrorBoundary>
    </div>
  );
}

export default function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <AppRoutes />
      </AuthProvider>
    </BrowserRouter>
  );
}
