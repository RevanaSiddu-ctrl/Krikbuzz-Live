import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { BallEventDto, MatchDetailDto, MatchSummaryDto } from '@krikbuzz/shared';
import { AppRoutes } from './App';
import { AuthProvider } from './context/AuthContext';

function renderAt(route: string) {
  return render(
    <MemoryRouter initialEntries={[route]}>
      <AuthProvider>
        <AppRoutes />
      </AuthProvider>
    </MemoryRouter>,
  );
}

function makeSampleMatch(overrides: Partial<MatchSummaryDto> = {}): MatchSummaryDto {
  return {
    id: 'demo',
    title: 'India vs Australia — Krikbuzz Live T20',
    format: 'T20',
    teamA: 'India',
    teamB: 'Australia',
    teamAShort: 'IND',
    teamBShort: 'AUS',
    venue: 'M. Chinnaswamy Stadium, Bengaluru',
    oversLimit: 20,
    status: 'live',
    currentInningsNumber: 1,
    currentCycle: 1,
    lastSeq: 2,
    resultText: null,
    innings: [
      {
        id: 'inn-1',
        inningsNumber: 1,
        battingTeam: 'India',
        bowlingTeam: 'Australia',
        status: 'live',
        targetRuns: null,
        totalRuns: 10,
        wickets: 0,
        legalBalls: 2,
        overs: '0.2',
        runRate: 30,
        extras: { total: 0, wides: 0, noBalls: 0, byes: 0, legByes: 0 },
        battingCard: [
          {
            name: 'Rohit Sharma',
            runs: 10,
            balls: 2,
            fours: 1,
            sixes: 1,
            strikeRate: 500,
            isOut: false,
            dismissal: null,
          },
        ],
        bowlingCard: [
          {
            name: 'Mitchell Starc',
            overs: '0.2',
            legalBalls: 2,
            runsConceded: 10,
            wickets: 0,
            economy: 30,
          },
        ],
      },
    ],
    ...overrides,
  };
}

function makeBall(seq: number, runsOffBat = 4): BallEventDto {
  return {
    id: `ball-${seq}`,
    matchId: 'demo',
    inningsId: 'inn-1',
    cycle: 1,
    inningsNumber: 1,
    seq,
    overNumber: 1,
    ballInOver: seq,
    overDisplay: `0.${seq}`,
    batter: 'Rohit Sharma',
    nonStriker: 'Virat Kohli',
    bowler: 'Mitchell Starc',
    runsOffBat,
    extras: 0,
    extraType: 'none',
    totalRuns: runsOffBat,
    isLegal: true,
    isBoundary: runsOffBat === 4 || runsOffBat === 6,
    isWicket: false,
    wicketType: null,
    dismissedBatter: null,
    commentary: `0.${seq} Mitchell Starc to Rohit Sharma: ${runsOffBat} runs!`,
    createdAt: new Date().toISOString(),
  };
}

class MockWebSocket {
  public static instances: MockWebSocket[] = [];
  public url: string;
  public readyState = 0;
  public onopen: ((ev: Event) => void) | null = null;
  public onmessage: ((ev: MessageEvent) => void) | null = null;
  public onerror: ((ev: Event) => void) | null = null;
  public onclose: ((ev: CloseEvent) => void) | null = null;

  constructor(url: string) {
    this.url = url;
    MockWebSocket.instances.push(this);
  }

  public triggerOpen() {
    this.readyState = 1;
    this.onopen?.(new Event('open'));
  }

  public triggerMessage(payload: unknown) {
    this.onmessage?.({ data: JSON.stringify(payload) } as MessageEvent);
  }

  public triggerClose() {
    this.readyState = 3;
    this.onclose?.({ code: 1006 } as CloseEvent);
  }

  public close() {
    this.readyState = 3;
  }
}

function createFetchMock(
  overrides?: Record<string, (init?: RequestInit, url?: string) => Response>,
) {
  return vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const path = url.replace(/^https?:\/\/[^/]+/, '').split('?')[0] ?? url;

    if (overrides && overrides[path]) {
      return overrides[path](init, url);
    }

    if (path === '/api/health') {
      return new Response(JSON.stringify({ status: 'ok' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    if (path === '/api/auth/config') {
      return new Response(
        JSON.stringify({
          googleEnabled: false,
          googleClientId: null,
          emailConfigured: false,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }

    if (path === '/api/matches') {
      return new Response(
        JSON.stringify({
          matches: [
            makeSampleMatch(),
            makeSampleMatch({
              id: 'ind-eng-2026',
              title: 'India vs England — Final',
              teamA: 'India',
              teamB: 'England',
              teamAShort: 'IND',
              teamBShort: 'ENG',
              status: 'completed',
              resultText: 'India won by 15 runs',
            }),
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }

    return new Response(
      JSON.stringify({ error: { code: 'NOT_FOUND', message: 'Not found' } }),
      { status: 404, headers: { 'Content-Type': 'application/json' } },
    );
  });
}

describe('Krikbuzz Live Web UI (Match Listing, Dynamic Navigation & M1 Auth)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    sessionStorage.clear();
    MockWebSocket.instances = [];
    vi.stubGlobal('WebSocket', MockWebSocket);
    vi.stubGlobal('fetch', createFetchMock());
  });

  it('loads dynamic matches on / and navigates to the clicked match ID without hardcoding', async () => {
    const detailMatch: MatchDetailDto = {
      ...makeSampleMatch({
        id: 'ind-eng-2026',
        title: 'India vs England — Final',
        teamA: 'India',
        teamB: 'England',
        teamAShort: 'IND',
        teamBShort: 'ENG',
        status: 'completed',
        resultText: 'India won by 15 runs',
        lastSeq: 1,
      }),
      recentBalls: [makeBall(1, 6)],
    };

    vi.stubGlobal(
      'fetch',
      createFetchMock({
        '/api/matches/ind-eng-2026': () =>
          new Response(JSON.stringify({ match: detailMatch }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          }),
        '/api/matches/ind-eng-2026/balls': () =>
          new Response(
            JSON.stringify({
              matchId: 'ind-eng-2026',
              since: 0,
              balls: [makeBall(1, 6)],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          ),
      }),
    );

    const user = userEvent.setup();
    renderAt('/');

    await waitFor(() => {
      expect(screen.getByText(/India vs Australia — Krikbuzz Live T20/i)).toBeInTheDocument();
      expect(screen.getByText(/India vs England — Final/i)).toBeInTheDocument();
    });

    await user.click(screen.getByTestId('match-card-ind-eng-2026'));

    await waitFor(() => {
      expect(screen.getByText(/ID: ind-eng-2026/i)).toBeInTheDocument();
    });
    expect(MockWebSocket.instances[0]?.url).toContain('matchId=ind-eng-2026');
  });

  it('renders empty state and API error state with retry without showing fake matches', async () => {
    let shouldFail = true;
    vi.stubGlobal(
      'fetch',
      createFetchMock({
        '/api/matches': () => {
          if (shouldFail) {
            return new Response(
              JSON.stringify({
                error: { code: 'SERVICE_DOWN', message: 'Backend temporarily unavailable' },
              }),
              { status: 503, headers: { 'Content-Type': 'application/json' } },
            );
          }
          return new Response(JSON.stringify({ matches: [] }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        },
      }),
    );

    const user = userEvent.setup();
    renderAt('/matches');

    await waitFor(() => {
      expect(screen.getByText(/Unable to load matches/i)).toBeInTheDocument();
      expect(screen.getByText(/Backend temporarily unavailable/i)).toBeInTheDocument();
    });
    expect(screen.queryByText(/India vs Australia/i)).not.toBeInTheDocument();

    shouldFail = false;
    await user.click(screen.getByRole('button', { name: /Retry/i }));

    await waitFor(() => {
      expect(screen.getByText(/No matches available right now/i)).toBeInTheDocument();
    });
  });

  it('shows Match not found for invalid match ID on /matches/:matchId', async () => {
    renderAt('/matches/does-not-exist');

    await waitFor(() => {
      expect(screen.getByText(/Match not found/i)).toBeInTheDocument();
    });
  });

  it('connects WebSocket on /matches/demo, deduplicates balls, preserves order, and reconnects from last seq', async () => {
    const demoDetail: MatchDetailDto = {
      ...makeSampleMatch(),
      recentBalls: [makeBall(1, 6), makeBall(2, 4)],
    };

    vi.stubGlobal(
      'fetch',
      createFetchMock({
        '/api/matches/demo': () =>
          new Response(JSON.stringify({ match: demoDetail }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          }),
        '/api/matches/demo/balls': () =>
          new Response(
            JSON.stringify({
              matchId: 'demo',
              since: 0,
              balls: [makeBall(1, 6), makeBall(2, 4)],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          ),
      }),
    );

    const user = userEvent.setup();
    renderAt('/matches/demo');

    await waitFor(() => {
      expect(screen.getByTestId('live-score')).toHaveTextContent('10/0');
      expect(screen.getByTestId('ws-status-badge')).toHaveTextContent('WS: CONNECTING');
    });

    const firstWs = MockWebSocket.instances[0]!;
    expect(firstWs.url).toContain('matchId=demo&since=2');

    act(() => {
      firstWs.triggerOpen();
    });
    expect(screen.getByTestId('ws-status-badge')).toHaveTextContent('WS: LIVE');

    // Receive duplicate ball #2 + new ball #3
    act(() => {
      firstWs.triggerMessage({
        type: 'ball',
        seq: 2,
        matchId: 'demo',
        ball: makeBall(2, 4),
        emittedAt: Date.now(),
      });
      firstWs.triggerMessage({
        type: 'ball',
        seq: 3,
        matchId: 'demo',
        ball: makeBall(3, 6),
        emittedAt: Date.now(),
      });
    });

    await waitFor(() => {
      expect(screen.getByText(/3 deliveries loaded/i)).toBeInTheDocument();
    });

    // Simulate disconnect and manual reconnect from last seq=3
    act(() => {
      firstWs.triggerClose();
    });
    expect(screen.getByTestId('ws-status-badge')).toHaveTextContent('WS: DISCONNECTED');

    await user.click(screen.getByRole('button', { name: /Reconnect/i }));
    expect(MockWebSocket.instances[1]?.url).toContain('matchId=demo&since=3');
  });

  it('validates signup inputs including confirm password mismatch and redirects to verify-pending', async () => {
    vi.stubGlobal(
      'fetch',
      createFetchMock({
        '/api/auth/signup': () =>
          new Response(
            JSON.stringify({
              token: 'pre-verification-token',
              user: {
                id: 'u1',
                email: 'newfan@example.com',
                name: 'New Fan',
                role: 'fan',
              },
            }),
            { status: 201, headers: { 'Content-Type': 'application/json' } },
          ),
      }),
    );

    const user = userEvent.setup();
    renderAt('/signup');

    await user.type(screen.getByLabelText(/Full name/i), 'New Fan');
    await user.type(screen.getByLabelText(/Email address/i), 'newfan@example.com');
    await user.type(screen.getByLabelText(/^Password$/i), 'Password123!');
    await user.type(screen.getByLabelText(/^Confirm password$/i), 'different');
    await user.click(screen.getByRole('button', { name: /Create Fan Account/i }));

    expect(screen.getByText(/Passwords do not match/i)).toBeInTheDocument();

    await user.clear(screen.getByLabelText(/^Confirm password$/i));
    await user.type(screen.getByLabelText(/^Confirm password$/i), 'Password123!');
    await user.click(screen.getByRole('button', { name: /Create Fan Account/i }));

    await waitFor(() => {
      expect(screen.getByText(/Verify your email address/i)).toBeInTheDocument();
    });
    expect(localStorage.getItem('krikbuzz_live_token')).toBeNull();
  });

  it('verifies email link once and preserves login -> /account RBAC console', async () => {
    vi.stubGlobal(
      'fetch',
      createFetchMock({
        '/api/auth/verify-email': () =>
          new Response(
            JSON.stringify({
              message: 'Email verified successfully.',
              token: 'full-access-jwt',
              user: {
                id: 'u1',
                email: 'verified@example.com',
                name: 'Verified Fan',
                role: 'fan',
              },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          ),
        '/api/auth/me': () =>
          new Response(
            JSON.stringify({
              user: {
                id: 'u1',
                email: 'verified@example.com',
                name: 'Verified Fan',
                role: 'fan',
              },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          ),
      }),
    );

    renderAt('/verify-email?token=abc123token');
    await waitFor(() => {
      expect(screen.getByText(/Email verified!/i)).toBeInTheDocument();
    });

    renderAt('/account');
    await waitFor(() => {
      expect(screen.getByText(/Welcome back, Verified Fan/i)).toBeInTheDocument();
      expect(screen.getByText(/Test Admin Route/i)).toBeInTheDocument();
    });
  });
});
