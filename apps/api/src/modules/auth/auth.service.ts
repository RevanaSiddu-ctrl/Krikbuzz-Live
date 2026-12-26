import { Prisma } from '@prisma/client';
import type {
  AuthResponse,
  LoginInput,
  MessageResponse,
  PublicUser,
  ResetPasswordInput,
  SetPasswordInput,
  SignupInput,
} from '@krikbuzz/shared';
import { config } from '../../config/env.js';
import { emailService } from '../../services/email.service.js';
import { verifyGoogleIdToken } from '../../services/googleAuth.service.js';
import {
  BadRequestError,
  ConflictError,
  ForbiddenError,
  UnauthorizedError,
} from '../../utils/errors.js';
import { signAccessToken } from '../../utils/jwt.js';
import {
  hashPassword,
  verifyDummyPassword,
  verifyPassword,
} from '../../utils/password.js';
import { generateOpaqueToken, hashOpaqueToken } from '../../utils/tokens.js';
import {
  consumePasswordResetTokenAtomically,
  consumeVerificationTokenAtomically,
  createPasswordResetTokenRecord,
  createUnverifiedFanWithToken,
  deleteUserById,
  findOrLinkGoogleUser,
  findPasswordResetTokenByHash,
  findUserAuthProfileWithPasswordFlag,
  findUserForAuthByEmail,
  findVerificationTokenByHash,
  replaceVerificationToken,
  updateUserPasswordHash,
} from './auth.repository.js';

const VERIFICATION_TTL_MS = 24 * 60 * 60 * 1000;
const PASSWORD_RESET_TTL_MS = 30 * 60 * 1000;

function buildVerificationUrl(rawToken: string): string {
  const base = config.APP_BASE_URL.replace(/\/$/, '');
  return `${base}/verify-email?token=${encodeURIComponent(rawToken)}`;
}

function buildResetUrl(rawToken: string): string {
  const base = config.APP_BASE_URL.replace(/\/$/, '');
  return `${base}/reset-password?token=${encodeURIComponent(rawToken)}`;
}

export async function signupFan(input: SignupInput): Promise<AuthResponse> {
  const passwordHash = await hashPassword(input.password);
  const rawToken = generateOpaqueToken();
  const tokenHash = hashOpaqueToken(rawToken);
  const expiresAt = new Date(Date.now() + VERIFICATION_TTL_MS);

  let user: PublicUser;
  try {
    user = await createUnverifiedFanWithToken({
      email: input.email,
      name: input.name,
      passwordHash,
      tokenHash,
      expiresAt,
    });
  } catch (err) {
    if (
      err instanceof Prisma.PrismaClientKnownRequestError &&
      err.code === 'P2002'
    ) {
      throw new ConflictError('An account with this email already exists');
    }
    throw err;
  }

  try {
    await emailService.sendVerificationEmail({
      to: user.email,
      name: user.name,
      verificationUrl: buildVerificationUrl(rawToken),
    });
  } catch (err) {
    await deleteUserById(user.id);
    throw err;
  }

  // Restricted pre-verification token: preserves challenge API shape without
  // granting access to protected endpoints until email ownership is verified.
  const token = signAccessToken(user, 'pre_verification');
  return { token, user };
}

export async function loginUser(input: LoginInput): Promise<AuthResponse> {
  const record = await findUserForAuthByEmail(input.email);

  if (!record || !record.passwordHash) {
    await verifyDummyPassword(input.password);
    throw new UnauthorizedError('Invalid email or password');
  }

  const isValid = await verifyPassword(record.passwordHash, input.password);
  if (!isValid) {
    throw new UnauthorizedError('Invalid email or password');
  }

  if (!record.emailVerified) {
    throw new ForbiddenError(
      'Please verify your email address before signing in.',
      'EMAIL_NOT_VERIFIED',
    );
  }

  const user: PublicUser = {
    id: record.id,
    email: record.email,
    name: record.name,
    role: record.role,
  };

  const token = signAccessToken(user, 'full');
  return { token, user };
}

export async function loginWithGoogle(idToken: string): Promise<AuthResponse> {
  const identity = await verifyGoogleIdToken(idToken);
  const user = await findOrLinkGoogleUser(identity);
  const token = signAccessToken(user, 'full');
  return { token, user };
}

export async function verifyEmailWithToken(
  rawToken: string,
): Promise<AuthResponse & MessageResponse> {
  const tokenHash = hashOpaqueToken(rawToken);
  const tokenRecord = await findVerificationTokenByHash(tokenHash);

  if (!tokenRecord) {
    throw new BadRequestError(
      'INVALID_VERIFICATION_TOKEN',
      'This verification link is invalid.',
    );
  }

  if (tokenRecord.usedAt !== null) {
    throw new BadRequestError(
      'TOKEN_ALREADY_USED',
      'This verification link has already been used.',
    );
  }

  if (tokenRecord.expiresAt <= new Date()) {
    throw new BadRequestError(
      'TOKEN_EXPIRED',
      'This verification link has expired. Please request a new one.',
    );
  }

  const outcome = await consumeVerificationTokenAtomically({
    tokenId: tokenRecord.id,
    userId: tokenRecord.userId,
  });

  if (!outcome.redeemed) {
    throw new BadRequestError(
      'INVALID_VERIFICATION_TOKEN',
      'This verification link is no longer valid.',
    );
  }

  const token = signAccessToken(outcome.user, 'full');
  return {
    message: 'Email verified successfully. Your Krikbuzz Live account is now active.',
    token,
    user: outcome.user,
  };
}

export async function resendVerificationEmail(
  email: string,
): Promise<MessageResponse> {
  const genericResponse: MessageResponse = {
    message:
      'If an unverified account exists for that email address, a fresh verification link has been sent.',
  };

  const record = await findUserForAuthByEmail(email);
  if (!record || record.emailVerified) {
    return genericResponse;
  }

  const rawToken = generateOpaqueToken();
  const tokenHash = hashOpaqueToken(rawToken);
  const expiresAt = new Date(Date.now() + VERIFICATION_TTL_MS);

  await replaceVerificationToken({
    userId: record.id,
    tokenHash,
    expiresAt,
  });

  await emailService.sendVerificationEmail({
    to: record.email,
    name: record.name,
    verificationUrl: buildVerificationUrl(rawToken),
  });

  return genericResponse;
}

export async function requestPasswordReset(email: string): Promise<MessageResponse> {
  const genericResponse: MessageResponse = {
    message:
      'If an account exists for that email address, a password reset link has been sent.',
  };

  const record = await findUserForAuthByEmail(email);
  if (!record) {
    return genericResponse;
  }

  const rawToken = generateOpaqueToken();
  const tokenHash = hashOpaqueToken(rawToken);
  const expiresAt = new Date(Date.now() + PASSWORD_RESET_TTL_MS);

  await createPasswordResetTokenRecord({
    userId: record.id,
    tokenHash,
    expiresAt,
  });

  await emailService.sendPasswordResetEmail({
    to: record.email,
    name: record.name,
    resetUrl: buildResetUrl(rawToken),
  });

  return genericResponse;
}

export async function resetPasswordWithToken(
  input: ResetPasswordInput,
): Promise<MessageResponse> {
  const tokenHash = hashOpaqueToken(input.token);
  const tokenRecord = await findPasswordResetTokenByHash(tokenHash);

  if (!tokenRecord) {
    throw new BadRequestError(
      'INVALID_RESET_TOKEN',
      'This password reset link is invalid.',
    );
  }

  if (tokenRecord.usedAt !== null) {
    throw new BadRequestError(
      'TOKEN_ALREADY_USED',
      'This password reset link has already been used.',
    );
  }

  if (tokenRecord.expiresAt <= new Date()) {
    throw new BadRequestError(
      'TOKEN_EXPIRED',
      'This password reset link has expired. Please request a new one.',
    );
  }

  const passwordHash = await hashPassword(input.password);
  const redeemed = await consumePasswordResetTokenAtomically({
    tokenId: tokenRecord.id,
    userId: tokenRecord.userId,
    passwordHash,
  });

  if (!redeemed) {
    throw new BadRequestError(
      'INVALID_RESET_TOKEN',
      'This password reset link is no longer valid.',
    );
  }

  return {
    message: 'Your password has been updated. You can now sign in.',
  };
}

export async function getAuthenticatedProfile(userId: string): Promise<{
  user: PublicUser;
  hasPassword: boolean;
}> {
  const profile = await findUserAuthProfileWithPasswordFlag(userId);
  if (!profile) {
    throw new UnauthorizedError('Account not found');
  }
  return {
    user: profile.user,
    hasPassword: profile.hasPassword,
  };
}

export async function setAccountPassword(
  userId: string,
  input: SetPasswordInput,
): Promise<MessageResponse & { hasPassword: boolean }> {
  const profile = await findUserAuthProfileWithPasswordFlag(userId);
  if (!profile) {
    throw new UnauthorizedError('Account not found');
  }

  // If the account already has a password, verify the current password before changing it.
  // Passwordless Google-authenticated users can set their initial password directly while signed in.
  if (profile.passwordHash) {
    if (!input.currentPassword) {
      throw new BadRequestError(
        'CURRENT_PASSWORD_REQUIRED',
        'Please enter your current password to set a new one.',
      );
    }
    const matches = await verifyPassword(profile.passwordHash, input.currentPassword);
    if (!matches) {
      throw new UnauthorizedError('Current password is incorrect');
    }
  }

  const nextHash = await hashPassword(input.newPassword);
  await updateUserPasswordHash(userId, nextHash);

  return {
    message: profile.passwordHash
      ? 'Password updated successfully.'
      : 'Password saved. You can now sign in with your email and password too.',
    hasPassword: true,
  };
}
