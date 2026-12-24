import type { BallEventDto } from '@krikbuzz/shared';

export function buildMatchWsUrl(matchId: string, since = 0): string {
  const configuredWs = (
    import.meta.env.VITE_WS_BASE_URL as string | undefined
  )?.trim();

  if (configuredWs) {
    const cleanBase = configuredWs.replace(/\/$/, '');
    return `${cleanBase}/ws?matchId=${encodeURIComponent(matchId)}&since=${encodeURIComponent(String(since))}`;
  }

  const configuredApi = (
    import.meta.env.VITE_API_BASE_URL as string | undefined
  )?.trim();

  if (configuredApi) {
    try {
      const apiUrl = new URL(configuredApi);
      const wsProtocol = apiUrl.protocol === 'https:' ? 'wss:' : 'ws:';
      const cleanPath = apiUrl.pathname.replace(/\/$/, '');
      return `${wsProtocol}//${apiUrl.host}${cleanPath}/ws?matchId=${encodeURIComponent(matchId)}&since=${encodeURIComponent(String(since))}`;
    } catch {
      // Fall through to current window origin
    }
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
