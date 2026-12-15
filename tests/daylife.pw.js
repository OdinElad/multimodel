// Playwright check of stage 0 (daily-life infrastructure). Run: node tests/daylife.pw.js [old.html] [page, default index.html]
// Serves the repo on localhost, answers Open-Meteo with a saved-style forecast (no network), and checks:
// the cards are identical to the previous version, card switches hide and keep, the notification settings
// render and are sent with the subscription, 14 languages have the new texts, and there are no console errors.
const { chromium } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path');
const ROOT = path.join(__dirname, '..'), OLD = process.argv[2], NEW = '/' + (process.argv[3] || 'index.html');
const M = ['ecmwf_ifs025', 'gfs_seamless', 'icon_seamless', 'ukmo_seamless', 'meteofrance_seamless'];
function fixture() {
  const off = 7200, now = new Date(Date.now() + off * 1000), d0 = now.toISOString().slice(0, 10);
  const day = i => new Date(Date.parse(d0 + 'T00:00:00Z') + i * 864e5).toISOString().slice(0, 10);
  const H = { time: [] }, D = { time: [] };
  for (let i = 0; i < 168; i++) H.time.push(day(Math.floor(i / 24)) + 'T' + String(i % 24).padStart(2, '0') + ':00');
  for (let i = 0; i < 7; i++) D.time.push(day(i));
  M.forEach((m, k) => {
    const r = (i, a) => Math.abs(Math.sin(i * 12.9898 + k * 78.233 + a) * 43758.5453) % 1;
    H['temperature_2m_' + m] = H.time.map((_, i) => +(12 + 6 * Math.sin((i % 24 - 9) / 24 * 2 * Math.PI) + k * 0.4).toFixed(1));
    H['apparent_temperature_' + m] = H['temperature_2m_' + m].map(v => v - 1);
    H['relative_humidity_2m_' + m] = H.time.map(() => 70); H['uv_index_' + m] = H.time.map(() => 2);
    // rain: hours 28-34 (tomorrow morning) by 3 models, a few scattered single-model hours
    H['precipitation_' + m] = H.time.map((_, i) => (i >= 28 && i <= 34 && k < 3) ? 1.2 : (r(i, 1) > 0.93 ? 0.5 : 0));
    H['weather_code_' + m] = H['precipitation_' + m].map(v => v > 0 ? 61 : 2);
    H['wind_speed_10m_' + m] = H.time.map((_, i) => 8 + (i % 7)); H['wind_gusts_10m_' + m] = H.time.map((_, i) => 20 + (i % 9));
    H['cape_' + m] = H.time.map(() => 50);
    D['temperature_2m_max_' + m] = D.time.map(() => 18 + k * 0.4); D['temperature_2m_min_' + m] = D.time.map(() => 6 + k * 0.4);
    D['precipitation_sum_' + m] = D.time.map((_, i) => i === 1 && k < 3 ? 8 : 0); D['wind_gusts_10m_max_' + m] = D.time.map(() => 30);
    D['weather_code_' + m] = D.time.map(() => 2);
    D['sunrise_' + m] = D.time.map(x => x + 'T06:30'); D['sunset_' + m] = D.time.map(x => x + 'T16:40');
  });
  return { latitude: 32.47, longitude: 34.97, utc_offset_seconds: off, timezone: 'Asia/Jerusalem', elevation: 40, hourly: H, daily: D };
}
function air() {
  const off = 7200, now = new Date(Date.now() + off * 1000), d0 = now.toISOString().slice(0, 10), time = [];
  for (let i = 0; i < 48; i++) time.push(new Date(Date.parse(d0 + 'T00:00:00Z') + i * 36e5).toISOString().slice(0, 13) + ':00');
  return { utc_offset_seconds: off, hourly: { time, european_aqi: time.map(() => 35), us_aqi: time.map(() => 40), dust: time.map(() => 20) } };
}
const FX = JSON.stringify(fixture()), AIR = JSON.stringify(air());
let failed = 0; const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) failed++; };

(async () => {
  const srv = http.createServer((q, s) => {
    let f = decodeURIComponent(q.url.split('?')[0]); if (f === '/') f = '/index.html';
    if (f === '/old.html' && OLD) return s.end(fs.readFileSync(OLD));
    const p = path.join(ROOT, f); if (!p.startsWith(ROOT) || !fs.existsSync(p)) { s.statusCode = 404; return s.end(); }
    s.setHeader('Content-Type', f.endsWith('.html') ? 'text/html; charset=utf-8' : f.endsWith('.js') ? 'text/javascript' : f.endsWith('.json') ? 'application/json' : 'application/octet-stream');
    s.end(fs.readFileSync(p));
  }).listen(0);
  const base = 'http://127.0.0.1:' + srv.address().port;
  const br = await chromium.launch();
  const ctx = await br.newContext({ viewport: { width: 400, height: 860 }, locale: 'he-IL' });
  await ctx.route(/^https?:\/\/(?!127\.0\.0\.1)/, r => {
    const u = r.request().url();
    if (u.includes('api.open-meteo.com/v1/forecast')) return r.fulfill({ contentType: 'application/json', body: FX, headers: { 'access-control-allow-origin': '*' } });
    if (u.includes('air-quality-api')) return r.fulfill({ contentType: 'application/json', body: AIR, headers: { 'access-control-allow-origin': '*' } });
    return r.abort();
  });
  await ctx.addInitScript(() => { if (!localStorage.getItem('mm_place')) localStorage.setItem('mm_place', JSON.stringify({ name: 'פרדס חנה', lat: 32.47, lon: 34.97 })); localStorage.setItem('mm_askloc_done', '1'); });
  const errors = [];
  const page = await ctx.newPage();
  page.on('pageerror', e => errors.push(String(e)));
  page.on('console', m => { if (m.type() === 'error' && !/Failed to load resource|ERR_FAILED|net::/.test(m.text())) errors.push(m.text()); });
  const qaText = async () => page.evaluate(() => { const s = [...document.querySelectorAll('#app section')].find(x => x.textContent.includes('🧺') || x.textContent.includes('🏃') || x.textContent.includes('🌱')); return s ? s.innerText : null; });

  // 1. identical cards to the previous version
  if (OLD) {
    await page.goto(base + '/old.html'); await page.waitForSelector('.qa', { timeout: 15000 });
    const before = await qaText();
    await page.goto(base + NEW); await page.waitForSelector('.qa', { timeout: 15000 });
    const after = await qaText();
    ok(before && before === after, 'everyday cards identical to the previous version (laundry, run, garden moved into the engine)');
    if (before !== after) console.log('--- before\n' + before + '\n--- after\n' + after);
  } else { await page.goto(base + NEW); await page.waitForSelector('.qa', { timeout: 15000 }); }
  ok(await page.evaluate(() => typeof RULES === 'object' && RULES.laundry.from_h === 8 && Object.keys(RULES.topics).length >= 10), 'rules.json embedded as RULES');
  ok(await page.evaluate(() => !!document.querySelector('.card.aq')), 'air card shown by default');
  await page.screenshot({ path: '/tmp/pw_main.png', fullPage: false });

  // 2. card switches
  await page.click('#gear'); await page.waitForSelector('#cardsBox [data-card="run"]');
  ok(await page.$$eval('#cardsBox [data-card]', a => a.map(x => x.dataset.card).join(',')) === 'laundry,run,garden,air', 'settings list the four ready cards');
  await page.uncheck('#cardsBox [data-card="run"]');
  await page.uncheck('#cardsBox [data-card="air"]');
  ok(!(await qaText()).includes('🏃'), 'run card hidden after switching it off');
  ok(await page.evaluate(() => !document.querySelector('.card.aq')), 'air card hidden after switching it off');
  await page.reload(); await page.waitForSelector('.qa');
  ok(!(await qaText()).includes('🏃') && (await qaText()).includes('🧺'), 'choice kept after reload (device only)');
  await page.click('#gear'); await page.waitForSelector('#cardsBox [data-card="run"]');
  await page.uncheck('#cardsBox [data-card="laundry"]'); await page.uncheck('#cardsBox [data-card="garden"]');
  ok((await qaText()) === null, 'everyday section disappears when no card is chosen');
  for (const c of ['laundry', 'run', 'garden', 'air']) await page.check(`#cardsBox [data-card="${c}"]`);

  // 3. notification settings (push is not available on http, so the subscription call is captured instead)
  ok(await page.evaluate(() => document.querySelector('#notifBox').hidden), 'notification settings hidden while alerts are off');
  const sent = await page.evaluate(async () => {
    localStorage.setItem('mm_alerts', 'true'); window.__posts = [];
    window.currentSub = async () => ({ endpoint: 'https://fcm.googleapis.com/x', toJSON() { return { endpoint: this.endpoint, keys: {} } } });
    window.postSub = async b => { window.__posts.push(b); return { ok: true } };
    document.querySelector('#alertsTgl').checked = true; notifUI();
    return { hidden: document.querySelector('#notifBox').hidden, eve: document.querySelector('[data-sum="eve"]').checked, morn: document.querySelector('[data-sum="morn"]').checked,
      qf: document.querySelector('#qF').value, qt: document.querySelector('#qT').value, topics: document.querySelectorAll('[data-topic]').length };
  });
  ok(!sent.hidden && sent.eve === true && sent.morn === false, 'defaults: evening summary on, morning off');
  ok(sent.qf === '22' && sent.qt === '7', 'default quiet hours 22:00 to 07:00');
  ok(sent.topics === 5, 'five topic switches (stage 1: rain start, heavy rain, rain stop, laundry in, laundry window)');
  await page.screenshot({ path: '/tmp/pw_settings_he.png', fullPage: true });
  await page.check('[data-sum="morn"]'); await page.waitForTimeout(200);
  await page.check('[data-topic="rain_heavy"]'); await page.uncheck('[data-topic="rain_start"]'); await page.waitForTimeout(200);
  await page.selectOption('#qF', '23'); await page.waitForTimeout(200);
  const posts = await page.evaluate(() => window.__posts);
  const last = posts[posts.length - 1] || {};
  ok(posts.length >= 2 && last.action === 'subscribe', 'each change is sent to the server at once');
  ok(last.morn === true && last.eve === true && last.qf === 23 && last.qt === 7 && Array.isArray(last.topics), 'subscription carries morn, eve, quiet hours and topics');
  ok(JSON.stringify(last.topics) === JSON.stringify(['rain_heavy', 'rain_stop', 'laundry_in', 'laundry']), 'topic switches are sent (heavy rain on, rain start off)');
  await page.reload(); await page.waitForSelector('.qa');
  ok(await page.evaluate(() => { const p = notifPrefs(); return p.morn && p.qf === 23 }), 'notification choices kept after reload');

  // 4. all 14 languages have the new texts; English layout
  const miss = await page.evaluate(() => { const k = ['cardsTitle', 'sumEve', 'sumMorn', 'sumSub', 'topicsTitle', 'quietL', 'quietTo', 'quietSub', 'tp_rain_start', 'tp_rain_heavy', 'tp_rain_stop', 'tp_laundry_in', 'tp_laundry', 'topicsSub']; const out = [];
    for (const x of k) { if (!S[x] || S[x].length !== 14 || S[x].some(v => !v)) out.push(x) } return out; });
  ok(miss.length === 0, '14 languages for every new text' + (miss.length ? ': ' + miss : ''));
  ok(await page.evaluate(() => !/[–—]/.test(['cardsTitle', 'sumEve', 'sumMorn', 'sumSub', 'topicsTitle', 'quietL', 'quietTo', 'quietSub'].map(k => S[k].join('')).join(''))), 'no long dashes in the new texts');
  await page.evaluate(() => { localStorage.setItem('mm_lang', '"en"'); localStorage.setItem('mm_units', '"imperial"') }); await page.reload(); await page.waitForSelector('.qa');
  await page.click('#gear'); await page.evaluate(() => { window.postSub = async () => ({ ok: true }); window.currentSub = async () => null; document.querySelector('#alertsTgl').checked = true; notifUI(); });
  ok(await page.evaluate(() => document.querySelector('[data-sum="eve"]').parentElement.innerText.includes('Evening summary (8 PM)')), 'English text with 12-hour time for imperial units');
  await page.screenshot({ path: '/tmp/pw_settings_en.png', fullPage: true });
  ok(errors.length === 0, 'no console errors' + (errors.length ? ': ' + errors.join(' | ') : ''));
  await br.close(); srv.close();
  console.log(failed ? 'SOME FAILED' : 'ALL OK'); process.exit(failed ? 1 : 0);
})();
