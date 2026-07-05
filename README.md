# agent-breaker ⚡🛡️

**The Financial & Behavioral Circuit Breaker for LLM Agents.**

> A zero-dependency TypeScript library that wraps any asynchronous agent function. It acts as a middleware proxy that tracks state across execution loops to prevent runaway API costs ($500 overnight bills) and infinite hallucination loops.

---

## 🛑 The Problem

Agentic loops (where an LLM autonomously calls tools in a while loop) are prone to runaway execution. Common failure modes include:
1. **The Retry Trap**: An agent calls a database tool, gets a generic error, and retries the exact same query 50 times because it doesn't know what else to do.
2. **The Financial Blowout**: An agent gets stuck in a recursive summarization loop, burning through hundreds of thousands of tokens. You only find out when you check your **$500 OpenAI bill** the next morning.
3. **Server Crashes**: Unhandled exceptions or hard timeouts crash your API server or background worker.

---

## 💡 The Solution: `agent-breaker`

`agent-breaker` provides a universal wrapper and middleware proxy that tracks state across your agent execution loop:

- 💰 **Cost Ceilings (`maxBudgetUsd`)**: Intercepts LLM token usage stats and multiplies them by known model costs. If the session exceeds your dollar budget (e.g., `$0.50`), it cuts the loop immediately.
- 🔁 **Repetition Detection**: Deterministically hashes tool names and arguments. If it detects the agent using the exact same tool with identical arguments three times in a row (e.g., `search_database({ query: "revenue 2026" })`), it assumes the agent is hallucinating in an infinite loop and trips the breaker.
- 🛡️ **Graceful Degradation**: Instead of crashing the app or throwing unhandled errors, it catches the runaway loop and returns an `AgentCircuitTrippedError`, allowing you to return a fallback response to the user (e.g., *"I need a human to look at this"*).
- 📦 **Zero Runtime Dependencies**: Built from the ground up with standard TypeScript/Node.js and an ultra-fast internal deterministic JSON hasher.

---

## 🚀 Installation

```bash
npm install agent-breaker
```

---

## ⚡ Quickstart

### 1. Wrapping an Agent Function with Graceful Fallback

Use `withCircuitBreaker` to wrap any async agent function. When the circuit breaker trips (either due to cost or repetition), your `fallback` handler is executed instead of crashing!

```typescript
import { withCircuitBreaker, BreakerContext } from 'agent-breaker';

// 1. Define your agent logic wrapped in the circuit breaker
const runSafeAgent = withCircuitBreaker({
  maxBudgetUsd: 0.50,               // $0.50 session cost ceiling
  maxConsecutiveRepetitions: 3,     // Trip after 3 consecutive identical tool calls
  model: 'gpt-4o',                  // Default model for token pricing
  fallback: (error, context) => {   // Graceful degradation handler!
    console.warn(`[CIRCUIT TRIPPED] Reason: ${error.reason}`);
    return {
      status: 'error',
      message: 'I need a human to look at this. An autonomous loop or cost ceiling was triggered.',
      costUsd: context.stats.totalCostUsd,
    };
  },
}, async (context: BreakerContext, userQuery: string) => {
  // Your agent loop goes here!
  // ...
});
```

### 2. Automatic Tool Interception via Proxy (`context.wrapTools`)

Instead of manually checking tool calls, pass your tools object through `context.wrapTools()`. It uses a JavaScript Proxy to automatically record invocations, hash arguments, and check repetition rules before executing!

```typescript
const myTools = {
  search_database: async (args: { query: string }) => {
    // Database logic...
    return `Results for ${args.query}`;
  },
  send_email: async (args: { to: string; subject: string }) => {
    // Email logic...
    return 'Sent';
  },
};

const runAgent = withCircuitBreaker({
  maxConsecutiveRepetitions: 3,
}, async (context: BreakerContext) => {
  // Wrap tools with automatic circuit breaker interception
  const tools = context.wrapTools(myTools);

  // If the LLM calls tools.search_database({ query: "test" }) 3 times consecutively,
  // the 3rd invocation is intercepted and trips the breaker before executing!
  await tools.search_database({ query: "test" });
  await tools.search_database({ query: "test" });
  await tools.search_database({ query: "test" }); // 💥 Trips breaker!
});
```

### 3. Tracking LLM Token Usage (`context.recordUsage`)

Record token usage returned by your LLM provider (OpenAI, Anthropic, Gemini, Vercel AI SDK). The Cost Tracker calculates dollar costs using built-in pricing tables or your custom overrides.

```typescript
const runAgent = withCircuitBreaker({
  maxBudgetUsd: 0.50,
  model: 'gpt-4o', // Built-in: $2.50/1M input, $10.00/1M output
  onWarning: (msg) => console.log(`[BUDGET WARNING] ${msg}`), // Alerts at 50% & 80%
}, async (context: BreakerContext) => {
  // After calling OpenAI / Anthropic / Gemini:
  context.recordUsage({
    inputTokens: 120_000,
    outputTokens: 15_000,
    model: 'gpt-4o', // Optional: override model per call
  });

  console.log(`Current cost: $${context.stats.totalCostUsd.toFixed(4)}`);
});
```

---

## 🧠 Core Modules

### 1. The Cost Tracker
- Built-in pricing database for **OpenAI** (`gpt-4o`, `gpt-4o-mini`, `gpt-4-turbo`, `o1`, `o3-mini`), **Anthropic** (`claude-3-5-sonnet`, `claude-3-opus`, `claude-3-haiku`), and **Google Gemini** (`gemini-1.5-pro`, `gemini-1.5-flash`, `gemini-2.5-pro`).
- Supports prefix/substring matching (e.g., `'gpt-4o-2024-08-06'` automatically maps to `'gpt-4o'` pricing).
- Supports custom pricing overrides via `customPricing`.
- Triggers automatic warnings at **50%** and **80%** of budget limit.
- Trips breaker with `COST_LIMIT_EXCEEDED` when accumulated cost reaches `maxBudgetUsd`.

### 2. The Repetition Engine
- **Deterministic Argument Hashing**: Recursively sorts object keys so `{ query: "a", limit: 10 }` and `{ limit: 10, query: "a" }` produce identical hashes.
- **Consecutive Repetition Detection**: Detects when an agent gets stuck retrying the exact same tool call (default: `3` consecutive calls -> trips with `REPETITION_LIMIT_EXCEEDED`).
- **Cyclic Loop Detection** *(Advanced)*: Detects alternating ping-pong loops (e.g., `A -> B -> A -> B -> A -> B`) via sliding window sequence matching (`maxCyclicRepetitions`).
- **Total Call Ceiling** *(Advanced)*: Enforces an upper limit on total tool calls across the session (`maxTotalToolCalls`) to prevent unbounded exploration.

### 3. The Breaker Wrapper (`withCircuitBreaker`)
- Higher-order function wrapping your async agent logic.
- Maintains clean session isolation.
- Catches `AgentCircuitTrippedError` and executes your custom `fallback` handler, returning a graceful response without crashing server processes.

---

## 📊 API Reference

### `CircuitBreakerOptions<TResult>`

| Option | Type | Default | Description |
| :--- | :--- | :--- | :--- |
| `maxBudgetUsd` | `number` | `undefined` | Maximum dollar budget in USD (e.g., `0.50`). |
| `maxConsecutiveRepetitions` | `number` | `3` | Max consecutive identical tool calls allowed. |
| `maxCyclicRepetitions` | `number` | `undefined` | Max repeating cycles allowed in sliding window. |
| `maxTotalToolCalls` | `number` | `undefined` | Max total tool calls allowed per session. |
| `timeoutMs` | `number` | `undefined` | Execution timeout in milliseconds. |
| `model` | `string` | `'gpt-4o'` | Default model identifier for token cost calculation. |
| `customPricing` | `Record<string, ModelPricing>` | `{}` | Custom pricing schedules (`inputPer1M`, `outputPer1M`). |
| `fallback` | `Function` | `defaultFallback` | Graceful degradation handler when circuit trips. |
| `onTrip` | `Function` | `undefined` | Event listener invoked when breaker trips. |
| `onWarning` | `Function` | `undefined` | Event listener invoked on budget warnings / streaks. |

### `BreakerContext`
The proxy object passed as the first argument to your wrapped agent function:
- `context.recordUsage(usage)`: Track tokens and compute USD cost.
- `context.recordToolCall(toolName, args)`: Track tool call and check loop rules.
- `context.wrapTool(toolName, fn)`: Wrap a single tool function.
- `context.wrapTools(toolsObject)`: Proxy-wrap an object/record of tool functions.
- `context.trip(reason, message)`: Manually trip the circuit breaker.
- `context.stats`: Read-only getter for real-time audit statistics (`totalCostUsd`, `toolCallCount`, `toolHistory`, `isTripped`).

---

## 🧪 Testing & Demonstration

Run the comprehensive unit test suite:
```bash
npm test
```

Run the real-world agent loop simulation demo:
```bash
npm run demo
```

---

## 📜 License
MIT
