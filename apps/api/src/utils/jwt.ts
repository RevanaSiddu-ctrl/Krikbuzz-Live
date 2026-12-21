import jwt, { type SignOptions } from 'jsonwebtoken';
import { USER_ROLES, type PublicUser, type UserRole } from '@krikbuzz/shared';
import { config } from '../config/env.js';
import { UnauthorizedError } from './errors.js';

const JWT_ISSUER = 'krikbuzz-live-api';
const JWT_AUDIENCE = 'krikbuzz-live-web';

export type TokenScope = 'full' | 'pre_verification';

export interface AccessTokenPayload {
  sub: string;
  email: string;
  role: UserRole;
  scope: TokenScope;
  iss?: string;
  aud?: string;
}

export function signAccessToken(
  user: PublicUser,
  scope: TokenScope = 'full',
): string {
  const payload: AccessTokenPayload = {
    sub: user.id,
    email: user.email,
    role: user.role,
    scope,
  };

  const expiresIn: SignOptions['expiresIn'] =
    scope === 'pre_verification'
      ? '30m'
      : (config.JWT_EXPIRES_IN as SignOptions['expiresIn']);

  return jwt.sign(payload, config.JWT_SECRET, {
    algorithm: 'HS256',
    expiresIn,
    issuer: JWT_ISSUER,
    audience: JWT_AUDIENCE,
  });
}

export function verifyAccessToken(token: string): AccessTokenPayload {
  try {
    const decoded = jwt.verify(token, config.JWT_SECRET, {
      algorithms: ['HS256'],
      issuer: JWT_ISSUER,
      audience: JWT_AUDIENCE,
    });

    if (
      typeof decoded !== 'object' ||
      decoded === null ||
      typeof decoded.sub !== 'string' ||
      typeof decoded.email !== 'string' ||
      typeof decoded.role !== 'string' ||
      !USER_ROLES.includes(decoded.role as UserRole) ||
      (decoded.scope !== 'full' && decoded.scope !== 'pre_verification')
    ) {
      throw new UnauthorizedError('Invalid authentication token');
    }

    return {
      sub: decoded.sub,
      email: decoded.email,
      role: decoded.role as UserRole,
      scope: decoded.scope,
    };
  } catch (err) {
    if (err instanceof UnauthorizedError) {
      throw err;
    }
    throw new UnauthorizedError('Invalid or expired authentication token');
  }
}
