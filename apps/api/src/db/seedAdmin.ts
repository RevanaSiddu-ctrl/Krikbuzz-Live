import { z } from 'zod';
import { emailSchema, nameSchema, passwordSchema } from '@krikbuzz/shared';
import '../config/env.js';
import { upsertAdminUser } from '../modules/auth/auth.repository.js';
import { hashPassword } from '../utils/password.js';
import { disconnectDatabase } from './prisma.js';

const passwordAdminSchema = z.object({
  ADMIN_BOOTSTRAP_EMAIL: emailSchema,
  ADMIN_BOOTSTRAP_PASSWORD: passwordSchema,
  ADMIN_BOOTSTRAP_NAME: nameSchema.default('Match Director'),
});

function readCliArg(flag: string): string | undefined {
  const argv = process.argv.slice(2);
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i] ?? '';
    if (arg === flag && argv[i + 1]) {
      return argv[i + 1];
    }
    if (arg.startsWith(`${flag}=`)) {
      return arg.slice(flag.length + 1);
    }
  }
  return undefined;
}

async function main(): Promise<void> {
  let provisionedCount = 0;

  // 1. Direct CLI promotion/provisioning: `pnpm --filter @krikbuzz/api seed:admin -- --email user@gmail.com [--name "Admin"]`
  const cliEmail = readCliArg('--email');
  const cliName = readCliArg('--name');
  if (cliEmail !== undefined) {
    const parsedEmail = emailSchema.safeParse(cliEmail);
    if (!parsedEmail.success) {
      console.error(
        `[seed:admin] Invalid --email argument: ${parsedEmail.error.issues[0]?.message ?? 'Invalid email'}`,
      );
      process.exitCode = 1;
      return;
    }
    const parsedName = cliName ? nameSchema.safeParse(cliName) : null;
    if (parsedName && !parsedName.success) {
      console.error(
        `[seed:admin] Invalid --name argument: ${parsedName.error.issues[0]?.message ?? 'Invalid name'}`,
      );
      process.exitCode = 1;
      return;
    }

    const admin = await upsertAdminUser({
      email: parsedEmail.data,
      ...(parsedName?.success ? { name: parsedName.data } : {}),
    });
    console.log(
      `[seed:admin] Admin provisioned/promoted (role=${admin.role}, emailVerified=true): ${admin.email} (id=${admin.id})`,
    );
    provisionedCount += 1;
  }

  // 2. Standard password-based admin bootstrap from env (if configured)
  if (process.env.ADMIN_BOOTSTRAP_EMAIL || process.env.ADMIN_BOOTSTRAP_PASSWORD) {
    const parsed = passwordAdminSchema.safeParse(process.env);
    if (!parsed.success) {
      const details = parsed.error.issues
        .map((issue) => `${issue.path.join('.')}: ${issue.message}`)
        .join('\n');
      console.error(
        `[seed:admin] Invalid password admin bootstrap env variables:\n${details}`,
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
      `[seed:admin] Password admin ready (emailVerified=true): ${admin.email} (id=${admin.id}, role=${admin.role})`,
    );
    provisionedCount += 1;
  }

  // 3. Google OAuth / passwordless admin emails (comma-separated) from env
  const rawGoogleAdminEmails = (process.env.ADMIN_BOOTSTRAP_GOOGLE_EMAILS ?? '').trim();
  if (rawGoogleAdminEmails) {
    const candidates = rawGoogleAdminEmails
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);

    for (const candidate of candidates) {
      const parsedEmail = emailSchema.safeParse(candidate);
      if (!parsedEmail.success) {
        console.error(
          `[seed:admin] Invalid ADMIN_BOOTSTRAP_GOOGLE_EMAILS entry "${candidate}": ${parsedEmail.error.issues[0]?.message ?? 'Invalid email'}`,
        );
        process.exitCode = 1;
        return;
      }

      const admin = await upsertAdminUser({ email: parsedEmail.data });
      console.log(
        `[seed:admin] Google/passwordless admin ready (emailVerified=true): ${admin.email} (id=${admin.id}, role=${admin.role})`,
      );
      provisionedCount += 1;
    }
  }

  if (provisionedCount === 0) {
    console.error(
      '[seed:admin] Nothing to seed. Provide ADMIN_BOOTSTRAP_EMAIL + ADMIN_BOOTSTRAP_PASSWORD, ADMIN_BOOTSTRAP_GOOGLE_EMAILS, or pass --email user@example.com.',
    );
    process.exitCode = 1;
  }
}

main()
  .catch((err) => {
    console.error('[seed:admin] Failed:', err instanceof Error ? err.message : err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await disconnectDatabase();
  });
