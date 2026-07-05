import { describe, it, expect, vi } from 'vitest';
import { withCircuitBreaker, CircuitBreaker } from '../src/wrapper';
import { AgentCircuitTrippedError, TripReason } from '../src/errors';
import type { BreakerContext } from '../src/types';

describe('withCircuitBreaker & Middleware Wrapper', () => {
  it('should return normal result when execution completes within budget and rules', async () => {
    const safeAgent = withCircuitBreaker({ maxBudgetUsd: 0.50 }, async (context: BreakerContext, query: string) => {
      context.recordUsage({ inputTokens: 50_000, outputTokens: 5_000 });
      return `Answer for ${query}`;
    });

    const res = await safeAgent('hello');
    expect(res).toBe('Answer for hello');
  });

  it('should catch tripped circuit and return graceful fallback instead of crashing', async () => {
    const fallbackFn = vi.fn((err: AgentCircuitTrippedError) => {
      return { status: 'error', message: 'I need a human to look at this', reason: err.reason };
    });

    const safeAgent = withCircuitBreaker({
      maxBudgetUsd: 0.50,
      fallback: fallbackFn,
    }, async (context: BreakerContext) => {
      // Simulate expensive LLM call blowing through budget
      context.recordUsage({ inputTokens: 300_000, outputTokens: 50_000 });
      return { status: 'success', message: 'Should not reach here' };
    });

    const res = await safeAgent();
    expect(res).toEqual({
      status: 'error',
      message: 'I need a human to look at this',
      reason: TripReason.COST_LIMIT_EXCEEDED,
    });
    expect(fallbackFn).toHaveBeenCalledOnce();
  });

  it('should intercept tool calls automatically using context.wrapTools proxy', async () => {
    const myTools = {
      search_database: vi.fn(async (args: { query: string }) => {
        return `Results for ${args.query}`;
      }),
    };

    const safeAgent = withCircuitBreaker({
      maxConsecutiveRepetitions: 3,
      fallback: (err) => ({ error: err.message, tripped: true }),
    }, async (context: BreakerContext) => {
      const tools = context.wrapTools(myTools);

      // Simulate agent hallucinating and calling the exact same tool 3 times
      await tools.search_database({ query: 'revenue 2026' });
      await tools.search_database({ query: 'revenue 2026' });
      await tools.search_database({ query: 'revenue 2026' }); // Trips here!

      return { error: null, tripped: false };
    });

    const res = await safeAgent();
    expect(res.tripped).toBe(true);
    expect(res.error).toContain('called with identical arguments 3 times consecutively');
    expect(myTools.search_database).toHaveBeenCalledTimes(2); // 3rd call intercepted before execution!
  });

  it('should trigger onTrip and onWarning event callbacks', async () => {
    const onTrip = vi.fn();
    const onWarning = vi.fn();

    const safeAgent = withCircuitBreaker({
      maxConsecutiveRepetitions: 3,
      onTrip,
      onWarning,
      fallback: () => 'fallback-value',
    }, async (context) => {
      context.recordToolCall('db', { id: 1 });
      context.recordToolCall('db', { id: 1 }); // triggers warning on 2nd streak
      context.recordToolCall('db', { id: 1 }); // trips on 3rd streak
      return 'ok';
    });

    const res = await safeAgent();
    expect(res).toBe('fallback-value');
    expect(onWarning).toHaveBeenCalledTimes(1);
    expect(onTrip).toHaveBeenCalledTimes(1);
  });
});
