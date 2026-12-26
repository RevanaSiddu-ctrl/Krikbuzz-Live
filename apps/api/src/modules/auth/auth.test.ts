import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import express from 'express';
import request from 'supertest';
import jwt from 'jsonwebtoken';

// Configure isolated test environment before importing app/config
process.env.NODE_ENV = 'test';
process.env.DATABASE_URL = 'file:./test.db';
process.env.JWT_SECRET = 'krikbuzz-test-secret-key-at-least-32-characters-long';
process.env.JWT_EXPIRES_IN = '1h';
process.env.CORS_ORIGIN = 'http://localhost:5173';
process.env.APP_BASE_URL = 'http://localhost:5173';
process.env.GOOGLE_CLIENT_ID = 'test-google-client-id.apps.googleusercontent.com';

const { createApp } = await import('../../app.js');
const { prisma, disconnectDatabase } = await import('../../db/prisma.js');
const { hashPassword } = await import('../../utils/password.js');
const { hashOpaqueToken } = await import('../../utils/tokens.js');
const { ForbiddenError, UnauthorizedError } = await import('../../utils/errors.js');
const { setEmailProviderForTesting } = await import('../../services/email.service.js');
const { setGoogleVerifierForTesting } = await import(
  '../../services/googleAuth.service.js'
);
const { upsertAdminUser } = await import('./auth.repository.js');
const { createEmailActionLimiter } = await import('./auth.routes.js');

const app = createApp();

interface CapturedEmail {
  kind: 'verification' | 'reset';
  to: string;
  name: string;
  url: string;
  token: string;
}

const sentEmails: CapturedEmail[] = [];

function extractTokenFromUrl(url: string): string {
  const parsed = new URL(url);
  return parsed.searchParams.get('token') ?? '';
}

describe('M1 Authentication, Google OAuth, Email Verification, Password Reset & RBAC', () => {
  beforeAll(async () => {
    await prisma.$connect();
  });

  beforeEach(async () => {
    sentEmails.length = 0;
    setEmailProviderForTesting({
      async sendVerificationEmail(payload) {
        sentEmails.push({
          kind: 'verification',
          to: payload.to,
          name: payload.name,
          url: payload.verificationUrl,
          token: extractTokenFromUrl(payload.verificationUrl),
        });
      },
      async sendPasswordResetEmail(payload) {
        sentEmails.push({
          kind: 'reset',
          to: payload.to,
          name: payload.name,
          url: payload.resetUrl,
          token: extractTokenFromUrl(payload.resetUrl),
        });
      },
    });
    setGoogleVerifierForTesting(null);

    await prisma.passwordResetToken.deleteMany();
    await prisma.emailVerificationToken.deleteMany();
    await prisma.user.deleteMany();
  });

  afterAll(async () => {
    setEmailProviderForTesting(null);
    setGoogleVerifierForTesting(null);
    await prisma.passwordResetToken.deleteMany();
    await prisma.emailVerificationToken.deleteMany();
    await prisma.user.deleteMany();
    await disconnectDatabase();
  });

  describe('GET /api/health', () => {
    it('returns { status: "ok" }', async () => {
      const res = await request(app).get('/api/health');
      expect(res.status).toBe(200);
      expect(res.body).toEqual({ status: 'ok' });
    });
  });

  describe('Email Signup & Verification Delivery', () => {
    it('creates an unverified fan, delivers verification email, and issues a restricted pre-verification token', async () => {
      const res = await request(app).post('/api/auth/signup').send({
        email: 'user@example.com',
        password: 'password',
        name: 'User',
        confirmPassword: 'password',
      });

      expect(res.status).toBe(201);
      expect(typeof res.body.token).toBe('string');
      expect(res.body.user).toEqual({
        id: expect.any(String),
        email: 'user@example.com',
        name: 'User',
        role: 'fan',
      });

      // Verification email delivered with single-use token
      expect(sentEmails).toHaveLength(1);
      expect(sentEmails[0]?.kind).toBe('verification');
      expect(sentEmails[0]?.to).toBe('user@example.com');
      expect(sentEmails[0]?.token.length).toBeGreaterThan(20);

      // DB checks: Argon2id hash, unverified, token hashed (not stored raw)
      const storedUser = await prisma.user.findUnique({
        where: { email: 'user@example.com' },
      });
      expect(storedUser?.emailVerified).toBe(false);
      expect(storedUser?.passwordHash?.startsWith('$argon2id$')).toBe(true);

      const storedToken = await prisma.emailVerificationToken.findFirst({
        where: { userId: storedUser!.id },
      });
      expect(storedToken?.tokenHash).toBe(hashOpaqueToken(sentEmails[0]!.token));

      // Restricted pre-verification token MUST NOT access protected routes
      const meRes = await request(app)
        .get('/api/auth/me')
        .set('Authorization', `Bearer ${res.body.token}`);
      expect(meRes.status).toBe(403);
      expect(meRes.body.error?.code).toBe('EMAIL_NOT_VERIFIED');
    });

    it('preserves challenge API compatibility when confirmPassword is omitted and rejects mismatch when provided', async () => {
      const mismatch = await request(app).post('/api/auth/signup').send({
        email: 'mismatch@example.com',
        password: 'password123',
        confirmPassword: 'different123',
        name: 'Mismatch User',
      });
      expect(mismatch.status).toBe(400);
      expect(mismatch.body.error?.code).toBe('VALIDATION_ERROR');

      const compat = await request(app).post('/api/auth/signup').send({
        email: 'compat@example.com',
        password: 'password',
        name: 'Compat User',
      });
      expect(compat.status).toBe(201);
      expect(compat.body.user.role).toBe('fan');
    });

    it('rejects invalid email, missing fields, short password, and duplicate email', async () => {
      const invalidEmail = await request(app).post('/api/auth/signup').send({
        email: 'not-an-email',
        password: 'password123',
        name: 'User',
      });
      expect(invalidEmail.status).toBe(400);

      const missing = await request(app).post('/api/auth/signup').send({
        email: 'user@example.com',
      });
      expect(missing.status).toBe(400);

      await request(app).post('/api/auth/signup').send({
        email: 'dup@example.com',
        password: 'password123',
        name: 'First',
      });

      const dup = await request(app).post('/api/auth/signup').send({
        email: '  DUP@Example.com ',
        password: 'password123',
        name: 'Second',
      });
      expect(dup.status).toBe(409);
      expect(dup.body.error?.code).toBe('CONFLICT');
    });

    it('ignores client-supplied role on signup', async () => {
      const res = await request(app).post('/api/auth/signup').send({
        email: 'rolecheck@example.com',
        password: 'password123',
        name: 'Role Check',
        role: 'admin',
      });
      expect(res.status).toBe(201);
      expect(res.body.user.role).toBe('fan');
    });
  });

  describe('Email Verification Lifecycle & Login Enforcement', () => {
    it('blocks login before verification, verifies email once, blocks token reuse, and allows login after verification', async () => {
      await request(app).post('/api/auth/signup').send({
        email: 'verify.flow@example.com',
        password: 'Password123!',
        confirmPassword: 'Password123!',
        name: 'Verify Fan',
      });

      // Login before verification -> 403 EMAIL_NOT_VERIFIED
      const preLogin = await request(app).post('/api/auth/login').send({
        email: 'verify.flow@example.com',
        password: 'Password123!',
      });
      expect(preLogin.status).toBe(403);
      expect(preLogin.body.error?.code).toBe('EMAIL_NOT_VERIFIED');

      // Wrong password before verification still returns generic 401 (no email enumeration)
      const wrongPass = await request(app).post('/api/auth/login').send({
        email: 'verify.flow@example.com',
        password: 'WrongPassword!',
      });
      expect(wrongPass.status).toBe(401);
      expect(wrongPass.body.error?.message).toBe('Invalid email or password');

      // Invalid verification token -> 400
      const invalidVerify = await request(app).post('/api/auth/verify-email').send({
        token: 'totally-invalid-token',
      });
      expect(invalidVerify.status).toBe(400);
      expect(invalidVerify.body.error?.code).toBe('INVALID_VERIFICATION_TOKEN');

      // Successful verification -> 200 + full token
      const rawToken = sentEmails[0]!.token;
      const verifyRes = await request(app).post('/api/auth/verify-email').send({
        token: rawToken,
      });
      expect(verifyRes.status).toBe(200);
      expect(typeof verifyRes.body.token).toBe('string');
      expect(verifyRes.body.user.email).toBe('verify.flow@example.com');

      // Reusing verification token -> 400 TOKEN_ALREADY_USED
      const reuseRes = await request(app).post('/api/auth/verify-email').send({
        token: rawToken,
      });
      expect(reuseRes.status).toBe(400);
      expect(reuseRes.body.error?.code).toBe('TOKEN_ALREADY_USED');

      // Login after verification -> 200 + full access to /api/auth/me
      const loginRes = await request(app).post('/api/auth/login').send({
        email: 'verify.flow@example.com',
        password: 'Password123!',
      });
      expect(loginRes.status).toBe(200);
      expect(typeof loginRes.body.token).toBe('string');

      const meRes = await request(app)
        .get('/api/auth/me')
        .set('Authorization', `Bearer ${loginRes.body.token}`);
      expect(meRes.status).toBe(200);
      expect(meRes.body.user.email).toBe('verify.flow@example.com');
    });

    it('rejects expired verification tokens', async () => {
      await request(app).post('/api/auth/signup').send({
        email: 'expired@example.com',
        password: 'Password123!',
        name: 'Expired Fan',
      });

      const rawToken = sentEmails[0]!.token;
      await prisma.emailVerificationToken.updateMany({
        where: { tokenHash: hashOpaqueToken(rawToken) },
        data: { expiresAt: new Date(Date.now() - 60_000) },
      });

      const res = await request(app).post('/api/auth/verify-email').send({
        token: rawToken,
      });
      expect(res.status).toBe(400);
      expect(res.body.error?.code).toBe('TOKEN_EXPIRED');
    });

    it('resends verification, invalidates previous token, and enforces rate limiting', async () => {
      await request(app).post('/api/auth/signup').send({
        email: 'resend@example.com',
        password: 'Password123!',
        name: 'Resend Fan',
      });
      const firstToken = sentEmails[0]!.token;

      const resendRes = await request(app).post('/api/auth/resend-verification').send({
        email: 'resend@example.com',
      });
      expect(resendRes.status).toBe(200);
      expect(sentEmails).toHaveLength(2);
      const secondToken = sentEmails[1]!.token;
      expect(secondToken).not.toBe(firstToken);

      // Previous token must no longer work
      const oldAttempt = await request(app).post('/api/auth/verify-email').send({
        token: firstToken,
      });
      expect(oldAttempt.status).toBe(400);
      expect(oldAttempt.body.error?.code).toBe('TOKEN_ALREADY_USED');

      // New token succeeds
      const newAttempt = await request(app).post('/api/auth/verify-email').send({
        token: secondToken,
      });
      expect(newAttempt.status).toBe(200);

      // Neutral response for non-existent email (no email enumeration)
      const unknownResend = await request(app)
        .post('/api/auth/resend-verification')
        .send({ email: 'missing@example.com' });
      expect(unknownResend.status).toBe(200);
      expect(unknownResend.body.message).toBe(resendRes.body.message);
      expect(sentEmails).toHaveLength(2);

      // Verify rate limiter blocks excessive resend requests with 429
      const limitedApp = express();
      limitedApp.use(express.json());
      limitedApp.post('/limited', createEmailActionLimiter(2), (_req, res) => {
        res.status(200).json({ ok: true });
      });
      expect((await request(limitedApp).post('/limited')).status).toBe(200);
      expect((await request(limitedApp).post('/limited')).status).toBe(200);
      const third = await request(limitedApp).post('/limited');
      expect(third.status).toBe(429);
      expect(third.body.error?.code).toBe('RATE_LIMITED');
    });
  });

  describe('Password Reset Flow', () => {
    it('returns neutral forgot-password response and resets password with single-use token', async () => {
      await request(app).post('/api/auth/signup').send({
        email: 'reset.user@example.com',
        password: 'OldPassword123!',
        name: 'Reset User',
      });
      await request(app).post('/api/auth/verify-email').send({
        token: sentEmails[0]!.token,
      });

      // Unknown email returns same 200 message without sending email
      const unknownForgot = await request(app)
        .post('/api/auth/forgot-password')
        .send({ email: 'ghost@example.com' });
      expect(unknownForgot.status).toBe(200);
      expect(sentEmails).toHaveLength(1);

      // Existing email triggers reset email
      const forgotRes = await request(app)
        .post('/api/auth/forgot-password')
        .send({ email: 'reset.user@example.com' });
      expect(forgotRes.status).toBe(200);
      expect(forgotRes.body.message).toBe(unknownForgot.body.message);
      expect(sentEmails).toHaveLength(2);
      expect(sentEmails[1]?.kind).toBe('reset');

      const resetToken = sentEmails[1]!.token;

      // Reset password succeeds
      const resetRes = await request(app).post('/api/auth/reset-password').send({
        token: resetToken,
        password: 'NewPassword456!',
        confirmPassword: 'NewPassword456!',
      });
      expect(resetRes.status).toBe(200);

      // Reusing reset token fails
      const reuseReset = await request(app).post('/api/auth/reset-password').send({
        token: resetToken,
        password: 'AnotherPassword789!',
        confirmPassword: 'AnotherPassword789!',
      });
      expect(reuseReset.status).toBe(400);
      expect(reuseReset.body.error?.code).toBe('TOKEN_ALREADY_USED');

      // Old password no longer works
      const oldLogin = await request(app).post('/api/auth/login').send({
        email: 'reset.user@example.com',
        password: 'OldPassword123!',
      });
      expect(oldLogin.status).toBe(401);

      // New password logs in cleanly
      const newLogin = await request(app).post('/api/auth/login').send({
        email: 'reset.user@example.com',
        password: 'NewPassword456!',
      });
      expect(newLogin.status).toBe(200);
    });
  });

  describe('Google Authentication (OIDC ID Token Verification)', () => {
    it('signs up and signs in a verified Google user without requiring re-verification', async () => {
      setGoogleVerifierForTesting(async (idToken) => {
        expect(idToken).toBe('valid-google-id-token');
        return {
          googleId: 'google-sub-1001',
          email: 'google.fan@gmail.com',
          name: 'Google Cricket Fan',
        };
      });

      const signupRes = await request(app).post('/api/auth/google').send({
        idToken: 'valid-google-id-token',
      });

      expect(signupRes.status).toBe(200);
      expect(signupRes.body.user).toEqual({
        id: expect.any(String),
        email: 'google.fan@gmail.com',
        name: 'Google Cricket Fan',
        role: 'fan',
      });
      expect(sentEmails).toHaveLength(0);

      // Immediately accesses protected endpoint without extra email verification
      const meRes = await request(app)
        .get('/api/auth/me')
        .set('Authorization', `Bearer ${signupRes.body.token}`);
      expect(meRes.status).toBe(200);

      // Second Google login reuses the same user without creating a duplicate
      const signinRes = await request(app).post('/api/auth/google').send({
        idToken: 'valid-google-id-token',
      });
      expect(signinRes.status).toBe(200);
      expect(signinRes.body.user.id).toBe(signupRes.body.user.id);
    });

    it('lets a Google-authenticated user set a password and thereafter sign in via email and password', async () => {
      setGoogleVerifierForTesting(async () => ({
        googleId: 'google-sub-hybrid-1',
        email: 'hybrid.fan@gmail.com',
        name: 'Hybrid Fan',
      }));

      const googleRes = await request(app).post('/api/auth/google').send({
        idToken: 'hybrid-google-token',
      });
      expect(googleRes.status).toBe(200);
      const token = googleRes.body.token as string;

      const meBefore = await request(app)
        .get('/api/auth/me')
        .set('Authorization', `Bearer ${token}`);
      expect(meBefore.status).toBe(200);
      expect(meBefore.body.hasPassword).toBe(false);

      // Set password while authenticated via Google
      const setRes = await request(app)
        .post('/api/auth/password')
        .set('Authorization', `Bearer ${token}`)
        .send({
          newPassword: 'HybridPassword123!',
          confirmPassword: 'HybridPassword123!',
        });
      expect(setRes.status).toBe(200);
      expect(setRes.body.hasPassword).toBe(true);

      const meAfter = await request(app)
        .get('/api/auth/me')
        .set('Authorization', `Bearer ${token}`);
      expect(meAfter.status).toBe(200);
      expect(meAfter.body.hasPassword).toBe(true);

      // Now user can sign in with email + password
      const emailLogin = await request(app).post('/api/auth/login').send({
        email: 'hybrid.fan@gmail.com',
        password: 'HybridPassword123!',
      });
      expect(emailLogin.status).toBe(200);
      expect(emailLogin.body.user.id).toBe(googleRes.body.user.id);

      // Subsequent password changes require verifying currentPassword
      const missingCurrent = await request(app)
        .post('/api/auth/password')
        .set('Authorization', `Bearer ${token}`)
        .send({
          newPassword: 'AnotherPassword123!',
          confirmPassword: 'AnotherPassword123!',
        });
      expect(missingCurrent.status).toBe(400);

      const wrongCurrent = await request(app)
        .post('/api/auth/password')
        .set('Authorization', `Bearer ${token}`)
        .send({
          currentPassword: 'WrongPassword!',
          newPassword: 'AnotherPassword123!',
          confirmPassword: 'AnotherPassword123!',
        });
      expect(wrongCurrent.status).toBe(401);
    });

    it('prevents duplicate accounts and pre-hijacking when Google links an existing email', async () => {
      // Simulate an unverified email registration for victim@gmail.com
      await request(app).post('/api/auth/signup').send({
        email: 'victim@gmail.com',
        password: 'AttackerPassword123',
        name: 'Pre-registered',
      });

      setGoogleVerifierForTesting(async () => ({
        googleId: 'google-sub-victim',
        email: 'victim@gmail.com',
        name: 'Real Google Owner',
      }));

      const googleRes = await request(app).post('/api/auth/google').send({
        idToken: 'google-owner-token',
      });
      expect(googleRes.status).toBe(200);

      const userCount = await prisma.user.count({
        where: { email: 'victim@gmail.com' },
      });
      expect(userCount).toBe(1);

      // Attacker's unverified password must NOT work after Google claimed the account
      const attackerLogin = await request(app).post('/api/auth/login').send({
        email: 'victim@gmail.com',
        password: 'AttackerPassword123',
      });
      expect(attackerLogin.status).toBe(401);
    });

    it('rejects invalid Google tokens with 401', async () => {
      setGoogleVerifierForTesting(async () => {
        throw new UnauthorizedError('Invalid or expired Google credential');
      });

      const res = await request(app).post('/api/auth/google').send({
        idToken: 'tampered.google.token',
      });
      expect(res.status).toBe(401);
      expect(res.body.error?.code).toBe('UNAUTHORIZED');
    });

    it('rejects Google tokens whose email_verified claim is false', async () => {
      setGoogleVerifierForTesting(async () => {
        throw new ForbiddenError(
          'Your Google account email address is not verified.',
          'GOOGLE_EMAIL_NOT_VERIFIED',
        );
      });

      const res = await request(app).post('/api/auth/google').send({
        idToken: 'unverified-email-google-token',
      });
      expect(res.status).toBe(403);
      expect(res.body.error?.code).toBe('GOOGLE_EMAIL_NOT_VERIFIED');
    });
  });

  describe('Protected Routes & Fan/Admin Role Authorization', () => {
    it('rejects unauthenticated and invalid-token requests to /api/auth/me', async () => {
      const noToken = await request(app).get('/api/auth/me');
      expect(noToken.status).toBe(401);

      const badToken = await request(app)
        .get('/api/auth/me')
        .set('Authorization', 'Bearer malformed.token');
      expect(badToken.status).toBe(401);
    });

    it('forbids a verified fan from admin routes and enforces DB role over forged JWT claims', async () => {
      setGoogleVerifierForTesting(async () => ({
        googleId: 'google-fan-1',
        email: 'fan.rbac@gmail.com',
        name: 'RBAC Fan',
      }));

      const fanRes = await request(app).post('/api/auth/google').send({
        idToken: 'fan-token',
      });

      const fanAdminCheck = await request(app)
        .get('/api/admin/status')
        .set('Authorization', `Bearer ${fanRes.body.token}`);
      expect(fanAdminCheck.status).toBe(403);
      expect(fanAdminCheck.body.error?.code).toBe('FORBIDDEN');

      const forgedToken = jwt.sign(
        {
          sub: fanRes.body.user.id,
          email: 'fan.rbac@gmail.com',
          role: 'admin',
          scope: 'full',
        },
        process.env.JWT_SECRET!,
        {
          algorithm: 'HS256',
          expiresIn: '1h',
          issuer: 'krikbuzz-live-api',
          audience: 'krikbuzz-live-web',
        },
      );

      const forgedAttempt = await request(app)
        .get('/api/admin/status')
        .set('Authorization', `Bearer ${forgedToken}`);
      expect(forgedAttempt.status).toBe(403);
    });

    it('allows a bootstrapped admin to access /api/admin/status', async () => {
      const passwordHash = await hashPassword('AdminPass!2026');
      await upsertAdminUser({
        email: 'admin@krikbuzz.local',
        name: 'Match Director',
        passwordHash,
      });

      const loginRes = await request(app).post('/api/auth/login').send({
        email: 'admin@krikbuzz.local',
        password: 'AdminPass!2026',
      });
      expect(loginRes.status).toBe(200);
      expect(loginRes.body.user.role).toBe('admin');

      const adminRes = await request(app)
        .get('/api/admin/status')
        .set('Authorization', `Bearer ${loginRes.body.token}`);
      expect(adminRes.status).toBe(200);
      expect(adminRes.body.scope).toBe('admin');

      const simRes = await request(app)
        .post('/api/matches/demo/simulate')
        .set('Authorization', `Bearer ${loginRes.body.token}`);
      expect(simRes.status).toBe(201);
      expect(simRes.body.ball?.seq).toBeGreaterThanOrEqual(1);
    });

    it('preserves admin role when an existing admin signs in via Google OAuth (both linked and passwordless admin)', async () => {
      // 1. Existing password-provisioned admin links Google account on first Google login
      const passwordHash = await hashPassword('AdminPass!2026');
      await upsertAdminUser({
        email: 'director@gmail.com',
        name: 'Series Director',
        passwordHash,
      });

      setGoogleVerifierForTesting(async () => ({
        googleId: 'google-admin-director-1',
        email: 'director@gmail.com',
        name: 'Series Director',
      }));

      const firstGoogleLogin = await request(app).post('/api/auth/google').send({
        idToken: 'director-google-token',
      });
      expect(firstGoogleLogin.status).toBe(200);
      expect(firstGoogleLogin.body.user.role).toBe('admin');

      // Repeat Google login also preserves admin role
      const secondGoogleLogin = await request(app).post('/api/auth/google').send({
        idToken: 'director-google-token',
      });
      expect(secondGoogleLogin.status).toBe(200);
      expect(secondGoogleLogin.body.user.role).toBe('admin');

      // Email/password login continues working for the same account
      const passwordLogin = await request(app).post('/api/auth/login').send({
        email: 'director@gmail.com',
        password: 'AdminPass!2026',
      });
      expect(passwordLogin.status).toBe(200);
      expect(passwordLogin.body.user.role).toBe('admin');

      // Admin API endpoints succeed with Google-issued JWT
      const adminStatusRes = await request(app)
        .get('/api/admin/status')
        .set('Authorization', `Bearer ${secondGoogleLogin.body.token}`);
      expect(adminStatusRes.status).toBe(200);

      const simulateRes = await request(app)
        .post('/api/matches/demo/simulate')
        .set('Authorization', `Bearer ${secondGoogleLogin.body.token}`);
      expect(simulateRes.status).toBe(201);

      // 2. Passwordless Google admin provisioned solely by email preserves admin on Google sign-in
      await upsertAdminUser({
        email: 'google.only.admin@gmail.com',
        name: 'Google Ops Admin',
      });

      setGoogleVerifierForTesting(async () => ({
        googleId: 'google-admin-ops-2',
        email: 'google.only.admin@gmail.com',
        name: 'Google Ops Admin',
      }));

      const googleOnlyAdminRes = await request(app).post('/api/auth/google').send({
        idToken: 'ops-google-token',
      });
      expect(googleOnlyAdminRes.status).toBe(200);
      expect(googleOnlyAdminRes.body.user.role).toBe('admin');

      const opsAdminCheck = await request(app)
        .get('/api/admin/status')
        .set('Authorization', `Bearer ${googleOnlyAdminRes.body.token}`);
      expect(opsAdminCheck.status).toBe(200);
    });

    it('blocks fan accounts (Google and email/password) from POST /api/matches/:id/simulate with HTTP 403', async () => {
      setGoogleVerifierForTesting(async () => ({
        googleId: 'google-fan-simulate-check',
        email: 'regular.fan@gmail.com',
        name: 'Regular Fan',
      }));

      const googleFanRes = await request(app).post('/api/auth/google').send({
        idToken: 'fan-simulate-token',
      });
      expect(googleFanRes.status).toBe(200);
      expect(googleFanRes.body.user.role).toBe('fan');

      const simulateAttempt = await request(app)
        .post('/api/matches/demo/simulate')
        .set('Authorization', `Bearer ${googleFanRes.body.token}`);
      expect(simulateAttempt.status).toBe(403);
      expect(simulateAttempt.body.error?.code).toBe('FORBIDDEN');
    });
  });
});
