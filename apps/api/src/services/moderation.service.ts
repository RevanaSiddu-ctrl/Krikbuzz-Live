import { config } from '../config/env.js';
import { AppError } from '../utils/errors.js';
import { getGeminiClient } from './gemini.service.js';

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

const defaultAiModerator: AiModerationEvaluator = async (
  content: string,
): Promise<ModerationDecision> => {
  const gemini = getGeminiClient();
  const raw = await gemini.generateText({
    systemInstruction:
      'You are a strict chat safety moderator for a live cricket fan chat room. Classify whether the message is safe or contains abuse, hate speech, harassment, profanity, slurs, threats, or spam. Respond ONLY with JSON: {"allowed": boolean, "reason": string}.',
    userPrompt: `Moderate this fan chat message:\n"""${content}"""`,
    responseMimeType: 'application/json',
    temperature: 0,
    maxOutputTokens: 120,
  });

  const parsed = JSON.parse(raw) as { allowed?: unknown; reason?: unknown };
  if (typeof parsed.allowed !== 'boolean') {
    throw new Error('Invalid moderation JSON payload');
  }

  return {
    allowed: parsed.allowed,
    reason:
      typeof parsed.reason === 'string' && parsed.reason.trim()
        ? parsed.reason.trim()
        : 'Message blocked by AI moderation.',
  };
};

let customModeratorForTesting: AiModerationEvaluator | null = null;

export function setModerationEvaluatorForTesting(
  evaluator: AiModerationEvaluator | null,
): void {
  customModeratorForTesting = evaluator;
}

/**
 * Evaluates fan chat content before persistence or broadcast.
 * Fail-closed policy:
 * - Blocked abusive content throws HTTP 422 (MODERATION_BLOCKED).
 * - If the AI moderation provider is enabled/required and fails or times out,
 *   throws HTTP 503 (MODERATION_UNAVAILABLE) and NEVER silently allows unmoderated messages.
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

  const geminiConfigured = getGeminiClient().isConfigured();
  const shouldUseAiModerator =
    customModeratorForTesting !== null ||
    geminiConfigured ||
    config.MODERATION_REQUIRE_AI;

  if (!shouldUseAiModerator) {
    return;
  }

  if (customModeratorForTesting === null && !geminiConfigured && config.MODERATION_REQUIRE_AI) {
    throw new AppError(
      503,
      'MODERATION_UNAVAILABLE',
      'Chat moderation service is unavailable. Please try again later.',
    );
  }

  const evaluator = customModeratorForTesting ?? defaultAiModerator;
  let decision: ModerationDecision;

  try {
    decision = await evaluator(content);
  } catch (err) {
    console.error(
      '[krikbuzz-moderation] AI moderation provider failed (failing closed):',
      err instanceof Error ? err.message : err,
    );
    throw new AppError(
      503,
      'MODERATION_UNAVAILABLE',
      'Chat moderation is temporarily unavailable. Your message was not posted.',
    );
  }

  if (!decision.allowed) {
    throw new AppError(
      422,
      'MODERATION_BLOCKED',
      decision.reason ?? 'Message blocked by AI content moderation.',
    );
  }
}
