import { PrismaClient } from '@prisma/client';

export const prisma = new PrismaClient({
  log:
    process.env.NODE_ENV === 'development'
      ? ['warn', 'error']
      : process.env.NODE_ENV === 'test'
        ? []
        : ['error'],
});

let sqliteConfiguredPromise: Promise<void> | null = null;

/**
 * Configures SQLite WAL mode and busy timeout once per process so concurrent
 * readers and serialized writers do not fail with SQLITE_BUSY / socket timeouts.
 */
export function ensureSqliteConfigured(): Promise<void> {
  if (sqliteConfiguredPromise) {
    return sqliteConfiguredPromise;
  }

  const dbUrl = process.env.DATABASE_URL ?? '';
  if (!dbUrl.startsWith('file:')) {
    sqliteConfiguredPromise = Promise.resolve();
    return sqliteConfiguredPromise;
  }

  sqliteConfiguredPromise = (async () => {
    try {
      await prisma.$queryRawUnsafe('PRAGMA journal_mode = WAL;');
      await prisma.$queryRawUnsafe('PRAGMA busy_timeout = 5000;');
      await prisma.$queryRawUnsafe('PRAGMA synchronous = NORMAL;');
    } catch (err) {
      // Allow retry if initial connect failed before database existed
      sqliteConfiguredPromise = null;
      if (process.env.NODE_ENV !== 'test') {
        console.warn(
          '[krikbuzz-db] Failed to apply SQLite PRAGMAs:',
          err instanceof Error ? err.message : err,
        );
      }
    }
  })();

  return sqliteConfiguredPromise;
}

export async function disconnectDatabase(): Promise<void> {
  sqliteConfiguredPromise = null;
  await prisma.$disconnect();
}
