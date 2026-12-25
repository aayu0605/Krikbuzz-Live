import { z } from 'zod';
import { callGemini } from './ai.client.js';

export const askSchema = z.object({
  question: z.string().trim().min(2).max(500),
});

export const ASK_SYSTEM_PROMPT = [
  'You are Krikbuzz Live "Ask the Match" assistant.',
  'Answer the user question strictly and ONLY using the stored match statistics JSON provided.',
  'NEVER invent, guess, estimate, or hallucinate any missing statistic (such as ball speed, wagon wheel, pitch report, weather, venue, or career stats).',
  'If the requested information is missing, null, or not present in the provided JSON, reply clearly that that statistic is not available in the stored match data.',
  'Keep the answer concise and factual.',
].join(' ');

export function buildGroundedAskPrompt(snapshot, question) {
  return `STORED_MATCH_STATISTICS_JSON:\n${JSON.stringify(snapshot)}\n\nUSER_QUESTION:\n"""${question}"""`;
}

export function createAskMatchService({ getMatchStatsSnapshot, generateFn = null }) {
  async function defaultGenerate(snapshot, question) {
    return callGemini({
      prompt: buildGroundedAskPrompt(snapshot, question),
      systemInstruction: ASK_SYSTEM_PROMPT,
      maxOutputTokens: 200,
    });
  }

  const runGenerate = generateFn || defaultGenerate;

  async function ask({ matchId, question }) {
    const snapshot = await getMatchStatsSnapshot(matchId);
    try {
      const answer = await runGenerate(snapshot, question);
      return { answer: String(answer).trim() };
    } catch (err) {
      console.error('[Ask Match] Gemini error:', err.message);
      // Safe grounded fallback using ONLY stored stats (never invents missing facts)
      const current =
        snapshot.innings.find((i) => i.inningsNumber === snapshot.match.currentInningsNumber) ||
        snapshot.innings[0];
      if (!current) {
        return { answer: 'That statistic is not available in the stored match data.' };
      }
      return {
        answer: `AI service is temporarily unavailable. Stored match summary: ${snapshot.match.title} — ${current.battingTeam} ${current.runs}/${current.wickets} in ${current.overs} overs (status: ${snapshot.match.status}).`,
      };
    }
  }

  return { ask };
}
