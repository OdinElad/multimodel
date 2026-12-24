// Pure parts of the map layers (2.9.0): colours, direction of the wind, agreement, the field between the towns, regions, clouds. Run: node tests/layers.test.js
const assert = require('assert'), fs = require('fs'), path = require('path'), vm = require('vm');
const R = require('../src/radar.js'); Object.assign(global, { RD_BOX: R.RD_BOX, mercY: R.mercY, mercLat: R.mercLat, RD_CITY: R.RD_CITY });
const L = require('../src/layers.js');
let n = 0; const ok = (m, f) => { f(); n++; console.log('ok   ' + m); };
ok('colours: the ends stay, the middle is between its neighbours', () => {
  const S = [[0, '#000000'], [10, '#ffffff']]; assert.deepStrictEqual(L.lyRgb(S, -5), [0, 0, 0]); assert.deepStrictEqual(L.lyRgb(S, 50), [255, 255, 255]); assert.deepStrictEqual(L.lyRgb(S, 5), [128, 128, 128]);
  for (const k in L.LY_COL) for (let i = 1; i < L.LY_COL[k].length; i++) assert(L.LY_COL[k][i][0] > L.LY_COL[k][i - 1][0]);
});
ok('text on a colour can always be read (contrast of 4 and up)', () => {
  const lum = c => c.map(x => x / 255).map(x => x <= .03928 ? x / 12.92 : ((x + .055) / 1.055) ** 2.4).reduce((s, x, i) => s + x * [.2126, .7152, .0722][i], 0), cr = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + .05) / (y + .05) };
  for (const [k, S] of [['temp', L.LY_COL.temp], ['sea', L.LY_COL.sea], ['temp in Moscow', R.RD_AREA.mow.temp]]) { for (let v = S[0][0]; v <= S[S.length - 1][0]; v += .25) { const c = L.lyRgb(S, v), i = L.lyInk(c); assert(cr(c, i === '#ffffff' ? [255, 255, 255] : [11, 20, 36]) >= 4, `${k} ${v} ${cr(c, i === '#ffffff' ? [255, 255, 255] : [11, 20, 36]).toFixed(2)}`); } }
});
ok('wind direction: the mean goes around north, a missing model is left out, opposite winds have none', () => {
  assert(Math.abs((L.lyDir([350, 10], [10, 10]) + 180) % 360 - 180) < .01); assert(Math.abs(L.lyDir([90, null, 90], [5, 5, 20]) - 90) < .01); assert.strictEqual(L.lyDir([0, 180], [10, 10]), null); assert.strictEqual(L.lyDir([null], [3]), null);
});
ok('agreement: by the gap between the warmest and the coldest model, and never from one model', () => {
  assert.strictEqual(L.lyAgree([10, 11, 12.5]).k, 'hi'); assert.strictEqual(L.lyAgree([10, 14, null]).k, 'md'); assert.strictEqual(L.lyAgree([10, 15.5]).k, 'lo'); assert.strictEqual(L.lyAgree([10, null]), null); assert.strictEqual(L.lyAgree([]), null);
});
ok('field: a town keeps its own value, a missing town is filled by its neighbours, far away there is no colour', () => {
  const P = [[32, 35], [32, 36], [31, 35]], G = L.lyGrid(P, 28, 70), S = [[0, '#000000'], [100, '#ffffff']], out = new Uint8ClampedArray(G.W * G.H * 4), at = (la, lo) => { const y = Math.floor((G.yn - R.mercY(la)) / (G.yn - G.ys) * G.H), x = Math.floor((lo - R.RD_BOX.map.w) / (R.RD_BOX.map.e - R.RD_BOX.map.w) * G.W); return (y * G.W + x) * 4 };
  L.lyField(G, i => [0, 100, 50][i], S, out, 3); assert(out[at(32, 35)] < 15 && out[at(32, 36)] > 240, 'own value'); assert.strictEqual(out[at(32, 35) + 3], 255); assert.strictEqual(out[at(34.5, 32) + 3], 0, 'far');
  L.lyField(G, i => [null, 100, 100][i], S, out, 3); assert(out[at(32, 35)] > 250); L.lyField(G, () => null, S, out, 3); assert.strictEqual(out[at(32, 35) + 3], 0);
});
ok('two answers from both sides of midnight are read at the same hour', () => { assert.deepStrictEqual(L.lyShift({ a: [1, 2, 3], x: 5 }, 0, 7200, 5), { a: [null, null, 1, 2, 3] }); assert.deepStrictEqual(L.lyShift({ a: [1, 2, 3] }, 3600, 0, 3), { a: [2, 3, null] }); });
ok('regions: inside and outside a border', () => { const q = [[31, 34], [31, 35], [32, 35], [32, 34]]; assert(L.lyInRing(31.5, 34.5, q)); assert(!L.lyInRing(31.5, 35.5, q)); assert(!L.lyInRing(30.5, 34.5, q)); });
ok('clouds: warm ground is see-through, cold high cloud is white', () => { const d = new Uint8ClampedArray([40, 40, 40, 255, 170, 170, 170, 255]); L.lyCloudPx(d); assert.strictEqual(d[3], 0); assert(d[7] > 235 && d[4] === 255); });
ok('clouds in the cold: the ground is not a cloud, and Israel keeps its numbers', () => {
  global.rdA = R.RD_AREA.il; assert.deepStrictEqual(L.lyCloudAt(-20), [72, 160]); global.rdA = R.RD_AREA.mow; for (const T of [-25, -10, 0, 10, 28]) { const [a, b] = L.lyCloudAt(T), d = new Uint8ClampedArray([80 - 2.35 * T, 0, 0, 255, 200 + (T < -20 ? 10 : 0), 0, 0, 255]); L.lyCloudPx(d, a, b); assert(b > a + 50 && d[3] < 12 && d[7] > 225, T + ': ' + [a, b, d[3], d[7]]); }
  assert.deepStrictEqual(L.lyCloudAt(null), L.lyCloudAt(0)); global.rdA = R.RD_AREA.il;
});
ok('points of the sea carry the name of a town', () => { for (const p of L.LY_SEA) assert(p[2] < 0 || Math.hypot(p[0] - R.RD_CITY[p[2]][0], p[1] - R.RD_CITY[p[2]][1]) < .3, JSON.stringify(p)); });
ok('every text of the layers is there in the 14 languages, with its variables', () => {
  const s = fs.readFileSync(path.join(__dirname, '../src/i18n_v3.js'), 'utf8'), c = {}; vm.createContext(c); vm.runInContext('const L={length:14},S={};' + s + ';this.S=S', c);
  const src = fs.readFileSync(path.join(__dirname, '../src/layers.js'), 'utf8'), K = [...L.LY_IDS.map(k => 'ly_' + k), 'lyW1n', 'lyW2n', 'lyW3n', 'lyMap', 'lyMapSub', 'lyMapSub2', 'lyNoHere', 'lyBar', ...['2', '5', '6', '7', '8', '9', '10', '11', '33', '53', '54'].map(x => 'wt' + x), ...[...src.matchAll(/t\('(ly[A-Z]\w*)'/g)].map(m => m[1]).filter(k => k !== 'lyW')];
  for (const k of new Set(K)) { const a = c.S[k]; assert(a && a.length === 14, k); const v = x => (x.match(/\{\w\}/g) || []).sort().join(); for (const x of a) { assert(x && v(x) === v(a[0]), k + ': ' + x); assert(!/[\u2013\u2014]/.test(x), k) } }
});
ok('map/land.webp is there and light', () => assert(fs.statSync(path.join(__dirname, '../map/land.webp')).size < 40000));
console.log(`all ${n} layer tests passed`);
