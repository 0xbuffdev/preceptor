# Releasing Preceptor

Preceptor uses the npm package name `@0xbuff/preceptor` and the Apache-2.0 license. The package uses Semantic Versioning; consumers should pin versions before 1.0.0. A publishable manifest and public repository do not mean a package has been published.

## Verify the candidate

Use the documented Node.js and pnpm toolchain on a clean checkout:

```sh
git rev-parse HEAD
corepack enable
pnpm install --frozen-lockfile
pnpm check
```

On Ubuntu, also run `pnpm check:release-preflight`. This requires Bash, jq, OpenSSL and GNU tar/coreutils. The release regression uses synthetic artifacts and stubbed GitHub and npm commands. It never contacts the registry or requests staging. On other platforms, record it as not run and require successful Ubuntu CI.

The quality workflow verifies both Ubuntu and Windows. It retains the tested archive and `evidence.json` for the exact commit and workflow attempt. The npm archive must contain exactly seven files:

- `package.json`, `README.md`, `CHANGELOG.md`
- `LICENSE`, `COPYRIGHT.md`
- `dist/index.js`, `dist/index.d.ts`

Source maps, private records, provider SDKs and runtime dependencies are excluded. Verify the actual tarball's file list, SHA-256, npm SHA-512 integrity, byte count and public manifest. Download and inspect both candidate artifacts independently; matching tarball digests establish identical archive bytes. The packed tests cover ESM, declarations, import purity, integrations, the README quick start and examples.

## Approve publication

Before staging, confirm npm scope ownership, name/version availability, publisher identity, contributor rights, notices and dependency audit results. The read-only `Release candidate audit` workflow checks the locked development dependency graph and the public registry's package/version metadata. Run it for the candidate commit and review the results. An unauthenticated 404 does not establish permission to create a scoped package; verify that in the npm account. Review the exact current main commit, CI, artifact and its SHA-256. Approve the release date and move the Unreleased changelog entries into a dated `0.0.1` section. Rebuild and reverify if the changelog or any other packed file changes.

The [source-rights record](source-rights.md) documents the initial implementation approval. Each release needs explicit approval for the exact candidate and for publication. Do not create a version tag or GitHub release without authorization.

## Protected staging

The manual `Stage npm package` workflow runs on `main` in the `npm-stage` environment. It downloads the successful current main quality run's Ubuntu artifact, verifies approval variables, run identity, archive metadata and contents, and rechecks main and digest before requesting npm staging. It does not rebuild, publish directly, or tag a commit.

1. Configure GitHub Settings > Environments > `npm-stage` to restrict deployments to main, require reviewers and disallow administrator bypass. Prevent self-review where a separate reviewer is available.
2. After approval, set environment variables `PRECEPTOR_STAGE_COMMIT`, `PRECEPTOR_STAGE_RUN_ID` and `PRECEPTOR_STAGE_SHA256` to the approved current main commit, successful main quality run ID and actual tarball digest. Leave them unset before approval.
3. Configure [npm trusted publishing](https://docs.npmjs.com/trusted-publishers/) for `0xbuffdev/preceptor`, workflow `release.yml`, environment `npm-stage`, with staging-only permission. Disable direct publish and dist-tag changes. Use GitHub-hosted runners. Configure the publisher close to use; an unvalidated configuration expires after two days. Verify registry setup and current npm requirements before dispatch. Do not add a long-lived publishing token to quality CI.
4. If this is a new package without npm settings, follow npm's [first-package staged creation procedure](https://github.blog/changelog/2026-10-02-npm-staged-publishing-now-supports-creating-new-packages/). Creating a package by staging requires separate authorization and an authenticated owner of the scope. Confirm the available provenance and approved archive before choosing the bootstrap route; never directly publish a placeholder to enable trusted publishing. Once an eligible trusted publisher is configured, dispatch the workflow with the approved run ID and approve the protected environment job. Inspect the staged version and its tarball digest. Use npm's required human approval and authentication only after separate publication authorization.
5. Clear the approval variables when finished.

## After publication

Download the public registry tarball and compare its SHA-256 against the approved artifact. Confirm registry metadata, provenance, version and dist-tag. Install the exact version in an independent ESM project with scripts disabled and run the model-free quick start without credentials. Record the results, tag and release notes only when authorized.

If a bad version is published, stop recommending it, notify consumers, and publish a reviewed correction. Use npm deprecation and dist-tag changes only with maintainer approval; do not overwrite an immutable published version. Follow the [security policy](../SECURITY.md) for confidential vulnerabilities.
