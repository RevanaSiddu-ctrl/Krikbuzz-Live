import { Link } from 'react-router-dom';
import { ArrowRight, ChevronRight, MapPin, Radio, Trophy } from 'lucide-react';
import type { InningsScorecard, MatchSummaryDto } from '@krikbuzz/shared';
import { TeamFlag } from './TeamFlag';

interface MatchCardProps {
  match: MatchSummaryDto;
  variant?: 'card' | 'row';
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

export function MatchCard({ match, variant = 'card' }: MatchCardProps) {
  const statusLabel = formatStatusLabel(match.status);
  const isLive = statusLabel === 'LIVE';
  const activeInnings =
    match.innings.find((inn) => inn.inningsNumber === match.currentInningsNumber) ??
    match.innings[match.innings.length - 1];

  const teamAInnings = findTeamInnings(match.innings, match.teamA);
  const teamBInnings = findTeamInnings(match.innings, match.teamB);
  const matchPath = `/matches/${encodeURIComponent(match.id)}`;

  const chaseSummary =
    !match.resultText &&
    activeInnings &&
    activeInnings.targetRuns !== null
      ? `${activeInnings.battingTeam} need ${Math.max(
          0,
          activeInnings.targetRuns - activeInnings.totalRuns,
        )} from ${Math.max(0, match.oversLimit * 6 - activeInnings.legalBalls)} balls`
      : null;

  if (variant === 'row') {
    return (
      <Link
        to={matchPath}
        data-testid={`match-card-${match.id}`}
        className="group grid grid-cols-1 gap-3 px-4 py-3.5 transition hover:bg-[#151D16] focus:bg-[#151D16] focus:outline-none sm:grid-cols-12 sm:items-center sm:px-5"
      >
        {/* Left: Status badge + Format & Venue */}
        <div className="flex items-center justify-between gap-2 sm:col-span-3 sm:block">
          <span
            className={`inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wider ${
              isLive
                ? 'border border-red-500/35 bg-red-500/10 text-red-400'
                : statusLabel === 'COMPLETED'
                  ? 'border border-[#263028] bg-[#181F19] text-zinc-400'
                  : 'border border-amber-500/30 bg-amber-500/10 text-amber-300'
            }`}
          >
            {isLive && <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-red-400" />}
            {statusLabel === 'COMPLETED' ? 'RESULT' : statusLabel}
          </span>
          <p className="truncate font-mono text-[11px] uppercase tracking-wider text-zinc-500 sm:mt-1.5">
            {match.format} · {match.venue.split(',')[0]}
          </p>
        </div>

        {/* Center: Teams & Compact Tabular Scores */}
        <div className="space-y-1.5 sm:col-span-5">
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
                <div className="flex min-w-0 items-center gap-2.5">
                  <TeamFlag teamName={team.name} shortCode={team.short} size="sm" />
                  <span
                    className={`truncate text-sm font-medium ${
                      isBatting ? 'text-white' : 'text-zinc-200'
                    }`}
                  >
                    {team.name}
                  </span>
                </div>
                <span
                  className={`shrink-0 font-mono text-sm font-bold tabular-nums ${
                    isBatting
                      ? 'text-[#A3E635]'
                      : team.innings
                        ? 'text-white'
                        : 'text-zinc-600'
                  }`}
                >
                  {team.innings
                    ? `${team.innings.totalRuns}/${team.innings.wickets}`
                    : '—'}
                </span>
              </div>
            );
          })}
          <p className="sr-only">{match.title}</p>
        </div>

        {/* Right: Match State / Result + Chevron */}
        <div className="flex items-center justify-between gap-2 sm:col-span-4 sm:justify-end">
          <div className="min-w-0 text-left sm:text-right">
            {match.resultText ? (
              <p className="truncate text-xs font-medium text-zinc-300">
                {match.resultText}
              </p>
            ) : chaseSummary ? (
              <p className="truncate text-xs font-medium text-[#A3E635]">
                {chaseSummary}
              </p>
            ) : activeInnings ? (
              <p className="truncate text-xs font-medium text-[#A3E635]">
                {activeInnings.battingTeam} batting · {activeInnings.overs} ov
              </p>
            ) : (
              <p className="truncate text-xs text-zinc-500">Awaiting first ball</p>
            )}
          </div>
          <ChevronRight className="h-4 w-4 shrink-0 text-zinc-500 transition group-hover:translate-x-0.5 group-hover:text-[#A3E635]" />
        </div>
      </Link>
    );
  }

  return (
    <Link
      to={matchPath}
      data-testid={`match-card-${match.id}`}
      className={`group block rounded-2xl border p-4 shadow-xl transition duration-150 focus:outline-none focus:ring-2 focus:ring-[#A3E635]/40 ${
        isLive
          ? 'border-[#253D27] bg-gradient-to-b from-[#132615] via-[#101B12] to-[#0D130E] hover:border-[#A3E635]/60'
          : 'border-[#1E2720] bg-[#111612] hover:border-[#2F3F32]'
      }`}
    >
      {/* Top Meta Row */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#1E2A20] pb-2.5">
        <div className="flex min-w-0 items-center gap-2">
          <span className="rounded-md border border-[#263529] bg-[#172119] px-2 py-0.5 font-mono text-[11px] font-semibold uppercase tracking-wider text-[#A3E635]">
            {match.format}
          </span>
          <span className="truncate text-xs text-zinc-400">{match.title}</span>
        </div>

        <span
          className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-0.5 font-mono text-[11px] font-semibold uppercase tracking-wider ${
            isLive
              ? 'border border-[#A3E635]/35 bg-[#A3E635]/10 text-[#A3E635]'
              : statusLabel === 'COMPLETED'
                ? 'border border-[#262E28] bg-[#181E19] text-zinc-400'
                : 'border border-amber-500/30 bg-amber-500/10 text-amber-300'
          }`}
        >
          {isLive && <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-[#A3E635]" />}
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
                <TeamFlag teamName={team.name} shortCode={team.short} size="md" />
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="truncate font-display text-base font-semibold text-white">
                      {team.name}
                    </span>
                    <span className="hidden font-mono text-[10px] uppercase tracking-wider text-zinc-500 sm:inline">
                      {team.short}
                    </span>
                    {isBatting && (
                      <span className="rounded border border-[#A3E635]/35 bg-[#A3E635]/15 px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase text-[#A3E635]">
                        BAT
                      </span>
                    )}
                  </div>
                </div>
              </div>

              <div className="shrink-0 text-right">
                {team.innings ? (
                  <div className="font-mono tabular-nums">
                    <span className="text-base font-bold text-white">
                      {team.innings.totalRuns}/{team.innings.wickets}
                    </span>
                    <span className="ml-1.5 text-xs text-zinc-400">
                      ({team.innings.overs} ov)
                    </span>
                  </div>
                ) : (
                  <span className="font-mono text-xs text-zinc-500">Yet to bat</span>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* Innings / Target / Result Strip */}
      <div className="mt-3.5 rounded-xl border border-[#1E2B20] bg-[#0B100C]/90 px-3 py-2 text-xs">
        {match.resultText ? (
          <div className="flex items-center gap-2 font-medium text-amber-300">
            <Trophy className="h-3.5 w-3.5 shrink-0" />
            <span>{match.resultText}</span>
          </div>
        ) : activeInnings ? (
          <div className="flex flex-wrap items-center justify-between gap-2 text-zinc-300">
            <span className="flex items-center gap-1.5">
              <Radio className="h-3.5 w-3.5 text-[#A3E635]" />
              Innings {activeInnings.inningsNumber} · {activeInnings.battingTeam} batting
            </span>
            <span className="font-mono text-zinc-400">
              RR {activeInnings.runRate.toFixed(2)}
              {activeInnings.targetRuns !== null
                ? ` · Target ${activeInnings.targetRuns}`
                : ''}
            </span>
          </div>
        ) : (
          <span className="text-zinc-500">Match awaiting first delivery</span>
        )}
      </div>

      {/* Footer */}
      <div className="mt-4 flex items-center justify-between gap-2 text-xs text-zinc-400">
        <span className="flex min-w-0 items-center gap-1.5 truncate">
          <MapPin className="h-3.5 w-3.5 shrink-0 text-zinc-500" />
          <span className="truncate">{match.venue}</span>
        </span>
        <span className="inline-flex shrink-0 items-center gap-1 font-semibold text-[#A3E635] transition group-hover:translate-x-0.5 group-hover:text-[#B4F04E]">
          Match Centre
          <ArrowRight className="h-3.5 w-3.5" />
        </span>
      </div>
    </Link>
  );
}
