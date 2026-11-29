# Changelog

Notable changes to Preceptor are recorded here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the package uses [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.0.2] - 2026-11-29

### Changed

- Simplified the npm installation command in the README.
- Updated the release, licensing and development guides for ongoing maintenance, removing first-publication instructions.
- Release preflight and staging now use the version in the checked-out package manifest, with regression checks for version and archive mismatches.

## [0.0.1] - 2026-11-29

### Added

- Deterministic model-free instructional policy with five modes, fixed teaching prompts and default-deny capability filtering.
- Bounded advisory sessions with optional model, lesson and practice adapters, exact lesson revision checks, sequential typed tool dispatch and attributed results.
- Resource limits for UTF-8 input, context, responses and aggregate output, tool attempts and model requests. Cancellation and a monotonic deadline stop further dispatch and discard late results.
- Scoped narrative memory contracts for recall, creation, revision-bound updates and forget proposals, with host-owned consent, replay suppression and lifecycle interfaces.
- Pure projection of authorized committed academic-result summaries, including duplicate delivery, corrections, revocation, conflict withholding and read-only session context.
- Node.js 24+ ESM and TypeScript declarations, Apache-2.0 licensing, zero runtime dependencies, integration examples and independent offline packed-consumer checks.
