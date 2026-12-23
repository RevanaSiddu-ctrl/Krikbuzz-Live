import 'dotenv/config';
import fs from 'node:fs/promises';
import path from 'node:path';
import { prisma, disconnectDatabase } from '../../src/db/prisma.js';
import { hashPassword } from '../../src/utils/password.js';
import { signAccessToken } from '../../src/utils/jwt.js';
import type { PublicUser } from '@krikbuzz/shared';

export const TEST_MATCH_ID = 'loadtest-match-01';
export const TEST_PASSWORD = 'LoadTestPass!2026';
export const FAN_COUNT = 50;

const DEFAULT_SESSIONS_FILE = path.resolve(
  process.env.LOADTEST_SESSIONS_FILE ??
    path.join(process.cwd(), 'scripts/load-test/.local-sessions.json'),
);

export interface TestSessionAccount {
  user: PublicUser;
  password: string;
  token: string;
}

export interface ProvisionManifest {
  matchId: string;
  createdAt: string;
  admin: TestSessionAccount;
  fans: TestSessionAccount[];
}

async function cleanupTestArtifacts(): Promise<void> {
  await prisma.$transaction(async (tx) => {
    await tx.match.deleteMany({ where: { id: TEST_MATCH_ID } });
    await tx.user.deleteMany({
      where: {
        email: { endsWith: '@loadtest.krikbuzz.local' },
      },
    });
  });
  console.log(
    `[loadtest:provision] Cleaned up dedicated match '${TEST_MATCH_ID}' and @loadtest.krikbuzz.local users.`,
  );
}

async function provisionTestSuite(): Promise<void> {
  const passwordHash = await hashPassword(TEST_PASSWORD);

  // 1. Reset ONLY the dedicated load-test match — never touch 'demo' or real matches
  await prisma.$transaction(async (tx) => {
    await tx.ballEvent.deleteMany({ where: { matchId: TEST_MATCH_ID } });
    await tx.prediction.deleteMany({ where: { matchId: TEST_MATCH_ID } });
    await tx.chatMessage.deleteMany({ where: { matchId: TEST_MATCH_ID } });
    await tx.innings.deleteMany({ where: { matchId: TEST_MATCH_ID } });

    await tx.match.upsert({
      where: { id: TEST_MATCH_ID },
      update: {
        title: 'India vs Australia — Krikbuzz Load Test T10',
        format: 'T10',
        teamA: 'India',
        teamB: 'Australia',
        teamAShort: 'IND',
        teamBShort: 'AUS',
        venue: 'M. Chinnaswamy Stadium, Bengaluru',
        oversLimit: 10,
        status: 'live',
        currentInningsNumber: 1,
        currentCycle: 1,
        lastSeq: 0,
        resultText: null,
      },
      create: {
        id: TEST_MATCH_ID,
        title: 'India vs Australia — Krikbuzz Load Test T10',
        format: 'T10',
        teamA: 'India',
        teamB: 'Australia',
        teamAShort: 'IND',
        teamBShort: 'AUS',
        venue: 'M. Chinnaswamy Stadium, Bengaluru',
        oversLimit: 10,
        status: 'live',
        currentInningsNumber: 1,
        currentCycle: 1,
        lastSeq: 0,
      },
    });

    await tx.innings.create({
      data: {
        matchId: TEST_MATCH_ID,
        cycle: 1,
        inningsNumber: 1,
        battingTeam: 'India',
        bowlingTeam: 'Australia',
        status: 'live',
      },
    });
  });

  // 2. Upsert 1 dedicated admin + 50 dedicated pre-verified test fans
  const adminEmail = 'loadtest.admin@loadtest.krikbuzz.local';
  const adminRow = await prisma.user.upsert({
    where: { email: adminEmail },
    update: {
      name: 'LoadTest Director',
      passwordHash,
      emailVerified: true,
      role: 'admin',
    },
    create: {
      email: adminEmail,
      name: 'LoadTest Director',
      passwordHash,
      emailVerified: true,
      role: 'admin',
    },
  });

  const adminUser: PublicUser = {
    id: adminRow.id,
    email: adminRow.email,
    name: adminRow.name,
    role: 'admin',
  };

  const fans: TestSessionAccount[] = [];
  for (let i = 1; i <= FAN_COUNT; i += 1) {
    const num = String(i).padStart(2, '0');
    const email = `loadtest.fan${num}@loadtest.krikbuzz.local`;
    const name = `LoadTest Fan ${num}`;
    const row = await prisma.user.upsert({
      where: { email },
      update: {
        name,
        passwordHash,
        emailVerified: true,
        role: 'fan',
      },
      create: {
        email,
        name,
        passwordHash,
        emailVerified: true,
        role: 'fan',
      },
    });

    const user: PublicUser = {
      id: row.id,
      email: row.email,
      name: row.name,
      role: 'fan',
    };

    fans.push({
      user,
      password: TEST_PASSWORD,
      token: signAccessToken(user, 'full'),
    });
  }

  const manifest: ProvisionManifest = {
    matchId: TEST_MATCH_ID,
    createdAt: new Date().toISOString(),
    admin: {
      user: adminUser,
      password: TEST_PASSWORD,
      token: signAccessToken(adminUser, 'full'),
    },
    fans,
  };

  await fs.mkdir(path.dirname(DEFAULT_SESSIONS_FILE), { recursive: true });
  await fs.writeFile(
    DEFAULT_SESSIONS_FILE,
    JSON.stringify(manifest, null, 2),
    'utf8',
  );

  console.log(
    `[loadtest:provision] Provisioned match '${TEST_MATCH_ID}', 1 admin, and ${fans.length} verified fan sessions -> ${DEFAULT_SESSIONS_FILE}`,
  );
}

async function main(): Promise<void> {
  const isCleanup = process.argv.includes('--cleanup');
  if (isCleanup) {
    await cleanupTestArtifacts();
  } else {
    await provisionTestSuite();
  }
}

main()
  .catch((err) => {
    console.error('[loadtest:provision] Failed:', err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await disconnectDatabase();
  });
