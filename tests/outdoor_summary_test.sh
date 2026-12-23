#!/bin/sh
# Stage 5: safety alerts (snow, ice on roads, thunderstorms, slick roads after a dry spell) for everyone with alerts on,
# and the summary lines of the outdoor topics (hike, driving, frost, air pressure). No network, saved answers.
# Usage: sh tests/outdoor_summary_test.sh   (needs php-cli with sqlite and python3)
set -e
ROOT=$(mktemp -d); W="$ROOT/public_html/weather"; FX="$ROOT/fx"; mkdir -p "$W" "$FX" "$ROOT/multimodel-data"
cp "$(dirname "$0")"/../server/*.php "$(dirname "$0")"/../server/rules.json "$W/"
trap 'rm -rf "$ROOT"' EXIT
python3 - "$FX" <<'P'
import json,sys,datetime
fx=sys.argv[1];M='ecmwf_ifs025,gfs_seamless,icon_seamless,ukmo_seamless,meteofrance_seamless'.split(',')
off=3600;d0=(datetime.datetime.now(datetime.timezone.utc)+datetime.timedelta(seconds=off)).date()
days=[str(d0+datetime.timedelta(i)) for i in range(-10,3)]   # 10 past days (past_days=10), today, tomorrow, after
T=len(days)*24;TD=10*24;TM=11*24                             # hour index of today 00:00 and tomorrow 00:00
daily={'time':days};hourly={'time':[d+'T%02d:00'%h for d in days for h in range(24)]}
for k,m in enumerate(M):
  daily['temperature_2m_min_'+m]=[8]*13;daily['temperature_2m_max_'+m]=[18]*13;daily['wind_gusts_10m_max_'+m]=[30]*13
  daily['precipitation_sum_'+m]=[0]*11+[5,0]                 # dry 10 days and today, 5 mm tomorrow: first rain
  daily['snowfall_sum_'+m]=[0]*11+[2 if k<4 else 0,0]        # tomorrow: 2 cm snow in 4 of 5 models
  daily['weather_code_'+m]=[3]*11+[95 if k<3 else 63,3]      # tomorrow: thunderstorms in 3 of 5
  t=[];dp=[];p=[];w=[];g=[];pr=[];c=[]
  for i in range(T):
    h=i%24;tom=TM<=i<TM+24
    x=0.0 if tom and 3<=h<7 else 15.0                        # tomorrow 03:00-07:00: 0 degrees, near saturation (rime, fog)
    t.append(x);dp.append(x-0.5 if tom and 3<=h<7 else 8.0)
    p.append(5.0 if tom and 14<=h<16 else 0.0)               # tomorrow 14:00-16:00: heavy rain, 5 mm an hour
    w.append(3.0 if tom and 3<=h<7 else 10.0);g.append(20.0)
    pr.append(1015-(i-TM)*10/23 if tom else 1015.0)           # tomorrow: pressure falls 10 hPa over the day
    c.append(63 if tom and 14<=h<16 else 2)
  for n,a in [('temperature_2m',t),('dew_point_2m',dp),('precipitation',p),('wind_speed_10m',w),('wind_gusts_10m',g),('pressure_msl',pr),('weather_code',c),('uv_index',[0]*T)]:
    hourly[n+'_'+m]=a
json.dump({'timezone':'Europe/Rome','utc_offset_seconds':off,'daily':daily,'hourly':hourly},open(fx+'/api.open-meteo.com.json','w'))
c0=datetime.date(2009,12,25);N=(datetime.date(2025,1,7)-c0).days+1
json.dump({'daily':{'time':[str(c0+datetime.timedelta(i)) for i in range(N)],'temperature_2m_min':[8+i%5 for i in range(N)],'temperature_2m_max':[18+i%5 for i in range(N)]}},open(fx+'/archive-api.open-meteo.com.json','w'))
n=1500;hd={'time':['2020-01-01']*n}
for m in M: hd['wind_gusts_10m_max_'+m]=[30+i%20 for i in range(n)];hd['precipitation_sum_'+m]=[i%7 for i in range(n)]
json.dump({'daily':hd},open(fx+'/historical-forecast-api.open-meteo.com.json','w'))
P
cd "$W"
export MM_TEST_HTTP_DIR="$FX" MM_TEST_PUSH=1
DB="$ROOT/multimodel-data/subscriptions.sqlite"
php -r 'require "alerts_lib.php"; mm_db();'
fail=0; check() { if [ "$2" = "$3" ]; then echo "ok   $1"; else echo "FAIL $1 (got $2, want $3)"; fail=1; fi; }
php -r '$d=new PDO("sqlite:'"$DB"'");$s=$d->prepare("INSERT INTO subs (endpoint,p256dh,auth,lat,lon,name,lang,tz,created,updated,eve,morn,topics) VALUES (?,?,?,41.9,12.5,?,?,?,?,?,?,?,?)");
  $s->execute(["https://x/he","p","a","רומא","he","Europe/Rome",time(),time(),1,1,json_encode(["hike","driving","frost","pressure"])]);
  $s->execute(["https://x/en","p","a","Rome","en","Europe/Rome",time(),time(),0,0,json_encode([])]);'
OUT=$(php alerts_cron.php --force)
HE=$(echo "$OUT" | grep 'TEST PUSH to https://x/he' || true); EN=$(echo "$OUT" | grep 'TEST PUSH to https://x/en' || true)
check "evening: one message each" "$(echo "$OUT" | grep -c 'TEST PUSH' || true)" 2
echo "$HE" | grep -q 'שלג מחר ברומא' && echo "ok   title: snow first (most important)" || { echo "FAIL title: $HE"; fail=1; }
echo "$HE" | grep -q 'צפוי שלג, עד כ-2 ס"מ. 4/5' && echo "ok   snow body: 2 cm, 4/5 models" || { echo "FAIL snow: $HE"; fail=1; }
echo "$HE" | grep -q 'חשש לקרח על הכבישים בין 03:00 ל-07:00, טמפרטורה עד 0°C' && echo "ok   ice body: 03:00 to 07:00, 0°C" || { echo "FAIL ice: $HE"; fail=1; }
echo "$HE" | grep -q 'צפויות סופות רעמים. 3/5' && echo "ok   thunder body: 3/5" || { echo "FAIL thunder: $HE"; fail=1; }
echo "$HE" | grep -q 'גשם ראשון אחרי 10 ימים כמעט בלי גשם' && echo "ok   slick roads: first rain after 10 dry days" || { echo "FAIL slick: $HE"; fail=1; }
echo "$HE" | grep -q 'נהיגה: ערפל אפשרי 03:00 עד 07:00, גשם חזק 14:00 עד 16:00\.' && echo "ok   driving line: fog and heavy rain" || { echo "FAIL driving: $HE"; fail=1; }
echo "$HE" | grep -q 'קרה: הלילה צפויה טמפרטורה של 0°C, בסביבות 03:00' && echo "ok   frost line: tonight 0°C at 03:00" || { echo "FAIL frost: $HE"; fail=1; }
echo "$HE" | sed 's/\xe2\x81\xa6\|\xe2\x81\xa9//g' | grep -q 'לחץ אוויר: ירידה חדה של 10 hPa' && echo "ok   pressure line: fall of 10 hPa" || { echo "FAIL pressure: $HE"; fail=1; }
check "no hike line on a stormy day" "$(echo "$HE" | grep -c 'טיול' || true)" 0
echo "$EN" | grep -q 'Snow tomorrow in Rome' && echo "ok   safety sent without any topic and with the evening summary off (English)" || { echo "FAIL en: $EN"; fail=1; }
echo "$EN" | grep -q 'Risk of ice on roads between 03:00 and 07:00' && echo "ok   English ice body" || { echo "FAIL en ice: $EN"; fail=1; }
check "no topic lines for the subscriber without topics" "$(echo "$EN" | grep -c 'Driving\|Frost\|pressure' || true)" 0
# morning (today): the night after today has no frost, today is calm: hike line only; safety about tomorrow is not repeated
OUT=$(php alerts_cron.php --force-morning)
AM=$(echo "$OUT" | grep 'TEST PUSH to https://x/he' || true)
echo "$AM" | grep -q 'טיול: יום יפה, כ-15°C, יבש ורוח נוחה' && echo "ok   morning: hike line for a calm 15° day" || { echo "FAIL hike: $OUT"; fail=1; }
check "morning: no safety event today" "$(echo "$AM" | grep -c 'שלג\|קרח' || true)" 0
# unit checks
U='require "alerts_lib.php"; $h=fn($t,$td,$p)=>["2026-12-16T05:00",["a"=>[$t,$td,$p],"b"=>[$t,$td,$p],"c"=>[9,2,0]]];'
check "ice: wet road at 1 degree" "$(php -r "$U"' echo implode(",",array_column(mm_evaluate_safety(["hours"=>[$h(1,0,0.3)]]),"type"));')" ice
check "no ice at 2 degrees in rain" "$(php -r "$U"' echo count(mm_evaluate_safety(["hours"=>[$h(2,1.8,2)]]));')" 0
check "no ice below zero when dry air (spread 5)" "$(php -r "$U"' echo count(mm_evaluate_safety(["hours"=>[$h(-2,-7,0)]]));')" 0
check "no slick roads when a past day has no data" "$(php -r 'require "alerts_lib.php"; echo count(mm_evaluate_safety(["rains"=>[3,3,3],"prev_rain"=>array_merge([null],array_fill(0,9,0))]));')" 0
check "no slick roads after a wet week" "$(php -r 'require "alerts_lib.php"; echo count(mm_evaluate_safety(["rains"=>[3,3,3],"prev_rain"=>array_merge([4],array_fill(0,9,0))]));')" 0
check "Israel with IMS working: snow and thunder left to IMS, ice and slick kept" "$(php -r 'require "alerts_lib.php"; $f=["mins"=>[8,8,8],"maxs"=>[18,18,18],"snows"=>[2,2,2],"codes"=>[95,95,95],"rains"=>[3,3,3],"prev_rain"=>array_fill(0,10,0),"hours"=>[["2026-12-16T05:00",["a"=>[0,-0.5,0],"b"=>[0,-0.5,0],"c"=>[0,-0.5,0]]]]]; echo implode(",",array_column(mm_day_events($f,null,null,true),"type"));')" ice,slick
check "storm title stays when wind and rain lead" "$(php -r 'require "alerts_lib.php"; echo mm_message([["type"=>"wind","value"=>80,"k"=>3,"n"=>5],["type"=>"rain","value"=>40,"k"=>3,"n"=>5],["type"=>"slick","value"=>40,"days"=>10,"k"=>3,"n"=>5]],["lang"=>"en","name"=>"X"])[0];')" "Storm tomorrow in X"
check "imperial: snow in inches, hours in AM/PM" "$(php -r 'require "alerts_lib.php"; echo mm_message([["type"=>"snow","value"=>5.08,"k"=>3,"n"=>5],["type"=>"ice","value"=>-1,"a"=>"03:00","b"=>"07:00","k"=>3,"n"=>5]],["lang"=>"en","name"=>"X","imperial"=>1])[1];')" "Snow expected, up to about 2.0 in. 3/5 models agree. Risk of ice on roads between 3 AM and 7 AM, temperature down to 30°F. 3/5 models agree."
check "outdoor data not fetched without an outdoor topic" "$(php -r 'require "alerts_lib.php"; $c=mm_summary_ctx(["date"=>"2026-12-16"],["topics"=>json_encode(["laundry"])],41.9,12.5); echo $c["out"]===null?"none":"fetched";')" none
check "every new text in 14 languages" "$(php -r 'require "alerts_lib.php"; $T=mm_texts(); $n=0; foreach(["snowTitle","snowTitleToday","snowBody","iceTitle","iceTitleToday","iceBody","thunderTitle","thunderTitleToday","thunderBody","slickTitle","slickTitleToday","slickBody","hikeLn","drvLn","drvFog","drvRain","drvGust","frostLn","frostNearLn","pressDownLn","pressUpLn"] as $k) if(count(array_filter($T[$k]??[]))===14)$n++; echo $n;')" 21
check "no long dashes in server texts" "$(grep -c '—\|–' alerts_lib.php || true)" 0
[ $fail = 0 ] && echo "ALL OK" || { echo "SOME FAILED"; exit 1; }
