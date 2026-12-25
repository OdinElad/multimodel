// Geometry of the rain radar: node tests/radar.test.js
const R = require('../src/radar.js');
let failed = 0; const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) failed++; };
const near = (a, b, e) => Math.abs(a - b) <= e;
ok(near(R.mercLat(R.mercY(32.47)), 32.47, 1e-9), 'mercator there and back');
// The IMS image is 940 x 940 for the box in RD_BOX.m: one degree must have the same scale both ways
const B = R.RD_BOX.m; ok(near((R.mercY(B.n) - R.mercY(B.s)) / (B.e - B.w), 1.0, 0.1), 'measured image: close to a square in mercator (' + ((R.mercY(B.n) - R.mercY(B.s)) / (B.e - B.w)).toFixed(3) + ')');
// Views: every place, on phones and a wide screen, from the farthest to the closest: the view stays on the map, and the place is where the panels leave room
const M = R.RD_BOX.map, SC = [[393, 850, 110, 190], [360, 640, 110, 190], [844, 390, 60, 80], [1280, 800, 100, 190]]; let good = true;
for (const [n, p] of Object.entries({ 'Pardes Hanna': [32.47, 34.97], Eilat: [29.557, 34.95], Metula: [33.28, 35.58] })) for (const [W, H, top, bot] of SC) for (const k of [10, R.RD_K, 400, 5000]) {
  const v = R.rdHome({ lat: p[0], lon: p[1] }, k, W, H, top, bot), x = R.rdX(v, p[1], W), y = R.rdY(v, p[0], H), e = 1e-6;
  if (!(v.x - W / 2 / v.k >= M.w - e && v.x + W / 2 / v.k <= M.e + e && v.y - H / 2 / v.k >= R.mercY(M.s) - e && v.y + H / 2 / v.k <= R.mercY(M.n) + e)) good = ok(false, `${n} ${W}x${H} ${k}: the view leaves the map`) || false;
  if (k >= R.RD_K && W < 500 && !(Math.abs(x - W / 2) < 1 && y > top + 20 && y < H - bot - 40)) good = ok(false, `${n} ${W}x${H} ${k}: the place is under a panel (${x}, ${y})`) || false;
}
if (good) ok(true, 'three places, four screens, four zooms: on the map, and the place is not under a panel');
{ const v = R.rdHome({ lat: 32.47, lon: 34.97 }, 200, 393, 850, 100, 180), z = R.rdZoomAt(v, 1.7, 100, 300, 393, 850), lon = v.x + (100 - 196.5) / v.k, lat = R.mercLat(v.y - (300 - 425) / v.k);
  ok(near(R.rdX(z, lon, 393), 100, 1e-6) && near(R.rdY(z, lat, 850), 300, 1e-6) && near(z.k, 340, 1e-9), 'zoom keeps the point under the finger'); }
// Colours: each colour of the IMS scale is read as its place on the scale, and so is a colour between two of them
const hex = c => [1, 3, 5].map(i => parseInt(c.slice(i, i + 2), 16));
ok(R.RD_COL.every((c, i) => Math.abs(R.rdScale(...hex(c)) - (i + 1)) <= 0.25), 'the 16 colours of the scale, in order');
ok(near(R.rdScale(...hex(R.RD_COL[8]).map((v, i) => (v + hex(R.RD_COL[9])[i]) / 2)), 9.5, 0.3), 'a colour between two is between them');
const pic = (w, h, f) => { const a = new Uint8ClampedArray(w * h * 4); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const c = f(x, y); if (c) a.set([...hex(R.RD_COL[c - 1]), 255], (y * w + x) * 4) } return a };
{ const f = R.rdField(pic(60, 60, (x, y) => x >= 20 && x < 40 && y >= 20 && y < 40 ? (x >= 28 && x < 31 && y >= 28 && y < 31 ? 14 : 5) : 0), 60, 60), at = (x, y) => f.v[(y - f.y0) * f.w + x - f.x0] || 0;
  ok(f.x0 === 16 && f.w === 28 && at(24, 24) > 4.7 && at(24, 24) < 6 && at(29, 29) >= 12.4 && at(29, 29) <= 14.3, 'the middle of the rain keeps its strength, a small strong core too (' + at(29, 29).toFixed(1) + ' of 14)');
  ok(at(16, 30) === 0 && at(18, 30) > 0 && at(18, 30) < at(19, 30) && at(19, 30) < at(20, 30) && at(20, 30) < at(22, 30), 'the edge fades within three pixels, and nothing is added further');
  // A pixel on the edge that is stronger than what is behind it is kept as well
  const e = R.rdField(pic(60, 60, (x, y) => x >= 20 && x < 40 && y >= 20 && y < 40 ? (x === 20 && y > 28 && y < 32 ? 13 : 4) : 0), 60, 60); ok(e.v[(30 - e.y0) * e.w + 20 - e.x0] >= 11.4, 'strong rain right on the edge is not hidden');
  // Strong rain that is small or thin keeps its strength too: a core of 2 x 2, a line of one pixel
  const top = f => Math.max(...R.rdField(pic(60, 60, f), 60, 60).v), row = R.rdField(pic(60, 60, (x, y) => y === 30 && x > 9 && x < 50 ? 14 : 0), 60, 60), mid = row.v[(30 - row.y0) * row.w + 30 - row.x0];
  ok(top((x, y) => x > 29 && x < 32 && y > 29 && y < 32 ? 16 : 0) > 13.5 && mid > 11.5 && top((x, y) => y === 30 && x > 9 && x < 50 ? 2 : 0) >= 1, 'a small core and a thin line stay strong (' + mid.toFixed(1) + ' of 14)');
  const one = R.rdField(pic(60, 60, (x, y) => x === 30 && y === 30 ? 12 : 0), 60, 60); ok(Math.max(...one.v) < 2, 'a lone speck stays faint'); ok(R.rdField(pic(60, 60, () => 0), 60, 60) === null, 'a dry image has no rain layer');
  const o = new Uint8ClampedArray(17 * 4); R.rdPaint(Float32Array.from({ length: 17 }, (_, i) => i), o); let up = true; for (let i = 1; i < 17; i++) if (o[i * 4 + 3] < o[i * 4 - 1]) up = false;
  ok(o[3] === 0 && up && o[1 * 4 + 3] > 90 && o[16 * 4] > 240, 'dry is transparent, and stronger rain is never more transparent'); }
// The forecast moves from even latitudes to the mercator map: a line at one latitude lands where the map has that latitude
{ const F = R.RD_BOX.f, h = 639, q = R.rdField(pic(20, h, (x, y) => y >= 300 && y < 304 ? 8 : y === 30 || y === 31 || y === 600 || y === 601 ? 8 : 0), 20, h), v = R.rdMerc(q, h).v, lat = r => F.n - (F.n - F.s) * r / h, a = R.mercY(lat(q.y0)), b = R.mercY(lat(q.y0 + q.h));
  let s = 0, n = 0; for (let y = 0; y < q.h; y++) { const m = R.mercLat(a + (b - a) * (y + .5) / q.h); if (Math.abs(m - lat(302)) < .1) { const w = v[y * q.w + 10]; s += w * m; n += w } }
  ok(near(s / n, lat(302), (F.n - F.s) / h / 2), 'forecast image bends onto the map'); }
// The time bar
{ const T = 1.8e9, all = [...Array.from({ length: 13 }, (_, i) => ({ k: 'm', t: T - (12 - i) * 300 })), ...Array.from({ length: 5 }, (_, i) => ({ k: 'f', t: T + 600 * (i + 1) }))], s = R.rdSpan(all, T + 240);
  ok(near(R.rdPos(s, s.a), 0, 1e-9) && near(R.rdPos(s, s.b), 100, 1e-9) && near(R.rdPos(s, s.now), 64 / 110 * 100, 1e-6), 'now stands between the last measurement and the first forecast');
  ok(R.rdSpan(all, T + 9000).now === T + 600 && R.rdSpan(all, T - 900).now === T && R.rdSpan(all.slice(0, 13), T + 240).now === T, 'a late list or a wrong clock never moves it into the wrong part'); }
const px = (w, h, list) => { const a = new Uint8ClampedArray(w * h * 4); for (const [x, y] of list) a[(y * w + x) * 4 + 3] = 255; return a };
const specks = Array.from({ length: 20 }, (_, i) => [3 + i * 4, 5 + (i * 7) % 80]);
ok(!R.rdRainIn(px(100, 100, specks), 100, 100) && !R.rdRainIn(px(100, 100, []), 100, 100), 'lone specks are not rain');
ok(R.rdRainIn(px(100, 100, [[50, 50], [49, 50], [51, 50], [50, 49], [50, 51]]), 100, 100), 'a small solid spot is rain');
// Rain at one point: where the point falls in each kind of image, and what the line says
const F = R.RD_BOX.f;
const PH = { lat: 32.47, lon: 34.97 }, qm = R.rdPix('m', PH, 940, 940), qf = R.rdPix('f', PH, 317, 639);
ok(near(B.w + (B.e - B.w) * qm.x / 940, PH.lon, 1e-9) && near(R.mercLat(R.mercY(B.n) - (R.mercY(B.n) - R.mercY(B.s)) * qm.y / 940), PH.lat, 1e-9), 'the point in a measured image');
ok(near(F.w + (F.e - F.w) * qf.x / 317, PH.lon, 1e-9) && near(F.n - (F.n - F.s) * qf.y / 639, PH.lat, 1e-9) && qm.r > 3 && qm.r < 4 && qf.r > 2 && qf.r < 2.5, 'the point in a forecast image, 2 km = ' + qm.r.toFixed(1) + ' and ' + qf.r.toFixed(1) + ' pixels');
const blob = []; for (let x = 45; x < 56; x++) for (let y = 45; y < 56; y++) blob.push([x, y]);
ok(R.rdWetIn(px(100, 100, blob), 100, 100, 50, 50, 3.5) === true && R.rdWetIn(px(100, 100, blob), 100, 100, 70, 50, 3.5) === false && R.rdWetIn(px(100, 100, [[50, 50]]), 100, 100, 50, 50, 3.5) === false && R.rdWetIn(px(100, 100, []), 100, 100, 500, 50, 3.5) === null, 'wet inside the rain, dry next to it, one speck is not rain, outside the image is unknown');
const fc = s => [...s].map((c, i) => ({ m: 8 + i * 10, wet: c === '1' })), say = (n, s) => JSON.stringify(R.rdOutlook(n, fc(s)));
ok(say(false, '000000') === '["rdPtNo",55]' && say(false, '001110') === '["rdPtIn",30]' && say(true, '111111') === '["rdPtNow"]' && say(true, '110000') === '["rdPtStop",30]', 'no rain, rain in 30 minutes, raining, stops in 30 minutes');
ok(say(true, '100110') === '["rdPtStop",60]' && say(false, '1000') === '["rdPtIn",10]', 'a break in the rain is not the end of it; rain in the next frame');
ok(say(false, '0') === 'null' && say(false, '00') === '["rdPtNo",15]' && say(false, '0000') === '["rdPtNo",35]' && say(true, '00') === '["rdPtNow"]' && say(null, '000000') === 'null', 'a short forecast says only as far as it goes, and no measurement says nothing');
ok(R.radarHere({ lat: 32.47, lon: 34.97 }) && !R.radarHere({ lat: 48.85, lon: 2.35 }) && !R.radarHere(null), 'shown in Israel, not in Paris');
const fs = require('fs'), J = JSON.parse(fs.readFileSync(__dirname + '/../map/lines.json', 'utf8')), big = fs.statSync(__dirname + '/../map/base.webp').size;
ok(['coast', 'lakes', 'major', 'minor', 'urban'].every(k => J[k].length > 3 && J[k].every(r => r.length % 2 === 0 && r.length >= 4)) && big > 5e4 && big < 2e5, 'map files: complete and light (' + Math.round(big / 1000) + ' KB of relief)');
ok(R.RD_CITY.every(c => c.length === 7 && c[0] > M.s && c[0] < M.n && c[1] > M.w && c[1] < M.e && [1, 2, 3].includes(c[2]) && c.slice(3).every(n => n)) && new Set(R.RD_CITY.map(c => c[4])).size === R.RD_CITY.length, R.RD_CITY.length + ' towns, each with its names');
{ // Every area: its own map files, towns inside the picture, and room around the places it opens for. One place is never in two areas.
  const A = Object.values(R.RD_AREA), id = (la, lo) => (R.rdAreaOf({ lat: la, lon: lo }) || {}).id;
  ok(id(55.75, 37.62) === 'mow' && id(32.47, 34.97) === 'il' && id(59.94, 30.31) === undefined && R.rdAreaOf(null) === null, 'areas: Moscow, Israel, and none for Saint Petersburg');
  for (const a of A) { const b = a.box, d = __dirname + '/../' + a.dir, L = JSON.parse(fs.readFileSync(d + 'lines.json', 'utf8')), z = f => fs.statSync(d + f).size, t = a.city;
    ok(t.every(c => c.length === 7 && c[0] > b.s && c[0] < b.n && c[1] > b.w && c[1] < b.e && [1, 2, 3].includes(c[2]) && c.slice(3).every(n => n)) && [4, 6].every(k => new Set(t.map(c => c[k])).size === t.length), a.id + ': ' + t.length + ' towns with their names, inside the map');
    ok(L.major.length > 3 && L.urban.length > 3 && L.lakes.length > 1 && z('base.webp') > 4e4 && z('base.webp') < 2e5 && z('land.webp') < 4e4 && z('lines.json') < 15e4, a.id + ': map files, complete and light');
    ok(a.here[0] > b.s && a.here[1] < b.n && a.here[2] > b.w && a.here[3] < b.e && a.ly.length > 3 && a.k < a.kmax, a.id + ': the places it opens for are inside the picture');
    ok(t.every(c => c[2] > 2 || t.every(q => q === c || Math.hypot((q[0] - c[0]) * 111, (q[1] - c[1]) * 111 * Math.cos(c[0] * Math.PI / 180)) > 5)), a.id + ': no town twice') }
  const M0 = R.RD_BOX.map; R.rdUse(R.RD_AREA.mow); const v = R.rdHome({ lat: 55.755, lon: 37.617 }, 127, 393, 850, 110, 190); ok(v.k === 127 && near(R.rdX(v, 37.617, 393), 196.5, .5) && near(R.rdY(v, 55.755, 850), 385, 1), 'Moscow opens in the middle of the open part of the map');
  R.rdUse(R.RD_AREA.il); ok(R.RD_BOX.map === M0 && R.RD_BOX.s === M0, 'and Israel is as it was') }
console.log(failed ? 'SOME FAILED' : 'all radar tests passed'); process.exit(failed ? 1 : 0);
