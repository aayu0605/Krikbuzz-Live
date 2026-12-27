import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getPool, closePool } from '../config/db.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export async function runMigrations(pool = getPool()) {
  const migrationsDir = path.join(__dirname, 'migrations');

  const files = (await fs.readdir(migrationsDir))
    .filter((f) => f.endsWith('.sql'))
    .sort();

  const client = await pool.connect();

  try {
    await client.query('BEGIN');

    // Serialize migrations across multiple server instances.
    await client.query(
      'SELECT pg_advisory_xact_lock(73421, 1)'
    );

    await client.query("SET LOCAL lock_timeout = '10s'");
    await client.query("SET LOCAL statement_timeout = '60s'");

    await client.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        filename TEXT PRIMARY KEY,
        applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);

    const result = await client.query(
      'SELECT filename FROM schema_migrations'
    );

    const applied = new Set(
      result.rows.map((row) => row.filename)
    );

    for (const file of files) {
      if (applied.has(file)) {
        console.log(`[DB] Already applied: ${file}`);
        continue;
      }

      const sql = await fs.readFile(
        path.join(migrationsDir, file),
        'utf8'
      );

      await client.query(sql);

      await client.query(
        'INSERT INTO schema_migrations (filename) VALUES ($1)',
        [file]
      );

      console.log(`[DB] Applied migration: ${file}`);
    }

    await client.query('COMMIT');
    console.log('[DB] Migrations complete.');
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  runMigrations()
    .then(async () => {
      await closePool();
    })
    .catch(async (err) => {
      console.error('[DB] Migration failed:', err);
      await closePool();
      process.exit(1);
    });
}
