#!/usr/bin/env bash
# Run only after package tests. Never create a tag or publish from CI.
set -euo pipefail
[[ "${GITHUB_REPOSITORY:-}" == 'leeguooooo/bitwarden-use-server' ]]
[[ "${GITHUB_REF:-}" == 'refs/heads/rewrite' ]]
[[ "${VERSION:-}" =~ ^v[0-9]+\.[0-9]+\.[0-9]+(-[a-z0-9.]+)?$ ]]
[[ $# -gt 0 ]]
target=$(gh release view "$VERSION" --repo "$GITHUB_REPOSITORY" --json isDraft,targetCommitish --jq 'select(.isDraft==true) | .targetCommitish')
[[ "$target" == "$GITHUB_SHA" ]] || { echo "Missing draft for this exact revision"; exit 1; }
gh release upload "$VERSION" "$@" --repo "$GITHUB_REPOSITORY" --clobber
