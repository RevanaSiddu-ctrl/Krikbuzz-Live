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
    <header className="sticky top-0 z-40 border-b border-[#1A211B] bg-[#0B0E0C]/95 backdrop-blur">
      <div className="mx-auto flex h-14 max-w-7xl items-center justify-between px-4 sm:px-6">
        <Link
          to={user ? '/matches' : '/login'}
          className="group flex items-center gap-2.5 focus:outline-none"
          aria-label="Krikbuzz Live home"
        >
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#A3E635] text-[#0B0E0C]">
            <Radio className="h-4 w-4" />
          </div>
          <div className="flex items-center gap-2">
            <span className="font-display text-base font-bold tracking-tight text-white">
              KrikBuzz
            </span>
            <span className="rounded bg-[#131914] px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wider text-[#A3E635] ring-1 ring-[#263327]">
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
                    ? 'bg-[#172119] text-[#A3E635] ring-1 ring-[#293B2B]'
                    : 'text-zinc-300 hover:bg-[#151C16] hover:text-white'
                }`}
              >
                Matches
              </Link>
              {user.role === 'admin' && (
                <Link
                  to="/admin"
                  className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium transition ${
                    location.pathname.startsWith('/admin')
                      ? 'bg-amber-500/15 text-amber-300 ring-1 ring-amber-500/35'
                      : 'text-amber-400 hover:bg-amber-500/10'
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
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#2C3F2E] bg-[#152017] px-3 py-1.5 text-xs font-semibold text-[#A3E635] transition hover:bg-[#1B2B1E]"
            >
              <Download className="h-3.5 w-3.5" />
              Install App
            </button>
          )}

          <div
            className="flex items-center gap-2 rounded-full border border-[#202721] bg-[#121613] px-3 py-1 text-xs"
            title="Live backend /api/health status"
          >
            {isBrowserOffline || apiOnline === 'offline' ? (
              <WifiOff className="h-3.5 w-3.5 text-red-400" />
            ) : (
              <span
                className={`h-2 w-2 rounded-full ${
                  apiOnline === 'online'
                    ? 'animate-pulse bg-[#A3E635]'
                    : 'bg-amber-500'
                }`}
              />
            )}
            <span className="font-mono text-zinc-400">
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
                className="flex items-center gap-2 rounded-lg border border-[#222B23] bg-[#121713] px-3 py-1.5 transition hover:border-[#344536]"
                title="Open Profile"
              >
                {user.role === 'admin' ? (
                  <ShieldCheck className="h-4 w-4 text-amber-400" />
                ) : (
                  <User className="h-4 w-4 text-[#A3E635]" />
                )}
                <span className="text-sm font-medium text-white">{user.name}</span>
                <span
                  className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase ${
                    user.role === 'admin'
                      ? 'bg-amber-500/15 text-amber-300 ring-1 ring-amber-500/35'
                      : 'bg-[#172318] text-[#A3E635] ring-1 ring-[#2B3F2D]'
                  }`}
                >
                  {user.role}
                </span>
              </Link>
              <button
                type="button"
                onClick={handleLogout}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#242D25] bg-[#121713] px-3 py-1.5 text-sm font-medium text-zinc-300 transition hover:border-red-500/40 hover:bg-red-500/10 hover:text-red-300"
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
                    ? 'bg-[#171D18] text-white'
                    : 'text-zinc-300 hover:bg-[#171D18] hover:text-white'
                }`}
              >
                Sign in
              </Link>
              <Link
                to="/signup"
                className="rounded-lg bg-[#A3E635] px-4 py-2 text-sm font-semibold text-[#0B0E0C] transition hover:bg-[#B4F04E]"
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
          className="inline-flex items-center justify-center rounded-lg border border-[#222923] bg-[#121613] p-2 text-zinc-300 transition hover:text-white md:hidden"
          aria-expanded={mobileMenuOpen}
          aria-label="Toggle navigation menu"
        >
          {mobileMenuOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
        </button>
      </div>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="border-t border-[#1A211B] bg-[#0B0E0C] px-4 py-4 md:hidden">
          <div className="flex flex-col gap-3">
            {user && (
              <>
                <Link
                  to="/matches"
                  className="flex items-center justify-between rounded-xl border border-[#222C23] bg-[#131914] px-3.5 py-2.5 text-sm font-medium text-white"
                >
                  <span>Live Matches</span>
                  <span className="font-mono text-xs text-[#A3E635]">Browse →</span>
                </Link>
                {user.role === 'admin' && (
                  <Link
                    to="/admin"
                    className="flex items-center justify-between rounded-xl border border-amber-500/35 bg-amber-500/10 px-3.5 py-2.5 text-sm font-medium text-amber-300"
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
                className="flex w-full items-center justify-center gap-2 rounded-xl border border-[#2C3F2E] bg-[#152017] px-3.5 py-2.5 text-sm font-semibold text-[#A3E635]"
              >
                <Download className="h-4 w-4" />
                Install Krikbuzz App
              </button>
            )}

            <div className="flex items-center justify-between rounded-xl border border-[#202721] bg-[#121613] px-3 py-2 text-xs">
              <span className="text-zinc-400">Backend Health</span>
              <span className="flex items-center gap-2 font-mono text-zinc-200">
                <span
                  className={`h-2 w-2 rounded-full ${
                    apiOnline === 'online'
                      ? 'bg-[#A3E635]'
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
                  className="flex items-center justify-between rounded-xl border border-[#222B23] bg-[#121713] px-3 py-2.5"
                >
                  <div>
                    <p className="text-sm font-semibold text-white">{user.name}</p>
                    <p className="text-xs text-zinc-400">{user.email}</p>
                  </div>
                  <span
                    className={`rounded px-2 py-0.5 font-mono text-[10px] font-semibold uppercase ${
                      user.role === 'admin'
                        ? 'bg-amber-500/15 text-amber-300 ring-1 ring-amber-500/35'
                        : 'bg-[#172318] text-[#A3E635] ring-1 ring-[#2B3F2D]'
                    }`}
                  >
                    {user.role}
                  </span>
                </Link>
                <button
                  type="button"
                  onClick={handleLogout}
                  className="flex w-full items-center justify-center gap-2 rounded-xl border border-red-500/35 bg-red-500/10 px-4 py-2.5 text-sm font-medium text-red-300"
                >
                  <LogOut className="h-4 w-4" />
                  Sign out
                </button>
              </>
            ) : (
              <div className="grid grid-cols-2 gap-2.5">
                <Link
                  to="/login"
                  className="flex items-center justify-center rounded-xl border border-[#252D26] bg-[#141915] px-4 py-2.5 text-sm font-medium text-zinc-100"
                >
                  Sign in
                </Link>
                <Link
                  to="/signup"
                  className="flex items-center justify-center rounded-xl bg-[#A3E635] px-4 py-2.5 text-sm font-semibold text-[#0B0E0C]"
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
