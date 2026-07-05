import { describe, it, expect } from 'vitest';
import { CostTracker, BUILTIN_PRICING } from '../src/cost-tracker';
import { AgentCircuitTrippedError, TripReason } from '../src/errors';

describe('CostTracker', () => {
  it('should compute costs accurately for built-in models (e.g., gpt-4o)', () => {
    const tracker = new CostTracker({ model: 'gpt-4o' });
    // gpt-4o: $2.50 / 1M input, $10.00 / 1M output
    // 100,000 input tokens = $0.25
    // 10,000 output tokens = $0.10
    // total = $0.35
    const res = tracker.recordUsage({ inputTokens: 100_000, outputTokens: 10_000 });
    expect(res.costUsd).toBeCloseTo(0.35, 4);
    expect(tracker.getTotalCost()).toBeCloseTo(0.35, 4);
    expect(tracker.getTotalInputTokens()).toBe(100_000);
    expect(tracker.getTotalOutputTokens()).toBe(10_000);
    expect(tracker.getRequestCount()).toBe(1);
  });

  it('should support prefix/substring model matching (e.g., gpt-4o-2024-11-20)', () => {
    const tracker = new CostTracker();
    const pricing = tracker.getPricing('gpt-4o-2024-11-20');
    expect(pricing).toEqual(BUILTIN_PRICING['gpt-4o']);
  });

  it('should support custom pricing schedule overrides', () => {
    const tracker = new CostTracker({
      customPricing: {
        'my-custom-model': { inputPer1M: 5.00, outputPer1M: 20.00 },
      },
    });
    const res = tracker.recordUsage({
      model: 'my-custom-model',
      inputTokens: 200_000,
      outputTokens: 50_000,
    });
    // 200k * 5/1M = $1.00, 50k * 20/1M = $1.00 -> total $2.00
    expect(res.costUsd).toBeCloseTo(2.00, 4);
  });

  it('should trip the circuit breaker when cost exceeds maxBudgetUsd ($0.50)', () => {
    const tracker = new CostTracker({ model: 'gpt-4o', maxBudgetUsd: 0.50 });
    // 100k input = $0.25, 10k output = $0.10 -> $0.35 (under budget)
    tracker.recordUsage({ inputTokens: 100_000, outputTokens: 10_000 });
    expect(tracker.getTotalCost()).toBeCloseTo(0.35, 4);

    // Next call adds 100k input ($0.25) -> total becomes $0.60 (exceeds $0.50 ceiling!)
    try {
      tracker.recordUsage({ inputTokens: 100_000, outputTokens: 0 });
      expect.unreachable('Should have thrown AgentCircuitTrippedError');
    } catch (err: any) {
      expect(err).toBeInstanceOf(AgentCircuitTrippedError);
      expect(err.reason).toBe(TripReason.COST_LIMIT_EXCEEDED);
      expect(err.costUsd).toBeCloseTo(0.60, 4);
    }
  });

  it('should trigger warning callbacks at 50% and 80% of budget', () => {
    const warnings: string[] = [];
    const tracker = new CostTracker({
      model: 'gpt-4o',
      maxBudgetUsd: 1.00,
      onWarning: (msg) => warnings.push(msg),
    });

    // Reach $0.50 (50%)
    tracker.recordUsage({ inputTokens: 200_000, outputTokens: 0 });
    expect(warnings.length).toBe(1);
    expect(warnings[0]).toContain('50%');

    // Reach $0.80 (80%)
    tracker.recordUsage({ inputTokens: 120_000, outputTokens: 0 });
    expect(warnings.length).toBe(2);
    expect(warnings[1]).toContain('80%');
  });
});
