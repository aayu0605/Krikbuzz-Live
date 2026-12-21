import { z } from 'zod';
import { withTransaction } from '../../config/db.js';
import { AppError } from '../../utils/AppError.js';
import { BUCKETS } from '../scoring/scoring.engine.js';

export const predictionSchema = z.object({
  innings: z.coerce.number().int().min(1).max(2),
  over: z.coerce.number().int().min(1),
  bucket: z.enum(BUCKETS),
});

export function createPredictionsService(pool) {
  async function submitPrediction({ matchId, userId, innings, over, bucket }) {
    return withTransaction(pool, async (client) => {
      const mRes = await client.query(
        `SELECT id, total_overs, loop_count, status FROM matches WHERE id = $1 FOR UPDATE`,
        [matchId]
      );
      if (mRes.rowCount === 0) {
        throw new AppError(404, `Match '${matchId}' not found`, 'MATCH_NOT_FOUND');
      }
      const match = mRes.rows[0];
      if (over > Number(match.total_overs)) {
        throw new AppError(400, `Over must be between 1 and ${match.total_overs}`, 'INVALID_OVER');
      }

      // Resolve innings in the current loop cycle (or lock existing)
      const innRes = await client.query(
        `SELECT id, legal_balls, status FROM innings
         WHERE match_id = $1 AND loop_count = $2 AND innings_number = $3
         FOR UPDATE`,
        [matchId, match.loop_count, innings]
      );

      let inningsId;
      if (innRes.rowCount === 0) {
        // Innings 2 hasn't started yet — still locked/unavailable until innings exists
        if (innings === 1) {
          throw new AppError(409, 'Innings is not active', 'INNINGS_NOT_ACTIVE');
        }
        throw new AppError(409, 'Second innings has not started yet', 'INNINGS_NOT_STARTED');
      } else {
        const inn = innRes.rows[0];
        inningsId = inn.id;
        if (inn.status === 'COMPLETED') {
          throw new AppError(409, 'Predictions are locked: innings has ended', 'OVER_LOCKED');
        }

        // Over N starts when ball 1 of over N is bowled.
        // Any ball already recorded for over N (legal or illegal) locks over N immediately.
        const overStartLegalBalls = (over - 1) * 6;
        const alreadyStartedByBalls = Number(inn.legal_balls) > overStartLegalBalls;
        const ballExistsRes = await client.query(
          `SELECT 1 FROM ball_events WHERE innings_id = $1 AND over_number = $2 LIMIT 1`,
          [inningsId, over]
        );
        if (alreadyStartedByBalls || ballExistsRes.rowCount > 0) {
          throw new AppError(
            409,
            `Predictions are locked for innings ${innings}, over ${over}`,
            'OVER_LOCKED'
          );
        }
      }

      // Enforce one prediction per fan per over
      try {
        const insertRes = await client.query(
          `INSERT INTO predictions (match_id, innings_id, innings_number, over_number, user_id, predicted_bucket, status)
           VALUES ($1, $2, $3, $4, $5, $6, 'OPEN')
           RETURNING id, match_id AS "matchId", innings_number AS "innings", over_number AS "over",
                     predicted_bucket AS "bucket", status, points_awarded AS "points", created_at AS "createdAt"`,
          [matchId, inningsId, innings, over, userId, bucket]
        );
        return insertRes.rows[0];
      } catch (err) {
        if (err.code === '23505') {
          throw new AppError(
            409,
            `You already submitted a prediction for innings ${innings}, over ${over}`,
            'DUPLICATE_PREDICTION'
          );
        }
        throw err;
      }
    });
  }

  async function getLeaderboard(matchId) {
    const mRes = await pool.query(`SELECT 1 FROM matches WHERE id = $1`, [matchId]);
    if (mRes.rowCount === 0) {
      throw new AppError(404, `Match '${matchId}' not found`, 'MATCH_NOT_FOUND');
    }
    const res = await pool.query(
      `SELECT u.id AS "userId", u.name AS "name",
              COALESCE(SUM(p.points_awarded), 0)::int AS "points",
              COUNT(*) FILTER (WHERE p.is_correct)::int AS "exactHits",
              COUNT(*)::int AS "predictionsCount"
       FROM predictions p
       JOIN users u ON u.id = p.user_id
       WHERE p.match_id = $1
       GROUP BY u.id, u.name
       ORDER BY "points" DESC, "exactHits" DESC, u.name ASC`,
      [matchId]
    );
    return res.rows;
  }

  return { submitPrediction, getLeaderboard };
}
