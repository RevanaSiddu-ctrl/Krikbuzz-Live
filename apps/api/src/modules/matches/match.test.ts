import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';

process.env.NODE_ENV = 'test';
process.env.DATABASE_URL = 'file:./test.db';
process.env.JWT_SECRET = 'krikbuzz-test-secret-key-at-least-32-characters-long';
process.env.JWT_EXPIRES_IN = '1h';
process.env.CORS_ORIGIN = 'http://localhost:5173';
process.env.APP_BASE_URL = 'http://localhost:5173';

const { createApp } = await import('../../app.js');
const { prisma, disconnectDatabase } = await import('../../db/prisma.js');
const { hashPassword } = await import('../../utils/password.js');
const { upsertAdminUser } = await import('../auth/auth.repository.js');
const { createMatchRecord } = await import('./match.repository.js');
const { recordBall } = await import('./match.service.js');

const app = createApp();

describe('M2 Live Feed, Cricket Scoring Engine & Match API', () => {
  let adminToken = '';

  beforeAll(async () => {
    await prisma.$connect();
  });

  beforeEach(async () => {
    await prisma.ballEvent.deleteMany();
    await prisma.innings.deleteMany();
    await prisma.match.deleteMany();
    await prisma.user.deleteMany();

    const adminHash = await hashPassword('AdminPass!2026');
    await upsertAdminUser({
      email: 'admin@krikbuzz.local',
      name: 'Match Director',
      passwordHash: adminHash,
    });

    const loginRes = await request(app).post('/api/auth/login').send({
      email: 'admin@krikbuzz.local',
      password: 'AdminPass!2026',
    });
    adminToken = loginRes.body.token;
  });

  afterAll(async () => {
    await prisma.ballEvent.deleteMany();
    await prisma.innings.deleteMany();
    await prisma.match.deleteMany();
    await prisma.user.deleteMany();
    await disconnectDatabase();
  });

  it('auto-provisions demo match with id "demo" via GET /api/matches', async () => {
    const res = await request(app).get('/api/matches');
    expect(res.status).toBe(200);
    expect(res.body.matches).toHaveLength(1);
    expect(res.body.matches[0]).toMatchObject({
      id: 'demo',
      status: 'live',
      currentInningsNumber: 1,
      lastSeq: 0,
    });
    expect(res.body.matches[0].innings[0]).toMatchObject({
      totalRuns: 0,
      wickets: 0,
      legalBalls: 0,
      overs: '0.0',
      runRate: 0,
    });
  });

  it('records dot balls, normal runs, boundaries, wickets, wides, no-balls, byes, and leg-byes with accurate scorecard derivation', async () => {
    // 1. Dot ball (0.1)
    await recordBall('demo', {
      batter: 'Rohit Sharma',
      nonStriker: 'Virat Kohli',
      bowler: 'Mitchell Starc',
      runsOffBat: 0,
      extraType: 'none',
      extraRuns: 0,
      isWicket: false,
    });

    // 2. Boundary 4 (0.2)
    await recordBall('demo', {
      batter: 'Rohit Sharma',
      nonStriker: 'Virat Kohli',
      bowler: 'Mitchell Starc',
      runsOffBat: 4,
      extraType: 'none',
      extraRuns: 0,
      isWicket: false,
    });

    // 3. Six 6 (0.3)
    await recordBall('demo', {
      batter: 'Rohit Sharma',
      nonStriker: 'Virat Kohli',
      bowler: 'Mitchell Starc',
      runsOffBat: 6,
      extraType: 'none',
      extraRuns: 0,
      isWicket: false,
    });

    // 4. Wide + 1 extra = 2 runs, illegal ball (overs still 0.3)
    await recordBall('demo', {
      batter: 'Rohit Sharma',
      nonStriker: 'Virat Kohli',
      bowler: 'Mitchell Starc',
      runsOffBat: 0,
      extraType: 'wide',
      extraRuns: 1,
      isWicket: false,
    });

    // 5. No-ball + 4 off bat = 5 runs, illegal ball (overs still 0.3)
    await recordBall('demo', {
      batter: 'Rohit Sharma',
      nonStriker: 'Virat Kohli',
      bowler: 'Mitchell Starc',
      runsOffBat: 4,
      extraType: 'no_ball',
      extraRuns: 0,
      isWicket: false,
    });

    // 6. Bye 1 = 1 run, legal ball (0.4), not credited to batter or bowler
    await recordBall('demo', {
      batter: 'Rohit Sharma',
      nonStriker: 'Virat Kohli',
      bowler: 'Mitchell Starc',
      runsOffBat: 0,
      extraType: 'bye',
      extraRuns: 1,
      isWicket: false,
    });

    // 7. Leg-bye 2 = 2 runs, legal ball (0.5), not credited to batter or bowler
    await recordBall('demo', {
      batter: 'Virat Kohli',
      nonStriker: 'Rohit Sharma',
      bowler: 'Mitchell Starc',
      runsOffBat: 0,
      extraType: 'leg_bye',
      extraRuns: 2,
      isWicket: false,
    });

    // 8. Wicket caught (0.6) -> completes over 1 (overs = 1.0)
    const overFinish = await recordBall('demo', {
      batter: 'Virat Kohli',
      nonStriker: 'Rohit Sharma',
      bowler: 'Mitchell Starc',
      runsOffBat: 0,
      extraType: 'none',
      extraRuns: 0,
      isWicket: true,
      wicketType: 'caught',
      dismissedBatter: 'Virat Kohli',
    });

    expect(overFinish.overCompleted).toBe(true);
    expect(overFinish.completedOverNumber).toBe(1);

    // 9. Next over first ball (1.1) with normal 1 run
    await recordBall('demo', {
      batter: 'Suryakumar Yadav',
      nonStriker: 'Rohit Sharma',
      bowler: 'Pat Cummins',
      runsOffBat: 1,
      extraType: 'none',
      extraRuns: 0,
      isWicket: false,
    });

    const matchRes = await request(app).get('/api/matches/demo');
    expect(matchRes.status).toBe(200);
    const inn1 = matchRes.body.match.innings[0];

    // Total runs: 0 + 4 + 6 + 2(wd) + 5(nb+4) + 1(b) + 2(lb) + 0(w) + 1 = 21
    expect(inn1.totalRuns).toBe(21);
    expect(inn1.wickets).toBe(1);
    expect(inn1.legalBalls).toBe(7);
    expect(inn1.overs).toBe('1.1');
    expect(inn1.runRate).toBe(18); // (21 / 7) * 6 = 18.0
    expect(inn1.extras).toEqual({
      total: 6,
      wides: 2,
      noBalls: 1,
      byes: 1,
      legByes: 2,
    });

    const rohit = inn1.battingCard.find(
      (b: { name: string }) => b.name === 'Rohit Sharma',
    );
    expect(rohit).toMatchObject({
      runs: 14, // 0 + 4 + 6 + 4(nb)
      balls: 5, // wide does not count as ball faced
      fours: 2,
      sixes: 1,
      isOut: false,
    });

    const starc = inn1.bowlingCard.find(
      (b: { name: string }) => b.name === 'Mitchell Starc',
    );
    expect(starc).toMatchObject({
      overs: '1.0',
      legalBalls: 6,
      runsConceded: 17, // 0+4+6+2+5 (excludes 1 bye + 2 leg-bye)
      wickets: 1,
    });
  });

  it('transitions from innings 1 to innings 2 and completes match when target is chased', async () => {
    await createMatchRecord({
      id: 'mini-t2',
      title: 'Mini 1-Over Match',
      teamA: 'India',
      teamB: 'England',
      teamAShort: 'IND',
      teamBShort: 'ENG',
      venue: 'Wankhede',
      oversLimit: 1,
    });

    // Bowl 6 legal deliveries in Innings 1 (2 runs each = 12 runs)
    for (let i = 0; i < 6; i++) {
      const outcome = await recordBall('mini-t2', {
        batter: 'Gill',
        nonStriker: 'Jaiswal',
        bowler: 'Archer',
        runsOffBat: 2,
        extraType: 'none',
        extraRuns: 0,
        isWicket: false,
      });
      expect(outcome.inningsCompleted).toBe(i === 5);
    }

    const midMatch = await request(app).get('/api/matches/mini-t2');
    expect(midMatch.body.match.currentInningsNumber).toBe(2);
    expect(midMatch.body.match.innings).toHaveLength(2);
    expect(midMatch.body.match.innings[0].status).toBe('completed');
    expect(midMatch.body.match.innings[1]).toMatchObject({
      inningsNumber: 2,
      battingTeam: 'England',
      targetRuns: 13,
      status: 'live',
    });

    // Chase 13 in 3 balls (6 + 6 + 1)
    await recordBall('mini-t2', {
      batter: 'Buttler',
      nonStriker: 'Salt',
      bowler: 'Bumrah',
      runsOffBat: 6,
      extraType: 'none',
      extraRuns: 0,
      isWicket: false,
    });
    await recordBall('mini-t2', {
      batter: 'Buttler',
      nonStriker: 'Salt',
      bowler: 'Bumrah',
      runsOffBat: 6,
      extraType: 'none',
      extraRuns: 0,
      isWicket: false,
    });
    const finalBall = await recordBall('mini-t2', {
      batter: 'Buttler',
      nonStriker: 'Salt',
      bowler: 'Bumrah',
      runsOffBat: 1,
      extraType: 'none',
      extraRuns: 0,
      isWicket: false,
    });

    expect(finalBall.matchCompleted).toBe(true);

    const endMatch = await request(app).get('/api/matches/mini-t2');
    expect(endMatch.body.match.status).toBe('completed');
    expect(endMatch.body.match.resultText).toBe('England won by 10 wickets');
  });

  it('maintains unique increasing seq numbers under concurrent writes and supports GET /api/matches/:id/balls?since=<seq>', async () => {
    const writes = Array.from({ length: 10 }, (_, idx) =>
      recordBall('demo', {
        batter: 'Kohli',
        nonStriker: 'Rohit',
        bowler: 'Zampa',
        runsOffBat: idx % 2 === 0 ? 1 : 0,
        extraType: 'none',
        extraRuns: 0,
        isWicket: false,
      }),
    );

    const outcomes = await Promise.all(writes);
    const seqs = outcomes.map((o) => o.ball.seq).sort((a, b) => a - b);
    expect(seqs).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);

    const since4 = await request(app).get('/api/matches/demo/balls?since=4');
    expect(since4.status).toBe(200);
    expect(since4.body.since).toBe(4);
    expect(since4.body.balls.map((b: { seq: number }) => b.seq)).toEqual([
      5, 6, 7, 8, 9, 10,
    ]);

    // Admin API POST /api/matches/:id/balls check
    const adminPost = await request(app)
      .post('/api/matches/demo/balls')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        batter: 'Kohli',
        nonStriker: 'Rohit',
        bowler: 'Zampa',
        runsOffBat: 4,
        extraType: 'none',
        extraRuns: 0,
        isWicket: false,
      });
    expect(adminPost.status).toBe(201);
    expect(adminPost.body.ball.seq).toBe(11);

    // Fan cannot perform admin-only ball recording
    const { setGoogleVerifierForTesting } = await import(
      '../../services/googleAuth.service.js'
    );
    setGoogleVerifierForTesting(async () => ({
      googleId: 'sub-fan-m2',
      email: 'fan.m2@example.com',
      name: 'Fan M2',
    }));
    const fanLogin = await request(app)
      .post('/api/auth/google')
      .send({ idToken: 'fan-m2-token' });
    setGoogleVerifierForTesting(null);

    const fanPost = await request(app)
      .post('/api/matches/demo/balls')
      .set('Authorization', `Bearer ${fanLogin.body.token}`)
      .send({
        batter: 'Kohli',
        nonStriker: 'Rohit',
        bowler: 'Zampa',
        runsOffBat: 4,
        extraType: 'none',
        extraRuns: 0,
        isWicket: false,
      });
    expect(fanPost.status).toBe(403);

    // Admin-only POST /api/matches/:id/simulate contract check
    const unauthSim = await request(app).post('/api/matches/demo/simulate');
    expect(unauthSim.status).toBe(401);

    const fanSim = await request(app)
      .post('/api/matches/demo/simulate')
      .set('Authorization', `Bearer ${fanLogin.body.token}`);
    expect(fanSim.status).toBe(403);

    const adminSim = await request(app)
      .post('/api/matches/demo/simulate')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(adminSim.status).toBe(201);
    expect(adminSim.body.ball.seq).toBe(12);
    expect(adminSim.body.ball.matchId).toBe('demo');
  });

  it('archives completed demo match and rotates to a new fixture when a match finishes', async () => {
    const initial = await request(app).get('/api/matches');
    expect(initial.body.matches[0]).toMatchObject({
      id: 'demo',
      teamA: 'India',
      teamB: 'Australia',
      oversLimit: 5,
    });

    // Complete Innings 1 (5 overs = 30 balls) and Innings 2 chase cleanly
    for (let i = 0; i < 30; i++) {
      await recordBall('demo', {
        batter: 'Rohit Sharma',
        nonStriker: 'Virat Kohli',
        bowler: 'Mitchell Starc',
        runsOffBat: 1,
        extraType: 'none',
        extraRuns: 0,
        isWicket: false,
      });
    }
    for (let i = 0; i < 6; i++) {
      await recordBall('demo', {
        batter: 'Travis Head',
        nonStriker: 'Mitchell Marsh',
        bowler: 'Jasprit Bumrah',
        runsOffBat: 6,
        extraType: 'none',
        extraRuns: 0,
        isWicket: false,
      });
    }

    const completedDemo = await request(app).get('/api/matches/demo');
    expect(completedDemo.body.match.status).toBe('completed');

    // Trigger next delivery with loopOnComplete -> archives Match 1 and starts Match 2 (IND vs ENG)
    await recordBall(
      'demo',
      {
        batter: 'Rohit Sharma',
        nonStriker: 'Yashasvi Jaiswal',
        bowler: 'Jofra Archer',
        runsOffBat: 4,
        extraType: 'none',
        extraRuns: 0,
        isWicket: false,
      },
      { loopOnComplete: true },
    );

    const listAfterRollover = await request(app).get('/api/matches');
    expect(listAfterRollover.status).toBe(200);
    expect(listAfterRollover.body.matches).toHaveLength(2);
    expect(listAfterRollover.body.matches[0]).toMatchObject({
      id: 'demo',
      status: 'live',
      currentCycle: 2,
      teamA: 'India',
      teamB: 'England',
    });
    expect(listAfterRollover.body.matches[1]).toMatchObject({
      id: 'demo-history-c1',
      status: 'completed',
      teamA: 'India',
      teamB: 'Australia',
    });
  });

  it('keeps chat persistent on archived highlight matches and removes oldest match chat when pruned like a queue', async () => {
    const fanUser = await prisma.user.create({
      data: {
        email: 'queue.chat.fan@example.com',
        name: 'Queue Chat Fan',
        passwordHash: await hashPassword('FanPass!2026'),
        emailVerified: true,
        role: 'fan',
      },
    });

    const playAndCompleteDemoCycle = async (cycleTag: string) => {
      await request(app).get('/api/matches');
      await prisma.match.update({
        where: { id: 'demo' },
        data: { oversLimit: 1 },
      });
      await prisma.chatMessage.create({
        data: {
          matchId: 'demo',
          userId: fanUser.id,
          content: `Highlight chat message ${cycleTag}`,
        },
      });
      for (let i = 0; i < 8; i++) {
        const res = await recordBall('demo', {
          batter: 'Batter One',
          nonStriker: 'Batter Two',
          bowler: 'Bowler One',
          runsOffBat: 1,
          extraType: 'none',
          extraRuns: 0,
          isWicket: false,
        });
        if (res.inningsCompleted) break;
      }
      for (let i = 0; i < 8; i++) {
        const res = await recordBall('demo', {
          batter: 'Chaser One',
          nonStriker: 'Chaser Two',
          bowler: 'Bowler Two',
          runsOffBat: 6,
          extraType: 'none',
          extraRuns: 0,
          isWicket: false,
        });
        if (res.matchCompleted) break;
      }
      await recordBall(
        'demo',
        {
          batter: 'Next Batter',
          nonStriker: 'Next Partner',
          bowler: 'Next Bowler',
          runsOffBat: 1,
          extraType: 'none',
          extraRuns: 0,
          isWicket: false,
        },
        { loopOnComplete: true },
      );
    };

    // Complete 4 cycles so c1, c2, c3, c4 are archived -> queue keeps c2, c3, c4 and evicts c1
    await playAndCompleteDemoCycle('c1');
    await playAndCompleteDemoCycle('c2');
    await playAndCompleteDemoCycle('c3');
    await playAndCompleteDemoCycle('c4');

    const c2Chat = await request(app).get('/api/matches/demo-history-c2/chat');
    const c3Chat = await request(app).get('/api/matches/demo-history-c3/chat');
    const c4Chat = await request(app).get('/api/matches/demo-history-c4/chat');
    expect(c2Chat.status).toBe(200);
    expect(c2Chat.body.messages.map((m: { content: string }) => m.content)).toEqual([
      'Highlight chat message c2',
    ]);
    expect(c3Chat.body.messages.map((m: { content: string }) => m.content)).toEqual([
      'Highlight chat message c3',
    ]);
    expect(c4Chat.body.messages.map((m: { content: string }) => m.content)).toEqual([
      'Highlight chat message c4',
    ]);

    // Oldest archived match c1 was popped from queue along with all of its chat records
    const c1Match = await prisma.match.findUnique({ where: { id: 'demo-history-c1' } });
    const c1ChatRows = await prisma.chatMessage.findMany({
      where: { matchId: 'demo-history-c1' },
    });
    expect(c1Match).toBeNull();
    expect(c1ChatRows).toHaveLength(0);

    // Current live demo match (cycle 5) begins with an empty chat room
    const liveDemoChat = await request(app).get('/api/matches/demo/chat');
    expect(liveDemoChat.status).toBe(200);
    expect(liveDemoChat.body.messages).toHaveLength(0);
  }, 30_000);

  it('paginates large match catalogs via limit, offset, and search without full-table rendering', async () => {
    for (let i = 1; i <= 12; i++) {
      await createMatchRecord({
        id: `bulk-m-${i}`,
        title: `Qualifier Match ${i}`,
        teamA: `TeamA-${i}`,
        teamB: `TeamB-${i}`,
        teamAShort: `A${i}`,
        teamBShort: `B${i}`,
        venue: i === 10 ? 'Special Eden Venue' : `Stadium ${i}`,
        oversLimit: 5,
      });
    }

    const page1 = await request(app).get('/api/matches?limit=5&offset=0');
    expect(page1.status).toBe(200);
    expect(page1.body.matches).toHaveLength(5);
    expect(page1.body.matches[0].id).toBe('demo');
    expect(page1.body.total).toBe(13);
    expect(page1.body.hasMore).toBe(true);

    const page2 = await request(app).get('/api/matches?limit=5&offset=5');
    expect(page2.status).toBe(200);
    expect(page2.body.matches).toHaveLength(5);
    expect(page2.body.hasMore).toBe(true);

    const page1Ids = new Set(page1.body.matches.map((m: { id: string }) => m.id));
    for (const m of page2.body.matches as { id: string }[]) {
      expect(page1Ids.has(m.id)).toBe(false);
    }

    const searchRes = await request(app).get('/api/matches?search=Special%20Eden');
    expect(searchRes.status).toBe(200);
    expect(searchRes.body.matches).toHaveLength(1);
    expect(searchRes.body.matches[0].id).toBe('bulk-m-10');
  });
});
