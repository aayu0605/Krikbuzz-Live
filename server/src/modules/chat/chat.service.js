import { z } from 'zod';
import { AppError } from '../../utils/AppError.js';
import { callGemini, localModerationCheck } from '../ai/ai.client.js';

export const chatSchema = z.object({
  text: z.string().trim().min(1).max(400),
});

export async function moderateChatText(text, { aiModerateFn = null } = {}) {
  // Fast local pre-check blocks obvious abuse immediately
  const localCheck = localModerationCheck(text);
  if (!localCheck.allowed) {
    return { allowed: false, reason: localCheck.reason, source: 'FALLBACK_FILTER' };
  }

  try {
    if (aiModerateFn) {
      const res = await aiModerateFn(text);
      return {
        allowed: Boolean(res?.allowed),
        reason: res?.reason || (res?.allowed ? 'clean' : 'flagged'),
        source: 'GEMINI',
      };
    }

    const raw = await callGemini({
      prompt: `Classify if this live cricket chat message is abusive, hateful, harassing, profane, or toxic.\nReturn JSON strictly as {"allowed": boolean, "reason": string}.\nMessage: """${text}"""`,
      systemInstruction:
        'You are a content moderation classifier. Only flag truly abusive, hateful, harassing, threatening, or profane messages as allowed=false. Normal sports banter is allowed=true.',
      maxOutputTokens: 80,
      jsonMode: true,
    });
    const parsed = JSON.parse(raw);
    return {
      allowed: Boolean(parsed.allowed),
      reason: String(parsed.reason || ''),
      source: 'GEMINI',
    };
  } catch {
    // Approved fallback policy: local keyword/profanity filter when Gemini times out or hits 429
    return localCheck;
  }
}

export function createChatService({ pool, broadcaster, rateLimiter, aiModerateFn = null }) {
  async function postMessage({ matchId, user, text }) {
    // 1. Verify match exists
    const mRes = await pool.query(`SELECT 1 FROM matches WHERE id = $1`, [matchId]);
    if (mRes.rowCount === 0) {
      throw new AppError(404, `Match '${matchId}' not found`, 'MATCH_NOT_FOUND');
    }

    // 2. Enforce 5 messages per 10 seconds per (user, match)
    const limitResult = rateLimiter.check(`${user.id}:${matchId}`);
    if (!limitResult.allowed) {
      throw new AppError(
        429,
        'Rate limit exceeded: maximum 5 messages per 10 seconds',
        'RATE_LIMITED',
        { retryAfterSeconds: limitResult.retryAfterSeconds }
      );
    }

    // 3. Synchronous moderation gate BEFORE persistence or broadcast
    const moderation = await moderateChatText(text, { aiModerateFn });
    if (!moderation.allowed) {
      throw new AppError(
        422,
        'Message rejected by moderation policy',
        'MODERATION_REJECTED',
        { reason: moderation.reason }
      );
    }

    // 4. Persist approved message
    const res = await pool.query(
      `INSERT INTO chat_messages (match_id, user_id, user_name, body, moderation_status, moderation_source)
       VALUES ($1, $2, $3, $4, 'APPROVED', $5)
       RETURNING id, match_id AS "matchId", user_id AS "userId", user_name AS "userName",
                 body AS "text", created_at AS "createdAt"`,
      [matchId, user.id, user.name, text, moderation.source]
    );
    const row = res.rows[0];
    const message = {
      ...row,
      createdAt: row.createdAt instanceof Date ? row.createdAt.toISOString() : row.createdAt,
    };

    // 5. Broadcast approved message over native /ws
    if (broadcaster) {
      broadcaster.broadcast(matchId, {
        type: 'chat',
        matchId,
        message,
      });
    }

    return message;
  }

  return { postMessage };
}
