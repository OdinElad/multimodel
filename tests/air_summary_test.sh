#!/bin/sh
# Stage 3: dust and air quality, pollen and UV lines in the evening and morning summaries (no network, saved answers).
# Usage: sh tests/air_summary_test.sh   (needs php-cli with sqlite and python3)
set -e
ROOT=$(mktemp -d); W="$ROOT/public_html/weather"; FX="$ROOT/fx"; mkdir -p "$W" "$FX" "$ROOT/multimodel-data"
cp "$(dirname "$0")"/../server/*.php "$(dirname "$0")"/../server/rules.json "$W/"
trap 'rm -rf "$ROOT"' EXIT
TZ=Asia/Jerusalem python3 - "$FX" <<'P'
import json,sys,datetime
fx=sys.argv[1];M='ecmwf_ifs025,gfs_seamless,icon_seamless,ukmo_seamless,meteofrance_seamless'.split(',')
d0=datetime.date.today();days=[str(d0+datetime.timedelta(i)) for i in range(-1,3)]
daily={'time':days[1:]}
hourly={'time':[d+'T%02d:00'%h for d in days for h in range(24)]}
for k,m in enumerate(M):
  daily['temperature_2m_min_'+m]=[8,8,8];daily['temperature_2m_max_'+m]=[18,18,18]
  daily['wind_gusts_10m_max_'+m]=[30,30,30];daily['precipitation_sum_'+m]=[0,0,0]      # calm: no unusual-weather event
  hourly['precipitation_'+m]=[0]*96
  # UV: today peak 5, tomorrow peak 9 (median of the models; one model wildly off is ignored)
  hourly['uv_index_'+m]=[(5 if 24<=i<48 else 9 if i>=48 else 0)*(1 if 10<=i%24<=14 else 0)+(20 if k==4 and i%24==12 else 0) for i in range(96)]
json.dump({'timezone':'Asia/Jerusalem','utc_offset_seconds':7200,'daily':daily,'hourly':hourly},open(fx+'/api.open-meteo.com.json','w'))
c0=datetime.date(2009,12,25);N=(datetime.date(2025,1,7)-c0).days+1
json.dump({'daily':{'time':[str(c0+datetime.timedelta(i)) for i in range(N)],'temperature_2m_min':[8+i%5 for i in range(N)],'temperature_2m_max':[18+i%5 for i in range(N)]}},open(fx+'/archive-api.open-meteo.com.json','w'))
n=1500;hd={'time':['2020-01-01']*n}
for m in M: hd['wind_gusts_10m_max_'+m]=[30+i%20 for i in range(n)];hd['precipitation_sum_'+m]=[i%7 for i in range(n)]
json.dump({'daily':hd},open(fx+'/historical-forecast-api.open-meteo.com.json','w'))
# Air: today clean (dust 30, AQI 25), tomorrow dust 260 and olive pollen 120 (high), grass 3 (low)
at=[d+'T%02d:00'%h for d in days[1:] for h in range(24)]
air={'time':at,'european_aqi':[25 if i<24 else 70 for i in range(72)],'us_aqi':[30]*72,'dust':[30 if i<24 else 260 for i in range(72)],
     'olive_pollen':[0 if i<24 else 120 for i in range(72)],'grass_pollen':[3]*72,'birch_pollen':[None]*72,'alder_pollen':[None]*72,'mugwort_pollen':[0]*72,'ragweed_pollen':[0]*72}
json.dump({'utc_offset_seconds':7200,'hourly':air},open(fx+'/air-quality-api.open-meteo.com.json','w'))
P
cd "$W"
export MM_TEST_HTTP_DIR="$FX" MM_TEST_PUSH=1
DB="$ROOT/multimodel-data/subscriptions.sqlite"
php -r 'require "alerts_lib.php"; mm_db();'
fail=0; check() { if [ "$2" = "$3" ]; then echo "ok   $1"; else echo "FAIL $1 (got $2, want $3)"; fail=1; fi; }
php -r '$d=new PDO("sqlite:'"$DB"'");$s=$d->prepare("INSERT INTO subs (endpoint,p256dh,auth,lat,lon,name,lang,tz,created,updated,eve,morn,topics) VALUES (?,?,?,32.47,34.97,?,?,?,?,?,?,?,?)");
  $s->execute(["https://x/air","p","a","פרדס חנה","he","Asia/Jerusalem",time(),time(),1,1,json_encode(["dust","pollen","uv"])]);
  $s->execute(["https://x/en","p","a","Pardes Hanna","en","Asia/Jerusalem",time(),time(),1,0,json_encode(["uv"])]);
  $s->execute(["https://x/plain","p","a","Pardes Hanna","en","Asia/Jerusalem",time(),time(),1,0,json_encode(["laundry"])]);'
OUT=$(php alerts_cron.php --force)
AIR=$(echo "$OUT" | grep 'TEST PUSH to https://x/air' || true)
check "evening: one message for the air subscriber" "$(echo "$OUT" | grep -c 'TEST PUSH to https://x/air' || true)" 1
echo "$AIR" | grep -q 'מחר ב' && echo "ok   title: tomorrow, in Hebrew" || { echo "FAIL title: $AIR"; fail=1; }
echo "$AIR" | grep -q 'אובך: צפוי ריכוז אבק גבוה, עד 260' && echo "ok   dust line with tomorrow's peak (260)" || { echo "FAIL dust line: $AIR"; fail=1; }
check "dust line replaces the air-quality line (one air line)" "$(echo "$AIR" | grep -c 'איכות אוויר' || true)" 0
echo "$AIR" | grep -q 'אבקנים: רמה גבוהה של זית\.' && echo "ok   pollen line: olive high, grass (low) left out" || { echo "FAIL pollen line: $AIR"; fail=1; }
echo "$AIR" | grep -q 'קרינת UV: גבוהה מאוד, עד 9\.' && echo "ok   UV line: median peak 9, the outlier model ignored" || { echo "FAIL uv line: $AIR"; fail=1; }
echo "$OUT" | grep 'TEST PUSH to https://x/en' | grep -q 'UV index: very high, up to 9' && echo "ok   English UV line" || { echo "FAIL en"; echo "$OUT"; fail=1; }
check "laundry-only subscriber, dry days: nothing sent" "$(echo "$OUT" | grep -c 'TEST PUSH to https://x/plain' || true)" 0
# morning (today): clean air, UV 5: nothing to say
OUT=$(php alerts_cron.php --force-morning)
check "morning: clean air and UV 5 today, nothing sent" "$(echo "$OUT" | grep -c 'TEST PUSH' || true)" 0
# unit checks
check "poor air without dust gives the air-quality line" "$(php -r 'require "alerts_lib.php"; $a=["time"=>["2026-12-16T10:00"],"dust"=>[20],"european_aqi"=>[75]]; echo mm_topic_dust(["lang"=>"en"],"tomorrow",["air"=>$a,"date"=>"2026-12-16"]);')" "🌫️ Air quality: poor, by the forecast."
check "US AQI used only where there is no European AQI" "$(php -r 'require "alerts_lib.php"; $a=["time"=>["2026-12-16T10:00"],"dust"=>[null],"european_aqi"=>[null],"us_aqi"=>[160]]; echo mm_topic_dust(["lang"=>"en"],"tomorrow",["air"=>$a,"date"=>"2026-12-16"]);')" "🌫️ Air quality: poor, by the forecast."
check "very high pollen wording" "$(php -r 'require "alerts_lib.php"; $a=["time"=>["2026-12-16T10:00"],"grass_pollen"=>[250],"olive_pollen"=>[100]]; echo mm_topic_pollen(["lang"=>"en"],"tomorrow",["air"=>$a,"date"=>"2026-12-16"]);')" "🌾 Pollen: very high level of Olive, Grass."
check "extreme UV wording" "$(php -r 'require "alerts_lib.php"; $h=["time"=>["2026-12-16T12:00"],"uv"=>["a"=>[11.4],"b"=>[11.6],"c"=>[12]]]; echo mm_topic_uv(["lang"=>"en"],"tomorrow",["hourly"=>$h,"date"=>"2026-12-16"]);')" "🔆 UV index: extreme, up to 12."
check "UV from a single model (only GFS has uv_index)" "$(php -r 'require "alerts_lib.php"; $h=["time"=>["2026-12-16T12:00"],"uv"=>["gfs_seamless"=>[9.2],"icon_seamless"=>[null]]]; echo mm_topic_uv(["lang"=>"en"],"tomorrow",["hourly"=>$h,"date"=>"2026-12-16"]);')" "🔆 UV index: very high, up to 9."
check "air data not fetched without an air topic" "$(php -r 'require "alerts_lib.php"; $c=mm_summary_ctx(["date"=>"2026-12-16"],["topics"=>json_encode(["laundry"])],32.5,35.0); echo $c["air"]===null?"none":"fetched";')" none
check "every new text in 14 languages" "$(php -r 'require "alerts_lib.php"; $T=mm_texts(); $n=0; foreach(["dustLn","aqLn","polLn","polLnVH","uvLnVH","uvLnEx","pol_olive","pol_grass","pol_birch","pol_alder","pol_mugwort","pol_ragweed"] as $k) if(count(array_filter($T[$k]??[]))===14)$n++; echo $n;')" 12
if [ $fail = 0 ]; then echo "ALL OK"; else echo "SOME FAILED"; exit 1; fi
