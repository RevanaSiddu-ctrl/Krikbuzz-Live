import { config } from '../config/env.js';
import { getGeminiClient } from './gemini.service.js';

export type AiProviderKind = 'ollama' | 'gemini';

export interface AiGenerateOptions {
  systemInstruction: string;
  userPrompt: string;
  model?: string;
  timeoutMs?: number;
  responseMimeType?: 'text/plain' | 'application/json';
  temperature?: number;
  maxOutputTokens?: number;
}

export interface AiClient {
  provider: AiProviderKind | 'custom';
  isConfigured: () => boolean;
  generateText: (options: AiGenerateOptions) => Promise<string>;
  transcribeAudio?: (params: {
    audioBase64: string;
    mimeType: string;
    timeoutMs?: number;
  }) => Promise<string>;
}

/**
 * Removes optional reasoning blocks (e.g., `<think>...</think>`) emitted by
 * Qwen3 / reasoning models so downstream JSON parsers and UI consumers get clean text.
 */
export function stripThinkingTags(raw: string): string {
  return raw
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/<think>[\s\S]*$/gi, '')
    .trim();
}

export function createOllamaClient(overrides?: {
  baseUrl?: string;
  model?: string;
  think?: boolean;
  defaultTimeoutMs?: number;
}): AiClient {
  const baseUrl = (overrides?.baseUrl ?? config.OLLAMA_BASE_URL).replace(/\/+$/, '');
  const defaultModel = overrides?.model ?? config.OLLAMA_MODEL;
  const think = overrides?.think ?? config.OLLAMA_THINK;
  const defaultTimeoutMs = overrides?.defaultTimeoutMs ?? config.AI_TIMEOUT_MS;

  return {
    provider: 'ollama',
    isConfigured: () => Boolean(baseUrl && defaultModel),
    async generateText(options: AiGenerateOptions): Promise<string> {
      const timeoutMs = options.timeoutMs ?? defaultTimeoutMs;
      const model = options.model ?? defaultModel;
      const endpoint = `${baseUrl}/api/chat`;

      const response = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        signal: AbortSignal.timeout(timeoutMs),
        body: JSON.stringify({
          model,
          stream: false,
          think,
          ...(options.responseMimeType === 'application/json' ? { format: 'json' } : {}),
          messages: [
            { role: 'system', content: options.systemInstruction },
            {
              role: 'user',
              content:
                !think && model.toLowerCase().includes('qwen3')
                  ? `/no_think\n${options.userPrompt}`
                  : options.userPrompt,
            },
          ],
          options: {
            temperature: options.temperature ?? 0.2,
            num_predict: options.maxOutputTokens ?? 220,
          },
        }),
      });

      if (!response.ok) {
        throw new Error(`Ollama API failed with status ${response.status}`);
      }

      const data = (await response.json()) as {
        message?: { content?: string };
        response?: string;
      };

      const rawText = data.message?.content ?? data.response ?? '';
      const cleaned = stripThinkingTags(rawText);
      if (!cleaned) {
        throw new Error('Ollama API returned an empty response');
      }

      return cleaned;
    },
  };
}

let customAiClientForTesting: AiClient | null = null;

export function setAiClientForTesting(client: AiClient | null): void {
  customAiClientForTesting = client;
}

/**
 * Returns the active backend-only AI client (Ollama by default, or Gemini when configured).
 * Never exposed to frontend clients.
 */
export function getAiClient(): AiClient {
  if (customAiClientForTesting) {
    return customAiClientForTesting;
  }

  if (config.AI_PROVIDER === 'gemini') {
    const gemini = getGeminiClient();
    return {
      provider: 'gemini',
      isConfigured: () => gemini.isConfigured(),
      generateText: (opts) => gemini.generateText(opts),
      transcribeAudio: gemini.transcribeAudio
        ? (params) => gemini.transcribeAudio!(params)
        : undefined,
    };
  }

  return createOllamaClient();
}
