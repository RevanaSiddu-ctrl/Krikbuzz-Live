import { FormEvent, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertCircle,
  CheckCircle2,
  Loader2,
  PlusCircle,
  ShieldCheck,
} from 'lucide-react';
import {
  EXTRA_TYPES,
  type ExtraType,
  type MatchSummaryDto,
} from '@krikbuzz/shared';
import { useAuth } from '../context/AuthContext';
import { AdminStatusResponse, ApiClientError, apiClient } from '../lib/api';

export function AdminPage() {
  const { token, user } = useAuth();
  const [adminStatus, setAdminStatus] = useState<AdminStatusResponse | null>(null);
  const [matches, setMatches] = useState<MatchSummaryDto[]>([]);
  const [selectedMatchId, setSelectedMatchId] = useState('');
  const [batter, setBatter] = useState('Rohit Sharma');
  const [nonStriker, setNonStriker] = useState('Virat Kohli');
  const [bowler, setBowler] = useState('Mitchell Starc');
  const [runsOffBat, setRunsOffBat] = useState(4);
  const [extraType, setExtraType] = useState<ExtraType>('none');
  const [extraRuns, setExtraRuns] = useState(0);
  const [isWicket, setIsWicket] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{
    kind: 'success' | 'error';
    message: string;
  } | null>(null);

  useEffect(() => {
    if (!token) return;
    apiClient
      .getAdminStatus(token)
      .then(setAdminStatus)
      .catch(() => setAdminStatus(null));

    apiClient
      .getMatches()
      .then((res) => {
        setMatches(res.matches);
        if (res.matches[0]) {
          setSelectedMatchId(res.matches[0].id);
        }
      })
      .catch(() => setMatches([]));
  }, [token]);

  async function handleRecordBall(e: FormEvent) {
    e.preventDefault();
    if (!token || !selectedMatchId) return;

    setSubmitting(true);
    setFeedback(null);
    try {
      const res = await apiClient.recordMatchBall(
        selectedMatchId,
        {
          batter: batter.trim(),
          nonStriker: nonStriker.trim(),
          bowler: bowler.trim(),
          runsOffBat,
          extraType,
          extraRuns,
          isWicket,
          ...(isWicket ? { wicketType: 'caught', dismissedBatter: batter.trim() } : {}),
        },
        token,
      );
      setFeedback({
        kind: 'success',
        message: `Delivery #${res.ball.seq} (${res.ball.overDisplay}) recorded and broadcast live.`,
      });
    } catch (err) {
      setFeedback({
        kind: 'error',
        message:
          err instanceof ApiClientError
            ? err.message
            : 'Failed to record delivery.',
      });
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main className="mx-auto max-w-4xl px-4 py-8 sm:px-6">
      <div className="space-y-6">
        <section className="broadcast-card p-6">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <div className="inline-flex items-center gap-1.5 rounded-full border border-amber-500/35 bg-amber-500/10 px-3 py-1 text-xs font-semibold text-amber-300">
                <ShieldCheck className="h-3.5 w-3.5" />
                Admin Match Director Console
              </div>
              <h1 className="mt-2 font-display text-2xl font-bold text-white">
                Match Administration
              </h1>
              <p className="mt-1 text-sm text-slate-300">
                Signed in as <strong className="text-white">{user?.name}</strong> (
                <code className="text-amber-300">{user?.role}</code>). All mutations are
                verified server-side via <code className="text-emerald-300">authorizeRole(&apos;admin&apos;)</code>.
              </p>
            </div>

            {selectedMatchId && (
              <Link
                to={`/matches/${encodeURIComponent(selectedMatchId)}`}
                className="rounded-xl border border-white/15 bg-pitch-850 px-4 py-2.5 text-sm font-medium text-white transition hover:border-emerald-400/50"
              >
                View Live Match →
              </Link>
            )}
          </div>

          {adminStatus && (
            <div className="mt-4 rounded-xl border border-emerald-500/25 bg-emerald-500/5 px-4 py-2.5 font-mono text-xs text-emerald-300">
              RBAC Verified · GET /api/admin/status → scope={adminStatus.scope}
            </div>
          )}
        </section>

        <section className="broadcast-card p-6">
          <h2 className="font-display text-lg font-bold text-white">
            Record Official Delivery (POST /api/matches/:id/balls)
          </h2>

          {feedback && (
            <div
              role={feedback.kind === 'error' ? 'alert' : 'status'}
              className={`mt-4 flex items-start gap-2.5 rounded-xl border p-3.5 text-sm ${
                feedback.kind === 'success'
                  ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-200'
                  : 'border-red-500/35 bg-red-500/10 text-red-200'
              }`}
            >
              {feedback.kind === 'success' ? (
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
              ) : (
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-400" />
              )}
              <span>{feedback.message}</span>
            </div>
          )}

          <form onSubmit={handleRecordBall} className="mt-5 grid gap-4 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <label htmlFor="admin-match" className="block text-xs font-medium text-slate-300">
                Match
              </label>
              <select
                id="admin-match"
                value={selectedMatchId}
                onChange={(e) => setSelectedMatchId(e.target.value)}
                className="mt-1 w-full rounded-xl border border-white/10 bg-pitch-950 px-3.5 py-2.5 text-sm text-white"
              >
                {matches.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.title} ({m.id})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="admin-batter" className="block text-xs font-medium text-slate-300">
                Batter
              </label>
              <input
                id="admin-batter"
                value={batter}
                onChange={(e) => setBatter(e.target.value)}
                className="mt-1 w-full rounded-xl border border-white/10 bg-pitch-950 px-3.5 py-2.5 text-sm text-white"
              />
            </div>

            <div>
              <label htmlFor="admin-nonstriker" className="block text-xs font-medium text-slate-300">
                Non-Striker
              </label>
              <input
                id="admin-nonstriker"
                value={nonStriker}
                onChange={(e) => setNonStriker(e.target.value)}
                className="mt-1 w-full rounded-xl border border-white/10 bg-pitch-950 px-3.5 py-2.5 text-sm text-white"
              />
            </div>

            <div>
              <label htmlFor="admin-bowler" className="block text-xs font-medium text-slate-300">
                Bowler
              </label>
              <input
                id="admin-bowler"
                value={bowler}
                onChange={(e) => setBowler(e.target.value)}
                className="mt-1 w-full rounded-xl border border-white/10 bg-pitch-950 px-3.5 py-2.5 text-sm text-white"
              />
            </div>

            <div>
              <label htmlFor="admin-runs" className="block text-xs font-medium text-slate-300">
                Runs off Bat
              </label>
              <input
                id="admin-runs"
                type="number"
                min={0}
                max={6}
                value={runsOffBat}
                onChange={(e) => setRunsOffBat(Number(e.target.value))}
                className="mt-1 w-full rounded-xl border border-white/10 bg-pitch-950 px-3.5 py-2.5 text-sm text-white"
              />
            </div>

            <div>
              <label htmlFor="admin-extra-type" className="block text-xs font-medium text-slate-300">
                Extra Type
              </label>
              <select
                id="admin-extra-type"
                value={extraType}
                onChange={(e) => setExtraType(e.target.value as ExtraType)}
                className="mt-1 w-full rounded-xl border border-white/10 bg-pitch-950 px-3.5 py-2.5 text-sm text-white"
              >
                {EXTRA_TYPES.map((et) => (
                  <option key={et} value={et}>
                    {et}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="admin-extra-runs" className="block text-xs font-medium text-slate-300">
                Extra Runs
              </label>
              <input
                id="admin-extra-runs"
                type="number"
                min={0}
                max={6}
                value={extraRuns}
                onChange={(e) => setExtraRuns(Number(e.target.value))}
                className="mt-1 w-full rounded-xl border border-white/10 bg-pitch-950 px-3.5 py-2.5 text-sm text-white"
              />
            </div>

            <div className="flex items-center gap-2 sm:col-span-2">
              <input
                id="admin-wicket"
                type="checkbox"
                checked={isWicket}
                onChange={(e) => setIsWicket(e.target.checked)}
                className="h-4 w-4 rounded border-white/20 bg-pitch-950 text-emerald-500"
              />
              <label htmlFor="admin-wicket" className="text-sm text-slate-200">
                Wicket fell on this delivery
              </label>
            </div>

            <div className="sm:col-span-2">
              <button
                type="submit"
                disabled={submitting || !selectedMatchId}
                className="inline-flex items-center gap-2 rounded-xl bg-amber-500 px-5 py-2.5 text-sm font-semibold text-pitch-950 transition hover:bg-amber-400 disabled:opacity-60"
              >
                {submitting ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Recording delivery...
                  </>
                ) : (
                  <>
                    <PlusCircle className="h-4 w-4" />
                    Record Delivery
                  </>
                )}
              </button>
            </div>
          </form>
        </section>
      </div>
    </main>
  );
}
