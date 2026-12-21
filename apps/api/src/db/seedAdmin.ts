import { z } from 'zod';
import { emailSchema, nameSchema, passwordSchema } from '@krikbuzz/shared';
import '../config/env.js';
import { upsertAdminUser } from '../modules/auth/auth.repository.js';
import { hashPassword } from '../utils/password.js';
import { disconnectDatabase } from './prisma.js';

const adminSeedSchema = z.object({
  ADMIN_BOOTSTRAP_EMAIL: emailSchema,
  ADMIN_BOOTSTRAP_PASSWORD: passwordSchema,
  ADMIN_BOOTSTRAP_NAME: nameSchema.default('Match Director'),
});

async function main(): Promise<void> {
  const parsed = adminSeedSchema.safeParse(process.env);
  if (!parsed.success) {
    const details = parsed.error.issues
      .map((issue) => `${issue.path.join('.')}: ${issue.message}`)
      .join('\n');
    console.error(
      `[seed:admin] Missing or invalid admin bootstrap env variables:\n${details}`,
    );
    process.exitCode = 1;
    return;
  }

  const passwordHash = await hashPassword(parsed.data.ADMIN_BOOTSTRAP_PASSWORD);
  const admin = await upsertAdminUser({
    email: parsed.data.ADMIN_BOOTSTRAP_EMAIL,
    name: parsed.data.ADMIN_BOOTSTRAP_NAME,
    passwordHash,
  });

  console.log(
    `[seed:admin] Admin account ready (emailVerified=true): ${admin.email} (id=${admin.id}, role=${admin.role})`,
  );
}

main()
  .catch((err) => {
    console.error('[seed:admin] Failed:', err instanceof Error ? err.message : err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await disconnectDatabase();
  });
