const MAX_STORED_BALLS = 300;

export function mergeBalls(existingMap, incomingBalls) {
  const next = new Map(existingMap);
  let maxSeq = 0;

  for (const seq of next.keys()) {
    if (seq > maxSeq) maxSeq = seq;
  }

  for (const ball of incomingBalls) {
    if (ball && typeof ball.seq === 'number') {
      const prev = next.get(ball.seq);

      next.set(
        ball.seq,
        prev
          ? { ...prev, ...ball, commentary: ball.commentary || prev.commentary }
          : ball
      );

      if (ball.seq > maxSeq) maxSeq = ball.seq;
    }
  }

  const oldestSeqs = [...next.keys()]
    .sort((a, b) => a - b)
    .slice(0, Math.max(0, next.size - MAX_STORED_BALLS));

  for (const seq of oldestSeqs) {
    next.delete(seq);
  }

  return { map: next, maxSeq };
}

export function buildWsUrl(matchId, since = 0) {
  const configured = import.meta.env.VITE_WS_URL;
  let base;
  if (configured) {
    base = configured.replace(/\/$/, '');
  } else {
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    base = `${protocol}//${window.location.host}`;
  }
  return `${base}/ws?matchId=${encodeURIComponent(matchId)}&since=${encodeURIComponent(since)}`;
}

export function connectLiveSocket({
  matchId,
  getLastSeq,
  onEvent,
  onStatusChange,
}) {
  let ws = null;
  let closedByUser = false;
  let retryTimer = null;
  let attempts = 0;

  function connect() {
    if (closedByUser) return;
    onStatusChange?.('connecting');
    const url = buildWsUrl(matchId, getLastSeq());
    ws = new WebSocket(url);

    ws.onopen = () => {
      attempts = 0;
      onStatusChange?.('connected');
    };

    ws.onmessage = (evt) => {
      try {
        const data = JSON.parse(evt.data);
        onEvent?.(data);
      } catch {
        // ignore malformed frame
      }
    };

    ws.onerror = () => {
      onStatusChange?.('reconnecting');
    };

    ws.onclose = () => {
      if (closedByUser) {
        onStatusChange?.('disconnected');
        return;
      }
      onStatusChange?.('reconnecting');
      const delay = Math.min(8000, 500 * 2 ** Math.min(attempts, 4));
      attempts += 1;
      retryTimer = setTimeout(connect, delay);
    };
  }

  connect();

  return {
    reconnectNow() {
      if (ws) ws.close();
    },
    close() {
      closedByUser = true;
      if (retryTimer) clearTimeout(retryTimer);
      if (ws) ws.close();
    },
  };
}
