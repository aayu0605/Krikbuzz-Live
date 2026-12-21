import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import { env } from './config/env.js';
import { asyncHandler, AppError } from './utils/AppError.js';
import { requireAuth, optionalAuth } from './middleware/auth.middleware.js';
import { requireRole } from './middleware/role.middleware.js';
import { validateBody } from './middleware/validate.middleware.js';
import { errorHandler, notFoundHandler } from './middleware/error.middleware.js';
import { signupSchema, loginSchema } from './modules/auth/auth.service.js';
import { predictionSchema } from './modules/predictions/predictions.service.js';
import { chatSchema } from './modules/chat/chat.service.js';
import { askSchema } from './modules/ai/askMatch.service.js';

/**
 * Creates the Express app with the EXACT 11-route Krikbuzz Live API contract.
 * Dependency-injected so integration tests can mount cleanly without side effects.
 */
export function createApp({
  authService,
  matchesService,
  predictionsService,
  chatService,
  askMatchService,
  simulatorManager,
  corsOrigin = env.CORS_ORIGIN,
}) {
  const app = express();

  app.use(helmet());
  app.use(
    cors({
      origin: corsOrigin === '*' ? true : corsOrigin.split(',').map((s) => s.trim()),
      credentials: true,
    })
  );
  app.use(express.json({ limit: '100kb' }));

  // 1. GET /api/health -> EXACTLY { status: "ok" }
  app.get('/api/health', (_req, res) => {
    res.status(200).json({ status: 'ok' });
  });

  // 2. POST /api/auth/signup -> { token, user }
  app.post(
    '/api/auth/signup',
    validateBody(signupSchema),
    asyncHandler(async (req, res) => {
      const result = await authService.signup(req.body);
      res.status(201).json(result);
    })
  );

  // 3. POST /api/auth/login -> { token, user }
  app.post(
    '/api/auth/login',
    validateBody(loginSchema),
    asyncHandler(async (req, res) => {
      const result = await authService.login(req.body);
      res.status(200).json(result);
    })
  );

  // 4. GET /api/matches
  app.get(
    '/api/matches',
    asyncHandler(async (_req, res) => {
      const matches = await matchesService.listMatches();
      res.status(200).json({ matches });
    })
  );

  // 5. GET /api/matches/:id/balls?since=<seq> -> { balls: [...] }
  app.get(
    '/api/matches/:id/balls',
    asyncHandler(async (req, res) => {
      const rawSince = req.query.since;
      let since = 0;
      if (rawSince !== undefined && rawSince !== '') {
        if (!/^\d+$/.test(String(rawSince))) {
          throw new AppError(400, 'since query parameter must be a non-negative integer', 'INVALID_SINCE');
        }
        since = Number(rawSince);
      }
      const balls = await matchesService.getBallsSince(req.params.id, since);
      res.status(200).json({ balls });
    })
  );

  // 6. POST /api/matches/:id/predictions -> { innings, over, bucket }
  app.post(
    '/api/matches/:id/predictions',
    requireAuth,
    validateBody(predictionSchema),
    asyncHandler(async (req, res) => {
      const prediction = await predictionsService.submitPrediction({
        matchId: req.params.id,
        userId: req.user.id,
        innings: req.body.innings,
        over: req.body.over,
        bucket: req.body.bucket,
      });
      res.status(201).json({ prediction });
    })
  );

  // 7. GET /api/matches/:id/leaderboard
  app.get(
    '/api/matches/:id/leaderboard',
    asyncHandler(async (req, res) => {
      const leaderboard = await predictionsService.getLeaderboard(req.params.id);
      res.status(200).json({ leaderboard });
    })
  );

  // 8. POST /api/matches/:id/chat -> { text } (422 if abusive, 429 if >5 msgs/10s)
  app.post(
    '/api/matches/:id/chat',
    requireAuth,
    validateBody(chatSchema),
    asyncHandler(async (req, res) => {
      const message = await chatService.postMessage({
        matchId: req.params.id,
        user: req.user,
        text: req.body.text,
      });
      res.status(201).json({ message });
    })
  );

  // 9. POST /api/matches/:id/ask -> { question } returns { answer }
  app.post(
    '/api/matches/:id/ask',
    optionalAuth,
    validateBody(askSchema),
    asyncHandler(async (req, res) => {
      const result = await askMatchService.ask({
        matchId: req.params.id,
        question: req.body.question,
      });
      res.status(200).json(result);
    })
  );

  // 10. POST /api/matches/:id/simulate -> admin ONLY
  app.post(
    '/api/matches/:id/simulate',
    requireAuth,
    requireRole('admin'),
    asyncHandler(async (req, res) => {
      const forcedDelivery = req.body && req.body.delivery ? req.body.delivery : null;
      const ball = await simulatorManager.step(req.params.id, forcedDelivery);
      res.status(200).json({ ball });
    })
  );

  // (11th route is native WebSocket /ws?matchId=<id>&since=<seq>, mounted in server.js)

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
