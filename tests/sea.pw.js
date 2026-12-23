// Playwright check of the sea card and of the local font (2.7.0), with made-up sea data and no network. Run: node tests/sea.pw.js
const { chromium } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path');
const ROOT = path.join(__dirname, '..'), OUT = process.env.SHOTS || '/tmp';
const src = fs.readFileSync(path.join(__dirname, 'daylife.pw.js'), 'utf8');
const M = ['ecmwf_ifs025', 'gfs_seamless', 'icon_seamless', 'ukmo_seamless', 'meteofrance_seamless'];
eval(src.slice(src.indexOf('function fixture('), src.indexOf('function air(')));
const FXO = fixture(true), FX = JSON.stringify(FXO), D0 = FXO.hourly.time[24].slice(0, 10); // the fixture starts yesterday
let failed = 0; const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) failed++; };
// Three days from today: 0.4 m, 0.9 m two hours from now (today only), 1.6 m tomorrow at noon
const NOWH = +new Date(Date.now() + (FXO.utc_offset_seconds || 7200) * 1000).toISOString().slice(11, 13);
const sea = (o = {}) => { const time = [], w = [], s = []; for (let d = 0; d < 3; d++) for (let h = 0; h < 24; h++) { time.push(new Date(Date.parse(D0 + 'T00:00:00Z') + (d * 24 + h) * 36e5).toISOString().slice(0, 16)); w.push(o.land || o.noWaves ? null : d === 0 ? (h === NOWH + 2 ? 0.9 : 0.4) : d === 1 ? (h === 12 ? 1.6 : 0.8) : 0.3); s.push(o.land ? null : 20.4) }
  return JSON.stringify({ latitude: o.lat || 32.54, longitude: o.lon || 34.87, hourly: { time, wave_height: w, sea_surface_temperature: s } }) };
(async () => {
  const srv = http.createServer((q, s) => {
    let f = decodeURIComponent(q.url.split('?')[0]); if (f === '/') f = '/index.html';
    const p = path.join(ROOT, f); if (!p.startsWith(ROOT) || !fs.existsSync(p)) { s.statusCode = 404; return s.end(); }
    s.setHeader('Content-Type', f.endsWith('.html') ? 'text/html; charset=utf-8' : f.endsWith('.js') ? 'text/javascript' : f.endsWith('.woff2') ? 'font/woff2' : 'application/octet-stream'); s.end(fs.readFileSync(p));
  }).listen(0);
  const base = 'http://127.0.0.1:' + srv.address().port, br = await chromium.launch();
  const run = async ({ lang = 'he', on = true, body = sea(), units = 'metric', ready = '.qa' }) => {
    const ctx = await br.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, locale: 'he-IL' }), calls = [], hosts = new Set();
    await ctx.route(/^https?:\/\/(?!127\.0\.0\.1)/, r => { const u = r.request().url(), H = { 'access-control-allow-origin': '*' }; hosts.add(new URL(u).host);
      if (u.includes('marine-api')) { calls.push(u); return body === null ? r.fulfill({ status: 500, body: '{}', headers: H }) : r.fulfill({ contentType: 'application/json', body, headers: H }); }
      return u.includes('/v1/forecast') ? r.fulfill({ contentType: 'application/json', body: FX, headers: H }) : r.abort(); });
    await ctx.addInitScript(([l, o, un]) => { localStorage.setItem('mm_place', JSON.stringify({ name: 'פרדס חנה', lat: 32.4712, lon: 34.9688 })); localStorage.setItem('mm_askloc_done', '1'); localStorage.setItem('mm_lang', JSON.stringify(l)); localStorage.setItem('mm_units', JSON.stringify(un)); if (o) localStorage.setItem('mm_cards', '{"sea":true}') }, [lang, on, units]);
    const page = await ctx.newPage(), errors = []; page.on('pageerror', e => errors.push(String(e)));
    page.on('console', m => { if (m.type() === 'error' && !/Failed to load resource|net::/.test(m.text())) errors.push(m.text()) });
    await page.goto(base + '/index.html'); await page.waitForSelector(ready, { timeout: 15000 }); await page.waitForTimeout(400);
    const card = await page.evaluate(() => { const x = [...document.querySelectorAll('.qa')].find(q => q.innerText.includes('🌊')); return x ? { p: x.querySelector('.pill').innerText, c: x.querySelector('.pill').className, t: x.querySelector('.t').innerText.replace(/[\u2066\u2069]/g, ''), n: !!document.querySelector('.qan') } : null });
    return { ctx, page, errors, calls, card, hosts };
  };
  let r = await run({ on: false });
  ok(!r.card && r.calls.length === 0, 'off by default: no card and nothing is asked');
  ok(await r.page.evaluate(async () => { await document.fonts.ready; return document.fonts.check('600 16px Heebo', 'שלום abc') && [...document.fonts].filter(f => f.family === 'Heebo' && f.status === 'loaded').length >= 2 }), 'Heebo loads from the app itself');
  ok(![...r.hosts].some(h => /google|gstatic/.test(h)), 'no request goes to Google (' + [...r.hosts].join(', ') + ')');
  await r.page.click('#gear').catch(() => {}); await r.page.evaluate(() => { dayUI(); document.querySelectorAll('#cardsBox details').forEach(d => d.open = true); document.querySelector('[data-card="sea"]').click() }); await r.page.waitForTimeout(400);
  ok(r.calls.length === 1 && await r.page.evaluate(() => insights(state.P).some(x => x.id === 'sea')), 'switching it on asks once and shows it'); await r.ctx.close();
  r = await run({});
  ok(r.calls.length === 1 && /latitude=32\.47&longitude=34\.97&/.test(r.calls[0]), 'asked once, with the rounded position');
  const h = await r.page.evaluate(() => +state.P.H.time[state.P.ni].slice(11, 13)); console.log('     hour in the fixture: ' + h + ' | ' + r.card.p + ' | ' + r.card.t);
  ok(r.card.t.startsWith('גובה הגלים עכשיו 0.4 מ\'.') && r.card.t.includes('מחר עד 1.6 מ\'.') && r.card.t.includes('טמפרטורת המים 20°.') && r.card.n, 'waves now, tomorrow, water, and the note with the credit');
  ok(h < 18 ? r.card.t.includes('היום עד 0.9 מ\'.') : !r.card.t.includes('היום'), 'the rest of today, until 18:00');
  ok(r.card.p === (h < 18 ? 'גלים נמוכים' : 'גלים בינוניים'), 'the word goes with the highest number in the text (' + r.card.p + ')');
  ok(await r.page.evaluate(() => { const n = document.createTreeWalker([...document.querySelectorAll('.qa')].find(q => q.innerText.includes('🌊')).querySelector('.t'), 4).nextNode(), i = n.data.indexOf("0.4 מ"), x = k => { const g = document.createRange(); g.setStart(n, i + k); g.setEnd(n, i + k + 1); return g.getBoundingClientRect().left }; return x(0) > x(4) }), 'the unit stands to the left of the number in Hebrew');
  await r.page.locator('#qaCard').screenshot({ path: OUT + '/sea_he.png' }); ok(r.errors.length === 0, 'no errors' + r.errors.join(' | '));
  const lv = await r.page.evaluate(() => [0.3, 0.8, 2, 3].map(v => { state.sea.hourly.wave_height.fill(v); return insights(state.P).find(x => x.id === 'sea') }).map(x => x.lvl + ' ' + x.word + (x.text.match(/עד/g) || []).length)); ok(lv.join() === ['hi רגוע1', 'lt גלים נמוכים1', 'md גלים בינוניים1', 'lo גלים גבוהים1'].join(), 'four levels, and today is not repeated when it is the same (' + lv.join(', ') + ')'); await r.ctx.close();
  r = await run({ lang: 'en', units: 'imperial' }); ok(/^Waves are 1\.3 ft now\./.test(r.card.t) && r.card.t.includes('Water 69°.'), 'feet and Fahrenheit (' + r.card.t + ')'); await r.page.locator('#qaCard').screenshot({ path: OUT + '/sea_en.png' }); await r.ctx.close();
  r = await run({ body: sea({ noWaves: true }) }); ok(r.card && r.card.p === '20°' && r.card.t === 'טמפרטורת המים 20°.', 'Red Sea: water temperature only'); await r.ctx.close();
  for (const [n, b] of [['inland, no values', sea({ land: true })], ['the sea point is 60 km away', sea({ lon: 34.33 })], ['the service is down', null]]) { r = await run({ body: b }); ok(!r.card && r.errors.length === 0 && !(await r.page.$('.qan')), n + ': no card, no note, no error'); await r.ctx.close(); }
  await br.close(); srv.close(); console.log(failed ? 'SOME FAILED' : 'ALL OK'); process.exit(failed ? 1 : 0);
})();
