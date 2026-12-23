#!/bin/sh
# Pulls the server files from GitHub into the directory this runs in.
# Usage (on the server, from public_html/weather): sh deploy.sh mailto:you@example.com
# All or nothing: every file is downloaded and checked first, and only then all of them are swapped in, so a failed download
# in the middle never leaves new files next to old ones. MM_BASE: another source, for the test only.
set -e
cd "$(dirname "$0")"
BASE=${MM_BASE:-https://raw.githubusercontent.com/OdinElad/multimodel/main/server}
FILES="api.php push_lib.php alerts_lib.php subscribe.php alerts_cron.php setup_keys.php rules.json .htaccess"
trap 'for f in $FILES; do rm -f "$f.new"; done' EXIT
for f in $FILES; do
  curl -fsS -o "$f.new" "$BASE/$f"
  case "$f" in *.php) php -l "$f.new" >/dev/null;; *.json) php -r 'exit(is_array(json_decode(file_get_contents($argv[1]),true))?0:1);' "$f.new";; esac
done
for f in $FILES; do mv "$f.new" "$f"; done
php setup_keys.php "${1:-}"
echo "deployed $(date -u +%FT%TZ)"
