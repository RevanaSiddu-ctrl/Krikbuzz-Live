import type {
  ApiErrorResponse,
  AuthResponse,
  BallEventDto,
  ForgotPasswordInput,
  HealthResponse,
  LoginInput,
  MatchDetailDto,
  MatchSummaryDto,
  MessageResponse,
  PublicUser,
  ResendVerificationInput,
  ResetPasswordInput,
  SignupInput,
} from '@krikbuzz/shared';

export interface AdminStatusResponse {
  status: string;
  scope: string;
  operator: PublicUser;
  checkedAt: string;
}

export interface AuthConfigResponse {
  googleEnabled: boolean;
  googleClientId: string | null;
  emailConfigured: boolean;
}

export class ApiClientError extends Error {
  public readonly status: number;
  public readonly code: string;
  public readonly details?: Record<string, string[]>;

  constructor(
    status: number,
    code: string,
    message: string,
    details?: Record<string, string[]>,
  ) {
    super(message);
    this.name = 'ApiClientError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

const API_BASE = (import.meta.env.VITE_API_BASE_URL as string | undefined) ?? '';

async function requestJson<T>(
  path: string,
  options: RequestInit = {},
  token?: string | null,
): Promise<T> {
  const headers = new Headers(options.headers);
  if (!headers.has('Content-Type') && options.body) {
    headers.set('Content-Type', 'application/json');
  }
  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }

  let response: Response;
  try {
    response = await fetch(`${API_BASE}${path}`, {
      ...options,
      headers,
    });
  } catch {
    throw new ApiClientError(
      0,
      'NETWORK_ERROR',
      'Unable to reach Krikbuzz Live API. Make sure the backend server is running.',
    );
  }

  const contentType = response.headers.get('content-type') ?? '';
  const isJson = contentType.includes('application/json');
  const data = isJson ? await response.json() : null;

  if (!response.ok) {
    const errPayload = data as ApiErrorResponse | null;
    throw new ApiClientError(
      response.status,
      errPayload?.error?.code ?? 'REQUEST_FAILED',
      errPayload?.error?.message ?? `Request failed with status ${response.status}`,
      errPayload?.error?.details,
    );
  }

  return data as T;
}

export const apiClient = {
  getHealth(): Promise<HealthResponse> {
    return requestJson<HealthResponse>('/api/health');
  },

  getAuthConfig(): Promise<AuthConfigResponse> {
    return requestJson<AuthConfigResponse>('/api/auth/config');
  },

  signup(input: SignupInput): Promise<AuthResponse> {
    return requestJson<AuthResponse>('/api/auth/signup', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  },

  login(input: LoginInput): Promise<AuthResponse> {
    return requestJson<AuthResponse>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  },

  googleAuth(idToken: string): Promise<AuthResponse> {
    return requestJson<AuthResponse>('/api/auth/google', {
      method: 'POST',
      body: JSON.stringify({ idToken }),
    });
  },

  verifyEmail(token: string): Promise<AuthResponse & MessageResponse> {
    return requestJson<AuthResponse & MessageResponse>('/api/auth/verify-email', {
      method: 'POST',
      body: JSON.stringify({ token }),
    });
  },

  resendVerification(input: ResendVerificationInput): Promise<MessageResponse> {
    return requestJson<MessageResponse>('/api/auth/resend-verification', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  },

  forgotPassword(input: ForgotPasswordInput): Promise<MessageResponse> {
    return requestJson<MessageResponse>('/api/auth/forgot-password', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  },

  resetPassword(input: ResetPasswordInput): Promise<MessageResponse> {
    return requestJson<MessageResponse>('/api/auth/reset-password', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  },

  getMe(token: string): Promise<{ user: PublicUser }> {
    return requestJson<{ user: PublicUser }>('/api/auth/me', { method: 'GET' }, token);
  },

  getAdminStatus(token: string): Promise<AdminStatusResponse> {
    return requestJson<AdminStatusResponse>(
      '/api/admin/status',
      { method: 'GET' },
      token,
    );
  },

  getMatches(): Promise<{ matches: MatchSummaryDto[] }> {
    return requestJson<{ matches: MatchSummaryDto[] }>('/api/matches');
  },

  getMatch(matchId: string): Promise<{ match: MatchDetailDto }> {
    return requestJson<{ match: MatchDetailDto }>(
      `/api/matches/${encodeURIComponent(matchId)}`,
    );
  },

  getMatchBalls(
    matchId: string,
    since = 0,
  ): Promise<{ matchId: string; since: number; balls: BallEventDto[] }> {
    return requestJson<{ matchId: string; since: number; balls: BallEventDto[] }>(
      `/api/matches/${encodeURIComponent(matchId)}/balls?since=${encodeURIComponent(
        String(since),
      )}`,
    );
  },
};
