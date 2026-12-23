import { Link } from 'react-router-dom';
import { ArrowRight, MapPin, Radio, Trophy } from 'lucide-react';
import type { InningsScorecard, MatchSummaryDto } from '@krikbuzz/shared';

interface MatchCardProps {
  match: MatchSummaryDto;
}

function getInitials(name: string, shortName?: string): string {
  if (shortName && shortName.trim().length > 0) {
    return shortName.trim().slice(0, 4).toUpperCase();
  }
  const parts = name.trim().split(/\s+/);
  if (parts.length >= 2) {
    return `${parts[0]?.[0] ?? ''}${parts[1]?.[0] ?? ''}`.toUpperCase();
  }
  return name.trim().slice(0, 3).toUpperCase();
}

function findTeamInnings(
  innings: InningsScorecard[],
  teamName: string,
): InningsScorecard | undefined {
  return innings.find(
    (inn) => inn.battingTeam.toLowerCase() === teamName.toLowerCase(),
  );
}

function formatStatusLabel(status: string): 'LIVE' | 'COMPLETED' | 'UPCOMING' {
  const normalized = status.trim().toLowerCase();
  if (normalized === 'live') return 'LIVE';
  if (normalized === 'completed' || normalized === 'finished') return 'COMPLETED';
  return 'UPCOMING';
}

export function MatchCard({ match }: MatchCardProps) {
  const statusLabel = formatStatusLabel(match.status);
  const isLive = statusLabel === 'LIVE';
  const activeInnings =
    match.innings.find((inn) => inn.inningsNumber === match.currentInningsNumber) ??
    match.innings[match.innings.length - 1];

  const teamAInnings = findTeamInnings(match.innings, match.teamA);
  const teamBInnings = findTeamInnings(match.innings, match.teamB);

  const matchPath = `/matches/${encodeURIComponent(match.id)}`;

  return (
    <Link
      to={matchPath}
      data-testid={`match-card-${match.id}`}
      className={`group block rounded-xl border bg-white p-4 shadow-sm transition duration-150 focus:outline-none focus:ring-2 focus:ring-emerald-600/40 ${
        isLive
          ? 'border-emerald-300 hover:border-emerald-500'
          : 'border-slate-200 hover:border-slate-300'
      }`}
    >
      {/* Top Meta Row */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2.5">
        <div className="flex min-w-0 items-center gap-2">
          <span className="rounded bg-slate-100 px-2 py-0.5 font-mono text-[11px] font-semibold uppercase tracking-wider text-slate-700">
            {match.format}
          </span>
          <span className="truncate text-xs text-slate-500">{match.title}</span>
        </div>

        <span
          className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-0.5 font-mono text-[11px] font-semibold uppercase tracking-wider ${
            isLive
              ? 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200'
              : statusLabel === 'COMPLETED'
                ? 'bg-slate-100 text-slate-600'
                : 'bg-amber-50 text-amber-700 ring-1 ring-amber-200'
          }`}
        >
          {isLive && <span className="h-1.5 w-1.5 rounded-full bg-emerald-500 animate-pulse" />}
          {statusLabel}
        </span>
      </div>

      {/* Teams & Derived Scores (Standard Runs/Wickets Notation) */}
      <div className="mt-4 space-y-3">
        {[
          {
            name: match.teamA,
            short: getInitials(match.teamA, match.teamAShort),
            innings: teamAInnings,
          },
          {
            name: match.teamB,
            short: getInitials(match.teamB, match.teamBShort),
            innings: teamBInnings,
          },
        ].map((team) => {
          const isBatting =
            isLive &&
            activeInnings &&
            activeInnings.battingTeam.toLowerCase() === team.name.toLowerCase();

          return (
            <div
              key={team.name}
              className="flex items-center justify-between gap-3"
            >
              <div className="flex min-w-0 items-center gap-3">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-slate-100 font-mono text-xs font-semibold tracking-wider text-slate-700">
                  {team.short}
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="truncate font-display text-base font-semibold text-slate-900">
                      {team.name}
                    </span>
                    {isBatting && (
                      <span className="rounded bg-emerald-50 px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase text-emerald-700">
                        BAT
                      </span>
                    )}
                  </div>
                </div>
              </div>

              <div className="shrink-0 text-right">
                {team.innings ? (
                  <div className="font-mono tabular-nums">
                    <span className="text-base font-bold text-slate-900">
                      {team.innings.totalRuns}/{team.innings.wickets}
                    </span>
                    <span className="ml-1.5 text-xs text-slate-500">
                      ({team.innings.overs} ov)
                    </span>
                  </div>
                ) : (
                  <span className="font-mono text-xs text-slate-400">Yet to bat</span>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* Innings / Target / Result Strip */}
      <div className="mt-3.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs">
        {match.resultText ? (
          <div className="flex items-center gap-2 font-medium text-amber-700">
            <Trophy className="h-3.5 w-3.5 shrink-0" />
            <span>{match.resultText}</span>
          </div>
        ) : activeInnings ? (
          <div className="flex flex-wrap items-center justify-between gap-2 text-slate-700">
            <span className="flex items-center gap-1.5">
              <Radio className="h-3.5 w-3.5 text-emerald-600" />
              Innings {activeInnings.inningsNumber} · {activeInnings.battingTeam} batting
            </span>
            <span className="font-mono text-slate-500">
              RR {activeInnings.runRate.toFixed(2)}
              {activeInnings.targetRuns !== null
                ? ` · Target ${activeInnings.targetRuns}`
                : ''}
            </span>
          </div>
        ) : (
          <span className="text-slate-500">Match awaiting first delivery</span>
        )}
      </div>

      {/* Footer */}
      <div className="mt-4 flex items-center justify-between gap-2 text-xs text-slate-500">
        <span className="flex min-w-0 items-center gap-1.5 truncate">
          <MapPin className="h-3.5 w-3.5 shrink-0 text-slate-400" />
          <span className="truncate">{match.venue}</span>
        </span>
        <span className="inline-flex shrink-0 items-center gap-1 font-semibold text-emerald-700 transition group-hover:translate-x-0.5 group-hover:text-emerald-800">
          Match Centre
          <ArrowRight className="h-3.5 w-3.5" />
        </span>
      </div>
    </Link>
  );
}
