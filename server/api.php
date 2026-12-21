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
    $ck = 'ims_' . $s['id'];
    $c = cache_get($ck, 600);
    if ($c === null) {
      [$code, $body, $err] = http_get("https://api.ims.gov.il/v1/envista/stations/{$s['id']}/data/latest", ['Authorization: ApiToken ' . $tok]);
      $d = $code === 200 ? json_decode($body, true) : null;
      if ($code !== 200) log_issue('IMS', "station {$s['id']} latest failed: HTTP $code $err");
      cache_put($ck, $d);
    } else { $d = $c['v']; }
    $row = $d['data'][0] ?? null;
    if (!is_array($row)) continue;
    $x = []; // the channels used later: temperature, humidity, wind speed, rain
    foreach ((array)($row['channels'] ?? []) as $ch) {
      $nm = $ch['name'] ?? '';
      if (in_array($nm, ['TD', 'RH', 'WS', 'Rain'], true) && !isset($x[$nm]) && (!isset($ch['valid']) || $ch['valid']) && is_numeric($ch['value'] ?? null)) $x[$nm] = (float)$ch['value'];
    }
    $td = $x['TD'] ?? null;
    $ts = strtotime((string)($row['datetime'] ?? ''));
    if ($td === null || !$ts || time() - $ts > 7200) { log_issue('IMS', "station {$s['id']} has no valid recent TD reading"); continue; }
    $out[] = ['source' => 'IMS', 'id' => $s['id'], 'name' => ucwords(strtolower($s['name'])), 'lat' => $s['lat'], 'lon' => $s['lon'],
              'dist_km' => round($s['d'], 1), 'elev' => $s['elev'], 'coast_km' => $s['coast_km'], 'temp_c' => $td, 'time' => $ts, '_x' => $x];
  }
  return $out;
}

// ---------- METAR (worldwide) ----------
function metar_candidates(float $lat, float $lon): array {
  // The query area is snapped to a 0.5 degree grid, so NOAA gets an area and never the user's own (rounded) position.
  // Half-width 1.25 degrees keeps every station within the 50 km limit inside the box (up to about 63 degrees latitude).
  $g = 0.5; $b = 1.25; $cLat = round($lat / $g) * $g; $cLon = round($lon / $g) * $g;
  $bbox = sprintf('%.2f,%.2f,%.2f,%.2f', $cLat - $b, $cLon - $b, $cLat + $b, $cLon + $b);
  [$code, $body, $err] = http_get('https://aviationweather.gov/api/data/metar?format=json&bbox=' . $bbox);
  if ($code !== 200 && $code !== 204) { log_issue('METAR', "bbox $bbox failed: HTTP $code $err"); return []; }
  $j = json_decode($body, true);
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
      '&timezone=GMT&timeformat=unixtime&past_days=1&forecast_days=1', [], 15);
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
// IMS: 10-minute readings. Keep the reading at minute :00 of every hour. One request per day, past days cached for 8 days.
function ims_hourly(int $id, string $tok): array {
  $tz = new DateTimeZone('Asia/Jerusalem'); $out = [];
  for ($k = VERIFY_DAYS + 1; $k >= 0; $k--) {
    $day = (new DateTime('now', $tz))->modify("-$k day")->format('Y/m/d');
    $ck = "ims_day_{$id}_$day"; $c = cache_get($ck, $k === 0 ? 1800 : 8 * 86400);
    if ($c === null) {
      [$code, $body, $err] = http_get("https://api.ims.gov.il/v1/envista/stations/$id/data/daily/$day", ['Authorization: ApiToken ' . $tok], 20);
      if ($code !== 200 && $code !== 204) { log_issue('IMS', "station $id daily $day failed: HTTP $code $err"); continue; }
      $rows = [];
      foreach ((array)(json_decode($body, true)['data'] ?? []) as $row) {
        $ts = strtotime((string)($row['datetime'] ?? ''));
        if (!$ts || $ts % 3600 !== 0) continue;
        foreach ((array)($row['channels'] ?? []) as $ch) {
          if (($ch['name'] ?? '') === 'TD' && (!isset($ch['valid']) || $ch['valid']) && is_numeric($ch['value'] ?? null)) { $rows[$ts] = (float)$ch['value']; break; }
        }
      }
      cache_put($ck, $rows); $c = ['v' => $rows];
    }
    foreach ((array)$c['v'] as $ts => $v) $out[(int)$ts] = (float)$v;
  }
  return $out;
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
    $obs = ims_hourly((int)$id, $tok);
  } elseif ($src === 'METAR') {
    if (!preg_match('/^[A-Z0-9]{4}$/', $id)) return ['ok' => false, 'error' => 'bad_station'];
    $m = metar_hourly($id); $info = $m['info']; $obs = $m['obs'];
    if (!$info) return ['ok' => false, 'error' => 'no_data'];
  } else return ['ok' => false, 'error' => 'bad_station'];
  $h = prev_day_forecasts((float)$info['lat'], (float)$info['lon']);
  if (!$h) return ['ok' => false, 'error' => 'no_forecast'];
  $now = time(); $series = [];
  foreach (explode(',', OM_MODELS) as $mid) {
    $a = $h['temperature_2m_previous_day1_' . $mid] ?? null;
    if (is_array($a)) $series[$mid] = $a;
  }
  if (count($series) < 3) return ['ok' => false, 'error' => 'no_forecast'];
  // Only hours where the station and every model have a value, so all models are judged on the same hours.
  $err = array_fill_keys(array_keys($series), []); $from = $now - VERIFY_DAYS * 86400;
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
          'hours' => $n, 'days' => (int)round($n / 24), 'list' => $list];
}
if (PHP_SAPI === 'cli' && ($argv[1] ?? '') === 'verify') {
  [$src, $id] = array_pad(explode(':', (string)($argv[2] ?? ''), 2), 2, '');
  out(verify_station(strtoupper($src), strtoupper($id), $IMS_TOKEN));
}

// ---------- main ----------
// Without the private cache the 10 minute cache (which protects the IMS and NOAA rate limits) cannot work: refuse.
if (!$CACHE_OK) out(['ok' => false, 'error' => 'storage'], 503);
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
