#!/bin/sh
# Local test of the server side of 2.6.0 in api.php, with saved answers (no network): the rain radar list and images,
# the shared METAR request, the accuracy card with a missing model, and the stations collected for it. Needs php-cli with sqlite.
set -e
ROOT=$(mktemp -d); W="$ROOT/public_html/weather"; mkdir -p "$W" "$ROOT/multimodel-data"
trap 'rm -rf "$ROOT"' EXIT
cp "$(dirname "$0")"/../server/*.php "$(dirname "$0")"/../server/rules.json "$W/"
echo "<?php return ['ims_token'=>'t'];" > "$W/config.php"
cat > "$ROOT/stub.php" <<'P'
<?php
const PNG = "\x89PNG\r\n\x1a\nrest";
function http_get(string $u, array $h = [], int $t = 8): array {
  file_put_contents(getenv('CALLS'), "$u\n", FILE_APPEND);
  if (getenv('DOWN')) return [503, '', ''];
  if (str_ends_with($u, '/he/radar_satellite_frames/radar')) {
    $tz = new DateTimeZone('Asia/Jerusalem'); $m = []; $f = []; $b = intdiv(time(), 300) * 300;
    for ($i = 21; $i >= 0; $i--) { $d = (new DateTime('@' . ($b - $i * 300)))->setTimezone($tz); $m[] = ['time' => $d->format('Y-m-d H:i:s'), 'file' => '/sites/default/files/ims_data/map_images/IMSRadar4GIS/IMSRadar4GIS_' . $d->format('YmdHi') . '_0.png']; }
    if (getenv('NEW')) { // the form since the end of December 2026: another list name, the area of each picture, a forecast mark
      $box = [[34.627, 37.653], [29.387, 31.976]]; $m = array_map(fn($x) => $x + ['status' => '0', 'bounds' => $box, 'forecast' => false], $m);
      $n = fn($min, $o) => $o + ['time' => (new DateTime('@' . ($b + $min * 60)))->setTimezone($tz)->format('Y-m-d H:i:s'), 'file' => '/sites/default/files/ims_data/map_images/IMSRadar4GIS/IMSRadar4GIS_' . (new DateTime('@' . ($b + $min * 60)))->setTimezone($tz)->format('YmdHi') . '_0.png', 'bounds' => $box, 'forecast' => false];
      $m[] = $n(10, ['forecast' => true]); $m[] = $n(15, ['bounds' => [[34.1, 37.0], [29.1, 31.9]]]); $m[] = $n(20, ['bounds' => 'x', 'file' => ['a']]);
      if (getenv('NEW') === 'none') $m = [$n(10, ['forecast' => true])];
      return [200, json_encode(['data' => ['group' => 'radar', 'products' => ['radarForecast' => $m, 'composite' => [['time' => '2026-12-30 01:20:00', 'file' => '/sites/default/files/ims_data/map_images/radarComposite/radarComposite_202612300120.gif']], 'odd' => 'x']]]), '']; }
    $m[] = ['time' => '2026-01-01 00:00:00', 'file' => '/etc/passwd']; $m[] = ['time' => '2026-01-01 00:00:00', 'file' => 'https://evil.example/IMSRadar4GIS_202601010000_0.png'];
    for ($i = 0; $i <= 6; $i++) { $d = (new DateTime('@' . ($b + $i * 600)))->setTimezone($tz); $f[] = ['time' => $d->format('Y-m-d H:i:s'), 'file' => '/sites/default/files/ims_data/map_images/model_maps/inca/INCA_RAIN-HYBRID_202601010000_' . $d->format('YmdHi') . '.png']; }
    return [200, json_encode(['data' => ['products' => ['IMSRadar' => $m, 'forecast' => $f]]]), '']; }
  if (str_ends_with($u, '/he/regions')) { $o = []; for ($i = 1; $i <= 40; $i++) { $c = []; for ($k = 0; $k <= 200; $k++) $c[] = [31 + $i / 100 + min($k, 100) / 1000, 35 + max(0, $k - 100) / 1000]; $o[] = ['rid' => sprintf('r_%d', $i), 'name' => "R$i", 'lat' => 31, 'lon' => 35, 'polygons' => json_encode($i % 2 ? $c : [$c])]; } return [200, json_encode(['data' => $o]), '']; }
  if (str_ends_with($u, '/he/warnings')) { if (getenv('ODD') === '1') return [200, '{"data":{"other":1}}', '']; $z = fn($h) => (new DateTime(sprintf("%+d hours", $h), new DateTimeZone('Asia/Jerusalem')))->format('Y-m-d H:i:s'); $w = fn($id, $ty, $s, $a, $b, $g) => ['wid' => $id, 'warning_type_id' => $ty, 'severity_id' => $s, 'groups' => $g, 'regions' => ['1', 2], 'valid_from' => $z($a), 'valid_to' => $z($b), 'full_he' => "טקסט\n $id", 'full_en' => "<b>text</b> $id"];
    if (getenv('NEW')) { $t = fn($w, $en, $he) => ['full_en' => $en, 'full_he' => $he] + $w; // no names for the numbers
      return [200, json_encode(['data' => ['full_warnings_data' => ['2026-12-30' => ['r-103' => [$t($w(1, '53', '3', -1, 5, ['18']), ' Yellow Warning of SIGNIFICANT PRECIPITATION in Gush Dan, was Red', 'אזהרה צהובה על כמות'), $t($w(2, '11', '3', -1, 6, ['17', '18']), ' update: Orange Warning of THUNDERSTORMS', 'x')],
        'r-76' => [$t($w(3, '7', '9', 1, 7, ['18']), '', ' אזהרה אדומה על הצפות'), $t($w(4, '2', '3', 2, 8, ['18']), 'Warning of WIND, prepared for red', 'אזהרה'), $t($w(5, '3', '4', -1, 9, ['18']), 'Orange Warning of HIGH SEA', 'x')]]], 'distinct_warnings' => []]]), '']; }
    return [200, json_encode(['data' => ['warnings_metadata' => ['warning_severity' => ['2' => ['severity_name' => 'אזהרה צהובה'], '4' => ['severity_name' => 'התרעה מוקדמת כתומה', 'text' => 'prepared for red'], '6' => ['severity_name' => 'אזהרה אדומה'], '9' => ['severity_name' => 'ירוק']]],
      'full_warnings_data' => ['x' => ['2026' => [$w(1, 5, 2, -1, 5, ['18']), $w(2, '11', '6', 1, 9, [18, 3]), $w(3, 2, 4, -2, 3, ['18']), $w(4, 2, 4, -9, -1, ['18']), $w(5, 2, 4, -1, 3, ['7']), $w(6, 99, 4, -1, 3, ['18']), $w(7, 2, 9, -1, 3, ['18']), $w(8, 2, getenv('ODD') ? 12 : 9, -1, 3, ['18'])]], 'y' => [$w(1, 5, 2, -1, 5, ['18'])]]]]), '']; }
  if (str_contains($u, 'IMSRadar4GIS_')) return [200, PNG, ''];
  if (str_contains($u, 'INCA_')) return [200, '<html>error</html>', ''];
  if (str_contains($u, 'metar?format=json&bbox')) return [200, json_encode([['lat' => 48.7, 'lon' => 2.4, 'temp' => 9, 'obsTime' => time() - 600, 'name' => 'Orly', 'icaoId' => 'LFPO', 'elev' => 89, 'raw' => 'x']]), ''];
  $now = intdiv(time(), 600) * 600;
  if (str_ends_with($u, '/stations')) return [200, json_encode(array_map(fn($x) => ['stationId' => $x[0], 'name' => "ST $x[0]", 'active' => true, 'location' => ['latitude' => $x[1], 'longitude' => $x[2]], 'monitors' => [['name' => 'TD', 'active' => true]]], [[1, 32.39, 34.94], [9, 29.55, 34.95]])), ''];
  if (str_contains($u, '/data/latest')) return [200, json_encode(['data' => [['datetime' => date('c', $now), 'channels' => [['name' => 'TD', 'value' => 8.5, 'valid' => true]]]]]), ''];
  if (str_contains($u, 'previous-runs')) { $b = intdiv(time(), 3600) * 3600 - 180 * 3600; $H = ['time' => array_map(fn($i) => $b + $i * 3600, range(0, 200))];
    foreach (['ecmwf_ifs025', 'gfs_seamless', 'icon_seamless', 'ukmo_seamless', 'meteofrance_seamless'] as $k => $m) $H["temperature_2m_previous_day1_$m"] = $k === 2 ? array_fill(0, 201, null) : array_fill(0, 201, 11.0 + $k);
    return [200, json_encode(['hourly' => $H]), '']; }
  if (str_contains($u, '/elevation')) return [200, json_encode(['elevation' => [10, 20]]), ''];
  $n = substr_count(parse_url($u, PHP_URL_QUERY), '%2C') + substr_count(explode('&', explode('latitude=', $u)[1] ?? '')[0], ',') + 1;
  $d = intdiv(time(), 86400) * 86400 - 86400; $days = (int)(explode('forecast_days=', $u)[1] ?? 1) + 1; $H = ['time' => array_map(fn($i) => $d + $i * 3600, range(0, $days * 24 - 1))];
  foreach (['ecmwf_ifs025', 'gfs_seamless', 'icon_seamless', 'ukmo_seamless', 'meteofrance_seamless'] as $k => $m) $H["temperature_2m_$m"] = array_fill(0, $days * 24, 11.0 + $k);
  return [200, json_encode($n > 1 ? array_fill(0, $n, ['hourly' => $H]) : ['hourly' => $H]), ''];
}
P
export CALLS="$ROOT/calls"; : > "$CALLS"
fail=0; check() { if [ "$2" = "$3" ]; then echo "ok   $1"; else echo "FAIL $1 (got $2, want $3)"; fail=1; fi; }
cd "$W"; P="php -d auto_prepend_file=$ROOT/stub.php"
# The app's requests come over HTTP; from the command line the same code runs with $_GET set
ask() { printf '<?php parse_str($argv[1],$_GET);$argv=["x"];require "api.php";' > app.php; $P app.php "$1"; }
j() { php -r '$j=json_decode(stream_get_contents(STDIN),true);echo eval("return ".$argv[1].";");' "$1"; }

L=$(ask 'radar=1')
check "radar: 13 measured, then 6 forecast, in order" "$(echo "$L" | j 'implode("",array_column($j["frames"],"k"))."/".(($t=array_column($j["frames"],"t"))===(function($a){sort($a);return $a;})($t)?"sorted":"no")')" "mmmmmmmmmmmmmffffff/sorted"
check "radar: times are real time" "$(echo "$L" | j 'abs($j["now"]-$j["frames"][12]["t"])<=300?"y":"n"')" y
check "radar: only file names of the source, no other path" "$(echo "$L" | grep -c 'passwd\|evil\|/sites')" 0
ask 'radar=1' >/dev/null; check "radar: one list request for everyone in 2 minutes" "$(grep -c radar_satellite "$CALLS")" 1
F=$(echo "$L" | j '$j["frames"][12]["f"]'); G=$(echo "$L" | j '$j["frames"][13]["f"]')
check "radar: image comes from the source once" "$(ask "radar_img=$F" | tail -c 4)$(ask "radar_img=$F" | tail -c 4)$(grep -c "$F" "$CALLS")" "restrest1"
check "radar: something that is not an image is refused" "$(ask "radar_img=$G" | j '$j["error"]')" not_found
check "radar: a name that is not in the list is refused, and not asked" "$(ask 'radar_img=IMSRadar4GIS_202001010000_0.png' | j '$j["error"]')$(grep -c 202001010000 "$CALLS")" not_found0
check "radar: no way out of the folder" "$(ask 'radar_img=../../config.php' | j '$j["error"]')" not_found
K=$(php -r 'echo sha1("radar_list");'); touch -d '10 minutes ago' "$ROOT/multimodel-cache/$K.json"
check "radar: source down, the last list serves for a while" "$(DOWN=1 ask 'radar=1' | j 'count($j["frames"])')" 19
touch -d '30 minutes ago' "$ROOT/multimodel-cache/$K.json"
check "radar: source down for long, not available" "$(DOWN=1 ask 'radar=1' | j '$j["error"]')" no_radar
check "radar: interruption is logged" "$(grep -c RADAR "$ROOT/multimodel-cache/monitor.log" | awk '{print ($1>0)?"y":"n"}')" y

W1=$(ask 'warn=1'); ask 'warn=1' >/dev/null
check "warnings: in force or ahead, for the public, known types; the strongest first, each once" "$(echo "$W1" | j 'implode(",",array_map(fn($w)=>$w["y"]."/".$w["l"],$j["warn"]))')" "11/3,2/2,5/1"
check "warnings: times, regions and plain text" "$(echo "$W1" | j '(abs($j["warn"][1]["b"]-time()-10800)<60?"y":"n").implode("",$j["warn"][1]["r"]).$j["warn"][1]["he"]."|".$j["warn"][1]["en"]')" "y12טקסט 3|text 3"
check "warnings: one request for everyone in 5 minutes" "$(grep -c '/he/warnings' "$CALLS")" 1
R1=$(ask 'warn_regions=1'); ask 'warn_regions=1' >/dev/null
check "warning regions: all of them, borders thinned to their corners, one request" "$(echo "$R1" | j 'count($j["r"])."/".count($j["r"]["1"][0])."/".count($j["r"]["2"][0])')/$(grep -c '/he/regions' "$CALLS")" "40/6/6/1"
KW=$(php -r 'echo sha1("warn_list");'); touch -d '1 hour ago' "$ROOT/multimodel-cache/$KW.json"
check "warnings: source down, the last list serves, with its own time" "$(DOWN=1 ask 'warn=1' | j 'count($j["warn"])."/".(($j["now"]-$j["t"])>3500?"old":"new")')" "3/old"
rm -f "$ROOT/multimodel-cache/$(php -r 'echo sha1("warn_list_fail");').json"; touch -d '4 hours ago' "$ROOT/multimodel-cache/$KW.json"
check "warnings: a level nobody named is not dropped in silence" "$(ODD=2 ask 'warn=1' | j '$j["error"]')" no_warnings
rm -f "$ROOT/multimodel-cache/$(php -r 'echo sha1("warn_list_fail");').json"
check "warnings: an answer in another form is not 'no warnings'" "$(ODD=1 ask 'warn=1' | j '$j["error"]')" no_warnings

rm -f "$ROOT/multimodel-cache/"*.json; : > "$ROOT/multimodel-cache/monitor.log"
L2=$(NEW=1 ask 'radar=1')
check "new form, radar: 13 measured by file name, a forecast or another area is never shown as a measurement" "$(echo "$L2" | j 'implode("",array_column($j["frames"],"k"))."/".(end($j["frames"])["t"]<=$j["now"]?"past":"ahead")')" "mmmmmmmmmmmmm/past"
check "new form, radar: the image is served" "$(NEW=1 ask "radar_img=$(echo "$L2" | j 'end($j["frames"])["f"]')" | tail -c 4)" rest
check "new form, radar: pictures of another area are logged" "$(grep -c 'another area' "$ROOT/multimodel-cache/monitor.log")" 1
rm -f "$ROOT/multimodel-cache/"*.json
check "new form, radar: only a forecast is not a radar, and the log says which lists came" "$(NEW=none ask 'radar=1' | j '$j["error"]')/$(grep -c 'its lists: radarForecast,composite,odd' "$ROOT/multimodel-cache/monitor.log")" "no_radar/1"
W2=$(NEW=1 ask 'warn=1')
check "new form, warnings: the level from the text, then from the number" "$(echo "$W2" | j 'implode(",",array_map(fn($w)=>$w["y"]."/".$w["l"],$j["warn"]))')" "7/3,11/2,53/1,2/1"
rm -f "$ROOT/multimodel-cache/"*.json
: > "$CALLS"; A=$(ask 'lat=48.85&lon=2.35'); B=$(ask 'lat=48.80&lon=2.40')
check "METAR: two people in one square, one request" "$(grep -c 'metar?' "$CALLS")$(echo "$A$B" | grep -o '"icao":"LFPO"' | wc -l | tr -d ' ')" "14"

echo '{"9":'"$(date +%s)"'}' > "$ROOT/multimodel-data/watch_stations.json"; rm -f "$ROOT"/multimodel-cache/*.json
check "watched station is collected with the hourly run" "$($P api.php collect | tr '\n' ' ')" "watched stations: 1 collect: ok, 1 stations "
q() { php -r '$d=new PDO("sqlite:".$argv[1]);echo $d->query($argv[2])->fetchColumn();' "$ROOT/multimodel-data/obs_history.sqlite" "$1"; }
check "watched station has a reading and a model value" "$(q 'SELECT temp||"/"||model FROM obs WHERE id=9')" "8.5/13.0"
php -r '$d=new PDO("sqlite:".$argv[1]);$d->exec("DELETE FROM obs WHERE id=1");$q=$d->prepare("INSERT OR IGNORE INTO obs (id,t,temp) VALUES (1,?,10.5)");$h=intdiv(time(),3600)*3600;for($i=1;$i<=160;$i++)$q->execute([$h-$i*3600-600]);' "$ROOT/multimodel-data/obs_history.sqlite"
V=$($P api.php verify IMS:1)
check "card: a model without data is left out and named, the rest are ranked" "$(echo "$V" | j 'count($j["list"])."/".implode(",",$j["left_out"])."/".$j["list"][0]["id"]')" "4/icon_seamless/ecmwf_ifs025"
touch -d '10 days ago' "$ROOT/multimodel-cache/old.json"; $P api.php collect >/dev/null
check "old cached answers are deleted" "$(ls "$ROOT/multimodel-cache" | grep -c '^old.json')" 0
cat > ttl.php <<'T'
<?php require "alerts_lib.php"; $d = fn($h) => new DateTime("2026-12-22 $h:00", new DateTimeZone("Asia/Jerusalem")); $s = ["qf" => 22, "qt" => 7];
echo implode(",", [mm_ttl($s, 1800, $d("12:00")), mm_ttl($s, 1800, $d("21:45")), mm_ttl($s, 7200, $d("20:00")), mm_ttl($s, 7200, $d("21:30")), mm_ttl(["qf" => 5, "qt" => 5], 7200, $d("21:30")), mm_ttl(["qf" => 20, "qt" => 7], 7200, $d("20:00")), mm_ttl(["qf" => 0, "qt" => 6], 7200, $d("23:00")), mm_fmt_temp(-3, false) === "\u{2066}-3°C\u{2069}" ? "iso" : "no"]);
T
check "late delivery stops at the start of the quiet hours" "$($P ttl.php)" "1800,900,7200,1800,7200,7200,3600,iso"
check "no php warnings" "$(echo "$L$A$V$W1$R1$L2" | grep -ci 'warning\|fatal\|deprecated')$(echo "$W2" | grep -c 'Warning: \|Fatal error\|Deprecated: ')" 00
exit $fail
