import { z } from 'zod';

export const USER_ROLES = ['fan', 'admin'] as const;
export type UserRole = (typeof USER_ROLES)[number];

export const emailSchema = z
  .string({ required_error: 'Email is required' })
  .trim()
  .toLowerCase()
  .min(1, 'Email is required')
  .max(254, 'Email must be 254 characters or fewer')
  .email('Please enter a valid email address');

export const passwordSchema = z
  .string({ required_error: 'Password is required' })
  .min(8, 'Password must be at least 8 characters')
  .max(128, 'Password must be 128 characters or fewer');

export const nameSchema = z
  .string({ required_error: 'Full name is required' })
  .trim()
  .min(1, 'Full name is required')
  .max(80, 'Full name must be 80 characters or fewer');

export const signupSchema = z
  .object({
    email: emailSchema,
    password: passwordSchema,
    name: nameSchema,
    confirmPassword: z.string().optional(),
  })
  .strip()
  .superRefine((data, ctx) => {
    if (
      data.confirmPassword !== undefined &&
      data.confirmPassword !== data.password
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Passwords do not match',
        path: ['confirmPassword'],
      });
    }
  });

export const signupFormSchema = z
  .object({
    name: nameSchema,
    email: emailSchema,
    password: passwordSchema,
    confirmPassword: z
      .string({ required_error: 'Please confirm your password' })
      .min(1, 'Please confirm your password'),
  })
  .refine((data) => data.password === data.confirmPassword, {
    message: 'Passwords do not match',
    path: ['confirmPassword'],
  });

export const loginSchema = z
  .object({
    email: emailSchema,
    password: z
      .string({ required_error: 'Password is required' })
      .min(1, 'Password is required')
      .max(128, 'Password must be 128 characters or fewer'),
  })
  .strip();

export const googleAuthSchema = z
  .object({
    idToken: z
      .string({ required_error: 'Google ID token is required' })
      .trim()
      .min(1, 'Google ID token is required'),
  })
  .strip();

export const verifyEmailSchema = z
  .object({
    token: z
      .string({ required_error: 'Verification token is required' })
      .trim()
      .min(1, 'Verification token is required'),
  })
  .strip();

export const resendVerificationSchema = z
  .object({
    email: emailSchema,
  })
  .strip();

export const forgotPasswordSchema = z
  .object({
    email: emailSchema,
  })
  .strip();

export const resetPasswordSchema = z
  .object({
    token: z
      .string({ required_error: 'Reset token is required' })
      .trim()
      .min(1, 'Reset token is required'),
    password: passwordSchema,
    confirmPassword: z.string().optional(),
  })
  .strip()
  .superRefine((data, ctx) => {
    if (
      data.confirmPassword !== undefined &&
      data.confirmPassword !== data.password
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Passwords do not match',
        path: ['confirmPassword'],
      });
    }
  });

export const resetPasswordFormSchema = z
  .object({
    password: passwordSchema,
    confirmPassword: z
      .string({ required_error: 'Please confirm your password' })
      .min(1, 'Please confirm your password'),
  })
  .refine((data) => data.password === data.confirmPassword, {
    message: 'Passwords do not match',
    path: ['confirmPassword'],
  });

export const setPasswordSchema = z
  .object({
    currentPassword: z
      .string()
      .max(128, 'Password must be 128 characters or fewer')
      .optional(),
    newPassword: passwordSchema,
    confirmPassword: z.string().optional(),
  })
  .strip()
  .superRefine((data, ctx) => {
    if (
      data.confirmPassword !== undefined &&
      data.confirmPassword !== data.newPassword
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Passwords do not match',
        path: ['confirmPassword'],
      });
    }
  });

export type SignupInput = z.infer<typeof signupSchema>;
export type LoginInput = z.infer<typeof loginSchema>;
export type GoogleAuthInput = z.infer<typeof googleAuthSchema>;
export type VerifyEmailInput = z.infer<typeof verifyEmailSchema>;
export type ResendVerificationInput = z.infer<typeof resendVerificationSchema>;
export type ForgotPasswordInput = z.infer<typeof forgotPasswordSchema>;
export type ResetPasswordInput = z.infer<typeof resetPasswordSchema>;
export type SetPasswordInput = z.infer<typeof setPasswordSchema>;

export interface PublicUser {
  id: string;
  email: string;
  name: string;
  role: UserRole;
}

export interface AuthResponse {
  token: string;
  user: PublicUser;
}

export interface MessageResponse {
  message: string;
}

export interface HealthResponse {
  status: 'ok';
}

export interface ApiErrorResponse {
  error: {
    code: string;
    message: string;
    details?: Record<string, string[]>;
  };
}

// ============================================================================
// M2: Cricket Match, Innings & Ball-by-Ball Contracts
// ============================================================================

export const EXTRA_TYPES = ['none', 'wide', 'no_ball', 'bye', 'leg_bye'] as const;
export type ExtraType = (typeof EXTRA_TYPES)[number];

export const WICKET_TYPES = [
  'bowled',
  'caught',
  'lbw',
  'run_out',
  'stumped',
  'hit_wicket',
] as const;
export type WicketType = (typeof WICKET_TYPES)[number];

export const recordBallSchema = z
  .object({
    batter: z.string().trim().min(1).max(80),
    nonStriker: z.string().trim().min(1).max(80),
    bowler: z.string().trim().min(1).max(80),
    runsOffBat: z.number().int().min(0).max(6).default(0),
    extraType: z.enum(EXTRA_TYPES).default('none'),
    extraRuns: z.number().int().min(0).max(6).default(0),
    isWicket: z.boolean().default(false),
    wicketType: z.enum(WICKET_TYPES).optional(),
    dismissedBatter: z.string().trim().min(1).max(80).optional(),
    commentary: z.string().trim().max(500).optional(),
  })
  .strip();

export type RecordBallInput = z.infer<typeof recordBallSchema>;

export const ballsQuerySchema = z.object({
  since: z.coerce.number().int().min(0).default(0),
});

export interface BallEventDto {
  id: string;
  matchId: string;
  inningsId: string;
  cycle: number;
  inningsNumber: number;
  seq: number;
  overNumber: number;
  ballInOver: number;
  overDisplay: string;
  batter: string;
  nonStriker: string;
  bowler: string;
  runsOffBat: number;
  extras: number;
  extraType: ExtraType;
  totalRuns: number;
  isLegal: boolean;
  isBoundary: boolean;
  isWicket: boolean;
  wicketType: WicketType | null;
  dismissedBatter: string | null;
  commentary: string | null;
  createdAt: string;
}

export interface BatterStat {
  name: string;
  runs: number;
  balls: number;
  fours: number;
  sixes: number;
  strikeRate: number;
  isOut: boolean;
  dismissal: string | null;
}

export interface BowlerStat {
  name: string;
  overs: string;
  legalBalls: number;
  runsConceded: number;
  wickets: number;
  economy: number;
}

export interface InningsScorecard {
  id: string;
  inningsNumber: number;
  battingTeam: string;
  bowlingTeam: string;
  status: string;
  targetRuns: number | null;
  totalRuns: number;
  wickets: number;
  legalBalls: number;
  overs: string;
  runRate: number;
  extras: {
    total: number;
    wides: number;
    noBalls: number;
    byes: number;
    legByes: number;
  };
  battingCard: BatterStat[];
  bowlingCard: BowlerStat[];
}

export interface MatchSummaryDto {
  id: string;
  title: string;
  format: string;
  teamA: string;
  teamB: string;
  teamAShort: string;
  teamBShort: string;
  venue: string;
  oversLimit: number;
  status: string;
  currentInningsNumber: number;
  currentCycle: number;
  lastSeq: number;
  resultText: string | null;
  innings: InningsScorecard[];
}

export interface MatchDetailDto extends MatchSummaryDto {
  recentBalls: BallEventDto[];
}

// ============================================================================
// M3–M6: Real-time WebSocket Event Contracts
// ============================================================================

export interface WsBallMessage {
  type: 'ball';
  seq: number;
  matchId: string;
  ball: BallEventDto;
  emittedAt: number;
}

export interface WsReplayCompleteMessage {
  type: 'replay_complete';
  matchId: string;
  lastSeq: number;
}

export interface WsCommentaryMessage {
  type: 'commentary';
  matchId: string;
  seq: number;
  ballId: string;
  commentary: string;
}

export interface ChatMessageDto {
  id: string;
  matchId: string;
  userId: string;
  userName: string;
  userRole: UserRole;
  content: string;
  createdAt: string;
}

export interface WsChatMessage {
  type: 'chat';
  matchId: string;
  message: ChatMessageDto;
}

export interface WsLeaderboardUpdatedMessage {
  type: 'leaderboard_updated';
  matchId: string;
  inningsNumber: number;
  overNumber: number;
}

export interface WsErrorMessage {
  type: 'error';
  code: string;
  message: string;
}

export type ServerWsMessage =
  | WsBallMessage
  | WsReplayCompleteMessage
  | WsCommentaryMessage
  | WsChatMessage
  | WsLeaderboardUpdatedMessage
  | WsErrorMessage;

// ============================================================================
// M4: Over Predictions & Leaderboard Contracts
// ============================================================================

export const PREDICTION_BUCKETS = ['0-5', '6-10', '11+'] as const;
export type PredictionBucket = (typeof PREDICTION_BUCKETS)[number];

export const createPredictionSchema = z
  .object({
    inningsNumber: z.number().int().min(1).max(2).optional(),
    innings: z.number().int().min(1).max(2).optional(),
    overNumber: z.number().int().min(1).max(50).optional(),
    over: z.number().int().min(1).max(50).optional(),
    bucket: z.enum(PREDICTION_BUCKETS, {
      errorMap: () => ({
        message: 'Prediction bucket must be one of: 0-5, 6-10, 11+',
      }),
    }),
  })
  .strip()
  .superRefine((data, ctx) => {
    if (data.overNumber === undefined && data.over === undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Over number (over or overNumber) is required',
        path: ['overNumber'],
      });
    }
  })
  .transform((data) => ({
    inningsNumber: data.inningsNumber ?? data.innings,
    overNumber: (data.overNumber ?? data.over)!,
    bucket: data.bucket,
  }));

export type CreatePredictionInput = z.infer<typeof createPredictionSchema>;

export interface PredictionDto {
  id: string;
  matchId: string;
  cycle: number;
  inningsNumber: number;
  overNumber: number;
  userId: string;
  bucket: PredictionBucket;
  actualRuns: number | null;
  actualBucket: PredictionBucket | null;
  pointsAwarded: number | null;
  scoredAt: string | null;
  createdAt: string;
}

export interface LeaderboardEntryDto {
  rank: number;
  userId: string;
  userName: string;
  totalPoints: number;
  predictionsCount: number;
  exactHits: number;
  adjacentHits: number;
}

// ============================================================================
// M5: Fan Chat & Moderation Contracts
// ============================================================================

export const sendChatMessageSchema = z
  .object({
    content: z.string().trim().optional(),
    text: z.string().trim().optional(),
  })
  .strip()
  .superRefine((data, ctx) => {
    const raw = data.content !== undefined ? data.content : data.text;
    if (raw === undefined || raw.length === 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Message content cannot be empty',
        path: ['content'],
      });
    } else if (raw.length > 500) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Message must be 500 characters or fewer',
        path: ['content'],
      });
    }
  })
  .transform((data) => ({
    content: (data.content !== undefined ? data.content : data.text)!,
  }));

export type SendChatMessageInput = z.infer<typeof sendChatMessageSchema>;

// ============================================================================
// M6: Ask the Match Contracts
// ============================================================================

export const askMatchSchema = z
  .object({
    question: z
      .string({ required_error: 'Question is required' })
      .trim()
      .min(1, 'Question cannot be empty')
      .max(300, 'Question must be 300 characters or fewer'),
  })
  .strip();

export type AskMatchInput = z.infer<typeof askMatchSchema>;

export interface AskMatchResponse {
  answer: string;
}

export interface TranscribeAudioResponse {
  transcript: string;
}

// ============================================================================
// M7: Wicket Push Notifications Contracts
// ============================================================================

export const pushSubscriptionInputSchema = z
  .object({
    endpoint: z.string().trim().url('Valid push endpoint URL is required').max(2048),
    keys: z.object({
      p256dh: z.string().trim().min(16, 'Valid p256dh key is required').max(512),
      auth: z.string().trim().min(8, 'Valid auth key is required').max(512),
    }),
    matchId: z.string().trim().min(1).max(120).nullable().optional(),
    wicketsOnly: z.boolean().default(true),
  })
  .strip();

export type PushSubscriptionInput = z.infer<typeof pushSubscriptionInputSchema>;

export const pushPreferencesInputSchema = z
  .object({
    enabled: z.boolean(),
    wicketsOnly: z.boolean().optional(),
    matchId: z.string().trim().min(1).max(120).nullable().optional(),
  })
  .strip();

export type PushPreferencesInput = z.infer<typeof pushPreferencesInputSchema>;

export const pushUnsubscribeInputSchema = z
  .object({
    endpoint: z.string().trim().url().max(2048).optional(),
  })
  .strip();

export type PushUnsubscribeInput = z.infer<typeof pushUnsubscribeInputSchema>;

export interface PushVapidConfigResponse {
  configured: boolean;
  publicKey: string | null;
}

export interface PushSubscriptionSummaryDto {
  id: string;
  endpoint: string;
  matchId: string | null;
  enabled: boolean;
  wicketsOnly: boolean;
  updatedAt: string;
}

export interface PushStatusResponse {
  configured: boolean;
  publicKey: string | null;
  subscribed: boolean;
  enabled: boolean;
  wicketsOnly: boolean;
  matchId: string | null;
  subscriptionCount: number;
  subscriptions: PushSubscriptionSummaryDto[];
}

export interface WicketPushPayload {
  type: 'wicket';
  matchId: string;
  matchTitle: string;
  ballId: string;
  seq: number;
  batsmanDismissed: string;
  wicketType: string;
  bowler: string;
  battingTeam: string;
  teamScore: string;
  overs: string;
  title: string;
  body: string;
  tag: string;
  url: string;
}

export {
  formatOvers,
  deriveInningsScorecard,
  type InningsMetaInput,
} from './cricket.js';
