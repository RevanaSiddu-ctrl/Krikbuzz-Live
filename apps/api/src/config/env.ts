import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { z } from 'zod';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Load .env from apps/api/.env first, then fallback to monorepo root .env
const candidateEnvPaths = [
  path.resolve(__dirname, '../../.env'),
  path.resolve(__dirname, '../../../../.env'),
];

for (const envPath of candidateEnvPaths) {
  if (fs.existsSync(envPath)) {
    dotenv.config({ path: envPath, override: false });
  }
}

const optionalNonEmpty = z.preprocess(
  (val) => (typeof val === 'string' && val.trim() === '' ? undefined : val),
  z.string().trim().optional(),
);

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  CORS_ORIGIN: z.string().default('http://localhost:5173'),
  APP_BASE_URL: z.string().url().default('http://localhost:5173'),
  DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
  JWT_SECRET: z
    .string()
    .min(32, 'JWT_SECRET must be at least 32 characters for security'),
  JWT_EXPIRES_IN: z.string().min(1).default('7d'),
  GOOGLE_CLIENT_ID: optionalNonEmpty,
  RESEND_API_KEY: optionalNonEmpty,
  EMAIL_FROM: z
    .string()
    .trim()
    .min(1)
    .default('Krikbuzz Live <onboarding@resend.dev>'),
  AI_PROVIDER: z.enum(['ollama', 'gemini']).default('ollama'),
  OLLAMA_BASE_URL: z
    .string()
    .trim()
    .url()
    .default('http://127.0.0.1:11434'),
  OLLAMA_MODEL: z.string().trim().min(1).default('qwen3:4b'),
  OLLAMA_MODERATION_MODEL: optionalNonEmpty,
  OLLAMA_THINK: z
    .enum(['true', 'false'])
    .default('false')
    .transform((v) => v === 'true'),
  GEMINI_API_KEY: optionalNonEmpty,
  GEMINI_MODEL: z.string().trim().min(1).default('gemini-3.5-flash-lite'),
  AI_TIMEOUT_MS: z.coerce.number().int().min(500).max(30000).default(5000),
  MODERATION_REQUIRE_AI: z
    .enum(['true', 'false'])
    .default('false')
    .transform((v) => v === 'true'),
  VAPID_PUBLIC_KEY: optionalNonEmpty,
  VAPID_PRIVATE_KEY: optionalNonEmpty,
  VAPID_SUBJECT: z
    .string()
    .trim()
    .min(1)
    .default('mailto:alerts@krikbuzz.local'),
  REDIS_URL: optionalNonEmpty,
  REDIS_CHANNEL_PREFIX: z.string().trim().min(1).default('krikbuzz'),
  REDIS_CONNECT_TIMEOUT_MS: z.coerce
    .number()
    .int()
    .positive()
    .default(10000),
  ENABLE_DEMO_SIMULATOR: z
    .enum(['auto', 'true', 'false'])
    .default('auto'),
  INSTANCE_ID: optionalNonEmpty,
  CACHE_ENABLED: z
    .enum(['true', 'false'])
    .default('true')
    .transform((v) => v === 'true'),
  CACHE_TTL_MATCH_MS: z.coerce.number().int().min(500).max(60000).default(5000),
  CACHE_TTL_MATCH_LIST_MS: z.coerce
    .number()
    .int()
    .min(500)
    .max(60000)
    .default(5000),
  CACHE_TTL_BALLS_MS: z.coerce.number().int().min(500).max(60000).default(10000),
  CACHE_TTL_LEADERBOARD_MS: z.coerce
    .number()
    .int()
    .min(500)
    .max(60000)
    .default(15000),
  CACHE_TTL_CHAT_MS: z.coerce.number().int().min(500).max(60000).default(10000),
  CACHE_L1_MAX_ENTRIES: z.coerce.number().int().min(10).max(5000).default(200),
});

export type AppConfig = z.infer<typeof envSchema>;

export function loadConfig(source: NodeJS.ProcessEnv = process.env): AppConfig {
  const parsed = envSchema.safeParse(source);
  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((issue) => `${issue.path.join('.')}: ${issue.message}`)
      .join('; ');
    throw new Error(`Invalid environment configuration: ${issues}`);
  }

  if (
    parsed.data.NODE_ENV === 'production' &&
    parsed.data.JWT_SECRET.includes('replace-with-a-strong-random-secret')
  ) {
    throw new Error('JWT_SECRET cannot use the example placeholder in production');
  }

  return parsed.data;
}

export const config: AppConfig = loadConfig();
