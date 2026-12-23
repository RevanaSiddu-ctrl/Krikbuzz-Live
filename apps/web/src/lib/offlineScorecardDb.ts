import type { BallEventDto, MatchDetailDto, MatchSummaryDto } from '@krikbuzz/shared';

const DB_NAME = 'krikbuzz-offline-v1';
const DB_VERSION = 1;
const SCORECARD_STORE = 'scorecards';
const MATCHES_LIST_STORE = 'matchesList';

export interface CachedMatchScorecard {
  matchId: string;
  match: MatchDetailDto;
  balls: BallEventDto[];
  lastSyncedAt: string;
}

export interface CachedMatchesSnapshot {
  key: 'catalog';
  matches: MatchSummaryDto[];
  total: number;
  hasMore: boolean;
  lastSyncedAt: string;
}

// Safe fallback when IndexedDB is unavailable (e.g., private mode or JSDOM tests)
const memoryScorecards = new Map<string, CachedMatchScorecard>();
let memoryMatchesSnapshot: CachedMatchesSnapshot | null = null;

function hasIndexedDb(): boolean {
  return typeof window !== 'undefined' && typeof window.indexedDB !== 'undefined';
}

function openOfflineDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = window.indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(SCORECARD_STORE)) {
        db.createObjectStore(SCORECARD_STORE, { keyPath: 'matchId' });
      }
      if (!db.objectStoreNames.contains(MATCHES_LIST_STORE)) {
        db.createObjectStore(MATCHES_LIST_STORE, { keyPath: 'key' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('Failed to open offline IndexedDB'));
  });
}

export async function saveCachedMatchScorecard(
  entry: CachedMatchScorecard,
): Promise<void> {
  memoryScorecards.set(entry.matchId, entry);
  if (!hasIndexedDb()) return;

  try {
    const db = await openOfflineDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(SCORECARD_STORE, 'readwrite');
      tx.objectStore(SCORECARD_STORE).put(entry);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error ?? new Error('Failed to store offline scorecard'));
      };
    });
  } catch {
    // Non-fatal: memory fallback already updated
  }
}

export async function loadCachedMatchScorecard(
  matchId: string,
): Promise<CachedMatchScorecard | null> {
  if (!hasIndexedDb()) {
    return memoryScorecards.get(matchId) ?? null;
  }

  try {
    const db = await openOfflineDb();
    const record = await new Promise<CachedMatchScorecard | null>((resolve, reject) => {
      const tx = db.transaction(SCORECARD_STORE, 'readonly');
      const req = tx.objectStore(SCORECARD_STORE).get(matchId);
      req.onsuccess = () => {
        resolve((req.result as CachedMatchScorecard | undefined) ?? null);
      };
      req.onerror = () => {
        reject(req.error ?? new Error('Failed to read offline scorecard'));
      };
      tx.oncomplete = () => db.close();
    });
    return record ?? memoryScorecards.get(matchId) ?? null;
  } catch {
    return memoryScorecards.get(matchId) ?? null;
  }
}

export async function saveCachedMatchesList(
  snapshot: Omit<CachedMatchesSnapshot, 'key'>,
): Promise<void> {
  const full: CachedMatchesSnapshot = { key: 'catalog', ...snapshot };
  memoryMatchesSnapshot = full;
  if (!hasIndexedDb()) return;

  try {
    const db = await openOfflineDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(MATCHES_LIST_STORE, 'readwrite');
      tx.objectStore(MATCHES_LIST_STORE).put(full);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error ?? new Error('Failed to store offline match catalog'));
      };
    });
  } catch {
    // Non-fatal
  }
}

export async function loadCachedMatchesList(): Promise<CachedMatchesSnapshot | null> {
  if (!hasIndexedDb()) {
    return memoryMatchesSnapshot;
  }

  try {
    const db = await openOfflineDb();
    const record = await new Promise<CachedMatchesSnapshot | null>((resolve, reject) => {
      const tx = db.transaction(MATCHES_LIST_STORE, 'readonly');
      const req = tx.objectStore(MATCHES_LIST_STORE).get('catalog');
      req.onsuccess = () => {
        resolve((req.result as CachedMatchesSnapshot | undefined) ?? null);
      };
      req.onerror = () => {
        reject(req.error ?? new Error('Failed to read offline match catalog'));
      };
      tx.oncomplete = () => db.close();
    });
    return record ?? memoryMatchesSnapshot;
  } catch {
    return memoryMatchesSnapshot;
  }
}

export function clearOfflineCacheMemoryForTesting(): void {
  memoryScorecards.clear();
  memoryMatchesSnapshot = null;
}
