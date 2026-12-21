import { USER_ROLES, type PublicUser, type UserRole } from '@krikbuzz/shared';
import { prisma } from '../../db/prisma.js';

const PUBLIC_USER_SELECT = {
  id: true,
  email: true,
  name: true,
  role: true,
} as const;

export interface UserAuthRecord extends PublicUser {
  passwordHash: string;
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

export async function findUserForAuthByEmail(
  email: string,
): Promise<UserAuthRecord | null> {
  const user = await prisma.user.findUnique({
    where: { email },
    select: {
      ...PUBLIC_USER_SELECT,
      passwordHash: true,
    },
  });

  if (!user) {
    return null;
  }

  return {
    ...toPublicUser(user),
    passwordHash: user.passwordHash,
  };
}

/**
 * Public signup ALWAYS assigns role = 'fan'.
 * Never accepts a role parameter so privilege escalation is impossible by design.
 */
export async function createFanUser(params: {
  email: string;
  name: string;
  passwordHash: string;
}): Promise<PublicUser> {
  const created = await prisma.user.create({
    data: {
      email: params.email,
      name: params.name,
      passwordHash: params.passwordHash,
      role: 'fan',
    },
    select: PUBLIC_USER_SELECT,
  });

  return toPublicUser(created);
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
      role: 'admin',
    },
    create: {
      email: params.email,
      name: params.name,
      passwordHash: params.passwordHash,
      role: 'admin',
    },
    select: PUBLIC_USER_SELECT,
  });

  return toPublicUser(user);
}
