import type { BallEventDto } from '@krikbuzz/shared';
import { Activity, ChevronDown, ChevronUp } from 'lucide-react';
import {
  getBallBadgeStyle,
  getBallBadgeText,
  groupBallsByOver,
} from './matchHelpers';

interface BallFeedSectionProps {
  showBallFeed: boolean;
  onToggleBallFeed: () => void;
  totalLoadedDeliveries: number;
  visibleFeedBalls: BallEventDto[];
  totalOrderedCount: number;
  showAllBalls: boolean;
  onToggleShowAllBalls: () => void;
}

/** Collapsible over-grouped ball-by-ball commentary feed. */
export function BallFeedSection({
  showBallFeed,
  onToggleBallFeed,
  totalLoadedDeliveries,
  visibleFeedBalls,
  totalOrderedCount,
  showAllBalls,
  onToggleShowAllBalls,
}: BallFeedSectionProps) {
  return (
    <section className="broadcast-card overflow-hidden">
      <button
        type="button"
        aria-expanded={showBallFeed}
        onClick={onToggleBallFeed}
        className="flex w-full items-center justify-between gap-3 px-5 py-3.5 text-left transition hover:bg-[#161D17]"
      >
        <div className="flex items-center gap-2.5">
          <Activity className="h-4 w-4 text-[#A3E635]" />
          <span className="font-display text-sm font-bold text-white">
            {showBallFeed ? 'Hide Ball-by-Ball Feed' : 'Show Ball-by-Ball Feed'}
          </span>
          <span className="rounded-full border border-[#253227] bg-[#161D17] px-2.5 py-0.5 font-mono text-[11px] font-medium text-zinc-300">
            {totalLoadedDeliveries} deliver
            {totalLoadedDeliveries === 1 ? 'y' : 'ies'} loaded
          </span>
        </div>
        <span className="inline-flex items-center gap-1 text-xs font-semibold text-[#A3E635]">
          {showBallFeed ? 'Collapse' : 'Expand'}
          {showBallFeed ? (
            <ChevronUp className="h-4 w-4" />
          ) : (
            <ChevronDown className="h-4 w-4" />
          )}
        </span>
      </button>

      {showBallFeed && (
        <div className="border-t border-[#1E2720] p-5">
          {visibleFeedBalls.length === 0 ? (
            <div className="py-8 text-center text-sm text-zinc-400">
              Waiting for the first delivery on the live stream...
            </div>
          ) : (
            <>
              <div className="space-y-4" data-testid="ball-feed-list">
                {groupBallsByOver(visibleFeedBalls).map((overGroup) => (
                  <div
                    key={overGroup.key}
                    className="overflow-hidden rounded-xl border border-[#212C22] bg-[#0D120E]"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#1E2820] bg-[#141B15] px-3.5 py-2">
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-xs font-semibold text-white">
                          Over {overGroup.overNumber}
                        </span>
                        <span className="font-mono text-[11px] text-zinc-400">
                          · Inn {overGroup.inningsNumber}
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5">
                        {overGroup.timelineOldestFirst.map((chipBall) => (
                          <span
                            key={`chip-${chipBall.seq}`}
                            className={`inline-flex h-5 min-w-[20px] items-center justify-center rounded px-1 font-mono text-[10px] font-semibold ${getBallBadgeStyle(
                              chipBall,
                            )}`}
                          >
                            {getBallBadgeText(chipBall)}
                          </span>
                        ))}
                        <span className="ml-1.5 font-mono text-[11px] font-semibold text-[#A3E635]">
                          {overGroup.overRuns} run
                          {overGroup.overRuns === 1 ? '' : 's'}
                          {overGroup.overWickets > 0
                            ? ` · ${overGroup.overWickets}w`
                            : ''}
                        </span>
                      </div>
                    </div>

                    <ul className="divide-y divide-[#1A221B]">
                      {overGroup.ballsNewestFirst.map((ball) => (
                        <li
                          key={ball.seq}
                          className="flex items-start gap-3 px-3.5 py-3"
                        >
                          <span
                            className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg font-mono text-[11px] font-bold ${getBallBadgeStyle(
                              ball,
                            )}`}
                          >
                            {getBallBadgeText(ball)}
                          </span>

                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-mono text-xs font-semibold text-zinc-200">
                                {ball.overDisplay}
                              </span>
                              <span className="text-xs text-zinc-400">
                                {ball.bowler} to {ball.batter}
                              </span>
                            </div>
                            <p className="mt-0.5 text-sm leading-snug text-zinc-300">
                              {ball.commentary ??
                                `${ball.bowler} to ${ball.batter}, ${ball.totalRuns} run${ball.totalRuns === 1 ? '' : 's'}.`}
                            </p>
                          </div>
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
              </div>
              {totalOrderedCount > 60 && (
                <div className="mt-3 flex justify-center">
                  <button
                    type="button"
                    onClick={onToggleShowAllBalls}
                    className="rounded-xl border border-[#243025] bg-[#141A15] px-4 py-2 text-xs font-semibold text-zinc-200 transition hover:border-[#A3E635]/50 hover:text-white"
                  >
                    {showAllBalls
                      ? 'Show latest 60 deliveries'
                      : `Show all ${totalOrderedCount} deliveries`}
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      )}
    </section>
  );
}
