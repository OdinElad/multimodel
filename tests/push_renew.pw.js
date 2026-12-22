// Playwright check of the alert registration (2.5.25): on opening, a registration the server removed is renewed quietly,
// a healthy one is left alone, and a network error or an older server changes nothing. Run: node tests/push_renew.pw.js
const { chromium } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path');
const ROOT = path.join(__dirname, '..');
const src = fs.readFileSync(path.join(__dirname, 'daylife.pw.js'), 'utf8');
const M = ['ecmwf_ifs025', 'gfs_seamless', 'icon_seamless', 'ukmo_seamless', 'meteofrance_seamless'];
eval(src.slice(src.indexOf('function fixture('), src.indexOf('function air(')));
const FX = JSON.stringify(fixture(true));
let failed = 0; const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) failed++; };
(async () => {
  const br = await chromium.launch();
  const run = async (o) => {
    const ctx = await br.newContext({ viewport: { width: 400, height: 860 }, locale: 'he-IL', serviceWorkers: 'block' });
    const posts = [], known = new Set(o.known || []);
    await ctx.route('**/*', r => {
      const u = new URL(r.request().url()), H = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' };
      const js = b => r.fulfill({ contentType: 'application/json', body: JSON.stringify(b), headers: H });
      if (u.host === 'app.test') { const p = path.join(ROOT, u.pathname); return fs.existsSync(p) && fs.statSync(p).isFile() ? r.fulfill({ body: fs.readFileSync(p), contentType: p.endsWith('.html') ? 'text/html; charset=utf-8' : 'application/octet-stream' }) : r.fulfill({ status: 404 }); }
      if (u.href.includes('api.open-meteo.com/v1/forecast')) return r.fulfill({ contentType: 'application/json', body: FX, headers: H });
      if (u.pathname.endsWith('/subscribe.php')) {
        if (r.request().method() === 'OPTIONS') return r.fulfill({ status: 200, headers: H });
        if (r.request().method() === 'GET') return js({ ok: true, key: 'BAAA' });
        const b = r.request().postDataJSON(); posts.push({ a: b.action, ep: b.endpoint || b.subscription.endpoint });
        if (b.action === 'check') { if (o.down) return r.abort(); if (o.old) return js({ ok: false, error: 'bad_action' }); return js({ ok: true, known: known.has(b.endpoint) }); }
        if (b.action === 'subscribe') known.add(b.subscription.endpoint);
        return js({ ok: true });
      }
      return r.abort();
    });
    await ctx.addInitScript(o => {
      localStorage.setItem('mm_place', JSON.stringify({ name: 'פרדס חנה', lat: 32.47, lon: 34.97 })); localStorage.setItem('mm_askloc_done', '1'); localStorage.setItem('mm_lang', 'he');
      localStorage.setItem('mm_alerts', JSON.stringify(o.on !== false)); if (o.sync) localStorage.setItem('mm_alerts_sync', JSON.stringify({ sig: o.sig || 'old', at: o.sig ? Date.now() : 1 }));
      let n = 0, cur = null; const mk = ep => ({ endpoint: ep, toJSON() { return { endpoint: ep, keys: { p256dh: 'p', auth: 'a' } } }, unsubscribe: async () => { cur = null; return true } });
      if (o.ep) cur = mk(o.ep);
      const pm = { getSubscription: async () => cur, subscribe: async () => (cur = mk('new' + (++n))) };
      const reg = { pushManager: pm, addEventListener() {}, update: async () => {} };
      Object.defineProperty(navigator, 'serviceWorker', { value: { ready: Promise.resolve(reg), register: async () => reg, addEventListener() {}, controller: null } });
      window.PushManager = function () {};
      window.Notification = { permission: o.perm || 'granted', requestPermission: async () => { window.__asked = 1; return o.perm || 'granted' } };
      window.__ep = () => cur && cur.endpoint;
    }, o);
    const page = await ctx.newPage(), errors = []; page.on('pageerror', e => errors.push(String(e)));
    await page.goto('https://app.test/index.html'); await page.waitForSelector('.qa', { timeout: 15000 }); await page.waitForTimeout(4500);
    const r = { posts, ep: await page.evaluate(() => window.__ep()), on: await page.evaluate(() => localStorage.getItem('mm_alerts')), asked: await page.evaluate(() => !!window.__asked), errors, sig: await page.evaluate(() => syncSig(state.place)) };
    await ctx.close(); return r;
  };
  const subs = r => r.posts.filter(p => p.a === 'subscribe').map(p => p.ep).join();
  let r = await run({ ep: 'dead', sync: 1 });
  ok(r.ep === 'new1' && subs(r) === 'new1' && r.on === 'true', 'removed by the server, sync due: renewed once, dead address not sent again ' + JSON.stringify(r.posts));
  r = await run({ ep: 'dead', sync: 1, known: ['dead'] });
  ok(r.ep === 'dead' && subs(r) === 'dead', 'healthy registration: kept, only refreshed');
  const sig = r.sig;
  r = await run({ ep: 'dead', sync: 1, sig });
  ok(r.ep === 'new1' && subs(r) === 'new1', 'removed by the server, no sync due (the usual case): renewed once ' + JSON.stringify(r.posts));
  r = await run({ ep: 'dead', sync: 1, sig, known: ['dead'] });
  ok(r.ep === 'dead' && !subs(r), 'healthy, no sync due: only the check is sent');
  r = await run({ ep: 'dead', sync: 1, down: 1 });
  ok(r.ep === 'dead', 'network error on the check: nothing replaced');
  r = await run({ ep: 'dead', sync: 1, old: 1 });
  ok(r.ep === 'dead' && subs(r) === 'dead', 'older server without check: works as before');
  r = await run({ ep: null, sync: 1 });
  ok(r.ep === 'new1' && subs(r) === 'new1', 'phone lost the registration: renewed');
  r = await run({ ep: 'dead', sync: 1, on: false });
  ok(r.ep === 'dead' && !r.posts.length, 'alerts off: server not contacted');
  r = await run({ ep: 'dead', sync: 1, perm: 'denied', known: [] });
  ok(r.ep === 'dead' && !r.asked, 'no permission: no renewal and no dialog');
  ok(!r.errors.length, 'no page errors ' + r.errors.join());
  await br.close(); console.log(failed ? 'SOME FAILED' : 'ALL OK'); process.exit(failed ? 1 : 0);
})();
