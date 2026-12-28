#!/bin/sh
# Local test of the station history (obs_history in api.php), with saved answers (no network). Needs php-cli with sqlite.
set -e
ROOT=$(mktemp -d); W="$ROOT/public_html/weather"; mkdir -p "$W" "$ROOT/multimodel-data"
trap 'rm -rf "$ROOT"' EXIT
cp "$(dirname "$0")"/../server/*.php "$(dirname "$0")"/../server/rules.json "$W/"
echo "<?php return ['ims_token'=>'t'];" > "$W/config.php"
cat > "$ROOT/stub.php" <<'P'
<?php
function http_get(string $u, array $h = [], int $t = 8): array {
  file_put_contents(getenv('CALLS'), "$u\n", FILE_APPEND);
  $now = intdiv(time(), 600) * 600;
  if (str_ends_with($u, '/stations')) { $l = [];
    foreach ([[1, 32.39, 34.94], [2, 32.50, 34.95], [3, 31.0, 35.0]] as [$i, $a, $o]) $l[] = ['stationId' => $i, 'name' => "ST $i", 'active' => true, 'location' => ['latitude' => $a, 'longitude' => $o], 'monitors' => [['name' => 'TD', 'active' => true]]];
    return [200, json_encode($l), '']; }
  if (str_contains($u, '/data/latest')) return [200, json_encode(['data' => [['datetime' => date('c', $now), 'channels' => [['name' => 'TD', 'value' => 8.5, 'valid' => true], ['name' => 'WS', 'value' => 1.2, 'valid' => true], ['name' => 'RH', 'value' => 90, 'valid' => false]]]]]), ''];
  if (str_contains($u, 'previous-runs')) { $b = intdiv(time(), 3600) * 3600 - 180 * 3600; $H = ['time' => array_map(fn($i) => $b + $i * 3600, range(0, 200))];
    foreach (['ecmwf_ifs025', 'gfs_seamless', 'icon_seamless', 'ukmo_seamless', 'meteofrance_seamless'] as $k => $m) $H["temperature_2m_previous_day1_$m"] = array_fill(0, 201, 11.0 + $k);
    return [200, json_encode(['hourly' => $H]), '']; }
  if (str_contains($u, '/elevation')) return [200, json_encode(['elevation' => [10, 20, 30]]), ''];
  $d = intdiv(time(), 86400) * 86400 - 86400; $H = ['time' => array_map(fn($i) => $d + $i * 3600, range(0, 72))];
  foreach (['ecmwf_ifs025', 'gfs_seamless', 'icon_seamless', 'ukmo_seamless', 'meteofrance_seamless'] as $k => $m) $H["temperature_2m_$m"] = array_fill(0, 73, 11.0 + $k);
  return [200, json_encode([['hourly' => $H], ['hourly' => $H]]), ''];
}
P
export CALLS="$ROOT/calls"; : > "$CALLS"
fail=0; check() { if [ "$2" = "$3" ]; then echo "ok   $1"; else echo "FAIL $1 (got $2, want $3)"; fail=1; fi; }
cd "$W"
q() { php -r '$d=new PDO("sqlite:".$argv[1]);echo $d->query($argv[2])->fetchColumn();' "$ROOT/multimodel-data/obs_history.sqlite" "$1"; }
P="php -d auto_prepend_file=$ROOT/stub.php"
check "collect output" "$($P api.php collect 2>&1)" "collect: ok, 2 stations"
check "two stations saved" "$(q 'SELECT count(*) FROM obs')" 2
check "reading, median, wind; invalid humidity skipped" "$(q "SELECT temp||'/'||model||'/'||ws||'/'||coalesce(rh,'none') FROM obs LIMIT 1")" "8.5/13.0/1.2/none"
check "five models kept" "$(q 'SELECT count(*) FROM obs, json_each(obs.models) WHERE obs.id=1')" 5
n=$(wc -l < "$CALLS"); $P api.php collect >/dev/null 2>&1
check "second run within 10 minutes asks nobody" "$(wc -l < "$CALLS")" "$n"
rm -f "$ROOT"/multimodel-cache/*
echo '<?php $_GET=["lat"=>"32.47","lon"=>"34.97"];require "api.php";' > app.php; R=$($P app.php)
check "app answer ok, no private fields" "$(echo "$R" | grep -c '"ok":true')$(echo "$R" | grep -c '"_x"\|"_mv"')" "10"
# accuracy card: only from the kept readings
rm -f "$ROOT"/multimodel-cache/*; : > "$CALLS"
check "card: too few kept hours" "$($P api.php verify IMS:1 | grep -o 'few_hours')" few_hours
# (the reading kept above is removed first: near the full hour it fell inside the week and moved the average)
php -r '$d=new PDO("sqlite:".$argv[1]);$d->exec("DELETE FROM obs WHERE id=1");$q=$d->prepare("INSERT OR IGNORE INTO obs (id,t,temp) VALUES (1,?,10.5)");$h=intdiv(time(),3600)*3600;for($i=1;$i<=160;$i++)$q->execute([$h-$i*3600-600]);' "$ROOT/multimodel-data/obs_history.sqlite"
V=$($P api.php verify IMS:1)
check "card: ranked from kept readings" "$(echo "$V" | php -r '$j=json_decode(stream_get_contents(STDIN),true);echo $j["list"][0]["id"],"/",$j["list"][0]["bias"],"/",$j["hours"]>=150?"y":"n";')" "ecmwf_ifs025/0.5/y"
check "card: no past data asked from IMS" "$(grep -c '/data/' "$CALLS")" 0
rm -f "$ROOT"/multimodel-cache/*; mkdir -p "$ROOT/ims"; C=$(MM_TEST_IMS_DIR="$ROOT/ims" $P alerts_cron.php 2>&1 || true)
[ "$(date +%M)" -lt 30 ] && W1=1 || W1=0
check "cron collects in the first half hour only" "$(echo "$C" | grep -c '^collect: ok')" $W1
check "no php warnings" "$(echo "$C$R" | grep -ci 'warning\|fatal')" 0
# the two extra areas: collected until their end date, then never again
sed -i 's/\[3, 31.0, 35.0\]/[3, 31.70, 35.20]/' "$ROOT/stub.php"
sed -i "s/^const EXTRA_UNTIL.*/const EXTRA_UNTIL = '2099-01-01T00:00:00Z';/" api.php; rm -f "$ROOT"/multimodel-cache/*
check "extra area collected" "$($P api.php collect | tr '\n' ' ')" "extra areas: Jerusalem 1 collect: ok, 2 stations "
check "extra area saved" "$(q 'SELECT count(*) FROM obs WHERE id=3')" 1
sed -i "s/^const EXTRA_UNTIL.*/const EXTRA_UNTIL = '2020-01-01T00:00:00Z';/" api.php; rm -f "$ROOT"/multimodel-cache/*; : > "$CALLS"
check "extra area ends by itself" "$($P api.php collect | tr '\n' ' ')$(grep -c 'stations/3/' "$CALLS")" "collect: ok, 2 stations 0"
exit $fail
