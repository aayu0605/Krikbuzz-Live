import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  applyDelivery,
  formatOvers,
  getBucketForRuns,
  scorePrediction,
} from '../src/modules/scoring/scoring.engine.js';
import { createRng, generateDelivery } from '../src/modules/simulator/probability.js';

describe('formatOvers', () => {
  it('formats integer legal balls without floating-point bugs', () => {
    assert.equal(formatOvers(0), '0.0');
    assert.equal(formatOvers(5), '0.5');
    assert.equal(formatOvers(6), '1.0');
    assert.equal(formatOvers(87), '14.3');
  });
});

describe('Prediction bucket scoring (exact 0-5, 6-10, 11+)', () => {
  it('maps over run totals to the exact required buckets', () => {
    assert.equal(getBucketForRuns(0), '0-5');
    assert.equal(getBucketForRuns(5), '0-5');
    assert.equal(getBucketForRuns(6), '6-10');
    assert.equal(getBucketForRuns(10), '6-10');
    assert.equal(getBucketForRuns(11), '11+');
    assert.equal(getBucketForRuns(24), '11+');
  });

  it('awards 10 points for exact bucket match', () => {
    assert.deepEqual(scorePrediction('0-5', 4), { actualBucket: '0-5', isCorrect: true, points: 10 });
    assert.deepEqual(scorePrediction('6-10', 8), { actualBucket: '6-10', isCorrect: true, points: 10 });
    assert.deepEqual(scorePrediction('11+', 15), { actualBucket: '11+', isCorrect: true, points: 10 });
  });

  it('awards 3 points for adjacent bucket', () => {
    assert.deepEqual(scorePrediction('0-5', 7), { actualBucket: '6-10', isCorrect: false, points: 3 });
    assert.deepEqual(scorePrediction('6-10', 3), { actualBucket: '0-5', isCorrect: false, points: 3 });
    assert.deepEqual(scorePrediction('6-10', 12), { actualBucket: '11+', isCorrect: false, points: 3 });
    assert.deepEqual(scorePrediction('11+', 9), { actualBucket: '6-10', isCorrect: false, points: 3 });
  });

  it('awards 0 points for non-adjacent buckets (0-5 vs 11+)', () => {
    assert.deepEqual(scorePrediction('0-5', 14), { actualBucket: '11+', isCorrect: false, points: 0 });
    assert.deepEqual(scorePrediction('11+', 2), { actualBucket: '0-5', isCorrect: false, points: 0 });
  });
});

describe('applyDelivery scoring engine', () => {
  const baseState = {
    totalRuns: 0,
    wickets: 0,
    legalBalls: 0,
    extrasTotal: 0,
    totalOvers: 2,
    targetRuns: null,
    isFreeHit: false,
  };

  it('marks wide as illegal, adds extra run, and flags first ball of over', () => {
    const res = applyDelivery(baseState, { extraType: 'WIDE', extrasRuns: 1 });
    assert.equal(res.isLegalBall, false);
    assert.equal(res.isFirstBallOfOver, true);
    assert.equal(res.overNumber, 1);
    assert.equal(res.nextState.legalBalls, 0);
    assert.equal(res.nextState.totalRuns, 1);
  });

  it('sets free hit on no-ball and ignores non-run-out wicket on free hit', () => {
    const nb = applyDelivery(baseState, { extraType: 'NO_BALL', extrasRuns: 1 });
    assert.equal(nb.nextState.isFreeHit, true);

    const caughtOnFreeHit = applyDelivery(
      { ...baseState, ...nb.nextState },
      { isWicket: true, wicketType: 'CAUGHT' }
    );
    assert.equal(caughtOnFreeHit.isWicket, false);
    assert.equal(caughtOnFreeHit.nextState.isFreeHit, false);

    const runOutOnFreeHit = applyDelivery(
      { ...baseState, ...nb.nextState },
      { isWicket: true, wicketType: 'RUN_OUT' }
    );
    assert.equal(runOutOnFreeHit.isWicket, true);
  });

  it('completes over on 6th legal ball and detects target chase', () => {
    const overEnd = applyDelivery(
      { ...baseState, legalBalls: 5, totalRuns: 8 },
      { runsOffBat: 2 }
    );
    assert.equal(overEnd.overCompleted, true);
    assert.equal(overEnd.nextState.legalBalls, 6);
    assert.equal(overEnd.shouldSwapStrike, true);

    const chase = applyDelivery(
      { ...baseState, targetRuns: 10, totalRuns: 7 },
      { runsOffBat: 4 }
    );
    assert.equal(chase.chasedTarget, true);
    assert.equal(chase.inningsCompleted, true);
  });

  it('produces deterministic deliveries with a seeded PRNG', () => {
    const rng1 = createRng(42);
    const rng2 = createRng(42);
    const seq1 = Array.from({ length: 10 }, () => generateDelivery(rng1));
    const seq2 = Array.from({ length: 10 }, () => generateDelivery(rng2));
    assert.deepEqual(seq1, seq2);
  });
});
