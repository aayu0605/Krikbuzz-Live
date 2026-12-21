import { withTransaction } from '../../config/db.js';
import { AppError } from '../../utils/AppError.js';
import { applyDelivery, formatOvers, scorePrediction } from './scoring.engine.js';
import { generateDelivery } from '../simulator/probability.js';

export function formatBallMessage(row) {
  return {
    type: 'ball',
    id: row.id,
    matchId: row.match_id,
    seq: Number(row.seq),
    innings: Number(row.innings_number),
    over: Number(row.over_number),
    ball: Number(row.ball_in_over),
    isLegalBall: Boolean(row.is_legal_ball),
    striker: row.striker_name,
    bowler: row.bowler_name,
    runs: Number(row.runs_off_bat),
    extras: Number(row.extras_runs),
    extraType: row.extra_type,
    isWicket: Boolean(row.is_wicket),
    wicketType: row.wicket_type || null,
    dismissedPlayer: row.dismissed_player_name || null,
    score: {
      runs: Number(row.score_after_runs),
      wickets: Number(row.score_after_wickets),
      legalBalls: Number(row.legal_balls_after),
      overs: formatOvers(row.legal_balls_after),
    },
    commentary: row.commentary_text || null,
    commentarySource: row.commentary_source || 'PENDING',
    timestamp: row.created_at instanceof Date ? row.created_at.toISOString() : row.created_at,
  };
}

export function createScoringService({
  pool,
  broadcaster,
  commentaryQueue,
  dbTimeoutMs = 1500,
  rng = Math.random,
}) {
  async function getPlayersForTeam(client, teamId) {
    const res = await client.query(
      `SELECT id, name, role, batting_order FROM players WHERE team_id = $1 ORDER BY batting_order ASC`,
      [teamId]
    );
    return res.rows;
  }

  async function ensureBattingStat(client, inningsId, player) {
    await client.query(
      `INSERT INTO batting_stats (innings_id, player_id, player_name, batting_order)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (innings_id, player_id) DO NOTHING`,
      [inningsId, player.id, player.name, player.batting_order]
    );
  }

  async function ensureBowlingStat(client, inningsId, player) {
    await client.query(
      `INSERT INTO bowling_stats (innings_id, player_id, player_name)
       VALUES ($1, $2, $3)
       ON CONFLICT (innings_id, player_id) DO NOTHING`,
      [inningsId, player.id, player.name]
    );
  }

  async function startNewInnings(client, match, { loopCount, inningsNumber, battingTeamId, bowlingTeamId, targetRuns = null }) {
    const battingPlayers = await getPlayersForTeam(client, battingTeamId);
    const bowlingPlayers = await getPlayersForTeam(client, bowlingTeamId);
    const bowlers = bowlingPlayers.filter((p) => p.role === 'BOWL' || p.role === 'ALL_ROUNDER');
    const openingBowler = bowlers[0] || bowlingPlayers[bowlingPlayers.length - 1];
    const striker = battingPlayers[0];
    const nonStriker = battingPlayers[1];

    const innRes = await client.query(
      `INSERT INTO innings (match_id, loop_count, innings_number, batting_team_id, bowling_team_id, target_runs, current_striker_id, current_non_striker_id, current_bowler_id, next_batter_index, status)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 2, 'LIVE')
       RETURNING *`,
      [match.id, loopCount, inningsNumber, battingTeamId, bowlingTeamId, targetRuns, striker.id, nonStriker.id, openingBowler.id]
    );
    const inn = innRes.rows[0];
    await ensureBattingStat(client, inn.id, striker);
    await ensureBattingStat(client, inn.id, nonStriker);
    await ensureBowlingStat(client, inn.id, openingBowler);
    await client.query(
      `UPDATE matches
       SET current_innings_id = $1, current_innings_number = $2, loop_count = $3, status = 'LIVE', updated_at = NOW()
       WHERE id = $4`,
      [inn.id, inningsNumber, loopCount, match.id]
    );
    return inn;
  }

  async function recordNextBall(matchId, forcedDelivery = null) {
    const outcome = await withTransaction(
      pool,
      async (client) => {
        // Lock parent match row to guarantee strict monotonic seq & race-free transitions
        const matchRes = await client.query(`SELECT * FROM matches WHERE id = $1 FOR UPDATE`, [matchId]);
        if (matchRes.rowCount === 0) {
          throw new AppError(404, `Match '${matchId}' not found`, 'MATCH_NOT_FOUND');
        }
        const match = matchRes.rows[0];

        if (match.status === 'COMPLETED') {
          if (!match.is_looping) {
            throw new AppError(409, 'Match is already completed', 'MATCH_COMPLETED');
          }
          // Loop demo seamlessly with strictly increasing seq & fresh innings_id
          await startNewInnings(client, match, {
            loopCount: Number(match.loop_count) + 1,
            inningsNumber: 1,
            battingTeamId: match.team_a_id,
            bowlingTeamId: match.team_b_id,
            targetRuns: null,
          });
          match.current_innings_id = (
            await client.query(`SELECT current_innings_id FROM matches WHERE id = $1`, [matchId])
          ).rows[0].current_innings_id;
          match.current_innings_number = 1;
          match.loop_count = Number(match.loop_count) + 1;
          match.status = 'LIVE';
          match.result_summary = null;
        }

        const innRes = await client.query(`SELECT * FROM innings WHERE id = $1 FOR UPDATE`, [
          match.current_innings_id,
        ]);
        const inn = innRes.rows[0];

        const battingPlayers = await getPlayersForTeam(client, inn.batting_team_id);
        const bowlingPlayers = await getPlayersForTeam(client, inn.bowling_team_id);
        const striker = battingPlayers.find((p) => p.id === inn.current_striker_id) || battingPlayers[0];
        const nonStriker = battingPlayers.find((p) => p.id === inn.current_non_striker_id) || battingPlayers[1];
        const bowler = bowlingPlayers.find((p) => p.id === inn.current_bowler_id) || bowlingPlayers[bowlingPlayers.length - 1];

        const delivery = forcedDelivery || generateDelivery(rng);
        const calc = applyDelivery(
          {
            totalRuns: Number(inn.total_runs),
            wickets: Number(inn.wickets),
            legalBalls: Number(inn.legal_balls),
            extrasTotal: Number(inn.extras_total),
            totalOvers: Number(match.total_overs),
            targetRuns: inn.target_runs === null ? null : Number(inn.target_runs),
            isFreeHit: Boolean(inn.is_free_hit),
          },
          delivery
        );

        // Lock OPEN predictions atomically as soon as the over starts
        if (calc.isFirstBallOfOver) {
          await client.query(
            `UPDATE predictions
             SET status = 'LOCKED', locked_at = NOW()
             WHERE match_id = $1 AND innings_id = $2 AND over_number = $3 AND status = 'OPEN'`,
            [matchId, inn.id, calc.overNumber]
          );
        }

        const nextSeq = Number(match.last_seq) + 1;
        const dismissedPlayerName = calc.isWicket ? striker.name : null;

        const ballRes = await client.query(
          `INSERT INTO ball_events (
             match_id, innings_id, innings_number, seq, over_number, ball_in_over,
             is_legal_ball, striker_id, striker_name, non_striker_id, bowler_id, bowler_name,
             runs_off_bat, extras_runs, extra_type, is_wicket, wicket_type, dismissed_player_name,
             score_after_runs, score_after_wickets, legal_balls_after, commentary_source
           ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,'PENDING')
           RETURNING *`,
          [
            matchId,
            inn.id,
            inn.innings_number,
            nextSeq,
            calc.overNumber,
            calc.ballInOver,
            calc.isLegalBall,
            striker.id,
            striker.name,
            nonStriker.id,
            bowler.id,
            bowler.name,
            calc.runsOffBat,
            calc.extrasRuns,
            calc.extraType,
            calc.isWicket,
            calc.wicketType,
            dismissedPlayerName,
            calc.nextState.totalRuns,
            calc.nextState.wickets,
            calc.nextState.legalBalls,
          ]
        );
        const ballRow = ballRes.rows[0];

        // Update batting & bowling stats
        await ensureBattingStat(client, inn.id, striker);
        await ensureBowlingStat(client, inn.id, bowler);

        const batterFaced = calc.extraType === 'WIDE' ? 0 : 1;
        await client.query(
          `UPDATE batting_stats
           SET runs = runs + $1,
               balls_faced = balls_faced + $2,
               fours = fours + $3,
               sixes = sixes + $4,
               is_out = CASE WHEN $5 THEN TRUE ELSE is_out END,
               dismissal_text = CASE WHEN $5 THEN $6 ELSE dismissal_text END
           WHERE innings_id = $7 AND player_id = $8`,
          [
            calc.runsOffBat,
            batterFaced,
            calc.runsOffBat === 4 ? 1 : 0,
            calc.runsOffBat === 6 ? 1 : 0,
            calc.isWicket,
            calc.isWicket ? `${calc.wicketType} b ${bowler.name}` : null,
            inn.id,
            striker.id,
          ]
        );

        const bowlerConceded =
          calc.extraType === 'BYE' || calc.extraType === 'LEG_BYE'
            ? 0
            : calc.runsOffBat + calc.extrasRuns;
        const bowlerWicket = calc.isWicket && calc.wicketType !== 'RUN_OUT' ? 1 : 0;
        await client.query(
          `UPDATE bowling_stats
           SET legal_balls = legal_balls + $1,
               runs_conceded = runs_conceded + $2,
               wickets = wickets + $3,
               wides = wides + $4,
               no_balls = no_balls + $5
           WHERE innings_id = $6 AND player_id = $7`,
          [
            calc.isLegalBall ? 1 : 0,
            bowlerConceded,
            bowlerWicket,
            calc.extraType === 'WIDE' ? 1 : 0,
            calc.extraType === 'NO_BALL' ? 1 : 0,
            inn.id,
            bowler.id,
          ]
        );

        // Next striker / non-striker / bowler
        let nextStriker = striker;
        let nextNonStriker = nonStriker;
        let nextBatterIndex = Number(inn.next_batter_index);
        if (calc.isWicket && nextBatterIndex < battingPlayers.length) {
          nextStriker = battingPlayers[nextBatterIndex];
          nextBatterIndex += 1;
          await ensureBattingStat(client, inn.id, nextStriker);
        }
        if (calc.shouldSwapStrike) {
          [nextStriker, nextNonStriker] = [nextNonStriker, nextStriker];
        }

        let nextBowler = bowler;
        if (calc.overCompleted) {
          const bowlers = bowlingPlayers.filter((p) => p.role === 'BOWL' || p.role === 'ALL_ROUNDER');
          const candidates = bowlers.length > 1 ? bowlers : bowlingPlayers;
          const idx = candidates.findIndex((p) => p.id === bowler.id);
          nextBowler = candidates[(idx + 1) % candidates.length];
          await ensureBowlingStat(client, inn.id, nextBowler);
        }

        await client.query(
          `UPDATE innings
           SET total_runs = $1,
               wickets = $2,
               legal_balls = $3,
               extras_total = $4,
               is_free_hit = $5,
               current_striker_id = $6,
               current_non_striker_id = $7,
               current_bowler_id = $8,
               next_batter_index = $9,
               status = $10
           WHERE id = $11`,
          [
            calc.nextState.totalRuns,
            calc.nextState.wickets,
            calc.nextState.legalBalls,
            calc.nextState.extrasTotal,
            calc.nextState.isFreeHit,
            nextStriker.id,
            nextNonStriker.id,
            nextBowler.id,
            nextBatterIndex,
            calc.inningsCompleted ? 'COMPLETED' : 'LIVE',
            inn.id,
          ]
        );

        // Score predictions when over completes (or innings completes mid-over)
        let scoredLeaderboard = null;
        if (calc.overCompleted || calc.inningsCompleted) {
          const overSumRes = await client.query(
            `SELECT COALESCE(SUM(runs_off_bat + extras_runs), 0)::int AS actual_runs
             FROM ball_events
             WHERE innings_id = $1 AND over_number = $2`,
            [inn.id, calc.overNumber]
          );
          const actualRuns = overSumRes.rows[0].actual_runs;
          const predsRes = await client.query(
            `SELECT id, predicted_bucket FROM predictions
             WHERE match_id = $1 AND innings_id = $2 AND over_number = $3 AND status IN ('OPEN', 'LOCKED')`,
            [matchId, inn.id, calc.overNumber]
          );
          for (const pred of predsRes.rows) {
            const scored = scorePrediction(pred.predicted_bucket, actualRuns);
            await client.query(
              `UPDATE predictions
               SET status = 'SCORED',
                   actual_runs = $1,
                   actual_bucket = $2,
                   is_correct = $3,
                   points_awarded = $4,
                   scored_at = NOW()
               WHERE id = $5`,
              [actualRuns, scored.actualBucket, scored.isCorrect, scored.points, pred.id]
            );
          }
          if (predsRes.rowCount > 0) {
            const lbRes = await client.query(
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
            scoredLeaderboard = lbRes.rows;
          }
        }

        // Advance innings / complete / loop
        let statusUpdate = null;
        if (calc.inningsCompleted) {
          if (Number(inn.innings_number) === 1) {
            const target = calc.nextState.totalRuns + 1;
            await startNewInnings(client, match, {
              loopCount: Number(match.loop_count),
              inningsNumber: 2,
              battingTeamId: inn.bowling_team_id,
              bowlingTeamId: inn.batting_team_id,
              targetRuns: target,
            });
            statusUpdate = { status: 'LIVE', innings: 2, target, loopCount: Number(match.loop_count) };
          } else {
            const target = Number(inn.target_runs || 0);
            let resultSummary = 'Match tied';
            let winnerTeamId = null;
            if (calc.nextState.totalRuns >= target) {
              winnerTeamId = inn.batting_team_id;
              resultSummary = `Chasing team won by ${10 - calc.nextState.wickets} wickets`;
            } else if (calc.nextState.totalRuns < target - 1) {
              winnerTeamId = inn.bowling_team_id;
              resultSummary = `Defending team won by ${target - 1 - calc.nextState.totalRuns} runs`;
            }
            await client.query(
              `UPDATE matches
               SET last_seq = $1, status = 'COMPLETED', winner_team_id = $2, result_summary = $3, updated_at = NOW()
               WHERE id = $4`,
              [nextSeq, winnerTeamId, resultSummary, matchId]
            );
            statusUpdate = { status: 'COMPLETED', resultSummary, loopCount: Number(match.loop_count) };
          }
        }

        if (!calc.inningsCompleted || Number(inn.innings_number) === 1) {
          await client.query(
            `UPDATE matches SET last_seq = $1, updated_at = NOW() WHERE id = $2`,
            [nextSeq, matchId]
          );
        }

        return { ballRow, scoredLeaderboard, statusUpdate };
      },
      { statementTimeoutMs: dbTimeoutMs }
    );

    const ballMessage = formatBallMessage(outcome.ballRow);

    // Broadcast IMMEDIATELY after DB commit — never wait for AI commentary
    if (broadcaster) {
      broadcaster.broadcastBall(matchId, ballMessage);
      if (outcome.scoredLeaderboard) {
        broadcaster.broadcast(matchId, {
          type: 'leaderboard',
          matchId,
          leaderboard: outcome.scoredLeaderboard,
        });
      }
      if (outcome.statusUpdate) {
        broadcaster.broadcast(matchId, {
          type: 'match_status',
          matchId,
          ...outcome.statusUpdate,
        });
      }
    }

    // Enqueue async 1-line commentary using ONLY relevant ball data
    if (commentaryQueue) {
      commentaryQueue.enqueue({
        matchId,
        ballEventId: outcome.ballRow.id,
        inningsId: outcome.ballRow.innings_id,
        seq: ballMessage.seq,
        ballData: {
          over: ballMessage.over,
          ball: ballMessage.ball,
          striker: ballMessage.striker,
          bowler: ballMessage.bowler,
          runs: ballMessage.runs,
          extras: ballMessage.extras,
          extraType: ballMessage.extraType,
          isWicket: ballMessage.isWicket,
          wicketType: ballMessage.wicketType,
          scoreRuns: ballMessage.score.runs,
          scoreWickets: ballMessage.score.wickets,
          overs: ballMessage.score.overs,
        },
      });
    }

    return ballMessage;
  }

  return { recordNextBall };
}
