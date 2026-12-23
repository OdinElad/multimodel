#!/usr/bin/env python3
"""Builds index.html from src/. Run: python3 build.py"""
from pathlib import Path
S = Path(__file__).parent / 'src'
r = lambda n: (S / n).read_text(encoding='utf-8')
import json
# Shared thresholds and topics: the same file the server reads, so a card and a notification never disagree.
_rules = json.loads((Path(__file__).parent / 'server' / 'rules.json').read_text(encoding='utf-8'))
_rules.pop('_about', None)
RULES_JS = 'const RULES=' + json.dumps(_rules, ensure_ascii=False, separators=(',', ':')) + ';\n'
parts = [r('top.html'), '<style>\n', r('style.css'), '</style>\n', r('body.html'), '<script>\n',
         r('i18n.js'), r('i18n_v2.js'), r('i18n_v3.js'), r('cities.js'), r('geo.js'), r('calc.js'), RULES_JS, r('insights.js'), r('daylife.js'), r('radar.js'), r('layers.js'), r('v2.js'), r('app.js'), r('bottom.html')]
import datetime
out = ''.join(parts).replace('__BUILD__', datetime.datetime.now(datetime.timezone.utc).strftime('%Y-%m-%d'))
(Path(__file__).parent / 'index.html').write_text(out, encoding='utf-8')
print('index.html', len(out.encode()), 'bytes')
# version.json: what the open app compares itself with (a few bytes instead of downloading the page again)
import re
_ver = re.search(r"APP_VER='([^']+)'", out).group(1)
(Path(__file__).parent / 'version.json').write_text(json.dumps({'v': _ver}) + '\n', encoding='utf-8')

# Guard: on 30.11.2026 sw.js was committed empty by mistake, which silently stopped every notification
# (the push arrived but nothing showed it). Refuse to build if the service worker lost its push handler.
_sw = (Path(__file__).parent / 'sw.js').read_text(encoding='utf-8')
# Guard: every ready card and notification topic sits in exactly one group of the settings screen.
for _what, _grp in (('cards', 'card_groups'), ('topics', 'topic_groups')):
    _in = sorted(x for g in _rules[_grp].values() for x in g)
    _ready = sorted(k for k, v in _rules[_what].items() if v.get('ready'))
    assert _in == _ready, f'{_grp} in rules.json does not match the ready {_what}: {set(_in) ^ set(_ready) or "an id appears twice"}'
assert "addEventListener('push'" in _sw and 'showNotification' in _sw, 'sw.js is missing its push handler: notifications would not show'
