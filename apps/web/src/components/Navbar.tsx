import { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { Download, LogOut, Menu, Radio, ShieldCheck, User, WifiOff, X } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { apiClient } from '../lib/api';
import { usePwaInstallPrompt } from '../lib/pwa';

export function Navbar() {
  const { user, logout } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [isBrowserOffline, setIsBrowserOffline] = useState(
    typeof navigator !== 'undefined' ? !navigator.onLine : false,
  );
  const [apiOnline, setApiOnline] = useState<'checking' | 'online' | 'offline'>('checking');
  const { canInstall, triggerInstall } = usePwaInstallPrompt();

  useEffect(() => {
    const goOnline = () => {
      setIsBrowserOffline(false);
      void apiClient
        .getHealth()
        .then((res) => setApiOnline(res.status === 'ok' ? 'online' : 'offline'))
        .catch(() => setApiOnline('offline'));
    };
    const goOffline = () => {
      setIsBrowserOffline(true);
      setApiOnline('offline');
    };
    window.addEventListener('online', goOnline);
    window.addEventListener('offline', goOffline);
    return () => {
      window.removeEventListener('online', goOnline);
      window.removeEventListener('offline', goOffline);
    };
  }, []);

  useEffect(() => {
    let mounted = true;
    if (isBrowserOffline) {
      setApiOnline('offline');
      return;
    }
    apiClient
      .getHealth()
      .then((res) => {
        if (mounted) {
          setApiOnline(res.status === 'ok' ? 'online' : 'offline');
        }
      })
      .catch(() => {
        if (mounted) {
          setApiOnline('offline');
        }
      });

    return () => {
      mounted = false;
    };
  }, [isBrowserOffline, location.pathname]);

  useEffect(() => {
    setMobileMenuOpen(false);
  }, [location.pathname]);

  function handleLogout() {
    logout();
    navigate('/login', { replace: true });
  }

  return (
    <header className="sticky top-0 z-40 border-b border-slate-200 bg-white/95 backdrop-blur">
      <div className="mx-auto flex h-14 max-w-7xl items-center justify-between px-4 sm:px-6">
        <Link
          to={user ? '/matches' : '/login'}
          className="group flex items-center gap-2.5 focus:outline-none"
          aria-label="Krikbuzz Live home"
        >
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-600 text-white">
            <Radio className="h-4 w-4" />
          </div>
          <div className="flex items-center gap-2">
            <span className="font-display text-base font-bold tracking-tight text-slate-900">
              KRIKBUZZ
            </span>
            <span className="rounded bg-emerald-50 px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wider text-emerald-700 ring-1 ring-emerald-200">
              LIVE
            </span>
          </div>
        </Link>

        {/* Desktop Nav */}
        <nav className="hidden items-center gap-3 md:flex" aria-label="Primary navigation">
          {user && (
            <>
              <Link
                to="/matches"
                className={`rounded-lg px-3 py-1.5 text-sm font-medium transition ${
                  location.pathname === '/' || location.pathname.startsWith('/matches')
                    ? 'bg-slate-100 text-slate-900'
                    : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                }`}
              >
                Matches
              </Link>
              {user.role === 'admin' && (
                <Link
                  to="/admin"
                  className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium transition ${
                    location.pathname.startsWith('/admin')
                      ? 'bg-amber-50 text-amber-800 ring-1 ring-amber-200'
                      : 'text-amber-700 hover:bg-amber-50'
                  }`}
                >
                  <ShieldCheck className="h-4 w-4" />
                  Admin
                </Link>
              )}
            </>
          )}

          {canInstall && (
            <button
              type="button"
              onClick={() => void triggerInstall()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-700 transition hover:bg-emerald-100"
            >
              <Download className="h-3.5 w-3.5" />
              Install App
            </button>
          )}

          <div
            className="flex items-center gap-2 rounded-full border border-slate-200 bg-slate-50 px-3 py-1 text-xs"
            title="Live backend /api/health status"
          >
            {isBrowserOffline || apiOnline === 'offline' ? (
              <WifiOff className="h-3.5 w-3.5 text-red-600" />
            ) : (
              <span
                className={`h-2 w-2 rounded-full ${
                  apiOnline === 'online' ? 'bg-emerald-500 animate-pulse' : 'bg-amber-500'
                }`}
              />
            )}
            <span className="font-mono text-slate-600">
              {isBrowserOffline
                ? 'OFFLINE'
                : `API: ${
                    apiOnline === 'online'
                      ? 'ONLINE'
                      : apiOnline === 'offline'
                        ? 'OFFLINE'
                        : 'CHECKING'
                  }`}
            </span>
          </div>

          {user ? (
            <div className="flex items-center gap-2.5">
              <Link
                to="/account"
                className="flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 transition hover:border-slate-300"
                title="Open Account & RBAC Verification Console"
              >
                {user.role === 'admin' ? (
                  <ShieldCheck className="h-4 w-4 text-amber-600" />
                ) : (
                  <User className="h-4 w-4 text-emerald-600" />
                )}
                <span className="text-sm font-medium text-slate-900">{user.name}</span>
                <span
                  className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase ${
                    user.role === 'admin'
                      ? 'bg-amber-50 text-amber-700 ring-1 ring-amber-200'
                      : 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200'
                  }`}
                >
                  {user.role}
                </span>
              </Link>
              <button
                type="button"
                onClick={handleLogout}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-sm font-medium text-slate-700 transition hover:border-red-200 hover:bg-red-50 hover:text-red-700"
              >
                <LogOut className="h-4 w-4" />
                Sign out
              </button>
            </div>
          ) : (
            <div className="flex items-center gap-2.5">
              <Link
                to="/login"
                className={`rounded-lg px-4 py-2 text-sm font-medium transition ${
                  location.pathname === '/login'
                    ? 'bg-slate-100 text-slate-900'
                    : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                }`}
              >
                Sign in
              </Link>
              <Link
                to="/signup"
                className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white transition hover:bg-emerald-700"
              >
                Join as Fan
              </Link>
            </div>
          )}
        </nav>

        {/* Mobile menu toggle */}
        <button
          type="button"
          onClick={() => setMobileMenuOpen((prev) => !prev)}
          className="inline-flex items-center justify-center rounded-lg border border-slate-200 bg-white p-2 text-slate-600 transition hover:text-slate-900 md:hidden"
          aria-expanded={mobileMenuOpen}
          aria-label="Toggle navigation menu"
        >
          {mobileMenuOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
        </button>
      </div>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="border-t border-slate-200 bg-white px-4 py-4 md:hidden">
          <div className="flex flex-col gap-3">
            {user && (
              <>
                <Link
                  to="/matches"
                  className="flex items-center justify-between rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-sm font-medium text-slate-900"
                >
                  <span>Live Matches</span>
                  <span className="font-mono text-xs text-emerald-700">Browse →</span>
                </Link>
                {user.role === 'admin' && (
                  <Link
                    to="/admin"
                    className="flex items-center justify-between rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-sm font-medium text-amber-800"
                  >
                    <span>Admin Match Director</span>
                    <ShieldCheck className="h-4 w-4 text-amber-600" />
                  </Link>
                )}
              </>
            )}

            {canInstall && (
              <button
                type="button"
                onClick={() => void triggerInstall()}
                className="flex w-full items-center justify-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-sm font-semibold text-emerald-700"
              >
                <Download className="h-4 w-4" />
                Install Krikbuzz App
              </button>
            )}

            <div className="flex items-center justify-between rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs">
              <span className="text-slate-500">Backend Health</span>
              <span className="flex items-center gap-2 font-mono text-slate-700">
                <span
                  className={`h-2 w-2 rounded-full ${
                    apiOnline === 'online'
                      ? 'bg-emerald-500'
                      : apiOnline === 'offline'
                        ? 'bg-red-500'
                        : 'bg-amber-500'
                  }`}
                />
                {apiOnline.toUpperCase()}
              </span>
            </div>

            {user ? (
              <>
                <Link
                  to="/account"
                  className="flex items-center justify-between rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5"
                >
                  <div>
                    <p className="text-sm font-semibold text-slate-900">{user.name}</p>
                    <p className="text-xs text-slate-500">{user.email}</p>
                  </div>
                  <span
                    className={`rounded px-2 py-0.5 font-mono text-[10px] font-semibold uppercase ${
                      user.role === 'admin'
                        ? 'bg-amber-50 text-amber-700 ring-1 ring-amber-200'
                        : 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200'
                    }`}
                  >
                    {user.role}
                  </span>
                </Link>
                <button
                  type="button"
                  onClick={handleLogout}
                  className="flex w-full items-center justify-center gap-2 rounded-xl border border-red-200 bg-red-50 px-4 py-2.5 text-sm font-medium text-red-700"
                >
                  <LogOut className="h-4 w-4" />
                  Sign out
                </button>
              </>
            ) : (
              <div className="grid grid-cols-2 gap-2.5">
                <Link
                  to="/login"
                  className="flex items-center justify-center rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-medium text-slate-900"
                >
                  Sign in
                </Link>
                <Link
                  to="/signup"
                  className="flex items-center justify-center rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white"
                >
                  Join as Fan
                </Link>
              </div>
            )}
          </div>
        </div>
      )}
    </header>
  );
}
