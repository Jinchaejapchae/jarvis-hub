// Published trading rules of well-known investors, applied mechanically to the daily bars (and volume) Toss already gave this computer.
// Market data only: no account, no keys, no network, no orders. This is a checklist of whether a rule's conditions hold TODAY, plus how the same rule
// would have done on this one stock's own past. It is NOT what the investor would say or do, NOT a forecast and NOT advice.
// Each style says where its numbers come from: "원문" (the author's own text), "2차" (summaries by others, thresholds differ between sources), "구현" (a detail the
// sources leave open, fixed here by this program). Nothing here is independently verified: no study that re-ran these investors' styles on stocks was found (the 52-week-high idea has an academic paper, but it ranks many stocks).
//
// Rules (closes decide, the order fills at the NEXT bar's open, like backtest.mjs; cost 15 bp on both sides; one position at a time):
//  turtle20 / turtle55 : enter when the close is above the highest high of the previous 20 / 55 days; exit when the close is below the lowest low of the previous 10 / 20 days;
//                        stop = entry - 2 x N, N = plain average of the last 20 true ranges.
//  minervini           : the "trend template" conditions (price above the 50/150/200-day averages, 50 > 150 > 200, the 200-day average higher than it was 22 bars ago, price at least 30 %
//                        above the 52-week low and within 25 % of the 52-week high). The relative-strength rank needs every stock and is left out. Exit (구현): close below the 50-day average.
//  darvas              : box top = highest high of the previous 60 bars if it stood unbroken for at least 3 bars, box bottom = lowest low since that high.
//                        Enter on a close above the top (구현), stop = the bottom of the box that stood before the breakout bar, exit on a close below the box bottom of the previous bar.
//  oneil               : breakout (close above the highest high of the previous 60 bars) on volume at least 1.5 x the previous 50-day average volume; stop 7 % below the entry; exit on a close below the 50-day average (구현).
//  channel5 / channel10: a parallel channel in the spirit of two "빗각" videos (a hand-drawn parallel channel; the videos give NO numbers, so everything below is this program's own 구현):
//                        swing high = a bar whose high is at least every high of the K bars before it and above every high of the K bars after it (K = 5 / 10), known only K bars later;
//                        upper line = through the last two such swing highs (not older than 150 bars); lower line = parallel to it through the lowest point between them (lows, measured from the upper line).
//                        Enter when the close crosses above the upper line (the line as known at that bar, run back one bar: the day before the close was on or below it); exit when the close falls below the lower line. No stop. Lines are redrawn every bar from the data up to that bar.
//  diag_high           : 고점 빗각 (구현; the two articles on valley.town give no numbers either): the falling line from the all-period highest high to the FIRST confirmed swing high (K = 10) after it.
//                        Enter when the close crossed above the line, stayed above it, and a later bar dips down to the line (low <= line) but closes above it (the pullback / retest, within 60 bars of the cross); exit on a close below the line.
//  high52              : close / 52-week high only. Ranking against other stocks (the published study) is not possible with one stock, so there is no entry rule and no history.
// Cost: 15 bp on each side is a flat assumption standing for fees and taxes together (a Korean sales tax falls on the sale only), not an exact figure.
// Fills: yesterday's exit signal sells at today's open before the stop is looked at; a stop touched by the low fills at the stop price, or at the open when the day opened below it.
// Not modelled: tick sizes, dividends and splits, position sizing.

import { cleanBars } from './levels.mjs';

export const COST_BP = 15, MIN_TRADES_FOR_STATS = 10;
const isNum = v => typeof v === 'number' && Number.isFinite(v);
const mean = xs => { let s = 0; for (const x of xs) s += x; return s / xs.length; };
const ma = (bars, i, n) => (i >= n - 1 ? mean(bars.slice(i - n + 1, i + 1).map(b => b.c)) : NaN);
const maxHigh = (bars, from, to) => { let m = -Infinity; for (let k = from; k <= to; k++) m = Math.max(m, bars[k].h); return m; };
const minLow = (bars, from, to) => { let m = Infinity; for (let k = from; k <= to; k++) m = Math.min(m, bars[k].l); return m; };
function atrAt(bars, i, len = 20) { // plain mean of the len true ranges that end at i
  if (i < len) return NaN;
  const tr = [];
  for (let k = i - len + 1; k <= i; k++) tr.push(Math.max(bars[k].h - bars[k].l, Math.abs(bars[k].h - bars[k - 1].c), Math.abs(bars[k].l - bars[k - 1].c)));
  return mean(tr);
}
// ---- parallel channel (구현): only bars up to i are used, a swing high is known K bars after it happened
const CHANNEL_LOOK = 150;
const swingCache = new WeakMap();
function swingHighs(bars, K) {
  let m = swingCache.get(bars); if (!m) swingCache.set(bars, m = new Map());
  const key = `${K}:${bars.length}`; // keyed by length too: the same array that grew is not served an old answer
  if (m.has(key)) return m.get(key);
  const out = [];
  for (let p = K; p + K < bars.length; p++) {
    let ok = true;
    for (let k = 1; k <= K && ok; k++) if (bars[p - k].h > bars[p].h || bars[p + k].h >= bars[p].h) ok = false;
    if (ok) out.push(p);
  }
  m.set(key, out); return out;
}
function channelAt(bars, i, K) {
  const ps = swingHighs(bars, K); let e = ps.length - 1;
  while (e >= 0 && ps[e] + K > i) e--; // not yet confirmed at bar i
  if (e < 1 || ps[e - 1] < i - CHANNEL_LOOK) return null;
  const p1 = ps[e - 1], p2 = ps[e], h1 = bars[p1].h, h2 = bars[p2].h, slope = (h2 - h1) / (p2 - p1);
  let d = Infinity; for (let k = p1; k <= p2; k++) d = Math.min(d, bars[k].l - (h1 + slope * (k - p1)));
  if (!(d < 0)) return null; // no width: nothing to call a channel
  const upper = x => h1 + slope * (x - p1);
  return { p1, p2, h1, h2, slope, width: -d, upper, lower: x => upper(x) + d, mid: x => upper(x) + d / 2 };
}
// one test for "no usable price" shared by the rules tab and the chart: a line that is zero or less at the first swing high or one bar after the last bar
const channelOffscale = (ch, i) => !(Math.min(ch.lower(ch.p1), ch.lower(i + 1)) > 0);
// ---- 빗각 (구현): the line through significant points, only bars up to i are used
const DIAG_K = 10, DIAG_LOOK = 300, DIAG_RETEST = 60;
function swingLows(bars, K) {
  const out = [];
  for (let p = K; p + K < bars.length; p++) {
    let ok = true;
    for (let k = 1; k <= K && ok; k++) if (bars[p - k].l < bars[p].l || bars[p + k].l <= bars[p].l) ok = false;
    if (ok) out.push(p);
  }
  return out;
}
const DIAG_DROP = 0.2, DIAG_FIB = [0.5, 1, 1.5];
/** The "major tops" known at bar i (구현), latest first: a bar that made a new all-time high (up to then) and was followed by a fall of at least 20 % (a low <= 80 % of its high) before a higher high came.
 *  end = the last bar before price rose above that top again (or i). */
function majorTops(bars, i) {
  const tops = [], out = []; let mx = -Infinity; for (let k = 0; k <= i; k++) if (bars[k].h > mx) { mx = bars[k].h; tops.push(k); }
  for (let t = tops.length - 1; t >= 0; t--) {
    const a = tops[t], end = t + 1 < tops.length ? tops[t + 1] - 1 : i; let lo = Infinity; for (let k = a; k <= end; k++) lo = Math.min(lo, bars[k].l);
    if (lo <= bars[a].h * (1 - DIAG_DROP)) out.push({ a, end });
  }
  return out;
}
/** 고점 빗각 (구현; the way the Nasdaq example on the reference chart is drawn): the falling line from a major top through the later swing high (confirmed at bar i, before price got back above the top)
 *  that leaves every other such swing high below it (the shallowest line = the tangent). The latest major top that has such a swing high is used (the reference chart keeps the 2021 top after later all-time highs
 *  until a newer major top has its own line). Width = the swing high farthest above that line (confirmed, after the top, may be above the old top): the ratio-1 parallel;
 *  (for an older top, only swing highs before the next major top count). Ratio lines at 0.5 / 1 / 1.5 of that width. gap = 0 and no levels when no swing high lies above the line. null when there is no major top or no swing high under it. */
function highDiagAt(bars, i) {
  const swings = swingHighs(bars, DIAG_K);
  const tops = majorTops(bars, i);
  for (let k = 0; k < tops.length; k++) {
    const m = tops[k], until = k > 0 ? tops[k - 1].a : Infinity; // an older top's width only looks at swing highs before the next (newer) major top, so it does not jump when that top is confirmed
    const sh = swings.filter(p => p > m.a && p < until && p + DIAG_K <= i); let b = -1, best = -Infinity;
    for (const p of sh) { if (p > m.end || !(bars[p].h < bars[m.a].h)) continue; const sl = (bars[p].h - bars[m.a].h) / (p - m.a); if (sl >= best) { best = sl; b = p; } }
    if (b < 0) continue;
    const a = m.a, slope = best, line = x => bars[a].h + slope * (x - a);
    let gap = 0, q = -1; for (const p of sh) { const dv = bars[p].h - line(p); if (dv > gap) { gap = dv; q = p; } }
    return { a, b, q, slope, gap, line, level: r => x => line(x) + gap * r };
  }
  return null;
}
const diagOffscale = (d, bars, i) => !(Math.min(d.line(d.a), d.line(i + 1)) > 0);
const diagLevelOk = (d, r, bars, i) => d.gap > 0 && Math.min(d.level(r)(d.a), d.level(r)(i + 1)) > 0;
/** The rising line through the last two confirmed swing lows (the second one higher), within 300 bars; done (저-저-고) once a swing high has formed after the second low. */
function lowDiagAt(bars, i) {
  const ps = swingLows(bars, DIAG_K).filter(p => p + DIAG_K <= i); if (ps.length < 2) return null;
  const p1 = ps.at(-2), p2 = ps.at(-1); if (p1 < i - DIAG_LOOK || !(bars[p2].l > bars[p1].l)) return null;
  const slope = (bars[p2].l - bars[p1].l) / (p2 - p1), q = swingHighs(bars, DIAG_K).find(p => p > p2 && p + DIAG_K <= i);
  return { p1, p2, q: q === undefined ? null : q, slope, line: x => bars[p1].l + slope * (x - p1) };
}
/** 1번선 / 0.5번선 눌림 매수 (구현): the reference author's reading of the chart: when price comes down to the ratio-1 line (or the 0.5 line) of the 고점 빗각 channel, buy with a stop on a close below that line.
 *  Enter when yesterday closed above the line, today's low reaches it and today closes above it; exit on a close below it; no price stop (the stop is the close). */
function diagFibRule(key, label, r) {
  return {
    key, label, source: '구현 · 참고 차트 작성자의 해석("선에 닿으면 손절 정하고 롱")을 옮긴 것으로 수치 규칙은 없고, 닿음·유지·청산 기준은 이 프로그램이 정함(작성자는 주봉 종가 기준, 여기서는 일봉 종가)', warmup: 60, volume: false, r,
    conds: (i, bars) => {
      const d = highDiagAt(bars, i), ok = d !== null && d.gap > 0, L = x => d.level(r)(x);
      return [
        cond('큰 하락 전 고점의 빗각과 그 위쪽 평행선(폭)이 있다', ok, ok ? `빗각 ${bars[d.a].t} → ${bars[d.b].t}, 폭 ${r2(d.gap)}, ${r}번선 오늘 ${r2(L(i))}` : '빗각이 없거나 선 위쪽에 확인된 스윙 고점이 없어 폭이 없음'),
        cond(`어제 종가가 ${r}번선 위였다`, ok && bars[i - 1].c > L(i - 1), ok ? `어제 종가 ${r2(bars[i - 1].c)}, 선 ${r2(L(i - 1))}` : ''),
        cond(`오늘 저가가 ${r}번선까지 내려왔고 종가는 선 위다`, ok && bars[i].l <= L(i) && bars[i].c > L(i), ok ? `선 ${r2(L(i))}, 저가 ${r2(bars[i].l)}, 종가 ${r2(bars[i].c)}` : ''),
      ];
    },
    exit: (i, bars) => { const d = highDiagAt(bars, i); return d !== null && d.gap > 0 && bars[i].c < d.level(r)(i); },
    stop: () => null,
  };
}
function diagHighRule() {
  return {
    key: 'diag_high', label: '고점 빗각 돌파·눌림 (구현)', source: '구현 · 글과 차트에는 수치 규칙이 없어 점 선택(큰 하락 전 고점 + 접선이 되는 스윙 고점 ' + DIAG_K + '봉)·눌림 확인·청산 기준은 이 프로그램이 정함', warmup: 60, volume: false,
    conds: (i, bars) => {
      const d = highDiagAt(bars, i), L = x => d.line(x);
      let b = -1;
      if (d) { let m = i - 1; while (m > d.a && m >= d.b && bars[m].c > L(m)) m--; if (m < i - 1 && m >= d.b && bars[m].c <= L(m)) b = m + 1; } // b: the bar that crossed above the line and has stayed above it until yesterday
      const broke = d !== null && b >= 0 && i - b <= DIAG_RETEST;
      return [
        cond('큰 하락 전 고점과 그 뒤 스윙 고점을 이은 빗각(접선)이 있다', d !== null, d ? `고점 ${bars[d.a].t} ${r2(bars[d.a].h)} → 스윙 고점 ${bars[d.b].t} ${r2(bars[d.b].h)}, 오늘 선 ${r2(L(i))}` : '20% 이상 하락한 큰 고점이 없거나 그 아래에 확인된 스윙 고점이 없음'),
        cond(`종가가 빗각을 넘은 뒤 어제까지 그 위를 지켰다(${DIAG_RETEST}봉 이내)`, broke, broke ? `돌파 ${bars[b].t}` : '최근 돌파 후 유지한 이력이 없음'),
        cond('오늘 저가가 선까지 내려왔지만(눌림) 종가는 선 위다', d !== null && bars[i].l <= L(i) && bars[i].c > L(i), d ? `선 ${r2(L(i))}, 저가 ${r2(bars[i].l)}, 종가 ${r2(bars[i].c)}` : ''),
      ];
    },
    exit: (i, bars) => { const d = highDiagAt(bars, i); return d !== null && bars[i].c < d.line(i); },
    stop: () => null,
  };
}
function channelRule(key, label, K) {
  return {
    key, label, source: '구현 · 영상에는 수치 규칙이 없고 스윙 고점 정의(앞뒤 ' + K + '봉)·돌파·청산 기준은 이 프로그램이 정함', warmup: 60, volume: false, K,
    conds: (i, bars) => {
      const ch = channelAt(bars, i, K), up = ch ? ch.upper(i) : NaN;
      return [
        cond('확인된 스윙 고점 두 개로 평행 채널이 만들어진다', ch !== null, ch ? `고점 ${bars[ch.p1].t} ${r2(ch.h1)} · ${bars[ch.p2].t} ${r2(ch.h2)}, 채널 폭 ${r2(ch.width)}` : `최근 ${CHANNEL_LOOK}봉 안에 확인된 스윙 고점이 2개 미만이거나 폭이 없음`),
        cond('종가가 위쪽 선을 막 넘었다(전날 종가는 선 위가 아니었음)', ch !== null && bars[i].c > up && bars[i - 1].c <= ch.upper(i - 1), ch ? `위쪽 선 ${r2(up)}` : ''),
      ];
    },
    exit: (i, bars) => { const ch = channelAt(bars, i, K); return ch !== null && bars[i].c < ch.lower(i); },
    stop: () => null,
  };
}
const cond = (label, ok, detail) => ({ label, ok, detail });
const r2 = v => String(Math.round(v * 100) / 100); // prices in a sentence: at most two decimals

// A rule: warmup (first usable bar index), conds(i) -> [{label, ok, detail}] using only bars <= i, entry(i) (all conds hold),
// exit(i) -> bool, stop(i, entryPx) -> price or null, volume: needs volume data.
function turtleRule(key, label, nIn, nOut) {
  return {
    key, label, source: '원문 일부(돌파 일수) + 2차(청산·손절 배수)', warmup: Math.max(nIn, nOut, 20), volume: false,
    conds: (i, bars) => [cond(`종가가 직전 ${nIn}일 최고가보다 높다`, bars[i].c > maxHigh(bars, i - nIn, i - 1), `직전 ${nIn}일 최고가 ${r2(maxHigh(bars, i - nIn, i - 1))}`)],
    exit: (i, bars) => bars[i].c < minLow(bars, i - nOut, i - 1),
    stop: (i, entryPx, bars) => entryPx - 2 * atrAt(bars, i, 20),
  };
}
export const RULES = [
  turtleRule('turtle20', '터틀 시스템1 (20일 돌파)', 20, 10),
  turtleRule('turtle55', '터틀 시스템2 (55일 돌파)', 55, 20),
  {
    key: 'minervini', label: '미너비니 트렌드 템플릿', source: '2차(기준값이 출처마다 다름) · 상대강도 순위 조건은 제외', warmup: 249, volume: false,
    conds: (i, bars) => {
      const c = bars[i].c, m50 = ma(bars, i, 50), m150 = ma(bars, i, 150), m200 = ma(bars, i, 200), m200b = ma(bars, i - 22, 200);
      const hi = maxHigh(bars, i - 249, i), lo = minLow(bars, i - 249, i);
      return [
        cond('종가 > 150일·200일 평균', c > m150 && c > m200, `150일 ${m150.toFixed(2)} · 200일 ${m200.toFixed(2)}`),
        cond('150일 평균 > 200일 평균', m150 > m200, ''),
        cond('200일 평균이 22거래일 전보다 높다(상승 중)', m200 > m200b, `22일 전 ${m200b.toFixed(2)} → ${m200.toFixed(2)}`),
        cond('50일 평균 > 150일·200일 평균', m50 > m150 && m50 > m200, `50일 ${m50.toFixed(2)}`),
        cond('종가 > 50일 평균', c > m50, ''),
        cond('종가가 52주 저가보다 30% 이상 위', c >= 1.3 * lo, `52주 저가 ${r2(lo)} 대비 ${((c / lo - 1) * 100).toFixed(1)}%`),
        cond('종가가 52주 고가의 75% 이상(고가에서 25% 이내)', c >= 0.75 * hi, `52주 고가 ${r2(hi)} 대비 ${((c / hi - 1) * 100).toFixed(1)}%`),
      ];
    },
    exit: (i, bars) => bars[i].c < ma(bars, i, 50),
    stop: () => null,
  },
  {
    key: 'darvas', label: '다르바스 박스', source: '2차 · 박스 기준(60일·3봉)은 구현이 정함', warmup: 60, volume: false,
    box: (i, bars) => { // the box as of bar i: the highest high of the 60 bars that end at i, if at least 3 bars passed since it without a higher high
      const from = i - 59; let j = from;
      for (let k = from; k <= i; k++) if (bars[k].h > bars[j].h) j = k; // the first of equal highs
      if (i - j < 3) return null;
      return { top: bars[j].h, bottom: minLow(bars, j + 1, i), topIdx: j };
    },
    conds(i, bars) { const bx = this.box(i - 1, bars); return [cond('직전까지 박스가 있고 종가가 박스 상단을 넘었다', bx !== null && bars[i].c > bx.top, bx ? `박스 ${r2(bx.bottom)} ~ ${r2(bx.top)}` : '직전 60일 안에 3봉 이상 유지된 고점이 없음')]; },
    exit(i, bars) { const bx = this.box(i - 1, bars); return bx !== null && bars[i].c < bx.bottom; },
    stop(i, entryPx, bars) { const bx = this.box(i - 1, bars); return bx === null ? null : bx.bottom; }, // the box that stood before the breakout bar i
  },
  channelRule('channel5', '평행 채널 돌파 (스윙 5봉, 구현)', 5),
  channelRule('channel10', '평행 채널 돌파 (스윙 10봉, 구현)', 10),
  diagHighRule(),
  diagFibRule('diag_fib1', '빗각 1번선 눌림 매수 (구현)', 1),
  diagFibRule('diag_fib05', '빗각 0.5번선 눌림 매수 (구현)', 0.5),
  {
    key: 'oneil', label: '오닐식 돌파(가격·거래량)', source: '2차 · 7% 손절·거래량 1.5배는 2차 요약, 50일선 청산은 구현', warmup: 60, volume: true,
    conds: (i, bars) => {
      const base = maxHigh(bars, i - 60, i - 1), vols = bars.slice(i - 50, i).map(b => b.v);
      const avgV = vols.every(isNum) ? mean(vols) : NaN, v = bars[i].v;
      return [
        cond('종가가 직전 60일 최고가보다 높다', bars[i].c > base, `직전 60일 최고가 ${r2(base)}`),
        cond('거래량이 직전 50일 평균의 1.5배 이상', isNum(v) && avgV > 0 && v >= 1.5 * avgV, isNum(v) && avgV > 0 ? `${(v / avgV).toFixed(2)}배` : '거래량 자료가 없거나 평균이 0'),
      ];
    },
    exit: (i, bars) => bars[i].c < ma(bars, i, 50),
    stop: (i, entryPx) => entryPx * 0.93,
  },
];

/** Rule simulation on the stock's own past. Signals at a close fill at the next open; a stop hit by the low fills at the stop (at the open if it gapped below). */
export function simulate(bars, rule, costBp = COST_BP) {
  const cost = costBp / 10_000, n = bars.length, trades = [];
  let pos = null, wantIn = false, wantOut = false;
  const close = (i, px) => { trades.push({ entryDate: bars[pos.i].t, exitDate: bars[i].t, ret: (px * (1 - cost)) / (pos.px * (1 + cost)) - 1 }); pos = null; };
  for (let i = rule.warmup; i < n; i++) {
    if (wantIn && !pos) { pos = { i, px: bars[i].o, stop: null }; pos.stop = rule.stop(i - 1, pos.px, bars); }
    wantIn = false;
    if (pos && wantOut) close(i, bars[i].o); // yesterday's exit signal sells at today's open, before the day's low can touch the stop
    else if (pos && pos.stop !== null && isNum(pos.stop) && bars[i].l <= pos.stop) close(i, Math.min(bars[i].o, pos.stop));
    wantOut = false;
    if (!pos) { const cs = rule.conds(i, bars); wantIn = cs.every(c => c.ok); }
    else wantOut = rule.exit(i, bars);
  }
  const open = pos !== null;
  if (pos) close(n - 1, bars[n - 1].c); // still held: marked at the last close, exit cost included
  const wins = trades.filter(t => t.ret > 0).length;
  let total = 1; for (const t of trades) total *= 1 + t.ret;
  const first = rule.warmup;
  return {
    from: bars[first].t, to: bars[n - 1].t, trades: trades.length, open, wins,
    winRate: trades.length ? wins / trades.length : null, avgRet: trades.length ? mean(trades.map(t => t.ret)) : null,
    worst: trades.length ? Math.min(...trades.map(t => t.ret)) : null, total: total - 1,
    hold: (bars[n - 1].c * (1 - cost)) / (bars[first].c * (1 + cost)) - 1, // buy at the close of the first usable day, same cost
    enough: trades.length >= MIN_TRADES_FOR_STATS,
  };
}

/** The parallel channel as known at the LAST bar, for drawing on the chart: the same channel the channel5 / channel10 rules use today.
 *  null when there is none; { K, offscale: true } when a line runs to a price of zero or less. Lines run from the first swing high to the last bar. */
export function channelOverlay(rows, K) {
  const bars = cleanBars(rows), i = bars.length - 1;
  if (bars.length < 62) return null;
  const ch = channelAt(bars, i, K); if (!ch) return null;
  if (channelOffscale(ch, i)) return { K, offscale: true };
  const seg = f => [{ t: bars[ch.p1].t, v: f(ch.p1) }, { t: bars[i].t, v: f(i) }];
  return { K, p1: { t: bars[ch.p1].t, h: ch.h1 }, p2: { t: bars[ch.p2].t, h: ch.h2 }, upper: seg(ch.upper), mid: seg(ch.mid), lower: seg(ch.lower), width: ch.width, above: bars[i].c > ch.upper(i) };
}

/** 빗각 (구현) as known at the last bar, for the chart: { high, low } each null when there is none, { offscale: true } for a high line that reaches zero. Lines run from their first point to the last bar. */
export function diagOverlay(rows) {
  const bars = cleanBars(rows), i = bars.length - 1, out = { high: null, low: null };
  if (bars.length < 62) return out;
  const seg = (d, from) => [{ t: bars[from].t, v: d.line(from) }, { t: bars[i].t, v: d.line(i) }];
  const h = highDiagAt(bars, i);
  if (h) out.high = diagOffscale(h, bars, i) ? { offscale: true } : { a: { t: bars[h.a].t, h: bars[h.a].h }, b: { t: bars[h.b].t, h: bars[h.b].h }, q: h.q < 0 ? null : { t: bars[h.q].t, h: bars[h.q].h }, gap: h.gap, line: seg(h, h.a), above: bars[i].c > h.line(i),
    levels: h.gap > 0 ? DIAG_FIB.filter(r => diagLevelOk(h, r, bars, i)).map(r => ({ r, line: seg({ line: h.level(r) }, h.a) })) : [] };
  const l = lowDiagAt(bars, i);
  if (l) out.low = { p1: { t: bars[l.p1].t, l: bars[l.p1].l }, p2: { t: bars[l.p2].t, l: bars[l.p2].l }, q: l.q === null ? null : { t: bars[l.q].t, h: bars[l.q].h }, done: l.q !== null, line: seg(l, l.p1), above: bars[i].c > l.line(i) };
  return out;
}

/** 추세 채널 + 피보나치 비율선 (구현; the TradingView way to draw a parallel / Fibonacci channel): the last two swing highs and the last two swing lows (K bars each side, confirmed, within 250 bars)
 *  both rising = up: the base line runs through the two lows and the channel is closed by a parallel through the highest high since the first low; both falling = down: base through the two highs,
 *  closed by a parallel through the lowest low since the first high; mixed = null. Ratio lines at 0.382 / 0.5 / 0.618 (inside), 1 (the closing parallel), 1.272 / 1.618 (outside), measured from the base line.
 *  A level that would reach a price of zero or less is left out. Lines run from the first base point to the last bar. { K, dir, p1, p2, gap, levels: [{ r, line }] } or null. */
export const TREND_FIB = [0, 0.382, 0.5, 0.618, 1, 1.272, 1.618];
export function trendChannel(rows, K) {
  const bars = cleanBars(rows), i = bars.length - 1; if (bars.length < 62) return null;
  const hs = swingHighs(bars, K).filter(p => p + K <= i), ls = swingLows(bars, K).filter(p => p + K <= i); if (hs.length < 2 || ls.length < 2) return null;
  const [h1, h2] = hs.slice(-2), [l1, l2] = ls.slice(-2), up = bars[h2].h > bars[h1].h && bars[l2].l > bars[l1].l, down = bars[h2].h < bars[h1].h && bars[l2].l < bars[l1].l;
  if (!up && !down) return null;
  const [p1, p2, key] = up ? [l1, l2, 'l'] : [h1, h2, 'h']; if (p1 < i - 250) return null;
  const slope = (bars[p2][key] - bars[p1][key]) / (p2 - p1), line = x => bars[p1][key] + slope * (x - p1);
  let gap = 0; for (let k = p1; k <= i; k++) gap = up ? Math.max(gap, bars[k].h - line(k)) : Math.min(gap, bars[k].l - line(k));
  if (gap === 0) return null;
  const levels = TREND_FIB.map(r => ({ r, f: x => line(x) + gap * r })).filter(L => Math.min(L.f(p1), L.f(i)) > 0).map(L => ({ r: L.r, line: [{ t: bars[p1].t, v: L.f(p1) }, { t: bars[i].t, v: L.f(i) }] }));
  if (!levels.some(L => L.r === 0) || !levels.some(L => L.r === 1)) return { K, offscale: true };
  return { K, dir: up ? 'up' : 'down', p1: { t: bars[p1].t, v: bars[p1][key] }, p2: { t: bars[p2].t, v: bars[p2][key] }, gap: Math.abs(gap), levels };
}

/** 각도기 채널 (구현; the way the "인범 각도기 제조법" short draws TradingView's Fib Channel): the base line (0) runs through the LAST TWO confirmed swing highs (K bars each side);
 *  the parallel through the lowest confirmed swing low between them is ratio 1; the other lines are equally spaced at 0.5 steps (0 / 0.5 / 1 / 1.5 / 2 / 2.5, going away from the base line past the low).
 *  The video gives no numeric rule for picking the three points (they are this program's choice), nor entry / exit rules. A level that would reach a price of zero or less at either end is left out.
 *  Lines run from the first swing high to the last bar (the chart extends them to the left edge and, optionally, to the right). null without two swing highs, a swing low between them, or when the first
 *  high is older than 250 bars; { K, offscale: true } when the base line or ratio 1 cannot be drawn. { K, h1, h2, low, gap, m, levels: [{ r, line }] } otherwise (m = price change per bar). */
export const PROTRACTOR_LEVELS = [0, 0.5, 1, 1.5, 2, 2.5];
export function protractorChannel(rows, K) {
  const bars = cleanBars(rows), i = bars.length - 1; if (bars.length < 62) return null;
  const hs = swingHighs(bars, K).filter(p => p + K <= i); if (hs.length < 2) return null;
  const [h1, h2] = hs.slice(-2); if (h1 < i - 250) return null;
  let pl = -1; for (const p of swingLows(bars, K)) if (p > h1 && p < h2 && p + K <= i && (pl < 0 || bars[p].l < bars[pl].l)) pl = p;
  if (pl < 0) return null;
  const m = (bars[h2].h - bars[h1].h) / (h2 - h1), line = x => bars[h1].h + m * (x - h1), gap = line(pl) - bars[pl].l; if (!(gap > 0)) return null;
  const levels = PROTRACTOR_LEVELS.map(r => ({ r, f: x => line(x) - gap * r })).filter(L => Math.min(L.f(h1), L.f(i)) > 0).map(L => ({ r: L.r, line: [{ t: bars[h1].t, v: L.f(h1) }, { t: bars[i].t, v: L.f(i) }] }));
  if (!levels.some(L => L.r === 0) || !levels.some(L => L.r === 1)) return { K, offscale: true };
  return { K, h1: { t: bars[h1].t, v: bars[h1].h }, h2: { t: bars[h2].t, v: bars[h2].h }, low: { t: bars[pl].t, v: bars[pl].l }, gap, m, levels };
}

/** 전체 기간 평행선 (구현): the line through the all-period lowest low and highest high, and the parallel line through the bar farthest from it on the
 *  side where the bars stray the most (the highest high above it, or the lowest low below it). Both run from the earlier of the two extremes to the last bar.
 *  Between the two, parallels at 0.382 / 0.5 / 0.618 of the gap (피보나치 비율, `fib`).
 *  null with fewer than 2 bars or when the two extremes are the same bar; { offscale: true } when a line reaches a price of zero or less. */
export const RANGE_FIB = [0.382, 0.5, 0.618]; // 구현: spacing of the in-between parallels as a share of the base-to-outer gap
function anchorParallel(bars, iH, iL) {
  const n = bars.length; if (iH === iL) return null;
  const a = Math.min(iH, iL), m = (bars[iH].h - bars[iL].l) / (iH - iL), line = k => bars[iL].l + m * (k - iL);
  let up = 0, dn = 0; for (let k = a; k < n; k++) { up = Math.max(up, bars[k].h - line(k)); dn = Math.min(dn, bars[k].l - line(k)); }
  const side = up >= -dn ? 'above' : 'below', gap = side === 'above' ? up : dn, f = k => line(k) + gap;
  if (!(Math.min(line(a), line(n - 1), f(a), f(n - 1)) > 0)) return { offscale: true };
  const seg = g => [{ t: bars[a].t, v: g(a) }, { t: bars[n - 1].t, v: g(n - 1) }];
  const fib = RANGE_FIB.map(r => ({ r, line: seg(k => line(k) + gap * r) }));
  return { fib, hi: { t: bars[iH].t, h: bars[iH].h }, lo: { t: bars[iL].t, l: bars[iL].l }, rising: iL < iH, base: seg(line), parallel: seg(f), side, gap: Math.abs(gap) };
}
export function rangeOverlay(rows) {
  const bars = cleanBars(rows), n = bars.length; if (n < 2) return null;
  let iH = 0, iL = 0; for (let k = 1; k < n; k++) { if (bars[k].h > bars[iH].h) iH = k; if (bars[k].l < bars[iL].l) iL = k; }
  return anchorParallel(bars, iH, iL);
}
/** 스윙 고점↔저점 대각선 (구현): the same construction as rangeOverlay, but the two anchors are the LAST confirmed swing high and the LAST confirmed swing low (K bars each side)
 *  instead of the all-period extremes. The line runs from the earlier of the two to the last bar; the parallel and the fib lines are made as in rangeOverlay. null without both swings. */
export function swingDiagOverlay(rows, K) {
  const bars = cleanBars(rows), i = bars.length - 1; if (bars.length < 62) return null;
  const hs = swingHighs(bars, K).filter(p => p + K <= i), ls = swingLows(bars, K).filter(p => p + K <= i); if (!hs.length || !ls.length) return null;
  return anchorParallel(bars, hs.at(-1), ls.at(-1));
}
/** Every line the chart draws for one set of bars (daily or weekly), as the levels route returns them. */
export function viewOverlays(rows) {
  return { channels: { 5: channelOverlay(rows, 5), 10: channelOverlay(rows, 10) }, range: rangeOverlay(rows), diag: diagOverlay(rows), trend: { 5: trendChannel(rows, 5), 10: trendChannel(rows, 10) }, protractor: { 5: protractorChannel(rows, 5), 10: protractorChannel(rows, 10) }, swing: { 5: swingDiagOverlay(rows, 5), 10: swingDiagOverlay(rows, 10) } };
}

/** Throws a plain sentence when there is too little data for anything. Otherwise { asOf, price, styles[] }. */
export function computeStyles(rows) {
  const bars = cleanBars(rows);
  if (bars.length < 62) throw new Error(`일봉이 너무 짧습니다 (${bars.length}개, 최소 62개)`);
  const n = bars.length, i = n - 1, price = bars[i].c, hasVol = bars.slice(-51).every(b => isNum(b.v));
  const styles = [];
  for (const rule of RULES) {
    const base = { key: rule.key, label: rule.label, source: rule.source };
    if (n <= rule.warmup + 1) { styles.push({ ...base, ok: false, reason: `일봉이 ${rule.warmup + 2}개 이상 필요한데 ${n}개뿐입니다` }); continue; }
    if (rule.volume && !hasVol) { styles.push({ ...base, ok: false, reason: '거래량 자료가 없어 계산할 수 없습니다' }); continue; }
    const conds = rule.conds(i, bars), signal = conds.every(c => c.ok);
    const out = { ...base, ok: true, conds, signal, passed: conds.filter(c => c.ok).length, of: conds.length, levels: {}, sim: n > rule.warmup + 2 ? simulate(bars, rule) : null };
    const L = out.levels;
    if (rule.key === 'turtle20' || rule.key === 'turtle55') {
      const nIn = rule.key === 'turtle20' ? 20 : 55, nOut = rule.key === 'turtle20' ? 10 : 20, N = atrAt(bars, i, 20);
      L.trigger = maxHigh(bars, i - nIn + 1, i); // tomorrow's close has to beat the highest high of the last nIn days, today included
      L.stop = (signal ? price : L.trigger) - 2 * N; L.exit = minLow(bars, i - nOut + 1, i); L.N = N; L.stopFrom = signal ? 'close' : 'trigger';
    } else if (rule.key === 'minervini') {
      L.exit = ma(bars, i, 50);
    } else if (rule.key === 'darvas') {
      const bx = rule.box(signal ? i - 1 : i, bars); // on a breakout day today's high is the new top: show the box that was broken, which is the one the rule's stop uses
      if (bx) { L.top = bx.top; L.bottom = bx.bottom; L.trigger = bx.top; L.stop = bx.bottom; L.broken = signal; }
    } else if (rule.key === 'channel5' || rule.key === 'channel10') {
      const ch = channelAt(bars, i, rule.K);
      if (ch) {
        if (!channelOffscale(ch, i)) { // the lines as they run one bar after today
          L.trigger = ch.upper(i + 1); L.mid = ch.mid(i + 1); L.exit = ch.lower(i + 1); L.from = bars[ch.p1].t; L.to = bars[ch.p2].t; L.width = ch.width; L.above = price > ch.upper(i); }
        else L.offscale = true; // a steep line run out to a price of zero or less is no price
      }
    } else if (rule.key === 'diag_fib1' || rule.key === 'diag_fib05') {
      const d = highDiagAt(bars, i);
      if (d && d.gap > 0) { if (diagLevelOk(d, rule.r, bars, i)) { L.line = d.level(rule.r)(i + 1); L.from = bars[d.a].t; L.to = bars[d.b].t; L.gap = d.gap; L.above = price > d.level(rule.r)(i); } else L.offscale = true; }
    } else if (rule.key === 'diag_high') {
      const d = highDiagAt(bars, i);
      if (d) { if (!diagOffscale(d, bars, i)) { L.line = d.line(i + 1); L.from = bars[d.a].t; L.to = bars[d.b].t; L.above = price > d.line(i); } else L.offscale = true; }
    } else if (rule.key === 'oneil') {
      L.trigger = maxHigh(bars, i - 59, i); L.stop = (signal ? price : L.trigger) * 0.93; L.exit = ma(bars, i, 50); L.stopFrom = signal ? 'close' : 'trigger';
    }
    styles.push(out);
  }
  const year = bars.slice(-250), hi = Math.max(...year.map(b => b.h)), lo = Math.min(...year.map(b => b.l));
  styles.push({ key: 'high52', label: '52주 고가 근접도', source: '논문(George & Hwang 2004)은 전 종목 순위를 썼음 · 한 종목만으로는 순위를 알 수 없어 비율만 보여줌', ok: year.length >= 120, reason: year.length < 120 ? `일봉이 120개 이상 필요한데 ${year.length}개뿐입니다` : undefined,
    ratio: price / hi, high: hi, low: lo, yearBars: year.length, conds: [], signal: false, levels: {}, sim: null });
  return { asOf: bars[i].t, price, bars: n, styles };
}
