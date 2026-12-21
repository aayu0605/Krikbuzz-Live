/**
 * Optional seeded PRNG (Mulberry32) for deterministic testing and reproducible demos.
 */
export function createRng(seed) {
  if (seed === undefined || seed === null) {
    return () => Math.random();
  }
  let a = Number(seed) >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const WICKET_TYPES = ['BOWLED', 'CAUGHT', 'LBW', 'RUN_OUT', 'STUMPED'];

export function generateDelivery(rng = Math.random) {
  const roll = rng();
  if (roll < 0.30) return { runsOffBat: 0, extrasRuns: 0, extraType: 'NONE', isWicket: false };
  if (roll < 0.60) return { runsOffBat: 1, extrasRuns: 0, extraType: 'NONE', isWicket: false };
  if (roll < 0.72) return { runsOffBat: 2, extrasRuns: 0, extraType: 'NONE', isWicket: false };
  if (roll < 0.74) return { runsOffBat: 3, extrasRuns: 0, extraType: 'NONE', isWicket: false };
  if (roll < 0.85) return { runsOffBat: 4, extrasRuns: 0, extraType: 'NONE', isWicket: false };
  if (roll < 0.91) return { runsOffBat: 6, extrasRuns: 0, extraType: 'NONE', isWicket: false };
  if (roll < 0.95) {
    const wt = WICKET_TYPES[Math.floor(rng() * WICKET_TYPES.length)];
    return { runsOffBat: 0, extrasRuns: 0, extraType: 'NONE', isWicket: true, wicketType: wt };
  }
  if (roll < 0.98) return { runsOffBat: 0, extrasRuns: 1, extraType: 'WIDE', isWicket: false };
  return { runsOffBat: 0, extrasRuns: 1, extraType: 'NO_BALL', isWicket: false };
}
