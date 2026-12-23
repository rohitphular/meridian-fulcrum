#!/bin/bash
# Makes the developer's key, once, in a file git ignores. The key is never
# printed: copy it to the clipboard with the command this prints, and paste it
# into the Script Property LEDGER_DEV_KEY. Deleting that property switches
# the key off.
set -euo pipefail
FILE="$(cd "$(dirname "$0")/.." && pwd)/.dev-key"
if [ -s "$FILE" ]; then
  echo "The key file already exists: $FILE"
else
  (umask 077 && openssl rand -hex 32 > "$FILE")
  echo "Made the key file: $FILE"
fi
echo "Copy the key without showing it:   pbcopy < \"$FILE\""
echo "Then, in the Apps Script project: Project Settings > Script Properties > add LEDGER_DEV_KEY and paste."
