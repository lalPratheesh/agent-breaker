import { withCircuitBreaker, BreakerContext, TripReason } from '../src/index';

console.log('================================================================');
console.log('      agent-breaker: The Financial & Behavioral Breaker        ');
console.log('================================================================\n');

// -----------------------------------------------------------------------------
// Scenario 1: The Database Retry Runaway Loop (Behavioral Breaker)
// -----------------------------------------------------------------------------
async function demoBehavioralBreaker() {
  console.log('--- Scenario 1: Database Retry Runaway Loop ---');
  console.log('Simulating an agent that gets a database error and retries the exact same query 50 times...\n');

  // Define our simulated database tool
  const rawTools = {
    search_database: async (args: { query: string }) => {
      console.log(`  [Tool Executing] search_database({ query: "${args.query}" })`);
      // Simulate a generic database timeout/error
      return { error: '500 Internal Server Error: Database locked' };
    },
  };

  // Wrap agent logic with our circuit breaker
  const runAgent = withCircuitBreaker({
    maxConsecutiveRepetitions: 3, // Trip after 3 identical tool invocations
    fallback: (err, context) => {
      console.log(`\n  🚨 [CIRCUIT TRIPPED] Reason: ${err.reason}`);
      console.log(`  🚨 [ERROR MESSAGE] ${err.message}`);
      console.log(`  🛡️ [GRACEFUL FALLBACK] Returning safe response to user instead of crashing!\n`);
      return {
        status: 'error',
        message: 'I need a human to look at this. Database appears unresponsive and agent entered retry loop.',
        audit: context.stats,
      };
    },
  }, async (context: BreakerContext) => {
    // Proxy wrap the tools so invocations are automatically tracked and checked
    const tools = context.wrapTools(rawTools);

    // Simulate agent in a while loop trying to get data
    let attempt = 1;
    while (true) {
      console.log(`Agent Loop Iteration #${attempt}: Calling search_database...`);
      await tools.search_database({ query: 'revenue 2026' });
      attempt++;
    }
  });

  const result = await runAgent();
  console.log('Final Result Returned to Client:', JSON.stringify(result, null, 2));
  console.log('\n----------------------------------------------------------------\n');
}

// -----------------------------------------------------------------------------
// Scenario 2: The Financial Blowout (Cost Ceiling Breaker)
// -----------------------------------------------------------------------------
async function demoFinancialBreaker() {
  console.log('--- Scenario 2: Financial Blowout (Cost Ceiling Breaker) ---');
  console.log('Simulating an agent session with a strict maxBudgetUsd = $0.50 ceiling...\n');

  const runAgent = withCircuitBreaker({
    maxBudgetUsd: 0.50, // 50 cents ceiling
    model: 'gpt-4o', // $2.50/1M input, $10.00/1M output
    onWarning: (msg) => console.log(`  ⚠️ [BUDGET WARNING] ${msg}`),
    fallback: (err, context) => {
      console.log(`\n  🚨 [CIRCUIT TRIPPED] Reason: ${err.reason}`);
      console.log(`  🚨 [ERROR MESSAGE] ${err.message}`);
      console.log(`  🛡️ [GRACEFUL FALLBACK] Stopping execution before blowing up your OpenAI bill!\n`);
      return {
        status: 'error',
        message: 'Session cost ceiling ($0.50) reached. Please upgrade your budget or review prompt efficiency.',
        costUsd: context.stats.totalCostUsd,
      };
    },
  }, async (context: BreakerContext) => {
    // Step 1: Normal LLM call ($0.25)
    console.log('Step 1: Agent processes initial prompt (100k prompt tokens)...');
    context.recordUsage({ inputTokens: 100_000, outputTokens: 0 });
    console.log(`  Current Session Cost: $${context.stats.totalCostUsd.toFixed(4)}\n`);

    // Step 2: Agent generates a large analysis ($0.20) -> total $0.45 (Triggers 80% warning!)
    console.log('Step 2: Agent generates deep analysis (80k prompt tokens)...');
    context.recordUsage({ inputTokens: 80_000, outputTokens: 0 });
    console.log(`  Current Session Cost: $${context.stats.totalCostUsd.toFixed(4)}\n`);

    // Step 3: Agent tries another massive call ($0.25) -> would exceed $0.50! Breaker trips!
    console.log('Step 3: Agent attempts recursive summarization (100k prompt tokens)...');
    context.recordUsage({ inputTokens: 100_000, outputTokens: 0 });

    return { status: 'success', message: 'Should not reach here' };
  });

  const result = await runAgent();
  console.log('Final Result Returned to Client:', JSON.stringify(result, null, 2));
  console.log('\n----------------------------------------------------------------\n');
}

// -----------------------------------------------------------------------------
// Scenario 3: Successful Agent Execution (Within Budget & Rules)
// -----------------------------------------------------------------------------
async function demoSuccessfulExecution() {
  console.log('--- Scenario 3: Successful Normal Execution ---');
  console.log('Simulating a well-behaved agent completing a task within budget and without loops...\n');

  const runAgent = withCircuitBreaker({
    maxBudgetUsd: 0.50,
    maxConsecutiveRepetitions: 3,
  }, async (context: BreakerContext) => {
    const tools = context.wrapTools({
      get_user: async (id: number) => ({ id, name: 'Alice' }),
      get_orders: async (userId: number) => ([{ orderId: 101, amount: 49.99 }]),
    });

    console.log('Agent calls get_user(1)...');
    const user = await tools.get_user(1);
    context.recordUsage({ inputTokens: 10_000, outputTokens: 500 });

    console.log('Agent calls get_orders(1)...');
    const orders = await tools.get_orders(user.id);
    context.recordUsage({ inputTokens: 15_000, outputTokens: 1_000 });

    console.log(`  Session Cost: $${context.stats.totalCostUsd.toFixed(4)} | Tool Calls: ${context.stats.toolCallCount}\n`);
    return { status: 'success', data: { user, orders }, audit: context.stats };
  });

  const result = await runAgent();
  console.log('Final Result Returned to Client:', JSON.stringify(result, null, 2));
  console.log('\n================================================================');
}

async function main() {
  await demoBehavioralBreaker();
  await demoFinancialBreaker();
  await demoSuccessfulExecution();
}

main().catch(console.error);
