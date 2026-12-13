#!/usr/bin/env bash
# gon-kit uninstaller. Option: --purge (also delete metrics, backups, config)
set -euo pipefail
cd "$(dirname "$0")"
exec node scripts/uninstall.mjs "$@"
