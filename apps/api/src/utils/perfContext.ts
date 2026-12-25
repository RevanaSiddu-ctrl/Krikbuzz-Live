import { AsyncLocalStorage } from 'node:async_hooks';

export interface DbQuerySample {
  model: string;
  operation: string;
  durationMs: number;
}

export interface RequestPerfStore {
  label: string;
  startedAtNs: bigint;
  dbQueryCount: number;
  dbDurationMs: number;
  slowQueries: DbQuerySample[];
}

const perfStorage = new AsyncLocalStorage<RequestPerfStore>();

const SLOW_QUERY_MS = Number(process.env.SLOW_QUERY_MS ?? 200);
const SLOW_REQUEST_MS = Number(process.env.SLOW_REQUEST_MS ?? 300);
const PERF_LOGGING = process.env.PERF_LOGGING === 'true';

export function getPerfStore(): RequestPerfStore | undefined {
  return perfStorage.getStore();
}

export function runWithPerfContext<T>(label: string, fn: () => T): T {
  const store: RequestPerfStore = {
    label,
    startedAtNs: process.hrtime.bigint(),
    dbQueryCount: 0,
    dbDurationMs: 0,
    slowQueries: [],
  };
  return perfStorage.run(store, fn);
}

export function recordDbQueryTiming(
  model: string,
  operation: string,
  durationMs: number,
): void {
  const store = perfStorage.getStore();
  if (store) {
    store.dbQueryCount += 1;
    store.dbDurationMs += durationMs;
    if (durationMs >= SLOW_QUERY_MS) {
      store.slowQueries.push({ model, operation, durationMs });
    }
  }

  if (durationMs >= SLOW_QUERY_MS && process.env.NODE_ENV !== 'test') {
    console.warn(
      `[krikbuzz-perf] slow-query model=${model} op=${operation} dur=${durationMs.toFixed(1)}ms${store ? ` ctx="${store.label}"` : ''}`,
    );
  }
}

export function getElapsedMs(store: RequestPerfStore): number {
  return Number(process.hrtime.bigint() - store.startedAtNs) / 1e6;
}

export function logPerfSummaryIfNeeded(
  store: RequestPerfStore,
  statusCode?: number,
): void {
  const totalMs = getElapsedMs(store);
  if (process.env.NODE_ENV === 'test' && !PERF_LOGGING) {
    return;
  }
  if (PERF_LOGGING || totalMs >= SLOW_REQUEST_MS) {
    const tag = totalMs >= SLOW_REQUEST_MS ? 'slow-req' : 'req';
    console.info(
      `[krikbuzz-perf] ${tag} ctx="${store.label}"${statusCode !== undefined ? ` status=${statusCode}` : ''} total=${totalMs.toFixed(1)}ms db=${store.dbDurationMs.toFixed(1)}ms queries=${store.dbQueryCount}`,
    );
  }
}
