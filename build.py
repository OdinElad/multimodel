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
         r('i18n.js'), r('i18n_v2.js'), r('cities.js'), r('geo.js'), r('calc.js'), RULES_JS, r('insights.js'), r('daylife.js'), r('v2.js'), r('app.js'), r('bottom.html')]
import datetime
out = ''.join(parts).replace('__BUILD__', datetime.datetime.now(datetime.timezone.utc).strftime('%Y-%m-%d'))
(Path(__file__).parent / 'index.html').write_text(out, encoding='utf-8')
print('index.html', len(out.encode()), 'bytes')

# Guard: on 30.11.2026 sw.js was committed empty by mistake, which silently stopped every notification
# (the push arrived but nothing showed it). Refuse to build if the service worker lost its push handler.
_sw = (Path(__file__).parent / 'sw.js').read_text(encoding='utf-8')
assert "addEventListener('push'" in _sw and 'showNotification' in _sw, 'sw.js is missing its push handler: notifications would not show'
