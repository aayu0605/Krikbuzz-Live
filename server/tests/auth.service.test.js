import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import bcrypt from 'bcryptjs';
import { createHash } from 'node:crypto';

import { createAuthService } from '../src/modules/auth/auth.service.js';

const TEST_EMAIL = 'test@example.com';
const TEST_USER_ID = 'user-123';

function createMockClient(queryHandler) {
  const client = new EventEmitter();

  client.queries = [];

  client.query = async (sql, params = []) => {
    client.queries.push({ sql, params });
    return queryHandler(sql, params);
  };

  client.release = () => {
    client.released = true;
  };

  return client;
}

function createMockPool(queryHandler, client) {
  return {
    queries: [],

    async query(sql, params = []) {
      this.queries.push({ sql, params });
      return queryHandler(sql, params);
    },

    async connect() {
      return client;
    },
  };
}

function hashToken(token) {
  return createHash('sha256').update(token).digest('hex');
}

test('unknown email receives generic reset response without sending email', async () => {
  let emailSent = false;

  const pool = createMockPool(async () => ({
    rowCount: 0,
    rows: [],
  }));

  const service = createAuthService(pool, {
    mailer: {
      async sendPasswordResetEmail() {
        emailSent = true;
      },
    },
  });

  const result = await service.requestPasswordReset({
    email: 'UNKNOWN@example.com',
  });

  assert.match(result.message, /If an account exists/);
  assert.equal(emailSent, false);
  assert.equal(pool.queries.length, 1);
  assert.deepEqual(pool.queries[0].params, ['unknown@example.com']);
});

test('new reset request invalidates previous tokens and emails a hashed token', async () => {
  let emailData;

  const pool = createMockPool(async (sql) => {
    if (sql.includes('SELECT id, email, name FROM users')) {
      return {
        rowCount: 1,
        rows: [{
          id: TEST_USER_ID,
          email: TEST_EMAIL,
          name: 'Test User',
        }],
      };
    }

    return { rowCount: 1, rows: [] };
  });

  const service = createAuthService(pool, {
    mailer: {
      async sendPasswordResetEmail(data) {
        emailData = data;
      },
    },
  });

  const result = await service.requestPasswordReset({
    email: TEST_EMAIL,
  });

  assert.match(result.message, /If an account exists/);
  assert.ok(emailData);
  assert.equal(emailData.email, TEST_EMAIL);
  assert.equal(emailData.name, 'Test User');
  assert.match(emailData.token, /^[a-f0-9]{64}$/);

  const invalidateQuery = pool.queries.find(
    (item) => item.sql.includes('UPDATE password_reset_tokens')
  );

  const insertQuery = pool.queries.find(
    (item) => item.sql.includes('INSERT INTO password_reset_tokens')
  );

  assert.ok(invalidateQuery, 'Previous tokens should be invalidated');
  assert.ok(insertQuery, 'New reset token should be inserted');

  assert.equal(
    insertQuery.params[1],
    hashToken(emailData.token),
    'Database should store the SHA-256 hash, not the original token'
  );

  assert.notEqual(insertQuery.params[1], emailData.token);
});

test('password reset rejects invalid or expired tokens and rolls back', async () => {
  const client = createMockClient(async (sql) => {
    if (sql.includes('UPDATE password_reset_tokens')) {
      return { rowCount: 0, rows: [] };
    }

    return { rowCount: 0, rows: [] };
  });

  const pool = createMockPool(async () => ({
    rowCount: 0,
    rows: [],
  }), client);

  const service = createAuthService(pool);

  await assert.rejects(
    service.resetPassword({
      token: 'a'.repeat(64),
      password: 'newpassword123',
    }),
    (error) => error.code === 'INVALID_RESET_TOKEN'
  );

  assert.ok(client.queries.some((q) => q.sql === 'BEGIN'));
  assert.ok(client.queries.some((q) => q.sql === 'ROLLBACK'));
  assert.ok(!client.queries.some((q) => q.sql === 'COMMIT'));
  assert.equal(client.released, true);
});

test('successful password reset updates password and increments token version', async () => {
  const client = createMockClient(async (sql) => {
    if (sql.includes('UPDATE password_reset_tokens') &&
        sql.includes('RETURNING user_id')) {
      return {
        rowCount: 1,
        rows: [{ user_id: TEST_USER_ID }],
      };
    }

    if (sql.includes('UPDATE users')) {
      return { rowCount: 1, rows: [] };
    }

    return { rowCount: 1, rows: [] };
  });

  const pool = createMockPool(async () => ({
    rowCount: 0,
    rows: [],
  }), client);

  const service = createAuthService(pool);

  const result = await service.resetPassword({
    token: 'b'.repeat(64),
    password: 'newpassword123',
  });

  assert.match(result.message, /Password reset successful/);

  const passwordUpdate = client.queries.find(
    (q) => q.sql.includes('UPDATE users')
  );

  assert.ok(passwordUpdate);
  assert.match(passwordUpdate.sql, /token_version = token_version \+ 1/);

  const passwordHash = passwordUpdate.params[0];

  assert.equal(
    await bcrypt.compare('newpassword123', passwordHash),
    true
  );

  assert.ok(client.queries.some((q) => q.sql === 'COMMIT'));
  assert.ok(!client.queries.some((q) => q.sql === 'ROLLBACK'));
  assert.equal(client.released, true);
});

test('reset token can only be used once', async () => {
  let tokenUsed = false;

  const client = createMockClient(async (sql) => {
    if (sql.includes('RETURNING user_id')) {
      if (tokenUsed) {
        return { rowCount: 0, rows: [] };
      }

      tokenUsed = true;

      return {
        rowCount: 1,
        rows: [{ user_id: TEST_USER_ID }],
      };
    }

    return { rowCount: 1, rows: [] };
  });

  const pool = createMockPool(async () => ({
    rowCount: 0,
    rows: [],
  }), client);

  const service = createAuthService(pool);

  const token = 'c'.repeat(64);

  const firstResult = await service.resetPassword({
    token,
    password: 'newpassword123',
  });

  assert.match(firstResult.message, /Password reset successful/);

  await assert.rejects(
    service.resetPassword({
      token,
      password: 'anotherpassword123',
    }),
    (error) => error.code === 'INVALID_RESET_TOKEN'
  );

  assert.equal(tokenUsed, true);
});

test('isTokenCurrent accepts matching version and rejects old sessions', async () => {
  const pool = createMockPool(async (sql, params) => {
    if (params[0] === 'missing-user') {
      return { rowCount: 0, rows: [] };
    }

    return {
      rowCount: 1,
      rows: [{ token_version: 2 }],
    };
  });

  const service = createAuthService(pool);

  assert.equal(await service.isTokenCurrent(TEST_USER_ID, 2), true);
  assert.equal(await service.isTokenCurrent(TEST_USER_ID, 1), false);
  assert.equal(await service.isTokenCurrent('missing-user', 0), false);
});