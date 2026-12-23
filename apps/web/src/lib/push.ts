import type { PushStatusResponse } from '@krikbuzz/shared';
import { apiClient } from './api';
import { registerKrikbuzzServiceWorker } from './pwa';

export function isWebPushSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    'Notification' in window &&
    'serviceWorker' in navigator &&
    'PushManager' in window
  );
}

export function getBrowserNotificationPermission(): NotificationPermission | 'unsupported' {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return 'unsupported';
  }
  return window.Notification.permission;
}

export function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; i += 1) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

function arrayBufferToBase64(buffer: ArrayBuffer | null): string {
  if (!buffer) return '';
  const bytes = new Uint8Array(buffer);
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i += 1) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return window.btoa(binary);
}

const POPUP_PREF_KEY = 'krikbuzz_wicket_popups_enabled';
const shownPopupBallIds = new Set<string>();

export function getPopupAlertsPreference(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.localStorage.getItem(POPUP_PREF_KEY) === 'true';
  } catch {
    return false;
  }
}

export function setPopupAlertsPreference(enabled: boolean): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(POPUP_PREF_KEY, enabled ? 'true' : 'false');
    window.dispatchEvent(new CustomEvent('krikbuzz:alerts-changed', { detail: { enabled } }));
  } catch {
    // Ignore storage errors
  }
}

export function resetShownWicketPopupsForTesting(): void {
  shownPopupBallIds.clear();
}

export async function showLocalWicketPopup(params: {
  ballId: string;
  matchId: string;
  matchTitle: string;
  dismissedBatter: string;
  wicketType: string | null;
  battingTeam: string;
  totalRuns: number;
  wickets: number;
  overs: string;
}): Promise<boolean> {
  if (
    typeof window === 'undefined' ||
    !('Notification' in window) ||
    window.Notification.permission !== 'granted'
  ) {
    return false;
  }
  if (shownPopupBallIds.has(params.ballId)) {
    return false;
  }
  shownPopupBallIds.add(params.ballId);
  if (shownPopupBallIds.size > 100) {
    const oldest = shownPopupBallIds.values().next().value;
    if (oldest) shownPopupBallIds.delete(oldest);
  }

  const targetPath = `/matches/${encodeURIComponent(params.matchId)}`;
  const title = `WICKET! ${params.dismissedBatter} out — ${params.battingTeam} ${params.totalRuns}/${params.wickets} (${params.overs} ov)`;
  const body = `${params.matchTitle}${params.wicketType ? ` • ${params.wicketType}` : ''}`;
  const options: NotificationOptions = {
    body,
    icon: '/icons/icon-192.png',
    tag: `krikbuzz-wicket-${params.ballId}`,
    data: { url: targetPath },
  };

  const openFromNotification = (notif: Notification) => {
    notif.onclick = () => {
      try {
        window.focus();
      } catch {
        // Ignore focus restrictions
      }
      notif.close();
      if (window.location.pathname !== targetPath) {
        window.location.assign(targetPath);
      }
    };
  };

  try {
    if ('serviceWorker' in navigator) {
      const reg = await navigator.serviceWorker.getRegistration('/').catch(() => undefined);
      if (reg && 'showNotification' in reg) {
        await reg.showNotification(title, options);
        return true;
      }
    }
    const notif = new window.Notification(title, options);
    openFromNotification(notif);
    return true;
  } catch {
    try {
      const notif = new window.Notification(title, options);
      openFromNotification(notif);
      return true;
    } catch {
      return false;
    }
  }
}

export async function enableWicketPushNotifications(
  token: string,
  options: { matchId?: string | null; wicketsOnly?: boolean } = {},
): Promise<{
  status: PushStatusResponse;
  permission: NotificationPermission;
  mode: 'web_push' | 'tab_popup';
  diagnostic?: string;
}> {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    throw new Error('Notifications are not supported in this browser.');
  }

  // Only request permission after explicit user click
  const permission =
    window.Notification.permission === 'granted'
      ? 'granted'
      : await window.Notification.requestPermission();

  if (permission !== 'granted') {
    setPopupAlertsPreference(false);
    throw new Error(
      permission === 'denied'
        ? 'Notification permission was denied. Allow notifications in browser site settings.'
        : 'Notification permission prompt was dismissed.',
    );
  }

  if (!isWebPushSupported()) {
    setPopupAlertsPreference(true);
    const status = await apiClient.getPushStatus(token);
    return {
      status,
      permission,
      mode: 'tab_popup',
      diagnostic: 'PushManager unavailable; live tab pop-up notifications enabled.',
    };
  }

  const vapidConfig = await apiClient.getPushConfig();
  if (!vapidConfig.configured || !vapidConfig.publicKey) {
    setPopupAlertsPreference(true);
    const status = await apiClient.getPushStatus(token);
    return {
      status,
      permission,
      mode: 'tab_popup',
      diagnostic: 'Server VAPID keys missing; live tab pop-up notifications enabled.',
    };
  }

  const registration = await registerKrikbuzzServiceWorker();
  if (!registration || !registration.pushManager) {
    setPopupAlertsPreference(true);
    const status = await apiClient.getPushStatus(token);
    return {
      status,
      permission,
      mode: 'tab_popup',
      diagnostic: 'Service Worker / PushManager unavailable; live tab pop-up notifications enabled.',
    };
  }

  const swState =
    registration.active?.state ??
    registration.waiting?.state ??
    registration.installing?.state ??
    'unknown';

  let sub = await registration.pushManager.getSubscription();
  if (!sub) {
    const applicationServerKey = urlBase64ToUint8Array(vapidConfig.publicKey);
    if (applicationServerKey.byteLength !== 65 || applicationServerKey[0] !== 0x04) {
      throw new Error(
        `Invalid VAPID applicationServerKey format (expected 65 bytes starting with 0x04, got ${applicationServerKey.byteLength} bytes).`,
      );
    }
    try {
      sub = await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: applicationServerKey.buffer as ArrayBuffer,
      });
    } catch (err) {
      const errorName = err instanceof Error ? err.name : 'UnknownError';
      const errorMessage = err instanceof Error ? err.message : String(err);
      console.error(
        `[krikbuzz-push] pushManager.subscribe failed: ${errorName}: ${errorMessage} (swState=${swState}, hasPushManager=${Boolean(registration.pushManager)})`,
      );

      if (
        errorName === 'AbortError' ||
        /push service not available/i.test(errorMessage)
      ) {
        setPopupAlertsPreference(true);
        const status = await apiClient.getPushStatus(token);
        return {
          status,
          permission,
          mode: 'tab_popup',
          diagnostic: `${errorName}: ${errorMessage} (SW state: ${swState}, PushManager: ready)`,
        };
      }

      throw new Error(`${errorName}: ${errorMessage}`);
    }
  }

  const json = sub.toJSON();
  const p256dh = json.keys?.p256dh || arrayBufferToBase64(sub.getKey('p256dh'));
  const auth = json.keys?.auth || arrayBufferToBase64(sub.getKey('auth'));

  const status = await apiClient.subscribePush(
    {
      endpoint: sub.endpoint,
      keys: { p256dh, auth },
      matchId: options.matchId ?? null,
      wicketsOnly: options.wicketsOnly ?? true,
    },
    token,
  );

  setPopupAlertsPreference(true);
  return { status, permission, mode: 'web_push' };
}

export async function disableAndUnsubscribePush(
  token: string,
): Promise<PushStatusResponse> {
  setPopupAlertsPreference(false);
  let endpoint: string | undefined;
  if ('serviceWorker' in navigator) {
    const reg = await navigator.serviceWorker.getRegistration('/').catch(() => undefined);
    const sub = await reg?.pushManager?.getSubscription().catch(() => null);
    if (sub) {
      endpoint = sub.endpoint;
      await sub.unsubscribe().catch(() => false);
    }
  }
  return apiClient.unsubscribePush(token, endpoint);
}
