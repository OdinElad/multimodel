// Playwright check of the map layers (2.9.0), with made-up answers and no network: every layer opens, shows what the source said beside the right town,
// the chosen hour stays between layers, warnings, clouds and lightning, a source that is down, and what is asked from whom. Run: node tests/layers.pw.js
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
  const IDS = M, H0 = Math.floor(Date.now() / 36e5) * 3600, day = t => Math.floor(t / 86400) * 86400, T = Array.from({ length: 144 }, (_, i) => day(H0) - 7200 + i * 3600);
  // Temperature = 10 + number of the town / 10, the five models 0, 1, 2, 3, 4 degrees apart at the first town and equal at the others; wind from the west, 20 km/h, one more every hour
  const town = (i, u) => { const h = { time: T }; IDS.forEach((m, k) => { if (u.includes('temperature_2m')) h['temperature_2m_' + m] = T.map((t, j) => 10 + i / 10 + (i ? 0 : k)); else { h['wind_speed_10m_' + m] = T.map(t => 20 + Math.max(0, (t - H0) / 3600)); h['wind_gusts_10m_' + m] = T.map(() => 41); h['wind_direction_10m_' + m] = T.map(() => 270) } }); return { hourly: h } };
  const box = (a, b, c, d) => [a, b, a, d, c, d, c, b].map(x => Math.round(x * 1000)), now = Math.floor(Date.now() / 1000);
  const WARN = { ok: true, now, t: now - 60, warn: [{ y: '11', l: 3, a: now - 60, b: now + 7200, r: ['2'], he: 'סופות <b>חזקות</b> בדרום', en: 'South storms' }, { y: '2', l: 2, a: now + 3600, b: now + 9e4, r: ['1'], he: 'רוח', en: 'Wind' }, { y: '777', l: 2, a: 0, b: 0, r: ['1'] }] };
  const REG = { ok: true, q: 1000, r: { 1: [box(32, 34.8, 33, 35.4)], 2: [box(30, 34.4, 31.4, 35.2)], 55: [box(32, 34, 33, 34.8)] } };
  const mk = await br.newPage(), pics = await mk.evaluate(() => { const one = (w, h, f) => { const c = document.createElement('canvas'); c.width = w; c.height = h; f(c.getContext('2d'), w, h); return c.toDataURL('image/png').split(',')[1] }, my = a => 180 / Math.PI * Math.log(Math.tan(Math.PI / 4 + a * Math.PI / 360)), at = (la, lo, w, h) => [(lo - 31.8) / 6.7 * w, (my(34.8) - my(la)) / (my(34.8) - my(27.9)) * h];
    return { sat: one(700, 847, (g, w, h) => { g.fillStyle = '#282828'; g.fillRect(0, 0, w, h); g.fillStyle = '#b0b0b0'; const [x, y] = at(32.08, 34.78, w, h); g.fillRect(x - 20, y - 20, 40, 40) }), lit: one(413, 500, (g, w, h) => { g.fillStyle = '#ffffaa'; const [x, y] = at(32.79, 34.99, w, h); g.fillRect(Math.round(x), Math.round(y), 1, 1) }), none: one(413, 500, () => {}) } }); await mk.close();
  const run = async ({ lang = 'he', w = 390, h = 844, layer = null, down = '', gate = null } = {}) => {
    const ctx = await br.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 2, reducedMotion: 'reduce', timezoneId: 'Asia/Jerusalem' }), C = { 'access-control-allow-origin': '*' }, calls = [];
    const js = b => ({ contentType: 'application/json', body: JSON.stringify(b), headers: C });
    await ctx.route(/^https?:\/\/(?!127\.0\.0\.1)/, async r => { const u = decodeURIComponent(r.request().url());
      if (u.includes('/v1/forecast') && u.includes('past_days')) return r.fulfill({ contentType: 'application/json', body: FX, headers: C });
      calls.push(u); if (down && u.includes(down)) return r.fulfill({ status: 503, body: '{}', headers: C });
      if (u.includes('/v1/forecast')) { if (gate) await gate; const n = u.split('latitude=')[1].split('&')[0].split(',').length; return r.fulfill(js(Array.from({ length: n }, (_, i) => town(i, u)))) }
      if (u.includes('/v1/marine')) { const n = u.split('latitude=')[1].split('&')[0].split(',').length; return r.fulfill(js(Array.from({ length: n }, (_, i) => ({ hourly: { time: T, wave_height: T.map(() => i === 7 ? null : 1 + i / 10), wave_direction: T.map(() => 270) } })))) }
      if (u.includes('warn_regions=1')) return r.fulfill(js(REG)); if (u.includes('warn=1')) return r.fulfill(js(WARN));
      if (u.includes('GetCapabilities')) return r.fulfill({ contentType: 'text/xml', headers: C, body: `<x><Dimension name="time" default="${new Date((Math.floor(now / 600) * 600 - 600) * 1000).toISOString().slice(0, 19)}Z" units="ISO8601">a</Dimension></x>` });
      if (u.includes('GetMap')) { const t = Date.parse(u.split('time=')[1]) / 1000, k = u.includes('li_afa') ? now - t < 1500 ? 'lit' : 'none' : 'sat'; return r.fulfill({ contentType: 'image/png', headers: C, body: Buffer.from(pics[k], 'base64') }) }
      return r.abort(); });
    await ctx.addInitScript(([l, k]) => { localStorage.setItem('mm_place', JSON.stringify({ name: 'פרדס חנה', lat: 32.471, lon: 34.968 })); localStorage.setItem('mm_askloc_done', '1'); localStorage.setItem('mm_lang', JSON.stringify(l)); if (k && !localStorage.getItem('mm_layer')) localStorage.setItem('mm_layer', JSON.stringify(k)) }, [lang, layer]);
    const page = await ctx.newPage(), errors = []; page.on('pageerror', e => errors.push(String(e))); page.on('console', m => { if (m.type() === 'error' && !/Failed to load resource|net::/.test(m.text())) errors.push(m.text()) });
    await page.goto(base + '/index.html'); await page.waitForSelector('.qa', { timeout: 15000 }); return { ctx, page, errors, calls };
  };
  const ready = p => p.waitForFunction(() => rd.ready && (rd.fr.length || LY[rd.ly].still) && rdMap.land, null, { timeout: 9000 }), pick = async (p, k) => { await p.click(`#lyBar [data-ly=${k}]`); await ready(p); await p.waitForTimeout(60) }, tx = (p, q) => p.innerText(q);
  const px = (p, q, la, lo) => p.evaluate(([q, a, o]) => { const c = document.querySelector(q), k = c.width / c.clientWidth; return [...c.getContext('2d').getImageData(rdX(rd.v, o, innerWidth) * k, rdY(rd.v, a, innerHeight) * k, 1, 1).data] }, [q, la, lo]);
  let r = await run({ layer: 'temp' }), p = r.page; ok(!r.calls.some(u => /marine|warn|eumetsat|latitude=32\.79/.test(u)), 'nothing of the map is asked before it is opened');
  await p.click('#openR'); await ready(p);
  ok(await p.evaluate(() => rd.ly === 'temp' && !rd.play && rd.i === 0), 'opens on the layer that was used last, at the current hour, and waits');
  ok(await tx(p, '#rdMeV') === '16°' && await tx(p, '#rdPt') === 'כאן 16°.', 'his place: its own number (' + await tx(p, '#rdMeV') + ', ' + await tx(p, '#rdPt') + ')');
  ok(await p.evaluate(() => LY.temp.pill(0).txt === '12°' && LY.temp.pill(3).txt === '10°' && rd.fr.length === 121 && Math.abs(rd.fr[0].t - Date.now() / 1000) < 3600), 'a town shows the median of the models, five days ahead by the hour');
  const land = await px(p, '#rdRain', 32.3, 35.1), sea = await px(p, '#rdRain', 32.3, 34.4); ok(land[3] > 60 && sea[3] === 0, 'the colour is on the land only (' + land + ' / ' + sea + ')');
  const small = () => p.evaluate(() => [...document.querySelectorAll('#ovR button, #rdTl, .lyw summary')].filter(e => { const x = e.getBoundingClientRect(); return x.width && (x.width < 44 || x.height < 44) }).map(e => e.id || e.dataset.ly || e.tagName));
  ok(!(await small()).length, 'every button is at least 44 px ' + await small()); await p.screenshot({ path: OUT + '/layers_he_temp.png' });
  await p.locator('#rdSl').focus(); for (let i = 0; i < 20; i++) await p.keyboard.press('ArrowUp'); const t20 = await p.evaluate(() => rd.fr[rd.i].t);
  await pick(p, 'wind'); ok(await p.evaluate(t => rd.fr[rd.i].t === t, t20), 'the chosen hour stays when the layer changes');
  ok(await tx(p, '#rdMeV') === '40' && await tx(p, '#rdPt') === 'הרוח כאן 40 קמ"ש, משבים עד 41.' && await p.evaluate(() => document.querySelector('#rdMeV path').getAttribute('transform') === 'rotate(90)'), 'wind: of that hour, and a west wind points east (' + await tx(p, '#rdPt') + ')'); await p.screenshot({ path: OUT + '/layers_he_wind.png' });
  await pick(p, 'agree'); ok(await p.evaluate(() => LY.agree.pill(0).txt === '4°' && LY.agree.pill(0).mark === 'md' && LY.agree.pill(1).mark === 'hi'), 'agreement: the gap between the models');
  await pick(p, 'sea'); ok(await p.evaluate(() => LY.sea.pill(1).txt === '1.1' && LY.sea.pill(7) === null && !document.querySelector('#rdMe').classList.contains('num')) && /^הגלים ליד חדרה: 1\.2 מ'\.$/.test(await tx(p, '#rdPt')), 'waves: beside the coast, the nearest point in words (' + await tx(p, '#rdPt') + ')');
  const w1 = await px(p, '#rdRain', 32.3, 34.5), w2 = await px(p, '#rdRain', 32.3, 35.1); ok(w1[3] > 60 && w2[3] === 0, 'the colour is on the water only'); await p.screenshot({ path: OUT + '/layers_he_sea.png' });
  await pick(p, 'warn'); ok(await p.evaluate(() => document.querySelector('.rdc').hidden && document.querySelectorAll('.lyw details').length === 2), 'warnings: a list, no time bar, an unknown kind is left out');
  ok(/^אזהרה כתומה כאן: רוחות חזקות, מ.*עד .*\.$/.test(await tx(p, '#rdPt')), 'the warning of his region, the sea region is not his (' + await tx(p, '#rdPt') + ')'); await p.click('.lyw summary'); ok(await tx(p, '.lyw details p') === 'סופות <b>חזקות</b> בדרום', 'the text of the service, as text'); ok(!(await small()).length, 'rows for a finger ' + await small());
  const red = await px(p, '#rdRain', 31.36, 34.9), or = await px(p, '#rdRain', 32.62, 35.2), no = await px(p, '#rdRain', 31.75, 35.1); ok(red[0] > 180 && red[3] > 60 && or[0] > 200 && no[3] === 0, 'the regions are painted (' + [red, or, no].join(' / ') + ')'); await p.screenshot({ path: OUT + '/layers_he_warn.png' });
  await pick(p, 'sat'); await p.waitForFunction(() => rd.fr.length === 10, null, { timeout: 9000 }); ok((await px(p, '#rdRain', 32.08, 34.7))[3] > 200 && (await px(p, '#rdRain', 32.8, 35.3))[3] === 0 && await p.evaluate(() => rd.i === 9 && /^לפני \d+ דקות$/.test(document.querySelector('#rdAgo').innerText)), 'clouds: where the satellite has them, the newest picture'); await p.screenshot({ path: OUT + '/layers_he_sat.png' });
  await pick(p, 'lit'); ok(await p.evaluate(() => rd.fr.length === 12) && await tx(p, '#rdPt') === 'הברק הקרוב בחצי השעה האחרונה: כ-35 ק"מ מכאן.' && (await px(p, '#rdRain', 32.79, 34.99))[3] > 100, 'lightning: how far, and where (' + await tx(p, '#rdPt') + ')'); await p.screenshot({ path: OUT + '/layers_he_lit.png' });
  await pick(p, 'temp'); ok(await p.evaluate(t => rd.fr[rd.i].t === t, t20), 'and back to temperature at the same hour');
  const f = r.calls.filter(u => u.includes('/v1/forecast')); ok(f.length === 2 && f.every(u => u.includes('32.47') && !u.includes('32.471')), 'one request for temperature and agreement, one for wind, with the rounded place');
  ok(!r.calls.filter(u => /eumetsat|marine/.test(u)).some(u => /32\.47|34\.97/.test(u)), 'the satellite service and the sea are not told the place'); ok(await p.evaluate(() => document.querySelector('#lyBar [data-ly=warn]').classList.contains('al')), 'the warnings button is marked');
  await p.click('#closeR'); await p.click('#openR'); await ready(p); ok(r.calls.filter(u => u.includes('/v1/forecast')).length === 2, 'opening again within the hour asks nothing'); await p.click('#rdPlay'); await p.waitForTimeout(1500); ok(await p.evaluate(() => rd.play && rd.i > 0), 'plays'); await p.click('#closeR'); ok(!r.errors.length, 'no errors ' + r.errors.join(' | ')); await r.ctx.close();
  // A source that does not answer, and changing the layer while one is still loading
  r = await run({ layer: 'temp', down: '/v1/forecast' }); p = r.page; await p.click('#openR'); await p.waitForSelector('#rdErr:not([hidden])', { timeout: 8000 }); ok(await tx(p, '#rdErr p') === 'השכבה הזו לא זמינה כרגע.' && await tx(p, '#rdPt') === '', 'a source that is down: said in words'); await pick(p, 'sea'); ok(await p.evaluate(() => document.querySelector('#rdErr').hidden), 'the other layers still work'); await r.ctx.close();
  r = await run({ layer: 'sea', down: 'warn=1' }); p = r.page; await p.click('#openR'); await ready(p); await p.click('#lyBar [data-ly=warn]'); await p.waitForSelector('#rdErr:not([hidden])', { timeout: 8000 }); ok(!/אין/.test(await tx(p, '#rdPt')), 'warnings not available is never shown as no warnings'); await r.ctx.close();
  let open; r = await run({ layer: 'temp', gate: new Promise(k => open = k) }); p = r.page; await p.click('#openR'); ok(await tx(p, '#rdPt') === 'טוען...', 'loading is said'); await pick(p, 'sea'); open(); await p.waitForTimeout(500); ok(await p.evaluate(() => rd.ly === 'sea' && LY.sea.pill(1).txt === '1.1') && /הגלים/.test(await tx(p, '#rdPt')), 'a late answer does not land in another layer'); await r.ctx.close();
  for (const [lang, w, h] of [['de', 360, 640], ['ru', 390, 844], ['en', 844, 390]]) { r = await run({ lang, w, h, layer: 'agree' }); p = r.page; await p.click('#openR'); await ready(p); for (const k of ['agree', 'warn', 'lit']) { await pick(p, k); const g = await p.evaluate(() => { const a = document.querySelector('#rdHead').getBoundingClientRect(), b = document.querySelector('.rdpan').getBoundingClientRect(), z = document.querySelector('.rdz').getBoundingClientRect(); return { in: a.right <= innerWidth && b.bottom <= innerHeight && document.querySelector('#ovR').scrollWidth <= innerWidth, gap: Math.round(b.top - a.bottom), z: z.top >= a.bottom - 1 } }); ok(g.in && g.gap > (h > 700 ? 380 : h > 500 ? 200 : 60) && g.z, `${lang} ${w}x${h} ${k}: fits, ${g.gap} px of map`); await p.screenshot({ path: `${OUT}/layers_${lang}_${k}.png` }) } ok(!r.errors.length, 'no errors ' + r.errors.join(' | ')); await r.ctx.close() }
  await br.close(); srv.close(); console.log(failed ? 'SOME FAILED' : 'ALL OK'); process.exit(failed ? 1 : 0);
})();
