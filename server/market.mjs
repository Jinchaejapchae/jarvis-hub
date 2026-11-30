// The market at a glance: a few index, currency and rate quotes from Yahoo Finance (unofficial, may be delayed).
export const SYMBOLS = [
  { id: 'kospi', name: '코스피', sym: '^KS11', kind: 'index' },
  { id: 'kosdaq', name: '코스닥', sym: '^KQ11', kind: 'index' },
  { id: 'sp500', name: 'S&P 500', sym: '^GSPC', kind: 'index' },
  { id: 'nasdaq', name: '나스닥', sym: '^IXIC', kind: 'index' },
  { id: 'usdkrw', name: '원/달러', sym: 'KRW=X', kind: 'fx' },
  { id: 'us10y', name: '미국 10년물', sym: '^TNX', kind: 'yield' },
];

/** Yahoo chart JSON -> { price, prev, change, changePct, time } or null. */
export function parseChart(json) {
  const m = json?.chart?.result?.[0]?.meta;
  const price = m?.regularMarketPrice;
  const prev = m?.chartPreviousClose ?? m?.previousClose;
  if (typeof price !== 'number' || typeof prev !== 'number' || !(prev > 0)) return null;
  return {
    price,
    prev,
    change: price - prev,
    changePct: ((price - prev) / prev) * 100,
    time: typeof m.regularMarketTime === 'number' ? m.regularMarketTime * 1000 : null,
  };
}

const URL_OF = sym => `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(sym)}?range=1d&interval=1d`;

export async function fetchQuote(def, fetchFn = fetch) {
  try {
    const r = await fetchFn(URL_OF(def.sym), { headers: { 'user-agent': 'Mozilla/5.0', accept: '*/*' }, signal: AbortSignal.timeout(6000) });
    if (!r.ok) return { ...def, error: `HTTP ${r.status}` };
    const q = parseChart(await r.json());
    if (!q) return { ...def, error: '시세 형식을 읽지 못했습니다' };
    // a yield is quoted in percent; its day change is shown in basis points (1 bp = 0.01 percentage point)
    return def.kind === 'yield' ? { ...def, ...q, changeBp: q.change * 100 } : { ...def, ...q };
  } catch (e) {
    return { ...def, error: e instanceof Error ? e.message : String(e) };
  }
}

let cache = { at: 0, data: null };
let flight = null;
/**
 * All quotes. Fresh for a minute; after that the last good answer is still returned at once (for up to a quarter of an hour)
 * while one refresh runs in the background, so the page never waits for Yahoo just because a minute went by.
 * Callers that arrive while a refresh is running share it instead of starting their own six requests.
 */
export async function marketSnapshot(fetchFn = fetch, now = Date.now(), ttl = 60_000, stale = 15 * 60_000) {
  if (cache.data && now - cache.at < ttl) return cache.data;
  const load = () => (flight ??= Promise.all(SYMBOLS.map(s => fetchQuote(s, fetchFn)))
    .then(data => { if (data.some(d => !d.error)) cache = { at: now, data }; return data; })
    .finally(() => { flight = null; }));
  if (cache.data && now - cache.at < stale) { load().catch(() => {}); return cache.data; }
  return load();
}
export const resetMarketCache = () => { cache = { at: 0, data: null }; flight = null; };
