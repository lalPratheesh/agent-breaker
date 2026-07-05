import { CostTracker } from './cost-tracker';
import { AgentCircuitTrippedError, TripReason } from './errors';
import { RepetitionEngine } from './repetition-engine';
import type {
  BreakerContext,
  BreakerStats,
  CircuitBreakerOptions,
  TokenUsage,
  ToolCallRecord,
} from './types';

/**
 * Stateful circuit breaker session manager.
 * Orchestrates CostTracker and RepetitionEngine and provides the BreakerContext proxy.
 */
export class CircuitBreaker {
  readonly costTracker: CostTracker;
  readonly repetitionEngine: RepetitionEngine;
  private isTrippedState = false;
  private tripError?: AgentCircuitTrippedError;
  readonly options: CircuitBreakerOptions;

  constructor(options: CircuitBreakerOptions = {}) {
    this.options = options;
    this.costTracker = new CostTracker({
      model: options.model,
      customPricing: options.customPricing,
      maxBudgetUsd: options.maxBudgetUsd,
      onWarning: (msg) => options.onWarning?.(msg, this.getContext()),
    });
    this.repetitionEngine = new RepetitionEngine({
      maxConsecutiveRepetitions: options.maxConsecutiveRepetitions,
      maxCyclicRepetitions: options.maxCyclicRepetitions,
      maxTotalToolCalls: options.maxTotalToolCalls,
      onWarning: (msg) => options.onWarning?.(msg, this.getContext()),
    });
  }

  /**
   * Returns the BreakerContext middleware proxy for this session.
   */
  getContext(): BreakerContext {
    const breaker = this;
    return {
      recordUsage(usage: TokenUsage) {
        if (breaker.isTrippedState) {
          throw breaker.tripError!;
        }
        try {
          return breaker.costTracker.recordUsage(usage);
        } catch (err) {
          if (err instanceof AgentCircuitTrippedError) {
            breaker.handleTrip(err);
          }
          throw err;
        }
      },
      recordToolCall(toolName: string, args: any): ToolCallRecord {
        if (breaker.isTrippedState) {
          throw breaker.tripError!;
        }
        try {
          return breaker.repetitionEngine.recordToolCall(toolName, args);
        } catch (err) {
          if (err instanceof AgentCircuitTrippedError) {
            const errWithStats = new AgentCircuitTrippedError(
              err.reason,
              err.message,
              {
                stats: breaker.getStats(),
                lastToolCall: breaker.repetitionEngine.getLastCall(),
                costUsd: breaker.costTracker.getTotalCost(),
              }
            );
            breaker.handleTrip(errWithStats);
            throw errWithStats;
          }
          throw err;
        }
      },
      wrapTool(toolName, toolFn) {
        const ctx = this;
        return ((...args: any[]) => {
          const recordArgs = args.length === 1 ? args[0] : args;
          ctx.recordToolCall(toolName, recordArgs);
          return (toolFn as any)(...args);
        }) as any;
      },
      wrapTools(tools) {
        const ctx = this;
        return new Proxy(tools, {
          get(target, prop, receiver) {
            const orig = Reflect.get(target, prop, receiver);
            if (typeof orig === 'function' && typeof prop === 'string') {
              return (...args: any[]) => {
                const recordArgs = args.length === 1 ? args[0] : args;
                ctx.recordToolCall(prop, recordArgs);
                return (orig as any).apply(target, args);
              };
            }
            return orig;
          },
        });
      },
      trip(reason: string, message?: string): never {
        const err = new AgentCircuitTrippedError(
          reason || TripReason.MANUAL_TRIP,
          message || `Circuit breaker manually tripped: ${reason}`,
          { stats: breaker.getStats(), costUsd: breaker.costTracker.getTotalCost() }
        );
        breaker.handleTrip(err);
        throw err;
      },
      get stats(): BreakerStats {
        return breaker.getStats();
      },
    };
  }

  handleTrip(error: AgentCircuitTrippedError): void {
    if (!this.isTrippedState) {
      this.isTrippedState = true;
      this.tripError = error;
      if (this.options.onTrip) {
        try {
          this.options.onTrip(error, this.getContext());
        } catch {
          // Ignore errors in user event listeners
        }
      }
    }
  }

  getStats(): BreakerStats {
    return {
      totalCostUsd: this.costTracker.getTotalCost(),
      totalInputTokens: this.costTracker.getTotalInputTokens(),
      totalOutputTokens: this.costTracker.getTotalOutputTokens(),
      requestCount: this.costTracker.getRequestCount(),
      toolCallCount: this.repetitionEngine.getCount(),
      toolHistory: this.repetitionEngine.getHistory(),
      isTripped: this.isTrippedState,
    };
  }

  isTripped(): boolean {
    return this.isTrippedState;
  }
}

/**
 * Universal higher-order function that wraps any asynchronous agent logic.
 * Safely catches tripped circuit breaker errors and returns a graceful fallback response
 * instead of crashing the server or worker.
 */
export function withCircuitBreaker<TArgs extends any[], TResult>(
  options: CircuitBreakerOptions<TResult>,
  agentFn: (context: BreakerContext, ...args: TArgs) => Promise<TResult> | TResult
): (...args: TArgs) => Promise<TResult> {
  return async (...args: TArgs): Promise<TResult> => {
    const breaker = new CircuitBreaker(options);
    const context = breaker.getContext();

    let timer: NodeJS.Timeout | undefined;
    const timeoutPromise = new Promise<never>((_, reject) => {
      if (options.timeoutMs !== undefined && options.timeoutMs > 0) {
        timer = setTimeout(() => {
          const err = new AgentCircuitTrippedError(
            TripReason.TIMEOUT,
            `Agent execution exceeded timeout of ${options.timeoutMs}ms`,
            { stats: breaker.getStats(), costUsd: context.stats.totalCostUsd }
          );
          breaker.handleTrip(err);
          reject(err);
        }, options.timeoutMs);
      }
    });

    try {
      const execPromise = Promise.resolve().then(() => agentFn(context, ...args));
      const result = options.timeoutMs
        ? await Promise.race([execPromise, timeoutPromise])
        : await execPromise;
      if (timer) clearTimeout(timer);
      return result;
    } catch (error: any) {
      if (timer) clearTimeout(timer);

      if (error instanceof AgentCircuitTrippedError) {
        if (options.fallback) {
          return await Promise.resolve(options.fallback(error, context));
        }
        // Graceful default fallback object if no custom fallback provided
        return {
          status: 'error',
          error: 'AgentCircuitTripped',
          reason: error.reason,
          message: error.message,
          stats: error.stats || context.stats,
        } as unknown as TResult;
      }

      // Re-throw unexpected runtime exceptions not caused by circuit breaker tripping
      throw error;
    }
  };
}
