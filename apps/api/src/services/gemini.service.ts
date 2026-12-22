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
}

const defaultGeminiClient: GeminiClient = {
  isConfigured: () => Boolean(config.GEMINI_API_KEY),
  async generateText(options: GeminiGenerateOptions): Promise<string> {
    const apiKey = config.GEMINI_API_KEY;
    if (!apiKey) {
      throw new Error('GEMINI_API_KEY is not configured');
    }

    const timeoutMs = options.timeoutMs ?? config.AI_TIMEOUT_MS;
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(config.GEMINI_MODEL)}:generateContent`;

    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey,
      },
      signal: AbortSignal.timeout(timeoutMs),
      body: JSON.stringify({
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
          ...(options.responseMimeType
            ? { responseMimeType: options.responseMimeType }
            : {}),
        },
      }),
    });

    if (!response.ok) {
      throw new Error(`Gemini API failed with status ${response.status}`);
    }

    const data = (await response.json()) as {
      candidates?: Array<{
        content?: {
          parts?: Array<{ text?: string }>;
        };
      }>;
    };

    const text = data.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
    if (!text) {
      throw new Error('Gemini API returned an empty response');
    }

    return text;
  },
};

let activeGeminiClient: GeminiClient = defaultGeminiClient;

export function setGeminiClientForTesting(client: GeminiClient | null): void {
  activeGeminiClient = client ?? defaultGeminiClient;
}

export function getGeminiClient(): GeminiClient {
  return activeGeminiClient;
}
