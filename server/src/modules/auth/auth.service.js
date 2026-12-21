import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { signToken } from '../../middleware/auth.middleware.js';
import { AppError } from '../../utils/AppError.js';

export const signupSchema = z.object({
  email: z.string().trim().email(),
  password: z.string().min(6),
  name: z.string().trim().min(1).max(80),
});

export const loginSchema = z.object({
  email: z.string().trim().email(),
  password: z.string().min(1),
});

function sanitizeUser(user) {
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    role: user.role,
  };
}

export function createAuthService(pool) {
  async function signup({ email, password, name }) {
    const normalizedEmail = email.toLowerCase();
    const existing = await pool.query(`SELECT id FROM users WHERE email = $1`, [normalizedEmail]);
    if (existing.rowCount > 0) {
      throw new AppError(409, 'Email is already registered', 'EMAIL_EXISTS');
    }
    const passwordHash = await bcrypt.hash(password, 10);
    const res = await pool.query(
      `INSERT INTO users (email, password_hash, name, role)
       VALUES ($1, $2, $3, 'fan')
       RETURNING id, email, name, role`,
      [normalizedEmail, passwordHash, name]
    );
    const user = sanitizeUser(res.rows[0]);
    const token = signToken(user);
    return { token, user };
  }

  async function login({ email, password }) {
    const normalizedEmail = email.toLowerCase();
    const res = await pool.query(
      `SELECT id, email, name, role, password_hash FROM users WHERE email = $1`,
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
    const token = signToken(user);
    return { token, user };
  }

  return { signup, login };
}
