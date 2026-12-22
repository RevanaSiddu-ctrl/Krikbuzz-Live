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
      className={`group block rounded-2xl border bg-pitch-900/90 p-5 shadow-broadcast transition duration-200 hover:-translate-y-0.5 focus:outline-none focus:ring-2 focus:ring-emerald-400/60 ${
        isLive
          ? 'border-emerald-500/35 hover:border-emerald-400/70'
          : 'border-white/10 hover:border-white/25'
      }`}
    >
      {/* Top Meta Row */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 pb-3.5">
        <div className="flex min-w-0 items-center gap-2">
          <span className="rounded-md bg-white/5 px-2 py-0.5 font-mono text-[11px] font-semibold uppercase tracking-wider text-slate-300">
            {match.format}
          </span>
          <span className="truncate text-xs text-slate-400">{match.title}</span>
        </div>

        <span
          className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1 font-mono text-[11px] font-semibold uppercase tracking-wider ${
            isLive
              ? 'bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-500/40'
              : statusLabel === 'COMPLETED'
                ? 'bg-slate-500/15 text-slate-300 ring-1 ring-white/15'
                : 'bg-amber-500/15 text-amber-300 ring-1 ring-amber-500/35'
          }`}
        >
          {isLive && <span className="h-2 w-2 rounded-full bg-emerald-400 animate-pulse" />}
          {statusLabel}
        </span>
      </div>

      {/* Teams & Derived Scores */}
      <div className="mt-4 space-y-3">
        {[
          {
            name: match.teamA,
            short: getInitials(match.teamA, match.teamAShort),
            innings: teamAInnings,
            accent: 'from-sky-500/30 to-indigo-600/30 text-sky-200 ring-sky-400/30',
          },
          {
            name: match.teamB,
            short: getInitials(match.teamB, match.teamBShort),
            innings: teamBInnings,
            accent: 'from-amber-500/30 to-orange-600/30 text-amber-200 ring-amber-400/30',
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
                <div
                  className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br font-display text-xs font-bold tracking-wider ring-1 ${team.accent}`}
                >
                  {team.short}
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="truncate font-display text-base font-bold text-white">
                      {team.name}
                    </span>
                    {isBatting && (
                      <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase text-emerald-300">
                        BAT
                      </span>
                    )}
                  </div>
                </div>
              </div>

              <div className="shrink-0 text-right">
                {team.innings ? (
                  <div className="font-mono">
                    <span className="text-base font-bold text-white">
                      {team.innings.totalRuns}/{team.innings.wickets}
                    </span>
                    <span className="ml-1.5 text-xs text-slate-400">
                      ({team.innings.overs})
                    </span>
                  </div>
                ) : (
                  <span className="font-mono text-xs text-slate-500">Yet to bat</span>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* Innings / Target / Result Strip */}
      <div className="mt-4 rounded-xl border border-white/10 bg-pitch-950/75 px-3.5 py-2.5 text-xs">
        {match.resultText ? (
          <div className="flex items-center gap-2 font-medium text-amber-300">
            <Trophy className="h-3.5 w-3.5 shrink-0" />
            <span>{match.resultText}</span>
          </div>
        ) : activeInnings ? (
          <div className="flex flex-wrap items-center justify-between gap-2 text-slate-300">
            <span className="flex items-center gap-1.5">
              <Radio className="h-3.5 w-3.5 text-emerald-400" />
              Innings {activeInnings.inningsNumber} · {activeInnings.battingTeam} batting
            </span>
            <span className="font-mono text-slate-400">
              RR {activeInnings.runRate.toFixed(2)}
              {activeInnings.targetRuns !== null
                ? ` · Target ${activeInnings.targetRuns}`
                : ''}
            </span>
          </div>
        ) : (
          <span className="text-slate-400">Match awaiting first delivery</span>
        )}
      </div>

      {/* Footer */}
      <div className="mt-4 flex items-center justify-between gap-2 text-xs text-slate-400">
        <span className="flex min-w-0 items-center gap-1.5 truncate">
          <MapPin className="h-3.5 w-3.5 shrink-0 text-slate-500" />
          <span className="truncate">{match.venue}</span>
        </span>
        <span className="inline-flex shrink-0 items-center gap-1 font-semibold text-emerald-400 transition group-hover:translate-x-0.5 group-hover:text-emerald-300">
          Match Centre
          <ArrowRight className="h-3.5 w-3.5" />
        </span>
      </div>
    </Link>
  );
}
