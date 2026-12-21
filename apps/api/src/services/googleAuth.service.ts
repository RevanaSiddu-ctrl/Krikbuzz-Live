import { OAuth2Client } from 'google-auth-library';
import { config } from '../config/env.js';
import { AppError, ForbiddenError, UnauthorizedError } from '../utils/errors.js';

export interface VerifiedGoogleIdentity {
  googleId: string;
  email: string;
  name: string;
}

export type GoogleTokenVerifier = (idToken: string) => Promise<VerifiedGoogleIdentity>;

const VALID_GOOGLE_ISSUERS = new Set([
  'accounts.google.com',
  'https://accounts.google.com',
]);

let oauthClient: OAuth2Client | null = null;

function getOAuthClient(): OAuth2Client {
  if (!oauthClient) {
    oauthClient = new OAuth2Client();
  }
  return oauthClient;
}

const defaultGoogleVerifier: GoogleTokenVerifier = async (
  idToken: string,
): Promise<VerifiedGoogleIdentity> => {
  const clientId = config.GOOGLE_CLIENT_ID;
  if (!clientId) {
    throw new AppError(
      503,
      'GOOGLE_AUTH_NOT_CONFIGURED',
      'Google Sign-In is not configured on the server yet. Set GOOGLE_CLIENT_ID in .env.',
    );
  }

  let payload;
  try {
    const ticket = await getOAuthClient().verifyIdToken({
      idToken,
      audience: clientId,
    });
    payload = ticket.getPayload();
  } catch {
    throw new UnauthorizedError('Invalid or expired Google credential');
  }

  if (!payload || !payload.sub || !payload.email) {
    throw new UnauthorizedError('Google credential is missing required identity claims');
  }

  if (!payload.iss || !VALID_GOOGLE_ISSUERS.has(payload.iss)) {
    throw new UnauthorizedError('Invalid Google token issuer');
  }

  if (payload.aud !== clientId) {
    throw new UnauthorizedError('Google token audience mismatch');
  }

  if (payload.email_verified !== true) {
    throw new ForbiddenError(
      'Your Google account email address is not verified.',
      'GOOGLE_EMAIL_NOT_VERIFIED',
    );
  }

  const normalizedEmail = payload.email.trim().toLowerCase();
  const displayName =
    payload.name?.trim() || normalizedEmail.split('@')[0] || 'Cricket Fan';

  return {
    googleId: payload.sub,
    email: normalizedEmail,
    name: displayName.slice(0, 80),
  };
};

let activeVerifier: GoogleTokenVerifier = defaultGoogleVerifier;

export function setGoogleVerifierForTesting(verifier: GoogleTokenVerifier | null): void {
  activeVerifier = verifier ?? defaultGoogleVerifier;
}

export async function verifyGoogleIdToken(
  idToken: string,
): Promise<VerifiedGoogleIdentity> {
  return activeVerifier(idToken);
}
