# Preceptor

[![CI](https://github.com/0xbuffdev/preceptor/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/0xbuffdev/preceptor/actions/workflows/ci.yml) [![npm version](https://img.shields.io/npm/v/%400xbuff%2Fpreceptor)](https://www.npmjs.com/package/@0xbuff/preceptor) [![License](https://img.shields.io/badge/license-Apache--2.0-blue)](https://github.com/0xbuffdev/preceptor/blob/main/LICENSE) [![Node.js](https://img.shields.io/badge/node-%3E%3D24-blue)](https://github.com/0xbuffdev/preceptor/blob/main/package.json)

Preceptor is an instructional engine for tutors and learning applications. It selects teaching strategies, coordinates optional model assistance and gives applications control over which lesson material and learner context a tutor may use.

The planner works offline without a language model. Applications can supply their own model, lesson source and memory adapters for contextual instruction. Preceptor returns advisory guidance; the host retains authority over assessments, grades and academic progress. The library has no runtime dependencies.

## Installation

Requires Node.js 24 or later and ESM. The first release, `0.0.1`, is being prepared. Once the version is available on npm:

```sh
npm install @0xbuff/preceptor@0.0.1
```

Until then, build and test from source using the development commands below. Pin the version you have tested.

## Quick start

Request a question-led teaching strategy without connecting a model or any tools.

```ts
import { type HostPolicy, planInstruction, POLICY_REVISION } from "@0xbuff/preceptor";

const host: HostPolicy = {
  policyRevision: POLICY_REVISION,
  sessionId: "example",
  mode: "guided_learning",
  grants: [],
  consent: [],
  installed: [],
};

const plan = planInstruction(host, {
  assistance: "plan",
  intent: "question",
});
if (plan.status !== "completed" || plan.strategy !== "question") {
  throw new Error("Expected a question plan");
}
console.log(plan.nextActions[0]?.text);
```

The result contains a fixed teaching prompt and the effective capability set. A generative request without a model returns an explicit unavailable result. To generate advice, pass a `ModelPort` to `runInstruction`; see the [model example](https://github.com/0xbuffdev/preceptor/tree/main/examples/custom-model).

## Features

- Deterministic teaching strategies for guided learning, ungraded practice, retrieval coaching and defense preparation.
- Assessment lock that returns fixed public process guidance without calling a model or protected adapter.
- Optional provider-neutral model, exact-revision lesson and practice ports.
- Closed sequential tool dispatch with explicit permissions, byte and request limits, cancellation and bounded retries.
- Optional scoped narrative memory with revision-bound mutation proposals and host-owned deletion and replay protection.
- Read-only context from authorized, committed academic-result summaries, including correction and revocation.

## Architecture

```mermaid
flowchart LR
    H[Host policy and request] --> P[Pure planner]
    P --> S[Session engine]
    S --> M[Optional model]
    M --> S
    S --> D[Typed dispatcher]
    D --> A[Scoped host ports]
    S --> R[Advisory result]
```

The host authenticates the session and binds the mode, grants, consent and available adapters. The planner selects a strategy and computes permissions. For generation, the session engine validates each model response and dispatches only authorized operations. It reports provenance, usage and typed failures.

```mermaid
flowchart LR
    C[Committed host decision] --> P[Summary projection]
    P --> T[Session context]
    M[Scoped narrative memory] --> T
    T --> G[Advisory guidance]
```

Narrative memory and academic-result summaries are separate. The host owns storage, authorization, retention and official academic records. See the [architecture guide](https://github.com/0xbuffdev/preceptor/blob/main/docs/architecture.md).

## Documentation

| Guide                                                                                     | Contents                                                |
| ----------------------------------------------------------------------------------------- | ------------------------------------------------------- |
| [Policy](https://github.com/0xbuffdev/preceptor/blob/main/docs/policy.md)                 | Modes, strategies, capability checks and fixed prompts  |
| [Sessions](https://github.com/0xbuffdev/preceptor/blob/main/docs/sessions.md)             | Model and tool ports, limits, failures and cancellation |
| [Memory](https://github.com/0xbuffdev/preceptor/blob/main/docs/memory.md)                 | Scoped facts, proposals, revision checks and deletion   |
| [Committed summaries](https://github.com/0xbuffdev/preceptor/blob/main/docs/summaries.md) | Host-only projection, read authorization and provenance |
| [Architecture](https://github.com/0xbuffdev/preceptor/blob/main/docs/architecture.md)     | Module boundaries and host responsibilities             |
| [Examples](https://github.com/0xbuffdev/preceptor/tree/main/examples)                     | Offline planning, model, memory and summary integration |

The current policy is `preceptor-policy-v1`; committed summaries use `preceptor-summary-v1`. Only the package root is exported. The library does not include a model provider, storage backend or review scheduler.

## Development

```sh
git clone https://github.com/0xbuffdev/preceptor.git
cd preceptor
corepack enable
pnpm install --frozen-lockfile
pnpm check
```

Use Node.js 24+ and pnpm 11.2.2. The full check includes an independent offline installation of the packed archive, integration tests, import checks and compiled examples.

Read the [development guide](https://github.com/0xbuffdev/preceptor/blob/main/docs/development.md), [contribution guidelines](https://github.com/0xbuffdev/preceptor/blob/main/CONTRIBUTING.md), [security policy](https://github.com/0xbuffdev/preceptor/blob/main/SECURITY.md) and [release policy](https://github.com/0xbuffdev/preceptor/blob/main/docs/releasing.md).

## License

[Apache-2.0](https://github.com/0xbuffdev/preceptor/blob/main/LICENSE). See [copyright and attribution](https://github.com/0xbuffdev/preceptor/blob/main/COPYRIGHT.md).
