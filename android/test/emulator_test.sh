#!/bin/bash
# Emulator test for the app's own location (2.1.7). Runs on GitHub Actions (android-test.yml).
# The debug APK logs the URL it opens ("Tahazit: launch ..."); each case checks the fragment in it.
set -u
PKG=io.github.odinelad.multimodel
APK=android/app/build/outputs/apk/debug/app-debug.apk
# 2.10.0 -> 2100000, the same rule as in android/app/build.gradle (the last two digits are androidRev)
NEW_CODE=$(python3 -c "import json;a,b,c=map(int,json.load(open('version.json'))['v'].split('.'));print((a*10000+b*100+c))")
FAIL=0
API=$(adb shell getprop ro.build.version.sdk | tr -d '\r')
echo "API $API"

# --- Update over the release that testers have now (OLD_APK, built from its commit in the workflow) ---
SHOTS=${SHOTS:-/tmp/shots}; mkdir -p "$SHOTS"
# Chrome without its first-run screens, and trusting the debug signature, so the app opens as it does from Google Play
adb root >/dev/null 2>&1; sleep 3; adb wait-for-device
echo '_ --disable-fre --no-first-run --no-default-browser-check --disable-digital-asset-link-verification-for-url="https://odinelad.github.io"' > /tmp/chrome-flags
adb push /tmp/chrome-flags /data/local/tmp/chrome-command-line >/dev/null
adb shell am set-debug-app --persistent com.android.chrome 2>/dev/null
adb shell cmd overlay enable com.android.internal.systemui.navbar.threebutton 2>/dev/null
shot() { # NAME: opens the app from its icon and keeps a picture of the screen
  adb shell am force-stop com.android.chrome; adb shell am force-stop $PKG
  adb shell am start -n $PKG/.EntryActivity >/dev/null; sleep 40
  adb exec-out screencap -p > "$SHOTS/$1-api$API.png"
  # Color of the system bars: the pixel at the left edge, near the bottom and at the top
  adb exec-out screencap > /tmp/raw; BARS=$(python3 - <<'PY'
import struct
d=open('/tmp/raw','rb').read(); w,h=struct.unpack('<II',d[:8]); o=len(d)-w*h*4
px=lambda x,y:'#%02X%02X%02X'%tuple(d[o+(y*w+x)*4:][:3])
print('top',px(3,3),'bottom',px(3,h-4))
PY
)
  echo "  $1: bars: $BARS"
  echo "  $1: on top: $(adb shell dumpsys activity activities | grep -E 'ResumedActivity' | head -1 | tr -d '\r')"
}
ver() { adb shell dumpsys package $PKG | grep -oE 'versionCode=[0-9]+|versionName=[0-9.]+' | tr '\n' ' '; }
if [ -n "${OLD_APK:-}" ]; then
  echo "== update from the previous release"
  adb install -r -g "$OLD_APK" || { echo "old install failed"; exit 1; }
  echo "  before: $(ver)"
  adb shell cmd uimode night no >/dev/null; shot old-light
  adb shell cmd uimode night yes >/dev/null; shot old-dark
  adb shell run-as $PKG ls shared_prefs | tr '\n' ' '; echo
fi
adb install -r -g "$APK" || { echo "install failed"; exit 1; }
if [ -n "${OLD_APK:-}" ]; then
  echo "  after: $(ver)"
  [ "$(ver)" != "" ] && adb shell dumpsys package $PKG | grep -qE "versionCode=${NEW_CODE}[0-9]{2} " && echo "  PASS updated in place" || { echo "  FAIL not updated"; FAIL=1; }
  shot new-dark
  if [ "$API" -ge 30 ]; then [ "$BARS" = "top #070B16 bottom #070B16" ] && echo "  PASS bars in the app's color" || { echo "  FAIL bars: $BARS"; FAIL=1; }; fi
  adb shell cmd uimode night no >/dev/null; shot new-light
fi

# --- Nothing of the app is kept in Android's backup (2.1.8) ---
echo "== backup"
adb shell bmgr enable true >/dev/null 2>&1
B=$(adb shell bmgr backupnow $PKG 2>&1 | tr -d '\r'); echo "$B" | sed 's/^/  /'
if adb shell dumpsys package $PKG | grep -E 'pkgFlags|^ *flags=' | grep -q ALLOW_BACKUP; then echo "  FAIL backup allowed"; FAIL=1; else echo "  PASS backup off"; fi

loc_on() {
  adb shell cmd location set-location-enabled true 2>/dev/null
  adb shell settings put secure location_providers_allowed +gps 2>/dev/null
  adb shell settings put secure location_providers_allowed +network 2>/dev/null
}
loc_off() {
  adb shell cmd location set-location-enabled false 2>/dev/null
  adb shell settings put secure location_providers_allowed -gps 2>/dev/null
  adb shell settings put secure location_providers_allowed -network 2>/dev/null
}
fix() { for i in 1 2 3; do adb emu geo fix 34.8612 32.3291 >/dev/null; sleep 1; done; }

# Taps a button whose text matches (uiautomator), used for Google's "turn on location" dialog
tap_text() {
  adb shell uiautomator dump /sdcard/ui.xml >/dev/null 2>&1
  local xml; xml=$(adb shell cat /sdcard/ui.xml 2>/dev/null)
  local b; b=$(echo "$xml" | tr '>' '\n' | grep -iE "text=\"($1)\"" | grep -oE 'bounds="\[[0-9]+,[0-9]+\]\[[0-9]+,[0-9]+\]"' | head -1)
  [ -z "$b" ] && return 1
  local n; n=($(echo "$b" | grep -oE '[0-9]+'))
  adb shell input tap $(( (n[0]+n[2])/2 )) $(( (n[1]+n[3])/2 ))
  echo "  tapped: $1"
}

# run_case NAME START_CMD EXPECT_REGEX [ACTION_WHILE_WAITING]
run_case() {
  local name=$1 start=$2 expect=$3 action=${4:-}
  if [ -z "${KEEP:-}" ]; then # KEEP=1: the app stays open, as when "detect" is tapped again on the page
    adb shell am force-stop com.android.chrome # the page's own window belongs to Chrome and outlives the app
    adb shell am force-stop $PKG
    adb shell input keyevent KEYCODE_HOME
  fi
  sleep 1
  adb logcat -c
  # A marker per case: only lines after it count (logcat -c is not always done in time on older Android)
  local mark="MARK-$RANDOM-$RANDOM"
  adb shell log -t Tahazit -p i "$mark"
  echo "== $name"
  adb shell $start >/dev/null
  local line=""
  for i in $(seq 1 40); do
    sleep 1
    line=$(adb logcat -d -s Tahazit:I | sed -n "/$mark/,\$p" | grep "launch " | tail -1)
    [ -n "$line" ] && break
    if [ -n "$action" ] && [ $((i % 3)) -eq 0 ]; then eval "$action"; fi
  done
  echo "  $line"
  if echo "$line" | grep -qE "$expect"; then echo "  PASS"; else echo "  FAIL (expected $expect)"; FAIL=1; adb shell uiautomator dump /sdcard/ui.xml >/dev/null 2>&1; adb shell cat /sdcard/ui.xml | tr '>' '\n' | grep -oE 'text="[^"]+"' | head -20; fi
  if adb logcat -d | grep -A12 "FATAL EXCEPTION" | grep -qE "odinelad.multimodel\.(LocFetcher|LocationActivity|LauncherActivity)"; then
    echo "  CRASH in our code:"; adb logcat -d | grep -A25 "FATAL EXCEPTION"; FAIL=1
  fi
}

ACCEPT='tap_text "Turn on|OK|Agree|Allow|While using the app|Allow only while using the app|Only this time"'

# 1. Button, permission granted, location on: position rounded to 2 decimals
loc_on; fix
run_case "button ok" "am start -a android.intent.action.VIEW -d tahazit://location" "#loc=32\.33,34\.86&via=btn&d=.*perm:fine" "$ACCEPT"

# 2. Icon start: fresh fix passed on open
fix
run_case "icon open ok" "am start -n $PKG/.EntryActivity" "#loc=32\.33,34\.86&via=open"

# 3. Location off, icon start: no wait, reported as off
loc_off; sleep 2
run_case "icon open off" "am start -n $PKG/.EntryActivity" "#locerr=off&via=open"

# 4. Location off, button: Google's dialog appears; tapping "turn on" must lead to a position
run_case "button off -> dialog -> on" "am start -a android.intent.action.VIEW -d tahazit://location" "#loc=32\.33,34\.86&via=btn.*set:ask" "fix >/dev/null; $ACCEPT"
loc_on

# 5. Location off, button, dialog refused (back): reported as off
loc_off; sleep 2
run_case "button off -> refused" "am start -a android.intent.action.VIEW -d tahazit://location" "#locerr=off&via=btn" "adb shell input keyevent KEYCODE_BACK"
loc_on; fix

# 6. Permission revoked, button: Android's dialog, allowing it leads to a position
adb shell pm revoke $PKG android.permission.ACCESS_FINE_LOCATION
adb shell pm revoke $PKG android.permission.ACCESS_COARSE_LOCATION
adb shell pm clear-permission-flags $PKG android.permission.ACCESS_FINE_LOCATION user-set user-fixed 2>/dev/null
adb shell pm clear-permission-flags $PKG android.permission.ACCESS_COARSE_LOCATION user-set user-fixed 2>/dev/null
adb shell run-as $PKG rm -f shared_prefs/tahazit.xml 2>/dev/null
run_case "button no permission -> allow" "am start -a android.intent.action.VIEW -d tahazit://location" "#loc=32\.33,34\.86&via=btn.*ask" "fix >/dev/null; $ACCEPT"

# 7. Permission revoked, button, refused: reported as denied
adb shell pm revoke $PKG android.permission.ACCESS_FINE_LOCATION
adb shell pm revoke $PKG android.permission.ACCESS_COARSE_LOCATION
adb shell pm clear-permission-flags $PKG android.permission.ACCESS_FINE_LOCATION user-set user-fixed 2>/dev/null
adb shell pm clear-permission-flags $PKG android.permission.ACCESS_COARSE_LOCATION user-set user-fixed 2>/dev/null
adb shell run-as $PKG rm -f shared_prefs/tahazit.xml 2>/dev/null
run_case "button no permission -> refused" "am start -a android.intent.action.VIEW -d tahazit://location" "#locerr=denied&via=btn" "tap_text \"Don.t allow|Deny|DENY\""

# 8. As on a phone: open from the icon, then tap "detect" twice without closing the app
adb shell pm grant $PKG android.permission.ACCESS_FINE_LOCATION
adb shell pm grant $PKG android.permission.ACCESS_COARSE_LOCATION
loc_on; fix
run_case "open, then detect" "am start -n $PKG/.EntryActivity" "&via=open"
sleep 15; fix
tasks() { adb shell dumpsys activity activities | grep -E "Task\{|\* Task|Hist|realActivity|intent=\{" | grep -iE "tahazit|multimodel|chrome" | head -8 | cut -c1-200 | sed 's/^/    /'; }
tasks
KEEP=1 run_case "detect, first tap" "am start -a android.intent.action.VIEW -d tahazit://location" "#loc=32\.33,34\.86&via=btn" "$ACCEPT"
sleep 15; fix; tasks
KEEP=1 run_case "detect, second tap" "am start -a android.intent.action.VIEW -d tahazit://location" "#loc=32\.33,34\.86&via=btn" "$ACCEPT"

echo
[ $FAIL -eq 0 ] && echo "ALL PASS" || echo "SOME FAILED"


# TEMP
for f in $SHOTS/*.png; do echo "SHOT $(basename $f) $(python3 -c "import base64,sys;print(base64.b64encode(open(sys.argv[1],\"rb\").read()).decode())" $f)"; done
exit $FAIL
