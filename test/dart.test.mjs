import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deflateRawSync } from 'node:zlib';
import { cleanStocks, createDart, dartProblem, parseCorpXml, parseList, unzipFirst } from '../server/dart.mjs';
import { createApp } from '../server/index.mjs';

const KEY = 'abcdef0123456789abcdef0123456789abcdef01';
const made = [];
after(() => Promise.all(made.map(d => rm(d, { recursive: true, force: true }))));
const tmp = async () => { const d = await mkdtemp(join(tmpdir(), 'dart-')); made.push(d); return d; };

// a real zip with one deflated file (sizes only in the central directory, like a streamed zip)
function zip(name, text, method = 8) {
  const raw = Buffer.from(text);
  const data = method === 8 ? deflateRawSync(raw) : raw;
  const nm = Buffer.from(name);
  const lh = Buffer.alloc(30); lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(method, 8); lh.writeUInt16LE(nm.length, 26);
  const cd = Buffer.alloc(46); cd.writeUInt32LE(0x02014b50, 0); cd.writeUInt16LE(method, 10); cd.writeUInt32LE(data.length, 20); cd.writeUInt32LE(raw.length, 24); cd.writeUInt16LE(nm.length, 28); cd.writeUInt32LE(0, 42);
  const body = Buffer.concat([lh, nm, data]);
  const eocd = Buffer.alloc(22); eocd.writeUInt32LE(0x06054b50, 0); eocd.writeUInt16LE(1, 8); eocd.writeUInt16LE(1, 10); eocd.writeUInt32LE(46 + nm.length, 12); eocd.writeUInt32LE(body.length, 16);
  return Buffer.concat([body, cd, nm, eocd]);
}
const CORP_XML = `<?xml version="1.0" encoding="UTF-8"?><result>
<list><corp_code>00126380</corp_code><corp_name>삼성전자</corp_name><stock_code>005930</stock_code><modify_date>20240101</modify_date></list>
<list><corp_code>00164779</corp_code><corp_name>SK하이닉스</corp_name><stock_code>000660</stock_code></list>
<list><corp_code>00999999</corp_code><corp_name>비상장 회사</corp_name><stock_code> </stock_code></list>
<list><corp_code>12</corp_code><corp_name>잘못된 번호</corp_name><stock_code>111111</stock_code></list>
<list><corp_code>00555555</corp_code><corp_name>A &amp; B</corp_name><stock_code>035720</stock_code></list></result>`;

test('zip: deflated and stored files are read; anything odd throws', () => {
  assert.equal(unzipFirst(zip('a.xml', CORP_XML)).toString(), CORP_XML);
  assert.equal(unzipFirst(zip('a.xml', 'plain', 0)).toString(), 'plain');
  assert.throws(() => unzipFirst(Buffer.from('{"status":"010"}')));
  assert.throws(() => unzipFirst(Buffer.alloc(10)));
  assert.throws(() => unzipFirst(zip('a.xml', CORP_XML).subarray(0, 60)));
  assert.throws(() => unzipFirst('not a buffer'));
});

test('corp xml: only listed companies with good codes, names unescaped', () => {
  const m = parseCorpXml(CORP_XML);
  assert.deepEqual(Object.keys(m).sort(), ['000660', '005930', '035720']);
  assert.deepEqual(Object.keys(parseCorpXml('<list><corp_code>00123456</corp_code><corp_name>새 코드</corp_name><stock_code>0126Z0</stock_code></list>')), ['0126Z0']);
  assert.deepEqual(m['005930'], { corp: '00126380', name: '삼성전자' });
  assert.equal(m['035720'].name, 'A & B');
});

test('list: dates, DART viewer links, control characters, bad rows and status codes', () => {
  const r = parseList({ status: '000', list: [
    { rcept_no: '20261125000123', rcept_dt: '20261125', report_nm: '분기보고서\n(2026.09)', flr_nm: '삼성전자' },
    { rcept_no: 'javascript:1', rcept_dt: '20261125', report_nm: 'x', flr_nm: 'y' },
    { rcept_no: '20261124000001', rcept_dt: 'bad', report_nm: null },
  ] });
  assert.equal(r.items.length, 2);
  assert.deepEqual(r.items[0], { date: '2026-11-25', title: '분기보고서 (2026.09)', filer: '삼성전자', url: 'https://dart.fss.or.kr/dsaf001/main.do?rcpNo=20261125000123' });
  assert.equal(r.items[1].date, '');
  assert.deepEqual(parseList({ status: '013', message: 'none' }), { items: [] });
  assert.equal(parseList({ status: '010', message: `key ${KEY}` }).error, dartProblem('010'));
  assert.ok(!JSON.stringify(parseList({ status: '010', message: `key ${KEY}` })).includes(KEY));
  assert.ok(parseList(null).error);
  assert.deepEqual(parseList({ status: '000' }), { items: [] });
});

test('stock codes: six digits, no repeats, at most 20', () => {
  assert.deepEqual(cleanStocks(['005930', ' 000660 ', '005930', 'abc', '12345', 7, null, '0126z0']), ['005930', '000660', '0126Z0']);
  assert.equal(cleanStocks(Array.from({ length: 40 }, (_, i) => String(100000 + i))).length, 20);
  assert.deepEqual(cleanStocks('005930'), []);
});

function fakeDartFetch(log, { corpBody = zip('CORPCODE.xml', CORP_XML), list = code => ({ status: '000', list: [{ rcept_no: `2026112500${code.slice(-4)}00`.slice(0, 14).padEnd(14, '0'), rcept_dt: '20261125', report_nm: `공시 ${code}`, flr_nm: '회사' }] }) } = {}) {
  return async url => {
    log.push(String(url));
    const u = new URL(url);
    if (u.pathname.endsWith('corpCode.xml')) return { ok: true, status: 200, arrayBuffer: async () => corpBody.buffer.slice(corpBody.byteOffset, corpBody.byteOffset + corpBody.length) };
    if (u.pathname.endsWith('list.json')) return { ok: true, status: 200, json: async () => list(u.searchParams.get('corp_code')) };
    return { ok: false, status: 404 };
  };
}

test('dart: no key, no stocks -> plain messages, no network', async () => {
  const log = [];
  const a = createDart({ keyFn: async () => null, corpFile: join(await tmp(), 'c.json'), fetchFn: fakeDartFetch(log), stocks: () => ['005930'] });
  assert.match((await a.disclosures()).error, /키체인/);
  const b = createDart({ keyFn: async () => KEY, corpFile: join(await tmp(), 'c.json'), fetchFn: fakeDartFetch(log), stocks: () => [] });
  assert.match((await b.disclosures()).error, /종목/);
  assert.equal(log.length, 0);
  assert.deepEqual(await a.status(), { available: true, hasKey: false, stocks: ['005930'] });
  assert.deepEqual([(await a.disclosures()).hasKey, (await a.disclosures()).stocks], [false, ['005930']]);
});

test('dart: downloads the company list once, then lists filings per stock; the key only goes to DART', async () => {
  const dir = await tmp(), log = [];
  let t = Date.UTC(2026, 10, 30, 3);
  const d = createDart({ keyFn: async () => KEY, corpFile: join(dir, 'c.json'), fetchFn: fakeDartFetch(log), nowFn: () => t, stocks: () => ['005930', '000660', '999999'] });
  const r = await d.disclosures();
  assert.equal(r.ok, true);
  assert.equal(r.rows.length, 3);
  assert.equal(r.rows[0].name, '삼성전자');
  assert.equal(r.rows[0].items[0].title, '공시 00126380');
  assert.match(r.rows[2].error, /목록에 없는/);
  assert.ok(log.every(u => u.startsWith('https://opendart.fss.or.kr/api/')));
  assert.equal(log.filter(u => u.includes('corpCode.xml')).length, 1);
  assert.match(log.find(u => u.includes('list.json')), /bgn_de=20261116&end_de=20261130/);
  // cached: the same call within ten minutes does not touch the network again
  const n = log.length;
  await d.disclosures();
  assert.equal(log.length, n);
  // the company list is cached on disk for a week: a new instance does not download it again
  t += 11 * 60_000;
  const d2 = createDart({ keyFn: async () => KEY, corpFile: join(dir, 'c.json'), fetchFn: fakeDartFetch(log), nowFn: () => t, stocks: () => ['005930'] });
  await d2.disclosures();
  assert.equal(log.filter(u => u.includes('corpCode.xml')).length, 1);
  assert.ok(!(await readFile(join(dir, 'c.json'), 'utf8')).includes(KEY));
});

test('dart: a refused key and a broken download become plain words, never the key', async () => {
  const bad = Buffer.from(`<result><status>010</status><message>등록되지 않은 키 ${KEY}</message></result>`);
  const d = createDart({ keyFn: async () => KEY, corpFile: join(await tmp(), 'c.json'), fetchFn: fakeDartFetch([], { corpBody: bad }), stocks: () => ['005930'] });
  const r = await d.disclosures();
  assert.equal(r.ok, false);
  assert.equal(r.error, dartProblem('010'));
  assert.ok(!JSON.stringify(r).includes(KEY));
  const net = createDart({ keyFn: async () => KEY, corpFile: join(await tmp(), 'c.json'), fetchFn: async () => { throw new Error(`boom ${KEY}`); }, stocks: () => ['005930'] });
  const r2 = await net.disclosures();
  assert.equal(r2.ok, false);
  assert.ok(!JSON.stringify(r2).includes(KEY));
});

test('dart: one failing stock does not hide the others', async () => {
  const d = createDart({ keyFn: async () => KEY, corpFile: join(await tmp(), 'c.json'), fetchFn: fakeDartFetch([], { list: code => (code === '00126380' ? { status: '800' } : { status: '013' }) }), stocks: () => ['005930', '000660'] });
  const r = await d.disclosures();
  assert.equal(r.ok, true);
  assert.equal(r.rows[0].error, dartProblem('800'));
  assert.deepEqual(r.rows[1].items, []);
});

test('dart: two requests at once share one run', async () => {
  const log = [];
  const d = createDart({ keyFn: async () => KEY, corpFile: join(await tmp(), 'c.json'), fetchFn: fakeDartFetch(log), stocks: () => ['005930'] });
  await Promise.all([d.disclosures(), d.disclosures(), d.disclosures()]);
  assert.equal(log.filter(u => u.includes('list.json')).length, 1);
});

// ---- through the hub's own web server ----
async function hub(dart) {
  const home = await tmp();
  const server = createServer();
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  const cfg = join(home, 'cfg.json');
  server.on('request', createApp({ port, env: { JARVIS_HOME: home, JARVIS_CONFIG: cfg, JARVIS_VAULT: join(home, 'none') }, dart, fetchFn: async () => ({ ok: false, status: 500, text: async () => '' }) }));
  after(() => new Promise(r => server.close(r)));
  const call = (path, init = {}) => fetch(`http://127.0.0.1:${port}${path}`, init);
  return { call, cfg, port };
}

test('hub: /api/dart is off without a dart service, and lists filings with one', async () => {
  const h = await hub(null);
  assert.deepEqual(await (await h.call('/api/dart')).json(), { available: false });
  const dir = await tmp();
  const h2 = await hub(createDart({ keyFn: async () => KEY, corpFile: join(dir, 'c.json'), fetchFn: fakeDartFetch([]), stocks: async () => ['005930'] }));
  assert.equal((await h2.call('/api/dart')).status, 403); // needs the x-jarvis header: a blind GET from another site must not spend DART requests
  const j = await (await h2.call('/api/dart', { headers: { 'x-jarvis': '1' } })).json();
  assert.equal(j.ok, true);
  assert.equal(j.rows[0].name, '삼성전자');
  assert.equal(j.hasKey, true);
  assert.ok(!JSON.stringify(j).includes(KEY));
});

test('hub: watchKr is saved through the settings call (header and origin needed) and cleaned', async () => {
  const h = await hub(null);
  const post = (body, headers = {}) => h.call('/api/config', { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
  assert.equal((await post({ watchKr: ['005930'] })).status, 403);
  assert.equal((await post({ watchKr: ['005930'] }, { 'x-jarvis': '1', origin: 'https://evil.example' })).status, 403);
  assert.equal((await post({ watchKr: ['005930', 'x', ' 000660 ', '005930'] }, { 'x-jarvis': '1' })).status, 200);
  assert.deepEqual(JSON.parse(await readFile(h.cfg, 'utf8')).watchKr, ['005930', '000660']);
  const done = await (await post({ watchKr: ['005930', 'bad'] }, { 'x-jarvis': '1' })).json();
  assert.deepEqual(done, { ok: true, watchKr: ['005930'] }); // the page can tell the user what was kept
});

test('dart: a refused key or the daily limit stops after the first stock (the rest would fail the same way)', async () => {
  const log = [];
  const d = createDart({ keyFn: async () => KEY, corpFile: join(await tmp(), 'c.json'), fetchFn: fakeDartFetch(log, { list: () => ({ status: '020' }) }), stocks: () => ['005930', '000660', '035720'] });
  const r = await d.disclosures();
  assert.equal(r.rows.length, 3);
  assert.ok(r.rows.every(x => x.error === dartProblem('020')));
  assert.equal(log.filter(u => u.includes('list.json')).length, 1);
});

test('dart: odd cache file and odd values do not break it (future stamp, wrong entries, numeric dates, oversized download)', async () => {
  const dir = await tmp(), file = join(dir, 'c.json'), log = [];
  const now = Date.UTC(2026, 10, 30, 3);
  await writeFile(file, JSON.stringify({ at: now + 86400_000, map: { '005930': { corp: '00126380', name: 'x' } } })); // stamped in the future: not trusted
  await createDart({ keyFn: async () => KEY, corpFile: file, fetchFn: fakeDartFetch(log), nowFn: () => now, stocks: () => ['005930'] }).disclosures();
  assert.equal(log.filter(u => u.includes('corpCode.xml')).length, 1);
  await writeFile(file, JSON.stringify({ at: now, map: { '005930': { corp: '../../x', name: 'x' } } })); // an entry that is not a corp code: not trusted
  await createDart({ keyFn: async () => KEY, corpFile: file, fetchFn: fakeDartFetch(log), nowFn: () => now, stocks: () => ['005930'] }).disclosures();
  assert.equal(log.filter(u => u.includes('corpCode.xml')).length, 2);
  assert.equal(parseList({ status: '000', list: [{ rcept_no: '20261125000123', rcept_dt: 20261125, report_nm: 't' }] }).items[0].date, '2026-11-25');
  const big = async url => (String(url).includes('corpCode.xml') ? { ok: true, status: 200, headers: new Headers({ 'content-length': String(50 * 1024 * 1024) }), arrayBuffer: async () => { throw new Error('must not be read'); } } : { ok: false, status: 404 });
  const r = await createDart({ keyFn: async () => KEY, corpFile: join(await tmp(), 'c.json'), fetchFn: big, stocks: () => ['005930'] }).disclosures();
  assert.equal(r.ok, false);
});
