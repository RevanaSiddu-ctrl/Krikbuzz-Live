import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const apiRoot = path.resolve(__dirname, '..');
const repoRoot = path.resolve(apiRoot, '../..');

for (const envPath of [path.join(apiRoot, '.env'), path.join(repoRoot, '.env')]) {
  if (fs.existsSync(envPath)) {
    dotenv.config({ path: envPath, override: false });
  }
}

const rawArgs = process.argv.slice(2);
const dbUrl = (process.env.DATABASE_URL ?? '').trim().toLowerCase();
const isPostgres =
  dbUrl.startsWith('postgres://') || dbUrl.startsWith('postgresql://');
const hasSchemaFlag = rawArgs.some(
  (arg) => arg === '--schema' || arg.startsWith('--schema='),
);
const args =
  isPostgres && !hasSchemaFlag && rawArgs.length > 0 && rawArgs[0] !== 'init'
    ? [...rawArgs, '--schema', 'prisma/schema.postgresql.prisma']
    : rawArgs;

const prismaBin = path.join(
  apiRoot,
  'node_modules',
  '.bin',
  process.platform === 'win32' ? 'prisma.cmd' : 'prisma',
);

const childEnv = {
  ...process.env,
  ...(isPostgres && !process.env.DIRECT_URL && process.env.DATABASE_URL
    ? { DIRECT_URL: process.env.DATABASE_URL }
    : {}),
};

const result = spawnSync(prismaBin, args, {
  cwd: apiRoot,
  env: childEnv,
  stdio: 'inherit',
  shell: process.platform === 'win32',
});

process.exit(result.status ?? 1);
