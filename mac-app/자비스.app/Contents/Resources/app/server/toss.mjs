// 토스증권 Open API (read-only). Shows the account, the money flow by investor type, real-time prices and the state of the markets.
// Safety rules kept in this file (each has a test):
//  * It can only READ. The only request that is not a GET is the token request, and only paths in READ_PATHS can be called. There is
//    no order, modify or cancel path anywhere in this program.
//  * The key (client_id and client_secret) is typed once on the Toss card, checked against Toss, and kept only in the macOS Keychain
//    ("jarvis-toss-id", "jarvis-toss-secret"); on other systems in one file that only this user can read. The token is kept in memory only.
//    The key is never logged and never appears in any reply, and once it is saved the page no longer shows any key field.
//  * Only fields the screen needs are passed on. Account numbers never leave this file. Nothing here is offered to the MCP server.
//  * One token per key: a new token cancels the old one, so there is exactly one issuer (this object) and it never loops on a revoke.
import { execFile, spawn } from 'node:child_process';
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { chmod, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { userInfo } from 'node:os';
import { dirname } from 'node:path';

export const TOSS_BASE = 'https://openapi.tossinvest.com';
export const TOSS_WS = 'wss://openapi-ws.tossinvest.com/ws/v1';
export const KEYCHAIN_ID = 'jarvis-toss-id';
export const KEYCHAIN_SECRET = 'jarvis-toss-secret';

/** The only paths that may be called (all GET). Order paths are deliberately not here. */
export const READ_PATHS = new Set([
  '/api/v1/accounts', '/api/v1/holdings', '/api/v1/buying-power', '/api/v1/orders', '/api/v1/stocks', '/api/v1/prices',
  '/api/v1/exchange-rate', '/api/v1/market-calendar/KR', '/api/v1/market-calendar/US',
  '/api/v1/rankings/investor-trading', '/api/v1/sectors/rankings', '/api/v1/market-indicators/prices', '/api/v1/candles',
]);
// Rate-limit group of each path and the pause kept between calls of a group (overview.md table: ACCOUNT 1/s, ASSET 5/s, STOCK 5/s,
// MARKET_INFO 3/s, MARKET_DATA 15/s, RANKING 5/s, MARKET_INDICATOR 10/s, SECTOR_RANKING 5/s, MARKET_DATA_CHART 20/s, ORDER_HISTORY 5/s, ORDER_INFO 6/s (3/s at the open), AUTH 5/s).
const GROUP = {
  '/api/v1/accounts': 'ACCOUNT', '/api/v1/holdings': 'ASSET', '/api/v1/buying-power': 'ORDER_INFO', '/api/v1/orders': 'ORDER_HISTORY', '/api/v1/stocks': 'STOCK', '/api/v1/prices': 'MARKET_DATA',
  '/api/v1/exchange-rate': 'MARKET_INFO', '/api/v1/market-calendar/KR': 'MARKET_INFO', '/api/v1/market-calendar/US': 'MARKET_INFO',
  '/api/v1/rankings/investor-trading': 'RANKING', '/api/v1/sectors/rankings': 'SECTOR_RANKING', '/api/v1/market-indicators/prices': 'MARKET_INDICATOR', '/api/v1/candles': 'MARKET_DATA_CHART',
};
const GAP_MS = { AUTH: 250, ACCOUNT: 1100, ASSET: 250, STOCK: 250, MARKET_INFO: 400, MARKET_DATA: 80, RANKING: 250, MARKET_INDICATOR: 120, SECTOR_RANKING: 250, MARKET_DATA_CHART: 80, ORDER_HISTORY: 250, ORDER_INFO: 400, OTHER: 400 };
const FATAL = new Set(['nokey', 'creds', 'ip', 'revoked', 'auth', 'network', 'blocked', 'forbidden']); // a failure of the whole key or connection, not of one part

const MAX_BODY = 2_000_000;
const MAX_WS_FRAME = 100_000;

// ---------------------------------------------------------------- the key (Keychain)
const sec = (args, timeout = 5000) => new Promise(res => execFile('security', args, { timeout }, (err, stdout) => res(err ? null : String(stdout))));
const CRED = /^[\x21-\x7e]{8,200}$/;
export const validCred = v => typeof v === 'string' && CRED.test(v);
const fileCreds = async file => {
  try { const j = JSON.parse(await readFile(file, 'utf8')); return validCred(j?.id) && validCred(j?.secret) ? { id: j.id, secret: j.secret } : null; } catch { return null; }
};
export async function keychainCreds(platform = process.platform, file = null) {
  if (platform !== 'darwin') return file ? fileCreds(file) : null;
  const [id, secret] = await Promise.all([sec(['find-generic-password', '-s', KEYCHAIN_ID, '-w']), sec(['find-generic-password', '-s', KEYCHAIN_SECRET, '-w'])]);
  const a = id?.trim(), b = secret?.trim();
  return validCred(a) && validCred(b) ? { id: a, secret: b } : null;
}
/** `security -i` reads its commands from stdin, so the key never shows up in the process list. The value goes in as hex (-X): no quoting problems. */
const securityShell = lines => new Promise(res => {
  const child = spawn('security', ['-i'], { stdio: ['pipe', 'ignore', 'ignore'] });
  const timer = setTimeout(() => { child.kill(); res(false); }, 8000);
  child.on('error', () => { clearTimeout(timer); res(false); });
  child.on('close', code => { clearTimeout(timer); res(code === 0); });
  child.stdin.on('error', () => {});
  child.stdin.end(lines.join('\n') + '\n');
});
const toHex = v => Buffer.from(v, 'utf8').toString('hex');
const accountName = () => { try { const u = userInfo().username; return /^[A-Za-z0-9._-]{1,64}$/.test(u) ? u : 'jarvis'; } catch { return 'jarvis'; } };
const writeFileCreds = async (file, id, secret) => {
  await mkdir(dirname(file), { recursive: true, mode: 0o700 });
  const tmp = `${file}.${process.pid}.tmp`;
  await writeFile(tmp, JSON.stringify({ id, secret }), { mode: 0o600 }); // a new file: private from the first byte
  await chmod(tmp, 0o600);
  await rename(tmp, file);
};
const writeCreds = async (platform, file, shell, id, secret) => {
  if (platform === 'darwin') { const a = accountName(); await shell([`add-generic-password -U -a ${a} -s ${KEYCHAIN_ID} -X ${toHex(id)}`, `add-generic-password -U -a ${a} -s ${KEYCHAIN_SECRET} -X ${toHex(secret)}`]); return true; }
  if (file) { try { await writeFileCreds(file, id, secret); return true; } catch { return false; } }
  return false;
};
/** Saves the key and reads it back; false when it could not be confirmed (then the previous key, if there was one, is put back). */
export async function saveKeychainCreds(id, secret, { platform = process.platform, file = null, shell = securityShell, read = keychainCreds } = {}) {
  if (!validCred(id) || !validCred(secret)) return false;
  const prev = await read(platform, file).catch(() => null);
  if (!(await writeCreds(platform, file, shell, id, secret))) return false;
  const back = await read(platform, file).catch(() => null);
  if (back && back.id === id && back.secret === secret) return true;
  if (prev) await writeCreds(platform, file, shell, prev.id, prev.secret).catch(() => {}); // the id may have been written without the secret
  return false;
}
/** Deletes the key (every item with those service names) and says whether it is really gone. */
export async function deleteKeychainCreds({ platform = process.platform, file = null, run = sec, read = keychainCreds } = {}) {
  if (platform === 'darwin') {
    for (const svc of [KEYCHAIN_ID, KEYCHAIN_SECRET]) for (let i = 0; i < 6; i++) { if ((await run(['find-generic-password', '-s', svc])) === null) break; await run(['delete-generic-password', '-s', svc]); } // one call removes only the first match
  } else if (file) await rm(file, { force: true }).catch(() => {});
  const left = await read(platform, file).catch(() => null);
  const stillThere = platform === 'darwin' ? (await run(['find-generic-password', '-s', KEYCHAIN_ID])) !== null || (await run(['find-generic-password', '-s', KEYCHAIN_SECRET])) !== null : !!left;
  return !stillThere;
}

// ---------------------------------------------------------------- errors, in plain words (the server's own text is never shown)
export class TossError extends Error {
  constructor(kind, message) { super(message); this.kind = kind; }
}
const codeOf = body => (typeof body?.error?.code === 'string' && /^[A-Za-z0-9_-]{1,40}$/.test(body.error.code) ? body.error.code : typeof body?.error === 'string' && /^[A-Za-z0-9_-]{1,40}$/.test(body.error) ? body.error : null);
export function problemFor(status, code) {
  if (code === 'ip-not-allowed' || code === 'access_denied') return new TossError('ip', '이 컴퓨터의 IP가 토스증권 허용 목록에 없습니다. 토스증권 설정 > Open API > 허용 IP 관리에서 등록하세요 (집 IP가 바뀌면 다시 등록)');
  if (code === 'edge-blocked') return new TossError('blocked', '토스증권이 이 연결을 막았습니다 (edge-blocked)');
  if (code === 'invalid_client') return new TossError('creds', '키(client_id, client_secret)가 맞지 않습니다. 앞뒤 공백 없이 다시 넣어 보세요');
  if (code === 'token-revoked') return new TossError('revoked', '다른 곳에서 같은 키로 토큰을 새로 발급해 이 컴퓨터의 토큰이 취소되었습니다');
  if (status === 401) return new TossError('auth', '토스증권 인증에 실패했습니다');
  if (status === 403) return new TossError('forbidden', '토스증권이 이 요청을 허용하지 않았습니다');
  if (status === 429) return new TossError('rate', '요청이 너무 많아 잠시 쉽니다');
  if (status >= 500) return new TossError('server', '토스증권 서버가 응답하지 못했습니다');
  return new TossError('other', `토스증권이 답하지 못했습니다 (HTTP ${Number.isInteger(status) ? status : '?'})`);
}

// ---------------------------------------------------------------- small helpers
const DECIMAL = /^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/; // plain decimal text only: not '0x10', not ' ', not '[7]'
const num = v => { if (typeof v === 'number') return Number.isFinite(v) ? v : null; if (typeof v === 'string' && DECIMAL.test(v)) { const n = Number(v); return Number.isFinite(n) ? n : null; } return null; };
const seqOf = v => { const n = num(v); return Number.isInteger(n) && n >= 0 ? n : null; };
const str = (v, max = 60) => (typeof v === 'string' && v.length <= max && !/[\u0000-\u001f<>]/.test(v) ? v : null);
const sym = v => (typeof v === 'string' && /^[A-Za-z0-9.\-]{1,20}$/.test(v) ? v : null);
const time = v => (typeof v === 'string' && /^\d{4}-\d\d-\d\dT[0-9:.+\-Z]{5,40}$/.test(v) && Number.isFinite(Date.parse(v)) ? v : null);
const cur = v => (v === 'KRW' || v === 'USD' ? v : null);
const side = v => (v === 'BUY' || v === 'SELL' ? v : null);
const pair = o => ({ krw: num(o?.krw), usd: num(o?.usd) });
export const isKrSymbol = s => /^[0-9][0-9A-Z]{5}$/.test(s);

/** The same call made twice within `ttl` ms shares one answer; calls in flight share one request. */
function memo(now) {
  const m = new Map();
  const run = (key, ttl, fn) => {
    const hit = m.get(key);
    if (hit && (hit.pending || hit.at + ttl > now())) return hit.pending ?? Promise.resolve(hit.value);
    const entry = { at: now(), pending: null };
    entry.pending = fn().then(v => { entry.value = v; entry.at = now(); entry.pending = null; return v; }, e => { if (m.get(key) === entry) m.delete(key); throw e; });
    m.set(key, entry);
    return entry.pending;
  };
  run.clear = () => m.clear(); // pending ones too: when they finish they see they are no longer in the map and are not kept
  run.forget = key => { const e = m.get(key); if (e && !e.pending) m.delete(key); };
  run.drop = key => { m.delete(key); }; // also one still on its way: its answer reaches its caller but is not kept
  return run;
}


// ---------------------------------------------------------------- candle units
// Toss serves two units only: '1m' and '1d' (GET /api/v1/candles). The other units are built here by merging them, the way an app does:
//   3/5/10/15/30/60-minute bars from the 1-minute bars (buckets start at the market's regular open: KR 09:00, US 09:30, exchange local time),
//   weekly (Monday-based) and monthly bars from the daily bars.
export const CANDLE_UNITS = ['1m', '3m', '5m', '10m', '15m', '30m', '60m', '1d', '1w', '1M'];
const MINUTE_UNIT = { '1m': 1, '3m': 3, '5m': 5, '10m': 10, '15m': 15, '30m': 30, '60m': 60 };
const OPEN = { KR: { tz: 'Asia/Seoul', min: 9 * 60 }, US: { tz: 'America/New_York', min: 9 * 60 + 30 } };
const SESSION_MIN = 390; // regular session: KR 09:00-15:30, US 09:30-16:00
const tzFormats = {};
function localClock(ms, tz) {
  const f = (tzFormats[tz] ??= new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }));
  const p = Object.fromEntries(f.formatToParts(new Date(ms)).map(x => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, min: Number(p.hour) * 60 + Number(p.minute) };
}
const sumVol = rows => { const v = rows.map(r => r.v).filter(x => typeof x === 'number'); return v.length ? v.reduce((a, b) => a + b, 0) : null; };
function merge(rows) { // rows oldest first: open of the first, close of the last, extremes of all, volume summed, stamped with the last member's time
  return { t: rows.at(-1).t, o: rows[0].o, h: Math.max(...rows.map(r => r.h)), l: Math.min(...rows.map(r => r.l)), c: rows.at(-1).c, v: sumVol(rows) };
}
function groupBy(rows, keyOf) {
  const out = []; let key = null, cur = [];
  for (const r of rows) { const k = keyOf(r); if (k !== key && cur.length) { out.push(merge(cur)); cur = []; } key = k; cur.push(r); }
  if (cur.length) out.push(merge(cur));
  return out;
}
/** 1-minute bars (oldest first; a bar's time is its END) -> N-minute bars. The first and the last bar of a day may be partial. */
export function mergeMinutes(rows, n, market) {
  const o = OPEN[market] ?? OPEN.KR;
  return groupBy(rows, r => {
    const c = localClock(Date.parse(r.t) - 60_000, o.tz);
    let off = c.min - o.min;
    if (off === SESSION_MIN) off = SESSION_MIN - 1; // the print at exactly the closing time (closing auction) belongs to the last bucket, not to a one-minute bucket of its own
    return `${c.date}|${Math.floor(off / n)}`;
  });
}
/** Daily bars (oldest first, time = the trading day at local midnight) -> weekly ('1w') or monthly ('1M') bars. */
export function mergeDays(rows, unit, market = 'KR') {
  const tz = (OPEN[market] ?? OPEN.KR).tz;
  // the date is the one written in the stamp; a stamp in UTC is first read on the exchange's clock (a Korean midnight is 15:00Z of the day before)
  const dateOf = r => (/(Z|[+-]00:?00)$/.test(r.t) ? localClock(Date.parse(r.t), tz).date : r.t.slice(0, 10));
  const week = date => { const [y, m, d] = date.split('-').map(Number); const t = new Date(Date.UTC(y, m - 1, d)); t.setUTCDate(t.getUTCDate() - ((t.getUTCDay() + 6) % 7)); return t.toISOString().slice(0, 10); };
  return groupBy(rows, r => (unit === '1M' ? dateOf(r).slice(0, 7) : week(dateOf(r))));
}

/** `deps`: { creds(), fetchFn, now(), sleep(ms), WebSocketCtor, wsUrl, base } so tests replace the network, the clock and the key. */
export function createToss({ keyFile = null, creds = () => keychainCreds(process.platform, keyFile), saveCreds = (id, secret) => saveKeychainCreds(id, secret, { file: keyFile }), deleteCreds = () => deleteKeychainCreds({ file: keyFile }), fetchFn = fetch, now = () => Date.now(), sleep = ms => new Promise(r => setTimeout(r, ms)), WebSocketCtor = globalThis.WebSocket, wsUrl = TOSS_WS, base = TOSS_BASE, accountSeq = async () => null, setTimer = setTimeout, clearTimer = clearTimeout } = {}) {
  const cache = memo(now);

  // ---- one request at a time per rate-limit group, spaced so the published limits are kept
  const nextAt = {};
  async function gate(group) {
    const t = now();
    const at = Math.max(t, nextAt[group] ?? 0);
    nextAt[group] = at + (GAP_MS[group] ?? GAP_MS.OTHER);
    if (at > t) await sleep(at - t);
  }

  // ---- the token: one at a time, in memory only
  let token = null; // { value, exp }
  let issuing = null;
  let revokes = []; // times of recent "someone else issued a token" cancellations
  let cooldownUntil = 0;
  let creds_ = null;
  let connecting = false;
  let epoch = 0; // bumped when the key is deleted, replaced or the page locks: work that started before that must not store anything
  const stale = ep => { if (ep !== epoch) throw new TossError('nokey', '토스증권 키가 없습니다'); };
  async function getCreds() { creds_ = await creds(); return creds_; }

  async function issue(given = null) {
    if (now() < cooldownUntil) throw new TossError('revoked', '같은 키로 토큰을 발급하는 프로그램이 둘 이상이라 서로 끊고 있습니다. 한 곳에서만 쓰세요 (몇 분 뒤 다시 시도)');
    const ep = epoch;
    const c = given ?? await getCreds();
    stale(ep);
    if (!c) throw new TossError('nokey', '토스증권 키가 없습니다');
    await gate('AUTH');
    let res;
    try {
      res = await fetchFn(`${base}/oauth2/token`, {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(10000),
        headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
        body: new URLSearchParams({ grant_type: 'client_credentials', client_id: c.id, client_secret: c.secret }).toString(),
      });
    } catch { throw new TossError('network', '토스증권에 연결하지 못했습니다'); }
    const body = await readJson(res);
    stale(ep);
    if (!res.ok) throw problemFor(res.status, codeOf(body) ?? (body?.error === 'invalid_client' ? 'invalid_client' : null));
    const value = body?.access_token;
    if (typeof value !== 'string' || !/^[\x21-\x7e]{10,4000}$/.test(value)) throw new TossError('other', '토스증권이 토큰을 주지 않았습니다');
    const secs = num(body.expires_in);
    token = { value, exp: now() + (secs && secs > 120 ? secs - 60 : 60) * 1000 };
    return token;
  }
  function accessToken() {
    if (token && token.exp > now()) return Promise.resolve(token);
    if (!issuing) issuing = issue().finally(() => { issuing = null; });
    return issuing;
  }
  function noteRevoked() {
    token = null;
    revokes = revokes.filter(t => now() - t < 60_000).concat(now());
    if (revokes.length >= 2) cooldownUntil = now() + 5 * 60_000; // two cancellations within a minute: someone else is issuing too; stop fighting
  }

  async function readJson(res) {
    try {
      const text = await res.text();
      if (text.length > MAX_BODY) return null;
      return JSON.parse(text);
    } catch { return null; }
  }

  /** GET one of READ_PATHS. Returns the `result` field. */
  async function get(path, { query = {}, account = null } = {}) {
    if (!READ_PATHS.has(path)) throw new Error('이 주소는 허용되지 않습니다'); // an unknown path is a programming error, never a request
    const ep = epoch;
    for (let attempt = 0; attempt < 2; attempt++) {
      await gate(GROUP[path] ?? 'OTHER'); // the retry is a second request of the same group: it waits its turn too
      const t = await accessToken();
      const qs = new URLSearchParams(Object.entries(query).filter(([, v]) => v !== undefined && v !== null).map(([k, v]) => [k, String(v)])).toString();
      const headers = { authorization: `Bearer ${t.value}`, accept: 'application/json' };
      if (account != null) headers['x-tossinvest-account'] = String(account);
      let res;
      try { res = await fetchFn(`${base}${path}${qs ? `?${qs}` : ''}`, { method: 'GET', redirect: 'error', headers, signal: AbortSignal.timeout(10000) }); }
      catch { throw new TossError('network', '토스증권에 연결하지 못했습니다'); }
      if (res.ok) { const body = await readJson(res); stale(ep); return body?.result ?? null; }
      const code = codeOf(await readJson(res));
      stale(ep);
      const mine = token && token.value === t.value; // only the token that failed is replaced: a newer one (made by a parallel call) is kept, or the calls would cancel each other's tokens
      if (res.status === 401 && attempt === 0 && (code === 'expired-token' || code === 'token-revoked' || code === 'invalid_token' || code === 'invalid-token')) {
        if (mine) { if (code === 'token-revoked') noteRevoked(); else token = null; }
        continue; // one retry with the current token
      }
      if (res.status === 401 && code === 'token-revoked' && mine) noteRevoked();
      throw problemFor(res.status, code);
    }
    throw new TossError('auth', '토스증권 인증에 실패했습니다');
  }

  // ---------------------------------------------------------------- the account
  async function pickAccount() {
    const list = await cache('accounts', 60_000, () => get('/api/v1/accounts'));
    const accts = (Array.isArray(list) ? list : []).filter(a => seqOf(a?.accountSeq) !== null);
    if (!accts.length) throw new TossError('noaccount', '토스증권 계좌를 찾지 못했습니다');
    const want = await accountSeq();
    const a = accts.find(x => Number(x.accountSeq) === want) ?? accts.find(x => x.accountType === 'BROKERAGE') ?? accts[0];
    return { seq: Number(a.accountSeq), type: typeof a.accountType === 'string' && /^[A-Z_]{1,30}$/.test(a.accountType) ? a.accountType : 'UNKNOWN' };
  }

  const holdingRow = h => ({
    symbol: sym(h?.symbol), name: str(h?.name), market: h?.marketCountry === 'KR' || h?.marketCountry === 'US' ? h.marketCountry : null, currency: cur(h?.currency),
    quantity: num(h?.quantity), lastPrice: num(h?.lastPrice), avgPrice: num(h?.averagePurchasePrice),
    value: num(h?.marketValue?.amount), cost: num(h?.marketValue?.purchaseAmount),
    pl: num(h?.profitLoss?.amount), plRate: num(h?.profitLoss?.rate), dayPl: num(h?.dailyProfitLoss?.amount), dayRate: num(h?.dailyProfitLoss?.rate),
  });
  const orderRow = o => ({
    symbol: sym(o?.symbol), side: side(o?.side), status: typeof o?.status === 'string' && /^[A-Z_]{1,24}$/.test(o.status) ? o.status : null,
    type: typeof o?.orderType === 'string' && /^[A-Z_]{1,24}$/.test(o.orderType) ? o.orderType : null, price: num(o?.price), quantity: num(o?.quantity), currency: cur(o?.currency),
    filled: num(o?.execution?.filledQuantity), at: time(o?.orderedAt),
  });

  /** Holdings, cash and open orders. Shown on this computer's screen only; nothing here is stored. */
  function account() {
    return cache('account', 8000, async () => {
      const a = await pickAccount();
      const [h, krw, usd, open] = await Promise.all([
        get('/api/v1/holdings', { account: a.seq }),
        get('/api/v1/buying-power', { account: a.seq, query: { currency: 'KRW' } }).catch(e => (e.kind === 'network' ? Promise.reject(e) : null)),
        get('/api/v1/buying-power', { account: a.seq, query: { currency: 'USD' } }).catch(e => (e.kind === 'network' ? Promise.reject(e) : null)),
        get('/api/v1/orders', { account: a.seq, query: { status: 'OPEN' } }).catch(e => (e.kind === 'network' ? Promise.reject(e) : null)),
      ]);
      const items = (Array.isArray(h?.items) ? h.items : []).slice(0, 100).map(holdingRow).filter(r => r.symbol);
      return {
        accountType: a.type, accountSeq: a.seq, // accountSeq is a small index (1, 2…), not the account number
        totals: { cost: pair(h?.totalPurchaseAmount), value: pair(h?.marketValue?.amount), pl: pair(h?.profitLoss?.amount), plRate: num(h?.profitLoss?.rate), dayPl: pair(h?.dailyProfitLoss?.amount), dayRate: num(h?.dailyProfitLoss?.rate) },
        cash: { krw: num(krw?.cashBuyingPower), usd: num(usd?.cashBuyingPower) },
        items,
        openOrders: (Array.isArray(open?.orders) ? open.orders : []).slice(0, 50).map(orderRow),
      };
    });
  }

  // ---------------------------------------------------------------- the money flow
  const nameBook = new Map(); // symbol -> name, looked up once
  async function names(symbols) {
    const list = [...new Set(symbols.filter(Boolean))];
    const missing = list.filter(x => !nameBook.has(x)).slice(0, 200);
    if (missing.length) {
      const res = await get('/api/v1/stocks', { query: { symbols: missing.join(',') } }).catch(() => []);
      for (const x of Array.isArray(res) ? res : []) { const k = sym(x?.symbol), n = str(x?.name); if (k && n) nameBook.set(k, n); }
      while (nameBook.size > 3000) nameBook.delete(nameBook.keys().next().value);
    }
    return Object.fromEntries(list.filter(x => nameBook.has(x)).map(x => [x, nameBook.get(x)]));
  }
  const rankRows = (rows, key, nm) => (Array.isArray(rows) ? rows : []).slice(0, 5).map(r => ({ rank: num(r?.rank), symbol: sym(r?.symbol), name: nm[sym(r?.symbol)] ?? null, amount: num(r?.[key]) })).filter(r => r.symbol);

  function flow() {
    return cache('flow', 60_000, async () => {
      const [inv, sectors, idx] = await Promise.allSettled([
        get('/api/v1/rankings/investor-trading', { query: { count: 5 } }),
        get('/api/v1/sectors/rankings', { query: { type: 'TOP_GAINERS', marketCountry: 'KR', duration: '1d' } }),
        get('/api/v1/market-indicators/prices', { query: { symbols: 'KOSPI,KOSDAQ' } }),
      ]);
      const fatal = [inv, sectors, idx].find(x => x.status === 'rejected' && FATAL.has(x.reason?.kind)) ?? ([inv, sectors, idx].every(x => x.status === 'rejected') ? inv : null); // all three failed: that is a failure, not an empty page
      if (fatal) throw fatal.reason;
      const invOk = inv.status === 'fulfilled' ? inv.value : null;
      const wanted = [];
      for (const k of ['foreigner', 'institution', 'individual']) for (const l of ['netBuyRankings', 'netSellRankings']) for (const r of (invOk?.[k]?.[l] ?? []).slice(0, 5)) wanted.push(sym(r?.symbol));
      const nm = await names(wanted);
      const investors = {};
      for (const k of ['foreigner', 'institution', 'individual']) {
        const g = invOk?.[k];
        investors[k] = g ? { at: time(g.rankedAt), buy: rankRows(g.netBuyRankings, 'netBuyAmount', nm), sell: rankRows(g.netSellRankings, 'netSellAmount', nm) } : null;
      }
      return {
        investors,
        sectors: sectors.status === 'fulfilled' ? (Array.isArray(sectors.value?.rankings) ? sectors.value.rankings : []).slice(0, 6).map(r => ({ rank: num(r?.rank), name: str(r?.name), changeRate: num(r?.changeRate), amount: num(r?.tradingAmount) })).filter(r => r.name) : [],
        indices: idx.status === 'fulfilled' ? (Array.isArray(idx.value) ? idx.value : []).slice(0, 4).map(r => ({ symbol: sym(r?.symbol), price: num(r?.lastPrice), at: time(r?.timestamp) })).filter(r => r.symbol) : [],
        problems: [inv, sectors, idx].filter(x => x.status === 'rejected').length,
      };
    });
  }


  // ---------------------------------------------------------------- candles (OHLCV) for the chart; spec: GET /api/v1/candles, newest first, at most 200 per call
  const candleRow = r => ({ t: time(r?.timestamp), o: num(r?.openPrice), h: num(r?.highPrice), l: num(r?.lowPrice), c: num(r?.closePrice), v: num(r?.volume) });
  const candleOk = r => r.t && [r.o, r.h, r.l, r.c].every(x => x !== null && x > 0) && r.h >= r.l && r.o <= r.h && r.o >= r.l && r.c <= r.h && r.c >= r.l;
  const candleRefused = e => (e instanceof TossError && e.kind === 'other' ? new TossError('other', '이 종목의 봉을 받지 못했습니다 (종목 코드를 확인하세요. 1분봉은 일부 종목에서 지원되지 않을 수 있습니다)') : e);
  /** Up to `need` bars of one native unit ('1m' or '1d'), following the spec's `nextBefore` page by page (at most 200 per call, 13 calls). Oldest first.
   *  `min` (default `need`): the bars that must arrive for the answer to count as complete. Bars beyond `min` are a bonus: running out of time or a failing page after `min` bars is not "partial". */
  async function candlePages(code, unit, need, min = need) {
    const byTime = new Map(); let before = null, currency = null, complete = false, partial = false;
    const t0 = now();
    for (let page = 0; page < 13 && byTime.size < need; page++) {
      if (page > 0 && now() - t0 > (byTime.size >= min ? 8_000 : 12_000)) { partial = byTime.size < min; break; } // the caller (relay 25 s, page 20 s) must not run out first: show what is gathered (the bonus bars only get 8 s)
      let res;
      try { res = await get('/api/v1/candles', { query: { symbol: code, interval: unit, count: Math.min(200, need - byTime.size + (before ? 1 : 0)), before } }); } catch (e) {
        if (page === 0) throw candleRefused(e);
        if (e instanceof TossError && FATAL.has(e.kind) && e.kind !== 'network') throw e; // the key is gone: not a short history
        partial = byTime.size < min; break; // a later page failed (a timeout included): the bars gathered so far are shown
      }
      const before0 = byTime.size;
      for (const raw of (Array.isArray(res?.candles) ? res.candles : []).slice(0, 200)) { const r = candleRow(raw); if (candleOk(r) && !byTime.has(Date.parse(r.t))) byTime.set(Date.parse(r.t), r); }
      currency ??= cur(res?.candles?.[0]?.currency);
      const next = time(res?.nextBefore);
      if (!next) { complete = true; break; } // the history starts here
      if (byTime.size === before0 || next === before) break; // a page with nothing new, or the same cursor again: never loop
      before = next;
    }
    return { rows: [...byTime.entries()].sort((a, b) => a[0] - b[0]).map(e => e[1]), currency, complete, partial };
  }
  /** { symbol, interval, currency, candles: [{ t, o, h, l, c, v }] } oldest first, the latest `count` bars. Market data only: nothing of the account.
   *  Units: see CANDLE_UNITS. The minute and the week/month units are merged here from Toss's 1-minute and daily bars. */
  const candleKeys = new Set();
  function candles({ symbol, interval = '1d', count = 100 } = {}) {
    const code = sym(symbol)?.toUpperCase() ?? null, iv = CANDLE_UNITS.includes(interval) ? interval : null;
    if (!code || !iv) return Promise.reject(new TossError('other', '종목 코드나 봉 단위가 올바르지 않습니다'));
    const n = Number.isInteger(count) ? Math.min(200, Math.max(1, count)) : 100;
    const key = `candles:${code}:${iv}:${n}`;
    candleKeys.delete(key); candleKeys.add(key);
    while (candleKeys.size > 40) { const old = candleKeys.values().next().value; candleKeys.delete(old); cache.drop(old); } // the memo does not grow with every symbol ever looked at
    const minutes = MINUTE_UNIT[iv] ?? null;
    return cache(key, minutes ? 30_000 : 300_000, async () => {
      // how many native bars the asked number of merged bars needs (a 1-minute call carries at most 200, so a few calls: capped at 1,000 minutes / 1,200 days)
      // (one bucket more than asked: when the history is cut by the cap the oldest bucket is only partly filled and is dropped)
      const native = minutes ? '1m' : '1d', need = minutes ? Math.min(1000, (n + 1) * minutes) : Math.min(1200, iv === '1w' ? (n + 1) * 5 : iv === '1M' ? (n + 1) * 22 : n);
      const { rows, currency, complete, partial } = await candlePages(code, native, need);
      const market = isKrSymbol(code) ? 'KR' : 'US', isMerged = (minutes && minutes > 1) || iv === '1w' || iv === '1M';
      const merged = minutes && minutes > 1 ? mergeMinutes(rows, minutes, market) : iv === '1w' || iv === '1M' ? mergeDays(rows, iv, market) : rows;
      if (isMerged && !complete && merged.length > 1) merged.shift(); // older history exists but was not fetched: the first bucket has missing bars
      if (partial) cache.drop(key); // a cut-short answer is shown once, never kept for the next 30 s / 5 min
      return { symbol: code, interval: iv, currency, candles: merged.slice(-n) };
    });
  }

  /** Up to ~1,000 daily bars (Toss gives at most 1,200 days) for the moving-average backtest: market data only, oldest first. */
  const DAILY_NEED = 2500;
  function dailyHistory({ symbol } = {}) {
    const code = sym(symbol)?.toUpperCase() ?? null;
    if (!code) return Promise.reject(new TossError('other', '종목 코드가 올바르지 않습니다'));
    const key = `daily:${code}`;
    candleKeys.delete(key); candleKeys.add(key);
    while (candleKeys.size > 40) { const old = candleKeys.values().next().value; candleKeys.delete(old); cache.drop(old); }
    return cache(key, 300_000, async () => {
      const { rows, currency, partial } = await candlePages(code, '1d', DAILY_NEED, 1000); // 1000 bars (about 4 years) must arrive; up to 2500 (about 10 years) when time allows: the 고점 빗각 starts at a top that can be 5 years old
      if (partial) cache.drop(key);
      return { symbol: code, currency, candles: rows, partial: partial === true };
    });
  }

  // ---------------------------------------------------------------- market hours and the exchange rate
  const windowsOf = d => {
    const out = [];
    const add = (name, w) => { if (w && time(w.startTime) && time(w.endTime)) out.push({ name, start: Date.parse(w.startTime), end: Date.parse(w.endTime) }); };
    if (d?.integrated) { add('프리마켓', d.integrated.preMarket); add('정규장', d.integrated.regularMarket); add('시간외', d.integrated.afterMarket); }
    add('주간거래', d?.dayMarket); add('프리마켓', d?.preMarket); add('정규장', d?.regularMarket); add('애프터마켓', d?.afterMarket);
    return out;
  };
  /** { state: '정규장' | … | '닫힘', nextAt, nextName } from the calendar (today, the day before and the day after). */
  function sessionAt(cal, t) {
    const all = ['previousBusinessDay', 'today', 'nextBusinessDay'].flatMap(k => windowsOf(cal?.[k]));
    const in_ = all.find(w => t >= w.start && t < w.end);
    const next = all.filter(w => w.start > t).sort((a, b) => a.start - b.start)[0];
    return { state: in_ ? in_.name : '닫힘', nextAt: next ? new Date(next.start).toISOString() : null, nextName: next?.name ?? null };
  }
  function market() {
    return cache('market', 60_000, async () => {
      const [fx, kr, us] = await Promise.allSettled([
        get('/api/v1/exchange-rate', { query: { baseCurrency: 'USD', quoteCurrency: 'KRW' } }),
        get('/api/v1/market-calendar/KR'),
        get('/api/v1/market-calendar/US'),
      ]);
      const fatal = [fx, kr, us].find(x => x.status === 'rejected' && FATAL.has(x.reason?.kind)) ?? ([fx, kr, us].every(x => x.status === 'rejected') ? fx : null);
      if (fatal) throw fatal.reason;
      const t = now();
      return {
        fx: fx.status === 'fulfilled' && fx.value ? { rate: num(fx.value.rate), change: fx.value.rateChangeType === 'UP' || fx.value.rateChangeType === 'DOWN' ? fx.value.rateChangeType : null, at: time(fx.value.validFrom) } : null,
        kr: kr.status === 'fulfilled' ? sessionAt(kr.value, t) : null,
        us: us.status === 'fulfilled' ? sessionAt(us.value, t) : null,
      };
    });
  }

  // ---------------------------------------------------------------- real time (WebSocket): prices, order books, and this account's order events
  const live = { ws: null, timer: null, ping: null, idle: null, state: 'off', problem: null, attempt: 0, declared: '', want: { kr: [], us: [], book: [], seq: null }, prices: {}, books: {}, events: [], stopped: true, gen: 0, tokenValue: null, openedAt: 0 };
  const MAX_TRADE = 60, MAX_BOOK = 10, MAX_EVENTS = 30;

  function declaration() {
    const arr = [{ id: 'jh' }];
    if (live.want.kr.length) arr.push({ type: 'trade:kr', codes: live.want.kr });
    if (live.want.us.length) arr.push({ type: 'trade:us', codes: live.want.us });
    const bk = live.want.book.filter(isKrSymbol), bu = live.want.book.filter(s => !isKrSymbol(s));
    if (bk.length) arr.push({ type: 'orderbook:kr', codes: bk });
    if (bu.length) arr.push({ type: 'orderbook:us', codes: bu });
    if (live.want.seq != null) arr.push({ type: 'personal:order', codes: [String(live.want.seq)] });
    return arr;
  }
  function declare() {
    if (!live.ws || live.state !== 'open') return;
    const d = JSON.stringify(declaration());
    if (d === live.declared) return;
    live.declared = d;
    try { live.ws.send(d); } catch { /* the close handler reconnects */ }
  }
  function frame(raw) {
    if (typeof raw !== 'string' || raw.length > MAX_WS_FRAME) return;
    let m; try { m = JSON.parse(raw); } catch { return; }
    if (m?.type === 'message' && typeof m.topic === 'string') {
      const [kind, a, b] = m.topic.split(':');
      const d = m.data;
      if (kind === 'trade' && sym(b) && d) { const p = num(d.price); if (p != null) live.prices[b] = { price: p, volume: num(d.volume), currency: cur(d.currency), at: time(d.timestamp) }; }
      else if (kind === 'orderbook' && sym(b) && d) {
        const top = x => (Array.isArray(x) && x[0] ? { price: num(x[0].price), volume: num(x[0].volume) } : null);
        live.books[b] = { ask: top(d.asks), bid: top(d.bids), at: time(d.timestamp) };
      } else if (kind === 'personal' && a === 'order' && d?.order) {
        const o = d.order;
        live.events.unshift({ event: typeof d.event === 'string' && /^[A-Z_]{1,24}$/.test(d.event) ? d.event : null, ...orderRow(o), avgFill: num(o?.execution?.averageFilledPrice) });
        live.events.length = Math.min(live.events.length, MAX_EVENTS);
        cache.forget('account'); // an order event changes the account: the next look at it is fresh
      }
    } else if (m?.type === 'error') {
      const code = m?.error?.code;
      if (code === 'auth-revoked') { if (token && token.value === live.tokenValue) token = null; /* it also happens on expiry or a removed IP, so it is not counted as another program */ live.problem = '토큰이 취소되어 다시 연결합니다'; }
      else if (typeof code === 'string' && /^[a-z-]{1,30}$/.test(code)) live.problem = `실시간 연결 오류 (${code})`;
    }
  }
  async function connect() {
    if (live.stopped || live.state === 'connecting' || live.state === 'open') return;
    if (typeof WebSocketCtor !== 'function') { live.state = 'off'; live.problem = '이 Node 버전에는 실시간 연결이 없습니다'; return; }
    live.state = 'connecting';
    const gen = live.gen; // a stop (or stop + restart) while waiting for the token makes this attempt stale
    let t;
    try { t = await accessToken(); }
    catch (e) { if (gen !== live.gen) return; live.state = 'closed'; live.problem = e.message; schedule(); return; }
    if (gen !== live.gen || live.stopped) return;
    live.tokenValue = t.value;
    let ws;
    try { ws = new WebSocketCtor(wsUrl, { headers: { authorization: `Bearer ${t.value}` } }); }
    catch { live.state = 'closed'; live.problem = '실시간 연결을 만들지 못했습니다'; schedule(); return; }
    live.ws = ws;
    ws.addEventListener('open', () => {
      if (live.ws !== ws) return;
      live.state = 'open'; live.openedAt = now(); live.problem = null; live.declared = '';
      declare();
      clearTimer(live.ping);
      live.ping = setTimer(function tick() { try { ws.send('PING'); } catch { /* closing */ } live.ping = setTimer(tick, 60_000); live.ping.unref?.(); }, 60_000);
      live.ping.unref?.();
    });
    ws.addEventListener('message', ev => live.ws === ws && frame(typeof ev.data === 'string' ? ev.data : ''));
    const gone = ev => {
      if (live.ws !== ws) return;
      clearTimer(live.ping); live.ws = null; live.state = 'closed';
      try { ws.close(); } catch { /* already closed */ }
      if (live.openedAt && now() - live.openedAt >= 30_000) live.attempt = 0; // only a connection that held counts as healthy
      live.openedAt = 0;
      if (ev?.type === 'error' && !live.problem) live.problem = '실시간 연결이 끊어졌습니다';
      if (!live.stopped) schedule();
    };
    ws.addEventListener('close', gone);
    ws.addEventListener('error', gone);
  }
  function schedule() {
    if (live.stopped || live.timer) return;
    const wait = Math.min(60_000, 1000 * 2 ** Math.min(live.attempt++, 6)) * (0.75 + Math.random() * 0.5);
    live.timer = setTimer(() => { live.timer = null; connect(); }, wait);
    live.timer.unref?.();
  }
  function stopLive() {
    live.stopped = true; clearTimer(live.timer); clearTimer(live.ping); clearTimer(live.idle); live.timer = live.ping = live.idle = null;
    try { live.ws?.close(); } catch { /* already closed */ }
    live.ws = null; live.state = 'off'; live.declared = ''; live.gen++; live.openedAt = 0;
    live.prices = {}; live.books = {};
  }

  /** Looking at the real-time view starts the connection; five minutes without a look closes it (the account has 2 connection slots). */
  function liveView({ kr = [], us = [], book = [], seq = null } = {}) {
    const clean = a => [...new Set((a ?? []).filter(s => typeof s === 'string' && sym(s)))];
    const sq = Number.isInteger(seq) && seq >= 0 ? seq : null;
    const bk = clean(book).slice(0, MAX_BOOK);
    let room = 100 - (sq != null ? 1 : 0) - bk.length; // one connection takes 100 codes in all (the account number counts)
    const k = clean(kr).slice(0, Math.min(MAX_TRADE, room)); room -= k.length;
    const u = clean(us).slice(0, Math.max(0, Math.min(MAX_TRADE, room)));
    live.want = { kr: k, us: u, book: bk, seq: sq };
    for (const o of [live.prices, live.books]) for (const key of Object.keys(o)) if (!k.includes(key) && !u.includes(key) && !bk.includes(key)) delete o[key];
    if (live.stopped) { live.stopped = false; live.attempt = 0; connect(); } else declare();
    clearTimer(live.idle);
    live.idle = setTimer(stopLive, 5 * 60_000); live.idle.unref?.();
    const own = new Set([...live.want.kr, ...live.want.us, ...live.want.book]);
    const pick = o => Object.fromEntries(Object.entries(o).filter(([k]) => own.has(k)));
    return { state: live.state, problem: live.problem, prices: pick(live.prices), books: pick(live.books), events: live.want.seq == null ? [] : live.events.slice(0, MAX_EVENTS) };
  }

  return {
    /** The key typed on the page: checked with a real token request first, kept only when Toss accepts it. */
    async connect(id, secret) {
      if (!validCred(id) || !validCred(secret)) throw new TossError('creds', '키 형식이 맞지 않습니다 (공백 없이 8자 이상). 앞뒤 공백 없이 다시 넣어 보세요');
      if (connecting) throw new TossError('other', '이미 확인하는 중입니다');
      connecting = true;
      const ep = epoch;
      try {
        cooldownUntil = 0; revokes = [];
        const before = token;
        const t = await issue({ id, secret }); // a wrong key or IP stops here and nothing is saved
        if (!(await saveCreds(id, secret))) { token = before; throw new TossError('other', '키를 키체인에 저장하고 확인하지 못했습니다 (키체인 접근을 확인하세요). 이전에 저장된 키가 있으면 그대로 두었습니다'); }
        if (ep !== epoch) { token = null; await deleteCreds(); throw new TossError('nokey', '키를 넣는 사이에 삭제 요청이 있어 저장하지 않았습니다'); } // a delete that ran meanwhile wins
        epoch++; token = t; cache.clear(); nameBook.clear(); // work started with the old key is dropped
        return { connected: true };
      } finally { connecting = false; }
    },
    /** Deletes the saved key and everything held in memory; says so when the key could not be removed. */
    async forget() {
      epoch++; stopLive(); token = null; issuing = null; revokes = []; cooldownUntil = 0; cache.clear(); nameBook.clear(); live.events = [];
      if (!(await deleteCreds())) throw new TossError('other', '저장된 키를 지우지 못했습니다 (키체인이 잠겨 있거나 같은 이름의 항목이 더 있을 수 있습니다). 키체인 접근 앱에서 jarvis-toss 항목을 지워 주세요');
    },
    /** The page was locked (logout): the connection and what it fetched go away, the saved key stays. */
    lock() { epoch++; stopLive(); token = null; issuing = null; cache.clear(); live.events = []; },
    status: async () => { const c = await creds().catch(() => null); return { hasKey: !!c }; },
    _get: get, // for tests: the allow-list guard
    account, flow, market, candles, dailyHistory, liveView, stopLive,
    _live: live, // for tests
  };
}

/** What the page shows for a failure (never the server's own words). */
// ---------------------------------------------------------------- hub <-> relay signatures (the hub and the relay prove to each other that they share the token)
export const relayHash = text => createHash('sha256').update(text ?? '').digest('hex');
export const relayMac = (token, ...parts) => createHmac('sha256', token).update(parts.join('\n')).digest('hex');
export const relayMacOk = (a, b) => typeof a === 'string' && typeof b === 'string' && a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

export function tossFailure(e) {
  if (e instanceof TossError) return { ok: false, kind: e.kind, error: e.message, hasKey: e.kind !== 'nokey' };
  return { ok: false, kind: 'other', error: '토스증권 정보를 가져오지 못했습니다', hasKey: true };
}
