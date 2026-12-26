import type {
  ApiErrorResponse,
  AskMatchResponse,
  AuthResponse,
  BallEventDto,
  ChatMessageDto,
  CreatePredictionInput,
  ForgotPasswordInput,
  HealthResponse,
  LeaderboardEntryDto,
  LoginInput,
  MatchDetailDto,
  MatchSummaryDto,
  MessageResponse,
  PredictionDto,
  PublicUser,
  PushPreferencesInput,
  PushStatusResponse,
  PushSubscriptionInput,
  PushVapidConfigResponse,
  RecordBallInput,
  ResendVerificationInput,
  ResetPasswordInput,
  SetPasswordInput,
  SignupInput,
  TranscribeAudioResponse,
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

let unauthorizedHandler: (() => void) | null = null;

export function setUnauthorizedHandler(handler: (() => void) | null): void {
  unauthorizedHandler = handler;
}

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
    if (response.status === 401 && token && unauthorizedHandler) {
      unauthorizedHandler();
    }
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

  getMe(token: string): Promise<{ user: PublicUser; hasPassword?: boolean }> {
    return requestJson<{ user: PublicUser; hasPassword?: boolean }>(
      '/api/auth/me',
      { method: 'GET' },
      token,
    );
  },

  setPassword(
    input: SetPasswordInput,
    token: string,
  ): Promise<MessageResponse & { hasPassword: boolean }> {
    return requestJson<MessageResponse & { hasPassword: boolean }>(
      '/api/auth/password',
      {
        method: 'POST',
        body: JSON.stringify(input),
      },
      token,
    );
  },

  getAdminStatus(token: string): Promise<AdminStatusResponse> {
    return requestJson<AdminStatusResponse>(
      '/api/admin/status',
      { method: 'GET' },
      token,
    );
  },

  getMatches(params?: {
    limit?: number;
    offset?: number;
    status?: string;
    search?: string;
  }): Promise<{
    matches: MatchSummaryDto[];
    total?: number;
    limit?: number;
    offset?: number;
    hasMore?: boolean;
  }> {
    const query = new URLSearchParams();
    if (params?.limit !== undefined) query.set('limit', String(params.limit));
    if (params?.offset !== undefined) query.set('offset', String(params.offset));
    if (params?.status) query.set('status', params.status);
    if (params?.search) query.set('search', params.search);
    const qs = query.toString();
    return requestJson<{
      matches: MatchSummaryDto[];
      total?: number;
      limit?: number;
      offset?: number;
      hasMore?: boolean;
    }>(qs ? `/api/matches?${qs}` : '/api/matches');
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

  recordMatchBall(
    matchId: string,
    input: RecordBallInput,
    token: string,
  ): Promise<{ ball: BallEventDto }> {
    return requestJson<{ ball: BallEventDto }>(
      `/api/matches/${encodeURIComponent(matchId)}/balls`,
      {
        method: 'POST',
        body: JSON.stringify(input),
      },
      token,
    );
  },

  simulateMatch(
    matchId: string,
    token: string,
  ): Promise<{ ball: BallEventDto }> {
    return requestJson<{ ball: BallEventDto }>(
      `/api/matches/${encodeURIComponent(matchId)}/simulate`,
      { method: 'POST' },
      token,
    );
  },

  getMatchLeaderboard(
    matchId: string,
  ): Promise<{ matchId: string; leaderboard: LeaderboardEntryDto[] }> {
    return requestJson<{ matchId: string; leaderboard: LeaderboardEntryDto[] }>(
      `/api/matches/${encodeURIComponent(matchId)}/leaderboard`,
    );
  },

  getMyPredictions(
    matchId: string,
    token: string,
  ): Promise<{ matchId: string; predictions: PredictionDto[] }> {
    return requestJson<{ matchId: string; predictions: PredictionDto[] }>(
      `/api/matches/${encodeURIComponent(matchId)}/predictions/me`,
      { method: 'GET' },
      token,
    );
  },

  submitPrediction(
    matchId: string,
    input: CreatePredictionInput,
    token: string,
  ): Promise<{ prediction: PredictionDto }> {
    return requestJson<{ prediction: PredictionDto }>(
      `/api/matches/${encodeURIComponent(matchId)}/predictions`,
      {
        method: 'POST',
        body: JSON.stringify(input),
      },
      token,
    );
  },

  getMatchChat(
    matchId: string,
  ): Promise<{ matchId: string; messages: ChatMessageDto[] }> {
    return requestJson<{ matchId: string; messages: ChatMessageDto[] }>(
      `/api/matches/${encodeURIComponent(matchId)}/chat`,
    );
  },

  sendMatchChat(
    matchId: string,
    content: string,
    token: string,
  ): Promise<{ message: ChatMessageDto }> {
    return requestJson<{ message: ChatMessageDto }>(
      `/api/matches/${encodeURIComponent(matchId)}/chat`,
      {
        method: 'POST',
        body: JSON.stringify({ content }),
      },
      token,
    );
  },

  askMatch(matchId: string, question: string): Promise<AskMatchResponse> {
    return requestJson<AskMatchResponse>(
      `/api/matches/${encodeURIComponent(matchId)}/ask`,
      {
        method: 'POST',
        body: JSON.stringify({ question }),
      },
    );
  },

  async transcribeMatchAudio(
    matchId: string,
    audioBlob: Blob,
  ): Promise<TranscribeAudioResponse> {
    const contentType = audioBlob.type || 'audio/webm';
    return requestJson<TranscribeAudioResponse>(
      `/api/matches/${encodeURIComponent(matchId)}/transcribe`,
      {
        method: 'POST',
        headers: {
          'Content-Type': contentType,
        },
        body: audioBlob,
      },
    );
  },

  getPushConfig(): Promise<PushVapidConfigResponse> {
    return requestJson<PushVapidConfigResponse>('/api/notifications/config');
  },

  getPushStatus(token: string): Promise<PushStatusResponse> {
    return requestJson<PushStatusResponse>(
      '/api/notifications/status',
      { method: 'GET' },
      token,
    );
  },

  subscribePush(
    input: PushSubscriptionInput,
    token: string,
  ): Promise<PushStatusResponse> {
    return requestJson<PushStatusResponse>(
      '/api/notifications/subscribe',
      {
        method: 'POST',
        body: JSON.stringify(input),
      },
      token,
    );
  },

  updatePushPreferences(
    input: PushPreferencesInput,
    token: string,
  ): Promise<PushStatusResponse> {
    return requestJson<PushStatusResponse>(
      '/api/notifications/preferences',
      {
        method: 'PATCH',
        body: JSON.stringify(input),
      },
      token,
    );
  },

  unsubscribePush(token: string, endpoint?: string): Promise<PushStatusResponse> {
    return requestJson<PushStatusResponse>(
      '/api/notifications/subscribe',
      {
        method: 'DELETE',
        body: JSON.stringify(endpoint ? { endpoint } : {}),
      },
      token,
    );
  },
};
