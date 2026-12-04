import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { backtest, cleanRows } from '../server/backtest.mjs';

// the reference numbers come from trading-lab/backtest.py (pandas) on the same 400 daily bars
const REF = JSON.parse(readFileSync(new URL('./fixtures/backtest-ref.json', import.meta.url), 'utf8'));
const close = (a, b, why) => assert.ok(Math.abs(a - b) < 1e-9, `${why}: ${a} vs ${b}`);

test('backtest matches the Python reference (pandas) on 400 bars, three settings', () => {
  for (const c of REF.cases) {
    const r = backtest(REF.rows, { short: c.short, long: c.long, costBp: c.costBp });
    for (const side of ['strategy', 'hold']) for (const k of ['total', 'annual', 'maxDrawdown']) close(r[side][k], c[side][k], `${c.short}/${c.long} ${side}.${k}`);
    assert.equal(r.trades, c.trades); assert.equal(r.open, c.open);
    if (c.winRate === null) assert.equal(r.winRate, null); else close(r.winRate, c.winRate, 'winRate');
    assert.equal(r.bars, 400); assert.equal(r.from, REF.rows[0].t); assert.equal(r.to, REF.rows.at(-1).t);
  }
});

test('hand-worked case: signal applies the next day, cost on both sides, the exit day belongs to the trade', () => {
  // short 1 / long 2: hold when the close is above the previous 2-day average (decided at the close, applied tomorrow)
  const rows = [100, 100, 110, 121, 100, 100, 100].map((c, i) => ({ t: `2026-01-0${i + 1}`, c }));
  const r = backtest(rows, { short: 1, long: 2, costBp: 100 }); // 1 % each way
  // averages: sma1 = close, sma2 from day 2: [-,100,105,115.5,110.5,100,100]; want (close > sma2): d2:no(100>100 false), d3:yes, d4:yes, d5:no, d6:no, d7:no
  // pos (shifted): d1 0, d2 0, d3 0, d4 1, d5 1, d6 0, d7 0
  // d4: +10 % minus 1 % entry cost; d5: -17.355..% ; d6: 0 % minus 1 % exit cost
  const e = (1 + 0.1 - 0.01) * (1 + (100 / 121 - 1)) * (1 - 0.01);
  close(r.strategy.total, e - 1, 'strategy total');
  assert.equal(r.trades, 1); assert.equal(r.winRate, 0); assert.equal(r.open, false);
  const hold = (1 - 0.01) * (100 / 100) * (110 / 100) * (121 / 110) * (100 / 121) * 1 * 1; // pays the entry cost once
  close(r.hold.total, hold - 1, 'hold total');
});

test('no look-ahead: changing only the last bar never changes an earlier equity point', () => {
  const a = backtest(REF.rows, { short: 5, long: 20 }), alt = REF.rows.map((x, i) => (i === REF.rows.length - 1 ? { ...x, c: x.c * 3 } : x)), b = backtest(alt, { short: 5, long: 20 });
  for (let i = 0; i < a.curve.length - 1; i++) { close(a.curve[i].s, b.curve[i].s, `s@${i}`); close(a.curve[i].h, b.curve[i].h, `h@${i}`); }
});

test('rows are sorted, de-duplicated (the last one wins) and junk rows are skipped; a price at or below 0 is refused', () => {
  const shuffled = [...REF.rows].reverse().concat([{ t: REF.rows[3].t, c: REF.rows[3].c }, { t: 'x', c: 1 }, { t: REF.rows[0].t, c: 'a' }, null]);
  const a = backtest(REF.rows, { short: 5, long: 20 }), b = backtest(shuffled, { short: 5, long: 20 });
  assert.deepEqual(b, a);
  assert.deepEqual(cleanRows([{ t: '2026-01-02T00:00:00+09:00', c: 2 }, { t: '2026-01-02T05:00:00+09:00', c: 3 }, { t: '2026-01-01', c: 1 }]).map(r => r.c), [1, 3]);
  assert.throws(() => cleanRows([{ t: '2026-01-01', c: 0 }]), /0 이하/);
  assert.throws(() => backtest([{ t: '2026-01-01', c: -1 }], { short: 1, long: 2 }), /0 이하/);
});

test('settings are checked: short < long, integers, cost 0..1000 bp, enough data, nothing silently clamped', () => {
  const bad = o => assert.throws(() => backtest(REF.rows, o), Error);
  bad({ short: 60, long: 20 }); bad({ short: 0, long: 20 }); bad({ short: 5.5, long: 20 }); bad({ short: NaN, long: 20 }); bad({ short: 5, long: 401 });
  bad({ short: 5, long: 20, costBp: -1 }); bad({ short: 5, long: 20, costBp: 1001 }); bad({ short: 5, long: 20, costBp: NaN });
  assert.throws(() => backtest(REF.rows.slice(0, 21), { short: 5, long: 20 }), /너무 짧습니다 \(21개, 최소 22개\)/);
  assert.doesNotThrow(() => backtest(REF.rows.slice(0, 22), { short: 5, long: 20 }));
  assert.throws(() => backtest('x'), Error);
});

test('the curve is short enough to draw, starts at the first bar and always ends at the last', () => {
  const r = backtest(REF.rows, { short: 5, long: 20 });
  assert.ok(r.curve.length <= 242); assert.equal(r.curve[0].d, REF.rows[0].t); assert.equal(r.curve.at(-1).d, REF.rows.at(-1).t);
  assert.ok(r.curve.every(p => Number.isFinite(p.s) && Number.isFinite(p.h)));
  const long = Array.from({ length: 1000 }, (_, i) => ({ t: new Date(Date.UTC(2020, 0, 1) + i * 86_400_000).toISOString().slice(0, 10), c: 100 + Math.sin(i / 9) * 10 + i * 0.01 }));
  const big = backtest(long, { short: 10, long: 50 });
  assert.ok(big.curve.length <= 242); assert.equal(big.curve.at(-1).d, long.at(-1).t);
});

test('an open trade is reported as open and counted at its current value; a flat market gives no trades and a null win rate', () => {
  const up = Array.from({ length: 50 }, (_, i) => ({ t: new Date(Date.UTC(2026, 0, 1) + i * 86_400_000).toISOString().slice(0, 10), c: 100 + i }));
  const r = backtest(up, { short: 3, long: 10, costBp: 0 });
  assert.equal(r.open, true); assert.equal(r.trades, 1); assert.equal(r.winRate, 1);
  const flat = up.map(x => ({ ...x, c: 100 }));
  const f = backtest(flat, { short: 3, long: 10, costBp: 15 });
  assert.equal(f.trades, 0); assert.equal(f.winRate, null); assert.equal(f.strategy.total, 0); close(f.hold.total, -0.0015, 'hold pays only the entry cost');
});

test('a trade that ends exactly flat is not a win', () => {
  const rows = [100, 100, 100, 100, 101, 101, 101, 101, 101, 101].map((c, i) => ({ t: `2026-01-${String(i + 1).padStart(2, '0')}`, c }));
  const r = backtest(rows, { short: 1, long: 3, costBp: 0 });
  assert.equal(r.trades, 1); assert.equal(r.winRate, 0); assert.equal(r.strategy.total, 0);
});

test('a flat decimal price never buys (rounding must not make two equal averages look different)', () => {
  for (const p of [100.1, 0.3, 10.7, 1e-8]) {
    const rows = Array.from({ length: 200 }, (_, i) => ({ t: new Date(Date.UTC(2026, 0, 1) + i * 86_400_000).toISOString().slice(0, 10), c: p }));
    const r = backtest(rows, { short: 5, long: 20, costBp: 15 });
    assert.equal(r.trades, 0, `price ${p}`); assert.equal(r.open, false); assert.equal(r.strategy.total, 0);
  }
  const rows = Array.from({ length: 300 }, (_, i) => ({ t: new Date(Date.UTC(2026, 0, 1) + i * 86_400_000).toISOString().slice(0, 10), c: i < 7 ? 10.1 : 10.3 }));
  const r = backtest(rows, { short: 5, long: 20, costBp: 15 });
  assert.equal(r.open, false); // the average catches up with the price: the hold ends, with no phantom trade after
});

test('the starting capital counts as a peak for the drawdown (a baseline that pays its entry cost starts below 1)', () => {
  const rows = Array.from({ length: 30 }, (_, i) => ({ t: `2026-02-${String(i + 1).padStart(2, '0')}`, c: 100 }));
  const r = backtest(rows, { short: 1, long: 3, costBp: 1000 });
  close(r.hold.maxDrawdown, -0.1, 'hold drawdown from the starting capital');
});

test('checkSettings is exported and refuses before any data is needed', async () => {
  const { checkSettings } = await import('../server/backtest.mjs');
  assert.doesNotThrow(() => checkSettings({})); assert.throws(() => checkSettings({ short: 9, long: 3 }), Error); assert.throws(() => checkSettings({ costBp: -1 }), Error);
});
