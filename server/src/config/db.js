import pg from 'pg';
import { env } from './env.js';

const { Pool } = pg;

let poolInstance = null;

export function getPool() {
  if (!poolInstance) {
    if (!env.DATABASE_URL) {
      throw new Error(
        'DATABASE_URL is not configured. Copy server/.env.example to server/.env and set your Supabase PostgreSQL connection string.'
      );
    }
    poolInstance = new Pool({
      connectionString: env.DATABASE_URL,
      ssl: env.DATABASE_SSL ? { rejectUnauthorized: false } : false,
      max: 10,
      idleTimeoutMillis: 30000,
      connectionTimeoutMillis: 5000,
    });
    poolInstance.on('error', (err) => {
      console.error('[DB] Unexpected idle client error:', err.message);
    });
  }
  return poolInstance;
}

export async function closePool() {
  if (poolInstance) {
    await poolInstance.end();
    poolInstance = null;
  }
}



export async function withTransaction(pool, fn, { statementTimeoutMs } = {}) {
  const client = await pool.connect();
  let clientError = null;

  // Handle unexpected errors on this database client.
  const onClientError = (err) => {
    clientError = err;
    console.error('[DB] Checked-out client error:', err.message);
  };

  client.on('error', onClientError);

  try {
    await client.query('BEGIN');

    if (statementTimeoutMs) {
      await client.query(
        `SET LOCAL statement_timeout = ${Number(statementTimeoutMs)}`
      );
    }

    const result = await fn(client);
    await client.query('COMMIT');

    return result;
  } catch (err) {
    try {
      await client.query('ROLLBACK');
    } catch {
      // Ignore rollback errors on broken connections.
    }

    throw err;
  } finally {
    client.removeListener('error', onClientError);
    client.release(clientError || undefined);
  }
}
