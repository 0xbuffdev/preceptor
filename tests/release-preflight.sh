#!/usr/bin/env bash
# Synthetic candidate only. Run with Bash, jq and GNU tar/coreutils on Ubuntu.
set -euo pipefail
if [[ "$(uname -s)" != Linux ]]; then
  echo "Release preflight regression requires Ubuntu/Linux with GNU utilities" >&2
  exit 1
fi
root="$(cd "$(dirname "$0")/.." && pwd)"
preflight="$root/scripts/release-preflight.sh"
version="$(jq -er '.version | strings' "$root/package.json")"
archive="0xbuff-preceptor-$version.tgz"
workspace="$(mktemp -d)"
trap 'rm -rf "$workspace"' EXIT

export GITHUB_REPOSITORY=0xbuffdev/preceptor GITHUB_REF=refs/heads/main
export GITHUB_SHA=0123456789abcdef0123456789abcdef01234567
export APPROVED_SHA="$GITHUB_SHA" RUN_ID=42 APPROVED_RUN_ID=42
artifact_name="preceptor-candidate-ubuntu-latest-$GITHUB_SHA-2"
mkdir -p "$workspace/package/dist" "$workspace/artifact"
cd "$workspace"
for file in CHANGELOG.md COPYRIGHT.md LICENSE README.md dist/index.d.ts dist/index.js package.json; do
  printf 'synthetic\n' > "package/$file"
done
printf '# Changelog\n\n## [%s] - 2026-11-29\n' "$version" > package/CHANGELOG.md
jq -n --arg version "$version" '{name:"@0xbuff/preceptor",version:$version,private:false,license:"Apache-2.0",type:"module",publishConfig:{access:"public",registry:"https://registry.npmjs.org/"}}' > package/package.json
cp package/package.json metadata-good.json
cp package/CHANGELOG.md notes-good.md

jq -n --arg sha "$GITHUB_SHA" --arg repo "$GITHUB_REPOSITORY" '{
  id:42, head_sha:$sha, head_branch:"main",
  head_repository:{full_name:$repo}, repository:{full_name:$repo},
  path:".github/workflows/ci.yml", event:"push",
  status:"completed", conclusion:"success", run_attempt:2
}' > run-good.json

pack() {
  tar -czf "artifact/$archive" package/CHANGELOG.md package/COPYRIGHT.md \
    package/LICENSE package/README.md package/dist/index.d.ts package/dist/index.js \
    package/package.json "$@"
  export APPROVED_DIGEST
  APPROVED_DIGEST="$(sha256sum "artifact/$archive" | cut -d ' ' -f 1)"
  local integrity="sha512-$(openssl dgst -sha512 -binary "artifact/$archive" | openssl base64 -A)"
  jq -n --arg digest "$APPROVED_DIGEST" --argjson bytes "$(wc -c < "artifact/$archive")" \
    --arg commit "$GITHUB_SHA" --arg integrity "$integrity" --arg version "$version" --arg archive "$archive" '{
    name:"@0xbuff/preceptor", version:$version, sha256:$digest, bytes:$bytes,
    commit:$commit, integrity:$integrity, platform:"linux", filename:$archive,
    files: ["CHANGELOG.md","COPYRIGHT.md","LICENSE","README.md","dist/index.d.ts",
      "dist/index.js","package.json"]
  }' > artifact/evidence.json
}

reject() {
  local reason="$1" output
  shift
  if output="$("$@" 2>&1)"; then
    printf 'Unexpected preflight acceptance: %s\n' "$reason" >&2
    exit 1
  fi
  if ! grep -Fq "Release preflight: $reason" <<< "$output"; then
    printf 'Wrong preflight rejection for %s: %s\n' "$reason" "$output" >&2
    exit 1
  fi
}

pack
[[ "$(bash "$preflight" filename)" == "$archive" ]]
[[ "$(bash "$preflight" run "$GITHUB_SHA" run-good.json)" == 2 ]]
bash "$preflight" archive artifact 2 "$artifact_name"

reject repository env GITHUB_REPOSITORY=other/preceptor bash "$preflight" run "$GITHUB_SHA" run-good.json
reject branch env GITHUB_REF=refs/heads/other bash "$preflight" run "$GITHUB_SHA" run-good.json
reject run-id env RUN_ID=0 bash "$preflight" run "$GITHUB_SHA" run-good.json
reject approved-run-id env APPROVED_RUN_ID= bash "$preflight" run "$GITHUB_SHA" run-good.json
reject approved-sha env APPROVED_SHA= bash "$preflight" run "$GITHUB_SHA" run-good.json
reject approved-digest env APPROVED_DIGEST= bash "$preflight" run "$GITHUB_SHA" run-good.json
reject stale-main bash "$preflight" run 1111111111111111111111111111111111111111 run-good.json
for mutation in \
  '.id=43' '.head_sha="wrong"' '.head_branch="other"' \
  '.head_repository.full_name="other/preceptor"' '.repository.full_name="other/preceptor"' \
  '.path=".github/workflows/other.yml"' '.event="pull_request"' \
  '.status="in_progress"' '.conclusion="failure"' '.conclusion=null' \
  '.run_attempt=0' '.run_attempt=1.5' '.run_attempt="2"'; do
  jq "$mutation" run-good.json > run-bad.json
  reject quality-run bash "$preflight" run "$GITHUB_SHA" run-bad.json
done
reject artifact-name bash "$preflight" archive artifact 3 "$artifact_name"
reject run-attempt bash "$preflight" archive artifact 0 "$artifact_name"
reject archive-digest env APPROVED_DIGEST=1111111111111111111111111111111111111111111111111111111111111111 \
  bash "$preflight" archive artifact 2 "$artifact_name"

cp artifact/evidence.json manifest-good.json
for mutation in \
  '.bytes+=1' '.sha256="wrong"' '.name="other"' '.version="0.0.1"' \
  '.commit="wrong"' '.filename="wrong.tgz"' '.platform="win32"' '.integrity="wrong"' \
  '.files|=.[1:]' '.files += ["extra"]'; do
  jq "$mutation" manifest-good.json > artifact/evidence.json
  reject archive-manifest bash "$preflight" archive artifact 2 "$artifact_name"
done
cp manifest-good.json artifact/evidence.json
mv "artifact/$archive" artifact/wrong.tgz
reject artifact-files bash "$preflight" archive artifact 2 "$artifact_name"
mv artifact/wrong.tgz "artifact/$archive"
touch artifact/extra
reject artifact-files bash "$preflight" archive artifact 2 "$artifact_name"
rm artifact/extra
mv artifact/evidence.json manifest-moved.json
reject artifact-files bash "$preflight" archive artifact 2 "$artifact_name"
ln -s ../manifest-moved.json artifact/evidence.json
reject artifact-files bash "$preflight" archive artifact 2 "$artifact_name"
rm artifact/evidence.json
mv manifest-moved.json artifact/evidence.json

# The manifest may claim the right files even when the tarball differs.
touch package/extra
pack package/extra
reject archive-contents bash "$preflight" archive artifact 2 "$artifact_name"
rm package/extra
pack package/README.md
reject archive-contents bash "$preflight" archive artifact 2 "$artifact_name"
rm package/README.md
ln -s LICENSE package/README.md
pack
reject archive-types bash "$preflight" archive artifact 2 "$artifact_name"
rm package/README.md
printf 'synthetic\n' > package/README.md

for mutation in \
  '.name="other"' '.version="0.0.1"' '.private=true' \
  '.license="MIT"' '.type="commonjs"' '.dependencies={foo:"1.0.0"}' \
  '.publishConfig.access="restricted"' '.publishConfig.registry="https://example.invalid/"'; do
  jq "$mutation" metadata-good.json > package/package.json
  pack
  reject package-metadata bash "$preflight" archive artifact 2 "$artifact_name"
done
cp metadata-good.json package/package.json

for heading in '## [Unreleased]' '## [0.0.1] - 2026-11-29' "## [$version] - 2026-02-30" "## [$version] - 2026-11-99" "$(printf '## [%s] - 2026-11-29\n## [%s] - 2026-11-30' "$version" "$version")"; do
  printf '%s\n' "$heading" > package/CHANGELOG.md
  pack
  reject dated-notes bash "$preflight" archive artifact 2 "$artifact_name"
done
cp notes-good.md package/CHANGELOG.md
pack
[[ "$(bash "$preflight" run "$GITHUB_SHA" run-good.json)" == 2 ]]
bash "$preflight" archive artifact 2 "$artifact_name"
printf '%s\n' 'Release preflight positive and negative matrix passed'

# Exercise the exact staging entry point with an isolated environment and fake
# GitHub/npm commands. Only the stubs can see these synthetic candidate files.
mkdir "$workspace/bin" "$workspace/runner"
cat > "$workspace/bin/gh" <<'STUB'
#!/usr/bin/env bash
set -euo pipefail
if [[ "$*" == "api repos/0xbuffdev/preceptor/git/ref/heads/main --jq .object.sha" ]]; then
  if grep -qx main "$TRACE"; then
    echo final-main >> "$TRACE"
    if [[ "$CASE" == stale-final ]]; then
      echo 1111111111111111111111111111111111111111
      exit 0
    fi
    if [[ "$CASE" == changed-final ]]; then
      printf 'changed after validation\n' >> "$(cat "$TRACE.archive")/$archive"
    fi
  else
    echo main >> "$TRACE"
    if [[ "$CASE" == stale-initial ]]; then
      echo 1111111111111111111111111111111111111111
      exit 0
    fi
  fi
  echo "$GITHUB_SHA"
elif [[ "$*" == "api repos/0xbuffdev/preceptor/actions/runs/42" ]]; then
  echo run >> "$TRACE"
  if [[ "$CASE" == rejected-run ]]; then
    jq '.conclusion="failure"' "$FIXTURE/run-good.json"
  else
    cat "$FIXTURE/run-good.json"
  fi
elif [[ "$#" == 9 && "$1 $2 $3 $4 $5 $6 $7 $8" == \
  "run download 42 --repo 0xbuffdev/preceptor --name preceptor-candidate-ubuntu-latest-$GITHUB_SHA-2 --dir" ]]; then
  echo download >> "$TRACE"
  [[ "$CASE" != failed-download ]] || exit 7
  [[ "$9" == "$RUNNER_TEMP"/preceptor-release.*/artifact ]]
  mkdir "$9"
  cp "$FIXTURE/artifact/$archive" "$FIXTURE/artifact/evidence.json" "$9/"
  printf '%s\n' "$9" > "$TRACE.archive"
  if [[ "$CASE" == rejected-archive ]]; then
    jq '.bytes+=1' "$FIXTURE/artifact/evidence.json" > "$9/evidence.json"
  fi
else
  echo unexpected-gh >> "$TRACE"
  exit 99
fi
STUB
cat > "$workspace/bin/npm" <<'STUB'
#!/usr/bin/env bash
set -euo pipefail
if [[ "$#" == 1 && "$1" == --version ]]; then
  echo npm-version >> "$TRACE"
  echo synthetic-npm
  exit 0
fi
# Record any attempt before checking its arguments.
echo stage >> "$TRACE"
[[ "$*" == "stage publish ./$archive --access public --tag latest --ignore-scripts --registry https://registry.npmjs.org/" ]]
[[ "$PWD" == "$(cat "$TRACE.archive")" ]]
[[ "$(sha256sum ./$archive | cut -d ' ' -f 1)" == "$APPROVED_DIGEST" ]]
[[ -z "${NODE_AUTH_TOKEN+x}" && -z "${NPM_TOKEN+x}" ]]
STUB
cat > "$workspace/bin/node" <<'STUB'
#!/usr/bin/env bash
set -euo pipefail
[[ "$#" == 1 && "$1" == --version ]]
echo synthetic-node
STUB
chmod +x "$workspace/bin/gh" "$workspace/bin/npm" "$workspace/bin/node"

orchestrate() {
  local scenario="$1" expected="$2" trace="$workspace/trace-$1" status=0
  : > "$trace"
  # Start with no inherited credentials (including OIDC). Restrict command
  # lookup to the stub directory and standard Ubuntu system binaries.
  env -i PATH="$workspace/bin:/usr/bin:/bin" \
    GITHUB_REPOSITORY="$GITHUB_REPOSITORY" GITHUB_REF="$GITHUB_REF" \
    GITHUB_SHA="$GITHUB_SHA" RUN_ID="$RUN_ID" APPROVED_RUN_ID="$APPROVED_RUN_ID" \
    APPROVED_SHA="$APPROVED_SHA" APPROVED_DIGEST="$APPROVED_DIGEST" \
    RUNNER_TEMP="$workspace/runner" FIXTURE="$workspace" TRACE="$trace" CASE="$scenario" archive="$archive" \
    NODE_AUTH_TOKEN=synthetic NPM_TOKEN=synthetic \
    bash "$root/scripts/stage-release.sh" > "$trace.output" 2>&1 || status=$?
  if [[ "$scenario" == approved ]]; then
    [[ "$status" == 0 ]] || { cat "$trace.output" >&2; exit 1; }
  else
    [[ "$status" != 0 ]] || { echo "Unexpected staging success: $scenario" >&2; exit 1; }
    if grep -qx stage "$trace"; then
      echo "Rejected candidate reached staging: $scenario" >&2
      exit 1
    fi
  fi
  [[ "$(cat "$trace")" == "$expected" ]] || {
    printf 'Unexpected orchestration trace for %s:\n' "$scenario" >&2
    cat "$trace" "$trace.output" >&2
    exit 1
  }
  [[ -z "$(find "$workspace/runner" -mindepth 1 -maxdepth 1 -print -quit)" ]]
}

orchestrate approved $'main\nrun\ndownload\nnpm-version\nfinal-main\nstage'
orchestrate stale-initial $'main\nrun'
orchestrate rejected-run $'main\nrun'
orchestrate failed-download $'main\nrun\ndownload'
orchestrate rejected-archive $'main\nrun\ndownload'
orchestrate stale-final $'main\nrun\ndownload\nnpm-version\nfinal-main'
orchestrate changed-final $'main\nrun\ndownload\nnpm-version\nfinal-main'
printf '%s\n' 'Protected staging orchestration passed with synthetic GitHub and npm stubs'
