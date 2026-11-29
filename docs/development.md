# Development

Use Node.js 24 or later, pnpm 11.2.2 and the locked TypeScript 5.9.3 toolchain. From a clean clone:

```sh
corepack enable
pnpm install --frozen-lockfile
pnpm check
```

| Command               | Purpose                                                   |
| --------------------- | --------------------------------------------------------- |
| `pnpm typecheck`      | Strict source and test type checking                      |
| `pnpm check:style`    | Biome formatting and lint checks                          |
| `pnpm format`         | Apply formatting                                          |
| `pnpm test`           | Source-level unit, integration and security tests         |
| `pnpm build`          | ESM and declaration output in `dist/`                     |
| `pnpm verify:package` | Verify an already built package and run offline consumers |

Keep runtime dependencies empty. Tests use synthetic learner data and independent host fixtures. They exercise policy decisions, malformed requests, permissions, provider failures, resource limits, memory lifecycle and summary reconciliation.

## Installed-package checks

The verifier packs locally with scripts disabled, checks the exact archive inventory and digest, and installs it offline in an independent temporary project. It tests the public ESM surface, import purity, TypeScript declarations, runtime integrations, the README quick start and all four shipped examples. No provider or workspace alias is needed. Temporary files are removed after verification.

The quality workflow runs on Ubuntu and Windows and retains the tested archive and evidence JSON for the exact commit. Run the separate release audit for a proposed unpublished version. See [release verification](releasing.md).

Do not edit generated `dist/` files. Keep examples and documentation in step with the public contract. See [contributing](../CONTRIBUTING.md) and [security](../SECURITY.md).
