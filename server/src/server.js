import http from 'node:http';
import { env } from './config/env.js';
import { getPool, closePool } from './config/db.js';
import { runMigrations } from './db/migrate.js';
import { seedDatabase } from './db/seed.js';
import { createApp } from './app.js';
import { createWsHub } from './ws/hub.js';
import { attachNativeWebSocket } from './ws/index.js';
import { createSlidingWindowLimiter } from './middleware/rateLimit.middleware.js';
import { createAuthService } from './modules/auth/auth.service.js';
import { createMatchesService } from './modules/matches/matches.service.js';
import { createPredictionsService } from './modules/predictions/predictions.service.js';
import { createChatService } from './modules/chat/chat.service.js';
import { createCommentaryQueue } from './modules/ai/commentary.queue.js';
import { createAskMatchService } from './modules/ai/askMatch.service.js';
import { createScoringService } from './modules/scoring/scoring.service.js';
import { createSimulatorManager } from './modules/simulator/simulator.manager.js';
import { createPasswordResetMailer } from './modules/auth/mailer.js';

async function bootstrap() {
  const pool = getPool();
  await runMigrations(pool);
  await seedDatabase(pool);

  const hub = createWsHub();
  const chatRateLimiter = createSlidingWindowLimiter({
    maxRequests: env.CHAT_RATE_LIMIT_MAX,
    windowMs: env.CHAT_RATE_LIMIT_WINDOW_MS,
  });
    const passwordResetRateLimiter = createSlidingWindowLimiter({
    maxRequests: 3,
    windowMs: 15 * 60 * 1000,
  });
  const passwordResetMailer =
    env.SMTP_USER && env.SMTP_APP_PASSWORD
      ? createPasswordResetMailer({
          smtpUser: env.SMTP_USER,
          smtpAppPassword: env.SMTP_APP_PASSWORD,
          appBaseUrl: env.APP_BASE_URL,
        })
      : null;

  const authService = createAuthService(pool, {
  mailer: passwordResetMailer,
});
  const matchesService = createMatchesService(pool);
  const predictionsService = createPredictionsService(pool);
  const chatService = createChatService({ pool, broadcaster: hub, rateLimiter: chatRateLimiter });
  const commentaryQueue = createCommentaryQueue({ pool, broadcaster: hub });
  const askMatchService = createAskMatchService({
    getMatchStatsSnapshot: matchesService.getMatchStatsSnapshot,
  });
  const scoringService = createScoringService({
    pool,
    broadcaster: hub,
    commentaryQueue,
    dbTimeoutMs: env.DEMO_SIM_DB_TIMEOUT_MS,
  });
  const simulatorManager = createSimulatorManager({
    recordNextBall: scoringService.recordNextBall,
    targetIntervalMs: env.DEMO_SIM_INTERVAL_MS,
  });

  const app = createApp({
    authService,
    matchesService,
    predictionsService,
    chatService,
    askMatchService,
    simulatorManager,
    passwordResetRateLimiter,
  });

  const server = http.createServer(app);
  const wss = attachNativeWebSocket({
    server,
    hub,
    getBallsSince: matchesService.getBallsSince,
    matchExists: matchesService.matchExists,
  });

  server.listen(env.PORT, '0.0.0.0', () => {
    console.log(`[Server] Krikbuzz Live listening on http://localhost:${env.PORT}`);
    console.log(`[Server] Native WebSocket ready at ws://localhost:${env.PORT}/ws?matchId=demo&since=0`);

    if (env.DEMO_SIM_AUTO_START) {
      simulatorManager.start('demo');
    }
  });

  const shutdown = async (signal) => {
    console.log(`[Server] Received ${signal}, shutting down gracefully...`);
    simulatorManager.stopAll();
    wss.close();
    server.close(async () => {
      await closePool();
      process.exit(0);
    });
    setTimeout(() => process.exit(1), 5000).unref();
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

bootstrap().catch((err) => {
  console.error('[Server] Fatal startup error:', err);
  process.exit(1);
});
