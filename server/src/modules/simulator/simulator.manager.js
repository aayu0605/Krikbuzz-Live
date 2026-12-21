/**
 * Simulator Manager with deadline-compensated scheduling & per-match mutex.
 *
 * Guarantees >= 1 persisted ball every 3s under normal DB health:
 *   - Uses TARGET_INTERVAL_MS = 2000ms (1000ms headroom below 3000ms SLA)
 *   - Computes delay = Math.max(0, TARGET_INTERVAL_MS - elapsed) so DB latency does not drift cadence
 *   - Serializes auto ticks and manual POST /api/matches/:id/simulate with a per-match mutex
 *   - Retries transient DB errors with bounded short delay (200ms -> 500ms) and NEVER emits unpersisted balls
 */
export function createSimulatorManager({
  recordNextBall,
  targetIntervalMs = 2000,
  minRetryMs = 200,
  maxRetryMs = 500,
  logger = console,
}) {
  const timers = new Map();
  const running = new Set();
  const locks = new Map();
  const metrics = new Map();

  function getMetrics(matchId) {
    if (!metrics.has(matchId)) {
      metrics.set(matchId, { lastCommittedAt: null, consecutiveErrors: 0, totalBalls: 0 });
    }
    return metrics.get(matchId);
  }

  async function withMutex(matchId, fn) {
    const prev = locks.get(matchId) || Promise.resolve();
    let release;
    const next = new Promise((resolve) => {
      release = resolve;
    });
    locks.set(matchId, prev.then(() => next));
    await prev;
    try {
      return await fn();
    } finally {
      release();
      if (locks.get(matchId) === next) {
        locks.delete(matchId);
      }
    }
  }

  async function step(matchId, forcedDelivery = null) {
    return withMutex(matchId, async () => {
      const ball = await recordNextBall(matchId, forcedDelivery);
      const m = getMetrics(matchId);
      m.lastCommittedAt = Date.now();
      m.consecutiveErrors = 0;
      m.totalBalls += 1;
      return ball;
    });
  }

  function scheduleNext(matchId, delayMs) {
    if (!running.has(matchId)) return;
    const timer = setTimeout(() => runTick(matchId), delayMs);
    if (typeof timer.unref === 'function') {
      timer.unref();
    }
    timers.set(matchId, timer);
  }

  async function runTick(matchId) {
    if (!running.has(matchId)) return;
    const tickStart = Date.now();
    try {
      await step(matchId);
      const elapsed = Date.now() - tickStart;
      const delay = Math.max(0, targetIntervalMs - elapsed);
      scheduleNext(matchId, delay);
    } catch (err) {
      const m = getMetrics(matchId);
      m.consecutiveErrors += 1;
      const retryDelay = Math.min(maxRetryMs, minRetryMs * m.consecutiveErrors);
      logger.error(
        `[Simulator] Tick failed for '${matchId}' (attempt ${m.consecutiveErrors}, retry in ${retryDelay}ms):`,
        err.message
      );
      scheduleNext(matchId, retryDelay);
    }
  }

  function start(matchId) {
    if (running.has(matchId)) return;
    running.add(matchId);
    logger.log(`[Simulator] Started '${matchId}' (target interval: ${targetIntervalMs}ms)`);
    scheduleNext(matchId, 0);
  }

  function stop(matchId) {
    running.delete(matchId);
    const timer = timers.get(matchId);
    if (timer) {
      clearTimeout(timer);
      timers.delete(matchId);
    }
  }

  function stopAll() {
    for (const matchId of [...running]) {
      stop(matchId);
    }
  }

  return { start, stop, stopAll, step, getMetrics, isRunning: (id) => running.has(id) };
}
