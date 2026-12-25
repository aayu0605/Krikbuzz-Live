import { describe, it, expect } from 'vitest';
import { mergeBalls } from './wsClient.js';

describe('mergeBalls', () => {
  it('adds new balls correctly', () => {
    const result = mergeBalls(new Map(), [
      { seq: 1, runs: 4 },
      { seq: 2, runs: 6 },
    ]);

    expect(result.map.size).toBe(2);
    expect(result.map.get(1).runs).toBe(4);
    expect(result.maxSeq).toBe(2);
  });

  it('merges duplicate sequence numbers', () => {
    const existing = new Map([
      [1, { seq: 1, runs: 2, commentary: 'Old commentary' }],
    ]);

    const result = mergeBalls(existing, [
      { seq: 1, runs: 4, commentary: 'Updated commentary' },
    ]);

    expect(result.map.get(1).runs).toBe(4);
    expect(result.map.get(1).commentary).toBe('Updated commentary');
  });

  it('preserves old commentary when incoming commentary is empty', () => {
    const existing = new Map([
      [1, { seq: 1, runs: 4, commentary: 'Boundary!' }],
    ]);

    const result = mergeBalls(existing, [
      { seq: 1, runs: 4, commentary: '' },
    ]);

    expect(result.map.get(1).commentary).toBe('Boundary!');
  });

  it('stores a maximum of 300 balls', () => {
    const balls = Array.from({ length: 1000 }, (_, i) => ({
      seq: i + 1,
      runs: 1,
    }));

    const result = mergeBalls(new Map(), balls);

    expect(result.map.size).toBe(300);
    expect(result.map.has(700)).toBe(false);
    expect(result.map.has(701)).toBe(true);
    expect(result.map.has(1000)).toBe(true);
    expect(result.maxSeq).toBe(1000);
  });

  it('does not modify the original Map', () => {
    const existing = new Map([
      [1, { seq: 1, runs: 2 }],
    ]);

    mergeBalls(existing, [
      { seq: 2, runs: 6 },
    ]);

    expect(existing.size).toBe(1);
    expect(existing.has(2)).toBe(false);
  });
});
