import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

// web/charts.js is a plain browser script that also exports its pure geometry when `module` exists
const mod = { exports: {} };
vm.runInNewContext(readFileSync(new URL('../web/charts.js', import.meta.url), 'utf8'), { module: mod, document: {} });
// the script ran in another realm: its arrays and objects have another prototype, so results are cloned before deepEqual
const clone = x => JSON.parse(JSON.stringify(x));
const C = Object.fromEntries(['slices', 'ringStarts', 'signedBar', 'scaleLine', 'candleGeometry'].map(k => [k, (...a) => clone(mod.exports[k](...a))]));

test('slices: biggest first, the tail merged into 기타, bad values left out, fractions add up to 1', () => {
  const items = [{ label: 'a', value: 10 }, { label: 'b', value: 30 }, { label: 'c', value: 0 }, { label: 'd', value: -5 }, { label: 'e', value: NaN }, { label: 'f', value: '9' }, ...'ghijklm'.split('').map(l => ({ label: l, value: 1 }))];
  const r = C.slices(items, 3);
  assert.deepEqual(r.slices.map(s => s.label), ['b', 'a', 'g', '기타 6개']);
  assert.equal(r.total, 47);
  assert.ok(Math.abs(r.slices.reduce((a, s) => a + s.frac, 0) - 1) < 1e-9);
  assert.deepEqual(C.slices([{ label: 'x', value: 0 }]), { total: 0, slices: [] });
  assert.deepEqual(C.slices([]), { total: 0, slices: [] });
});

test('ringStarts are the running sum of the fractions', () => {
  const s = C.ringStarts([0.5, 0.25, 0.25]);
  assert.deepEqual(s, [0, 0.5, 0.75]);
});

test('signedBar: side by sign, length against the largest, clamped, zero and junk safe', () => {
  assert.deepEqual(C.signedBar(5, 10), { side: 'pos', pct: 50 });
  assert.deepEqual(C.signedBar(-10, 10), { side: 'neg', pct: 100 });
  assert.equal(C.signedBar(50, 10).pct, 100);
  assert.deepEqual(C.signedBar(0, 0), { side: 'pos', pct: 0 });
  assert.equal(C.signedBar(NaN, 10).pct, 0);
});

test('scaleLine: the lowest value is at the bottom, the highest at the top, a flat series in the middle, one point in the middle', () => {
  const r = C.scaleLine([10, 20, 15], 100, 50, 5);
  assert.equal(r.lo, 10); assert.equal(r.hi, 20);
  assert.equal(r.pts[0][1], 45); assert.equal(r.pts[1][1], 5); // y grows downward
  assert.equal(r.pts[0][0], 5); assert.equal(r.pts[2][0], 95);
  assert.deepEqual(C.scaleLine([7, 7], 100, 50).pts.map(p => p[1]), [25, 25]);
  assert.deepEqual(C.scaleLine([7], 100, 50).pts, [[50, 25]]);
});

test('candleGeometry: wick spans high..low, body spans open..close, up when close >= open, a doji still has a body line', () => {
  const g = C.candleGeometry([{ o: 100, h: 120, l: 90, c: 110 }, { o: 110, h: 112, l: 80, c: 85 }, { o: 90, h: 95, l: 85, c: 90 }], 300, 100, 0);
  assert.equal(g.lo, 80); assert.equal(g.hi, 120);
  const [a, b, d] = g.items;
  assert.equal(a.up, true); assert.equal(b.up, false); assert.equal(d.up, true);
  assert.equal(a.wickTop, 0); assert.equal(b.wickBottom, 100);
  assert.ok(a.bodyTop > a.wickTop && a.bodyTop + a.bodyH < a.wickBottom);
  assert.equal(d.bodyH, 1); // open == close: a one-pixel line, not nothing
  assert.deepEqual(C.candleGeometry([], 100, 100).items, []);
});

test('candleGeometry: when every price is the same the candle sits in the middle, not at the bottom', () => {
  const g = C.candleGeometry([{ o: 5, h: 5, l: 5, c: 5 }], 100, 100, 0);
  assert.equal(g.items[0].wickTop, 50); assert.equal(g.items[0].wickBottom, 50);
});
