import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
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

function makeBall(
  seq: number,
  runsOffBat = 4,
  commentary: string | null = `0.${seq} Mitchell Starc to Rohit Sharma: ${runsOffBat} runs!`,
): BallEventDto {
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
    commentary,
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
          matches: [makeSampleMatch()],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }

    if (path === '/api/matches/demo/chat') {
      return new Response(JSON.stringify({ matchId: 'demo', messages: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    if (path === '/api/matches/demo/leaderboard') {
      return new Response(JSON.stringify({ matchId: 'demo', leaderboard: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    if (path === '/api/matches/demo/predictions/me') {
      return new Response(JSON.stringify({ matchId: 'demo', predictions: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    return new Response(
      JSON.stringify({ error: { code: 'NOT_FOUND', message: 'Not found' } }),
      { status: 404, headers: { 'Content-Type': 'application/json' } },
    );
  });
}

describe('Krikbuzz Live Auth Gating, Roles & Automatic Live Updates', () => {
  beforeAll(async () => {
    await Promise.all([
      import('./pages/MatchDetailPage'),
      import('./pages/AdminPage'),
      import('./pages/DevAuthTestPage'),
    ]);
  }, 20000);

  beforeEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
    sessionStorage.clear();
    MockWebSocket.instances = [];
    vi.stubGlobal('WebSocket', MockWebSocket);
    vi.stubGlobal('fetch', createFetchMock());
  });

  it('redirects unauthenticated users from /matches and /matches/demo to /login and restores destination after login', async () => {
    const demoDetail: MatchDetailDto = {
      ...makeSampleMatch(),
      recentBalls: [makeBall(1, 6), makeBall(2, 4)],
    };

    vi.stubGlobal(
      'fetch',
      createFetchMock({
        '/api/auth/login': () =>
          new Response(
            JSON.stringify({
              token: 'fan-jwt-token',
              user: {
                id: 'fan-1',
                email: 'fan@example.com',
                name: 'Fan One',
                role: 'fan',
              },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          ),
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

    // 1. Opening /matches without login redirects to /login
    renderAt('/matches');
    await waitFor(() => {
      expect(screen.getByText(/Sign in to Krikbuzz Live/i)).toBeInTheDocument();
    });

    cleanup();

    // 2. Opening /matches/demo without login redirects to /login, then restores /matches/demo on login
    renderAt('/matches/demo');
    await waitFor(() => {
      expect(screen.getByText(/Sign in to Krikbuzz Live/i)).toBeInTheDocument();
    });

    await user.type(screen.getByLabelText(/Email address/i), 'fan@example.com');
    await user.type(screen.getByLabelText(/^Password$/i), 'password123');
    await user.click(screen.getByRole('button', { name: /^Sign in$/i }));

    await waitFor(
      () => {
        expect(screen.getByTestId('live-score')).toHaveTextContent('10/0');
      },
      { timeout: 5000 },
    );
  });

  it('allows fan login to view matches, blocks fan from /admin, and allows admin login to /admin', async () => {
    localStorage.setItem('krikbuzz_live_token', 'fan-jwt');
    vi.stubGlobal(
      'fetch',
      createFetchMock({
        '/api/auth/me': () =>
          new Response(
            JSON.stringify({
              user: {
                id: 'fan-1',
                email: 'fan@example.com',
                name: 'Fan One',
                role: 'fan',
              },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          ),
      }),
    );

    // Fan blocked from /admin
    renderAt('/admin');
    await waitFor(() => {
      expect(screen.getByText(/Admin access required/i)).toBeInTheDocument();
    });

    cleanup();

    // Admin login accesses /admin and verifies /api/admin/status
    localStorage.setItem('krikbuzz_live_token', 'admin-jwt');
    vi.stubGlobal(
      'fetch',
      createFetchMock({
        '/api/auth/me': () =>
          new Response(
            JSON.stringify({
              user: {
                id: 'adm-1',
                email: 'admin@krikbuzz.local',
                name: 'Match Director',
                role: 'admin',
              },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          ),
        '/api/admin/status': () =>
          new Response(
            JSON.stringify({
              status: 'ok',
              scope: 'admin',
              operator: {
                id: 'adm-1',
                email: 'admin@krikbuzz.local',
                name: 'Match Director',
                role: 'admin',
              },
              checkedAt: new Date().toISOString(),
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          ),
      }),
    );

    renderAt('/admin');
    await waitFor(
      () => {
        expect(screen.getByText(/Match Administration/i)).toBeInTheDocument();
        expect(screen.getByText(/Record Official Delivery/i)).toBeInTheDocument();
      },
      { timeout: 5000 },
    );
  });

  it('updates scoreboard, overs, commentary, and chat automatically via WebSocket and handles reconnect replay without duplicates', async () => {
    localStorage.setItem('krikbuzz_live_token', 'fan-jwt');

    const demoDetail: MatchDetailDto = {
      ...makeSampleMatch(),
      recentBalls: [makeBall(1, 6), makeBall(2, 4)],
    };

    const getMatchSpy = vi.fn(
      () =>
        new Response(JSON.stringify({ match: demoDetail }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
    );

    vi.stubGlobal(
      'fetch',
      createFetchMock({
        '/api/auth/me': () =>
          new Response(
            JSON.stringify({
              user: {
                id: 'fan-1',
                email: 'fan@example.com',
                name: 'Fan One',
                role: 'fan',
              },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          ),
        '/api/matches/demo': getMatchSpy,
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
      expect(screen.getByTestId('live-overs')).toHaveTextContent('(0.2 / 20 ov)');
    });

    const firstWs = MockWebSocket.instances[0]!;
    expect(firstWs.url).toContain('matchId=demo&since=2');

    act(() => {
      firstWs.triggerOpen();
    });
    expect(screen.getByTestId('ws-status-badge')).toHaveTextContent('Live');

    // Ball #3 arrives with null commentary, followed by async AI commentary frame
    const initialGetMatchCalls = getMatchSpy.mock.calls.length;
    act(() => {
      firstWs.triggerMessage({
        type: 'ball',
        seq: 3,
        matchId: 'demo',
        ball: makeBall(3, 6, null),
        emittedAt: Date.now(),
      });
    });

    // Scoreboard updates immediately without requiring an HTTP reload!
    await waitFor(() => {
      expect(screen.getByTestId('live-score')).toHaveTextContent('16/0');
      expect(screen.getByTestId('live-overs')).toHaveTextContent('(0.3 / 20 ov)');
      expect(screen.getByText(/3 deliveries loaded/i)).toBeInTheDocument();
    });
    expect(getMatchSpy.mock.calls.length).toBe(initialGetMatchCalls);

    // Async commentary arrives over WebSocket and updates in place
    act(() => {
      firstWs.triggerMessage({
        type: 'commentary',
        matchId: 'demo',
        seq: 3,
        ballId: 'ball-3',
        commentary: '0.3 HUGE SIX! Rohit clears the stadium roof!',
      });
    });

    await waitFor(() => {
      expect(
        screen.getAllByText(/0\.3 HUGE SIX! Rohit clears the stadium roof!/i)
          .length,
      ).toBeGreaterThanOrEqual(2);
    });

    // Realtime chat message arrives over WebSocket
    act(() => {
      firstWs.triggerMessage({
        type: 'chat',
        matchId: 'demo',
        message: {
          id: 'chat-1',
          matchId: 'demo',
          userId: 'fan-2',
          userName: 'Stadium Fan',
          userRole: 'fan',
          content: 'What a monstrous hit!',
          createdAt: new Date().toISOString(),
        },
      });
    });

    await waitFor(() => {
      expect(screen.getByText(/What a monstrous hit!/i)).toBeInTheDocument();
    });

    // Disconnect -> Reconnect replays from since=3 without duplicating seq 3
    act(() => {
      firstWs.triggerClose();
    });
    expect(screen.getByTestId('ws-status-badge')).toHaveTextContent('Disconnected');

    await user.click(screen.getByRole('button', { name: /Reconnect/i }));
    const secondWs = MockWebSocket.instances[1]!;
    expect(secondWs.url).toContain('matchId=demo&since=3');

    act(() => {
      secondWs.triggerOpen();
      secondWs.triggerMessage({
        type: 'ball',
        seq: 3,
        matchId: 'demo',
        ball: makeBall(3, 6, null),
        emittedAt: Date.now(),
      });
      secondWs.triggerMessage({
        type: 'ball',
        seq: 4,
        matchId: 'demo',
        ball: makeBall(4, 4),
        emittedAt: Date.now(),
      });
    });

    await waitFor(() => {
      expect(screen.getByTestId('live-score')).toHaveTextContent('20/0');
      expect(screen.getByText(/4 deliveries loaded/i)).toBeInTheDocument();
    });
  });

  it('clears session on logout and handles expired JWT tokens by redirecting to login', async () => {
    localStorage.setItem('krikbuzz_live_token', 'expired-jwt');
    vi.stubGlobal(
      'fetch',
      createFetchMock({
        '/api/auth/me': () =>
          new Response(
            JSON.stringify({
              error: { code: 'UNAUTHORIZED', message: 'Token expired' },
            }),
            { status: 401, headers: { 'Content-Type': 'application/json' } },
          ),
      }),
    );

    renderAt('/matches');
    await waitFor(() => {
      expect(screen.getByText(/Sign in to Krikbuzz Live/i)).toBeInTheDocument();
    });
    expect(localStorage.getItem('krikbuzz_live_token')).toBeNull();

    cleanup();

    // Now test explicit logout from authenticated session
    localStorage.setItem('krikbuzz_live_token', 'valid-fan-jwt');
    vi.stubGlobal(
      'fetch',
      createFetchMock({
        '/api/auth/me': () =>
          new Response(
            JSON.stringify({
              user: {
                id: 'fan-1',
                email: 'fan@example.com',
                name: 'Fan One',
                role: 'fan',
              },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          ),
      }),
    );

    const user = userEvent.setup();
    renderAt('/matches');

    await waitFor(() => {
      expect(screen.getByText(/Live Match Centre/i)).toBeInTheDocument();
    });

    await user.click(screen.getByRole('button', { name: /Sign out/i }));
    await waitFor(() => {
      expect(localStorage.getItem('krikbuzz_live_token')).toBeNull();
      expect(screen.getAllByText(/Sign in to Krikbuzz Live/i).length).toBeGreaterThan(0);
    });
  });

  it('preserves email signup validation and verification pending redirect', async () => {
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

    await user.type(await screen.findByLabelText(/Full name/i), 'New Fan');
    await user.type(screen.getByLabelText(/Email address/i), 'newfan@example.com');
    await user.type(screen.getByLabelText(/^Password$/i), 'Password123!');
    await user.type(screen.getByLabelText(/^Confirm password$/i), 'Password123!');
    await user.click(screen.getByRole('button', { name: /Create Fan Account/i }));

    await waitFor(() => {
      expect(screen.getByText(/Verify your email address/i)).toBeInTheDocument();
    });
  });

  it('supports over predictions, locked over 409 feedback, and leaderboard updates via WebSocket', async () => {
    localStorage.setItem('krikbuzz_live_token', 'fan-jwt');

    const demoDetail: MatchDetailDto = {
      ...makeSampleMatch(),
      recentBalls: [makeBall(1, 6), makeBall(2, 4)],
    };

    let leaderboardCalls = 0;
    let myPredCalls = 0;
    let postPredCalls = 0;

    vi.stubGlobal(
      'fetch',
      createFetchMock({
        '/api/auth/me': () =>
          new Response(
            JSON.stringify({
              user: {
                id: 'fan-1',
                email: 'fan@example.com',
                name: 'Fan One',
                role: 'fan',
              },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          ),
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
        '/api/matches/demo/predictions': () => {
          postPredCalls += 1;
          if (postPredCalls === 1) {
            return new Response(
              JSON.stringify({
                prediction: {
                  id: 'pred-1',
                  matchId: 'demo',
                  userId: 'fan-1',
                  inningsNumber: 1,
                  overNumber: 2,
                  bucket: '6-10',
                  actualRuns: null,
                  actualBucket: null,
                  pointsAwarded: null,
                  createdAt: new Date().toISOString(),
                },
              }),
              { status: 201, headers: { 'Content-Type': 'application/json' } },
            );
          }
          return new Response(
            JSON.stringify({
              error: {
                code: 'OVER_LOCKED',
                message: 'Over 1 has already started and is locked for predictions.',
              },
            }),
            { status: 409, headers: { 'Content-Type': 'application/json' } },
          );
        },
        '/api/matches/demo/predictions/me': () => {
          myPredCalls += 1;
          return new Response(
            JSON.stringify({
              matchId: 'demo',
              predictions:
                myPredCalls === 1
                  ? []
                  : [
                      {
                        id: 'pred-1',
                        matchId: 'demo',
                        userId: 'fan-1',
                        inningsNumber: 1,
                        overNumber: 2,
                        bucket: '6-10',
                        actualRuns: leaderboardCalls > 2 ? 8 : null,
                        actualBucket: leaderboardCalls > 2 ? '6-10' : null,
                        pointsAwarded: leaderboardCalls > 2 ? 10 : null,
                        createdAt: new Date().toISOString(),
                      },
                    ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        },
        '/api/matches/demo/leaderboard': () => {
          leaderboardCalls += 1;
          return new Response(
            JSON.stringify({
              matchId: 'demo',
              leaderboard:
                leaderboardCalls <= 2
                  ? []
                  : [
                      {
                        rank: 1,
                        userId: 'fan-1',
                        userName: 'Fan One',
                        totalPoints: 10,
                        predictionsCount: 1,
                        correctCount: 1,
                      },
                    ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        },
      }),
    );

    const user = userEvent.setup();
    renderAt('/matches/demo');

    await waitFor(
      () => {
        expect(screen.getByTestId('live-score')).toHaveTextContent('10/0');
      },
      { timeout: 5000 },
    );

    await user.click(screen.getByRole('button', { name: /Predict/i }));
    await user.click(screen.getByRole('button', { name: /6-10 runs/i }));
    await user.click(screen.getByRole('button', { name: /Lock Over Prediction/i }));

    await waitFor(() => {
      expect(screen.getByText(/Locked 6-10 for Inn 1 Over 2\./i)).toBeInTheDocument();
      expect(screen.getByText(/Inn 1 Ov 2:/i)).toBeInTheDocument();
    });

    // Selecting already-started over 1 surfaces lock warning and backend 409 error
    const overInput = screen.getByLabelText(/Over Number/i);
    await user.clear(overInput);
    await user.type(overInput, '1');
    await user.click(screen.getByRole('button', { name: /Lock Over Prediction/i }));

    await waitFor(() => {
      expect(
        screen.getByText(/Over 1 has already started and is locked for predictions\./i),
      ).toBeInTheDocument();
    });

    // WebSocket leaderboard update refreshes scored leaderboard automatically
    const ws = MockWebSocket.instances[0]!;
    act(() => {
      ws.triggerOpen();
      ws.triggerMessage({
        type: 'leaderboard_updated',
        matchId: 'demo',
        inningsNumber: 1,
        overNumber: 2,
      });
    });

    await waitFor(() => {
      expect(screen.getByText(/^10\s*pts$/i)).toBeInTheDocument();
      expect(screen.getByText(/\+10 Exact/i)).toBeInTheDocument();
    });
  });

  it('handles fan chat validation, 422 moderation block, and 429 rate-limit feedback', async () => {
    localStorage.setItem('krikbuzz_live_token', 'fan-jwt');

    const demoDetail: MatchDetailDto = {
      ...makeSampleMatch(),
      recentBalls: [makeBall(1, 6), makeBall(2, 4)],
    };

    let chatPostCount = 0;

    vi.stubGlobal(
      'fetch',
      createFetchMock({
        '/api/auth/me': () =>
          new Response(
            JSON.stringify({
              user: {
                id: 'fan-1',
                email: 'fan@example.com',
                name: 'Fan One',
                role: 'fan',
              },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          ),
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
        '/api/matches/demo/chat': (init) => {
          if (init?.method !== 'POST') {
            return new Response(JSON.stringify({ matchId: 'demo', messages: [] }), {
              status: 200,
              headers: { 'Content-Type': 'application/json' },
            });
          }
          chatPostCount += 1;
          if (chatPostCount === 1) {
            return new Response(
              JSON.stringify({
                message: {
                  id: 'c-1',
                  matchId: 'demo',
                  userId: 'fan-1',
                  userName: 'Fan One',
                  userRole: 'fan',
                  content: 'Great shot!',
                  createdAt: new Date().toISOString(),
                },
              }),
              { status: 201, headers: { 'Content-Type': 'application/json' } },
            );
          }
          if (chatPostCount === 2) {
            return new Response(
              JSON.stringify({
                error: {
                  code: 'MODERATION_BLOCKED',
                  message: 'Message blocked by AI moderation.',
                },
              }),
              { status: 422, headers: { 'Content-Type': 'application/json' } },
            );
          }
          return new Response(
            JSON.stringify({
              error: {
                code: 'RATE_LIMITED',
                message: 'Rate limit exceeded: max 5 messages per 10 seconds.',
              },
            }),
            { status: 429, headers: { 'Content-Type': 'application/json' } },
          );
        },
      }),
    );

    const user = userEvent.setup();
    renderAt('/matches/demo');

    await waitFor(() => {
      expect(screen.getByLabelText(/Fan chat message/i)).toBeInTheDocument();
    });

    const input = screen.getByLabelText(/Fan chat message/i);
    const sendBtn = screen.getByRole('button', { name: /Send chat message/i });

    await user.type(input, 'Great shot!');
    await user.click(sendBtn);

    await waitFor(() => {
      expect(screen.getByText('Great shot!')).toBeInTheDocument();
      expect(screen.getByText('0 / 500')).toBeInTheDocument();
    });

    // Over 500 characters blocked client-side before API call
    fireEvent.change(input, { target: { value: 'x'.repeat(501) } });
    expect(screen.getByText('501 / 500')).toBeInTheDocument();
    await user.click(sendBtn);
    expect(
      screen.getByText(/Message must be 500 characters or fewer\./i),
    ).toBeInTheDocument();
    expect(chatPostCount).toBe(1);

    // Clear and send abusive message -> 422
    await user.clear(input);
    await user.type(input, 'abusive message');
    await user.click(sendBtn);
    await waitFor(() => {
      expect(screen.getByText(/Message blocked by AI moderation\./i)).toBeInTheDocument();
    });

    // Send another message -> 429
    await user.clear(input);
    await user.type(input, 'spam spam');
    await user.click(sendBtn);
    await waitFor(() => {
      expect(
        screen.getByText(/Rate limit exceeded: max 5 messages per 10 seconds\./i),
      ).toBeInTheDocument();
    });
  });

  it('supports Ask the Match quick chips, grounded answers, refusals, and error alerts', async () => {
    localStorage.setItem('krikbuzz_live_token', 'fan-jwt');

    const demoDetail: MatchDetailDto = {
      ...makeSampleMatch(),
      recentBalls: [makeBall(1, 6), makeBall(2, 4)],
    };

    vi.stubGlobal(
      'fetch',
      createFetchMock({
        '/api/auth/me': () =>
          new Response(
            JSON.stringify({
              user: {
                id: 'fan-1',
                email: 'fan@example.com',
                name: 'Fan One',
                role: 'fan',
              },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          ),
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
        '/api/matches/demo/ask': (init) => {
          const parsed = JSON.parse(String(init?.body ?? '{}')) as { question?: string };
          if (parsed.question === 'Who is the top scorer?') {
            return new Response(
              JSON.stringify({
                answer: 'Rohit Sharma is the top scorer with 10 runs off 2 balls.',
              }),
              { status: 200, headers: { 'Content-Type': 'application/json' } },
            );
          }
          if (parsed.question?.includes('weather')) {
            return new Response(
              JSON.stringify({
                answer: 'I can only answer questions using stored match data.',
              }),
              { status: 200, headers: { 'Content-Type': 'application/json' } },
            );
          }
          return new Response(
            JSON.stringify({
              error: {
                code: 'AI_UNAVAILABLE',
                message: 'Match assistant temporarily unavailable.',
              },
            }),
            { status: 503, headers: { 'Content-Type': 'application/json' } },
          );
        },
      }),
    );

    const user = userEvent.setup();
    renderAt('/matches/demo');

    await waitFor(
      () => {
        expect(screen.getByTestId('live-score')).toHaveTextContent('10/0');
      },
      { timeout: 5000 },
    );

    // Live Fan Chat remains active alongside Ask AI's two sub-parts
    expect(screen.getByLabelText(/Fan chat message/i)).toBeInTheDocument();
    expect(screen.getByText(/1 · Live Match Commentary/i)).toBeInTheDocument();
    expect(screen.getByTestId('live-ai-commentary')).toHaveTextContent('India are 10/0');
    expect(screen.getByText(/2 · Ask the Match Chat/i)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Ask AI/i }));
    await user.click(screen.getByRole('button', { name: 'Who is the top scorer?' }));

    await waitFor(() => {
      expect(
        screen.getByText(/Rohit Sharma is the top scorer with 10 runs off 2 balls\./i),
      ).toBeInTheDocument();
    });

    const askInput = screen.getByLabelText(/Ask the Match question/i);
    await user.clear(askInput);
    await user.type(askInput, 'What is the weather tomorrow?');
    await user.click(screen.getByRole('button', { name: /^Ask$/i }));

    await waitFor(() => {
      expect(
        screen.getByText(/I can only answer questions using stored match data\./i),
      ).toBeInTheDocument();
    });

    await user.clear(askInput);
    await user.type(askInput, 'Trigger outage');
    await user.click(screen.getByRole('button', { name: /^Ask$/i }));

    await waitFor(() => {
      expect(
        screen.getByText(/Match assistant temporarily unavailable\./i),
      ).toBeInTheDocument();
    });
  });

  it('shows completed previous matches directly below live matches on /matches without a toggle', async () => {
    localStorage.setItem('krikbuzz_live_token', 'fan-jwt');

    vi.stubGlobal(
      'fetch',
      createFetchMock({
        '/api/auth/me': () =>
          new Response(
            JSON.stringify({
              user: {
                id: 'fan-1',
                email: 'fan@example.com',
                name: 'Fan One',
                role: 'fan',
              },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          ),
        '/api/matches': () =>
          new Response(
            JSON.stringify({
              matches: [
                makeSampleMatch(),
                makeSampleMatch({
                  id: 'demo-history-c1',
                  title: 'England vs Pakistan — Krikbuzz Live T5',
                  teamA: 'England',
                  teamB: 'Pakistan',
                  teamAShort: 'ENG',
                  teamBShort: 'PAK',
                  status: 'completed',
                  resultText: 'Pakistan won by 8 wickets',
                }),
              ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          ),
      }),
    );

    renderAt('/matches');

    await waitFor(() => {
      expect(screen.getByText(/Live & Active Matches \(1\)/i)).toBeInTheDocument();
      expect(screen.getByText(/India vs Australia/i)).toBeInTheDocument();
    });

    // Previous completed matches render directly below without requiring a toggle click
    expect(screen.getByText(/Previous Matches \(1\)/i)).toBeInTheDocument();
    expect(
      screen.getByText(/England vs Pakistan — Krikbuzz Live T5/i),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: /Show previous matches/i }),
    ).not.toBeInTheDocument();
  });

  it('paginates active matches initially to 6 cards and reveals more on Show more click', async () => {
    localStorage.setItem('krikbuzz_live_token', 'fan-jwt');

    const manyMatches = Array.from({ length: 8 }, (_, idx) =>
      makeSampleMatch({
        id: idx === 0 ? 'demo' : `m-${idx + 1}`,
        title: `Series Match #${idx + 1}`,
      }),
    );

    vi.stubGlobal(
      'fetch',
      createFetchMock({
        '/api/auth/me': () =>
          new Response(
            JSON.stringify({
              user: {
                id: 'fan-1',
                email: 'fan@example.com',
                name: 'Fan One',
                role: 'fan',
              },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          ),
        '/api/matches': () =>
          new Response(
            JSON.stringify({ matches: manyMatches, total: 8, hasMore: false }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          ),
      }),
    );

    const user = userEvent.setup();
    renderAt('/matches');

    await waitFor(() => {
      expect(screen.getByText(/Live & Active Matches \(8\)/i)).toBeInTheDocument();
      expect(screen.getByText(/Series Match #1/i)).toBeInTheDocument();
    });

    expect(screen.getByText(/Series Match #6/i)).toBeInTheDocument();
    expect(screen.queryByText(/Series Match #7/i)).not.toBeInTheDocument();

    await user.click(
      screen.getByRole('button', { name: /Show more live matches \(2 more\)/i }),
    );
    expect(screen.getByText(/Series Match #7/i)).toBeInTheDocument();
    expect(screen.getByText(/Series Match #8/i)).toBeInTheDocument();
  });

  it('shows a clean Fan Profile without developer RBAC tools or Admin Dashboard and signs out cleanly', async () => {
    localStorage.setItem('krikbuzz_live_token', 'fan-jwt');

    vi.stubGlobal(
      'fetch',
      createFetchMock({
        '/api/auth/me': () =>
          new Response(
            JSON.stringify({
              user: {
                id: 'fan-profile-1',
                email: 'fan.profile@example.com',
                name: 'Fan Profile User',
                role: 'fan',
              },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          ),
      }),
    );

    const user = userEvent.setup();
    renderAt('/account');

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Fan Profile User' })).toBeInTheDocument();
    });

    expect(screen.getByText('fan.profile@example.com')).toBeInTheDocument();
    expect(screen.getByTestId('profile-role-badge')).toHaveTextContent(/^Fan$/i);

    // Must NOT show Admin Dashboard or Developer RBAC testing panel on Fan Profile
    expect(screen.queryByTestId('admin-profile-dashboard')).not.toBeInTheDocument();
    expect(screen.queryByText(/Test Backend Auth & RBAC/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Verify Session \(GET \/api\/auth\/me\)/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Server Response Inspector/i)).not.toBeInTheDocument();

    // Sign out from Profile returns user to /login and clears token
    const profileSignOutBtns = screen.getAllByRole('button', { name: /^Sign out$/i });
    await user.click(profileSignOutBtns[profileSignOutBtns.length - 1]!);

    await waitFor(() => {
      expect(screen.getByText(/Sign in to Krikbuzz Live/i)).toBeInTheDocument();
    });
    expect(localStorage.getItem('krikbuzz_live_token')).toBeNull();
  });

  it('shows Admin Dashboard with match simulation on Admin Profile while keeping dev RBAC console on /dev/rbac', async () => {
    localStorage.setItem('krikbuzz_live_token', 'admin-jwt');
    let simulateCalls = 0;

    vi.stubGlobal(
      'fetch',
      createFetchMock({
        '/api/auth/me': () =>
          new Response(
            JSON.stringify({
              user: {
                id: 'admin-profile-1',
                email: 'director@gmail.com',
                name: 'Match Director',
                role: 'admin',
              },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          ),
        '/api/admin/status': () =>
          new Response(
            JSON.stringify({ status: 'ok', scope: 'admin' }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          ),
        '/api/matches/demo/simulate': () => {
          simulateCalls += 1;
          return new Response(
            JSON.stringify({ ball: makeBall(14, 4) }),
            { status: 201, headers: { 'Content-Type': 'application/json' } },
          );
        },
      }),
    );

    const user = userEvent.setup();
    renderAt('/account');

    await waitFor(() => {
      expect(screen.getByTestId('admin-profile-dashboard')).toBeInTheDocument();
    });

    expect(screen.getByTestId('profile-role-badge')).toHaveTextContent(/^Admin$/i);
    expect(screen.getByRole('link', { name: /Open Admin Console/i })).toHaveAttribute(
      'href',
      '/admin',
    );
    expect(screen.queryByText(/Test Backend Auth & RBAC/i)).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Simulate Next Ball/i }));
    await waitFor(() => {
      expect(simulateCalls).toBe(1);
      expect(screen.getByText(/Ball #14 \(0\.14\) simulated on demo/i)).toBeInTheDocument();
    });

    // Developer RBAC testing tools remain accessible at /dev/rbac
    cleanup();
    localStorage.setItem('krikbuzz_live_token', 'admin-jwt');
    renderAt('/dev/rbac');

    await waitFor(() => {
      expect(screen.getByText(/Test Backend Auth & RBAC/i)).toBeInTheDocument();
    });

    await user.click(
      screen.getByRole('button', { name: /Test Admin Route \(GET \/api\/admin\/status\)/i }),
    );
    await waitFor(() => {
      expect(screen.getByText(/HTTP 200/i)).toBeInTheDocument();
    });
  });
});
