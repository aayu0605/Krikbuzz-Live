import test from 'node:test';
import assert from 'node:assert/strict';
import { createSlidingWindowLimiter } from '../src/middleware/rateLimit.middleware.js';

test('allows requests within the configured limit', () => {
  const limiter = createSlidingWindowLimiter({
    maxRequests: 3,
    windowMs: 10000,
  });

  assert.equal(limiter.check('user-1', 1000).allowed, true);
  assert.equal(limiter.check('user-1', 2000).allowed, true);
  assert.equal(limiter.check('user-1', 3000).allowed, true);
});

test('blocks requests after reaching the limit', () => {
  const limiter = createSlidingWindowLimiter({
    maxRequests: 2,
    windowMs: 10000,
  });

  limiter.check('user-1', 1000);
  limiter.check('user-1', 2000);

  const result = limiter.check('user-1', 3000);

  assert.equal(result.allowed, false);
  assert.equal(result.retryAfterSeconds, 8);
});

test('allows requests again after the sliding window expires', () => {
  const limiter = createSlidingWindowLimiter({
    maxRequests: 1,
    windowMs: 10000,
  });

  assert.equal(limiter.check('user-1', 1000).allowed, true);
  assert.equal(limiter.check('user-1', 2000).allowed, false);

  const result = limiter.check('user-1', 11001);

  assert.equal(result.allowed, true);
});

test('keeps counters independent for different keys', () => {
  const limiter = createSlidingWindowLimiter({
    maxRequests: 1,
    windowMs: 10000,
  });

  assert.equal(limiter.check('user-1', 1000).allowed, true);
  assert.equal(limiter.check('user-1', 2000).allowed, false);

  assert.equal(limiter.check('user-2', 2000).allowed, true);
});

test('calculates Retry-After correctly for blocked requests', () => {
  const limiter = createSlidingWindowLimiter({
    maxRequests: 2,
    windowMs: 10000,
  });

  limiter.check('user-1', 1000);
  limiter.check('user-1', 4000);

  const result = limiter.check('user-1', 5000);

  assert.equal(result.allowed, false);
  assert.equal(result.retryAfterSeconds, 6);
});

test('reset clears all rate-limit counters', () => {
  const limiter = createSlidingWindowLimiter({
    maxRequests: 1,
    windowMs: 10000,
  });

  limiter.check('user-1', 1000);
  assert.equal(limiter.check('user-1', 2000).allowed, false);

  limiter.reset();

  assert.equal(limiter.check('user-1', 2000).allowed, true);
});