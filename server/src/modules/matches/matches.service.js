import { formatOvers } from '../scoring/scoring.engine.js';
import { formatBallMessage } from '../scoring/scoring.service.js';
import { AppError } from '../../utils/AppError.js';

export function createMatchesService(pool) {
  async function listMatches() {
    const res = await pool.query(
      `SELECT m.id, m.title, m.total_overs AS "totalOvers", m.status,
              m.current_innings_number AS "currentInningsNumber",
              m.last_seq AS "lastSeq", m.result_summary AS "resultSummary",
              m.is_looping AS "isLooping", m.loop_count AS "loopCount",
              ta.name AS "teamA", ta.short_code AS "teamACode",
              tb.name AS "teamB", tb.short_code AS "teamBCode",
              i.total_runs AS "runs", i.wickets, i.legal_balls AS "legalBalls",
              i.target_runs AS "targetRuns"
       FROM matches m
       JOIN teams ta ON ta.id = m.team_a_id
       JOIN teams tb ON tb.id = m.team_b_id
       LEFT JOIN innings i ON i.id = m.current_innings_id
       ORDER BY (m.id = 'demo') DESC, m.created_at DESC`
    );

    return res.rows.map((r) => ({
      id: r.id,
      title: r.title,
      teamA: r.teamA,
      teamACode: r.teamACode,
      teamB: r.teamB,
      teamBCode: r.teamBCode,
      totalOvers: Number(r.totalOvers),
      status: r.status,
      currentInningsNumber: Number(r.currentInningsNumber),
      lastSeq: Number(r.lastSeq),
      resultSummary: r.resultSummary || null,
      isLooping: Boolean(r.isLooping),
      loopCount: Number(r.loopCount),
      score: {
        runs: Number(r.runs || 0),
        wickets: Number(r.wickets || 0),
        legalBalls: Number(r.legalBalls || 0),
        overs: formatOvers(r.legalBalls || 0),
        targetRuns: r.targetRuns === null || r.targetRuns === undefined ? null : Number(r.targetRuns),
      },
    }));
  }

  async function matchExists(matchId) {
    const res = await pool.query(`SELECT 1 FROM matches WHERE id = $1`, [matchId]);
    return res.rowCount > 0;
  }

  async function getBallsSince(matchId, since = 0) {
    const exists = await matchExists(matchId);
    if (!exists) {
      throw new AppError(404, `Match '${matchId}' not found`, 'MATCH_NOT_FOUND');
    }
    const res = await pool.query(
      `SELECT * FROM ball_events
       WHERE match_id = $1 AND seq > $2
       ORDER BY seq ASC`,
      [matchId, since]
    );
    return res.rows.map(formatBallMessage);
  }

  async function getMatchStatsSnapshot(matchId) {
    const mRes = await pool.query(
      `SELECT m.id, m.title, m.total_overs, m.status, m.current_innings_number,
              m.last_seq, m.result_summary, m.current_innings_id,
              ta.name AS team_a_name, tb.name AS team_b_name
       FROM matches m
       JOIN teams ta ON ta.id = m.team_a_id
       JOIN teams tb ON tb.id = m.team_b_id
       WHERE m.id = $1`,
      [matchId]
    );
    if (mRes.rowCount === 0) {
      throw new AppError(404, `Match '${matchId}' not found`, 'MATCH_NOT_FOUND');
    }
    const match = mRes.rows[0];

    const innRes = await pool.query(
      `SELECT i.id, i.innings_number, i.total_runs, i.wickets, i.legal_balls,
              i.extras_total, i.target_runs, i.status,
              bat.name AS batting_team, bowl.name AS bowling_team
       FROM innings i
       JOIN teams bat ON bat.id = i.batting_team_id
       JOIN teams bowl ON bowl.id = i.bowling_team_id
       WHERE i.match_id = $1 AND i.loop_count = (SELECT loop_count FROM matches WHERE id = $1)
       ORDER BY i.innings_number ASC`,
      [matchId]
    );

    const battingRes = await pool.query(
      `SELECT bs.innings_id, bs.player_name, bs.runs, bs.balls_faced, bs.fours, bs.sixes, bs.is_out, bs.dismissal_text
       FROM batting_stats bs
       JOIN innings i ON i.id = bs.innings_id
       WHERE i.match_id = $1 AND i.loop_count = (SELECT loop_count FROM matches WHERE id = $1)
       ORDER BY bs.batting_order ASC`,
      [matchId]
    );

    const bowlingRes = await pool.query(
      `SELECT bw.innings_id, bw.player_name, bw.legal_balls, bw.runs_conceded, bw.wickets, bw.wides, bw.no_balls
       FROM bowling_stats bw
       JOIN innings i ON i.id = bw.innings_id
       WHERE i.match_id = $1 AND i.loop_count = (SELECT loop_count FROM matches WHERE id = $1)
       ORDER BY bw.wickets DESC, bw.runs_conceded ASC`,
      [matchId]
    );

    const recentBallsRes = await pool.query(
      `SELECT seq, innings_number, over_number, ball_in_over, striker_name, bowler_name,
              runs_off_bat, extras_runs, extra_type, is_wicket, wicket_type, commentary_text
       FROM ball_events
       WHERE match_id = $1
       ORDER BY seq DESC
       LIMIT 12`,
      [matchId]
    );

    return {
      match: {
        id: match.id,
        title: match.title,
        teamA: match.team_a_name,
        teamB: match.team_b_name,
        totalOvers: Number(match.total_overs),
        status: match.status,
        currentInningsNumber: Number(match.current_innings_number),
        lastSeq: Number(match.last_seq),
        resultSummary: match.result_summary || null,
      },
      innings: innRes.rows.map((i) => ({
        inningsNumber: Number(i.innings_number),
        battingTeam: i.batting_team,
        bowlingTeam: i.bowling_team,
        runs: Number(i.total_runs),
        wickets: Number(i.wickets),
        overs: formatOvers(i.legal_balls),
        legalBalls: Number(i.legal_balls),
        extras: Number(i.extras_total),
        targetRuns: i.target_runs === null ? null : Number(i.target_runs),
        status: i.status,
        batting: battingRes.rows
          .filter((b) => b.innings_id === i.id)
          .map((b) => ({
            player: b.player_name,
            runs: Number(b.runs),
            balls: Number(b.balls_faced),
            fours: Number(b.fours),
            sixes: Number(b.sixes),
            isOut: Boolean(b.is_out),
            dismissal: b.dismissal_text || null,
          })),
        bowling: bowlingRes.rows
          .filter((bw) => bw.innings_id === i.id)
          .map((bw) => ({
            player: bw.player_name,
            overs: formatOvers(bw.legal_balls),
            runsConceded: Number(bw.runs_conceded),
            wickets: Number(bw.wickets),
            wides: Number(bw.wides),
            noBalls: Number(bw.no_balls),
          })),
      })),
      recentBalls: recentBallsRes.rows.reverse().map((b) => ({
        seq: Number(b.seq),
        innings: Number(b.innings_number),
        over: Number(b.over_number),
        ball: Number(b.ball_in_over),
        striker: b.striker_name,
        bowler: b.bowler_name,
        runs: Number(b.runs_off_bat),
        extras: Number(b.extras_runs),
        extraType: b.extra_type,
        isWicket: Boolean(b.is_wicket),
        wicketType: b.wicket_type || null,
        commentary: b.commentary_text || null,
      })),
    };
  }

  return { listMatches, matchExists, getBallsSince, getMatchStatsSnapshot };
}
