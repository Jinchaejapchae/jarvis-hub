import test from 'node:test';
import assert from 'node:assert/strict';
import { weeklyRows } from '../server/levels.mjs';
import { computeStyles, simulate, RULES, COST_BP, channelOverlay, rangeOverlay, diagOverlay, trendChannel, protractorChannel, swingDiagOverlay, viewOverlays } from '../server/styles.mjs';

const K = COST_BP / 10_000;
const near = (a, b, why) => assert.ok(Math.abs(a - b) < 1e-9, `${why}: ${a} vs ${b}`);
const day = i => new Date(Date.UTC(2025, 0, 1 + i)).toISOString().slice(0, 10);
const rule = key => RULES.find(r => r.key === key);
// a bar from [open, high, low, close, volume]
const mk = list => list.map(([o, h, l, c, v = 1000], i) => ({ t: day(i), ms: Date.parse(day(i)), o, h, l, c, v }));
const flat = n => Array.from({ length: n }, () => [100, 101, 99, 100]); // every true range is exactly 2
const ret = (exit, entry) => (exit * (1 - K)) / (entry * (1 + K)) - 1;

// ---- turtle by hand: 25 flat bars (N = 2), bar 25 breaks out, the order fills at bar 26's open
test('turtle20 by hand: breakout close fills at the next open, stop = entry - 2 x N, a gap through the stop fills at the open', () => {
  const b = mk([...flat(25), [101, 106, 100, 105], [106, 108, 105, 107], [107, 108, 106, 107], [100, 101, 89, 90]]);
  const s = simulate(b, rule('turtle20'));
  // N at the signal bar = (19 x 2 + TR 6) / 20 = 2.2; stop = 106 - 4.4 = 101.6 (not touched on bars 26, 27); bar 28 opens at 100, below the stop -> fills at the open
  assert.equal(s.trades, 1); assert.equal(s.open, false); assert.equal(s.wins, 0);
  near(s.avgRet, ret(100, 106), 'gap fill at the open'); near(s.total, ret(100, 106), 'total');
  assert.equal(s.from, day(20)); assert.equal(s.to, day(28));
});
test('turtle20 by hand: exit when the close is below the lowest low of the previous 10 days, fills at the next open', () => {
  const rows = [...flat(25), [101, 106, 100, 105], [106, 108, 105, 107]];
  for (let k = 0; k < 9; k++) rows.push([107, 108, 105, 107]); // bars 27..35: lows of bars 26..35 are all 105
  rows.push([107, 107, 103.5, 104]); // bar 36: close 104 < 105 -> exit signal; its low 103.5 stays above the stop 101.6
  rows.push([103, 104, 102, 103]); // bar 37: the exit fills at this open (low 102 > 101.6)
  const s = simulate(mk(rows), rule('turtle20'));
  assert.equal(s.trades, 1); near(s.avgRet, ret(103, 106), 'exit at the next open');
});
test('a trade still held at the end is marked at the last close with the exit cost', () => {
  const rows = [...flat(25), [101, 106, 100, 105], [106, 108, 105, 107], [107, 109, 106, 108]];
  const s = simulate(mk(rows), rule('turtle20'));
  assert.equal(s.trades, 1); assert.equal(s.open, true); near(s.avgRet, ret(108, 106), 'marked at the close');
});

// ---- darvas by hand: peak high 120 at bar 10, lowest low since 95, breakout close 121 at bar 69
test('darvas by hand: box 95..120, entry at the next open, stop at the box bottom, a gap below it fills at the open', () => {
  const rows = flat(70); rows[10] = [100, 120, 99, 100]; rows[30] = [100, 101, 95, 100]; rows[69] = [100, 122, 100, 121];
  const bars = mk([...rows, [121, 123, 120, 122], [94, 95, 90, 92]]);
  const st = computeStyles(bars.slice(0, 70)).styles.find(x => x.key === 'darvas');
  assert.equal(st.signal, true); assert.match(st.conds[0].detail, /95 ~ 120/);
  const s = simulate(bars, rule('darvas'));
  assert.equal(s.trades, 1); near(s.avgRet, ret(94, 121), 'gap below the box bottom fills at the open');
});
test('darvas: a high that stood fewer than 3 bars is no box', () => {
  const rows = flat(70); rows[67] = [100, 120, 99, 100]; rows[69] = [100, 122, 100, 121];
  const st = computeStyles(mk(rows)).styles.find(x => x.key === 'darvas');
  assert.equal(st.signal, false); assert.match(st.conds[0].detail, /없음/);
});

// ---- oneil by hand: volume exactly 1.5 x the 50-day average counts, one share less does not
test('oneil by hand: breakout on 1.5x volume enters, the 7% stop fills at the stop price', () => {
  const rows = flat(65).map(r => [...r, 1000]); rows.push([101, 106, 100, 105, 1500], [106, 108, 105, 107, 1000], [99.5, 100, 98, 99, 1000]);
  const s = simulate(mk(rows), rule('oneil'));
  assert.equal(s.trades, 1); near(s.avgRet, ret(106 * 0.93, 106), 'stop at 93 %'); // 98.58 is between the open 99.5 and the low 98
  const weak = flat(65).map(r => [...r, 1000]); weak.push([101, 106, 100, 105, 1499]);
  const st = computeStyles(mk(weak)).styles.find(x => x.key === 'oneil');
  assert.equal(st.conds[0].ok, true); assert.equal(st.conds[1].ok, false); assert.equal(st.signal, false);
});
test('oneil without volume data is not computed, the others still are', () => {
  const rows = mk(flat(70)); for (const b of rows) b.v = null;
  const r = computeStyles(rows);
  const o = r.styles.find(x => x.key === 'oneil'); assert.equal(o.ok, false); assert.match(o.reason, /거래량/);
  assert.equal(r.styles.find(x => x.key === 'turtle20').ok, true);
});

// ---- minervini by hand: closes 100..399, highs +1 lows -1
test('minervini by hand on a clean uptrend: all seven conditions hold', () => {
  const bars = mk(Array.from({ length: 300 }, (_, i) => [100 + i, 101 + i, 99 + i, 100 + i]));
  const m = computeStyles(bars).styles.find(x => x.key === 'minervini');
  assert.equal(m.ok, true); assert.equal(m.of, 7); assert.equal(m.passed, 7); assert.equal(m.signal, true);
  assert.match(m.conds[0].detail, /150일 324\.50 · 200일 299\.50/); assert.match(m.conds[2].detail, /277\.50 → 299\.50/); assert.match(m.conds[3].detail, /374\.50/);
  assert.match(m.conds[5].detail, /52주 저가 149 대비 167\.8%/); assert.match(m.conds[6].detail, /52주 고가 400 대비 -0\.2%/);
  near(m.levels.exit, 374.5, 'exit line = 50-day average');
});
test('minervini: a downtrend fails the average conditions; too few bars is said plainly', () => {
  const down = mk(Array.from({ length: 300 }, (_, i) => [500 - i, 501 - i, 499 - i, 500 - i]));
  const m = computeStyles(down).styles.find(x => x.key === 'minervini');
  assert.equal(m.signal, false); assert.equal(m.conds[0].ok, false); assert.equal(m.conds[2].ok, false);
  const short = computeStyles(mk(flat(100))).styles.find(x => x.key === 'minervini');
  assert.equal(short.ok, false); assert.match(short.reason, /251개 이상 필요한데 100개뿐/);
});

// ---- levels and the 52-week ratio
test('turtle levels by hand: trigger = highest high of the last 20 bars, stop = trigger - 2 N when no signal, exit line = lowest low of the last 10', () => {
  const b = mk(flat(70)); const t = computeStyles(b).styles.find(x => x.key === 'turtle20');
  assert.equal(t.signal, false); near(t.levels.trigger, 101, 'trigger'); near(t.levels.N, 2, 'N'); near(t.levels.stop, 97, 'stop'); near(t.levels.exit, 99, 'exit'); assert.equal(t.levels.stopFrom, 'trigger');
});
test('high52 is the close over the highest high of the last 250 bars; no entry rule, no history', () => {
  const b = mk(Array.from({ length: 300 }, (_, i) => [100 + i, 101 + i, 99 + i, 100 + i]));
  const h = computeStyles(b).styles.find(x => x.key === 'high52');
  assert.equal(h.ok, true); near(h.ratio, 399 / 400, 'ratio'); assert.equal(h.high, 400); assert.equal(h.low, 149); assert.equal(h.sim, null);
});
test('computeStyles: too short is a plain sentence, input is not changed, unreadable rows are skipped', () => {
  assert.throws(() => computeStyles(mk(flat(30))), /너무 짧습니다 \(30개, 최소 62개\)/);
  const rows = Array.from({ length: 70 }, (_, i) => ({ t: day(i), o: 100, h: 101, l: 99, c: 100, v: 1000 })); const copy = JSON.stringify(rows);
  rows.push({ t: 'x', c: 5 }); const copy2 = JSON.stringify(rows);
  const r = computeStyles(rows); assert.equal(r.bars, 70); assert.equal(JSON.stringify(rows), copy2); assert.notEqual(copy, copy2);
});

// ---- an independent reference (arrays and explicit state, written apart from the module) on seeded random walks
function rng(seed) { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32); }
function walk(seed, n) {
  const r = rng(seed); let c = 100; const out = [];
  for (let i = 0; i < n; i++) {
    const o = c * (1 + (r() - 0.5) * 0.02); c = o * (1 + (r() - 0.46) * 0.04);
    out.push({ t: day(i), ms: Date.parse(day(i)), o, h: Math.max(o, c) * (1 + r() * 0.01), l: Math.min(o, c) * (1 - r() * 0.01), c, v: Math.round(1000 * (0.5 + r() * (r() < 0.1 ? 4 : 1.5))) });
  }
  return out;
}
function reference(bars, key) {
  const n = bars.length, C = bars.map(b => b.c), H = bars.map(b => b.h), L = bars.map(b => b.l), O = bars.map(b => b.o), V = bars.map(b => b.v);
  const sum = a => a.reduce((x, y) => x + y, 0), sma = (i, m) => (i < m - 1 ? NaN : sum(C.slice(i - m + 1, i + 1)) / m);
  const tr = i => Math.max(H[i] - L[i], Math.abs(H[i] - C[i - 1]), Math.abs(L[i] - C[i - 1])), N20 = i => sum(Array.from({ length: 20 }, (_, k) => tr(i - k))) / 20;
  const hh = (a, b) => Math.max(...H.slice(a, b + 1)), ll = (a, b) => Math.min(...L.slice(a, b + 1));
  const box = i => { const w = H.slice(i - 59, i + 1), top = Math.max(...w), j = i - 59 + w.indexOf(top); return i - j < 3 ? null : { top, bottom: ll(j + 1, i) }; };
  let warm, enter, leave, stop;
  if (key === 'turtle20' || key === 'turtle55') {
    const a = key === 'turtle20' ? 20 : 55, b = key === 'turtle20' ? 10 : 20; warm = Math.max(a, b, 20);
    enter = i => C[i] > hh(i - a, i - 1); leave = i => C[i] < ll(i - b, i - 1); stop = (i, p) => p - 2 * N20(i);
  } else if (key === 'minervini') {
    warm = 249;
    enter = i => { const c = C[i], hi = hh(i - 249, i), lo = ll(i - 249, i); return c > sma(i, 150) && c > sma(i, 200) && sma(i, 150) > sma(i, 200) && sma(i, 200) > sma(i - 22, 200) && sma(i, 50) > sma(i, 150) && sma(i, 50) > sma(i, 200) && c > sma(i, 50) && c >= 1.3 * lo && c >= 0.75 * hi; };
    leave = i => C[i] < sma(i, 50); stop = () => null;
  } else if (key === 'darvas') {
    warm = 60; enter = i => { const x = box(i - 1); return x !== null && C[i] > x.top; }; leave = i => { const x = box(i - 1); return x !== null && C[i] < x.bottom; };
    stop = i => { const x = box(i - 1); return x === null ? null : x.bottom; };
  } else if (key === 'channel5' || key === 'channel10') {
    const K = key === 'channel5' ? 5 : 10; warm = 60;
    const chan = i => { // written apart from the module: swing highs by window comparison, the last two that are confirmed by bar i
      const ps = []; for (let p = K; p <= i - K; p++) if (Math.max(...H.slice(p - K, p)) <= H[p] && Math.max(...H.slice(p + 1, p + K + 1)) < H[p]) ps.push(p);
      if (ps.length < 2) return null; const p1 = ps[ps.length - 2], p2 = ps[ps.length - 1]; if (p1 < i - 150) return null;
      const sl = (H[p2] - H[p1]) / (p2 - p1), up = x => H[p1] + sl * (x - p1); let off = 0; for (let k = p1; k <= p2; k++) off = Math.min(off, L[k] - up(k));
      return off < 0 ? { up, low: x => up(x) + off } : null;
    };
    enter = i => { const c = chan(i); return c !== null && C[i] > c.up(i) && C[i - 1] <= c.up(i - 1); }; leave = i => { const c = chan(i); return c !== null && C[i] < c.low(i); }; stop = () => null;
  } else {
    warm = 60; enter = i => C[i] > hh(i - 60, i - 1) && V[i] >= 1.5 * (sum(V.slice(i - 50, i)) / 50); leave = i => C[i] < sma(i, 50); stop = (i, p) => p * 0.93;
  }
  const done = []; let held = null, buy = false, sell = false;
  for (let i = warm; i < n; i++) {
    if (buy && held === null) { held = { at: i, px: O[i], stopPx: stop(i - 1, O[i]) }; } buy = false;
    if (held !== null) {
      if (sell) { done.push({ at: held.at, out: i, r: (O[i] * (1 - K)) / (held.px * (1 + K)) - 1 }); held = null; }
      else if (held.stopPx !== null && L[i] <= held.stopPx) { done.push({ at: held.at, out: i, r: (Math.min(O[i], held.stopPx) * (1 - K)) / (held.px * (1 + K)) - 1 }); held = null; }
    }
    sell = false;
    if (held === null) buy = enter(i); else sell = leave(i);
  }
  if (held !== null) done.push({ at: held.at, out: n - 1, r: (C[n - 1] * (1 - K)) / (held.px * (1 + K)) - 1 });
  return done;
}
test('simulate agrees with an independent reference on 60 seeded random walks (all seven rules), and the walks really trade', () => {
  const seen = {};
  for (let seed = 1; seed <= 60; seed++) {
    const bars = walk(seed * 7919, 700);
    for (const key of ['turtle20', 'turtle55', 'minervini', 'darvas', 'channel5', 'channel10', 'oneil']) {
      const got = simulate(bars, rule(key)), want = reference(bars, key);
      assert.equal(got.trades, want.length, `${key} seed ${seed}: trade count`);
      let total = 1; for (const t of want) total *= 1 + t.r;
      near(got.total, total - 1, `${key} seed ${seed}: total`);
      if (want.length) { near(got.avgRet, want.reduce((a, t) => a + t.r, 0) / want.length, `${key} seed ${seed}: average`); near(got.worst, Math.min(...want.map(t => t.r)), `${key} seed ${seed}: worst`); assert.equal(got.wins, want.filter(t => t.r > 0).length); }
      seen[key] = (seen[key] ?? 0) + want.length;
    }
  }
  for (const key of ['turtle20', 'turtle55', 'minervini', 'darvas', 'channel5', 'channel10', 'oneil']) assert.ok(seen[key] >= 20, `${key} traded only ${seen[key]} times over all walks`);
});
test('simulate: stats on few trades are flagged as not enough, buy and hold pays the entry cost', () => {
  const rows = [...flat(25), [101, 106, 100, 105], [106, 108, 105, 107], [107, 109, 106, 108]];
  const s = simulate(mk(rows), rule('turtle20'));
  assert.equal(s.enough, false); near(s.hold, (108 * (1 - K)) / (100 * (1 + K)) - 1, 'hold from the close of the first usable day (bar 20)');
});

// ---- boundaries: a close that only EQUALS the line is not a breakout / not an exit; a low that touches the stop stops it
test('turtle: a close equal to the previous 20-day high is no breakout; a close equal to the previous 10-day low is no exit', () => {
  const eq = simulate(mk([...flat(25), [100, 101, 99, 101], ...flat(3)]), rule('turtle20'));
  assert.equal(eq.trades, 0);
  const rows = [...flat(25), [101, 106, 100, 105], [106, 108, 105, 107]];
  for (let k = 0; k < 9; k++) rows.push([107, 108, 105, 107]);
  rows.push([107, 107, 105.5, 105], [103, 104, 102, 103]); // close 105 == the lowest low 105 of the previous 10 bars: still held
  const s = simulate(mk(rows), rule('turtle20'));
  assert.equal(s.trades, 1); assert.equal(s.open, true); near(s.avgRet, ret(103, 106), 'marked at the last close 103');
});
test('darvas: a low that only touches the box bottom stops the trade at the bottom; of equal highs the first one makes the box', () => {
  const rows = flat(70); rows[10] = [100, 120, 99, 100]; rows[30] = [100, 101, 95, 100]; rows[69] = [100, 122, 100, 121];
  const s = simulate(mk([...rows, [121, 123, 95, 122]]), rule('darvas'));
  assert.equal(s.trades, 1); near(s.avgRet, ret(95, 121), 'low == stop fills at the stop');
  const tie = flat(70); tie[10] = [100, 120, 99, 100]; tie[15] = [100, 101, 95, 100]; tie[20] = [100, 120, 99, 100]; tie[69] = [100, 122, 100, 121];
  assert.match(computeStyles(mk(tie)).styles.find(x => x.key === 'darvas').conds[0].detail, /95 ~ 120/);
});
test('minervini boundaries: the 200-day average equal to 22 bars ago is not rising; a close exactly 75 % of the 52-week high counts', () => {
  const closes = Array.from({ length: 260 }, (_, i) => (i < 38 ? 150 : i < 60 ? 210 : i < 110 ? 100 : i < 238 ? 200 : 210));
  const m = computeStyles(mk(closes.map(c => [c, c + 1, c - 1, c]))).styles.find(x => x.key === 'minervini');
  assert.deepEqual(m.conds.map(c => c.ok), [true, true, false, true, true, true, true]); // only "rising" fails: 4620 - 4620 over 200 days is exactly 0
  const rows = Array.from({ length: 300 }, () => [300, 301, 299, 300]); rows[100] = [300, 400, 299, 300];
  assert.equal(computeStyles(mk(rows)).styles.find(x => x.key === 'minervini').conds[6].ok, true);
  const low = Array.from({ length: 300 }, () => [285, 286, 284, 285]); low[100] = [285, 400, 284, 285]; // 285 is 71.25 % of 400
  assert.equal(computeStyles(mk(low)).styles.find(x => x.key === 'minervini').conds[6].ok, false);
});
test('turtle levels include today: trigger = highest high and exit line = lowest low of the last bars with today counted', () => {
  const rows = flat(70); rows[69] = [100, 105, 97, 100];
  const t = computeStyles(mk(rows)).styles.find(x => x.key === 'turtle20');
  near(t.levels.trigger, 105, 'trigger'); near(t.levels.exit, 97, 'exit'); near(t.levels.N, 2.3, 'N'); near(t.levels.stop, 105 - 4.6, 'stop');
});
test('oneil: the base is the previous 60 bars, not 59', () => {
  const rows = flat(71).map(r => [...r, 1000]); rows[10] = [100, 104, 99, 100, 1000]; rows[70] = [101, 103.5, 100, 103, 1500];
  const o = computeStyles(mk(rows)).styles.find(x => x.key === 'oneil');
  assert.equal(o.conds[0].ok, false); assert.match(o.conds[0].detail, /104/);
});

test('an exit signal sells at the next open even when that day the low also touches the stop', () => {
  const rows = [...flat(25), [101, 106, 100, 105], [106, 108, 105, 107]];
  for (let k = 0; k < 9; k++) rows.push([107, 108, 105, 107]);
  rows.push([107, 107, 103.5, 104]); // close 104 < 105: exit signal
  rows.push([104, 104, 100, 101]); // the low 100 is below the stop 101.6, but the order is "sell at the open" 104
  const s = simulate(mk(rows), rule('turtle20'));
  assert.equal(s.trades, 1); near(s.avgRet, ret(104, 106), 'sold at the open, not at the stop');
});
test('darvas on the breakout day shows the box that was broken (the one the stop uses); without a signal it shows the box of today', () => {
  const rows = flat(70); rows[10] = [100, 120, 99, 100]; rows[30] = [100, 101, 95, 100]; rows[69] = [100, 122, 100, 121];
  const d = computeStyles(mk(rows)).styles.find(x => x.key === 'darvas');
  assert.equal(d.signal, true); near(d.levels.top, 120, 'top'); near(d.levels.bottom, 95, 'bottom'); near(d.levels.stop, 95, 'stop'); assert.equal(d.levels.broken, true);
  const quiet = flat(70); quiet[10] = [100, 120, 99, 100]; quiet[30] = [100, 101, 95, 100];
  const q = computeStyles(mk(quiet)).styles.find(x => x.key === 'darvas');
  assert.equal(q.signal, false); near(q.levels.top, 120, 'top'); near(q.levels.bottom, 95, 'bottom'); assert.equal(q.levels.broken, false);
});
test('oneil needs volume in the latest 51 bars, not just somewhere', () => {
  const rows = mk(flat(80)); rows[79].v = null;
  assert.equal(computeStyles(rows).styles.find(x => x.key === 'oneil').ok, false);
  const mid = mk(flat(80)); mid[40].v = null; // inside the last 51 bars, not the newest
  assert.equal(computeStyles(mid).styles.find(x => x.key === 'oneil').ok, false);
  const old = mk(flat(80)); for (let i = 0; i < 20; i++) old[i].v = null;
  assert.equal(computeStyles(old).styles.find(x => x.key === 'oneil').ok, true);
});

// ---- parallel channel (구현), by hand with channel5 (K = 5). Highs peak at bar 10 (120) and bar 20 (130); the lowest low between them is 90 at bar 15.
function chanBars() {
  const rows = [];
  for (let i = 0; i < 70; i++) rows.push([100, 105, 95, 100]);
  rows[10] = [100, 120, 98, 110]; rows[20] = [110, 130, 100, 115]; rows[15] = [100, 104, 90, 95];
  for (const k of [8, 9, 11, 12, 18, 19, 21, 22]) rows[k] = [100, 106, 96, 100]; // below both peaks, so each is a swing high only at 10 and 20
  return rows;
}
test('channel by hand: upper line through (10,120) and (20,130), lower parallel through the lowest low between them, mid halfway', () => {
  const st = computeStyles(mk(chanBars())).styles.find(x => x.key === 'channel5');
  // bars 10 and 20 are swing highs: every neighbour within 5 bars has a lower high
  assert.equal(st.ok, true);
  const L = st.levels, slope = 10 / 10, d = 90 - (120 + slope * 5); // lowest low relative to the upper line is at bar 15
  near(L.trigger, 120 + slope * (70 - 10), 'upper line one bar after the last bar (bar 70)'); near(L.exit, L.trigger + d, 'lower line'); near(L.mid, L.trigger + d / 2, 'middle line');
  assert.equal(L.from, day(10)); assert.equal(L.to, day(20));
});
test('channel: the peak at bar 20 is a swing high only from bar 25 on (K = 5); at bar 24 there is no channel yet, at bar 25 there is', () => {
  const bars = mk(chanBars()), r = rule('channel5');
  assert.equal(r.conds(24, bars)[0].ok, false); assert.equal(r.conds(25, bars)[0].ok, true);
});
test('channel has no look-ahead: the conditions at bar i are the same on the whole series and on the series cut at i', () => {
  for (const seed of [3, 11, 29]) {
    const bars = walk(seed * 104729, 400);
    for (const key of ['channel5', 'channel10']) {
      const r = rule(key);
      for (let i = r.warmup; i < 400; i += 7) {
        const a = r.conds(i, bars).map(c => c.ok), b = r.conds(i, bars.slice(0, i + 1)).map(c => c.ok);
        assert.deepEqual(a, b, `${key} seed ${seed} bar ${i}`);
        assert.equal(r.exit(i, bars), r.exit(i, bars.slice(0, i + 1)), `${key} seed ${seed} bar ${i} exit`);
      }
    }
  }
});
test('channel by hand: a fresh cross above the upper line (150 -> 190 at bar 80) buys at the next open, a close below the lower line sells at the next open', () => {
  const rows = chanBars(); while (rows.length < 130) rows.push([61, 62, 60, 61]);
  for (let i = 70; i < 80; i++) rows[i] = [100, 105, 95, 100];
  rows[80] = [185, 230, 184, 225]; rows[81] = [226, 228, 224, 227]; rows[82] = [227, 229, 225, 228]; rows[83] = [100, 101, 59, 60]; rows[84] = [61, 62, 60, 61];
  // upper(80) = 120 + 70 = 190 < close 225 and upper(79) = 189 >= close 100; lower(83) = 120 + 73 - 35 = 158 > close 60
  const s = simulate(mk(rows), rule('channel5'));
  assert.equal(s.trades, 1); assert.equal(s.open, false); near(s.avgRet, ret(61, 226), 'buy at bar 81 open 226, sell at bar 84 open 61');
});
const longRows = (n = 130) => { const rows = chanBars(); while (rows.length < n) rows.push([100, 105, 95, 100]); return rows; }; // upper(x) = 120 + (x - 10), lower(x) = upper(x) - 35
test('channel: a close that stays above the line is no new cross, a close exactly ON the line is no cross, a previous close exactly on the line still allows one', () => {
  const r = rule('channel5');
  let rows = longRows(); rows[80] = [195, 200, 194, 195]; rows[81] = [195, 200, 194, 196]; // upper(80) = 190, upper(81) = 191
  assert.equal(r.conds(80, mk(rows))[1].ok, true); assert.equal(r.conds(81, mk(rows))[1].ok, false);
  rows = longRows(); rows[80] = [185, 191, 184, 190]; assert.equal(r.conds(80, mk(rows))[1].ok, false, 'a close equal to the line is not above it');
  rows = longRows(); rows[79] = [188, 190, 187, 189]; rows[80] = [189, 196, 188, 195]; assert.equal(r.conds(80, mk(rows))[1].ok, true, 'previous close 189 = upper(79): on the line, then above');
});
test('channel: a close exactly on the lower line does not exit, one cent below does', () => {
  const r = rule('channel5'); let rows = longRows(); rows[83] = [160, 161, 150, 158]; // lower(83) = 120 + 73 - 35 = 158
  assert.equal(r.exit(83, mk(rows)), false); rows[83] = [160, 161, 150, 157.99]; assert.equal(r.exit(83, mk(rows)), true);
});
test('channel: of two equal highs the later one is the swing high, the earlier one is not; the window reaches 150 bars back and not 151', () => {
  const r = rule('channel5'); let rows = longRows(); rows[9] = [100, 120, 98, 110]; // same high as the peak at bar 10: bar 10 stays a swing high (earlier equal highs are allowed), bar 9 does not
  assert.equal(r.conds(25, mk(rows))[0].ok, true); assert.match(r.conds(25, mk(rows))[0].detail, new RegExp(day(10)));
  rows = longRows(200); assert.equal(r.conds(160, mk(rows))[0].ok, true); assert.equal(r.conds(161, mk(rows))[0].ok, false); // first swing high at bar 10: 160 - 150 = 10 is still inside
});
test('channel: the lower line is set by the lowest low from the first peak to the second peak, both peaks included', () => {
  const lines = rows => { const L = computeStyles(mk(rows)).styles.find(x => x.key === 'channel5').levels; return L.exit - L.trigger; };
  let rows = longRows(); near(lines(rows), -35, 'lowest low in between: bar 15 (90 against the line at 125)');
  rows = longRows(); rows[10] = [100, 120, 50, 110]; near(lines(rows), 50 - 120, 'the first peak bar itself has the lowest low');
  rows = longRows(); rows[20] = [110, 130, 40, 115]; near(lines(rows), 40 - 130, 'the second peak bar itself has the lowest low');
});
test('channel levels: a close already above the upper line is flagged, and a line run out to a price of zero or less is not shown as a price', () => {
  const rows = longRows(70); rows[69] = [160, 170, 159, 169]; // upper(69) = 179 -> still below the line; make it above:
  rows[69] = [180, 190, 179, 185];
  const up = computeStyles(mk(rows)).styles.find(x => x.key === 'channel5').levels; assert.equal(up.above, true);
  const steep = []; for (let i = 0; i < 240; i++) steep.push([100, 101, 99, 100]);
  steep[100] = [100, 400, 99, 100]; steep[110] = [100, 200, 99, 100];
  const st = computeStyles(mk(steep)).styles.find(x => x.key === 'channel5');
  assert.equal(st.levels.trigger, undefined); assert.equal(st.levels.offscale, true);
});
test('channel: asking again after the same array grew gives the same answer as a fresh copy', () => {
  const bars = walk(99, 300), r = rule('channel5'); r.conds(299, bars); // fills the cache for 300 bars
  const more = walk(99, 400); for (let k = 300; k < 400; k++) bars.push(more[k]);
  for (let i = 310; i < 400; i++) assert.deepEqual(r.conds(i, bars), r.conds(i, bars.slice()), `bar ${i}`);
});
test('channel: with no confirmed swing highs there is no channel and no signal; levels are empty', () => {
  const st = computeStyles(mk(flat(80))).styles.find(x => x.key === 'channel5');
  assert.equal(st.ok, true); assert.equal(st.signal, false); assert.equal(st.levels.trigger, undefined); assert.equal(st.conds[0].ok, false);
});
test('channel rules say they are the program\'s own definition', () => {
  for (const k of ['channel5', 'channel10']) assert.match(rule(k).source, /구현/);
});

test('channelOverlay by hand: the lines a chart draws are the rule\'s lines at the last bar (upper through 120 and 130, lower 35 below, mid between)', () => {
  const rows = mk(chanBars()), o = channelOverlay(rows, 5), last = rows.length - 1;
  assert.equal(o.K, 5); assert.deepEqual(o.p1, { t: day(10), h: 120 }); assert.deepEqual(o.p2, { t: day(20), h: 130 });
  const up = 120 + (last - 10); // slope 1 per bar
  assert.deepEqual(o.upper.map(p => p.t), [day(10), day(last)]); near(o.upper[0].v, 120, 'upper at the first peak'); near(o.upper[1].v, up, 'upper at the last bar');
  near(o.lower[0].v, 120 - 35, 'lower at the first peak'); near(o.lower[1].v, up - 35, 'lower at the last bar'); near(o.mid[1].v, up - 17.5, 'mid at the last bar'); near(o.width, 35, 'width');
  assert.equal(o.above, false);
  const rows2 = chanBars(); rows2[69] = [180, 190, 179, 185]; assert.equal(channelOverlay(mk(rows2), 5).above, true);
});
test('channelOverlay is the same channel the rule reports: its last-bar values equal the rule levels one bar earlier in time', () => {
  for (const seed of [5, 17, 41]) {
    const bars = walk(seed * 7, 300), o = channelOverlay(bars, 10), st = computeStyles(bars).styles.find(x => x.key === 'channel10');
    if (!o || o.offscale) continue; // (the next bar's line is one slope step further than the last bar's)
    const slope = o.upper[1].v - o.upper[0].v, span = bars.findIndex(b => b.t === o.upper[1].t) - bars.findIndex(b => b.t === o.upper[0].t);
    near(st.levels.trigger, o.upper[1].v + slope / span, `seed ${seed}: upper line one bar after the last`); near(st.levels.exit, o.lower[1].v + slope / span, `seed ${seed}: lower line`);
  }
});
test('channelOverlay: null with no channel or too few bars, offscale for a line that runs to zero, and K is part of the answer', () => {
  assert.equal(channelOverlay(mk(flat(80)), 5), null); assert.equal(channelOverlay(mk(flat(30)), 5), null);
  const steep = []; for (let i = 0; i < 240; i++) steep.push([100, 101, 99, 100]); steep[100] = [100, 400, 99, 100]; steep[110] = [100, 200, 99, 100];
  assert.deepEqual(channelOverlay(mk(steep), 5), { K: 5, offscale: true });
  const w = walk(5 * 7, 300); assert.notDeepEqual(channelOverlay(w, 5), channelOverlay(w, 10));
});

// ---- review fixes: chart and rules tab agree, `above` is about the upper line, K, the 62-bar boundary, unsorted input
const chLevels = (rows, key = 'channel5') => computeStyles(mk(rows)).styles.find(x => x.key === key).levels;
test('channel: the chart and the rules tab give the same offscale answer (a line that runs below zero is hidden in both)', () => {
  const down = []; for (let i = 0; i < 199; i++) down.push([100, 101, 99, 100]); down[100] = [100, 200, 99, 100]; down[110] = [100, 190, 99, 100]; // falling channel
  const rise = longRows(240); rise[100] = [100, 400, 99, 100]; rise[110] = [100, 200, 99, 100]; rise[104] = [100, 101, 1, 100]; // sharp drop between the peaks
  for (const [name, rows] of [['down', down], ['rise', rise], ['plain', chanBars()]]) {
    const o = channelOverlay(mk(rows), 5), L = chLevels(rows);
    assert.equal(!!(o && o.offscale), !!L.offscale, `${name}: overlay offscale = ${o && o.offscale}, levels offscale = ${L.offscale}`);
    if (o && !o.offscale) assert.ok(Number.isFinite(L.trigger) && L.trigger > 0, `${name}: drawn channel has levels`);
    if (o && o.offscale) assert.ok(L.trigger === undefined || L.trigger === null, `${name}: no price shown when the chart draws nothing`);
  }
});
test('channelOverlay.above means the close is over the UPPER line, not just over the mid line', () => {
  const rows = chanBars(), last = rows.length - 1, up = 120 + (last - 10); // upper at the last bar; mid = up - 17.5
  rows[last] = [up - 10, up - 5, up - 11, up - 8]; assert.equal(channelOverlay(mk(rows), 5).above, false, 'above the mid line, below the upper one');
  rows[last] = [up - 10, up + 5, up - 11, up + 1]; assert.equal(channelOverlay(mk(rows), 5).above, true);
});
test('channelOverlay: K is the swing size asked for, and 61 bars is too few while 62 is enough', () => {
  const w = walk(5 * 7, 300); assert.equal(channelOverlay(w, 10)?.K ?? 10, 10);
  const o10 = channelOverlay(mk(longRows(240)), 10); assert.ok(o10 === null || o10.K === 10);
  const rows = chanBars(); assert.equal(channelOverlay(mk(rows.slice(0, 61)), 5), null); assert.ok(channelOverlay(mk(rows.slice(0, 62)), 5) !== null);
});
test('channelOverlay: unsorted or duplicated rows give the same channel as clean ones', () => {
  const clean = mk(chanBars()), messy = [...clean.slice(30), ...clean.slice(0, 30), clean[40]];
  assert.deepEqual(channelOverlay(messy, 5), channelOverlay(clean, 5));
});

// ---- 전체 기간 평행선 (구현): by hand. Lowest low 180 at bar 5, highest high 240 at bar 25 -> line slope (240 - 180) / 20 = 3 per bar.
function rangeRows() {
  const rows = []; for (let i = 0; i < 40; i++) rows.push([200, 210, 195, 200]);
  rows[5] = [190, 192, 180, 185]; rows[25] = [230, 240, 228, 235];
  return rows;
}
test('rangeOverlay by hand: base line through the lowest low and the highest high, the parallel through the bar farthest from it', () => {
  const rows = rangeRows(), o = rangeOverlay(mk(rows)), last = 39, line = k => 180 + 3 * (k - 5);
  assert.deepEqual(o.lo, { t: day(5), l: 180 }); assert.deepEqual(o.hi, { t: day(25), h: 240 }); assert.equal(o.rising, true);
  assert.deepEqual(o.base.map(p => p.t), [day(5), day(last)]); near(o.base[0].v, 180, 'base at the low'); near(o.base[1].v, line(last), 'base at the last bar');
  // bars 6..39 are 195 / 210: farthest above the line is bar 6 (210 - 183 = 27), farthest below is bar 39 (195 - 282 = -87): the parallel goes below, 87 away
  let up = 0, dn = 0; for (let k = 5; k <= last; k++) { up = Math.max(up, rows[k][1] - line(k)); dn = Math.min(dn, rows[k][2] - line(k)); }
  const gap = up >= -dn ? up : dn; assert.equal(o.side, 'below'); assert.equal(gap, -87); near(o.gap, Math.abs(gap), 'gap'); near(o.parallel[1].v - o.base[1].v, gap, 'parallel offset at the last bar'); near(o.parallel[0].v - o.base[0].v, gap, 'parallel stays parallel');
});
test('rangeOverlay fib: parallels at 0.382 / 0.5 / 0.618 of the way from the base line to the outer parallel', () => {
  const o = rangeOverlay(mk(rangeRows())); // gap -87 (below), base at the last bar 282
  assert.deepEqual(o.fib.map(f => f.r), [0.382, 0.5, 0.618]);
  for (const f of o.fib) { near(f.line[1].v - o.base[1].v, -87 * f.r, `fib ${f.r} at the last bar`); near(f.line[0].v - o.base[0].v, -87 * f.r, `fib ${f.r} at the start`); assert.deepEqual(f.line.map(p => p.t), o.base.map(p => p.t)); }
});
test('rangeOverlay: falling when the high comes first, parallel on the side that strays most, null for one bar or the same bar, offscale below zero', () => {
  const rows = []; for (let i = 0; i < 30; i++) rows.push([100, 101, 99, 100]); rows[3] = [100, 150, 99, 100]; rows[20] = [100, 101, 60, 65];
  const o = rangeOverlay(mk(rows)); assert.equal(o.rising, false); assert.equal(o.hi.t, day(3)); assert.equal(o.lo.t, day(20)); // line from (3,150) to (20,60), slope -90/17
  assert.equal(rangeOverlay(mk([[1, 2, 1, 2]])), null); assert.equal(rangeOverlay(mk(flat(10))), null, 'every bar has the same high and low: the extremes are one bar');
  const steep = rows.map(r => [...r]); steep[20] = [100, 101, 20, 25]; // line (3,150) -> (20,20), slope -130/17: at bar 29 it is 20 - 130 * 9 / 17 < 0
  assert.deepEqual(rangeOverlay(mk(steep)), { offscale: true });
});

// ---- 고점 빗각 (구현), K = 10. All-period high 200 at bar 20, the first swing high after it is 150 at bar 50: L(x) = 200 - 5/3 * (x - 20), L(68) = 120, L(75) = 108.33, L(76) = 106.67.
function diagRows(n = 76) {
  const rows = []; for (let i = 0; i < n; i++) rows.push([120, 121, 119, 120]);
  rows[20] = [150, 200, 149, 160]; rows[50] = [140, 150, 139, 145];
  for (let i = 51; i <= 56; i++) rows[i] = [125, 126, 124, 125]; // keep the highs near the 150 peak only at bar 50
  if (n > 75) rows[75] = [112, 113, 108, 110]; // dips to the line (108 <= 108.33) and closes above it
  return rows;
}
const diagStyle = rows => computeStyles(mk(rows)).styles.find(x => x.key === 'diag_high');
test('diag_high by hand: crossed above at bar 69, stayed above, then a low at the line with a close above it is the signal', () => {
  const st = diagStyle(diagRows());
  assert.deepEqual(st.conds.map(c => c.ok), [true, true, true]); assert.equal(st.signal, true);
  near(st.levels.line, 200 - (5 / 3) * 56, 'the line one bar after today'); assert.equal(st.levels.from, day(20)); assert.equal(st.levels.to, day(50)); assert.equal(st.levels.above, true);
  assert.match(st.conds[1].detail, new RegExp(day(69)));
});
test('diag_high: no signal when the pullback closes below the line, when the low never reaches the line, or before any cross', () => {
  let rows = diagRows(); rows[75] = [112, 113, 100, 105]; assert.deepEqual(diagStyle(rows).conds.map(c => c.ok), [true, true, false], 'closed below the line (105 < 108.33)');
  rows = diagRows(); rows[75] = [120, 121, 119, 120]; assert.deepEqual(diagStyle(rows).conds.map(c => c.ok), [true, true, false], 'low 119 never came down to the line');
  rows = diagRows(63); assert.deepEqual(diagStyle(rows).conds.map(c => c.ok), [true, false, false], 'close 120 under the line 128 at bar 62: not crossed yet');
  rows = diagRows(); rows[74] = [120, 121, 100, 105]; assert.equal(diagStyle(rows).conds[1].ok, false, 'yesterday closed below the line (105 < 110): it did not stay above');
  rows = diagRows(); rows[72] = [120, 121, 100, 105]; assert.equal(diagStyle(rows).conds[1].ok, true, 'a dip below at bar 72 and a new cross at bar 73 still counts: the last cross is the one that matters'); assert.match(diagStyle(rows).conds[1].detail, new RegExp(day(73)));
});
test('diag_high exit is a close below the line, and the rule works in the simulation without throwing', () => {
  const rule = RULES.find(r => r.key === 'diag_high'), rows = diagRows(); rows[75] = [112, 113, 100, 105];
  assert.equal(rule.exit(75, mk(rows)), true); assert.equal(rule.exit(75, mk(diagRows())), false);
  assert.equal(rule.stop(), null); assert.ok(diagStyle(diagRows()).sim !== undefined);
});
test('diagOverlay high by hand: from the all-period high to the last bar through the first swing high; none without a confirmed swing high', () => {
  const o = diagOverlay(mk(diagRows())).high;
  assert.deepEqual(o.a, { t: day(20), h: 200 }); assert.deepEqual(o.b, { t: day(50), h: 150 }); assert.deepEqual(o.line.map(p => p.t), [day(20), day(75)]);
  near(o.line[0].v, 200, 'at the high'); near(o.line[1].v, 200 - (5 / 3) * 55, 'at the last bar'); assert.equal(o.above, true);
  assert.equal(diagOverlay(mk(flat(80))).high, null); assert.equal(diagOverlay(mk(flat(30))).high, null); assert.equal(diagOverlay(mk(flat(30))).low, null);
  const steep = diagRows(); steep[20] = [150, 2000, 149, 160]; assert.deepEqual(diagOverlay(mk(steep)).high, { offscale: true }, 'a line that runs below zero is not drawn');
});
// ---- 저점 빗각 (저-저-고): swing lows 80 at bar 30 and 90 at bar 60 (rising), a swing high 130 at bar 80
function lowRows(n = 95) {
  const rows = []; for (let i = 0; i < n; i++) rows.push([100, 101, 99, 100]);
  rows[30] = [95, 96, 80, 90]; rows[60] = [95, 96, 90, 95]; rows[80] = [110, 130, 100, 120];
  return rows;
}
test('diagOverlay low by hand: rising line through the last two swing lows, finished (저-저-고) once a swing high forms after the second low', () => {
  const o = diagOverlay(mk(lowRows())).low;
  assert.deepEqual(o.p1, { t: day(30), l: 80 }); assert.deepEqual(o.p2, { t: day(60), l: 90 }); assert.deepEqual(o.q, { t: day(80), h: 130 }); assert.equal(o.done, true);
  assert.deepEqual(o.line.map(p => p.t), [day(30), day(94)]); near(o.line[0].v, 80, 'at the first low'); near(o.line[1].v, 80 + 64 / 3, 'at the last bar'); assert.equal(o.above, false);
  const early = diagOverlay(mk(lowRows(85))).low; assert.equal(early.done, false, 'the swing high at bar 80 needs 10 bars after it'); assert.equal(early.q, null);
  const falling = lowRows(); falling[60] = [95, 96, 70, 95]; assert.equal(diagOverlay(mk(falling)).low, null, 'second low lower than the first: not a rising line');
});

// ---- 추세 채널 + 피보나치 (K = 5). Swing lows 80 (bar 20) and 90 (bar 40), swing highs 130 (bar 25) and 140 (bar 50): both rising = up.
function trendRows(n = 80) {
  const rows = []; for (let i = 0; i < n; i++) rows.push([100, 101, 99, 100]);
  rows[20] = [95, 96, 80, 90]; rows[40] = [95, 96, 90, 95]; rows[25] = [110, 130, 100, 120]; rows[50] = [110, 140, 100, 120];
  return rows;
}
test('trendChannel up by hand: base through the two swing lows, closed by a parallel through the highest high since the first low, ratio lines in between', () => {
  const rows = trendRows(), o = trendChannel(mk(rows), 5), line = k => 80 + 0.5 * (k - 20);
  assert.equal(o.K, 5); assert.equal(o.dir, 'up'); assert.deepEqual(o.p1, { t: day(20), v: 80 }); assert.deepEqual(o.p2, { t: day(40), v: 90 });
  let gap = 0; for (let k = 20; k <= 79; k++) gap = Math.max(gap, rows[k][1] - line(k)); near(o.gap, gap, 'gap = the highest high above the base line'); assert.equal(gap, 130 - line(25), 'the farthest bar is the swing high at bar 25 (130 - 82.5)');
  assert.deepEqual(o.levels.map(l => l.r), [0, 0.382, 0.5, 0.618, 1, 1.272, 1.618]);
  for (const lv of o.levels) { assert.deepEqual(lv.line.map(p => p.t), [day(20), day(79)]); near(lv.line[0].v, 80 + gap * lv.r, `ratio ${lv.r} at the first low`); near(lv.line[1].v, line(79) + gap * lv.r, `ratio ${lv.r} at the last bar`); }
});
test('trendChannel down: base through the two swing highs, closed through the lowest low; mixed swings, too few bars and levels at zero', () => {
  const rows = trendRows(); rows[25] = [110, 140, 100, 120]; rows[50] = [110, 130, 100, 120]; rows[20] = [95, 96, 90, 95]; rows[40] = [95, 96, 80, 90]; // highs 140 -> 130, lows 90 -> 80
  const o = trendChannel(mk(rows), 5); assert.equal(o.dir, 'down'); assert.deepEqual(o.p1, { t: day(25), v: 140 }); assert.deepEqual(o.p2, { t: day(50), v: 130 });
  const line = k => 140 - 0.4 * (k - 25); let gap = 0; for (let k = 25; k <= 79; k++) gap = Math.min(gap, rows[k][2] - line(k)); near(o.gap, Math.abs(gap), 'down gap'); near(o.levels.find(l => l.r === 1).line[1].v, line(79) + gap, 'the closing parallel at the last bar');
  const mixed = trendRows(); mixed[50] = [110, 125, 100, 120]; assert.equal(trendChannel(mk(mixed), 5), null, 'highs falling while lows rise');
  assert.equal(trendChannel(mk(flat(80)), 5), null); assert.equal(trendChannel(mk(trendRows().slice(0, 50)), 5), null, 'the second swing high (bar 50) is not confirmed yet');
});

// ---- 스윙 고점↔저점 대각선 (구현), K = 5: the last confirmed swing low (190, bar 30) and the last confirmed swing high (210, bar 50): slope 1
function swingDiagRows() {
  const rows = []; for (let i = 0; i < 80; i++) rows.push([200, 201, 199, 200]);
  rows[30] = [195, 196, 190, 192]; rows[50] = [205, 210, 200, 205];
  return rows;
}
test('swingDiagOverlay by hand: line through the last swing low and the last swing high, parallel through the farthest bar', () => {
  const rows = swingDiagRows(), o = swingDiagOverlay(mk(rows), 5), line = k => 190 + (k - 30);
  assert.deepEqual(o.lo, { t: day(30), l: 190 }); assert.deepEqual(o.hi, { t: day(50), h: 210 }); assert.equal(o.rising, true);
  assert.deepEqual(o.base.map(p => p.t), [day(30), day(79)]); near(o.base[0].v, 190, 'at the low'); near(o.base[1].v, line(79), 'at the last bar');
  let up = 0, dn = 0; for (let k = 30; k < 80; k++) { up = Math.max(up, rows[k][1] - line(k)); dn = Math.min(dn, rows[k][2] - line(k)); }
  assert.equal(o.side, 'below'); near(o.gap, -dn, 'gap'); assert.equal(dn, 199 - line(79)); near(o.parallel[1].v - o.base[1].v, dn, 'parallel offset');
  assert.deepEqual(o.fib.map(f => f.r), [0.382, 0.5, 0.618]);
  assert.equal(swingDiagOverlay(mk(flat(80)), 5), null); assert.equal(swingDiagOverlay(mk(swingDiagRows().slice(0, 50)), 5), null, 'too early: the swing high at bar 50 is not confirmed');
});
test('weeklyRows by hand: Monday-to-Sunday weeks labelled with the Monday, open of the first day, close of the last, summed volume', () => {
  const rows = [['2026-12-13', 9, 16, 9, 12, 50], ['2026-12-07', 10, 12, 9, 11, 100], ['2026-12-08', 11, 15, 10, 14, 200], ['2026-12-11', 14, 14, 8, 9, 300], ['2026-12-14', 9, 10, 8, 9, null]].map(([t, o, h, l, c, v]) => ({ t, o, h, l, c, v }));
  const w = weeklyRows(rows); assert.equal(w.length, 2);
  assert.deepEqual([w[0].t, w[0].o, w[0].h, w[0].l, w[0].c, w[0].v], ['2026-12-07', 10, 16, 8, 12, 650]); assert.deepEqual([w[1].t, w[1].o, w[1].h, w[1].l, w[1].c, w[1].v], ['2026-12-14', 9, 10, 8, 9, null]);
  assert.ok(w[0].ms < w[1].ms);
});
// ---- 각도기 채널 (인범 각도기 제조법): base line through the last two swing highs, ratio 1 through the swing low between them, lines at 0.5 steps (0 .. 2.5)
// K = 5: swing highs 1150 (bar 20) and 1180 (bar 50): slope 1 per bar, line(x) = 1150 + (x - 20); swing low 980 at bar 35: line(35) = 1165, gap = 185. Last bar 110: line = 1240.
function protRows() {
  const rows = []; for (let i = 0; i < 111; i++) rows.push([1000, 1001, 999, 1000]);
  rows[20] = [1100, 1150, 1099, 1120]; rows[50] = [1100, 1180, 1099, 1120]; rows[35] = [990, 991, 980, 985]; return rows;
}
test('protractorChannel: 0 through the last two swing highs, 1 through the swing low between them, 0.5 steps', () => {
  const o = protractorChannel(mk(protRows()), 5);
  assert.deepEqual(o.h1, { t: day(20), v: 1150 }); assert.deepEqual(o.h2, { t: day(50), v: 1180 }); assert.deepEqual(o.low, { t: day(35), v: 980 }); near(o.gap, 185, 'gap'); near(o.m, 1, 'slope per bar');
  assert.deepEqual(o.levels.map(l => l.r), [0, 0.5, 1, 1.5, 2, 2.5]);
  for (const l of o.levels) { assert.deepEqual(l.line.map(p => p.t), [day(20), day(110)]); near(l.line[0].v, 1150 - 185 * l.r, `ratio ${l.r} at the first high`); near(l.line[1].v, 1240 - 185 * l.r, `ratio ${l.r} at the last bar`); }
  assert.equal(o.levels.find(l => l.r === 1).line[0].v + 0, 965, 'ratio 1 at the first high: 1150 - 185');
});
test('protractorChannel: the lowest swing low between the two highs; none / too few / stale / unconfirmed gives null', () => {
  const two = protRows(); two[28] = [990, 991, 940, 985]; near(protractorChannel(mk(two), 5).low.v, 940, 'the lower of two swing lows between the highs'); near(protractorChannel(mk(two), 5).gap, (1150 + 8) - 940, 'gap from the lower low (line(28) = 1158)');
  const outside = protRows(); outside[10] = [990, 991, 900, 985]; outside[70] = [990, 991, 900, 985]; near(protractorChannel(mk(outside), 5).low.v, 980, 'swing lows before the first or after the second high do not count');
  const none = protRows(); none[35] = [1000, 1001, 999, 1000]; assert.equal(protractorChannel(mk(none), 5), null, 'no swing low between the highs');
  const one = protRows(); one[20] = [1000, 1001, 999, 1000]; assert.equal(protractorChannel(mk(one), 5), null, 'one swing high only');
  assert.equal(protractorChannel(mk(protRows().slice(0, 55)), 5), null, 'bar 50 is not confirmed yet (5 bars after it needed)');
  assert.equal(protractorChannel(mk(protRows().slice(0, 61)), 5), null, 'fewer than 62 bars');
  const stale = protRows(); for (let i = 111; i < 320; i++) stale.push([1000, 1001, 999, 1000]); assert.equal(protractorChannel(mk(stale), 5), null, 'first high older than 250 bars');
});
test('protractorChannel: a level that would reach a price of zero or less is left out; the base line or ratio 1 gone: offscale', () => {
  const low = protRows().map(r => r.map(v => v * 0.15)); // prices x 0.15: ratio 2.5 at the first high = 172.5 - 27.75 * 2.5 = 103.1 > 0
  assert.equal(protractorChannel(mk(low), 5).levels.length, 6);
  const deep = protRows(); deep[35] = [990, 991, 20, 985]; // gap = 1165 - 20 = 1145: ratio 1 at the first high = 1150 - 1145 > 0, ratio 1.5 = 1150 - 1717.5 < 0
  const d = protractorChannel(mk(deep), 5); assert.deepEqual(d.levels.map(l => l.r), [0, 0.5, 1], 'levels below zero dropped');
  const gone = protRows(); gone[35] = [990, 991, 1, 985]; gone[20] = [100, 1150, 99, 120]; // gap 1164: ratio 1 = 1150 - 1164 < 0
  assert.deepEqual(protractorChannel(mk(gone), 5), { K: 5, offscale: true });
});
test('viewOverlays has every line set, per swing size', () => {
  const o = viewOverlays(mk(trendRows())); assert.deepEqual(Object.keys(o).sort(), ['channels', 'diag', 'protractor', 'range', 'swing', 'trend']);
  for (const k of ['channels', 'trend', 'swing']) assert.deepEqual(Object.keys(o[k]).sort(), ['10', '5']);
});

// ---- 고점 빗각, the reference chart's way: major top (a fall of 20 % or more after it) -> tangent through the later swing highs -> width from the swing high farthest above the line -> ratio lines 0.5 / 1 / 1.5
// Top 200 at bar 20 (then 100: -50 %); swing highs 150 (bar 40) and 160 (bar 70) below it, the shallowest line goes through bar 70: L(x) = 200 - 0.8 (x - 20).
// Bar 100 (230) is above the old top: it is not a candidate for the line, but it is the swing high farthest above the line: 230 - L(100) = 230 - 136 = 94 = the ratio-1 width. It is itself no major top (bars after it stay at 225).
function fibRows() {
  const rows = []; for (let i = 0; i < 111; i++) rows.push([100, 101, 99, 100]);
  rows[20] = [150, 200, 149, 160]; rows[40] = [140, 150, 139, 145]; rows[70] = [150, 160, 149, 155]; rows[100] = [225, 230, 224, 228];
  for (let i = 101; i <= 110; i++) rows[i] = [225, 226, 224, 225];
  rows[110] = [225, 226, 220, 224]; // the low reaches the ratio-1 line (222) and the close stays above it
  return rows;
}
const fibStyle = (rows, key) => computeStyles(mk(rows)).styles.find(x => x.key === key);
test('diagOverlay high, reference-chart way: the tangent from the major top, width from the farthest swing high above it, ratio lines 0.5 / 1 / 1.5', () => {
  const o = diagOverlay(mk(fibRows())).high;
  assert.deepEqual(o.a, { t: day(20), h: 200 }); assert.deepEqual(o.b, { t: day(70), h: 160 }, 'the shallowest line, not the first swing high (bar 40)'); assert.deepEqual(o.q, { t: day(100), h: 230 }); near(o.gap, 94, 'width');
  assert.deepEqual(o.line.map(p => p.t), [day(20), day(110)]); near(o.line[0].v, 200, 'at the top'); near(o.line[1].v, 128, 'base at the last bar (200 - 0.8 * 90)');
  assert.deepEqual(o.levels.map(l => l.r), [0.5, 1, 1.5]);
  for (const l of o.levels) { near(l.line[0].v, 200 + 94 * l.r, `ratio ${l.r} at the top`); near(l.line[1].v, 128 + 94 * l.r, `ratio ${l.r} at the last bar`); }
  const none = fibRows(); none[100] = [100, 101, 99, 100]; for (let i = 101; i <= 110; i++) none[i] = [100, 101, 99, 100]; assert.deepEqual(diagOverlay(mk(none)).high.levels, [], 'no swing high above the line: the line only, no width');
  const small = fibRows().map(r => r.map(v => v * 0.9)); small[20] = [150, 170, 149, 160]; small[40] = [140, 150, 139, 145]; // a top that was never followed by a 20 % fall is no major top
  for (let i = 21; i < 111; i++) small[i] = [160, 161, 159, 160]; assert.equal(diagOverlay(mk(small)).high, null);
});
test('diagOverlay high keeps the old major top while a newer major top has no swing high under it yet (the reference chart keeps the 2021 top after later highs)', () => {
  const rows = fibRows(); rows[111] = [225, 300, 224, 290]; for (let i = 112; i <= 115; i++) rows[i] = [210, 220, 200, 205]; // new all-time high 300, then 200 (-33 %): a newer major top, but no swing high after it is confirmed
  const o = diagOverlay(mk(rows)).high;
  assert.deepEqual(o.a, { t: day(20), h: 200 }, 'falls back to the older top'); assert.deepEqual(o.b, { t: day(70), h: 160 }); assert.deepEqual(o.q, { t: day(100), h: 230 }); near(o.gap, 94, 'width unchanged');
  const later = fibRows(); later[111] = [225, 300, 224, 290]; for (let i = 112; i <= 130; i++) later[i] = [210, 220, 200, 205]; // bar 111 is a swing high by bar 121, but it is the newer top: the older top's width must not jump
  const o2 = diagOverlay(mk(later)).high; assert.deepEqual(o2.a, { t: day(20), h: 200 }); assert.deepEqual(o2.q, { t: day(100), h: 230 }); near(o2.gap, 94, 'width still 94 after the newer top is confirmed');
});
test('diag_fib1 / diag_fib05 by hand: yesterday above the line, today\'s low reaches it, today closes above it', () => {
  const s1 = fibStyle(fibRows(), 'diag_fib1'); assert.deepEqual(s1.conds.map(c => c.ok), [true, true, true]); assert.equal(s1.signal, true);
  near(s1.levels.line, 128 - 0.8 + 94, 'the ratio-1 line one bar after today (221.2)'); assert.equal(s1.levels.above, true);
  const s5 = fibStyle(fibRows(), 'diag_fib05'); assert.deepEqual(s5.conds.map(c => c.ok), [true, true, false], 'the 0.5 line is at 175: the low 220 never came down to it'); assert.equal(s5.signal, false);
  const away = fibRows(); away[110] = [225, 226, 224, 225]; assert.deepEqual(fibStyle(away, 'diag_fib1').conds.map(c => c.ok), [true, true, false], 'low 224 is above the line 222');
  const under = fibRows(); under[110] = [225, 226, 200, 210]; under[109] = [225, 226, 224, 225]; assert.deepEqual(fibStyle(under, 'diag_fib1').conds.map(c => c.ok), [true, true, false], 'close 210 under the line');
  const rule = RULES.find(r => r.key === 'diag_fib1'); assert.equal(rule.exit(110, mk(under)), true); assert.equal(rule.exit(110, mk(fibRows())), false); assert.equal(rule.stop(), null);
});
