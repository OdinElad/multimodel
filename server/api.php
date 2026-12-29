<?php
/**
 * MultiModel: station observations proxy.
 * Israel: Israel Meteorological Service (IMS Envista API, needs a token in config.php).
 * Everywhere else (and fallback): NOAA Aviation Weather Center METAR (public, no key).
 * Results are cached for 10 minutes so the source APIs get very few requests.
 *
 * Diagnostics: run `php api.php diag` on the server (command line only; over HTTP ?diag returns 404).
 */
declare(strict_types=1);
// Hourly collection for one fixed place (Pardes Hanna), started from alerts_cron.php or with: php api.php collect
// It is the same request the app makes for that place, with the same caches, so a station is still asked at most once in 10 minutes.
if (PHP_SAPI === 'cli' && (defined('MM_COLLECT') || ($argv[1] ?? '') === 'collect')) {
  if (!defined('MM_COLLECT')) define('MM_COLLECT', true);
  $_GET = ['lat' => '32.47', 'lon' => '34.97'];
}
if (PHP_SAPI !== 'cli') {
  header('Content-Type: application/json; charset=utf-8');
  header('Cache-Control: no-store');
  header('X-Content-Type-Options: nosniff');
}
// Allow the app (hosted on GitHub Pages) to call this endpoint.
$allowed = ['https://odinelad.github.io'];
$origin = $_SERVER['HTTP_ORIGIN'] ?? '';
if (in_array($origin, $allowed, true)) { header('Access-Control-Allow-Origin: ' . $origin); header('Vary: Origin'); }

$cfgFile = __DIR__ . '/config.php';
$cfg = is_file($cfgFile) ? (require $cfgFile) : [];
$IMS_TOKEN = is_array($cfg) ? trim((string)($cfg['ims_token'] ?? '')) : '';
// Cache lives outside the public web folder, so it is never reachable from the internet. No fallback inside public_html.
$CACHE = dirname(__DIR__, 2) . '/multimodel-cache';
if (!is_dir($CACHE)) { @mkdir($CACHE, 0700, true); }
$CACHE_OK = is_dir($CACHE) && is_writable($CACHE);
if (!$CACHE_OK) { error_log('multimodel: private cache folder missing or not writable: ' . $CACHE); }

function out(array $a, int $code = 200): void {
  if (defined('MM_COLLECT')) { echo 'collect: ', !empty($a['ok']) ? 'ok, ' . count($a['cands'] ?? []) . ' stations' : 'failed (' . ($a['error'] ?? '') . ')', "\n"; exit; }
  http_response_code($code); echo json_encode($a, JSON_UNESCAPED_UNICODE); exit; }

if (!function_exists('http_get')) {
  function http_get(string $url, array $headers = [], int $timeout = 8): array {
    $ch = curl_init($url);
    curl_setopt_array($ch, [
      CURLOPT_RETURNTRANSFER => true, CURLOPT_TIMEOUT => $timeout, CURLOPT_CONNECTTIMEOUT => 5,
      CURLOPT_HTTPHEADER => $headers, CURLOPT_IPRESOLVE => CURL_IPRESOLVE_V4, CURLOPT_FOLLOWLOCATION => true,
      CURLOPT_USERAGENT => 'MultiModel/1.0 (free personal weather app)',
    ]);
    $body = curl_exec($ch);
    $code = (int)curl_getinfo($ch, CURLINFO_HTTP_CODE);
    $err = curl_error($ch);
    curl_close($ch);
    return [$code, $body === false ? '' : (string)$body, $err];
  }
}
function cache_get(string $key, int $ttl): ?array {
  $f = $GLOBALS['CACHE'] . '/' . sha1($key) . '.json';
  if (is_file($f) && time() - filemtime($f) < $ttl) { $d = json_decode((string)file_get_contents($f), true); return is_array($d) ? $d : null; }
  return null;
}
function cache_put(string $key, $data): void { @file_put_contents($GLOBALS['CACHE'] . '/' . sha1($key) . '.json', json_encode(['v' => $data], JSON_UNESCAPED_UNICODE), LOCK_EX); }
// Monitoring (IMS terms, section 10): every failed or stale fetch is logged with a timestamp,
// so interruptions in the data feed can be identified and reported. The log is capped at ~200 lines.
function log_issue(string $src, string $msg): void {
  $f = $GLOBALS['CACHE'] . '/monitor.log';
  $line = gmdate('Y-m-d H:i:s') . "Z [$src] $msg\n";
  $old = is_file($f) ? (array)@file($f) : [];
  $old = array_slice($old, -199);
  @file_put_contents($f, implode('', $old) . $line, LOCK_EX);
}
function recent_issues(int $n = 20): array {
  $f = $GLOBALS['CACHE'] . '/monitor.log';
  return is_file($f) ? array_map('trim', array_slice((array)@file($f), -$n)) : [];
}
// A ceiling on how many requests this server sends to one source in an hour. Counts requests only: nothing about who asked.
function budget(string $src, int $max): bool {
  $k = 'budget_' . $src . '_' . gmdate('YmdH'); $n = (int)(cache_get($k, 3600)['v'] ?? 0) + 1;
  if ($n > $max) { if ($n === $max + 1) log_issue($src, "hourly ceiling of $max requests reached"); if ($n <= $max + 1) cache_put($k, $n); return false; }
  cache_put($k, $n); return true;
}
// Old cached answers are deleted (hourly, with the collection): nothing here is used after 9 days, and radar images after 3 hours.
function cache_clean(): void {
  foreach ((array)glob($GLOBALS['CACHE'] . '/*.json') as $f) if (time() - (int)@filemtime($f) > 9 * 86400) @unlink($f);
  foreach ((array)glob($GLOBALS['CACHE'] . '/radar/*') as $f) if (time() - (int)@filemtime($f) > 3 * 3600) @unlink($f);
}
function dist_km(float $a, float $b, float $c, float $d): float {
  $r = M_PI / 180; $h = sin(($c - $a) * $r / 2) ** 2 + cos($a * $r) * cos($c * $r) * sin(($d - $b) * $r / 2) ** 2;
  return 2 * 6371 * asin(min(1.0, sqrt($h)));
}

// ---------- representativeness helpers ----------
// A station only stands for the user's place if it is in a similar setting. Distance alone is not enough:
// a coastal station 6 km away can be 4 degrees warmer at night than a town 9 km inland.
// So every candidate carries its elevation and (in Israel) its distance from the Mediterranean coast,
// and the app picks a station only if both are close to the user's own values.
const IL_COAST = [ // Israel's Mediterranean coastline, north to south (lat, lon), accurate to about 1 km
  [33.093,35.105],[33.005,35.088],[32.920,35.068],[32.865,35.040],[32.820,35.000],[32.828,34.957],
  [32.760,34.950],[32.690,34.930],[32.610,34.915],[32.500,34.890],[32.470,34.877],[32.410,34.866],
  [32.330,34.845],[32.250,34.825],[32.170,34.800],[32.080,34.765],[32.050,34.750],[32.020,34.740],
  [31.930,34.690],[31.800,34.630],[31.670,34.550],[31.610,34.510],[31.520,34.430],[31.320,34.220]];
function coast_km(float $lat, float $lon): ?float {
  if ($lat < 31.2 || $lat > 33.4 || $lon > 35.95) return null; // only meaningful for the Mediterranean side of Israel
  $kx = 111.32 * cos($lat * M_PI / 180); $ky = 110.57; $best = INF;
  for ($i = 0; $i < count(IL_COAST) - 1; $i++) {
    [$a1, $o1] = IL_COAST[$i]; [$a2, $o2] = IL_COAST[$i + 1];
    $ax = ($o1 - $lon) * $kx; $ay = ($a1 - $lat) * $ky; $bx = ($o2 - $lon) * $kx; $by = ($a2 - $lat) * $ky;
    $dx = $bx - $ax; $dy = $by - $ay; $l2 = $dx * $dx + $dy * $dy;
    $t = $l2 > 0 ? max(0.0, min(1.0, -($ax * $dx + $ay * $dy) / $l2)) : 0.0;
    $best = min($best, hypot($ax + $t * $dx, $ay + $t * $dy));
  }
  return round($best, 1);
}
// Elevation of station points (never the user's position) from the Open-Meteo elevation API (90 m DEM), up to 100 per request.
function station_elevations(array $pts): array {
  $out = [];
  foreach (array_chunk($pts, 100, true) as $chunk) {
    $la = implode(',', array_map(fn($p) => sprintf('%.4f', $p[0]), $chunk));
    $lo = implode(',', array_map(fn($p) => sprintf('%.4f', $p[1]), $chunk));
    [$code, $body] = http_get("https://api.open-meteo.com/v1/elevation?latitude=$la&longitude=$lo", [], 15);
    $e = $code === 200 ? (json_decode($body, true)['elevation'] ?? null) : null;
    if (!is_array($e)) { log_issue('ELEV', "elevation lookup failed: HTTP $code"); continue; }
    $keys = array_keys($chunk);
    foreach ($keys as $i => $k) if (isset($e[$i]) && is_numeric($e[$i])) $out[$k] = (float)$e[$i];
  }
  return $out;
}

// ---------- IMS (Israel) ----------
function ims_stations(string $tok): array {
  $c = cache_get('ims_stations_v2', 86400);
  if ($c !== null) return (array)$c['v'];
  [$code, $body, $err] = http_get('https://api.ims.gov.il/v1/envista/stations', ['Authorization: ApiToken ' . $tok], 20);
  if ($code !== 200) { log_issue('IMS', "stations list failed: HTTP $code $err"); return []; }
  $list = [];
  foreach ((array)json_decode($body, true) as $s) {
    if (!is_array($s) || (isset($s['active']) && !$s['active'])) continue;
    $la = $s['location']['latitude'] ?? null; $lo = $s['location']['longitude'] ?? null;
    if (!is_numeric($la) || !is_numeric($lo)) continue;
    $hasTD = false;
    foreach ((array)($s['monitors'] ?? []) as $m) {
      if (($m['name'] ?? '') === 'TD' && (!isset($m['active']) || $m['active'])) { $hasTD = true; break; }
    }
    if ($hasTD) $list[] = ['id' => (int)$s['stationId'], 'name' => (string)$s['name'], 'lat' => (float)$la, 'lon' => (float)$lo,
                           'coast_km' => coast_km((float)$la, (float)$lo), 'elev' => null];
  }
  $el = station_elevations(array_map(fn($s) => [$s['lat'], $s['lon']], $list));
  foreach ($list as $i => &$s) { if (isset($el[$i])) $s['elev'] = round($el[$i]); } unset($s);
  // Without elevations the list is cached for 1 hour only, so a temporary failure is retried soon.
  if ($list) cache_put('ims_stations_v2', $list);
  if ($list && count($el) < count($list)) @touch($GLOBALS['CACHE'] . '/' . sha1('ims_stations_v2') . '.json', time() - 86400 + 3600);
  return $list;
}
function ims_candidates(float $lat, float $lon, string $tok): array {
  $st = ims_stations($tok);
  foreach ($st as &$s) { $s['d'] = dist_km($lat, $lon, $s['lat'], $s['lon']); } unset($s);
  usort($st, fn($a, $b) => $a['d'] <=> $b['d']);
  $out = [];
  foreach (array_slice($st, 0, 6) as $s) {
    if ($s['d'] > 25) break;
    $r = ims_reading($s, $tok, round($s['d'], 1));
    if ($r) $out[] = $r;
  }
  return $out;
}
// The latest reading of one station (asked at most once in 10 minutes), or null when it has no valid recent temperature.
function ims_reading(array $s, string $tok, float $dist): ?array {
    $ck = 'ims_' . $s['id'];
    $c = cache_get($ck, 600);
    if ($c === null) { // one request at a time for a station: whoever waited here uses the answer the first one brought
      $lock = @fopen($GLOBALS['CACHE'] . '/st' . ((int)$s['id'] % 32) . '.lock', 'c'); if ($lock) flock($lock, LOCK_EX);
      $c = cache_get($ck, 600);
    }
    if ($c === null) {
      [$code, $body, $err] = http_get("https://api.ims.gov.il/v1/envista/stations/{$s['id']}/data/latest", ['Authorization: ApiToken ' . $tok]);
      $d = $code === 200 ? json_decode($body, true) : null;
      if ($code !== 200) log_issue('IMS', "station {$s['id']} latest failed: HTTP $code $err");
      cache_put($ck, $d);
    } else { $d = $c['v']; }
    $row = $d['data'][0] ?? null;
    if (!is_array($row)) return null;
    $x = []; // the channels used later: temperature, humidity, wind speed, rain
    foreach ((array)($row['channels'] ?? []) as $ch) {
      $nm = $ch['name'] ?? '';
      if (in_array($nm, ['TD', 'RH', 'WS', 'Rain'], true) && !isset($x[$nm]) && (!isset($ch['valid']) || $ch['valid']) && is_numeric($ch['value'] ?? null)) $x[$nm] = (float)$ch['value'];
    }
    $td = $x['TD'] ?? null;
    $ts = strtotime((string)($row['datetime'] ?? ''));
    if ($td === null || !$ts || time() - $ts > 7200) { log_issue('IMS', "station {$s['id']} has no valid recent TD reading"); return null; }
    return ['source' => 'IMS', 'id' => $s['id'], 'name' => ucwords(strtolower($s['name'])), 'lat' => $s['lat'], 'lon' => $s['lon'],
              'dist_km' => $dist, 'elev' => $s['elev'], 'coast_km' => $s['coast_km'], 'temp_c' => $td, 'time' => $ts, '_x' => $x];
}

// ---------- METAR (worldwide) ----------
function metar_candidates(float $lat, float $lon): array {
  // The query area is snapped to a 0.5 degree grid, so NOAA gets an area and never the user's own (rounded) position.
  // Half-width 1.25 degrees keeps every station within the 50 km limit inside the box (up to about 63 degrees latitude).
  $g = 0.5; $b = 1.25; $cLat = round($lat / $g) * $g; $cLon = round($lon / $g) * $g;
  $bbox = sprintf('%.2f,%.2f,%.2f,%.2f', $cLat - $b, $cLon - $b, $cLat + $b, $cLon + $b);
  // Everyone in the same half-degree square shares one request in 10 minutes. Past the hourly ceiling nothing more is asked (a script gone wild).
  $c = cache_get("metar_box_$bbox", 600);
  if ($c !== null) $j = $c['v'];
  else {
    if (!budget('METAR', 600)) return [];
    [$code, $body, $err] = http_get('https://aviationweather.gov/api/data/metar?format=json&bbox=' . $bbox);
    if ($code !== 200 && $code !== 204) { log_issue('METAR', "bbox $bbox failed: HTTP $code $err"); return []; }
    $j = $code === 204 ? [] : json_decode($body, true);
    if (is_array($j)) cache_put("metar_box_$bbox", $j = array_map(fn($m) => is_array($m) ? array_intersect_key($m, array_flip(['lat', 'lon', 'temp', 'obsTime', 'name', 'icaoId', 'elev'])) : null, $j));
  }
  if (!is_array($j)) return [];
  $out = [];
  foreach ($j as $m) {
    if (!is_array($m)) continue;
    $la = $m['lat'] ?? null; $lo = $m['lon'] ?? null; $t = $m['temp'] ?? null; $ts = $m['obsTime'] ?? null;
    if (!is_numeric($la) || !is_numeric($lo) || !is_numeric($t) || !is_numeric($ts)) continue;
    if (time() - (int)$ts > 3 * 3600) continue;
    $d = dist_km($lat, $lon, (float)$la, (float)$lo);
    if ($d > 25) continue;
    $nm = trim(explode(',', (string)($m['name'] ?? ''))[0]);
    $out[] = ['source' => 'METAR', 'name' => $nm !== '' ? $nm : (string)($m['icaoId'] ?? ''), 'icao' => (string)($m['icaoId'] ?? ''),
              'lat' => (float)$la, 'lon' => (float)$lo, 'dist_km' => round($d, 1), 'elev' => is_numeric($m['elev'] ?? null) ? round((float)$m['elev']) : null,
              'coast_km' => coast_km((float)$la, (float)$lo), 'temp_c' => (float)$t, 'time' => (int)$ts];
  }
  usort($out, fn($a, $b) => $a['dist_km'] <=> $b['dist_km']);
  return array_slice($out, 0, 4);
}

// ---------- model forecast at the station points ----------
// For every candidate station: the median of the same 5 models the app shows, at the station's own position
// and at the time of the measurement. The app compares it with the measurement to learn how far off the models
// are in this area right now, and corrects the forecast for the user's place by that amount.
// Only station positions are sent to Open-Meteo (never the user's). Cached 30 minutes per station.
const OM_MODELS = 'ecmwf_ifs025,gfs_seamless,icon_seamless,ukmo_seamless,meteofrance_seamless';
function add_model_temps(array $cands): array {
  $need = [];
  foreach ($cands as $i => $c) {
    $ck = sprintf('om_%.3f_%.3f', $c['lat'], $c['lon']);
    $hit = cache_get($ck, 1800);
    if ($hit !== null) $cands[$i]['_om'] = $hit['v']; else $need[$i] = $ck;
  }
  if ($need) {
    $idx = array_keys($need);
    $la = implode(',', array_map(fn($i) => sprintf('%.4f', $cands[$i]['lat']), $idx));
    $lo = implode(',', array_map(fn($i) => sprintf('%.4f', $cands[$i]['lon']), $idx));
    [$code, $body, $err] = http_get("https://api.open-meteo.com/v1/forecast?latitude=$la&longitude=$lo&hourly=temperature_2m&models=" . OM_MODELS .
      '&timezone=GMT&timeformat=unixtime&past_days=1&forecast_days=2', [], 15); // 2: until 23:59 UTC there is always a next hour
    $j = $code === 200 ? json_decode($body, true) : null;
    if (!is_array($j)) { log_issue('OM', "station model temps failed: HTTP $code $err"); }
    else {
      if (isset($j['hourly'])) $j = [$j]; // a single location comes back as an object, several as a list
      foreach ($idx as $k => $i) {
        $h = $j[$k]['hourly'] ?? null;
        if (!is_array($h) || !isset($h['time'])) continue;
        cache_put($need[$i], $h); $cands[$i]['_om'] = $h;
      }
    }
  }
  foreach ($cands as $i => $c) {
    $h = $c['_om'] ?? null; unset($cands[$i]['_om']);
    $cands[$i]['model_c'] = null;
    if (!is_array($h)) continue;
    $T = $h['time']; $n = count($T); $t = (int)$c['time']; $k = null;
    for ($x = 0; $x < $n - 1; $x++) if ($T[$x] <= $t && $t <= $T[$x + 1]) { $k = $x; break; }
    if ($k === null) continue;
    $f = ($t - $T[$k]) / max(1, $T[$k + 1] - $T[$k]);
    $vals = []; $mv = [];
    foreach (explode(',', OM_MODELS) as $m) {
      $a = $h['temperature_2m_' . $m] ?? null;
      if (!is_array($a) || !is_numeric($a[$k] ?? null) || !is_numeric($a[$k + 1] ?? null)) continue;
      $vals[] = $mv[$m] = $a[$k] + ($a[$k + 1] - $a[$k]) * $f;
    }
    if (count($vals) < 2) continue;
    $cands[$i]['_mv'] = $mv;
    sort($vals); $m = count($vals);
    $cands[$i]['model_c'] = round($m % 2 ? $vals[intdiv($m, 2)] : ($vals[$m / 2 - 1] + $vals[$m / 2]) / 2, 1);
  }
  return $cands;
}

// ---------- history for testing the station correction ----------
// Keeps the station readings that were fetched anyway, next to what each model said for the station at that time.
// Station data only: nothing about the user or the place that was asked for. Outside the web folder, deleted after 120 days.
// A failure here never affects the answer to the app.
function obs_history(array $cands): void {
  try {
    $dir = dirname(__DIR__, 2) . '/multimodel-data';
    if (!is_dir($dir) || !is_writable($dir)) return;
    $db = new PDO('sqlite:' . $dir . '/obs_history.sqlite', null, null, [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION, PDO::ATTR_TIMEOUT => 2]);
    $db->exec('CREATE TABLE IF NOT EXISTS obs (id INTEGER, t INTEGER, name TEXT, lat REAL, lon REAL, elev REAL, coast_km REAL,
      temp REAL, rh REAL, ws REAL, rain REAL, model REAL, models TEXT, PRIMARY KEY (id, t))');
    $q = $db->prepare('INSERT OR IGNORE INTO obs VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)');
    foreach ($cands as $c) {
      if ($c['source'] !== 'IMS' || ($c['model_c'] ?? null) === null) continue;
      $x = $c['_x'] ?? [];
      $q->execute([$c['id'], $c['time'], $c['name'], $c['lat'], $c['lon'], $c['elev'], $c['coast_km'], $c['temp_c'], $x['RH'] ?? null, $x['WS'] ?? null,
        $x['Rain'] ?? null, $c['model_c'], json_encode(array_map(fn($v) => round($v, 1), $c['_mv'] ?? []))]);
    }
    if (defined('MM_COLLECT')) $db->prepare('DELETE FROM obs WHERE t < ?')->execute([time() - 120 * 86400]);
  } catch (Throwable $e) { log_issue('HIST', $e->getMessage()); }
}
// Two more areas for one week (hills and south), to check the median of the stations against the current correction there too.
// The same request the app makes for these places, once an hour, with the same caches. Ends by itself.
const EXTRA_AREAS = ['Jerusalem' => [31.78, 35.20], 'Beer Sheva' => [31.25, 34.79]];
const EXTRA_UNTIL = '2027-01-05T00:00:00Z';
function collect_extra(string $tok, int $now): array {
  $out = [];
  if ($tok === '' || $now >= strtotime(EXTRA_UNTIL)) return $out;
  foreach (EXTRA_AREAS as $name => [$la, $lo]) {
    $c = ims_candidates($la, $lo, $tok);
    if (!$c) continue;
    obs_history(add_model_temps($c));
    $out[] = $name . ' ' . count($c);
  }
  return $out;
}
// The accuracy card needs a week of readings that this server kept itself, so it used to exist only around Pardes Hanna.
// Now a station the app asks about is collected hourly too, from the moment it is asked and as long as someone near it opens the app.
// The list holds station numbers only (never who asked or from where), at most MM_WATCH_MAX of them, each for 14 days after the last ask.
const MM_WATCH_MAX = 20;
function watch_file(): string { return dirname(__DIR__, 2) . '/multimodel-data/watch_stations.json'; }
function watch_list(): array {
  $w = is_file(watch_file()) ? json_decode((string)@file_get_contents(watch_file()), true) : [];
  return is_array($w) ? array_filter($w, fn($t) => is_int($t) && time() - $t < 14 * 86400) : [];
}
function watch_station(int $id): void {
  if (!is_dir(dirname(watch_file()))) return;
  $w = watch_list();
  if (isset($w[$id]) ? time() - $w[$id] < 43200 : count($w) >= MM_WATCH_MAX) return;
  $w[$id] = time(); @file_put_contents(watch_file(), json_encode($w), LOCK_EX);
}
function collect_watched(string $tok): int {
  $w = watch_list(); if (!$w || $tok === '') return 0;
  $c = [];
  foreach (ims_stations($tok) as $s) if (isset($w[$s['id']])) { $r = ims_reading($s, $tok, 0.0); if ($r) $c[] = $r; }
  if ($c) obs_history(add_model_temps($c));
  return count($c);
}
function drop_private(array $cands): array { foreach ($cands as &$c) unset($c['_x'], $c['_mv']); unset($c); return $cands; }

// ---------- diagnostics (command line only) ----------
// Run on the server:  php api.php diag     Over HTTP the diagnostics do not exist (404).
if (PHP_SAPI !== 'cli' && isset($_GET['diag'])) out(['ok' => false, 'error' => 'not_found'], 404);
if (PHP_SAPI === 'cli' && ($argv[1] ?? '') === 'diag') {
  $r = ['php' => PHP_VERSION, 'curl' => function_exists('curl_init'), 'cache_writable' => $CACHE_OK, 'ims_token_set' => $IMS_TOKEN !== ''];
  if ($r['curl']) {
    [$c, , $e] = http_get('https://aviationweather.gov/api/data/metar?ids=LLBG&format=json');
    $r['aviationweather_http'] = $c; if ($e) $r['aviationweather_error'] = $e;
    $r['metar_test_tel_aviv'] = metar_candidates(32.08, 34.78);
    if ($IMS_TOKEN !== '') {
      [$c2, , $e2] = http_get('https://api.ims.gov.il/v1/envista/stations/178/data/latest', ['Authorization: ApiToken ' . $IMS_TOKEN]);
      $r['ims_http'] = $c2; if ($e2) $r['ims_error'] = $e2;
      $r['ims_test_pardes_hanna'] = drop_private(add_model_temps(ims_candidates(32.47, 34.97, $IMS_TOKEN)));
      $r['user_coast_km_pardes_hanna'] = coast_km(32.47, 34.97);
    }
  }
  $r['recent_issues'] = recent_issues();
  out($r);
}

// ---------- accuracy check against a real station (the "most accurate model here" card) ----------
// For one station: the forecast each model gave a day ahead (Open-Meteo Previous Runs API, temperature_2m_previous_day1),
// at the station's own position, compared hour by hour with what the station measured over the last 7 days.
// The app chooses the station (the most representative one near the user) and sends only its id, never the user's position.
// Only the station position is sent to Open-Meteo. Results are cached for 1 hour per station.
const VERIFY_DAYS = 7;
const VERIFY_MIN_HOURS = 118; // about 70% of the 168 hours in 7 days
function hour_key(int $ts): int { return intdiv($ts, 3600) * 3600; }
// IMS: only the readings this server kept itself (see obs_history), never past data asked from IMS.
// Each hour takes the kept reading closest to it, within 25 minutes (same rule as METAR).
function ims_hourly(int $id): array {
  $f = dirname(__DIR__, 2) . '/multimodel-data/obs_history.sqlite';
  if (!is_file($f)) return [];
  $best = [];
  try {
    $db = new PDO('sqlite:' . $f, null, null, [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION, PDO::ATTR_TIMEOUT => 2]);
    $q = $db->prepare('SELECT t, temp FROM obs WHERE id = ? AND t >= ?');
    $q->execute([$id, time() - VERIFY_DAYS * 86400 - 3600]);
    foreach ($q as $r) {
      $t = (int)$r['t']; $h = hour_key($t + 1800); $d = abs($t - $h);
      if ($d <= 1500 && (!isset($best[$h]) || $d < $best[$h][0])) $best[$h] = [$d, (float)$r['temp']];
    }
  } catch (Throwable $e) { log_issue('HIST', $e->getMessage()); return []; }
  return array_map(fn($x) => $x[1], $best);
}
// METAR: reports usually come at :00 or :50/:20. Each hour takes the report closest to it, within 25 minutes.
function metar_hourly(string $icao): array {
  $ck = "metar_hist_$icao"; $c = cache_get($ck, 3600);
  if ($c === null) {
    [$code, $body, $err] = http_get('https://aviationweather.gov/api/data/metar?format=json&hours=' . (VERIFY_DAYS * 24 + 12) . '&ids=' . $icao, [], 15);
    $j = $code === 200 ? json_decode($body, true) : null;
    if (!is_array($j)) { log_issue('METAR', "history $icao failed: HTTP $code $err"); return ['info' => null, 'obs' => []]; }
    $info = null; $best = [];
    foreach ($j as $m) {
      if (!is_array($m) || !is_numeric($m['temp'] ?? null) || !is_numeric($m['obsTime'] ?? null)) continue;
      if ($info === null && is_numeric($m['lat'] ?? null) && is_numeric($m['lon'] ?? null))
        $info = ['name' => trim(explode(',', (string)($m['name'] ?? $icao))[0]) ?: $icao, 'lat' => (float)$m['lat'], 'lon' => (float)$m['lon']];
      $t = (int)$m['obsTime']; $h = hour_key($t + 1800); $d = abs($t - $h);
      if ($d > 1500) continue;
      if (!isset($best[$h]) || $d < $best[$h][0]) $best[$h] = [$d, (float)$m['temp']];
    }
    $c = ['v' => ['info' => $info, 'obs' => array_map(fn($x) => $x[1], $best)]];
    cache_put($ck, $c['v']);
  }
  $v = (array)$c['v']; $obs = [];
  foreach ((array)($v['obs'] ?? []) as $ts => $t) $obs[(int)$ts] = (float)$t;
  return ['info' => $v['info'] ?? null, 'obs' => $obs];
}
// Day-ahead forecast of every model at the station position, hourly, for the last 7 days.
function prev_day_forecasts(float $lat, float $lon): ?array {
  $ck = sprintf('prev1_%.3f_%.3f', $lat, $lon); $c = cache_get($ck, 3 * 3600);
  if ($c !== null) return (array)$c['v'];
  [$code, $body, $err] = http_get(sprintf('https://previous-runs-api.open-meteo.com/v1/forecast?latitude=%.4f&longitude=%.4f', $lat, $lon) .
    '&hourly=temperature_2m_previous_day1&models=' . OM_MODELS . '&past_days=' . VERIFY_DAYS . '&forecast_days=1&timezone=GMT&timeformat=unixtime', [], 20);
  $j = $code === 200 ? json_decode($body, true) : null;
  $h = is_array($j) ? ($j['hourly'] ?? null) : null;
  if (!is_array($h) || !isset($h['time'])) { log_issue('OM', "previous runs failed: HTTP $code $err"); return null; }
  cache_put($ck, $h);
  return $h;
}
function verify_station(string $src, string $id, string $tok): array {
  if ($src === 'IMS') {
    if ($tok === '' || !ctype_digit($id)) return ['ok' => false, 'error' => 'bad_station'];
    $st = null;
    foreach (ims_stations($tok) as $s) if ((int)$s['id'] === (int)$id) { $st = $s; break; }
    if (!$st) return ['ok' => false, 'error' => 'bad_station'];
    $info = ['name' => ucwords(strtolower($st['name'])), 'lat' => $st['lat'], 'lon' => $st['lon']];
    $obs = ims_hourly((int)$id);
  } elseif ($src === 'METAR') {
    if (!preg_match('/^[A-Z0-9]{4}$/', $id)) return ['ok' => false, 'error' => 'bad_station'];
    $m = metar_hourly($id); $info = $m['info']; $obs = $m['obs'];
    if (!$info) return ['ok' => false, 'error' => 'no_data'];
  } else return ['ok' => false, 'error' => 'bad_station'];
  if ($src === 'IMS' && PHP_SAPI !== 'cli') watch_station((int)$id);
  if (count($obs) < VERIFY_MIN_HOURS) return ['ok' => false, 'error' => 'few_hours', 'hours' => count($obs)];
  $h = prev_day_forecasts((float)$info['lat'], (float)$info['lon']);
  if (!$h) return ['ok' => false, 'error' => 'no_forecast'];
  $now = time(); $series = [];
  foreach (explode(',', OM_MODELS) as $mid) {
    $a = $h['temperature_2m_previous_day1_' . $mid] ?? null;
    if (is_array($a)) $series[$mid] = $a;
  }
  // A model that is missing for much of the week (a gap at the source) is left out, and named, instead of hiding the whole card.
  $from = $now - VERIFY_DAYS * 86400; $hrs = [];
  foreach ($h['time'] as $i => $ts) if ((int)$ts >= $from && (int)$ts <= $now && isset($obs[(int)$ts])) $hrs[] = $i;
  $left = [];
  foreach (explode(',', OM_MODELS) as $mid) {
    $k = isset($series[$mid]) ? count(array_filter($hrs, fn($i) => is_numeric($series[$mid][$i] ?? null))) : 0;
    if ($k < VERIFY_MIN_HOURS) { $left[] = $mid; unset($series[$mid]); }
  }
  if (count($hrs) < VERIFY_MIN_HOURS) return ['ok' => false, 'error' => 'few_hours', 'hours' => count($hrs)];
  if (count($series) < 3) return ['ok' => false, 'error' => 'no_forecast'];
  // Only hours where the station and every model have a value, so all models are judged on the same hours.
  $err = array_fill_keys(array_keys($series), []);
  foreach ($h['time'] as $i => $ts) {
    $ts = (int)$ts;
    if ($ts < $from || $ts > $now || !isset($obs[$ts])) continue;
    $row = [];
    foreach ($series as $mid => $a) { if (!is_numeric($a[$i] ?? null)) { $row = null; break; } $row[$mid] = (float)$a[$i] - $obs[$ts]; }
    if ($row === null) continue;
    foreach ($row as $mid => $e) $err[$mid][] = $e;
  }
  $n = count(reset($err));
  if ($n < VERIFY_MIN_HOURS) return ['ok' => false, 'error' => 'few_hours', 'hours' => $n];
  $list = [];
  foreach ($err as $mid => $e) {
    $list[] = ['id' => $mid, 'mae' => round(array_sum(array_map('abs', $e)) / $n, 2), 'bias' => round(array_sum($e) / $n, 2), 'n' => $n];
  }
  usort($list, fn($a, $b) => $a['mae'] <=> $b['mae']);
  return ['ok' => true, 'source' => $src, 'id' => $id, 'name' => $info['name'], 'lat' => $info['lat'], 'lon' => $info['lon'],
          'hours' => $n, 'days' => (int)round($n / 24), 'list' => $list] + ($left ? ['left_out' => $left] : []);
}
if (PHP_SAPI === 'cli' && ($argv[1] ?? '') === 'verify') {
  [$src, $id] = array_pad(explode(':', (string)($argv[2] ?? ''), 2), 2, '');
  out(verify_station(strtoupper($src), strtoupper($id), $IMS_TOKEN));
}

// ---------- rain radar (Israel) ----------
// Source: the radar page of the Israel Meteorological Service: an image every 5 minutes, and a forecast of the radar for the next hour.
// The IMS terms allow copying and adapting with a visible credit and the disclaimer (both are on the radar screen of the app).
// The site has no CORS, so the list and the images go through here: IMS gets one list request in 2 minutes and one request per image,
// however many people look. Nothing about the user is sent or kept.
const RADAR_BASE = 'https://ims.gov.il';
const RADAR_KINDS = [ // kind => how many frames are kept, folder, file name, the area of the picture as the app draws it (north, east, south, west: RD_BOX in src/radar.js)
  'm' => [13, '/sites/default/files/ims_data/map_images/IMSRadar4GIS/', '/^IMSRadar4GIS_\d{10,14}_\d{1,2}\.png$/', [34.627, 37.653, 29.387, 31.976]],
  'f' => [6, '/sites/default/files/ims_data/map_images/model_maps/inca/', '/^INCA_RAIN-HYBRID_\d{10,14}_\d{10,14}\.png$/', [33.99, 36.5, 28.78, 33.46]]];
/** The names of the lists in the answer are the source's own and can change (at the end of December 2026 'IMSRadar' became 'radarForecast'),
 *  so what an image is, is decided by its folder and file name. A picture marked as a forecast is never taken as a measurement,
 *  and a picture of another area is left out, because the rain would be drawn in the wrong place. */
function radar_parse(array $j): array {
  $tz = new DateTimeZone('Asia/Jerusalem'); $out = []; $moved = 0;
  $all = []; foreach ((array)($j['data']['products'] ?? []) as $list) foreach ((array)$list as $x) if (is_array($x) && is_string($x['file'] ?? null)) $all[] = $x;
  foreach (RADAR_KINDS as $kind => [$keep, $dir, $re, $box]) {
    $fr = [];
    foreach ($all as $x) {
      $f = basename($x['file']);
      if ($x['file'] !== $dir . $f || !preg_match($re, $f) || ($kind === 'm' && !empty($x['forecast']))) continue;
      $bo = $x['bounds'] ?? null; $n = is_array($bo) ? [$bo[0][0] ?? null, $bo[0][1] ?? null, $bo[1][0] ?? null, $bo[1][1] ?? null] : null;
      if ($n) foreach ($n as $i => $v) if (!is_numeric($v) || abs((float)$v - $box[$i]) > .01) { $moved++; continue 2; }
      $d = DateTime::createFromFormat('Y-m-d H:i:s', is_string($x['time'] ?? null) ? $x['time'] : '', $tz);
      if ($d) $fr[$d->getTimestamp()] = ['t' => $d->getTimestamp(), 'k' => $kind, 'f' => $f];
    }
    ksort($fr); $fr = array_values($fr);
    if ($kind === 'f') { $last = $out ? end($out)['t'] : 0; $fr = array_values(array_filter($fr, fn($x) => $x['t'] > $last)); } // the forecast starts where the measurements end
    $out = array_merge($out, $kind === 'm' ? array_slice($fr, -$keep) : array_slice($fr, 0, $keep));
  }
  if ($moved) log_issue('RADAR', "$moved images left out: they cover another area than the app draws");
  return $out;
}
/** For the log: the names of the lists in an answer that could not be used. */
function radar_names(array $j): string { return substr((string)preg_replace('/[^\w,]/', '', implode(',', array_keys((array)($j['data']['products'] ?? [])))), 0, 100); }
/** The current list, from the cache or from IMS. After a failure the last list is used for up to 20 minutes, then the radar is "not available". */
function radar_list(): ?array {
  $c = cache_get('radar_list', 120); if ($c !== null) return (array)$c['v'];
  $lock = @fopen($GLOBALS['CACHE'] . '/radar.lock', 'c'); if ($lock) flock($lock, LOCK_EX);
  $c = cache_get('radar_list', 120); if ($c !== null) return (array)$c['v']; // someone else fetched it while this request waited
  $old = cache_get('radar_list', 1200);
  if (cache_get('radar_fail', 60) === null) {
    [$code, $body, $err] = http_get(RADAR_BASE . '/he/radar_satellite_frames/radar', ['Accept: application/json'], 10);
    $j = $code === 200 ? (array)json_decode($body, true) : []; $l = radar_parse($j);
    if (array_filter($l, fn($x) => $x['k'] === 'm')) { cache_put('radar_list', $l); return $l; }
    log_issue('RADAR', "list failed: HTTP $code $err" . ($code === 200 ? 'no measured image in the answer, its lists: ' . radar_names($j) : '')); cache_put('radar_fail', 1);
  }
  return $old !== null ? (array)$old['v'] : null;
}
/** One image named in the current list (nothing else can be asked for). Returns the file on disk, or null. */
function radar_image(string $f): ?string {
  $x = null; foreach ((array)(cache_get('radar_list', 3600)['v'] ?? []) as $r) if (($r['f'] ?? '') === $f) { $x = $r; break; }
  if (!$x) return null;
  $dir = $GLOBALS['CACHE'] . '/radar'; if (!is_dir($dir)) @mkdir($dir, 0700, true);
  $p = $dir . '/' . $f; if (is_file($p)) return $p;
  $lock = @fopen($GLOBALS['CACHE'] . '/radar_img.lock', 'c'); if ($lock) flock($lock, LOCK_EX);
  clearstatcache(true, $p); if (is_file($p)) return $p;
  $folder = RADAR_KINDS[$x['k']][1] ?? '';
  [$code, $body, $err] = http_get(RADAR_BASE . $folder . $f, [], 10);
  if ($code !== 200 || !str_starts_with($body, "\x89PNG\r\n\x1a\n") || strlen($body) > 3000000) { log_issue('RADAR', "image $f failed: HTTP $code $err"); return null; }
  $tmp = $p . '.' . getmypid(); if (@file_put_contents($tmp, $body) === false) return null;
  return @rename($tmp, $p) ? $p : null;
}

// ---------- official warnings on the map (Israel, 2.9.0) ----------
// Source: the warnings data of the Israel Meteorological Service, the same that alerts_lib.php reads for the notifications. The IMS terms allow
// copying with a visible credit and the disclaimer (both are on the map screen). One request in 5 minutes for everyone; nothing about the user.
// Shown: warnings for the general public (group 18), weather types only, yellow, orange and red, that have not ended yet.
const WARN_TYPES = ['2', '5', '6', '7', '8', '9', '10', '11', '33', '53', '54']; // as MM_IMS_TYPES in alerts_lib.php
/** Level of a warning: 1 yellow, 2 orange, 3 red, 0 none, null = cannot tell. The name that the source itself gives to the number decides. Since the end of
 *  December 2026 the answer has no such names, so next comes the level that the warning's own text opens with ("Yellow Warning of ..."), and last the known numbers. */
function warn_level(string $id, array $meta, string $en = '', string $he = ''): ?int {
  $e = $meta['warning_severity'][$id] ?? null; $n = '';
  foreach (is_array($e) ? $e : ['name' => $e] as $k => $v) if (is_string($v) && str_contains((string)$k, 'name')) $n .= ' ' . mb_strtolower($v);
  foreach ([3 => 'red|אדומה|אדום', 2 => 'orange|כתומה|כתום', 1 => 'yellow|צהובה|צהוב', 0 => 'green|ירוקה|ירוק|none|no'] as $l => $w) if (preg_match('/(?<!\p{L})(' . $w . ')(?!\p{L})/u', $n)) return $l;
  if (preg_match('/^\W*(?:update\W+)?(yellow|orange|red)\b/i', strip_tags($en), $m)) return ['yellow' => 1, 'orange' => 2, 'red' => 3][strtolower($m[1])];
  if (preg_match('/^[^\p{L}]*(?:עדכון[^\p{L}]+)?(?:אזהרה|התרעה|התראה)(?:\s+מוקדמת)?\s+(צהובה|כתומה|אדומה)(?!\p{L})/u', strip_tags($he), $m)) return ['צהובה' => 1, 'כתומה' => 2, 'אדומה' => 3][$m[1]];
  return ['2' => 1, '3' => 1, '4' => 2, '5' => 2, '6' => 3, '7' => 3][$id] ?? null;
}
/** null = the answer is not in the expected form (never shown as "no warnings"). */
function warn_parse(array $j, int $now): ?array {
  $d = $j['data'] ?? null; if (!is_array($d) || !isset($d['full_warnings_data']) || !is_array($d['full_warnings_data'])) return null;
  $all = []; $walk = function ($n) use (&$walk, &$all) { if (!is_array($n)) return;
    if (isset($n['wid'], $n['warning_type_id'], $n['severity_id'])) { $all[(string)$n['wid']] = $n; return; } foreach ($n as $v) $walk($v); };
  $walk($d['full_warnings_data']); $tz = new DateTimeZone('Asia/Jerusalem'); $out = [];
  $ts = function ($v) use ($tz): int { try { return $v ? (new DateTime((string)$v, $tz))->getTimestamp() : 0; } catch (Throwable $e) { return 0; } };
  foreach ($all as $w) {
    if (!in_array('18', array_map('strval', (array)($w['groups'] ?? [])), true) || !in_array((string)$w['warning_type_id'], WARN_TYPES, true)) continue;
    $l = warn_level((string)$w['severity_id'], (array)($d['warnings_metadata'] ?? []), (string)($w['full_en'] ?? ''), (string)($w['full_he'] ?? '')); $b = $ts($w['valid_to'] ?? ''); if ($b && $b <= $now) continue;
    if ($l === null) { log_issue('WARN', 'unknown severity ' . mb_substr((string)$w['severity_id'], 0, 10)); return null; } // a warning is never left out in silence
    if (!$l) continue;
    $txt = fn($k) => mb_substr(trim((string)preg_replace('/\s+/u', ' ', strip_tags((string)($w[$k] ?? '')))), 0, 600);
    $out[] = ['y' => (string)$w['warning_type_id'], 'l' => $l, 'a' => $ts($w['valid_from'] ?? ''), 'b' => $b, 'r' => array_values(array_map('strval', (array)($w['regions'] ?? []))), 'he' => $txt('full_he'), 'en' => $txt('full_en')];
  }
  usort($out, fn($x, $y) => [$y['l'], $x['a']] <=> [$x['l'], $y['a']]);
  return $out;
}
/** Points that can be left out of a border without moving it by more than $e degrees (Douglas and Peucker). */
function thin(array $p, float $e): array {
  $n = count($p); if ($n < 3) return $p; $keep = [0 => 1, $n - 1 => 1]; $st = [[0, $n - 1]];
  while ($st) { [$a, $b] = array_pop($st); $m = 0; $at = 0; [$y0, $x0] = $p[$a]; [$y1, $x1] = $p[$b]; $L = hypot($y1 - $y0, $x1 - $x0);
    for ($i = $a + 1; $i < $b; $i++) { $d = $L > 0 ? abs(($y1 - $y0) * ($x0 - $p[$i][1]) - ($y0 - $p[$i][0]) * ($x1 - $x0)) / $L : hypot($p[$i][0] - $y0, $p[$i][1] - $x0); if ($d > $m) { $m = $d; $at = $i; } }
    if ($m > $e) { $keep[$at] = 1; $st[] = [$a, $at]; $st[] = [$at, $b]; } }
  ksort($keep); return array_map(fn($i) => $p[$i], array_keys($keep));
}
/** The warning regions: {id: [[lat, lon, lat, lon ...] in thousandths of a degree, one list per ring]} */
function warn_regions_parse(array $j): array {
  $out = [];
  foreach ((array)($j['data'] ?? []) as $r) {
    if (!isset($r['rid'], $r['polygons'])) continue; $q = is_array($r['polygons']) ? $r['polygons'] : json_decode((string)$r['polygons'], true); if (!is_array($q) || !$q) continue;
    if (is_numeric($q[0][0] ?? null)) $q = [$q]; $R = [];
    foreach ($q as $ring) { if (!is_array($ring) || count($ring) < 3) continue; $f = []; foreach (thin(array_map(fn($x) => [(float)$x[0], (float)$x[1]], $ring), .003) as $x) { $f[] = (int)round($x[0] * 1000); $f[] = (int)round($x[1] * 1000); } $R[] = $f; }
    if ($R) $out[substr((string)$r['rid'], 2)] = $R;
  }
  return $out;
}
/** From the cache (fresh for $ttl seconds), or from IMS; after a failure the last answer serves for up to $old seconds. null = not available. */
function ims_cached(string $path, string $key, int $ttl, int $old, callable $parse): ?array {
  $c = cache_get($key, $ttl); if ($c !== null) return $c;
  // While someone else is asking the source, the last answer serves; only without one does this request wait
  $lock = @fopen($GLOBALS['CACHE'] . "/$key.lock", 'c'); if ($lock && !flock($lock, LOCK_EX | LOCK_NB)) { $c = cache_get($key, $old); if ($c !== null) return $c; flock($lock, LOCK_EX); }
  $c = cache_get($key, $ttl); if ($c !== null) return $c;
  if (cache_get($key . '_fail', 60) === null) {
    [$code, $body, $err] = http_get(RADAR_BASE . '/he/' . $path, ['Accept: application/json'], 12);
    $v = $code === 200 ? $parse((array)json_decode($body, true)) : null;
    if ($v !== null) { cache_put($key, $v); return ['v' => $v]; }
    log_issue('WARN', "$path failed: HTTP $code $err"); cache_put($key . '_fail', 1);
  }
  return cache_get($key, $old);
}

// ---------- main ----------
// Without the private cache the 10 minute cache (which protects the IMS and NOAA rate limits) cannot work: refuse.
if (!$CACHE_OK) out(['ok' => false, 'error' => 'storage'], 503);
if (isset($_GET['radar'])) {
  $l = radar_list();
  out($l ? ['ok' => true, 'now' => time(), 'frames' => $l] : ['ok' => false, 'error' => 'no_radar'], $l ? 200 : 503);
}
if (isset($_GET['radar_img'])) {
  $p = radar_image(substr((string)$_GET['radar_img'], 0, 80));
  if (!$p) out(['ok' => false, 'error' => 'not_found'], 404);
  if (PHP_SAPI !== 'cli') { header('Content-Type: image/png'); header('Cache-Control: public, max-age=86400, immutable'); header('Content-Length: ' . filesize($p)); }
  readfile($p); exit;
}
if (isset($_GET['warn'])) { // t = when the list was read: the screen says it when the source stops answering
  $f = $CACHE . '/' . sha1('warn_list') . '.json'; $c = ims_cached('warnings', 'warn_list', 300, 3 * 3600, fn($j) => warn_parse($j, time())); clearstatcache();
  if ($c === null) out(['ok' => false, 'error' => 'no_warnings'], 503);
  out(['ok' => true, 'now' => time(), 't' => (int)@filemtime($f), 'warn' => array_values(array_filter((array)$c['v'], fn($w) => !$w['b'] || $w['b'] > time()))]);
}
if (isset($_GET['warn_regions'])) {
  $c = ims_cached('regions', 'warn_regions', 7 * 86400, 60 * 86400, fn($j) => count($r = warn_regions_parse($j)) >= 20 ? $r : null);
  if ($c === null) out(['ok' => false, 'error' => 'no_regions'], 503);
  if (PHP_SAPI !== 'cli') header('Cache-Control: public, max-age=86400');
  out(['ok' => true, 'q' => 1000, 'r' => $c['v']]);
}
if (isset($_GET['verify'])) {
  [$src, $id] = array_pad(explode(':', strtoupper(substr((string)$_GET['verify'], 0, 16)), 2), 2, '');
  $vk = 'verify1_' . $src . '_' . $id; $hit = cache_get($vk, 3600);
  if ($hit !== null) out((array)$hit['v']);
  $v = verify_station($src, $id, $IMS_TOKEN);
  if (($v['error'] ?? '') !== 'bad_station') cache_put($vk, $v);
  out($v, ($v['error'] ?? '') === 'bad_station' ? 400 : 200);
}
$lat = filter_var($_GET['lat'] ?? null, FILTER_VALIDATE_FLOAT);
$lon = filter_var($_GET['lon'] ?? null, FILTER_VALIDATE_FLOAT);
if (!is_float($lat) || !is_float($lon) || abs($lat) > 90 || abs($lon) > 180) out(['ok' => false, 'error' => 'bad_coords'], 400);
$lat = round($lat, 2); $lon = round($lon, 2);
if (defined('MM_COLLECT')) { try { $xn = collect_extra($IMS_TOKEN, time()); if ($xn) echo 'extra areas: ', implode(', ', $xn), "\n"; } catch (Throwable $e) { log_issue('HIST', $e->getMessage()); } }
if (defined('MM_COLLECT')) { cache_clean(); try { $wn = collect_watched($IMS_TOKEN); if ($wn) echo "watched stations: $wn\n"; } catch (Throwable $e) { log_issue('HIST', $e->getMessage()); } }
$key = 'obs3_' . str_replace(['.', '-'], ['p', 'm'], $lat . '_' . $lon);
$hit = cache_get($key, 600);
if ($hit !== null) out((array)$hit['v']);

$cands = [];
$inIsrael = $lat >= 29.4 && $lat <= 33.4 && $lon >= 34.2 && $lon <= 35.95;
if ($inIsrael && $IMS_TOKEN !== '') $cands = ims_candidates($lat, $lon, $IMS_TOKEN);
if (!$cands) $cands = metar_candidates($lat, $lon);
if ($cands) { $cands = add_model_temps($cands); obs_history($cands); $cands = drop_private($cands); }
// The app chooses among the candidates (it knows the elevation of the user's place from the forecast).
// The nearest candidate is also returned at the top level for older app versions.
$v = $cands ? ['ok' => true] + $cands[0] + ['user_coast_km' => coast_km($lat, $lon), 'cands' => $cands] : ['ok' => false, 'error' => 'no_station'];
cache_put($key, $v);
out($v);
