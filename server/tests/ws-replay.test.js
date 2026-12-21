import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import WebSocket from 'ws';
import { createWsHub } from '../src/ws/hub.js';
import { attachNativeWebSocket } from '../src/ws/index.js';

function openClient(port, matchId, since = 0) {
  return new Promise((resolve, reject) => {
    const received = [];
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?matchId=${matchId}&since=${since}`);
    ws.on('message', (data) => {
      received.push(JSON.parse(data.toString()));
    });
    ws.on('open', () => resolve({ ws, received }));
    ws.on('error', reject);
  });
}

describe('Native WebSocket /ws?matchId=<id>&since=<seq> replay & 50 simultaneous clients', () => {
  let server;
  let port;
  let hub;
  let balls;

  beforeEach(async () => {
    balls = [];
    hub = createWsHub();
    server = http.createServer();
    attachNativeWebSocket({
      server,
      hub,
      matchExists: async (id) => id === 'demo',
      getBallsSince: async (_id, since) => {
        await new Promise((r) => setTimeout(r, 10));
        return balls.filter((b) => b.seq > since);
      },
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    port = server.address().port;
  });

  afterEach(async () => {
    await new Promise((resolve) => server.close(resolve));
  });

  function emitBall(seq) {
    const msg = { type: 'ball', matchId: 'demo', seq, runs: seq % 6 };
    balls.push(msg);
    hub.broadcastBall('demo', msg);
    return msg;
  }

  it('replays missed balls strictly in order with no duplicates on reconnect', async () => {
    const c1 = await openClient(port, 'demo', 0);
    await new Promise((r) => setTimeout(r, 30));
    emitBall(1);
    emitBall(2);
    emitBall(3);
    await new Promise((r) => setTimeout(r, 40));

    assert.deepEqual(c1.received.map((m) => m.seq), [1, 2, 3]);
    assert.ok(c1.received.every((m) => m.type === 'ball' && Number.isInteger(m.seq)));

    c1.ws.close();
    await new Promise((r) => setTimeout(r, 20));
    [4, 5, 6, 7, 8].forEach(emitBall);

    const c2 = await openClient(port, 'demo', 3);
    emitBall(9);
    await new Promise((r) => setTimeout(r, 60));

    assert.deepEqual(c2.received.map((m) => m.seq), [4, 5, 6, 7, 8, 9]);
    c2.ws.close();
  });

  it('handles 50 simultaneous clients receiving every ball in strict order', async () => {
    const clients = await Promise.all(
      Array.from({ length: 50 }, () => openClient(port, 'demo', 0))
    );
    await new Promise((r) => setTimeout(r, 60));

    [1, 2, 3, 4, 5].forEach(emitBall);
    await new Promise((r) => setTimeout(r, 120));

    for (const c of clients) {
      assert.deepEqual(c.received.map((m) => m.seq), [1, 2, 3, 4, 5]);
      assert.ok(c.received.every((m) => m.type === 'ball'));
      c.ws.close();
    }
  });
});
