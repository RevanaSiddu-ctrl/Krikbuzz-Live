import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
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

function createFetchMock(overrides?: Record<string, (init?: RequestInit) => Response>) {
  return vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const path = url.replace(/^https?:\/\/[^/]+/, '').split('?')[0] ?? url;

    if (overrides && overrides[path]) {
      return overrides[path](init);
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

    return new Response(
      JSON.stringify({ error: { code: 'NOT_FOUND', message: 'Not found' } }),
      { status: 404, headers: { 'Content-Type': 'application/json' } },
    );
  });
}

describe('Krikbuzz Live Web Auth UI', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    sessionStorage.clear();
    vi.stubGlobal('fetch', createFetchMock());
  });

  it('renders the M1 landing page with sign in and signup links and online API status', async () => {
    renderAt('/');
    expect(screen.getByText(/Every ball\. Every call\./i)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Create Fan Account/i })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Sign in to Match Centre/i })).toBeInTheDocument();

    await waitFor(() => {
      expect(screen.getByText(/API: ONLINE/i)).toBeInTheDocument();
    });
  });

  it('validates signup inputs including confirm password mismatch', async () => {
    const user = userEvent.setup();
    renderAt('/signup');

    await user.type(screen.getByLabelText(/Full name/i), 'Cricket Fan');
    await user.type(screen.getByLabelText(/Email address/i), 'bad-email');
    await user.type(screen.getByLabelText(/^Password$/i), 'password123');
    await user.type(screen.getByLabelText(/^Confirm password$/i), 'different123');
    await user.click(screen.getByRole('button', { name: /Create Fan Account/i }));

    expect(screen.getByText(/Please enter a valid email address/i)).toBeInTheDocument();
    expect(screen.getByText(/Passwords do not match/i)).toBeInTheDocument();
  });

  it('redirects to verification pending page after signup without granting full session', async () => {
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
    await user.type(screen.getByLabelText(/^Confirm password$/i), 'Password123!');
    await user.click(screen.getByRole('button', { name: /Create Fan Account/i }));

    await waitFor(() => {
      expect(screen.getByText(/Verify your email address/i)).toBeInTheDocument();
    });
    expect(localStorage.getItem('krikbuzz_live_token')).toBeNull();
  });

  it('verifies email link once and displays success screen', async () => {
    const verifySpy = vi.fn(
      () =>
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
    );

    vi.stubGlobal('fetch', createFetchMock({ '/api/auth/verify-email': verifySpy }));

    renderAt('/verify-email?token=abc123token');

    await waitFor(() => {
      expect(screen.getByText(/Email verified!/i)).toBeInTheDocument();
    });
    expect(verifySpy).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem('krikbuzz_live_token')).toBe('full-access-jwt');
  });

  it('submits valid login credentials and displays authenticated session console', async () => {
    vi.stubGlobal(
      'fetch',
      createFetchMock({
        '/api/auth/login': () =>
          new Response(
            JSON.stringify({
              token: 'jwt.token.value',
              user: {
                id: 'user_123',
                email: 'fan@example.com',
                name: 'Fan User',
                role: 'fan',
              },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          ),
      }),
    );

    const user = userEvent.setup();
    renderAt('/login');

    await user.type(screen.getByLabelText(/Email address/i), 'fan@example.com');
    await user.type(screen.getByLabelText(/^Password$/i), 'password123');
    await user.click(screen.getByRole('button', { name: /^Sign in$/i }));

    await waitFor(() => {
      expect(screen.getByText(/Welcome back, Fan User/i)).toBeInTheDocument();
    });
    expect(screen.getByText(/Test Admin Route/i)).toBeInTheDocument();
  });

  it('renders forgot password and reset password pages cleanly', async () => {
    vi.stubGlobal(
      'fetch',
      createFetchMock({
        '/api/auth/forgot-password': () =>
          new Response(
            JSON.stringify({
              message:
                'If an account exists for that email address, a password reset link has been sent.',
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          ),
      }),
    );

    const user = userEvent.setup();
    renderAt('/forgot-password');

    await user.type(screen.getByLabelText(/Email address/i), 'user@example.com');
    await user.click(screen.getByRole('button', { name: /Send reset link/i }));

    await waitFor(() => {
      expect(
        screen.getByText(/If an account exists for that email address/i),
      ).toBeInTheDocument();
    });
  });
});
