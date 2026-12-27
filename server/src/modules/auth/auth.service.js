import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { randomBytes, createHash } from 'node:crypto';
import { signToken } from '../../middleware/auth.middleware.js';
import { AppError } from '../../utils/AppError.js';
import { withTransaction } from '../../config/db.js';

export const signupSchema = z.object({
  email: z.string().trim().email(),
  password: z.string().min(6),
  name: z.string().trim().min(1).max(80),
});

export const loginSchema = z.object({
  email: z.string().trim().email(),
  password: z.string().min(1),
});

export const forgotPasswordSchema = z.object({
  email: z.string().trim().email(),
});

export const resetPasswordSchema = z.object({
  token: z.string().length(64).regex(/^[a-f0-9]+$/i),
  password: z.string().min(6).max(128),
});

const RESET_MESSAGE =
  'If an account exists with that email, a password reset link will be sent.';

function sanitizeUser(user) {
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    role: user.role,
  };
}

function createTokenUser(user) {
  return {
    ...user,
    token_version: user.token_version ?? 0,
  };
}

function hashToken(token) {
  return createHash('sha256').update(token).digest('hex');
}

export function createAuthService(pool, { mailer } = {}) {
  async function signup({ email, password, name }) {
    const normalizedEmail = email.toLowerCase();

    const existing = await pool.query(
      'SELECT id FROM users WHERE email = $1',
      [normalizedEmail]
    );

    if (existing.rowCount > 0) {
      throw new AppError(409, 'Email is already registered', 'EMAIL_EXISTS');
    }

    const passwordHash = await bcrypt.hash(password, 10);

    const res = await pool.query(
      `INSERT INTO users (email, password_hash, name, role)
       VALUES ($1, $2, $3, 'fan')
       RETURNING id, email, name, role, token_version`,
      [normalizedEmail, passwordHash, name]
    );

    const user = sanitizeUser(res.rows[0]);
    const token = signToken(createTokenUser(res.rows[0]));

    return { token, user };
  }

  async function login({ email, password }) {
    const normalizedEmail = email.toLowerCase();

    const res = await pool.query(
      `SELECT id, email, name, role, password_hash, token_version
       FROM users WHERE email = $1`,
      [normalizedEmail]
    );

    if (res.rowCount === 0) {
      throw new AppError(401, 'Invalid email or password', 'INVALID_CREDENTIALS');
    }

    const row = res.rows[0];
    const ok = await bcrypt.compare(password, row.password_hash);

    if (!ok) {
      throw new AppError(401, 'Invalid email or password', 'INVALID_CREDENTIALS');
    }

    const user = sanitizeUser(row);
    const token = signToken(createTokenUser(row));

    return { token, user };
  }

  async function requestPasswordReset({ email }) {
    if (!mailer?.sendPasswordResetEmail) {
      throw new AppError(
        503,
        'Password reset email service is not configured',
        'EMAIL_NOT_CONFIGURED'
      );
    }

    const normalizedEmail = email.toLowerCase();

    const result = await pool.query(
      'SELECT id, email, name FROM users WHERE email = $1',
      [normalizedEmail]
    );

    if (result.rowCount === 0) {
      return { message: RESET_MESSAGE };
    }

    const user = result.rows[0];
    const token = randomBytes(32).toString('hex');
    const tokenHash = hashToken(token);

    await pool.query(
      `UPDATE password_reset_tokens
       SET used_at = NOW()
       WHERE user_id = $1 AND used_at IS NULL`,
      [user.id]
    );

    await pool.query(
      `INSERT INTO password_reset_tokens
       (user_id, token_hash, expires_at)
       VALUES ($1, $2, NOW() + INTERVAL '30 minutes')`,
      [user.id, tokenHash]
    );

    try {
      await mailer.sendPasswordResetEmail({
        email: user.email,
        name: user.name,
        token,
      });
    } catch (error) {
      console.error('[Auth] Password reset email delivery failed.');

      await pool.query(
        `UPDATE password_reset_tokens
         SET used_at = NOW()
         WHERE token_hash = $1 AND used_at IS NULL`,
        [tokenHash]
      );
    }

    return { message: RESET_MESSAGE };
  }

  async function resetPassword({ token, password }) {
    const tokenHash = hashToken(token);
    const passwordHash = await bcrypt.hash(password, 10);

    return withTransaction(pool, async (client) => {
      const result = await client.query(
        `UPDATE password_reset_tokens
         SET used_at = NOW()
         WHERE token_hash = $1
           AND used_at IS NULL
           AND expires_at > NOW()
         RETURNING user_id`,
        [tokenHash]
      );

      if (result.rowCount === 0) {
        throw new AppError(
          400,
          'Reset link is invalid or expired. Please request a new one.',
          'INVALID_RESET_TOKEN'
        );
      }

      const userId = result.rows[0].user_id;

      await client.query(
        `UPDATE users
         SET password_hash = $1,
             token_version = token_version + 1
         WHERE id = $2`,
        [passwordHash, userId]
      );

      await client.query(
        `UPDATE password_reset_tokens
         SET used_at = NOW()
         WHERE user_id = $1 AND used_at IS NULL`,
        [userId]
      );

      return {
        message: 'Password reset successful. You can now log in.',
      };
    });
  }

  async function isTokenCurrent(userId, tokenVersion) {
    const result = await pool.query(
      'SELECT token_version FROM users WHERE id = $1',
      [userId]
    );

    if (result.rowCount === 0) {
      return false;
    }

    return result.rows[0].token_version === tokenVersion;
  }

  return {
    signup,
    login,
    requestPasswordReset,
    resetPassword,
    isTokenCurrent,
  };
}
