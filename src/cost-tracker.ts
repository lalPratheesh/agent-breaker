import { AgentCircuitTrippedError, TripReason } from './errors';
import type { ModelPricing, TokenUsage } from './types';

/**
 * Built-in pricing schedule per 1M tokens in USD for popular LLM models.
 */
export const BUILTIN_PRICING: Record<string, ModelPricing> = {
  // OpenAI Models
  'gpt-4o': { inputPer1M: 2.50, outputPer1M: 10.00 },
  'gpt-4o-2024-08-06': { inputPer1M: 2.50, outputPer1M: 10.00 },
  'gpt-4o-2024-11-20': { inputPer1M: 2.50, outputPer1M: 10.00 },
  'gpt-4o-mini': { inputPer1M: 0.15, outputPer1M: 0.60 },
  'gpt-4-turbo': { inputPer1M: 10.00, outputPer1M: 30.00 },
  'gpt-4': { inputPer1M: 30.00, outputPer1M: 60.00 },
  'gpt-3.5-turbo': { inputPer1M: 0.50, outputPer1M: 1.50 },
  'o1': { inputPer1M: 15.00, outputPer1M: 60.00 },
  'o1-mini': { inputPer1M: 1.10, outputPer1M: 4.40 },
  'o3-mini': { inputPer1M: 1.10, outputPer1M: 4.40 },

  // Anthropic Models
  'claude-3-5-sonnet': { inputPer1M: 3.00, outputPer1M: 15.00 },
  'claude-3-5-sonnet-latest': { inputPer1M: 3.00, outputPer1M: 15.00 },
  'claude-3-7-sonnet': { inputPer1M: 3.00, outputPer1M: 15.00 },
  'claude-3-5-haiku': { inputPer1M: 0.80, outputPer1M: 4.00 },
  'claude-3-opus': { inputPer1M: 15.00, outputPer1M: 75.00 },
  'claude-3-haiku': { inputPer1M: 0.25, outputPer1M: 1.25 },

  // Google Gemini Models
  'gemini-1.5-pro': { inputPer1M: 1.25, outputPer1M: 5.00 },
  'gemini-1.5-flash': { inputPer1M: 0.075, outputPer1M: 0.30 },
  'gemini-2.0-flash': { inputPer1M: 0.10, outputPer1M: 0.40 },
  'gemini-2.5-pro': { inputPer1M: 1.25, outputPer1M: 5.00 },
  'gemini-2.5-flash': { inputPer1M: 0.10, outputPer1M: 0.40 },
};

/**
 * Tracks LLM token usage and accumulated financial cost in USD.
 * Enforces maxBudgetUsd ceilings and triggers circuit breaker when blown.
 */
export class CostTracker {
  private totalCostUsd = 0;
  private totalInputTokens = 0;
  private totalOutputTokens = 0;
  private requestCount = 0;
  private pricingMap: Record<string, ModelPricing>;
  private defaultModel: string;
  private maxBudgetUsd?: number;
  private onWarning?: (message: string) => void;
  private warned50 = false;
  private warned80 = false;

  constructor(options?: {
    model?: string;
    customPricing?: Record<string, ModelPricing>;
    maxBudgetUsd?: number;
    onWarning?: (message: string) => void;
  }) {
    this.defaultModel = options?.model || 'gpt-4o';
    this.maxBudgetUsd = options?.maxBudgetUsd;
    this.onWarning = options?.onWarning;
    this.pricingMap = { ...BUILTIN_PRICING, ...(options?.customPricing || {}) };
  }

  /**
   * Resolves the pricing schedule for a given model name.
   * Supports prefix matching (e.g., 'gpt-4o-2024-...' matches 'gpt-4o').
   */
  getPricing(modelName: string): ModelPricing {
    if (this.pricingMap[modelName]) {
      return this.pricingMap[modelName];
    }
    // Prefix / substring matching
    for (const key of Object.keys(this.pricingMap)) {
      if (modelName.startsWith(key) || modelName.includes(key)) {
        return this.pricingMap[key];
      }
    }
    // Default fallback to gpt-4o pricing if unknown model
    return this.pricingMap['gpt-4o'] || { inputPer1M: 2.50, outputPer1M: 10.00 };
  }

  /**
   * Records token usage from an LLM call, computes cost, and checks budget.
   * @throws {AgentCircuitTrippedError} if the cost limit is exceeded.
   */
  recordUsage(usage: TokenUsage): { costUsd: number; totalCostUsd: number } {
    const modelName = usage.model || this.defaultModel;
    const pricing = this.getPricing(modelName);

    const inputCost = (usage.inputTokens / 1_000_000) * pricing.inputPer1M;
    const outputCost = (usage.outputTokens / 1_000_000) * pricing.outputPer1M;
    const callCost = inputCost + outputCost;

    this.totalCostUsd += callCost;
    this.totalInputTokens += usage.inputTokens;
    this.totalOutputTokens += usage.outputTokens;
    this.requestCount++;

    this.checkWarnings();
    this.checkBudget();

    return { costUsd: callCost, totalCostUsd: this.totalCostUsd };
  }

  /**
   * Checks if accumulated cost exceeds the maximum budget.
   * @throws {AgentCircuitTrippedError}
   */
  checkBudget(): void {
    if (this.maxBudgetUsd !== undefined && this.totalCostUsd >= this.maxBudgetUsd) {
      throw new AgentCircuitTrippedError(
        TripReason.COST_LIMIT_EXCEEDED,
        `Financial circuit breaker tripped! Session cost $${this.totalCostUsd.toFixed(4)} exceeded budget ceiling of $${this.maxBudgetUsd.toFixed(4)}.`,
        { costUsd: this.totalCostUsd }
      );
    }
  }

  private checkWarnings(): void {
    if (!this.maxBudgetUsd || !this.onWarning) return;
    const ratio = this.totalCostUsd / this.maxBudgetUsd;
    if (ratio >= 0.8 && !this.warned80) {
      this.warned80 = true;
      this.onWarning(`Warning: Session cost $${this.totalCostUsd.toFixed(4)} has reached 80% of budget limit ($${this.maxBudgetUsd.toFixed(4)}).`);
    } else if (ratio >= 0.5 && !this.warned50) {
      this.warned50 = true;
      this.onWarning(`Warning: Session cost $${this.totalCostUsd.toFixed(4)} has reached 50% of budget limit ($${this.maxBudgetUsd.toFixed(4)}).`);
    }
  }

  getTotalCost(): number {
    return this.totalCostUsd;
  }

  getTotalInputTokens(): number {
    return this.totalInputTokens;
  }

  getTotalOutputTokens(): number {
    return this.totalOutputTokens;
  }

  getRequestCount(): number {
    return this.requestCount;
  }
}
