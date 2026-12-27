import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';
import { AppError } from '../utils/AppError.js';

export function signToken(user) {
  return jwt.sign(
    {
      sub: user.id,
      email: user.email,
      name: user.name,
      role: user.role,
      tv: user.token_version ?? 0,
    },
    env.JWT_SECRET,
    { expiresIn: env.JWT_EXPIRES_IN }
  );
}

export function verifyToken(token) {
  return jwt.verify(token, env.JWT_SECRET);
}

export function createAuthMiddleware({ isTokenCurrent } = {}) {
  function requireAuth(req, _res, next) {
    const header = req.headers.authorization || '';

    if (!header.startsWith('Bearer ')) {
      return next(
        new AppError(401, 'Authentication required', 'UNAUTHORIZED')
      );
    }

    let payload;

    try {
      payload = verifyToken(header.slice(7).trim());
    } catch {
      return next(
        new AppError(401, 'Invalid or expired token', 'UNAUTHORIZED')
      );
    }

    if (payload.role !== 'fan' && payload.role !== 'admin') {
      return next(
        new AppError(401, 'Invalid user role', 'UNAUTHORIZED')
      );
    }

    Promise.resolve()
      .then(async () => {
        if (
          isTokenCurrent &&
          !(await isTokenCurrent(payload.sub, payload.tv ?? 0))
        ) {
          return next(
            new AppError(401, 'Session expired. Please log in again.', 'UNAUTHORIZED')
          );
        }

        req.user = {
          id: payload.sub,
          email: payload.email,
          name: payload.name,
          role: payload.role,
        };

        return next();
      })
      .catch(next);
  }

  function optionalAuth(req, _res, next) {
    const header = req.headers.authorization || '';

    if (!header.startsWith('Bearer ')) {
      return next();
    }

    let payload;

    try {
      payload = verifyToken(header.slice(7).trim());
    } catch {
      return next();
    }

    if (payload.role !== 'fan' && payload.role !== 'admin') {
      return next();
    }

    Promise.resolve()
      .then(async () => {
        if (
          isTokenCurrent &&
          !(await isTokenCurrent(payload.sub, payload.tv ?? 0))
        ) {
          return next();
        }

        req.user = {
          id: payload.sub,
          email: payload.email,
          name: payload.name,
          role: payload.role,
        };

        return next();
      })
      .catch(next);
  }

  return { requireAuth, optionalAuth };
}

// Backward-compatible middleware exports.
const defaultMiddleware = createAuthMiddleware();

export const requireAuth = defaultMiddleware.requireAuth;
export const optionalAuth = defaultMiddleware.optionalAuth;
