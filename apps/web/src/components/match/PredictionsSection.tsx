import type { FormEvent } from 'react';
import {
  PREDICTION_BUCKETS,
  type BallEventDto,
  type LeaderboardEntryDto,
  type MatchDetailDto,
  type PredictionBucket,
  type PredictionDto,
} from '@krikbuzz/shared';

interface PredictionsSectionProps {
  match: MatchDetailDto;
  activeInnings: MatchDetailDto['innings'][number] | undefined;
  currentCycleBalls: BallEventDto[];
  predInnings: number;
  onPredInningsChange: (innings: number) => void;
  predOver: number;
  onPredOverChange: (over: number) => void;
  predBucket: PredictionBucket;
  onPredBucketChange: (bucket: PredictionBucket) => void;
  predFeedback: { kind: 'success' | 'error'; message: string } | null;
  predSubmitting: boolean;
  isOfflineMode: boolean;
  leaderboard: LeaderboardEntryDto[];
  myPredictions: PredictionDto[];
  onSubmitPrediction: (event: FormEvent) => void;
}

/** Over run-bucket prediction form, user prediction history, and live leaderboard. */
export function PredictionsSection({
  match,
  activeInnings,
  currentCycleBalls,
  predInnings,
  onPredInningsChange,
  predOver,
  onPredOverChange,
  predBucket,
  onPredBucketChange,
  predFeedback,
  predSubmitting,
  isOfflineMode,
  leaderboard,
  myPredictions,
  onSubmitPrediction,
}: PredictionsSectionProps) {
  const currentOverStarted = activeInnings
    ? Math.floor(activeInnings.legalBalls / 6) +
      (activeInnings.legalBalls % 6 > 0 ? 1 : 0)
    : 0;
  const selectedOverAlreadyStarted =
    predInnings < match.currentInningsNumber ||
    (activeInnings !== undefined &&
      predInnings === activeInnings.inningsNumber &&
      activeInnings.legalBalls > (predOver - 1) * 6) ||
    currentCycleBalls.some(
      (b) => b.inningsNumber === predInnings && b.overNumber === predOver,
    );

  return (
    <div className="mt-4 space-y-4">
      <form onSubmit={onSubmitPrediction} className="space-y-3">
        <div className="grid grid-cols-2 gap-2.5">
          <div>
            <label
              htmlFor="pred-innings"
              className="block text-[11px] font-medium text-zinc-400"
            >
              Innings
            </label>
            <select
              id="pred-innings"
              value={predInnings}
              onChange={(e) => onPredInningsChange(Number(e.target.value))}
              className="mt-1 w-full rounded-lg border border-[#242F25] bg-[#0D120E] px-3 py-2 text-xs text-zinc-100 focus:border-[#A3E635] focus:outline-none"
            >
              <option value={1}>1st Innings</option>
              <option value={2}>2nd Innings</option>
            </select>
          </div>
          <div>
            <label
              htmlFor="pred-over"
              className="block text-[11px] font-medium text-zinc-400"
            >
              Over Number (1–{match.oversLimit})
            </label>
            <input
              id="pred-over"
              type="number"
              min={1}
              max={match.oversLimit}
              value={predOver}
              onChange={(e) => onPredOverChange(Number(e.target.value))}
              className="mt-1 w-full rounded-lg border border-[#242F25] bg-[#0D120E] px-3 py-2 text-xs text-zinc-100 focus:border-[#A3E635] focus:outline-none"
            />
          </div>
        </div>

        <div>
          <span className="block text-[11px] font-medium text-zinc-400">
            Runs Bucket (10 pts exact · 3 pts adjacent)
          </span>
          <div
            className="mt-1.5 grid grid-cols-3 gap-2"
            role="group"
            aria-label="Prediction runs bucket"
          >
            {PREDICTION_BUCKETS.map((b) => {
              const selected = predBucket === b;
              return (
                <button
                  key={b}
                  type="button"
                  onClick={() => onPredBucketChange(b)}
                  aria-pressed={selected}
                  className={`rounded-lg px-2.5 py-2 font-mono text-xs font-semibold transition ${
                    selected
                      ? 'bg-[#A3E635] text-[#0B0E0C]'
                      : 'border border-[#242F25] bg-[#0D120E] text-zinc-300 hover:border-[#344636] hover:text-white'
                  }`}
                >
                  {b} runs
                </button>
              );
            })}
          </div>
        </div>

        <p className="font-mono text-[11px] text-zinc-400">
          {selectedOverAlreadyStarted
            ? `Current over ${currentOverStarted || predOver} is locked — choose an upcoming over before its first ball.`
            : `Open for prediction before Inn ${predInnings} Over ${predOver} begins.`}
        </p>

        {predFeedback && (
          <p
            role="alert"
            className={`rounded-lg px-3 py-2 text-xs font-medium ${
              predFeedback.kind === 'success'
                ? 'border border-[#A3E635]/35 bg-[#A3E635]/10 text-[#A3E635]'
                : 'border border-red-500/35 bg-red-500/10 text-red-300'
            }`}
          >
            {predFeedback.message}
          </p>
        )}

        <button
          type="submit"
          disabled={predSubmitting || isOfflineMode}
          className="w-full rounded-xl bg-[#A3E635] px-4 py-2.5 text-xs font-bold text-[#0B0E0C] transition hover:bg-[#B4F04E] disabled:opacity-60"
        >
          {isOfflineMode
            ? 'Offline — Predictions Disabled'
            : predSubmitting
              ? 'Submitting...'
              : 'Lock Over Prediction'}
        </button>
      </form>

      <div className="border-t border-[#1E2720] pt-3">
        <h3 className="font-mono text-[11px] uppercase tracking-wider text-zinc-400">
          Leaderboard ({leaderboard.length})
        </h3>
        {leaderboard.length === 0 ? (
          <p className="mt-2 text-xs text-zinc-500">
            No scored predictions yet.
          </p>
        ) : (
          <ul className="mt-2 space-y-1.5">
            {leaderboard.slice(0, 6).map((entry) => (
              <li
                key={entry.userId}
                className="flex items-center justify-between rounded-lg border border-[#1E2720] bg-[#0D120E] px-3 py-2 text-xs"
              >
                <span className="text-zinc-200">
                  <span className="mr-2 font-mono font-semibold text-[#A3E635]">
                    #{entry.rank}
                  </span>
                  {entry.userName}
                </span>
                <span className="font-mono font-bold text-white">
                  {entry.totalPoints} pts
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>

      {myPredictions.length > 0 && (
        <div className="border-t border-[#1E2720] pt-3">
          <h3 className="font-mono text-[11px] uppercase tracking-wider text-zinc-400">
            Your Predictions ({myPredictions.length})
          </h3>
          <ul className="mt-2 space-y-1.5">
            {myPredictions.slice(-5).map((p) => {
              const outcomeLabel =
                p.pointsAwarded === null
                  ? 'Pending'
                  : p.pointsAwarded === 10
                    ? '+10 Exact'
                    : p.pointsAwarded === 3
                      ? '+3 Adjacent'
                      : '0 Miss';
              return (
                <li
                  key={p.id}
                  className="flex items-center justify-between rounded-lg border border-[#1E2720] bg-[#0D120E] px-3 py-1.5 text-xs text-zinc-300"
                >
                  <span>
                    Inn {p.inningsNumber} Ov {p.overNumber}:{' '}
                    <span className="font-mono font-semibold text-white">
                      {p.bucket}
                    </span>
                    {p.actualRuns !== null && p.actualBucket && (
                      <span className="ml-1.5 text-[11px] text-zinc-400">
                        (Actual: {p.actualRuns} / {p.actualBucket})
                      </span>
                    )}
                  </span>
                  <span
                    className={`font-mono font-semibold ${
                      p.pointsAwarded === 10
                        ? 'text-[#A3E635]'
                        : p.pointsAwarded === 3
                          ? 'text-amber-300'
                          : p.pointsAwarded === 0
                            ? 'text-zinc-500'
                            : 'text-sky-300'
                    }`}
                  >
                    {outcomeLabel}
                  </span>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </div>
  );
}
