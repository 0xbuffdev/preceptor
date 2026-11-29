# Releasing Preceptor

Preceptor is published as [`@0xbuff/preceptor`](https://www.npmjs.com/package/@0xbuff/preceptor) on npm. Releases use Semantic Versioning. Consumers should pin tested versions before 1.0.0.

## Prepare a release

Update the package version and move the relevant Unreleased changelog entries into a dated section for that version. The release scripts read the version from the checked-out package manifest. Review contributor rights, license notices and the changes since the previous release.

Use the documented Node.js and pnpm toolchain on a clean checkout:

```sh
git rev-parse HEAD
corepack enable
pnpm install --frozen-lockfile
pnpm check
```

On Ubuntu, also run `pnpm check:release-preflight`. It requires Bash, jq, OpenSSL and GNU tar/coreutils. The regression tests use synthetic artifacts and stubbed GitHub and npm commands. They do not stage packages or contact the registry. On other platforms, record this check as not run and require successful Ubuntu CI.

## Verify the candidate

The quality workflow runs on Ubuntu and Windows. Each job retains the tested archive and `evidence.json` for the exact commit and workflow attempt. The npm archive must contain seven files:

- `package.json`, `README.md`, `CHANGELOG.md`
- `LICENSE`, `COPYRIGHT.md`
- `dist/index.js`, `dist/index.d.ts`

The archive excludes source maps, private records and provider SDKs. Verify the file list, SHA-256, npm SHA-512 integrity, byte count and public manifest, including the absence of runtime dependencies. Download both candidate artifacts independently and check that the tarballs have identical digests. Packed-package tests cover ESM, declarations, import purity, integrations, the README quick start and examples.

Run the read-only `Release candidate audit` workflow for the proposed unpublished version. It checks the locked development dependencies and whether the version already exists in the public npm registry. Review the audit results and confirm publisher permissions in the npm account.

Obtain explicit maintainer approval for the release date, exact current main commit, successful CI run and archive SHA-256. Any change to the candidate requires fresh verification and approval. See the [source-rights record](source-rights.md).

## Stage with trusted publishing

The `Stage npm package` workflow is a manual GitHub Actions dispatch on `main`. It uses the protected `npm-stage` environment to request npm staging through OIDC. The workflow downloads the approved Ubuntu artifact, validates its evidence and contents, and rechecks the main commit and digest before staging. It does not rebuild the package, publish it directly or create a tag.

Before dispatching a release:

1. Configure the GitHub environment `npm-stage` to allow main only, require reviewers and disable administrator bypass. Prevent self-review where a separate reviewer is available.
2. Configure [npm trusted publishing](https://docs.npmjs.com/trusted-publishers/) for `0xbuffdev/preceptor`, workflow `release.yml`, environment `npm-stage`, with stage-only permission. Disable direct publishing and dist-tag management. Use GitHub-hosted runners. Verify the current npm requirements; an unvalidated trusted publisher configuration expires after two days. Do not use a long-lived npm publishing token in CI.
3. Set environment variables `PRECEPTOR_STAGE_COMMIT`, `PRECEPTOR_STAGE_RUN_ID` and `PRECEPTOR_STAGE_SHA256` to the approved main commit, successful main quality run ID and verified tarball digest. Leave them unset before approval.
4. Dispatch the workflow with the approved run ID and approve the protected environment job. Inspect the staged version and download its tarball to verify the digest.
5. With explicit publication approval, approve the staged version in npm using the required authentication. Clear the approval variables when finished.

## Verify publication

Download the public registry tarball and compare its SHA-256 with the approved archive. Check the registry metadata, integrity, signatures, available build provenance, version and dist-tag. A registry signature alone is not a build provenance attestation.

Install the exact published version in an independent ESM project with scripts disabled. Run the model-free quick start without provider credentials. Record the results, then create and verify the authorized signed version tag and publish the GitHub release notes from the changelog.

## Correct a published release

If a release is defective, stop recommending it, notify consumers and publish a reviewed correction. Use npm deprecation or dist-tag changes only with maintainer approval. Published versions cannot be overwritten. Follow the [security policy](../SECURITY.md) for confidential vulnerability reports.
