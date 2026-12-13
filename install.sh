#!/usr/bin/env bash
# gon-kit installer. Options: --dry-run (show what would change), --force, --statusline
set -euo pipefail
cd "$(dirname "$0")"
if ! command -v node >/dev/null 2>&1; then
  echo "gon-kit cần Node.js >= 18 trong PATH (hooks chạy bằng node)." >&2
  exit 1
fi
exec node scripts/install.mjs "$@"
