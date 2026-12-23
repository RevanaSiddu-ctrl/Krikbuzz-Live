import { useCallback, useEffect, useState } from 'react';
import { Bell, BellRing, CheckCircle2, Loader2 } from 'lucide-react';
import type { PushStatusResponse } from '@krikbuzz/shared';
import { useAuth } from '../context/AuthContext';
import { ApiClientError, apiClient } from '../lib/api';
import {
  disableAndUnsubscribePush,
  enableWicketPushNotifications,
  getBrowserNotificationPermission,
  getPopupAlertsPreference,
  setPopupAlertsPreference,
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
  const [popupEnabled, setPopupEnabled] = useState<boolean>(() => getPopupAlertsPreference());
  const [modeNote, setModeNote] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{
    kind: 'success' | 'error';
    message: string;
  } | null>(null);

  const notificationsSupported =
    typeof window !== 'undefined' && 'Notification' in window;

  const isNotificationsOn =
    permission !== 'denied' &&
    Boolean((pushStatus?.subscribed && pushStatus.enabled) || popupEnabled);

  const refreshStatus = useCallback(async () => {
    if (!token) {
      setLoading(false);
      return;
    }
    try {
      const status = await apiClient.getPushStatus(token);
      setPushStatus(status);
      if (status.subscribed && status.enabled) {
        setPopupAlertsPreference(true);
        setPopupEnabled(true);
      }
    } catch {
      // Keep local popup state if API status check fails offline
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    setPermission(getBrowserNotificationPermission());
    setPopupEnabled(getPopupAlertsPreference());
    void refreshStatus();
  }, [refreshStatus]);

  useEffect(() => {
    if (!feedback || feedback.kind === 'error') return;
    const timer = window.setTimeout(() => setFeedback(null), 4500);
    return () => window.clearTimeout(timer);
  }, [feedback]);

  async function handleTurnOn() {
    if (!token) return;
    setFeedback(null);
    setBusy(true);
    try {
      const result = await enableWicketPushNotifications(token, {
        matchId: matchId ?? null,
        wicketsOnly: true,
      });
      setPermission(result.permission);
      setPushStatus(result.status);
      setPopupEnabled(true);
      if (result.mode === 'web_push') {
        setModeNote(null);
        setFeedback({
          kind: 'success',
          message: 'Notifications turned on (wicket pop-ups & background push).',
        });
      } else {
        setModeNote(
          'Live wicket pop-up alerts are active on open match tabs (background push unavailable in this browser).',
        );
        setFeedback({
          kind: 'success',
          message: 'Wicket pop-up notifications turned on.',
        });
      }
    } catch (err) {
      setPermission(getBrowserNotificationPermission());
      setPopupEnabled(false);
      setFeedback({
        kind: 'error',
        message:
          err instanceof ApiClientError || err instanceof Error
            ? err.message
            : 'Unable to turn on notifications.',
      });
    } finally {
      setBusy(false);
    }
  }

  async function handleTurnOff() {
    if (!token) return;
    setFeedback(null);
    setBusy(true);
    try {
      const updated = await disableAndUnsubscribePush(token);
      setPushStatus(updated);
      setPopupEnabled(false);
      setModeNote(null);
      setFeedback({
        kind: 'success',
        message: 'Notifications turned off.',
      });
    } catch {
      setPopupAlertsPreference(false);
      setPopupEnabled(false);
      setModeNote(null);
      setFeedback({
        kind: 'success',
        message: 'Notifications turned off.',
      });
    } finally {
      setBusy(false);
    }
  }

  if (compact) {
    return (
      <div className="flex flex-wrap items-center gap-2">
        {!notificationsSupported ? null : isNotificationsOn ? (
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleTurnOff()}
            aria-pressed="true"
            className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-500/35 bg-emerald-500/15 px-3 py-1.5 text-xs font-semibold text-emerald-200 transition hover:border-red-500/40 hover:bg-red-500/10 hover:text-red-200 disabled:opacity-50"
          >
            {busy ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <BellRing className="h-3.5 w-3.5 text-emerald-400" />
            )}
            Turn off Notifications
          </button>
        ) : (
          <button
            type="button"
            disabled={busy || loading}
            onClick={() => void handleTurnOn()}
            aria-pressed="false"
            className="inline-flex items-center gap-1.5 rounded-xl border border-white/15 bg-pitch-950 px-3 py-1.5 text-xs font-medium text-slate-200 transition hover:border-emerald-400/50 hover:text-white disabled:opacity-50"
          >
            {busy ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Bell className="h-3.5 w-3.5 text-emerald-400" />
            )}
            Turn on Notifications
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
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-lg font-bold text-white">
            Wicket Pop-up Notifications
          </h2>
          <p className="mt-1 text-xs text-slate-400">
            Get instant pop-up alerts whenever a wicket falls (batsman out, score, overs, and match).
          </p>
        </div>
        <span
          className={`rounded-md px-2.5 py-1 font-mono text-[11px] font-semibold uppercase ${
            isNotificationsOn
              ? 'bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-500/30'
              : 'bg-slate-800 text-slate-300'
          }`}
        >
          {isNotificationsOn ? 'ON' : 'OFF'}
        </span>
      </div>

      {modeNote && isNotificationsOn && (
        <p className="mt-3 text-xs text-slate-400">{modeNote}</p>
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

      <div className="mt-4">
        {isNotificationsOn ? (
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleTurnOff()}
            aria-pressed="true"
            className="inline-flex items-center gap-2 rounded-xl border border-emerald-500/35 bg-emerald-500/15 px-4 py-2 text-xs font-semibold text-emerald-200 transition hover:border-red-500/40 hover:bg-red-500/10 hover:text-red-200 disabled:opacity-50"
          >
            {busy ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <BellRing className="h-4 w-4 text-emerald-400" />
            )}
            Turn off Notifications
          </button>
        ) : (
          <button
            type="button"
            disabled={busy || loading || !notificationsSupported}
            onClick={() => void handleTurnOn()}
            aria-pressed="false"
            className="inline-flex items-center gap-2 rounded-xl bg-emerald-500 px-4 py-2 text-xs font-semibold text-pitch-950 transition hover:bg-emerald-400 disabled:opacity-50"
          >
            {busy ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Bell className="h-4 w-4" />
            )}
            Turn on Notifications
          </button>
        )}
      </div>
    </section>
  );
}
