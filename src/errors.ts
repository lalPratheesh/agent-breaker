import type { BreakerStats, ToolCallRecord } from './types';

/**
 * Reasons why the circuit breaker tripped.
 */
export enum TripReason {
  /** Session exceeded the maxBudgetUsd ceiling */
  COST_LIMIT_EXCEEDED = 'COST_LIMIT_EXCEEDED',
  /** Agent invoked the exact same tool with identical arguments repeatedly */
  REPETITION_LIMIT_EXCEEDED = 'REPETITION_LIMIT_EXCEEDED',
  /** Agent entered a repeating cyclic ping-pong loop (e.g., A -> B -> A -> B) */
  CYCLIC_LOOP_DETECTED = 'CYCLIC_LOOP_DETECTED',
  /** Total number of tool invocations exceeded maxTotalToolCalls */
  MAX_TOOL_CALLS_EXCEEDED = 'MAX_TOOL_CALLS_EXCEEDED',
  /** Breaker was manually tripped via context.trip() */
  MANUAL_TRIP = 'MANUAL_TRIP',
  /** Agent execution exceeded the configured timeoutMs */
  TIMEOUT = 'TIMEOUT',
}

/**
 * Custom error thrown when the agent circuit breaker is tripped.
 * This error is safely caught by withCircuitBreaker to return a graceful fallback response.
 */
export class AgentCircuitTrippedError extends Error {
  readonly reason: TripReason | string;
  readonly stats?: BreakerStats;
  readonly lastToolCall?: ToolCallRecord;
  readonly costUsd?: number;

  constructor(
    reason: TripReason | string,
    message: string,
    options?: {
      stats?: BreakerStats;
      lastToolCall?: ToolCallRecord;
      costUsd?: number;
    }
  ) {
    super(message);
    this.name = 'AgentCircuitTrippedError';
    this.reason = reason;
    this.stats = options?.stats;
    this.lastToolCall = options?.lastToolCall;
    this.costUsd = options?.costUsd;

    // Restore prototype chain for TypeScript/ES6 class extension
    Object.setPrototypeOf(this, AgentCircuitTrippedError.prototype);
  }
}
