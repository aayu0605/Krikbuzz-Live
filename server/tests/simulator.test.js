import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createSimulatorManager } from '../src/modules/simulator/simulator.manager.js';

describe('Simulator Manager cadence, mutex, and error recovery', () => {
  it('compensates for DB latency and guarantees >= 1 ball every 3s', async () => {
    const timestamps = [];
    let seq = 0;

    const sim = createSimulatorManager({
      targetIntervalMs: 120,
      recordNextBall: async () => {
        await new Promise((r) => setTimeout(r, 45));
        seq += 1;
        timestamps.push(Date.now());
        return { type: 'ball', seq };
      },
      logger: { log: () => {}, error: () => {} },
    });

    sim.start('demo');
    await new Promise((r) => setTimeout(r, 340));
    sim.stop('demo');

    assert.ok(seq >= 2, `expected >= 2 balls, got ${seq}`);
    const gap = timestamps[1] - timestamps[0];
    assert.ok(gap < 165, `expected compensated gap < 165ms, got ${gap}ms`);
  });

  it('retries transient DB failures without throwing or emitting unpersisted balls', async () => {
    let attempts = 0;
    const committed = [];

    const sim = createSimulatorManager({
      targetIntervalMs: 200,
      minRetryMs: 30,
      maxRetryMs: 60,
      recordNextBall: async () => {
        attempts += 1;
        if (attempts <= 2) {
          throw new Error('transient DB timeout');
        }
        const ball = { type: 'ball', seq: committed.length + 1 };
        committed.push(ball);
        return ball;
      },
      logger: { log: () => {}, error: () => {} },
    });

    sim.start('demo');
    await new Promise((r) => setTimeout(r, 220));
    sim.stop('demo');

    assert.ok(attempts >= 3);
    assert.ok(committed.length >= 1);
    assert.equal(sim.getMetrics('demo').consecutiveErrors, 0);
  });

  it('serializes concurrent manual steps with a per-match mutex', async () => {
    let active = 0;
    let maxActive = 0;
    let seq = 0;

    const sim = createSimulatorManager({
      recordNextBall: async () => {
        active += 1;
        maxActive = Math.max(maxActive, active);
        await new Promise((r) => setTimeout(r, 25));
        seq += 1;
        active -= 1;
        return { type: 'ball', seq };
      },
      logger: { log: () => {}, error: () => {} },
    });

    const results = await Promise.all([sim.step('demo'), sim.step('demo'), sim.step('demo')]);
    assert.equal(maxActive, 1);
    assert.deepEqual(results.map((r) => r.seq), [1, 2, 3]);
  });
});
