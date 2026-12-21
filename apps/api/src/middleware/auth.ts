import type { NextFunction, Request, Response } from 'express';
import type { UserRole } from '@krikbuzz/shared';
import { findUserByIdWithAuthState } from '../modules/auth/auth.repository.js';
import { ForbiddenError, UnauthorizedError } from '../utils/errors.js';
import { verifyAccessToken } from '../utils/jwt.js';

function extractBearerToken(authHeader: string | undefined): string | null {
  if (!authHeader) {
    return null;
  }

  const parts = authHeader.trim().split(/\s+/);
  if (parts.length !== 2 || parts[0]?.toLowerCase() !== 'bearer' || !parts[1]) {
    return null;
  }

  return parts[1];
}

export async function authenticate(
  req: Request,
  _res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const token = extractBearerToken(req.headers.authorization);
    if (!token) {
      throw new UnauthorizedError('Missing or malformed Authorization header');
    }

    const claims = verifyAccessToken(token);
    if (claims.scope !== 'full') {
      throw new ForbiddenError(
        'Please verify your email address before accessing this resource.',
        'EMAIL_NOT_VERIFIED',
      );
    }

    const user = await findUserByIdWithAuthState(claims.sub);
    if (!user) {
      throw new UnauthorizedError('Account no longer exists');
    }

    if (!user.emailVerified) {
      throw new ForbiddenError(
        'Please verify your email address before accessing this resource.',
        'EMAIL_NOT_VERIFIED',
      );
    }

    req.user = {
      id: user.id,
      email: user.email,
      name: user.name,
      role: user.role,
    };
    next();
  } catch (err) {
    next(err);
  }
}

export function authorizeRole(...allowedRoles: UserRole[]) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (!req.user) {
      next(new UnauthorizedError('Authentication required'));
      return;
    }

    if (!allowedRoles.includes(req.user.role)) {
      next(new ForbiddenError('Insufficient permissions for this resource'));
      return;
    }

    next();
  };
}
