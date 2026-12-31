#!/usr/bin/env bash
# Run only after package tests. Never create a tag or publish from CI.
set -euo pipefail
[[ "${GITHUB_REPOSITORY:-}" == 'leeguooooo/bitwarden-use-server' ]]
[[ "${GITHUB_REF:-}" == 'refs/heads/rewrite' ]]
[[ "${VERSION:-}" =~ ^v[0-9]+\.[0-9]+\.[0-9]+(-[a-z0-9.]+)?$ ]]
[[ $# -gt 0 ]]
exec python3 -B "$(dirname "$0")/stage-release.py" "$@"
