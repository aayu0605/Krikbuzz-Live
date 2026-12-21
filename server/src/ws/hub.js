const MAX_BUFFERED_BYTES = 1024 * 1024; // 1 MB backpressure guard

export function createWsHub() {
  // matchId -> Set<clientState>
  const rooms = new Map();

  function addClient(matchId, ws) {
    if (!rooms.has(matchId)) {
      rooms.set(matchId, new Set());
    }
    const client = {
      ws,
      matchId,
      replaying: true,
      buffer: [],
      lastSentSeq: 0,
      isAlive: true,
    };
    rooms.get(matchId).add(client);
    return client;
  }

  function removeClient(client) {
    const room = rooms.get(client.matchId);
    if (!room) return;
    room.delete(client);
    if (room.size === 0) {
      rooms.delete(client.matchId);
    }
  }

  function safeSend(client, jsonString) {
    const { ws } = client;
    if (ws.readyState !== 1) return; // WebSocket.OPEN
    if (ws.bufferedAmount > MAX_BUFFERED_BYTES) {
      ws.terminate();
      removeClient(client);
      return;
    }
    try {
      ws.send(jsonString);
    } catch {
      removeClient(client);
    }
  }

  function broadcast(matchId, payload) {
    const room = rooms.get(matchId);
    if (!room || room.size === 0) return;
    const jsonString = JSON.stringify(payload);
    for (const client of room) {
      if (client.replaying) {
        client.buffer.push(payload);
      } else {
        safeSend(client, jsonString);
      }
    }
  }

  function broadcastBall(matchId, ballMessage) {
    const room = rooms.get(matchId);
    if (!room || room.size === 0) return;
    const jsonString = JSON.stringify(ballMessage);
    for (const client of room) {
      if (client.replaying) {
        client.buffer.push(ballMessage);
      } else if (ballMessage.seq > client.lastSentSeq) {
        client.lastSentSeq = ballMessage.seq;
        safeSend(client, jsonString);
      }
    }
  }

  function finishReplay(client, replayedBalls) {
    let maxSeq = client.lastSentSeq;
    for (const ball of replayedBalls) {
      if (ball.seq > maxSeq) {
        maxSeq = ball.seq;
        safeSend(client, JSON.stringify(ball));
      }
    }
    client.lastSentSeq = maxSeq;

    // Flush buffered live events that arrived while DB replay was in flight
    const buffered = client.buffer.splice(0);
    buffered.sort((a, b) => {
      if (a.type === 'ball' && b.type === 'ball') return a.seq - b.seq;
      return 0;
    });
    for (const evt of buffered) {
      if (evt.type === 'ball') {
        if (evt.seq > client.lastSentSeq) {
          client.lastSentSeq = evt.seq;
          safeSend(client, JSON.stringify(evt));
        }
      } else {
        safeSend(client, JSON.stringify(evt));
      }
    }
    client.replaying = false;
  }

  function getRoomSize(matchId) {
    return rooms.get(matchId)?.size || 0;
  }

  function getAllClients() {
    const all = [];
    for (const room of rooms.values()) {
      for (const client of room) all.push(client);
    }
    return all;
  }

  return {
    addClient,
    removeClient,
    broadcast,
    broadcastBall,
    finishReplay,
    getRoomSize,
    getAllClients,
  };
}
