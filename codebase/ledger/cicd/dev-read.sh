#!/bin/bash
# Reads from the real backend with the developer's key, without a sign-in.
# Reads only: the server offers this key no action that writes.
#   usage: dev-read.sh <read action> [name=value ...]     e.g. dev-read.sh view_home month=2026-12
# The key goes in the body of the request, never in the address or on the
# command line, and is never printed.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
FILE="$ROOT/.dev-key"
[ -s "$FILE" ] || { echo "No key file. Run: make ledger-dev-key" >&2; exit 1; }
[ $# -ge 1 ] || { echo "usage: dev-read.sh <read action> [name=value ...]" >&2; exit 1; }
URL="$(grep -o "https://script.google.com[^'\"]*" "$ROOT/app/config.js" | head -1)"
python3 - "$FILE" "$@" <<'PY' | curl -sL --max-time 90 -H 'Content-Type: text/plain' --data-binary @- "$URL"
import json, sys
key = open(sys.argv[1]).read().strip()
params = dict(pair.split('=', 1) for pair in sys.argv[3:])
print(json.dumps({'action': 'dev_read', 'dev_key': key, 'read': sys.argv[2], 'params': params}))
PY
echo
