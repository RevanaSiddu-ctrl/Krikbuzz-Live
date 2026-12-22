import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';

process.env.NODE_ENV = 'test';
process.env.DATABASE_URL = 'file:./test.db';
process.env.JWT_SECRET = 'krikbuzz-test-secret-key-at-least-32-characters-long';
process.env.JWT_EXPIRES_IN = '1h';
process.env.CORS_ORIGIN = 'http://localhost:5173';
process.env.APP_BASE_URL = 'http://localhost:5173';
process.env.GOOGLE_CLIENT_ID = 'test-google-client-id.apps.googleusercontent.com';

const { createApp } = await import('../../app.js');
const { prisma, disconnectDatabase } = await import('../../db/prisma.js');
const { setGoogleVerifierForTesting } = await import(
  '../../services/googleAuth.service.js'
);
const { setEmailProviderForTesting } = await import('../../services/email.service.js');
const { createMatchRecord, ensureDemoMatch } = await import(
  '../matches/match.repository.js'
);
const { recordBall } = await import('../matches/match.service.js');

const app = createApp();

async function createVerifiedFan(email: string, name: string): Promise<string> {
  setGoogleVerifierForTesting(async () => ({
    googleId: `sub-${email}`,
    email,
    name,
  }));
  const res = await request(app).post('/api/auth/google').send({
    idToken: `token-${email}`,
  });
  return res.body.token as string;
}

describe('M4 Over Predictions, Automatic Scoring & Leaderboard', () => {
  let fan1Token = '';
  let fan2Token = '';
  let fan3Token = '';

  beforeAll(async () => {
    await prisma.$connect();
  });

  beforeEach(async () => {
    setEmailProviderForTesting({
      async sendVerificationEmail() {},
      async sendPasswordResetEmail() {},
    });

    await prisma.prediction.deleteMany();
    await prisma.ballEvent.deleteMany();
    await prisma.innings.deleteMany();
    await prisma.match.deleteMany();
    await prisma.user.deleteMany();
    await ensureDemoMatch();

    fan1Token = await createVerifiedFan('fan1@example.com', 'Fan One');
    fan2Token = await createVerifiedFan('fan2@example.com', 'Fan Two');
    fan3Token = await createVerifiedFan('fan3@example.com', 'Fan Three');
  });

  afterAll(async () => {
    setGoogleVerifierForTesting(null);
    setEmailProviderForTesting(null);
    await prisma.prediction.deleteMany();
    await prisma.ballEvent.deleteMany();
    await prisma.innings.deleteMany();
    await prisma.match.deleteMany();
    await prisma.user.deleteMany();
    await disconnectDatabase();
  });

  it('rejects unauthorized and unverified users from submitting predictions', async () => {
    const noAuth = await request(app)
      .post('/api/matches/demo/predictions')
      .send({ overNumber: 1, bucket: '6-10' });
    expect(noAuth.status).toBe(401);

    const signupRes = await request(app).post('/api/auth/signup').send({
      email: 'unverified.pred@example.com',
      password: 'Password123!',
      name: 'Unverified',
    });
    const unverifiedRes = await request(app)
      .post('/api/matches/demo/predictions')
      .set('Authorization', `Bearer ${signupRes.body.token}`)
      .send({ overNumber: 1, bucket: '0-5' });
    expect(unverifiedRes.status).toBe(403);
    expect(unverifiedRes.body.error?.code).toBe('EMAIL_NOT_VERIFIED');
  });

  it('validates prediction buckets and prevents duplicate or concurrent predictions', async () => {
    const badBucket = await request(app)
      .post('/api/matches/demo/predictions')
      .set('Authorization', `Bearer ${fan1Token}`)
      .send({ overNumber: 1, bucket: '99+' });
    expect(badBucket.status).toBe(400);
    expect(badBucket.body.error?.code).toBe('VALIDATION_ERROR');

    // Concurrent submissions by same user for same over: exactly 1 succeeds, others return 409
    const concurrent = await Promise.all(
      Array.from({ length: 5 }, () =>
        request(app)
          .post('/api/matches/demo/predictions')
          .set('Authorization', `Bearer ${fan1Token}`)
          .send({ overNumber: 1, bucket: '6-10' }),
      ),
    );
    const statuses = concurrent.map((r) => r.status);
    expect(statuses.filter((s) => s === 201)).toHaveLength(1);
    expect(statuses.filter((s) => s === 409)).toHaveLength(4);

    // Explicit duplicate attempt
    const dup = await request(app)
      .post('/api/matches/demo/predictions')
      .set('Authorization', `Bearer ${fan1Token}`)
      .send({ overNumber: 1, bucket: '0-5' });
    expect(dup.status).toBe(409);
  });

  it('locks predictions once the over starts', async () => {
    // First delivery (even a wide) starts over 1
    await recordBall('demo', {
      batter: 'Rohit',
      nonStriker: 'Kohli',
      bowler: 'Starc',
      runsOffBat: 0,
      extraType: 'wide',
      extraRuns: 0,
      isWicket: false,
    });

    const late = await request(app)
      .post('/api/matches/demo/predictions')
      .set('Authorization', `Bearer ${fan1Token}`)
      .send({ overNumber: 1, bucket: '0-5' });
    expect(late.status).toBe(409);
    expect(late.body.error?.code).toBe('CONFLICT');

    // Over 2 is still open
    const nextOver = await request(app)
      .post('/api/matches/demo/predictions')
      .set('Authorization', `Bearer ${fan1Token}`)
      .send({ overNumber: 2, bucket: '6-10' });
    expect(nextOver.status).toBe(201);
  });

  it('automatically scores overs (10 exact, 3 adjacent, 0 miss) and ranks the leaderboard across innings', async () => {
    await createMatchRecord({
      id: 'pred-m1',
      title: 'Prediction Scoring Match',
      teamA: 'IND',
      teamB: 'AUS',
      teamAShort: 'IND',
      teamBShort: 'AUS',
      venue: 'Bengaluru',
      oversLimit: 2,
    });

    // Over 1 predictions:
    // Actual Over 1 runs will be 8 ('6-10' bucket)
    await request(app)
      .post('/api/matches/pred-m1/predictions')
      .set('Authorization', `Bearer ${fan1Token}`)
      .send({ inningsNumber: 1, overNumber: 1, bucket: '6-10' }); // exact = 10 pts
    await request(app)
      .post('/api/matches/pred-m1/predictions')
      .set('Authorization', `Bearer ${fan2Token}`)
      .send({ inningsNumber: 1, overNumber: 1, bucket: '0-5' }); // adjacent = 3 pts
    await request(app)
      .post('/api/matches/pred-m1/predictions')
      .set('Authorization', `Bearer ${fan3Token}`)
      .send({ inningsNumber: 1, overNumber: 1, bucket: '11+' }); // adjacent to 6-10 = 3 pts

    // Over 2 predictions (Innings 1): actual will be 14 ('11+')
    await request(app)
      .post('/api/matches/pred-m1/predictions')
      .set('Authorization', `Bearer ${fan1Token}`)
      .send({ inningsNumber: 1, overNumber: 2, bucket: '0-5' }); // non-adjacent = 0 pts (total 10)
    await request(app)
      .post('/api/matches/pred-m1/predictions')
      .set('Authorization', `Bearer ${fan2Token}`)
      .send({ inningsNumber: 1, overNumber: 2, bucket: '11+' }); // exact = 10 pts (total 13)

    // Innings 2 Over 1 prediction submitted while Innings 1 is still live: actual will be 4 ('0-5')
    await request(app)
      .post('/api/matches/pred-m1/predictions')
      .set('Authorization', `Bearer ${fan1Token}`)
      .send({ inningsNumber: 2, overNumber: 1, bucket: '0-5' }); // exact = 10 pts (total 20)

    // Bowl Over 1 (Innings 1): 4 + 2 + 1 + 1 + 0 + 0 = 8 runs
    const inn1Over1Runs = [4, 2, 1, 1, 0, 0];
    for (const r of inn1Over1Runs) {
      await recordBall('pred-m1', {
        batter: 'Rohit',
        nonStriker: 'Gill',
        bowler: 'Starc',
        runsOffBat: r,
        extraType: 'none',
        extraRuns: 0,
        isWicket: false,
      });
    }

    // Bowl Over 2 (Innings 1): 6 + 4 + 2 + 1 + 1 + 0 = 14 runs -> Innings 1 ends!
    const inn1Over2Runs = [6, 4, 2, 1, 1, 0];
    for (const r of inn1Over2Runs) {
      await recordBall('pred-m1', {
        batter: 'Rohit',
        nonStriker: 'Gill',
        bowler: 'Cummins',
        runsOffBat: r,
        extraType: 'none',
        extraRuns: 0,
        isWicket: false,
      });
    }

    // Attempting to predict Innings 1 after Innings 2 has started must fail
    const pastInnings = await request(app)
      .post('/api/matches/pred-m1/predictions')
      .set('Authorization', `Bearer ${fan3Token}`)
      .send({ inningsNumber: 1, overNumber: 2, bucket: '11+' });
    expect(pastInnings.status).toBe(409);

    // Bowl Over 1 (Innings 2): 1 + 1 + 2 + 0 + 0 + 0 = 4 runs ('0-5')
    const inn2Over1Runs = [1, 1, 2, 0, 0, 0];
    for (const r of inn2Over1Runs) {
      await recordBall('pred-m1', {
        batter: 'Head',
        nonStriker: 'Marsh',
        bowler: 'Bumrah',
        runsOffBat: r,
        extraType: 'none',
        extraRuns: 0,
        isWicket: false,
      });
    }

    const lbRes = await request(app).get('/api/matches/pred-m1/leaderboard');
    expect(lbRes.status).toBe(200);
    expect(lbRes.body.leaderboard).toEqual([
      {
        rank: 1,
        userId: expect.any(String),
        userName: 'Fan One',
        totalPoints: 20,
        predictionsCount: 3,
        exactHits: 2,
        adjacentHits: 0,
      },
      {
        rank: 2,
        userId: expect.any(String),
        userName: 'Fan Two',
        totalPoints: 13,
        predictionsCount: 2,
        exactHits: 1,
        adjacentHits: 1,
      },
      {
        rank: 3,
        userId: expect.any(String),
        userName: 'Fan Three',
        totalPoints: 3,
        predictionsCount: 1,
        exactHits: 0,
        adjacentHits: 1,
      },
    ]);

    const myPreds = await request(app)
      .get('/api/matches/pred-m1/predictions/me')
      .set('Authorization', `Bearer ${fan1Token}`);
    expect(myPreds.status).toBe(200);
    expect(myPreds.body.predictions).toHaveLength(3);
    expect(myPreds.body.predictions[0]).toMatchObject({
      inningsNumber: 1,
      overNumber: 1,
      bucket: '6-10',
      actualRuns: 8,
      actualBucket: '6-10',
      pointsAwarded: 10,
    });
  });

  it('accepts the evaluator contract payload shape { innings, over, bucket }', async () => {
    const contractRes = await request(app)
      .post('/api/matches/demo/predictions')
      .set('Authorization', `Bearer ${fan1Token}`)
      .send({ innings: 1, over: 3, bucket: '11+' });

    expect(contractRes.status).toBe(201);
    expect(contractRes.body.prediction).toMatchObject({
      matchId: 'demo',
      inningsNumber: 1,
      overNumber: 3,
      bucket: '11+',
    });
  });

  it('handles 45 concurrent distinct fan predictions + duplicates without SQLite lock timeouts', async () => {
    await createMatchRecord({
      id: 'pred-conc',
      title: 'Concurrent Predictions Match',
      teamA: 'IND',
      teamB: 'AUS',
      teamAShort: 'IND',
      teamBShort: 'AUS',
      venue: 'Bengaluru',
      oversLimit: 5,
    });

    const tokens = await Promise.all(
      Array.from({ length: 45 }, async (_, i) => {
        const user = await prisma.user.create({
          data: {
            email: `conc.fan${i + 1}@example.com`,
            name: `Concurrent Fan ${String(i + 1).padStart(2, '0')}`,
            emailVerified: true,
            role: 'fan',
          },
        });
        const { signAccessToken } = await import('../../utils/jwt.js');
        return signAccessToken(
          { id: user.id, email: user.email, name: user.name, role: 'fan' },
          'full',
        );
      }),
    );

    const buckets = ['0-5', '6-10', '11+'] as const;
    const submitResults = await Promise.all(
      tokens.map((token, idx) =>
        request(app)
          .post('/api/matches/pred-conc/predictions')
          .set('Authorization', `Bearer ${token}`)
          .send({ innings: 1, over: 1, bucket: buckets[idx % 3] }),
      ),
    );

    expect(submitResults.every((r) => r.status === 201)).toBe(true);

    const dupResults = await Promise.all(
      tokens.slice(0, 5).map((token) =>
        request(app)
          .post('/api/matches/pred-conc/predictions')
          .set('Authorization', `Bearer ${token}`)
          .send({ innings: 1, over: 1, bucket: '0-5' }),
      ),
    );
    expect(dupResults.every((r) => r.status === 409)).toBe(true);

    // Complete over 1 (6 balls x 1 run = 6 runs -> '6-10' bucket) and verify all 45 get scored
    for (let i = 0; i < 6; i += 1) {
      await recordBall('pred-conc', {
        batter: 'Rohit',
        nonStriker: 'Virat',
        bowler: 'Starc',
        runsOffBat: 1,
        extraType: 'none',
        extraRuns: 0,
        isWicket: false,
      });
    }

    const lbRes = await request(app).get('/api/matches/pred-conc/leaderboard');
    expect(lbRes.status).toBe(200);
    expect(lbRes.body.leaderboard).toHaveLength(45);
    expect(lbRes.body.leaderboard[0].totalPoints).toBe(10);
  });
});
