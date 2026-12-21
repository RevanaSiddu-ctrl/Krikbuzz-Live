import { Prisma } from '@prisma/client';
import type { AuthResponse, LoginInput, PublicUser, SignupInput } from '@krikbuzz/shared';
import { ConflictError, UnauthorizedError } from '../../utils/errors.js';
import { signAccessToken } from '../../utils/jwt.js';
import {
  hashPassword,
  verifyDummyPassword,
  verifyPassword,
} from '../../utils/password.js';
import {
  createFanUser,
  findPublicUserById,
  findUserForAuthByEmail,
} from './auth.repository.js';

export async function signupFan(input: SignupInput): Promise<AuthResponse> {
  const passwordHash = await hashPassword(input.password);

  try {
    const user = await createFanUser({
      email: input.email,
      name: input.name,
      passwordHash,
    });

    const token = signAccessToken(user);
    return { token, user };
  } catch (err) {
    if (
      err instanceof Prisma.PrismaClientKnownRequestError &&
      err.code === 'P2002'
    ) {
      throw new ConflictError('An account with this email already exists');
    }
    throw err;
  }
}

export async function loginUser(input: LoginInput): Promise<AuthResponse> {
  const record = await findUserForAuthByEmail(input.email);

  if (!record) {
    await verifyDummyPassword(input.password);
    throw new UnauthorizedError('Invalid email or password');
  }

  const isValid = await verifyPassword(record.passwordHash, input.password);
  if (!isValid) {
    throw new UnauthorizedError('Invalid email or password');
  }

  const user: PublicUser = {
    id: record.id,
    email: record.email,
    name: record.name,
    role: record.role,
  };

  const token = signAccessToken(user);
  return { token, user };
}

export async function getAuthenticatedProfile(userId: string): Promise<PublicUser> {
  const user = await findPublicUserById(userId);
  if (!user) {
    throw new UnauthorizedError('Account not found');
  }
  return user;
}
