import type { BallEventDto } from '@krikbuzz/shared';

export function buildMatchWsUrl(matchId: string, since = 0): string {
  const configuredBase = (
    import.meta.env.VITE_WS_BASE_URL as string | undefined
  )?.trim();

  if (configuredBase) {
    const cleanBase = configuredBase.replace(/\/$/, '');
    return `${cleanBase}/ws?matchId=${encodeURIComponent(matchId)}&since=${encodeURIComponent(String(since))}`;
  }

  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${protocol}//${window.location.host}/ws?matchId=${encodeURIComponent(matchId)}&since=${encodeURIComponent(String(since))}`;
}

/**
 * Merges incoming balls into existing list without duplicates and preserves
 * strict ascending seq ordering.
 */
export function mergeBallEvents(
  existing: BallEventDto[],
  incoming: BallEventDto[],
): BallEventDto[] {
  if (incoming.length === 0) {
    return existing;
  }

  const bySeq = new Map<number, BallEventDto>();
  for (const ball of existing) {
    bySeq.set(ball.seq, ball);
  }
  for (const ball of incoming) {
    const prev = bySeq.get(ball.seq);
    bySeq.set(
      ball.seq,
      prev && prev.commentary && !ball.commentary
        ? { ...ball, commentary: prev.commentary }
        : ball,
    );
  }

  return Array.from(bySeq.values()).sort((a, b) => a.seq - b.seq);
}
