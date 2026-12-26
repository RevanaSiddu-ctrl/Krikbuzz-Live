import { config } from '../config/env.js';

export interface GeminiGenerateOptions {
  systemInstruction: string;
  userPrompt: string;
  timeoutMs?: number;
  responseMimeType?: 'text/plain' | 'application/json';
  temperature?: number;
  maxOutputTokens?: number;
}

export interface GeminiClient {
  isConfigured: () => boolean;
  generateText: (options: GeminiGenerateOptions) => Promise<string>;
  transcribeAudio?: (params: {
    audioBase64: string;
    mimeType: string;
    timeoutMs?: number;
  }) => Promise<string>;
}

const MODEL_COOLDOWN_MS = 10 * 60 * 1000;
const modelCooldownUntil = new Map<string, number>();

function isModelOnCooldown(model: string): boolean {
  const until = modelCooldownUntil.get(model);
  if (!until) return false;
  if (Date.now() >= until) {
    modelCooldownUntil.delete(model);
    return false;
  }
  return true;
}

function getCandidateModels(preferred: string[]): string[] {
  const unique = Array.from(new Set(preferred.map((m) => m.trim()).filter(Boolean)));
  const active = unique.filter((m) => !isModelOnCooldown(m));
  return active.length > 0 ? active : unique;
}

async function callGeminiGenerateContent(params: {
  apiKey: string;
  model: string;
  body: Record<string, unknown>;
  timeoutMs: number;
}): Promise<{ ok: true; text: string } | { ok: false; status: number; retryNext: boolean }> {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(params.model)}:generateContent`;
  const response = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-goog-api-key': params.apiKey,
    },
    signal: AbortSignal.timeout(params.timeoutMs),
    body: JSON.stringify(params.body),
  });

  if (!response.ok) {
    const retryNext =
      response.status === 429 || response.status === 404 || response.status === 400;
    if (response.status === 429 || response.status === 404) {
      modelCooldownUntil.set(params.model, Date.now() + MODEL_COOLDOWN_MS);
    }
    return { ok: false, status: response.status, retryNext };
  }

  const data = (await response.json()) as {
    candidates?: Array<{
      content?: {
        parts?: Array<{ text?: string }>;
      };
    }>;
  };

  const text = data.candidates?.[0]?.content?.parts?.[0]?.text?.trim() ?? '';
  return { ok: true, text };
}

const defaultGeminiClient: GeminiClient = {
  isConfigured: () => Boolean(config.GEMINI_API_KEY),
  async generateText(options: GeminiGenerateOptions): Promise<string> {
    const apiKey = config.GEMINI_API_KEY;
    if (!apiKey) {
      throw new Error('GEMINI_API_KEY is not configured');
    }

    const timeoutMs = options.timeoutMs ?? config.AI_TIMEOUT_MS;
    const candidates = getCandidateModels([
      config.GEMINI_MODEL,
      'gemini-3.1-flash-lite',
      'gemini-3.5-flash',
      'gemini-3.6-flash',
    ]);

    let lastStatus = 500;
    for (const model of candidates) {
      const isGemini25 = model.toLowerCase().includes('2.5');
      const result = await callGeminiGenerateContent({
        apiKey,
        model,
        timeoutMs,
        body: {
          system_instruction: {
            parts: [{ text: options.systemInstruction }],
          },
          contents: [
            {
              role: 'user',
              parts: [{ text: options.userPrompt }],
            },
          ],
          generationConfig: {
            temperature: options.temperature ?? 0.2,
            maxOutputTokens: options.maxOutputTokens ?? 256,
            ...(isGemini25 ? { thinkingConfig: { thinkingBudget: 0 } } : {}),
            ...(options.responseMimeType
              ? { responseMimeType: options.responseMimeType }
              : {}),
          },
        },
      });

      if (result.ok) {
        if (!result.text) {
          throw new Error('Gemini API returned an empty response');
        }
        return result.text;
      }

      lastStatus = result.status;
      if (!result.retryNext) {
        break;
      }
    }

    throw new Error(`Gemini API failed with status ${lastStatus}`);
  },

  async transcribeAudio(params: {
    audioBase64: string;
    mimeType: string;
    timeoutMs?: number;
  }): Promise<string> {
    const apiKey = config.GEMINI_API_KEY;
    if (!apiKey) {
      throw new Error('GEMINI_API_KEY is not configured');
    }

    const timeoutMs = params.timeoutMs ?? Math.max(config.AI_TIMEOUT_MS, 8000);
    const candidates = getCandidateModels([
      'gemini-3.5-transcribe',
      'gemini-3.5-flash',
      'gemini-3.1-flash-lite',
      config.GEMINI_MODEL,
    ]);

    let lastStatus = 500;
    for (const model of candidates) {
      const isGemini25 = model.toLowerCase().includes('2.5');
      const result = await callGeminiGenerateContent({
        apiKey,
        model,
        timeoutMs,
        body: {
          contents: [
            {
              role: 'user',
              parts: [
                {
                  inlineData: {
                    mimeType: params.mimeType,
                    data: params.audioBase64,
                  },
                },
                {
                  text: 'Transcribe the user spoken audio verbatim as a short English question about a cricket match. Output ONLY the exact spoken words, with no commentary or extra text. If no clear speech is audible, return an empty string.',
                },
              ],
            },
          ],
          generationConfig: {
            temperature: 0,
            maxOutputTokens: 120,
            ...(isGemini25 ? { thinkingConfig: { thinkingBudget: 0 } } : {}),
          },
        },
      });

      if (result.ok) {
        return result.text;
      }

      lastStatus = result.status;
      if (!result.retryNext) {
        break;
      }
    }

    throw new Error(`Gemini audio transcription failed with status ${lastStatus}`);
  },
};

let activeGeminiClient: GeminiClient = defaultGeminiClient;

export function setGeminiClientForTesting(client: GeminiClient | null): void {
  activeGeminiClient = client ?? defaultGeminiClient;
}

export function getGeminiClient(): GeminiClient {
  return activeGeminiClient;
}
