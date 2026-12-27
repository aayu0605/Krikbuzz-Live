
import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { signToken } from '../src/middleware/auth.middleware.js';
import { createSlidingWindowLimiter } from '../src/middleware/rateLimit.middleware.js';
import { AppError } from '../src/utils/AppError.js';
import { moderateChatText } from '../src/modules/chat/chat.service.js';

function createTestHarness() {
  const users = new Map();
  const balls = [
    { type: 'ball', matchId: 'demo', seq: 1, innings: 1, over: 1, ball: 1, runs: 4 },
    { type: 'ball', matchId: 'demo', seq: 2, innings: 1, over: 1, ball: 2, runs: 1 },
  ];
  const predictions = new Map();
  const lockedOvers = new Set(['1:1']);
  const limiter = createSlidingWindowLimiter({ maxRequests: 5, windowMs: 10000 });
  const wsBroadcasts = [];

  const app = createApp({
    authService: {
      signup: async ({ email, password, name }) => {
        if (users.has(email)) throw new AppError(409, 'Email exists', 'EMAIL_EXISTS');
        const user = { id: `u-${users.size + 1}`, email, name, role: 'fan' };
        users.set(email, { ...user, password });
        return { token: signToken(user), user };
      },
      login: async ({ email, password }) => {
        const u = users.get(email);
        if (!u || u.password !== password) throw new AppError(401, 'Invalid credentials', 'INVALID_CREDENTIALS');
        const user = { id: u.id, email: u.email, name: u.name, role: u.role };
        return { token: signToken(user), user };
      },
      requestPasswordReset: async () => ({
        message: 'If an account exists with that email, a password reset link will be sent.',
      }),
      resetPassword: async () => ({
        message: 'Password reset successful. You can now log in.',
      }),
    },
    matchesService: {
      listMatches: async () => [{ id: 'demo', title: 'Live Demo', status: 'LIVE' }],
      getBallsSince: async (_id, since) => balls.filter((b) => b.seq > since),
    },
    predictionsService: {
      submitPrediction: async ({ matchId, userId, innings, over, bucket }) => {
        if (lockedOvers.has(`${innings}:${over}`)) {
          throw new AppError(409, 'Over already started / locked', 'OVER_LOCKED');
        }
        const key = `${matchId}:${userId}:${innings}:${over}`;
        if (predictions.has(key)) {
          throw new AppError(409, 'Duplicate prediction', 'DUPLICATE_PREDICTION');
        }
        const pred = { matchId, userId, innings, over, bucket, status: 'OPEN', points: 0 };
        predictions.set(key, pred);
        return pred;
      },
      getLeaderboard: async () => [{ userId: 'u-1', name: 'Alice', points: 10, exactHits: 1 }],
    },
    chatService: {
      postMessage: async ({ matchId, user, text }) => {
        const limit = limiter.check(`${user.id}:${matchId}`);
        if (!limit.allowed) {
          throw new AppError(429, 'Rate limit exceeded: max 5 messages per 10s', 'RATE_LIMITED');
        }
        const mod = await moderateChatText(text, {
          aiModerateFn: async (t) => ({
            allowed: !t.toLowerCase().includes('hate'),
            reason: t.toLowerCase().includes('hate') ? 'abusive' : 'clean',
          }),
        });
        if (!mod.allowed) {
          throw new AppError(422, 'Abusive message rejected', 'MODERATION_REJECTED');
        }
        const message = { id: `m-${wsBroadcasts.length + 1}`, matchId, userId: user.id, userName: user.name, text };
        wsBroadcasts.push(message);
        return message;
      },
    },
    askMatchService: {
      ask: async ({ question }) => ({
        answer: question.includes('speed')
          ? 'Ball speed is not available in the stored match data.'
          : 'Current score is 5/0.',
      }),
    },
    simulatorManager: {
      step: async (matchId) => {
        const ball = { type: 'ball', matchId, seq: balls.length + 1, runs: 2 };
        balls.push(ball);
        return ball;
      },
    },
  });

  return { app, wsBroadcasts };
}

describe('Krikbuzz Live API Contract', () => {
  let harness;
  let fanToken;
  let adminToken;

  beforeEach(async () => {
    harness = createTestHarness();
    const signupRes = await request(harness.app)
      .post('/api/auth/signup')
      .send({ email: 'fan@example.com', password: 'password123', name: 'Fan One' });
    fanToken = signupRes.body.token;
    adminToken = signToken({ id: 'admin-1', email: 'admin@krikbuzz.live', name: 'Admin', role: 'admin' });
  });

  it('GET /api/health returns EXACTLY { status: "ok" }', async () => {
    const res = await request(harness.app).get('/api/health');
    assert.equal(res.status, 200);
    assert.deepEqual(res.body, { status: 'ok' });
    assert.deepEqual(Object.keys(res.body), ['status']);
  });

  it('POST /api/auth/signup and /api/auth/login return { token, user }', async () => {
    const loginRes = await request(harness.app)
      .post('/api/auth/login')
      .send({ email: 'fan@example.com', password: 'password123' });
    assert.equal(loginRes.status, 200);
    assert.ok(loginRes.body.token);
    assert.equal(loginRes.body.user.role, 'fan');
  });

  it('POST /api/auth/forgot-password returns a generic response', async () => {
    const res = await request(harness.app)
      .post('/api/auth/forgot-password')
      .send({ email: 'fan@example.com' });

    assert.equal(res.status, 200);
    assert.equal(
      res.body.message,
      'If an account exists with that email, a password reset link will be sent.'
    );
  });

  it('POST /api/auth/reset-password returns success response', async () => {
    const res = await request(harness.app)
      .post('/api/auth/reset-password')
      .send({ token: 'a'.repeat(64), password: 'newpassword123' });

    assert.equal(res.status, 200);
    assert.equal(
      res.body.message,
      'Password reset successful. You can now log in.'
    );
  });

  it('GET /api/matches and GET /api/matches/:id/balls?since=<seq> match exact format', async () => {
    const mRes = await request(harness.app).get('/api/matches');
    assert.equal(mRes.status, 200);
    assert.equal(mRes.body.matches[0].id, 'demo');

    const bRes = await request(harness.app).get('/api/matches/demo/balls?since=1');
    assert.equal(bRes.status, 200);
    assert.ok(Array.isArray(bRes.body.balls));
    assert.equal(bRes.body.balls.length, 1);
    assert.equal(bRes.body.balls[0].seq, 2);
  });

  it('enforces prediction buckets, uniqueness (1/fan/over), and lock at over start', async () => {
    const locked = await request(harness.app)
      .post('/api/matches/demo/predictions')
      .set('Authorization', `Bearer ${fanToken}`)
      .send({ innings: 1, over: 1, bucket: '6-10' });
    assert.equal(locked.status, 409);

    const invalidBucket = await request(harness.app)
      .post('/api/matches/demo/predictions')
      .set('Authorization', `Bearer ${fanToken}`)
      .send({ innings: 1, over: 2, bucket: '12-20' });
    assert.equal(invalidBucket.status, 400);

    const ok = await request(harness.app)
      .post('/api/matches/demo/predictions')
      .set('Authorization', `Bearer ${fanToken}`)
      .send({ innings: 1, over: 2, bucket: '11+' });
    assert.equal(ok.status, 201);

    const dup = await request(harness.app)
      .post('/api/matches/demo/predictions')
      .set('Authorization', `Bearer ${fanToken}`)
      .send({ innings: 1, over: 2, bucket: '0-5' });
    assert.equal(dup.status, 409);

    const lb = await request(harness.app).get('/api/matches/demo/leaderboard');
    assert.equal(lb.status, 200);
    assert.equal(lb.body.leaderboard[0].points, 10);
  });

  it('enforces chat AI moderation (HTTP 422) and 5 msgs / 10s rate limit', async () => {
    const abusive = await request(harness.app)
      .post('/api/matches/demo/chat')
      .set('Authorization', `Bearer ${fanToken}`)
      .send({ text: 'I hate this team' });
    assert.equal(abusive.status, 422);
    assert.equal(harness.wsBroadcasts.length, 0);

    for (let i = 0; i < 4; i++) {
      const r = await request(harness.app)
        .post('/api/matches/demo/chat')
        .set('Authorization', `Bearer ${fanToken}`)
        .send({ text: `Go team ${i}!` });
      assert.equal(r.status, 201);
    }
    const overLimit = await request(harness.app)
      .post('/api/matches/demo/chat')
      .set('Authorization', `Bearer ${fanToken}`)
      .send({ text: 'One too many!' });
    assert.equal(overLimit.status, 429);
  });

  it('POST /api/matches/:id/ask returns { answer } and stays grounded', async () => {
    const res = await request(harness.app)
      .post('/api/matches/demo/ask')
      .send({ question: 'What is the ball speed?' });
    assert.equal(res.status, 200);
    assert.deepEqual(res.body, {
      answer: 'Ball speed is not available in the stored match data.',
    });
  });

  it('POST /api/matches/:id/simulate strictly requires admin role', async () => {
    const unauth = await request(harness.app).post('/api/matches/demo/simulate');
    assert.equal(unauth.status, 401);

    const asFan = await request(harness.app)
      .post('/api/matches/demo/simulate')
      .set('Authorization', `Bearer ${fanToken}`);
    assert.equal(asFan.status, 403);

    const asAdmin = await request(harness.app)
      .post('/api/matches/demo/simulate')
      .set('Authorization', `Bearer ${adminToken}`);
    assert.equal(asAdmin.status, 200);
    assert.equal(asAdmin.body.ball.type, 'ball');
    assert.equal(asAdmin.body.ball.seq, 3);
  });
});
