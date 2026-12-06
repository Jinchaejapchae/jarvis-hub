import test from 'node:test';
import assert from 'node:assert/strict';
import { computeLevels, cleanBars, atr, dailyVol, smaSeries, chartData, HORIZONS } from '../server/levels.mjs';

const near = (a, b, why) => assert.ok(Math.abs(a - b) < 1e-9, `${why}: ${a} vs ${b}`);
const day = i => new Date(Date.UTC(2025, 0, 1 + i)).toISOString().slice(0, 10);
const bars = closes => closes.map((c, i) => ({ t: day(i), o: c, h: c + 1, l: c - 1, c }));

// ---- hand-worked: closes 100..399 (300 bars), every bar high = close + 1, low = close - 1, so every true range is exactly 2
test('uptrend by hand: ATR 2, pullback zone [average, average + 2], close far above it -> "wait" at the top of the zone', () => {
  const r = computeLevels(bars(Array.from({ length: 300 }, (_, i) => 100 + i)));
  assert.equal(r.price, 399); assert.equal(r.bars, 300); assert.equal(r.asOf, day(299)); near(r.atr, 2, 'atr');
  const [s, m, l] = r.horizons;
  // short: average of 380..399 = 389.5, rose from 384.5 five bars ago; zone [389.5, 391.5]; stop = 391.5 - 1.5 x 2; target = entry + 2 x risk
  assert.equal(s.ok, true); assert.equal(s.trend, 'up'); near(s.avg, 389.5, 's avg'); assert.equal(s.entryKind, 'wait');
  near(s.zone.high, 391.5, 's zone'); near(s.entry, 391.5, 's entry'); near(s.stop, 388.5, 's stop'); near(s.target, 397.5, 's target'); near(s.riskPct, 3 / 391.5, 's risk');
  near(s.swingLow, 389, 's swing low'); near(s.swingHigh, 400, 's swing high'); assert.deepEqual([s.swing, m.swing, l.swing], [10, 40, 120]);
  // mid: average of 340..399 = 369.5; stop = 371.5 - 2.5 x 2
  near(m.avg, 369.5, 'm avg'); near(m.entry, 371.5, 'm entry'); near(m.stop, 366.5, 'm stop'); near(m.target, 381.5, 'm target');
  // long: average of 200..399 = 299.5; stop = 301.5 - 3.5 x 2
  near(l.avg, 299.5, 'l avg'); near(l.entry, 301.5, 'l entry'); near(l.stop, 294.5, 'l stop'); near(l.target, 315.5, 'l target');
  // 52-week: 250 bars = closes 150..399, highs +1, lows -1
  near(r.high52, 400, 'high52'); near(r.low52, 149, 'low52'); near(r.posIn52, (399 - 149) / (400 - 149), 'posIn52'); assert.equal(r.yearBars, 250);
});

test('downtrend by hand: close below the average -> "reclaim" at the average itself, trend "down"', () => {
  const r = computeLevels(bars(Array.from({ length: 300 }, (_, i) => 500 - i)));
  assert.equal(r.price, 201); near(r.atr, 2, 'atr');
  const s = r.horizons[0]; // the last 20 closes are 201..220: average 210.5
  assert.equal(s.trend, 'down'); assert.equal(s.entryKind, 'reclaim'); near(s.entry, 210.5, 'entry'); near(s.stop, 207.5, 'stop'); near(s.target, 216.5, 'target');
});

test('close inside the pullback zone -> the entry is the close itself ("in")', () => {
  // 299 closes at 100, then the last one 100.5 with the usual +-1 high/low: average20 = 100.025, zone top = average + ATR
  const c = Array(299).fill(100); c.push(100.5);
  const r = computeLevels(bars(c)), s = r.horizons[0];
  assert.equal(s.entryKind, 'in'); near(s.entry, 100.5, 'entry'); assert.ok(s.entry >= s.zone.low && s.entry <= s.zone.high);
  near(s.stop, s.entry - 1.5 * r.atr, 'stop');
});

test('close exactly on the average is inside the zone ("in"), not a reclaim', () => {
  const pat = [100, 102, 104, 103, 101]; // the 20-day average is exactly 102 every day; 297 bars end on the "102" of the pattern
  const s = computeLevels(bars(Array.from({ length: 297 }, (_, i) => pat[i % 5]))).horizons[0];
  near(s.avg, 102, 'avg'); assert.equal(s.trend, 'side'); assert.equal(s.entryKind, 'in'); near(s.entry, 102, 'entry');
});
test('a gap counts in the true range: the previous close is part of it', () => {
  const flat = Array.from({ length: 45 }, (_, i) => ({ t: day(i), o: 100, h: 101, l: 99, c: 100 })); // true range 2 each
  const gap = [...flat, { t: day(45), o: 110, h: 111, l: 109, c: 110 }]; // high - low = 2, but |high - previous close| = 11
  near(atr(cleanBars(gap)), (13 * 2 + 11) / 14, 'atr with a gap');
});
test('exactly the minimum history works, one bar less is refused (40 bars for short)', () => {
  assert.equal(computeLevels(walk(2, 40)).horizons[0].ok, true);
  const r = computeLevels(walk(2, 39)).horizons[0]; assert.equal(r.ok, false); assert.match(r.reason, /40개 이상 필요한데 39개뿐/);
});
test('a stop that would be zero or below is refused with its own sentence (a huge range against a small price)', () => {
  const rows = Array.from({ length: 60 }, (_, i) => ({ t: day(i), o: 10, h: 30, l: 1, c: 10 + (i % 2) * 0.01 })); // ATR 29, entry about 10, stop 10 - 1.5 x 29 < 0
  const s = computeLevels(rows).horizons[0];
  assert.equal(s.ok, false); assert.match(s.reason, /손절가가 0 이하/);
});

// ---- an independent implementation (plain loops, written differently) against the module on seeded random walks
function reference(rows) {
  const b = rows.map(r => ({ c: r.c, h: r.h, l: r.l })), n = b.length;
  let trs = 0; for (let i = n - 14; i < n; i++) trs += Math.max(b[i].h - b[i].l, Math.abs(b[i].h - b[i - 1].c), Math.abs(b[i].l - b[i - 1].c));
  const A = trs / 14;
  const rets = []; for (let i = n - 60; i < n; i++) rets.push(Math.log(b[i].c / b[i - 1].c));
  const mu = rets.reduce((x, y) => x + y, 0) / rets.length;
  const V = Math.sqrt(rets.reduce((x, y) => x + (y - mu) * (y - mu), 0) / (rets.length - 1));
  const out = {};
  for (const h of HORIZONS) {
    if (n < h.minBars) continue;
    let s1 = 0, s0 = 0; for (let k = 0; k < h.ma; k++) { s1 += b[n - 1 - k].c; s0 += b[n - 1 - h.slopeBars - k].c; }
    const avg = s1 / h.ma, old = s0 / h.ma, P = b[n - 1].c;
    const trend = P > avg && avg > old ? 'up' : P < avg && avg < old ? 'down' : 'side';
    const entry = P < avg ? avg : Math.min(P, avg + A), kind = P < avg ? 'reclaim' : P <= avg + A ? 'in' : 'wait';
    const stop = entry - h.atrK * A, sd = V * Math.sqrt(h.window);
    out[h.key] = { trend, entry, kind, stop, target: entry + 2 * (entry - stop), lo1: P * Math.exp(-sd), hi1: P * Math.exp(sd), lo2: P * Math.exp(-2 * sd), hi2: P * Math.exp(2 * sd) };
  }
  return { A, V, out };
}
function walk(seed, len) { // mulberry32: a small seeded generator, so the same walk comes back every run
  let a = seed >>> 0; const rnd = () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  let p = 100; const rows = [];
  for (let i = 0; i < len; i++) { const o = p; p = Math.max(1, p * (1 + (rnd() - 0.48) * 0.04)); const h = Math.max(o, p) * (1 + rnd() * 0.01), l = Math.min(o, p) * (1 - rnd() * 0.01); rows.push({ t: day(i), o, h, l, c: p }); }
  return rows;
}
test('matches an independent implementation on 60 seeded random walks, and every entry kind and trend shows up', () => {
  const kinds = new Set(), trends = new Set();
  for (let seed = 1; seed <= 60; seed++) {
    const rows = walk(seed, 260 + (seed % 7) * 10), R = computeLevels(rows), ref = reference(rows);
    near(R.atr, ref.A, `seed ${seed} atr`); near(R.volDaily, ref.V, `seed ${seed} vol`);
    for (const h of R.horizons) {
      assert.equal(h.ok, true, `seed ${seed} ${h.key}`); const e = ref.out[h.key];
      assert.equal(h.trend, e.trend, `seed ${seed} ${h.key} trend`); assert.equal(h.entryKind, e.kind, `seed ${seed} ${h.key} kind`);
      for (const [a, k] of [[h.entry, 'entry'], [h.stop, 'stop'], [h.target, 'target'], [h.range1.low, 'lo1'], [h.range1.high, 'hi1'], [h.range2.low, 'lo2'], [h.range2.high, 'hi2']]) near(a, e[k], `seed ${seed} ${h.key} ${k}`);
      assert.ok(h.stop < h.entry && h.entry < h.target, 'stop < entry < target');
      assert.equal(h.targetInRange, h.target <= h.range1.high);
      kinds.add(h.entryKind); trends.add(h.trend);
    }
  }
  assert.deepEqual([...kinds].sort(), ['in', 'reclaim', 'wait']); assert.deepEqual([...trends].sort(), ['down', 'side', 'up']);
});

// ---- limits and bad data
test('a horizon with too little history says so in plain words; the others still compute', () => {
  const r = computeLevels(walk(3, 120)); // 120 bars: short (40) and mid (100) are fine, long (240) is not
  assert.equal(r.horizons[0].ok, true); assert.equal(r.horizons[1].ok, true);
  assert.equal(r.horizons[2].ok, false); assert.match(r.horizons[2].reason, /240개 이상 필요한데 120개뿐/);
});
test('too few bars for anything throws a plain sentence; 30 bars is the smallest that works', () => {
  assert.throws(() => computeLevels(walk(1, 29)), /너무 짧습니다 \(29개, 최소 30개\)/);
  const r = computeLevels(walk(1, 30)); // 30 bars: volatility needs 30 returns, which 30 bars cannot give -> every horizon says why
  assert.ok(r.horizons.every(h => h.ok === false));
  assert.equal(computeLevels(walk(1, 45)).horizons[0].ok, true);
});
test('a flat price (no movement at all) is reported, not divided by zero', () => {
  const r = computeLevels(Array.from({ length: 300 }, (_, i) => ({ t: day(i), o: 50, h: 50, l: 50, c: 50 })));
  assert.equal(r.horizons[0].ok, false); assert.match(r.horizons[0].reason, /변동이 없어/); assert.equal(r.posIn52, null);
});
test('cleanBars: sorts, keeps the last bar of a day, skips unreadable rows, rejects prices <= 0, falls back to the close when high/low are missing', () => {
  const out = cleanBars([{ t: '2026-01-03T00:00:00Z', c: 3 }, { t: '2026-01-01', c: 1, h: 1.5, l: 0.5 }, { t: '2026-01-03', c: 4, h: 4, l: 2 }, { t: 'x', c: 9 }, { t: '2026-01-02', c: NaN }]);
  assert.deepEqual(out.map(b => [b.t, b.c, b.h, b.l]), [['2026-01-01', 1, 1.5, 0.5], ['2026-01-03', 4, 4, 2]]);
  assert.equal(cleanBars([{ t: '2026-01-05', c: 7 }])[0].h, 7);
  assert.throws(() => cleanBars([{ t: '2026-01-01', c: 0 }]), /0 이하/); assert.throws(() => cleanBars(null), /올바르지 않습니다/);
  assert.equal(atr(cleanBars(walk(1, 14))), null); assert.equal(dailyVol(cleanBars(walk(1, 20))), null);
});
test('the same input always gives the same answer, also when a day comes twice (the later time wins, not the later row)', () => {
  const rows = walk(9, 300); assert.deepEqual(computeLevels(rows), computeLevels([...rows].reverse()));
  const dup = [{ t: '2026-01-03T09:00:00+09:00', c: 3 }, { t: '2026-01-03T15:30:00+09:00', c: 4 }];
  assert.equal(cleanBars(dup)[0].c, 4); assert.equal(cleanBars([...dup].reverse())[0].c, 4);
});
test('hold stop: the same ATR distance below the latest close, always below it (uptrend case: close 399, ATR 2)', () => {
  const [s, m, l] = computeLevels(bars(Array.from({ length: 300 }, (_, i) => 100 + i))).horizons;
  near(s.holdStop, 396, 'short'); near(m.holdStop, 394, 'mid'); near(l.holdStop, 392, 'long');
  const down = computeLevels(bars(Array.from({ length: 300 }, (_, i) => 500 - i))).horizons[0]; // reclaim: the entry stop (207.5) is ABOVE the close 201, the hold stop is not
  assert.ok(down.stop > 201); near(down.holdStop, 198, 'hold stop below the close');
  const tiny = computeLevels(Array.from({ length: 60 }, (_, i) => ({ t: day(i), o: 10, h: 30, l: 1, c: 10 + (i % 2) * 0.01 }))).horizons[0]; assert.equal(tiny.ok, false); // no entry stop, so no hold stop either
});
test('an average with no slope is "side" on both sides of it (periodic closes: the 20-day average is exactly 102 every day)', () => {
  const pat = [100, 102, 104, 103, 101], mk = n => bars(Array.from({ length: n }, (_, i) => pat[i % 5]));
  const below = computeLevels(mk(300)).horizons[0]; // last close 101 < 102
  const above = computeLevels(mk(298)).horizons[0]; // last close 104 > 102
  near(below.avg, 102, 'avg'); assert.equal(below.slope, 0); assert.equal(below.trend, 'side');
  near(above.avg, 102, 'avg'); assert.equal(above.slope, 0); assert.equal(above.trend, 'side');
});
test('a gap DOWN counts in the true range too (|low - previous close|)', () => {
  const flat = Array.from({ length: 45 }, (_, i) => ({ t: day(i), o: 100, h: 101, l: 99, c: 100 }));
  const gap = [...flat, { t: day(45), o: 90, h: 91, l: 89, c: 90 }]; // high - low = 2, |high - prev| = 9, |low - prev| = 11
  near(atr(cleanBars(gap)), (13 * 2 + 11) / 14, 'atr with a gap down');
});
test('a close that never changes (but bars with a range) has no volatility: said in plain words, no "100 ~ 100" range', () => {
  const rows = Array.from({ length: 300 }, (_, i) => ({ t: day(i), o: 100, h: 101, l: 99, c: 100 }));
  const r = computeLevels(rows); assert.equal(r.volDaily, 0);
  for (const h of r.horizons) { assert.equal(h.ok, false); assert.match(h.reason, /하나도 변하지 않아/); }
});
test('a bar with only an open falls back to open and close', () => {
  const b = cleanBars([{ t: '2026-01-06', o: 5, c: 7 }])[0]; assert.equal(b.h, 7); assert.equal(b.l, 5);
});

test('chartData: the last 260 bars, and averages on the WHOLE history cut to the same bars (closes 100..399)', () => {
  const c = chartData(bars(Array.from({ length: 300 }, (_, i) => 100 + i)));
  assert.equal(c.bars.length, 260); assert.equal(c.bars[0].t, day(40)); assert.equal(c.bars.at(-1).t, day(299));
  assert.deepEqual(Object.keys(c.sma).sort(), ['20', '200', '60']); for (const k of Object.keys(c.sma)) assert.equal(c.sma[k].length, 260);
  near(c.sma[20].at(-1), 389.5, 'sma20 last'); near(c.sma[60].at(-1), 369.5, 'sma60 last'); near(c.sma[200].at(-1), 299.5, 'sma200 last');
  near(c.sma[20][0], 130.5, 'sma20 at the first shown bar'); // shown bar 0 is bar 40 (close 140): its 20 closes are 121..140
  assert.equal(c.sma[200].filter(v => v === null).length, 159); // the 200-day average first exists at bar 199, which is shown bar 159
  near(c.sma[200][159], 199.5, 'first sma200 (closes 100..299)');
});
test('chartData with no limit keeps every bar (the chart shows the whole history)', () => {
  const c = chartData(bars(Array.from({ length: 300 }, (_, i) => 100 + i)), Infinity);
  assert.equal(c.bars.length, 300); assert.equal(c.bars[0].t, day(0)); for (const k of Object.keys(c.sma)) assert.equal(c.sma[k].length, 300);
  near(c.sma[20][19], 109.5, 'first sma20 (closes 100..119)');
});
test('smaSeries is null before the window is full and exact after; a bar keeps its open, or the close when the open is missing', () => {
  assert.deepEqual(smaSeries([1, 2, 3, 4], 2), [null, 1.5, 2.5, 3.5]); assert.deepEqual(smaSeries([1, 2], 3), [null, null]);
  const b = chartData([{ t: '2026-01-01', o: 9, h: 12, l: 8, c: 10 }, { t: '2026-01-02', c: 11 }], 5).bars;
  assert.deepEqual([b[0].o, b[0].h, b[0].l, b[0].c], [9, 12, 8, 10]); assert.deepEqual([b[1].o, b[1].h, b[1].l, b[1].c], [11, 11, 11, 11]);
});
