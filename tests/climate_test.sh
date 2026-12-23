#!/bin/sh
# The yearly climate of a cell (server/alerts_lib.php mm_climate): one request for all 15 years, the same numbers as the old 15 requests per date.
# Usage: sh tests/climate_test.sh   (needs php-cli and python3; no network)
set -e
ROOT=$(mktemp -d); W="$ROOT/public_html/weather"; FX="$ROOT/fx"; mkdir -p "$W" "$FX" "$ROOT/multimodel-data"
cp "$(dirname "$0")"/../server/*.php "$(dirname "$0")"/../server/rules.json "$W/"
trap 'rm -rf "$ROOT"' EXIT
python3 - "$FX" <<'P'
import json,sys,datetime,math,random
random.seed(5);c=datetime.date(2009,12,25);n=(datetime.date(2025,1,7)-c).days+1;t=[c+datetime.timedelta(i) for i in range(n)]
lo=[round(12-8*math.cos(2*math.pi*(d.timetuple().tm_yday-20)/365)+random.gauss(0,3),1) for d in t];hi=[round(x+9+random.gauss(0,2),1) for x in lo]
lo[400]=None
json.dump({'daily':{'time':[str(d) for d in t],'temperature_2m_min':lo,'temperature_2m_max':hi}},open(sys.argv[1]+'/archive-api.open-meteo.com.json','w'))
P
cd "$W"; export MM_TEST_HTTP_DIR="$FX"
php -r '
require "alerts_lib.php"; $bad=0; function ok($c,$m){global $bad; echo $c?"ok   ":"FAIL ",$m,"\n"; if(!$c)$bad=1;}
$D=json_decode(file_get_contents(getenv("MM_TEST_HTTP_DIR")."/archive-api.open-meteo.com.json"),true)["daily"];$at=array_flip($D["time"]);
// the calculation as it was until 2.6.0: 15 windows around one date
function old($D,$at,$date){[$y0,$m,$d]=array_map("intval",explode("-",$date));$a=[];$b=[];for($y=2010;$y<=2024;$y++){$dd=($m===2&&$d===29&&!checkdate(2,29,$y))?28:$d;$c=mktime(12,0,0,$m,$dd,$y);
  for($i=$at[date("Y-m-d",$c-7*86400)];$i<=$at[date("Y-m-d",$c+7*86400)];$i++){if(is_numeric($D["temperature_2m_min"][$i]))$a[]=(float)$D["temperature_2m_min"][$i];if(is_numeric($D["temperature_2m_max"][$i]))$b[]=(float)$D["temperature_2m_max"][$i];}}
  return ["min_p02"=>mm_percentile($a,0.02),"min_mean"=>array_sum($a)/count($a),"max_p98"=>mm_percentile($b,0.98),"max_mean"=>array_sum($b)/count($b),"n"=>count($a)];}
foreach(["2026-12-24","2027-01-01","2026-12-31","2028-02-29","2027-02-28","2026-07-15","2026-03-27"] as $q){$x=mm_climate(32.47,34.97,$q);$o=old($D,$at,$q);$w=0;foreach($o as $k=>$v)$w=max($w,abs($v-($x[$k]??1e9)));ok($w<0.001,"$q: the same thresholds as before (".round($x["min_p02"],1)." / ".round($x["max_p98"],1).", ".$x["n"]." days)");}
rename(getenv("MM_TEST_HTTP_DIR")."/archive-api.open-meteo.com.json",getenv("MM_TEST_HTTP_DIR")."/gone");
ok(mm_climate(32.51,35.02,"2026-08-08")!==null,"another day and a neighbour in the same cell: from the saved year, no request");
ok(mm_climate(41.9,12.5,"2026-08-08")===null,"another cell while the archive is down: no climate, no crash");
rename(getenv("MM_TEST_HTTP_DIR")."/gone",getenv("MM_TEST_HTTP_DIR")."/archive-api.open-meteo.com.json");
ok(mm_climate(41.9,12.5,"2026-08-08")!==null,"and it is asked again the next time (a failure is not kept)");
$F=fn($k)=>is_file(mm_data_dir()."/".sha1($k).".json");
ok($F("climyear1_32.50_35.00")&&!$F("climyear1_42.00_12.50")&&$F("clim2_42.00_12.50_08-08"),"one long request in a run: the second new cell used the short ones");
ok(mm_climate_year(["time"=>array_slice($D["time"],0,800),"temperature_2m_min"=>array_slice($D["temperature_2m_min"],0,800),"temperature_2m_max"=>array_slice($D["temperature_2m_max"],0,800)])===null,"a cut answer is refused");
echo $bad?"SOME FAILED\n":"ALL OK\n";exit($bad);'
