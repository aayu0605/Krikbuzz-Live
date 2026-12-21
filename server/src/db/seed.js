import bcrypt from 'bcryptjs';
import { fileURLToPath } from 'node:url';
import { env } from '../config/env.js';
import { getPool, closePool, withTransaction } from '../config/db.js';

export const DEMO_TEAMS = [
  {
    name: 'Mumbai Mavericks',
    shortCode: 'MM',
    players: [
      { name: 'R. Sharma', role: 'BAT', battingOrder: 1 },
      { name: 'I. Kishan', role: 'WK', battingOrder: 2 },
      { name: 'S. Yadav', role: 'BAT', battingOrder: 3 },
      { name: 'T. Varma', role: 'BAT', battingOrder: 4 },
      { name: 'H. Pandya', role: 'ALL_ROUNDER', battingOrder: 5 },
      { name: 'T. David', role: 'BAT', battingOrder: 6 },
      { name: 'R. Shepherd', role: 'ALL_ROUNDER', battingOrder: 7 },
      { name: 'P. Chawla', role: 'BOWL', battingOrder: 8 },
      { name: 'J. Bumrah', role: 'BOWL', battingOrder: 9 },
      { name: 'G. Coetzee', role: 'BOWL', battingOrder: 10 },
      { name: 'A. Madhwal', role: 'BOWL', battingOrder: 11 },
    ],
  },
  {
    name: 'Bengaluru Blazers',
    shortCode: 'BB',
    players: [
      { name: 'V. Kohli', role: 'BAT', battingOrder: 1 },
      { name: 'F. du Plessis', role: 'BAT', battingOrder: 2 },
      { name: 'R. Patidar', role: 'BAT', battingOrder: 3 },
      { name: 'G. Maxwell', role: 'ALL_ROUNDER', battingOrder: 4 },
      { name: 'C. Green', role: 'ALL_ROUNDER', battingOrder: 5 },
      { name: 'D. Karthik', role: 'WK', battingOrder: 6 },
      { name: 'M. Lomror', role: 'ALL_ROUNDER', battingOrder: 7 },
      { name: 'K. Sharma', role: 'BOWL', battingOrder: 8 },
      { name: 'M. Siraj', role: 'BOWL', battingOrder: 9 },
      { name: 'L. Ferguson', role: 'BOWL', battingOrder: 10 },
      { name: 'Y. Dayal', role: 'BOWL', battingOrder: 11 },
    ],
  },
];

export async function seedDatabase(pool = getPool()) {
  await withTransaction(pool, async (client) => {
    // 1. Seed admin account (role = 'admin')
    const adminHash = await bcrypt.hash(env.ADMIN_PASSWORD, 10);
    const adminRes = await client.query(
      `INSERT INTO users (name, email, password_hash, role)
       VALUES ($1, $2, $3, 'admin')
       ON CONFLICT (email) DO UPDATE SET role = 'admin'
       RETURNING id`,
      [env.ADMIN_NAME, env.ADMIN_EMAIL.toLowerCase(), adminHash]
    );
    const adminId = adminRes.rows[0].id;

    // 2. Seed teams & players
    const seededTeams = [];
    for (const teamDef of DEMO_TEAMS) {
      const teamRes = await client.query(
        `INSERT INTO teams (name, short_code)
         VALUES ($1, $2)
         ON CONFLICT (short_code) DO UPDATE SET name = EXCLUDED.name
         RETURNING id, name, short_code`,
        [teamDef.name, teamDef.shortCode]
      );
      const team = teamRes.rows[0];
      const players = [];
      for (const p of teamDef.players) {
        const pRes = await client.query(
          `INSERT INTO players (team_id, name, role, batting_order)
           VALUES ($1, $2, $3, $4)
           ON CONFLICT (team_id, name) DO UPDATE SET batting_order = EXCLUDED.batting_order
           RETURNING id, name, role, batting_order`,
          [team.id, p.name, p.role, p.battingOrder]
        );
        players.push(pRes.rows[0]);
      }
      seededTeams.push({ ...team, players });
    }

    const [teamA, teamB] = seededTeams;

    // 3. Seed 'demo' match if absent
    const existingDemo = await client.query(`SELECT id FROM matches WHERE id = 'demo'`);
    if (existingDemo.rowCount === 0) {
      await client.query(
        `INSERT INTO matches (id, title, team_a_id, team_b_id, total_overs, status, current_innings_number, last_seq, is_looping, loop_count, sim_config, created_by)
         VALUES ('demo', $1, $2, $3, 5, 'LIVE', 1, 0, TRUE, 1, $4::jsonb, $5)`,
        [
          `${teamA.name} vs ${teamB.name} (Live Demo)`,
          teamA.id,
          teamB.id,
          JSON.stringify({ intervalMs: env.DEMO_SIM_INTERVAL_MS }),
          adminId,
        ]
      );

      const bowlers = teamB.players.filter((p) => p.role === 'BOWL' || p.role === 'ALL_ROUNDER');
      const openingBowler = bowlers[0] || teamB.players[teamB.players.length - 1];
      const striker = teamA.players[0];
      const nonStriker = teamA.players[1];

      const innRes = await client.query(
        `INSERT INTO innings (match_id, loop_count, innings_number, batting_team_id, bowling_team_id, current_striker_id, current_non_striker_id, current_bowler_id, next_batter_index, status)
         VALUES ('demo', 1, 1, $1, $2, $3, $4, $5, 2, 'LIVE')
         RETURNING id`,
        [teamA.id, teamB.id, striker.id, nonStriker.id, openingBowler.id]
      );
      const inningsId = innRes.rows[0].id;

      await client.query(`UPDATE matches SET current_innings_id = $1 WHERE id = 'demo'`, [inningsId]);

      for (const p of teamA.players.slice(0, 2)) {
        await client.query(
          `INSERT INTO batting_stats (innings_id, player_id, player_name, batting_order)
           VALUES ($1, $2, $3, $4)
           ON CONFLICT (innings_id, player_id) DO NOTHING`,
          [inningsId, p.id, p.name, p.batting_order]
        );
      }
      await client.query(
        `INSERT INTO bowling_stats (innings_id, player_id, player_name)
         VALUES ($1, $2, $3)
         ON CONFLICT (innings_id, player_id) DO NOTHING`,
        [inningsId, openingBowler.id, openingBowler.name]
      );
    }
  });
  console.log('[DB] Seed complete (admin + demo match ready).');
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  seedDatabase()
    .then(async () => await closePool())
    .catch(async (err) => {
      console.error('[DB] Seed failed:', err);
      await closePool();
      process.exit(1);
    });
}
