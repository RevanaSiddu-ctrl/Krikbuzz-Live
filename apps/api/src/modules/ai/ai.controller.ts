import type { NextFunction, Request, Response } from 'express';
import type {
  AskMatchInput,
  AskMatchResponse,
  TranscribeAudioResponse,
} from '@krikbuzz/shared';
import { getAiClient } from '../../services/aiClient.service.js';
import { AppError, BadRequestError } from '../../utils/errors.js';
import { askMatchQuestion } from './askMatch.service.js';

export async function handleAskMatch(
  req: Request,
  res: Response<AskMatchResponse>,
  next: NextFunction,
): Promise<void> {
  try {
    const matchId = String(req.params.id ?? '');
    const { question } = req.body as AskMatchInput;
    const answer = await askMatchQuestion(matchId, question);
    res.status(200).json({ answer });
  } catch (err) {
    next(err);
  }
}

export async function handleTranscribeMatchAudio(
  req: Request,
  res: Response<TranscribeAudioResponse>,
  next: NextFunction,
): Promise<void> {
  try {
    const body = req.body as unknown;
    if (!Buffer.isBuffer(body) || body.length === 0) {
      throw new BadRequestError(
        'EMPTY_AUDIO',
        'No audio recording was received. Please speak clearly and try again.',
      );
    }

    const rawMime = String(req.headers['content-type'] ?? 'audio/webm');
    const mimeType = rawMime.split(';')[0]?.trim() || 'audio/webm';
    if (!mimeType.startsWith('audio/')) {
      throw new BadRequestError(
        'UNSUPPORTED_AUDIO_TYPE',
        'Unsupported audio format. Please record microphone audio.',
      );
    }

    const aiClient = getAiClient();
    if (!aiClient.isConfigured() || !aiClient.transcribeAudio) {
      throw new AppError(
        503,
        'TRANSCRIPTION_UNAVAILABLE',
        'Server voice transcription is not configured. Please use Chrome/Edge voice input or type your question.',
      );
    }

    let transcript = '';
    try {
      transcript = (
        await aiClient.transcribeAudio({
          audioBase64: body.toString('base64'),
          mimeType,
        })
      ).trim();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.warn('[krikbuzz-ai] Audio transcription unavailable:', msg);
      throw new AppError(
        503,
        'TRANSCRIPTION_UNAVAILABLE',
        'Voice transcription service is temporarily busy. Please try again shortly or type your question.',
      );
    }

    if (!transcript) {
      throw new BadRequestError(
        'NO_SPEECH_DETECTED',
        'No clear speech was detected. Tap the microphone and try again.',
      );
    }

    res.status(200).json({ transcript });
  } catch (err) {
    next(err);
  }
}
