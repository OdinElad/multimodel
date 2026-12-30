<?php
/**
 * MultiModel: unusual-weather alerts.
 * Compares tomorrow's multi-model forecast with the local climate for the same time of year
 * (2010-2024, +-7 days around the date) and flags unusual cold or heat.
 * Also flags extreme wind gusts and rain: above what the models forecast there on about 3 days a year (with floors).
 * In Israel, the official orange and red warnings of the Israel Meteorological Service are sent instead (see IMS below).
 */
declare(strict_types=1);
require_once __DIR__ . '/push_lib.php';

const MM_MODELS = 'ecmwf_ifs025,gfs_seamless,icon_seamless,ukmo_seamless,meteofrance_seamless';
const MM_LANGS = ['he','en','ar','ru','zh','ja','fr','de','es','it','pt','nl','pl','uk'];

function mm_cfg(): array {
  static $c = null;
  if ($c === null) { $f = __DIR__ . '/config.php'; $c = is_file($f) ? (array)(require $f) : []; }
  return $c;
}
/** Numeric limit from config.php, or the default. */
function mm_limit(string $k, int $def): int { $v = mm_cfg()[$k] ?? null; return is_int($v) && $v > 0 ? $v : $def; }
/** Private data folder, outside the public web root. No fallback inside public_html: if it is not usable, fail closed. */
function mm_data_dir(): string {
  static $d = null;
  if ($d !== null) return $d;
  $p = dirname(__DIR__, 2) . '/multimodel-data';
  if (!is_dir($p)) @mkdir($p, 0700, true);
  if (!is_dir($p) || !is_writable($p)) {
    error_log('multimodel: private data folder missing or not writable: ' . $p);
    throw new RuntimeException('storage');
  }
  return $d = $p;
}
function mm_db(): PDO {
  static $db = null;
  if ($db) return $db;
  $db = new PDO('sqlite:' . mm_data_dir() . '/subscriptions.sqlite');
  $db->setAttribute(PDO::ATTR_ERRMODE, PDO::ERRMODE_EXCEPTION);
  $db->exec('CREATE TABLE IF NOT EXISTS subs (
    endpoint TEXT PRIMARY KEY, p256dh TEXT NOT NULL, auth TEXT NOT NULL,
    lat REAL NOT NULL, lon REAL NOT NULL, name TEXT, lang TEXT, imperial INTEGER DEFAULT 0, tz TEXT,
    created INTEGER, updated INTEGER, last_checked TEXT, last_sent TEXT, last_test INTEGER DEFAULT 0, fails INTEGER DEFAULT 0)');
  // Rate limiting for subscribe.php: one row per (keyed hash of the client address, hour). Rows are deleted after two hours.
  $db->exec('CREATE TABLE IF NOT EXISTS rl (k TEXT, win INTEGER, n INTEGER, PRIMARY KEY (k, win))');
  // IMS warnings already sent: one row per subscriber and warning, kept until a week after the warning ends.
  $db->exec('CREATE TABLE IF NOT EXISTS ims_sent (endpoint TEXT, wid TEXT, type TEXT, rank INTEGER, valid_to TEXT, sent INTEGER, PRIMARY KEY (endpoint, wid))');
  // Daily-life settings (15.12.2026): chosen topics, the two summary switches, quiet hours. Added to older databases in place.
  $have = array_column($db->query('PRAGMA table_info(subs)')->fetchAll(PDO::FETCH_ASSOC), 'name');
  foreach (['topics' => 'TEXT', 'eve' => 'INTEGER DEFAULT 1', 'morn' => 'INTEGER DEFAULT 0', 'qf' => 'INTEGER DEFAULT 22',
            'qt' => 'INTEGER DEFAULT 7', 'last_morning' => 'TEXT'] as $col => $type)
    if (!in_array($col, $have, true)) $db->exec("ALTER TABLE subs ADD COLUMN $col $type");
  // Every event or summary item sent once: one row per subscriber and key (e.g. "rain_start-2026-12-16T14", "ext-wind-2026-12-16").
  // day = the subscriber's local date when sent (for the daily cap). Rows are deleted after 3 days.
  $db->exec('CREATE TABLE IF NOT EXISTS sent_log (endpoint TEXT, k TEXT, day TEXT, ch TEXT, sent INTEGER, PRIMARY KEY (endpoint, k))');
  return $db;
}

/** Shared thresholds and topics (server/rules.json, also embedded into the app by build.py). */
function mm_rules(): array {
  static $r = null;
  if ($r === null) { $j = json_decode((string)@file_get_contents(__DIR__ . '/rules.json'), true); $r = is_array($j) ? $j : []; }
  return $r;
}
/** Known topic ids only, unique, at most 30. Anything else is dropped. */
function mm_topics_clean($in): array {
  if (!is_array($in)) return [];
  $known = array_keys(mm_rules()['topics'] ?? []);
  return array_values(array_unique(array_filter($in, fn($x) => is_string($x) && in_array($x, $known, true))));
}
/** Topics of a subscriber: what they chose, or the defaults of rules.json when they never chose (older app versions). */
function mm_sub_topics(array $s): array {
  $t = isset($s['topics']) && $s['topics'] !== null ? json_decode((string)$s['topics'], true) : null;
  if (is_array($t)) return mm_topics_clean($t);
  $out = []; foreach ((mm_rules()['topics'] ?? []) as $id => $d) if (!empty($d['default'])) $out[] = $id;
  return $out;
}
/** Quiet hours: from qf:00 up to qt:00 local time (may run over midnight). qf == qt means no quiet hours. */
function mm_quiet(array $s, DateTime $now): bool {
  $q = mm_rules()['quiet'] ?? ['from' => 22, 'to' => 7];
  $f = isset($s['qf']) && $s['qf'] !== null ? (int)$s['qf'] : (int)$q['from'];
  $t = isset($s['qt']) && $s['qt'] !== null ? (int)$s['qt'] : (int)$q['to'];
  $h = (int)$now->format('G');
  if ($f === $t) return false;
  return $f < $t ? ($h >= $f && $h < $t) : ($h >= $f || $h < $t);
}
function mm_sent(array $s, string $k): bool {
  $q = mm_db()->prepare('SELECT 1 FROM sent_log WHERE endpoint=? AND k=?'); $q->execute([$s['endpoint'], $k]);
  return (bool)$q->fetchColumn();
}
function mm_mark(array $s, string $k, string $day, string $ch): void {
  mm_db()->prepare('INSERT OR REPLACE INTO sent_log (endpoint, k, day, ch, sent) VALUES (?,?,?,?,?)')->execute([$s['endpoint'], $k, $day, $ch, time()]);
}
/** May a real-time event go out now? Not in quiet hours, not sent before, and under the daily cap of event notifications. */
function mm_event_ok(array $s, string $k, DateTime $now): bool {
  if (mm_quiet($s, $now) || mm_sent($s, $k)) return false;
  $q = mm_db()->prepare("SELECT COUNT(*) FROM sent_log WHERE endpoint=? AND day=? AND ch='event'");
  $q->execute([$s['endpoint'], $now->format('Y-m-d')]);
  return (int)$q->fetchColumn() < (int)(mm_rules()['event_daily_cap'] ?? 6);
}
/** Secret for hashing client addresses. Created once, kept in the private data folder (never in the repo). */
function mm_rl_secret(): string {
  $f = mm_data_dir() . '/rl_secret';
  $s = is_file($f) ? trim((string)@file_get_contents($f)) : '';
  if (strlen($s) >= 32) return $s;
  $s = bin2hex(random_bytes(32));
  $h = @fopen($f, 'x'); // exclusive create: if another request won the race, use its value
  if ($h) { fwrite($h, $s); fclose($h); @chmod($f, 0600); return $s; }
  $other = trim((string)@file_get_contents($f));
  return strlen($other) >= 32 ? $other : $s;
}
/** Keyed hash of the client address (IPv6 reduced to its /64). The raw address is never stored. */
function mm_client_key(): string {
  $ip = (string)($_SERVER['REMOTE_ADDR'] ?? '');
  $bin = @inet_pton($ip);
  if ($bin !== false && strlen($bin) === 16) $bin = substr($bin, 0, 8);
  return hash_hmac('sha256', $bin !== false ? bin2hex($bin) : 'unknown', mm_rl_secret());
}

/** $waits: seconds to wait before asking again after a passing server fault (no answer, 500, 502, 503, 504). Never after a limit (429) or any other refusal,
 *  and at most 4 repeats in one run, so a long outage neither floods the source nor holds the run. */
function mm_http_json(string $url, int $timeout = 20, array $waits = []): ?array {
  static $repeats = 0;
  $t = getenv('MM_TEST_HTTP_DIR'); // tests only (CLI): answer from saved files named by host, never the network
  if ($t && PHP_SAPI === 'cli') { $j = json_decode((string)@file_get_contents($t . '/' . parse_url($url, PHP_URL_HOST) . '.json'), true); return is_array($j) ? $j : null; }
  while (true) {
    $ch = curl_init($url);
    curl_setopt_array($ch, [CURLOPT_RETURNTRANSFER => true, CURLOPT_TIMEOUT => $timeout, CURLOPT_CONNECTTIMEOUT => 6,
      CURLOPT_IPRESOLVE => CURL_IPRESOLVE_V4, CURLOPT_USERAGENT => 'MultiModel/1.0 (free personal weather app)']);
    $b = curl_exec($ch); $code = (int)curl_getinfo($ch, CURLINFO_HTTP_CODE); curl_close($ch);
    if (!$waits || $repeats >= 4 || !in_array($code, [0, 500, 502, 503, 504], true)) break;
    $repeats++; $w = (int)array_shift($waits); mm_log("HTTP $code, asking again in $w s: " . parse_url($url, PHP_URL_HOST)); sleep($w);
  }
  if ($code !== 200 || !is_string($b)) { mm_log("HTTP $code $url"); return null; }
  $j = json_decode($b, true);
  return is_array($j) ? $j : null;
}
function mm_log(string $msg): void {
  try { $f = mm_data_dir() . '/alerts.log'; } catch (Throwable $e) { return; }
  $old = is_file($f) ? array_slice((array)@file($f), -499) : [];
  @file_put_contents($f, implode('', $old) . gmdate('Y-m-d H:i:s') . "Z $msg\n", LOCK_EX);
}
/** Why and when a subscription was removed (removals.log, last 500 lines). Only the reason and its age in days: nothing that identifies the user. */
function mm_log_removed(string $why, int $created): void {
  try { $f = mm_data_dir() . '/removals.log'; } catch (Throwable $e) { return; }
  $old = is_file($f) ? array_slice((array)@file($f), -499) : [];
  @file_put_contents($f, implode('', $old) . gmdate('Y-m-d H:i:s') . 'Z ' . $why . ', age ' . ($created > 0 ? max(0, intdiv(time() - $created, 86400)) : '?') . " days\n", LOCK_EX);
}
function mm_percentile(array $v, float $p): float {
  sort($v); $n = count($v); if (!$n) return NAN;
  $i = ($n - 1) * $p; $lo = (int)floor($i); $hi = (int)ceil($i);
  return $v[$lo] + ($v[$hi] - $v[$lo]) * ($i - $lo);
}
function mm_median(array $v): float { return mm_percentile($v, 0.5); }

/** Climate for a place around a date: samples of daily min/max, 2010-2024 (ERA5), +-7 days.
 *  One request per 0.25 degree cell brings all 15 years, and every day of the year is worked out and kept from it (these years never change),
 *  instead of 15 requests per cell every evening (2.7.0). Sent for the centre of the cell, never for one subscriber's own position.
 *  Open-Meteo counts a long period as many calls, so one run asks for one new cell only; the others in that run use the 15 short requests, as before. */
const MM_CLIM_FROM = '2009-12-25', MM_CLIM_TO = '2025-01-07';
function mm_climate(float $lat, float $lon, string $date): ?array {
  $cLat = round($lat * 4) / 4 + 0.0; $cLon = round($lon * 4) / 4 + 0.0; // cell centre (ERA5 native resolution is 0.25)
  $key = sprintf('climyear1_%.2f_%.2f', $cLat, $cLon); $md = substr($date, 5, 5);
  $f = mm_data_dir() . '/' . sha1($key) . '.json';
  $year = is_file($f) ? json_decode((string)file_get_contents($f), true) : null;
  if (!is_array($year) || count($year) !== 366) {
    static $asked = 0; if ($asked++ > 0) return mm_climate_date($cLat, $cLon, $date);
    $j = mm_http_json('https://archive-api.open-meteo.com/v1/archive?latitude=' . $cLat . '&longitude=' . $cLon .
      '&start_date=' . MM_CLIM_FROM . '&end_date=' . MM_CLIM_TO . '&daily=temperature_2m_max,temperature_2m_min&models=era5&timezone=auto', 60);
    $year = $j ? mm_climate_year((array)($j['daily'] ?? [])) : null;
    if (!$year) { mm_log("climate: no full history for $key, using the short requests"); return mm_climate_date($cLat, $cLon, $date); }
    $tmp = $f . '.' . getmypid(); if (@file_put_contents($tmp, json_encode($year)) !== false) @rename($tmp, $f);
  }
  $r = $year[$md] ?? null;
  return is_array($r) ? array_combine(['min_p02', 'min_mean', 'max_p98', 'max_mean', 'n'], $r) : null;
}
/** One date only: 15 short requests, kept for a few days. */
function mm_climate_date(float $cLat, float $cLon, string $date): ?array {
  $key = sprintf('clim2_%.2f_%.2f_%s', $cLat, $cLon, substr($date, 5, 5));
  $f = mm_data_dir() . '/' . sha1($key) . '.json';
  if (is_file($f) && time() - filemtime($f) < 8 * 86400) { $j = json_decode((string)file_get_contents($f), true); if ($j) return $j; }
  $mins = []; $maxs = [];
  [$y0, $m, $d] = array_map('intval', explode('-', $date));
  for ($y = 2010; $y <= 2024; $y++) {
    $dd = ($m === 2 && $d === 29 && !checkdate(2, 29, $y)) ? 28 : $d; // 29 February in a non-leap year: use 28 February
    $c = mktime(12, 0, 0, $m, $dd, $y);
    $s = date('Y-m-d', $c - 7 * 86400); $e = date('Y-m-d', $c + 7 * 86400);
    $j = mm_http_json('https://archive-api.open-meteo.com/v1/archive?latitude=' . $cLat . '&longitude=' . $cLon .
      "&start_date=$s&end_date=$e&daily=temperature_2m_max,temperature_2m_min&models=era5&timezone=auto");
    if (!$j) continue;
    foreach ((array)($j['daily']['temperature_2m_min'] ?? []) as $v) if (is_numeric($v)) $mins[] = (float)$v;
    foreach ((array)($j['daily']['temperature_2m_max'] ?? []) as $v) if (is_numeric($v)) $maxs[] = (float)$v;
  }
  if (count($mins) < 100 || count($maxs) < 100) { mm_log("climate too few samples for $key"); return null; }
  $r = ['min_p02' => mm_percentile($mins, 0.02), 'min_mean' => array_sum($mins) / count($mins),
        'max_p98' => mm_percentile($maxs, 0.98), 'max_mean' => array_sum($maxs) / count($maxs), 'n' => count($mins)];
  @file_put_contents($f, json_encode($r), LOCK_EX);
  return $r;
}
/** Every day of the year from the daily values of all the years: 'MM-DD' => [min_p02, min_mean, max_p98, max_mean, n]. Null when a day has under 100 samples. */
function mm_climate_year(array $d): ?array {
  $at = array_flip((array)($d['time'] ?? [])); $lo = (array)($d['temperature_2m_min'] ?? []); $hi = (array)($d['temperature_2m_max'] ?? []); $out = [];
  for ($k = 0; $k < 366; $k++) {
    $md = gmdate('m-d', gmmktime(12, 0, 0, 1, 1 + $k, 2024)); $mins = []; $maxs = []; // 2024 is a leap year: all 366 days
    for ($y = 2010; $y <= 2024; $y++) {
      $c = $at[$y . '-' . ($md === '02-29' && !checkdate(2, 29, $y) ? '02-28' : $md)] ?? null; if ($c === null) continue; // 29 February in a non-leap year: use 28 February
      for ($i = max(0, $c - 7); $i <= $c + 7; $i++) {
        if (is_numeric($lo[$i] ?? null)) $mins[] = (float)$lo[$i];
        if (is_numeric($hi[$i] ?? null)) $maxs[] = (float)$hi[$i];
      }
    }
    if (count($mins) < 100 || count($maxs) < 100) return null;
    $out[$md] = array_map(fn($v) => round($v, 3), [mm_percentile($mins, 0.02), array_sum($mins) / count($mins), mm_percentile($maxs, 0.98), array_sum($maxs) / count($maxs)]);
    $out[$md][] = count($mins);
  }
  return $out;
}

/** Summary lines of the subscriber's chosen topics for one day ('today' or 'tomorrow'), in their language.
 *  Each topic that is ready (rules.json) adds a line only when it has something to say. Stage 0: no topic is ready yet,
 *  so this returns nothing and the summaries carry only the unusual-weather events. Topics are added here from stage 1 on. */
function mm_summary_lines(array $s, string $when, array $ctx): array {
  $out = []; $R = mm_rules()['topics'] ?? [];
  foreach (mm_sub_topics($s) as $id) {
    if (($R[$id]['channel'] ?? '') !== 'summary' || empty($R[$id]['ready'])) continue;
    $fn = 'mm_topic_' . $id;
    if (function_exists($fn)) { $line = $fn($s, $when, $ctx); if (is_string($line) && $line !== '') $out[] = $line; }
  }
  return $out;
}

/** Tomorrow's forecast (in the location's own time zone) from all models. */
function mm_tomorrow(float $lat, float $lon): ?array { return mm_day($lat, $lon, 1); }
/** One day's forecast from all models: $d = 0 today, 1 tomorrow (in the location's own time zone).
 *  Stage 5: also the day's snowfall and weather codes, the day's hours of temperature, dew point and precipitation (ice on
 *  roads), and the daily rain of the past days (first rain after a dry spell). Still one request: 9 variables. */
function mm_day(float $lat, float $lon, int $d): ?array {
  $past = (int)(mm_rules()['safety']['slick_dry_days'] ?? 10);
  $j = mm_http_json('https://api.open-meteo.com/v1/forecast?latitude=' . $lat . '&longitude=' . $lon .
    '&daily=temperature_2m_max,temperature_2m_min,wind_gusts_10m_max,precipitation_sum,snowfall_sum,weather_code' .
    '&hourly=temperature_2m,dew_point_2m,precipitation&models=' . MM_MODELS . "&timezone=auto&forecast_days=3&past_days=$past");
  if (!$j || empty($j['daily']['time'])) return null;
  // index of today in the answer (past days come first); an answer without past days starts at today
  $off = $j['utc_offset_seconds'] ?? null;
  if (!is_numeric($off)) { try { $off = (new DateTimeZone((string)($j['timezone'] ?? 'UTC')))->getOffset(new DateTime('now')); } catch (Throwable $e) { $off = 0; } }
  $t0 = array_search(gmdate('Y-m-d', time() + (int)$off), $j['daily']['time'], true);
  $di = ($t0 === false ? 0 : $t0) + $d;
  if (empty($j['daily']['time'][$di])) return null;
  $date = $j['daily']['time'][$di];
  $mins = []; $maxs = []; $gusts = []; $rains = []; $snows = []; $codes = []; $prev = [];
  foreach (explode(',', MM_MODELS) as $m) {
    $a = $j['daily']["temperature_2m_min_$m"][$di] ?? null; $b = $j['daily']["temperature_2m_max_$m"][$di] ?? null;
    $g = $j['daily']["wind_gusts_10m_max_$m"][$di] ?? null; $r = $j['daily']["precipitation_sum_$m"][$di] ?? null;
    $sn = $j['daily']["snowfall_sum_$m"][$di] ?? null; $c = $j['daily']["weather_code_$m"][$di] ?? null;
    if (is_numeric($a)) $mins[] = (float)$a;
    if (is_numeric($b)) $maxs[] = (float)$b;
    if (is_numeric($g)) $gusts[] = (float)$g; // km/h
    if (is_numeric($r)) $rains[] = (float)$r; // mm
    if (is_numeric($sn)) $snows[] = (float)$sn; // cm
    if (is_numeric($c)) $codes[] = (int)$c;
  }
  if (count($mins) < 3 || count($maxs) < 3) return null;
  // daily rain (median of the models) of the days before $date that are in the answer, oldest first
  for ($i = 0; $i < $di; $i++) {
    $v = []; foreach (explode(',', MM_MODELS) as $m) { $x = $j['daily']["precipitation_sum_$m"][$i] ?? null; if (is_numeric($x)) $v[] = (float)$x; }
    $prev[] = $v ? mm_median($v) : null;
  }
  // the day's hours: [time, [model => [t, td, p]]]
  $hours = [];
  foreach ((array)($j['hourly']['time'] ?? []) as $i => $tm) {
    if (substr((string)$tm, 0, 10) !== $date) continue;
    $row = [];
    foreach (explode(',', MM_MODELS) as $m) {
      $t = $j['hourly']["temperature_2m_$m"][$i] ?? null; $td = $j['hourly']["dew_point_2m_$m"][$i] ?? null; $p = $j['hourly']["precipitation_$m"][$i] ?? null;
      if (is_numeric($t)) $row[$m] = [(float)$t, is_numeric($td) ? (float)$td : null, is_numeric($p) ? (float)$p : null];
    }
    $hours[] = [(string)$tm, $row];
  }
  return ['date' => $date, 'tz' => $j['timezone'] ?? 'UTC', 'mins' => $mins, 'maxs' => $maxs, 'gusts' => $gusts, 'rains' => $rains,
    'snows' => $snows, 'codes' => $codes, 'prev_rain' => $prev, 'hours' => $hours];
}

/** What is extreme at a place for wind and rain, measured on the models themselves (their values are smoother
 *  than station measurements, so thresholds from station or reanalysis data would almost never be reached).
 *  From the models' archived forecasts of the last 4 years: the median of the models per day, and the value
 *  reached on about 3 days a year. Floors keep calm places from getting alerts for ordinary weather.
 *  One request per 0.25 degree cell, cached 180 days. Checked on Netanya, winter 2025/26: 61 km/h and 19 mm,
 *  alerts on 7 days, among them the days of the official orange and red warnings of 12-13 January and 14 March. */
const MM_GUST_FLOOR = 55.0; // km/h
const MM_RAIN_FLOOR = 15.0; // mm per day
const MM_EXTREME_PER_YEAR = 3.0;
function mm_extremes(float $lat, float $lon): ?array {
  $cLat = round($lat * 4) / 4 + 0.0; $cLon = round($lon * 4) / 4 + 0.0;
  $key = sprintf('ext2_%.2f_%.2f', $cLat, $cLon);
  $f = mm_data_dir() . '/' . sha1($key) . '.json';
  if (is_file($f) && time() - filemtime($f) < 180 * 86400) { $j = json_decode((string)file_get_contents($f), true); if ($j) return $j; }
  $end = date('Y-m-d', time() - 3 * 86400); $start = date('Y-m-d', strtotime($end . ' -4 years'));
  $j = mm_http_json('https://historical-forecast-api.open-meteo.com/v1/forecast?latitude=' . $cLat . '&longitude=' . $cLon .
    "&start_date=$start&end_date=$end&daily=wind_gusts_10m_max,precipitation_sum&models=" . MM_MODELS . '&timezone=auto', 60);
  if (!$j || empty($j['daily']['time'])) return null;
  $G = []; $R = [];
  foreach ($j['daily']['time'] as $i => $t) {
    $g = []; $r = [];
    foreach (explode(',', MM_MODELS) as $m) {
      $a = $j['daily']["wind_gusts_10m_max_$m"][$i] ?? null; $b = $j['daily']["precipitation_sum_$m"][$i] ?? null;
      if (is_numeric($a)) $g[] = (float)$a;
      if (is_numeric($b)) $r[] = (float)$b;
    }
    if (count($g) >= 3) $G[] = mm_median($g);
    if (count($r) >= 3) $R[] = mm_median($r);
  }
  if (count($G) < 700 || count($R) < 700) { mm_log("extremes too few samples for $key"); return null; }
  $years = count($j['daily']['time']) / 365.25;
  $nth = function (array $v) use ($years): float { rsort($v); $k = max(1, (int)round(MM_EXTREME_PER_YEAR * $years)); return $v[min($k, count($v)) - 1]; };
  $res = ['gust_3y' => $nth($G), 'rain_3y' => $nth($R)];
  $res['gust_thr'] = max(MM_GUST_FLOOR, $res['gust_3y']); $res['rain_thr'] = max(MM_RAIN_FLOOR, $res['rain_3y']);
  @file_put_contents($f, json_encode($res), LOCK_EX);
  return $res;
}
/** Extreme wind and rain tomorrow, by majority of models. Returns a list of ['type'=>'wind'|'rain', 'value', 'k', 'n']. */
function mm_evaluate_storm(array $fc, ?array $ex): array {
  if (!$ex) return [];
  $out = [];
  foreach ([['wind', $fc['gusts'] ?? [], $ex['gust_thr']], ['rain', $fc['rains'] ?? [], $ex['rain_thr']]] as [$type, $vals, $thr]) {
    $n = count($vals); if ($n < 3) continue;
    $hit = array_values(array_filter($vals, fn($v) => $v >= $thr));
    if (count($hit) >= mm_need($n)) $out[] = ['type' => $type, 'value' => mm_median($hit), 'k' => count($hit), 'n' => $n];
  }
  return $out;
}

function mm_need(int $n): int { return max(2, intdiv($n, 2) + 1); } // strict majority, at least 2 (same rule as src/calc.js)
/** Decide whether tomorrow is unusual. Returns null or ['type'=>'cold'|'heat', 'value', 'normal', 'k', 'n']. */
function mm_evaluate(array $fc, array $cl): ?array {
  $nMin = count($fc['mins']); $nMax = count($fc['maxs']); // cold and heat each use their own number of models
  $minMed = mm_median($fc['mins']); $maxMed = mm_median($fc['maxs']);
  $kCold = count(array_filter($fc['mins'], fn($v) => $v < $cl['min_p02']));
  $kHeat = count(array_filter($fc['maxs'], fn($v) => $v > $cl['max_p98']));
  if ($minMed < $cl['min_p02'] && $cl['min_mean'] - $minMed >= 5 && $kCold >= mm_need($nMin))
    return ['type' => 'cold', 'value' => $minMed, 'normal' => $cl['min_mean'], 'k' => $kCold, 'n' => $nMin];
  if ($maxMed > $cl['max_p98'] && $maxMed - $cl['max_mean'] >= 5 && $kHeat >= mm_need($nMax))
    return ['type' => 'heat', 'value' => $maxMed, 'normal' => $cl['max_mean'], 'k' => $kHeat, 'n' => $nMax];
  return null;
}


// ===== Stage 5 (15.12.2026): safety alerts. Snow, ice on roads, thunderstorms, slick roads after a dry spell =====
// Elad's decision (15.12.2026): sent like unusual weather, to everyone with alerts on, in the evening summary (about tomorrow),
// and in the morning summary for whoever turned it on. Not in real time. Thresholds: rules.json "safety".
// Worded as weather, with no driving advice beyond "roads may be slippery".
function mm_evaluate_safety(array $fc): array {
  $R = mm_rules()['safety'] ?? []; if (!$R) return [];
  $out = [];
  $sn = $fc['snows'] ?? []; $n = count($sn);
  if ($n >= 3) { $hit = array_values(array_filter($sn, fn($v) => $v >= (float)$R['snow_cm']));
    if (count($hit) >= mm_need($n)) $out[] = ['type' => 'snow', 'value' => mm_median($hit), 'k' => count($hit), 'n' => $n]; }
  // ice: hours in which a majority of the models has freezing wet roads or black ice / rime
  $first = null; $last = null; $tmin = null; $kMax = 0; $nAt = 0;
  foreach ($fc['hours'] ?? [] as [$tm, $row]) {
    $nn = count($row); if ($nn < 2) continue; $k = 0; $ts = [];
    foreach ($row as [$t, $td, $p]) {
      $wet = $p !== null && $t <= (float)$R['ice_c'] && $p >= (float)$R['ice_wet_mm'];
      $rime = $td !== null && $t <= (float)$R['ice_frost_c'] && $t - $td <= (float)$R['ice_spread_c'];
      if ($wet || $rime) { $k++; $ts[] = $t; }
    }
    if ($k >= mm_need($nn)) { $first = $first ?? $tm; $last = $tm; $m = mm_median($ts); $tmin = $tmin === null ? $m : min($tmin, $m); if ($k > $kMax) { $kMax = $k; $nAt = $nn; } }
  }
  if ($first !== null) $out[] = ['type' => 'ice', 'value' => $tmin, 'a' => substr($first, 11, 5), 'b' => sprintf('%02d:00', ((int)substr($last, 11, 2) + 1) % 24), 'k' => $kMax, 'n' => $nAt];
  $cd = $fc['codes'] ?? []; $n = count($cd);
  if ($n >= 3) { $k = count(array_filter($cd, fn($c) => $c >= (int)$R['thunder_code']));
    if ($k >= mm_need($n)) $out[] = ['type' => 'thunder', 'value' => 0.0, 'k' => $k, 'n' => $n]; }
  // first rain after a dry spell: the day's rain (median) after slick_dry_days days that all have data, with little rain in all
  $rn = $fc['rains'] ?? []; $prev = array_slice($fc['prev_rain'] ?? [], -(int)$R['slick_dry_days']);
  if (count($rn) >= 3 && count($prev) === (int)$R['slick_dry_days'] && !in_array(null, $prev, true)) {
    $hit = array_values(array_filter($rn, fn($v) => $v >= (float)$R['slick_rain_mm']));
    if (count($hit) >= mm_need(count($rn)) && array_sum($prev) < (float)$R['slick_dry_mm'])
      $out[] = ['type' => 'slick', 'value' => mm_median($hit), 'days' => count($prev), 'k' => count($hit), 'n' => count($rn)];
  }
  return $out;
}
/** All model events of a day, most important first. $inIsrael with IMS working: only the types IMS does not warn about. */
function mm_day_events(array $fc, ?array $cl, ?array $ex, bool $imsCovers = false): array {
  $res = $cl ? mm_evaluate($fc, $cl) : null;
  $ev = array_merge(mm_evaluate_safety($fc), mm_evaluate_storm($fc, $ex), $res ? [$res] : []);
  $R = mm_rules()['safety'] ?? [];
  if ($imsCovers) $ev = array_values(array_filter($ev, fn($e) => in_array($e['type'], $R['ims_kept'] ?? [], true)));
  $ord = array_flip($R['order'] ?? []);
  usort($ev, fn($a, $b) => ($ord[$a['type']] ?? 99) <=> ($ord[$b['type']] ?? 99));
  return $ev;
}
function mm_fmt_snow(float $cm, bool $imp, string $lang = 'en'): string {
  if ($imp) return number_format($cm / 2.54, 1) . ' in';
  $u = ['he' => 'ס"מ', 'ru' => 'см', 'uk' => 'см', 'ar' => 'سم'][$lang] ?? 'cm';
  return ($cm < 1 ? number_format($cm, 1) : (string)round($cm)) . ' ' . $u;
}
function mm_fmt_hour(string $hm, bool $imp): string {
  if (!$imp) return $hm; $h = (int)substr($hm, 0, 2); return (($h % 12) ?: 12) . ($h < 12 ? ' AM' : ' PM');
}

// ===== Israel Meteorological Service (IMS) official warnings =====
// Source: the warnings data of ims.gov.il (the data its own warnings map uses). Terms of use allow reuse with a
// prominent credit, a statement that IMS is not responsible and not a party to the publication, and require
// monitoring plus a backup for a continuous service: the backup here is the model-based alert.
// Sent: warnings for the general public (group 18), orange or red (severity 4-7), weather types only,
// between 10:00 and 22:00 Israel time; a warning issued outside that window waits for 10:00 and is dropped if it has expired.
const MM_IMS_BASE = 'https://ims.gov.il/he/';
const MM_IMS_TYPES = ['2','5','6','7','8','9','10','11','33','53','54']; // wind, flash floods, snow, flooding, heat stress, frost, fire, thunderstorms, heat wave, significant rain, extreme temperatures
const MM_IMS_SEV = ['4' => 2, '5' => 2, '6' => 3, '7' => 3]; // orange (warning / early alert) = 2, red = 3
function mm_ims_json(string $path): ?array {
  $t = getenv('MM_TEST_IMS_DIR'); // tests only (CLI): read saved samples instead of the network
  $j = ($t && PHP_SAPI === 'cli') ? json_decode((string)@file_get_contents("$t/$path.json"), true) : mm_http_json(MM_IMS_BASE . $path, 30);
  return is_array($j['data'] ?? null) ? $j['data'] : null;
}
/** The 40 IMS warning regions with their borders. Cached 7 days (a stale copy is used if a refresh fails). */
function mm_ims_regions(): ?array {
  $f = mm_data_dir() . '/ims_regions.json';
  if (is_file($f) && time() - filemtime($f) < 7 * 86400) { $j = json_decode((string)file_get_contents($f), true); if ($j) return $j; }
  $d = mm_ims_json('regions');
  $out = [];
  foreach ((array)$d as $r) {
    if (!isset($r['rid'], $r['polygons'])) continue;
    $poly = json_decode((string)$r['polygons'], true);
    if (!is_array($poly) || !$poly) continue;
    if (is_numeric($poly[0][0] ?? null)) $poly = [$poly]; // one ring or several
    $out[substr((string)$r['rid'], 2)] = ['name' => trim((string)$r['name']), 'lat' => (float)$r['lat'], 'lon' => (float)$r['lon'], 'poly' => $poly];
  }
  if (count($out) >= 20) { @file_put_contents($f, json_encode($out), LOCK_EX); return $out; }
  mm_log('ims regions: fetch failed or unexpected format');
  if (is_file($f)) { $j = json_decode((string)file_get_contents($f), true); if ($j) return $j; }
  return null;
}
function mm_in_ring(float $lat, float $lon, array $ring): bool {
  $c = false; $n = count($ring);
  for ($i = 0, $j = $n - 1; $i < $n; $j = $i++) {
    [$yi, $xi] = [(float)$ring[$i][0], (float)$ring[$i][1]]; [$yj, $xj] = [(float)$ring[$j][0], (float)$ring[$j][1]];
    if ((($yi > $lat) !== ($yj > $lat)) && ($lon < ($xj - $xi) * ($lat - $yi) / (($yj - $yi) ?: 1e-12) + $xi)) $c = !$c;
  }
  return $c;
}
function mm_km(float $a, float $b, float $c, float $d): float {
  $r = M_PI / 180; $h = sin(($c - $a) * $r / 2) ** 2 + cos($a * $r) * cos($c * $r) * sin(($d - $b) * $r / 2) ** 2;
  return 2 * 6371 * asin(min(1, sqrt($h)));
}
/** IMS land region of a position: the one whose border contains it, else the nearest land region within 12 km
 *  (positions rounded to 1 km can fall just outside a border, or in the sea, on the coast). Null outside Israel. */
function mm_ims_region(float $lat, float $lon, array $regions): ?string {
  if ($lat < 29.3 || $lat > 33.5 || $lon < 34.1 || $lon > 36.0) return null;
  $sea = ['54', '55', '56']; // sea regions: never chosen for a subscriber (a coastal position rounded to 1 km can fall in the sea)
  foreach ($regions as $rid => $r) { if (in_array((string)$rid, $sea, true)) continue; foreach ($r['poly'] as $ring) if (mm_in_ring($lat, $lon, $ring)) return (string)$rid; }
  $best = null; $bd = 1e9;
  foreach ($regions as $rid => $r) {
    if (in_array((string)$rid, $sea, true)) continue;
    foreach ($r['poly'] as $ring) foreach ($ring as $p) { $d = mm_km($lat, $lon, (float)$p[0], (float)$p[1]); if ($d < $bd) { $bd = $d; $best = (string)$rid; } }
  }
  return $bd <= 12 ? $best : null;
}
/** Current orange/red public weather warnings, unique by wid. Null when the source is unavailable. Records health. */
function mm_ims_warnings(): ?array {
  $d = mm_ims_json('warnings');
  $health = mm_data_dir() . '/ims_health.json';
  if (!$d || !isset($d['full_warnings_data']) || !is_array($d['full_warnings_data'])) {
    mm_log('ims warnings: fetch failed or unexpected format');
    return null;
  }
  $all = [];
  $walk = function ($node) use (&$walk, &$all) {
    if (!is_array($node)) return;
    if (isset($node['wid'], $node['warning_type_id'], $node['severity_id'])) { $all[(string)$node['wid']] = $node; return; }
    foreach ($node as $v) $walk($v);
  };
  $walk($d['full_warnings_data']);
  $out = [];
  foreach ($all as $w) {
    if (!in_array('18', array_map('strval', (array)($w['groups'] ?? [])), true)) continue;
    if (!in_array((string)$w['warning_type_id'], MM_IMS_TYPES, true)) continue;
    $rank = MM_IMS_SEV[(string)$w['severity_id']] ?? 0;
    if (!$rank) continue;
    $out[] = ['wid' => (string)$w['wid'], 'type' => (string)$w['warning_type_id'], 'rank' => $rank,
      'from' => (string)($w['valid_from'] ?? ''), 'to' => (string)($w['valid_to'] ?? ''),
      'regions' => array_map('strval', (array)($w['regions'] ?? [])),
      'he' => trim((string)($w['full_he'] ?? '')), 'en' => trim((string)($w['full_en'] ?? ''))];
  }
  @file_put_contents($health, json_encode(['ok' => time(), 'all' => count($all), 'sendable' => count($out)]), LOCK_EX);
  return $out;
}
/** True when the IMS warnings were read successfully in the last 3 hours (else the model-based backup is used in Israel). */
function mm_ims_healthy(): bool {
  $f = mm_data_dir() . '/ims_health.json';
  $j = is_file($f) ? json_decode((string)file_get_contents($f), true) : null;
  return is_array($j) && time() - (int)($j['ok'] ?? 0) < 3 * 3600;
}

function mm_texts(): array {
  return [
    'coldTitle' => ['he'=>'קור חריג מחר ב{p}','en'=>'Unusual cold tomorrow in {p}','ar'=>'برد غير اعتيادي غدًا في {p}','ru'=>'Аномальный холод завтра: {p}','zh'=>'{p}明天异常寒冷','ja'=>'{p}は明日、異例の寒さ','fr'=>'Froid inhabituel demain à {p}','de'=>'Ungewöhnliche Kälte morgen in {p}','es'=>'Frío inusual mañana en {p}','it'=>'Freddo insolito domani a {p}','pt'=>'Frio invulgar amanhã em {p}','nl'=>'Ongewone kou morgen in {p}','pl'=>'Nietypowe zimno jutro: {p}','uk'=>'Аномальний холод завтра: {p}'],
    'heatTitle' => ['he'=>'חום חריג מחר ב{p}','en'=>'Unusual heat tomorrow in {p}','ar'=>'حر غير اعتيادي غدًا في {p}','ru'=>'Аномальная жара завтра: {p}','zh'=>'{p}明天异常炎热','ja'=>'{p}は明日、異例の暑さ','fr'=>'Chaleur inhabituelle demain à {p}','de'=>'Ungewöhnliche Hitze morgen in {p}','es'=>'Calor inusual mañana en {p}','it'=>'Caldo insolito domani a {p}','pt'=>'Calor invulgar amanhã em {p}','nl'=>'Ongewone hitte morgen in {p}','pl'=>'Nietypowy upał jutro: {p}','uk'=>'Аномальна спека завтра: {p}'],
    'coldBody' => ['he'=>'צפויה טמפרטורת מינימום של {t}, לעומת {n} בממוצע בעונה הזו. {k}/{m} מודלים מסכימים.','en'=>'Expected low {t}, versus a usual {n} at this time of year. {k}/{m} models agree.','ar'=>'الحد الأدنى المتوقع {t}، مقابل {n} في المعتاد في هذا الوقت من السنة. {k}/{m} نماذج متفقة.','ru'=>'Ожидаемый минимум {t}, обычно в это время {n}. Согласны {k}/{m} моделей.','zh'=>'预计最低气温{t}，而往年此时通常为{n}。{k}/{m}个模型一致。','ja'=>'予想最低気温{t}（例年この時期は{n}）。{k}/{m}モデルが一致。','fr'=>"Minimum prévu {t}, contre {n} habituellement à cette période. {k}/{m} modèles sont d'accord.",'de'=>'Erwartetes Minimum {t}, sonst um diese Zeit {n}. {k}/{m} Modelle stimmen überein.','es'=>'Mínima prevista {t}, frente a {n} habitual en esta época. {k}/{m} modelos coinciden.','it'=>'Minima prevista {t}, contro {n} di solito in questo periodo. {k}/{m} modelli concordano.','pt'=>'Mínima prevista {t}, contra {n} habitual nesta época. {k}/{m} modelos concordam.','nl'=>'Verwachte minimumtemperatuur {t}, normaal rond deze tijd {n}. {k}/{m} modellen zijn het eens.','pl'=>'Prognozowane minimum {t}, zwykle o tej porze {n}. Zgodnych {k}/{m} modeli.','uk'=>'Очікуваний мінімум {t}, зазвичай у цей час {n}. Згодні {k}/{m} моделей.'],
    'heatBody' => ['he'=>'צפויה טמפרטורת מקסימום של {t}, לעומת {n} בממוצע בעונה הזו. {k}/{m} מודלים מסכימים.','en'=>'Expected high {t}, versus a usual {n} at this time of year. {k}/{m} models agree.','ar'=>'الحد الأقصى المتوقع {t}، مقابل {n} في المعتاد في هذا الوقت من السنة. {k}/{m} نماذج متفقة.','ru'=>'Ожидаемый максимум {t}, обычно в это время {n}. Согласны {k}/{m} моделей.','zh'=>'预计最高气温{t}，而往年此时通常为{n}。{k}/{m}个模型一致。','ja'=>'予想最高気温{t}（例年この時期は{n}）。{k}/{m}モデルが一致。','fr'=>"Maximum prévu {t}, contre {n} habituellement à cette période. {k}/{m} modèles sont d'accord.",'de'=>'Erwartetes Maximum {t}, sonst um diese Zeit {n}. {k}/{m} Modelle stimmen überein.','es'=>'Máxima prevista {t}, frente a {n} habitual en esta época. {k}/{m} modelos coinciden.','it'=>'Massima prevista {t}, contro {n} di solito in questo periodo. {k}/{m} modelli concordano.','pt'=>'Máxima prevista {t}, contra {n} habitual nesta época. {k}/{m} modelos concordam.','nl'=>'Verwachte maximumtemperatuur {t}, normaal rond deze tijd {n}. {k}/{m} modellen zijn het eens.','pl'=>'Prognozowane maksimum {t}, zwykle o tej porze {n}. Zgodnych {k}/{m} modeli.','uk'=>'Очікуваний максимум {t}, зазвичай у цей час {n}. Згодні {k}/{m} моделей.'],
    'windTitle' => ['he'=>'רוחות חזקות במיוחד מחר ב{p}','en'=>'Very strong winds tomorrow in {p}','ar'=>'رياح قوية جدًا غدًا في {p}','ru'=>'Очень сильный ветер завтра: {p}','zh'=>'{p}明天有特大强风','ja'=>'{p}は明日、非常に強い風','fr'=>'Vents très forts demain à {p}','de'=>'Sehr starker Wind morgen in {p}','es'=>'Vientos muy fuertes mañana en {p}','it'=>'Vento molto forte domani a {p}','pt'=>'Ventos muito fortes amanhã em {p}','nl'=>'Zeer harde wind morgen in {p}','pl'=>'Bardzo silny wiatr jutro: {p}','uk'=>'Дуже сильний вітер завтра: {p}'],
    'rainTitle' => ['he'=>'גשם כבד במיוחד מחר ב{p}','en'=>'Very heavy rain tomorrow in {p}','ar'=>'أمطار غزيرة جدًا غدًا في {p}','ru'=>'Очень сильный дождь завтра: {p}','zh'=>'{p}明天有特大暴雨','ja'=>'{p}は明日、非常に激しい雨','fr'=>'Pluie très forte demain à {p}','de'=>'Sehr starker Regen morgen in {p}','es'=>'Lluvia muy intensa mañana en {p}','it'=>'Pioggia molto forte domani a {p}','pt'=>'Chuva muito forte amanhã em {p}','nl'=>'Zeer zware regen morgen in {p}','pl'=>'Bardzo silny deszcz jutro: {p}','uk'=>'Дуже сильний дощ завтра: {p}'],
    'stormTitle' => ['he'=>'סערה מחר ב{p}','en'=>'Storm tomorrow in {p}','ar'=>'عاصفة غدًا في {p}','ru'=>'Шторм завтра: {p}','zh'=>'{p}明天有暴风雨','ja'=>'{p}は明日、嵐','fr'=>'Tempête demain à {p}','de'=>'Sturm morgen in {p}','es'=>'Temporal mañana en {p}','it'=>'Tempesta domani a {p}','pt'=>'Tempestade amanhã em {p}','nl'=>'Storm morgen in {p}','pl'=>'Burza jutro: {p}','uk'=>'Шторм завтра: {p}'],
    'windBody' => ['he'=>'צפויים משבי רוח של כ-{v}. {k}/{m} מודלים מסכימים.','en'=>'Wind gusts of about {v} expected. {k}/{m} models agree.','ar'=>'يُتوقع هبوب رياح تصل إلى نحو {v}. {k}/{m} نماذج متفقة.','ru'=>'Ожидаются порывы ветра около {v}. Согласны {k}/{m} моделей.','zh'=>'预计阵风约{v}。{k}/{m}个模型一致。','ja'=>'約{v}の突風が予想されます。{k}/{m}モデルが一致。','fr'=>'Rafales d\'environ {v} prévues. {k}/{m} modèles sont d\'accord.','de'=>'Böen von etwa {v} erwartet. {k}/{m} Modelle stimmen überein.','es'=>'Se esperan rachas de unos {v}. {k}/{m} modelos coinciden.','it'=>'Previste raffiche di circa {v}. {k}/{m} modelli concordano.','pt'=>'Esperam-se rajadas de cerca de {v}. {k}/{m} modelos concordam.','nl'=>'Windstoten van ongeveer {v} verwacht. {k}/{m} modellen zijn het eens.','pl'=>'Prognozowane porywy około {v}. Zgodnych {k}/{m} modeli.','uk'=>'Очікуються пориви вітру близько {v}. Згодні {k}/{m} моделей.'],
    'rainBody' => ['he'=>'צפויים כ-{v} גשם במשך היום. {k}/{m} מודלים מסכימים.','en'=>'About {v} of rain expected over the day. {k}/{m} models agree.','ar'=>'يُتوقع هطول نحو {v} من الأمطار خلال اليوم. {k}/{m} نماذج متفقة.','ru'=>'Ожидается около {v} осадков за день. Согласны {k}/{m} моделей.','zh'=>'预计全天降雨约{v}。{k}/{m}个模型一致。','ja'=>'1日で約{v}の雨が予想されます。{k}/{m}モデルが一致。','fr'=>'Environ {v} de pluie prévus sur la journée. {k}/{m} modèles sont d\'accord.','de'=>'Etwa {v} Regen im Laufe des Tages erwartet. {k}/{m} Modelle stimmen überein.','es'=>'Se esperan unos {v} de lluvia en el día. {k}/{m} modelos coinciden.','it'=>'Previsti circa {v} di pioggia nella giornata. {k}/{m} modelli concordano.','pt'=>'Esperam-se cerca de {v} de chuva ao longo do dia. {k}/{m} modelos concordam.','nl'=>'Ongeveer {v} regen verwacht over de dag. {k}/{m} modellen zijn het eens.','pl'=>'Prognozowane około {v} deszczu w ciągu dnia. Zgodnych {k}/{m} modeli.','uk'=>'Очікується близько {v} опадів за день. Згодні {k}/{m} моделей.'],
    'coldTitleToday' => ['he'=>'קור חריג היום ב{p}','en'=>'Unusual cold today in {p}','ar'=>'برد غير اعتيادي اليوم في {p}','ru'=>'Аномальный холод сегодня: {p}','zh'=>'{p}今天异常寒冷','ja'=>'{p}は今日、異例の寒さ','fr'=>'Froid inhabituel aujourd\'hui à {p}','de'=>'Ungewöhnliche Kälte heute in {p}','es'=>'Frío inusual hoy en {p}','it'=>'Freddo insolito oggi a {p}','pt'=>'Frio incomum hoje em {p}','nl'=>'Ongewone kou vandaag in {p}','pl'=>'Nietypowe zimno dziś: {p}','uk'=>'Аномальний холод сьогодні: {p}'],
    'heatTitleToday' => ['he'=>'חום חריג היום ב{p}','en'=>'Unusual heat today in {p}','ar'=>'حر غير اعتيادي اليوم في {p}','ru'=>'Аномальная жара сегодня: {p}','zh'=>'{p}今天异常炎热','ja'=>'{p}は今日、異例の暑さ','fr'=>'Chaleur inhabituelle aujourd\'hui à {p}','de'=>'Ungewöhnliche Hitze heute in {p}','es'=>'Calor inusual hoy en {p}','it'=>'Caldo insolito oggi a {p}','pt'=>'Calor incomum hoje em {p}','nl'=>'Ongewone hitte vandaag in {p}','pl'=>'Nietypowy upał dziś: {p}','uk'=>'Аномальна спека сьогодні: {p}'],
    'windTitleToday' => ['he'=>'רוחות חזקות במיוחד היום ב{p}','en'=>'Very strong winds today in {p}','ar'=>'رياح قوية جدًا اليوم في {p}','ru'=>'Очень сильный ветер сегодня: {p}','zh'=>'{p}今天有特大强风','ja'=>'{p}は今日、非常に強い風','fr'=>'Vents très forts aujourd\'hui à {p}','de'=>'Sehr starker Wind heute in {p}','es'=>'Vientos muy fuertes hoy en {p}','it'=>'Venti molto forti oggi a {p}','pt'=>'Ventos muito fortes hoje em {p}','nl'=>'Zeer harde wind vandaag in {p}','pl'=>'Bardzo silny wiatr dziś: {p}','uk'=>'Дуже сильний вітер сьогодні: {p}'],
    'rainTitleToday' => ['he'=>'גשם כבד במיוחד היום ב{p}','en'=>'Very heavy rain today in {p}','ar'=>'أمطار غزيرة جدًا اليوم في {p}','ru'=>'Очень сильный дождь сегодня: {p}','zh'=>'{p}今天有特大暴雨','ja'=>'{p}は今日、非常に激しい雨','fr'=>'Pluie très forte aujourd\'hui à {p}','de'=>'Sehr starker Regen heute in {p}','es'=>'Lluvia muy fuerte hoy en {p}','it'=>'Pioggia molto forte oggi a {p}','pt'=>'Chuva muito forte hoje em {p}','nl'=>'Zeer zware regen vandaag in {p}','pl'=>'Bardzo silny deszcz dziś: {p}','uk'=>'Дуже сильний дощ сьогодні: {p}'],
    'stormTitleToday' => ['he'=>'סערה היום ב{p}','en'=>'Storm today in {p}','ar'=>'عاصفة اليوم في {p}','ru'=>'Шторм сегодня: {p}','zh'=>'{p}今天有暴风雨','ja'=>'{p}は今日、嵐','fr'=>'Tempête aujourd\'hui à {p}','de'=>'Sturm heute in {p}','es'=>'Temporal hoy en {p}','it'=>'Tempesta oggi a {p}','pt'=>'Tempestade hoje em {p}','nl'=>'Storm vandaag in {p}','pl'=>'Burza dziś: {p}','uk'=>'Шторм сьогодні: {p}'],
    'sumToday' => ['he'=>'היום ב{p}','en'=>'Today in {p}','ar'=>'اليوم في {p}','ru'=>'Сегодня: {p}','zh'=>'{p}今天','ja'=>'{p}の今日','fr'=>'Aujourd\'hui à {p}','de'=>'Heute in {p}','es'=>'Hoy en {p}','it'=>'Oggi a {p}','pt'=>'Hoje em {p}','nl'=>'Vandaag in {p}','pl'=>'Dziś: {p}','uk'=>'Сьогодні: {p}'],
    'sumTomorrow' => ['he'=>'מחר ב{p}','en'=>'Tomorrow in {p}','ar'=>'غدًا في {p}','ru'=>'Завтра: {p}','zh'=>'{p}明天','ja'=>'{p}の明日','fr'=>'Demain à {p}','de'=>'Morgen in {p}','es'=>'Mañana en {p}','it'=>'Domani a {p}','pt'=>'Amanhã em {p}','nl'=>'Morgen in {p}','pl'=>'Jutro: {p}','uk'=>'Завтра: {p}'],
    'rStartTitle' => ['he'=>'התחיל לרדת גשם ב{p}','en'=>'Rain has started in {p}','ar'=>'بدأ المطر في {p}','ru'=>'Начался дождь: {p}','zh'=>'{p}开始下雨了','ja'=>'{p}で雨が降り始めました','fr'=>'La pluie a commencé à {p}','de'=>'In {p} hat es angefangen zu regnen','es'=>'Empezó a llover en {p}','it'=>'Ha iniziato a piovere a {p}','pt'=>'Começou a chover em {p}','nl'=>'Het is gaan regenen in {p}','pl'=>'Zaczęło padać: {p}','uk'=>'Почався дощ: {p}'],
    'rHeavyTitle' => ['he'=>'גשם חזק ב{p}','en'=>'Heavy rain in {p}','ar'=>'مطر غزير في {p}','ru'=>'Сильный дождь: {p}','zh'=>'{p}正在下大雨','ja'=>'{p}で強い雨','fr'=>'Forte pluie à {p}','de'=>'Starker Regen in {p}','es'=>'Lluvia fuerte en {p}','it'=>'Pioggia forte a {p}','pt'=>'Chuva forte em {p}','nl'=>'Zware regen in {p}','pl'=>'Silny deszcz: {p}','uk'=>'Сильний дощ: {p}'],
    'rStopTitle' => ['he'=>'הגשם נפסק ב{p}','en'=>'The rain has stopped in {p}','ar'=>'توقف المطر في {p}','ru'=>'Дождь прекратился: {p}','zh'=>'{p}雨停了','ja'=>'{p}の雨がやみました','fr'=>'La pluie s\'est arrêtée à {p}','de'=>'In {p} hat der Regen aufgehört','es'=>'Dejó de llover en {p}','it'=>'Ha smesso di piovere a {p}','pt'=>'Parou de chover em {p}','nl'=>'De regen is gestopt in {p}','pl'=>'Przestało padać: {p}','uk'=>'Дощ припинився: {p}'],
    'rNowIms' => ['he'=>'בשעה {t} נמדדו {v} גשם ב-10 דקות, בתחנת {s} של השירות המטאורולוגי.','en'=>'{v} of rain in 10 minutes, measured at {t} at the {s} station of the Israel Meteorological Service.','ar'=>'تم قياس {v} من المطر خلال 10 دقائق، الساعة {t}، في محطة {s} التابعة لخدمة الأرصاد الجوية الإسرائيلية.','ru'=>'По измерению в {t}, на станции {s} Метеослужбы Израиля за 10 минут выпало {v}.','zh'=>'以色列气象局{s}站{t}的观测：10分钟降雨{v}。','ja'=>'イスラエル気象局の{s}観測所、{t}の観測：10分間に{v}の雨。','fr'=>'{v} de pluie en 10 minutes, mesurés à {t} à la station {s} du Service météorologique israélien.','de'=>'{v} Regen in 10 Minuten, gemessen um {t} an der Station {s} des Israelischen Wetterdienstes.','es'=>'{v} de lluvia en 10 minutos, medidos a las {t} en la estación {s} del Servicio Meteorológico de Israel.','it'=>'{v} di pioggia in 10 minuti, misurati alle {t} alla stazione {s} del Servizio meteorologico israeliano.','pt'=>'{v} de chuva em 10 minutos, medidos às {t} na estação {s} do Serviço Meteorológico de Israel.','nl'=>'{v} regen in 10 minuten, gemeten om {t} bij station {s} van de Israëlische weerdienst.','pl'=>'{v} deszczu w 10 minut, pomiar z godziny {t} na stacji {s} Izraelskiej Służby Meteorologicznej.','uk'=>'За вимірюванням о {t}, на станції {s} Метеослужби Ізраїлю за 10 хвилин випало {v}.'],
    'rStopIms' => ['he'=>'במדידה של {t} לא נמדד גשם בתחנת {s} של השירות המטאורולוגי.','en'=>'No rain in the {t} reading of the {s} station of the Israel Meteorological Service.','ar'=>'لم يُقَس أي مطر في قراءة الساعة {t} في محطة {s} التابعة لخدمة الأرصاد الجوية الإسرائيلية.','ru'=>'По измерению в {t}, на станции {s} Метеослужбы Израиля дождя нет.','zh'=>'以色列气象局{s}站{t}的观测：无降雨。','ja'=>'イスラエル気象局の{s}観測所、{t}の観測：雨なし。','fr'=>'Pas de pluie à la mesure de {t} de la station {s} du Service météorologique israélien.','de'=>'Kein Regen in der Messung von {t} an der Station {s} des Israelischen Wetterdienstes.','es'=>'Sin lluvia en la medición de las {t} de la estación {s} del Servicio Meteorológico de Israel.','it'=>'Nessuna pioggia nella misurazione delle {t} alla stazione {s} del Servizio meteorologico israeliano.','pt'=>'Sem chuva na medição das {t} da estação {s} do Serviço Meteorológico de Israel.','nl'=>'Geen regen in de meting van {t} bij station {s} van de Israëlische weerdienst.','pl'=>'Brak deszczu w pomiarze z godziny {t} na stacji {s} Izraelskiej Służby Meteorologicznej.','uk'=>'За вимірюванням о {t}, на станції {s} Метеослужби Ізраїлю дощу немає.'],
    'rNowFc' => ['he'=>'לפי התחזית לשעה הזו: {k} מתוך {m} מודלים צופים גשם.','en'=>'By the forecast for this hour: {k} of {m} models expect rain.','ar'=>'حسب توقعات هذه الساعة: {k} من {m} نماذج تتوقع المطر.','ru'=>'По прогнозу на этот час: дождь ожидают {k} из {m} моделей.','zh'=>'根据本小时的预报：{m}个模型中有{k}个预计有雨。','ja'=>'この時間の予報：{m}モデル中{k}が雨を予想。','fr'=>'Selon la prévision pour cette heure : {k} modèles sur {m} prévoient de la pluie.','de'=>'Laut Vorhersage für diese Stunde: {k} von {m} Modellen erwarten Regen.','es'=>'Según el pronóstico para esta hora: {k} de {m} modelos prevén lluvia.','it'=>'Secondo la previsione per quest\'ora: {k} modelli su {m} prevedono pioggia.','pt'=>'Segundo a previsão para esta hora: {k} de {m} modelos preveem chuva.','nl'=>'Volgens de verwachting voor dit uur: {k} van {m} modellen verwachten regen.','pl'=>'Według prognozy na tę godzinę: {k} z {m} modeli przewiduje deszcz.','uk'=>'За прогнозом на цю годину: дощ очікують {k} з {m} моделей.'],
    'rStopFc' => ['he'=>'לפי התחזית, רוב המודלים לא צופים גשם בשעה הקרובה.','en'=>'By the forecast, most models expect no rain in the next hour.','ar'=>'حسب التوقعات، لا تتوقع معظم النماذج مطرًا في الساعة القادمة.','ru'=>'По прогнозу, большинство моделей не ждут дождя в ближайший час.','zh'=>'根据预报，多数模型预计未来一小时无雨。','ja'=>'予報では、大半のモデルが今後1時間は雨なしと予想。','fr'=>'Selon la prévision, la plupart des modèles ne prévoient pas de pluie dans l\'heure.','de'=>'Laut Vorhersage erwarten die meisten Modelle in der nächsten Stunde keinen Regen.','es'=>'Según el pronóstico, la mayoría de los modelos no prevé lluvia en la próxima hora.','it'=>'Secondo la previsione, la maggior parte dei modelli non prevede pioggia nella prossima ora.','pt'=>'Segundo a previsão, a maioria dos modelos não prevê chuva na próxima hora.','nl'=>'Volgens de verwachting verwachten de meeste modellen het komende uur geen regen.','pl'=>'Według prognozy większość modeli nie przewiduje deszczu w najbliższej godzinie.','uk'=>'За прогнозом, більшість моделей не очікують дощу найближчу годину.'],
    'imsShort' => ['he'=>'מקור: השירות המטאורולוגי, שאינו אחראי למידע ואינו צד לפרסומו.','en'=>'Source: Israel Meteorological Service, which is not responsible for this information and is not a party to its publication.','ar'=>'المصدر: خدمة الأرصاد الجوية الإسرائيلية، وهي ليست مسؤولة عن هذه المعلومات وليست طرفًا في نشرها.','ru'=>'Источник: Метеослужба Израиля, которая не отвечает за эти данные и не является стороной их публикации.','zh'=>'来源：以色列气象局，其不对该信息负责，也不是发布方。','ja'=>'出典：イスラエル気象局（本情報に責任を負わず、公開の当事者ではありません）。','fr'=>'Source : Service météorologique israélien, qui n\'est pas responsable de ces informations et n\'est pas partie à leur publication.','de'=>'Quelle: Israelischer Wetterdienst, der für diese Angaben nicht verantwortlich und nicht an ihrer Veröffentlichung beteiligt ist.','es'=>'Fuente: Servicio Meteorológico de Israel, que no es responsable de esta información ni parte en su publicación.','it'=>'Fonte: Servizio meteorologico israeliano, che non è responsabile di queste informazioni e non è parte della loro pubblicazione.','pt'=>'Fonte: Serviço Meteorológico de Israel, que não é responsável por esta informação nem parte na sua publicação.','nl'=>'Bron: Israëlische weerdienst, die niet verantwoordelijk is voor deze informatie en geen partij is bij de publicatie ervan.','pl'=>'Źródło: Izraelska Służba Meteorologiczna, która nie odpowiada za te informacje i nie jest stroną ich publikacji.','uk'=>'Джерело: Метеослужба Ізраїлю, яка не відповідає за ці дані й не є стороною їх публікації.'],
    'lInTitle' => ['he'=>'כדאי להוריד כביסה, גשם בדרך ל{p}','en'=>'Take the laundry in: rain is on its way to {p}','ar'=>'أدخل الغسيل: المطر في طريقه إلى {p}','ru'=>'Пора снимать бельё: к {p} идёт дождь','zh'=>'快收衣服：{p}即将下雨','ja'=>'洗濯物を取り込んで：{p}に雨が近づいています','fr'=>'Rentrez le linge : la pluie arrive à {p}','de'=>'Wäsche reinholen: Regen zieht nach {p}','es'=>'Recoge la ropa: llega lluvia a {p}','it'=>'Ritira il bucato: la pioggia sta arrivando a {p}','pt'=>'Recolha a roupa: vem aí chuva em {p}','nl'=>'Haal de was binnen: er komt regen naar {p}','pl'=>'Zdejmij pranie: nad {p} nadciąga deszcz','uk'=>'Час знімати білизну: до {p} іде дощ'],
    'lInBody' => ['he'=>'גשם צפוי בסביבות {t}, לפי {k} מתוך {m} מודלים.','en'=>'Rain expected around {t}, by {k} of {m} models.','ar'=>'يُتوقع المطر نحو الساعة {t}، حسب {k} من {m} نماذج.','ru'=>'Дождь ожидается около {t}, по {k} из {m} моделей.','zh'=>'预计{t}左右下雨（{m}个模型中有{k}个）。','ja'=>'{t}ごろ雨の予報（{m}モデル中{k}）。','fr'=>'Pluie attendue vers {t}, selon {k} modèles sur {m}.','de'=>'Regen gegen {t} erwartet, laut {k} von {m} Modellen.','es'=>'Se espera lluvia hacia las {t}, según {k} de {m} modelos.','it'=>'Pioggia prevista verso le {t}, secondo {k} modelli su {m}.','pt'=>'Chuva prevista por volta das {t}, segundo {k} de {m} modelos.','nl'=>'Regen verwacht rond {t}, volgens {k} van {m} modellen.','pl'=>'Deszcz spodziewany około {t}, według {k} z {m} modeli.','uk'=>'Дощ очікується близько {t}, за {k} з {m} моделей.'],
    'lnNo' => ['he'=>'🧺 כביסה: צפוי גשם בשעות היום, עדיף לא לתלות בחוץ.','en'=>'🧺 Laundry: rain expected during the day, better not to hang it outside.','ar'=>'🧺 الغسيل: يُتوقع مطر خلال النهار، الأفضل عدم نشره في الخارج.','ru'=>'🧺 Бельё: днём ожидается дождь, лучше не вешать на улице.','zh'=>'🧺 晾衣：白天预计有雨，最好不要在室外晾晒。','ja'=>'🧺 洗濯：日中に雨の予報、外干しは避けたほうがよさそうです。','fr'=>'🧺 Linge : pluie prévue dans la journée, mieux vaut ne pas l\'étendre dehors.','de'=>'🧺 Wäsche: tagsüber Regen erwartet, besser nicht draußen aufhängen.','es'=>'🧺 Ropa: se espera lluvia durante el día, mejor no tenderla fuera.','it'=>'🧺 Bucato: pioggia prevista durante il giorno, meglio non stenderlo fuori.','pt'=>'🧺 Roupa: prevê-se chuva durante o dia, melhor não estender lá fora.','nl'=>'🧺 Was: overdag regen verwacht, beter niet buiten ophangen.','pl'=>'🧺 Pranie: w ciągu dnia spodziewany deszcz, lepiej nie wieszać na zewnątrz.','uk'=>'🧺 Білизна: удень очікується дощ, краще не вішати надворі.'],
    'lnMaybe' => ['he'=>'🧺 כביסה: ייתכן גשם קל בשעות היום, אפשר לתלות עם השגחה.','en'=>'🧺 Laundry: some light rain is possible during the day, hang it with an eye on the sky.','ar'=>'🧺 الغسيل: قد يهطل مطر خفيف خلال النهار، يمكن نشره مع المراقبة.','ru'=>'🧺 Бельё: днём возможен небольшой дождь, вешать можно, но присматривайте.','zh'=>'🧺 晾衣：白天可能有小雨，可以晾但要留意。','ja'=>'🧺 洗濯：日中に弱い雨の可能性、様子を見ながら干せます。','fr'=>'🧺 Linge : petite pluie possible dans la journée, étendez-le en surveillant le ciel.','de'=>'🧺 Wäsche: tagsüber leichter Regen möglich, aufhängen mit Blick auf den Himmel.','es'=>'🧺 Ropa: posible lluvia ligera durante el día, se puede tender vigilando el cielo.','it'=>'🧺 Bucato: possibile pioggia leggera durante il giorno, si può stendere tenendo d\'occhio il cielo.','pt'=>'🧺 Roupa: possível chuva fraca durante o dia, pode estender com atenção ao céu.','nl'=>'🧺 Was: overdag mogelijk lichte regen, ophangen met een oog op de lucht.','pl'=>'🧺 Pranie: w ciągu dnia możliwy lekki deszcz, można wieszać, obserwując niebo.','uk'=>'🧺 Білизна: удень можливий невеликий дощ, вішати можна, але стежте за небом.'],
    'lnDry' => ['he'=>'🧺 כביסה: יום יבש אחרי הגשם, אפשר לתלות בחוץ.','en'=>'🧺 Laundry: a dry day after the rain, good for hanging it outside.','ar'=>'🧺 الغسيل: يوم جاف بعد المطر، مناسب لنشره في الخارج.','ru'=>'🧺 Бельё: сухой день после дождя, можно вешать на улице.','zh'=>'🧺 晾衣：雨后的干燥天，适合室外晾晒。','ja'=>'🧺 洗濯：雨のあとの乾いた日、外干しにぴったりです。','fr'=>'🧺 Linge : journée sèche après la pluie, idéale pour l\'étendre dehors.','de'=>'🧺 Wäsche: ein trockener Tag nach dem Regen, gut zum Aufhängen draußen.','es'=>'🧺 Ropa: un día seco después de la lluvia, bueno para tender fuera.','it'=>'🧺 Bucato: giornata asciutta dopo la pioggia, ottima per stendere fuori.','pt'=>'🧺 Roupa: dia seco depois da chuva, bom para estender lá fora.','nl'=>'🧺 Was: een droge dag na de regen, goed om buiten op te hangen.','pl'=>'🧺 Pranie: suchy dzień po deszczu, dobry do suszenia na zewnątrz.','uk'=>'🧺 Білизна: сухий день після дощу, можна вішати надворі.'],
    'imsOrange' => ['he'=>'אזהרה כתומה מהשירות המטאורולוגי','en'=>'Orange warning from the Israel Meteorological Service','ar'=>'تحذير برتقالي من خدمة الأرصاد الجوية الإسرائيلية','ru'=>'Оранжевое предупреждение Метеослужбы Израиля','zh'=>'以色列气象局橙色预警','ja'=>'イスラエル気象局のオレンジ警報','fr'=>'Alerte orange du Service météorologique israélien','de'=>'Orange Warnung des Israelischen Wetterdienstes','es'=>'Aviso naranja del Servicio Meteorológico de Israel','it'=>'Allerta arancione del Servizio meteorologico israeliano','pt'=>'Aviso laranja do Serviço Meteorológico de Israel','nl'=>'Oranje waarschuwing van de Israëlische weerdienst','pl'=>'Pomarańczowe ostrzeżenie Izraelskiej Służby Meteorologicznej','uk'=>'Помаранчеве попередження Метеослужби Ізраїлю'],
    'imsRed' => ['he'=>'אזהרה אדומה מהשירות המטאורולוגי','en'=>'Red warning from the Israel Meteorological Service','ar'=>'تحذير أحمر من خدمة الأرصاد الجوية الإسرائيلية','ru'=>'Красное предупреждение Метеослужбы Израиля','zh'=>'以色列气象局红色预警','ja'=>'イスラエル気象局の赤色警報','fr'=>'Alerte rouge du Service météorologique israélien','de'=>'Rote Warnung des Israelischen Wetterdienstes','es'=>'Aviso rojo del Servicio Meteorológico de Israel','it'=>'Allerta rossa del Servizio meteorologico israeliano','pt'=>'Aviso vermelho do Serviço Meteorológico de Israel','nl'=>'Rode waarschuwing van de Israëlische weerdienst','pl'=>'Czerwone ostrzeżenie Izraelskiej Służby Meteorologicznej','uk'=>'Червоне попередження Метеослужби Ізраїлю'],
    'testTitle' => ['he'=>'בדיקת התראות','en'=>'Test notification','ar'=>'إشعار تجريبي','ru'=>'Тестовое уведомление','zh'=>'测试通知','ja'=>'テスト通知','fr'=>'Notification de test','de'=>'Testbenachrichtigung','es'=>'Notificación de prueba','it'=>'Notifica di prova','pt'=>'Notificação de teste','nl'=>'Testmelding','pl'=>'Powiadomienie testowe','uk'=>'Тестове сповіщення'],
    'testBody' => ['he'=>'ההתראות פועלות. תקבל התראה כשצפוי מזג אוויר חריג או מסוכן ב{p}.','en'=>'Notifications work. You will be alerted when unusual or dangerous weather is expected in {p}.','ar'=>'الإشعارات تعمل. ستصلك تنبيهات عند توقع طقس غير اعتيادي أو خطير في {p}.','ru'=>'Уведомления работают. Вы получите предупреждение, если в {p} ожидается необычная или опасная погода.','zh'=>'通知已开启。当{p}预计出现异常或危险天气时，您会收到预警。','ja'=>'通知は有効です。{p}で異常または危険な天気が予想されると通知が届きます。','fr'=>'Les notifications fonctionnent. Vous serez averti quand un temps inhabituel ou dangereux est prévu à {p}.','de'=>'Benachrichtigungen funktionieren. Sie werden gewarnt, wenn in {p} ungewöhnliches oder gefährliches Wetter erwartet wird.','es'=>'Las notificaciones funcionan. Recibirás un aviso cuando se prevea tiempo inusual o peligroso en {p}.','it'=>'Le notifiche funzionano. Riceverai un avviso quando è previsto tempo insolito o pericoloso a {p}.','pt'=>'As notificações funcionam. Receberá um alerta quando se prever tempo invulgar ou perigoso em {p}.','nl'=>'Meldingen werken. Je krijgt een waarschuwing als er ongewoon of gevaarlijk weer wordt verwacht in {p}.','pl'=>'Powiadomienia działają. Dostaniesz ostrzeżenie, gdy w {p} prognozowana będzie nietypowa lub niebezpieczna pogoda.','uk'=>'Сповіщення працюють. Ви отримаєте попередження, якщо в {p} очікується незвична або небезпечна погода.'],
    'dustLn' => ['he'=>'🌫️ אובך: צפוי ריכוז אבק גבוה, עד {v} מק"ג למ"ק.','en'=>'🌫️ Haze: high dust concentration expected, up to {v} µg/m³.','ar'=>'🌫️ غبار: يُتوقع تركيز مرتفع للغبار، حتى {v} ميكروغرام/م³.','ru'=>'🌫️ Пыльная мгла: ожидается высокая концентрация пыли, до {v} мкг/м³.','zh'=>'🌫️ 浮尘：预计沙尘浓度较高，最高 {v} µg/m³。','ja'=>'🌫️ 黄砂・煙霧：高い粉じん濃度の予報、最大 {v} µg/m³。','fr'=>'🌫️ Brume de poussière : forte concentration de poussière prévue, jusqu\'à {v} µg/m³.','de'=>'🌫️ Staub: hohe Staubkonzentration erwartet, bis {v} µg/m³.','es'=>'🌫️ Calima: se espera una alta concentración de polvo, hasta {v} µg/m³.','it'=>'🌫️ Foschia di polvere: prevista alta concentrazione di polvere, fino a {v} µg/m³.','pt'=>'🌫️ Poeira: prevista alta concentração de poeira, até {v} µg/m³.','nl'=>'🌫️ Stof: hoge stofconcentratie verwacht, tot {v} µg/m³.','pl'=>'🌫️ Pył: spodziewane wysokie stężenie pyłu, do {v} µg/m³.','uk'=>'🌫️ Пилова імла: очікується висока концентрація пилу, до {v} мкг/м³.'],
    'aqLn' => ['he'=>'🌫️ איכות אוויר: ירודה לפי התחזית.','en'=>'🌫️ Air quality: poor, by the forecast.','ar'=>'🌫️ جودة الهواء: رديئة حسب التوقعات.','ru'=>'🌫️ Качество воздуха: плохое, по прогнозу.','zh'=>'🌫️ 空气质量：据预报较差。','ja'=>'🌫️ 大気の質：予報では悪い。','fr'=>'🌫️ Qualité de l\'air : mauvaise, selon la prévision.','de'=>'🌫️ Luftqualität: schlecht laut Vorhersage.','es'=>'🌫️ Calidad del aire: mala, según el pronóstico.','it'=>'🌫️ Qualità dell\'aria: scarsa, secondo la previsione.','pt'=>'🌫️ Qualidade do ar: má, segundo a previsão.','nl'=>'🌫️ Luchtkwaliteit: slecht, volgens de verwachting.','pl'=>'🌫️ Jakość powietrza: zła według prognozy.','uk'=>'🌫️ Якість повітря: погана, за прогнозом.'],
    'polLn' => ['he'=>'🌾 אבקנים: רמה גבוהה של {p}.','en'=>'🌾 Pollen: high level of {p}.','ar'=>'🌾 حبوب اللقاح: مستوى مرتفع من {p}.','ru'=>'🌾 Пыльца: высокий уровень ({p}).','zh'=>'🌾 花粉：{p}花粉浓度高。','ja'=>'🌾 花粉：{p}が多い。','fr'=>'🌾 Pollen : niveau élevé ({p}).','de'=>'🌾 Pollen: hohe Belastung ({p}).','es'=>'🌾 Polen: nivel alto de {p}.','it'=>'🌾 Pollini: livello alto ({p}).','pt'=>'🌾 Pólen: nível alto de {p}.','nl'=>'🌾 Pollen: hoog niveau ({p}).','pl'=>'🌾 Pyłki: wysoki poziom ({p}).','uk'=>'🌾 Пилок: високий рівень ({p}).'],
    'polLnVH' => ['he'=>'🌾 אבקנים: רמה גבוהה מאוד של {p}.','en'=>'🌾 Pollen: very high level of {p}.','ar'=>'🌾 حبوب اللقاح: مستوى مرتفع جدًا من {p}.','ru'=>'🌾 Пыльца: очень высокий уровень ({p}).','zh'=>'🌾 花粉：{p}花粉浓度很高。','ja'=>'🌾 花粉：{p}が非常に多い。','fr'=>'🌾 Pollen : niveau très élevé ({p}).','de'=>'🌾 Pollen: sehr hohe Belastung ({p}).','es'=>'🌾 Polen: nivel muy alto de {p}.','it'=>'🌾 Pollini: livello molto alto ({p}).','pt'=>'🌾 Pólen: nível muito alto de {p}.','nl'=>'🌾 Pollen: zeer hoog niveau ({p}).','pl'=>'🌾 Pyłki: bardzo wysoki poziom ({p}).','uk'=>'🌾 Пилок: дуже високий рівень ({p}).'],
    'uvLnVH' => ['he'=>'🔆 קרינת UV: גבוהה מאוד, עד {v}.','en'=>'🔆 UV index: very high, up to {v}.','ar'=>'🔆 مؤشر UV: مرتفع جدًا، حتى {v}.','ru'=>'🔆 УФ-индекс: очень высокий, до {v}.','zh'=>'🔆 紫外线：很高，最高 {v}。','ja'=>'🔆 UV指数：非常に強い、最大 {v}。','fr'=>'🔆 Indice UV : très élevé, jusqu\'à {v}.','de'=>'🔆 UV-Index: sehr hoch, bis {v}.','es'=>'🔆 Índice UV: muy alto, hasta {v}.','it'=>'🔆 Indice UV: molto alto, fino a {v}.','pt'=>'🔆 Índice UV: muito alto, até {v}.','nl'=>'🔆 UV-index: zeer hoog, tot {v}.','pl'=>'🔆 Indeks UV: bardzo wysoki, do {v}.','uk'=>'🔆 УФ-індекс: дуже високий, до {v}.'],
    'uvLnEx' => ['he'=>'🔆 קרינת UV: קיצונית, עד {v}.','en'=>'🔆 UV index: extreme, up to {v}.','ar'=>'🔆 مؤشر UV: شديد جدًا، حتى {v}.','ru'=>'🔆 УФ-индекс: экстремальный, до {v}.','zh'=>'🔆 紫外线：极强，最高 {v}。','ja'=>'🔆 UV指数：極端に強い、最大 {v}。','fr'=>'🔆 Indice UV : extrême, jusqu\'à {v}.','de'=>'🔆 UV-Index: extrem, bis {v}.','es'=>'🔆 Índice UV: extremo, hasta {v}.','it'=>'🔆 Indice UV: estremo, fino a {v}.','pt'=>'🔆 Índice UV: extremo, até {v}.','nl'=>'🔆 UV-index: extreem, tot {v}.','pl'=>'🔆 Indeks UV: ekstremalny, do {v}.','uk'=>'🔆 УФ-індекс: екстремальний, до {v}.'],
    'snowTitle' => ['he'=>'שלג מחר ב{p}','en'=>'Snow tomorrow in {p}','ar'=>'ثلوج غدًا في {p}','ru'=>'Снег завтра: {p}','zh'=>'{p}明天有雪','ja'=>'{p}は明日、雪','fr'=>'Neige demain à {p}','de'=>'Schnee morgen in {p}','es'=>'Nieve mañana en {p}','it'=>'Neve domani a {p}','pt'=>'Neve amanhã em {p}','nl'=>'Sneeuw morgen in {p}','pl'=>'Śnieg jutro: {p}','uk'=>'Сніг завтра: {p}'],
    'snowTitleToday' => ['he'=>'שלג היום ב{p}','en'=>'Snow today in {p}','ar'=>'ثلوج اليوم في {p}','ru'=>'Снег сегодня: {p}','zh'=>'{p}今天有雪','ja'=>'{p}は今日、雪','fr'=>'Neige aujourd\'hui à {p}','de'=>'Schnee heute in {p}','es'=>'Nieve hoy en {p}','it'=>'Neve oggi a {p}','pt'=>'Neve hoje em {p}','nl'=>'Sneeuw vandaag in {p}','pl'=>'Śnieg dziś: {p}','uk'=>'Сніг сьогодні: {p}'],
    'snowBody' => ['he'=>'צפוי שלג, עד כ-{v}. {k}/{m} מודלים מסכימים.','en'=>'Snow expected, up to about {v}. {k}/{m} models agree.','ar'=>'يُتوقع تساقط الثلوج، حتى نحو {v}. {k}/{m} نماذج متفقة.','ru'=>'Ожидается снег, до {v}. Согласны {k}/{m} моделей.','zh'=>'预计降雪，最多约{v}。{m}个模型中有{k}个一致。','ja'=>'雪の予想、最大約{v}。{k}/{m}のモデルが一致。','fr'=>'Neige attendue, jusqu\'à environ {v}. {k}/{m} modèles d\'accord.','de'=>'Schnee erwartet, bis etwa {v}. {k}/{m} Modelle stimmen überein.','es'=>'Se espera nieve, hasta unos {v}. {k}/{m} modelos coinciden.','it'=>'Neve prevista, fino a circa {v}. {k}/{m} modelli concordano.','pt'=>'Neve prevista, até cerca de {v}. {k}/{m} modelos concordam.','nl'=>'Sneeuw verwacht, tot ongeveer {v}. {k}/{m} modellen zijn het eens.','pl'=>'Spodziewany śnieg, do ok. {v}. Zgodnych {k}/{m} modeli.','uk'=>'Очікується сніг, до {v}. Згодні {k}/{m} моделей.'],
    'iceTitle' => ['he'=>'כבישים חלקים מחר ב{p}','en'=>'Icy roads tomorrow in {p}','ar'=>'طرق جليدية غدًا في {p}','ru'=>'Гололедица завтра: {p}','zh'=>'{p}明天路面结冰','ja'=>'{p}は明日、路面凍結','fr'=>'Routes verglacées demain à {p}','de'=>'Glatte Straßen morgen in {p}','es'=>'Carreteras heladas mañana en {p}','it'=>'Strade ghiacciate domani a {p}','pt'=>'Estradas com gelo amanhã em {p}','nl'=>'Gladde wegen morgen in {p}','pl'=>'Gołoledź jutro: {p}','uk'=>'Ожеледиця завтра: {p}'],
    'iceTitleToday' => ['he'=>'כבישים חלקים היום ב{p}','en'=>'Icy roads today in {p}','ar'=>'طرق جليدية اليوم في {p}','ru'=>'Гололедица сегодня: {p}','zh'=>'{p}今天路面结冰','ja'=>'{p}は今日、路面凍結','fr'=>'Routes verglacées aujourd\'hui à {p}','de'=>'Glatte Straßen heute in {p}','es'=>'Carreteras heladas hoy en {p}','it'=>'Strade ghiacciate oggi a {p}','pt'=>'Estradas com gelo hoje em {p}','nl'=>'Gladde wegen vandaag in {p}','pl'=>'Gołoledź dziś: {p}','uk'=>'Ожеледиця сьогодні: {p}'],
    'iceBody' => ['he'=>'חשש לקרח על הכבישים בין {a} ל-{b}, טמפרטורה עד {t}. {k}/{m} מודלים מסכימים.','en'=>'Risk of ice on roads between {a} and {b}, temperature down to {t}. {k}/{m} models agree.','ar'=>'خطر تشكل الجليد على الطرق بين {a} و{b}، ودرجة الحرارة حتى {t}. {k}/{m} نماذج متفقة.','ru'=>'Риск гололёда на дорогах с {a} до {b}, температура до {t}. Согласны {k}/{m} моделей.','zh'=>'{a}至{b}道路可能结冰，气温低至{t}。{m}个模型中有{k}个一致。','ja'=>'{a}から{b}まで路面凍結のおそれ、気温は{t}まで。{k}/{m}のモデルが一致。','fr'=>'Risque de verglas entre {a} et {b}, température jusqu\'à {t}. {k}/{m} modèles d\'accord.','de'=>'Glättegefahr zwischen {a} und {b}, Temperatur bis {t}. {k}/{m} Modelle stimmen überein.','es'=>'Riesgo de hielo en la carretera entre las {a} y las {b}, temperatura hasta {t}. {k}/{m} modelos coinciden.','it'=>'Rischio di ghiaccio sulle strade tra le {a} e le {b}, temperatura fino a {t}. {k}/{m} modelli concordano.','pt'=>'Risco de gelo nas estradas entre {a} e {b}, temperatura até {t}. {k}/{m} modelos concordam.','nl'=>'Kans op ijzel tussen {a} en {b}, temperatuur tot {t}. {k}/{m} modellen zijn het eens.','pl'=>'Ryzyko oblodzenia dróg od {a} do {b}, temperatura do {t}. Zgodnych {k}/{m} modeli.','uk'=>'Ризик ожеледі на дорогах з {a} до {b}, температура до {t}. Згодні {k}/{m} моделей.'],
    'thunderTitle' => ['he'=>'סופת רעמים מחר ב{p}','en'=>'Thunderstorms tomorrow in {p}','ar'=>'عواصف رعدية غدًا في {p}','ru'=>'Грозы завтра: {p}','zh'=>'{p}明天有雷暴','ja'=>'{p}は明日、雷雨','fr'=>'Orages demain à {p}','de'=>'Gewitter morgen in {p}','es'=>'Tormentas mañana en {p}','it'=>'Temporali domani a {p}','pt'=>'Trovoadas amanhã em {p}','nl'=>'Onweer morgen in {p}','pl'=>'Burze z piorunami jutro: {p}','uk'=>'Грози завтра: {p}'],
    'thunderTitleToday' => ['he'=>'סופת רעמים היום ב{p}','en'=>'Thunderstorms today in {p}','ar'=>'عواصف رعدية اليوم في {p}','ru'=>'Грозы сегодня: {p}','zh'=>'{p}今天有雷暴','ja'=>'{p}は今日、雷雨','fr'=>'Orages aujourd\'hui à {p}','de'=>'Gewitter heute in {p}','es'=>'Tormentas hoy en {p}','it'=>'Temporali oggi a {p}','pt'=>'Trovoadas hoje em {p}','nl'=>'Onweer vandaag in {p}','pl'=>'Burze z piorunami dziś: {p}','uk'=>'Грози сьогодні: {p}'],
    'thunderBody' => ['he'=>'צפויות סופות רעמים. {k}/{m} מודלים מסכימים.','en'=>'Thunderstorms expected. {k}/{m} models agree.','ar'=>'يُتوقع حدوث عواصف رعدية. {k}/{m} نماذج متفقة.','ru'=>'Ожидаются грозы. Согласны {k}/{m} моделей.','zh'=>'预计有雷暴。{m}个模型中有{k}个一致。','ja'=>'雷雨の予想。{k}/{m}のモデルが一致。','fr'=>'Orages attendus. {k}/{m} modèles d\'accord.','de'=>'Gewitter erwartet. {k}/{m} Modelle stimmen überein.','es'=>'Se esperan tormentas. {k}/{m} modelos coinciden.','it'=>'Temporali previsti. {k}/{m} modelli concordano.','pt'=>'Trovoadas previstas. {k}/{m} modelos concordam.','nl'=>'Onweer verwacht. {k}/{m} modellen zijn het eens.','pl'=>'Spodziewane burze z piorunami. Zgodnych {k}/{m} modeli.','uk'=>'Очікуються грози. Згодні {k}/{m} моделей.'],
    'slickTitle' => ['he'=>'כבישים חלקים מחר ב{p}','en'=>'Slippery roads tomorrow in {p}','ar'=>'طرق زلقة غدًا في {p}','ru'=>'Скользкие дороги завтра: {p}','zh'=>'{p}明天路面湿滑','ja'=>'{p}は明日、路面が滑りやすい','fr'=>'Routes glissantes demain à {p}','de'=>'Rutschige Straßen morgen in {p}','es'=>'Carreteras resbaladizas mañana en {p}','it'=>'Strade scivolose domani a {p}','pt'=>'Estradas escorregadias amanhã em {p}','nl'=>'Gladde wegen morgen in {p}','pl'=>'Śliskie drogi jutro: {p}','uk'=>'Слизькі дороги завтра: {p}'],
    'slickTitleToday' => ['he'=>'כבישים חלקים היום ב{p}','en'=>'Slippery roads today in {p}','ar'=>'طرق زلقة اليوم في {p}','ru'=>'Скользкие дороги сегодня: {p}','zh'=>'{p}今天路面湿滑','ja'=>'{p}は今日、路面が滑りやすい','fr'=>'Routes glissantes aujourd\'hui à {p}','de'=>'Rutschige Straßen heute in {p}','es'=>'Carreteras resbaladizas hoy en {p}','it'=>'Strade scivolose oggi a {p}','pt'=>'Estradas escorregadias hoje em {p}','nl'=>'Gladde wegen vandaag in {p}','pl'=>'Śliskie drogi dziś: {p}','uk'=>'Слизькі дороги сьогодні: {p}'],
    'slickBody' => ['he'=>'גשם ראשון אחרי {d} ימים כמעט בלי גשם: הכבישים עלולים להיות חלקים. {k}/{m} מודלים צופים גשם.','en'=>'First rain after {d} almost dry days: roads may be slippery. {k}/{m} models expect rain.','ar'=>'أول مطر بعد {d} أيام شبه جافة: قد تكون الطرق زلقة. {k}/{m} نماذج تتوقع المطر.','ru'=>'Первый дождь после {d} почти сухих дней: дороги могут быть скользкими. Дождь ожидают {k}/{m} моделей.','zh'=>'近{d}天几乎无雨后的第一场雨：路面可能湿滑。{m}个模型中有{k}个预计下雨。','ja'=>'ほぼ雨のない{d}日間の後の最初の雨：路面が滑りやすくなるおそれ。{k}/{m}のモデルが雨を予想。','fr'=>'Première pluie après {d} jours presque secs : les routes peuvent être glissantes. {k}/{m} modèles prévoient de la pluie.','de'=>'Erster Regen nach {d} fast trockenen Tagen: Straßen können rutschig sein. {k}/{m} Modelle erwarten Regen.','es'=>'Primera lluvia tras {d} días casi secos: las carreteras pueden estar resbaladizas. {k}/{m} modelos prevén lluvia.','it'=>'Prima pioggia dopo {d} giorni quasi asciutti: le strade possono essere scivolose. {k}/{m} modelli prevedono pioggia.','pt'=>'Primeira chuva após {d} dias quase secos: as estradas podem ficar escorregadias. {k}/{m} modelos preveem chuva.','nl'=>'Eerste regen na {d} bijna droge dagen: wegen kunnen glad zijn. {k}/{m} modellen verwachten regen.','pl'=>'Pierwszy deszcz po {d} prawie suchych dniach: drogi mogą być śliskie. Deszcz przewiduje {k}/{m} modeli.','uk'=>'Перший дощ після {d} майже сухих днів: дороги можуть бути слизькими. Дощ очікують {k}/{m} моделей.'],
    'hikeLn' => ['he'=>'🥾 טיול: יום יפה, כ-{v}, יבש ורוח נוחה.','en'=>'🥾 Hike: a nice day, about {v}, dry with gentle wind.','ar'=>'🥾 نزهة: يوم جميل، نحو {v}، جاف ورياح معتدلة.','ru'=>'🥾 Прогулка: хороший день, около {v}, сухо и тихо.','zh'=>'🥾 徒步：好天气，约{v}，干燥微风。','ja'=>'🥾 ハイキング：よい日、約{v}、乾燥して穏やかな風。','fr'=>'🥾 Randonnée : belle journée, environ {v}, sec et peu de vent.','de'=>'🥾 Wandern: schöner Tag, etwa {v}, trocken und wenig Wind.','es'=>'🥾 Excursión: buen día, unos {v}, seco y con poco viento.','it'=>'🥾 Escursione: bella giornata, circa {v}, asciutto e poco vento.','pt'=>'🥾 Caminhada: dia bonito, cerca de {v}, seco e com pouco vento.','nl'=>'🥾 Wandelen: mooie dag, ongeveer {v}, droog en weinig wind.','pl'=>'🥾 Wycieczka: ładny dzień, ok. {v}, sucho i słaby wiatr.','uk'=>'🥾 Прогулянка: гарний день, близько {v}, сухо й тихо.'],
    'drvLn' => ['he'=>'🚗 נהיגה: {x}.','en'=>'🚗 Driving: {x}.','ar'=>'🚗 القيادة: {x}.','ru'=>'🚗 Дорога: {x}.','zh'=>'🚗 驾驶：{x}。','ja'=>'🚗 運転：{x}。','fr'=>'🚗 Route : {x}.','de'=>'🚗 Fahren: {x}.','es'=>'🚗 Conducción: {x}.','it'=>'🚗 Guida: {x}.','pt'=>'🚗 Condução: {x}.','nl'=>'🚗 Rijden: {x}.','pl'=>'🚗 Jazda: {x}.','uk'=>'🚗 Дорога: {x}.'],
    'drvFog' => ['he'=>'ערפל אפשרי {a} עד {b}','en'=>'fog possible {a} to {b}','ar'=>'ضباب محتمل من {a} إلى {b}','ru'=>'возможен туман с {a} до {b}','zh'=>'{a}至{b}可能有雾','ja'=>'{a}から{b}まで霧のおそれ','fr'=>'brouillard possible de {a} à {b}','de'=>'Nebel möglich von {a} bis {b}','es'=>'posible niebla de {a} a {b}','it'=>'possibile nebbia dalle {a} alle {b}','pt'=>'possível nevoeiro das {a} às {b}','nl'=>'mogelijk mist van {a} tot {b}','pl'=>'możliwa mgła od {a} do {b}','uk'=>'можливий туман з {a} до {b}'],
    'drvRain' => ['he'=>'גשם חזק {a} עד {b}','en'=>'heavy rain {a} to {b}','ar'=>'مطر غزير من {a} إلى {b}','ru'=>'сильный дождь с {a} до {b}','zh'=>'{a}至{b}有大雨','ja'=>'{a}から{b}まで強い雨','fr'=>'forte pluie de {a} à {b}','de'=>'starker Regen von {a} bis {b}','es'=>'lluvia fuerte de {a} a {b}','it'=>'pioggia forte dalle {a} alle {b}','pt'=>'chuva forte das {a} às {b}','nl'=>'zware regen van {a} tot {b}','pl'=>'silny deszcz od {a} do {b}','uk'=>'сильний дощ з {a} до {b}'],
    'drvGust' => ['he'=>'משבי רוח חזקים {a} עד {b}','en'=>'strong gusts {a} to {b}','ar'=>'هبات رياح قوية من {a} إلى {b}','ru'=>'сильные порывы ветра с {a} до {b}','zh'=>'{a}至{b}有强阵风','ja'=>'{a}から{b}まで強い突風','fr'=>'fortes rafales de {a} à {b}','de'=>'starke Böen von {a} bis {b}','es'=>'rachas fuertes de {a} a {b}','it'=>'raffiche forti dalle {a} alle {b}','pt'=>'rajadas fortes das {a} às {b}','nl'=>'zware windstoten van {a} tot {b}','pl'=>'silne porywy od {a} do {b}','uk'=>'сильні пориви вітру з {a} до {b}'],
    'frostLn' => ['he'=>'❄️ קרה: הלילה צפויה טמפרטורה של {t}, בסביבות {h}.','en'=>'❄️ Frost: {t} expected tonight, around {h}.','ar'=>'❄️ صقيع: يُتوقع {t} الليلة، نحو الساعة {h}.','ru'=>'❄️ Заморозок: ночью ожидается {t}, около {h}.','zh'=>'❄️ 霜冻：今夜预计{t}，约{h}。','ja'=>'❄️ 霜：今夜は{t}の予想、{h}ごろ。','fr'=>'❄️ Gel : {t} attendu cette nuit, vers {h}.','de'=>'❄️ Frost: heute Nacht {t} erwartet, gegen {h}.','es'=>'❄️ Helada: se esperan {t} esta noche, hacia las {h}.','it'=>'❄️ Gelo: previsti {t} stanotte, verso le {h}.','pt'=>'❄️ Geada: {t} previstos esta noite, por volta das {h}.','nl'=>'❄️ Vorst: vannacht {t} verwacht, rond {h}.','pl'=>'❄️ Przymrozek: w nocy {t}, około {h}.','uk'=>'❄️ Заморозок: вночі очікується {t}, близько {h}.'],
    'frostNearLn' => ['he'=>'❄️ קרה אפשרית: הלילה עד {t}, בסביבות {h}.','en'=>'❄️ Frost possible: down to {t} tonight, around {h}.','ar'=>'❄️ صقيع محتمل: حتى {t} الليلة، نحو الساعة {h}.','ru'=>'❄️ Возможен заморозок: ночью до {t}, около {h}.','zh'=>'❄️ 可能霜冻：今夜低至{t}，约{h}。','ja'=>'❄️ 霜のおそれ：今夜は{t}まで、{h}ごろ。','fr'=>'❄️ Gel possible : jusqu\'à {t} cette nuit, vers {h}.','de'=>'❄️ Frost möglich: heute Nacht bis {t}, gegen {h}.','es'=>'❄️ Posible helada: hasta {t} esta noche, hacia las {h}.','it'=>'❄️ Possibile gelo: fino a {t} stanotte, verso le {h}.','pt'=>'❄️ Possível geada: até {t} esta noite, por volta das {h}.','nl'=>'❄️ Kans op vorst: vannacht tot {t}, rond {h}.','pl'=>'❄️ Możliwy przymrozek: w nocy do {t}, około {h}.','uk'=>'❄️ Можливий заморозок: вночі до {t}, близько {h}.'],
    'pressDownLn' => ['he'=>'📉 לחץ אוויר: ירידה חדה של {v} hPa במהלך היום.','en'=>'📉 Air pressure: a sharp fall of {v} hPa during the day.','ar'=>'📉 الضغط الجوي: انخفاض حاد بمقدار {v} hPa خلال اليوم.','ru'=>'📉 Давление: резкое падение на {v} гПа за день.','zh'=>'📉 气压：白天骤降{v} hPa。','ja'=>'📉 気圧：日中に{v} hPaの急な低下。','fr'=>'📉 Pression : forte baisse de {v} hPa dans la journée.','de'=>'📉 Luftdruck: starker Abfall um {v} hPa im Tagesverlauf.','es'=>'📉 Presión: fuerte bajada de {v} hPa durante el día.','it'=>'📉 Pressione: forte calo di {v} hPa durante il giorno.','pt'=>'📉 Pressão: queda acentuada de {v} hPa durante o dia.','nl'=>'📉 Luchtdruk: sterke daling van {v} hPa in de loop van de dag.','pl'=>'📉 Ciśnienie: gwałtowny spadek o {v} hPa w ciągu dnia.','uk'=>'📉 Тиск: різке падіння на {v} гПа за день.'],
    'pressUpLn' => ['he'=>'📈 לחץ אוויר: עלייה חדה של {v} hPa במהלך היום.','en'=>'📈 Air pressure: a sharp rise of {v} hPa during the day.','ar'=>'📈 الضغط الجوي: ارتفاع حاد بمقدار {v} hPa خلال اليوم.','ru'=>'📈 Давление: резкий рост на {v} гПа за день.','zh'=>'📈 气压：白天骤升{v} hPa。','ja'=>'📈 気圧：日中に{v} hPaの急な上昇。','fr'=>'📈 Pression : forte hausse de {v} hPa dans la journée.','de'=>'📈 Luftdruck: starker Anstieg um {v} hPa im Tagesverlauf.','es'=>'📈 Presión: fuerte subida de {v} hPa durante el día.','it'=>'📈 Pressione: forte aumento di {v} hPa durante il giorno.','pt'=>'📈 Pressão: subida acentuada de {v} hPa durante o dia.','nl'=>'📈 Luchtdruk: sterke stijging van {v} hPa in de loop van de dag.','pl'=>'📈 Ciśnienie: gwałtowny wzrost o {v} hPa w ciągu dnia.','uk'=>'📈 Тиск: різке зростання на {v} гПа за день.'],
    'pol_olive' => ['he'=>'זית','en'=>'Olive','ar'=>'الزيتون','ru'=>'Олива','zh'=>'橄榄','ja'=>'オリーブ','fr'=>'Olivier','de'=>'Olive','es'=>'Olivo','it'=>'Olivo','pt'=>'Oliveira','nl'=>'Olijf','pl'=>'Oliwka','uk'=>'Оливка'],
    'pol_grass' => ['he'=>'עשבים','en'=>'Grass','ar'=>'الأعشاب','ru'=>'Злаки','zh'=>'禾草','ja'=>'イネ科','fr'=>'Graminées','de'=>'Gräser','es'=>'Gramíneas','it'=>'Graminacee','pt'=>'Gramíneas','nl'=>'Grassen','pl'=>'Trawy','uk'=>'Злаки'],
    'pol_birch' => ['he'=>'ליבנה','en'=>'Birch','ar'=>'البتولا','ru'=>'Берёза','zh'=>'桦树','ja'=>'シラカバ','fr'=>'Bouleau','de'=>'Birke','es'=>'Abedul','it'=>'Betulla','pt'=>'Bétula','nl'=>'Berk','pl'=>'Brzoza','uk'=>'Береза'],
    'pol_alder' => ['he'=>'אלמון','en'=>'Alder','ar'=>'جار الماء','ru'=>'Ольха','zh'=>'桤木','ja'=>'ハンノキ','fr'=>'Aulne','de'=>'Erle','es'=>'Aliso','it'=>'Ontano','pt'=>'Amieiro','nl'=>'Els','pl'=>'Olcha','uk'=>'Вільха'],
    'pol_mugwort' => ['he'=>'לענה','en'=>'Mugwort','ar'=>'الشيح','ru'=>'Полынь','zh'=>'艾草','ja'=>'ヨモギ','fr'=>'Armoise','de'=>'Beifuß','es'=>'Artemisa','it'=>'Artemisia','pt'=>'Artemísia','nl'=>'Bijvoet','pl'=>'Bylica','uk'=>'Полин'],
    'pol_ragweed' => ['he'=>'אמברוסיה','en'=>'Ragweed','ar'=>'الرجيد','ru'=>'Амброзия','zh'=>'豚草','ja'=>'ブタクサ','fr'=>'Ambroisie','de'=>'Ambrosia','es'=>'Ambrosía','it'=>'Ambrosia','pt'=>'Ambrósia','nl'=>'Ambrosia','pl'=>'Ambrozja','uk'=>'Амброзія'],
  ];
}
function mm_t(string $key, string $lang, array $p): string {
  $T = mm_texts(); $s = $T[$key][$lang] ?? $T[$key]['en'];
  foreach ($p as $k => $v) $s = str_replace('{' . $k . '}', (string)$v, $s);
  return $s;
}
function mm_fmt_temp(float $c, bool $imp): string {
  $v = (int)round($imp ? $c * 9 / 5 + 32 : $c); $s = $v . ($imp ? '°F' : '°C');
  return $v < 0 ? "\u{2066}$s\u{2069}" : $s; // keeps the minus on the left of the number inside Hebrew and Arabic lines
}
function mm_fmt_wind(float $kmh, bool $imp, string $lang = 'en'): string {
  if ($imp) return round($kmh / 1.609344) . ' mph';
  $u = ['he' => 'קמ"ש', 'ru' => 'км/ч', 'uk' => 'км/год', 'ar' => 'كم/س'][$lang] ?? 'km/h';
  return round($kmh) . ' ' . $u;
}
function mm_fmt_rain(float $mm, bool $imp, string $lang = 'en'): string {
  if ($imp) return number_format($mm / 25.4, 1) . ' in';
  $u = ['he' => 'מ"מ', 'ru' => 'мм', 'uk' => 'мм', 'ar' => 'مم'][$lang] ?? 'mm';
  return round($mm) . ' ' . $u;
}
/** One notification for the evening: title of the most important event, the body lists all of them. */
/** $when: 'tomorrow' (evening summary) or 'today' (morning summary). $extra: summary lines of the chosen topics (already in the right language). */
function mm_message(array $events, array $s, string $when = 'tomorrow', array $extra = []): array {
  $lang = in_array($s['lang'] ?? '', MM_LANGS, true) ? $s['lang'] : 'en';
  $imp = (bool)($s['imperial'] ?? 0); $place = (string)($s['name'] ?? '');
  $types = array_column($events, 'type');
  $sfx = $when === 'today' ? 'Today' : '';
  if (!$events) return [mm_t(($when === 'today' ? 'sumToday' : 'sumTomorrow'), $lang, ['p' => $place]), implode(' ', $extra), 'sum'];
  $title = (in_array($types[0], ['wind', 'rain'], true) && in_array('wind', $types, true) && in_array('rain', $types, true) ? 'stormTitle' : $types[0] . 'Title') . $sfx;
  $parts = [];
  foreach ($events as $e) {
    if ($e['type'] === 'snow') $parts[] = mm_t('snowBody', $lang, ['v' => mm_fmt_snow($e['value'], $imp, $lang), 'k' => $e['k'], 'm' => $e['n']]);
    elseif ($e['type'] === 'ice') $parts[] = mm_t('iceBody', $lang, ['a' => mm_fmt_hour($e['a'], $imp), 'b' => mm_fmt_hour($e['b'], $imp), 't' => mm_fmt_temp($e['value'], $imp), 'k' => $e['k'], 'm' => $e['n']]);
    elseif ($e['type'] === 'thunder') $parts[] = mm_t('thunderBody', $lang, ['k' => $e['k'], 'm' => $e['n']]);
    elseif ($e['type'] === 'slick') $parts[] = mm_t('slickBody', $lang, ['d' => $e['days'], 'k' => $e['k'], 'm' => $e['n']]);
    elseif ($e['type'] === 'wind') $parts[] = mm_t('windBody', $lang, ['v' => mm_fmt_wind($e['value'], $imp, $lang), 'k' => $e['k'], 'm' => $e['n']]);
    elseif ($e['type'] === 'rain') $parts[] = mm_t('rainBody', $lang, ['v' => mm_fmt_rain($e['value'], $imp, $lang), 'k' => $e['k'], 'm' => $e['n']]);
    else $parts[] = mm_t($e['type'] . 'Body', $lang, ['t' => mm_fmt_temp($e['value'], $imp), 'n' => mm_fmt_temp($e['normal'], $imp), 'k' => $e['k'], 'm' => $e['n']]);
  }
  return [mm_t($title, $lang, ['p' => $place]), implode(' ', array_merge($parts, $extra)), implode('-', $types)];
}

/** One notification for the new IMS warnings of a subscriber: title by the highest level, body = IMS text (Hebrew or English). */
function mm_ims_message(array $ws, array $s): array {
  $lang = in_array($s['lang'] ?? '', MM_LANGS, true) ? $s['lang'] : 'en';
  $rank = max(array_column($ws, 'rank'));
  $parts = [];
  foreach ($ws as $w) $parts[] = preg_replace('/\s+/u', ' ', $lang === 'he' ? ($w['he'] ?: $w['en']) : ($w['en'] ?: $w['he']));
  return [mm_t($rank >= 3 ? 'imsRed' : 'imsOrange', $lang, []), trim(implode(' | ', $parts))];
}

function mm_vapid(): array {
  $c = mm_cfg();
  return ['private_pem' => (string)($c['vapid_private_pem'] ?? ''), 'public_b64u' => (string)($c['vapid_public'] ?? ''),
          'subject' => (string)($c['vapid_subject'] ?? 'mailto:admin@example.com')];
}
function mm_app_url(): string { return 'https://odinelad.github.io/multimodel/'; }

/**
 * How long the push service may keep a message that cannot be delivered at once (phone off, no network).
 * News about right now or a summary must not arrive in the middle of the night: at most $max seconds, and not past the start of the
 * subscriber's quiet hours. (A message sent inside quiet hours, which only a summary can be, keeps $max.)
 */
function mm_ttl(array $s, int $max, DateTime $now): int {
  if (mm_quiet($s, $now)) return $max;
  $q = mm_rules()['quiet'] ?? ['from' => 22, 'to' => 7];
  $f = (int)($s['qf'] ?? $q['from']); if ($f === (int)($s['qt'] ?? $q['to'])) return $max; // no quiet hours
  $sec = (int)$now->format('G') * 3600 + (int)$now->format('i') * 60 + (int)$now->format('s');
  return max(60, min($max, ($f * 3600 - $sec + 86400) % 86400 ?: 86400));
}

/**
 * Send to one subscriber; drops subscriptions the push service reports as gone.
 * $ttl, $urgent: see mm_ttl. Safety alerts may arrive late, and then the phone shows them without a sound during quiet hours (sw.js, q).
 */
function mm_push(array $s, string $title, string $body, string $tag, int $ttl = 43200, bool $urgent = false): int {
  $rq = mm_rules()['quiet'] ?? ['from' => 22, 'to' => 7];
  $q = $tag === 'mm-test' ? null : [(int)($s['qf'] ?? $rq['from']), (int)($s['qt'] ?? $rq['to'])]; // the test must be heard at any hour
  $payload = json_encode(['title' => $title, 'body' => $body, 'tag' => $tag, 'url' => mm_app_url(), 'q' => $q], JSON_UNESCAPED_UNICODE);
  // Web Push allows about 4 KB of encrypted payload: stay well below it. Shorten the body if needed, otherwise do not send.
  if (strlen($payload) >= 3000) {
    $over = strlen($payload) - 2900;
    $body = mb_strcut($body, 0, max(0, strlen($body) - $over - 3), 'UTF-8') . '...';
    $payload = json_encode(['title' => $title, 'body' => $body, 'tag' => $tag, 'url' => mm_app_url(), 'q' => $q], JSON_UNESCAPED_UNICODE);
  }
  if (!is_string($payload) || strlen($payload) >= 3000) { mm_log('push payload too large, not sent'); return 413; }
  if (getenv('MM_TEST_PUSH') && PHP_SAPI === 'cli') { echo "TEST PUSH to {$s['endpoint']}: $title | $body\nTEST TTL $tag $ttl " . ($urgent ? 'high' : 'normal') . "\n"; return 201; } // tests only
  try { $code = webpush_send($s, $payload, mm_vapid(), $ttl, $urgent ? 'high' : 'normal'); }
  catch (Throwable $e) { mm_log('push error: ' . $e->getMessage()); $code = 0; }
  $db = mm_db();
  if ($code === 404 || $code === 410) {
    $del = $db->prepare('DELETE FROM subs WHERE endpoint=?'); $del->execute([$s['endpoint']]);
    if ($del->rowCount() > 0) mm_log_removed("push service says gone ($code)", (int)($s['created'] ?? 0));
  }
  elseif ($code < 200 || $code >= 300) {
    $db->prepare('UPDATE subs SET fails=fails+1 WHERE endpoint=?')->execute([$s['endpoint']]);
    mm_log("push failed HTTP $code");
  }
  return $code;
}

// ===== Stage 1 (15.12.2026): rain right now (start, heavy, stop), "take the laundry in", and the laundry summary line =====
// Israel: the latest 10-minute rain reading of the nearest IMS station (the same station data and the same 10-minute cache
// as api.php, so every station is still read at most once per 10 minutes, as undertaken with IMS). Credit and the IMS
// disclaimer are part of every notification built on a reading. If no station reading is available, the forecast for the
// current hour is the backup (IMS terms of use, section 10: monitoring plus a backup for a continuous service).
// Elsewhere: the forecast for the current hour, by majority of models (the text then says "forecast", never "measured").

/** Hourly precipitation of all models for a 0.1 degree cell: yesterday to 3 days ahead. Cached 25 minutes per cell. */
function mm_hourly(float $lat, float $lon): ?array {
  $key = sprintf('hourly2_%.1f_%.1f', $lat, $lon); // 2: with uv_index (stage 3)
  $f = mm_data_dir() . '/' . sha1($key) . '.json';
  if (is_file($f) && time() - filemtime($f) < 25 * 60) { $j = json_decode((string)file_get_contents($f), true); if ($j) return $j; }
  $j = mm_http_json('https://api.open-meteo.com/v1/forecast?latitude=' . $lat . '&longitude=' . $lon .
    '&hourly=precipitation,uv_index&models=' . MM_MODELS . '&timezone=auto&past_days=1&forecast_days=3', 20, [8, 25]);
  if (!$j || empty($j['hourly']['time'])) { // the source is down: the forecast of the last 3 hours still covers this hour, and is better than nothing
    $age = is_file($f) ? time() - filemtime($f) : PHP_INT_MAX;
    $old = $age < 3 * 3600 ? json_decode((string)file_get_contents($f), true) : null;
    if (!is_array($old) || empty($old['time'])) return null;
    mm_log(sprintf('hourly %.1f,%.1f: forecast from %d minutes ago used', $lat, $lon, intdiv($age, 60)));
    return $old;
  }
  $out = ['off' => (int)($j['utc_offset_seconds'] ?? 0), 'time' => $j['hourly']['time'], 'p' => []];
  foreach (explode(',', MM_MODELS) as $m) if (isset($j['hourly']["precipitation_$m"])) $out['p'][$m] = $j['hourly']["precipitation_$m"];
  $out['uv'] = []; foreach (explode(',', MM_MODELS) as $m) if (isset($j['hourly']["uv_index_$m"])) $out['uv'][$m] = $j['hourly']["uv_index_$m"];
  @file_put_contents($f, json_encode($out), LOCK_EX);
  return $out;
}
/** Index of the current local hour in mm_hourly()['time'], or -1. */
function mm_hour_index(array $h, ?int $now = null): int {
  $t = gmdate('Y-m-d\TH', ($now ?? time()) + $h['off']);
  foreach ($h['time'] as $i => $x) if (substr($x, 0, 13) === $t) return $i;
  return -1;
}
/** Models at one hour: n with a value, k at or above $thr mm, median of those k. */
function mm_hour_stat(array $h, int $i, float $thr): array {
  $v = []; foreach ($h['p'] as $a) if (isset($a[$i]) && is_numeric($a[$i])) $v[] = (float)$a[$i];
  $hit = array_values(array_filter($v, fn($x) => $x >= $thr));
  return ['n' => count($v), 'k' => count($hit), 'maj' => count($v) >= 2 && count($hit) >= mm_need(count($v)), 'med' => $hit ? mm_median($hit) : 0.0];
}

/** Station cache shared with api.php (same folder, key and format). */
function mm_obs_cache_dir(): string { return dirname(__DIR__, 2) . '/multimodel-cache'; }
function mm_obs_cache_get(string $key, int $ttl): ?array {
  $f = mm_obs_cache_dir() . '/' . sha1($key) . '.json';
  if (is_file($f) && time() - filemtime($f) < $ttl) { $d = json_decode((string)file_get_contents($f), true); return is_array($d) ? $d : null; }
  return null;
}
function mm_obs_cache_put(string $key, $data): void {
  $d = mm_obs_cache_dir(); if (!is_dir($d)) @mkdir($d, 0700, true);
  @file_put_contents($d . '/' . sha1($key) . '.json', json_encode(['v' => $data], JSON_UNESCAPED_UNICODE), LOCK_EX);
}
function mm_ims_get(string $path): ?array {
  $t = getenv('MM_TEST_IMS_DIR'); // tests only (CLI)
  if ($t && PHP_SAPI === 'cli') { $j = json_decode((string)@file_get_contents($t . '/' . str_replace('/', '_', $path) . '.json'), true); return is_array($j) ? $j : null; }
  $tok = trim((string)(mm_cfg()['ims_token'] ?? '')); if ($tok === '') return null;
  $ch = curl_init('https://api.ims.gov.il/v1/envista/' . $path);
  curl_setopt_array($ch, [CURLOPT_RETURNTRANSFER => true, CURLOPT_TIMEOUT => 15, CURLOPT_CONNECTTIMEOUT => 5, CURLOPT_IPRESOLVE => CURL_IPRESOLVE_V4,
    CURLOPT_HTTPHEADER => ['Authorization: ApiToken ' . $tok], CURLOPT_USERAGENT => 'MultiModel/1.0 (free personal weather app)']);
  $b = curl_exec($ch); $code = (int)curl_getinfo($ch, CURLINFO_HTTP_CODE); curl_close($ch);
  if ($code !== 200) { mm_log("ims $path: HTTP $code"); return null; }
  $j = json_decode((string)$b, true); return is_array($j) ? $j : null;
}
/** IMS station list: api.php's daily copy when it exists, else read once and stored in the same place (1 hour, so api.php adds elevations soon). */
function mm_ims_station_list(): array {
  $c = mm_obs_cache_get('ims_stations_v2', 86400);
  if ($c !== null && is_array($c['v'] ?? null) && $c['v']) return $c['v'];
  $raw = mm_ims_get('stations'); $list = [];
  foreach ((array)$raw as $s) {
    if (!is_array($s) || (isset($s['active']) && !$s['active'])) continue;
    $la = $s['location']['latitude'] ?? null; $lo = $s['location']['longitude'] ?? null;
    if (is_numeric($la) && is_numeric($lo)) $list[] = ['id' => (int)$s['stationId'], 'name' => (string)$s['name'], 'lat' => (float)$la, 'lon' => (float)$lo, 'coast_km' => null, 'elev' => null];
  }
  if ($list) { mm_obs_cache_put('ims_stations_v2', $list); @touch(mm_obs_cache_dir() . '/' . sha1('ims_stations_v2') . '.json', time() - 86400 + 3600); }
  return $list;
}
/** Latest 10-minute rain at the nearest IMS station with a fresh valid reading, within rules rain_rt.station_km. Null when none. */
function mm_ims_rain(float $lat, float $lon): ?array {
  $R = mm_rules()['rain_rt'] ?? [];
  $st = mm_ims_station_list();
  foreach ($st as &$s) $s['d'] = mm_km($lat, $lon, (float)$s['lat'], (float)$s['lon']); unset($s);
  usort($st, fn($a, $b) => $a['d'] <=> $b['d']);
  foreach (array_slice($st, 0, 3) as $s) {
    if ($s['d'] > (float)($R['station_km'] ?? 10)) break;
    $ck = 'ims_' . $s['id']; $c = mm_obs_cache_get($ck, 600);
    if ($c === null) { $d = mm_ims_get("stations/{$s['id']}/data/latest"); mm_obs_cache_put($ck, $d); } else $d = $c['v'];
    $row = $d['data'][0] ?? null; if (!is_array($row)) continue;
    $mm = null;
    foreach ((array)($row['channels'] ?? []) as $ch)
      if (strcasecmp((string)($ch['name'] ?? ''), 'Rain') === 0 && (!isset($ch['valid']) || $ch['valid']) && is_numeric($ch['value'] ?? null)) { $mm = (float)$ch['value']; break; }
    // IMS times are Israel local time without an offset
    try { $ts = (new DateTime((string)($row['datetime'] ?? ''), new DateTimeZone('Asia/Jerusalem')))->getTimestamp(); } catch (Throwable $e) { $ts = 0; }
    if ($mm === null || !$ts || time() - $ts > 60 * (int)($R['station_max_age_min'] ?? 60)) continue;
    return ['src' => 'ims', 'station' => ucwords(strtolower($s['name'])), 'km' => round($s['d'], 1), 'mm10' => $mm, 'ts' => $ts];
  }
  return null;
}

/** Rain state of one cell, updated once per run. Returns the events of this run: start, heavy, stop (each with the episode id). */
function mm_rain_step(string $cell, ?array $obs, ?array $h, int $now, bool $persist = true): array {
  $R = mm_rules()['rain_rt'] ?? []; $db = mm_db();
  $db->exec('CREATE TABLE IF NOT EXISTS rain_cells (cell TEXT PRIMARY KEY, raining INTEGER, since INTEGER, dry_runs INTEGER, heavy INTEGER, src TEXT, upd INTEGER, obs_ts INTEGER DEFAULT 0)');
  if (!in_array('obs_ts', array_column($db->query('PRAGMA table_info(rain_cells)')->fetchAll(PDO::FETCH_ASSOC), 'name'), true)) $db->exec('ALTER TABLE rain_cells ADD COLUMN obs_ts INTEGER DEFAULT 0');
  $q = $db->prepare('SELECT * FROM rain_cells WHERE cell=?'); $q->execute([$cell]);
  $row = $q->fetch(PDO::FETCH_ASSOC); $first = !$row; // first look at this cell: record the state, announce nothing (the rain may have started long ago)
  $st = $row ?: ['raining' => 0, 'since' => 0, 'dry_runs' => 0, 'heavy' => 0, 'src' => '', 'obs_ts' => 0];
  $same = $obs && (int)($obs['ts'] ?? 0) <= (int)$st['obs_ts']; // the station has sent nothing new since the last run: one dry reading must not count twice
  $obsTs = max((int)$st['obs_ts'], (int)($obs['ts'] ?? 0));
  $i = $h ? mm_hour_index($h, $now) : -1;
  $cur = $i >= 0 ? mm_hour_stat($h, $i, (float)(mm_rules()['rain_mm_h'] ?? 0.2)) : null;
  $next = $i >= 0 && isset($h['time'][$i + 1]) ? mm_hour_stat($h, $i + 1, (float)(mm_rules()['rain_mm_h'] ?? 0.2)) : null;
  if ($obs) { $wet = $obs['mm10'] >= (float)($R['ims_wet_mm10'] ?? 0.1); $heavy = $obs['mm10'] >= (float)($R['ims_heavy_mm10'] ?? 2.0); $src = 'ims'; }
  elseif ($cur) { $wet = $cur['maj']; $heavy = $wet && mm_hour_stat($h, $i, (float)($R['fc_heavy_mm_h'] ?? 4.0))['maj']; $src = 'fc'; }
  else return ['state' => null, 'events' => []]; // nothing to judge by: keep the state as it is
  $ev = [];
  if ($wet) {
    if (!(int)$st['raining']) { $st = ['raining' => 1, 'since' => $now, 'dry_runs' => 0, 'heavy' => 0, 'src' => $src]; $ev[] = 'start'; }
    else $st['dry_runs'] = 0;
    if ($heavy && !(int)$st['heavy']) { $st['heavy'] = 1; $ev[] = 'heavy'; }
  } elseif ((int)$st['raining']) {
    if (!$same) $st['dry_runs'] = (int)$st['dry_runs'] + 1;
    $need = $src === 'ims' ? (int)($R['ims_stop_dry_runs'] ?? 2) : 1;
    if ($st['dry_runs'] >= $need && !($next && $next['maj'])) { $ev[] = 'stop'; $ep = (int)$st['since']; $st = ['raining' => 0, 'since' => $ep, 'dry_runs' => 0, 'heavy' => 0, 'src' => $src]; }
  }
  if ($first) $ev = [];
  if ($persist) $db->prepare('INSERT OR REPLACE INTO rain_cells (cell, raining, since, dry_runs, heavy, src, upd, obs_ts) VALUES (?,?,?,?,?,?,?,?)')
    ->execute([$cell, (int)$st['raining'], (int)$st['since'], (int)$st['dry_runs'], (int)$st['heavy'], $src, $now, $obsTs]);
  return ['state' => $st, 'events' => $ev, 'src' => $src, 'cur' => $cur, 'i' => $i];
}

/** "Take the laundry in": dry now, daytime, and most models expect rain within the next hours. Returns the local hour of the rain, or null. */
function mm_laundry_in(array $h, int $i, bool $wetNow): ?array {
  $R = mm_rules()['rain_rt'] ?? []; if ($i < 0 || $wetNow) return null;
  $hr = (int)substr($h['time'][$i], 11, 2);
  if ($hr < (int)($R['laundry_in_from_h'] ?? 8) || $hr >= (int)($R['laundry_in_to_h'] ?? 18)) return null;
  for ($j = $i + 1; $j <= $i + (int)($R['laundry_in_ahead_h'] ?? 2) && isset($h['time'][$j]); $j++) {
    $s = mm_hour_stat($h, $j, (float)(mm_rules()['rain_mm_h'] ?? 0.2));
    if ($s['maj']) return ['t' => substr($h['time'][$j], 11, 5), 'date' => substr($h['time'][$j], 0, 10), 'k' => $s['k'], 'n' => $s['n']];
  }
  return null;
}

/** One rain notification for a subscriber. $kind: start, heavy, stop, laundry_in. */
function mm_rain_message(string $kind, array $s, array $info): array {
  $lang = in_array($s['lang'] ?? '', MM_LANGS, true) ? $s['lang'] : 'en'; $place = (string)($s['name'] ?? ''); $imp = (bool)($s['imperial'] ?? 0);
  $ims = ($info['src'] ?? '') === 'ims';
  if ($kind === 'laundry_in') return [mm_t('lInTitle', $lang, ['p' => $place]), mm_t('lInBody', $lang, ['t' => mm_fmt_hour($info['t'], $imp), 'k' => $info['k'], 'm' => $info['n']])];
  $title = mm_t($kind === 'stop' ? 'rStopTitle' : ($kind === 'heavy' || !empty($info['heavy']) ? 'rHeavyTitle' : 'rStartTitle'), $lang, ['p' => $place]);
  if ($ims) { // readings arrive late (rules rain_rt.station_max_age_min), so the text gives the time of the reading, in Israel time
    $at = (new DateTime('@' . (int)$info['ts']))->setTimezone(new DateTimeZone('Asia/Jerusalem'))->format($imp ? 'g:i A' : 'H:i');
    $b = $kind === 'stop' ? mm_t('rStopIms', $lang, ['s' => $info['station'], 't' => $at])
      : mm_t('rNowIms', $lang, ['s' => $info['station'], 't' => $at, 'v' => ($imp ? number_format($info['mm10'] / 25.4, 2) . ' in' : $info['mm10'] . ' ' . (['he' => 'מ"מ', 'ru' => 'мм', 'uk' => 'мм', 'ar' => 'مم'][$lang] ?? 'mm'))]);
    $b .= ' ' . mm_t('imsShort', $lang, []);
  } else {
    $b = $kind === 'stop' ? mm_t('rStopFc', $lang, []) : mm_t('rNowFc', $lang, ['k' => $info['cur']['k'] ?? 0, 'm' => $info['cur']['n'] ?? 0]);
  }
  return [$title, $b];
}

/** Laundry line for the evening (tomorrow) or morning (today) summary: only when there is something to say. */
function mm_topic_laundry(array $s, string $when, array $ctx): ?string {
  $h = $ctx['hourly'] ?? null; if (!$h) return null;
  $L = mm_rules()['laundry'] ?? ['from_h' => 8, 'to_h' => 17];
  $date = $ctx['date'] ?? null; if (!$date) return null;
  $prev = date('Y-m-d', strtotime($date . ' -1 day'));
  $maj = 0; $minr = 0; $prevMaj = 0; $thr = (float)(mm_rules()['rain_mm_h'] ?? 0.2);
  foreach ($h['time'] as $i => $t) {
    $d = substr($t, 0, 10); $hr = (int)substr($t, 11, 2);
    if ($hr < (int)$L['from_h'] || $hr >= (int)$L['to_h']) continue;
    if ($d === $date) { $x = mm_hour_stat($h, $i, $thr); if ($x['maj']) $maj++; elseif ($x['k'] >= 1) $minr++; }
    elseif ($d === $prev) { if (mm_hour_stat($h, $i, $thr)['maj']) $prevMaj++; }
  }
  $lang = in_array($s['lang'] ?? '', MM_LANGS, true) ? $s['lang'] : 'en';
  if ($maj) return mm_t('lnNo', $lang, []);
  if ($minr) return mm_t('lnMaybe', $lang, []);
  if ($prevMaj) return mm_t('lnDry', $lang, []);
  return null;
}

// ===== Stage 3 (15.12.2026): air. Summary lines for dust and air quality, pollen, and UV =====
// Same thresholds as the app's air card (rules.json "air"). Worded as weather, with no health advice (Play: no health content).

/** CAMS air quality and pollen for a 0.1 degree cell, local time, 3 days. Cached 3 hours. Only fetched for subscribers with an air topic. */
function mm_air(float $lat, float $lon): ?array {
  $key = sprintf('air1_%.1f_%.1f', $lat, $lon);
  $f = mm_data_dir() . '/' . sha1($key) . '.json';
  if (is_file($f) && time() - filemtime($f) < 3 * 3600) { $j = json_decode((string)file_get_contents($f), true); if ($j) return $j; }
  $pol = array_keys(mm_rules()['air']['pollen'] ?? []);
  $j = mm_http_json('https://air-quality-api.open-meteo.com/v1/air-quality?latitude=' . $lat . '&longitude=' . $lon .
    '&hourly=european_aqi,us_aqi,dust' . implode('', array_map(fn($p) => ",{$p}_pollen", $pol)) . '&timezone=auto&forecast_days=3');
  if (!$j || empty($j['hourly']['time'])) return null;
  @file_put_contents($f, json_encode($j['hourly']), LOCK_EX);
  return $j['hourly'];
}
/** Largest value of one air series on a local date, or null. */
function mm_air_max(array $a, string $k, string $date): ?float {
  $m = null;
  foreach ($a['time'] ?? [] as $i => $t) if (substr($t, 0, 10) === $date && isset($a[$k][$i]) && is_numeric($a[$k][$i])) $m = max($m ?? -INF, (float)$a[$k][$i]);
  return $m;
}
function mm_lang(array $s): string { return in_array($s['lang'] ?? '', MM_LANGS, true) ? $s['lang'] : 'en'; }

/** Dust (haze) or poor air quality on the day. Dust first: when both, one line. */
function mm_topic_dust(array $s, string $when, array $ctx): ?string {
  $a = $ctx['air'] ?? null; $date = $ctx['date'] ?? null; if (!$a || !$date) return null;
  $R = mm_rules()['air']; $lang = mm_lang($s);
  $dust = mm_air_max($a, 'dust', $date);
  if ($dust !== null && $dust >= (float)$R['dust_high']) return mm_t('dustLn', $lang, ['v' => (string)round($dust)]);
  $eu = mm_air_max($a, 'european_aqi', $date); $us = mm_air_max($a, 'us_aqi', $date);
  if (($eu !== null && $eu > (float)$R['aqi_eu_poor']) || ($eu === null && $us !== null && $us > (float)$R['aqi_us_poor'])) return mm_t('aqLn', $lang, []);
  return null;
}
/** Pollen at or above the alert level (2 = high) on the day. CAMS covers Europe and Israel, in season only. */
function mm_topic_pollen(array $s, string $when, array $ctx): ?string {
  $a = $ctx['air'] ?? null; $date = $ctx['date'] ?? null; if (!$a || !$date) return null;
  $R = mm_rules()['air']; $lang = mm_lang($s); $hit = []; $top = 0;
  foreach ($R['pollen'] as $p => $th) {
    $v = mm_air_max($a, $p . '_pollen', $date); if ($v === null) continue;
    $l = count(array_filter($th, fn($x) => $v >= $x));
    if ($l >= (int)$R['pollen_alert_level']) { $hit[] = mm_t('pol_' . $p, $lang, []); $top = max($top, $l); }
  }
  if (!$hit) return null;
  return mm_t($top >= 3 ? 'polLnVH' : 'polLn', $lang, ['p' => implode(', ', array_unique($hit))]);
}
/** UV peak of the day (median of the models that have UV each hour, then the day's largest). Line only from uv_high (8, very high). */
function mm_topic_uv(array $s, string $when, array $ctx): ?string {
  $h = $ctx['hourly'] ?? null; $date = $ctx['date'] ?? null; if (!$h || !$date || empty($h['uv'])) return null;
  $R = mm_rules()['air']; $pk = null;
  foreach ($h['time'] as $i => $t) {
    if (substr($t, 0, 10) !== $date) continue;
    $v = []; foreach ($h['uv'] as $arr) if (isset($arr[$i]) && is_numeric($arr[$i])) $v[] = (float)$arr[$i];
    if ($v) $pk = max($pk ?? -INF, mm_median($v)); // in practice only GFS has uv_index (checked 15.12.2026), same source as the app's UV tile
  }
  if ($pk === null || $pk < (float)$R['uv_high']) return null;
  return mm_t($pk >= (float)$R['uv_extreme'] ? 'uvLnEx' : 'uvLnVH', mm_lang($s), ['v' => (string)round($pk)]);
}
/** What the summary of one subscriber needs, fetched once per cell: the hourly forecast and the air data, only for the topics chosen. */
function mm_summary_ctx(array $fc, array $s, float $gl, float $go): array {
  $tp = mm_sub_topics($s);
  return ['fc' => $fc, 'date' => $fc['date'],
    'hourly' => array_intersect(['laundry', 'uv'], $tp) ? mm_hourly($gl, $go) : null,
    'air' => array_intersect(['dust', 'pollen'], $tp) ? mm_air($gl, $go) : null,
    'out' => array_intersect(['hike', 'driving', 'frost', 'pressure'], $tp) ? mm_out($gl, $go) : null];
}

// ===== Stage 5 (15.12.2026): outdoors. Summary lines for a hike, driving, frost and air pressure =====
// Same thresholds as the app's cards (rules.json hike, drive, frost, pressure). Snow, ice, thunder and slick roads are safety alerts (above).
const MM_OUT_VARS = ['temperature_2m', 'dew_point_2m', 'precipitation', 'wind_speed_10m', 'wind_gusts_10m', 'pressure_msl', 'weather_code'];
/** Hourly outdoor variables of all models for a 0.1 degree cell, today and 2 days ahead. Cached 3 hours. Only for subscribers with an outdoor topic. */
function mm_out(float $lat, float $lon): ?array {
  $key = sprintf('out1_%.1f_%.1f', $lat, $lon);
  $f = mm_data_dir() . '/' . sha1($key) . '.json';
  if (is_file($f) && time() - filemtime($f) < 3 * 3600) { $j = json_decode((string)file_get_contents($f), true); if ($j) return $j; }
  $j = mm_http_json('https://api.open-meteo.com/v1/forecast?latitude=' . $lat . '&longitude=' . $lon .
    '&hourly=' . implode(',', MM_OUT_VARS) . '&models=' . MM_MODELS . '&timezone=auto&forecast_days=3');
  if (!$j || empty($j['hourly']['time'])) return null;
  $out = ['time' => $j['hourly']['time'], 'v' => []];
  foreach (MM_OUT_VARS as $v) foreach (explode(',', MM_MODELS) as $m) if (isset($j['hourly']["{$v}_$m"])) $out['v'][$v][$m] = $j['hourly']["{$v}_$m"];
  @file_put_contents($f, json_encode($out), LOCK_EX);
  return $out;
}
/** Values of one variable at hour $i, one per model that has it. */
function mm_ov(array $o, string $v, int $i): array {
  $r = []; foreach ($o['v'][$v] ?? [] as $m => $a) if (isset($a[$i]) && is_numeric($a[$i])) $r[$m] = (float)$a[$i];
  return $r;
}
/** Strict majority of the models with a value at hour $i for which $f(model values...) holds. $vars: variables passed to $f per model. */
function mm_omaj(array $o, int $i, array $vars, callable $f): bool {
  $cols = array_map(fn($v) => mm_ov($o, $v, $i), $vars); $n = 0; $k = 0;
  foreach (array_keys($cols[0]) as $m) {
    $args = []; foreach ($cols as $c) { if (!array_key_exists($m, $c)) continue 2; $args[] = $c[$m]; }
    $n++; if ($f(...$args)) $k++;
  }
  return $n >= 2 && $k >= mm_need($n);
}
function mm_omed(array $o, string $v, int $i): ?float { $x = mm_ov($o, $v, $i); return $x ? mm_median(array_values($x)) : null; }
/** Hour indexes of a local date, optionally within [$from, $to) local hours. */
function mm_odx(array $o, string $date, int $from = 0, int $to = 24): array {
  $r = []; foreach ($o['time'] as $i => $t) { $h = (int)substr($t, 11, 2); if (substr($t, 0, 10) === $date && $h >= $from && $h < $to) $r[] = $i; }
  return $r;
}
/** A good day for a hike: no rain or thunder by a majority, pleasant mean temperature, gentle gusts. */
function mm_topic_hike(array $s, string $when, array $ctx): ?string {
  $o = $ctx['out'] ?? null; $date = $ctx['date'] ?? null; if (!$o || !$date) return null;
  $R = mm_rules()['hike']; $thr = (float)(mm_rules()['rain_mm_h'] ?? 0.2); $tc = (int)mm_rules()['safety']['thunder_code'];
  $ix = mm_odx($o, $date, (int)$R['from_h'], (int)$R['to_h']); if (count($ix) < 4) return null;
  $ts = []; $gmax = 0.0;
  foreach ($ix as $i) {
    if (mm_omaj($o, $i, ['precipitation'], fn($p) => $p >= $thr) || mm_omaj($o, $i, ['weather_code'], fn($c) => $c >= $tc)) return null;
    $t = mm_omed($o, 'temperature_2m', $i); if ($t !== null) $ts[] = $t;
    $g = mm_omed($o, 'wind_gusts_10m', $i); if ($g !== null) $gmax = max($gmax, $g);
  }
  if (!$ts) return null; $mean = array_sum($ts) / count($ts);
  if ($mean < (float)$R['min_c'] || $mean > (float)$R['max_c'] || $gmax >= (float)$R['gust_kmh']) return null;
  return mm_t('hikeLn', mm_lang($s), ['v' => mm_fmt_temp($mean, (bool)($s['imperial'] ?? 0))]);
}
/** Spans of consecutive hours (from the given indexes) for which $ok holds, as "a to b" texts. */
function mm_spans(array $o, array $ix, callable $ok, bool $imp): array {
  $sp = []; $a = null; $prev = null;
  foreach ($ix as $i) {
    if ($ok($i)) { if ($a === null || $i !== $prev + 1) { if ($a !== null) $sp[] = [$a, $prev]; $a = $i; } $prev = $i; }
  }
  if ($a !== null) $sp[] = [$a, $prev];
  return array_map(fn($x) => [mm_fmt_hour(substr($o['time'][$x[0]], 11, 5), $imp), mm_fmt_hour(sprintf('%02d:00', ((int)substr($o['time'][$x[1]], 11, 2) + 1) % 24), $imp)], $sp);
}
/** Driving over the day: fog, heavy rain, strong gusts (by majority). The first span of each. */
function mm_topic_driving(array $s, string $when, array $ctx): ?string {
  $o = $ctx['out'] ?? null; $date = $ctx['date'] ?? null; if (!$o || !$date) return null;
  $R = mm_rules()['drive']; $lang = mm_lang($s); $imp = (bool)($s['imperial'] ?? 0); $ix = mm_odx($o, $date); $parts = [];
  $chk = [
    ['drvFog', fn($i) => mm_omaj($o, $i, ['temperature_2m', 'dew_point_2m', 'wind_speed_10m'], fn($t, $d, $w) => $t - $d <= (float)$R['fog_spread_c'] && $w < (float)$R['fog_wind_kmh'])],
    ['drvRain', fn($i) => mm_omaj($o, $i, ['precipitation'], fn($p) => $p >= (float)$R['heavy_mm_h'])],
    ['drvGust', fn($i) => mm_omaj($o, $i, ['wind_gusts_10m'], fn($g) => $g >= (float)$R['gust_kmh'])],
  ];
  foreach ($chk as [$k, $ok]) { $sp = mm_spans($o, $ix, $ok, $imp); if ($sp) $parts[] = mm_t($k, $lang, ['a' => $sp[0][0], 'b' => $sp[0][1]]); }
  if (!$parts) return null;
  return mm_t('drvLn', $lang, ['x' => implode(', ', $parts)]);
}
/** Frost tonight: the evening summary (about tomorrow) looks at tonight, so does the morning summary (the night after today). */
function mm_topic_frost(array $s, string $when, array $ctx): ?string {
  $o = $ctx['out'] ?? null; $date = $ctx['date'] ?? null; if (!$o || !$date) return null;
  $R = mm_rules()['frost'];
  $night = $when === 'today' ? $date : date('Y-m-d', strtotime($date . ' -1 day'));
  $ix = array_merge(mm_odx($o, $night, (int)$R['from_h']), mm_odx($o, date('Y-m-d', strtotime($night . ' +1 day')), 0, (int)$R['to_h']));
  $lo = null; $at = null;
  foreach ($ix as $i) { $t = mm_omed($o, 'temperature_2m', $i); if ($t !== null && ($lo === null || $t < $lo)) { $lo = $t; $at = $i; } }
  if ($lo === null || $lo > (float)$R['near_c']) return null;
  $imp = (bool)($s['imperial'] ?? 0);
  return mm_t($lo <= (float)$R['frost_c'] ? 'frostLn' : 'frostNearLn', mm_lang($s), ['t' => mm_fmt_temp($lo, $imp), 'h' => mm_fmt_hour(substr($o['time'][$at], 11, 5), $imp)]);
}
/** Air pressure: the largest swing within the day (median of the models), when sharp. */
function mm_topic_pressure(array $s, string $when, array $ctx): ?string {
  $o = $ctx['out'] ?? null; $date = $ctx['date'] ?? null; if (!$o || !$date) return null;
  $R = mm_rules()['pressure']; $p = [];
  foreach (mm_odx($o, $date) as $i) { $v = mm_omed($o, 'pressure_msl', $i); if ($v !== null) $p[] = $v; }
  if (count($p) < 12) return null;
  $best = 0.0; // largest signed change between an earlier and a later hour
  $lo = $p[0]; $hi = $p[0];
  foreach ($p as $v) { if ($v - $lo > abs($best)) $best = $v - $lo; if ($hi - $v > abs($best)) $best = -($hi - $v); $lo = min($lo, $v); $hi = max($hi, $v); }
  if (abs($best) < (float)$R['sharp_hpa']) return null;
  $v = (string)round(abs($best)); // number and unit kept left to right inside Hebrew and Arabic text
  return str_replace("$v hPa", "\u{2066}$v hPa\u{2069}", mm_t($best < 0 ? 'pressDownLn' : 'pressUpLn', mm_lang($s), ['v' => $v]));
}

