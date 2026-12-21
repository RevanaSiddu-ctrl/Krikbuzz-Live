import { USER_ROLES, type PublicUser, type UserRole } from '@krikbuzz/shared';
import { prisma } from '../../db/prisma.js';

const PUBLIC_USER_SELECT = {
  id: true,
  email: true,
  name: true,
  role: true,
} as const;

export interface UserAuthState extends PublicUser {
  emailVerified: boolean;
}

export interface UserAuthRecord extends UserAuthState {
  passwordHash: string | null;
  googleId: string | null;
}

function normalizeRole(role: string): UserRole {
  return USER_ROLES.includes(role as UserRole) ? (role as UserRole) : 'fan';
}

function toPublicUser(record: {
  id: string;
  email: string;
  name: string;
  role: string;
}): PublicUser {
  return {
    id: record.id,
    email: record.email,
    name: record.name,
    role: normalizeRole(record.role),
  };
}

export async function findPublicUserById(id: string): Promise<PublicUser | null> {
  const user = await prisma.user.findUnique({
    where: { id },
    select: PUBLIC_USER_SELECT,
  });

  return user ? toPublicUser(user) : null;
}

export async function findUserByIdWithAuthState(
  id: string,
): Promise<UserAuthState | null> {
  const user = await prisma.user.findUnique({
    where: { id },
    select: {
      ...PUBLIC_USER_SELECT,
      emailVerified: true,
    },
  });

  if (!user) {
    return null;
  }

  return {
    ...toPublicUser(user),
    emailVerified: user.emailVerified,
  };
}

export async function findUserForAuthByEmail(
  email: string,
): Promise<UserAuthRecord | null> {
  const user = await prisma.user.findUnique({
    where: { email },
    select: {
      ...PUBLIC_USER_SELECT,
      passwordHash: true,
      googleId: true,
      emailVerified: true,
    },
  });

  if (!user) {
    return null;
  }

  return {
    ...toPublicUser(user),
    passwordHash: user.passwordHash,
    googleId: user.googleId,
    emailVerified: user.emailVerified,
  };
}

/**
 * Public email signup ALWAYS assigns role = 'fan' and emailVerified = false.
 */
export async function createUnverifiedFanWithToken(params: {
  email: string;
  name: string;
  passwordHash: string;
  tokenHash: string;
  expiresAt: Date;
}): Promise<PublicUser> {
  const created = await prisma.$transaction(async (tx) => {
    const user = await tx.user.create({
      data: {
        email: params.email,
        name: params.name,
        passwordHash: params.passwordHash,
        emailVerified: false,
        role: 'fan',
      },
      select: PUBLIC_USER_SELECT,
    });

    await tx.emailVerificationToken.create({
      data: {
        userId: user.id,
        tokenHash: params.tokenHash,
        expiresAt: params.expiresAt,
      },
    });

    return user;
  });

  return toPublicUser(created);
}

export async function deleteUserById(id: string): Promise<void> {
  await prisma.user.deleteMany({ where: { id } });
}

export async function replaceVerificationToken(params: {
  userId: string;
  tokenHash: string;
  expiresAt: Date;
}): Promise<void> {
  const now = new Date();
  await prisma.$transaction(async (tx) => {
    await tx.emailVerificationToken.updateMany({
      where: { userId: params.userId, usedAt: null },
      data: { usedAt: now },
    });

    await tx.emailVerificationToken.create({
      data: {
        userId: params.userId,
        tokenHash: params.tokenHash,
        expiresAt: params.expiresAt,
      },
    });
  });
}

export async function findVerificationTokenByHash(tokenHash: string) {
  return prisma.emailVerificationToken.findUnique({
    where: { tokenHash },
    include: {
      user: {
        select: PUBLIC_USER_SELECT,
      },
    },
  });
}

export async function consumeVerificationTokenAtomically(params: {
  tokenId: string;
  userId: string;
}): Promise<{ redeemed: boolean; user: PublicUser }> {
  const now = new Date();
  return prisma.$transaction(async (tx) => {
    const updated = await tx.emailVerificationToken.updateMany({
      where: {
        id: params.tokenId,
        usedAt: null,
        expiresAt: { gt: now },
      },
      data: { usedAt: now },
    });

    if (updated.count !== 1) {
      const user = await tx.user.findUniqueOrThrow({
        where: { id: params.userId },
        select: PUBLIC_USER_SELECT,
      });
      return { redeemed: false, user: toPublicUser(user) };
    }

    await tx.emailVerificationToken.updateMany({
      where: { userId: params.userId, usedAt: null },
      data: { usedAt: now },
    });

    const user = await tx.user.update({
      where: { id: params.userId },
      data: { emailVerified: true },
      select: PUBLIC_USER_SELECT,
    });

    return { redeemed: true, user: toPublicUser(user) };
  });
}

export async function createPasswordResetTokenRecord(params: {
  userId: string;
  tokenHash: string;
  expiresAt: Date;
}): Promise<void> {
  const now = new Date();
  await prisma.$transaction(async (tx) => {
    await tx.passwordResetToken.updateMany({
      where: { userId: params.userId, usedAt: null },
      data: { usedAt: now },
    });

    await tx.passwordResetToken.create({
      data: {
        userId: params.userId,
        tokenHash: params.tokenHash,
        expiresAt: params.expiresAt,
      },
    });
  });
}

export async function findPasswordResetTokenByHash(tokenHash: string) {
  return prisma.passwordResetToken.findUnique({
    where: { tokenHash },
  });
}

export async function consumePasswordResetTokenAtomically(params: {
  tokenId: string;
  userId: string;
  passwordHash: string;
}): Promise<boolean> {
  const now = new Date();
  return prisma.$transaction(async (tx) => {
    const updated = await tx.passwordResetToken.updateMany({
      where: {
        id: params.tokenId,
        usedAt: null,
        expiresAt: { gt: now },
      },
      data: { usedAt: now },
    });

    if (updated.count !== 1) {
      return false;
    }

    await tx.passwordResetToken.updateMany({
      where: { userId: params.userId, usedAt: null },
      data: { usedAt: now },
    });

    await tx.user.update({
      where: { id: params.userId },
      data: {
        passwordHash: params.passwordHash,
        emailVerified: true,
      },
    });

    return true;
  });
}

/**
 * Links or creates an account from a backend-verified Google identity.
 * Prevents duplicate accounts for the same verified email and guards against
 * unverified account pre-hijacking by clearing unverified passwords on link.
 */
export async function findOrLinkGoogleUser(params: {
  googleId: string;
  email: string;
  name: string;
}): Promise<PublicUser> {
  return prisma.$transaction(async (tx) => {
    const byGoogle = await tx.user.findUnique({
      where: { googleId: params.googleId },
      select: {
        ...PUBLIC_USER_SELECT,
        emailVerified: true,
      },
    });

    if (byGoogle) {
      if (!byGoogle.emailVerified) {
        await tx.user.update({
          where: { id: byGoogle.id },
          data: { emailVerified: true },
        });
      }
      return toPublicUser(byGoogle);
    }

    const byEmail = await tx.user.findUnique({
      where: { email: params.email },
      select: {
        ...PUBLIC_USER_SELECT,
        emailVerified: true,
      },
    });

    if (byEmail) {
      const now = new Date();
      // If an unverified account existed for this email, clear any unverified
      // passwordHash and open tokens so an unverified registrant cannot hijack
      // the Google owner's account after Google marks emailVerified = true.
      const updated = await tx.user.update({
        where: { id: byEmail.id },
        data: {
          googleId: params.googleId,
          emailVerified: true,
          ...(byEmail.emailVerified ? {} : { passwordHash: null }),
        },
        select: PUBLIC_USER_SELECT,
      });

      if (!byEmail.emailVerified) {
        await tx.emailVerificationToken.updateMany({
          where: { userId: byEmail.id, usedAt: null },
          data: { usedAt: now },
        });
        await tx.passwordResetToken.updateMany({
          where: { userId: byEmail.id, usedAt: null },
          data: { usedAt: now },
        });
      }

      return toPublicUser(updated);
    }

    const created = await tx.user.create({
      data: {
        email: params.email,
        name: params.name,
        googleId: params.googleId,
        passwordHash: null,
        emailVerified: true,
        role: 'fan',
      },
      select: PUBLIC_USER_SELECT,
    });

    return toPublicUser(created);
  });
}

/**
 * Local-dev bootstrap only (invoked exclusively by CLI seedAdmin script).
 */
export async function upsertAdminUser(params: {
  email: string;
  name: string;
  passwordHash: string;
}): Promise<PublicUser> {
  const user = await prisma.user.upsert({
    where: { email: params.email },
    update: {
      name: params.name,
      passwordHash: params.passwordHash,
      emailVerified: true,
      role: 'admin',
    },
    create: {
      email: params.email,
      name: params.name,
      passwordHash: params.passwordHash,
      emailVerified: true,
      role: 'admin',
    },
    select: PUBLIC_USER_SELECT,
  });

  return toPublicUser(user);
}
