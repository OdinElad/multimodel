<?php
/**
 * MultiModel: runs every 30 minutes from cron. For every subscriber whose location is now between 20:00 and 21:59
 * local time (20:xx first try, 21:xx retry) and who was not checked today, checks tomorrow for unusual cold/heat and extreme wind/rain, and sends one notification if needed.
 * Every run (Israel): sends new orange/red IMS warnings for the subscriber's IMS region, between 10:00 and 22:00 Israel time.
 * Morning summary (only for subscribers who turned it on): between 07:00 and 08:59 local, unusual weather for today that was not
 * already sent the evening before, plus the lines of their chosen topics. Nothing is sent when there is nothing to say.
 * CLI only. Options: --dry (evaluate and log, send nothing), --force (ignore the evening time window, for testing),
 * --force-morning (ignore the morning time window), --probe LAT LON, --ims LAT LON.
 */
declare(strict_types=1);
if (PHP_SAPI !== 'cli') { http_response_code(404); exit; }
require_once __DIR__ . '/alerts_lib.php';
$dry = in_array('--dry', $argv, true); $force = in_array('--force', $argv, true); $forceM = in_array('--force-morning', $argv, true);
// --skill LAT LON: diagnostic for the in-app accuracy card (Previous Runs API field names and per-model error)
if (($i = array_search('--skill', $argv, true)) !== false) {
  $ids = 'ecmwf_ifs025,gfs_seamless,icon_seamless,ukmo_seamless,meteofrance_seamless';
  $j = mm_http_json('https://previous-runs-api.open-meteo.com/v1/forecast?latitude=' . (float)$argv[$i + 1] . '&longitude=' . (float)$argv[$i + 2]
    . '&hourly=temperature_2m,temperature_2m_previous_day1&models=' . $ids . '&past_days=7&forecast_days=1&timezone=auto');
  if (!$j) { echo "fetch failed\n"; exit; }
  $H = $j['hourly']; $out = ['keys' => array_keys($H), 'n' => count($H['time'])];
  $now = gmdate('Y-m-d\TH', time() + (int)$j['utc_offset_seconds']);
  foreach (explode(',', $ids) as $id) {
    $a = $H['temperature_2m_' . $id] ?? null; $f = $H['temperature_2m_previous_day1_' . $id] ?? null; $e = [];
    if ($a && $f) foreach ($H['time'] as $k => $tm) {
      if (substr($tm, 0, 13) >= $now) break;
      $act = []; foreach (explode(',', $ids) as $id2) { $v = $H['temperature_2m_' . $id2][$k] ?? null; if ($v !== null) $act[] = $v; }
      if (count($act) >= 3 && $f[$k] !== null) $e[] = $f[$k] - mm_median($act);
    }
    $out[$id] = $e ? ['n' => count($e), 'mae' => round(array_sum(array_map('abs', $e)) / count($e), 2), 'bias' => round(array_sum($e) / count($e), 2)] : null;
  }
  echo json_encode($out), "\n"; exit;
}
// --probe LAT LON: evaluate one location and print the result (no subscribers needed, sends nothing)
if (($i = array_search('--probe', $argv, true)) !== false) {
  $lat = (float)($argv[$i + 1] ?? 0); $lon = (float)($argv[$i + 2] ?? 0);
  $fc = mm_tomorrow($lat, $lon); $cl = $fc ? mm_climate($lat, $lon, $fc['date']) : null;
  $ex = $fc ? mm_extremes($lat, $lon) : null;
  $events = $fc ? mm_day_events($fc, $cl, $ex) : [];
  echo json_encode(['fc' => $fc ? ['date' => $fc['date'], 'mins' => $fc['mins'], 'maxs' => $fc['maxs'], 'gusts' => $fc['gusts'], 'rains' => $fc['rains']] : null,
    'clim' => $cl ? ['min_p02' => $cl['min_p02'] ?? null, 'max_p98' => $cl['max_p98'] ?? null] : null, 'extremes' => $ex,
    'result' => $events ?: 'normal', 'he' => $events ? mm_message($events, ['lang' => 'he', 'name' => 'בדיקה']) : null], JSON_UNESCAPED_UNICODE), "\n";
  exit;
}
// --ims LAT LON: which IMS region the position is in, and which warnings would be sent there now (sends nothing)
if (($i = array_search('--ims', $argv, true)) !== false) {
  $lat = (float)($argv[$i + 1] ?? 0); $lon = (float)($argv[$i + 2] ?? 0);
  $rg = mm_ims_regions(); $rid = $rg ? mm_ims_region($lat, $lon, $rg) : null; $w = mm_ims_warnings();
  $nowIl = (new DateTime('now', new DateTimeZone('Asia/Jerusalem')))->format('Y-m-d H:i:s');
  $mine = $w !== null && $rid !== null ? array_values(array_filter($w, fn($x) => in_array($rid, $x['regions'], true) && ($x['to'] === '' || $x['to'] > $nowIl))) : [];
  echo json_encode(['regions' => $rg ? count($rg) : null, 'region' => $rid, 'name' => $rid !== null ? $rg[$rid]['name'] : null,
    'warnings_total' => $w === null ? 'unavailable' : count($w), 'for_region' => $mine,
    'message_he' => $mine ? mm_ims_message($mine, ['lang' => 'he']) : null], JSON_UNESCAPED_UNICODE | JSON_PRETTY_PRINT), "\n";
  exit;
}
// One run at a time: a slow run must not overlap with the next one (cron fires every 30 minutes).
try { $lockFile = mm_data_dir() . '/cron.lock'; } catch (Throwable $e) { fwrite(STDERR, "storage unavailable\n"); exit(1); }
$lock = fopen($lockFile, 'c');
if (!$lock || !flock($lock, LOCK_EX | LOCK_NB)) { echo "another run is active, exiting\n"; exit(0); }
$db = mm_db();
// Retention: a subscription the app has not refreshed for 120 days is deleted (the app refreshes it at least every 7 days while it is opened).
if (!$dry) {
  $oldSubs = $db->prepare('SELECT created FROM subs WHERE updated < ?'); $oldSubs->execute([time() - 120 * 86400]);
  foreach ($oldSubs->fetchAll(PDO::FETCH_COLUMN) as $cr) mm_log_removed('not opened for 120 days', (int)$cr);
  $del = $db->prepare('DELETE FROM subs WHERE updated < ?'); $del->execute([time() - 120 * 86400]);
  if ($del->rowCount() > 0) mm_log('retention: deleted ' . $del->rowCount() . ' subscriptions not refreshed for 120 days');
  $db->prepare('DELETE FROM sent_log WHERE sent < ? OR endpoint NOT IN (SELECT endpoint FROM subs)')->execute([time() - 3 * 86400]);
}
$subs = $db->query('SELECT * FROM subs')->fetchAll(PDO::FETCH_ASSOC);

// ===== Israel: official IMS warnings (every run) =====
$regions = mm_ims_regions();
$subRegion = [];
if ($regions) foreach ($subs as $s) { $r = mm_ims_region((float)$s['lat'], (float)$s['lon'], $regions); if ($r !== null) $subRegion[$s['endpoint']] = $r; }
$imsSent = 0;
if ($subRegion) {
  $warn = mm_ims_warnings(); // also records health for the evening decision below
  $il = new DateTime('now', new DateTimeZone('Asia/Jerusalem'));
  $h = (int)$il->format('G'); $nowIl = $il->format('Y-m-d H:i:s');
  if (!$dry) $db->prepare('DELETE FROM ims_sent WHERE valid_to < ?')->execute([date('Y-m-d H:i:s', strtotime($nowIl . ' -7 days'))]);
  if ($warn !== null && ($force || ($h >= 10 && $h < 22))) { // 10:00 to 22:00 Israel time; outside it, warnings wait (and expire if over)
    $seen = $db->prepare('SELECT 1 FROM ims_sent WHERE endpoint=? AND (wid=? OR (type=? AND rank>=? AND valid_to>=?)) LIMIT 1');
    $mark = $db->prepare('INSERT OR REPLACE INTO ims_sent (endpoint, wid, type, rank, valid_to, sent) VALUES (?,?,?,?,?,?)');
    foreach ($subs as $s) {
      $rid = $subRegion[$s['endpoint']] ?? null; if ($rid === null) continue;
      $new = [];
      foreach ($warn as $w) {
        if (!in_array($rid, $w['regions'], true) || ($w['to'] !== '' && $w['to'] <= $nowIl)) continue;
        // Same warning, or one of the same type already sent at the same or a higher level that is still running: skip
        $seen->execute([$s['endpoint'], $w['wid'], $w['type'], $w['rank'], $w['from'] ?: $nowIl]);
        if ($seen->fetchColumn()) continue;
        $new[] = $w;
      }
      if (!$new) continue;
      mm_log(sprintf('ims: %d new warning(s) for region %s: %s', count($new), $rid, implode(',', array_column($new, 'wid'))));
      if ($dry) continue;
      [$title, $body] = mm_ims_message($new, $s);
      // Useful until the last of these warnings ends (12 hours when the end is not known)
      $ends = array_map(fn($w) => $w['to'] === '' ? 43200 : strtotime($w['to']) - strtotime($nowIl), $new);
      $ttl = max(60, min(43200, max($ends)));
      $code = mm_push($s, $title, $body, 'mm-ims-' . implode('-', array_column($new, 'wid')), $ttl, true);
      if ($code >= 200 && $code < 300) {
        $imsSent++;
        foreach ($new as $w) $mark->execute([$s['endpoint'], $w['wid'], $w['type'], $w['rank'], $w['to'] ?: $nowIl, time()]);
      }
    }
  }
}
$imsOk = $subRegion && mm_ims_healthy();

// ===== Rain right now (every run): start, heavy, stop, and "take the laundry in" =====
// Only cells with a subscriber who chose one of these topics are checked (one forecast request per cell, cached 25 minutes).
$rtTopics = ['rain_start', 'rain_heavy', 'rain_stop', 'laundry_in'];
$rtCells = [];
foreach ($subs as $s) {
  if (!array_intersect($rtTopics, mm_sub_topics($s))) continue;
  $gl = round((float)$s['lat'] * 10) / 10 + 0.0; $go = round((float)$s['lon'] * 10) / 10 + 0.0;
  $rtCells[sprintf('%.1f,%.1f', $gl, $go)][] = $s + ['_gl' => $gl, '_go' => $go];
}
$rtSent = 0; $rtNow = time(); $Rrt = mm_rules()['rain_rt'] ?? [];
foreach ($rtCells as $cell => $list) {
  $s0 = $list[0];
  $h = mm_hourly($s0['_gl'], $s0['_go']);
  $inIL = isset($subRegion[$s0['endpoint']]) || ($s0['_gl'] >= 29.3 && $s0['_gl'] <= 33.5 && $s0['_go'] >= 34.1 && $s0['_go'] <= 36.0);
  $obs = $inIL ? mm_ims_rain($s0['_gl'], $s0['_go']) : null; // Israel: measured; when no station reading, the forecast is the backup
  if ($inIL && !$obs) mm_log("rain $cell: no IMS station reading, forecast used as backup");
  $r = mm_rain_step($cell, $obs, $h, $rtNow, !$dry);
  $st = $r['state'];
  $wetNow = $st && (int)$st['raining'];
  $lin = ($h && ($r['i'] ?? -1) >= 0) ? mm_laundry_in($h, $r['i'], $wetNow) : null;
  mm_log(sprintf('rain %s: %s %s -> %s%s', $cell, $obs ? 'ims ' . $obs['station'] . ' ' . $obs['mm10'] . 'mm/10min' . ' (' . intdiv(max(0, $rtNow - $obs['ts']), 60) . ' min old)' : 'forecast',
    $st ? ($wetNow ? 'raining' : 'dry') : 'unknown', $r['events'] ? implode('+', $r['events']) : 'no change', $lin ? ' | laundry_in ' . $lin['t'] : ''));
  if (!$st) continue;
  $info = ['src' => $r['src'], 'cur' => $r['cur'], 'heavy' => (int)$st['heavy']] + ($obs ?: []);
  $ep = (int)$st['since'];
  foreach ($list as $s) {
    $tp = mm_sub_topics($s);
    try { $now = new DateTime('now', new DateTimeZone($s['tz'] ?: 'UTC')); } catch (Throwable $e) { $now = new DateTime('now', new DateTimeZone('UTC')); }
    $send = []; // [kind, key]
    $ev = $r['events'];
    if (in_array('start', $ev, true) && in_array('rain_start', $tp, true)) $send[] = ['start', "rain-$cell-$ep"];
    // heavy rain: for whoever chose heavy rain, and for whoever chose rain in general. Rain that starts heavy is one message.
    if (!in_array('start', $ev, true) || !in_array('rain_start', $tp, true))
      if (in_array('heavy', $ev, true) && (in_array('rain_heavy', $tp, true) || in_array('rain_start', $tp, true))) $send[] = ['heavy', "heavy-$cell-$ep"];
    if (in_array('stop', $ev, true) && in_array('rain_stop', $tp, true)) $send[] = ['stop', "stop-$cell-$ep"];
    if ($lin && in_array('laundry_in', $tp, true)) $send[] = ['laundry_in', 'lin-' . $lin['date'] . '-' . intdiv((int)substr($lin['t'], 0, 2), 3)];
    foreach ($send as [$kind, $key]) {
      if (!mm_event_ok($s, $key, $now)) continue;
      if ($dry) { mm_log("rain $cell: would send $kind to one subscriber"); continue; }
      [$title, $body] = mm_rain_message($kind, $s, $kind === 'laundry_in' ? $lin : $info);
      $code = mm_push($s, $title, $body, 'mm-rain-' . $kind, mm_ttl($s, $kind === 'laundry_in' ? 3600 : 1800, $now), true); // about right now: soon or not at all
      if ($code >= 200 && $code < 300) {
        $rtSent++; mm_mark($s, $key, $now->format('Y-m-d'), 'event');
        if ($kind === 'start' && (int)$st['heavy']) mm_mark($s, "heavy-$cell-$ep", $now->format('Y-m-d'), 'event-x'); // heavy already said
      }
    }
  }
}
$groups = []; $due = 0;
foreach ($subs as $s) {
  try { $now = new DateTime('now', new DateTimeZone($s['tz'] ?: 'UTC')); } catch (Throwable $e) { $now = new DateTime('now', new DateTimeZone('UTC')); }
  $today = $now->format('Y-m-d');
  if (!$force && (!in_array((int)$now->format('G'), [20, 21], true) || $s['last_checked'] === $today)) continue; // 20:00 window, 21:00 is the retry window
  $due++;
  $gl = round((float)$s['lat'] * 10) / 10 + 0.0; $go = round((float)$s['lon'] * 10) / 10 + 0.0; // 0.1 degree cell centre
  $groups[sprintf('%.1f,%.1f', $gl, $go)][] = $s + ['_now' => $now, '_today' => $today, '_gl' => $gl, '_go' => $go];
}
$sent = 0; $checked = 0; $failed = 0;
foreach ($groups as $key => $list) {
  $s0 = $list[0]; // all subscribers of a group share one request, made for the cell centre (not for one person's position)
  $fc = mm_tomorrow($s0['_gl'], $s0['_go']);
  $cl = $fc ? mm_climate($s0['_gl'], $s0['_go'], $fc['date']) : null;
  if (!$fc || !$cl) { // not marked as checked: the next run this evening (20:xx or 21:xx local) tries again
    $failed += count($list);
    mm_log(sprintf('check %s: forecast or climate unavailable (%s), will retry', $key, $fc ? 'climate' : 'forecast'));
    continue;
  }
  $ex = mm_extremes($s0['_gl'], $s0['_go']); // null when unavailable: cold/heat still work
  $events = mm_day_events($fc, $cl, $ex); // stage 5: with snow, ice, thunder, slick roads (safety, sent to everyone with alerts on)
  $eventsIl = mm_day_events($fc, $cl, $ex, true); // Israel with IMS working: only what IMS does not warn about (ice, slick roads)
  $backup = $imsOk ? '' : ' (IMS unavailable: model alerts used in Israel)';
  mm_log(sprintf('check %s %s: min %s max %s gust %s rain %s | clim min_p02 %.1f max_p98 %.1f gust_thr %s rain_thr %s -> %s', $key, $fc['date'],
    json_encode($fc['mins']), json_encode($fc['maxs']), json_encode($fc['gusts']), json_encode($fc['rains']), $cl['min_p02'] ?? NAN, $cl['max_p98'] ?? NAN,
    $ex ? round($ex['gust_thr']) : '-', $ex ? round($ex['rain_thr']) : '-', ($events ? implode('+', array_column($events, 'type')) : 'normal') . $backup));
  foreach ($list as $s) {
    $checked++;
    if (!$dry) $db->prepare('UPDATE subs SET last_checked=? WHERE endpoint=?')->execute([$s['_today'], $s['endpoint']]);
    // In Israel the official IMS warnings are sent instead; the model alerts are the backup when IMS is unavailable.
    // Unusual weather is a safety alert: sent while alerts are on, whatever the evening-summary switch says.
    $ev = (isset($subRegion[$s['endpoint']]) && $imsOk) ? $eventsIl : $events;
    $extra = ((int)($s['eve'] ?? 1)) ? mm_summary_lines($s, 'tomorrow', mm_summary_ctx($fc, $s, $s0['_gl'], $s0['_go'])) : [];
    if ((!$ev && !$extra) || $dry) continue;
    [$title, $body, $types] = mm_message($ev, $s, 'tomorrow', $extra);
    $code = mm_push($s, $title, $body, 'mm-' . $types . '-' . $fc['date'], $ev ? 43200 : mm_ttl($s, 7200, $s['_now']), (bool)$ev);
    if ($code >= 200 && $code < 300) {
      $sent++; $db->prepare('UPDATE subs SET last_sent=? WHERE endpoint=?')->execute([$fc['date'], $s['endpoint']]);
      foreach ($ev as $e) mm_mark($s, 'ext-' . $e['type'] . '-' . $fc['date'], $s['_today'], 'eve'); // the morning summary will not repeat it
    }
  }
}

// ===== Morning summary (07:00, about today), only for subscribers who turned it on =====
$mGroups = []; $mDue = 0;
foreach ($subs as $s) {
  if (!(int)($s['morn'] ?? 0)) continue;
  try { $now = new DateTime('now', new DateTimeZone($s['tz'] ?: 'UTC')); } catch (Throwable $e) { $now = new DateTime('now', new DateTimeZone('UTC')); }
  $today = $now->format('Y-m-d');
  if (!$forceM && (!in_array((int)$now->format('G'), [7, 8], true) || ($s['last_morning'] ?? '') === $today)) continue; // 07:00 window, 08:00 retry
  $mDue++;
  $gl = round((float)$s['lat'] * 10) / 10 + 0.0; $go = round((float)$s['lon'] * 10) / 10 + 0.0;
  $mGroups[sprintf('%.1f,%.1f', $gl, $go)][] = $s + ['_now' => $now, '_today' => $today, '_gl' => $gl, '_go' => $go];
}
$mSent = 0; $mFailed = 0;
foreach ($mGroups as $key => $list) {
  $s0 = $list[0];
  $fc = mm_day($s0['_gl'], $s0['_go'], 0);
  $cl = $fc ? mm_climate($s0['_gl'], $s0['_go'], $fc['date']) : null;
  if (!$fc || !$cl) { $mFailed += count($list); mm_log(sprintf('morning %s: forecast or climate unavailable, will retry', $key)); continue; }
  $ex = mm_extremes($s0['_gl'], $s0['_go']);
  $events = mm_day_events($fc, $cl, $ex); $eventsIl = mm_day_events($fc, $cl, $ex, true);
  mm_log(sprintf('morning %s %s -> %s', $key, $fc['date'], $events ? implode('+', array_column($events, 'type')) : 'normal'));
  foreach ($list as $s) {
    if (!$dry) $db->prepare('UPDATE subs SET last_morning=? WHERE endpoint=?')->execute([$s['_today'], $s['endpoint']]);
    $ev = array_values(array_filter((isset($subRegion[$s['endpoint']]) && $imsOk) ? $eventsIl : $events, fn($e) => !mm_sent($s, 'ext-' . $e['type'] . '-' . $fc['date'])));
    $extra = mm_summary_lines($s, 'today', mm_summary_ctx($fc, $s, $s0['_gl'], $s0['_go']));
    if ((!$ev && !$extra) || $dry) continue;
    [$title, $body, $types] = mm_message($ev, $s, 'today', $extra);
    $code = mm_push($s, $title, $body, 'mm-am-' . $types . '-' . $fc['date'], $ev ? 43200 : mm_ttl($s, 4 * 3600, $s['_now']), (bool)$ev);
    if ($code >= 200 && $code < 300) { $mSent++; foreach ($ev as $e) mm_mark($s, 'ext-' . $e['type'] . '-' . $fc['date'], $s['_today'], 'morn'); }
  }
}
$msg = sprintf('run: %d subscribers (%d in Israel, IMS %s), %d due, %d checked, %d failed (retry later), %d sent, %d IMS sent, rain %d cells %d sent, morning %d due %d sent %d failed%s', count($subs), count($subRegion), $imsOk ? 'ok' : 'unavailable', $due, $checked, $failed, $sent, $imsSent, count($rtCells), $rtSent, $mDue, $mSent, $mFailed, $dry ? ' (dry)' : '');
mm_log($msg); echo $msg, "\n";
// Once an hour, last: keep the station readings around one fixed place, to test the station correction later (see obs_history in api.php).
if (!$dry && !$force && !$forceM && !getenv('MM_TEST_HTTP_DIR') && (int)gmdate('i') < 30) {
  flock($lock, LOCK_UN);
  define('MM_COLLECT', true);
  require __DIR__ . '/api.php'; // prints one line and exits
}
