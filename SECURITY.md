# Security policy

Report vulnerabilities involving unauthorized tool execution, assessment-lock bypass, lesson or memory disclosure, stale memory resurrection, forged academic summaries, unbounded resource use or compromised package contents.

## Supported versions

The first public npm release is being prepared. Reports against the current repository are welcome. After publication, maintainers prioritize the latest release; no fixed response time, backport schedule or bug bounty is promised.

## Reporting a vulnerability

Use GitHub's [private vulnerability reporting](https://github.com/0xbuffdev/preceptor/security/advisories/new) if enabled. Otherwise, open a non-sensitive issue requesting a confidential reporting route. Do not publish exploit details, credentials, learner records, hidden assessment content or private prompts.

Include the affected version or commit, a minimal synthetic reproduction, the expected and observed behavior, and the impact. Allow maintainers to investigate before disclosing details publicly.

## Integration responsibilities

The host authenticates learners, binds permissions and scope, enforces consent and storage isolation, protects assessment content, and controls provider transport, quotas and costs. Preceptor validates data and enforces its local operation and resource boundaries. It cannot certify a remote adapter, actual deletion or the truth of a model response.

See the [architecture guide](docs/architecture.md) for the boundary between the host and the library.
