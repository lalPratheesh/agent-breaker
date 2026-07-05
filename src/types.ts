import type { AgentCircuitTrippedError } from './errors';

/**
 * Pricing schedule per 1M tokens in USD.
 */
export interface ModelPricing {
  /** Cost per 1M input (prompt) tokens in USD */
  inputPer1M: number;
  /** Cost per 1M output (completion) tokens in USD */
  outputPer1M: number;
}

/**
 * Token usage report from an LLM call.
 */
export interface TokenUsage {
  /** Number of input/prompt tokens consumed */
  inputTokens: number;
  /** Number of output/completion tokens consumed */
  outputTokens: number;
  /** Name of the model used (optional, defaults to session model) */
  model?: string;
}

/**
 * Record of an individual tool call intercepted by the breaker.
 */
export interface ToolCallRecord {
  /** Name of the tool invoked */
  toolName: string;
  /** Raw arguments passed to the tool */
  args: any;
  /** Deterministic JSON hash of the arguments */
  argHash: string;
  /** Timestamp when the tool was called */
  timestamp: number;
  /** Current streak of consecutive identical calls (toolName + argHash) */
  consecutiveStreak: number;
}

/**
 * Real-time financial and behavioral statistics tracked during the session.
 */
export interface BreakerStats {
  /** Total cost accumulated in USD */
  totalCostUsd: number;
  /** Total input tokens consumed across all calls */
  totalInputTokens: number;
  /** Total output tokens consumed across all calls */
  totalOutputTokens: number;
  /** Total number of LLM requests recorded */
  requestCount: number;
  /** Total number of tool calls recorded */
  toolCallCount: number;
  /** Audit history of all tool calls made in this session */
  toolHistory: ToolCallRecord[];
  /** Whether the circuit breaker has been tripped */
  isTripped: boolean;
}

/**
 * Configuration options for the circuit breaker wrapper.
 */
export interface CircuitBreakerOptions<TResult = any> {
  /**
   * Maximum budget in USD for this execution session (e.g., 0.50).
   * If exceeded, the breaker trips with COST_LIMIT_EXCEEDED.
   */
  maxBudgetUsd?: number;

  /**
   * Maximum allowed consecutive identical tool calls (same tool name + identical args).
   * Defaults to 3. If exceeded, the breaker trips with REPETITION_LIMIT_EXCEEDED.
   */
  maxConsecutiveRepetitions?: number;

  /**
   * Maximum allowed repeating cycles in a sliding window (e.g., A -> B -> A -> B -> A -> B).
   * If exceeded, the breaker trips with CYCLIC_LOOP_DETECTED.
   */
  maxCyclicRepetitions?: number;

  /**
   * Maximum total tool calls allowed across the entire session.
   * Useful for preventing unbounded exploration loops.
   */
  maxTotalToolCalls?: number;

  /**
   * Maximum execution timeout in milliseconds.
   */
  timeoutMs?: number;

  /**
   * Default LLM model identifier for calculating token costs (e.g., 'gpt-4o').
   */
  model?: string;

  /**
   * Custom pricing schedule per 1M tokens to override or add to built-in models.
   */
  customPricing?: Record<string, ModelPricing>;

  /**
   * Graceful fallback handler invoked when the circuit trips.
   * Instead of crashing or throwing an unhandled exception, the wrapper will return
   * the result of this function.
   */
  fallback?: (error: AgentCircuitTrippedError, context: BreakerContext) => TResult | Promise<TResult>;

  /**
   * Event hook triggered when the circuit breaker trips.
   */
  onTrip?: (error: AgentCircuitTrippedError, context: BreakerContext) => void;

  /**
   * Event hook triggered when a warning condition occurs (e.g., approaching budget limit or repetition streak = 2).
   */
  onWarning?: (message: string, context: BreakerContext) => void;
}

/**
 * Middleware proxy object passed into the wrapped agent function.
 * Allows the agent loop to record tokens, wrap tools, and inspect stats.
 */
export interface BreakerContext {
  /**
   * Record token usage from an LLM response and check against the budget.
   * @throws {AgentCircuitTrippedError} if the cost limit is exceeded.
   */
  recordUsage(usage: TokenUsage): { costUsd: number; totalCostUsd: number };

  /**
   * Record a tool invocation and check against repetition / loop rules.
   * @throws {AgentCircuitTrippedError} if a repetition or call limit is exceeded.
   */
  recordToolCall(toolName: string, args: any): ToolCallRecord;

  /**
   * Wrap a single tool function so that invocations are automatically recorded and checked.
   */
  wrapTool<TArgs extends any[], TReturn>(
    toolName: string,
    toolFn: (...args: TArgs) => TReturn
  ): (...args: TArgs) => TReturn;

  /**
   * Wrap an object map of tool functions (e.g., OpenAI or Vercel AI SDK tools)
   * with automatic circuit breaker interception.
   */
  wrapTools<TTools extends Record<string, any>>(tools: TTools): TTools;

  /**
   * Manually trip the circuit breaker.
   * @throws {AgentCircuitTrippedError}
   */
  trip(reason: string, message?: string): never;

  /** Read-only real-time statistics for this session */
  readonly stats: BreakerStats;
}
