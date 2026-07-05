# Contributing to agent-breaker ⚡🛡️

Thank you for your interest in contributing to `agent-breaker`! We welcome pull requests, bug reports, and feature requests.

## Development Setup

1. **Fork and clone the repository**:
   ```bash
   git clone https://github.com/lalPratheesh/agent-breaker.git
   cd agent-breaker
   ```

2. **Install development dependencies**:
   ```bash
   npm install
   ```

3. **Run the test suite**:
   We use Vitest for lightning-fast unit testing. Ensure 100% test pass rate before submitting a PR:
   ```bash
   npm test
   ```

4. **Run the demo simulation**:
   Verify that your changes work in simulated agent loops:
   ```bash
   npm run demo
   ```

5. **Build the package**:
   ```bash
   npm run build
   ```

## Design Philosophy

When submitting code changes, please adhere to our core principles:
- **Zero Runtime Dependencies**: Do not add external runtime dependencies to `package.json`. If a feature requires utility functions (like hashing or formatting), implement it cleanly using modern TypeScript/Node.js built-ins.
- **Graceful Degradation**: Never throw uncaught exceptions that could crash a server or worker. Always route circuit breaker events through `AgentCircuitTrippedError` and the fallback handler.
- **Type Safety**: Maintain strict TypeScript typing without using `any` unless explicitly wrapping generic tool arguments.
