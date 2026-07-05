import { AgentCircuitTrippedError, TripReason } from './errors';
import type { ToolCallRecord } from './types';

/**
 * Deterministically stringifies any JavaScript value.
 * Recursively sorts object keys so that { a: 1, b: 2 } and { b: 2, a: 1 } generate identical strings.
 */
export function deterministicStringify(val: any): string {
  if (val === null || val === undefined) return String(val);
  const type = typeof val;
  if (type === 'number' || type === 'boolean' || type === 'string') {
    return JSON.stringify(val);
  }
  if (type === 'bigint') {
    return `"${val.toString()}n"`;
  }
  if (typeof val === 'function') {
    return '"[Function]"';
  }
  if (Array.isArray(val)) {
    return `[${val.map(deterministicStringify).join(',')}]`;
  }
  if (type === 'object') {
    if (val instanceof Date) {
      return `"${val.toISOString()}"`;
    }
    if (val instanceof RegExp) {
      return `"${val.toString()}"`;
    }
    const keys = Object.keys(val).sort();
    const props = keys.map((key) => `${JSON.stringify(key)}:${deterministicStringify(val[key])}`);
    return `{${props.join(',')}}`;
  }
  return String(val);
}

/**
 * Tracks tool invocations and detects runaway loops (consecutive identical calls, cyclic loops, and call ceilings).
 */
export class RepetitionEngine {
  private history: ToolCallRecord[] = [];
  private maxConsecutive: number;
  private maxCyclic?: number;
  private maxTotalCalls?: number;
  private onWarning?: (message: string) => void;

  constructor(options?: {
    maxConsecutiveRepetitions?: number;
    maxCyclicRepetitions?: number;
    maxTotalToolCalls?: number;
    onWarning?: (message: string) => void;
  }) {
    this.maxConsecutive = options?.maxConsecutiveRepetitions ?? 3;
    this.maxCyclic = options?.maxCyclicRepetitions;
    this.maxTotalCalls = options?.maxTotalToolCalls;
    this.onWarning = options?.onWarning;
  }

  /**
   * Records a tool call, computes deterministic hash, updates streak, and checks loop rules.
   * @throws {AgentCircuitTrippedError} if any repetition or call limit rule is violated.
   */
  recordToolCall(toolName: string, args: any): ToolCallRecord {
    // Check total call ceiling
    if (this.maxTotalCalls !== undefined && this.history.length >= this.maxTotalCalls) {
      throw new AgentCircuitTrippedError(
        TripReason.MAX_TOOL_CALLS_EXCEEDED,
        `Behavioral circuit breaker tripped! Total tool invocations (${this.history.length + 1}) exceeded limit of ${this.maxTotalCalls}.`,
        { lastToolCall: this.getLastCall() }
      );
    }

    const argHash = deterministicStringify(args);
    const lastRecord = this.getLastCall();

    let streak = 1;
    if (lastRecord && lastRecord.toolName === toolName && lastRecord.argHash === argHash) {
      streak = lastRecord.consecutiveStreak + 1;
    }

    const record: ToolCallRecord = {
      toolName,
      args,
      argHash,
      timestamp: Date.now(),
      consecutiveStreak: streak,
    };

    this.history.push(record);

    // Warning hook before tripping
    if (streak === this.maxConsecutive - 1 && streak > 1 && this.onWarning) {
      this.onWarning(`Warning: Tool '${toolName}' called with identical arguments ${streak} times in a row.`);
    }

    // Check consecutive repetition limit
    if (streak >= this.maxConsecutive) {
      throw new AgentCircuitTrippedError(
        TripReason.REPETITION_LIMIT_EXCEEDED,
        `Behavioral circuit breaker tripped! Tool '${toolName}' called with identical arguments ${streak} times consecutively. Agent appears stuck in an infinite retry loop.`,
        { lastToolCall: record }
      );
    }

    // Check cyclic loop limit if configured
    if (this.maxCyclic !== undefined && this.maxCyclic > 0) {
      this.checkCyclicLoops();
    }

    return record;
  }

  /**
   * Detects repeating alternating patterns in the recent tool call history
   * (e.g., A -> B -> A -> B -> A -> B).
   */
  private checkCyclicLoops(): void {
    const len = this.history.length;
    // Check cycle lengths from 2 up to 5
    for (let cycleLen = 2; cycleLen <= 5; cycleLen++) {
      if (len < cycleLen * 2) continue;

      // The candidate sequence is the last `cycleLen` items
      const pattern = this.history.slice(len - cycleLen);
      const patternKey = pattern.map((r) => `${r.toolName}:${r.argHash}`).join('|');

      let count = 1;
      let idx = len - cycleLen * 2;
      while (idx >= 0) {
        const prevSlice = this.history.slice(idx, idx + cycleLen);
        const prevKey = prevSlice.map((r) => `${r.toolName}:${r.argHash}`).join('|');
        if (prevKey === patternKey) {
          count++;
          idx -= cycleLen;
        } else {
          break;
        }
      }

      if (count >= this.maxCyclic!) {
        const toolNames = pattern.map((r) => r.toolName).join(' -> ');
        throw new AgentCircuitTrippedError(
          TripReason.CYCLIC_LOOP_DETECTED,
          `Behavioral circuit breaker tripped! Cyclic tool invocation pattern detected (${toolNames}) repeating ${count} times.`,
          { lastToolCall: this.getLastCall() }
        );
      }
    }
  }

  getLastCall(): ToolCallRecord | undefined {
    return this.history[this.history.length - 1];
  }

  getHistory(): ToolCallRecord[] {
    return [...this.history];
  }

  getCount(): number {
    return this.history.length;
  }
}
