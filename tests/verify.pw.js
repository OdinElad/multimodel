// Playwright check of the accuracy card (2.5.24): the app picks a nearby station, asks api.php?verify=SRC:ID
// (station id only, never the user's position), shows the most accurate model or two tied leaders, and hides
// the card when no station qualifies or the check fails. Run: node tests/verify.pw.js
const { chromium } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path');
const ROOT = path.join(__dirname, '..');
// reuse the forecast fixture of the daily-life test
const src = fs.readFileSync(path.join(__dirname, 'daylife.pw.js'), 'utf8');
const M = ['ecmwf_ifs025', 'gfs_seamless', 'icon_seamless', 'ukmo_seamless', 'meteofrance_seamless'];
eval(src.slice(src.indexOf('function fixture('), src.indexOf('function air(')));
const FX = JSON.stringify(fixture(true));
let failed = 0; const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) failed++; };
const now = () => Math.floor(Date.now() / 1000);
const cand = (o) => Object.assign({ source: 'IMS', id: 178, name: 'En Hahoresh', lat: 32.39, lon: 34.94, dist_km: 4.2, elev: 20, coast_km: 5, temp_c: 15, model_c: 15.5, time: now() - 300 }, o);
const LIST = (a, b) => [{ id: 'ecmwf_ifs025', mae: a, bias: 0.2 }, { id: 'icon_seamless', mae: b, bias: -0.6 }, { id: 'ukmo_seamless', mae: 1.1, bias: 0.9 }, { id: 'meteofrance_seamless', mae: 1.3, bias: -1.1 }, { id: 'gfs_seamless', mae: 1.6, bias: 1.4 }];
let OBS, VER, calls = [];

(async () => {
  const srv = http.createServer((q, s) => {
    let f = decodeURIComponent(q.url.split('?')[0]); if (f === '/') f = '/index.html';
    const p = path.join(ROOT, f); if (!p.startsWith(ROOT) || !fs.existsSync(p)) { s.statusCode = 404; return s.end(); }
    s.setHeader('Content-Type', f.endsWith('.html') ? 'text/html; charset=utf-8' : 'application/octet-stream'); s.end(fs.readFileSync(p));
  }).listen(0);
  const base = 'http://127.0.0.1:' + srv.address().port;
  const br = await chromium.launch();
  const run = async (locale, lang) => {
    const ctx = await br.newContext({ viewport: { width: 400, height: 860 }, locale });
    await ctx.route(/^https?:\/\/(?!127\.0\.0\.1)/, r => {
      const u = r.request().url(), H = { 'access-control-allow-origin': '*' };
      if (u.includes('api.open-meteo.com/v1/forecast')) return r.fulfill({ contentType: 'application/json', body: FX, headers: H });
      if (u.includes('maromcyber.com/weather/api.php')) { calls.push(u);
        if (u.includes('verify=')) return r.fulfill({ contentType: 'application/json', body: JSON.stringify(VER), headers: H });
        return r.fulfill({ contentType: 'application/json', body: JSON.stringify(OBS), headers: H }); }
      return r.abort();
    });
    await ctx.addInitScript(l => { localStorage.setItem('mm_place', JSON.stringify({ name: 'פרדס חנה', lat: 32.47, lon: 34.97 })); localStorage.setItem('mm_askloc_done', '1'); if (l) localStorage.setItem('mm_lang', l); }, lang);
    const page = await ctx.newPage(), errors = [];
    page.on('pageerror', e => errors.push(String(e)));
    page.on('console', m => { if (m.type() === 'error' && !/Failed to load resource|ERR_FAILED|net::/.test(m.text())) errors.push(m.text()); });
    calls = [];
    await page.goto(base + '/index.html'); await page.waitForSelector('.qa', { timeout: 15000 });
    await page.waitForTimeout(1500);
    const card = await page.evaluate(() => { const c = document.querySelector('#skillCard'); return c ? c.innerText : null; });
    const chooser = await page.evaluate(() => { openModels(); const r = { sub: document.querySelector('#mSub').textContent, best: (document.querySelector('#mList .pill.hi') || {}).textContent || '' }; closeModels(); return r; });
    await ctx.close();
    return { card, chooser, errors, calls: calls.slice() };
  };
  // 1. two leaders within 0.15 degrees, Hebrew
  OBS = { ok: true, cands: [cand()], user_coast_km: 5 }; VER = { ok: true, source: 'IMS', id: '178', name: 'En Hahoresh', lat: 32.39, lon: 34.94, hours: 160, days: 7, list: LIST(0.62, 0.71) };
  let r = await run('he-IL', 'he');
  ok(r.card && r.card.includes('המדויקים ביותר כאן השבוע: ECMWF ו-ICON'), 'tie: both leaders named');
  ok(r.card && r.card.includes('En Hahoresh') && r.card.includes('ק"מ'), 'station name and distance shown');
  ok(r.card && r.card.includes('טעות') && !r.card.includes('לשאר המודלים'), 'error wording, no "closest to the other models"');
  const v = r.calls.find(u => u.includes('verify='));
  ok(v && v.includes('verify=IMS%3A178') && !/lat=|lon=/.test(v), 'verify request carries only the station id');
  ok(r.chooser.best === 'הכי מדויק' && r.chooser.sub.includes('מדידות התחנה'), 'model chooser: accuracy wording');
  ok(!r.errors.length, 'no console errors (1) ' + r.errors.join(' | '));
  // 2. clear winner, English
  VER = Object.assign({}, VER, { list: LIST(0.5, 0.9) });
  r = await run('en-US', 'en');
  ok(r.card && r.card.includes('Most accurate model here this week: ECMWF'), 'English: single winner');
  ok(r.card && /off by/.test(r.card) && /\bmi\b|km/.test(r.card), 'English: error wording and distance');
  // 3. only a far station: card hidden, no verify request
  OBS = { ok: true, cands: [cand({ dist_km: 19 })], user_coast_km: 5 };
  r = await run('he-IL', 'he');
  ok(r.card === null, 'IMS station over 15 km: card hidden');
  ok(!r.calls.some(u => u.includes('verify=')), 'no verify request without a suitable station');
  ok(r.chooser.sub.includes('אין כאן תחנת מדידה'), 'model chooser explains there is no station');
  // 4. METAR within 25 km works, too few hours from the server hides the card
  OBS = { ok: true, cands: [cand({ source: 'METAR', id: undefined, icao: 'LLHA', dist_km: 18, coast_km: 4 })], user_coast_km: 5 };
  VER = { ok: false, error: 'few_hours', hours: 60 };
  r = await run('he-IL', 'he');
  ok(r.calls.some(u => u.includes('verify=METAR%3ALLHA')), 'METAR station within 25 km is checked');
  ok(r.card === null && !r.errors.length, 'server says too few hours: card hidden, no errors');
  // 5. no observations at all
  OBS = { ok: false, error: 'no_station' };
  r = await run('he-IL', 'he');
  ok(r.card === null && !r.errors.length, 'no station at all: card hidden');
  await br.close(); srv.close();
  console.log(failed ? failed + ' FAILED' : 'ALL OK'); process.exit(failed ? 1 : 0);
})();
