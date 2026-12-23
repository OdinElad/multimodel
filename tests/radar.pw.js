// Playwright check of the rain radar (2.6.0), with made-up images and no network: the screen opens, plays, moves by hand, zooms,
// tells forecast from measurement, says when there is no rain or no radar, and is hidden outside Israel. Run: node tests/radar.pw.js
const { chromium } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path');
const ROOT = path.join(__dirname, '..'), OUT = process.env.SHOTS || '/tmp';
const src = fs.readFileSync(path.join(__dirname, 'daylife.pw.js'), 'utf8');
const M = ['ecmwf_ifs025', 'gfs_seamless', 'icon_seamless', 'ukmo_seamless', 'meteofrance_seamless'];
eval(src.slice(src.indexOf('function fixture('), src.indexOf('function air(')));
const FX = JSON.stringify(fixture(true));
let failed = 0; const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) failed++; };
(async () => {
  const srv = http.createServer((q, s) => {
    let f = decodeURIComponent(q.url.split('?')[0]); if (f === '/') f = '/index.html';
    const p = path.join(ROOT, f); if (!p.startsWith(ROOT) || !fs.existsSync(p)) { s.statusCode = 404; return s.end(); }
    s.setHeader('Content-Type', f.endsWith('.html') ? 'text/html; charset=utf-8' : f.endsWith('.js') ? 'text/javascript' : 'application/octet-stream'); s.end(fs.readFileSync(p));
  }).listen(0);
  const base = 'http://127.0.0.1:' + srv.address().port, br = await chromium.launch();
  // Made-up images: a shower west of the place, moving east with time (m = 940 x 940, f = 317 x 639)
  const mk = await br.newPage(), pics = await mk.evaluate(() => { const o = {}; const one = (n, w, h, x, y, r) => { const c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d');
      if (r) [['#0165ef', 1], ['#00b02c', .7], ['#fefd19', .45], ['#e10a12', .2]].forEach(([k, q]) => { g.fillStyle = k; g.beginPath(); g.ellipse(x, y, r * q, r * q * 1.2, 0, 0, 7); g.fill() }); o[n] = c.toDataURL('image/png').split(',')[1] };
    for (let i = 0; i <= 12; i++) one('m' + i, 940, 940, 380 - i * 9, 380, 70); for (let i = 1; i <= 6; i++) one('f' + i, 317, 639, 105 + i * 11, 180, 45); one('dry', 940, 940); return o });
  await mk.close();
  const frames = dry => { const now = Math.floor(Date.now() / 3e5) * 300, a = []; for (let i = 12; i >= 0; i--) a.push({ t: now - i * 300, k: 'm', f: dry ? 'dry' + i : 'm' + i }); for (let i = 1; i <= 6; i++) a.push({ t: now + i * 600, k: 'f', f: 'f' + i }); return a };
  const run = async ({ lang = 'he', place = { name: 'פרדס חנה', lat: 32.47, lon: 34.97 }, mode = 'rain', reduce = false, dir = '' }) => {
    const ctx = await br.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, locale: lang === 'he' ? 'he-IL' : 'en-US', reducedMotion: reduce ? 'reduce' : 'no-preference' });
    const H = { 'access-control-allow-origin': '*' }, calls = [], open = {}, gate = { f: new Promise(k => open.f = k), m: new Promise(k => open.m = k) };
    await ctx.route(/^https?:\/\/(?!127\.0\.0\.1)/, async r => { const u = r.request().url();
      if (u.includes('/v1/forecast')) return r.fulfill({ contentType: 'application/json', body: FX, headers: H });
      if (u.includes('radar=1')) { calls.push('list'); return mode === 'down' ? r.fulfill({ status: 503, contentType: 'application/json', body: '{"ok":false}', headers: H }) : r.fulfill({ contentType: 'application/json', body: JSON.stringify({ ok: true, now: Math.floor(Date.now() / 1000), frames: frames(mode === 'dry').filter(f => mode !== 'nofc' || f.k === 'm') }), headers: H }); }
      if (u.includes('radar_img=')) { const n = u.split('radar_img=')[1]; calls.push(n); if (mode === 'slow' && n !== 'm0') await gate[n[0]]; return r.fulfill({ contentType: 'image/png', body: Buffer.from(pics[n.startsWith('dry') ? 'dry' : n], 'base64'), headers: H }); }
      return r.abort(); });
    await ctx.addInitScript(([l, p]) => { localStorage.setItem('mm_place', JSON.stringify(p)); localStorage.setItem('mm_askloc_done', '1'); localStorage.setItem('mm_lang', JSON.stringify(l)); }, [lang, place]);
    const page = await ctx.newPage(), errors = []; page.on('request', q => { if (/\/map\//.test(q.url())) calls.push('map') }); page.on('pageerror', e => errors.push(String(e)));
    page.on('console', m => { if (m.type() === 'error' && !/Failed to load resource|net::/.test(m.text())) errors.push(m.text()) });
    await page.goto(base + '/index.html'); await page.waitForSelector('.qa', { timeout: 15000 });
    return { ctx, page, errors, calls, open };
  };
  let r = await run({});
  ok(r.calls.length === 0, 'nothing is asked before the radar is opened, the map included');
  await r.page.click('#openR'); await r.page.waitForFunction(() => rd.fr.length === 19 && rd.play, null, { timeout: 8000 });
  ok(true, 'opens, loads 19 images and plays');
  await r.page.click('#rdPlay'); ok(await r.page.evaluate(() => !rd.play && document.querySelector('#rdPlay').getAttribute('aria-label') === 'הפעלה'), 'pause');
  await r.page.evaluate(() => rdShow(rd.now)); await r.page.screenshot({ path: OUT + '/radar_he_now.png' });
  const now = await r.page.evaluate(() => ({ a: document.querySelector('#rdAgo').innerText, f: document.querySelector('#rdAgo').classList.contains('fc'), n: document.querySelector('#rdNote').hidden }));
  ok(/^לפני \d+ דקות$/.test(now.a) && !now.f && now.n, 'now: measured, no note (' + now.a + ')');
  ok(/^גשם צפוי כאן בעוד כ-(5|10) דקות\.$/.test(await r.page.innerText('#rdPt')), 'the line at the top: dry here now, the shower arrives (' + await r.page.innerText('#rdPt') + ')');
  await r.page.locator('#rdSl').focus(); for (let i = 0; i < 3; i++) await r.page.keyboard.press('ArrowUp');
  const fc = await r.page.evaluate(() => ({ i: rd.i, a: document.querySelector('#rdAgo').innerText, f: document.querySelector('#rdAgo').classList.contains('fc') }));
  ok(fc.i === 15 && fc.f && fc.a.startsWith('תחזית לעוד'), 'the slider moves with the keyboard into the forecast (' + fc.a + ')');
  await r.page.screenshot({ path: OUT + '/radar_he_forecast.png' });
  // The map: loaded, fills the screen, the panels leave most of it open, his place is named, and every button is big enough for a finger
  await r.page.waitForFunction(() => rdMap.img && rdMap.coast, null, { timeout: 5000 });
  const g = await r.page.evaluate(() => { const b = q => document.querySelector(q).getBoundingClientRect(), a = b('#rdStage'), h = b('#rdHead'), p = b('.rdpan'), me = b('#rdMe span'), small = [...document.querySelectorAll('#ovR button, #rdTl')].filter(e => { const x = e.getBoundingClientRect(); return x.width && (x.width < 44 || x.height < 44) }).map(e => e.id);
    return { full: a.width === innerWidth && a.height === innerHeight, open: Math.round(p.top - h.bottom), name: document.querySelector('#rdMe span').innerText, me: me.top > h.bottom && me.bottom < p.top && me.left > 0 && me.right < innerWidth, small, wide: document.querySelector('#ovR').scrollWidth <= innerWidth } });
  ok(g.full && g.open > 480 && g.wide, 'the map fills the screen, ' + g.open + ' px of it are open'); ok(g.name === 'פרדס חנה' && g.me, 'his place is named on the open part'); ok(!g.small.length, 'every button is at least 44 px ' + g.small);
  const px = (q, x, y) => r.page.evaluate(([q, x, y]) => { const c = document.querySelector(q), k = c.width / c.clientWidth; return [...c.getContext('2d').getImageData(x * k, y * k, 1, 1).data] }, [q, x, y]);
  // Two known points, sea west of Hadera and the hills of Samaria: the relief is where the map says, blue on one side and grey on the other
  const at = (lat, lon) => r.page.evaluate(([a, o]) => [rdX(rd.v, o, innerWidth), rdY(rd.v, a, innerHeight)], [lat, lon]), sea = await px('#rdMap', ...await at(32.4, 34.6)), land = await px('#rdMap', ...await at(32.3, 35.02));
  ok(sea[2] - sea[0] > 25 && land[2] - land[0] < 32 && land[0] > sea[0] + 8, 'sea in the west, land in the east (' + sea.slice(0, 3) + ' / ' + land.slice(0, 3) + ')');
  // The middle of the made-up shower: pixel 380, 380 of the newest measured image, put on the map by hand here
  const rain = await r.page.evaluate(() => { rdShow(rd.now); const o = rd.fr[rd.now].c.o, B = RD_BOX.m, lon = B.w + (B.e - B.w) * 380 / 940, lat = mercLat(mercY(B.n) - (mercY(B.n) - mercY(B.s)) * 380 / 940); rdDraw(); return { same: rd.fr[rd.now].c.o === o, x: rdX(rd.v, lon, innerWidth), y: rdY(rd.v, lat, innerHeight), k: rd.v.k / 165.6 } });
  const strong = await px('#rdRain', rain.x, rain.y), weak = await px('#rdRain', rain.x + 60 * rain.k, rain.y), dry = await px('#rdRain', rain.x + 80 * rain.k, rain.y);
  ok(rain.same && strong[0] > 150 && strong[3] > 200 && weak[2] > weak[0] && weak[3] > 60 && dry[3] === 0, 'the rain is where the image has it: strong in the middle, weak at the side, nothing outside (' + [strong, weak, dry].join(' / ') + ')');
  const v0 = await r.page.evaluate(() => ({ ...rd.v })); await r.page.mouse.move(200, 400); await r.page.mouse.down(); await r.page.mouse.move(120, 460, { steps: 4 }); await r.page.mouse.up(); await r.page.waitForTimeout(80);
  const v1 = await r.page.evaluate(() => ({ ...rd.v, on: document.querySelector('#rdLoc').classList.contains('on') })); ok(Math.abs((v1.x - v0.x) * v0.k - 80) < 1 && Math.abs((v1.y - v0.y) * v0.k - 60) < 1 && !v1.on, 'the map moves with the finger');
  await r.page.click('#rdLoc'); await r.page.waitForTimeout(500); ok(await r.page.evaluate(v => Math.abs(rd.v.x - v.x) < .01 && document.querySelector('#rdLoc').classList.contains('on'), v0), 'back to his place');
  for (let i = 0; i < 6 && !await r.page.evaluate(() => document.querySelector('#rdP').ariaDisabled === 'true'); i++) { await r.page.click('#rdP'); await r.page.waitForTimeout(400) }
  ok(await r.page.evaluate(() => rd.v.k === RD_KMAX && document.querySelector('#rdP').ariaDisabled === 'true'), 'zoom in, up to the closest'); await r.page.screenshot({ path: OUT + '/radar_he_close.png' });
  for (let i = 0; i < 8 && !await r.page.evaluate(() => document.querySelector('#rdM').ariaDisabled === 'true'); i++) { await r.page.click('#rdM'); await r.page.waitForTimeout(400) } ok(await r.page.evaluate(() => document.querySelector('#rdM').ariaDisabled === 'true'), 'and out, up to the edge of the map'); await r.page.screenshot({ path: OUT + '/radar_he_far.png' });
  // The time bar by finger: right to left, the start of the hour is on the right
  const tb = await r.page.locator('#rdTr').boundingBox(); await r.page.mouse.click(tb.x + tb.width - 2, tb.y + 4); const s0 = await r.page.evaluate(() => rd.i); await r.page.mouse.click(tb.x + 2, tb.y + 4); const s1 = await r.page.evaluate(() => rd.i);
  ok(s0 === 0 && s1 === 18, 'the time bar follows the finger, right to left'); ok(await r.page.evaluate(() => { const a = document.querySelector('#rdBub').getBoundingClientRect(), b = document.querySelector('.rdpan').getBoundingClientRect(); return a.left >= b.left && a.right <= b.right && document.querySelectorAll('#rdTr s').length >= 3 && document.querySelector('#rdTr .n').innerText === 'עכשיו' }), 'the time bubble stays inside, with hours and a now line');
  const old = await r.page.evaluate(() => { rd.fr.forEach(f => f.t -= 3600); rdNote(); rdPoint(); return [document.querySelector('#rdPt').innerText, document.querySelector('#rdNote').innerText] });
  ok(old[0] === '' && old[1].startsWith('התמונה האחרונה מתעכבת'), 'an hour without a new image: the line is gone and the delay is said');
  await r.page.goBack(); ok(await r.page.evaluate(() => !rdOpen()), 'back closes the radar'); await r.page.waitForTimeout(900); ok(await r.page.evaluate(() => !rd.play), 'nothing keeps playing after closing');
  await r.page.click('#openR'); await r.page.waitForFunction(() => rd.fr.length === 19, null, { timeout: 8000 }); await r.page.click('#closeR'); ok(await r.page.evaluate(() => !rdOpen() && !rd.fr.length && !document.querySelector('#rdMap')), 'opens again, and closing lets the images go');
  ok(r.errors.length === 0, 'no errors' + r.errors.join(' | ')); await r.ctx.close();
  r = await run({ lang: 'en', mode: 'dry', reduce: true }); await r.page.click('#openR'); await r.page.waitForFunction(() => rd.fr.length === 19, null, { timeout: 8000 }); await r.page.waitForTimeout(700);
  ok(await r.page.evaluate(() => !rd.play && rd.i === rd.now), 'reduced motion: does not play by itself, shows now');
  { const tb = await r.page.locator('#rdTr').boundingBox(); await r.page.mouse.click(tb.x + 2, tb.y + 4); ok(await r.page.evaluate(() => rd.i === 0), 'left to right in English') }
  ok((await r.page.innerText('#rdNote')) === 'No rain in the area right now.', 'no rain is said in words'); await r.page.screenshot({ path: OUT + '/radar_en_dry.png' }); await r.ctx.close();
  // A slow source (seen on Elad's phone on 23.12.2026: one image, and an empty line where the answer goes): it says that the forecast is loading,
  // the forecast is asked for before the past hour, and the answer does not wait for the past hour
  r = await run({ mode: 'slow' }); await r.page.click('#openR'); await r.page.waitForFunction(() => rd.fr.length === 1, null, { timeout: 8000 });
  ok((await r.page.innerText('#rdPt')) === 'התחזית לשעה הקרובה נטענת...' && await r.page.evaluate(() => document.querySelectorAll('#rdTr u').length === 19), 'while loading: says so, and the bar already shows the whole time'); await r.page.screenshot({ path: OUT + '/radar_he_loading.png' });
  ok(r.calls.filter(c => /^[mf]\d/.test(c)).slice(1, 5).every(c => c[0] === 'f'), 'the forecast is asked for first'); r.open.f(); await r.page.waitForFunction(() => rd.fr.length === 7, null, { timeout: 8000 });
  ok(/^גשם צפוי כאן/.test(await r.page.innerText('#rdPt')) && await r.page.evaluate(() => !rd.ready && rd.fr[rd.i].k === 'm'), 'the answer comes with the forecast, before the past hour'); r.open.m(); await r.page.waitForFunction(() => rd.fr.length === 19 && rd.play, null, { timeout: 8000 }); ok(r.errors.length === 0, 'and the rest follows ' + r.errors); await r.ctx.close();
  r = await run({ mode: 'nofc' }); await r.page.click('#openR'); await r.page.waitForFunction(() => rd.fr.length === 13 && rd.ready, null, { timeout: 8000 });
  ok((await r.page.innerText('#rdPt')) === 'אין כרגע תחזית מכ"ם לשעה הקרובה.' && await r.page.evaluate(() => !document.querySelector('#rdTr .f')), 'no forecast from the source: said in words, and no forecast part on the bar'); await r.ctx.close();
  r = await run({ mode: 'down' }); await r.page.click('#openR'); await r.page.waitForSelector('#rdErr:not([hidden])', { timeout: 8000 });
  ok(await r.page.evaluate(() => document.querySelector('#rdBox').hidden), 'radar not available: says so, no old map'); await r.page.click('#rdAgain'); await r.page.waitForTimeout(400); ok(r.calls.filter(c => c === 'list').length === 2, 'try again asks again'); await r.ctx.close();
  r = await run({ place: { name: 'Paris', lat: 48.85, lon: 2.35 } }); ok(await r.page.evaluate(() => !document.querySelector('#openR')), 'hidden outside Israel'); await r.ctx.close();
  await br.close(); srv.close(); console.log(failed ? 'SOME FAILED' : 'ALL OK'); process.exit(failed ? 1 : 0);
})();
