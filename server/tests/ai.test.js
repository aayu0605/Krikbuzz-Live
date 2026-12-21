import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildBallCommentaryPrompt,
  buildSingleLineFallbackCommentary,
  localModerationCheck,
} from '../src/modules/ai/ai.client.js';
import { createCommentaryQueue } from '../src/modules/ai/commentary.queue.js';
import { ASK_SYSTEM_PROMPT, createAskMatchService } from '../src/modules/ai/askMatch.service.js';
import { moderateChatText } from '../src/modules/chat/chat.service.js';

describe('AI commentary (ball-only, 1 line, async non-blocking)', () => {
  const sampleBall = {
    over: 2,
    ball: 4,
    striker: 'V. Kohli',
    bowler: 'J. Bumrah',
    runs: 4,
    extras: 0,
    extraType: 'NONE',
    isWicket: false,
    wicketType: null,
    scoreRuns: 18,
    scoreWickets: 0,
    overs: '1.4',
  };

  it('builds prompt containing ONLY the relevant ball data', () => {
    const prompt = buildBallCommentaryPrompt(sampleBall);
    assert.ok(prompt.includes('"striker":"V. Kohli"'));
    assert.ok(prompt.includes('"runs":4'));
    assert.ok(!prompt.includes('chat_messages'));
    assert.ok(!prompt.includes('leaderboard'));
  });

  it('does not block enqueue() when AI generation is slow and enforces single line', async () => {
    const broadcasted = [];
    const mockPool = { query: async () => ({ rows: [] }) };
    const broadcaster = { broadcast: (matchId, payload) => broadcasted.push({ matchId, payload }) };

    const queue = createCommentaryQueue({
      pool: mockPool,
      broadcaster,
      generateFn: async () => {
        await new Promise((r) => setTimeout(r, 80));
        return 'Crisp cover drive for four!\nExtra second line ignored.';
      },
    });

    const start = Date.now();
    queue.enqueue({ matchId: 'demo', ballEventId: 'b1', inningsId: 'i1', seq: 1, ballData: sampleBall });
    const enqueueDuration = Date.now() - start;

    assert.ok(enqueueDuration < 20, `enqueue blocked for ${enqueueDuration}ms`);
    await new Promise((r) => setTimeout(r, 140));

    assert.equal(broadcasted.length, 1);
    assert.equal(broadcasted[0].payload.text, 'Crisp cover drive for four!');
    assert.ok(!broadcasted[0].payload.text.includes('\n'));
    assert.equal(broadcasted[0].payload.source, 'GEMINI');
  });

  it('uses single-line fallback commentary when Gemini fails/429s', async () => {
    const broadcasted = [];
    const mockPool = { query: async () => ({ rows: [] }) };
    const queue = createCommentaryQueue({
      pool: mockPool,
      broadcaster: { broadcast: (_m, p) => broadcasted.push(p) },
      generateFn: async () => {
        throw new Error('429 rate limited');
      },
    });

    queue.enqueue({ matchId: 'demo', ballEventId: 'b2', inningsId: 'i1', seq: 2, ballData: sampleBall });
    await new Promise((r) => setTimeout(r, 60));

    assert.equal(broadcasted.length, 1);
    assert.equal(broadcasted[0].source, 'FALLBACK');
    assert.equal(broadcasted[0].text, buildSingleLineFallbackCommentary(sampleBall));
    assert.ok(!broadcasted[0].text.includes('\n'));
  });
});

describe('Grounded Ask the Match', () => {
  it('system prompt forbids inventing missing statistics', () => {
    assert.ok(ASK_SYSTEM_PROMPT.includes('NEVER invent'));
    assert.ok(ASK_SYSTEM_PROMPT.includes('not available in the stored match data'));
  });

  it('passes stored snapshot directly to generator and returns { answer }', async () => {
    const snapshot = {
      match: { id: 'demo', title: 'Demo Match', status: 'LIVE', currentInningsNumber: 1 },
      innings: [{ inningsNumber: 1, battingTeam: 'MM', runs: 42, wickets: 1, overs: '4.0' }],
    };
    const askSvc = createAskMatchService({
      getMatchStatsSnapshot: async () => snapshot,
      generateFn: async (snap, q) =>
        q.includes('speed')
          ? 'Ball speed is not available in the stored match data.'
          : `${snap.innings[0].battingTeam} is on ${snap.innings[0].runs}/${snap.innings[0].wickets}.`,
    });

    const scoreAns = await askSvc.ask({ matchId: 'demo', question: 'What is the score?' });
    assert.deepEqual(scoreAns, { answer: 'MM is on 42/1.' });

    const missingAns = await askSvc.ask({ matchId: 'demo', question: 'What was the ball speed?' });
    assert.ok(missingAns.answer.includes('not available'));
  });
});

describe('Chat moderation fallback', () => {
  it('flags obvious abusive text via local fallback when Gemini times out', async () => {
    const res = await moderateChatText('What an idiot umpire', {
      aiModerateFn: async () => {
        throw new Error('timeout');
      },
    });
    assert.equal(res.allowed, false);
    assert.equal(res.source, 'FALLBACK_FILTER');
  });

  it('allows clean sports banter on Gemini timeout', async () => {
    const res = await moderateChatText('What a massive six!', {
      aiModerateFn: async () => {
        throw new Error('429');
      },
    });
    assert.equal(res.allowed, true);
    assert.equal(localModerationCheck('Great bowling!').allowed, true);
  });
});
