import fs from 'node:fs';
import path from 'node:path';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { BallEventDto, MatchDetailDto } from '@krikbuzz/shared';
import { AppRoutes } from './App';
import { AuthProvider } from './context/AuthContext';
import {
  clearOfflineCacheMemoryForTesting,
  saveCachedMatchScorecard,
} from './lib/offlineScorecardDb';
import {
  resetShownWicketPopupsForTesting,
  showLocalWicketPopup,
  urlBase64ToUint8Array,
} from './lib/push';
import { resetServiceWorkerRegistrationForTesting } from './lib/pwa';

function renderAt(route: string) {
  return render(
    <MemoryRouter initialEntries={[route]}>
      <AuthProvider>
        <AppRoutes />
      </AuthProvider>
    </MemoryRouter>,
  );
}

function makeMatchDetail(runs = 44, wickets = 1, overs = '3.4'): MatchDetailDto {
  return {
    id: 'demo',
    title: 'India vs Australia — Krikbuzz Live T5',
    format: 'T5',
    teamA: 'India',
    teamB: 'Australia',
    teamAShort: 'IND',
    teamBShort: 'AUS',
    venue: 'M. Chinnaswamy Stadium, Bengaluru',
    oversLimit: 5,
    status: 'live',
    currentInningsNumber: 1,
    currentCycle: 1,
    lastSeq: 1,
    resultText: null,
    innings: [
      {
        id: 'inn-1',
        inningsNumber: 1,
        battingTeam: 'India',
        bowlingTeam: 'Australia',
        status: 'live',
        targetRuns: null,
        totalRuns: runs,
        wickets,
        legalBalls: 22,
        overs,
        runRate: 12,
        extras: { total: 2, wides: 2, noBalls: 0, byes: 0, legByes: 0 },
        battingCard: [
          {
            name: 'Virat Kohli',
            runs: 28,
            balls: 12,
            fours: 3,
            sixes: 2,
            strikeRate: 233.3,
            isOut: false,
            dismissal: null,
          },
        ],
        bowlingCard: [
          {
            name: 'Mitchell Starc',
            overs: '2.0',
            legalBalls: 12,
            runsConceded: 24,
            wickets: 1,
            economy: 12,
          },
        ],
      },
    ],
    recentBalls: [],
  };
}

function makeBall(seq = 1): BallEventDto {
  return {
    id: `ball-${seq}`,
    matchId: 'demo',
    inningsId: 'inn-1',
    cycle: 1,
    inningsNumber: 1,
    seq,
    overNumber: 1,
    ballInOver: 1,
    overDisplay: '0.1',
    batter: 'Virat Kohli',
    nonStriker: 'Rohit Sharma',
    bowler: 'Mitchell Starc',
    runsOffBat: 4,
    extras: 0,
    extraType: 'none',
    totalRuns: 4,
    isLegal: true,
    isBoundary: true,
    isWicket: false,
    wicketType: null,
    dismissedBatter: null,
    commentary: '0.1 Mitchell Starc to Virat Kohli: FOUR!',
    createdAt: new Date().toISOString(),
  };
}

class MockWebSocket {
  public url: string;
  public readyState = 1;
  public onopen: (() => void) | null = null;
  public onmessage: ((ev: MessageEvent) => void) | null = null;
  public onerror: (() => void) | null = null;
  public onclose: (() => void) | null = null;
  constructor(url: string) {
    this.url = url;
    setTimeout(() => this.onopen?.(), 0);
  }
  close() {
    this.readyState = 3;
  }
}

describe('M7 Push Notifications, M8 PWA Offline Scorecard & M9 Voice Ask the Match', () => {
  beforeEach(() => {
    cleanup();
    localStorage.clear();
    clearOfflineCacheMemoryForTesting();
    resetServiceWorkerRegistrationForTesting();
    resetShownWicketPopupsForTesting();
    vi.restoreAllMocks();
    Object.defineProperty(window, 'WebSocket', {
      configurable: true,
      writable: true,
      value: MockWebSocket,
    });
    Object.defineProperty(navigator, 'onLine', {
      configurable: true,
      writable: true,
      value: true,
    });
    localStorage.setItem('krikbuzz_live_token', 'fan-jwt-token');
  });

  it('M7: requests permission only after user click, handles permission denied, and supports subscribe + unsubscribe', async () => {
    const requestPermissionSpy = vi.fn(async () => 'denied' as NotificationPermission);
    const unsubscribeSpy = vi.fn(async () => true);
    const subscribeSpy = vi.fn(async () => ({
      endpoint: 'https://push.test/sub/abc',
      getKey: () => new Uint8Array([1, 2, 3, 4]).buffer,
      toJSON: () => ({
        endpoint: 'https://push.test/sub/abc',
        keys: { p256dh: 'test-p256dh-key-123456', auth: 'test-auth-key-1234' },
      }),
      unsubscribe: unsubscribeSpy,
    }));
    const mockReg = {
      pushManager: {
        getSubscription: vi.fn(async () => null),
        subscribe: subscribeSpy,
      },
    };

    Object.defineProperty(window, 'Notification', {
      configurable: true,
      value: {
        permission: 'default',
        requestPermission: requestPermissionSpy,
      },
    });
    Object.defineProperty(window, 'PushManager', { configurable: true, value: function () {} });
    Object.defineProperty(navigator, 'serviceWorker', {
      configurable: true,
      value: {
        register: vi.fn(async () => mockReg),
        getRegistration: vi.fn(async () => mockReg),
      },
    });

    let subscribed = false;
    global.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const pathUrl = String(input).replace(/^https?:\/\/[^/]+/, '').split('?')[0] ?? '';
      if (pathUrl === '/api/health') {
        return new Response(JSON.stringify({ status: 'ok' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (pathUrl === '/api/auth/me') {
        return new Response(
          JSON.stringify({
            user: { id: 'fan-1', email: 'fan@example.com', name: 'Test Fan', role: 'fan' },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (pathUrl === '/api/notifications/config') {
        return new Response(
          JSON.stringify({
            configured: true,
            publicKey: 'BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8U',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (pathUrl === '/api/notifications/status') {
        return new Response(
          JSON.stringify({
            configured: true,
            publicKey: 'pub',
            subscribed,
            enabled: subscribed,
            wicketsOnly: true,
            matchId: null,
            subscriptionCount: subscribed ? 1 : 0,
            subscriptions: [],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (pathUrl === '/api/notifications/subscribe' && init?.method === 'POST') {
        subscribed = true;
        return new Response(
          JSON.stringify({
            configured: true,
            publicKey: 'pub',
            subscribed: true,
            enabled: true,
            wicketsOnly: true,
            matchId: null,
            subscriptionCount: 1,
            subscriptions: [],
          }),
          { status: 201, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (pathUrl === '/api/notifications/subscribe' && init?.method === 'DELETE') {
        subscribed = false;
        return new Response(
          JSON.stringify({
            configured: true,
            publicKey: 'pub',
            subscribed: false,
            enabled: false,
            wicketsOnly: true,
            matchId: null,
            subscriptionCount: 0,
            subscriptions: [],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response(JSON.stringify({}), { status: 200 });
    }) as typeof fetch;

    const user = userEvent.setup();
    renderAt('/account');

    const enableBtn = await screen.findByRole('button', { name: /Turn on Notifications/i });
    await waitFor(() => expect(enableBtn).toBeEnabled());
    expect(requestPermissionSpy).not.toHaveBeenCalled();

    // First click: denied
    await user.click(enableBtn);
    expect(requestPermissionSpy).toHaveBeenCalledTimes(1);
    expect(await screen.findByText(/permission was denied/i)).toBeInTheDocument();

    // Second click: granted -> subscribes & toggles to Turn off Notifications
    requestPermissionSpy.mockResolvedValueOnce('granted');
    await user.click(enableBtn);
    expect(await screen.findByText(/Notifications turned on/i)).toBeInTheDocument();
    expect(subscribeSpy).toHaveBeenCalledTimes(1);

    const turnOffBtn = await screen.findByRole('button', { name: /Turn off Notifications/i });
    await user.click(turnOffBtn);
    expect(await screen.findByText(/Notifications turned off/i)).toBeInTheDocument();
  });

  it('M7 regression: awaits activated SW, validates 65-byte P-256 applicationServerKey + userVisibleOnly, logs AbortError, and enables honest tab pop-up alerts without faking server push', async () => {
    const sampleVapidPublicKey = Buffer.from([
      0x04,
      ...Array.from({ length: 64 }, (_, i) => (i + 1) & 0xff),
    ])
      .toString('base64')
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/, '');
    const decodedKey = urlBase64ToUint8Array(sampleVapidPublicKey);
    expect(decodedKey).toBeInstanceOf(Uint8Array);
    expect(decodedKey.byteLength).toBe(65);
    expect(decodedKey[0]).toBe(0x04);

    const installingReg = {
      active: null,
      installing: { state: 'installing' },
      pushManager: {
        getSubscription: vi.fn(async () => null),
        subscribe: vi.fn(),
      },
    };
    const abortErr = new DOMException(
      'Registration failed - push service not available',
      'AbortError',
    );
    const readySubscribeSpy = vi.fn(
      async (_opts: { userVisibleOnly: boolean; applicationServerKey: ArrayBuffer }) => {
        throw abortErr;
      },
    );
    const activatedReg = {
      active: { state: 'activated' },
      pushManager: {
        getSubscription: vi.fn(async () => null),
        subscribe: readySubscribeSpy,
      },
    };

    Object.defineProperty(window, 'Notification', {
      configurable: true,
      value: {
        permission: 'granted',
        requestPermission: vi.fn(async () => 'granted' as NotificationPermission),
      },
    });
    Object.defineProperty(window, 'PushManager', { configurable: true, value: function () {} });
    Object.defineProperty(navigator, 'serviceWorker', {
      configurable: true,
      value: {
        register: vi.fn(async () => installingReg),
        ready: Promise.resolve(activatedReg),
        getRegistration: vi.fn(async () => activatedReg),
      },
    });

    const subscribeApiSpy = vi.fn();
    global.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const pathUrl = String(input).replace(/^https?:\/\/[^/]+/, '').split('?')[0] ?? '';
      if (pathUrl === '/api/health') {
        return new Response(JSON.stringify({ status: 'ok' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (pathUrl === '/api/auth/me') {
        return new Response(
          JSON.stringify({
            user: { id: 'fan-1', email: 'fan@example.com', name: 'Test Fan', role: 'fan' },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (pathUrl === '/api/notifications/config') {
        return new Response(
          JSON.stringify({ configured: true, publicKey: sampleVapidPublicKey }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (pathUrl === '/api/notifications/status') {
        return new Response(
          JSON.stringify({
            configured: true,
            publicKey: sampleVapidPublicKey,
            subscribed: false,
            enabled: false,
            wicketsOnly: true,
            matchId: null,
            subscriptionCount: 0,
            subscriptions: [],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (pathUrl === '/api/notifications/subscribe' && init?.method === 'POST') {
        subscribeApiSpy();
      }
      return new Response('{}', {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch;

    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const user = userEvent.setup();
    renderAt('/account');

    const enableBtn = await screen.findByRole('button', { name: /Turn on Notifications/i });
    await waitFor(() => expect(enableBtn).toBeEnabled());
    await user.click(enableBtn);

    expect(await screen.findByRole('button', { name: /Turn off Notifications/i })).toBeInTheDocument();
    expect(
      await screen.findByText(/Live wicket pop-up alerts are active on open match tabs/i),
    ).toBeInTheDocument();
    expect(readySubscribeSpy).toHaveBeenCalledTimes(1);
    const subOpts = readySubscribeSpy.mock.calls[0]?.[0] as {
      userVisibleOnly: boolean;
      applicationServerKey: ArrayBuffer;
    };
    expect(subOpts.userVisibleOnly).toBe(true);
    expect(new Uint8Array(subOpts.applicationServerKey)).toEqual(decodedKey);
    expect(subscribeApiSpy).not.toHaveBeenCalled();
    expect(errorSpy).toHaveBeenCalledWith(
      expect.stringContaining('AbortError: Registration failed - push service not available (swState=activated'),
    );
  });

  it('M7 click navigation: attaches /matches/:id URL to SW showNotification and opens the match on Notification.onclick', async () => {
    const showNotificationSpy = vi.fn(async () => undefined);
    Object.defineProperty(navigator, 'serviceWorker', {
      configurable: true,
      value: {
        getRegistration: vi.fn(async () => ({
          showNotification: showNotificationSpy,
        })),
      },
    });
    Object.defineProperty(window, 'Notification', {
      configurable: true,
      value: { permission: 'granted' },
    });

    const shownSw = await showLocalWicketPopup({
      ballId: 'ball-nav-sw',
      matchId: 'demo',
      matchTitle: 'India vs Australia',
      dismissedBatter: 'Virat Kohli',
      wicketType: 'bowled',
      battingTeam: 'India',
      totalRuns: 45,
      wickets: 2,
      overs: '4.1',
    });
    expect(shownSw).toBe(true);
    expect(showNotificationSpy).toHaveBeenCalledWith(
      expect.stringContaining('WICKET! Virat Kohli out'),
      expect.objectContaining({
        data: { url: '/matches/demo' },
      }),
    );

    // Fallback window.Notification onclick navigates & focuses app
    const swContent = fs.readFileSync(
      path.resolve(process.cwd(), 'public/sw.js'),
      'utf8',
    );
    expect(swContent).toContain("new URL(safePath, self.location.origin).href");
    expect(swContent).toContain('clients.openWindow(targetUrl)');

    let createdNotif: { onclick: (() => void) | null; close: ReturnType<typeof vi.fn> } | null =
      null;
    const MockNotificationCtor = vi.fn(function (this: Record<string, unknown>) {
      const close = vi.fn();
      const instance = { onclick: null as (() => void) | null, close };
      createdNotif = instance;
      return instance;
    }) as unknown as typeof Notification;
    Object.defineProperty(MockNotificationCtor, 'permission', {
      configurable: true,
      value: 'granted',
    });
    Object.defineProperty(window, 'Notification', {
      configurable: true,
      value: MockNotificationCtor,
    });
    Object.defineProperty(navigator, 'serviceWorker', {
      configurable: true,
      value: { getRegistration: vi.fn(async () => undefined) },
    });

    const focusSpy = vi.spyOn(window, 'focus').mockImplementation(() => undefined);
    const assignSpy = vi.fn();
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: { pathname: '/account', assign: assignSpy },
    });

    const shownWin = await showLocalWicketPopup({
      ballId: 'ball-nav-win',
      matchId: 'demo',
      matchTitle: 'India vs Australia',
      dismissedBatter: 'Rohit Sharma',
      wicketType: 'caught',
      battingTeam: 'India',
      totalRuns: 50,
      wickets: 3,
      overs: '4.3',
    });
    expect(shownWin).toBe(true);
    expect(createdNotif).not.toBeNull();
    createdNotif!.onclick?.();
    expect(focusSpy).toHaveBeenCalled();
    expect(createdNotif!.close).toHaveBeenCalled();
    expect(assignSpy).toHaveBeenCalledWith('/matches/demo');
  });

  it('M8: displays cached batting/bowling scorecard when offline, labels snapshot OFFLINE, and auto-syncs on reconnect', async () => {
    const cachedMatch = makeMatchDetail(44, 1, '3.4');
    const cachedTime = '2026-12-23T03:00:00.000Z';
    await saveCachedMatchScorecard({
      matchId: 'demo',
      match: cachedMatch,
      balls: [makeBall(1)],
      lastSyncedAt: cachedTime,
    });

    Object.defineProperty(navigator, 'onLine', {
      configurable: true,
      writable: true,
      value: false,
    });

    let allowOnlineFetch = false;
    global.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const pathUrl = String(input).replace(/^https?:\/\/[^/]+/, '').split('?')[0] ?? '';
      if (pathUrl === '/api/auth/me') {
        return new Response(
          JSON.stringify({
            user: { id: 'fan-1', email: 'fan@example.com', name: 'Test Fan', role: 'fan' },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (!allowOnlineFetch) {
        throw new TypeError('Failed to fetch');
      }
      if (pathUrl === '/api/health') {
        return new Response(JSON.stringify({ status: 'ok' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (pathUrl === '/api/matches/demo') {
        return new Response(JSON.stringify({ match: makeMatchDetail(62, 2, '4.5') }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (pathUrl === '/api/matches/demo/balls') {
        return new Response(JSON.stringify({ matchId: 'demo', since: 0, balls: [makeBall(1)] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (pathUrl === '/api/matches/demo/chat') {
        return new Response(JSON.stringify({ matchId: 'demo', messages: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (pathUrl === '/api/matches/demo/leaderboard') {
        return new Response(JSON.stringify({ matchId: 'demo', leaderboard: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({ matchId: 'demo', predictions: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch;

    renderAt('/matches/demo');

    expect(await screen.findByTestId('offline-banner')).toBeInTheDocument();
    expect(screen.getByTestId('last-synced-time')).toHaveTextContent(/Last synced:/i);
    expect(screen.getByTestId('match-status-pill')).toHaveTextContent('OFFLINE SNAPSHOT');
    expect(screen.getByTestId('live-score')).toHaveTextContent('44/1');
    expect(screen.getByText('Virat Kohli')).toBeInTheDocument();
    expect(screen.getByText('Mitchell Starc')).toBeInTheDocument();
    expect(screen.getByLabelText('Fan chat message')).toBeDisabled();

    // Verify SW script & manifest obey offline & security rules
    const swContent = fs.readFileSync(
      path.resolve(process.cwd(), 'public/sw.js'),
      'utf8',
    );
    expect(swContent).toContain("url.pathname.startsWith('/api/')");
    expect(swContent).toContain("url.pathname.startsWith('/ws')");
    const manifestJson = JSON.parse(
      fs.readFileSync(
        path.resolve(process.cwd(), 'public/manifest.webmanifest'),
        'utf8',
      ),
    ) as { display: string; name: string };
    expect(manifestJson.display).toBe('standalone');
    expect(manifestJson.name).toBe('Krikbuzz Live');

    // Reconnect and verify auto-sync updates score to 62/2 and drops OFFLINE banner
    allowOnlineFetch = true;
    Object.defineProperty(navigator, 'onLine', {
      configurable: true,
      writable: true,
      value: true,
    });
    await act(async () => {
      window.dispatchEvent(new Event('online'));
    });

    await waitFor(() => {
      expect(screen.getByTestId('live-score')).toHaveTextContent('62/2');
    });
    expect(screen.queryByTestId('offline-banner')).not.toBeInTheDocument();
  });

  it('M9: supports voice Ask the Match, speaks exact displayed answer, stops playback, and handles mic denial gracefully', async () => {
    const speakMock = vi.fn();
    const cancelMock = vi.fn();
    class MockUtterance {
      text: string;
      lang = 'en-IN';
      rate = 1;
      onstart: (() => void) | null = null;
      onend: (() => void) | null = null;
      onerror: (() => void) | null = null;
      constructor(t: string) {
        this.text = t;
      }
    }

    Object.defineProperty(window, 'speechSynthesis', {
      configurable: true,
      value: { speak: speakMock, cancel: cancelMock },
    });
    Object.defineProperty(window, 'SpeechSynthesisUtterance', {
      configurable: true,
      value: MockUtterance,
    });

    let triggerDenied = false;
    class MockSpeechRecognition {
      lang = 'en-IN';
      interimResults = true;
      continuous = false;
      maxAlternatives = 1;
      onresult: ((e: unknown) => void) | null = null;
      onerror: ((e: { error: string }) => void) | null = null;
      onend: (() => void) | null = null;
      start() {
        if (triggerDenied) {
          this.onerror?.({ error: 'not-allowed' });
          return;
        }
        this.onresult?.({
          results: {
            length: 1,
            0: { isFinal: true, length: 1, 0: { transcript: 'Who is the top scorer?' } },
          },
        });
      }
      stop() {}
      abort() {}
    }

    Object.defineProperty(window, 'SpeechRecognition', {
      configurable: true,
      value: MockSpeechRecognition,
    });

    global.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const pathUrl = String(input).replace(/^https?:\/\/[^/]+/, '').split('?')[0] ?? '';
      if (pathUrl === '/api/health') {
        return new Response(JSON.stringify({ status: 'ok' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (pathUrl === '/api/auth/me') {
        return new Response(
          JSON.stringify({
            user: { id: 'fan-1', email: 'fan@example.com', name: 'Test Fan', role: 'fan' },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (pathUrl === '/api/matches/demo') {
        return new Response(JSON.stringify({ match: makeMatchDetail(44, 1, '3.4') }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (pathUrl === '/api/matches/demo/balls') {
        return new Response(JSON.stringify({ matchId: 'demo', since: 0, balls: [makeBall(1)] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (pathUrl === '/api/matches/demo/chat') {
        return new Response(JSON.stringify({ matchId: 'demo', messages: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (pathUrl === '/api/matches/demo/leaderboard') {
        return new Response(JSON.stringify({ matchId: 'demo', leaderboard: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (pathUrl === '/api/matches/demo/ask') {
        const body = JSON.parse(String(init?.body ?? '{}')) as { question: string };
        const answer = body.question.toLowerCase().includes('weather')
          ? 'I cannot answer that question because that data is not available in the stored match records.'
          : 'Verified match statistics: Virat Kohli is the top scorer with 28 runs.';
        return new Response(JSON.stringify({ answer }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({ matchId: 'demo', predictions: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch;

    const user = userEvent.setup();
    renderAt('/matches/demo');

    const micBtn = await screen.findByRole('button', { name: /Ask by voice/i });
    await user.click(micBtn);

    const displayedAnswer =
      'Verified match statistics: Virat Kohli is the top scorer with 28 runs.';
    expect(await screen.findByText(new RegExp(displayedAnswer, 'i'))).toBeInTheDocument();
    expect(speakMock).toHaveBeenCalledTimes(1);
    expect((speakMock.mock.calls[0]?.[0] as { text: string }).text).toBe(displayedAnswer);

    // Stop speaking button cancels TTS playback
    const stopBtn = await screen.findByRole('button', { name: /Stop spoken response/i });
    await user.click(stopBtn);
    expect(cancelMock).toHaveBeenCalled();

    // Mic permission denied shows clear feedback while text input still works
    triggerDenied = true;
    await user.click(screen.getByRole('button', { name: /Ask by voice/i }));
    expect(await screen.findByText(/Microphone permission was denied/i)).toBeInTheDocument();

    const askInput = screen.getByLabelText('Ask the Match question');
    fireEvent.change(askInput, { target: { value: 'What is the weather?' } });
    await user.click(screen.getByRole('button', { name: /^Ask$/i }));
    expect(
      await screen.findByText(/data is not available in the stored match records/i),
    ).toBeInTheDocument();
  });

  it('UI organization & chat auto-scroll: groups ball feed by over and scrolls fan chat upward on new messages', async () => {
    const sockets: MockWebSocket[] = [];
    class TrackedWebSocket extends MockWebSocket {
      constructor(url: string) {
        super(url);
        sockets.push(this);
      }
    }
    Object.defineProperty(window, 'WebSocket', {
      configurable: true,
      writable: true,
      value: TrackedWebSocket,
    });

    const ball1 = makeBall(1);
    const ball2: BallEventDto = {
      ...makeBall(2),
      overNumber: 2,
      ballInOver: 1,
      overDisplay: '1.1',
      runsOffBat: 0,
      totalRuns: 0,
      isBoundary: false,
      commentary: '1.1 Mitchell Starc to Virat Kohli, no run.',
    };

    global.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const pathUrl = String(input).replace(/^https?:\/\/[^/]+/, '').split('?')[0] ?? '';
      if (pathUrl === '/api/auth/me') {
        return new Response(
          JSON.stringify({
            user: { id: 'fan-1', email: 'fan@example.com', name: 'Test Fan', role: 'fan' },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (pathUrl === '/api/health') {
        return new Response(JSON.stringify({ status: 'ok' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (pathUrl === '/api/matches/demo') {
        return new Response(JSON.stringify({ match: makeMatchDetail(4, 0, '1.1') }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (pathUrl === '/api/matches/demo/balls') {
        return new Response(JSON.stringify({ matchId: 'demo', since: 0, balls: [ball1, ball2] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (pathUrl === '/api/matches/demo/chat') {
        return new Response(JSON.stringify({ matchId: 'demo', messages: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (pathUrl === '/api/matches/demo/leaderboard') {
        return new Response(JSON.stringify({ matchId: 'demo', leaderboard: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({ matchId: 'demo', predictions: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch;

    const user = userEvent.setup();
    renderAt('/matches/demo');

    const toggleFeedBtn = await screen.findByRole('button', {
      name: /Show Ball-by-Ball Feed/i,
    });
    expect(screen.queryByTestId('ball-feed-list')).not.toBeInTheDocument();
    await user.click(toggleFeedBtn);

    const feed = await screen.findByTestId('ball-feed-list');
    expect(feed).toHaveTextContent('Over 2');
    expect(feed).toHaveTextContent('Over 1');
    expect(feed).toHaveTextContent('4 runs');

    const chatContainer = screen.getByTestId('fan-chat-list');
    Object.defineProperty(chatContainer, 'scrollHeight', { configurable: true, value: 480 });
    Object.defineProperty(chatContainer, 'clientHeight', { configurable: true, value: 240 });

    const ws = sockets[0];
    expect(ws).toBeDefined();
    await act(async () => {
      ws!.onmessage?.(
        new MessageEvent('message', {
          data: JSON.stringify({
            type: 'chat',
            matchId: 'demo',
            message: {
              id: 'chat-scroll-1',
              matchId: 'demo',
              userId: 'fan-2',
              userName: 'Fan Two',
              userRole: 'fan',
              content: 'Newest message stays visible!',
              createdAt: new Date().toISOString(),
            },
          }),
        }),
      );
    });

    expect(await screen.findByText('Newest message stays visible!')).toBeInTheDocument();
    expect(chatContainer.scrollTop).toBe(480);
  });

  it('allows Google users without a password to set one from Account and supports MediaRecorder mic fallback', async () => {
    let savedPasswordFlag = false;

    class MockMediaRecorder {
      static isTypeSupported = () => true;
      public state: 'inactive' | 'recording' = 'inactive';
      public mimeType = 'audio/webm';
      public ondataavailable: ((e: { data: Blob }) => void) | null = null;
      public onstop: (() => void) | null = null;
      public onerror: (() => void) | null = null;
      start() {
        this.state = 'recording';
        this.ondataavailable?.({ data: new Blob([new Uint8Array(600)], { type: 'audio/webm' }) });
      }
      stop() {
        this.state = 'inactive';
        this.onstop?.();
      }
    }

    Object.defineProperty(window, 'SpeechRecognition', {
      configurable: true,
      value: undefined,
    });
    Object.defineProperty(window, 'webkitSpeechRecognition', {
      configurable: true,
      value: undefined,
    });
    Object.defineProperty(window, 'MediaRecorder', {
      configurable: true,
      value: MockMediaRecorder,
    });
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: {
        getUserMedia: vi.fn(async () => ({
          getTracks: () => [{ stop: vi.fn() }],
        })),
      },
    });

    global.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const pathUrl = String(input).replace(/^https?:\/\/[^/]+/, '').split('?')[0] ?? '';
      if (pathUrl === '/api/health') {
        return new Response(JSON.stringify({ status: 'ok' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (pathUrl === '/api/auth/me') {
        return new Response(
          JSON.stringify({
            user: { id: 'fan-g1', email: 'google@example.com', name: 'Google Fan', role: 'fan' },
            hasPassword: savedPasswordFlag,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (pathUrl === '/api/auth/password') {
        savedPasswordFlag = true;
        return new Response(
          JSON.stringify({
            message: 'Password saved. You can now sign in with your email and password too.',
            hasPassword: true,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (pathUrl === '/api/matches/demo') {
        return new Response(JSON.stringify({ match: makeMatchDetail(44, 1, '3.4') }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (pathUrl === '/api/matches/demo/balls') {
        return new Response(JSON.stringify({ matchId: 'demo', since: 0, balls: [makeBall(1)] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (pathUrl === '/api/matches/demo/chat') {
        return new Response(JSON.stringify({ matchId: 'demo', messages: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (pathUrl === '/api/matches/demo/leaderboard') {
        return new Response(JSON.stringify({ matchId: 'demo', leaderboard: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (pathUrl === '/api/matches/demo/transcribe') {
        return new Response(JSON.stringify({ transcript: 'What is the current score?' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (pathUrl === '/api/matches/demo/ask') {
        const body = JSON.parse(String(init?.body ?? '{}')) as { question: string };
        return new Response(
          JSON.stringify({ answer: `Answer for: ${body.question}` }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response(JSON.stringify({ matchId: 'demo', predictions: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch;

    const user = userEvent.setup();
    renderAt('/account');

    expect(
      await screen.findByText(/Set a password for email sign-in/i),
    ).toBeInTheDocument();
    await user.type(screen.getByLabelText('New password'), 'StrongPass123!');
    await user.type(screen.getByLabelText('Confirm password'), 'StrongPass123!');
    await user.click(
      screen.getByRole('button', { name: /Save Password for Email Sign-In/i }),
    );
    expect(
      await screen.findByText(/You can now sign in with your email and password too/i),
    ).toBeInTheDocument();

    cleanup();
    renderAt('/matches/demo');
    const micBtn = await screen.findByRole('button', { name: /Ask by voice/i });
    await user.click(micBtn);
    const stopVoiceBtn = await screen.findByRole('button', { name: /Stop voice input/i });
    await user.click(stopVoiceBtn);

    expect(
      await screen.findByText(/Answer for: What is the current score\?/i),
    ).toBeInTheDocument();
  });
});
