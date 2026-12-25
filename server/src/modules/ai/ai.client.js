import { env } from '../../config/env.js';

const ABUSIVE_KEYWORDS = [
  'idiot',
  'moron',
  'stupid',
  'trash',
  'hate',
  'kill',
  'abuse',
  'fuck',
  'shit',
  'bitch',
  'bastard',
  'asshole',
  'loser',
  'slur',
];

export function localModerationCheck(text) {
  const normalized = String(text || '').toLowerCase();
  for (const word of ABUSIVE_KEYWORDS) {
    const regex = new RegExp(`\\b${word}\\b`, 'i');
    if (regex.test(normalized)) {
      return { allowed: false, reason: 'Blocked by local moderation fallback filter', source: 'FALLBACK_FILTER' };
    }
  }
  return { allowed: true, reason: 'clean', source: 'FALLBACK_FILTER' };
}

export async function callGemini({
  prompt,
  systemInstruction = null,
  apiKey = env.GEMINI_API_KEY,
  model = env.GEMINI_MODEL,
  timeoutMs = env.GEMINI_TIMEOUT_MS,
  maxOutputTokens = 160,
  jsonMode = false,
  fetchImpl = fetch,
}) {
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY not configured');
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
    const body = {
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      generationConfig: {
        temperature: jsonMode ? 0.1 : 0.4,
        maxOutputTokens,
        ...(jsonMode ? { responseMimeType: 'application/json' } : {}),
      },
    };
    if (systemInstruction) {
      body.systemInstruction = { parts: [{ text: systemInstruction }] };
    }

    const res = await fetchImpl(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    if (!res.ok) {
      const errorBody = await res.text();
      throw new Error(
         `Gemini API error: HTTP ${res.status} - ${errorBody.slice(0, 500)}`
      );
    }

    const data = await res.json();
    const text =
      data?.candidates?.[0]?.content?.parts
        ?.map((p) => p.text || '')
        .join('')
        .trim() || '';

    if (!text) {
      throw new Error('Gemini returned empty response');
    }
    return text;
  } finally {
    clearTimeout(timer);
  }
}

export function buildSingleLineFallbackCommentary(ballData) {
  const tag = `${ballData.over - 1}.${ballData.ball}`;
  if (ballData.isWicket) {
    return `${tag}: OUT! ${ballData.striker} departs (${ballData.wicketType || 'WICKET'}) off ${ballData.bowler} — score ${ballData.scoreRuns}/${ballData.scoreWickets}.`;
  }
  if (ballData.extraType === 'WIDE') {
    return `${tag}: Wide ball from ${ballData.bowler}, +${ballData.extras} extra — ${ballData.scoreRuns}/${ballData.scoreWickets}.`;
  }
  if (ballData.extraType === 'NO_BALL') {
    return `${tag}: No-ball from ${ballData.bowler}! Free hit coming up — ${ballData.scoreRuns}/${ballData.scoreWickets}.`;
  }
  if (ballData.runs === 6) {
    return `${tag}: SIX! ${ballData.striker} clears the ropes off ${ballData.bowler}!`;
  }
  if (ballData.runs === 4) {
    return `${tag}: FOUR! Crisp boundary by ${ballData.striker} off ${ballData.bowler}.`;
  }
  if (ballData.runs === 0) {
    return `${tag}: Dot ball, ${ballData.bowler} keeps ${ballData.striker} quiet.`;
  }
  return `${tag}: ${ballData.runs} run${ballData.runs === 1 ? '' : 's'} taken by ${ballData.striker} off ${ballData.bowler}.`;
}

/**
 * Builds the commentary prompt using ONLY the relevant ball data (no unrelated history).
 */
export function buildBallCommentaryPrompt(ballData) {
  return `Write exactly ONE short, energetic cricket commentary line (max 20 words, no quotes, no newlines) describing ONLY this delivery:\n${JSON.stringify(ballData)}`;
}
