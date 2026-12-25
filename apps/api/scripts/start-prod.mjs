import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const apiRoot = path.resolve(__dirname, '..');

const dbUrl = (process.env.DATABASE_URL ?? '').trim().toLowerCase();
const isPostgres =
  dbUrl.startsWith('postgres://') || dbUrl.startsWith('postgresql://');

if (isPostgres) {
  const prismaBin = path.join(
    apiRoot,
    'node_modules',
    '.bin',
    process.platform === 'win32' ? 'prisma.cmd' : 'prisma',
  );

  const directUrl = process.env.DIRECT_URL?.trim();
  const effectiveDirectUrl = directUrl || process.env.DATABASE_URL;

  if (directUrl) {
    if (directUrl.includes('-pooler.')) {
      console.warn(
        '[krikbuzz-prod] Warning: DIRECT_URL appears to target a -pooler endpoint; configure Neon direct (non-pooler) URL for DDL/schema operations.',
      );
    } else {
      console.log(
        '[krikbuzz-prod] Syncing PostgreSQL schema with Prisma via DIRECT_URL (direct non-pooler endpoint)...',
      );
    }
  } else {
    console.warn(
      '[krikbuzz-prod] DIRECT_URL is not set; falling back to DATABASE_URL for schema sync. Set DIRECT_URL in Render to Neon direct endpoint.',
    );
  }

  const pushResult = spawnSync(
    prismaBin,
    [
      'db',
      'push',
      '--schema',
      'prisma/schema.postgresql.prisma',
      '--skip-generate',
    ],
    {
      cwd: apiRoot,
      env: {
        ...process.env,
        ...(effectiveDirectUrl ? { DIRECT_URL: effectiveDirectUrl } : {}),
      },
      stdio: 'inherit',
      shell: process.platform === 'win32',
    },
  );

  if (pushResult.status !== 0) {
    console.error('[krikbuzz-prod] Prisma schema sync failed.');
    process.exit(pushResult.status ?? 1);
  }
}

const seedScript = path.join(apiRoot, 'dist/db/seedAdmin.js');
if (
  fs.existsSync(seedScript) &&
  ((process.env.ADMIN_BOOTSTRAP_EMAIL && process.env.ADMIN_BOOTSTRAP_PASSWORD) ||
    process.env.ADMIN_BOOTSTRAP_GOOGLE_EMAILS)
) {
  console.log('[krikbuzz-prod] Ensuring bootstrap admin account...');
  const seedResult = spawnSync(process.execPath, [seedScript], {
    cwd: apiRoot,
    env: process.env,
    stdio: 'inherit',
  });
  if (seedResult.status !== 0) {
    console.warn(
      '[krikbuzz-prod] Admin bootstrap skipped or failed cleanly (continuing startup).',
    );
  }
}

const serverEntry = path.join(apiRoot, 'dist/index.js');
const child = spawn(process.execPath, [serverEntry], {
  cwd: apiRoot,
  env: process.env,
  stdio: 'inherit',
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    child.kill(signal);
  });
}

child.on('exit', (code) => {
  process.exit(code ?? 0);
});
