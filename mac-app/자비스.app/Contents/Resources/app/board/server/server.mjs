import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);

// server/index.ts
import { createServer } from "node:http";
import { createReadStream, existsSync, statSync } from "node:fs";
import { extname, join, normalize, resolve as resolve3, sep } from "node:path";
import { gzipSync } from "node:zlib";

// src/data/sectors.ts
var US_SECTORS = [
  { id: "tech", label: "\uAE30\uC220", gics: "Information Technology" },
  { id: "comm", label: "\uCEE4\uBBA4\uB2C8\uCF00\uC774\uC158", gics: "Communication Services" },
  { id: "discretionary", label: "\uACBD\uAE30\uC18C\uBE44\uC7AC", gics: "Consumer Discretionary" },
  { id: "staples", label: "\uD544\uC218\uC18C\uBE44\uC7AC", gics: "Consumer Staples" },
  { id: "financials", label: "\uAE08\uC735", gics: "Financials" },
  { id: "health", label: "\uD5EC\uC2A4\uCF00\uC5B4", gics: "Health Care" },
  { id: "industrials", label: "\uC0B0\uC5C5\uC7AC", gics: "Industrials" },
  { id: "energy", label: "\uC5D0\uB108\uC9C0", gics: "Energy" },
  { id: "materials", label: "\uC18C\uC7AC", gics: "Materials" },
  { id: "utilities", label: "\uC720\uD2F8\uB9AC\uD2F0", gics: "Utilities" },
  { id: "realestate", label: "\uBD80\uB3D9\uC0B0", gics: "Real Estate" },
  { id: "etf", label: "\uC9C0\uC218 ETF" },
  { id: "popular", label: "\uC778\uAE30 \uC885\uBAA9 (S&P \uC678)" }
];
var sectorIdFromGics = (gics) => US_SECTORS.find((s) => s.gics?.toLowerCase() === gics.trim().toLowerCase())?.id ?? null;
var US_ETFS = [
  ["SPY", "S&P 500 ETF"],
  ["QQQ", "Nasdaq 100 ETF"],
  ["DIA", "Dow Jones ETF"],
  ["IWM", "Russell 2000 ETF"]
];
var US_POPULAR = [
  ["MSTR", "Strategy"],
  ["TSM", "TSMC"],
  ["ARM", "Arm Holdings"],
  ["ASML", "ASML"],
  ["SHOP", "Shopify"],
  ["SOFI", "SoFi"],
  ["HIMS", "Hims & Hers"],
  ["RKLB", "Rocket Lab"],
  ["IONQ", "IonQ"],
  ["CRWV", "CoreWeave"],
  ["IREN", "IREN"],
  ["MARA", "MARA Holdings"],
  ["RIOT", "Riot Platforms"],
  ["IBIT", "iShares Bitcoin ETF"]
];

// src/data/universe.ts
var CRYPTO_SECTORS = [
  { id: "majors", label: "Majors" },
  { id: "l1", label: "Layer 1" },
  { id: "l2", label: "Layer 2" },
  { id: "defi", label: "DeFi" },
  { id: "meme", label: "Memes" },
  { id: "ai", label: "AI" },
  { id: "rwa", label: "RWA & Oracles" },
  { id: "exchange", label: "Exchange" },
  { id: "payments", label: "Payments" },
  { id: "other", label: "Other" }
];
var CRYPTO_ASSETS = {
  BTC: ["Bitcoin", "majors"],
  ETH: ["Ethereum", "majors"],
  SOL: ["Solana", "l1"],
  XRP: ["XRP", "payments"],
  BNB: ["BNB", "exchange"],
  DOGE: ["Dogecoin", "meme"],
  ADA: ["Cardano", "l1"],
  TRX: ["Tron", "l1"],
  AVAX: ["Avalanche", "l1"],
  SUI: ["Sui", "l1"],
  TON: ["Toncoin", "l1"],
  DOT: ["Polkadot", "l1"],
  NEAR: ["Near", "l1"],
  APT: ["Aptos", "l1"],
  SEI: ["Sei", "l1"],
  ATOM: ["Cosmos", "l1"],
  ALGO: ["Algorand", "l1"],
  HBAR: ["Hedera", "l1"],
  ICP: ["Internet Computer", "l1"],
  ETC: ["Ethereum Classic", "l1"],
  TIA: ["Celestia", "l1"],
  INJ: ["Injective", "defi"],
  HYPE: ["Hyperliquid", "exchange"],
  KAS: ["Kaspa", "l1"],
  BERA: ["Berachain", "l1"],
  S: ["Sonic", "l1"],
  ARB: ["Arbitrum", "l2"],
  OP: ["Optimism", "l2"],
  POL: ["Polygon", "l2"],
  STX: ["Stacks", "l2"],
  MNT: ["Mantle", "l2"],
  STRK: ["Starknet", "l2"],
  ZK: ["ZKsync", "l2"],
  IMX: ["Immutable", "l2"],
  AAVE: ["Aave", "defi"],
  UNI: ["Uniswap", "defi"],
  LDO: ["Lido", "defi"],
  CRV: ["Curve", "defi"],
  ENA: ["Ethena", "defi"],
  PENDLE: ["Pendle", "defi"],
  JUP: ["Jupiter", "defi"],
  RAY: ["Raydium", "defi"],
  MKR: ["Maker", "defi"],
  SKY: ["Sky", "defi"],
  DYDX: ["dYdX", "defi"],
  GMX: ["GMX", "defi"],
  ETHFI: ["Ether.fi", "defi"],
  EIGEN: ["EigenLayer", "defi"],
  MORPHO: ["Morpho", "defi"],
  LINK: ["Chainlink", "rwa"],
  ONDO: ["Ondo", "rwa"],
  PYTH: ["Pyth", "rwa"],
  OM: ["Mantra", "rwa"],
  PLUME: ["Plume", "rwa"],
  FET: ["Fetch.ai", "ai"],
  RENDER: ["Render", "ai"],
  TAO: ["Bittensor", "ai"],
  WLD: ["Worldcoin", "ai"],
  VIRTUAL: ["Virtuals", "ai"],
  AI16Z: ["ai16z", "ai"],
  ARKM: ["Arkham", "ai"],
  GRT: ["The Graph", "ai"],
  FIL: ["Filecoin", "ai"],
  AR: ["Arweave", "ai"],
  IP: ["Story", "ai"],
  PEPE: ["Pepe", "meme"],
  SHIB: ["Shiba Inu", "meme"],
  BONK: ["Bonk", "meme"],
  WIF: ["dogwifhat", "meme"],
  FLOKI: ["Floki", "meme"],
  TRUMP: ["Official Trump", "meme"],
  FARTCOIN: ["Fartcoin", "meme"],
  PENGU: ["Pudgy Penguins", "meme"],
  POPCAT: ["Popcat", "meme"],
  BRETT: ["Brett", "meme"],
  MOODENG: ["Moo Deng", "meme"],
  PNUT: ["Peanut", "meme"],
  NEIRO: ["Neiro", "meme"],
  SPX: ["SPX6900", "meme"],
  MEW: ["cat in a dogs world", "meme"],
  LTC: ["Litecoin", "payments"],
  BCH: ["Bitcoin Cash", "payments"],
  XLM: ["Stellar", "payments"],
  XMR: ["Monero", "payments"],
  ZEC: ["Zcash", "payments"],
  DASH: ["Dash", "payments"],
  CRO: ["Cronos", "exchange"],
  OKB: ["OKB", "exchange"],
  ASTER: ["Aster", "exchange"],
  ORDI: ["ORDI", "other"],
  WLFI: ["World Liberty", "defi"],
  PUMP: ["Pump.fun", "meme"],
  XPL: ["Plasma", "payments"]
};
var THOUSAND_X = /* @__PURE__ */ new Set(["PEPE", "SHIB", "BONK", "FLOKI", "SATS", "RATS", "CAT", "LUNC", "XEC", "CHEEMS", "MOG", "NEIRO", "WHY", "X"]);
var CRYPTO_EXCLUDE = /* @__PURE__ */ new Set(["USDC", "FDUSD", "TUSD", "USDP", "DAI", "BTCDOM", "DEFI", "USDE", "WBTC", "WBETH", "BUSD"]);
var sectorLabel = (market, id) => {
  if (market === "kr") return id === "etf" ? "\uC9C0\uC218 ETF" : id || "\uAE30\uD0C0";
  return (market === "crypto" ? CRYPTO_SECTORS : US_SECTORS).find((s) => s.id === id)?.label ?? "\uAE30\uD0C0";
};

// src/model/flow.ts
var WINDOWS = {
  crypto: [
    { id: "24h", label: "24h", minutes: 1440, floor: 1, confirm: "1h", scope: "over the last 24 hours" },
    { id: "4h", label: "4h", minutes: 240, floor: 0.5, confirm: "1h", scope: "over the last 4 hours" },
    { id: "1h", label: "1h", minutes: 60, floor: 0.25, confirm: "15m", scope: "over the last hour" }
  ],
  us: [
    { id: "day", label: "\uB2F9\uC77C", minutes: null, floor: 0.5, confirm: "1h", scope: "\uC804\uC77C \uC885\uAC00 \uB300\uBE44" },
    { id: "1h", label: "1\uC2DC\uAC04", minutes: 60, floor: 0.25, confirm: "15m", scope: "\uCD5C\uADFC 1\uC2DC\uAC04" },
    { id: "15m", label: "15\uBD84", minutes: 15, floor: 0.12, confirm: "1h", scope: "\uCD5C\uADFC 15\uBD84" }
  ],
  kr: [
    { id: "day", label: "\uB2F9\uC77C", minutes: null, floor: 0.5, confirm: "1h", scope: "\uC804\uC77C \uC885\uAC00 \uB300\uBE44" },
    { id: "1h", label: "1\uC2DC\uAC04", minutes: 60, floor: 0.25, confirm: "15m", scope: "\uCD5C\uADFC 1\uC2DC\uAC04" },
    { id: "15m", label: "15\uBD84", minutes: 15, floor: 0.12, confirm: "1h", scope: "\uCD5C\uADFC 15\uBD84" }
  ]
};
var CHECK_ONLY = {
  crypto: [{ id: "15m", label: "15m", minutes: 15, floor: 0.12, confirm: "1h", scope: "over the last 15 minutes" }],
  us: [],
  kr: []
};
var windowDef = (market, id) => WINDOWS[market].find((w) => w.id === id) ?? CHECK_ONLY[market].find((w) => w.id === id) ?? WINDOWS[market][0];
var BUILDUPS = {
  LONG_BUILD: { code: "LONG_BUILD", label: "\uB871 \uC2E0\uADDC \uC9C4\uC785", fresh: true, dir: "bullish" },
  SHORT_COVER: { code: "SHORT_COVER", label: "\uC20F \uCEE4\uBC84\uB9C1", fresh: false, dir: "bullish" },
  SHORT_BUILD: { code: "SHORT_BUILD", label: "\uC20F \uC2E0\uADDC \uC9C4\uC785", fresh: true, dir: "bearish" },
  LONG_UNWIND: { code: "LONG_UNWIND", label: "\uB871 \uCCAD\uC0B0", fresh: false, dir: "bearish" },
  ACCUMULATION: { code: "ACCUMULATION", label: "\uAC70\uB798\uB7C9 \uC2E4\uB9B0 \uC0C1\uC2B9", fresh: true, dir: "bullish" },
  DRIFT_UP: { code: "DRIFT_UP", label: "\uAC70\uB798\uB7C9 \uC5C6\uB294 \uC0C1\uC2B9", fresh: false, dir: "bullish" },
  DISTRIBUTION: { code: "DISTRIBUTION", label: "\uAC70\uB798\uB7C9 \uC2E4\uB9B0 \uD558\uB77D", fresh: true, dir: "bearish" },
  DRIFT_DOWN: { code: "DRIFT_DOWN", label: "\uAC70\uB798\uB7C9 \uC5C6\uB294 \uD558\uB77D", fresh: false, dir: "bearish" },
  NEUTRAL: { code: "NEUTRAL", label: "\uCC38\uC5EC \uBCC0\uD654 \uC5C6\uC74C", fresh: false, dir: null }
};
var MIN = 6e4;
var BAR = 5 * MIN;
var CARDS_PER_SIDE = 3;
var MIX_MOVE = 0.45;
var MIX_CONVICTION = 0.35;
var MIX_CHECKS = 0.2;
var pctOf = (now, from) => from > 0 ? (now - from) / from * 100 : 0;
var sign = (x, eps = 1e-9) => x == null || Math.abs(x) <= eps ? 0 : x > 0 ? 1 : -1;
function median(values) {
  if (!values.length) return 0;
  const s = [...values].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}
function rankIn(pool3, value) {
  const others = pool3.length - 1;
  return others > 0 ? pool3.filter((x) => x < value).length / others : 1;
}
function windowStart(data, win) {
  if (win.minutes == null) return data.session?.open ?? data.asOf - 390 * MIN;
  return data.asOf - win.minutes * MIN;
}
function sliceWindow(series, start, asOf, usePrevClose) {
  const all = series.candles;
  if (!all.length) return null;
  const i = all.findIndex((c) => c.t >= start);
  if (i < 0) return null;
  const candles = all.slice(i).filter((c) => c.t <= asOf);
  if (!candles.length) return null;
  let base;
  if (usePrevClose && series.prevClose && series.prevClose > 0) base = series.prevClose;
  else if (i > 0) base = all[i - 1].c;
  else base = candles[0].o;
  const points = [{ t: candles[0].t, pct: 0 }];
  for (const c of candles) points.push({ t: c.t + BAR, pct: pctOf(c.c, base) });
  return { base, candles, points };
}
function oiAt(series, t) {
  const oi = series.oi;
  if (!oi?.length) return null;
  let best = null;
  for (const p of oi) {
    if (p.t <= t) best = p.oi;
    else break;
  }
  return best ?? oi[0].oi;
}
function relativeVolume(series, candles, sessionOpen) {
  const avg = series.avgSlotVol;
  if (!avg?.length || sessionOpen == null || !candles.length) return null;
  let actual = 0;
  let usual = 0;
  for (const c of candles) {
    const slot = Math.floor((c.t - sessionOpen) / BAR);
    if (slot < 0 || slot >= avg.length) continue;
    actual += c.v;
    usual += avg[slot];
  }
  return usual > 0 ? actual / usual : null;
}
function buildUpOf(market, dir, oiChangePct, rvol) {
  if (dir === 0) return BUILDUPS.NEUTRAL;
  if (market === "crypto") {
    if (oiChangePct == null || Math.abs(oiChangePct) < 0.05) return BUILDUPS.NEUTRAL;
    if (dir > 0) return oiChangePct > 0 ? BUILDUPS.LONG_BUILD : BUILDUPS.SHORT_COVER;
    return oiChangePct > 0 ? BUILDUPS.SHORT_BUILD : BUILDUPS.LONG_UNWIND;
  }
  if (rvol == null) return BUILDUPS.NEUTRAL;
  const heavy = rvol >= 1;
  if (dir > 0) return heavy ? BUILDUPS.ACCUMULATION : BUILDUPS.DRIFT_UP;
  return heavy ? BUILDUPS.DISTRIBUTION : BUILDUPS.DRIFT_DOWN;
}
function optionLevels(strikes, spot) {
  let support = null;
  let resistance = null;
  for (const [k, call, put] of strikes) {
    if (k <= spot && put > 0 && (!support || put > support.weight)) support = { price: k, weight: put, distancePct: pctOf(k, spot), kind: "options" };
    if (k >= spot && call > 0 && (!resistance || call > resistance.weight)) resistance = { price: k, weight: call, distancePct: pctOf(k, spot), kind: "options" };
  }
  return { support, resistance };
}
var PROFILE_BINS = 36;
function volumeProfile(candles, bins = PROFILE_BINS) {
  if (candles.length < 6) return null;
  let lo = Infinity;
  let hi = -Infinity;
  for (const c of candles) {
    lo = Math.min(lo, c.l);
    hi = Math.max(hi, c.h);
  }
  if (!(hi > lo)) return null;
  const step = (hi - lo) / bins;
  const vol = new Array(bins).fill(0);
  for (const c of candles) {
    const typical = (c.h + c.l + c.c) / 3;
    const b = Math.min(bins - 1, Math.max(0, Math.floor((typical - lo) / step)));
    vol[b] += c.v * typical;
  }
  return { lo, step, vol };
}
function volumeLevels(candles, spot) {
  const vp = volumeProfile(candles);
  if (!vp) return { support: null, resistance: null };
  const ranges = candles.map((c) => (c.h - c.l) / (c.c || 1)).filter((r) => r > 0).sort((a, b) => a - b);
  const typicalRange = ranges.length ? ranges[Math.floor(ranges.length / 2)] : 2e-3;
  const minGap = Math.max(spot * 3e-3, spot * typicalRange * 3, vp.step);
  let support = null;
  let resistance = null;
  vp.vol.forEach((v, b) => {
    const mid = vp.lo + (b + 0.5) * vp.step;
    if (Math.abs(mid - spot) < minGap || v <= 0) return;
    const left = vp.vol[b - 1] ?? 0;
    const right = vp.vol[b + 1] ?? 0;
    if (v < left || v < right) return;
    if (mid < spot && (!support || v > support.weight)) support = { price: mid, weight: v, distancePct: pctOf(mid, spot), kind: "volume" };
    if (mid > spot && (!resistance || v > resistance.weight)) resistance = { price: mid, weight: v, distancePct: pctOf(mid, spot), kind: "volume" };
  });
  return { support, resistance };
}
function profileRows(series, spot, lookback) {
  const strikes = series.options?.strikes;
  if (strikes?.length) {
    const sorted = [...strikes].sort((a, b) => a[0] - b[0]);
    const below = sorted.filter((r) => r[0] <= spot).slice(-6);
    const above = sorted.filter((r) => r[0] > spot).slice(0, 6);
    return [...below, ...above].map(([price, call, put]) => ({ price, left: put, right: call }));
  }
  const vp = volumeProfile(lookback, 12);
  if (!vp) return [];
  return vp.vol.map((v, b) => {
    const price = vp.lo + (b + 0.5) * vp.step;
    return { price, left: price <= spot ? v : 0, right: price > spot ? v : 0 };
  });
}
function readZone(slice, series, dir, market) {
  const span = 3;
  if (slice.length < span) return null;
  const want = dir === "bullish" ? 1 : -1;
  let best = null;
  for (let end = span - 1; end < slice.length; end++) {
    const first = slice[end - span + 1];
    const last = slice[end];
    if (sign(last.c - first.o) !== want) continue;
    let score;
    if (market === "crypto" && series.oi?.length) {
      const a = oiAt(series, first.t);
      const b = oiAt(series, last.t + BAR);
      if (a == null || b == null) continue;
      score = b - a;
    } else {
      score = 0;
      for (let i = end - span + 1; i <= end; i++) score += slice[i].v;
    }
    if (!(score > 0) || best && score <= best.score) continue;
    let low = Infinity;
    let high = -Infinity;
    for (let i = end - span + 1; i <= end; i++) {
      low = Math.min(low, slice[i].l);
      high = Math.max(high, slice[i].h);
    }
    best = { score, zone: { low, high, from: first.t, to: last.t + BAR } };
  }
  return best?.zone ?? null;
}
var krTick = (p) => p < 2e3 ? 1 : p < 5e3 ? 5 : p < 2e4 ? 10 : p < 5e4 ? 50 : p < 2e5 ? 100 : p < 5e5 ? 500 : 1e3;
var krRound = (p, etf = false) => {
  const t = etf ? 5 : krTick(p);
  return Math.round(p / t) * t;
};
var fmtPct = (v, d = 2) => v == null || !Number.isFinite(v) ? "\u2014" : `${v > 0 ? "+" : v < 0 ? "\u2212" : ""}${Math.abs(v).toFixed(d)}%`;
function buildFlow(data, windowId, opts = {}) {
  const win = windowDef(data.market, windowId);
  const start = windowStart(data, win);
  const confirmWin = windowDef(data.market, win.confirm);
  const confirmStart = windowStart(data, confirmWin);
  const usePrev = win.minutes == null;
  const raws = [];
  for (const series of data.assets) {
    if (opts.symbols && !opts.symbols.has(series.symbol) && series.symbol !== data.benchmark) continue;
    const slice = sliceWindow(series, start, data.asOf, usePrev);
    if (!slice) continue;
    const last = slice.candles[slice.candles.length - 1];
    const changePct = pctOf(last.c, slice.base);
    const side = Math.abs(changePct) >= win.floor ? changePct > 0 ? "bullish" : "bearish" : "rangebound";
    const cSlice = sliceWindow(series, confirmStart, data.asOf, confirmWin.minutes == null);
    const confirmPct = cSlice ? pctOf(last.c, cSlice.base) : null;
    let oiChangePct = null;
    if (series.oi?.length) {
      const a = oiAt(series, start);
      const b = series.oi[series.oi.length - 1].oi;
      if (a && a > 0) oiChangePct = pctOf(b, a);
    }
    const rvol = data.market === "us" || data.market === "kr" ? relativeVolume(series, slice.candles, data.session?.open) : null;
    let takerBuyShare = null;
    const vol = slice.candles.reduce((s, c) => s + c.v, 0);
    const withTaker = slice.candles.filter((c) => c.tb != null);
    const takerVol = withTaker.reduce((s, c) => s + c.v, 0);
    if (vol > 0 && withTaker.length >= slice.candles.length * 0.8 && takerVol > 0) takerBuyShare = withTaker.reduce((s, c) => s + (c.tb ?? 0), 0) / takerVol;
    const buildUp = buildUpOf(data.market, sign(changePct), oiChangePct, rvol);
    raws.push({ series, slice, changePct, side, confirmPct, oiChangePct, rvol, takerBuyShare, buildUp });
  }
  const bySector = /* @__PURE__ */ new Map();
  for (const r of raws) {
    const list = bySector.get(r.series.sector) ?? [];
    list.push(r);
    bySector.set(r.series.sector, list);
  }
  const sectors = [...bySector.entries()].map(([id, list]) => {
    const changePct = median(list.map((r) => r.changePct));
    const counts = { bullish: 0, bearish: 0, rangebound: 0 };
    for (const r of list) counts[r.side]++;
    const lean = Math.abs(changePct) >= win.floor / 2 ? changePct > 0 ? "bullish" : "bearish" : list.length > 1 && counts.bullish && counts.bearish ? "mixed" : "rangebound";
    return { id, label: sectorLabel(data.market, id), changePct, lean, ...counts, symbols: list.map((r) => r.series.symbol) };
  }).sort((a, b) => b.changePct - a.changePct);
  const sectorOf = new Map(sectors.map((s) => [s.id, s]));
  const bench = raws.find((r) => r.series.symbol === data.benchmark) ?? null;
  const benchName = data.assets.find((a) => a.symbol === data.benchmark)?.name ?? data.benchmark;
  const calPuts = raws.map((r) => cpRatio(r.series)).filter((x) => x != null);
  const cpMedian = calPuts.length >= 5 ? median(calPuts) : null;
  const assets = raws.map((r) => {
    const { series, slice } = r;
    const last = slice.candles[slice.candles.length - 1];
    const spot = last.c;
    const isBenchmark = series.symbol === data.benchmark;
    const dir = r.side === "rangebound" ? r.changePct >= 0 ? "bullish" : "bearish" : r.side;
    const sector = sectorOf.get(series.sector);
    const sectorUsable = sector && sector.symbols.length >= 3;
    const cp = cpRatio(series);
    const checks = [];
    if (data.market === "crypto") {
      checks.push({
        id: "fresh",
        label: "\uC6C0\uC9C1\uC784\uACFC \uD568\uAED8 \uC2E0\uADDC \uD3EC\uC9C0\uC158 \uC720\uC785",
        pass: r.oiChangePct == null ? null : r.buildUp.fresh && r.buildUp.dir === dir,
        note: r.oiChangePct == null ? "\uAC70\uB798\uC18C\uAC00 \uBBF8\uACB0\uC81C\uC57D\uC815 \uC774\uB825\uC744 \uC8FC\uC9C0 \uC54A\uC74C" : `\uBBF8\uACB0\uC81C\uC57D\uC815 ${fmtPct(r.oiChangePct)}, \uAC00\uACA9 ${fmtPct(r.changePct)}`
      });
    } else {
      checks.push({
        id: "fresh",
        label: "\uAC70\uB798\uB7C9\uC774 \uC6C0\uC9C1\uC784\uC744 \uB4B7\uBC1B\uCE68",
        pass: r.rvol == null ? null : r.rvol >= 1,
        note: r.rvol == null ? "\uBE44\uAD50\uD560 \uAC70\uB798\uB7C9 \uC774\uB825\uC774 \uC5C6\uC74C" : `\uAC70\uB798\uB7C9\uC774 \uC774 \uC2DC\uAC04\uB300 \uD3C9\uC18C\uC758 ${r.rvol.toFixed(2)}\uBC30`
      });
    }
    checks.push({
      id: "confirm",
      label: `\uCD5C\uADFC ${confirmWin.id === "1h" ? "1\uC2DC\uAC04" : confirmWin.id === "15m" ? "15\uBD84" : confirmWin.label} \uBC29\uD5A5 \uC77C\uCE58`,
      pass: r.confirmPct == null ? null : sign(r.confirmPct, 1e-6) !== 0 && r.confirmPct > 0 === (dir === "bullish"),
      note: r.confirmPct == null ? "\uC544\uC9C1 \uBD09\uC774 \uCDA9\uBD84\uD558\uC9C0 \uC54A\uC74C" : `${fmtPct(r.confirmPct)} ${confirmWin.scope}`
    });
    if (data.market === "crypto") {
      checks.push({
        id: "flow",
        label: dir === "bullish" ? "\uACF5\uACA9\uC801 \uB9E4\uC218\uC138 \uC6B0\uC704" : "\uACF5\uACA9\uC801 \uB9E4\uB3C4\uC138 \uC6B0\uC704",
        pass: r.takerBuyShare == null ? null : dir === "bullish" ? r.takerBuyShare > 0.5 : r.takerBuyShare < 0.5,
        note: r.takerBuyShare == null ? "\uC774 \uAC70\uB798\uC18C\uB294 \uC2DC\uC7A5\uAC00 \uCCB4\uACB0 \uAD6C\uBD84\uC744 \uC8FC\uC9C0 \uC54A\uC74C" : `\uAC70\uB798\uB7C9\uC758 ${(r.takerBuyShare * 100).toFixed(1)}%\uAC00 \uC2DC\uC7A5\uAC00 \uB9E4\uC218`
      });
    } else {
      checks.push({
        id: "flow",
        label: "\uC635\uC158 \uAC70\uB798\uC790\uB3C4 \uAC19\uC740 \uBC29\uD5A5",
        pass: cp == null || cpMedian == null ? null : dir === "bullish" ? cp > cpMedian : cp < cpMedian,
        note: data.market === "kr" ? "\uD55C\uAD6D \uAC1C\uBCC4 \uC885\uBAA9\uC740 \uC635\uC158 \uAC70\uB798 \uC815\uBCF4\uAC00 \uC5C6\uC5B4 \uD310\uB2E8\uD558\uC9C0 \uC54A\uC74C" : cp == null ? "\uC774 \uC885\uBAA9\uC740 \uC635\uC158 \uAC70\uB798\uB7C9 \uC815\uBCF4\uAC00 \uC5C6\uC74C" : `\uCF5C/\uD48B \uAC70\uB798\uB7C9 ${cp.toFixed(2)} (\uBCF4\uB4DC \uC911\uC559\uAC12 ${cpMedian?.toFixed(2) ?? "\u2014"})`
      });
    }
    checks.push({
      id: "market",
      label: `${benchName}\uB3C4 \uAC19\uC740 \uBC29\uD5A5`,
      pass: isBenchmark || !bench ? null : sign(bench.changePct, 1e-6) !== 0 && bench.changePct > 0 === (dir === "bullish"),
      note: isBenchmark ? "\uC774 \uC885\uBAA9\uC774 \uAE30\uC900\uC785\uB2C8\uB2E4" : !bench ? `${benchName}\uC774(\uAC00) \uBCF4\uB4DC\uC5D0 \uC5C6\uC74C` : `${benchName} ${fmtPct(bench.changePct)} (${win.scope})`
    });
    checks.push({
      id: "sector",
      label: "\uC5C5\uC885\uB3C4 \uAC19\uC740 \uBC29\uD5A5",
      pass: !sectorUsable ? null : sector.lean === dir,
      note: !sectorUsable ? "\uC5C5\uC885 \uC885\uBAA9\uC774 \uB108\uBB34 \uC801\uC5B4 \uD310\uB2E8 \uBD88\uAC00" : `${sector.label} \uC911\uC559\uAC12 ${fmtPct(sector.changePct)}`
    });
    const counted = checks.filter((c) => c.pass != null);
    const held = counted.filter((c) => c.pass).length;
    const lookback = series.candles.filter((c) => c.t > data.asOf - 2 * 1440 * MIN);
    const levels = series.options?.strikes?.length ? optionLevels(series.options.strikes, spot) : volumeLevels(lookback, spot);
    let zone = r.side === "rangebound" ? null : readZone(slice.candles, series, r.side, data.market);
    let { support, resistance } = levels;
    if (data.market === "kr") {
      const etf = series.group === "etf";
      const onTick = (lv) => lv ? { ...lv, price: krRound(lv.price, etf), distancePct: pctOf(krRound(lv.price, etf), spot) } : null;
      support = onTick(support);
      resistance = onTick(resistance);
      if (zone) zone = { ...zone, low: krRound(zone.low, etf), high: krRound(zone.high, etf) };
    }
    return {
      symbol: series.symbol,
      name: series.name,
      tag: data.market === "kr" ? series.name : series.symbol,
      sector: series.sector,
      sectorLabel: sector?.label ?? sectorLabel(data.market, series.sector),
      price: spot,
      base: slice.base,
      changePct: r.changePct,
      side: r.side,
      points: slice.points,
      buildUp: r.buildUp,
      oiChangePct: r.oiChangePct,
      rvol: r.rvol,
      takerBuyShare: r.takerBuyShare,
      funding: series.funding ?? null,
      oiValue: series.oiUsd ?? null,
      callPutRatio: cp,
      checks,
      checksHeld: held,
      checksCounted: counted.length,
      strength: 0,
      rank: null,
      support,
      resistance,
      zone,
      profile: profileRows(series, spot, lookback),
      candles: slice.candles,
      isBenchmark
    };
  });
  for (const side of ["bullish", "bearish"]) {
    const list = assets.filter((a) => a.side === side);
    const moves = list.map((a) => Math.abs(a.changePct));
    const convs = list.map(conviction);
    for (const a of list) {
      const held = a.checksCounted ? a.checksHeld / a.checksCounted : 0;
      a.strength = MIX_MOVE * rankIn(moves, Math.abs(a.changePct)) + MIX_CONVICTION * rankIn(convs, conviction(a)) + MIX_CHECKS * held;
    }
    list.sort((a, b) => Math.abs(b.changePct) - Math.abs(a.changePct)).forEach((a, i) => {
      a.rank = i + 1;
    });
  }
  const sideList = (side) => assets.filter((a) => a.side === side).sort((a, b) => Math.abs(b.changePct) - Math.abs(a.changePct));
  const bullish = sideList("bullish");
  const bearish = sideList("bearish");
  const rangebound = sideList("rangebound");
  const pick = (list) => [...list].filter((a) => !a.isBenchmark).sort((a, b) => b.strength - a.strength).slice(0, CARDS_PER_SIDE);
  return {
    market: data.market,
    window: win,
    asOf: data.asOf,
    start,
    end: (data.market === "us" || data.market === "kr") && data.session ? Math.max(data.session.close, data.asOf) : data.asOf,
    source: data.source,
    live: data.live,
    note: data.note,
    benchmark: assets.find((a) => a.isBenchmark) ?? null,
    assets,
    bullish,
    bearish,
    rangebound,
    sectors,
    featured: { bullish: pick(bullish), bearish: pick(bearish) }
  };
}
function cpRatio(series) {
  const o = series.options;
  if (!o || o.callVol == null || o.putVol == null || !(o.putVol > 0)) return null;
  return o.callVol / o.putVol;
}
function conviction(a) {
  if (a.oiChangePct != null) return a.buildUp.fresh ? Math.max(a.oiChangePct, 0) : Math.abs(a.oiChangePct) / 2;
  if (a.rvol != null) return a.buildUp.fresh ? a.rvol : a.rvol / 2;
  return 0;
}

// src/model/report.ts
var round = (v, d = 2) => v == null || !Number.isFinite(v) ? null : Math.round(v * 10 ** d) / 10 ** d;
var roundPrice = (v, market) => v == null || !Number.isFinite(v) ? null : market === "kr" ? Math.round(v) : +v.toPrecision(6);
function assetJson(a, withCandles = false, market) {
  const rp = (v) => roundPrice(v, market);
  return {
    symbol: a.symbol,
    name: a.name,
    sector: a.sectorLabel,
    side: a.side,
    rank: a.rank,
    changePct: round(a.changePct),
    price: rp(a.price),
    from: rp(a.base),
    buildUp: { code: a.buildUp.code, label: a.buildUp.label, fresh: a.buildUp.fresh },
    conviction: { held: a.checksHeld, counted: a.checksCounted, checks: a.checks.map((c) => ({ id: c.id, label: c.label, pass: c.pass, note: c.note })) },
    strength: round(a.strength, 3),
    support: a.support ? { price: rp(a.support.price), distancePct: round(a.support.distancePct), kind: a.support.kind } : null,
    resistance: a.resistance ? { price: rp(a.resistance.price), distancePct: round(a.resistance.distancePct), kind: a.resistance.kind } : null,
    zone: a.zone ? { low: rp(a.zone.low), high: rp(a.zone.high), from: new Date(a.zone.from).toISOString(), to: new Date(a.zone.to).toISOString() } : null,
    openInterestChangePct: round(a.oiChangePct),
    openInterestUsd: round(a.oiValue, 0),
    fundingRatePct: a.funding == null ? null : round(a.funding * 100, 4),
    takerBuyPct: a.takerBuyShare == null ? null : round(a.takerBuyShare * 100, 1),
    relativeVolume: round(a.rvol),
    callPutVolumeRatio: round(a.callPutRatio),
    isBenchmark: a.isBenchmark,
    ...withCandles ? { candles: a.candles.map((c) => [c.t, rp(c.o), rp(c.h), rp(c.l), rp(c.c), Math.round(c.v)]) } : {}
  };
}
function applyFilters(list, f) {
  let out = list;
  if (f.side) out = out.filter((a) => a.side === f.side);
  if (f.minChecks != null) out = out.filter((a) => a.checksHeld >= f.minChecks);
  if (f.buildUp?.length) out = out.filter((a) => f.buildUp.includes(a.buildUp.code));
  if (f.fresh) out = out.filter((a) => a.buildUp.fresh);
  if (f.sector) {
    const s = f.sector.toLowerCase();
    out = out.filter((a) => a.sectorLabel.toLowerCase().includes(s) || a.sector.toLowerCase() === s);
  }
  return f.limit != null ? out.slice(0, f.limit) : out;
}
function boardJson(flow, meta, filters = {}) {
  const hasFilters = Object.values(filters).some((v) => v != null && !(Array.isArray(v) && !v.length));
  const strongest = (list) => [...list].sort((a, b) => b.strength - a.strength);
  return {
    market: flow.market,
    window: flow.window.id,
    windowMeaning: flow.window.scope,
    universe: meta.universe,
    asOf: new Date(flow.asOf).toISOString(),
    marketOpen: meta.marketOpen ?? null,
    sessionDate: meta.sessionDate ?? null,
    source: flow.source,
    live: flow.live,
    benchmark: flow.benchmark ? { symbol: flow.benchmark.symbol, changePct: round(flow.benchmark.changePct) } : null,
    counts: { bullish: flow.bullish.length, bearish: flow.bearish.length, rangebound: flow.rangebound.length, total: flow.assets.length },
    sectors: flow.sectors.map((s) => ({ name: s.label, changePct: round(s.changePct), lean: s.lean, up: s.bullish, flat: s.rangebound, down: s.bearish })),
    ...hasFilters ? { results: applyFilters(strongest(flow.assets.filter((a) => !a.isBenchmark)), filters).map((a) => assetJson(a, false, flow.market)) } : {
      strongest: { bullish: flow.featured.bullish.map((a) => assetJson(a, false, flow.market)), bearish: flow.featured.bearish.map((a) => assetJson(a, false, flow.market)) },
      bullish: flow.bullish.map((a) => assetJson(a, false, flow.market)),
      bearish: flow.bearish.map((a) => assetJson(a, false, flow.market)),
      rangebound: flow.rangebound.map((a) => ({ symbol: a.symbol, changePct: round(a.changePct) }))
    },
    disclaimer: "\uCC38\uACE0\uC6A9 \uC2DC\uC7A5 \uC77D\uAE30\uC774\uBA70 \uD22C\uC790 \uAD8C\uC720\uAC00 \uC544\uB2D9\uB2C8\uB2E4. (Market readings for information only. Not investment advice.)"
  };
}
var MARKET_TITLE = { kr: "\uD55C\uAD6D \uC8FC\uC2DD (\uCF54\uC2A4\uD53C\xB7\uCF54\uC2A4\uB2E5)", us: "\uBBF8\uAD6D \uC8FC\uC2DD (S&P 500)", crypto: "\uC554\uD638\uD654\uD3D0 \uBB34\uAE30\uD55C \uC120\uBB3C" };
var SIDE_KO = { bullish: "\uC0C1\uC2B9", bearish: "\uD558\uB77D", rangebound: "\uD6A1\uBCF4" };
var pct = (v, d = 2) => v == null || !Number.isFinite(v) ? "n/a" : `${v > 0 ? "+" : ""}${v.toFixed(d)}%`;
var px = (v, market) => v == null || !Number.isFinite(v) ? "n/a" : market === "kr" ? Math.round(v).toLocaleString("en-US") : `${+v.toPrecision(6)}`;
function line(a, market) {
  const lv = `\uC9C0\uC9C0 ${a.support ? px(a.support.price, market) : "\uC5C6\uC74C"} / \uC800\uD56D ${a.resistance ? px(a.resistance.price, market) : "\uC5C6\uC74C"}`;
  const extra = a.oiChangePct != null ? `\uBBF8\uACB0\uC81C\uC57D\uC815 ${pct(a.oiChangePct)}` : a.rvol != null ? `\uC0C1\uB300\uAC70\uB798\uB7C9 ${a.rvol.toFixed(2)}\uBC30` : "";
  const who = a.name && a.name !== a.symbol ? `${a.name}(${a.symbol})` : a.symbol;
  return `${who} ${pct(a.changePct)}  ${a.buildUp.label}; \uD655\uC2E0 ${a.checksHeld}/${a.checksCounted}; ${extra}; ${lv} [${a.sectorLabel}]`;
}
function boardText(flow, meta, top = 10) {
  const out = [];
  const kst = new Date(flow.asOf + 9 * 36e5).toISOString().replace("T", " ").slice(0, 16);
  const when = flow.market === "kr" ? `${kst} (\uD55C\uAD6D \uC2DC\uAC04)` : new Date(flow.asOf).toISOString().replace("T", " ").slice(0, 16) + " UTC";
  out.push(`\uC624\uB354\uD50C\uB85C\uC6B0 \uBCF4\uB4DC: ${MARKET_TITLE[flow.market] ?? flow.market} (${meta.universe}, ${flow.window.label}, ${flow.window.scope})`);
  out.push(`\uAE30\uC900 \uC2DC\uAC01 ${when}${meta.marketOpen === false ? " (\uC7A5 \uB9C8\uAC10: \uB9C8\uC9C0\uB9C9 \uC7A5 \uAE30\uC900)" : ""}. \uCD9C\uCC98: ${flow.source}${flow.note ? ` (${flow.note})` : ""}.`);
  out.push(`\uC2DC\uC7A5 \uBD84\uD3EC: \uC0C1\uC2B9 ${flow.bullish.length}, \uD6A1\uBCF4 ${flow.rangebound.length}, \uD558\uB77D ${flow.bearish.length} (\uC804\uCCB4 ${flow.assets.length}\uC885\uBAA9). \uAE30\uC900 ${flow.benchmark?.name ?? "n/a"} ${pct(flow.benchmark?.changePct)}.`);
  out.push("");
  out.push("\uC5C5\uC885\uBCC4 (\uC885\uBAA9 \uB4F1\uB77D \uC911\uC559\uAC12):");
  for (const s of flow.sectors) out.push(`  ${s.label} ${pct(s.changePct)}  \uC0C1\uC2B9 ${s.bullish} / \uD6A1\uBCF4 ${s.rangebound} / \uD558\uB77D ${s.bearish}`);
  const strongest = (list) => [...list].filter((a) => !a.isBenchmark).sort((a, b) => b.strength - a.strength).slice(0, top);
  out.push("");
  out.push("\uAC00\uC7A5 \uAC15\uD55C \uC0C1\uC2B9 (\uC6C0\uC9C1\uC784 + \uAC70\uB798 \uCC38\uC5EC + \uD655\uC2E0 \uCCB4\uD06C):");
  for (const a of strongest(flow.bullish)) out.push("  " + line(a, flow.market));
  out.push("");
  out.push("\uAC00\uC7A5 \uAC15\uD55C \uD558\uB77D:");
  for (const a of strongest(flow.bearish)) out.push("  " + line(a, flow.market));
  out.push("");
  out.push(flow.market === "crypto" ? "\uC77D\uB294 \uBC95: \uAC00\uACA9\uACFC \uBBF8\uACB0\uC81C\uC57D\uC815\uC744 \uD568\uAED8 \uBD05\uB2C8\uB2E4 (\uB871 \uC2E0\uADDC \uC9C4\uC785 = \uAC00\uACA9\u2191 + \uBBF8\uACB0\uC81C\uC57D\uC815\u2191, \uC20F \uCEE4\uBC84\uB9C1 = \uAC00\uACA9\u2191 + \uBBF8\uACB0\uC81C\uC57D\uC815\u2193, \uC20F \uC2E0\uADDC \uC9C4\uC785 = \uAC00\uACA9\u2193 + \uBBF8\uACB0\uC81C\uC57D\uC815\u2191, \uB871 \uCCAD\uC0B0 = \uAC00\uACA9\u2193 + \uBBF8\uACB0\uC81C\uC57D\uC815\u2193). \uC9C0\uC9C0\xB7\uC800\uD56D\uC740 \uC635\uC158 \uBCBD(BTC, ETH) \uB610\uB294 \uAC70\uB798\uB7C9 \uBC00\uC9D1\uB300\uC785\uB2C8\uB2E4." : `\uC77D\uB294 \uBC95: \uAC00\uACA9\uACFC \uC0C1\uB300\uAC70\uB798\uB7C9(\uC774 \uC2DC\uAC04\uB300 \uD3C9\uC18C \uAC70\uB798\uB7C9 \uB300\uBE44)\uC744 \uD568\uAED8 \uBD05\uB2C8\uB2E4. \uC9C0\uC9C0\xB7\uC800\uD56D\uC740 ${flow.market === "kr" ? "\uCD5C\uADFC \uC774\uD2C0\uAC04 \uAC70\uB798\uAC00 \uB9CE\uC558\uB358 \uAC00\uACA9\uB300(\uAC70\uB798\uB7C9 \uBC00\uC9D1\uB300)" : "\uC635\uC158 \uD48B \uBCBD\xB7\uCF5C \uBCBD \uB610\uB294 \uAC70\uB798\uB7C9 \uBC00\uC9D1\uB300"}\uC785\uB2C8\uB2E4. \uD655\uC2E0 \uCCB4\uD06C: \uAC70\uB798 \uCC38\uC5EC, \uC9E7\uC740 \uAD6C\uAC04 \uBC29\uD5A5 \uC77C\uCE58, ${flow.market === "kr" ? "(\uC635\uC158\uC740 \uD55C\uAD6D \uAC1C\uBCC4 \uC885\uBAA9\uC5D0 \uC5C6\uC5B4 \uC81C\uC678)" : "\uC635\uC158 \uD750\uB984"}, \uAE30\uC900 \uC9C0\uC218 \uBC29\uD5A5 \uC77C\uCE58, \uC5C5\uC885 \uBC29\uD5A5 \uC77C\uCE58.`);
  out.push("\uCC38\uACE0\uC6A9 \uC2DC\uC7A5 \uC77D\uAE30\uC774\uBA70 \uD22C\uC790 \uAD8C\uC720\uAC00 \uC544\uB2D9\uB2C8\uB2E4.");
  return out.join("\n");
}
function assetText(a, flow) {
  const out = [];
  const P = (v) => px(v, flow.market);
  out.push(`${a.name}(${a.symbol}, ${a.sectorLabel}): ${pct(a.changePct)} (${flow.window.scope}), \uD604\uC7AC\uAC00 ${P(a.price)}.`);
  out.push(`\uBC29\uD5A5: ${SIDE_KO[a.side] ?? a.side}${a.rank ? `, ${a.rank}\uC704` : ""}. \uCC38\uC5EC \uD574\uC11D: ${a.buildUp.label}. \uD655\uC2E0: \uCCB4\uD06C ${a.checksCounted}\uAC1C \uC911 ${a.checksHeld}\uAC1C \uCDA9\uC871.`);
  for (const c of a.checks) out.push(`  [${c.pass == null ? "-" : c.pass ? "x" : " "}] ${c.label}: ${c.note}`);
  out.push(`\uC9C0\uC9C0: ${a.support ? `${P(a.support.price)} (${pct(a.support.distancePct)}, ${a.support.kind === "options" ? "\uD48B \uBCBD" : "\uAC70\uB798\uB7C9 \uBC00\uC9D1\uB300"})` : "\uC5C6\uC74C"}. \uC800\uD56D: ${a.resistance ? `${P(a.resistance.price)} (${pct(a.resistance.distancePct)}, ${a.resistance.kind === "options" ? "\uCF5C \uBCBD" : "\uAC70\uB798\uB7C9 \uBC00\uC9D1\uB300"})` : "\uC5C6\uC74C"}.`);
  if (a.zone) out.push(`\uCC38\uC5EC\uAC00 \uBAB0\uB9B0 \uAD6C\uAC04: ${P(a.zone.low)} ~ ${P(a.zone.high)}.`);
  if (a.oiChangePct != null) out.push(`\uBBF8\uACB0\uC81C\uC57D\uC815 ${pct(a.oiChangePct)}${a.funding != null ? `, \uD380\uB529\uBE44 ${(a.funding * 100).toFixed(4)}%` : ""}${a.takerBuyShare != null ? `, \uC2DC\uC7A5\uAC00 \uB9E4\uC218 \uBE44\uC911 ${(a.takerBuyShare * 100).toFixed(1)}%` : ""}.`);
  if (a.rvol != null) out.push(`\uC0C1\uB300\uAC70\uB798\uB7C9 ${a.rvol.toFixed(2)}\uBC30${a.callPutRatio != null ? `, \uCF5C/\uD48B \uAC70\uB798\uB7C9 ${a.callPutRatio.toFixed(2)}` : ""}.`);
  return out.join("\n");
}

// src/model/universe.ts
var UNIVERSES = {
  us: [
    { id: "top50", label: "\uAC70\uB798\uB300\uAE08 \uC0C1\uC704 50", hint: "\uC624\uB298 \uAC70\uB798\uB300\uAE08\uC774 \uAC00\uC7A5 \uD070 50\uC885\uBAA9" },
    { id: "top100", label: "\uAC70\uB798\uB300\uAE08 \uC0C1\uC704 100", hint: "\uC624\uB298 \uAC70\uB798\uB300\uAE08\uC774 \uAC00\uC7A5 \uD070 100\uC885\uBAA9" },
    { id: "sp500", label: "S&P 500", hint: "S&P 500 \uC885\uBAA9 \uC804\uCCB4\uC640 \uC9C0\uC218 ETF" },
    { id: "all", label: "\uC804\uCCB4", hint: "S&P 500\uACFC \uADF8 \uBC16\uC758 \uC778\uAE30 \uC885\uBAA9" }
  ],
  kr: [
    { id: "top50", label: "\uAC70\uB798\uB300\uAE08 \uC0C1\uC704 50", hint: "\uC624\uB298 \uAC70\uB798\uB300\uAE08\uC774 \uAC00\uC7A5 \uD070 50\uC885\uBAA9" },
    { id: "top100", label: "\uAC70\uB798\uB300\uAE08 \uC0C1\uC704 100", hint: "\uC624\uB298 \uAC70\uB798\uB300\uAE08\uC774 \uAC00\uC7A5 \uD070 100\uC885\uBAA9" },
    { id: "kospi", label: "\uCF54\uC2A4\uD53C", hint: "\uCF54\uC2A4\uD53C \uC2DC\uAC00\uCD1D\uC561 \uC0C1\uC704 \uC885\uBAA9 (\uAE30\uC900 \uC9C0\uC218 KODEX 200 \uD3EC\uD568)" },
    { id: "kosdaq", label: "\uCF54\uC2A4\uB2E5", hint: "\uCF54\uC2A4\uB2E5 \uC2DC\uAC00\uCD1D\uC561 \uC0C1\uC704 \uC885\uBAA9 (\uBE44\uAD50 \uAE30\uC900\uC740 KODEX 200)" },
    { id: "all", label: "\uC804\uCCB4", hint: "\uCF54\uC2A4\uD53C\uC640 \uCF54\uC2A4\uB2E5 \uC2DC\uAC00\uCD1D\uC561 \uC0C1\uC704 \uC885\uBAA9 \uC804\uBD80" }
  ],
  crypto: [
    { id: "top20", label: "Top 20", hint: "the 20 most-traded perpetuals" },
    { id: "top40", label: "Top 40", hint: "the 40 most-traded perpetuals" },
    { id: "top80", label: "Top 80", hint: "the 80 most-traded perpetuals" }
  ]
};
var DEFAULT_UNIVERSE = { us: "sp500", crypto: "top40", kr: "all" };
var universeDef = (market, id) => UNIVERSES[market].find((u) => u.id === id) ?? UNIVERSES[market].find((u) => u.id === DEFAULT_UNIVERSE[market]);
function selectUniverse(data, id) {
  const def = universeDef(data.market, id);
  const top = (n) => {
    if (data.market === "crypto") return data.assets.slice(0, n).map((a) => a.symbol);
    const from = data.session?.open ?? 0;
    const value = /* @__PURE__ */ new Map();
    for (const a of data.assets) {
      let sum = 0;
      for (const c of a.candles) if (c.t >= from) sum += c.c * c.v;
      value.set(a.symbol, sum);
    }
    return [...data.assets].sort((x, y) => value.get(y.symbol) - value.get(x.symbol)).slice(0, n).map((a) => a.symbol);
  };
  let symbols;
  switch (def.id) {
    case "top20":
      symbols = top(20);
      break;
    case "top40":
      symbols = top(40);
      break;
    case "top80":
      symbols = top(80);
      break;
    case "top50":
      symbols = top(50);
      break;
    case "top100":
      symbols = top(100);
      break;
    case "sp500":
      symbols = data.assets.filter((a) => a.group !== "popular").map((a) => a.symbol);
      break;
    case "kospi":
      symbols = data.assets.filter((a) => a.group === "kospi").map((a) => a.symbol);
      break;
    case "kosdaq":
      symbols = data.assets.filter((a) => a.group === "kosdaq").map((a) => a.symbol);
      break;
    default:
      symbols = data.assets.map((a) => a.symbol);
  }
  const set = new Set(symbols);
  set.add(data.benchmark);
  return set;
}

// server/api.ts
var VERSION = "2.0.0";
var isMarket = (m) => m === "us" || m === "crypto" || m === "kr";
function error(status, message, extra = {}) {
  return { status, body: { error: message, ...extra } };
}
function handleApi(path, query, store2, ifNoneMatch) {
  let parts;
  try {
    parts = path.replace(/^\/api\/?/, "").split("/").filter(Boolean).map(decodeURIComponent);
  } catch {
    return error(400, "\uC8FC\uC18C\uAC00 \uC62C\uBC14\uB974\uC9C0 \uC54A\uC2B5\uB2C8\uB2E4");
  }
  if (parts.length === 0) {
    return {
      status: 200,
      body: {
        name: "Global Order Flow API",
        version: VERSION,
        endpoints: {
          "/api/health": "\uBB34\uC5C7\uC774 \uBD88\uB7EC\uC640\uC838 \uC788\uACE0 \uB9C8\uC9C0\uB9C9\uC73C\uB85C \uC5B8\uC81C \uAC31\uC2E0\uB410\uB294\uC9C0",
          "/api/flow/{kr|us|crypto}": "\uBCF4\uB4DC: \uC5C5\uC885, \uBAA8\uB4E0 \uC885\uBAA9\uC758 \uBC29\uD5A5\xB7\uB9E4\uC9D1/\uBD84\uC0B0\xB7\uD655\uC2E0 \uCCB4\uD06C\xB7\uAC00\uACA9\uB300",
          "/api/flow/{market}?side=bullish&minChecks=4&limit=10": "\uC870\uAC74\uC73C\uB85C \uAC70\uB978 \uC885\uBAA9 (buildUp, sector, fresh=true\uB3C4 \uAC00\uB2A5)",
          "/api/flow/{market}?format=text": "AI \uB300\uD654\uCC3D\uC5D0 \uBD99\uC5EC \uB123\uC744 \uAE00\uB85C \uB41C \uC694\uC57D",
          "/api/flow/{market}/{SYMBOL}": "\uD55C \uC885\uBAA9\uC758 \uC804\uCCB4 \uC815\uBCF4\uC640 5\uBD84 \uCE94\uB4E4",
          "/api/market/{market}": "\uBCF4\uB4DC\uB97C \uADF8\uB9AC\uB294 \uC6D0\uBCF8 \uC2DC\uC7A5 \uD30C\uC77C"
        },
        parameters: {
          window: { kr: WINDOWS.kr.map((w) => w.id), us: WINDOWS.us.map((w) => w.id), crypto: WINDOWS.crypto.map((w) => w.id) },
          universe: { kr: UNIVERSES.kr.map((u) => u.id), us: UNIVERSES.us.map((u) => u.id), crypto: UNIVERSES.crypto.map((u) => u.id) },
          side: ["bullish", "bearish", "rangebound"],
          buildUp: Object.keys(BUILDUPS)
        }
      }
    };
  }
  if (parts[0] === "health") {
    const kr = store2.snapshot("kr");
    const us = store2.snapshot("us");
    const crypto = store2.snapshot("crypto");
    return { status: 200, body: { ok: true, version: VERSION, time: (/* @__PURE__ */ new Date()).toISOString(), markets: { kr: { ...kr.status, names: kr.data?.assets.length ?? 0 }, us: { ...us.status, names: us.data?.assets.length ?? 0 }, crypto: { ...crypto.status, names: crypto.data?.assets.length ?? 0 } } } };
  }
  const market = parts[1];
  if ((parts[0] === "market" || parts[0] === "flow") && (!market || !isMarket(market))) return error(404, "kr, us, crypto \uC911 \uD558\uB098\uB97C \uC4F0\uC138\uC694. \uC608: /api/flow/kr");
  if (parts[0] === "market" && market && isMarket(market)) {
    const snap = store2.snapshot(market);
    const etag = `"${snap.version}"`;
    if (!snap.data) return { status: 503, body: { status: snap.status, data: null }, etag };
    if (ifNoneMatch === etag) return { status: 304, body: null, etag };
    return { status: 200, body: { status: snap.status, data: snap.data }, etag };
  }
  if (parts[0] === "flow" && market && isMarket(market)) {
    const windowId = query.get("window") ?? WINDOWS[market][0].id;
    if (!WINDOWS[market].some((w) => w.id === windowId)) return error(400, `window\uB294 ${WINDOWS[market].map((w) => w.id).join(", ")} \uC911 \uD558\uB098\uC5EC\uC57C \uD569\uB2C8\uB2E4`);
    const universeParam = query.get("universe");
    if (universeParam && !UNIVERSES[market].some((u) => u.id === universeParam)) return error(400, `universe\uB294 ${UNIVERSES[market].map((u) => u.id).join(", ")} \uC911 \uD558\uB098\uC5EC\uC57C \uD569\uB2C8\uB2E4`);
    const universe = universeDef(market, universeParam).id;
    const result = store2.flow(market, windowId, universe);
    if (!result) {
      const snap = store2.snapshot(market);
      return error(503, snap.status.message ?? "\uC544\uC9C1 \uBD88\uB7EC\uC624\uB294 \uC911\uC785\uB2C8\uB2E4. \uC7A0\uC2DC \uB4A4 \uB2E4\uC2DC \uC2DC\uB3C4\uD558\uC138\uC694", { status: snap.status });
    }
    const { flow, snapshot } = result;
    const meta = { universe: universeDef(market, universe).label, marketOpen: snapshot.data?.marketOpen, sessionDate: snapshot.data?.sessionDate };
    const text = query.get("format") === "text";
    if (parts[2]) {
      const symbol = parts[2].trim().toUpperCase();
      if (!symbol) return error(400, "\uC885\uBAA9 \uC774\uB984\uC774\uB098 \uCF54\uB4DC\uB97C \uB123\uC5B4 \uC8FC\uC138\uC694");
      const padded = market === "kr" && /^[0-9A-Z]{1,5}$/.test(symbol) ? symbol.padStart(6, "0") : symbol;
      const everyone = store2.flow(market, windowId, "all")?.flow.assets ?? flow.assets;
      const exact = flow.assets.find((a) => a.symbol === padded || a.name.toUpperCase() === symbol) ?? everyone.find((a) => a.symbol === padded || a.name.toUpperCase() === symbol);
      const partial = symbol ? everyone.filter((a) => a.name.toUpperCase().includes(symbol) || a.symbol.startsWith(symbol)) : [];
      const found = exact ?? (partial.length === 1 ? partial[0] : void 0);
      const inBoard = found ? flow.assets.find((a) => a.symbol === found.symbol) : void 0;
      const asset = found && (inBoard ?? found);
      if (!asset) {
        const candidates = partial.slice(0, 5).map((a) => `${a.name}(${a.symbol})`);
        return error(404, candidates.length > 1 ? `'${parts[2].trim()}'\uC5D0 \uD574\uB2F9\uD558\uB294 \uC885\uBAA9\uC774 \uC5EC\uB7EC \uAC1C\uC785\uB2C8\uB2E4. \uC774\uB984 \uC804\uCCB4\uB098 \uCF54\uB4DC\uB85C \uCC3E\uC544 \uC8FC\uC138\uC694` : `'${parts[2].trim()}' \uC885\uBAA9\uC744 ${market} \uBCF4\uB4DC\uC5D0\uC11C \uCC3E\uC9C0 \uBABB\uD588\uC2B5\uB2C8\uB2E4`, candidates.length ? { candidates } : {});
      }
      return text ? { status: 200, body: assetText(asset, flow), text: true } : { status: 200, body: { ...meta, universe: inBoard ? meta.universe : universeDef(market, "all").label, window: windowId, asOf: new Date(flow.asOf).toISOString(), ...assetJson(asset, true, flow.market) } };
    }
    const filters = {};
    const side = query.get("side");
    if (side) {
      if (!["bullish", "bearish", "rangebound"].includes(side)) return error(400, "side\uB294 bullish, bearish, rangebound \uC911 \uD558\uB098\uC5EC\uC57C \uD569\uB2C8\uB2E4");
      filters.side = side;
    }
    const minChecks = query.get("minChecks");
    if (minChecks != null) {
      const n = Number(minChecks);
      if (!Number.isInteger(n) || n < 0 || n > 5) return error(400, "minChecks\uB294 0\uC5D0\uC11C 5 \uC0AC\uC774\uC758 \uC815\uC218\uC5EC\uC57C \uD569\uB2C8\uB2E4");
      filters.minChecks = n;
    }
    const buildUp = query.get("buildUp");
    if (buildUp) {
      const codes = buildUp.split(",").map((s) => s.trim().toUpperCase()).filter(Boolean);
      const bad = codes.filter((c) => !(c in BUILDUPS));
      if (bad.length) return error(400, `\uC54C \uC218 \uC5C6\uB294 buildUp ${bad.join(", ")}; ${Object.keys(BUILDUPS).join(", ")} \uC911\uC5D0\uC11C \uACE0\uB974\uC138\uC694`);
      filters.buildUp = codes;
    }
    if (query.get("sector")) filters.sector = query.get("sector");
    if (query.get("fresh") === "true") filters.fresh = true;
    const limit = query.get("limit");
    if (limit != null) {
      const n = Number(limit);
      if (!Number.isInteger(n) || n < 1) return error(400, "limit\uC740 1 \uC774\uC0C1\uC758 \uC815\uC218\uC5EC\uC57C \uD569\uB2C8\uB2E4");
      filters.limit = n;
    }
    if (text) return { status: 200, body: boardText(flow, meta, filters.limit ?? 10), text: true };
    return { status: 200, body: boardJson(flow, meta, filters) };
  }
  return error(404, `\uC5C6\uB294 \uC8FC\uC18C\uC785\uB2C8\uB2E4: ${path}. \uBAA9\uB85D\uC740 /api \uC5D0 \uC788\uC2B5\uB2C8\uB2E4.`);
}

// server/config.ts
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
var ROOT = resolve(import.meta.dirname, "..");
var DEFAULTS = {
  port: 5199,
  host: "127.0.0.1",
  kr: { enabled: true, refreshMinutes: 3, kospi: 200, kosdaq: 100, concurrency: 6 },
  us: { enabled: true, refreshMinutes: 3, popular: US_POPULAR, optionWalls: true, optionsTop: 100, optionsHours: 8, concurrency: 6 },
  crypto: { enabled: false, count: 80, refreshSeconds: 60, exchange: "auto" },
  demo: false,
  cacheDir: resolve(ROOT, ".cache"),
  usFile: null,
  krFile: null,
  cryptoFile: null
};
function loadConfig(env = process.env, file = resolve(ROOT, "flow.config.json")) {
  let fromFile = {};
  try {
    fromFile = JSON.parse(readFileSync(file, "utf8"));
  } catch (e) {
    if (e.code !== "ENOENT") throw new Error(`flow.config.json is not valid JSON: ${e.message}`);
  }
  const cfg2 = {
    ...DEFAULTS,
    ...fromFile,
    kr: { ...DEFAULTS.kr, ...fromFile.kr },
    us: { ...DEFAULTS.us, ...fromFile.us },
    crypto: { ...DEFAULTS.crypto, ...fromFile.crypto }
  };
  const num = (v) => v != null && v !== "" && Number.isFinite(Number(v)) ? Number(v) : void 0;
  cfg2.port = num(env.PORT) ?? cfg2.port;
  cfg2.host = env.HOST ?? cfg2.host;
  if (env.FLOW_DEMO === "1" || env.FLOW_DEMO === "true") cfg2.demo = true;
  if (env.FLOW_KR === "0") cfg2.kr.enabled = false;
  if (env.FLOW_KR === "1") cfg2.kr.enabled = true;
  if (env.FLOW_US === "0") cfg2.us.enabled = false;
  if (env.FLOW_US === "1") cfg2.us.enabled = true;
  if (env.FLOW_CRYPTO === "0") cfg2.crypto.enabled = false;
  if (env.FLOW_CRYPTO === "1") cfg2.crypto.enabled = true;
  cfg2.us.refreshMinutes = Math.max(1, num(env.FLOW_US_REFRESH_MINUTES) ?? cfg2.us.refreshMinutes);
  cfg2.kr.refreshMinutes = Math.max(1, num(env.FLOW_KR_REFRESH_MINUTES) ?? cfg2.kr.refreshMinutes);
  cfg2.kr.kospi = Math.min(400, Math.max(10, num(env.FLOW_KR_KOSPI) ?? cfg2.kr.kospi));
  cfg2.kr.kosdaq = Math.min(300, Math.max(10, num(env.FLOW_KR_KOSDAQ) ?? cfg2.kr.kosdaq));
  cfg2.crypto.count = Math.min(150, Math.max(5, num(env.FLOW_CRYPTO_COUNT) ?? cfg2.crypto.count));
  cfg2.usFile = env.FLOW_US_FILE ? resolve(env.FLOW_US_FILE) : cfg2.usFile;
  cfg2.krFile = env.FLOW_KR_FILE ? resolve(env.FLOW_KR_FILE) : cfg2.krFile;
  cfg2.cryptoFile = env.FLOW_CRYPTO_FILE ? resolve(env.FLOW_CRYPTO_FILE) : cfg2.cryptoFile;
  if (env.FLOW_CACHE_DIR) cfg2.cacheDir = resolve(env.FLOW_CACHE_DIR);
  return cfg2;
}

// server/parentwatch.ts
function watchParent(pid, onGone, { everyMs = 5e3, alive = (p) => {
  try {
    process.kill(p, 0);
    return true;
  } catch (e) {
    return e.code === "EPERM";
  }
}, setTimer = setInterval } = {}) {
  if (!Number.isInteger(pid) || pid <= 1) return null;
  const t = setTimer(() => {
    if (!alive(pid)) {
      clearInterval(t);
      onGone();
    }
  }, everyMs);
  t.unref?.();
  return t;
}

// server/store.ts
import { readFileSync as readFileSync2 } from "node:fs";
import { resolve as resolve2 } from "node:path";

// src/data/sp500.json
var sp500_default = { source: "https://raw.githubusercontent.com/datasets/s-and-p-500-companies/main/data/constituents.csv", updated: "2026-11-23", members: [
  ["MMM", "3M", "industrials"],
  ["AOS", "A. O. Smith", "industrials"],
  ["ABT", "Abbott Laboratories", "health"],
  ["ABBV", "AbbVie", "health"],
  ["ACN", "Accenture", "tech"],
  ["ADBE", "Adobe Inc.", "tech"],
  ["AMD", "Advanced Micro Devices", "tech"],
  ["AES", "AES Corporation", "utilities"],
  ["AFL", "Aflac", "financials"],
  ["A", "Agilent Technologies", "health"],
  ["APD", "Air Products", "materials"],
  ["ABNB", "Airbnb", "discretionary"],
  ["AKAM", "Akamai Technologies", "tech"],
  ["ALB", "Albemarle Corporation", "materials"],
  ["ARE", "Alexandria Real Estate Equities", "realestate"],
  ["ALGN", "Align Technology", "health"],
  ["ALLE", "Allegion", "industrials"],
  ["LNT", "Alliant Energy", "utilities"],
  ["ALL", "Allstate", "financials"],
  ["GOOGL", "Alphabet Inc. (Class A)", "comm"],
  ["GOOG", "Alphabet Inc. (Class C)", "comm"],
  ["MO", "Altria", "staples"],
  ["AMZN", "Amazon", "discretionary"],
  ["AMCR", "Amcor", "materials"],
  ["AEE", "Ameren", "utilities"],
  ["AEP", "American Electric Power", "utilities"],
  ["AXP", "American Express", "financials"],
  ["AIG", "American International Group", "financials"],
  ["AMT", "American Tower", "realestate"],
  ["AWK", "American Water Works", "utilities"],
  ["AMP", "Ameriprise Financial", "financials"],
  ["AME", "Ametek", "industrials"],
  ["AMGN", "Amgen", "health"],
  ["APH", "Amphenol", "tech"],
  ["ADI", "Analog Devices", "tech"],
  ["AON", "Aon plc", "financials"],
  ["APA", "APA Corporation", "energy"],
  ["APO", "Apollo Global Management", "financials"],
  ["AAPL", "Apple Inc.", "tech"],
  ["AMAT", "Applied Materials", "tech"],
  ["APP", "AppLovin", "comm"],
  ["APTV", "Aptiv", "discretionary"],
  ["ACGL", "Arch Capital Group", "financials"],
  ["ADM", "Archer Daniels Midland", "staples"],
  ["ARES", "Ares Management", "financials"],
  ["ANET", "Arista Networks", "tech"],
  ["AJG", "Arthur J. Gallagher & Co.", "financials"],
  ["AIZ", "Assurant", "financials"],
  ["T", "AT&T", "comm"],
  ["ATO", "Atmos Energy", "utilities"],
  ["ADSK", "Autodesk", "tech"],
  ["ADP", "Automatic Data Processing", "industrials"],
  ["AZO", "AutoZone", "discretionary"],
  ["AVY", "Avery Dennison", "materials"],
  ["AXON", "Axon Enterprise", "industrials"],
  ["BKR", "Baker Hughes", "energy"],
  ["BALL", "Ball Corporation", "materials"],
  ["BAC", "Bank of America", "financials"],
  ["BAX", "Baxter International", "health"],
  ["BDX", "Becton Dickinson", "health"],
  ["BRK.B", "Berkshire Hathaway", "financials"],
  ["BBY", "Best Buy", "discretionary"],
  ["TECH", "Bio-Techne", "health"],
  ["BIIB", "Biogen", "health"],
  ["BLK", "BlackRock", "financials"],
  ["BX", "Blackstone Inc.", "financials"],
  ["XYZ", "Block, Inc.", "financials"],
  ["BE", "Bloom Energy", "industrials"],
  ["BNY", "BNY Mellon", "financials"],
  ["BA", "Boeing", "industrials"],
  ["BKNG", "Booking Holdings", "discretionary"],
  ["BSX", "Boston Scientific", "health"],
  ["BMY", "Bristol Myers Squibb", "health"],
  ["AVGO", "Broadcom", "tech"],
  ["BR", "Broadridge Financial Solutions", "industrials"],
  ["BRO", "Brown & Brown", "financials"],
  ["BF.B", "Brown\u2013Forman", "staples"],
  ["BG", "Bunge Global", "staples"],
  ["BXP", "BXP, Inc.", "realestate"],
  ["CHRW", "C.H. Robinson", "industrials"],
  ["CDNS", "Cadence Design Systems", "tech"],
  ["CPT", "Camden Property Trust", "realestate"],
  ["COF", "Capital One", "financials"],
  ["CAH", "Cardinal Health", "health"],
  ["CCL", "Carnival Corporation", "discretionary"],
  ["CARR", "Carrier Global", "industrials"],
  ["CVNA", "Carvana", "discretionary"],
  ["CASY", "Casey's", "staples"],
  ["CAT", "Caterpillar Inc.", "industrials"],
  ["CBOE", "Cboe Global Markets", "financials"],
  ["CBRE", "CBRE Group", "realestate"],
  ["CDW", "CDW Corporation", "tech"],
  ["COR", "Cencora", "health"],
  ["CNC", "Centene Corporation", "health"],
  ["CNP", "CenterPoint Energy", "utilities"],
  ["CF", "CF Industries", "materials"],
  ["CRL", "Charles River Laboratories", "health"],
  ["SCHW", "Charles Schwab Corporation", "financials"],
  ["CHTR", "Charter Communications", "comm"],
  ["CVX", "Chevron Corporation", "energy"],
  ["CMG", "Chipotle Mexican Grill", "discretionary"],
  ["CB", "Chubb Limited", "financials"],
  ["CHD", "Church & Dwight", "staples"],
  ["CIEN", "Ciena", "tech"],
  ["CI", "Cigna", "health"],
  ["CINF", "Cincinnati Financial", "financials"],
  ["CTAS", "Cintas", "industrials"],
  ["CSCO", "Cisco", "tech"],
  ["C", "Citigroup", "financials"],
  ["CFG", "Citizens Financial Group", "financials"],
  ["CLX", "Clorox", "staples"],
  ["CME", "CME Group", "financials"],
  ["CMS", "CMS Energy", "utilities"],
  ["KO", "Coca-Cola Company (The)", "staples"],
  ["CTSH", "Cognizant", "tech"],
  ["COHR", "Coherent Corp.", "tech"],
  ["COIN", "Coinbase", "financials"],
  ["CL", "Colgate-Palmolive", "staples"],
  ["CMCSA", "Comcast", "comm"],
  ["FIX", "Comfort Systems USA", "industrials"],
  ["COP", "ConocoPhillips", "energy"],
  ["ED", "Consolidated Edison", "utilities"],
  ["STZ", "Constellation Brands", "staples"],
  ["CEG", "Constellation Energy", "utilities"],
  ["COO", "Cooper Companies (The)", "health"],
  ["CPRT", "Copart", "industrials"],
  ["GLW", "Corning Inc.", "tech"],
  ["CPAY", "Corpay", "financials"],
  ["CSGP", "CoStar Group", "realestate"],
  ["COST", "Costco", "staples"],
  ["CRH", "CRH plc", "materials"],
  ["CRWD", "CrowdStrike", "tech"],
  ["CCI", "Crown Castle", "realestate"],
  ["CSX", "CSX Corporation", "industrials"],
  ["CMI", "Cummins", "industrials"],
  ["CVS", "CVS Health", "health"],
  ["DHR", "Danaher Corporation", "health"],
  ["DRI", "Darden Restaurants", "discretionary"],
  ["DDOG", "Datadog", "tech"],
  ["DVA", "DaVita", "health"],
  ["DECK", "Deckers Brands", "discretionary"],
  ["DE", "Deere & Company", "industrials"],
  ["DELL", "Dell Technologies", "tech"],
  ["DAL", "Delta Air Lines", "industrials"],
  ["DVN", "Devon Energy", "energy"],
  ["DXCM", "Dexcom", "health"],
  ["FANG", "Diamondback Energy", "energy"],
  ["DLR", "Digital Realty", "realestate"],
  ["DG", "Dollar General", "staples"],
  ["DLTR", "Dollar Tree", "staples"],
  ["D", "Dominion Energy", "utilities"],
  ["DPZ", "Domino's", "discretionary"],
  ["DASH", "DoorDash", "discretionary"],
  ["DOV", "Dover Corporation", "industrials"],
  ["DOW", "Dow Inc.", "materials"],
  ["DHI", "D. R. Horton", "discretionary"],
  ["DTE", "DTE Energy", "utilities"],
  ["DUK", "Duke Energy", "utilities"],
  ["DD", "DuPont", "industrials"],
  ["ETN", "Eaton Corporation", "industrials"],
  ["EBAY", "eBay Inc.", "discretionary"],
  ["ECHO", "EchoStar", "comm"],
  ["ECL", "Ecolab", "materials"],
  ["EIX", "Edison International", "utilities"],
  ["EW", "Edwards Lifesciences", "health"],
  ["ELV", "Elevance Health", "health"],
  ["EME", "Emcor", "industrials"],
  ["EMR", "Emerson Electric", "industrials"],
  ["ETR", "Entergy", "utilities"],
  ["EOG", "EOG Resources", "energy"],
  ["EQT", "EQT Corporation", "energy"],
  ["EFX", "Equifax", "industrials"],
  ["EQIX", "Equinix", "realestate"],
  ["ERIE", "Erie Indemnity", "financials"],
  ["ESS", "Essex Property Trust", "realestate"],
  ["EL", "Est\xE9e Lauder Companies (The)", "staples"],
  ["EG", "Everest Group", "financials"],
  ["EVRG", "Evergy", "utilities"],
  ["P", "Everpure", "tech"],
  ["ES", "Eversource Energy", "utilities"],
  ["EXC", "Exelon", "utilities"],
  ["EXE", "Expand Energy", "energy"],
  ["EXPE", "Expedia Group", "discretionary"],
  ["EXPD", "Expeditors International", "industrials"],
  ["EXR", "Extra Space Storage", "realestate"],
  ["XOM", "ExxonMobil", "energy"],
  ["FFIV", "F5, Inc.", "tech"],
  ["FDS", "FactSet", "financials"],
  ["FICO", "Fair Isaac", "tech"],
  ["FAST", "Fastenal", "industrials"],
  ["FRT", "Federal Realty Investment Trust", "realestate"],
  ["FDX", "FedEx", "industrials"],
  ["FDXF", "FedEx Freight", "industrials"],
  ["FERG", "Ferguson Enterprises", "industrials"],
  ["FIS", "Fidelity National Information Services", "financials"],
  ["FITB", "Fifth Third Bancorp", "financials"],
  ["FSLR", "First Solar", "tech"],
  ["FE", "FirstEnergy", "utilities"],
  ["FISV", "Fiserv", "financials"],
  ["FLEX", "Flex Ltd.", "tech"],
  ["F", "Ford Motor Company", "discretionary"],
  ["FTNT", "Fortinet", "tech"],
  ["FTV", "Fortive", "industrials"],
  ["FOXA", "Fox Corporation (Class A)", "comm"],
  ["FOX", "Fox Corporation (Class B)", "comm"],
  ["BEN", "Franklin Resources", "financials"],
  ["FCX", "Freeport-McMoRan", "materials"],
  ["GRMN", "Garmin", "discretionary"],
  ["IT", "Gartner", "tech"],
  ["GE", "GE Aerospace", "industrials"],
  ["GEHC", "GE HealthCare", "health"],
  ["GEV", "GE Vernova", "industrials"],
  ["GEN", "Gen Digital", "tech"],
  ["GNRC", "Generac", "industrials"],
  ["GD", "General Dynamics", "industrials"],
  ["GIS", "General Mills", "staples"],
  ["GM", "General Motors", "discretionary"],
  ["GPC", "Genuine Parts Company", "discretionary"],
  ["GILD", "Gilead Sciences", "health"],
  ["GPN", "Global Payments", "financials"],
  ["GL", "Globe Life", "financials"],
  ["GDDY", "GoDaddy", "tech"],
  ["GS", "Goldman Sachs", "financials"],
  ["HAL", "Halliburton", "energy"],
  ["HIG", "Hartford (The)", "financials"],
  ["HAS", "Hasbro", "discretionary"],
  ["HCA", "HCA Healthcare", "health"],
  ["DOC", "Healthpeak Properties", "realestate"],
  ["HSIC", "Henry Schein", "health"],
  ["HSY", "Hershey Company (The)", "staples"],
  ["HPE", "Hewlett Packard Enterprise", "tech"],
  ["HLT", "Hilton Worldwide", "discretionary"],
  ["HD", "Home Depot (The)", "discretionary"],
  ["HONA", "Honeywell Aerospace", "industrials"],
  ["HON", "Honeywell Technologies", "industrials"],
  ["HRL", "Hormel Foods", "staples"],
  ["HST", "Host Hotels & Resorts", "realestate"],
  ["HWM", "Howmet Aerospace", "industrials"],
  ["HPQ", "HP Inc.", "tech"],
  ["HUBB", "Hubbell Incorporated", "industrials"],
  ["HUM", "Humana", "health"],
  ["HBAN", "Huntington Bancshares", "financials"],
  ["HII", "Huntington Ingalls Industries", "industrials"],
  ["IBM", "IBM", "tech"],
  ["IEX", "IDEX Corporation", "industrials"],
  ["IDXX", "Idexx Laboratories", "health"],
  ["ITW", "Illinois Tool Works", "industrials"],
  ["ILMN", "Illumina, Inc.", "health"],
  ["INCY", "Incyte", "health"],
  ["IR", "Ingersoll Rand", "industrials"],
  ["PODD", "Insulet Corporation", "health"],
  ["INTC", "Intel", "tech"],
  ["IBKR", "Interactive Brokers", "financials"],
  ["ICE", "Intercontinental Exchange", "financials"],
  ["IFF", "International Flavors & Fragrances", "materials"],
  ["IP", "International Paper", "materials"],
  ["INTU", "Intuit", "tech"],
  ["ISRG", "Intuitive Surgical", "health"],
  ["IVZ", "Invesco", "financials"],
  ["INVH", "Invitation Homes", "realestate"],
  ["IQV", "IQVIA", "health"],
  ["IRM", "Iron Mountain", "realestate"],
  ["JBHT", "J.B. Hunt", "industrials"],
  ["JBL", "Jabil", "tech"],
  ["JKHY", "Jack Henry & Associates", "financials"],
  ["J", "Jacobs Solutions", "industrials"],
  ["JNJ", "Johnson & Johnson", "health"],
  ["JCI", "Johnson Controls", "industrials"],
  ["JPM", "JPMorgan Chase", "financials"],
  ["KDP", "Keurig Dr Pepper", "staples"],
  ["KEY", "KeyCorp", "financials"],
  ["KEYS", "Keysight Technologies", "tech"],
  ["KMB", "Kimberly-Clark", "staples"],
  ["KIM", "Kimco Realty", "realestate"],
  ["KMI", "Kinder Morgan", "energy"],
  ["KKR", "KKR & Co.", "financials"],
  ["KLAC", "KLA Corporation", "tech"],
  ["KHC", "Kraft Heinz", "staples"],
  ["KR", "Kroger", "staples"],
  ["LHX", "L3Harris", "industrials"],
  ["LH", "Labcorp", "health"],
  ["LRCX", "Lam Research", "tech"],
  ["LVS", "Las Vegas Sands", "discretionary"],
  ["LDOS", "Leidos", "industrials"],
  ["LEN", "Lennar", "discretionary"],
  ["LII", "Lennox International", "industrials"],
  ["LLY", "Lilly (Eli)", "health"],
  ["LIN", "Linde plc", "materials"],
  ["LYV", "Live Nation Entertainment", "comm"],
  ["LMT", "Lockheed Martin", "industrials"],
  ["L", "Loews Corporation", "financials"],
  ["LOW", "Lowe's", "discretionary"],
  ["LULU", "Lululemon Athletica", "discretionary"],
  ["LITE", "Lumentum", "tech"],
  ["LYB", "LyondellBasell", "materials"],
  ["MTB", "M&T Bank", "financials"],
  ["MPC", "Marathon Petroleum", "energy"],
  ["MAR", "Marriott International", "discretionary"],
  ["MRSH", "Marsh McLennan", "financials"],
  ["MLM", "Martin Marietta Materials", "materials"],
  ["MRVL", "Marvell Technology", "tech"],
  ["MAS", "Masco", "industrials"],
  ["MA", "Mastercard", "financials"],
  ["MKC", "McCormick & Company", "staples"],
  ["MCD", "McDonald's", "discretionary"],
  ["MCK", "McKesson", "health"],
  ["MDT", "Medtronic", "health"],
  ["MRK", "Merck & Co.", "health"],
  ["META", "Meta Platforms", "comm"],
  ["MET", "MetLife", "financials"],
  ["MTD", "Mettler Toledo", "health"],
  ["MGM", "MGM Resorts", "discretionary"],
  ["MCHP", "Microchip Technology", "tech"],
  ["MU", "Micron Technology", "tech"],
  ["MSFT", "Microsoft", "tech"],
  ["MAA", "Mid-America Apartment Communities", "realestate"],
  ["MRNA", "Moderna", "health"],
  ["MDLZ", "Mondelez International", "staples"],
  ["MPWR", "Monolithic Power Systems", "tech"],
  ["MNST", "Monster Beverage", "staples"],
  ["MCO", "Moody's Corporation", "financials"],
  ["MS", "Morgan Stanley", "financials"],
  ["MOS", "Mosaic Company (The)", "materials"],
  ["MSI", "Motorola Solutions", "tech"],
  ["MSCI", "MSCI", "financials"],
  ["NDAQ", "Nasdaq, Inc.", "financials"],
  ["NTAP", "NetApp", "tech"],
  ["NFLX", "Netflix", "comm"],
  ["NEM", "Newmont", "materials"],
  ["NWSA", "News Corp (Class A)", "comm"],
  ["NWS", "News Corp (Class B)", "comm"],
  ["NEE", "NextEra Energy", "utilities"],
  ["NKE", "Nike, Inc.", "discretionary"],
  ["NI", "NiSource", "utilities"],
  ["NDSN", "Nordson Corporation", "industrials"],
  ["NSC", "Norfolk Southern", "industrials"],
  ["NTRS", "Northern Trust", "financials"],
  ["NOC", "Northrop Grumman", "industrials"],
  ["NCLH", "Norwegian Cruise Line Holdings", "discretionary"],
  ["NRG", "NRG Energy", "utilities"],
  ["NUE", "Nucor", "materials"],
  ["NVDA", "Nvidia", "tech"],
  ["NVR", "NVR, Inc.", "discretionary"],
  ["NXPI", "NXP Semiconductors", "tech"],
  ["ORLY", "O'Reilly Automotive", "discretionary"],
  ["OXY", "Occidental Petroleum", "energy"],
  ["OKTA", "Okta, Inc.", "tech"],
  ["ODFL", "Old Dominion", "industrials"],
  ["OMC", "Omnicom Group", "comm"],
  ["ON", "ON Semiconductor", "tech"],
  ["OKE", "Oneok", "energy"],
  ["ORCL", "Oracle Corporation", "tech"],
  ["OTIS", "Otis Worldwide", "industrials"],
  ["PCAR", "Paccar", "industrials"],
  ["PKG", "Packaging Corporation of America", "materials"],
  ["PLTR", "Palantir Technologies", "tech"],
  ["PANW", "Palo Alto Networks", "tech"],
  ["PH", "Parker Hannifin", "industrials"],
  ["PAYX", "Paychex", "industrials"],
  ["PYPL", "PayPal", "financials"],
  ["PNR", "Pentair", "industrials"],
  ["PEP", "PepsiCo", "staples"],
  ["PFE", "Pfizer", "health"],
  ["PCG", "PG&E Corporation", "utilities"],
  ["PM", "Philip Morris International", "staples"],
  ["PSX", "Phillips 66", "energy"],
  ["PNW", "Pinnacle West Capital", "utilities"],
  ["PNC", "PNC Financial Services", "financials"],
  ["PPG", "PPG Industries", "materials"],
  ["PPL", "PPL Corporation", "utilities"],
  ["PFG", "Principal Financial Group", "financials"],
  ["PG", "Procter & Gamble", "staples"],
  ["PGR", "Progressive Corporation", "financials"],
  ["PLD", "Prologis", "realestate"],
  ["PRU", "Prudential Financial", "financials"],
  ["PTC", "PTC Inc.", "tech"],
  ["PEG", "Public Service Enterprise Group", "utilities"],
  ["PSA", "Public Storage", "realestate"],
  ["PHM", "PulteGroup", "discretionary"],
  ["Q", "Qnity Electronics", "tech"],
  ["QCOM", "Qualcomm", "tech"],
  ["PWR", "Quanta Services", "industrials"],
  ["DGX", "Quest Diagnostics", "health"],
  ["RL", "Ralph Lauren Corporation", "discretionary"],
  ["RJF", "Raymond James Financial", "financials"],
  ["RDDT", "Reddit", "comm"],
  ["O", "Realty Income", "realestate"],
  ["REG", "Regency Centers", "realestate"],
  ["REGN", "Regeneron Pharmaceuticals", "health"],
  ["RF", "Regions Financial Corporation", "financials"],
  ["RSG", "Republic Services", "industrials"],
  ["RMD", "ResMed", "health"],
  ["RVTY", "Revvity", "health"],
  ["HOOD", "Robinhood Markets", "financials"],
  ["ROK", "Rockwell Automation", "industrials"],
  ["ROL", "Rollins, Inc.", "industrials"],
  ["ROP", "Roper Technologies", "tech"],
  ["ROST", "Ross Stores", "discretionary"],
  ["RCL", "Royal Caribbean Group", "discretionary"],
  ["RTX", "RTX Corporation", "industrials"],
  ["SPGI", "S&P Global", "financials"],
  ["CRM", "Salesforce", "tech"],
  ["SNDK", "Sandisk", "tech"],
  ["SBAC", "SBA Communications", "realestate"],
  ["SLB", "Schlumberger", "energy"],
  ["STX", "Seagate Technology", "tech"],
  ["SRE", "Sempra", "utilities"],
  ["NOW", "ServiceNow", "tech"],
  ["SHW", "Sherwin-Williams", "materials"],
  ["SPG", "Simon Property Group", "realestate"],
  ["SKYD", "Skydance", "comm"],
  ["SWKS", "Skyworks Solutions", "tech"],
  ["SJM", "J.M. Smucker Company (The)", "staples"],
  ["SW", "Smurfit Westrock", "materials"],
  ["SNA", "Snap-on", "industrials"],
  ["SOLV", "Solventum", "health"],
  ["SO", "Southern Company", "utilities"],
  ["LUV", "Southwest Airlines", "industrials"],
  ["SWK", "Stanley Black & Decker", "industrials"],
  ["SBUX", "Starbucks", "discretionary"],
  ["STT", "State Street Corporation", "financials"],
  ["STLD", "Steel Dynamics", "materials"],
  ["STE", "Steris", "health"],
  ["SYK", "Stryker Corporation", "health"],
  ["SMCI", "Supermicro", "tech"],
  ["SYF", "Synchrony Financial", "financials"],
  ["SNPS", "Synopsys", "tech"],
  ["SYY", "Sysco", "staples"],
  ["TMUS", "T-Mobile US", "comm"],
  ["TROW", "T. Rowe Price", "financials"],
  ["TTWO", "Take-Two Interactive", "comm"],
  ["TPR", "Tapestry, Inc.", "discretionary"],
  ["TRGP", "Targa Resources", "energy"],
  ["TGT", "Target Corporation", "staples"],
  ["TEL", "TE Connectivity", "tech"],
  ["TDY", "Teledyne Technologies", "tech"],
  ["TER", "Teradyne", "tech"],
  ["TSLA", "Tesla, Inc.", "discretionary"],
  ["TXN", "Texas Instruments", "tech"],
  ["TPL", "Texas Pacific Land Corporation", "energy"],
  ["TXT", "Textron", "industrials"],
  ["TMO", "Thermo Fisher Scientific", "health"],
  ["TJX", "TJX Companies", "discretionary"],
  ["TKO", "TKO Group Holdings", "comm"],
  ["TSCO", "Tractor Supply", "discretionary"],
  ["TT", "Trane Technologies", "industrials"],
  ["TDG", "TransDigm Group", "industrials"],
  ["TRV", "Travelers Companies (The)", "financials"],
  ["TRMB", "Trimble Inc.", "tech"],
  ["TFC", "Truist Financial", "financials"],
  ["TWLO", "Twilio", "tech"],
  ["TYL", "Tyler Technologies", "tech"],
  ["TSN", "Tyson Foods", "staples"],
  ["USB", "U.S. Bancorp", "financials"],
  ["UBER", "Uber", "industrials"],
  ["UDR", "UDR, Inc.", "realestate"],
  ["ULTA", "Ulta Beauty", "discretionary"],
  ["UNP", "Union Pacific Corporation", "industrials"],
  ["UAL", "United Airlines Holdings", "industrials"],
  ["UPS", "United Parcel Service", "industrials"],
  ["URI", "United Rentals", "industrials"],
  ["UNH", "UnitedHealth Group", "health"],
  ["UHS", "Universal Health Services", "health"],
  ["VLO", "Valero Energy", "energy"],
  ["VEEV", "Veeva Systems", "health"],
  ["VTR", "Ventas", "realestate"],
  ["VLTO", "Veralto", "industrials"],
  ["VRSN", "Verisign", "tech"],
  ["VRSK", "Verisk Analytics", "industrials"],
  ["VZ", "Verizon", "comm"],
  ["VRTX", "Vertex Pharmaceuticals", "health"],
  ["VRT", "Vertiv", "industrials"],
  ["VTRS", "Viatris", "health"],
  ["VICI", "Vici Properties", "realestate"],
  ["V", "Visa Inc.", "financials"],
  ["VST", "Vistra Corp.", "utilities"],
  ["VMRK", "Vivmark Residential", "realestate"],
  ["VMC", "Vulcan Materials Company", "materials"],
  ["VYLR", "Vylor", "staples"],
  ["WRB", "W. R. Berkley Corporation", "financials"],
  ["GWW", "W. W. Grainger", "industrials"],
  ["WAB", "Wabtec", "industrials"],
  ["WMT", "Walmart", "staples"],
  ["DIS", "Walt Disney Company (The)", "comm"],
  ["WM", "Waste Management", "industrials"],
  ["WAT", "Waters Corporation", "health"],
  ["WEC", "WEC Energy Group", "utilities"],
  ["WFC", "Wells Fargo", "financials"],
  ["WELL", "Welltower", "realestate"],
  ["WST", "West Pharmaceutical Services", "health"],
  ["WDC", "Western Digital", "tech"],
  ["WY", "Weyerhaeuser", "realestate"],
  ["WSM", "Williams-Sonoma, Inc.", "discretionary"],
  ["WMB", "Williams Companies", "energy"],
  ["WTW", "Willis Towers Watson", "financials"],
  ["WDAY", "Workday, Inc.", "tech"],
  ["WYNN", "Wynn Resorts", "discretionary"],
  ["XEL", "Xcel Energy", "utilities"],
  ["XYL", "Xylem Inc.", "industrials"],
  ["YUM", "Yum! Brands", "discretionary"],
  ["ZBRA", "Zebra Technologies", "tech"],
  ["ZBH", "Zimmer Biomet", "health"],
  ["ZTS", "Zoetis", "health"]
] };

// src/data/time.ts
var MIN2 = 6e4;
var BAR2 = 5 * MIN2;
var formatters = /* @__PURE__ */ new Map();
var offsets = /* @__PURE__ */ new Map();
var HOUR = 60 * MIN2;
function zoneOffsetMinutes(at, timeZone) {
  const hour = Math.floor(at / HOUR);
  const key = `${timeZone}|${hour}`;
  const known = offsets.get(key);
  if (known != null) return known;
  let fmt = formatters.get(timeZone);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat("en-US", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit"
    });
    formatters.set(timeZone, fmt);
  }
  const probe = hour * HOUR;
  const parts = fmt.formatToParts(new Date(probe));
  const get = (type) => Number(parts.find((p) => p.type === type)?.value);
  const asUtc = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"), get("second"));
  const offset = Math.round((asUtc - probe) / MIN2);
  if (offsets.size > 5e4) offsets.clear();
  offsets.set(key, offset);
  return offset;
}
function nyTime(date, hour, minute) {
  const guess = Date.parse(`${date}T${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}:00Z`);
  const offset = zoneOffsetMinutes(guess, "America/New_York");
  return guess - offset * MIN2;
}
function nyDate(at) {
  const offset = zoneOffsetMinutes(at, "America/New_York");
  const d = new Date(at + offset * MIN2);
  return { date: d.toISOString().slice(0, 10), weekday: d.getUTCDay() };
}
function lastUsSession(at) {
  for (let back = 0; back < 10; back++) {
    const { date, weekday } = nyDate(at - back * 1440 * MIN2);
    if (weekday === 0 || weekday === 6) continue;
    const open = nyTime(date, 9, 30);
    if (open > at) continue;
    return { date, open, close: nyTime(date, 16, 0) };
  }
  throw new Error("no session found");
}
function nextUsOpenCheck(at) {
  const today = nyDate(at).date;
  for (let d = 0; d <= 7; d++) {
    const date = new Date(Date.parse(`${today}T12:00:00Z`) + d * 864e5).toISOString().slice(0, 10);
    const weekday = (/* @__PURE__ */ new Date(`${date}T12:00:00Z`)).getUTCDay();
    if (weekday === 0 || weekday === 6) continue;
    const t = nyTime(date, 9, 36);
    if (t > at) return t;
  }
  return at + 24 * 60 * MIN2;
}
var usSessionOf = (date) => ({ open: nyTime(date, 9, 30), close: nyTime(date, 16, 0) });
var KST = 9 * 60 * MIN2;
function krTime(date, hour, minute) {
  return Date.parse(`${date}T${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}:00+09:00`);
}
function krDate(at) {
  const d = new Date(at + KST);
  return { date: d.toISOString().slice(0, 10), weekday: d.getUTCDay() };
}
var krSessionOf = (date) => ({ open: krTime(date, 9, 0), close: krTime(date, 15, 30) });
function nextKrOpenCheck(at) {
  const today = krDate(at).date;
  for (let d = 0; d <= 7; d++) {
    const date = new Date(Date.parse(`${today}T12:00:00Z`) + d * 864e5).toISOString().slice(0, 10);
    const weekday = (/* @__PURE__ */ new Date(`${date}T12:00:00Z`)).getUTCDay();
    if (weekday === 0 || weekday === 6) continue;
    const t = krTime(date, 9, 6);
    if (t > at) return t;
  }
  return at + 24 * 60 * MIN2;
}
var floorTo = (t, step) => Math.floor(t / step) * step;

// src/data/demo.ts
function rng(seed) {
  let s = seed >>> 0 || 1;
  return () => {
    s = s + 1831565813 >>> 0;
    let t = s;
    t = Math.imul(t ^ t >>> 15, t | 1);
    t ^= t + Math.imul(t ^ t >>> 7, t | 61);
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}
var hash = (text) => {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return h >>> 0;
};
var gauss = (r) => Math.sqrt(-2 * Math.log(r() || 1e-9)) * Math.cos(2 * Math.PI * r());
var CRYPTO_PRICES = {
  BTC: 104e3,
  ETH: 3600,
  SOL: 178,
  XRP: 2.4,
  BNB: 980,
  DOGE: 0.19,
  ADA: 0.62,
  TRX: 0.29,
  AVAX: 21,
  SUI: 2.6,
  TON: 2.4,
  DOT: 3.4,
  NEAR: 2.5,
  APT: 4.1,
  LINK: 16.5,
  LTC: 98,
  BCH: 520,
  HYPE: 41,
  ENA: 0.42,
  AAVE: 230,
  UNI: 7.8,
  ARB: 0.36,
  OP: 0.52,
  PEPE: 78e-7,
  SHIB: 112e-7,
  BONK: 145e-7,
  WIF: 0.58,
  TRUMP: 7.9,
  FARTCOIN: 0.38,
  PENGU: 0.019,
  WLD: 0.82,
  FET: 0.36,
  RENDER: 2.6,
  TAO: 410,
  VIRTUAL: 1.1,
  ONDO: 0.68,
  TIA: 1.15,
  SEI: 0.21,
  INJ: 9.2,
  LDO: 0.92,
  CRV: 0.56,
  PENDLE: 3.1,
  JUP: 0.39,
  XLM: 0.29,
  HBAR: 0.18,
  ETC: 15.8,
  ICP: 4.3,
  ALGO: 0.18,
  ATOM: 3.4,
  FIL: 1.9,
  ZEC: 520,
  XMR: 360,
  POL: 0.19,
  STX: 0.48,
  ASTER: 1.05,
  WLFI: 0.14,
  PUMP: 42e-4,
  XPL: 0.31,
  ORDI: 5.2,
  FLOKI: 68e-6
};
var SECTOR_BETA = { majors: 0.8, l1: 1.2, l2: 1.3, defi: 1.25, meme: 1.8, ai: 1.5, rwa: 1.1, exchange: 0.9, payments: 1, other: 1.2 };
function dayMood(seedKey) {
  const r = rng(hash(seedKey));
  return { market: gauss(r) * 0.9, sectors: /* @__PURE__ */ new Map(), r };
}
function walk({ start, bars, price, vol, drift, r, baseVolume, volumeShape }) {
  const out = [];
  let p = price;
  for (let i = 0; i < bars; i++) {
    const ret = drift(i) + gauss(r) * vol;
    const o = p;
    const c = Math.max(o * (1 + ret), o * 0.5);
    const wick = Math.abs(gauss(r)) * vol * 0.6;
    const h = Math.max(o, c) * (1 + wick);
    const l = Math.min(o, c) * (1 - Math.abs(gauss(r)) * vol * 0.6);
    const shape = volumeShape ? volumeShape(i) : 1;
    const v = baseVolume * shape * (0.6 + r() * 0.8) * (1 + Math.abs(ret) / vol * 0.25);
    const buyShare = Math.min(0.85, Math.max(0.15, 0.5 + ret / vol * 0.07 + gauss(r) * 0.03));
    out.push({ t: start + i * BAR2, o, h, l, c, v, tb: v * buyShare });
    p = c;
  }
  return out;
}
function demoCrypto(now = Date.now(), count = 60) {
  const asOf = floorTo(now, MIN2);
  const end = floorTo(asOf, BAR2);
  const bars = 48 * 12 + 1;
  const start = end - (bars - 1) * BAR2;
  const daySeed = new Date(start).toISOString().slice(0, 10);
  const mood = dayMood(`crypto:${daySeed}`);
  const sectorMood = (id) => {
    if (!mood.sectors.has(id)) mood.sectors.set(id, gauss(rng(hash(`${daySeed}:${id}`))) * 0.9);
    return mood.sectors.get(id);
  };
  const mr = rng(hash(`common:${daySeed}`));
  const common = Array.from({ length: bars }, () => gauss(mr) * 6e-4 + mood.market * 1e-4);
  const symbols = Object.keys(CRYPTO_PRICES).slice(0, count);
  const assets = symbols.map((sym) => {
    const [name, sector] = CRYPTO_ASSETS[sym] ?? [sym, "other"];
    const r = rng(hash(`${sym}:${daySeed}`));
    const beta = SECTOR_BETA[sector] ?? 1.2;
    const own = gauss(r) * 1.2 + sectorMood(sector) * 0.8;
    const turn = Math.floor(r() * bars);
    const turnSize = gauss(r) * 0.8;
    const vol = 11e-4 * beta * (sym === "BTC" ? 0.7 : 1);
    const candles = walk({
      start,
      bars,
      price: CRYPTO_PRICES[sym],
      vol,
      r,
      baseVolume: 1e6 / CRYPTO_PRICES[sym] * (sym === "BTC" ? 40 : sym === "ETH" ? 25 : 3 + r() * 4),
      drift: (i) => common[i] * beta + (own + (i > turn ? turnSize : 0)) * vol * 0.04
    });
    const oi = [];
    let units = (CRYPTO_PRICES[sym] > 0 ? 3e8 / CRYPTO_PRICES[sym] : 1e6) * (sym === "BTC" ? 60 : sym === "ETH" ? 30 : 0.4 + r() * 2);
    const fresh = r() < 0.65 ? 1 : -1;
    for (let i = 0; i < candles.length; i++) {
      const c = candles[i];
      const move = (c.c - c.o) / c.o / vol;
      units *= 1 + (Math.abs(move) * 9e-4 * fresh + gauss(r) * 7e-4);
      oi.push({ t: c.t + BAR2, oi: units });
    }
    const last = candles[candles.length - 1].c;
    return {
      symbol: sym,
      name,
      sector,
      candles,
      oi,
      oiUsd: units * last,
      funding: Math.round((1e-4 + own * 4e-5 + gauss(r) * 3e-5) * 1e6) / 1e6,
      options: sym === "BTC" || sym === "ETH" ? demoStrikes(last, r, sym === "BTC" ? 2e3 : 100) : null
    };
  });
  return { market: "crypto", source: "\uC2DC\uC5F0 \uC2DC\uC7A5", live: true, note: "\uAC00\uC0C1 \uAC00\uACA9", asOf, benchmark: "BTC", assets };
}
function demoStrikes(spot, r, step) {
  const strikes = [];
  const atm = Math.round(spot / step) * step;
  for (let k = -12; k <= 12; k++) {
    const strike = atm + k * step;
    const round2 = strike % (step * 5) === 0 ? 2.4 : 1;
    const call = k >= 0 ? Math.exp(-Math.abs(k - 3) / 4) * round2 * (2e3 + r() * 2e3) : r() * 300;
    const put = k <= 0 ? Math.exp(-Math.abs(k + 3) / 4) * round2 * (2e3 + r() * 2e3) : r() * 300;
    strikes.push([strike, Math.round(call), Math.round(put)]);
  }
  return { callVol: Math.round(1e4 + r() * 2e4), putVol: Math.round(1e4 + r() * 2e4), strikes };
}
var US_PRICES = {
  SPY: 672,
  QQQ: 610,
  IWM: 245,
  NVDA: 188,
  TSLA: 445,
  AAPL: 268,
  MU: 225,
  AMD: 245,
  INTC: 38,
  META: 625,
  AMZN: 245,
  MSTR: 265,
  GOOGL: 280,
  PLTR: 182,
  ORCL: 245,
  CRWV: 105,
  HOOD: 135,
  AVGO: 345,
  MSFT: 505,
  SOFI: 28,
  IREN: 62,
  MARA: 18,
  WULF: 14,
  COIN: 315,
  IBIT: 58,
  SMH: 360,
  TSM: 300,
  ARM: 165,
  QCOM: 172,
  SMCI: 46,
  ASML: 1040,
  NFLX: 1110,
  UBER: 96,
  CRM: 245,
  ADBE: 335,
  NOW: 880,
  SNOW: 255,
  SHOP: 160,
  APP: 640,
  RDDT: 205,
  JPM: 305,
  BAC: 52,
  GS: 790,
  WFC: 86,
  V: 340,
  MA: 560,
  PYPL: 66,
  XOM: 116,
  CVX: 156,
  OXY: 42,
  LLY: 860,
  UNH: 335,
  JNJ: 188,
  PFE: 25,
  HIMS: 48,
  COST: 920,
  WMT: 102,
  HD: 380,
  NKE: 64,
  MCD: 300,
  RIVN: 13,
  F: 13,
  BA: 205,
  CAT: 560,
  GE: 300,
  LMT: 470,
  DIS: 112,
  T: 26,
  TLT: 90,
  GLD: 365
};
var US_BETA = {
  tech: 1.35,
  comm: 1.15,
  discretionary: 1.2,
  staples: 0.6,
  financials: 1,
  health: 0.75,
  industrials: 0.95,
  energy: 1.05,
  materials: 0.95,
  utilities: 0.55,
  realestate: 0.85,
  etf: 1,
  popular: 2.1
};
function demoUsNames() {
  const all = [
    ...US_ETFS.map(([symbol, name]) => ({ symbol, name, sector: "etf", group: "etf" })),
    ...sp500_default.members.map(([symbol, name, sector]) => ({ symbol, name, sector, group: "sp500" })),
    ...US_POPULAR.map(([symbol, name]) => ({ symbol, name, sector: "popular", group: "popular" }))
  ];
  const seen = /* @__PURE__ */ new Set();
  return all.filter((n) => !seen.has(n.symbol) && !!seen.add(n.symbol));
}
var uShape = (slot, slots = 78) => {
  const x = slot / (slots - 1);
  return 0.55 + 1.6 * (x - 0.5) ** 2 * 4 * 0.5 + (slot < 3 ? 1.2 : 0) + (slot > slots - 4 ? 0.9 : 0);
};
function demoUs(now = Date.now()) {
  const session = lastUsSession(now);
  const asOf = Math.min(floorTo(now, MIN2), session.close);
  const slots = 78;
  const done = Math.max(1, Math.min(slots, Math.floor((asOf - session.open) / BAR2)));
  const mood = dayMood(`us:${session.date}`);
  const sectorMood = (id) => {
    if (!mood.sectors.has(id)) mood.sectors.set(id, gauss(rng(hash(`${session.date}:${id}`))) * 0.8);
    return mood.sectors.get(id);
  };
  const mr = rng(hash(`uscommon:${session.date}`));
  const common = Array.from({ length: slots }, () => gauss(mr) * 11e-4 + mood.market * 18e-5);
  const prevDates = [];
  for (let back = 1, t = session.open; prevDates.length < 4 && back < 12; back++) {
    const { date, weekday } = nyDate(t - back * 1440 * MIN2);
    if (weekday === 0 || weekday === 6) continue;
    prevDates.push(nyTime(date, 9, 30));
  }
  const assets = demoUsNames().map(({ symbol, name, sector, group }) => {
    const r = rng(hash(`${symbol}:${session.date}`));
    const ref = US_PRICES[symbol] ?? Math.round(15 + rng(hash(symbol))() ** 2 * 600);
    const beta = symbol === "SPY" || symbol === "QQQ" || symbol === "DIA" ? 1 : symbol === "IWM" ? 1.2 : US_BETA[sector] ?? 1;
    const vol = sector === "etf" ? 6e-4 : 11e-4 * beta * (0.8 + r() * 0.5);
    const big = US_PRICES[symbol] ? 4 : 1;
    const baseVolume = (symbol === "SPY" ? 8e5 : symbol === "QQQ" ? 5e5 : big * 6e6 / ref) * (0.5 + r());
    const own = sector === "etf" ? 0 : gauss(r) * 1.1 + sectorMood(sector) * 0.9;
    const gap = (mood.market * 0.4 + own * 0.5) * vol * 3;
    const prior = [];
    let p = ref * (1 - gap * 2);
    for (const open of [...prevDates].reverse()) {
      const day = walk({ start: open, bars: slots, price: p, vol, r, baseVolume, volumeShape: uShape, drift: () => gauss(r) * vol * 0.05 });
      prior.push(...day);
      p = day[day.length - 1].c;
    }
    const prevClose = p;
    const heavy = r() < 0.55 ? 1.5 : 0.75;
    const today = walk({
      start: session.open,
      bars: done,
      price: prevClose * (1 + gap),
      vol,
      r,
      baseVolume: baseVolume * heavy,
      volumeShape: uShape,
      drift: (i) => (sector === "etf" ? common[i] * beta * 0.9 : common[i] * beta) + own * vol * 0.1
    });
    const avgSlotVol = Array.from({ length: slots }, (_, slot) => {
      let s = 0;
      let n = 0;
      for (let d = 0; d < prevDates.length; d++) {
        const c = prior[d * slots + slot];
        if (c) {
          s += c.v;
          n++;
        }
      }
      return n ? s / n : 0;
    });
    const spot = today[today.length - 1].c;
    const step = spot > 500 ? 10 : spot > 200 ? 5 : spot > 50 ? 2.5 : spot > 20 ? 1 : 0.5;
    const opts = demoStrikes(spot, r, step);
    const lean = own * 0.25;
    opts.callVol = Math.round(opts.callVol * Math.exp(lean));
    opts.putVol = Math.round(opts.putVol * Math.exp(-lean));
    const prevSession = prior.slice(-slots);
    return { symbol, name, sector, group, candles: [...prevSession, ...today].map(({ tb: _tb, ...c }) => c), prevClose, avgSlotVol, options: opts };
  });
  const marketOpen = now >= session.open && now < session.close;
  return {
    market: "us",
    source: "\uC2DC\uC5F0 \uC7A5",
    live: marketOpen,
    marketOpen,
    note: "\uAC00\uC0C1 \uAC00\uACA9",
    asOf,
    session: { open: session.open, close: session.close },
    sessionDate: session.date,
    benchmark: "SPY",
    assets
  };
}

// src/data/crypto.ts
var LOOKBACK_BARS = 48 * 12;
var OI_BARS = 24 * 12 + 2;
var sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function getJson(url, init, timeoutMs = 12e3) {
  for (let attempt = 0; ; attempt++) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const res = await fetch(url, { ...init, signal: ctrl.signal });
      if (res.status === 429 && attempt < 2) {
        await sleep(1e3 * (attempt + 1));
        continue;
      }
      if (!res.ok) throw new Error(`${res.status} ${res.statusText} from ${new URL(url).host}`);
      return await res.json();
    } finally {
      clearTimeout(timer);
    }
  }
}
async function pool(items, limit, task) {
  const out = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await task(items[i]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}
function parseSymbol(venue) {
  if (!venue.endsWith("USDT")) return null;
  let base = venue.slice(0, -4);
  let mult = 1;
  const m = /^(1000000|10000|1000|1M)(.+)$/.exec(base);
  if (m && (THOUSAND_X.has(m[2]) || m[1] !== "1000")) {
    mult = m[1] === "1M" ? 1e6 : Number(m[1]);
    base = m[2];
  }
  if (!/^[A-Z0-9]+$/.test(base) || CRYPTO_EXCLUDE.has(base)) return null;
  return { base, mult };
}
var scaleCandle = (c, mult) => mult === 1 ? c : { ...c, o: c.o / mult, h: c.h / mult, l: c.l / mult, c: c.c / mult, v: c.v * mult, tb: c.tb == null ? void 0 : c.tb * mult };
function mergeBars(old, fresh, keep) {
  if (!fresh.length) return old;
  const first = fresh[0].t;
  const merged = [...old.filter((x) => x.t < first), ...fresh];
  return merged.slice(-keep);
}
var BINANCE = "https://fapi.binance.com";
var binanceKline = (k) => ({
  t: k[0],
  o: +k[1],
  h: +k[2],
  l: +k[3],
  c: +k[4],
  v: +k[5],
  tb: +k[9]
});
var binanceFeed = {
  async load(count) {
    const [tickers, premium] = await Promise.all([
      getJson(`${BINANCE}/fapi/v1/ticker/24hr`),
      getJson(`${BINANCE}/fapi/v1/premiumIndex`).catch(() => [])
    ]);
    const funding = new Map(premium.map((p) => [p.symbol, +p.lastFundingRate]));
    const picked = pickUniverse(tickers.map((t) => ({ venue: t.symbol, turnover: +t.quoteVolume })), count);
    const now = Date.now();
    const assets = await pool(picked, 8, async ({ venue, base, mult }) => {
      try {
        const [klines, oiHist] = await Promise.all([
          getJson(`${BINANCE}/fapi/v1/klines?symbol=${venue}&interval=5m&limit=${LOOKBACK_BARS}`),
          getJson(`${BINANCE}/futures/data/openInterestHist?symbol=${venue}&period=5m&limit=${OI_BARS}`).catch(() => [])
        ]);
        return toAsset(venue, base, mult, klines.map(binanceKline), oiHist.map((o) => ({ t: o.timestamp, oi: +o.sumOpenInterest * mult })), oiHist.at(-1) ? +oiHist.at(-1).sumOpenInterestValue : null, funding.get(venue) ?? null);
      } catch {
        return null;
      }
    });
    const ok = assets.filter((a) => a != null);
    if (ok.length < Math.min(10, picked.length)) throw new Error("Binance answered for too few perps");
    await attachDeribit(ok);
    return { market: "crypto", source: "Binance perps", live: true, asOf: now, benchmark: "BTC", assets: ok };
  },
  async refresh(data) {
    const now = Date.now();
    const premium = await getJson(`${BINANCE}/fapi/v1/premiumIndex`).catch(() => []);
    const funding = new Map(premium.map((p) => [p.symbol, +p.lastFundingRate]));
    const assets = await pool(data.assets, 8, async (a) => {
      const venue = a.venueSymbol ?? `${a.symbol}USDT`;
      const mult = parseSymbol(venue)?.mult ?? 1;
      try {
        const [klines, oiHist] = await Promise.all([
          getJson(`${BINANCE}/fapi/v1/klines?symbol=${venue}&interval=5m&limit=3`),
          getJson(`${BINANCE}/futures/data/openInterestHist?symbol=${venue}&period=5m&limit=3`).catch(() => [])
        ]);
        return {
          ...a,
          candles: mergeBars(a.candles, klines.map(binanceKline).map((c) => scaleCandle(c, mult)), LOOKBACK_BARS),
          oi: mergeBars(a.oi ?? [], oiHist.map((o) => ({ t: o.timestamp, oi: +o.sumOpenInterest * mult })), OI_BARS),
          oiUsd: oiHist.at(-1) ? +oiHist.at(-1).sumOpenInterestValue : a.oiUsd,
          funding: funding.get(venue) ?? a.funding
        };
      } catch {
        return a;
      }
    });
    return { ...data, asOf: now, assets };
  }
};
var BYBIT = "https://api.bybit.com";
var bybitKlines = async (venue, limit) => {
  const res = await getJson(`${BYBIT}/v5/market/kline?category=linear&symbol=${venue}&interval=5&limit=${limit}`);
  if (res.retCode !== 0) throw new Error(res.retMsg);
  return res.result.list.map((k) => ({ t: +k[0], o: +k[1], h: +k[2], l: +k[3], c: +k[4], v: +k[5] })).reverse();
};
var bybitOi = async (venue, limit) => {
  const out = [];
  let cursor = "";
  while (out.length < limit) {
    const page = Math.min(200, limit - out.length);
    const res = await getJson(
      `${BYBIT}/v5/market/open-interest?category=linear&symbol=${venue}&intervalTime=5min&limit=${page}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`
    );
    if (res.retCode !== 0) break;
    out.push(...res.result.list.map((o) => ({ t: +o.timestamp, oi: +o.openInterest })));
    cursor = res.result.nextPageCursor ?? "";
    if (!cursor || res.result.list.length < page) break;
  }
  return out.sort((a, b) => a.t - b.t);
};
var bybitFeed = {
  async load(count) {
    const tickers = await getJson(`${BYBIT}/v5/market/tickers?category=linear`);
    if (tickers.retCode !== 0) throw new Error(tickers.retMsg);
    const byVenue = new Map(tickers.result.list.map((t) => [t.symbol, t]));
    const picked = pickUniverse(tickers.result.list.map((t) => ({ venue: t.symbol, turnover: +t.turnover24h })), count);
    const now = Date.now();
    const assets = await pool(picked, 6, async ({ venue, base, mult }) => {
      try {
        const [candles, oi] = await Promise.all([bybitKlines(venue, LOOKBACK_BARS), bybitOi(venue, OI_BARS).catch(() => [])]);
        const t = byVenue.get(venue);
        return toAsset(venue, base, mult, candles, oi.map((o) => ({ ...o, oi: o.oi * mult })), t ? +t.openInterestValue : null, t ? +t.fundingRate : null);
      } catch {
        return null;
      }
    });
    const ok = assets.filter((a) => a != null);
    if (ok.length < Math.min(10, picked.length)) throw new Error("Bybit answered for too few perps");
    await attachDeribit(ok);
    return { market: "crypto", source: "Bybit perps", live: true, asOf: now, benchmark: "BTC", assets: ok };
  },
  async refresh(data) {
    const now = Date.now();
    const tickers = await getJson(`${BYBIT}/v5/market/tickers?category=linear`).catch(() => null);
    const byVenue = new Map((tickers?.result.list ?? []).map((t) => [t.symbol, t]));
    const assets = await pool(data.assets, 6, async (a) => {
      const venue = a.venueSymbol ?? `${a.symbol}USDT`;
      const mult = parseSymbol(venue)?.mult ?? 1;
      try {
        const [candles, oi] = await Promise.all([bybitKlines(venue, 3), bybitOi(venue, 3).catch(() => [])]);
        const t = byVenue.get(venue);
        return {
          ...a,
          candles: mergeBars(a.candles, candles.map((c) => scaleCandle(c, mult)), LOOKBACK_BARS),
          oi: mergeBars(a.oi ?? [], oi.map((o) => ({ ...o, oi: o.oi * mult })), OI_BARS),
          oiUsd: t ? +t.openInterestValue : a.oiUsd,
          funding: t ? +t.fundingRate : a.funding
        };
      } catch {
        return a;
      }
    });
    return { ...data, asOf: now, assets };
  }
};
var GATE = "https://api.gateio.ws/api/v4/futures/usdt";
var GATE_STATS_PAGE = 100;
var gateCandle = (k) => {
  const c = +k.c;
  return { t: k.t * 1e3, o: +k.o, h: +k.h, l: +k.l, c, v: c > 0 ? +k.sum / c : 0 };
};
async function gateStats(contract, from) {
  const out = [];
  let cursor = Math.floor(from / 1e3);
  for (let page = 0; page < 4; page++) {
    const rows = await getJson(`${GATE}/contract_stats?contract=${contract}&interval=5m&from=${cursor}&limit=${GATE_STATS_PAGE}`);
    out.push(...rows);
    if (rows.length < GATE_STATS_PAGE) break;
    cursor = rows[rows.length - 1].time + 300;
  }
  return out;
}
function withGateTaker(candles, stats) {
  const share = /* @__PURE__ */ new Map();
  for (const s of stats) {
    const total = s.long_taker_size + s.short_taker_size;
    if (total > 0) share.set(s.time * 1e3, s.long_taker_size / total);
  }
  return candles.map((c) => share.has(c.t) ? { ...c, tb: c.v * share.get(c.t) } : c);
}
var gateOi = (stats) => stats.filter((s) => s.open_interest > 0).map((s) => ({ t: s.time * 1e3, oi: s.open_interest }));
var gateFeed = {
  async load(count) {
    const tickers = await getJson(`${GATE}/tickers`);
    const byVenue = new Map(tickers.map((t) => [t.contract.replace("_", ""), t]));
    const picked = pickUniverse(tickers.map((t) => ({ venue: t.contract.replace("_", ""), turnover: +t.volume_24h_quote })), count);
    const now = Date.now();
    const assets = await pool(picked, 4, async ({ venue, base, mult }) => {
      const contract = byVenue.get(venue).contract;
      try {
        const [klines, stats] = await Promise.all([
          getJson(`${GATE}/candlesticks?contract=${contract}&interval=5m&limit=${LOOKBACK_BARS}`),
          gateStats(contract, now - OI_BARS * BAR2).catch(() => [])
        ]);
        const candles = withGateTaker(klines.map(gateCandle), stats);
        const asset = toAsset(venue, base, mult, candles, gateOi(stats), stats.at(-1)?.open_interest_usd ?? null, +byVenue.get(venue).funding_rate);
        if (asset) asset.venueSymbol = contract;
        return asset;
      } catch {
        return null;
      }
    });
    const ok = assets.filter((a) => a != null);
    if (ok.length < Math.min(10, picked.length)) throw new Error("Gate answered for too few perps");
    await attachDeribit(ok);
    return { market: "crypto", source: "Gate.io perps", live: true, asOf: now, benchmark: "BTC", assets: ok };
  },
  async refresh(data) {
    const now = Date.now();
    const tickers = await getJson(`${GATE}/tickers`).catch(() => []);
    const funding = new Map(tickers.map((t) => [t.contract, +t.funding_rate]));
    const assets = await pool(data.assets, 4, async (a) => {
      const contract = a.venueSymbol ?? `${a.symbol}_USDT`;
      try {
        const [klines, stats] = await Promise.all([
          getJson(`${GATE}/candlesticks?contract=${contract}&interval=5m&limit=3`),
          getJson(`${GATE}/contract_stats?contract=${contract}&interval=5m&from=${Math.floor((now - 20 * 6e4) / 1e3)}&limit=6`).catch(() => [])
        ]);
        return {
          ...a,
          candles: mergeBars(a.candles, withGateTaker(klines.map(gateCandle), stats), LOOKBACK_BARS),
          oi: mergeBars(a.oi ?? [], gateOi(stats), OI_BARS),
          oiUsd: stats.at(-1)?.open_interest_usd ?? a.oiUsd,
          funding: funding.get(contract) ?? a.funding
        };
      } catch {
        return a;
      }
    });
    return { ...data, asOf: now, assets };
  }
};
function pickUniverse(rows, count) {
  const seen = /* @__PURE__ */ new Set();
  const parsed = rows.map((r) => ({ ...r, p: parseSymbol(r.venue) })).filter((r) => r.p != null && Number.isFinite(r.turnover) && r.p.base in CRYPTO_ASSETS).sort((a, b) => b.turnover - a.turnover);
  const out = [];
  for (const must of ["BTC", "ETH"]) {
    const r = parsed.find((x) => x.p.base === must);
    if (r) {
      out.push({ venue: r.venue, ...r.p });
      seen.add(must);
    }
  }
  for (const r of parsed) {
    if (out.length >= count) break;
    if (seen.has(r.p.base)) continue;
    seen.add(r.p.base);
    out.push({ venue: r.venue, ...r.p });
  }
  return out;
}
function toAsset(venue, base, mult, candles, oi, oiUsd, funding) {
  if (candles.length < 12) return null;
  const [name, sector] = CRYPTO_ASSETS[base] ?? [base, "other"];
  return {
    symbol: base,
    venueSymbol: venue,
    name,
    sector,
    candles: candles.map((c) => scaleCandle(c, mult)),
    oi: oi.filter((o) => Number.isFinite(o.oi) && o.oi > 0),
    oiUsd,
    funding: funding != null && Number.isFinite(funding) ? funding : null
  };
}
var DERIBIT = "https://www.deribit.com/api/v2/public/get_book_summary_by_currency";
var MONTHS = { JAN: 0, FEB: 1, MAR: 2, APR: 3, MAY: 4, JUN: 5, JUL: 6, AUG: 7, SEP: 8, OCT: 9, NOV: 10, DEC: 11 };
function parseDeribit(name) {
  const m = /^[A-Z_]+-(\d{1,2})([A-Z]{3})(\d{2})-(\d+(?:d\d+)?)-([CP])$/.exec(name);
  if (!m || MONTHS[m[2]] == null) return null;
  return { expiry: Date.UTC(2e3 + +m[3], MONTHS[m[2]], +m[1], 8), strike: +m[4].replace("d", "."), side: m[5] };
}
function deribitStrikes(rows, now) {
  const byStrike = /* @__PURE__ */ new Map();
  let callVol = 0;
  let putVol = 0;
  for (const r of rows) {
    const p = parseDeribit(r.instrument_name);
    if (!p || p.expiry < now || p.expiry > now + 35 * 1440 * MIN2) continue;
    const row = byStrike.get(p.strike) ?? [p.strike, 0, 0];
    if (p.side === "C") {
      row[1] += r.open_interest;
      callVol += r.volume;
    } else {
      row[2] += r.open_interest;
      putVol += r.volume;
    }
    byStrike.set(p.strike, row);
  }
  return { callVol, putVol, strikes: [...byStrike.values()].sort((a, b) => a[0] - b[0]) };
}
async function attachDeribit(assets) {
  await Promise.all(["BTC", "ETH"].map(async (currency) => {
    const asset = assets.find((a) => a.symbol === currency);
    if (!asset) return;
    try {
      const res = await getJson(`${DERIBIT}?currency=${currency}&kind=option`, void 0, 8e3);
      const book = deribitStrikes(res.result, Date.now());
      if (book.strikes.length) asset.options = book;
    } catch {
    }
  }));
}
var FEEDS = { binance: binanceFeed, bybit: bybitFeed, gate: gateFeed };
async function loadCrypto(count, exchange = "auto") {
  const errors = [];
  const order = exchange === "auto" ? Object.values(FEEDS) : [FEEDS[exchange]].filter((f) => !!f);
  if (!order.length) throw new Error(`unknown exchange ${exchange}`);
  for (const feed of order) {
    try {
      return { data: await feed.load(count), feed };
    } catch (e) {
      errors.push(e instanceof Error ? e.message : String(e));
    }
  }
  throw new Error(errors.join(" \xB7 "));
}

// server/crypto/engine.ts
var RELOAD_MS = 30 * 6e4;
var CryptoEngine = class {
  constructor(opts) {
    this.opts = opts;
  }
  data = null;
  feed = null;
  timer = null;
  loadedAt = 0;
  stopped = false;
  version = 0;
  status = { phase: "starting", source: null, lastRefresh: null, lastError: null };
  marketData() {
    return this.data;
  }
  async start() {
    this.status.phase = "loading";
    await this.reload();
    this.schedule();
  }
  stop() {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
  }
  async reload() {
    try {
      const started = Date.now();
      const { data, feed } = await loadCrypto(this.opts.count, this.opts.exchange);
      this.data = data;
      this.feed = feed;
      this.loadedAt = Date.now();
      this.version++;
      this.status.phase = "ready";
      this.status.source = data.source;
      this.status.lastRefresh = Date.now();
      this.status.lastError = null;
      this.opts.log(`Crypto: ${data.assets.length} perps from ${data.source} in ${((Date.now() - started) / 1e3).toFixed(0)}s`);
    } catch (e) {
      const detail = e instanceof Error ? e.message : String(e);
      this.status.lastError = this.opts.exchange === "auto" ? "none of the exchanges (Binance, Bybit, Gate.io) answered from this network. Retrying every 5 minutes" : `${this.opts.exchange} did not answer (${detail}). Retrying every 5 minutes`;
      if (!this.data) this.status.phase = "error";
      this.opts.log(`Crypto: could not load (${detail})`);
    }
  }
  schedule() {
    if (this.stopped) return;
    const wait = this.data ? this.opts.refreshSeconds * 1e3 : 5 * 6e4;
    this.timer = setTimeout(async () => {
      if (!this.data || !this.feed || Date.now() - this.loadedAt > RELOAD_MS) await this.reload();
      else {
        try {
          this.data = await this.feed.refresh(this.data);
          this.version++;
          this.status.lastRefresh = Date.now();
          this.status.lastError = null;
        } catch (e) {
          this.status.lastError = e instanceof Error ? e.message : String(e);
        }
      }
      this.schedule();
    }, wait);
  }
};

// server/us/engine.ts
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

// server/http.ts
var USER_AGENT = "Mozilla/5.0 (compatible; GlobalOrderFlow/2.0; +https://github.com/roan-maverick/Order-Flow-Board)";
var newStats = () => ({ requests: 0, ok: 0, throttled: 0, failed: 0, bytes: 0 });
var HttpError = class extends Error {
  constructor(status, url) {
    super(`${status} from ${new URL(url).host}`);
    this.status = status;
    this.url = url;
  }
};
var sleep2 = (ms) => new Promise((r) => setTimeout(r, ms));
async function getText(url, opts = {}) {
  const { timeoutMs = 15e3, retries = 2, stats, headers } = opts;
  let lastError;
  for (let attempt = 0; attempt <= retries; attempt++) {
    if (stats) stats.requests++;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const res = await fetch(url, { signal: ctrl.signal, headers: { "user-agent": USER_AGENT, accept: "application/json,text/plain,*/*", ...headers } });
      if (res.status === 429 || res.status >= 500) {
        if (res.status === 429 && stats) stats.throttled++;
        lastError = new HttpError(res.status, url);
        const retryAfter = Number(res.headers.get("retry-after"));
        await sleep2(Number.isFinite(retryAfter) && retryAfter > 0 ? Math.min(retryAfter, 30) * 1e3 : 1200 * 2 ** attempt);
        continue;
      }
      if (!res.ok) throw new HttpError(res.status, url);
      const text = await res.text();
      if (stats) {
        stats.ok++;
        stats.bytes += text.length;
      }
      return text;
    } catch (e) {
      lastError = e;
      if (e instanceof HttpError && e.status !== 429 && e.status < 500) break;
      if (attempt < retries) await sleep2(800 * 2 ** attempt);
    } finally {
      clearTimeout(timer);
    }
  }
  if (stats) stats.failed++;
  throw lastError instanceof Error ? lastError : new Error(String(lastError));
}
async function getJson2(url, opts = {}) {
  return JSON.parse(await getText(url, opts));
}
async function pool2(items, limit, task) {
  const out = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await task(items[i], i);
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, worker));
  return out;
}

// server/us/assemble.ts
var SESSION_SLOTS = 78;
var PRIOR_SESSIONS_FOR_VOLUME = 4;
var dateOf = (t) => nyDate(t).date;
var tidy = (c) => ({ t: c.t, o: +c.o.toPrecision(7), h: +c.h.toPrecision(7), l: +c.l.toPrecision(7), c: +c.c.toPrecision(7), v: Math.round(c.v) });
function mergeBars2(old, fresh, keepDays = 7) {
  if (!fresh.length) return old;
  const first = fresh[0].t;
  const merged = [...old.filter((c) => c.t < first), ...fresh];
  const cutoff = fresh[fresh.length - 1].t - keepDays * 864e5;
  return merged.filter((c) => c.t >= cutoff);
}
function sessions(bars) {
  const out = [];
  for (const c of bars) {
    const date = dateOf(c.t);
    const last = out[out.length - 1];
    if (last && last.date === date) last.bars.push(c);
    else out.push({ date, bars: [c] });
  }
  return out;
}
function assembleUs(states, opts) {
  const bench = states.find((s) => s.symbol === opts.benchmark && s.bars.length);
  const latestBar = bench?.bars[bench.bars.length - 1] ?? states.flatMap((s) => s.bars.slice(-1)).sort((a, b) => b.t - a.t)[0];
  if (!latestBar) return null;
  const sessionDate = dateOf(latestBar.t);
  const plain = usSessionOf(sessionDate);
  const reg = bench?.regular;
  const session = reg && reg.start === plain.open && reg.end > reg.start ? { open: reg.start, close: reg.end } : plain;
  const marketOpen = opts.now >= session.open && opts.now < session.close && dateOf(opts.now) === sessionDate;
  const assets = [];
  let lastBarEnd = 0;
  for (const s of states) {
    const days = sessions(s.bars);
    const todayIdx = days.findIndex((d) => d.date === sessionDate);
    if (todayIdx < 0) continue;
    const today = days[todayIdx];
    const prior = days.slice(0, todayIdx);
    if (!prior.length) continue;
    const prevSession = prior[prior.length - 1];
    const prevClose = s.officialPrev?.date === sessionDate ? s.officialPrev.close : prevSession.bars[prevSession.bars.length - 1].c;
    const avgSlotVol = new Array(SESSION_SLOTS).fill(0);
    const counts = new Array(SESSION_SLOTS).fill(0);
    for (const day of prior.slice(-PRIOR_SESSIONS_FOR_VOLUME)) {
      const open = usSessionOf(day.date).open;
      for (const c of day.bars) {
        const slot = Math.round((c.t - open) / BAR2);
        if (slot < 0 || slot >= SESSION_SLOTS) continue;
        avgSlotVol[slot] += c.v;
        counts[slot]++;
      }
    }
    for (let i = 0; i < SESSION_SLOTS; i++) avgSlotVol[i] = counts[i] ? Math.round(avgSlotVol[i] / counts[i]) : 0;
    let todayBars = today.bars;
    const last = todayBars[todayBars.length - 1];
    const lp = s.lastPrice;
    if (lp && lp.price > 0 && lp.t >= last.t && lp.t <= last.t + BAR2 + 2 * 6e4 && Math.abs(lp.price / last.c - 1) < 0.1) {
      todayBars = [...todayBars.slice(0, -1), { ...last, c: lp.price, h: Math.max(last.h, lp.price), l: Math.min(last.l, lp.price) }];
    }
    lastBarEnd = Math.max(lastBarEnd, last.t + BAR2);
    assets.push({
      symbol: s.symbol,
      name: s.name,
      sector: s.sector,
      group: s.group,
      candles: [...prevSession.bars, ...todayBars].map(tidy),
      prevClose,
      avgSlotVol,
      options: s.options ? { callVol: s.options.callVol, putVol: s.options.putVol, strikes: s.options.strikes } : null
    });
  }
  if (!assets.length) return null;
  return {
    market: "us",
    source: opts.source,
    note: opts.note,
    live: marketOpen,
    marketOpen,
    asOf: Math.min(lastBarEnd, session.close, Math.max(opts.now, session.open)),
    session,
    sessionDate,
    benchmark: opts.benchmark,
    assets
  };
}

// server/us/cboe.ts
var DAY = 864e5;
var OPTION_DAYS = 35;
var STRIKES_EACH_SIDE = 15;
var cboeSymbol = (symbol) => symbol.replace(/\./g, "");
function parseOcc(occ) {
  const m = /^([A-Z][A-Z0-9.]*?)(\d{6})([CP])(\d{8})$/.exec(occ);
  if (!m) return null;
  const d = m[2];
  return { root: m[1], expiry: Date.UTC(2e3 + +d.slice(0, 2), +d.slice(2, 4) - 1, +d.slice(4, 6), 21), side: m[3], strike: +m[4] / 1e3 };
}
function parseCboeChain(json, now, root) {
  const list = json.data?.options ?? [];
  const byStrike = /* @__PURE__ */ new Map();
  let callVol = 0;
  let putVol = 0;
  for (const o of list) {
    const p = parseOcc(o.option);
    if (!p || p.expiry < now - DAY || root && p.root !== root) continue;
    if (p.side === "C") callVol += o.volume ?? 0;
    else putVol += o.volume ?? 0;
    if (p.expiry > now + OPTION_DAYS * DAY) continue;
    const row = byStrike.get(p.strike) ?? [p.strike, 0, 0];
    if (p.side === "C") row[1] += o.open_interest ?? 0;
    else row[2] += o.open_interest ?? 0;
    byStrike.set(p.strike, row);
  }
  const spot = json.data?.current_price ?? json.data?.close ?? null;
  let strikes = [...byStrike.values()].filter((r) => r[1] + r[2] > 0).sort((a, b) => a[0] - b[0]);
  if (spot) {
    strikes = [...strikes.filter((r) => r[0] <= spot).slice(-STRIKES_EACH_SIDE), ...strikes.filter((r) => r[0] > spot).slice(0, STRIKES_EACH_SIDE)];
  }
  return { callVol, putVol, strikes, spot };
}
var CBOE_HEADERS = {
  "user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36",
  accept: "application/json, text/plain, */*",
  referer: "https://www.cboe.com/",
  origin: "https://www.cboe.com"
};
async function fetchCboe(symbol, now, stats) {
  const root = cboeSymbol(symbol);
  const url = `https://cdn.cboe.com/api/global/delayed_quotes/options/${encodeURIComponent(root)}.json`;
  return parseCboeChain(await getJson2(url, { stats, retries: 1, timeoutMs: 3e4, headers: CBOE_HEADERS }), now, root);
}

// server/us/sp500.ts
var SP500_CSV_URL = "https://raw.githubusercontent.com/datasets/s-and-p-500-companies/main/data/constituents.csv";
function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else quoted = false;
      } else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") {
      row.push(field);
      field = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(field);
      if (row.some((f) => f !== "")) rows.push(row);
      row = [];
      field = "";
    } else field += ch;
  }
  row.push(field);
  if (row.some((f) => f !== "")) rows.push(row);
  return rows;
}
function parseConstituents(csv) {
  const [header, ...rows] = parseCsv(csv);
  if (!header) return [];
  const col = (name) => header.findIndex((h) => h.trim().toLowerCase() === name);
  const iSym = col("symbol");
  const iName = col("security");
  const iSector = col("gics sector");
  if (iSym < 0 || iName < 0 || iSector < 0) throw new Error("unexpected S&P 500 file layout");
  const out = [];
  const seen = /* @__PURE__ */ new Set();
  for (const r of rows) {
    const symbol = r[iSym]?.trim().toUpperCase();
    const sector = sectorIdFromGics(r[iSector] ?? "");
    if (!symbol || !sector || seen.has(symbol) || !/^[A-Z][A-Z0-9.]*$/.test(symbol)) continue;
    seen.add(symbol);
    out.push({ symbol, name: r[iName].trim(), sector });
  }
  return out;
}
var yahooSymbol = (symbol) => symbol.replace(/\./g, "-");

// server/us/yahoo.ts
var BAR3 = 5 * 6e4;
function parseYahooChart(json) {
  const r = json.chart?.result?.[0];
  if (!r) throw new Error(json.chart?.error?.description ?? "no chart data");
  const q = r.indicators?.quote?.[0] ?? {};
  const ts = r.timestamp ?? [];
  const candles = [];
  for (let i = 0; i < ts.length; i++) {
    const c = q.close?.[i];
    if (c == null || !Number.isFinite(c)) continue;
    const t = Math.floor(ts[i] * 1e3 / BAR3) * BAR3;
    const bar = {
      t,
      o: q.open?.[i] ?? c,
      h: q.high?.[i] ?? c,
      l: q.low?.[i] ?? c,
      c,
      v: q.volume?.[i] ?? 0
    };
    const prev = candles[candles.length - 1];
    if (prev && prev.t === t) {
      prev.h = Math.max(prev.h, bar.h);
      prev.l = Math.min(prev.l, bar.l);
      prev.c = bar.c;
      prev.v += bar.v;
    } else if (!prev || t > prev.t) {
      candles.push(bar);
    }
  }
  const reg = r.meta?.currentTradingPeriod?.regular;
  return {
    candles,
    chartPreviousClose: r.meta?.chartPreviousClose ?? r.meta?.previousClose ?? null,
    regular: reg ? { start: reg.start * 1e3, end: reg.end * 1e3 } : null,
    marketPrice: r.meta?.regularMarketPrice ?? null,
    marketTime: r.meta?.regularMarketTime ? r.meta.regularMarketTime * 1e3 : null
  };
}
async function fetchYahoo(symbol, range, stats) {
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(yahooSymbol(symbol))}?interval=5m&range=${range}&includePrePost=false`;
  return parseYahooChart(await getJson2(url, { stats, retries: 3 }));
}

// server/us/engine.ts
var MIN3 = 6e4;
var CLOSED_CHECK_MIN = 30;
var RETRY_MIN = 5;
var BENCHMARK = "SPY";
var UsEngine = class {
  constructor(opts) {
    this.opts = opts;
    this.interval = opts.refreshMinutes;
    this.status = {
      phase: "starting",
      loaded: 0,
      total: 0,
      marketOpen: false,
      sessionDate: null,
      lastRefresh: null,
      nextRefresh: null,
      refreshMinutes: opts.refreshMinutes,
      optionsLoaded: 0,
      fromCache: false,
      members: 0,
      membersSource: "bundled",
      lastError: null,
      stats: newStats()
    };
  }
  states = /* @__PURE__ */ new Map();
  order = [];
  timer = null;
  optionsTimer = null;
  stopped = false;
  busy = false;
  cached = { version: -1, data: null };
  interval;
  version = 0;
  status;
  /** The board's market file, rebuilt only when something changed. */
  marketData(now = Date.now()) {
    if (this.cached.version === this.version && this.cached.data) return this.cached.data;
    const data = assembleUs(this.order.map((s) => this.states.get(s)).filter(Boolean), {
      now,
      benchmark: BENCHMARK,
      source: "\uBBF8\uAD6D \uC8FC\uC2DD",
      note: "Yahoo Finance 5\uBD84\uBD09 \xB7 Cboe \uC635\uC158 (\uC9C0\uC5F0)"
    });
    if (data) {
      this.status.marketOpen = !!data.marketOpen;
      this.status.sessionDate = data.sessionDate ?? null;
    }
    this.cached = { version: this.version, data };
    return data;
  }
  async start() {
    await this.init();
    void this.firstLoad();
  }
  /** Reads the S&P 500 list and the saved session, without fetching prices. */
  async init() {
    const members = await this.loadMembers();
    for (const [symbol, name] of US_ETFS) this.add({ symbol, name, sector: "etf" }, "etf");
    for (const m of members) this.add(m, "sp500");
    for (const [symbol, name] of this.opts.popular) this.add({ symbol, name, sector: "popular" }, "popular");
    if (this.opts.limit) this.order = this.order.slice(0, this.opts.limit);
    this.status.total = this.order.length;
    this.status.members = members.length;
    await this.loadCache();
  }
  stop() {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    if (this.optionsTimer) clearTimeout(this.optionsTimer);
  }
  add(c, group) {
    if (this.states.has(c.symbol)) return;
    this.states.set(c.symbol, { symbol: c.symbol, name: c.name, sector: c.sector, group, bars: [] });
    this.order.push(c.symbol);
  }
  async loadMembers() {
    try {
      const list = parseConstituents(await getText(SP500_CSV_URL, { timeoutMs: 1e4, retries: 1 }));
      if (list.length >= 480) {
        this.status.membersSource = "online";
        return list;
      }
    } catch (e) {
      this.opts.log(`S&P 500 list: using the bundled copy (${e instanceof Error ? e.message : e})`);
    }
    return sp500_default.members.map(([symbol, name, sector]) => ({ symbol, name, sector }));
  }
  async firstLoad() {
    this.status.phase = this.status.fromCache ? "ready" : "loading";
    await this.refresh("5d");
    if (this.stopped) return;
    this.status.phase = this.marketData() ? "ready" : "error";
    if (this.status.phase === "ready") await this.refresh("1d");
    if (this.stopped) return;
    if (this.status.phase === "error") this.status.lastError = this.status.lastError ?? "no US data could be loaded";
    void this.optionsLoop();
    this.schedule();
  }
  /** One pass over every name. 5d on the first load (history for relative volume), 1d after. */
  async refresh(range, only) {
    if (this.busy) return newStats();
    this.busy = true;
    const symbols = only ?? this.order;
    const stats = newStats();
    const started = Date.now();
    let loaded = 0;
    let lastError = null;
    let failStreak = 0;
    let unreachable = false;
    try {
      await pool2(symbols, this.opts.concurrency, async (symbol) => {
        if (this.stopped || unreachable) return;
        const state = this.states.get(symbol);
        try {
          const y = await fetchYahoo(symbol, range, stats);
          if (y.candles.length) {
            state.bars = mergeBars2(state.bars, y.candles);
            const latestDate = sessions(y.candles).at(-1)?.date;
            if (range === "1d" && y.chartPreviousClose && latestDate) state.officialPrev = { date: latestDate, close: y.chartPreviousClose };
            if (y.regular) state.regular = y.regular;
            if (y.marketPrice && y.marketTime) state.lastPrice = { t: y.marketTime, price: y.marketPrice };
            state.error = void 0;
          }
          failStreak = 0;
        } catch (e) {
          state.error = e instanceof Error ? e.message : String(e);
          lastError = `${symbol}: ${state.error}`;
          if (++failStreak >= 12 && stats.ok === 0) unreachable = true;
        }
        loaded++;
        if (!only) this.status.loaded = Math.max(this.status.loaded, loaded);
        if (loaded % 50 === 0) this.version++;
      });
    } finally {
      this.busy = false;
    }
    this.version++;
    if (!unreachable) this.status.lastRefresh = Date.now();
    this.status.lastError = unreachable ? `Yahoo Finance is not answering from this network (${lastError?.split(": ").slice(1).join(": ") || "no reply"}). Retrying every ${RETRY_MIN} minutes.` : lastError;
    for (const k of Object.keys(stats)) this.status.stats[k] += stats[k];
    const throttledShare = stats.requests ? stats.throttled / stats.requests : 0;
    if (throttledShare > 0.02) this.interval = Math.min(60, this.interval * 2);
    else this.interval = Math.max(this.opts.refreshMinutes, Math.round(this.interval / 1.5));
    this.status.refreshMinutes = this.interval;
    if (unreachable) this.opts.log(`US: ${this.status.lastError}`);
    else this.opts.log(`US ${range} round: ${symbols.length} names in ${((Date.now() - started) / 1e3).toFixed(0)}s \xB7 ${stats.ok} ok \xB7 ${stats.throttled} throttled \xB7 ${stats.failed} failed`);
    this.marketData();
    void this.saveCache();
    return stats;
  }
  schedule() {
    if (this.stopped) return;
    const now = Date.now();
    const data = this.marketData(now);
    let wait;
    let next;
    if (!data) {
      wait = RETRY_MIN * MIN3;
      next = async () => {
        this.status.phase = this.status.phase === "error" ? "error" : "loading";
        await this.refresh("5d");
        if (this.marketData()) {
          this.status.phase = "ready";
          this.status.lastError = null;
        }
      };
    } else if (data.marketOpen) {
      wait = this.interval * MIN3;
      next = async () => {
        await this.refresh("1d");
      };
    } else if (data.session && now >= data.session.close && now < data.session.close + 25 * MIN3) {
      wait = Math.max(MIN3, data.session.close + 20 * MIN3 - now);
      next = async () => {
        await this.refresh("1d");
      };
    } else {
      wait = Math.max(MIN3, Math.min(CLOSED_CHECK_MIN * MIN3, nextUsOpenCheck(now) - now));
      next = async () => {
        const before = this.status.sessionDate;
        await this.refresh("1d", [BENCHMARK]);
        if (this.marketData()?.sessionDate !== before) await this.refresh("5d");
      };
    }
    this.status.nextRefresh = now + wait;
    this.timer = setTimeout(async () => {
      try {
        await next();
      } catch (e) {
        this.status.lastError = String(e);
      }
      this.schedule();
    }, wait);
  }
  async optionsLoop() {
    if (this.stopped || this.opts.optionsHours <= 0) return;
    await this.refreshOptions();
    this.optionsTimer = setTimeout(() => void this.optionsLoop(), 30 * MIN3);
  }
  /** Fetches option chains that are missing or stale, busiest names first. */
  async refreshOptions(max = Infinity) {
    const stats = newStats();
    const now = Date.now();
    const ttl = this.opts.optionsHours * 60 * MIN3;
    const value = new Map([...this.states.values()].map((s) => [s.symbol, dollarVolume(s)]));
    const due = [...this.states.values()].filter((s) => s.bars.length).sort((a, b) => value.get(b.symbol) - value.get(a.symbol)).slice(0, this.opts.optionsTop).filter((s) => !s.options || now - s.options.fetchedAt > ttl).slice(0, max).map((s) => s.symbol);
    if (!due.length) return stats;
    await pool2(due, this.opts.optionsConcurrency, async (symbol) => {
      if (this.stopped) return;
      const state = this.states.get(symbol);
      try {
        const book = await fetchCboe(symbol, Date.now(), stats);
        state.options = { callVol: book.callVol, putVol: book.putVol, strikes: book.strikes, fetchedAt: Date.now() };
      } catch {
        state.options = { callVol: null, putVol: null, strikes: [], fetchedAt: Date.now() };
      }
      this.status.optionsLoaded = [...this.states.values()].filter((s) => s.options?.strikes.length).length;
      if (this.status.optionsLoaded % 25 === 0) this.version++;
    });
    this.version++;
    this.opts.log(`US options: ${due.length} chains \xB7 ${stats.ok} ok \xB7 ${stats.failed} failed \xB7 ${(stats.bytes / 1e6).toFixed(0)} MB`);
    void this.saveCache();
    return stats;
  }
  /** Everything collected so far, for tests and tools. */
  snapshot() {
    return this.order.map((s) => this.states.get(s));
  }
  async loadCache() {
    if (!this.opts.cacheFile) return;
    try {
      const saved = JSON.parse(await readFile(this.opts.cacheFile, "utf8"));
      if (Date.now() - saved.savedAt > 7 * 864e5) return;
      let n = 0;
      for (const s of saved.states) {
        const state = this.states.get(s.symbol);
        if (!state) continue;
        state.bars = s.bars;
        state.officialPrev = s.officialPrev;
        state.regular = s.regular;
        state.lastPrice = s.lastPrice;
        state.options = s.options;
        n++;
      }
      if (n) {
        this.version++;
        this.status.fromCache = !!this.marketData();
        this.opts.log(`US: showing the saved session (${n} names) while fresh data loads`);
      }
    } catch {
    }
  }
  async saveCache() {
    if (!this.opts.cacheFile) return;
    try {
      await mkdir(dirname(this.opts.cacheFile), { recursive: true });
      const states = [...this.states.values()].filter((s) => s.bars.length);
      await writeFile(this.opts.cacheFile, JSON.stringify({ savedAt: Date.now(), states }));
    } catch (e) {
      this.opts.log(`US: could not save the cache (${e instanceof Error ? e.message : e})`);
    }
  }
};
function dollarVolume(s) {
  const last = sessions(s.bars).at(-1);
  return last ? last.bars.reduce((sum, c) => sum + c.c * c.v, 0) : 0;
}

// server/kr/engine.ts
import { mkdir as mkdir2, readFile as readFile2, writeFile as writeFile2 } from "node:fs/promises";
import { dirname as dirname2 } from "node:path";

// server/kr/assemble.ts
var KR_SESSION_SLOTS = 78;
var PRIOR_SESSIONS_FOR_VOLUME2 = 4;
var dateOf2 = (t) => krDate(t).date;
var tidy2 = (c) => ({ t: c.t, o: +c.o.toPrecision(7), h: +c.h.toPrecision(7), l: +c.l.toPrecision(7), c: +c.c.toPrecision(7), v: Math.round(c.v) });
function krSessions(bars) {
  const out = [];
  for (const c of bars) {
    const date = dateOf2(c.t);
    const last = out[out.length - 1];
    if (last && last.date === date) last.bars.push(c);
    else out.push({ date, bars: [c] });
  }
  return out;
}
function assembleKr(states, opts) {
  const bench = states.find((s) => s.symbol === opts.benchmark && s.bars.length);
  const latestBar = bench?.bars[bench.bars.length - 1] ?? states.flatMap((s) => s.bars.slice(-1)).sort((a, b) => b.t - a.t)[0];
  if (!latestBar) return null;
  const sessionDate = dateOf2(latestBar.t);
  const session = krSessionOf(sessionDate);
  const marketOpen = opts.now >= session.open && opts.now < session.close && dateOf2(opts.now) === sessionDate;
  const assets = [];
  let lastBarEnd = 0;
  for (const s of states) {
    const days = krSessions(s.bars);
    const todayIdx = days.findIndex((d) => d.date === sessionDate);
    if (todayIdx < 0) continue;
    const today = days[todayIdx];
    const prior = days.slice(0, todayIdx);
    if (!prior.length) continue;
    const prevSession = prior[prior.length - 1];
    const prevClose = s.officialPrev?.date === sessionDate ? s.officialPrev.close : prevSession.bars[prevSession.bars.length - 1].c;
    const avgSlotVol = new Array(KR_SESSION_SLOTS).fill(0);
    const counts = new Array(KR_SESSION_SLOTS).fill(0);
    for (const day of prior.slice(-PRIOR_SESSIONS_FOR_VOLUME2)) {
      const open = krSessionOf(day.date).open;
      for (const c of day.bars) {
        const slot = Math.round((c.t - open) / BAR2);
        if (slot < 0 || slot >= KR_SESSION_SLOTS) continue;
        avgSlotVol[slot] += c.v;
        counts[slot]++;
      }
    }
    for (let i = 0; i < KR_SESSION_SLOTS; i++) avgSlotVol[i] = counts[i] ? Math.round(avgSlotVol[i] / counts[i]) : 0;
    let todayBars = today.bars;
    const last = todayBars[todayBars.length - 1];
    const lp = s.lastPrice;
    const belongsToBar = lp != null && lp.t >= last.t && lp.t <= last.t + BAR2 + 2 * 6e4;
    const officialClose = lp != null && lp.t >= session.close - 5e3 && lp.t <= session.close + 10 * 6e4 && dateOf2(lp.t) === sessionDate && last.t < session.close;
    if (lp && lp.price > 0 && (belongsToBar || officialClose) && Math.abs(lp.price / last.c - 1) < 0.31) {
      todayBars = [...todayBars.slice(0, -1), { ...last, c: lp.price, h: Math.max(last.h, lp.price), l: Math.min(last.l, lp.price) }];
    }
    lastBarEnd = Math.max(lastBarEnd, last.t + BAR2);
    assets.push({
      symbol: s.symbol,
      venueSymbol: s.yahoo,
      name: s.name,
      sector: s.sector,
      group: s.group,
      candles: [...prevSession.bars, ...todayBars].map(tidy2),
      prevClose,
      avgSlotVol,
      options: null
    });
  }
  if (!assets.length) return null;
  return {
    market: "kr",
    source: opts.source,
    note: opts.note,
    live: marketOpen,
    marketOpen,
    asOf: Math.min(lastBarEnd, session.close, Math.max(opts.now, session.open)),
    session,
    sessionDate,
    benchmark: opts.benchmark,
    assets
  };
}

// server/kr/naver.ts
var BASE = "https://m.stock.naver.com/api/stocks";
var HEADERS = { accept: "*/*" };
var PAGE = 100;
var CODE = /^[0-9A-Z]{6}$/;
var PREFERRED = /\d?우[A-Z]?(\(전환\))?$/;
var REIT = /리츠$|리츠\s?코크렙/;
var toNumber = (s) => {
  const n = Number(String(s ?? "").replace(/,/g, ""));
  return Number.isFinite(n) ? n : 0;
};
function parseMarketPage(json, market) {
  const stocks = json.stocks ?? [];
  const listings = [];
  for (const s of stocks) {
    if (s.stockEndType !== "stock" || !s.itemCode || !CODE.test(s.itemCode) || !s.stockName) continue;
    if (PREFERRED.test(s.stockName.trim()) && !s.itemCode.endsWith("0") || REIT.test(s.stockName)) continue;
    listings.push({ code: s.itemCode, name: s.stockName.trim(), market, marketCap: toNumber(s.marketValue) });
  }
  return { listings, scanned: stocks.length, total: json.totalCount ?? stocks.length };
}
async function fetchTopStocks(market, count, stats) {
  const path = market === "kospi" ? "KOSPI" : "KOSDAQ";
  const out = [];
  let seen = 0;
  for (let page = 1; page <= 10 && out.length < count; page++) {
    const json = await getJson2(`${BASE}/marketValue/${path}?page=${page}&pageSize=${PAGE}`, { stats, headers: HEADERS, retries: 2 });
    const r = parseMarketPage(json, market);
    out.push(...r.listings);
    seen += r.scanned;
    if (r.scanned === 0 || seen >= r.total) break;
  }
  const unique = new Map(out.map((l) => [l.code, l]));
  return [...unique.values()].slice(0, count);
}
function parseIndustryList(json) {
  const out = [];
  for (const g of json.groups ?? []) {
    if (typeof g.no === "number" && g.name) out.push({ no: g.no, name: g.name.trim(), total: g.totalCount ?? 0 });
  }
  return out;
}
async function fetchIndustries(stats) {
  const out = [];
  for (let page = 1; page <= 5; page++) {
    const json = await getJson2(`${BASE}/industry?page=${page}&pageSize=${PAGE}`, { stats, headers: HEADERS, retries: 2 });
    const list = parseIndustryList(json);
    out.push(...list);
    if (list.length < PAGE) break;
  }
  return out;
}
async function fetchIndustryMap(wanted, stats) {
  const map = /* @__PURE__ */ new Map();
  const industries = await fetchIndustries(stats);
  await pool2(industries, 4, async (ind) => {
    if (map.size >= wanted.size) return;
    for (let page = 1; page <= 20; page++) {
      if (map.size >= wanted.size) return;
      let json;
      try {
        json = await getJson2(`${BASE}/industry/${ind.no}?page=${page}&pageSize=${PAGE}`, { stats, headers: HEADERS, retries: 2 });
      } catch {
        return;
      }
      const stocks = json.stocks ?? [];
      for (const s of stocks) if (s.itemCode && wanted.has(s.itemCode) && !map.has(s.itemCode)) map.set(s.itemCode, ind.name);
      if (stocks.length < PAGE) return;
    }
  });
  return map;
}
function parseQuotes(json) {
  const out = /* @__PURE__ */ new Map();
  const serverTime = json.result?.time ?? 0;
  for (const area of json.result?.areas ?? []) {
    for (const d of area.datas ?? []) {
      if (!d.cd || !(typeof d.nv === "number") || !(typeof d.pcv === "number") || d.nv <= 0 || d.pcv <= 0) continue;
      out.set(d.cd, { price: d.nv, prevClose: d.pcv, closed: d.ms === "CLOSE", serverTime });
    }
  }
  return out;
}
var QUOTE_CHUNK = 60;
async function fetchQuotes(codes, stats) {
  const chunks = [];
  for (let i = 0; i < codes.length; i += QUOTE_CHUNK) chunks.push(codes.slice(i, i + QUOTE_CHUNK));
  const all = /* @__PURE__ */ new Map();
  await pool2(chunks, 3, async (chunk) => {
    const json = await getJson2(`https://polling.finance.naver.com/api/realtime?query=SERVICE_ITEM:${chunk.join(",")}`, { stats, headers: HEADERS, retries: 1 });
    for (const [code, q] of parseQuotes(json)) all.set(code, q);
  });
  return all;
}

// server/kr/yahoo.ts
async function fetchYahooKr(yahooSymbol2, range, stats) {
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(yahooSymbol2)}?interval=5m&range=${range}&includePrePost=false`;
  return parseYahooChart(await getJson2(url, { stats, retries: 3 }));
}
var yahooSymbolOf = (code, market) => `${code}.${market === "kosdaq" ? "KQ" : "KS"}`;

// server/kr/engine.ts
var KR_ETFS = [
  ["069500", "KODEX 200"],
  ["229200", "KODEX \uCF54\uC2A4\uB2E5150"]
];
var KR_BENCHMARK = KR_ETFS[0][0];
var MIN4 = 6e4;
var DAY2 = 24 * 60 * MIN4;
var CLOSED_CHECK_MIN2 = 30;
var RETRY_MIN2 = 5;
var REBUILD_MS = 3e4;
var KrEngine = class {
  constructor(opts) {
    this.opts = opts;
    this.interval = opts.refreshMinutes;
    this.status = {
      phase: "starting",
      loaded: 0,
      total: 0,
      marketOpen: false,
      sessionDate: null,
      lastRefresh: null,
      nextRefresh: null,
      refreshMinutes: opts.refreshMinutes,
      fromCache: false,
      members: 0,
      membersSource: "none",
      lastError: null,
      stats: newStats()
    };
  }
  states = /* @__PURE__ */ new Map();
  order = [];
  timer = null;
  stopped = false;
  busy = false;
  cached = { version: -1, data: null, at: 0 };
  interval;
  universeError = null;
  universeLoadedAt = 0;
  /** The session date whose closing round has already run (so it runs once, not every minute). */
  lastRoundDate = null;
  quotesWarned = false;
  closesApplied = 0;
  version = 0;
  status;
  /** The board's market file. Null until the stock list is known. Rebuilt when data changed or every 30 seconds, so "market open" follows the clock. */
  marketData(now = Date.now()) {
    if (!this.status.members) return null;
    if (this.cached.version === this.version && this.cached.data && Math.abs(now - this.cached.at) < REBUILD_MS) return this.cached.data;
    const data = assembleKr(this.order.map((s) => this.states.get(s)).filter(Boolean), {
      now,
      benchmark: KR_BENCHMARK,
      source: "\uD55C\uAD6D \uC8FC\uC2DD",
      note: "Yahoo Finance 5\uBD84\uBD09 (\uC57D 20\uBD84 \uC9C0\uC5F0) \xB7 \uB124\uC774\uBC84 \uC99D\uAD8C \uC885\uBAA9\xB7\uC5C5\uC885"
    });
    if (data) {
      this.status.marketOpen = !!data.marketOpen;
      this.status.sessionDate = data.sessionDate ?? null;
    }
    this.cached = { version: this.version, data, at: now };
    return data;
  }
  async start() {
    await this.init();
    void this.firstLoad();
  }
  /** Reads the stock list and the saved session, without fetching prices. */
  async init() {
    this.applyUniverse(await this.loadUniverse());
    await this.loadCache();
  }
  /** Reads the stock list again (it changes slowly: once a day is plenty) and adds or drops names. Returns the names that are new. */
  async reloadUniverse() {
    const before = new Set(this.order);
    const u = await this.loadUniverse(true);
    if (!u.list.length && this.status.members) return [];
    this.applyUniverse(u);
    return this.order.filter((s) => !before.has(s));
  }
  stop() {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
  }
  /** Makes the engine follow exactly this list (plus the index ETFs), keeping the data of names that stay. */
  applyUniverse(u) {
    if (!u.list.length) {
      this.status.members = 0;
      this.status.total = 0;
      this.version++;
      return;
    }
    const wanted = [];
    for (const [code, name] of KR_ETFS) wanted.push({ symbol: code, yahoo: yahooSymbolOf(code, "etf"), name, sector: "etf", group: "etf", bars: [] });
    for (const l of u.list) wanted.push({ symbol: l.code, yahoo: yahooSymbolOf(l.code, l.market), name: l.name, sector: u.industry[l.code] ?? "\uAE30\uD0C0", group: l.market, bars: [] });
    const next = /* @__PURE__ */ new Map();
    for (const w of wanted) {
      if (next.has(w.symbol)) continue;
      const old = this.states.get(w.symbol);
      next.set(w.symbol, old ? { ...old, name: w.name, sector: w.sector, group: w.group, yahoo: w.yahoo } : w);
    }
    this.states = next;
    this.order = [...next.keys()];
    if (this.opts.limit) this.order = this.order.slice(0, this.opts.limit);
    this.status.total = this.order.length;
    this.status.members = u.list.length;
    this.version++;
  }
  trim(u) {
    const by = (m, n) => u.list.filter((l) => l.market === m).slice(0, n);
    return { list: [...by("kospi", this.opts.kospi), ...by("kosdaq", this.opts.kosdaq)], industry: u.industry };
  }
  /** The stock list: the saved one when it is under a day old and covers the configured counts, else online. */
  async loadUniverse(force = false) {
    const saved = await this.readUniverse();
    const have = (m) => saved?.listings.filter((l) => l.market === m).length ?? 0;
    const fresh = !force && !!saved && Date.now() - saved.savedAt < DAY2 && have("kospi") >= this.opts.kospi && have("kosdaq") >= this.opts.kosdaq;
    if (saved && fresh) {
      this.status.membersSource = "saved";
      this.universeError = null;
      this.universeLoadedAt = saved.savedAt;
      return this.trim({ list: saved.listings, industry: saved.industry });
    }
    try {
      const stats = this.status.stats;
      const [kospi, kosdaq] = await Promise.all([fetchTopStocks("kospi", this.opts.kospi, stats), fetchTopStocks("kosdaq", this.opts.kosdaq, stats)]);
      if (kospi.length < Math.min(20, this.opts.kospi) || kosdaq.length < Math.min(10, this.opts.kosdaq)) throw new Error(`\uB124\uC774\uBC84\uAC00 \uC885\uBAA9\uC744 \uB108\uBB34 \uC801\uAC8C \uC92C\uC2B5\uB2C8\uB2E4 (\uCF54\uC2A4\uD53C ${kospi.length}, \uCF54\uC2A4\uB2E5 ${kosdaq.length})`);
      const list = [...kospi, ...kosdaq];
      const industryMap = await fetchIndustryMap(new Set(list.map((l) => l.code)), stats);
      const industry = Object.fromEntries(industryMap);
      this.status.membersSource = "online";
      this.universeError = null;
      this.universeLoadedAt = Date.now();
      await this.writeUniverse({ savedAt: this.universeLoadedAt, listings: list, industry });
      this.opts.log(`\uD55C\uAD6D: \uCF54\uC2A4\uD53C ${kospi.length} + \uCF54\uC2A4\uB2E5 ${kosdaq.length} \uC885\uBAA9, \uC5C5\uC885 ${industryMap.size}\uAC1C \uC5F0\uACB0`);
      return { list, industry };
    } catch (e) {
      const why = e instanceof Error ? e.message : String(e);
      if (saved && saved.listings.length) {
        this.opts.log(`\uD55C\uAD6D \uC885\uBAA9 \uBAA9\uB85D: \uC800\uC7A5\uB41C \uBAA9\uB85D\uC744 \uC501\uB2C8\uB2E4 (${why})`);
        this.status.membersSource = "saved";
        this.universeError = null;
        this.universeLoadedAt = Date.now() - DAY2 + 30 * MIN4;
        return this.trim({ list: saved.listings, industry: saved.industry });
      }
      this.universeError = `\uB124\uC774\uBC84\uC5D0\uC11C \uC885\uBAA9 \uBAA9\uB85D\uC744 \uBC1B\uC9C0 \uBABB\uD588\uC2B5\uB2C8\uB2E4 (${why})`;
      this.status.lastError = this.universeError;
      this.opts.log(`\uD55C\uAD6D: ${this.universeError}. ${RETRY_MIN2}\uBD84\uB9C8\uB2E4 \uB2E4\uC2DC \uC2DC\uB3C4\uD569\uB2C8\uB2E4.`);
      return { list: [], industry: {} };
    }
  }
  async readUniverse() {
    if (!this.opts.universeFile) return null;
    try {
      const saved = JSON.parse(await readFile2(this.opts.universeFile, "utf8"));
      return Array.isArray(saved.listings) && saved.industry && typeof saved.savedAt === "number" ? saved : null;
    } catch {
      return null;
    }
  }
  async writeUniverse(u) {
    if (!this.opts.universeFile) return;
    try {
      await mkdir2(dirname2(this.opts.universeFile), { recursive: true });
      await writeFile2(this.opts.universeFile, JSON.stringify(u));
    } catch (e) {
      this.opts.log(`\uD55C\uAD6D: \uC885\uBAA9 \uBAA9\uB85D\uC744 \uC800\uC7A5\uD558\uC9C0 \uBABB\uD588\uC2B5\uB2C8\uB2E4 (${e instanceof Error ? e.message : e})`);
    }
  }
  async firstLoad() {
    if (!this.status.members) {
      this.status.phase = "error";
      this.status.lastError = this.universeError ?? "\uC885\uBAA9 \uBAA9\uB85D\uC774 \uBE44\uC5B4 \uC788\uC2B5\uB2C8\uB2E4";
      this.schedule();
      return;
    }
    this.status.phase = this.status.fromCache ? "ready" : "loading";
    await this.refresh("5d");
    if (this.stopped) return;
    this.status.phase = this.marketData() ? "ready" : "error";
    if (this.status.phase === "ready") await this.refresh("1d");
    if (this.stopped) return;
    if (this.status.phase === "error") this.status.lastError = this.status.lastError ?? "\uD55C\uAD6D \uC2DC\uC138\uB97C \uD558\uB098\uB3C4 \uBC1B\uC9C0 \uBABB\uD588\uC2B5\uB2C8\uB2E4";
    this.schedule();
  }
  /** One pass over every name. 5d on the first load (history for relative volume), 1d after. */
  async refresh(range, only) {
    if (this.busy) return newStats();
    this.busy = true;
    const symbols = only ?? this.order;
    const stats = newStats();
    const started = Date.now();
    let loaded = 0;
    let lastError = null;
    let failStreak = 0;
    let unreachable = false;
    try {
      await pool2(symbols, this.opts.concurrency, async (symbol) => {
        if (this.stopped || unreachable) return;
        const state = this.states.get(symbol);
        try {
          const y = await fetchYahooKr(state.yahoo, range, stats);
          if (y.candles.length) {
            state.bars = mergeBars2(state.bars, y.candles);
            const latestDate = krSessions(y.candles).at(-1)?.date;
            if (range === "1d" && y.chartPreviousClose && latestDate) state.officialPrev = { date: latestDate, close: y.chartPreviousClose };
            if (y.marketPrice && y.marketTime) {
              state.lastPrice = { t: y.marketTime, price: y.marketPrice };
              if (y.marketTime >= krSessionOf(krDate(y.marketTime).date).close) this.closesApplied++;
            }
            state.error = void 0;
          }
          failStreak = 0;
        } catch (e) {
          state.error = e instanceof Error ? e.message : String(e);
          lastError = `${symbol}: ${state.error}`;
          if (++failStreak >= 12 && stats.ok === 0) unreachable = true;
        }
        loaded++;
        if (!only) this.status.loaded = Math.max(this.status.loaded, loaded);
        if (loaded % 50 === 0) this.version++;
      });
      if (!unreachable && !this.stopped) await this.applyQuotes(symbols, stats);
    } finally {
      this.busy = false;
    }
    this.version++;
    if (!unreachable && !only) this.status.lastRefresh = Date.now();
    this.status.lastError = unreachable ? `Yahoo Finance\uAC00 \uC774 \uB124\uD2B8\uC6CC\uD06C\uC5D0\uC11C \uC751\uB2F5\uD558\uC9C0 \uC54A\uC2B5\uB2C8\uB2E4 (${lastError?.split(": ").slice(1).join(": ") || "\uC751\uB2F5 \uC5C6\uC74C"}). ${RETRY_MIN2}\uBD84\uB9C8\uB2E4 \uB2E4\uC2DC \uC2DC\uB3C4\uD569\uB2C8\uB2E4.` : lastError;
    for (const k of Object.keys(stats)) this.status.stats[k] += stats[k];
    const throttledShare = stats.requests ? stats.throttled / stats.requests : 0;
    if (throttledShare > 0.02) this.interval = Math.min(60, this.interval * 2);
    else this.interval = Math.max(this.opts.refreshMinutes, Math.round(this.interval / 1.5));
    this.status.refreshMinutes = this.interval;
    if (unreachable) this.opts.log(`\uD55C\uAD6D: ${this.status.lastError}`);
    else this.opts.log(`\uD55C\uAD6D ${range} \uAC31\uC2E0: ${symbols.length}\uC885\uBAA9 ${((Date.now() - started) / 1e3).toFixed(0)}\uCD08 \xB7 \uC131\uACF5 ${stats.ok} \xB7 \uC81C\uD55C ${stats.throttled} \xB7 \uC2E4\uD328 ${stats.failed}`);
    this.marketData();
    void this.saveCache();
    return stats;
  }
  /**
   * Naver's quote fixes two things Yahoo gets wrong for Korea: the previous close
   * (Yahoo's is dividend-adjusted) and the last 30 minutes (Yahoo's feed stops at
   * 14:55, so the official close is missing). Only used when Naver and the bars
   * agree on which session this is, and when the price is plausible.
   */
  async applyQuotes(symbols, stats) {
    let quotes;
    try {
      quotes = await fetchQuotes(symbols, stats);
    } catch (e) {
      if (!this.quotesWarned) this.opts.log(`\uD55C\uAD6D: \uB124\uC774\uBC84 \uC2DC\uC138\uB97C \uBC1B\uC9C0 \uBABB\uD574 Yahoo\uC758 \uC804\uC77C \uC885\uAC00\uB97C \uC501\uB2C8\uB2E4 (${e instanceof Error ? e.message : e})`);
      this.quotesWarned = true;
      return;
    }
    this.quotesWarned = false;
    for (const [code, q] of quotes) {
      const s = this.states.get(code);
      if (!s?.bars.length) continue;
      const latest = krSessions(s.bars).at(-1);
      const last = latest.bars[latest.bars.length - 1];
      const plausible = (p) => p > 0 && Math.abs(p / last.c - 1) < 0.45;
      if (!q.closed && krDate(q.serverTime).date !== latest.date) continue;
      const days = krSessions(s.bars);
      const before = days.at(-2)?.bars.at(-1);
      const nearBefore = before ? Math.abs(q.prevClose / before.c - 1) < 0.15 : plausible(q.prevClose);
      const rolled = q.closed && s.lastPrice != null && s.lastPrice.price === q.prevClose && s.lastPrice.t >= krSessionOf(latest.date).close - 5e3;
      if (nearBefore && !rolled) s.officialPrev = { date: latest.date, close: q.prevClose };
    }
  }
  schedule() {
    if (this.stopped) return;
    const now = Date.now();
    const data = this.marketData(now);
    let wait;
    let next;
    if (!data) {
      wait = RETRY_MIN2 * MIN4;
      next = async () => {
        if (!this.status.members) {
          await this.reloadUniverse();
          if (!this.status.members) {
            this.status.phase = "error";
            this.status.lastError = this.universeError ?? "\uC885\uBAA9 \uBAA9\uB85D\uC774 \uBE44\uC5B4 \uC788\uC2B5\uB2C8\uB2E4";
            return;
          }
        }
        this.status.phase = this.status.phase === "error" ? "error" : "loading";
        await this.refresh("5d");
        if (this.marketData()) {
          this.status.phase = "ready";
          this.status.lastError = null;
        }
      };
    } else if (data.marketOpen) {
      wait = this.interval * MIN4;
      next = async () => {
        await this.refresh("1d");
      };
    } else if (data.session && now >= data.session.close && this.lastRoundDate !== data.sessionDate) {
      wait = now < data.session.close + 20 * MIN4 ? data.session.close + 20 * MIN4 - now : RETRY_MIN2 * MIN4;
      next = async () => {
        this.closesApplied = 0;
        await this.refresh("1d");
        if (this.closesApplied > 0) this.lastRoundDate = data.sessionDate ?? null;
      };
    } else {
      const seoulH = new Date(now + 9 * 36e5).getUTCHours();
      const openingHour = seoulH === 9 && new Date(now + 9 * 36e5).getUTCDay() % 6 !== 0;
      wait = Math.max(MIN4, Math.min((openingHour ? RETRY_MIN2 : CLOSED_CHECK_MIN2) * MIN4, nextKrOpenCheck(now) - now));
      next = async () => {
        if (Date.now() - this.universeLoadedAt > DAY2) {
          const added = await this.reloadUniverse();
          if (added.length) await this.refresh("5d", added);
        }
        const before = this.status.sessionDate;
        await this.refresh("1d", [KR_BENCHMARK]);
        if (this.marketData()?.sessionDate !== before) await this.refresh("5d");
      };
    }
    this.status.nextRefresh = now + wait;
    this.timer = setTimeout(async () => {
      try {
        await next();
      } catch (e) {
        this.status.lastError = String(e);
      }
      this.schedule();
    }, wait);
  }
  /** Everything collected so far, for tests and tools. */
  snapshot() {
    return this.order.map((s) => this.states.get(s));
  }
  async loadCache() {
    if (!this.opts.cacheFile || !this.status.members) return;
    try {
      const saved = JSON.parse(await readFile2(this.opts.cacheFile, "utf8"));
      if (Date.now() - saved.savedAt > 7 * DAY2) return;
      let n = 0;
      for (const s of saved.states) {
        const state = this.states.get(s.symbol);
        if (!state) continue;
        state.bars = s.bars;
        state.officialPrev = s.officialPrev;
        state.regular = s.regular;
        state.lastPrice = s.lastPrice;
        n++;
      }
      if (n) {
        this.version++;
        this.status.fromCache = !!this.marketData();
        this.opts.log(`\uD55C\uAD6D: \uC800\uC7A5\uB41C \uC7A5 \uB370\uC774\uD130(${n}\uC885\uBAA9)\uB97C \uBA3C\uC800 \uBCF4\uC5EC \uC8FC\uACE0 \uC0C8 \uB370\uC774\uD130\uB97C \uBC1B\uC2B5\uB2C8\uB2E4`);
      }
    } catch {
    }
  }
  async saveCache() {
    if (!this.opts.cacheFile) return;
    try {
      await mkdir2(dirname2(this.opts.cacheFile), { recursive: true });
      const states = [...this.states.values()].filter((s) => s.bars.length);
      await writeFile2(this.opts.cacheFile, JSON.stringify({ savedAt: Date.now(), states }));
    } catch (e) {
      this.opts.log(`\uD55C\uAD6D: \uCE90\uC2DC\uB97C \uC800\uC7A5\uD558\uC9C0 \uBABB\uD588\uC2B5\uB2C8\uB2E4 (${e instanceof Error ? e.message : e})`);
    }
  }
};

// server/store.ts
var DEMO_TICK = 3e4;
var Store = class {
  constructor(cfg2, log2 = console.log) {
    this.cfg = cfg2;
    this.log = log2;
    if (!cfg2.demo) {
      if (cfg2.us.enabled && !cfg2.usFile) {
        this.us = new UsEngine({
          refreshMinutes: cfg2.us.refreshMinutes,
          popular: cfg2.us.popular,
          cacheFile: resolve2(cfg2.cacheDir, "us-session.json"),
          concurrency: cfg2.us.concurrency,
          optionsConcurrency: 2,
          optionsHours: cfg2.us.optionWalls ? cfg2.us.optionsHours : 0,
          optionsTop: cfg2.us.optionsTop,
          log: log2
        });
      }
      if (cfg2.kr.enabled && !cfg2.krFile) {
        this.kr = new KrEngine({
          refreshMinutes: cfg2.kr.refreshMinutes,
          kospi: cfg2.kr.kospi,
          kosdaq: cfg2.kr.kosdaq,
          cacheFile: resolve2(cfg2.cacheDir, "kr-session.json"),
          universeFile: resolve2(cfg2.cacheDir, "kr-universe.json"),
          concurrency: cfg2.kr.concurrency,
          log: log2
        });
      }
      if (cfg2.crypto.enabled && !cfg2.cryptoFile) {
        this.crypto = new CryptoEngine({ count: cfg2.crypto.count, refreshSeconds: cfg2.crypto.refreshSeconds, exchange: cfg2.crypto.exchange, log: log2 });
      }
    }
    for (const [market, file] of [["us", cfg2.usFile], ["kr", cfg2.krFile], ["crypto", cfg2.cryptoFile]]) {
      if (file) this.files[market] = JSON.parse(readFileSync2(file, "utf8"));
    }
  }
  us = null;
  kr = null;
  crypto = null;
  files = {};
  flows = /* @__PURE__ */ new Map();
  async start() {
    await Promise.all([this.us?.start(), this.kr?.start(), this.crypto?.start().catch((e) => this.log(`Crypto: ${e}`))]);
  }
  stop() {
    this.us?.stop();
    this.kr?.stop();
    this.crypto?.stop();
  }
  snapshot(market, now = Date.now()) {
    if (!this.cfg.demo && !this.cfg[market].enabled) {
      return { data: null, version: "off", status: { mode: "off", phase: "off", message: `${MARKET_NAME[market]} \uBCF4\uB4DC\uAC00 \uC124\uC815\uC5D0\uC11C \uAEBC\uC838 \uC788\uC2B5\uB2C8\uB2E4` } };
    }
    const file = this.files[market];
    if (file) return { data: file, version: "file", status: { mode: "file", phase: "ready", message: null, source: file.source, marketOpen: file.marketOpen, sessionDate: file.sessionDate } };
    if (this.cfg.demo) {
      const tick = Math.floor(now / DEMO_TICK) * DEMO_TICK;
      if (market === "kr") return { data: null, version: "demo-kr", status: { mode: "demo", phase: "off", message: "\uD55C\uAD6D \uBCF4\uB4DC\uC5D0\uB294 \uAC00\uC0C1 \uC2DC\uC138(\uB370\uBAA8)\uAC00 \uC5C6\uC2B5\uB2C8\uB2E4" } };
      const data = market === "us" ? demoUs(tick) : demoCrypto(tick, 60);
      return { data, version: `demo-${tick}`, status: { mode: "demo", phase: "ready", message: "\uC2DC\uC5F0 \uBAA8\uB4DC (\uAC00\uC0C1 \uAC00\uACA9)", source: data.source, marketOpen: data.marketOpen } };
    }
    if (market === "us" && this.us) {
      const firstLoad = this.us.status.phase === "loading" && !this.us.status.fromCache;
      const data = firstLoad ? null : this.us.marketData(now);
      return { data, version: `us-${this.us.version}`, status: usStatus(this.us.status, data) };
    }
    if (market === "kr" && this.kr) {
      const firstLoad = this.kr.status.phase === "loading" && !this.kr.status.fromCache;
      const data = firstLoad ? null : this.kr.marketData(now);
      return { data, version: `kr-${this.kr.version}-${data?.marketOpen ? "o" : "c"}`, status: krStatus(this.kr.status, data) };
    }
    if (market === "crypto" && this.crypto) {
      const data = this.crypto.marketData();
      return { data, version: `crypto-${this.crypto.version}`, status: cryptoStatus(this.crypto.status) };
    }
    return { data: null, version: "none", status: { mode: "off", phase: "off", message: "\uB370\uC774\uD130 \uCD9C\uCC98\uAC00 \uC5C6\uC2B5\uB2C8\uB2E4" } };
  }
  /** The computed board for a market, window and universe (cached per data version). */
  flow(market, windowId, universe) {
    const snapshot = this.snapshot(market);
    if (!snapshot.data) return null;
    const key = `${market}|${snapshot.version}|${windowId}|${universe}`;
    let flow = this.flows.get(key);
    if (!flow) {
      flow = buildFlow(snapshot.data, windowId, { symbols: selectUniverse(snapshot.data, universeDef(market, universe).id) });
      if (this.flows.size > 40) this.flows.clear();
      this.flows.set(key, flow);
    }
    return { flow, snapshot };
  }
};
function usStatus(s, data) {
  const message = s.phase === "loading" ? `loading the S&P 500: ${s.loaded} of ${s.total} names` : s.phase === "error" ? s.lastError : null;
  return {
    mode: "live",
    phase: s.phase,
    message,
    loaded: s.loaded,
    total: s.total,
    marketOpen: data?.marketOpen ?? s.marketOpen,
    sessionDate: data?.sessionDate ?? s.sessionDate,
    source: data?.source ?? null,
    lastRefresh: s.lastRefresh,
    nextRefresh: s.nextRefresh,
    optionsLoaded: s.optionsLoaded
  };
}
var MARKET_NAME = { kr: "\uD55C\uAD6D", us: "\uBBF8\uAD6D", crypto: "\uC554\uD638\uD654\uD3D0" };
function krStatus(s, data) {
  const message = s.phase === "loading" ? `\uD55C\uAD6D \uC885\uBAA9\uC744 \uBD88\uB7EC\uC624\uB294 \uC911: ${s.loaded} / ${s.total}` : s.phase === "error" || s.phase === "starting" && s.lastError ? s.lastError : null;
  return {
    mode: "live",
    phase: s.phase,
    message,
    loaded: s.loaded,
    total: s.total,
    marketOpen: data?.marketOpen ?? s.marketOpen,
    sessionDate: data?.sessionDate ?? s.sessionDate,
    source: data?.source ?? null,
    lastRefresh: s.lastRefresh,
    nextRefresh: s.nextRefresh
  };
}
function cryptoStatus(s) {
  return { mode: "live", phase: s.phase, message: s.phase === "error" ? s.lastError : s.phase === "loading" ? "loading the most-traded perpetuals" : null, source: s.source, lastRefresh: s.lastRefresh };
}

// server/index.ts
var dev = process.argv.includes("--dev");
var cfg = loadConfig();
if (process.argv.includes("--demo")) cfg.demo = true;
var log = (m) => console.log(`${(/* @__PURE__ */ new Date()).toLocaleTimeString("en-GB", { hour12: false })}  ${m}`);
var store = new Store(cfg, log);
var dist = resolve3(ROOT, "dist");
var TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".webp": "image/webp",
  ".json": "application/json; charset=utf-8",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".txt": "text/plain; charset=utf-8"
};
function send(req, res, status, body, type, headers = {}) {
  const gzip = body.length > 1024 && /\bgzip\b/.test(String(req.headers["accept-encoding"] ?? ""));
  const payload = gzip ? gzipSync(body) : Buffer.from(body);
  res.writeHead(status, { "content-type": type, "content-length": payload.length, ...gzip ? { "content-encoding": "gzip", vary: "accept-encoding" } : {}, ...headers });
  res.end(payload);
}
async function onApi(req, res, url) {
  const cors = { "access-control-allow-origin": "*", "cache-control": "no-cache" };
  if (req.method === "OPTIONS") {
    res.writeHead(204, { ...cors, "access-control-allow-methods": "GET", "access-control-allow-headers": "*" });
    res.end();
    return;
  }
  if (req.method !== "GET" && req.method !== "HEAD") {
    send(req, res, 405, JSON.stringify({ error: "GET\uB9CC \uC9C0\uC6D0\uD569\uB2C8\uB2E4" }), TYPES[".json"], cors);
    return;
  }
  try {
    const r = handleApi(url.pathname, url.searchParams, store, req.headers["if-none-match"]);
    const headers = { ...cors, ...r.etag ? { etag: r.etag } : {} };
    if (r.status === 304) {
      res.writeHead(304, headers);
      res.end();
      return;
    }
    if (r.text) send(req, res, r.status, String(r.body), TYPES[".txt"], headers);
    else send(req, res, r.status, JSON.stringify(r.body, null, url.searchParams.has("pretty") ? 2 : 0), TYPES[".json"], headers);
  } catch (e) {
    log(`API error on ${url.pathname}: ${e instanceof Error ? e.stack : e}`);
    send(req, res, 500, JSON.stringify({ error: "\uBB38\uC81C\uAC00 \uC0DD\uACBC\uC2B5\uB2C8\uB2E4. \uC11C\uBC84 \uB85C\uADF8\uB97C \uD655\uC778\uD558\uC138\uC694" }), TYPES[".json"], cors);
  }
}
function onStatic(req, res, url) {
  let decoded;
  try {
    decoded = decodeURIComponent(url.pathname);
  } catch {
    send(req, res, 400, "\uC798\uBABB\uB41C \uC694\uCCAD\uC785\uB2C8\uB2E4", TYPES[".txt"]);
    return;
  }
  let path = normalize(join(dist, decoded));
  if (path !== dist && !path.startsWith(dist + sep)) {
    send(req, res, 403, "\uD5C8\uC6A9\uB418\uC9C0 \uC54A\uC740 \uC8FC\uC18C\uC785\uB2C8\uB2E4", TYPES[".txt"]);
    return;
  }
  if (!existsSync(path) || statSync(path).isDirectory()) path = join(dist, "index.html");
  if (!existsSync(path)) {
    send(req, res, 500, '\uBCF4\uB4DC \uD654\uBA74\uC774 \uC544\uC9C1 \uB9CC\uB4E4\uC5B4\uC9C0\uC9C0 \uC54A\uC558\uC2B5\uB2C8\uB2E4. "npm start"(\uBA3C\uC800 \uB9CC\uB4E0 \uB4A4 \uCF2D\uB2C8\uB2E4) \uB610\uB294 "npm run dev"\uB97C \uC2E4\uD589\uD558\uC138\uC694.', TYPES[".txt"]);
    return;
  }
  const ext = extname(path);
  const immutable = url.pathname.startsWith("/assets/");
  res.writeHead(200, { "content-type": TYPES[ext] ?? "application/octet-stream", "cache-control": immutable ? "public, max-age=31536000, immutable" : "no-cache" });
  createReadStream(path).on("error", () => res.destroy()).pipe(res);
}
async function main() {
  let vite = null;
  if (dev) {
    const { createServer: createVite } = await import("vite");
    vite = await createVite({ root: ROOT, server: { middlewareMode: true }, appType: "spa" });
  } else if (!existsSync(join(dist, "index.html"))) {
    console.error("\nThe board has not been built yet. Run:  npm start\n");
    process.exit(1);
  }
  const server = createServer((req, res) => {
    try {
      const url = new URL(req.url ?? "/", "http://localhost");
      if (url.pathname === "/api" || url.pathname.startsWith("/api/")) {
        void onApi(req, res, url);
        return;
      }
      if (vite) vite.middlewares(req, res, () => {
        res.writeHead(404);
        res.end();
      });
      else onStatic(req, res, url);
    } catch (e) {
      log(`Bad request ${JSON.stringify(req.url)}: ${e instanceof Error ? e.message : e}`);
      if (!res.headersSent) send(req, res, 400, "\uC798\uBABB\uB41C \uC694\uCCAD\uC785\uB2C8\uB2E4", TYPES[".txt"]);
      else res.destroy();
    }
  });
  server.on("error", (e) => {
    if (e.code === "EADDRINUSE") console.error(`
Port ${cfg.port} is already in use. Close the other app, or start on another port:  PORT=5200 npm start
`);
    else console.error(e);
    process.exit(1);
  });
  server.listen(cfg.port, cfg.host, () => {
    const shown = cfg.host === "0.0.0.0" || cfg.host === "::" ? "localhost" : cfg.host === "127.0.0.1" ? "localhost" : cfg.host;
    const link = `http://${shown}:${cfg.port}`;
    console.log("");
    console.log(`  Global Order Flow ${VERSION}${dev ? " (dev)" : ""}`);
    console.log(`  Board  \u2192  ${link}`);
    console.log(`  API    \u2192  ${link}/api`);
    console.log(`  Data   \u2192  ${cfg.demo ? "demo market (simulated)" : [cfg.kr.enabled && "\uD55C\uAD6D \uC8FC\uC2DD (\uCF54\uC2A4\uD53C\xB7\uCF54\uC2A4\uB2E5)", cfg.us.enabled && "\uBBF8\uAD6D \uC8FC\uC2DD (S&P 500)", cfg.crypto.enabled && "crypto perpetuals"].filter(Boolean).join(" + ")}`);
    console.log("");
  });
  await store.start();
  const shutdown = async () => {
    store.stop();
    await vite?.close();
    server.close();
    process.exit(0);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
  if (process.env.JARVIS_PARENT_PID) watchParent(Number(process.env.JARVIS_PARENT_PID), () => {
    void shutdown();
  });
}
void main();
