/**
 * Sliding-window rate limiter (default: 5 messages per 10 seconds per user+match).
 * In horizontally scaled deployments, swap this Map for Redis INCR/ZSET.
 */
export function createSlidingWindowLimiter({ maxRequests = 5, windowMs = 10000 } = {}) {
  const buckets = new Map();

  function check(key, now = Date.now()) {
    const cutoff = now - windowMs;
    const timestamps = (buckets.get(key) || []).filter((ts) => ts > cutoff);

    if (timestamps.length >= maxRequests) {
      buckets.set(key, timestamps);
      const retryAfterMs = Math.max(100, windowMs - (now - timestamps[0]));
      return { allowed: false, retryAfterSeconds: Math.ceil(retryAfterMs / 1000) };
    }

    timestamps.push(now);
    buckets.set(key, timestamps);
    return { allowed: true, remaining: maxRequests - timestamps.length };
  }

  function reset() {
    buckets.clear();
  }

  return { check, reset };
}
