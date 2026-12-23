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
    <header className="sticky top-0 z-40 border-b border-slate-800/90 bg-pitch-950/95 backdrop-blur">
      <div className="mx-auto flex h-14 max-w-6xl items-center justify-between px-4 sm:px-6">
        <Link
          to={user ? '/matches' : '/login'}
          className="group flex items-center gap-2.5 focus:outline-none"
          aria-label="Krikbuzz Live home"
        >
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-500 text-pitch-950">
            <Radio className="h-4 w-4" />
          </div>
          <div className="flex items-center gap-2">
            <span className="font-display text-base font-bold tracking-tight text-white">
              KRIKBUZZ
            </span>
            <span className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wider text-emerald-400">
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
                className={`rounded-xl px-3.5 py-2 text-sm font-medium transition ${
                  location.pathname === '/' || location.pathname.startsWith('/matches')
                    ? 'bg-white/10 text-white'
                    : 'text-slate-300 hover:bg-white/5 hover:text-white'
                }`}
              >
                Matches
              </Link>
              {user.role === 'admin' && (
                <Link
                  to="/admin"
                  className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-sm font-medium transition ${
                    location.pathname.startsWith('/admin')
                      ? 'bg-amber-500/20 text-amber-200 ring-1 ring-amber-500/40'
                      : 'text-amber-300 hover:bg-amber-500/10'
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
              className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-500/35 bg-emerald-500/15 px-3 py-1.5 text-xs font-semibold text-emerald-200 transition hover:bg-emerald-500/25"
            >
              <Download className="h-3.5 w-3.5" />
              Install App
            </button>
          )}

          <div
            className="flex items-center gap-2 rounded-full border border-white/10 bg-pitch-900 px-3 py-1.5 text-xs"
            title="Live backend /api/health status"
          >
            {isBrowserOffline || apiOnline === 'offline' ? (
              <WifiOff className="h-3.5 w-3.5 text-red-400" />
            ) : (
              <span
                className={`h-2 w-2 rounded-full ${
                  apiOnline === 'online' ? 'bg-emerald-400 animate-pulse' : 'bg-amber-400'
                }`}
              />
            )}
            <span className="font-mono text-slate-300">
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
                className="flex items-center gap-2 rounded-xl border border-white/10 bg-pitch-900 px-3 py-1.5 transition hover:border-emerald-400/40"
                title="Open Account & RBAC Verification Console"
              >
                {user.role === 'admin' ? (
                  <ShieldCheck className="h-4 w-4 text-amber-400" />
                ) : (
                  <User className="h-4 w-4 text-emerald-400" />
                )}
                <span className="text-sm font-medium text-white">{user.name}</span>
                <span
                  className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase ${
                    user.role === 'admin'
                      ? 'bg-amber-500/15 text-amber-300 ring-1 ring-amber-500/30'
                      : 'bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-500/30'
                  }`}
                >
                  {user.role}
                </span>
              </Link>
              <button
                type="button"
                onClick={handleLogout}
                className="inline-flex items-center gap-1.5 rounded-xl border border-white/10 bg-pitch-850 px-3.5 py-2 text-sm font-medium text-slate-200 transition hover:border-red-500/40 hover:bg-red-500/10 hover:text-red-200"
              >
                <LogOut className="h-4 w-4" />
                Sign out
              </button>
            </div>
          ) : (
            <div className="flex items-center gap-2.5">
              <Link
                to="/login"
                className={`rounded-xl px-4 py-2 text-sm font-medium transition ${
                  location.pathname === '/login'
                    ? 'bg-white/10 text-white'
                    : 'text-slate-300 hover:bg-white/5 hover:text-white'
                }`}
              >
                Sign in
              </Link>
              <Link
                to="/signup"
                className="rounded-xl bg-emerald-500 px-4 py-2 text-sm font-semibold text-pitch-950 shadow-emeraldGlow transition hover:bg-emerald-400"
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
          className="inline-flex items-center justify-center rounded-xl border border-white/10 bg-pitch-900 p-2 text-slate-300 transition hover:text-white md:hidden"
          aria-expanded={mobileMenuOpen}
          aria-label="Toggle navigation menu"
        >
          {mobileMenuOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
        </button>
      </div>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="border-t border-white/10 bg-pitch-900 px-4 py-4 md:hidden">
          <div className="flex flex-col gap-3">
            {user && (
              <>
                <Link
                  to="/matches"
                  className="flex items-center justify-between rounded-xl border border-white/10 bg-pitch-950 px-3.5 py-2.5 text-sm font-medium text-white"
                >
                  <span>Live Matches</span>
                  <span className="font-mono text-xs text-emerald-400">Browse →</span>
                </Link>
                {user.role === 'admin' && (
                  <Link
                    to="/admin"
                    className="flex items-center justify-between rounded-xl border border-amber-500/30 bg-amber-500/10 px-3.5 py-2.5 text-sm font-medium text-amber-200"
                  >
                    <span>Admin Match Director</span>
                    <ShieldCheck className="h-4 w-4 text-amber-400" />
                  </Link>
                )}
              </>
            )}

            {canInstall && (
              <button
                type="button"
                onClick={() => void triggerInstall()}
                className="flex w-full items-center justify-center gap-2 rounded-xl border border-emerald-500/35 bg-emerald-500/15 px-3.5 py-2.5 text-sm font-semibold text-emerald-200"
              >
                <Download className="h-4 w-4" />
                Install Krikbuzz App
              </button>
            )}

            <div className="flex items-center justify-between rounded-xl border border-white/10 bg-pitch-950 px-3 py-2 text-xs">
              <span className="text-slate-400">Backend Health</span>
              <span className="flex items-center gap-2 font-mono text-slate-200">
                <span
                  className={`h-2 w-2 rounded-full ${
                    apiOnline === 'online'
                      ? 'bg-emerald-400'
                      : apiOnline === 'offline'
                        ? 'bg-red-500'
                        : 'bg-amber-400'
                  }`}
                />
                {apiOnline.toUpperCase()}
              </span>
            </div>

            {user ? (
              <>
                <Link
                  to="/account"
                  className="flex items-center justify-between rounded-xl border border-white/10 bg-pitch-950 px-3 py-2.5"
                >
                  <div>
                    <p className="text-sm font-semibold text-white">{user.name}</p>
                    <p className="text-xs text-slate-400">{user.email}</p>
                  </div>
                  <span
                    className={`rounded px-2 py-0.5 font-mono text-[10px] font-semibold uppercase ${
                      user.role === 'admin'
                        ? 'bg-amber-500/15 text-amber-300 ring-1 ring-amber-500/30'
                        : 'bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-500/30'
                    }`}
                  >
                    {user.role}
                  </span>
                </Link>
                <button
                  type="button"
                  onClick={handleLogout}
                  className="flex w-full items-center justify-center gap-2 rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-2.5 text-sm font-medium text-red-200"
                >
                  <LogOut className="h-4 w-4" />
                  Sign out
                </button>
              </>
            ) : (
              <div className="grid grid-cols-2 gap-2.5">
                <Link
                  to="/login"
                  className="flex items-center justify-center rounded-xl border border-white/15 bg-pitch-850 px-4 py-2.5 text-sm font-medium text-white"
                >
                  Sign in
                </Link>
                <Link
                  to="/signup"
                  className="flex items-center justify-center rounded-xl bg-emerald-500 px-4 py-2.5 text-sm font-semibold text-pitch-950"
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
