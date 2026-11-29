#!/usr/bin/env bash
# Invoked only by the separately authorized protected manual workflow.
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
preflight="$root/scripts/release-preflight.sh"

bash "$preflight" approval
workspace="$(mktemp -d "$RUNNER_TEMP/preceptor-release.XXXXXXXX")"
trap 'rm -rf "$workspace"' EXIT
archive_dir="$workspace/artifact"
main_sha="$(gh api "repos/$GITHUB_REPOSITORY/git/ref/heads/main" --jq '.object.sha')"
gh api "repos/$GITHUB_REPOSITORY/actions/runs/$RUN_ID" > "$workspace/run.json"
attempt="$(bash "$preflight" run "$main_sha" "$workspace/run.json")"
artifact_name="preceptor-candidate-ubuntu-latest-$GITHUB_SHA-$attempt"
gh run download "$RUN_ID" --repo "$GITHUB_REPOSITORY" \
  --name "$artifact_name" --dir "$archive_dir"
bash "$preflight" archive "$archive_dir" "$attempt" "$artifact_name"

cd "$archive_dir"
unset NODE_AUTH_TOKEN NPM_TOKEN
node --version
npm --version
# Keep both rechecks immediately before the single staging invocation.
[[ "$(gh api "repos/$GITHUB_REPOSITORY/git/ref/heads/main" --jq '.object.sha')" == "$GITHUB_SHA" ]]
[[ -f 0xbuff-preceptor-0.0.1.tgz && ! -L 0xbuff-preceptor-0.0.1.tgz ]]
[[ "$(sha256sum 0xbuff-preceptor-0.0.1.tgz | cut -d ' ' -f 1)" == "$APPROVED_DIGEST" ]]
npm stage publish ./0xbuff-preceptor-0.0.1.tgz --access public --tag latest --ignore-scripts --registry https://registry.npmjs.org/
