#!/bin/bash
# Khởi động dịch vụ tự thay cookie Helium 10 (h10_cookie_sync.ts).
set -e

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR"

set -a
source "$SCRIPT_DIR/config.env"
set +a

export PATH="/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin:/opt/homebrew/bin:$PATH"
exec "$SCRIPT_DIR/node_modules/.bin/tsx" "$SCRIPT_DIR/h10_cookie_sync.ts" "$@"
