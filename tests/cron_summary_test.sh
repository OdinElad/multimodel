#!/bin/sh
# Local test of the evening and morning summaries in server/alerts_cron.php, with saved Open-Meteo answers (no network).
# Usage: sh tests/cron_summary_test.sh   (needs php-cli with sqlite and python3)
set -e
ROOT=$(mktemp -d); W="$ROOT/public_html/weather"; FX="$ROOT/fx"; mkdir -p "$W" "$FX"
cp "$(dirname "$0")"/../server/*.php "$(dirname "$0")"/../server/rules.json "$W/"
trap 'rm -rf "$ROOT"' EXIT
TZ=Europe/Rome python3 - "$FX" <<'P'
import json,sys,datetime
fx=sys.argv[1];M='ecmwf_ifs025,gfs_seamless,icon_seamless,ukmo_seamless,meteofrance_seamless'.split(',')
d0=datetime.date.today();days=[str(d0+datetime.timedelta(i)) for i in range(3)]
daily={'time':days}
for m in M:
  daily['temperature_2m_min_'+m]=[8,8,8];daily['temperature_2m_max_'+m]=[18,18,18]
  daily['wind_gusts_10m_max_'+m]=[100,30,30];daily['precipitation_sum_'+m]=[0,0,0]   # today: extreme wind, tomorrow: calm
json.dump({'timezone':'Europe/Rome','daily':daily},open(fx+'/api.open-meteo.com.json','w'))
c0=datetime.date(2009,12,25);N=(datetime.date(2025,1,7)-c0).days+1
json.dump({'daily':{'time':[str(c0+datetime.timedelta(i)) for i in range(N)],'temperature_2m_min':[8+i%5 for i in range(N)],'temperature_2m_max':[18+i%5 for i in range(N)]}},open(fx+'/archive-api.open-meteo.com.json','w'))
n=1500;hd={'time':['2020-01-01']*n}
for m in M: hd['wind_gusts_10m_max_'+m]=[30+i%20 for i in range(n)];hd['precipitation_sum_'+m]=[i%7 for i in range(n)]
json.dump({'daily':hd},open(fx+'/historical-forecast-api.open-meteo.com.json','w'))
P
cd "$W"
export MM_TEST_HTTP_DIR="$FX" MM_TEST_PUSH=1
DB="$ROOT/multimodel-data/subscriptions.sqlite"
# an older database (no daily-life columns) must be upgraded in place
mkdir -p "$ROOT/multimodel-data"
php -r '$d=new PDO("sqlite:'"$DB"'");$d->exec("CREATE TABLE subs (endpoint TEXT PRIMARY KEY, p256dh TEXT NOT NULL, auth TEXT NOT NULL, lat REAL NOT NULL, lon REAL NOT NULL, name TEXT, lang TEXT, imperial INTEGER DEFAULT 0, tz TEXT, created INTEGER, updated INTEGER, last_checked TEXT, last_sent TEXT, last_test INTEGER DEFAULT 0, fails INTEGER DEFAULT 0)");'
sql() { php -r '$d=new PDO("sqlite:'"$DB"'");$r=$d->query("'"$1"'");echo $r?$r->fetchColumn():"";'; }
php -r 'require "alerts_lib.php"; mm_db();'
fail=0; check() { if [ "$2" = "$3" ]; then echo "ok   $1"; else echo "FAIL $1 (got $2, want $3)"; fail=1; fi; }
check "old database upgraded (morn column exists)" "$(sql "select count(*) from pragma_table_info('subs') where name in ('topics','eve','morn','qf','qt','last_morning')")" 6
T=$(date +%s)
php -r '$d=new PDO("sqlite:'"$DB"'");$s=$d->prepare("INSERT INTO subs (endpoint,p256dh,auth,lat,lon,name,lang,tz,created,updated,eve,morn) VALUES (?,?,?,41.9,12.5,?,?,?,?,?,?,?)");
  $s->execute(["https://x/am","p","a","Roma","he","Europe/Rome",time(),time(),1,1]);
  $s->execute(["https://x/eve","p","a","Roma","en","Europe/Rome",time(),time(),1,0]);
  $s->execute(["https://x/none","p","a","Roma","en","Europe/Rome",time(),time(),0,0]);'
OUT=$(php alerts_cron.php --force-morning)
echo "$OUT" | grep -q "TEST PUSH to https://x/am: רוחות חזקות במיוחד היום ברומא\|TEST PUSH to https://x/am: רוחות חזקות במיוחד היום בRoma" && echo "ok   morning: today's extreme wind sent in Hebrew" || { echo "FAIL morning send"; echo "$OUT"; fail=1; }
check "morning: only the subscriber with the morning switch" "$(echo "$OUT" | grep -c 'TEST PUSH')" 1
check "morning: marked as sent (no repeat)" "$(sql "select count(*) from sent_log where endpoint='https://x/am' and k like 'ext-wind-%' and ch='morn'")" 1
OUT=$(php alerts_cron.php --force-morning)
check "morning: second run the same day sends nothing" "$(echo "$OUT" | grep -c 'TEST PUSH' || true)" 0
# an event already sent the evening before is not repeated in the morning
php -r '$d=new PDO("sqlite:'"$DB"'");$d->exec("UPDATE subs SET last_morning=NULL");$d->exec("UPDATE sent_log SET ch=\"eve\"");'
OUT=$(php alerts_cron.php --force-morning)
check "morning: event already sent in the evening is not repeated" "$(echo "$OUT" | grep -c 'TEST PUSH' || true)" 0
# evening: tomorrow is calm and no topic is ready yet: nothing is sent, even with the evening switch on
OUT=$(php alerts_cron.php --force)
check "evening: calm tomorrow, nothing to say, nothing sent" "$(echo "$OUT" | grep -c 'TEST PUSH' || true)" 0
# quiet hours and the daily cap (helpers used by the real-time events from stage 1)
check "quiet hours 22-7 at 23:00" "$(php -r 'require "alerts_lib.php"; echo (int)mm_quiet(["qf"=>22,"qt"=>7], new DateTime("2026-12-15 23:00"));')" 1
check "quiet hours 22-7 at 07:00 is over" "$(php -r 'require "alerts_lib.php"; echo (int)mm_quiet(["qf"=>22,"qt"=>7], new DateTime("2026-12-15 07:00"));')" 0
check "quiet hours 13-15 at 14:00" "$(php -r 'require "alerts_lib.php"; echo (int)mm_quiet(["qf"=>13,"qt"=>15], new DateTime("2026-12-15 14:00"));')" 1
check "no quiet hours when from equals to" "$(php -r 'require "alerts_lib.php"; echo (int)mm_quiet(["qf"=>0,"qt"=>0], new DateTime("2026-12-15 03:00"));')" 0
check "daily cap: 6 events allowed, the 7th is not" "$(php -r 'require "alerts_lib.php"; $s=["endpoint"=>"https://x/cap","qf"=>0,"qt"=>0]; $n=new DateTime("2026-12-15 12:00"); $ok=0;
  for($i=0;$i<8;$i++){ if(mm_event_ok($s,"e$i",$n)){ $ok++; mm_mark($s,"e$i","2026-12-15","event"); } } echo $ok;')" 6
check "same event key never twice" "$(php -r 'require "alerts_lib.php"; echo (int)mm_event_ok(["endpoint"=>"https://x/cap","qf"=>0,"qt"=>0],"e0",new DateTime("2026-12-16 12:00"));')" 0
check "topics default for an older subscriber" "$(php -r 'require "alerts_lib.php"; echo implode(",",mm_sub_topics(["topics"=>null]));')" "rain_start,rain_stop,laundry_in,laundry"
if [ $fail = 0 ]; then echo "ALL OK"; else echo "SOME FAILED"; exit 1; fi
