# Contributing

Preceptor welcomes reproducible bug reports, documentation corrections and technical proposals. Open an issue before changing a public contract or the architecture. Follow the [security policy](SECURITY.md) for confidential reports.

## Development

Install Node.js 24+ and pnpm 11.2.2, then run:

```sh
corepack enable
pnpm install --frozen-lockfile
pnpm check
```

Use a focused branch and add positive and negative tests for changed behavior. The full check runs typechecking, Biome, Vitest, the build and offline installed-package tests. See the [development guide](docs/development.md) and [repository instructions](AGENTS.md).

## Pull requests

Explain the intended behavior, relevant issue, and the checks you ran. Record the tested commit and anything not run. Use synthetic learner data; preserve the independent, zero-runtime-dependency library and keep confidential material out of public changes. Public contract changes require maintainer approval.

Contributions intentionally submitted for inclusion follow Section 5 of the [Apache License 2.0](LICENSE), unless explicitly stated otherwise or covered by a separate agreement. Do not submit material you lack permission to distribute.
