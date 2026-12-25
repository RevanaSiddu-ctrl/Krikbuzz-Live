import { PrismaClient } from '@prisma/client';
import { recordDbQueryTiming } from '../utils/perfContext.js';

type TestResetListener = () => void;
const testResetListeners = new Set<TestResetListener>();

export function registerPrismaTestResetListener(listener: TestResetListener): void {
  testResetListeners.add(listener);
}

const basePrisma = new PrismaClient({
  log:
    process.env.NODE_ENV === 'development'
      ? ['warn', 'error']
      : process.env.NODE_ENV === 'test'
        ? []
        : ['error'],
});

export const prisma = basePrisma.$extends({
  query: {
    $allModels: {
      async $allOperations({ model, operation, args, query }) {
        const startedAt = process.hrtime.bigint();
        try {
          return await query(args);
        } finally {
          const durationMs =
            Number(process.hrtime.bigint() - startedAt) / 1e6;
          recordDbQueryTiming(model ?? 'unknown', operation, durationMs);
          if (
            process.env.NODE_ENV === 'test' &&
            (operation === 'deleteMany' || operation === 'delete')
          ) {
            for (const listener of testResetListeners) {
              listener();
            }
          }
        }
      },
    },
  },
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
