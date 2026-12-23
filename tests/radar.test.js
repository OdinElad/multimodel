// Geometry of the rain radar: node tests/radar.test.js
const R = require('../src/radar.js');
let failed = 0; const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) failed++; };
const near = (a, b, e) => Math.abs(a - b) <= e;
ok(near(R.mercLat(R.mercY(32.47)), 32.47, 1e-9), 'mercator there and back');
// The IMS image is 940 x 940 for the box in RD_BOX.m: one degree must have the same scale both ways
const B = R.RD_BOX.m; ok(near((R.mercY(B.n) - R.mercY(B.s)) / (B.e - B.w), 1.0, 0.1), 'measured image: close to a square in mercator (' + ((R.mercY(B.n) - R.mercY(B.s)) / (B.e - B.w)).toFixed(3) + ')');
for (const [n, p] of Object.entries({ 'Pardes Hanna': [32.47, 34.97], Eilat: [29.557, 34.95], Metula: [33.28, 35.58] })) for (let z = 0; z < 3; z++) {
  const v = R.rdView({ lat: p[0], lon: p[1] }, z), x = R.rdX(v, p[1], 300), y = R.rdY(v, p[0], 300);
  if (!(x > 0 && x < 300 && y > 0 && y < 300)) ok(false, `${n} zoom ${z}: the place is on the map (${x}, ${y})`);
  const top = R.mercLat(v.y + v.s / 2), bot = R.mercLat(v.y - v.s / 2);
  if (!(top <= B.n + 0.01 && bot >= B.s - 0.01)) ok(false, `${n} zoom ${z}: inside the area of the images`);
}
ok(true, 'three places at three zooms: on the map, inside the images');
const v = R.rdView({ lat: 32.47, lon: 34.97 }, 0); ok(near(R.rdX(v, 34.97, 300), 150, 0.01) && near(R.rdY(v, 32.47, 300), 150, 0.01), 'the place is in the middle');
// Forecast strips: a point in the middle of a strip lands where the map puts that latitude (within half a pixel)
const F = R.RD_BOX.f, st = R.rdStrips(v, 300, 639, 48); let worst = 0;
for (const [sy, sh, y, h] of st) { const lat = F.n - (F.n - F.s) * (sy + sh / 2) / 639; worst = Math.max(worst, Math.abs(R.rdY(v, lat, 300) - (y + h / 2))); }
ok(st.length > 3 && worst < 0.5, 'forecast image bends onto the map, worst error ' + worst.toFixed(3) + ' px');
const px = (w, h, list) => { const a = new Uint8ClampedArray(w * h * 4); for (const [x, y] of list) a[(y * w + x) * 4 + 3] = 255; return a };
const specks = Array.from({ length: 20 }, (_, i) => [3 + i * 4, 5 + (i * 7) % 80]);
ok(!R.rdRainIn(px(100, 100, specks), 100, 100) && !R.rdRainIn(px(100, 100, []), 100, 100), 'lone specks are not rain');
ok(R.rdRainIn(px(100, 100, [[50, 50], [49, 50], [51, 50], [50, 49], [50, 51]]), 100, 100), 'a small solid spot is rain');
// Rain at one point: where the point falls in each kind of image, and what the line says
const PH = { lat: 32.47, lon: 34.97 }, qm = R.rdPix('m', PH, 940, 940), qf = R.rdPix('f', PH, 317, 639);
ok(near(B.w + (B.e - B.w) * qm.x / 940, PH.lon, 1e-9) && near(R.mercLat(R.mercY(B.n) - (R.mercY(B.n) - R.mercY(B.s)) * qm.y / 940), PH.lat, 1e-9), 'the point in a measured image');
ok(near(F.w + (F.e - F.w) * qf.x / 317, PH.lon, 1e-9) && near(F.n - (F.n - F.s) * qf.y / 639, PH.lat, 1e-9) && qm.r > 3 && qm.r < 4 && qf.r > 2 && qf.r < 2.5, 'the point in a forecast image, 2 km = ' + qm.r.toFixed(1) + ' and ' + qf.r.toFixed(1) + ' pixels');
const blob = []; for (let x = 45; x < 56; x++) for (let y = 45; y < 56; y++) blob.push([x, y]);
ok(R.rdWetIn(px(100, 100, blob), 100, 100, 50, 50, 3.5) === true && R.rdWetIn(px(100, 100, blob), 100, 100, 70, 50, 3.5) === false && R.rdWetIn(px(100, 100, [[50, 50]]), 100, 100, 50, 50, 3.5) === false && R.rdWetIn(px(100, 100, []), 100, 100, 500, 50, 3.5) === null, 'wet inside the rain, dry next to it, one speck is not rain, outside the image is unknown');
const fc = s => [...s].map((c, i) => ({ m: 8 + i * 10, wet: c === '1' })), say = (n, s) => JSON.stringify(R.rdOutlook(n, fc(s)));
ok(say(false, '000000') === '["rdPtNo",55]' && say(false, '001110') === '["rdPtIn",30]' && say(true, '111111') === '["rdPtNow"]' && say(true, '110000') === '["rdPtStop",30]', 'no rain, rain in 30 minutes, raining, stops in 30 minutes');
ok(say(true, '100110') === '["rdPtStop",60]' && say(false, '1000') === '["rdPtIn",10]', 'a break in the rain is not the end of it; rain in the next frame');
ok(say(false, '00') === 'null' && say(true, '00') === '["rdPtNow"]' && say(null, '000000') === 'null', 'a short forecast promises nothing, and no measurement says nothing');
ok(R.radarHere({ lat: 32.47, lon: 34.97 }) && !R.radarHere({ lat: 48.85, lon: 2.35 }) && !R.radarHere(null), 'shown in Israel only');
ok(R.RD_BASE.land.length > 0 && R.RD_BASE.lakes.length >= 2 && R.RD_BASE.land.every(r => r.length % 2 === 0 && r.length >= 6), 'base map data');
console.log(failed ? 'SOME FAILED' : 'all radar tests passed'); process.exit(failed ? 1 : 0);
