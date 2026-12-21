import { beforeAll, afterAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import jwt from 'jsonwebtoken';

// Configure isolated test environment before importing app/config
process.env.NODE_ENV = 'test';
process.env.DATABASE_URL = 'file:./test.db';
process.env.JWT_SECRET = 'krikbuzz-test-secret-key-at-least-32-characters-long';
process.env.JWT_EXPIRES_IN = '1h';
process.env.CORS_ORIGIN = 'http://localhost:5173';

const { createApp } = await import('../../app.js');
const { prisma, disconnectDatabase } = await import('../../db/prisma.js');
const { hashPassword } = await import('../../utils/password.js');
const { upsertAdminUser } = await import('./auth.repository.js');

const app = createApp();

describe('M1 Authentication, Health & Role-Based Authorization', () => {
  beforeAll(async () => {
    await prisma.$connect();
  });

  beforeEach(async () => {
    await prisma.user.deleteMany();
  });

  afterAll(async () => {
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

  describe('POST /api/auth/signup', () => {
    it('creates a fan account, hashes password with Argon2id, and returns token + user', async () => {
      const res = await request(app).post('/api/auth/signup').send({
        email: 'user@example.com',
        password: 'password',
        name: 'User',
      });

      expect(res.status).toBe(201);
      expect(typeof res.body.token).toBe('string');
      expect(res.body.token.length).toBeGreaterThan(20);
      expect(res.body.user).toEqual({
        id: expect.any(String),
        email: 'user@example.com',
        name: 'User',
        role: 'fan',
      });
      expect(res.body.user.password).toBeUndefined();
      expect(res.body.user.passwordHash).toBeUndefined();

      const stored = await prisma.user.findUnique({
        where: { email: 'user@example.com' },
      });
      expect(stored).not.toBeNull();
      expect(stored?.passwordHash.startsWith('$argon2id$')).toBe(true);
      expect(stored?.passwordHash).not.toBe('password');
    });

    it('rejects duplicate email signup (including case-insensitive variants)', async () => {
      await request(app).post('/api/auth/signup').send({
        email: 'fan@example.com',
        password: 'password123',
        name: 'First Fan',
      });

      const dup = await request(app).post('/api/auth/signup').send({
        email: '  FAN@Example.com ',
        password: 'password123',
        name: 'Second Fan',
      });

      expect(dup.status).toBe(409);
      expect(dup.body.error?.code).toBe('CONFLICT');
    });

    it('ignores client-supplied role and always creates a fan account', async () => {
      const res = await request(app).post('/api/auth/signup').send({
        email: 'hacker@example.com',
        password: 'password123',
        name: 'Sneaky User',
        role: 'admin',
      });

      expect(res.status).toBe(201);
      expect(res.body.user.role).toBe('fan');

      const stored = await prisma.user.findUnique({
        where: { email: 'hacker@example.com' },
      });
      expect(stored?.role).toBe('fan');
    });

    it('rejects invalid email format', async () => {
      const res = await request(app).post('/api/auth/signup').send({
        email: 'not-an-email',
        password: 'password123',
        name: 'User',
      });

      expect(res.status).toBe(400);
      expect(res.body.error?.code).toBe('VALIDATION_ERROR');
    });

    it('rejects missing required fields', async () => {
      const res = await request(app).post('/api/auth/signup').send({
        email: 'user@example.com',
      });

      expect(res.status).toBe(400);
      expect(res.body.error?.code).toBe('VALIDATION_ERROR');
      expect(res.body.error?.details).toBeDefined();
    });

    it('rejects passwords shorter than 8 characters', async () => {
      const res = await request(app).post('/api/auth/signup').send({
        email: 'user@example.com',
        password: 'short',
        name: 'User',
      });

      expect(res.status).toBe(400);
      expect(res.body.error?.code).toBe('VALIDATION_ERROR');
    });
  });

  describe('POST /api/auth/login', () => {
    beforeEach(async () => {
      await request(app).post('/api/auth/signup').send({
        email: 'cricket.fan@example.com',
        password: 'StrongPassword123',
        name: 'Virat Fan',
      });
    });

    it('logs in with valid credentials and returns token + public user', async () => {
      const res = await request(app).post('/api/auth/login').send({
        email: 'CRICKET.FAN@example.com',
        password: 'StrongPassword123',
      });

      expect(res.status).toBe(200);
      expect(typeof res.body.token).toBe('string');
      expect(res.body.user).toEqual({
        id: expect.any(String),
        email: 'cricket.fan@example.com',
        name: 'Virat Fan',
        role: 'fan',
      });
      expect(res.body.user.passwordHash).toBeUndefined();
    });

    it('rejects incorrect password with 401 and generic message', async () => {
      const res = await request(app).post('/api/auth/login').send({
        email: 'cricket.fan@example.com',
        password: 'WrongPassword999',
      });

      expect(res.status).toBe(401);
      expect(res.body.error).toEqual({
        code: 'UNAUTHORIZED',
        message: 'Invalid email or password',
      });
    });

    it('rejects non-existent email with identical 401 message', async () => {
      const res = await request(app).post('/api/auth/login').send({
        email: 'nobody@example.com',
        password: 'StrongPassword123',
      });

      expect(res.status).toBe(401);
      expect(res.body.error).toEqual({
        code: 'UNAUTHORIZED',
        message: 'Invalid email or password',
      });
    });

    it('rejects invalid email format and missing fields on login', async () => {
      const badEmail = await request(app).post('/api/auth/login').send({
        email: 'invalid-email',
        password: 'StrongPassword123',
      });
      expect(badEmail.status).toBe(400);
      expect(badEmail.body.error?.code).toBe('VALIDATION_ERROR');

      const missingPwd = await request(app).post('/api/auth/login').send({
        email: 'cricket.fan@example.com',
      });
      expect(missingPwd.status).toBe(400);
      expect(missingPwd.body.error?.code).toBe('VALIDATION_ERROR');
    });
  });

  describe('Protected routes & Role-Based Authorization', () => {
    it('denies access to protected endpoint without a token', async () => {
      const res = await request(app).get('/api/auth/me');
      expect(res.status).toBe(401);
      expect(res.body.error?.code).toBe('UNAUTHORIZED');
    });

    it('denies access to protected endpoint with an invalid token', async () => {
      const res = await request(app)
        .get('/api/auth/me')
        .set('Authorization', 'Bearer invalid.jwt.token');
      expect(res.status).toBe(401);
      expect(res.body.error?.code).toBe('UNAUTHORIZED');
    });

    it('allows access to /api/auth/me with a valid fan token', async () => {
      const signupRes = await request(app).post('/api/auth/signup').send({
        email: 'me@example.com',
        password: 'password123',
        name: 'Me Fan',
      });

      const res = await request(app)
        .get('/api/auth/me')
        .set('Authorization', `Bearer ${signupRes.body.token}`);

      expect(res.status).toBe(200);
      expect(res.body.user).toEqual({
        id: signupRes.body.user.id,
        email: 'me@example.com',
        name: 'Me Fan',
        role: 'fan',
      });
    });

    it('forbids a fan from accessing an admin-only endpoint', async () => {
      const signupRes = await request(app).post('/api/auth/signup').send({
        email: 'regular.fan@example.com',
        password: 'password123',
        name: 'Regular Fan',
      });

      const res = await request(app)
        .get('/api/admin/status')
        .set('Authorization', `Bearer ${signupRes.body.token}`);

      expect(res.status).toBe(403);
      expect(res.body.error?.code).toBe('FORBIDDEN');
    });

    it('enforces authoritative DB role even if token claims admin for a fan', async () => {
      const signupRes = await request(app).post('/api/auth/signup').send({
        email: 'escalate@example.com',
        password: 'password123',
        name: 'Fan User',
      });

      const forgedClaimToken = jwt.sign(
        {
          sub: signupRes.body.user.id,
          email: 'escalate@example.com',
          role: 'admin',
        },
        process.env.JWT_SECRET!,
        {
          algorithm: 'HS256',
          expiresIn: '1h',
          issuer: 'krikbuzz-live-api',
          audience: 'krikbuzz-live-web',
        },
      );

      const res = await request(app)
        .get('/api/admin/status')
        .set('Authorization', `Bearer ${forgedClaimToken}`);

      expect(res.status).toBe(403);
      expect(res.body.error?.code).toBe('FORBIDDEN');
    });

    it('allows a bootstrapped admin to access admin-only endpoints', async () => {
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
      expect(adminRes.body.status).toBe('ok');
      expect(adminRes.body.scope).toBe('admin');
      expect(adminRes.body.operator).toEqual({
        id: loginRes.body.user.id,
        email: 'admin@krikbuzz.local',
        name: 'Match Director',
        role: 'admin',
      });
    });
  });
});
