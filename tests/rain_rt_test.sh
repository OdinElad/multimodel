#!/bin/sh
# Local test of the real-time rain notifications (stage 1) in alerts_cron.php: IMS station readings and the forecast backup,
# with saved answers (no network). Usage: sh tests/rain_rt_test.sh   (needs php-cli with sqlite and python3)
set -e
ROOT=$(mktemp -d); W="$ROOT/public_html/weather"; FX="$ROOT/fx"; IMS="$ROOT/ims"; mkdir -p "$W" "$FX" "$IMS"
cp "$(dirname "$0")"/../server/*.php "$(dirname "$0")"/../server/rules.json "$W/"
trap 'rm -rf "$ROOT"' EXIT
export MM_TEST_HTTP_DIR="$FX" MM_TEST_IMS_DIR="$IMS" MM_TEST_PUSH=1
fx() { python3 - "$FX" "$1" <<'P'
import json,sys,datetime
fx,wet=sys.argv[1],sys.argv[2]   # wet: "now" = majority rain this hour, "next" = next hour, "" = dry
M='ecmwf_ifs025,gfs_seamless,icon_seamless,ukmo_seamless,meteofrance_seamless'.split(',')
off=7200;now=datetime.datetime.now(datetime.timezone.utc).replace(tzinfo=None)+datetime.timedelta(seconds=off);d0=(now-datetime.timedelta(days=1)).date()
t=[(datetime.datetime.combine(d0,datetime.time())+datetime.timedelta(hours=i)).strftime('%Y-%m-%dT%H:%M') for i in range(96)]
cur=now.strftime('%Y-%m-%dT%H:00');i=t.index(cur);h={'time':t}
for k,m in enumerate(M):
  p=[0.0]*96
  if wet=='now' and k<3: p[i]=1.5
  if wet=='next' and k<3: p[i+1]=1.5
  h['precipitation_'+m]=p
days=[str(d0+datetime.timedelta(x)) for x in range(1,4)]
daily={'time':days}
for m in M: daily['temperature_2m_min_'+m]=[8]*3;daily['temperature_2m_max_'+m]=[18]*3;daily['wind_gusts_10m_max_'+m]=[30]*3;daily['precipitation_sum_'+m]=[0]*3
json.dump({'utc_offset_seconds':off,'timezone':'Asia/Jerusalem','hourly':h,'daily':daily},open(fx+'/api.open-meteo.com.json','w'))
P
}
station() { python3 - "$IMS" "$1" "$2" <<'P'
import json,sys,datetime
d,mm,age=sys.argv[1],float(sys.argv[2]),int(sys.argv[3])
json.dump([{'stationId':45,'name':'EN HAHORESH','active':True,'location':{'latitude':32.39,'longitude':34.94}}],open(d+'/stations.json','w'))
ts=(datetime.datetime.now(datetime.timezone.utc).replace(tzinfo=None)+datetime.timedelta(hours=2)-datetime.timedelta(minutes=age)).strftime('%Y-%m-%dT%H:%M:%S')
json.dump({'data':[{'datetime':ts,'channels':[{'name':'Rain','value':mm,'valid':True},{'name':'TD','value':12.1,'valid':True}]}]},open(d+'/stations_45_data_latest.json','w'))
P
rm -f "$ROOT"/multimodel-cache/*.json "$ROOT"/multimodel-data/*.json 2>/dev/null || true
}
DB="$ROOT/multimodel-data/subscriptions.sqlite"
fail=0; check() { if [ "$2" = "$3" ]; then echo "ok   $1"; else echo "FAIL $1 (got $2, want $3)"; fail=1; fi; }
cd "$W"
php -r 'require "alerts_lib.php"; $d=mm_db(); $s=$d->prepare("INSERT INTO subs (endpoint,p256dh,auth,lat,lon,name,lang,tz,created,updated,topics,qf,qt) VALUES (?,?,?,32.4,34.9,?,?,?,?,?,?,0,0)");
  $s->execute(["https://x/all","p","a","חדרה","he","Asia/Jerusalem",time(),time(),json_encode(["rain_start","rain_stop"])]);
  $s->execute(["https://x/heavy","p","a","Hadera","en","Asia/Jerusalem",time(),time(),json_encode(["rain_heavy"])]);
  $s->execute(["https://x/none","p","a","Hadera","en","Asia/Jerusalem",time(),time(),json_encode([])]);'
run() { php alerts_cron.php 2>&1; }
pushes() { echo "$1" | grep 'TEST PUSH' || true; }
cnt() { echo "$1" | grep -c "TEST PUSH to $2" || true; }

fx ""; station 0.3 5; OUT=$(run)
check "first look at a cell while it rains: nothing announced" "$(pushes "$OUT" | wc -l | tr -d ' ')" 0
php -r '$d=new PDO("sqlite:'"$DB"'");$d->exec("UPDATE rain_cells SET raining=0, since=0");'
station 0.3 5; OUT=$(run)
check "light rain measured: start to the rain subscriber" "$(cnt "$OUT" https://x/all)" 1
check "light rain: nothing to the heavy-only subscriber" "$(cnt "$OUT" https://x/heavy)" 0
check "nothing to a subscriber without rain topics" "$(cnt "$OUT" https://x/none)" 0
echo "$OUT" | grep -q "התחיל לרדת גשם בחדרה" && echo "ok   Hebrew title" || { echo "FAIL Hebrew title"; fail=1; }
echo "$OUT" | grep -q "En Hahoresh של השירות המטאורולוגי" && echo "$OUT" | grep -q "אינו אחראי למידע ואינו צד לפרסומו" && echo "ok   station name, IMS credit and disclaimer in the text" || { echo "FAIL credit"; echo "$OUT"; fail=1; }
station 0.3 5; OUT=$(run)
check "still raining: no repeat" "$(pushes "$OUT" | wc -l | tr -d ' ')" 0
station 2.6 5; OUT=$(run)
check "heavy rain: to the rain subscriber" "$(cnt "$OUT" https://x/all)" 1
check "heavy rain: to the heavy-only subscriber" "$(cnt "$OUT" https://x/heavy)" 1
echo "$OUT" | grep -q "Heavy rain in Hadera" && echo "ok   English heavy title" || { echo "FAIL English heavy"; fail=1; }
station 0 4; OUT=$(run)
check "first dry reading: no stop yet" "$(pushes "$OUT" | wc -l | tr -d ' ')" 0
station 0 6; OUT=$(run)
check "no newer reading since: the same dry reading is not counted twice" "$(pushes "$OUT" | wc -l | tr -d ' ')" 0
station 0 3; fx "next"; OUT=$(run)
check "second dry reading but rain again next hour: no stop" "$(pushes "$OUT" | wc -l | tr -d ' ')" 0
station 0 1; fx ""; OUT=$(run)
check "dry and next hour dry: stop sent" "$(cnt "$OUT" https://x/all)" 1
echo "$OUT" | grep -Eq "במדידה של [0-9]{2}:[0-9]{2} לא נמדד גשם בתחנת En Hahoresh" && echo "ok   stop text gives the time of the reading" || { echo "FAIL stop text"; echo "$OUT"; fail=1; }
echo "$OUT" | grep -q "הגשם נפסק בחדרה" && echo "ok   stop title" || { echo "FAIL stop title"; fail=1; }
# readings reach the server about 30 to 40 minutes after they were taken: they still count, and the text says when
php -r '$d=new PDO("sqlite:'"$DB"'");$d->exec("UPDATE rain_cells SET obs_ts=0"); $d->exec("DELETE FROM sent_log");'
sleep 1; station 0.4 45; fx ""; OUT=$(run)
check "reading of 45 minutes ago: rain start by the station" "$(cnt "$OUT" https://x/all)" 1
AT=$(TZ=Asia/Jerusalem date -d '45 minutes ago' +%H:%M); AT1=$(TZ=Asia/Jerusalem date -d '46 minutes ago' +%H:%M)
echo "$OUT" | grep -Eq "בשעה ($AT|$AT1) נמדדו 0.4" && echo "ok   the text gives the time of the reading" || { echo "FAIL reading time"; echo "$OUT"; fail=1; }
php -r '$d=new PDO("sqlite:'"$DB"'");$d->exec("UPDATE rain_cells SET raining=0, since=0, obs_ts=0");'
# backup: the station reading is stale, the forecast decides (and the text says forecast, not measured)
sleep 1; station 0.5 90; fx "now"; OUT=$(run)
check "stale station: forecast backup starts rain" "$(cnt "$OUT" https://x/all)" 1
echo "$OUT" | grep -q "לפי התחזית לשעה הזו: 3 מתוך 5" && echo "ok   backup text says forecast" || { echo "FAIL backup text"; echo "$OUT"; fail=1; }
grep -q "forecast used as backup" "$ROOT/multimodel-data/alerts.log" && echo "ok   backup is logged (monitoring)" || { echo "FAIL backup log"; fail=1; }
# quiet hours: a rain start inside quiet hours is not sent (and not sent later)
php -r '$d=new PDO("sqlite:'"$DB"'");$d->exec("DELETE FROM rain_cells");$d->exec("UPDATE subs SET qf=0,qt=23");' 
station 0.4 5; fx ""; OUT=$(run)
check "quiet hours: nothing sent" "$(pushes "$OUT" | wc -l | tr -d ' ')" 0
# take the laundry in: unit check of the rule (daytime, dry now, majority rain within 2 hours)
check "laundry_in: 10:00 dry, rain at 11:00" "$(php -r 'require "alerts_lib.php"; $h=["off"=>0,"time"=>["2026-12-16T10:00","2026-12-16T11:00","2026-12-16T12:00"],"p"=>["a"=>[0,1,0],"b"=>[0,1,0],"c"=>[0,0,0]]]; $r=mm_laundry_in($h,0,false); echo $r?$r["t"]:"none";')" "11:00"
check "laundry_in: not at night" "$(php -r 'require "alerts_lib.php"; $h=["off"=>0,"time"=>["2026-12-16T21:00","2026-12-16T22:00"],"p"=>["a"=>[0,1],"b"=>[0,1],"c"=>[0,0]]]; echo mm_laundry_in($h,0,false)?"yes":"none";')" "none"
check "laundry_in: not while it rains" "$(php -r 'require "alerts_lib.php"; $h=["off"=>0,"time"=>["2026-12-16T10:00","2026-12-16T11:00"],"p"=>["a"=>[0,1],"b"=>[0,1],"c"=>[0,0]]]; echo mm_laundry_in($h,0,true)?"yes":"none";')" "none"
# laundry line of the summaries
LN='require "alerts_lib.php"; $t=[];for($i=0;$i<48;$i++)$t[]=date("Y-m-d\\TH:00",strtotime("2026-12-15 00:00")+3600*$i);'
check "summary: rain tomorrow -> no" "$(php -r "$LN"' $p=array_fill(0,48,0);$p[34]=1;$h=["off"=>0,"time"=>$t,"p"=>["a"=>$p,"b"=>$p,"c"=>array_fill(0,48,0)]]; echo mm_topic_laundry(["lang"=>"en"],"tomorrow",["hourly"=>$h,"date"=>"2026-12-16"]);')" "🧺 Laundry: rain expected during the day, better not to hang it outside."
check "summary: dry after a rainy day -> dry line" "$(php -r "$LN"' $p=array_fill(0,48,0);$p[10]=1;$h=["off"=>0,"time"=>$t,"p"=>["a"=>$p,"b"=>$p,"c"=>array_fill(0,48,0)]]; echo mm_topic_laundry(["lang"=>"en"],"tomorrow",["hourly"=>$h,"date"=>"2026-12-16"]);')" "🧺 Laundry: a dry day after the rain, good for hanging it outside."
check "summary: plain dry day -> nothing to say" "$(php -r "$LN"' $p=array_fill(0,48,0);$h=["off"=>0,"time"=>$t,"p"=>["a"=>$p,"b"=>$p,"c"=>$p]]; var_export(mm_topic_laundry(["lang"=>"en"],"tomorrow",["hourly"=>$h,"date"=>"2026-12-16"]));')" "NULL"
# the station is read at most once per 10 minutes (shared cache with api.php)
# the forecast source answers with a fault: asked again after a passing fault, never after a limit; else the last forecast (up to 3 hours) is used
FB="$ROOT/fb"; mkdir -p "$FB"; cat > "$FB/r.php" <<'P'
<?php $n = (int)@file_get_contents(__DIR__ . '/n') + 1; file_put_contents(__DIR__ . '/n', $n);
$bad = (int)($_GET['bad'] ?? 0); if ($n <= $bad) { http_response_code((int)$_GET['code']); exit('x'); } echo '{"ok":1}';
P
php -S 127.0.0.1:8791 "$FB/r.php" >/dev/null 2>&1 & SRV=$!; trap 'kill $SRV 2>/dev/null; rm -rf "$ROOT"' EXIT; sleep 1
ask() { rm -f "$FB/n"; env -u MM_TEST_HTTP_DIR php -r 'require "alerts_lib.php"; echo mm_http_json("http://127.0.0.1:8791/?bad='"$1"'&code='"$2"'", 5, '"$3"') ? "ok" : "none";'; echo " $(cat "$FB/n")"; }
check "503 once: the second try answers" "$(ask 1 503 '[0,0]')" "ok 2"
check "503 always: three tries, then none" "$(ask 9 503 '[0,0]')" "none 3"
check "429 (limit): not asked again" "$(ask 9 429 '[0,0]')" "none 1"
check "without waits: asked once, as before" "$(ask 9 503 '[]')" "none 1"
rm -f "$FB/n"; check "at most 4 repeats in one run" "$(env -u MM_TEST_HTTP_DIR php -r 'require "alerts_lib.php"; for($i=0;$i<5;$i++) mm_http_json("http://127.0.0.1:8791/?bad=99&code=503", 5, [0,0]);'; cat "$FB/n")" 9
fx "now"; HF="$ROOT/multimodel-data/$(php -r 'echo sha1("hourly2_32.4_34.9");').json"; HRS='require "alerts_lib.php"; $h=mm_hourly(32.4,34.9); echo $h && mm_hour_index($h) >= 0 ? "yes" : "none";'
check "forecast read and kept" "$(php -r "$HRS")" yes
mv "$FX/api.open-meteo.com.json" "$FX/off"; touch -d '100 minutes ago' "$HF"
check "source down: the forecast of 100 minutes ago is used" "$(php -r "$HRS")" yes
touch -d '4 hours ago' "$HF"; check "source down: a forecast of 4 hours ago is not used" "$(php -r "$HRS")" none
mv "$FX/off" "$FX/api.open-meteo.com.json"
check "station cache file is api.php's key" "$(ls "$ROOT/multimodel-cache/$(php -r 'echo sha1("ims_45");').json" >/dev/null 2>&1 && echo yes || echo no)" yes
cat "$ROOT/multimodel-data/alerts.log" | grep rain | tail -5
if [ $fail = 0 ]; then echo "ALL OK"; else echo "SOME FAILED"; exit 1; fi
