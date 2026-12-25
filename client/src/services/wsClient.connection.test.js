import { afterEach, describe, expect, it, vi } from 'vitest';
import { connectLiveSocket } from './wsClient.js';

class MockWebSocket {
  static instances = [];

  constructor(url) {
    this.url = url;
    this.readyState = 0;
    MockWebSocket.instances.push(this);
  }

  open() {
    this.readyState = 1;
    this.onopen?.();
  }

  receive(data) {
    this.onmessage?.({ data: JSON.stringify(data) });
  }

  close() {
    this.readyState = 3;
    this.onclose?.();
  }
}

describe('connectLiveSocket', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    MockWebSocket.instances = [];
  });

  it('connects and reports connected status', () => {
    vi.stubGlobal('WebSocket', MockWebSocket);
    vi.stubGlobal('window', {
      location: { protocol: 'http:', host: 'localhost:5173' },
    });

    const onStatusChange = vi.fn();

    connectLiveSocket({
      matchId: 'demo',
      getLastSeq: () => 10,
      onEvent: vi.fn(),
      onStatusChange,
    });

    const socket = MockWebSocket.instances[0];

    expect(socket.url).toContain('matchId=demo');
    expect(socket.url).toContain('since=10');
    expect(onStatusChange).toHaveBeenCalledWith('connecting');

    socket.open();

    expect(onStatusChange).toHaveBeenCalledWith('connected');
  });

  it('forwards incoming messages to onEvent', () => {
    vi.stubGlobal('WebSocket', MockWebSocket);
    vi.stubGlobal('window', {
      location: { protocol: 'http:', host: 'localhost:5173' },
    });

    const onEvent = vi.fn();

    connectLiveSocket({
      matchId: 'demo',
      getLastSeq: () => 0,
      onEvent,
    });

    const event = { type: 'BALL', seq: 15 };
    MockWebSocket.instances[0].receive(event);

    expect(onEvent).toHaveBeenCalledWith(event);
  });

  it('reconnects after an unexpected disconnection', () => {
    vi.useFakeTimers();
    vi.stubGlobal('WebSocket', MockWebSocket);
    vi.stubGlobal('window', {
      location: { protocol: 'http:', host: 'localhost:5173' },
    });

    const onStatusChange = vi.fn();

    connectLiveSocket({
      matchId: 'demo',
      getLastSeq: () => 5,
      onStatusChange,
    });

    MockWebSocket.instances[0].close();

    expect(onStatusChange).toHaveBeenCalledWith('reconnecting');

    vi.advanceTimersByTime(500);

    expect(MockWebSocket.instances).toHaveLength(2);
  });

  it('stops reconnecting after manual close', () => {
    vi.useFakeTimers();
    vi.stubGlobal('WebSocket', MockWebSocket);
    vi.stubGlobal('window', {
      location: { protocol: 'http:', host: 'localhost:5173' },
    });

    const onStatusChange = vi.fn();

    const connection = connectLiveSocket({
      matchId: 'demo',
      getLastSeq: () => 0,
      onStatusChange,
    });

    connection.close();

    expect(onStatusChange).toHaveBeenCalledWith('disconnected');

    vi.advanceTimersByTime(10000);

    expect(MockWebSocket.instances).toHaveLength(1);
  });
});
