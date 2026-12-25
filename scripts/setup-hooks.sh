#!/usr/bin/env bash
# Point git at the versioned hooks in .githooks/.
# Run once after cloning / re-creating the repo on macOS / Linux:
#   bash scripts/setup-hooks.sh
set -euo pipefail

repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$repo_root"

chmod +x .githooks/commit-msg .githooks/pre-commit
git config core.hooksPath .githooks
git config pull.rebase false
git config merge.ff false

echo "core.hooksPath -> $(git config core.hooksPath)"
echo "merge.ff       -> $(git config merge.ff)"
