import {
  buildBallCommentaryPrompt,
  buildSingleLineFallbackCommentary,
  callGemini,
} from './ai.client.js';

/**
 * Non-blocking async queue that generates EXACTLY ONE commentary line per ball
 * using ONLY the relevant ball data. Never delays live WebSocket delivery.
 */
export function createCommentaryQueue({
  pool,
  broadcaster,
  generateFn = null,
  concurrency = 2,
}) {
  const queue = [];
  let active = 0;

  async function defaultGenerate(ballData) {
    const prompt = buildBallCommentaryPrompt(ballData);
    const raw = await callGemini({
      prompt,
      systemInstruction:
        'You are a concise cricket commentator. Use only the provided delivery JSON. Return exactly one single line.',
      maxOutputTokens: 60,
    });
    // Guarantee strictly one single line
    return raw.split(/\r?\n/)[0].trim();
  }

  const runGenerate = generateFn || defaultGenerate;

  async function processJob(job) {
    let text;
    let source = 'GEMINI';
    try {
      const generated = await runGenerate(job.ballData);
      text = String(generated || '').split(/\r?\n/)[0].trim();
      if (!text) {
        throw new Error('Empty commentary');
      }
    } catch {
      text = buildSingleLineFallbackCommentary(job.ballData);
      source = 'FALLBACK';
    }

    try {
      await pool.query(
        `UPDATE ball_events
         SET commentary_text = $1, commentary_source = $2
         WHERE id = $3`,
        [text, source, job.ballEventId]
      );
      await pool.query(
        `INSERT INTO ai_insights (match_id, innings_id, ball_event_id, insight_type, content, source)
         VALUES ($1, $2, $3, 'BALL_COMMENTARY', $4, $5)`,
        [job.matchId, job.inningsId, job.ballEventId, text, source]
      );
    } catch (err) {
      console.error('[AI Commentary] Failed to persist commentary:', err.message);
    }

    if (broadcaster) {
      broadcaster.broadcast(job.matchId, {
        type: 'commentary',
        matchId: job.matchId,
        seq: job.seq,
        text,
        source,
      });
    }
  }

  function drain() {
    while (active < concurrency && queue.length > 0) {
      const job = queue.shift();
      active += 1;
      // Fire asynchronously so enqueue() never blocks the caller
      setImmediate(async () => {
        try {
          await processJob(job);
        } finally {
          active -= 1;
          drain();
        }
      });
    }
  }

  function enqueue(job) {
    queue.push(job);
    drain();
  }

  function pendingCount() {
    return queue.length + active;
  }

  return { enqueue, pendingCount };
}
