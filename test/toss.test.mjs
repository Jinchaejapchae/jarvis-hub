import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createHash, randomBytes } from 'node:crypto';
import { READ_PATHS, TossError, createToss, isKrSymbol, keychainCreds, problemFor, tossFailure, saveKeychainCreds, deleteKeychainCreds, relayHash, relayMac, relayMacOk } from '../server/toss.mjs';
import { TOOLS } from '../server/mcp.mjs';
import { createRelay } from '../server/toss-relay.mjs';
import { createRemoteToss, createTossRouter, relayUrl } from '../server/toss-remote.mjs';

// ---- a fake Toss server built from the shapes in the official spec (openapi.tossinvest.com, v1.2.32)
const ID = 'tsck_live_testclientid123', SECRET = 's_testsecret_abcdefghijklmnop';
const ACCOUNT_NO = '12345678901';
const json = (status, body, headers = {}) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });
const HOLDINGS = { result: { totalPurchaseAmount: { krw: '6500000', usd: '1553' }, marketValue: { amount: { krw: '7200000', usd: '1785' } }, profitLoss: { amount: { krw: '700000', usd: '232' }, rate: '0.1179' }, dailyProfitLoss: { amount: { krw: '100000', usd: '25' }, rate: '0.0141' },
  items: [{ symbol: '005930', name: '삼성전자', marketCountry: 'KR', currency: 'KRW', quantity: '100', lastPrice: '72000', averagePurchasePrice: '65000', marketValue: { purchaseAmount: '6500000', amount: '7200000' }, profitLoss: { amount: '700000', rate: '0.1077' }, dailyProfitLoss: { amount: '100000', rate: '0.0141' } },
    { symbol: 'AAPL', name: '애플', marketCountry: 'US', currency: 'USD', quantity: '5', lastPrice: '243.26', averagePurchasePrice: '200', marketValue: { purchaseAmount: '1000', amount: '1216.3' }, profitLoss: { amount: '216.3', rate: '0.2163' }, dailyProfitLoss: { amount: '5', rate: '0.004' } }] } };
const INVESTORS = { result: Object.fromEntries(['foreigner', 'institution', 'individual'].map(k => [k, { rankedAt: '2026-10-20T15:41:19+09:00', netBuyRankings: [{ rank: 1, symbol: '005930', currency: 'KRW', netBuyAmount: '386487682000' }], netSellRankings: [{ rank: 1, symbol: '000660', currency: 'KRW', netSellAmount: '391201805000' }] }])) };
const STOCKS = { result: [{ symbol: '005930', name: '삼성전자' }, { symbol: '000660', name: 'SK하이닉스' }] };
const SECTORS = { result: { rankings: [{ rank: 1, sectorId: '100', name: '반도체', changeRate: '0.0179', tradingAmount: '2411000000000', currency: 'KRW' }] } };
const INDICES = { result: [{ symbol: 'KOSPI', timestamp: '2026-06-11T15:30:00+09:00', lastPrice: '2812.45' }, { symbol: 'KOSDAQ', timestamp: '2026-06-11T15:30:00+09:00', lastPrice: '845.32' }] };
const FX = { result: { baseCurrency: 'USD', quoteCurrency: 'KRW', rate: '1380.5', rateChangeType: 'UP', validFrom: '2026-03-25T09:30:00+09:00' } };
const day = (d, kind) => (kind === 'kr'
  ? { date: d, integrated: { preMarket: { startTime: `${d}T08:00:00+09:00`, endTime: `${d}T09:00:00+09:00` }, regularMarket: { startTime: `${d}T09:00:00+09:00`, endTime: `${d}T15:30:00+09:00` }, afterMarket: { startTime: `${d}T15:30:00+09:00`, endTime: `${d}T20:00:00+09:00` } } }
  : { date: d, dayMarket: null, preMarket: { startTime: `${d}T17:00:00+09:00`, endTime: `${d}T22:30:00+09:00` }, regularMarket: { startTime: `${d}T22:30:00+09:00`, endTime: `${d}T23:59:00+09:00` }, afterMarket: null });
const KR_CAL = { result: { previousBusinessDay: day('2026-03-24', 'kr'), today: day('2026-03-25', 'kr'), nextBusinessDay: day('2026-03-26', 'kr') } };
const US_CAL = { result: { previousBusinessDay: day('2026-03-24', 'us'), today: day('2026-03-25', 'us'), nextBusinessDay: day('2026-03-26', 'us') } };

function fakeServer(over = {}) {
  const calls = [];
  let issued = 0;
  const handler = async (url, init = {}) => {
    const u = new URL(url);
    calls.push({ method: init.method ?? 'GET', path: u.pathname, query: Object.fromEntries(u.searchParams), headers: init.headers ?? {}, body: init.body });
    if (over[u.pathname]) { const r = over[u.pathname](calls.at(-1), calls.length); if (r) return r; }
    if (u.pathname === '/oauth2/token') return json(200, { access_token: `tok-${++issued}-abcdefghij`, token_type: 'Bearer', expires_in: 3600 });
    const m = {
      '/api/v1/accounts': { result: [{ accountNo: ACCOUNT_NO, accountSeq: 1, accountType: 'BROKERAGE' }] },
      '/api/v1/holdings': HOLDINGS, '/api/v1/buying-power': { result: { currency: u.searchParams.get('currency'), cashBuyingPower: '5000000' } },
      '/api/v1/orders': { result: { orders: [{ orderId: 'x', symbol: '005930', side: 'BUY', orderType: 'LIMIT', status: 'PENDING', price: '70000', quantity: '10', currency: 'KRW', orderedAt: '2026-03-29T09:30:00+09:00', execution: { filledQuantity: '0' } }] } },
      '/api/v1/rankings/investor-trading': INVESTORS, '/api/v1/stocks': STOCKS, '/api/v1/sectors/rankings': SECTORS, '/api/v1/market-indicators/prices': INDICES,
      '/api/v1/exchange-rate': FX, '/api/v1/market-calendar/KR': KR_CAL, '/api/v1/market-calendar/US': US_CAL,
    }[u.pathname];
    return m ? json(200, m) : json(404, { error: { code: 'not-found', message: 'SERVER-TEXT' } });
  };
  return { handler, calls, issued: () => issued };
}
function make(over = {}, extra = {}) {
  const srv = fakeServer(over);
  let t = Date.parse('2026-03-25T10:00:00+09:00');
  const sleeps = [];
  const toss = createToss({ creds: async () => ({ id: ID, secret: SECRET }), fetchFn: srv.handler, now: () => t, sleep: async ms => { sleeps.push(ms); t += ms; }, ...extra });
  return { toss, srv, sleeps, tick: ms => { t += ms; }, clock: () => t };
}

// ---------------------------------------------------------------- read-only seal
test('nothing can be ordered: the allowed paths are all reads, and the program contains no order path', async () => {
  for (const p of READ_PATHS) assert.ok(!/orders\/|conditional|modify|cancel/.test(p), p);
  const { toss, srv } = make();
  await Promise.all([toss.account(), toss.flow(), toss.market()]);
  assert.ok(srv.calls.length > 8);
  for (const c of srv.calls) {
    if (c.path === '/oauth2/token') assert.equal(c.method, 'POST');
    else { assert.equal(c.method, 'GET'); assert.ok(READ_PATHS.has(c.path), c.path); }
  }
  assert.equal(srv.calls.filter(c => c.method !== 'GET').length, 1); // only the token request
});

test('a path outside the allowed list is refused before any request is made', async () => {
  const srv = fakeServer();
  const toss = createToss({ creds: async () => ({ id: ID, secret: SECRET }), fetchFn: srv.handler });
  // account() only uses allowed paths; reach the guard through a tampered holdings answer is impossible, so check the source of truth directly
  const src = await (await import('node:fs/promises')).readFile(new URL('../server/toss.mjs', import.meta.url), 'utf8');
  assert.ok(!/['"`]\/api\/v1\/(orders\/|conditional)/.test(src.replace(/\/\/.*$/gm, '')), 'no order path string in the program');
  assert.ok(!/method:\s*['"](POST|PUT|PATCH|DELETE)['"]/.test(src.replace(/\/\/.*$/gm, '').replace(/method: 'POST', redirect/, '')), 'only the token request is not a GET');
  assert.equal(srv.calls.length, 0);
  void toss;
});

// ---------------------------------------------------------------- token
test('the token request is the only one that carries the key; later calls carry the token; many calls share one token', async () => {
  const { toss, srv } = make();
  await Promise.all([toss.account(), toss.flow(), toss.market()]);
  const tokenCalls = srv.calls.filter(c => c.path === '/oauth2/token');
  assert.equal(tokenCalls.length, 1);
  assert.ok(String(tokenCalls[0].body).includes('grant_type=client_credentials') && String(tokenCalls[0].body).includes(SECRET));
  for (const c of srv.calls.filter(c => c.path !== '/oauth2/token')) {
    assert.match(c.headers.authorization, /^Bearer tok-1-/);
    assert.ok(!JSON.stringify(c.query).includes(SECRET) && !JSON.stringify(c.headers).includes(SECRET));
  }
});

test('an expired token is replaced once and the request retried; a second 401 is reported, not looped', async () => {
  let n = 0;
  const { toss, srv } = make({ '/api/v1/accounts': () => (++n === 1 ? json(401, { error: { code: 'expired-token', message: 'x' } }) : null) });
  const a = await toss.account();
  assert.equal(a.items.length, 2);
  assert.equal(srv.issued(), 2);
  const bad = make({ '/api/v1/accounts': () => json(401, { error: { code: 'expired-token' } }) });
  await assert.rejects(bad.toss.account(), e => e instanceof TossError);
  assert.ok(bad.srv.calls.filter(c => c.path === '/api/v1/accounts').length <= 2);
});

test('when another program keeps cancelling the token, it stops fighting and says so', async () => {
  const { toss, srv, tick } = make({ '/api/v1/accounts': () => json(401, { error: { code: 'token-revoked' } }) });
  await assert.rejects(toss.account());
  await assert.rejects(toss.account());
  const before = srv.issued();
  await assert.rejects(toss.account(), e => /둘 이상|서로 끊/.test(e.message));
  assert.equal(srv.issued(), before); // no new token while the cool-down lasts
  tick(6 * 60_000);
});

test('errors are in plain words and never repeat the server text, the key or the token', async () => {
  const cases = [
    [403, 'ip-not-allowed', /허용 IP/], [403, 'edge-blocked', /edge-blocked/], [429, 'rate-limit', /너무 많아/], [503, null, /서버/], [418, null, /HTTP 418/],
  ];
  for (const [status, code, re] of cases) {
    const { toss } = make({ '/api/v1/accounts': () => json(status, { error: { code, message: `LEAK ${SECRET} tok-1` } }) });
    const e = await toss.account().catch(x => x);
    assert.match(e.message, re);
    assert.ok(!/LEAK|tok-1|s_testsecret/.test(JSON.stringify(tossFailure(e))), 'no server text in the reply');
  }
  const wrong = make({ '/oauth2/token': () => json(401, { error: 'invalid_client', error_description: `bad ${SECRET}` }) });
  const e = await wrong.toss.account().catch(x => x);
  assert.match(e.message, /키/); assert.ok(!e.message.includes(SECRET));
  const net = createToss({ creds: async () => ({ id: ID, secret: SECRET }), fetchFn: async () => { throw new Error(`boom ${SECRET}`); } });
  const ne = await net.account().catch(x => x);
  assert.match(ne.message, /연결하지 못했습니다/); assert.ok(!ne.message.includes(SECRET));
  const none = createToss({ creds: async () => null, fetchFn: async () => { throw new Error('must not be called'); } });
  const e2 = await none.account().catch(x => x);
  assert.equal(e2.kind, 'nokey'); assert.equal(tossFailure(e2).hasKey, false);
  assert.equal(problemFor(401, 'token-revoked').kind, 'revoked');
});

test('a redirect is never followed (the token must not be sent to another host)', async () => {
  let opts;
  const toss = createToss({ creds: async () => ({ id: ID, secret: SECRET }), fetchFn: async (url, init) => { opts = init; return json(200, { access_token: 'tok-abcdefghijk', expires_in: 3600 }); } });
  await toss.account().catch(() => {});
  assert.equal(opts.redirect, 'error');
});

// ---------------------------------------------------------------- rate limits
test('calls to the 1-per-second account group are spaced by at least 1.1 s', async () => {
  const { toss, sleeps } = make();
  await toss._get('/api/v1/accounts');
  await toss._get('/api/v1/accounts');
  assert.ok(sleeps.some(ms => ms >= 1100), `waited ${sleeps}`);
});

test('a path outside the allowed list is refused with no request (guard exercised directly)', async () => {
  const { toss, srv } = make();
  for (const p of ['/api/v1/orders/abc/cancel', '/api/v1/orders/abc', '/oauth2/token', '//evil.example/x', '/api/v1/accounts/../orders']) await assert.rejects(toss._get(p), Error);
  assert.equal(srv.calls.length, 0);
});

test('two parallel calls that both get 401 end with at most two tokens and no "revoked" error', async () => {
  let n = 0;
  const { toss, srv } = make({ '/api/v1/accounts': () => (++n <= 1 ? json(401, { error: { code: 'expired-token' } }) : null), '/api/v1/prices': () => (n <= 1 ? null : null) });
  const [a, b] = await Promise.allSettled([toss.account(), toss.flow()]);
  assert.equal(a.status, 'fulfilled');
  assert.ok(srv.issued() <= 2, `tokens: ${srv.issued()}`);
  void b;
});

test('the token endpoint answering access_denied is explained as an IP problem, and flow does not hide it', async () => {
  const { toss } = make({ '/oauth2/token': () => json(403, { error: 'access_denied' }) });
  const e = await toss.account().catch(x => x);
  assert.match(e.message, /허용 IP/);
  const f = await toss.flow().catch(x => x);
  assert.ok(f instanceof TossError && /허용 IP/.test(f.message));
  const fb = make({ '/api/v1/rankings/investor-trading': () => json(403, { error: { code: 'forbidden' } }), '/api/v1/sectors/rankings': () => json(403, { error: { code: 'forbidden' } }), '/api/v1/market-indicators/prices': () => json(403, { error: { code: 'forbidden' } }) });
  await assert.rejects(fb.toss.flow(), TossError);
});

test('numbers are strict: hex, blanks, arrays and booleans are not numbers; the account index must be a whole number', async () => {
  const bad = { result: [{ accountNo: ACCOUNT_NO, accountSeq: '0x10', accountType: 'BROKERAGE' }, { accountNo: ACCOUNT_NO, accountSeq: [7], accountType: 'BROKERAGE' }, { accountNo: ACCOUNT_NO, accountSeq: ' ', accountType: 'BROKERAGE' }, { accountNo: ACCOUNT_NO, accountSeq: true }] };
  const { toss } = make({ '/api/v1/accounts': () => json(200, bad) });
  const e = await toss.account().catch(x => x);
  assert.ok(e instanceof TossError);
});

test('names are looked up once per symbol: a later flow refresh does not ask for them again', async () => {
  const { toss, srv, tick } = make();
  await toss.flow();
  const first = srv.calls.filter(c => c.path === '/api/v1/stocks').length;
  tick(120_000);
  await toss.flow();
  assert.equal(srv.calls.filter(c => c.path === '/api/v1/stocks').length, first);
});

test('a US session that crosses midnight (22:30 to 05:00 next day) is open at 02:00 KST', async () => {
  const cal = d => ({ date: d, dayMarket: null, preMarket: null, regularMarket: { startTime: `${d}T22:30:00+09:00`, endTime: `${nextDay(d)}T05:00:00+09:00` }, afterMarket: null });
  const nextDay = d => new Date(Date.parse(`${d}T00:00:00Z`) + 86400000).toISOString().slice(0, 10);
  const US = { result: { previousBusinessDay: cal('2026-03-24'), today: cal('2026-03-25'), nextBusinessDay: cal('2026-03-26') } };
  const { toss, tick, clock } = make({ '/api/v1/market-calendar/US': () => json(200, US) });
  tick(Date.parse('2026-03-26T02:00:00+09:00') - clock());
  const m = await toss.market();
  assert.notEqual(m.us?.state, '닫힘');
});

// ---------------------------------------------------------------- account
test('the account view: numbers parsed, no account number anywhere, the account is chosen by its index', async () => {
  const { toss, srv } = make();
  const a = await toss.account();
  const text = JSON.stringify(a);
  assert.ok(!text.includes(ACCOUNT_NO) && !/accountNo/.test(text), 'account number must not leave toss.mjs');
  assert.equal(a.items[0].symbol, '005930'); assert.equal(a.items[0].quantity, 100); assert.equal(a.items[0].plRate, 0.1077);
  assert.equal(a.items[1].market, 'US'); assert.equal(a.totals.value.krw, 7200000); assert.equal(a.cash.krw, 5000000); assert.equal(a.openOrders[0].side, 'BUY');
  const h = srv.calls.find(c => c.path === '/api/v1/holdings');
  assert.equal(h.headers['x-tossinvest-account'], '1');
  const before = srv.calls.length;
  await toss.account(); // within a few seconds the same answer is reused
  assert.equal(srv.calls.length, before);
});

test('odd answers are cut down: text fields are checked, rows are capped, numbers must be numbers', async () => {
  const items = Array.from({ length: 150 }, (_, i) => ({ symbol: `S${i}`, name: i === 0 ? '<img onerror=x>' : `n${i}`, marketCountry: 'KR', currency: 'EUR', quantity: 'abc', lastPrice: '1e400', averagePurchasePrice: '5' }));
  const { toss } = make({ '/api/v1/holdings': () => json(200, { result: { items } }) });
  const a = await toss.account();
  assert.equal(a.items.length, 100);
  assert.equal(a.items[0].name, null); assert.equal(a.items[0].currency, null); assert.equal(a.items[0].quantity, null); assert.equal(a.items[0].lastPrice, null);
  assert.equal(a.items[1].avgPrice, 5);
});

test('no account at all gives a clear message', async () => {
  const { toss } = make({ '/api/v1/accounts': () => json(200, { result: [] }) });
  await assert.rejects(toss.account(), /계좌를 찾지 못했습니다/);
});

// ---------------------------------------------------------------- flow and market
test('the flow view joins stock names, and one failing part does not blank the others', async () => {
  const { toss } = make({ '/api/v1/sectors/rankings': () => json(500, { error: { code: 'internal' } }) });
  const f = await toss.flow();
  assert.equal(f.investors.foreigner.buy[0].name, '삼성전자'); assert.equal(f.investors.foreigner.sell[0].name, 'SK하이닉스'); assert.equal(f.investors.foreigner.buy[0].amount, 386487682000);
  assert.deepEqual(f.sectors, []); assert.equal(f.indices[0].price, 2812.45); assert.equal(f.problems, 1);
});

test('a blocked key (IP not allowed) fails the whole flow view with that message', async () => {
  const { toss } = make({ '/api/v1/rankings/investor-trading': () => json(403, { error: { code: 'ip-not-allowed' } }) });
  await assert.rejects(toss.flow(), e => e.kind === 'ip');
});

test('market state: regular session, closed with the next opening, and a holiday (all windows null)', async () => {
  const a = make(); // 2026-03-25 10:00 KST
  const m = await a.toss.market();
  assert.equal(m.kr.state, '정규장'); assert.equal(m.us.state, '닫힘'); assert.match(m.us.nextAt, /^2026-03-25T08:00:00/); // 17:00 KST pre-market = 08:00Z
  assert.equal(m.fx.rate, 1380.5); assert.equal(m.fx.change, 'UP');
  const hol = make({ '/api/v1/market-calendar/KR': () => json(200, { result: { today: { date: '2026-05-05', integrated: null }, previousBusinessDay: { date: '2026-05-04', integrated: null }, nextBusinessDay: { date: '2026-05-06', integrated: null } } }) });
  const h = await hol.toss.market();
  assert.equal(h.kr.state, '닫힘'); assert.equal(h.kr.nextAt, null);
  const night = make({}, {}); night.tick(13 * 3600_000); // 23:00 KST
  const n = await night.toss.market();
  assert.equal(n.kr.state, '닫힘'); assert.equal(n.us.state, '정규장');
});

// ---------------------------------------------------------------- real time
class FakeWS {
  static all = [];
  constructor(url, opts) { this.url = url; this.opts = opts; this.sent = []; this.l = {}; this.closed = false; FakeWS.all.push(this); }
  addEventListener(t, f) { (this.l[t] ??= []).push(f); }
  send(x) { this.sent.push(x); }
  close() { this.closed = true; }
  emit(t, ev = {}) { for (const f of this.l[t] ?? []) f({ type: t, ...ev }); }
  say(obj) { this.emit('message', { data: typeof obj === 'string' ? obj : JSON.stringify(obj) }); }
}
function liveSetup() {
  FakeWS.all = [];
  const timers = [];
  const setTimer = (fn, ms) => { const t = { fn, ms, off: false, unref() { return this; } }; timers.push(t); return t; };
  const clearTimer = t => { if (t) t.off = true; };
  const ctx = make({}, { WebSocketCtor: FakeWS, setTimer, clearTimer });
  const flush = () => new Promise(r => setImmediate(r));
  return { ...ctx, timers, flush, active: () => timers.filter(t => !t.off) };
}

test('real time: connects with the token header, declares trades, books and the order channel, and keeps the data', async () => {
  const L = liveSetup();
  const first = L.toss.liveView({ kr: ['005930'], us: ['AAPL'], book: ['005930'], seq: 1 });
  assert.equal(first.state, 'connecting');
  await L.flush(); await L.flush();
  const ws = FakeWS.all[0];
  assert.match(ws.opts.headers.authorization, /^Bearer tok-1-/);
  assert.match(ws.url, /^wss:\/\/openapi-ws\.tossinvest\.com\/ws\/v1$/);
  ws.emit('open');
  const decl = JSON.parse(ws.sent[0]);
  assert.deepEqual(decl.slice(1), [{ type: 'trade:kr', codes: ['005930'] }, { type: 'trade:us', codes: ['AAPL'] }, { type: 'orderbook:kr', codes: ['005930'] }, { type: 'personal:order', codes: ['1'] }]);
  ws.say({ type: 'subscriptions', subscribed: ['trade:kr:005930'], rejected: [] });
  ws.say({ type: 'message', topic: 'trade:kr:005930', data: { price: '72100', volume: '8', timestamp: '2026-03-25T10:00:00.000+09:00', currency: 'KRW' } });
  ws.say({ type: 'message', topic: 'trade:us:AAPL', data: { price: '243.26', volume: '1', currency: 'USD' } });
  ws.say({ type: 'message', topic: 'trade:kr:999999', data: { price: '1' } }); // not asked for: never shown
  ws.say({ type: 'message', topic: 'orderbook:kr:005930', data: { asks: [{ price: '72200', volume: '5' }], bids: [{ price: '72100', volume: '10' }] } });
  ws.say({ type: 'message', topic: 'personal:order:1', data: { event: 'FILL', accountSeq: '1', order: { orderId: 'o', symbol: '005930', side: 'BUY', orderType: 'LIMIT', status: 'FILLED', price: '72000', quantity: '10', currency: 'KRW', orderedAt: '2026-03-25T10:00:00+09:00', execution: { filledQuantity: '10', averageFilledPrice: '72000' } } } });
  const v = L.toss.liveView({ kr: ['005930'], us: ['AAPL'], book: ['005930'], seq: 1 });
  assert.equal(v.state, 'open'); assert.equal(v.prices['005930'].price, 72100); assert.equal(v.prices.AAPL.price, 243.26); assert.equal(v.prices['999999'], undefined);
  assert.equal(v.books['005930'].ask.price, 72200); assert.equal(v.books['005930'].bid.price, 72100);
  assert.equal(v.events[0].event, 'FILL'); assert.equal(v.events[0].side, 'BUY'); assert.equal(v.events[0].avgFill, 72000);
  assert.ok(!JSON.stringify(v).includes('"orderId"'), 'order ids are not passed on');
  assert.equal(ws.sent.length, 1, 'an unchanged request is not declared again');
  L.toss.stopLive();
});

test('real time: a changed list is declared again, a PING goes out every minute, junk frames are ignored', async () => {
  const L = liveSetup();
  L.toss.liveView({ kr: ['005930'] });
  await L.flush(); await L.flush();
  const ws = FakeWS.all[0]; ws.emit('open');
  L.toss.liveView({ kr: ['005930', '000660'] });
  assert.equal(ws.sent.length, 2); assert.deepEqual(JSON.parse(ws.sent[1])[1].codes, ['005930', '000660']);
  const ping = L.active().find(t => t.ms === 60_000); assert.ok(ping, 'a 60 s keep-alive timer exists');
  ping.fn(); assert.equal(ws.sent.at(-1), 'PING');
  for (const junk of ['not json', '[]', '{"type":"message"}', '{"type":"message","topic":"trade:kr:005930","data":{"price":"abc"}}', 'x'.repeat(200_000)]) ws.say(junk);
  assert.equal(L.toss.liveView({ kr: ['005930', '000660'] }).prices['005930'], undefined);
  L.toss.stopLive();
});

test('real time: at most 60 trade codes, 10 books; codes with odd characters are dropped', async () => {
  const L = liveSetup();
  const many = Array.from({ length: 90 }, (_, i) => String(100000 + i));
  L.toss.liveView({ kr: [...many, '../x', 'a b'], book: many.slice(0, 20) });
  await L.flush(); await L.flush();
  FakeWS.all[0].emit('open');
  const d = JSON.parse(FakeWS.all[0].sent[0]);
  assert.equal(d.find(x => x.type === 'trade:kr').codes.length, 60);
  assert.equal(d.find(x => x.type === 'orderbook:kr').codes.length, 10);
  assert.ok(!JSON.stringify(d).includes('../x'));
  L.toss.stopLive();
});

test('real time: a dropped connection is retried later with growing waits; five minutes without a look closes it', async () => {
  const L = liveSetup();
  L.toss.liveView({ kr: ['005930'] });
  await L.flush(); await L.flush();
  const ws = FakeWS.all[0]; ws.emit('open'); ws.emit('close');
  const retry = L.active().find(t => t.ms >= 700 && t.ms <= 1300); assert.ok(retry, 'first retry is about a second');
  retry.fn(); await L.flush(); await L.flush();
  assert.equal(FakeWS.all.length, 2);
  const idle = L.active().find(t => t.ms === 5 * 60_000); assert.ok(idle);
  idle.fn();
  assert.equal(FakeWS.all[1].closed, true);
  assert.equal(L.toss.liveView({}).state === 'off' || L.toss.liveView({}).state === 'connecting', true);
  L.toss.stopLive();
});

test('real time: auth-revoked drops the token so the next connection gets a new one', async () => {
  const L = liveSetup();
  L.toss.liveView({ kr: ['005930'] });
  await L.flush(); await L.flush();
  const ws = FakeWS.all[0]; ws.emit('open');
  ws.say({ type: 'error', error: { code: 'auth-revoked', message: 'LEAK' } });
  assert.ok(!JSON.stringify(L.toss.liveView({ kr: ['005930'] })).includes('LEAK'));
  ws.emit('close');
  L.active().find(t => t.ms < 2000).fn(); await L.flush(); await L.flush();
  assert.match(FakeWS.all[1].opts.headers.authorization, /^Bearer tok-2-/);
  L.toss.stopLive();
});

test('real time: without a key it says so and does not connect', async () => {
  FakeWS.all = [];
  const toss = createToss({ creds: async () => null, fetchFn: async () => { throw new Error('no'); }, WebSocketCtor: FakeWS, setTimer: () => ({ unref() {} }), clearTimer() {} });
  toss.liveView({ kr: ['005930'] });
  await new Promise(r => setImmediate(r)); await new Promise(r => setImmediate(r));
  assert.equal(FakeWS.all.length, 0);
  assert.match(toss.liveView({ kr: ['005930'] }).problem, /키가 없습니다/);
  toss.stopLive();
});

// ---------------------------------------------------------------- the real WebSocket client sends the Authorization header
test('the built-in WebSocket client really sends the Authorization header (local server)', async () => {
  let seen;
  const server = createServer();
  server.on('upgrade', (req, socket) => {
    seen = req.headers.authorization;
    const accept = createHash('sha1').update(`${req.headers['sec-websocket-key']}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest('base64');
    socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
    const txt = '{"type":"pong"}'; socket.write(Buffer.concat([Buffer.from([0x81, txt.length]), Buffer.from(txt)]));
    socket.on('data', () => {}); socket.on('error', () => {});
    setTimeout(() => socket.destroy(), 300);
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  const toss = createToss({ creds: async () => ({ id: ID, secret: SECRET }), fetchFn: fakeServer().handler, wsUrl: `ws://127.0.0.1:${port}/ws/v1` });
  toss.liveView({ kr: ['005930'] });
  for (let i = 0; i < 50 && !seen; i++) await new Promise(r => setTimeout(r, 20));
  toss.stopLive();
  server.close(); server.closeAllConnections?.();
  assert.match(seen ?? '', /^Bearer tok-1-/);
});

// ---------------------------------------------------------------- not offered elsewhere
test('the MCP server offers nothing from the account', () => {
  assert.deepEqual(TOOLS.map(t => t.name).sort(), ['claude_usage', 'market_snapshot', 'order_flow_board']); // exactly the three that existed before
  assert.ok(TOOLS.every(t => !/toss|account|holding|buying|balance|계좌|보유|주문 내역/i.test(`${t.name} ${t.description}`)));
});
test('symbols: Korean codes are 6 characters starting with a digit, anything else is a US ticker', () => {
  assert.ok(isKrSymbol('005930') && isKrSymbol('0101N0')); assert.ok(!isKrSymbol('AAPL') && !isKrSymbol('BRK.B'));
});
test('the Keychain is only read on a Mac', async () => { assert.equal(await keychainCreds('linux'), null); });

// ---------------------------------------------------------------- the hub's routes
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../server/index.mjs';

async function hubWith(t, toss) {
  const home = await mkdtemp(join(tmpdir(), 'tossroute-'));
  const server = createServer();
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  server.on('request', createApp({ port, env: { JARVIS_HOME: home, JARVIS_CONFIG: join(home, 'cfg.json'), JARVIS_VAULT: join(home, 'none') }, toss, fetchFn: async () => { throw new Error('offline'); } }));
  t.after(() => { server.closeAllConnections(); server.close(); });
  return (path, headers = { 'x-jarvis': '1' }) => fetch(`http://127.0.0.1:${port}${path}`, { headers });
}

test('routes: every /api/toss page needs the x-jarvis header; without Toss wired in they say "not available"', async t => {
  const call = await hubWith(t, make().toss);
  for (const p of ['status', 'account', 'flow', 'market', 'live']) {
    assert.equal((await call(`/api/toss/${p}`, {})).status, 403, p);
  }
  assert.equal((await call('/api/toss/orders')).status, 404);
  const none = await hubWith(t, null);
  assert.deepEqual(await (await none('/api/toss/account')).json(), { available: false });
});

test('routes: account, flow, market answer without the account number or the key; live gets symbols from the holdings', async t => {
  const { toss, srv } = make({}, { WebSocketCtor: FakeWS, setTimer: () => ({ unref() {} }), clearTimer() {} });
  FakeWS.all = [];
  const call = await hubWith(t, toss);
  const all = [];
  for (const p of ['status', 'account', 'flow', 'market']) { const r = await call(`/api/toss/${p}`); assert.equal(r.status, 200); all.push(await r.text()); }
  const text = all.join('\n');
  assert.ok(!text.includes(ACCOUNT_NO) && !text.includes(SECRET) && !text.includes(ID) && !/tok-\d/.test(text));
  assert.equal(JSON.parse(all[0]).hasKey, true);
  assert.equal(JSON.parse(all[1]).items.length, 2);
  const live = await (await call('/api/toss/live')).json();
  assert.equal(live.ok, true);
  await new Promise(r => setImmediate(r)); await new Promise(r => setImmediate(r));
  FakeWS.all[0].emit('open');
  const decl = JSON.parse(FakeWS.all[0].sent[0]);
  assert.deepEqual(decl.find(x => x.type === 'trade:kr').codes, ['005930']);
  assert.deepEqual(decl.find(x => x.type === 'trade:us').codes, ['AAPL']);
  assert.deepEqual(decl.find(x => x.type === 'personal:order').codes, ['1']);
  toss.stopLive();
  assert.ok(srv.calls.every(c => c.method === 'GET' || c.path === '/oauth2/token'));
});

test('routes: a failure is shown in plain words with hasKey, never the raw error', async t => {
  const none = createToss({ creds: async () => null, fetchFn: async () => { throw new Error('must not be called'); } });
  const call = await hubWith(t, none);
  const a = await (await call('/api/toss/account')).json();
  assert.deepEqual([a.ok, a.kind, a.hasKey], [false, 'nokey', false]);
  const blocked = make({ '/api/v1/accounts': () => json(403, { error: { code: 'ip-not-allowed', message: `LEAK ${SECRET}` } }) });
  const call2 = await hubWith(t, blocked.toss);
  const b = await (await call2('/api/toss/account')).json();
  assert.equal(b.kind, 'ip'); assert.match(b.error, /허용 IP/); assert.ok(!JSON.stringify(b).includes('LEAK'));
});

// ---------------------------------------------------------------- real time, round two
test('real time: stop during the token wait gives one socket, the old one is closed on a drop, and nothing is shown after stop', async () => {
  const L = liveSetup();
  L.toss.liveView({ kr: ['005930'], seq: 1 });
  L.toss.stopLive(); // while connect() still waits for the token
  L.toss.liveView({ kr: ['005930'], seq: 1 });
  await L.flush(); await L.flush(); await L.flush();
  assert.equal(FakeWS.all.length, 1, 'only one socket may exist');
  const ws = FakeWS.all[0]; ws.emit('open');
  ws.say({ type: 'message', topic: 'trade:kr:005930', data: { price: '70000' } });
  ws.emit('close');
  assert.equal(ws.closed, true);
  L.toss.stopLive();
  const v = L.toss.liveView({ kr: ['005930'], seq: 1 });
  assert.deepEqual(v.prices, {}, 'prices from before the stop are gone');
});

test('real time: repeated auth-revoked grows the wait (a connection that opens and is revoked at once is not "healthy")', async () => {
  const L = liveSetup();
  L.toss.liveView({ kr: ['005930'], seq: 1 });
  const waits = [];
  for (let i = 0; i < 4; i++) {
    await L.flush(); await L.flush(); await L.flush();
    const ws = FakeWS.all.at(-1); ws.emit('open');
    ws.say({ type: 'error', error: { code: 'auth-revoked' } }); ws.emit('close');
    const t = L.active().find(x => x.ms >= 500 && x.ms < 59_000); waits.push(t.ms); t.off = true; t.fn();
  }
  assert.ok(waits[3] > waits[0], `waits ${waits}`);
});

test('real time: a connection takes at most 100 codes in all (books and the account number count)', async () => {
  const L = liveSetup();
  const kr = Array.from({ length: 80 }, (_, i) => String(100000 + i)), us = Array.from({ length: 80 }, (_, i) => `T${String.fromCharCode(65 + (i % 26))}${String.fromCharCode(65 + Math.floor(i / 26))}`);
  L.toss.liveView({ kr, us, book: kr.slice(0, 10), seq: 1 });
  await L.flush(); await L.flush();
  const ws = FakeWS.all[0]; ws.emit('open');
  const decl = JSON.parse(ws.sent[0]);
  const total = decl.filter(x => x.codes).reduce((n, x) => n + x.codes.length, 0);
  assert.ok(total <= 100, `declared ${total}`);
});

test('real time: order events are capped at 30 and only shown when the account is known', async () => {
  const L = liveSetup();
  L.toss.liveView({ kr: ['005930'], seq: 1 });
  await L.flush(); await L.flush();
  const ws = FakeWS.all[0]; ws.emit('open');
  for (let i = 0; i < 45; i++) ws.say({ type: 'message', topic: 'personal:order:1', data: { event: 'PENDING', order: { orderId: `o${i}`, symbol: '005930', side: 'BUY', status: 'PENDING', quantity: '1', price: '1', currency: 'KRW' } } });
  assert.equal(L.toss.liveView({ kr: ['005930'], seq: 1 }).events.length, 30);
  assert.deepEqual(L.toss.liveView({ kr: ['005930'] }).events, []);
});

test('status says whether a key exists', async () => {
  assert.deepEqual(await createToss({ creds: async () => null }).status(), { hasKey: false });
  assert.deepEqual(await make().toss.status(), { hasKey: true });
});

test('routes: an Origin from another site is refused on the toss pages', async t => {
  const { toss } = make();
  const get = await hubWith(t, toss);
  const r = await get('/api/toss/account', { 'x-jarvis': '1', origin: 'https://evil.example' });
  assert.equal(r.status, 403);
});

// ---------------------------------------------------------------- round three: tests that fail when the fix is removed
test('a server that cancels the older token on a new issue: a late 401 for an old token must not cancel the newer one (race fix)', async () => {
  let current = null, issued = 0;
  const handler = async (url, init = {}) => {
    const u = new URL(url);
    if (u.pathname === '/oauth2/token') { current = `tok-${++issued}-abcdefghij`; return json(200, { access_token: current, expires_in: 3600 }); }
    const auth = (init.headers ?? {}).authorization;
    if (issued === 1 && u.pathname === '/api/v1/stocks') await new Promise(r => setTimeout(r, 40)); // this answer arrives late
    if (issued === 1) return json(401, { error: { code: 'expired-token' } }); // the first token is already dead for everyone
    if (auth !== `Bearer ${current}`) return json(401, { error: { code: 'token-revoked' } });
    return json(200, { result: [{ symbol: '005930', name: 'x' }] });
  };
  let t = 0;
  const toss = createToss({ creds: async () => ({ id: ID, secret: SECRET }), fetchFn: handler, now: () => t, sleep: async ms => { t += ms; } });
  const [a, b] = await Promise.all([toss._get('/api/v1/prices', { query: { symbols: 'a' } }).catch(e => e), toss._get('/api/v1/stocks', { query: { symbols: 'a' } }).catch(e => e)]);
  assert.ok(!(a instanceof Error) && !(b instanceof Error), `${a?.message} | ${b?.message}`);
  assert.equal(issued, 2, `tokens ${issued}`);
});

test('the retry after a 401 also waits for its rate-limit slot', async () => {
  let n = 0;
  const stamps = [];
  const { toss } = make({ '/api/v1/accounts': () => { stamps.push(Date.now()); return ++n === 1 ? json(401, { error: { code: 'expired-token' } }) : null; } }, {});
  const { toss: t2, sleeps } = make({ '/api/v1/accounts': () => (++n === 2 ? json(401, { error: { code: 'expired-token' } }) : null) });
  await t2._get('/api/v1/accounts'); await t2._get('/api/v1/accounts'); // second call fails once, then retries
  assert.ok(sleeps.filter(ms => ms >= 1000).length >= 2, `waits ${sleeps}`);
  void toss;
});

test('real time: auth-revoked on the socket is not counted as "another program" (it also happens on expiry)', async () => {
  const L = liveSetup();
  L.toss.liveView({ kr: ['005930'], seq: 1 });
  for (let i = 0; i < 3; i++) {
    await L.flush(); await L.flush(); await L.flush();
    const ws = FakeWS.all.at(-1); ws.emit('open'); ws.say({ type: 'error', error: { code: 'auth-revoked' } }); ws.emit('close');
    const t = L.active().find(x => x.ms >= 500 && x.ms < 59_000); t.off = true; t.fn();
  }
  await L.flush(); await L.flush(); await L.flush();
  assert.ok(FakeWS.all.length >= 3, `sockets ${FakeWS.all.length}`);
  await L.toss.account(); // not blocked by a cool-down
});

test('real time: frames from a socket that was already replaced or stopped are ignored', async () => {
  const L = liveSetup();
  L.toss.liveView({ kr: ['005930'], seq: 1 });
  await L.flush(); await L.flush();
  const ws = FakeWS.all[0]; ws.emit('open');
  L.toss.stopLive();
  ws.say({ type: 'message', topic: 'trade:kr:005930', data: { price: '1' } });
  ws.say({ type: 'error', error: { code: 'too-many-topics' } });
  assert.equal(L.toss._live.problem, null);
  assert.deepEqual(L.toss._live.prices, {});
});

test('real time: the wait grows (random jitter fixed) while connections keep dropping at once', async () => {
  const orig = Math.random; Math.random = () => 0.5;
  try {
    const L = liveSetup();
    L.toss.liveView({ kr: ['005930'], seq: 1 });
    const waits = [];
    for (let i = 0; i < 4; i++) {
      await L.flush(); await L.flush(); await L.flush();
      const ws = FakeWS.all.at(-1); ws.emit('open'); ws.emit('close');
      const t = L.active().find(x => x.ms >= 500 && x.ms < 59_000); waits.push(t.ms); t.off = true; t.fn();
    }
    assert.ok(waits[1] > waits[0] && waits[2] > waits[1] && waits[3] > waits[2], `waits ${waits}`);
  } finally { Math.random = orig; }
});

test('flow and market: when every part fails (even with a non-fatal kind) it is a failure, not an empty page', async () => {
  const boom = () => json(500, { error: { code: 'x' } });
  const f = make({ '/api/v1/rankings/investor-trading': boom, '/api/v1/sectors/rankings': boom, '/api/v1/market-indicators/prices': boom });
  await assert.rejects(f.toss.flow(), TossError);
  const m = make({ '/api/v1/exchange-rate': boom, '/api/v1/market-calendar/KR': boom, '/api/v1/market-calendar/US': boom });
  await assert.rejects(m.toss.market(), TossError);
});

test('rate groups: holdings and orders are not slowed to the account rate; buying-power keeps 400 ms; prices 80 ms', async () => {
  const { toss, sleeps } = make();
  await toss._get('/api/v1/holdings', { account: 1 }); await toss._get('/api/v1/holdings', { account: 1 });
  assert.ok(sleeps.every(ms => ms < 1000), `holdings waited ${sleeps}`);
  const b = make();
  await b.toss._get('/api/v1/buying-power', { account: 1, query: { currency: 'KRW' } }); await b.toss._get('/api/v1/buying-power', { account: 1, query: { currency: 'KRW' } });
  assert.ok(b.sleeps.some(ms => ms >= 400 && ms < 1000), `buying-power waited ${b.sleeps}`);
});

// ---------------------------------------------------------------- the key typed once on the page
const NEWID = 'tsck_live_newclientid456', NEWSECRET = 's_newsecret_zyxwvutsrqponm';
function keyed(over = {}, saveResult = true) {
  const saved = [];
  const srv = fakeServer(over);
  const toss = createToss({ creds: async () => (saved.length ? saved.at(-1) : null), saveCreds: async (id, secret) => { if (!saveResult) return false; saved.push({ id, secret }); return true; }, deleteCreds: async () => { saved.length = 0; return true; }, fetchFn: srv.handler, sleep: async () => {} });
  return { toss, srv, saved };
}

test('connect: checks the key with a real token request, saves it only when Toss accepts, and reuses that token', async () => {
  const { toss, srv, saved } = keyed();
  assert.deepEqual(await toss.status(), { hasKey: false });
  await toss.connect(NEWID, NEWSECRET);
  assert.deepEqual(saved, [{ id: NEWID, secret: NEWSECRET }]);
  assert.deepEqual(await toss.status(), { hasKey: true });
  await toss.account();
  assert.equal(srv.issued(), 1, 'the checking token is the one used afterwards');
});

test('connect: a refused key (wrong key, blocked IP) is not saved and says why', async () => {
  const bad = keyed({ '/oauth2/token': () => json(401, { error: 'invalid_client' }) });
  await assert.rejects(bad.toss.connect(NEWID, NEWSECRET), e => e.kind === 'creds');
  assert.equal(bad.saved.length, 0);
  const ip = keyed({ '/oauth2/token': () => json(403, { error: 'access_denied' }) });
  await assert.rejects(ip.toss.connect(NEWID, NEWSECRET), e => e.kind === 'ip');
  assert.equal(ip.saved.length, 0);
  for (const [id, secret] of [['short', NEWSECRET], [NEWID, 'has space in it ok'], [NEWID, ''], [undefined, NEWSECRET]]) await assert.rejects(keyed().toss.connect(id, secret), TossError);
});

test('connect: when the key cannot be kept it says so and does not pretend', async () => {
  const { toss, saved } = keyed({}, false);
  await assert.rejects(toss.connect(NEWID, NEWSECRET), e => /확인하지 못했습니다/.test(e.message) && !e.message.includes(NEWSECRET));
  assert.equal(saved.length, 0);
  assert.deepEqual(await toss.status(), { hasKey: false });
});

test('forget: the saved key and everything in memory are gone, and nothing is called without a key', async () => {
  const { toss, srv } = keyed();
  await toss.connect(NEWID, NEWSECRET); await toss.account();
  await toss.forget();
  assert.deepEqual(await toss.status(), { hasKey: false });
  const before = srv.calls.length;
  await assert.rejects(toss.account(), e => e.kind === 'nokey');
  assert.equal(srv.calls.length, before);
});

test('keychain write: the key goes through the stdin shell as hex, never as plain text, and is read back', async () => {
  let lines = null, stored = {};
  const shell = async l => { lines = l; stored = { id: Buffer.from(l[0].split('-X ')[1], 'hex').toString(), secret: Buffer.from(l[1].split('-X ')[1], 'hex').toString() }; return true; };
  const ok = await saveKeychainCreds(NEWID, NEWSECRET, { platform: 'darwin', shell, read: async () => stored });
  assert.equal(ok, true);
  assert.ok(lines.every(l => !l.includes(NEWSECRET) && !l.includes(NEWID)), 'no plain text in the commands');
  assert.ok(lines.every(l => /^add-generic-password -U -a [A-Za-z0-9._-]+ -s jarvis-toss-(id|secret) -X [0-9a-f]+$/.test(l)));
  assert.equal(await saveKeychainCreds(NEWID, NEWSECRET, { platform: 'darwin', shell, read: async () => ({ id: NEWID, secret: 'different_value' }) }), false);
  assert.equal(await saveKeychainCreds(NEWID, NEWSECRET, { platform: 'darwin', shell, read: async () => null }), false);
  assert.equal(await saveKeychainCreds(NEWID, NEWSECRET, { platform: 'linux', file: null }), false);
});

test('key file (not a Mac): readable only by this user, read back, deleted on forget', async () => {
  const { mkdtemp, stat } = await import('node:fs/promises'); const { tmpdir } = await import('node:os'); const { join } = await import('node:path');
  const dir = await mkdtemp(join(tmpdir(), 'tosskey-')); const file = join(dir, 'sub', 'toss-key.json');
  assert.equal(await saveKeychainCreds(NEWID, NEWSECRET, { platform: 'linux', file }), true);
  assert.equal((await stat(file)).mode & 0o777, 0o600);
  assert.deepEqual(await keychainCreds('linux', file), { id: NEWID, secret: NEWSECRET });
  await deleteKeychainCreds({ platform: 'linux', file });
  assert.equal(await keychainCreds('linux', file), null);
});

test('routes: POST /api/toss/key needs x-jarvis and the same Origin, never echoes the key, and a wrong key is not stored', async t => {
  const { toss, saved } = keyed();
  const home = await (await import('node:fs/promises')).mkdtemp(join(tmpdir(), 'tossroute-'));
  const server = createServer(); await new Promise(r => server.listen(0, '127.0.0.1', r)); const port = server.address().port;
  server.on('request', createApp({ port, env: { JARVIS_HOME: home, JARVIS_CONFIG: join(home, 'cfg.json'), JARVIS_VAULT: join(home, 'none') }, toss, fetchFn: async () => { throw new Error('offline'); } }));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const post = (path, body, headers = {}) => fetch(`http://127.0.0.1:${port}${path}`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: typeof body === 'string' ? body : JSON.stringify(body) });
  assert.equal((await post('/api/toss/key', { id: NEWID, secret: NEWSECRET })).status, 403);
  assert.equal((await post('/api/toss/key', { id: NEWID, secret: NEWSECRET }, { 'x-jarvis': '1', origin: 'https://evil.example' })).status, 403);
  assert.equal(saved.length, 0);
  assert.equal((await fetch(`http://127.0.0.1:${port}/api/toss/key`, { headers: { 'x-jarvis': '1' } })).status, 405);
  assert.equal((await post('/api/toss/key', 'x'.repeat(5000), { 'x-jarvis': '1' })).status, 413);
  assert.equal((await post('/api/toss/key', { id: NEWID }, { 'x-jarvis': '1' })).status, 400);
  const r = await post('/api/toss/key', { id: NEWID, secret: NEWSECRET }, { 'x-jarvis': '1' });
  const text = await r.text();
  assert.equal(r.status, 200); assert.equal(JSON.parse(text).ok, true);
  assert.ok(!text.includes(NEWSECRET) && !text.includes(NEWID), 'the key is never sent back');
  const st = await (await fetch(`http://127.0.0.1:${port}/api/toss/status`, { headers: { 'x-jarvis': '1' } })).json();
  assert.equal(st.hasKey, true);
  assert.equal((await post('/api/toss/forget', {}, { 'x-jarvis': '1' })).status, 200);
  assert.equal(saved.length, 0);
});

// ---------------------------------------------------------------- the key typed once: races and failures found in review
function gated(over = {}) {
  const saved = []; const release = {};
  const srv = fakeServer(over);
  const held = new Promise(r => { release.go = r; });
  let holdNext = false;
  const fetchFn = async (url, init) => { if (holdNext && new URL(url).pathname === '/oauth2/token') { holdNext = false; await held; } return srv.handler(url, init); };
  const toss = createToss({ creds: async () => saved.at(-1) ?? { id: ID, secret: SECRET }, saveCreds: async (i, x) => { saved.push({ id: i, secret: x }); return true; }, deleteCreds: async () => { saved.length = 0; return true; }, fetchFn, sleep: async () => {} });
  return { toss, srv, release, hold: () => { holdNext = true; } };
}

test('forget while a request is in flight: its answer is not served or saved afterwards', async () => {
  const g = gated();
  g.hold();
  const pending = g.toss.account().catch(e => e);
  await new Promise(r => setImmediate(r));
  await g.toss.forget();
  g.release.go();
  assert.ok((await pending) instanceof TossError, 'the old request must not return account data');
  const after = await g.toss.account().catch(e => e);
  assert.ok(after instanceof Error || after?.items, 'a later call starts clean');
  assert.equal(g.srv.issued(), 2, 'the late token of the deleted key was thrown away; the later call needed its own');
});

test('lock (logout) drops the token, the saved answers and the live events; the saved key stays', async () => {
  const L = liveSetup();
  await L.toss.account();
  const before = L.srv.issued();
  L.toss.lock();
  await L.toss.account();
  assert.equal(L.srv.issued(), before + 1, 'a new token is needed after the lock');
  assert.deepEqual(L.toss._live.events, []);
});

test('connect twice at once: the second is refused, the first still finishes', async () => {
  const g = gated(); g.hold();
  const a = g.toss.connect(NEWID, NEWSECRET);
  await new Promise(r => setImmediate(r));
  await assert.rejects(g.toss.connect(NEWID, NEWSECRET), e => /이미/.test(e.message));
  g.release.go();
  assert.deepEqual(await a, { connected: true });
});

test('a delete that runs while connect is saving wins: nothing stays saved', async () => {
  const g = gated(); g.hold();
  const a = g.toss.connect(NEWID, NEWSECRET).catch(e => e);
  await new Promise(r => setImmediate(r));
  await g.toss.forget();
  g.release.go();
  assert.ok((await a) instanceof TossError);
});

test('forget says so when the key could not be removed', async () => {
  const toss = createToss({ creds: async () => ({ id: ID, secret: SECRET }), deleteCreds: async () => false, fetchFn: fakeServer().handler });
  await assert.rejects(toss.forget(), e => /지우지 못했습니다/.test(e.message));
});

test('keychain delete: removes every item with the service name and checks that none is left', async () => {
  let items = 3; const calls = [];
  const run = async args => { calls.push(args[0]); if (args[0] === 'find-generic-password') return items > 0 ? 'x' : null; if (args[0] === 'delete-generic-password') items--; return ''; };
  assert.equal(await deleteKeychainCreds({ platform: 'darwin', run, read: async () => null }), true);
  assert.ok(calls.filter(c => c === 'delete-generic-password').length >= 3);
  assert.equal(await deleteKeychainCreds({ platform: 'darwin', run: async () => 'x', read: async () => null }), false); // never goes away
});

test('keychain write: when the pair cannot be confirmed the previous key is put back', async () => {
  const writes = [];
  const shell = async l => { writes.push(l.map(x => Buffer.from(x.split('-X ')[1], 'hex').toString())); return true; };
  const prev = { id: 'previous_client_id', secret: 'previous_secret_value' };
  const ok = await saveKeychainCreds(NEWID, NEWSECRET, { platform: 'darwin', shell, read: async () => prev });
  assert.equal(ok, false);
  assert.deepEqual(writes.at(-1), [prev.id, prev.secret], 'the old pair was restored');
});

test('routes: a body that is not JSON gets a fixed message that does not quote the input', async t => {
  const { toss } = keyed();
  const get = await hubWith(t, toss);
  const port = (await import('node:http')).default ? 0 : 0; void port; void get;
  const home = await mkdtemp(join(tmpdir(), 'tossroute-'));
  const server = createServer(); await new Promise(r => server.listen(0, '127.0.0.1', r)); const p = server.address().port;
  server.on('request', createApp({ port: p, env: { JARVIS_HOME: home, JARVIS_CONFIG: join(home, 'cfg.json'), JARVIS_VAULT: join(home, 'none') }, toss, fetchFn: async () => { throw new Error('offline'); } }));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const r = await fetch(`http://127.0.0.1:${p}/api/toss/key`, { method: 'POST', headers: { 'x-jarvis': '1', 'content-type': 'application/json' }, body: `{"id":"x","secret":${NEWSECRET}}` });
  const text = await r.text();
  assert.equal(r.status, 400);
  assert.ok(!text.includes(NEWSECRET) && !text.includes('secret'), text);
});

test('forget while a DATA answer is on its way: the answer is discarded', async () => {
  let release; const held = new Promise(r => { release = r; }); let hold = false;
  const srv = fakeServer();
  const toss = createToss({ creds: async () => ({ id: ID, secret: SECRET }), fetchFn: async (url, init) => { if (hold && new URL(url).pathname === '/api/v1/accounts') { hold = false; await held; } return srv.handler(url, init); }, deleteCreds: async () => true, sleep: async () => {} });
  await toss._get('/api/v1/exchange-rate'); // token is ready
  hold = true;
  const pending = toss.account().catch(e => e);
  await new Promise(r => setImmediate(r));
  await toss.forget();
  release();
  assert.ok((await pending) instanceof TossError);
});

// ---------------------------------------------------------------- the relay on a fixed-IP computer
const TOKEN = 'ab'.repeat(32);
async function relayUp(t, toss, { token = TOKEN, now } = {}) {
  const server = createServer(); await new Promise(r => server.listen(0, '127.0.0.1', r)); const port = server.address().port;
  server.on('request', createRelay({ toss, token, ...(now ? { now } : {}) }));
  t.after(() => { server.closeAllConnections(); server.close(); });
  return { port, base: `http://127.0.0.1:${port}` };
}
/** A hand-made signed request (the way the hub signs), with parts that tests can spoil. */
async function signed(base, method, path, body, { token = TOKEN, nonce = randomBytes(16).toString('hex'), ts = Date.now(), headers = {}, sigOver } = {}) {
  const raw = body ? JSON.stringify(body) : '';
  const sig = sigOver ?? relayMac(token, method, path, ts, nonce, relayHash(raw));
  const res = await fetch(`${base}${path}`, { method, headers: { 'x-relay-nonce': nonce, 'x-relay-ts': String(ts), 'x-relay-sig': sig, ...headers }, body: body ? raw : undefined });
  return { res, text: await res.text(), nonce };
}

test('relay address: only this computer\'s own tunnel end is accepted', () => {
  for (const ok of ['http://127.0.0.1:5291', 'http://localhost:5291/', ' http://127.0.0.1:1 ']) assert.ok(relayUrl(ok), ok);
  for (const bad of ['https://127.0.0.1:5291', 'http://127.0.0.1', 'http://example.com:5291', 'http://127.0.0.1.evil.example:5291', 'http://user:pw@127.0.0.1:5291', 'http://127.0.0.1:5291/x', 'http://127.0.0.1:5291/?a=1', 'http://[::1]:5291', '', 'file:///etc/passwd', 'javascript:1']) assert.equal(relayUrl(bad), null, bad);
  assert.throws(() => createRemoteToss({ base: 'http://example.com:1', token: TOKEN }));
  assert.throws(() => createRelay({ toss: {}, token: 'short' }));
});

test('relay: unsigned, wrongly signed, replayed, stale, Origin, wrong-Host requests are refused; a signed one works and its answer is signed', async t => {
  const { toss } = make();
  const { port, base } = await relayUp(t, toss);
  assert.equal((await fetch(`${base}/account`)).status, 403, 'no signature');
  assert.equal((await signed(base, 'GET', '/account', null, { token: 'cd'.repeat(32) })).res.status, 403, 'wrong token');
  assert.equal((await signed(base, 'GET', '/account', null, { sigOver: 'x' })).res.status, 403);
  assert.equal((await signed(base, 'GET', '/account', null, { ts: Date.now() - 10 * 60_000 })).res.status, 403, 'stale');
  assert.equal((await signed(base, 'GET', '/account', null, { headers: { origin: 'https://evil.example' } })).res.status, 403, 'a web page');
  const ok = await signed(base, 'GET', '/account', null);
  assert.equal(ok.res.status, 200);
  assert.ok(relayMacOk(ok.res.headers.get('x-relay-sig'), relayMac(TOKEN, ok.nonce, 200, relayHash(ok.text))), 'the answer is signed');
  assert.equal((await signed(base, 'GET', '/account', null, { nonce: ok.nonce })).res.status, 403, 'the same request cannot be played twice');
  // a body that was changed after signing
  const raw = JSON.stringify({ id: NEWID, secret: NEWSECRET }), nonce = randomBytes(16).toString('hex'), ts = Date.now();
  const tampered = await fetch(`${base}/key`, { method: 'POST', headers: { 'x-relay-nonce': nonce, 'x-relay-ts': String(ts), 'x-relay-sig': relayMac(TOKEN, 'POST', '/key', ts, nonce, relayHash(raw)) }, body: JSON.stringify({ id: NEWID, secret: 'another_secret_xx' }) });
  assert.equal(tampered.status, 403);
  assert.equal((await signed(base, 'GET', '/orders', null)).res.status, 404);
  const { request } = await import('node:http');
  const wrongHost = await new Promise(r => { const n2 = randomBytes(16).toString('hex'), t2 = Date.now(); const q = request({ host: '127.0.0.1', port, path: '/account', headers: { host: 'evil.example', 'x-relay-nonce': n2, 'x-relay-ts': String(t2), 'x-relay-sig': relayMac(TOKEN, 'GET', '/account', t2, n2, relayHash('')) } }, res => { res.resume(); r(res.statusCode); }); q.end(); });
  assert.equal(wrongHost, 403);
  const big = await signed(base, 'POST', '/key', { id: 'x'.repeat(5000), secret: 'y' });
  assert.equal(big.res.status, 413);
});

test('relay: the Mac end of the tunnel may use another port number', async t => {
  const { toss } = make();
  const { port } = await relayUp(t, toss);
  const { request } = await import('node:http');
  const n = randomBytes(16).toString('hex'), ts = Date.now();
  const code = await new Promise(r => { const q = request({ host: '127.0.0.1', port, path: '/status', headers: { host: '127.0.0.1:6000', 'x-relay-nonce': n, 'x-relay-ts': String(ts), 'x-relay-sig': relayMac(TOKEN, 'GET', '/status', ts, n, relayHash('')) } }, res => { res.resume(); r(res.statusCode); }); q.end(); });
  assert.equal(code, 200);
});

test('relay + remote: the hub gets the same answers as a local connection, errors keep their kind, and no key or account number appears', async t => {
  const { toss, srv } = make();
  const { base } = await relayUp(t, toss);
  const remote = createRemoteToss({ base, token: TOKEN });
  const a = await remote.account();
  assert.equal(a.items[0].symbol, '005930');
  assert.ok(!JSON.stringify(a).includes(ACCOUNT_NO));
  assert.equal((await remote.flow()).investors.foreigner.buy[0].name, '삼성전자');
  assert.ok((await remote.market()).fx);
  assert.deepEqual(await remote.status(), { hasKey: true });
  assert.ok(srv.calls.every(c => c.path === '/oauth2/token' || c.method === 'GET'));
  const bad = make({ '/oauth2/token': () => json(403, { error: 'access_denied' }) });
  const r2 = await relayUp(t, bad.toss);
  await assert.rejects(createRemoteToss({ base: r2.base, token: TOKEN }).account(), e => e.kind === 'ip' && /허용/.test(e.message));
});

test('remote: a wrong token, no token, or a stranger on the port is not trusted - and the Toss key is never sent to it', async t => {
  const { toss } = keyed();
  const { base } = await relayUp(t, toss);
  await assert.rejects(createRemoteToss({ base, token: 'cd'.repeat(32) }).account(), e => e.kind === 'relaytoken');
  await assert.rejects(createRemoteToss({ base, token: '' }).account(), e => e.kind === 'relaytoken');
  // a stranger that answers everything with {"ok":true} and records what it receives
  const seen = [];
  const rogue = createServer((req, res) => { let b = ''; req.on('data', c => { b += c; }); req.on('end', () => { seen.push(`${req.method} ${req.url} ${b}`); res.writeHead(200, { 'content-type': 'application/json' }); res.end('{"ok":true,"hasKey":true}'); }); });
  await new Promise(r => rogue.listen(0, '127.0.0.1', r)); t.after(() => { rogue.closeAllConnections(); rogue.close(); });
  const rb = `http://127.0.0.1:${rogue.address().port}`;
  await assert.rejects(createRemoteToss({ base: rb, token: TOKEN }).connect(NEWID, NEWSECRET), e => e.kind === 'relaytoken');
  assert.ok(seen.length >= 1 && seen.every(x => !x.includes(NEWSECRET) && !x.includes(NEWID)), `the rogue saw: ${seen.join(' | ')}`);
});

test('remote: with the tunnel down the message says so; strange or old-version answers are refused; redirects are never followed; the answer size is capped', async () => {
  const down = createRemoteToss({ base: 'http://127.0.0.1:9', token: TOKEN, fetchFn: async () => { throw new Error('ECONNREFUSED'); } });
  await assert.rejects(down.account(), e => e.kind === 'network' && /터널/.test(e.message));
  await assert.rejects(down.status(), e => e.kind === 'network');
  // a well-signed answer of the wrong shape / status (an older relay) must not count as success
  const signedReply = (status, text) => async (url, init) => new Response(text, { status, headers: { 'x-relay-sig': relayMac(TOKEN, init.headers['x-relay-nonce'], status, relayHash(text)) } });
  await assert.rejects(createRemoteToss({ base: 'http://127.0.0.1:9', token: TOKEN, fetchFn: signedReply(404, '{"error":"not found"}') }).account(), e => e.kind === 'network');
  await assert.rejects(createRemoteToss({ base: 'http://127.0.0.1:9', token: TOKEN, fetchFn: signedReply(200, '<html>') }).account(), e => e.kind === 'network');
  const evil = createRemoteToss({ base: 'http://127.0.0.1:9', token: TOKEN, fetchFn: signedReply(200, JSON.stringify({ ok: false, kind: 'Bad Kind!', error: 'x'.repeat(1000) })) });
  await assert.rejects(evil.account(), e => e.kind === 'other' && e.message.length <= 300);
  let opts; const spy = createRemoteToss({ base: 'http://127.0.0.1:9', token: TOKEN, fetchFn: async (u, init) => { opts = init; throw new Error('x'); } });
  await spy.account().catch(() => {});
  assert.equal(opts.redirect, 'error');
  const huge = JSON.stringify({ ok: true, pad: 'x'.repeat(2_100_000) });
  await assert.rejects(createRemoteToss({ base: 'http://127.0.0.1:9', token: TOKEN, fetchFn: signedReply(200, huge) }).account(), e => e.kind === 'relaytoken');
});

test('relay: the key typed on the hub page is checked and stored on the relay computer, and forgetting works through it', async t => {
  const { toss, saved } = keyed();
  const { base } = await relayUp(t, toss);
  const remote = createRemoteToss({ base, token: TOKEN });
  assert.deepEqual(await remote.status(), { hasKey: false });
  await assert.rejects(remote.account(), e => e.kind === 'nokey');
  await remote.connect(NEWID, NEWSECRET);
  assert.deepEqual(saved, [{ id: NEWID, secret: NEWSECRET }]);
  assert.deepEqual(await remote.status(), { hasKey: true });
  await remote.forget();
  assert.equal(saved.length, 0);
});

test('relay: lock and stop reach the toss object on the relay side', async t => {
  const calls = [];
  const spy = { status: async () => ({ hasKey: true }), lock: () => calls.push('lock'), stopLive: () => calls.push('stop') };
  const { base } = await relayUp(t, spy);
  const remote = createRemoteToss({ base, token: TOKEN });
  await remote.lock(); await remote.stopLive();
  assert.deepEqual(calls, ['lock', 'stop']);
});

test('router: this computer without an address, the relay with one; logout and shutdown reach the relay even before any call; switching off stops it', async t => {
  const local = make(); const far = make();
  const calls = [];
  const spied = { ...far.toss, lock: () => { calls.push('lock'); return far.toss.lock(); }, stopLive: () => { calls.push('stop'); return far.toss.stopLive(); } };
  const { base } = await relayUp(t, spied);
  let cfg = {};
  const router = createTossRouter({ local: local.toss, relayAddress: async () => cfg });
  await router.account();
  assert.ok(local.srv.calls.length > 0 && far.srv.calls.length === 0);
  cfg = { url: base, token: TOKEN }; local.srv.calls.length = 0;
  await router.lock(); // before any relay call from this hub process
  assert.deepEqual(calls, ['lock']);
  await router.stopLive();
  assert.deepEqual(calls, ['lock', 'stop']);
  await router.account();
  assert.ok(far.srv.calls.length > 0 && local.srv.calls.length === 0, 'now the relay does the calling');
  assert.equal(await router.usingRelay(), true);
  cfg = {}; calls.length = 0;
  await router.account(); await new Promise(r => setTimeout(r, 30));
  assert.deepEqual(calls, ['stop'], 'turning the relay off tells it to close its Toss connection');
});

test('router: a saved but broken relay address is an error, never a quiet fall back to this computer (and its key form)', async () => {
  const local = make();
  const router = createTossRouter({ local: local.toss, relayAddress: async () => ({ url: 'http://example.com:80', token: TOKEN }) });
  await assert.rejects(router.status(), e => e.kind === 'network' && /주소/.test(e.message));
  await assert.rejects(router.connect(NEWID, NEWSECRET), TossError);
  assert.equal(local.srv.calls.length, 0);
});

test('routes through the relay: live data and the key form reach the relay side, and the settings accept the address and token only in a safe form', async t => {
  FakeWS.all = [];
  const L = make({}, { WebSocketCtor: FakeWS, saveCreds: async () => true, deleteCreds: async () => true });
  const { base } = await relayUp(t, L.toss);
  const home = await mkdtemp(join(tmpdir(), 'tossroute-'));
  const server = createServer(); await new Promise(r => server.listen(0, '127.0.0.1', r)); const port = server.address().port;
  const { readFile, writeFile } = await import('node:fs/promises');
  const cfgFile = join(home, 'cfg.json');
  server.on('request', createApp({ port, env: { JARVIS_HOME: home, JARVIS_CONFIG: cfgFile, JARVIS_VAULT: join(home, 'none') }, toss: createTossRouter({ local: make().toss, relayAddress: async () => { try { const c = JSON.parse(await readFile(cfgFile, 'utf8')); return { url: c.tossRelay, token: c.tossRelayToken }; } catch { return {}; } } }), fetchFn: async () => { throw new Error('offline'); } }));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const put = body => fetch(`http://127.0.0.1:${port}/api/config`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-jarvis': '1' }, body: JSON.stringify(body) });
  assert.equal((await put({ tossRelay: 'http://example.com:5291' })).status, 400);
  assert.equal((await put({ tossRelayToken: 'not-hex' })).status, 400);
  assert.equal((await put({ tossRelay: base, tossRelayToken: TOKEN })).status, 200);
  const live = await (await fetch(`http://127.0.0.1:${port}/api/toss/live`, { headers: { 'x-jarvis': '1' } })).json();
  assert.equal(live.ok, true, JSON.stringify(live)); assert.equal(live.state, 'connecting');
  assert.ok(!JSON.stringify(live).includes(TOKEN));
  const key = await (await fetch(`http://127.0.0.1:${port}/api/toss/key`, { method: 'POST', headers: { 'x-jarvis': '1', 'content-type': 'application/json' }, body: JSON.stringify({ id: NEWID, secret: NEWSECRET }) })).json();
  assert.equal(key.ok, true, JSON.stringify(key));
  assert.equal((await put({ tossRelay: '끄기' })).status, 200);
  const after = await readFile(cfgFile, 'utf8');
  assert.ok(!after.includes('tossRelay') && !after.includes(TOKEN));
  void writeFile; L.toss.stopLive();
});

test('routes: insight matches my holdings and the board against the ranking, and leaks no amounts of mine, no account number, no key', async t => {
  const { toss } = make();
  const home = await mkdtemp(join(tmpdir(), 'tossins-'));
  const server = createServer();
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  const boardRow = (symbol, name) => ({ symbol, name, sector: 's', changePct: 2, price: 1, buildUp: { label: 'L' }, conviction: { held: 3, counted: 4 }, relativeVolume: 2 });
  const fetchFn = async url => {
    const u = String(url);
    if (!u.startsWith('http://localhost:5199/api/flow/kr')) throw new Error('offline');
    const up = u.includes('ACCUMULATION');
    return new Response(JSON.stringify({ marketOpen: false, asOf: 'B', results: up ? [boardRow('005930.KS', '삼성전자')] : [boardRow('999990', '보드만')] }), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  server.on('request', createApp({ port, env: { JARVIS_HOME: home, JARVIS_CONFIG: join(home, 'cfg.json'), JARVIS_VAULT: join(home, 'none') }, toss, fetchFn }));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const get = (headers = { 'x-jarvis': '1' }) => fetch(`http://127.0.0.1:${port}/api/toss/insight`, { headers });
  assert.equal((await get({})).status, 403);
  const text = await (await get()).text();
  const d = JSON.parse(text);
  assert.equal(d.ok, true);
  assert.equal(d.holdings.held, 1); // 005930 only: AAPL is a US stock
  assert.equal(d.holdings.matched[0].symbol, '005930');
  assert.equal(d.board.running, true);
  assert.ok(d.board.agree.some(x => x.symbol === '005930') && d.board.boardOnly.some(x => x.symbol === '999990'));
  assert.ok(!text.includes(ACCOUNT_NO) && !text.includes(SECRET) && !text.includes(ID) && !/tok-\d/.test(text));
  assert.ok(!/"quantity"|"avgPrice"|"lastPrice"|"pl"|"value"|"cash"/.test(text));
});

test('routes: insight without a board still answers (holdings part), and with the ranking failing it is an error, not an empty page', async t => {
  const home = await mkdtemp(join(tmpdir(), 'tossins2-'));
  const run = async toss => {
    const server = createServer();
    await new Promise(r => server.listen(0, '127.0.0.1', r));
    const port = server.address().port;
    server.on('request', createApp({ port, env: { JARVIS_HOME: home, JARVIS_CONFIG: join(home, 'cfg.json'), JARVIS_VAULT: join(home, 'none') }, toss, fetchFn: async () => { throw new Error('offline'); } }));
    t.after(() => { server.closeAllConnections(); server.close(); });
    return (await fetch(`http://127.0.0.1:${port}/api/toss/insight`, { headers: { 'x-jarvis': '1' } })).json();
  };
  const off = await run(make().toss);
  assert.equal(off.ok, true); assert.deepEqual(off.board, { running: false }); assert.equal(off.holdings.held, 1);
  const bad = await run(make({ '/api/v1/rankings/investor-trading': () => json(403, { error: { code: 'ip-not-allowed' } }), '/api/v1/sectors/rankings': () => json(403, { error: { code: 'ip-not-allowed' } }), '/api/v1/market-indicators/prices': () => json(403, { error: { code: 'ip-not-allowed' } }) }).toss);
  assert.notEqual(bad.ok, true); assert.equal(bad.kind, 'ip');
});

test('routes: insight with the investor ranking missing (other parts fine) says so, it does not claim "nothing matched"', async t => {
  const home = await mkdtemp(join(tmpdir(), 'tossins3-'));
  const { toss } = make({ '/api/v1/rankings/investor-trading': () => json(500, { error: { code: 'x' } }) });
  const server = createServer();
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  server.on('request', createApp({ port, env: { JARVIS_HOME: home, JARVIS_CONFIG: join(home, 'cfg.json'), JARVIS_VAULT: join(home, 'none') }, toss, fetchFn: async () => { throw new Error('offline'); } }));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const d = await (await fetch(`http://127.0.0.1:${port}/api/toss/insight`, { headers: { 'x-jarvis': '1' } })).json();
  assert.equal(d.ok, false); assert.match(d.error, /수급 순위/); assert.equal(d.holdings, undefined);
});

// ---- candles (spec: GET /api/v1/candles, newest first, strings for numbers)
const candle = (day, o, h, l, c, v = '1000') => ({ timestamp: `2026-03-${day}T00:00:00+09:00`, openPrice: String(o), highPrice: String(h), lowPrice: String(l), closePrice: String(c), volume: v, currency: 'KRW' });
const CANDLES = { result: { candles: [candle(25, 71600, 72300, 71500, 72000), candle(24, 71200, 71800, 71000, 71600), candle(23, 70000, 70500, 69900, 70200)], nextBefore: null } };

test('candles: the path is allowed, asked with symbol, interval and count, and the answer is oldest first with numbers', async () => {
  assert.ok(READ_PATHS.has('/api/v1/candles'));
  const { toss, srv } = make({ '/api/v1/candles': () => json(200, CANDLES) });
  const r = await toss.candles({ symbol: '005930', interval: '1d', count: 3 });
  assert.deepEqual(r.candles.map(c => c.c), [70200, 71600, 72000]);
  assert.equal(r.candles[0].t, '2026-03-23T00:00:00+09:00'); assert.equal(r.currency, 'KRW'); assert.equal(r.interval, '1d');
  const call = srv.calls.find(c => c.path === '/api/v1/candles');
  assert.deepEqual(call.query, { symbol: '005930', interval: '1d', count: '3' }); assert.equal(call.method, 'GET');
  assert.equal(call.headers['x-tossinvest-account'], undefined); // market data: no account header
});

test('candles: junk rows are dropped, count is kept within 1..200, a bad symbol or interval never reaches Toss, the same ask is shared', async () => {
  const junk = { result: { candles: [candle(25, 1, 2, 1, 2), { timestamp: 'x', openPrice: '1', highPrice: '1', lowPrice: '1', closePrice: '1', volume: '1' }, candle(24, 5, 4, 6, 5), candle(23, '0x10', 3, 1, 2), candle(22, -1, 3, 1, 2), null] } };
  const { toss, srv } = make({ '/api/v1/candles': () => json(200, junk) });
  const r = await toss.candles({ symbol: 'AAPL', interval: '1m', count: 9999 });
  assert.equal(r.candles.length, 1); assert.equal(r.candles[0].h, 2);
  assert.equal(srv.calls.find(c => c.path === '/api/v1/candles').query.count, '200');
  for (const bad of [{ symbol: '../x' }, { symbol: '' }, { symbol: '005930', interval: '2h' }, {}]) await assert.rejects(toss.candles(bad), TossError);
  await toss.candles({ symbol: 'AAPL', interval: '1m', count: 9999 });
  assert.equal(srv.calls.filter(c => c.path === '/api/v1/candles').length, 1);
});

test('candles go through the relay too, signed like everything else', async t => {
  const local = make({ '/api/v1/candles': () => json(200, CANDLES) }).toss;
  const { base } = await relayUp(t, local);
  const remote = createRemoteToss({ base, token: TOKEN });
  const r = await remote.candles({ symbol: '005930', interval: '1d', count: 3 });
  assert.deepEqual(r.candles.map(c => c.c), [70200, 71600, 72000]);
  await assert.rejects(remote.candles({ symbol: '../x' }), TossError);
});

import { createAssetLog } from '../server/assetlog.mjs';
import { readFile as readFileFs } from 'node:fs/promises';
test('routes: account records one point for the asset chart, history returns dates and totals only, candles needs x-jarvis and refuses a bad symbol', async t => {
  const home = await mkdtemp(join(tmpdir(), 'tosshist-'));
  const file = join(home, 'asset-log.json');
  const assetLog = createAssetLog({ file });
  const { toss } = make({ '/api/v1/candles': () => json(200, CANDLES) });
  const server = createServer();
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  server.on('request', createApp({ port, env: { JARVIS_HOME: home, JARVIS_CONFIG: join(home, 'cfg.json'), JARVIS_VAULT: join(home, 'none') }, toss, assetLog, fetchFn: async () => { throw new Error('offline'); } }));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const H = { 'x-jarvis': '1' };
  const get = (p, h = H) => fetch(`http://127.0.0.1:${port}${p}`, { headers: h });
  assert.equal((await get('/api/toss/history', {})).status, 403);
  assert.deepEqual((await (await get('/api/toss/history')).json()).points, []);
  assert.equal((await get('/api/toss/account')).status, 200);
  const hist = await (await get('/api/toss/history')).text();
  const h = JSON.parse(hist);
  assert.equal(h.points.length, 1); assert.ok(h.points[0].v > 0);
  assert.deepEqual(Object.keys(h.points[0]).sort(), ['c', 'd', 'v']);
  assert.ok(!hist.includes(ACCOUNT_NO) && !hist.includes('005930') && !hist.includes(SECRET));
  assert.equal(JSON.parse(await readFileFs(file, 'utf8')).length, 1);
  assert.equal((await get('/api/toss/candles?symbol=005930', {})).status, 403);
  const c = await (await get('/api/toss/candles?symbol=005930&interval=1d&count=3')).json();
  assert.equal(c.ok, true); assert.deepEqual(c.candles.map(x => x.c), [70200, 71600, 72000]);
  const bad = await (await get('/api/toss/candles?symbol=..%2Fx')).json();
  assert.notEqual(bad.ok, true);
  const none = await (await get('/api/toss/candles')).json();
  assert.notEqual(none.ok, true);
});

test('candles: bad timestamps, duplicate times and rows whose open or close lie outside low..high are dropped; the symbol is upper-cased; a refusal says what it is about', async () => {
  const rows = { result: { candles: [candle(25, 2, 1.5, 1, 1.2), { timestamp: '2026-03-25T::::::', openPrice: '1', highPrice: '2', lowPrice: '1', closePrice: '1', volume: '1', currency: 'KRW' }, candle(24, 5, 6, 4, 5), candle(24, 5, 6, 4, 5.5), candle(23, 5, 6, 4, 7)] } };
  const { toss, srv } = make({ '/api/v1/candles': () => json(200, rows) });
  const r = await toss.candles({ symbol: 'aapl', interval: '1d', count: 5 });
  assert.deepEqual(r.candles.map(c => c.t.slice(8, 10)), ['24']); // 25: open above high; ::::::: invalid; 24 twice -> one; 23: close above high
  assert.equal(srv.calls.find(c => c.path === '/api/v1/candles').query.symbol, 'AAPL');
  const refused = make({ '/api/v1/candles': () => json(400, { error: { code: 'invalid-request' } }) });
  await assert.rejects(refused.toss.candles({ symbol: '005930', interval: '1m' }), e => e instanceof TossError && /봉을 받지 못했습니다/.test(e.message));
  const ip = make({ '/api/v1/candles': () => json(403, { error: { code: 'ip-not-allowed' } }) });
  await assert.rejects(ip.toss.candles({ symbol: '005930' }), e => e.kind === 'ip'); // a key or IP problem keeps its own message
});

test('candles: the memo keeps at most 40 asks, also when one is still on its way', async () => {
  const { toss, srv } = make({ '/api/v1/candles': () => json(200, CANDLES) });
  for (let i = 0; i < 45; i++) await toss.candles({ symbol: `S${String(i).padStart(3, '0')}`, interval: '1d', count: 3 });
  const before = srv.calls.filter(c => c.path === '/api/v1/candles').length;
  await toss.candles({ symbol: 'S044', interval: '1d', count: 3 }); // recent: shared
  assert.equal(srv.calls.filter(c => c.path === '/api/v1/candles').length, before);
  await toss.candles({ symbol: 'S000', interval: '1d', count: 3 }); // the oldest was dropped: asked again
  assert.equal(srv.calls.filter(c => c.path === '/api/v1/candles').length, before + 1);
});

test('routes: the account answer carries the dollar-won rate, history is empty without a key and clearable, count is read strictly', async t => {
  const home = await mkdtemp(join(tmpdir(), 'tosshist2-'));
  const file = join(home, 'asset-log.json');
  const assetLog = createAssetLog({ file });
  let keyed = true;
  const { toss, srv } = make({ '/api/v1/candles': () => json(200, CANDLES) });
  const gated = Object.create(toss); gated.status = async () => ({ hasKey: keyed });
  const server = createServer();
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  server.on('request', createApp({ port, env: { JARVIS_HOME: home, JARVIS_CONFIG: join(home, 'cfg.json'), JARVIS_VAULT: join(home, 'none') }, toss: gated, assetLog, fetchFn: async () => { throw new Error('offline'); } }));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const H = { 'x-jarvis': '1' };
  const get = p => fetch(`http://127.0.0.1:${port}${p}`, { headers: H });
  const acct = await (await get('/api/toss/account')).json();
  assert.equal(acct.fx, 1380.5);
  const v = (await (await get('/api/toss/history')).json()).points[0].v;
  assert.equal(v, 7_200_000 + 1785 * 1380.5); // Toss's krw total is domestic only; the dollar part is added at the rate
  keyed = false;
  assert.deepEqual((await (await get('/api/toss/history')).json()).points, []); // a deleted key does not bring the chart back
  keyed = true;
  assert.equal((await (await get('/api/toss/history')).json()).points.length, 1);
  const clear = (h = H, origin) => fetch(`http://127.0.0.1:${port}/api/toss/history-clear`, { method: 'POST', headers: { ...h, ...(origin ? { origin } : {}) } });
  assert.equal((await clear({})).status, 403);
  assert.equal((await clear(H, 'http://evil.example')).status, 403);
  assert.equal((await clear()).status, 200);
  assert.deepEqual((await (await get('/api/toss/history')).json()).points, []);
  for (const [q, want] of [['count=', '100'], ['count=0', '1'], ['count=-3', '100'], ['count=5.5', '100'], ['count=abc', '100'], ['count=7', '7'], ['', '100']]) {
    await (await get(`/api/toss/candles?symbol=${q === 'count=7' ? 'X7' : 'Q' + want + q.length}&interval=1d&${q}`)).json();
    assert.equal(srv.calls.filter(c => c.path === '/api/v1/candles').at(-1).query.count, want, q);
  }
});

test('routes: a failing exchange rate never fails the account (fx is null), and "기록 지우기" has finished when it answers', async t => {
  const home = await mkdtemp(join(tmpdir(), 'tosshist3-'));
  const file = join(home, 'asset-log.json');
  const assetLog = createAssetLog({ file });
  const boom = () => json(500, { error: { code: 'x' } });
  const { toss } = make({ '/api/v1/exchange-rate': boom, '/api/v1/market-calendar/KR': boom, '/api/v1/market-calendar/US': boom });
  const server = createServer();
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  server.on('request', createApp({ port, env: { JARVIS_HOME: home, JARVIS_CONFIG: join(home, 'cfg.json'), JARVIS_VAULT: join(home, 'none') }, toss, assetLog, fetchFn: async () => { throw new Error('offline'); } }));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const H = { 'x-jarvis': '1' };
  const acct = await (await fetch(`http://127.0.0.1:${port}/api/toss/account`, { headers: H })).json();
  assert.equal(acct.ok, true); assert.equal(acct.fx, null); assert.equal(acct.items.length, 2);
  // the fixture holds overseas stock and there is no rate: no half total is logged
  assert.deepEqual((await (await fetch(`http://127.0.0.1:${port}/api/toss/history`, { headers: H })).json()).points, []);
  await assetLog.record({ totals: { value: { krw: 5_000_000, usd: null }, cost: { krw: 4_000_000, usd: null } } });
  await assetLog.flush();
  assert.equal(JSON.parse(await readFileFs(file, 'utf8')).length, 1);
  assert.equal((await fetch(`http://127.0.0.1:${port}/api/toss/history-clear`, { method: 'POST', headers: H })).status, 200);
  await assert.rejects(readFileFs(file, 'utf8'), { code: 'ENOENT' }); // gone by the time the answer arrived
});

// ---- moving-average backtest on the daily bars (read-only; nothing of the account)
const dayBars = n => ({ result: { candles: Array.from({ length: n }, (_, k) => { const i = n - 1 - k, d = new Date(Date.UTC(2025, 0, 1) + i * 86_400_000).toISOString().slice(0, 10), c = 100 + Math.round(Math.sin(i / 6) * 15 + i * 0.1); return { timestamp: `${d}T00:00:00+09:00`, openPrice: String(c), highPrice: String(c + 1), lowPrice: String(c - 1), closePrice: String(c), volume: '1000', currency: 'KRW' }; }), nextBefore: null } });

test('backtest route: needs x-jarvis, runs on the daily bars, returns only numbers and dates, and says why in plain words when the setting or data is bad', async t => {
  const home = await mkdtemp(join(tmpdir(), 'tossbt-'));
  const { toss, srv } = make({ '/api/v1/candles': () => json(200, dayBars(120)) });
  const server = createServer();
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  server.on('request', createApp({ port, env: { JARVIS_HOME: home, JARVIS_CONFIG: join(home, 'cfg.json'), JARVIS_VAULT: join(home, 'none') }, toss, fetchFn: async () => { throw new Error('offline'); } }));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const H = { 'x-jarvis': '1' };
  const get = (p, h = H) => fetch(`http://127.0.0.1:${port}${p}`, { headers: h });
  assert.equal((await get('/api/toss/backtest?symbol=005930', {})).status, 403);
  const text = await (await get('/api/toss/backtest?symbol=005930&short=5&long=20&costBp=10')).text(), r = JSON.parse(text);
  assert.equal(r.ok, true); assert.equal(r.symbol, '005930'); assert.equal(r.bars, 120); assert.equal(r.short, 5); assert.equal(r.long, 20); assert.equal(r.costBp, 10);
  assert.ok(Number.isFinite(r.strategy.total) && Number.isFinite(r.hold.annual) && r.curve.length > 10);
  assert.ok(!text.includes(ACCOUNT_NO) && !text.includes(SECRET));
  const calls = srv.calls.filter(c => c.path === '/api/v1/candles'); assert.ok(calls.length >= 1 && calls.every(c => c.method === 'GET'));
  assert.equal(srv.calls.filter(c => c.method !== 'GET' && !/token/.test(c.path)).length, 0); // nothing but reads
  const before = srv.calls.filter(c => c.path === '/api/v1/candles').length;
  for (const q of ['short=60&long=20', 'short=x', 'costBp=-5', 'costBp=99999', 'long=500']) { const b = await (await get(`/api/toss/backtest?symbol=005930&${q}`)).json(); assert.equal(b.ok, false, q); assert.equal(typeof b.error, 'string'); }
  assert.equal(srv.calls.filter(c => c.path === '/api/v1/candles').length, before); // a bad setting never reaches Toss
  assert.equal(r.partial, false);
  const short = make({ '/api/v1/candles': () => json(200, dayBars(30)) }).toss; // default 20/60 needs 62 bars
  server.removeAllListeners('request');
  server.on('request', createApp({ port, env: { JARVIS_HOME: home, JARVIS_CONFIG: join(home, 'cfg.json'), JARVIS_VAULT: join(home, 'none') }, toss: short, fetchFn: async () => { throw new Error('offline'); } }));
  const s = await (await get('/api/toss/backtest?symbol=005930')).json(); assert.equal(s.ok, false); assert.match(s.error, /너무 짧습니다 \(30개, 최소 62개\)/);
  assert.notEqual((await (await get('/api/toss/backtest?symbol=..%2Fx')).json()).ok, true);
  assert.notEqual((await (await get('/api/toss/backtest')).json()).ok, true);
});

test('levels route: needs x-jarvis, only reads daily bars, returns numbers and dates (nothing of the account), and explains short or bad history in plain words', async t => {
  const home = await mkdtemp(join(tmpdir(), 'tosslv-'));
  const { toss, srv } = make({ '/api/v1/candles': () => json(200, dayBars(200)) }); // the fake Toss gives one page (200 bars); the real one pages up to ~1,000
  const server = createServer();
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const port = server.address().port, env = { JARVIS_HOME: home, JARVIS_CONFIG: join(home, 'cfg.json'), JARVIS_VAULT: join(home, 'none') };
  server.on('request', createApp({ port, env, toss, fetchFn: async () => { throw new Error('offline'); } }));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const H = { 'x-jarvis': '1' };
  const get = (p, h = H) => fetch(`http://127.0.0.1:${port}${p}`, { headers: h });
  assert.equal((await get('/api/toss/levels?symbol=005930', {})).status, 403);
  const text = await (await get('/api/toss/levels?symbol=005930')).text(), r = JSON.parse(text);
  assert.equal(r.ok, true); assert.equal(r.symbol, '005930'); assert.equal(r.bars, 200); assert.equal(r.partial, false);
  assert.deepEqual(r.horizons.map(h => h.key), ['short', 'mid', 'long']);
  assert.ok(r.horizons.slice(0, 2).every(h => h.ok && h.stop < h.entry && h.entry < h.target));
  assert.equal(r.horizons[2].ok, false); assert.match(r.horizons[2].reason, /240개 이상 필요한데 200개뿐/); // long needs 240 bars: said in plain words, the other two still work
  assert.equal(r.chart.bars.length, 200); assert.deepEqual(Object.keys(r.chart.sma).sort(), ['20', '200', '60']); assert.ok(Object.values(r.chart.sma).every(a => a.length === 200)); // what the chart draws: the bars and the three averages, market data only
  assert.deepEqual(Object.keys(r.chart.bars[0]).sort(), ['c', 'h', 'l', 'o', 't']);
  assert.deepEqual(Object.keys(r.channels).sort(), ['10', '5']); for (const k of [5, 10]) { const c = r.channels[k]; assert.ok(c && !c.offscale, `channel ${k} exists on this data`); assert.equal(c.K, k); assert.ok(c.upper.length === 2 && c.lower.length === 2 && c.p1.t < c.p2.t); } assert.notDeepEqual(r.channels[5], r.channels[10]); assert.ok(r.range && !r.range.offscale && r.range.base.length === 2 && r.range.parallel.length === 2 && r.range.hi.h >= r.range.lo.l, r.range.fib.length === 3, 'all-period parallel is returned'); // 전체 기간 평행선
  assert.ok(r.diag && 'high' in r.diag && 'low' in r.diag, 'diag (고점·저점 빗각) is returned; each may be null on this data');
  assert.deepEqual(Object.keys(r.trend).sort(), ['10', '5'], 'trend channel (추세 채널·피보나치) per swing size; each may be null on this data');
  assert.deepEqual(Object.keys(r.protractor).sort(), ['10', '5'], 'protractor channel (각도기, 0.5 간격) per swing size; each may be null on this data');
  assert.deepEqual(Object.keys(r.swing).sort(), ['10', '5'], 'swing high-low diagonal per swing size'); assert.ok(r.weekly.chart.bars.length > 20 && r.weekly.chart.bars.length < r.chart.bars.length / 3, 'weekly bars: about a fifth of the daily ones'); assert.deepEqual(Object.keys(r.weekly).sort(), ['channels', 'chart', 'diag', 'protractor', 'range', 'swing', 'trend']); // the channel the chart draws, per swing size
  assert.ok(!text.includes(ACCOUNT_NO) && !text.includes(SECRET));
  assert.ok(srv.calls.filter(c => c.path === '/api/v1/candles').length >= 1);
  assert.equal(srv.calls.filter(c => c.method !== 'GET' && !/token/.test(c.path)).length, 0); // nothing but reads
  assert.equal(srv.calls.filter(c => /holdings|accounts|orders/.test(c.path)).length, 0); // the account is not touched for this
  const short = make({ '/api/v1/candles': () => json(200, dayBars(20)) }).toss;
  server.removeAllListeners('request');
  server.on('request', createApp({ port, env, toss: short, fetchFn: async () => { throw new Error('offline'); } }));
  const s = await (await get('/api/toss/levels?symbol=005930')).json(); assert.equal(s.ok, false); assert.match(s.error, /너무 짧습니다 \(20개, 최소 30개\)/);
  assert.notEqual((await (await get('/api/toss/levels?symbol=..%2Fx')).json()).ok, true);
  assert.notEqual((await (await get('/api/toss/levels')).json()).ok, true);
});

test('styles route: needs x-jarvis, reads daily bars only, says in plain words which rules lack data, returns no account information', async t => {
  const home = await mkdtemp(join(tmpdir(), 'tossst-'));
  const { toss, srv } = make({ '/api/v1/candles': () => json(200, dayBars(200)) });
  const server = createServer();
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const port = server.address().port, env = { JARVIS_HOME: home, JARVIS_CONFIG: join(home, 'cfg.json'), JARVIS_VAULT: join(home, 'none') };
  server.on('request', createApp({ port, env, toss, fetchFn: async () => { throw new Error('offline'); } }));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const get = (p, h = { 'x-jarvis': '1' }) => fetch(`http://127.0.0.1:${port}${p}`, { headers: h });
  assert.equal((await get('/api/toss/styles?symbol=005930', {})).status, 403);
  const text = await (await get('/api/toss/styles?symbol=005930')).text(), r = JSON.parse(text);
  assert.equal(r.ok, true); assert.equal(r.bars, 200); assert.deepEqual(r.styles.map(x => x.key), ['turtle20', 'turtle55', 'minervini', 'darvas', 'channel5', 'channel10', 'diag_high', 'diag_fib1', 'diag_fib05', 'oneil', 'high52']);
  const by = k => r.styles.find(x => x.key === k);
  assert.equal(by('turtle20').ok, true); assert.equal(by('turtle20').conds.length, 1); assert.equal(by('oneil').ok, true);
  assert.equal(by('minervini').ok, false); assert.match(by('minervini').reason, /251개 이상 필요한데 200개뿐/);
  assert.ok(!text.includes(ACCOUNT_NO) && !text.includes(SECRET));
  assert.equal(srv.calls.filter(c => c.method !== 'GET' && !/token/.test(c.path)).length, 0);
  assert.equal(srv.calls.filter(c => /holdings|accounts|orders/.test(c.path)).length, 0);
  assert.notEqual((await (await get('/api/toss/styles?symbol=..%2Fx')).json()).ok, true);
});

// a Toss that has 2400 daily bars: 200 per page, nextBefore pointing at the oldest bar of the page
function pagedDays(total) {
  const day = i => new Date(Date.UTC(2020, 0, 1) + i * 86_400_000).toISOString().slice(0, 10) + 'T00:00:00+09:00';
  return { '/api/v1/candles': c => {
    const before = c.query.before ? Date.parse(c.query.before) : Infinity, all = Array.from({ length: total }, (_, i) => i).filter(i => Date.parse(day(i)) < before).slice(-Math.min(200, Number(c.query.count)));
    const rows = all.reverse().map(i => ({ timestamp: day(i), openPrice: '100', highPrice: '101', lowPrice: '99', closePrice: '100', volume: '1000', currency: 'KRW' }));
    return json(200, { result: { candles: rows, nextBefore: all.length && all.at(-1) > 0 ? day(all.at(-1)) : null } });
  } };
}
test('dailyHistory gathers up to 2500 daily bars (13 pages), the first 1000 are required, the rest is a bonus', async () => {
  const { toss, srv } = make(pagedDays(2400));
  const h = await toss.dailyHistory({ symbol: '005930' });
  assert.equal(h.candles.length, 2400, 'all 2400 bars of the history'); assert.equal(h.partial, false);
  assert.equal(srv.calls.filter(c => c.path === '/api/v1/candles').length, 12, '12 pages of 200');
  assert.ok(h.candles[0].t < h.candles.at(-1).t, 'oldest first');
});
test('dailyHistory: a slow or failing page after 1000 bars is not "partial"; before 1000 bars it is', async () => {
  let page = 0; const over = pagedDays(2400);
  const base = over['/api/v1/candles']; over['/api/v1/candles'] = (c, n) => { page++; if (page >= 7) return json(500, { error: { code: 'x' } }); return base(c, n); };
  const ok = await make(over).toss.dailyHistory({ symbol: '005930' }); assert.equal(ok.candles.length, 1200, '6 good pages'); assert.equal(ok.partial, false, 'more than 1000 bars arrived: the answer counts as complete');
  page = 0; const over2 = pagedDays(2400), base2 = over2['/api/v1/candles']; over2['/api/v1/candles'] = (c, n) => { page++; if (page >= 4) return json(500, { error: { code: 'x' } }); return base2(c, n); };
  const bad = await make(over2).toss.dailyHistory({ symbol: '005930' }); assert.equal(bad.candles.length, 600); assert.equal(bad.partial, true, 'fewer than 1000 bars: partial, so the next look tries again');
});
test('dailyHistory goes through the relay too, and returns the bars oldest first', async t => {
  const local = make({ '/api/v1/candles': () => json(200, dayBars(40)) }).toss;
  const { base } = await relayUp(t, local);
  const remote = createRemoteToss({ base, token: TOKEN });
  const r = await remote.dailyHistory({ symbol: '005930' });
  assert.equal(r.candles.length, 40); assert.ok(r.candles[0].t < r.candles.at(-1).t); assert.equal(r.currency, 'KRW');
  await assert.rejects(remote.dailyHistory({ symbol: '../x' }), TossError);
});
