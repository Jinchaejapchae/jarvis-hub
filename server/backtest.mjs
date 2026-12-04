// Moving-average crossover backtest on the daily bars Toss already gave this computer. Past data only: no orders, no keys, no network.
// Same rules as trading-lab/backtest.py (the Python reference this is tested against; one row per calendar day, a day is the first 10 characters of the stamp):
//  * hold while the short average is above the long one, otherwise cash; the signal made at today's close applies from tomorrow (no look-ahead)
//  * cost is charged on both entry and exit (bp of the traded amount); the "buy and hold" baseline pays the entry cost too
//  * a trade is one holding stretch, with the exit cost day inside it; a trade still open at the end counts at its mark-to-market value
// Past results only; not a promise for the future and not advice.

export const MAX_COST_BP = 1000;

/** rows: [{ t: ISO date or timestamp, c: close }] in any order. Sorted, one row per date (the last wins), prices must be > 0. */
export function cleanRows(rows) {
  if (!Array.isArray(rows)) throw new Error('데이터가 올바르지 않습니다');
  const byDay = new Map();
  for (const r of rows) {
    const c = typeof r?.c === 'number' ? r.c : NaN, ms = Date.parse(r?.t);
    if (!Number.isFinite(c) || !Number.isFinite(ms)) continue; // an unreadable row is skipped, like the chart does
    if (c <= 0) throw new Error('가격이 0 이하인 봉이 있습니다');
    byDay.set(String(r.t).slice(0, 10), { t: String(r.t).slice(0, 10), ms, c });
  }
  return [...byDay.values()].sort((a, b) => a.ms - b.ms);
}

function sma(values, n) { // NaN until a full window exists; every window is summed afresh (a running sum drifts on decimal prices)
  const out = new Array(values.length).fill(NaN);
  for (let i = n - 1; i < values.length; i++) { let sum = 0; for (let k = i - n + 1; k <= i; k++) sum += values[k]; out[i] = sum / n; }
  return out;
}
const EPS = 1e-12; // two averages equal in exact arithmetic must not look different because of rounding (a flat price must never buy)

function stats(eq, years) {
  let peak = 1, maxDd = 0;
  for (const v of eq) { peak = Math.max(peak, v); maxDd = Math.min(maxDd, v / peak - 1); } // the starting capital counts as a peak
  const end = eq.at(-1);
  return { total: end - 1, annual: Math.pow(end, 1 / years) - 1, maxDrawdown: maxDd };
}

/** Throws a plain sentence when the settings are not usable. Called before any data is fetched. */
export function checkSettings({ short = 20, long = 60, costBp = 15 } = {}) {
  if (!Number.isInteger(short) || !Number.isInteger(long) || !(short > 0 && short < long)) throw new Error('단기선은 0보다 크고 장기선보다 작은 정수여야 합니다');
  if (long > 400) throw new Error('장기선은 400 이하여야 합니다');
  if (!Number.isFinite(costBp) || costBp < 0 || costBp > MAX_COST_BP) throw new Error(`비용(bp)은 0 이상 ${MAX_COST_BP} 이하여야 합니다`);
}

export function backtest(rows, { short = 20, long = 60, costBp = 15 } = {}) {
  checkSettings({ short, long, costBp });
  const bars = cleanRows(rows);
  if (bars.length < long + 2) throw new Error(`데이터가 너무 짧습니다 (${bars.length}개, 최소 ${long + 2}개)`);
  const cost = costBp / 10_000, n = bars.length, close = bars.map(b => b.c);
  const fast = sma(close, short), slow = sma(close, long);
  const pos = new Array(n).fill(0);
  for (let i = 1; i < n; i++) pos[i] = fast[i - 1] > slow[i - 1] * (1 + EPS) ? 1 : 0; // NaN compares false → cash
  const strat = [], hold = [], eqS = [], eqH = [];
  let s = 1, h = 1;
  for (let i = 0; i < n; i++) {
    const ret = i === 0 ? 0 : close[i] / close[i - 1] - 1;
    const turn = i === 0 ? Math.abs(pos[0]) : Math.abs(pos[i] - pos[i - 1]);
    const sr = pos[i] * ret - turn * cost, hr = i === 0 ? ret - cost : ret;
    strat.push(sr); s *= 1 + sr; h *= 1 + hr; eqS.push(s); eqH.push(h);
  }
  const years = Math.max((bars[n - 1].ms - bars[0].ms) / 86_400_000 / 365.25, 1e-9);
  // trades: a holding stretch plus its exit day (the sell cost lands that day)
  const trades = [];
  let cur = null;
  for (let i = 0; i < n; i++) {
    const entry = pos[i] === 1 && (i === 0 ? false : pos[i - 1] === 0);
    const inTrade = pos[i] === 1 || (i > 0 && pos[i - 1] === 1);
    if (entry) cur = { gross: 1, entryDate: bars[i].t };
    if (inTrade && cur) { cur.gross *= 1 + strat[i]; cur.exitDate = bars[i].t; }
    if (inTrade && cur && pos[i] === 0) { trades.push(cur); cur = null; } // exit day closes it
  }
  if (cur) trades.push(cur);
  const wins = trades.filter(t => t.gross - 1 > 0).length;
  const step = Math.max(1, Math.ceil(n / 240)); // at most ~240 points for the drawing; the last point is always kept
  const curve = [];
  for (let i = 0; i < n; i += step) curve.push({ d: bars[i].t, s: eqS[i], h: eqH[i] });
  if (curve.at(-1).d !== bars[n - 1].t) curve.push({ d: bars[n - 1].t, s: eqS[n - 1], h: eqH[n - 1] });
  return {
    from: bars[0].t, to: bars[n - 1].t, bars: n, short, long, costBp,
    strategy: stats(eqS, years), hold: stats(eqH, years),
    trades: trades.length, open: pos[n - 1] === 1,
    winRate: trades.length ? wins / trades.length : null,
    curve,
  };
}
