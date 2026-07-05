# Security Policy

## Supported Versions

We actively maintain and provide security patches for the following versions of `agent-breaker`:

| Version | Supported          |
| ------- | ------------------ |
| 1.x     | :white_check_mark: |
| < 1.0   | :x:                |

## Zero-Dependency Architecture & Supply Chain Security

`agent-breaker` is explicitly architected with **zero runtime dependencies**. We rely exclusively on modern TypeScript and built-in Node.js runtime features. 

This architectural decision eliminates the software supply chain vulnerability vectors common in modern JavaScript ecosystems:
- **No transitive vulnerability bloat**: Zero external packages are installed or loaded at runtime.
- **Immunity to npm supply-chain attacks**: Immune to dependency hijacking, typo-squatting, or malicious package updates.
- **Audit Simplicity**: The entire codebase can be audited in minutes by enterprise security teams.

## Reporting a Vulnerability

We take security and financial protection bugs seriously. If you discover a security vulnerability or a critical bypass in the cost tracking / loop detection logic:

1. **Do NOT open a public GitHub issue.**
2. Please report the vulnerability privately via [GitHub Private Vulnerability Reporting](https://github.com/lalPratheesh/agent-breaker/security/advisories/new) on this repository, or email the maintainer directly.
3. Include a detailed reproduction script or proof-of-concept demonstrating how the budget ceiling or repetition threshold can be bypassed.

### Response SLA
- **Initial Acknowledgment**: Within 24 hours.
- **Triage & Assessment**: Within 48 hours.
- **Patch & Advisory Release**: Within 7 business days for critical financial/security bypasses.
