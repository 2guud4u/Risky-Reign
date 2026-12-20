#!/usr/bin/env bash
# Release preflight: verify that a candidate SHA is the exact tip of main and
# that the CI push run for that SHA completed successfully.
#
# Usage: npm run check:release -- <full-sha>
#
# Read-only: never deploys, never pushes, never substitutes a PR check or an
# earlier green run. The external deployment step (plans/PUBLIC_DEPLOYMENT.md)
# stays manual; this script only proves the candidate was verified.
set -euo pipefail

die() {
  printf 'check-release: %s\n' "$1" >&2
  exit 1
}

# --- Input: exactly one lowercase 40-hex SHA --------------------------------
if [ "$#" -ne 1 ]; then
  die "usage: npm run check:release -- <full-sha> (exactly one argument, a lowercase 40-hex commit SHA)"
fi

sha="$1"
if ! [[ "$sha" =~ ^[0-9a-f]{40}$ ]]; then
  die "invalid SHA '$sha': expected a lowercase 40-hex character string"
fi

# --- Tooling and authentication ----------------------------------------------
command -v gh >/dev/null 2>&1 \
  || die "gh CLI is not installed or not on PATH"
gh auth status >/dev/null 2>&1 \
  || die "gh is not authenticated; run 'gh auth login' (or set GH_TOKEN) first"

# --- Resolve owner/repo from this checkout ------------------------------------
repo="$(gh repo view --json nameWithOwner --jq .nameWithOwner 2>/dev/null)" \
  || die "could not resolve the repository from this checkout (run inside the git repo with authenticated gh)"
[ -n "$repo" ] || die "could not resolve the repository from this checkout (empty gh repo view result)"

# --- Candidate must equal the current main tip --------------------------------
main_sha="$(gh api "repos/$repo/commits/main" --jq .sha 2>/dev/null)" \
  || die "could not fetch the current main SHA for $repo"
if [ "$main_sha" != "$sha" ]; then
  die "candidate $sha is not the current main tip (main is $main_sha); release only from the exact commit main points at"
fi

# --- The CI push run for this SHA must be completed success --------------------
run_line="$(gh run list \
  --workflow ci.yml \
  --event push \
  --branch main \
  --commit "$sha" \
  --limit 1 \
  --json headSha,status,conclusion \
  --jq '.[0] | [.headSha,.status,.conclusion] | join(" ")' 2>/dev/null)" \
  || die "no completed CI push run found for $sha (gh run list returned no usable row; a pending, failed, cancelled, or missing run does not qualify)"

expected="$sha completed success"
if [ "$run_line" != "$expected" ]; then
  die "CI run for $sha is '$run_line', not '$expected'; release only after a completed successful push CI run for this exact SHA"
fi

printf 'Verified %s\n' "$sha"
