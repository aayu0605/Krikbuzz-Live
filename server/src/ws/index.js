import { WebSocketServer } from 'ws';

/**
 * Attaches a native WebSocket server at /ws?matchId=<id>&since=<seq>.
 * Socket.IO is intentionally NOT used here.
 */
export function attachNativeWebSocket({ server, hub, getBallsSince, matchExists }) {
  const wss = new WebSocketServer({ noServer: true });

  server.on('upgrade', (request, socket, head) => {
    let url;
    try {
      url = new URL(request.url, 'http://localhost');
    } catch {
      socket.destroy();
      return;
    }

    if (url.pathname !== '/ws') {
      socket.destroy();
      return;
    }

    wss.handleUpgrade(request, socket, head, (ws) => {
      wss.emit('connection', ws, request, url);
    });
  });

  wss.on('connection', async (ws, _request, url) => {
    const matchId = (url.searchParams.get('matchId') || '').trim();
    const rawSince = url.searchParams.get('since');

    if (!matchId) {
      ws.close(1008, 'matchId query parameter is required');
      return;
    }

    let since = 0;
    if (rawSince !== null && rawSince !== '') {
      if (!/^\d+$/.test(rawSince)) {
        ws.close(1008, 'since must be a non-negative integer');
        return;
      }
      since = Number(rawSince);
    }

    // Register client IMMEDIATELY in replay mode so live balls arriving during DB fetch are buffered
    const client = hub.addClient(matchId, ws);
    client.lastSentSeq = since;

    ws.on('pong', () => {
      client.isAlive = true;
    });

    ws.on('close', () => {
      hub.removeClient(client);
    });

    ws.on('error', () => {
      hub.removeClient(client);
    });

    try {
      if (matchExists) {
        const exists = await matchExists(matchId);
        if (!exists) {
          hub.removeClient(client);
          ws.close(4404, `Match '${matchId}' not found`);
          return;
        }
      }

      const missedBalls = await getBallsSince(matchId, since);
      if (ws.readyState === 1) {
        hub.finishReplay(client, missedBalls);
      }
    } catch (err) {
      console.error('[WS] Replay error:', err.message);
      hub.removeClient(client);
      if (ws.readyState === 1) {
        ws.close(1011, 'Failed to replay match events');
      }
    }
  });

  const heartbeat = setInterval(() => {
    for (const client of hub.getAllClients()) {
      if (!client.isAlive) {
        client.ws.terminate();
        hub.removeClient(client);
        continue;
      }
      client.isAlive = false;
      if (client.ws.readyState === 1) {
        client.ws.ping();
      }
    }
  }, 30000);

  if (typeof heartbeat.unref === 'function') {
    heartbeat.unref();
  }

  wss.on('close', () => {
    clearInterval(heartbeat);
  });

  return wss;
}
