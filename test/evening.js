// „Sanfter Abend“ (src/evening.js): Sonnenstand gegen bekannte Werte, die Kurve steigt stetig ohne Sprünge.
const assert = require('node:assert');
const e = require('../src/evening');
const B = { lat: 52.5, lon: 13.4 }, T = s => +new Date(s);
assert.ok(Math.abs(e.sunHeight(T('2026-06-21T11:08Z'), B) - 60.9) < 0.3, 'Mittag zur Sommersonnenwende');
assert.ok(Math.abs(e.sunHeight(T('2026-12-21T14:54Z'), B) + 0.83) < 0.4, 'Sonnenuntergang zur Wintersonnenwende');
for (const day of ['2026-12-21', '2026-03-20', '2026-06-21']) for (const at of [B, { lat: 48.1, lon: 11.6 }, { lat: 69.6, lon: 18.9 }, { lat: -33.9, lon: 151.2 }]) {
  let p = null, max = 0;
  for (let m = 0; m < 1440; m++) { const k = e.level('sun', T(day + 'T00:00Z') + m * 60e3, at); assert.ok(k >= 0 && k <= 1); if (p !== null && m % 1440) max = Math.max(max, Math.abs(k - p)); p = k; }
  if (Math.abs(at.lat) < 60) assert.ok(max < 0.03, day + ' sprunghaft: ' + max);
}
const L = (w, h, m = 0) => e.level(w, +new Date(2026, 11, 21, h, m));
assert.strictEqual(L('20', 19, 59), 0); assert.ok(Math.abs(L('20', 21) - 0.5) < 0.01); assert.strictEqual(L('20', 22), 1); assert.strictEqual(L('20', 3), 1); assert.ok(Math.abs(L('20', 7) - 0.5) < 0.01); assert.strictEqual(L('20', 9), 0);
assert.ok(L('22', 23, 59) > 0.99);
assert.strictEqual(e.kelvin(0, 'mid'), 6500); assert.strictEqual(e.kelvin(1, 'strong'), 3400);
assert.deepStrictEqual(e.rgb(6500), [1, 1, 1]); const c = e.rgb(3400); assert.ok(c[0] === 1 && c[1] < 1 && c[2] < c[1]);
assert.strictEqual(e.norm({ when: 'x', strength: 'y', wall: false }).when, 'sun');
console.log('evening ok');
