// Rule-based price levels (entry, stop, a statistical range) for three horizons, from the daily bars Toss already gave this computer.
// Market data only: no account, no keys, no network, no orders. These are mechanical reference lines, NOT a forecast and NOT advice.
// Rules (the same for every symbol; each horizon only changes the numbers in HORIZONS):
//  * trend average  = simple average of the last `ma` closes; the trend is "up" when the close is above it and it rose over the last `slopeBars` bars,
//                     "down" when the close is below it and it fell, otherwise "side"
//  * ATR            = plain average of the last 14 true ranges (true range = max(high-low, |high-prev close|, |low-prev close|))
//  * entry          = close at or above the average: inside the pullback zone [average, average + 1 ATR] the entry is the close itself ("in"),
//                     further above it the entry is the top of the zone ("wait" for a pullback); close below the average: the average itself
//                     ("reclaim": the rule only enters after a close back above it)
//  * stop           = entry - atrK x ATR (wider for longer horizons). It belongs to a NEW entry: in a "reclaim" the entry is above the close, so this stop can be above the close too.
//  * holdStop       = latest close - atrK x ATR: the same distance below the close, for a position that is already held (always below the close)
//  * target         = entry + 2 x (entry - stop)   (a 1:2 reference line, not a prediction)
//  * range          = close x exp(+-z x sigma x sqrt(window)), sigma = standard deviation of the last 60 daily log returns (at least 30 are needed), z = 1 (about 68 %) and 2 (about 95 %)
//                     if the past volatility stayed the same. It is a statistic of the past, not where the price will go.
// Not modelled: tick sizes, taxes, fees, gaps through the stop, dividends and splits (Toss closes look unadjusted).

export const HORIZONS = [
  { key: 'short', label: '단기', span: '약 1~4주', ma: 20, slopeBars: 5, atrK: 1.5, swing: 10, window: 10, minBars: 40 },
  { key: 'mid', label: '중기', span: '약 1~3개월', ma: 60, slopeBars: 10, atrK: 2.5, swing: 40, window: 40, minBars: 100 },
  { key: 'long', label: '장기', span: '약 6~12개월', ma: 200, slopeBars: 20, atrK: 3.5, swing: 120, window: 120, minBars: 240 },
];
export const ATR_LEN = 14, VOL_LEN = 60, MIN_BARS = 30, RR = 2;

const isNum = v => typeof v === 'number' && Number.isFinite(v);

/** rows: [{ t, o?, h?, l?, c }] in any order. One bar per calendar day (the last wins), sorted, closes must be > 0. A missing high/low falls back to the close. */
export function cleanBars(rows) {
  if (!Array.isArray(rows)) throw new Error('데이터가 올바르지 않습니다');
  const byDay = new Map();
  for (const r of rows) {
    const ms = Date.parse(r?.t);
    if (!isNum(r?.c) || !Number.isFinite(ms)) continue; // an unreadable row is skipped, like the chart does
    if (r.c <= 0) throw new Error('가격이 0 이하인 봉이 있습니다');
    const all = [r.c, ...[r.o, r.h, r.l].filter(v => isNum(v) && v > 0)];
    const key = String(r.t).slice(0, 10), prev = byDay.get(key);
    if (prev && prev.ms > ms) continue; // the later time of a day wins, whatever order the rows came in (the same time: the later row)
    byDay.set(key, { t: key, ms, o: isNum(r.o) && r.o > 0 ? r.o : r.c, c: r.c, v: isNum(r.v) && r.v >= 0 ? r.v : null, h: Math.max(...all), l: Math.min(...all) });
  }
  return [...byDay.values()].sort((a, b) => a.ms - b.ms);
}

function mean(xs) { let s = 0; for (const x of xs) s += x; return s / xs.length; }
function sma(closes, end, n) { return mean(closes.slice(end - n + 1, end + 1)); } // the average of the n closes that end at index `end`

/** Plain average of the last `len` true ranges (needs len + 1 bars). */
export function atr(bars, len = ATR_LEN) {
  if (bars.length < len + 1) return null;
  const tr = [];
  for (let i = bars.length - len; i < bars.length; i++) tr.push(Math.max(bars[i].h - bars[i].l, Math.abs(bars[i].h - bars[i - 1].c), Math.abs(bars[i].l - bars[i - 1].c)));
  return mean(tr);
}

/** Sample standard deviation of the last `len` daily log returns (needs at least 30). */
export function dailyVol(bars, len = VOL_LEN) {
  const r = [];
  for (let i = Math.max(1, bars.length - len); i < bars.length; i++) r.push(Math.log(bars[i].c / bars[i - 1].c));
  if (r.length < 30) return null;
  const m = mean(r);
  return Math.sqrt(r.reduce((s, x) => s + (x - m) ** 2, 0) / (r.length - 1));
}

function horizon(h, bars, closes, a, vol) {
  const base = { key: h.key, label: h.label, span: h.span, ma: h.ma, atrK: h.atrK, window: h.window, swing: h.swing };
  if (bars.length < h.minBars) return { ...base, ok: false, reason: `일봉이 ${h.minBars}개 이상 필요한데 ${bars.length}개뿐입니다` };
  if (!(a > 0)) return { ...base, ok: false, reason: '가격 변동이 없어 계산할 수 없습니다' };
  if (!(vol > 0)) return { ...base, ok: false, reason: '종가가 하나도 변하지 않아 변동 범위를 계산할 수 없습니다' };
  const last = bars.length - 1, P = closes[last];
  const avg = sma(closes, last, h.ma), prev = sma(closes, last - h.slopeBars, h.ma);
  const slope = avg / prev - 1;
  const trend = P > avg && slope > 0 ? 'up' : P < avg && slope < 0 ? 'down' : 'side';
  const zoneHi = avg + a;
  let entry, entryKind;
  if (P < avg) { entry = avg; entryKind = 'reclaim'; }
  else if (P <= zoneHi) { entry = P; entryKind = 'in'; }
  else { entry = zoneHi; entryKind = 'wait'; }
  const stop = entry - h.atrK * a;
  if (!(stop > 0)) return { ...base, ok: false, reason: '손절가가 0 이하가 되어 계산할 수 없습니다(변동이 가격에 비해 너무 큽니다)' };
  const target = entry + RR * (entry - stop);
  const holdStop = P - h.atrK * a;
  const seg = bars.slice(Math.max(0, bars.length - h.swing));
  const sd = vol * Math.sqrt(h.window);
  const range = z => ({ low: P * Math.exp(-z * sd), high: P * Math.exp(z * sd) });
  const r1 = range(1);
  return {
    ...base, ok: true, trend, avg, slope, zone: { low: avg, high: zoneHi }, entry, entryKind, stop, riskPct: (entry - stop) / entry, target, rr: RR,
    holdStop: holdStop > 0 ? holdStop : null,
    targetInRange: target <= r1.high, // false: the 1:2 target lies beyond the one-sigma range for this window (reaching it is less likely than not)
    swingLow: Math.min(...seg.map(b => b.l)), swingHigh: Math.max(...seg.map(b => b.h)),
    range1: r1, range2: range(2),
  };
}

/** Throws a plain sentence when there is too little data for anything. Otherwise { asOf, price, atr, atrPct, volDaily, bars, high52, low52, posIn52, horizons[3] }. */
export function computeLevels(rows) {
  const bars = cleanBars(rows);
  if (bars.length < MIN_BARS) throw new Error(`일봉이 너무 짧습니다 (${bars.length}개, 최소 ${MIN_BARS}개)`);
  const closes = bars.map(b => b.c), a = atr(bars), vol = dailyVol(bars);
  const price = closes.at(-1), year = bars.slice(-250);
  const high52 = Math.max(...year.map(b => b.h)), low52 = Math.min(...year.map(b => b.l));
  return {
    asOf: bars.at(-1).t, price, bars: bars.length, atr: a, atrPct: a === null ? null : a / price, volDaily: vol,
    high52, low52, yearBars: year.length, posIn52: high52 > low52 ? (price - low52) / (high52 - low52) : null,
    horizons: HORIZONS.map(h => (vol === null || a === null ? { key: h.key, label: h.label, span: h.span, ok: false, reason: '변동폭을 계산할 만큼 일봉이 없습니다' } : horizon(h, bars, closes, a, vol))),
  };
}

/** Plain moving average of the closes, aligned with them: null until n closes exist. */
export function smaSeries(closes, n) {
  const out = new Array(closes.length).fill(null);
  for (let i = n - 1; i < closes.length; i++) out[i] = sma(closes, i, n);
  return out;
}

/** Daily rows folded into weekly bars (Monday to Sunday, labelled with the Monday): open of the first day, highest high, lowest low, close of the last day, summed volume (null if any day has none). */
export function weeklyRows(rows) {
  const weeks = new Map();
  for (const b of cleanBars(rows)) {
    const d = new Date(b.ms), day = d.getUTCDay(), mon = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - ((day + 6) % 7))).toISOString().slice(0, 10), w = weeks.get(mon);
    if (!w) weeks.set(mon, { t: mon, ms: Date.parse(mon), o: b.o, h: b.h, l: b.l, c: b.c, v: b.v });
    else { w.h = Math.max(w.h, b.h); w.l = Math.min(w.l, b.l); w.c = b.c; w.v = w.v !== null && b.v !== null ? w.v + b.v : null; }
  }
  return [...weeks.values()];
}

/** What the chart needs: the last `tail` daily bars and the moving averages of every horizon (computed on the whole history, then cut to the same bars). Market data only. */
export function chartData(rows, tail = 260) {
  const bars = cleanBars(rows), closes = bars.map(b => b.c), from = Math.max(0, bars.length - tail);
  const out = { bars: bars.slice(from).map(b => ({ t: b.t, o: b.o, h: b.h, l: b.l, c: b.c })), sma: {} };
  for (const h of HORIZONS) out.sma[h.ma] = smaSeries(closes, h.ma).slice(from);
  return out;
}
