import type { FormEvent } from 'react';
import type { BallEventDto, MatchDetailDto } from '@krikbuzz/shared';
import { Loader2, Mic, MicOff, Square, Volume2, VolumeX } from 'lucide-react';
import {
  isSpeechSynthesisSupported,
  isVoiceInputAvailable,
} from '../../lib/voice';
import {
  buildLiveCommentaryPulse,
  type AskThreadEntry,
} from './matchHelpers';

interface AskMatchSectionProps {
  match: MatchDetailDto;
  activeInnings: MatchDetailDto['innings'][number] | undefined;
  latestBall: BallEventDto | undefined;
  autoSpeak: boolean;
  isSpeaking: boolean;
  speakingEntryId: string | null;
  onToggleAutoSpeak: () => void;
  onStopSpeaking: () => void;
  onSpeakEntry: (entryId: string, text: string) => void;
  asking: boolean;
  isOfflineMode: boolean;
  askThread: AskThreadEntry[];
  voiceListening: boolean;
  voiceStatusText?: string | null;
  askError: string | null;
  askQuestion: string;
  onAskQuestionChange: (q: string) => void;
  onSelectQuickQuestion: (q: string) => void;
  onToggleVoiceInput: () => void;
  onSubmitAskMatch: (event: FormEvent) => void;
}

const SAMPLE_QUESTIONS = [
  'Who is the top scorer?',
  'What is the current score?',
  'Who has the best bowling figures?',
  'What is the current over?',
] as const;

/** Two-part Match AI module: live score commentary pulse + grounded Ask the Match Q&A with Voice. */
export function AskMatchSection({
  match,
  activeInnings,
  latestBall,
  autoSpeak,
  isSpeaking,
  speakingEntryId,
  onToggleAutoSpeak,
  onStopSpeaking,
  onSpeakEntry,
  asking,
  isOfflineMode,
  askThread,
  voiceListening,
  voiceStatusText,
  askError,
  askQuestion,
  onAskQuestionChange,
  onSelectQuickQuestion,
  onToggleVoiceInput,
  onSubmitAskMatch,
}: AskMatchSectionProps) {
  return (
    <div className="mt-4 flex flex-1 flex-col gap-4">
      <div
        aria-label="Live score commentary"
        className="rounded-xl border border-[#223324] bg-[#0D130E] p-3.5"
      >
        <div className="flex items-center justify-between gap-2">
          <span className="font-mono text-[11px] font-semibold uppercase tracking-wider text-[#A3E635]">
            1 · Live Match Commentary
          </span>
          <span className="font-mono text-[10px] text-zinc-500">
            Score-grounded
          </span>
        </div>
        <p
          data-testid="live-ai-commentary"
          className="mt-1.5 text-xs leading-relaxed text-zinc-300"
        >
          {buildLiveCommentaryPulse(match, activeInnings, latestBall)}
        </p>
      </div>

      <div
        aria-label="Ask the Match Chat"
        className="flex flex-1 flex-col gap-2.5 border-t border-[#1E2720] pt-3.5"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="font-mono text-[11px] font-semibold uppercase tracking-wider text-zinc-200">
            2 · Ask the Match Chat
          </span>
          <div className="flex items-center gap-2">
            {isSpeechSynthesisSupported() && (
              <button
                type="button"
                onClick={onToggleAutoSpeak}
                aria-pressed={autoSpeak}
                className={`inline-flex items-center gap-1 rounded px-2 py-0.5 font-mono text-[10px] transition ${
                  autoSpeak
                    ? 'bg-[#A3E635]/15 text-[#A3E635] ring-1 ring-[#A3E635]/35'
                    : 'bg-[#171E18] text-zinc-400 ring-1 ring-[#253027]'
                }`}
                title="Automatically speak Match AI replies"
              >
                {autoSpeak ? (
                  <Volume2 className="h-3 w-3" />
                ) : (
                  <VolumeX className="h-3 w-3" />
                )}
                {autoSpeak ? 'Voice On' : 'Voice Muted'}
              </button>
            )}
            {isSpeaking && (
              <button
                type="button"
                onClick={onStopSpeaking}
                aria-label="Stop spoken response"
                className="inline-flex items-center gap-1 rounded bg-red-500/15 px-2 py-0.5 font-mono text-[10px] font-semibold text-red-300 ring-1 ring-red-500/35 hover:bg-red-500/25"
              >
                <Square className="h-2.5 w-2.5 fill-current" />
                Stop Speaking
              </button>
            )}
          </div>
        </div>

        <div className="flex flex-wrap gap-1.5">
          {SAMPLE_QUESTIONS.map((sample) => (
            <button
              key={sample}
              type="button"
              disabled={asking || isOfflineMode}
              onClick={() => onSelectQuickQuestion(sample)}
              className="rounded-lg border border-[#242F25] bg-[#0D120E] px-2.5 py-1 text-[11px] text-zinc-300 transition hover:border-[#A3E635]/50 hover:text-white disabled:opacity-50"
            >
              {sample}
            </button>
          ))}
        </div>

        {askThread.length > 0 && (
          <div className="max-h-48 space-y-2 overflow-y-auto pr-1">
            {askThread.map((entry) => (
              <div key={entry.id} className="space-y-1.5 text-xs">
                <div className="rounded-lg border border-[#222B23] bg-[#0D120E] px-3 py-2 text-zinc-100">
                  <span className="font-mono text-[10px] uppercase text-zinc-400">
                    You ·{' '}
                  </span>
                  {entry.question}
                </div>
                <div className="rounded-lg border border-[#28402A] bg-[#132215] px-3 py-2 leading-relaxed text-zinc-200">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <span className="font-mono text-[10px] uppercase text-[#A3E635]">
                        Match AI ·{' '}
                      </span>
                      {entry.answer}
                    </div>
                    {isSpeechSynthesisSupported() && (
                      <button
                        type="button"
                        onClick={() =>
                          speakingEntryId === entry.id
                            ? onStopSpeaking()
                            : onSpeakEntry(entry.id, entry.answer)
                        }
                        aria-label={
                          speakingEntryId === entry.id
                            ? 'Stop reading answer'
                            : 'Read answer aloud'
                        }
                        className="shrink-0 rounded p-1 text-zinc-400 transition hover:bg-[#1B2F1E] hover:text-[#A3E635]"
                      >
                        {speakingEntryId === entry.id ? (
                          <Square className="h-3 w-3 fill-current text-red-400" />
                        ) : (
                          <Volume2 className="h-3.5 w-3.5" />
                        )}
                      </button>
                    )}
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}

        {voiceListening && (
          <p
            role="status"
            className="flex items-center gap-2 rounded-lg border border-[#A3E635]/35 bg-[#A3E635]/10 px-3 py-1.5 text-[11px] text-[#A3E635]"
          >
            <Mic className="h-3.5 w-3.5 animate-pulse" />
            {voiceStatusText || 'Listening... speak your cricket question clearly.'}
          </p>
        )}

        {askError && (
          <p
            role="alert"
            className="rounded-lg border border-red-500/35 bg-red-500/10 px-3 py-2 text-xs text-red-300"
          >
            {askError}
          </p>
        )}

        <form onSubmit={onSubmitAskMatch} className="flex gap-2">
          <button
            type="button"
            onClick={onToggleVoiceInput}
            disabled={asking || isOfflineMode}
            aria-label={voiceListening ? 'Stop voice input' : 'Ask by voice'}
            aria-pressed={voiceListening}
            title={
              isVoiceInputAvailable()
                ? voiceListening
                  ? 'Stop listening'
                  : 'Ask using microphone'
                : 'Speech recognition unavailable in this browser'
            }
            className={`inline-flex shrink-0 items-center justify-center rounded-lg border px-2.5 py-2 text-xs transition disabled:opacity-50 ${
              voiceListening
                ? 'border-red-500/40 bg-red-500/15 text-red-300'
                : 'border-[#242F25] bg-[#0D120E] text-[#A3E635] hover:border-[#A3E635]/60'
            }`}
          >
            {voiceListening ? (
              <MicOff className="h-4 w-4" />
            ) : (
              <Mic className="h-4 w-4" />
            )}
          </button>
          <input
            type="text"
            value={askQuestion}
            onChange={(e) => onAskQuestionChange(e.target.value)}
            placeholder={
              isOfflineMode
                ? 'Offline — Ask AI requires connection'
                : 'Ask or tap mic (e.g., top scorer)...'
            }
            disabled={asking || isOfflineMode}
            aria-label="Ask the Match question"
            className="min-w-0 flex-1 rounded-lg border border-[#242F25] bg-[#0D120E] px-3 py-2 text-xs text-zinc-100 placeholder-zinc-500 focus:border-[#A3E635] focus:outline-none disabled:opacity-60"
          />
          <button
            type="submit"
            disabled={asking || isOfflineMode || !askQuestion.trim()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#A3E635] px-3.5 py-2 text-xs font-bold text-[#0B0E0C] transition hover:bg-[#B4F04E] disabled:opacity-50"
          >
            {asking ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                Asking...
              </>
            ) : (
              'Ask'
            )}
          </button>
        </form>
      </div>
    </div>
  );
}
