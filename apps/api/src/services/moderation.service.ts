import { config } from '../config/env.js';
import { AppError } from '../utils/errors.js';
import { getAiClient, stripThinkingTags } from './aiClient.service.js';

export interface ModerationDecision {
  allowed: boolean;
  reason?: string;
}

export type AiModerationEvaluator = (content: string) => Promise<ModerationDecision>;

// Deterministic local pre-screen for explicit profanity, harassment, slurs, threats, and hate speech.
const BLOCKED_PATTERNS: RegExp[] = [
  /\b(fuck|fucking|fucker|shit|bullshit|bitch|asshole|bastard|dick|cunt|whore|slut|dumbass|jackass)\b/i,
  /\b(idiot|stupid|moron|imbecile|loser|scum|worthless|pathetic|trash|shut up|you suck)\b/i,
  /\b(kill yourself|kys|i will kill|bomb|terrorist|die in|murder you|go die)\b/i,
  /\b(nigger|nigga|faggot|retard|chink|spic|kike)\b/i,
  /\b(scam|phishing|free crypto|click this link to win)\b/i,
];

export function runDeterministicSafetyCheck(content: string): ModerationDecision {
  const normalized = content.replace(/[\u200B-\u200D\uFEFF]/g, '').trim();
  for (const pattern of BLOCKED_PATTERNS) {
    if (pattern.test(normalized)) {
      return {
        allowed: false,
        reason: 'Message violates community safety guidelines (abusive or harmful content).',
      };
    }
  }
  return { allowed: true };
}

/**
 * Parses either structured JSON classifier output (`{"allowed": boolean, ...}` /
 * `{"safe": boolean, ...}`) or Llama-Guard style line responses (`safe` / `unsafe`).
 */
export function parseSafetyClassifierResponse(raw: string): ModerationDecision {
  const cleaned = stripThinkingTags(raw).trim();
  const lower = cleaned.toLowerCase();

  if (lower === 'safe' || lower.startsWith('safe\n')) {
    return { allowed: true };
  }
  if (lower === 'unsafe' || lower.startsWith('unsafe\n')) {
    return {
      allowed: false,
      reason: 'Message blocked by AI safety classifier.',
    };
  }

  const parsed = JSON.parse(cleaned) as {
    allowed?: unknown;
    safe?: unknown;
    reason?: unknown;
    category?: unknown;
  };

  const isAllowed =
    typeof parsed.allowed === 'boolean'
      ? parsed.allowed
      : typeof parsed.safe === 'boolean'
        ? parsed.safe
        : null;

  if (isAllowed === null) {
    throw new Error('Invalid safety classifier payload');
  }

  const reason =
    typeof parsed.reason === 'string' && parsed.reason.trim()
      ? parsed.reason.trim()
      : typeof parsed.category === 'string' && parsed.category.trim()
        ? `Message blocked by safety classifier (${parsed.category.trim()}).`
        : 'Message blocked by AI content moderation.';

  return { allowed: isAllowed, reason };
}

const MODERATION_CACHE_MAX = 500;
const MODERATION_CACHE_TTL_MS = 5 * 60 * 1000;
const moderationVerdictCache = new Map<
  string,
  { decision: ModerationDecision; expiresAt: number }
>();

function getCachedModerationDecision(key: string): ModerationDecision | null {
  const hit = moderationVerdictCache.get(key);
  if (!hit) return null;
  if (hit.expiresAt <= Date.now()) {
    moderationVerdictCache.delete(key);
    return null;
  }
  moderationVerdictCache.delete(key);
  moderationVerdictCache.set(key, hit);
  return hit.decision;
}

function setCachedModerationDecision(
  key: string,
  decision: ModerationDecision,
): void {
  if (moderationVerdictCache.has(key)) {
    moderationVerdictCache.delete(key);
  }
  while (moderationVerdictCache.size >= MODERATION_CACHE_MAX) {
    const oldest = moderationVerdictCache.keys().next().value;
    if (oldest === undefined) break;
    moderationVerdictCache.delete(oldest);
  }
  moderationVerdictCache.set(key, {
    decision,
    expiresAt: Date.now() + MODERATION_CACHE_TTL_MS,
  });
}

const defaultAiModerator: AiModerationEvaluator = async (
  content: string,
): Promise<ModerationDecision> => {
  const aiClient = getAiClient();
  const moderationModel =
    config.OLLAMA_MODERATION_MODEL ??
    (aiClient.provider === 'ollama' ? config.OLLAMA_MODEL : undefined);
  const strictAiRequired =
    requireAiOverrideForTesting ?? config.MODERATION_REQUIRE_AI;

  const raw = await aiClient.generateText({
    model: moderationModel,
    systemInstruction:
      'You are a dedicated safety classifier for a live cricket fan chat room. Classify whether the user message is safe or contains abuse, harassment, hate speech, profanity, slurs, threats, or phishing. Respond ONLY with JSON: {"allowed": boolean, "category": string, "reason": string}.',
    userPrompt: `Classify this fan chat message:\n"""${content}"""`,
    responseMimeType: 'application/json',
    temperature: 0,
    maxOutputTokens: 120,
    timeoutMs: strictAiRequired
      ? config.AI_TIMEOUT_MS
      : Math.min(config.AI_TIMEOUT_MS, 1500),
  });

  return parseSafetyClassifierResponse(raw);
};

let customModeratorForTesting: AiModerationEvaluator | null = null;
let requireAiOverrideForTesting: boolean | null = null;
let moderationAiCooldownUntil = 0;

export function setModerationEvaluatorForTesting(
  evaluator: AiModerationEvaluator | null,
): void {
  customModeratorForTesting = evaluator;
  moderationVerdictCache.clear();
  moderationAiCooldownUntil = 0;
}

export function setRequireAiModerationForTesting(requireAi: boolean | null): void {
  requireAiOverrideForTesting = requireAi;
}

/**
 * Evaluates fan chat content before persistence or broadcast.
 * - Deterministic safety rules run first (`422 MODERATION_BLOCKED`).
 * - Dedicated Ollama / LLM safety classifier checks nuanced abuse (`422`).
 * - When `MODERATION_REQUIRE_AI=true` (or custom test evaluator fails), any AI outage
 *   fails closed with `503 MODERATION_UNAVAILABLE`.
 * - When `MODERATION_REQUIRE_AI=false` and the local model is offline, logs a warning
 *   and falls back to deterministic safety filtering so Fan Chat remains operational.
 */
export async function moderateChatContent(content: string): Promise<void> {
  const localCheck = runDeterministicSafetyCheck(content);
  if (!localCheck.allowed) {
    throw new AppError(
      422,
      'MODERATION_BLOCKED',
      localCheck.reason ?? 'Message blocked by content moderation.',
    );
  }

  const aiClient = getAiClient();
  const strictAiRequired =
    requireAiOverrideForTesting ?? config.MODERATION_REQUIRE_AI;
  const shouldUseAiModerator =
    customModeratorForTesting !== null ||
    aiClient.isConfigured() ||
    strictAiRequired;

  if (!shouldUseAiModerator) {
    return;
  }

  if (
    customModeratorForTesting === null &&
    !aiClient.isConfigured() &&
    strictAiRequired
  ) {
    throw new AppError(
      503,
      'MODERATION_UNAVAILABLE',
      'Chat moderation service is unavailable. Please try again later.',
    );
  }

  const cacheKey = content.replace(/[\u200B-\u200D\uFEFF]/g, '').trim().toLowerCase();
  if (customModeratorForTesting === null) {
    if (!strictAiRequired && Date.now() < moderationAiCooldownUntil) {
      return;
    }
    const cached = getCachedModerationDecision(cacheKey);
    if (cached) {
      if (!cached.allowed) {
        throw new AppError(
          422,
          'MODERATION_BLOCKED',
          cached.reason ?? 'Message blocked by AI content moderation.',
        );
      }
      return;
    }
  }

  const evaluator = customModeratorForTesting ?? defaultAiModerator;
  let decision: ModerationDecision;

  try {
    decision = await evaluator(content);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (customModeratorForTesting !== null || strictAiRequired) {
      console.error(
        '[krikbuzz-moderation] AI moderation provider failed (failing closed):',
        message,
      );
      throw new AppError(
        503,
        'MODERATION_UNAVAILABLE',
        'Chat moderation is temporarily unavailable. Your message was not posted.',
      );
    }

    moderationAiCooldownUntil = Date.now() + 60_000;
    console.warn(
      '[krikbuzz-moderation] Local AI classifier offline; using deterministic safety fallback:',
      message,
    );
    return;
  }

  if (customModeratorForTesting === null) {
    setCachedModerationDecision(cacheKey, decision);
  }

  if (!decision.allowed) {
    throw new AppError(
      422,
      'MODERATION_BLOCKED',
      decision.reason ?? 'Message blocked by AI content moderation.',
    );
  }
}
