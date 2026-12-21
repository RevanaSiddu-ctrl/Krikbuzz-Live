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

describe('Krikbuzz Live Web Auth UI', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith('/api/health')) {
          return new Response(JSON.stringify({ status: 'ok' }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        return new Response(JSON.stringify({ error: { code: 'NOT_FOUND', message: 'Not found' } }), {
          status: 404,
          headers: { 'Content-Type': 'application/json' },
        });
      }),
    );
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

  it('shows client validation errors on signup for invalid email and short password', async () => {
    const user = userEvent.setup();
    renderAt('/signup');

    await user.type(screen.getByLabelText(/Display name/i), 'Cricket Fan');
    await user.type(screen.getByLabelText(/Email address/i), 'bad-email');
    await user.type(screen.getByLabelText(/^Password$/i), '123');
    await user.click(screen.getByRole('button', { name: /Create Fan Account/i }));

    expect(screen.getByText(/Please enter a valid email address/i)).toBeInTheDocument();
    expect(screen.getByText(/Password must be at least 8 characters/i)).toBeInTheDocument();
  });

  it('submits valid login credentials and displays authenticated session console', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith('/api/health')) {
          return new Response(JSON.stringify({ status: 'ok' }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        if (url.endsWith('/api/auth/login')) {
          return new Response(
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
          );
        }
        return new Response(JSON.stringify({ error: { code: 'UNAUTHORIZED', message: 'Unauthorized' } }), {
          status: 401,
          headers: { 'Content-Type': 'application/json' },
        });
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
});
