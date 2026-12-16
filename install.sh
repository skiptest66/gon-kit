#!/usr/bin/env bash
# gon-kit installer. Options: --dry-run (show what would change), --force, --statusline
set -euo pipefail
cd "$(dirname "$0")"
if ! command -v node >/dev/null 2>&1; then
  # Same order as gon (config.json's `lang` aside: reading JSON needs node).
  l="${GON_LANG:-}"; [ "$l" = auto ] && l=""
  case "${l:-${LC_ALL:-${LC_MESSAGES:-${LANG:-}}}}" in
    vi*) echo "gon-kit cần Node.js >= 18 trong PATH (hooks chạy bằng node)." >&2 ;;
    *) echo "gon-kit needs Node.js >= 18 in PATH (hooks run on node)." >&2 ;;
  esac
  exit 1
fi
exec node scripts/install.mjs "$@"
