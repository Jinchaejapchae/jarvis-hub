import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { fetchQuote, marketSnapshot, parseChart, resetMarketCache, SYMBOLS } from '../server/market.mjs';
import { boardHighlights } from '../server/board.mjs';

const chart = (price, prev, t = 1795809594) => ({ chart: { result: [{ meta: { regularMarketPrice: price, chartPreviousClose: prev, regularMarketTime: t } }] } });
const ok = body => ({ ok: true, status: 200, json: async () => body });

beforeEach(resetMarketCache);

test('parseChart computes the change from the previous close', () => {
  const q = parseChart(chart(110, 100));
  assert.equal(q.change, 10);
  assert.equal(q.changePct, 10);
  assert.equal(q.time, 1795809594000);
});

test('parseChart refuses missing or nonsense data', () => {
  assert.equal(parseChart({}), null);
  assert.equal(parseChart(chart(100, 0)), null);
  assert.equal(parseChart(chart('x', 100)), null);
});

test('fetchQuote reports HTTP errors and exceptions instead of throwing', async () => {
  const def = SYMBOLS[0];
  assert.match((await fetchQuote(def, async () => ({ ok: false, status: 429 }))).error, /429/);
  assert.match((await fetchQuote(def, async () => { throw new Error('offline'); })).error, /offline/);
  assert.match((await fetchQuote(def, async () => ok({}))).error, /형식/);
});

test('marketSnapshot caches for a minute and one failing symbol does not hide the others', async () => {
  let calls = 0;
  const f = async url => { calls++; return String(url).includes('KS11') ? { ok: false, status: 500 } : ok(chart(100, 99)); };
  const a = await marketSnapshot(f, 1_000_000);
  assert.equal(a.length, SYMBOLS.length);
  assert.ok(a[0].error && !a[1].error);
  const n = calls;
  await marketSnapshot(f, 1_030_000);
  assert.equal(calls, n, 'served from cache');
  await marketSnapshot(f, 1_070_000);
  assert.ok(calls > n, 'refetched after the cache expired');
});

test('boardHighlights summarises the board, and says so when it is off', async () => {
  const row = { symbol: '005930', name: '삼성전자', sector: '반도체', changePct: 3.2, price: 180000, buildUp: { label: '거래량 실린 상승' }, conviction: { held: 3, counted: 4 }, relativeVolume: 2.5 };
  const urls = [];
  const f = async url => { urls.push(String(url)); return ok({ marketOpen: false, asOf: 'T', sessionDate: '2026-11-27', counts: { a: 1 }, results: [row] }); };
  const b = await boardHighlights('http://localhost:5199', f);
  assert.equal(b.running, true);
  assert.equal(b.up[0].name, '삼성전자');
  assert.equal(b.up[0].held, 3);
  assert.ok(urls.some(u => u.includes('buildUp=ACCUMULATION')) && urls.some(u => u.includes('buildUp=DISTRIBUTION')));
  const off = await boardHighlights('http://localhost:5199', async () => { throw new Error('ECONNREFUSED'); });
  assert.equal(off.running, false);
  assert.match(off.error, /ECONNREFUSED/);
});

test('a failed snapshot is not cached, so the next call retries', async () => {
  let calls = 0;
  const bad = async () => { calls++; return { ok: false, status: 500 }; };
  await marketSnapshot(bad, 5_000_000);
  const n = calls;
  await marketSnapshot(bad, 5_000_100);
  assert.ok(calls > n, 'retried straight away');
});

test('the 10-year yield change is in basis points (percentage points x 100)', async () => {
  const q = await fetchQuote(SYMBOLS.find(s => s.id === 'us10y'), async () => ok(chart(4.936, 4.848)));
  assert.equal(Math.round(q.changeBp * 10) / 10, 8.8);
  assert.equal((await fetchQuote(SYMBOLS[0], async () => ok(chart(110, 100)))).changeBp, undefined, 'only yields carry bp');
});
