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
  return $db;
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

function mm_http_json(string $url, int $timeout = 20): ?array {
  $ch = curl_init($url);
  curl_setopt_array($ch, [CURLOPT_RETURNTRANSFER => true, CURLOPT_TIMEOUT => $timeout, CURLOPT_CONNECTTIMEOUT => 6,
    CURLOPT_IPRESOLVE => CURL_IPRESOLVE_V4, CURLOPT_USERAGENT => 'MultiModel/1.0 (free personal weather app)']);
  $b = curl_exec($ch); $code = (int)curl_getinfo($ch, CURLINFO_HTTP_CODE); curl_close($ch);
  if ($code !== 200 || !is_string($b)) { mm_log("HTTP $code $url"); return null; }
  $j = json_decode($b, true);
  return is_array($j) ? $j : null;
}
function mm_log(string $msg): void {
  try { $f = mm_data_dir() . '/alerts.log'; } catch (Throwable $e) { return; }
  $old = is_file($f) ? array_slice((array)@file($f), -499) : [];
  @file_put_contents($f, implode('', $old) . gmdate('Y-m-d H:i:s') . "Z $msg\n", LOCK_EX);
}
function mm_percentile(array $v, float $p): float {
  sort($v); $n = count($v); if (!$n) return NAN;
  $i = ($n - 1) * $p; $lo = (int)floor($i); $hi = (int)ceil($i);
  return $v[$lo] + ($v[$hi] - $v[$lo]) * ($i - $lo);
}
function mm_median(array $v): float { return mm_percentile($v, 0.5); }

/** Climate for a place around a date: samples of daily min/max, 2010-2024 (ERA5), +-7 days. Cached ~1 week per 0.25 degree cell.
 *  The request is sent for the centre of the 0.25 degree cell (never for one subscriber's own position). */
function mm_climate(float $lat, float $lon, string $date): ?array {
  $cLat = round($lat * 4) / 4 + 0.0; $cLon = round($lon * 4) / 4 + 0.0; // cell centre (ERA5 native resolution is 0.25)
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

/** Tomorrow's forecast (in the location's own time zone) from all models. */
function mm_tomorrow(float $lat, float $lon): ?array {
  $j = mm_http_json('https://api.open-meteo.com/v1/forecast?latitude=' . $lat . '&longitude=' . $lon .
    '&daily=temperature_2m_max,temperature_2m_min,wind_gusts_10m_max,precipitation_sum&models=' . MM_MODELS . '&timezone=auto&forecast_days=3');
  if (!$j || empty($j['daily']['time'][1])) return null;
  $mins = []; $maxs = []; $gusts = []; $rains = [];
  foreach (explode(',', MM_MODELS) as $m) {
    $a = $j['daily']["temperature_2m_min_$m"][1] ?? null; $b = $j['daily']["temperature_2m_max_$m"][1] ?? null;
    $g = $j['daily']["wind_gusts_10m_max_$m"][1] ?? null; $r = $j['daily']["precipitation_sum_$m"][1] ?? null;
    if (is_numeric($a)) $mins[] = (float)$a;
    if (is_numeric($b)) $maxs[] = (float)$b;
    if (is_numeric($g)) $gusts[] = (float)$g; // km/h
    if (is_numeric($r)) $rains[] = (float)$r; // mm
  }
  if (count($mins) < 3 || count($maxs) < 3) return null;
  return ['date' => $j['daily']['time'][1], 'tz' => $j['timezone'] ?? 'UTC', 'mins' => $mins, 'maxs' => $maxs, 'gusts' => $gusts, 'rains' => $rains];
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
    'imsOrange' => ['he'=>'אזהרה כתומה מהשירות המטאורולוגי','en'=>'Orange warning from the Israel Meteorological Service','ar'=>'تحذير برتقالي من خدمة الأرصاد الجوية الإسرائيلية','ru'=>'Оранжевое предупреждение Метеослужбы Израиля','zh'=>'以色列气象局橙色预警','ja'=>'イスラエル気象局のオレンジ警報','fr'=>'Alerte orange du Service météorologique israélien','de'=>'Orange Warnung des Israelischen Wetterdienstes','es'=>'Aviso naranja del Servicio Meteorológico de Israel','it'=>'Allerta arancione del Servizio meteorologico israeliano','pt'=>'Aviso laranja do Serviço Meteorológico de Israel','nl'=>'Oranje waarschuwing van de Israëlische weerdienst','pl'=>'Pomarańczowe ostrzeżenie Izraelskiej Służby Meteorologicznej','uk'=>'Помаранчеве попередження Метеослужби Ізраїлю'],
    'imsRed' => ['he'=>'אזהרה אדומה מהשירות המטאורולוגי','en'=>'Red warning from the Israel Meteorological Service','ar'=>'تحذير أحمر من خدمة الأرصاد الجوية الإسرائيلية','ru'=>'Красное предупреждение Метеослужбы Израиля','zh'=>'以色列气象局红色预警','ja'=>'イスラエル気象局の赤色警報','fr'=>'Alerte rouge du Service météorologique israélien','de'=>'Rote Warnung des Israelischen Wetterdienstes','es'=>'Aviso rojo del Servicio Meteorológico de Israel','it'=>'Allerta rossa del Servizio meteorologico israeliano','pt'=>'Aviso vermelho do Serviço Meteorológico de Israel','nl'=>'Rode waarschuwing van de Israëlische weerdienst','pl'=>'Czerwone ostrzeżenie Izraelskiej Służby Meteorologicznej','uk'=>'Червоне попередження Метеослужби Ізраїлю'],
    'testTitle' => ['he'=>'בדיקת התראות','en'=>'Test notification','ar'=>'إشعار تجريبي','ru'=>'Тестовое уведомление','zh'=>'测试通知','ja'=>'テスト通知','fr'=>'Notification de test','de'=>'Testbenachrichtigung','es'=>'Notificación de prueba','it'=>'Notifica di prova','pt'=>'Notificação de teste','nl'=>'Testmelding','pl'=>'Powiadomienie testowe','uk'=>'Тестове сповіщення'],
    'testBody' => ['he'=>'ההתראות פועלות. תקבל התראה כשצפוי מזג אוויר חריג או מסוכן ב{p}.','en'=>'Notifications work. You will be alerted when unusual or dangerous weather is expected in {p}.','ar'=>'الإشعارات تعمل. ستصلك تنبيهات عند توقع طقس غير اعتيادي أو خطير في {p}.','ru'=>'Уведомления работают. Вы получите предупреждение, если в {p} ожидается необычная или опасная погода.','zh'=>'通知已开启。当{p}预计出现异常或危险天气时，您会收到预警。','ja'=>'通知は有効です。{p}で異常または危険な天気が予想されると通知が届きます。','fr'=>'Les notifications fonctionnent. Vous serez averti quand un temps inhabituel ou dangereux est prévu à {p}.','de'=>'Benachrichtigungen funktionieren. Sie werden gewarnt, wenn in {p} ungewöhnliches oder gefährliches Wetter erwartet wird.','es'=>'Las notificaciones funcionan. Recibirás un aviso cuando se prevea tiempo inusual o peligroso en {p}.','it'=>'Le notifiche funzionano. Riceverai un avviso quando è previsto tempo insolito o pericoloso a {p}.','pt'=>'As notificações funcionam. Receberá um alerta quando se prever tempo invulgar ou perigoso em {p}.','nl'=>'Meldingen werken. Je krijgt een waarschuwing als er ongewoon of gevaarlijk weer wordt verwacht in {p}.','pl'=>'Powiadomienia działają. Dostaniesz ostrzeżenie, gdy w {p} prognozowana będzie nietypowa lub niebezpieczna pogoda.','uk'=>'Сповіщення працюють. Ви отримаєте попередження, якщо в {p} очікується незвична або небезпечна погода.'],
  ];
}
function mm_t(string $key, string $lang, array $p): string {
  $T = mm_texts(); $s = $T[$key][$lang] ?? $T[$key]['en'];
  foreach ($p as $k => $v) $s = str_replace('{' . $k . '}', (string)$v, $s);
  return $s;
}
function mm_fmt_temp(float $c, bool $imp): string { return (string)round($imp ? $c * 9 / 5 + 32 : $c) . ($imp ? '°F' : '°C'); }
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
function mm_message(array $events, array $s): array {
  $lang = in_array($s['lang'] ?? '', MM_LANGS, true) ? $s['lang'] : 'en';
  $imp = (bool)($s['imperial'] ?? 0); $place = (string)($s['name'] ?? '');
  $types = array_column($events, 'type');
  $title = in_array('wind', $types, true) && in_array('rain', $types, true) ? 'stormTitle' : $types[0] . 'Title';
  $parts = [];
  foreach ($events as $e) {
    if ($e['type'] === 'wind') $parts[] = mm_t('windBody', $lang, ['v' => mm_fmt_wind($e['value'], $imp, $lang), 'k' => $e['k'], 'm' => $e['n']]);
    elseif ($e['type'] === 'rain') $parts[] = mm_t('rainBody', $lang, ['v' => mm_fmt_rain($e['value'], $imp, $lang), 'k' => $e['k'], 'm' => $e['n']]);
    else $parts[] = mm_t($e['type'] . 'Body', $lang, ['t' => mm_fmt_temp($e['value'], $imp), 'n' => mm_fmt_temp($e['normal'], $imp), 'k' => $e['k'], 'm' => $e['n']]);
  }
  return [mm_t($title, $lang, ['p' => $place]), implode(' ', $parts), implode('-', $types)];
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

/** Send to one subscriber; drops subscriptions the push service reports as gone. */
function mm_push(array $s, string $title, string $body, string $tag): int {
  $payload = json_encode(['title' => $title, 'body' => $body, 'tag' => $tag, 'url' => mm_app_url()], JSON_UNESCAPED_UNICODE);
  // Web Push allows about 4 KB of encrypted payload: stay well below it. Shorten the body if needed, otherwise do not send.
  if (strlen($payload) >= 3000) {
    $over = strlen($payload) - 2900;
    $body = mb_strcut($body, 0, max(0, strlen($body) - $over - 3), 'UTF-8') . '...';
    $payload = json_encode(['title' => $title, 'body' => $body, 'tag' => $tag, 'url' => mm_app_url()], JSON_UNESCAPED_UNICODE);
  }
  if (!is_string($payload) || strlen($payload) >= 3000) { mm_log('push payload too large, not sent'); return 413; }
  if (getenv('MM_TEST_PUSH') && PHP_SAPI === 'cli') { echo "TEST PUSH to {$s['endpoint']}: $title | $body\n"; return 201; } // tests only
  try { $code = webpush_send($s, $payload, mm_vapid()); }
  catch (Throwable $e) { mm_log('push error: ' . $e->getMessage()); $code = 0; }
  $db = mm_db();
  if ($code === 404 || $code === 410) { $db->prepare('DELETE FROM subs WHERE endpoint=?')->execute([$s['endpoint']]); }
  elseif ($code < 200 || $code >= 300) {
    $db->prepare('UPDATE subs SET fails=fails+1 WHERE endpoint=?')->execute([$s['endpoint']]);
    mm_log("push failed HTTP $code");
  }
  return $code;
}
