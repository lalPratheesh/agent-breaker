import { describe, it, expect } from 'vitest';
import { RepetitionEngine, deterministicStringify } from '../src/repetition-engine';
import { AgentCircuitTrippedError, TripReason } from '../src/errors';

describe('RepetitionEngine', () => {
  it('should generate identical hashes for objects with differently ordered keys', () => {
    const hash1 = deterministicStringify({ query: 'revenue 2026', limit: 10 });
    const hash2 = deterministicStringify({ limit: 10, query: 'revenue 2026' });
    expect(hash1).toBe(hash2);
  });

  it('should trip when exact same tool and arguments are called 3 times consecutively', () => {
    const engine = new RepetitionEngine({ maxConsecutiveRepetitions: 3 });

    // Call 1
    engine.recordToolCall('search_database', { query: 'revenue 2026' });
    expect(engine.getCount()).toBe(1);

    // Call 2
    engine.recordToolCall('search_database', { query: 'revenue 2026' });
    expect(engine.getCount()).toBe(2);

    // Call 3 - should trip!
    try {
      engine.recordToolCall('search_database', { query: 'revenue 2026' });
      expect.unreachable('Should have thrown AgentCircuitTrippedError');
    } catch (err: any) {
      expect(err).toBeInstanceOf(AgentCircuitTrippedError);
      expect(err.reason).toBe(TripReason.REPETITION_LIMIT_EXCEEDED);
      expect(err.lastToolCall?.consecutiveStreak).toBe(3);
    }
  });

  it('should NOT trip when arguments or tool names change between calls', () => {
    const engine = new RepetitionEngine({ maxConsecutiveRepetitions: 3 });

    engine.recordToolCall('search_database', { query: 'revenue 2026' });
    engine.recordToolCall('search_database', { query: 'revenue 2025' }); // diff arg
    engine.recordToolCall('search_database', { query: 'revenue 2026' }); // reset streak to 1
    engine.recordToolCall('fetch_metrics', { query: 'revenue 2026' }); // diff tool

    expect(engine.getCount()).toBe(4);
  });

  it('should detect cyclic ping-pong loops (A -> B -> A -> B -> A -> B)', () => {
    const engine = new RepetitionEngine({ maxCyclicRepetitions: 3 });

    engine.recordToolCall('tool_A', { x: 1 });
    engine.recordToolCall('tool_B', { y: 2 });
    engine.recordToolCall('tool_A', { x: 1 });
    engine.recordToolCall('tool_B', { y: 2 });
    engine.recordToolCall('tool_A', { x: 1 });

    expect(() => {
      engine.recordToolCall('tool_B', { y: 2 });
    }).toThrowError(AgentCircuitTrippedError);

    try {
      engine.recordToolCall('tool_B', { y: 2 });
    } catch (err: any) {
      expect(err.reason).toBe(TripReason.CYCLIC_LOOP_DETECTED);
      expect(err.message).toContain('Cyclic tool invocation pattern detected');
    }
  });

  it('should trip when total tool invocations exceed maxTotalToolCalls', () => {
    const engine = new RepetitionEngine({ maxTotalToolCalls: 5 });
    for (let i = 0; i < 5; i++) {
      engine.recordToolCall('tool_' + i, {});
    }
    expect(() => {
      engine.recordToolCall('tool_5', {});
    }).toThrowError(AgentCircuitTrippedError);
  });
});
