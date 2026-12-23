#!/bin/sh
# server/deploy.sh is all or nothing: a missing or broken file leaves the live files as they were.
# Usage: sh tests/deploy_test.sh   (needs php-cli and curl; reads from a local folder, no network)
ROOT=$(mktemp -d); W="$ROOT/public_html/weather"; SRC="$ROOT/src"; mkdir -p "$W" "$SRC"; trap 'rm -rf "$ROOT"' EXIT
S="$(cd "$(dirname "$0")/../server" && pwd)"; cp "$S"/*.php "$S"/rules.json "$S"/.htaccess "$SRC/"; echo '<?php // stub' > "$SRC/setup_keys.php"
cp "$S/deploy.sh" "$W/"; for f in api.php push_lib.php alerts_lib.php subscribe.php alerts_cron.php setup_keys.php rules.json .htaccess; do echo old > "$W/$f"; done
fail=0; check() { if [ "$2" = "$3" ]; then echo "ok   $1"; else echo "FAIL $1 (got $2, want $3)"; fail=1; fi; }
olds() { cat "$W"/*.php "$W/rules.json" "$W/.htaccess" | grep -c '^old$'; }
run() { MM_BASE="file://$SRC" sh "$W/deploy.sh" >/dev/null 2>&1 && echo ok || echo stopped; }
echo '<?php function (' > "$SRC/alerts_cron.php"; check "a PHP file with an error: stopped" "$(run)" stopped; check "every live file is still the old one" "$(olds)" 8
cp "$S/alerts_cron.php" "$SRC/"; mv "$SRC/rules.json" "$ROOT/r"; check "a missing file: stopped" "$(run)" stopped; check "every live file is still the old one (2)" "$(olds)" 8
echo '{"a":' > "$SRC/rules.json"; check "broken rules.json: stopped" "$(run)" stopped; check "every live file is still the old one (3)" "$(olds)" 8
check "no half downloads left behind" "$(ls -A "$W" | grep -c '\.new$')" 0
mv "$ROOT/r" "$SRC/rules.json"; check "all good: deployed" "$(run)" ok; check "every file is new" "$(olds)" 0; cmp -s "$W/api.php" "$S/api.php" && echo "ok   the files are the ones in the source" || { echo "FAIL content"; fail=1; }
[ $fail = 0 ] && echo "ALL OK" || { echo "SOME FAILED"; exit 1; }
