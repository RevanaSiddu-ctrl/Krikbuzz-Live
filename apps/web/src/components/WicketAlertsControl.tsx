import { useCallback, useEffect, useState } from 'react';
import { Bell, BellOff, BellRing, CheckCircle2, Loader2 } from 'lucide-react';
import type { PushStatusResponse } from '@krikbuzz/shared';
import { useAuth } from '../context/AuthContext';
import { ApiClientError, apiClient } from '../lib/api';
import {
  disableAndUnsubscribePush,
  enableWicketPushNotifications,
  getBrowserNotificationPermission,
  isWebPushSupported,
} from '../lib/push';

interface WicketAlertsControlProps {
  matchId?: string;
  compact?: boolean;
}

export function WicketAlertsControl({
  matchId,
  compact = false,
}: WicketAlertsControlProps) {
  const { token } = useAuth();
  const [pushStatus, setPushStatus] = useState<PushStatusResponse | null>(null);
  const [permission, setPermission] = useState<NotificationPermission | 'unsupported'>(() =>
    getBrowserNotificationPermission(),
  );
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{
    kind: 'success' | 'error';
    message: string;
  } | null>(null);
  const [thisMatchOnly, setThisMatchOnly] = useState(false);

  const supported = isWebPushSupported();

  const refreshStatus = useCallback(async () => {
    if (!token) {
      setLoading(false);
      return;
    }
    try {
      const status = await apiClient.getPushStatus(token);
      setPushStatus(status);
      setThisMatchOnly(Boolean(matchId && status.matchId === matchId));
    } catch {
      // Non-fatal if push status check fails offline
    } finally {
      setLoading(false);
    }
  }, [matchId, token]);

  useEffect(() => {
    setPermission(getBrowserNotificationPermission());
    void refreshStatus();
  }, [refreshStatus]);

  async function handleEnable() {
    if (!token) return;
    setFeedback(null);
    setBusy(true);
    try {
      const result = await enableWicketPushNotifications(token, {
        matchId: thisMatchOnly && matchId ? matchId : null,
        wicketsOnly: true,
      });
      setPermission(result.permission);
      setPushStatus(result.status);
      setFeedback({
        kind: 'success',
        message: 'Wicket push alerts enabled for this browser.',
      });
    } catch (err) {
      setPermission(getBrowserNotificationPermission());
      setFeedback({
        kind: 'error',
        message:
          err instanceof ApiClientError || err instanceof Error
            ? err.message
            : 'Unable to enable wicket push alerts.',
      });
    } finally {
      setBusy(false);
    }
  }

  async function handleToggleEnabled() {
    if (!token || !pushStatus) return;
    setFeedback(null);
    setBusy(true);
    try {
      const updated = await apiClient.updatePushPreferences(
        {
          enabled: !pushStatus.enabled,
          wicketsOnly: true,
          matchId: thisMatchOnly && matchId ? matchId : null,
        },
        token,
      );
      setPushStatus(updated);
      setFeedback({
        kind: 'success',
        message: updated.enabled
          ? 'Wicket alerts resumed.'
          : 'Wicket alerts paused (subscription kept).',
      });
    } catch (err) {
      setFeedback({
        kind: 'error',
        message:
          err instanceof Error ? err.message : 'Failed to update notification preferences.',
      });
    } finally {
      setBusy(false);
    }
  }

  async function handleMatchScopeChange(onlyThisMatch: boolean) {
    setThisMatchOnly(onlyThisMatch);
    if (!token || !pushStatus?.subscribed) return;
    setBusy(true);
    setFeedback(null);
    try {
      const updated = await apiClient.updatePushPreferences(
        {
          enabled: pushStatus.enabled,
          wicketsOnly: true,
          matchId: onlyThisMatch && matchId ? matchId : null,
        },
        token,
      );
      setPushStatus(updated);
    } catch (err) {
      setFeedback({
        kind: 'error',
        message: err instanceof Error ? err.message : 'Failed to update match scope.',
      });
    } finally {
      setBusy(false);
    }
  }

  async function handleUnsubscribe() {
    if (!token) return;
    setFeedback(null);
    setBusy(true);
    try {
      const updated = await disableAndUnsubscribePush(token);
      setPushStatus(updated);
      setFeedback({
        kind: 'success',
        message: 'Unsubscribed from wicket push notifications.',
      });
    } catch (err) {
      setFeedback({
        kind: 'error',
        message: err instanceof Error ? err.message : 'Unable to unsubscribe.',
      });
    } finally {
      setBusy(false);
    }
  }

  if (compact) {
    return (
      <div className="flex flex-wrap items-center gap-2">
        {!supported ? (
          <span
            className="inline-flex items-center gap-1.5 rounded-xl border border-white/10 bg-pitch-950 px-3 py-1.5 text-xs text-slate-400"
            title="Web Push API is unavailable in this browser context"
          >
            <BellOff className="h-3.5 w-3.5" />
            Push Unsupported
          </span>
        ) : pushStatus?.subscribed && pushStatus.enabled ? (
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleToggleEnabled()}
              aria-pressed="true"
              className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-500/35 bg-emerald-500/15 px-3 py-1.5 text-xs font-semibold text-emerald-200 transition hover:bg-emerald-500/25 disabled:opacity-50"
            >
              <BellRing className="h-3.5 w-3.5" />
              Wicket Alerts On
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleUnsubscribe()}
              className="rounded-xl border border-white/10 bg-pitch-950 px-2.5 py-1.5 text-[11px] text-slate-300 transition hover:border-red-500/40 hover:text-red-200 disabled:opacity-50"
            >
              Unsubscribe
            </button>
          </div>
        ) : pushStatus?.subscribed ? (
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleToggleEnabled()}
              aria-pressed="false"
              className="inline-flex items-center gap-1.5 rounded-xl border border-amber-500/35 bg-amber-500/15 px-3 py-1.5 text-xs font-semibold text-amber-200 transition hover:bg-amber-500/25 disabled:opacity-50"
            >
              <BellOff className="h-3.5 w-3.5" />
              Alerts Paused · Resume
            </button>
          </div>
        ) : (
          <button
            type="button"
            disabled={busy || loading}
            onClick={() => void handleEnable()}
            className="inline-flex items-center gap-1.5 rounded-xl border border-white/15 bg-pitch-950 px-3 py-1.5 text-xs font-medium text-slate-200 transition hover:border-emerald-400/50 hover:text-white disabled:opacity-50"
          >
            {busy ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Bell className="h-3.5 w-3.5 text-emerald-400" />
            )}
            Enable Notifications
          </button>
        )}
        {feedback && (
          <span
            role={feedback.kind === 'error' ? 'alert' : 'status'}
            className={`text-[11px] ${
              feedback.kind === 'error' ? 'text-red-300' : 'text-emerald-300'
            }`}
          >
            {feedback.message}
          </span>
        )}
      </div>
    );
  }

  return (
    <section
      aria-label="Wicket push notification settings"
      className="broadcast-card p-6"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <span className="font-mono text-[11px] uppercase tracking-wider text-emerald-400">
            M7 · Real-Time Alerts
          </span>
          <h2 className="mt-1 font-display text-lg font-bold text-white">
            Wicket Push Notifications
          </h2>
          <p className="mt-1 text-xs text-slate-400">
            Receive instant browser alerts when a wicket falls (batsman, score, overs, and match).
            Permission is only requested when you click Enable Notifications.
          </p>
        </div>
        <span
          className={`rounded-md px-2.5 py-1 font-mono text-[11px] font-semibold uppercase ${
            pushStatus?.subscribed && pushStatus.enabled
              ? 'bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-500/30'
              : 'bg-slate-800 text-slate-300'
          }`}
        >
          {pushStatus?.subscribed
            ? pushStatus.enabled
              ? 'ACTIVE'
              : 'PAUSED'
            : 'NOT SUBSCRIBED'}
        </span>
      </div>

      <div className="mt-4 grid gap-3 sm:grid-cols-3">
        <div className="rounded-xl border border-white/10 bg-pitch-950 p-3 text-xs">
          <p className="font-mono text-[10px] uppercase text-slate-400">Browser Support</p>
          <p className="mt-1 font-semibold text-white">
            {supported ? 'Push API Ready' : 'Unsupported in Browser'}
          </p>
        </div>
        <div className="rounded-xl border border-white/10 bg-pitch-950 p-3 text-xs">
          <p className="font-mono text-[10px] uppercase text-slate-400">Permission</p>
          <p className="mt-1 font-semibold capitalize text-white">{permission}</p>
        </div>
        <div className="rounded-xl border border-white/10 bg-pitch-950 p-3 text-xs">
          <p className="font-mono text-[10px] uppercase text-slate-400">Server VAPID</p>
          <p className="mt-1 font-semibold text-white">
            {loading
              ? 'Checking...'
              : pushStatus?.configured
                ? 'Configured'
                : 'Needs VAPID Keys'}
          </p>
        </div>
      </div>

      {permission === 'denied' && (
        <p
          role="alert"
          className="mt-3 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-200"
        >
          Notifications are currently blocked by your browser. Allow notifications in site settings
          to subscribe to live wicket alerts.
        </p>
      )}

      {matchId && (
        <div className="mt-4 flex flex-wrap items-center gap-3 text-xs">
          <span className="text-slate-400">Match preference:</span>
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleMatchScopeChange(false)}
            className={`rounded-lg px-3 py-1.5 font-medium transition ${
              !thisMatchOnly
                ? 'bg-emerald-500 text-pitch-950'
                : 'border border-white/10 bg-pitch-950 text-slate-300'
            }`}
          >
            All Live Matches
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleMatchScopeChange(true)}
            className={`rounded-lg px-3 py-1.5 font-medium transition ${
              thisMatchOnly
                ? 'bg-emerald-500 text-pitch-950'
                : 'border border-white/10 bg-pitch-950 text-slate-300'
            }`}
          >
            This Match Only
          </button>
        </div>
      )}

      {feedback && (
        <div
          role={feedback.kind === 'error' ? 'alert' : 'status'}
          className={`mt-4 flex items-center gap-2 rounded-xl border px-3.5 py-2.5 text-xs ${
            feedback.kind === 'error'
              ? 'border-red-500/30 bg-red-500/10 text-red-200'
              : 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200'
          }`}
        >
          {feedback.kind === 'success' && <CheckCircle2 className="h-4 w-4 shrink-0" />}
          <span>{feedback.message}</span>
        </div>
      )}

      <div className="mt-4 flex flex-wrap gap-3">
        {!pushStatus?.subscribed ? (
          <button
            type="button"
            disabled={busy || loading || !supported}
            onClick={() => void handleEnable()}
            className="inline-flex items-center gap-2 rounded-xl bg-emerald-500 px-4 py-2 text-xs font-semibold text-pitch-950 transition hover:bg-emerald-400 disabled:opacity-50"
          >
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Bell className="h-4 w-4" />}
            Enable Notifications
          </button>
        ) : (
          <>
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleToggleEnabled()}
              aria-pressed={pushStatus.enabled}
              className="inline-flex items-center gap-2 rounded-xl border border-white/15 bg-pitch-850 px-4 py-2 text-xs font-semibold text-white transition hover:border-emerald-400/50 disabled:opacity-50"
            >
              {pushStatus.enabled ? (
                <>
                  <BellOff className="h-4 w-4 text-amber-400" />
                  Pause Wicket Alerts
                </>
              ) : (
                <>
                  <BellRing className="h-4 w-4 text-emerald-400" />
                  Resume Wicket Alerts
                </>
              )}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleUnsubscribe()}
              className="inline-flex items-center gap-2 rounded-xl border border-red-500/35 bg-red-500/10 px-4 py-2 text-xs font-semibold text-red-200 transition hover:bg-red-500/20 disabled:opacity-50"
            >
              Unsubscribe
            </button>
          </>
        )}
      </div>
    </section>
  );
}
