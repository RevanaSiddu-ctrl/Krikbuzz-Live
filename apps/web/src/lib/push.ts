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

export async function enableWicketPushNotifications(
  token: string,
  options: { matchId?: string | null; wicketsOnly?: boolean } = {},
): Promise<{
  status: PushStatusResponse;
  permission: NotificationPermission;
}> {
  if (!isWebPushSupported()) {
    throw new Error('Browser push notifications are not supported in this browser.');
  }

  // Only request permission after explicit user click
  const permission =
    window.Notification.permission === 'granted'
      ? 'granted'
      : await window.Notification.requestPermission();

  if (permission !== 'granted') {
    throw new Error(
      permission === 'denied'
        ? 'Notification permission was denied. Enable notifications in browser site settings to receive wicket alerts.'
        : 'Notification permission prompt was dismissed.',
    );
  }

  const vapidConfig = await apiClient.getPushConfig();
  if (!vapidConfig.configured || !vapidConfig.publicKey) {
    throw new Error(
      'Push notifications are not configured on the server yet (missing VAPID keys).',
    );
  }

  const registration = await registerKrikbuzzServiceWorker();
  if (!registration) {
    throw new Error('Unable to register Service Worker for push notifications.');
  }
  if (!registration.pushManager) {
    throw new Error(
      'Service Worker registered, but registration.pushManager is unavailable in this browser.',
    );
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
        throw new Error(
          `${errorName}: ${errorMessage} (SW state: ${swState}, PushManager: ready). Your browser push service (FCM/autopush) is unavailable here — this typically happens in embedded IDE/webview browsers, Incognito/Guest windows, Brave with "Use Google services for push messaging" disabled, or when a firewall/VPN blocks browser push.`,
        );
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

  return { status, permission };
}

export async function disableAndUnsubscribePush(
  token: string,
): Promise<PushStatusResponse> {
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
