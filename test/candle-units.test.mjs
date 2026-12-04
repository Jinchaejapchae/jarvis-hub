import test from 'node:test';
import assert from 'node:assert/strict';
import { CANDLE_UNITS, TossError, createToss, mergeDays, mergeMinutes } from '../server/toss.mjs';

// a minute bar is stamped with its END: the bar of 09:00-09:01 is "09:01"
const KST = (day, hh, mm) => `2026-03-${String(day).padStart(2, '0')}T${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:00+09:00`;
const bar = (t, o, h, l, c, v = 10) => ({ t, o, h, l, c, v });

test('mergeMinutes: 5-minute buckets start at 09:00; open of the first, close of the last, extremes of all, volume summed, stamped with the last bar', () => {
  const rows = [bar(KST(25, 9, 1), 100, 102, 99, 101, 1), bar(KST(25, 9, 2), 101, 105, 100, 104, 2), bar(KST(25, 9, 3), 104, 104, 98, 99, 3), bar(KST(25, 9, 4), 99, 100, 97, 98, 4), bar(KST(25, 9, 5), 98, 99, 96, 97, 5), // 09:00-09:05
    bar(KST(25, 9, 6), 97, 98, 95, 96, 6)]; // 09:05-09:10 (partial)
  const m = mergeMinutes(rows, 5, 'KR');
  assert.equal(m.length, 2);
  assert.deepEqual(m[0], { t: KST(25, 9, 5), o: 100, h: 105, l: 96, c: 97, v: 15 });
  assert.deepEqual(m[1], { t: KST(25, 9, 6), o: 97, h: 98, l: 95, c: 96, v: 6 });
});

test('mergeMinutes: a new day starts a new bucket, the 60-minute bars of Korea are 09:00-10:00, 10:00-11:00 …', () => {
  const rows = [];
  for (const d of [24, 25]) for (let m = 1; m <= 150; m++) { const t = new Date(Date.parse(KST(d, 9, 0)) + m * 60_000); rows.push(bar(t.toISOString(), 100 + m, 101 + m, 99 + m, 100 + m, 1)); }
  const h = mergeMinutes(rows, 60, 'KR');
  assert.equal(h.length, 6); // 2 days x (60 + 60 + 30 minutes)
  assert.equal(h[0].v, 60); assert.equal(h[1].v, 60); assert.equal(h[2].v, 30); assert.equal(h[3].v, 60); // the day change never glues two days together
  assert.equal(h[0].o, 101); assert.equal(h[0].c, 160); assert.equal(h[1].o, 161);
});

test('mergeMinutes: US buckets start at 09:30 New York time (also across the summer-time change)', () => {
  const at = iso => ({ t: iso, o: 10, h: 11, l: 9, c: 10, v: 1 });
  // winter (UTC-5): 09:30 NY = 14:30Z ; summer (UTC-4): 09:30 NY = 13:30Z. A 30-minute bar's end 10:00 NY must close the first bucket.
  for (const [open, off] of [['14:30', '2026-01-14'], ['13:30', '2026-07-14']]) {
    const start = Date.parse(`${off}T${open}:00Z`);
    const rows = Array.from({ length: 60 }, (_, i) => at(new Date(start + (i + 1) * 60_000).toISOString()));
    const m = mergeMinutes(rows, 30, 'US');
    assert.equal(m.length, 2, off); assert.equal(m[0].v, 30); assert.equal(m[1].v, 30);
  }
});

test('mergeMinutes: missing volume stays missing, not zero; one bar in, one bar out; nothing in, nothing out', () => {
  const m = mergeMinutes([{ t: KST(25, 9, 1), o: 1, h: 2, l: 1, c: 2, v: null }], 5, 'KR');
  assert.equal(m.length, 1); assert.equal(m[0].v, null);
  assert.deepEqual(mergeMinutes([], 5, 'KR'), []);
});

test('mergeDays: weeks start on Monday, months on the 1st; the bar carries the last trading day', () => {
  const day = (d, o, h, l, c, v = 100) => ({ t: `2026-03-${String(d).padStart(2, '0')}T00:00:00+09:00`, o, h, l, c, v });
  // 2026-03-02 is a Monday; 03-06 a Friday; 03-09 the next Monday
  const rows = [day(2, 10, 12, 9, 11), day(3, 11, 13, 10, 12), day(6, 12, 15, 11, 14), day(9, 14, 16, 13, 15), day(31, 15, 18, 14, 17), { t: '2026-04-01T00:00:00+09:00', o: 17, h: 20, l: 16, c: 19, v: 100 }];
  const w = mergeDays(rows, '1w');
  assert.equal(w.length, 3); // 03-02..06, 03-09, and 03-31 + 04-01 (the same Monday-based week)
  assert.deepEqual(w[0], { t: '2026-03-06T00:00:00+09:00', o: 10, h: 15, l: 9, c: 14, v: 300 });
  const mo = mergeDays(rows, '1M');
  assert.equal(mo.length, 2);
  assert.deepEqual(mo[0], { t: '2026-03-31T00:00:00+09:00', o: 10, h: 18, l: 9, c: 17, v: 500 });
  assert.equal(mo[1].o, 17);
});

// ---- a fake candles endpoint that pages like the spec: newest first, at most 200, `nextBefore` = the oldest time of the page (inclusive: the next page repeats it)
const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
function pagedServer({ series, failOnPage = null, loopForever = false, throwOnPage = null }) {
  const calls = [];
  const handler = async (url, init = {}) => {
    const u = new URL(url);
    if (u.pathname === '/oauth2/token') return json(200, { access_token: 'tok-1-abcdefghij', token_type: 'Bearer', expires_in: 3600 });
    if (u.pathname !== '/api/v1/candles') return json(404, { error: { code: 'x' } });
    const q = Object.fromEntries(u.searchParams); calls.push(q);
    if (throwOnPage && calls.length === throwOnPage) throw new TypeError('fetch failed');
    if (failOnPage && calls.length === failOnPage.page) return json(failOnPage.status, { error: { code: failOnPage.code ?? 'x' } });
    const count = Math.min(200, Number(q.count)), before = q.before ? Date.parse(q.before) : Infinity;
    const pool = loopForever ? series : series.filter(r => Date.parse(r.timestamp) <= before); // newest first already; a broken server may ignore the cursor
    const page = pool.slice(0, count);
    const more = pool.length > page.length;
    return json(200, { result: { candles: page, nextBefore: loopForever ? page.at(-1)?.timestamp ?? null : more ? page.at(-1).timestamp : null } });
  };
  return { handler, calls };
}
const makeToss = srv => createToss({ creds: async () => ({ id: 'tsck_live_testclientid123', secret: 's_testsecret_abcdefghijklmnop' }), fetchFn: srv.handler, now: () => Date.parse('2026-03-25T10:00:00+09:00'), sleep: async () => {} });
// 5 trading days of 1-minute bars, 09:01..15:30 (390 a day), newest first
function minuteSeries() {
  const out = [];
  for (const d of [25, 24, 23, 20, 19]) for (let m = 390; m >= 1; m--) { const t = new Date(Date.parse(KST(d, 9, 0)) + m * 60_000); out.push({ timestamp: t.toISOString().replace('Z', '+00:00'), openPrice: '100', highPrice: '101', lowPrice: '99', closePrice: '100', volume: '1', currency: 'KRW' }); }
  return out;
}

test('units: the list is the native two plus the merged ones', () => {
  assert.deepEqual(CANDLE_UNITS, ['1m', '3m', '5m', '10m', '15m', '30m', '60m', '1d', '1w', '1M']);
});

test('a 60-minute chart is built from several pages of 1-minute bars, following nextBefore without repeating bars', async () => {
  const srv = pagedServer({ series: minuteSeries() });
  const r = await makeToss(srv).candles({ symbol: '005930', interval: '60m', count: 100 });
  assert.ok(srv.calls.length >= 2 && srv.calls.length <= 6, `calls ${srv.calls.length}`);
  assert.ok(srv.calls.every(c => c.interval === '1m' && Number(c.count) <= 200));
  assert.ok(srv.calls.slice(1).every(c => c.before), 'later pages carry the cursor');
  const total = r.candles.reduce((a, c) => a + c.v, 0);
  // 1,000 minutes are fetched (nothing counted twice: the inclusive cursor repeats one bar per page); the oldest bucket holds only 10 of its 60 minutes and is dropped
  assert.equal(total, 990);
  assert.ok(r.candles.every(c => c.v === 60 || c.v === 30), 'no partly filled bar is shown');
  assert.equal(r.interval, '60m');
});

test('a 5-minute chart returns the latest `count` bars, oldest first', async () => {
  const srv = pagedServer({ series: minuteSeries() });
  const r = await makeToss(srv).candles({ symbol: '005930', interval: '5m', count: 20 });
  assert.equal(r.candles.length, 20);
  const ts = r.candles.map(c => Date.parse(c.t));
  assert.deepEqual([...ts].sort((a, b) => a - b), ts);
  assert.equal(ts.at(-1), Date.parse(KST(25, 15, 30))); // the latest bar is the last minute of the latest day
});

test('weekly and monthly charts come from daily bars', async () => {
  const days = Array.from({ length: 70 }, (_, i) => { const t = new Date(Date.UTC(2026, 0, 1 + i)); return { timestamp: `${t.toISOString().slice(0, 10)}T00:00:00+09:00`, openPrice: '10', highPrice: '12', lowPrice: '9', closePrice: '11', volume: '5', currency: 'KRW' }; }).reverse();
  const srv = pagedServer({ series: days });
  const toss = makeToss(srv);
  const w = await toss.candles({ symbol: '005930', interval: '1w', count: 50 });
  assert.ok(srv.calls.every(c => c.interval === '1d'));
  assert.ok(w.candles.length >= 9 && w.candles.length <= 11, `weeks ${w.candles.length}`);
  const mo = await toss.candles({ symbol: '005930', interval: '1M', count: 50 });
  assert.equal(mo.candles.length, 3); // January, February, March (to the 11th)
});

test('paging never loops: a cursor that repeats stops, and a page of nothing new stops', async () => {
  const srv = pagedServer({ series: minuteSeries(), loopForever: true });
  const r = await makeToss(srv).candles({ symbol: '005930', interval: '30m', count: 100 });
  assert.equal(srv.calls.length, 2, `calls ${srv.calls.length}`); // the second page brings nothing new: stop
  assert.ok(r.candles.length > 0);
});

test('a later page that fails keeps what was gathered; a key problem on a later page is an error; the first page failing is an error', async () => {
  const keep = pagedServer({ series: minuteSeries(), failOnPage: { page: 2, status: 500 } });
  const r = await makeToss(keep).candles({ symbol: '005930', interval: '60m', count: 100 });
  assert.ok(r.candles.length > 0);
  const ip = pagedServer({ series: minuteSeries(), failOnPage: { page: 2, status: 403, code: 'ip-not-allowed' } });
  await assert.rejects(makeToss(ip).candles({ symbol: '005930', interval: '60m', count: 100 }), e => e instanceof TossError && e.kind === 'ip');
  const first = pagedServer({ series: minuteSeries(), failOnPage: { page: 1, status: 400 } });
  await assert.rejects(makeToss(first).candles({ symbol: '005930', interval: '60m', count: 100 }), e => /봉을 받지 못했습니다/.test(e.message));
});

test('1m and 1d stay a single call when the asked bars fit one page', async () => {
  const srv = pagedServer({ series: minuteSeries() });
  const r = await makeToss(srv).candles({ symbol: '005930', interval: '1m', count: 100 });
  assert.equal(srv.calls.length, 1); assert.equal(r.candles.length, 100);
});

test('mergeMinutes: the print at exactly the closing time joins the last bucket (KR 15:30, US 16:00), never a one-minute bar of its own', () => {
  const kr = [];
  for (let m = 1; m <= 391; m++) kr.push(bar(new Date(Date.parse(KST(25, 9, 0)) + m * 60_000).toISOString(), 1, 2, 1, 2, 1)); // 09:01 .. 15:31 (the 15:30:00 print)
  for (const n of [3, 5, 10, 15, 30]) { const m = mergeMinutes(kr, n, 'KR'); assert.equal(m.length, 390 / n, `${n}m`); assert.equal(m.at(-1).v, n + 1, `${n}m last`); }
  assert.equal(mergeMinutes(kr, 60, 'KR').length, 7);
  const us = [];
  for (let m = 1; m <= 391; m++) us.push(bar(new Date(Date.parse('2026-01-14T14:30:00Z') + m * 60_000).toISOString(), 1, 2, 1, 2, 1)); // 09:31 .. 16:01 NY
  assert.equal(mergeMinutes(us, 30, 'US').length, 13);
});

test('mergeMinutes: US 60-minute buckets start at 09:30 New York time on both sides of the summer-time change', () => {
  // Friday 2026-03-06 is winter time (09:30 NY = 14:30Z), Monday 2026-03-09 summer time (13:30Z); also Fri 10-30 / Mon 11-02 the other way round
  for (const open of ['2026-03-06T14:30:00Z', '2026-03-09T13:30:00Z', '2026-10-30T13:30:00Z', '2026-11-02T14:30:00Z']) {
    const rows = Array.from({ length: 390 }, (_, i) => bar(new Date(Date.parse(open) + (i + 1) * 60_000).toISOString(), 1, 2, 1, 2, 1));
    const m = mergeMinutes(rows, 60, 'US');
    assert.deepEqual(m.map(x => x.v), [60, 60, 60, 60, 60, 60, 30], open);
  }
});

test('mergeDays: a stamp in UTC is read on the exchange clock (Korean midnight = 15:00Z of the day before)', () => {
  const rows = [{ t: '2026-03-05T15:00:00Z', o: 1, h: 2, l: 1, c: 2, v: 1 }, { t: '2026-03-08T15:00:00Z', o: 2, h: 3, l: 2, c: 3, v: 1 }, // Fri 03-06 and Mon 03-09 (KST)
    { t: '2026-03-31T15:00:00Z', o: 3, h: 4, l: 3, c: 4, v: 1 }]; // 04-01 KST
  assert.equal(mergeDays(rows, '1w', 'KR').length, 3);
  assert.equal(mergeDays(rows, '1M', 'KR').length, 2);
});

test('a timeout on a later page keeps the gathered bars and is not cached; a later 5xx likewise', async () => {
  const net = pagedServer({ series: minuteSeries(), throwOnPage: 3 });
  const toss = makeToss(net);
  const r = await toss.candles({ symbol: '005930', interval: '60m', count: 100 });
  assert.ok(r.candles.length > 0);
  const calls1 = net.calls.length;
  await toss.candles({ symbol: '005930', interval: '60m', count: 100 });
  assert.ok(net.calls.length > calls1, 'the cut-short answer was asked for again');
  const five = pagedServer({ series: minuteSeries(), failOnPage: { page: 2, status: 500 } });
  const t2 = makeToss(five);
  await t2.candles({ symbol: '005930', interval: '60m', count: 100 });
  const c2 = five.calls.length;
  await t2.candles({ symbol: '005930', interval: '60m', count: 100 });
  assert.ok(five.calls.length > c2);
  const ok = pagedServer({ series: minuteSeries() }); const t3 = makeToss(ok);
  await t3.candles({ symbol: '005930', interval: '60m', count: 100 });
  const c3 = ok.calls.length;
  await t3.candles({ symbol: '005930', interval: '60m', count: 100 });
  assert.equal(ok.calls.length, c3, 'a complete answer is kept');
});

test('a short history that fits is shown whole, first bucket included', async () => {
  const srv = pagedServer({ series: minuteSeries().slice(0, 100) }); // 100 minutes only: the history ends inside the page
  const r = await makeToss(srv).candles({ symbol: '005930', interval: '30m', count: 50 });
  assert.equal(r.candles.reduce((a, c) => a + c.v, 0), 100);
});
