// Playwright check of stage 0 (daily-life infrastructure). Run: node tests/daylife.pw.js [old.html] [page, default index.html]
// Serves the repo on localhost, answers Open-Meteo with a saved-style forecast (no network), and checks:
// the cards are identical to the previous version, card switches hide and keep, the notification settings
// render and are sent with the subscription, 14 languages have the new texts, and there are no console errors.
const { chromium } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path');
const ROOT = path.join(__dirname, '..'), OLD = process.argv[2], NEW = '/' + (process.argv[3] || 'index.html');
const M = ['ecmwf_ifs025', 'gfs_seamless', 'icon_seamless', 'ukmo_seamless', 'meteofrance_seamless'];
function fixture(past) {
  // past: also yesterday (past_days=1), 3 degrees colder than today at every hour
  const off = 7200, now = new Date(Date.now() + off * 1000), d0 = now.toISOString().slice(0, 10);
  const day = i => new Date(Date.parse(d0 + 'T00:00:00Z') + i * 864e5).toISOString().slice(0, 10);
  const H = { time: [] }, D = { time: [] };
  const P0 = past ? -24 : 0;
  for (let i = P0; i < 168; i++) H.time.push(day(Math.floor(i / 24)) + 'T' + String(((i % 24) + 24) % 24).padStart(2, '0') + ':00');
  for (let i = P0 / 24; i < 7; i++) D.time.push(day(i));
  const hi = j => j + P0; // hour index in the full series
  M.forEach((m, k) => {
    const r = (i, a) => Math.abs(Math.sin(i * 12.9898 + k * 78.233 + a) * 43758.5453) % 1;
    H['temperature_2m_' + m] = H.time.map((_, j) => { const i = hi(j); return +(12 + 6 * Math.sin((((i % 24) + 24) % 24 - 9) / 24 * 2 * Math.PI) + k * 0.4 - (i < 0 ? 3 : 0)).toFixed(1) });
    H['apparent_temperature_' + m] = H['temperature_2m_' + m].map(v => v - 1);
    H['relative_humidity_2m_' + m] = H.time.map(() => 70); H['uv_index_' + m] = H.time.map(() => 2);
    // rain: hours 28-34 (tomorrow morning) by 3 models, a few scattered single-model hours
    H['precipitation_' + m] = H.time.map((_, j) => { const i = hi(j); return i < 0 ? 0 : (i >= 28 && i <= 34 && k < 3) ? 1.2 : (r(i, 1) > 0.93 ? 0.5 : 0) });
    H['weather_code_' + m] = H['precipitation_' + m].map(v => v > 0 ? 61 : 2);
    H['wind_speed_10m_' + m] = H.time.map((_, j) => 8 + ((hi(j) + 168) % 7)); H['wind_gusts_10m_' + m] = H.time.map((_, j) => 20 + ((hi(j) + 168) % 9));
    H['cape_' + m] = H.time.map(() => 50);
    // stage 4: sun 500 W/m2 from 08:00 to 16:00 (4.5 kWh/m2 a day), dew point 10
    H['shortwave_radiation_' + m] = H.time.map(x => { const h = +x.slice(11, 13); return h >= 8 && h <= 16 ? 500 : 0 }); H['dew_point_2m_' + m] = H.time.map(() => 10);
    // stage 5: no snow, pressure falling 0.4 hPa an hour, clear sky
    H['snowfall_' + m] = H.time.map(() => 0); H['pressure_msl_' + m] = H.time.map((_, j) => +(1020 - 0.4 * hi(j)).toFixed(1)); H['cloud_cover_' + m] = H.time.map(() => 10);
    D['temperature_2m_max_' + m] = D.time.map(() => 18 + k * 0.4); D['temperature_2m_min_' + m] = D.time.map(() => 6 + k * 0.4);
    D['precipitation_sum_' + m] = D.time.map((_, j) => j + P0 / 24 === 1 && k < 3 ? 8 : 0); D['wind_gusts_10m_max_' + m] = D.time.map(() => 30);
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
const FX = JSON.stringify(fixture()), FXP = JSON.stringify(fixture(true)), AIR = JSON.stringify(air());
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
    if (u.includes('api.open-meteo.com/v1/forecast')) return r.fulfill({ contentType: 'application/json', body: u.includes('past_days=1') && !global.NOPAST ? FXP : FX, headers: { 'access-control-allow-origin': '*' } });
    if (u.includes('air-quality-api')) { global.AIRCALLS = (global.AIRCALLS || 0) + 1; return r.fulfill({ contentType: 'application/json', body: AIR, headers: { 'access-control-allow-origin': '*' } }); }
    return r.abort();
  });
  await ctx.addInitScript(() => { if (!localStorage.getItem('mm_place')) localStorage.setItem('mm_place', JSON.stringify({ name: 'פרדס חנה', lat: 32.47, lon: 34.97 })); localStorage.setItem('mm_askloc_done', '1'); });
  const errors = [];
  const page = await ctx.newPage();
  page.on('pageerror', e => errors.push(String(e)));
  page.on('console', m => { if (m.type() === 'error' && !/Failed to load resource|ERR_FAILED|net::/.test(m.text())) errors.push(m.text()); });
  const qaText = async () => page.evaluate(() => { const s = [...document.querySelectorAll('#app section')].find(x => x.textContent.includes('🧺') || x.textContent.includes('🏃') || x.textContent.includes('🌱')); return s ? s.innerText : null; });

  // Opens the settings and every group in them (closed by default since 2.6.0)
  const gear = async id => { await page.click('#gear'); await page.waitForSelector(`#cardsBox [data-card="${id}"]`, { state: 'attached' });
    await page.evaluate(() => { ['t_now', 't_in'].forEach(x => stOpen.add(x)); document.querySelectorAll('.sgrp').forEach(d => { d.open = true }) }); };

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
  await gear('run');
  ok(await page.$$eval('#cardsBox [data-card]', a => a.map(x => x.dataset.card).join(',')) === 'date,hebdate,yday,laundry,boiler,sleep,vent,garden,wear,drive,hike,run,carwash,frost,mosquito,sky,sea,air,pressure', 'settings list the ready cards (stage 2 date cards, stage 4 home cards, stage 5 outdoor cards)');
  await page.uncheck('#cardsBox [data-card="run"]');
  await page.uncheck('#cardsBox [data-card="air"]');
  ok(!(await qaText()).includes('🏃'), 'run card hidden after switching it off');
  ok(await page.evaluate(() => !document.querySelector('.card.aq')), 'air card hidden after switching it off');
  await page.reload(); await page.waitForSelector('.qa');
  ok(!(await qaText()).includes('🏃') && (await qaText()).includes('🧺'), 'choice kept after reload (device only)');
  await gear('run');
  await page.uncheck('#cardsBox [data-card="laundry"]'); await page.uncheck('#cardsBox [data-card="garden"]');
  ok((await qaText()) === null, 'everyday section disappears when no card is chosen');
  for (const c of ['laundry', 'run', 'garden', 'air', 'date', 'hebdate', 'yday']) await page.check(`#cardsBox [data-card="${c}"]`);

  // 2b. grouped settings (2.6.0): four groups, a count next to each, closed by default, open state kept while switching
  const grp = await page.evaluate(() => { stOpen.clear(); closeSettings(); openSettings(); const d = [...document.querySelectorAll('#cardsBox .sgrp')];
    const r = { n: d.length, closed: d.every(x => !x.open), cnt: d.map(x => x.querySelector('.sgn').textContent).join(' ') };
    d[1].open = true; const b = d[1].querySelector('[data-card="boiler"]'); b.click(); r.after = d[1].querySelector('.sgn').textContent; r.open = d[1].open; b.click();
    ['t_now', 't_in'].forEach(x => stOpen.add(x)); d.forEach(x => { x.open = true }); return r });
  ok(grp.n === 4 && grp.closed && grp.cnt === '3/3 2/5 1/9 1/2', 'settings: 4 groups, closed, with a count (' + grp.cnt + ')');
  ok(grp.after === '3/5' && grp.open, 'the count follows the switch and the group stays open');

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
  ok(sent.topics === 12, 'twelve topic switches (stage 1: rain and laundry; stage 3: dust, pollen, UV; stage 5: hike, driving, frost, pressure)');
  ok(await page.evaluate(() => document.querySelector('#notifBox').innerText.includes('נשלחות תמיד')), 'safety note shown under the topics');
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

  // 5. stage 2: date line, Hebrew date, Shabbat times by local custom, moon, comparison to yesterday
  await page.goto(base + NEW); await page.waitForSelector('#dateLine');
  const s2 = await page.evaluate(() => {
    const off = state.data.utc_offset_seconds, now = new Date(Date.now() + off * 1000).toISOString(), d0 = now.slice(0, 10);
    const dl = document.querySelector('#dateLine').innerText, hero = document.querySelector('.hero2').innerText;
    return { dl, hero, d0, heb: hebDate(d0), first: state.data.hourly.time[0], nd: state.data.daily.time.length, nh: state.data.hourly.time.length,
      yd: !!state.data.yday, tile: [...document.querySelectorAll('.tile')].some(x => x.innerText.includes('🌅')), dow: new Date(d0 + 'T12:00:00Z').getUTCDay(),
      top: document.querySelector('#app').firstElementChild.id };
  });
  ok(s2.first.startsWith(s2.d0 + 'T00') && s2.nd === 7 && s2.nh === 168 && s2.yd, 'yesterday is split off: hourly still starts today 00:00, 7 days, yday kept aside');
  ok(s2.top === 'dateLine', 'date line is the first card on the screen');
  ok(s2.dl.includes(s2.heb) && /[א-ת]״[א-ת]/.test(s2.heb), 'Hebrew date in Hebrew numerals: ' + s2.heb);
  ok(s2.dl.includes('06:30') && s2.dl.includes('16:40') && /[🌑🌒🌓🌔🌕🌖🌗🌘]/u.test(s2.dl), 'sunrise, sunset and moon phase in the date line');
  ok(!s2.tile, 'sun tile hidden while the date line shows the sun times (no duplicate)');
  ok(s2.dow === 6 ? s2.dl.includes('יציאה 17:') : s2.dl.includes('כניסת שבת') && s2.dl.includes('16:20'), 'Shabbat times: Pardes Hanna 20 min before the forecast sunset (16:40 - 20 = 16:20)');
  ok(s2.hero.includes('חם מאתמול ב-3°'), 'comparison to yesterday: 3 degrees warmer at this hour');
  await page.screenshot({ path: '/tmp/pw_s2_he.png', fullPage: false });
  const jer = await page.evaluate(() => { const nowIso = new Date(Date.now() + 7200e3).toISOString().slice(0, 16);
    const j = holyTimes(state.data, 31.778, 35.235, nowIso), h = holyTimes(state.data, 32.794, 34.99, nowIso), a = holyTimes({ ...state.data, timezone: 'Europe/Paris' }, 48.85, 2.35, nowIso);
    return { j: j && j.in && j.in.iso.slice(11), h: h && h.in && h.in.iso.slice(11), a: a && a.in && a.in.iso.slice(11) } });
  ok(jer.j === '16:00' && jer.h === '16:10' && jer.a === '16:22', 'local custom: Jerusalem 40, Haifa 30, abroad 18 minutes (' + JSON.stringify(jer) + ')');
  const yt = await page.evaluate(() => [yomTov('2026-09-12', true), yomTov('2027-04-23', true), yomTov('2027-04-23', false), yomTov('2026-12-15', true)]);
  ok(JSON.stringify(yt) === '[true,false,true,false]', 'holidays: Rosh Hashana, second day of Pesach only abroad, a weekday is not');
  await gear('date');
  await page.uncheck('#cardsBox [data-card="date"]'); await page.uncheck('#cardsBox [data-card="yday"]');
  const off2 = await page.evaluate(() => ({ dl: (document.querySelector('#dateLine') || {}).innerText || '', yd: !!document.querySelector('.yday'), tile: [...document.querySelectorAll('.tile')].some(x => x.innerText.includes('🌅')) }));
  ok(off2.dl.includes(await page.evaluate(() => hebDate(new Date(Date.now() + 7200e3).toISOString().slice(0, 10)))) && !off2.dl.includes('🌅') && !off2.yd && off2.tile, 'date card off: only the Hebrew line stays, sun tile is back, yesterday line off');
  await page.uncheck('#cardsBox [data-card="hebdate"]');
  ok(await page.evaluate(() => !document.querySelector('#dateLine')), 'both date cards off: no date line');
  for (const c of ['date', 'hebdate', 'yday']) await page.check(`#cardsBox [data-card="${c}"]`);
  await page.evaluate(() => localStorage.removeItem('mm_cards'));
  global.NOPAST = true; await page.reload(); await page.waitForSelector('#dateLine');
  ok(await page.evaluate(() => !document.querySelector('.yday') && state.data.daily.time.length === 7), 'a response without yesterday (old cache) still works, the line is just not shown');
  global.NOPAST = false;

  // 6. stage 3: air card thresholds from rules.json, the Israel pollen note, air fetched only when the card is on, air topics
  await page.goto(base + NEW); await page.waitForSelector('.card.aq');
  const a3 = await page.evaluate(() => {
    const aq = () => document.querySelector('.card.aq').innerText;
    const il = aq().includes('ברוש ופריטריה');
    state.air.hourly.dust = state.air.hourly.dust.map(() => 150); state.air.hourly.olive_pollen = state.air.hourly.dust.map(() => 120); render();
    const dust = aq().includes('ריכוז אבק גבוה') && aq().includes('150'), pol = aq().includes('זית');
    state.data.timezone = 'Europe/Paris'; render(); const abroad = !aq().includes('ברוש');
    state.data.timezone = 'Asia/Jerusalem';
    return { il, dust, pol, abroad, th: POL[0][2].join(','), rd: RULES.air.dust_high };
  });
  ok(a3.il, 'Israel: the note that cypress and Parietaria are not in the source');
  ok(a3.dust && a3.pol && a3.th === '15,90,1500' && a3.rd === 100, 'dust line and pollen from the shared thresholds in rules.json');
  ok(a3.abroad, 'outside Israel: no cypress note');
  await page.evaluate(() => render()); await page.locator('.card.aq').screenshot({ path: '/tmp/pw_s3_air.png' });
  await page.evaluate(() => { const st = JSON.parse(localStorage.getItem('mm_cards') || '{}'); st.air = false; localStorage.setItem('mm_cards', JSON.stringify(st)); });
  global.AIRCALLS = 0; await page.reload(); await page.waitForSelector('#dateLine'); await page.waitForTimeout(500);
  ok(global.AIRCALLS === 0, 'air card off: no call to the air-quality API');
  await gear('air'); await page.check('#cardsBox [data-card="air"]');
  await page.waitForSelector('.card.aq', { timeout: 5000 }).catch(() => {});
  ok(global.AIRCALLS === 1 && await page.evaluate(() => !!document.querySelector('.card.aq')), 'switching the air card on fetches it once and shows it');
  const tp = await page.evaluate(async () => {
    window.__posts = []; localStorage.setItem('mm_alerts', 'true');
    window.currentSub = async () => ({ endpoint: 'https://fcm.googleapis.com/x', toJSON() { return { endpoint: this.endpoint, keys: {} } } });
    window.postSub = async b => { window.__posts.push(b); return { ok: true } };
    document.querySelector('#alertsTgl').checked = true; notifUI();
    const ids = [...document.querySelectorAll('[data-topic]')].map(x => x.dataset.topic);
    const def = ['dust', 'pollen', 'uv'].map(x => document.querySelector(`[data-topic="${x}"]`).checked);
    return { ids, def, labels: ['dust', 'pollen', 'uv'].map(x => document.querySelector(`[data-topic="${x}"]`).parentElement.innerText) };
  });
  ok(JSON.stringify(tp.ids.slice(-7, -4)) === '["dust","pollen","uv"]' && tp.def.every(x => !x), 'air topics listed, off by default');
  await page.check('[data-topic="dust"]'); await page.check('[data-topic="uv"]'); await page.waitForTimeout(200);
  const lp = await page.evaluate(() => window.__posts[window.__posts.length - 1]);
  ok(lp && lp.topics.includes('dust') && lp.topics.includes('uv') && !lp.topics.includes('pollen'), 'chosen air topics are sent with the subscription: ' + (lp && lp.topics));
  await page.locator('#notifBox').screenshot({ path: '/tmp/pw_s3_topics.png' });

  // 7. stage 4: home cards (off by default), and heavy rain greyed out while rain start is on
  await page.goto(base + NEW); await page.waitForSelector('.qa');
  ok(!(await qaText()).includes('♨️'), 'home cards are off by default');
  await gear('boiler');
  for (const c of ['boiler', 'vent', 'sleep']) await page.check(`#cardsBox [data-card="${c}"]`);
  const s4 = await page.evaluate(() => { const r = {}; for (const x of insights(state.P)) r[x.id] = x; return r });
  ok(s4.boiler && s4.boiler.lvl === 'hi' && s4.boiler.text.includes('4.5'), 'solar heater: 500 W/m2 for 9 hours = 4.5 kWh/m2, enough (' + (s4.boiler && s4.boiler.text) + ')');
  ok(s4.vent && s4.vent.lvl === 'hi' && /הכי חמים בחוץ/.test(s4.vent.text), 'airing: cold day, the warmest dry hours (' + (s4.vent && s4.vent.text) + ')');
  ok(s4.sleep && s4.sleep.text.includes('בממוצע'), 'sleep comfort line for tonight (' + (s4.sleep && s4.sleep.text) + ')');
  const sx = await page.evaluate(() => { const P = state.P, H = P.H; for (const m of P.models) { H['shortwave_radiation_' + m.id] = H['shortwave_radiation_' + m.id].map(v => v / 5); H['dew_point_2m_' + m.id] = H['dew_point_2m_' + m.id].map(() => 21); H['temperature_2m_' + m.id] = H['temperature_2m_' + m.id].map(v => v + 15) }
    const r = {}; for (const x of insights(P)) r[x.id] = x; return { b: r.boiler.lvl, v: r.vent.text, s: r.sleep.lvl + ' ' + r.sleep.text } });
  ok(sx.b === 'lo' && /הכי קריר/.test(sx.v) && sx.v.includes('לחות גבוהה') && sx.s.startsWith('md') && sx.s.includes('לח ומעיק'), 'little sun, hot and humid: heater no, airing at the coolest hours, muggy night');
  await page.goto(base + NEW); await page.waitForSelector('.qa');
  await page.locator('#qaCard').screenshot({ path: '/tmp/pw_s4_cards.png' });
  await gear('boiler');
  const g = await page.evaluate(() => { localStorage.setItem('mm_alerts', 'true'); localStorage.removeItem('mm_topics'); window.postSub = async () => ({ ok: true }); window.currentSub = async () => null;
    document.querySelector('#alertsTgl').checked = true; notifUI(); const h = document.querySelector('[data-topic="rain_heavy"]'); return { c: h.checked, d: h.disabled } });
  ok(g.c && g.d, 'heavy rain shown checked and greyed out while rain start is on');
  await page.uncheck('[data-topic="rain_start"]');
  const g2 = await page.evaluate(() => { const h = document.querySelector('[data-topic="rain_heavy"]'); return { c: h.checked, d: h.disabled, sent: notifPrefs().topics } });
  ok(g2.c && !g2.d && g2.sent.includes('rain_heavy') && !g2.sent.includes('rain_start'), 'rain start off: heavy rain stays on and can now be changed');
  await page.locator('#notifBox').screenshot({ path: '/tmp/pw_s4_topics.png' });

  // 8. stage 5: outdoor cards (off by default), computed from the same forecast; extreme cases by changing the data in the page
  await page.goto(base + NEW); await page.waitForSelector('.qa');
  ok(!(await qaText()).includes('🥾') && !(await qaText()).includes('🚗'), 'outdoor cards are off by default');
  await gear('hike');
  for (const c of ['hike', 'drive', 'wear', 'carwash', 'frost', 'pressure', 'sky', 'mosquito']) await page.check(`#cardsBox [data-card="${c}"]`);
  const s5 = await page.evaluate(() => { const r = {}; for (const x of insights(state.P)) r[x.id] = x; return r });
  ok(['hike', 'drive', 'wear', 'carwash', 'frost', 'pressure', 'sky', 'mosquito'].every(k => s5[k] && s5[k].text), 'all 8 outdoor cards have a line: ' + Object.keys(s5).join(','));
  ok(s5.drive.lvl === 'hi' && s5.drive.text.includes('בלי שלג, קרח'), 'driving: nothing special (' + s5.drive.text + ')');
  ok(s5.pressure.lvl === 'md' && s5.pressure.text.replace(/[\u2066\u2069]/g, '').includes('ירידה חדה של 10 hPa'), 'pressure: sharp fall, 0.4 hPa an hour (' + s5.pressure.text + ')');
  ok(s5.frost.lvl === 'hi' && s5.frost.text.includes('בלי קרה'), 'frost: none at 6 degrees (' + s5.frost.text + ')');
  ok(s5.sky.text.includes('שעת הזהב') && s5.sky.text.includes('16:00 עד 16:40') && s5.sky.text.includes('שמיים בהירים'), 'golden hour 40 minutes before sunset, clear sky (' + s5.sky.text + ')');
  ok(/גשם צפוי|יבש עד/.test(s5.carwash.text) && s5.carwash.lvl !== 'hi', 'car wash: rain tomorrow morning by 3 models (' + s5.carwash.text + ')');
  ok(s5.wear.text.includes('מרגיש כמו'), 'what to wear line (' + s5.wear.text + ')');
  await page.locator('#qaCard').screenshot({ path: '/tmp/pw_s5_cards.png' });
  const cold = await page.evaluate(() => { const P = state.P, H = P.H; for (const m of P.models) { H['temperature_2m_' + m.id] = H['temperature_2m_' + m.id].map(() => 0); H['apparent_temperature_' + m.id] = H['apparent_temperature_' + m.id].map(() => -3); H['dew_point_2m_' + m.id] = H['dew_point_2m_' + m.id].map(() => -0.5) }
    const r = {}; for (const x of insights(P)) r[x.id] = x; return r });
  ok(cold.drive.lvl === 'lo' && cold.drive.text.includes('חשש לקרח בכביש'), 'driving: 0 degrees and near saturation, ice (' + cold.drive.text + ')');
  ok(cold.frost.lvl === 'lo' && cold.frost.text.includes('צפויה קרה'), 'frost card at 0 degrees');
  ok(cold.wear.text.includes('מעיל חם, כובע וכפפות'), 'what to wear at -3 feels-like: warm coat (' + cold.wear.text + ')');
  ok(cold.mosquito.lvl === 'hi', 'no mosquitoes in the cold');
  const snow = await page.evaluate(() => { const P = state.P, H = P.H; for (const m of P.models) H['snowfall_' + m.id] = H['snowfall_' + m.id].map(() => 0.4); return insights(P).find(x => x.id === 'drive').text });
  ok(snow.startsWith('שלג צפוי'), 'driving: snow comes first (' + snow + ')');
  const warm = await page.evaluate(() => { const P = state.P, H = P.H; for (const m of P.models) { H['temperature_2m_' + m.id] = H['temperature_2m_' + m.id].map(() => 26); H['apparent_temperature_' + m.id] = H['apparent_temperature_' + m.id].map(() => 25); H['dew_point_2m_' + m.id] = H['dew_point_2m_' + m.id].map(() => 18); H['wind_speed_10m_' + m.id] = H['wind_speed_10m_' + m.id].map(() => 3); H['precipitation_' + m.id] = H['precipitation_' + m.id].map(() => 0); H['snowfall_' + m.id] = H['snowfall_' + m.id].map(() => 0); H['weather_code_' + m.id] = H['weather_code_' + m.id].map(() => 2) }
    const r = {}; for (const x of insights(P)) r[x.id] = x; return r });
  ok(warm.mosquito.lvl === 'lo' && warm.mosquito.text.includes('תנאים נוחים ליתושים'), 'mosquitoes: warm, calm, moist evening (' + warm.mosquito.text + ')');
  ok(warm.hike.lvl === 'hi' && warm.hike.text.includes('יום יפה לטיול'), 'hike: dry 26 degrees, gentle wind (' + warm.hike.text + ')');
  ok(warm.wear.text.includes('חולצה קצרה') && warm.carwash.lvl === 'hi', 'T-shirt at 25 feels-like; car wash yes when no rain');
  const storm = await page.evaluate(() => { const P = state.P, H = P.H; for (const m of P.models) H['weather_code_' + m.id] = H['weather_code_' + m.id].map(() => 95); return insights(P).find(x => x.id === 'hike') });
  ok(storm.lvl === 'lo' && storm.text.includes('סופות רעמים'), 'hike: thunderstorms, no');
  const nk = await page.evaluate(() => { const k = ['cq_hike', 'cq_drive', 'cq_wear', 'cq_carwash', 'cq_frost', 'cq_pressure', 'cq_sky', 'cq_mosquito', 'hkStorm', 'hkRain', 'hkHot', 'hkCold', 'hkWind', 'hkYes', 'drSnow', 'drIce', 'drFog', 'drRain', 'drGust', 'drOk', 'okW', 'cautionW', 'attnW', 'wearTx', 'wear0', 'wear1', 'wear2', 'wear3', 'wear4', 'wear5', 'wearUmb', 'wearWind', 'cwYes', 'cwNo', 'cwMaybe', 'frYes', 'frNear', 'frNo', 'frW', 'frNoW', 'prFlat', 'prDown', 'prDownS', 'prUp', 'prUpS', 'prSteadyW', 'prFallW', 'prRiseW', 'skyGold', 'skyClear', 'skyPart', 'skyCloudy', 'skyMoon', 'mqHi', 'mqMd', 'mqLo', 'mqWHi', 'mqWMd', 'mqWLo', 'n_hike', 'n_driving', 'n_frost', 'n_pressure', 'safetyAlways'];
    return { miss: k.filter(x => !S[x] || S[x].length !== 14 || S[x].some(v => !v)), dash: /[–—]/.test(k.map(x => (S[x] || []).join('')).join('')), n: k.length } });
  ok(nk.n === 64 && nk.miss.length === 0 && !nk.dash, '64 new stage 5 texts in 14 languages, no long dashes' + (nk.miss.length ? ': ' + nk.miss : ''));

  // 4. all 14 languages have the new texts; English layout
  const miss = await page.evaluate(() => { const k = ['boiler', 'boilerYes', 'boilerMaybe', 'boilerNo', 'vent', 'ventWarm', 'ventCool', 'ventMild', 'ventRain', 'ventHumid', 'sleep', 'sleepOk', 'sleepWarm', 'sleepCold', 'sleepMuggy', 'slGood', 'slWarm', 'slCold', 'slMuggy', 'polIlNote', 'n_dust', 'n_pollen', 'n_uv', 's_date', 's_hebdate', 's_yday', 'shabIn', 'shabOut', 'chagIn', 'chagOut', 'ydWarm', 'ydCold', 'ydSame', 'moon0', 'moon1', 'moon2', 'moon3', 'moon4', 'moon5', 'moon6', 'moon7', 'st_screen', 'n_eve', 'n_morn', 'nd_eve', 'n_in', 'quietL', 'quietTo', 'quietSub', 'n_rain_start', 'n_rain_heavy', 'n_rain_stop', 'n_laundry_in', 'n_laundry', 'imsRain']; const out = [];
    for (const x of k) { if (!S[x] || S[x].length !== 14 || S[x].some(v => !v)) out.push(x) } return out; });
  ok(miss.length === 0, '14 languages for every new text' + (miss.length ? ': ' + miss : ''));
  ok(await page.evaluate(() => !/[–—]/.test(['polIlNote', 'n_dust', 'n_pollen', 'n_uv', 's_date', 's_hebdate', 's_yday', 'shabIn', 'chagIn', 'ydWarm', 'ydCold', 'ydSame', 'st_screen', 'n_eve', 'n_morn', 'nd_eve', 'n_in', 'quietL', 'quietTo', 'quietSub'].map(k => S[k].join('')).join(''))), 'no long dashes in the new texts');
  await page.evaluate(() => { localStorage.setItem('mm_lang', '"en"'); localStorage.setItem('mm_units', '"imperial"') }); await page.reload(); await page.waitForSelector('.qa');
  await gear('run'); await page.evaluate(() => { window.postSub = async () => ({ ok: true }); window.currentSub = async () => null; document.querySelector('#alertsTgl').checked = true; notifUI(); });
  ok(await page.evaluate(() => document.querySelector('[data-sum="eve"]').parentElement.innerText.includes('At 8 PM')), 'English text with 12-hour time for imperial units');
  await page.screenshot({ path: '/tmp/pw_settings_en.png', fullPage: true });
  await page.evaluate(() => { localStorage.removeItem('mm_cards'); }); await page.reload(); await page.waitForSelector('#dateLine');
  const en = await page.evaluate(() => ({ dl: document.querySelector('#dateLine').innerText, hero: document.querySelector('.hero2').innerText, heb: cardOn('hebdate') }));
  ok(!en.heb && !/Shabbat|Tevet|Kislev|Shevat/.test(en.dl) && en.dl.includes('6:30 AM') && en.hero.includes('warmer than yesterday'), 'English: Hebrew date and Shabbat off by default, 12-hour times, yesterday line in English');
  await page.screenshot({ path: '/tmp/pw_s2_en.png', fullPage: false });
  ok(errors.length === 0, 'no console errors' + (errors.length ? ': ' + errors.join(' | ') : ''));
  await br.close(); srv.close();
  console.log(failed ? 'SOME FAILED' : 'ALL OK'); process.exit(failed ? 1 : 0);
})();
