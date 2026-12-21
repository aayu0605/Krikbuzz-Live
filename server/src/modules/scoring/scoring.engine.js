export const BUCKETS = ['0-5', '6-10', '11+'];

export function formatOvers(legalBalls) {
  const safe = Math.max(0, Number(legalBalls) || 0);
  return `${Math.floor(safe / 6)}.${safe % 6}`;
}

export function getBucketForRuns(runs) {
  if (runs <= 5) return '0-5';
  if (runs <= 10) return '6-10';
  return '11+';
}

/**
 * Exact contract scoring:
 * - 10 points for exact bucket match
 * - 3 points for adjacent/next bucket (0-5 <-> 6-10, 6-10 <-> 11+)
 * - 0 points otherwise (0-5 <-> 11+)
 */
export function scorePrediction(predictedBucket, actualRuns) {
  const actualBucket = getBucketForRuns(actualRuns);
  const pIdx = BUCKETS.indexOf(predictedBucket);
  const aIdx = BUCKETS.indexOf(actualBucket);

  if (pIdx === -1 || aIdx === -1) {
    throw new Error(`Invalid prediction bucket: ${predictedBucket}`);
  }

  const distance = Math.abs(pIdx - aIdx);
  if (distance === 0) {
    return { actualBucket, isCorrect: true, points: 10 };
  }
  if (distance === 1) {
    return { actualBucket, isCorrect: false, points: 3 };
  }
  return { actualBucket, isCorrect: false, points: 0 };
}

/**
 * Pure cricket scoring engine — zero DB/IO side effects.
 * Calculates the next innings state for a single delivery.
 */
export function applyDelivery(state, delivery) {
  const {
    totalRuns,
    wickets,
    legalBalls,
    extrasTotal,
    totalOvers,
    targetRuns = null,
    isFreeHit = false,
  } = state;

  const extraType = delivery.extraType || 'NONE';
  const runsOffBat = Number(delivery.runsOffBat || 0);
  const extrasRuns = Number(delivery.extrasRuns || 0);
  const isLegalBall = extraType !== 'WIDE' && extraType !== 'NO_BALL';

  // Free hit blocks bowled/caught/lbw/stumped (only run-out stands)
  const rawWicket = Boolean(delivery.isWicket);
  const isWicket =
    rawWicket && (!isFreeHit || delivery.wicketType === 'RUN_OUT');

  const overNumber = Math.floor(legalBalls / 6) + 1;
  const ballInOver = isLegalBall ? (legalBalls % 6) + 1 : legalBalls % 6;
  const isFirstBallOfOver = legalBalls % 6 === 0;

  const totalBallRuns = runsOffBat + extrasRuns;
  const nextTotalRuns = totalRuns + totalBallRuns;
  const nextExtrasTotal = extrasTotal + extrasRuns;
  const nextWickets = isWicket ? wickets + 1 : wickets;
  const nextLegalBalls = isLegalBall ? legalBalls + 1 : legalBalls;
  const overCompleted = isLegalBall && nextLegalBalls > 0 && nextLegalBalls % 6 === 0;

  // Next delivery is a free hit if this was a no-ball (or remains free hit on wide during free hit)
  const nextIsFreeHit =
    extraType === 'NO_BALL' ? true : extraType === 'WIDE' ? isFreeHit : false;

  // Strike rotation
  const runsForStrike =
    extraType === 'WIDE' ? Math.max(0, extrasRuns - 1) : runsOffBat + (extraType === 'BYE' || extraType === 'LEG_BYE' ? extrasRuns : 0);
  let shouldSwapStrike = runsForStrike % 2 === 1;
  if (overCompleted) {
    shouldSwapStrike = !shouldSwapStrike;
  }

  // End-of-innings checks
  const maxLegalBalls = totalOvers * 6;
  const chasedTarget = targetRuns !== null && nextTotalRuns >= targetRuns;
  const allOut = nextWickets >= 10;
  const oversFinished = nextLegalBalls >= maxLegalBalls;
  const inningsCompleted = chasedTarget || allOut || oversFinished;

  return {
    overNumber,
    ballInOver,
    isLegalBall,
    isFirstBallOfOver,
    overCompleted,
    runsOffBat,
    extrasRuns,
    extraType,
    totalBallRuns,
    isWicket,
    wicketType: isWicket ? delivery.wicketType || 'CAUGHT' : null,
    shouldSwapStrike,
    inningsCompleted,
    chasedTarget,
    allOut,
    oversFinished,
    nextState: {
      totalRuns: nextTotalRuns,
      wickets: nextWickets,
      legalBalls: nextLegalBalls,
      extrasTotal: nextExtrasTotal,
      isFreeHit: nextIsFreeHit,
    },
  };
}
