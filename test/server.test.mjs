import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, mkdir, writeFile, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../server/index.mjs';
import { resetMarketCache } from '../server/market.mjs';

const chart = { chart: { result: [{ meta: { regularMarketPrice: 101, chartPreviousClose: 100, regularMarketTime: 1795809594 } }] } };
const fakeFetch = async url => String(url).includes('localhost:5199')
  ? { ok: true, status: 200, json: async () => ({ marketOpen: true, results: [] }) }
  : { ok: true, status: 200, json: async () => chart };

async function start(t, withVault = true) {
  resetMarketCache();
  const home = await mkdtemp(join(tmpdir(), 'jh-'));
  const vault = join(home, 'vault');
  if (withVault) {
    await mkdir(join(vault, '04-Daily'), { recursive: true });
    await writeFile(join(vault, '00-Index.md'), '# I\n');
    await writeFile(join(vault, '04-Daily', '2026-11-28.md'), '# d\n\n## Index\n- 한 일\n\n## 내일 이어서\n- 할 일\n');
  }
  const env = { JARVIS_HOME: home, JARVIS_CONFIG: join(home, 'cfg.json'), JARVIS_VAULT: withVault ? vault : join(home, 'none') };
  const server = createServer();
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  server.on('request', createApp({ port, fetchFn: fakeFetch, env }));
  const call = (path, opts = {}) => fetch(`http://127.0.0.1:${port}${path}`, opts);
  t.after(() => { server.closeAllConnections(); server.close(); }); // runs even when an assertion fails
  return { call, port, vault, home };
}
const post = (body, headers = {}) => ({ method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });

test('GET /api/hub gathers market, board and vault', async t => {
  const s = await start(t);
  const d = await (await s.call('/api/hub')).json();
  assert.equal(d.market.length, 6);
  assert.equal(d.board.running, true);
  assert.equal(d.vault.found, true);
  assert.deepEqual(d.vault.next, { date: '2026-11-28', items: ['할 일'] });
});

test('hub still answers when the vault is missing', async t => {
  const s = await start(t, false);
  const d = await (await s.call('/api/hub')).json();
  assert.equal(d.vault.found, false);
});

test('a request with a foreign Host header is refused (DNS rebinding)', async t => {
  const s = await start(t);
  const r = await new Promise(res => {
    import('node:http').then(({ request }) => {
      const q = request({ host: '127.0.0.1', port: s.port, path: '/api/hub', headers: { host: 'evil.example.com' } }, x => res(x.statusCode));
      q.end();
    });
  });
  assert.equal(r, 403);
});

test('POST without the x-jarvis header is refused, and nothing is written', async t => {
  const s = await start(t);
  const r = await s.call('/api/memo', post({ text: '침입' }));
  assert.equal(r.status, 403);
  const r2 = await s.call('/api/config', post({ vaultDir: s.vault }));
  assert.equal(r2.status, 403);
  await assert.rejects(readFile(join(s.vault, '05-Inbox'), 'utf8'));
});

test('POST /api/memo writes into the vault Inbox', async t => {
  const s = await start(t);
  const r = await s.call('/api/memo', post({ text: '허브에서 남긴 메모' }, { 'x-jarvis': '1' }));
  assert.equal(r.status, 200);
  const { file } = await r.json();
  assert.match(await readFile(join(s.vault, file), 'utf8'), /허브에서 남긴 메모/);
  const bad = await s.call('/api/memo', post({ text: '비밀번호는 1234' }, { 'x-jarvis': '1' }));
  assert.equal(bad.status, 400);
});

test('memo says so when there is no vault', async t => {
  const s = await start(t, false);
  const r = await s.call('/api/memo', post({ text: 'x' }, { 'x-jarvis': '1' }));
  assert.equal(r.status, 409);
});

test('config accepts only a real vault folder and a localhost board address', async t => {
  const s = await start(t, false);
  const h = { 'x-jarvis': '1' };
  assert.equal((await s.call('/api/config', post({ vaultDir: '/etc' }, h))).status, 400);
  assert.equal((await s.call('/api/config', post({ boardUrl: 'http://evil.example.com:80' }, h))).status, 400);
  assert.equal((await s.call('/api/config', post({ boardUrl: 'http://localhost:5199' }, h))).status, 200);
});

test('static files are served and path traversal cannot reach other files', async t => {
  const s = await start(t);
  assert.match(await (await s.call('/')).text(), /자비스 허브/);
  for (const p of ['/..%2f..%2fpackage.json', '/%2e%2e/%2e%2e/package.json', '/../package.json']) {
    const r = await s.call(p);
    const text = await r.text();
    assert.ok(!text.includes('"name": "jarvis-hub"'), `${p} leaked package.json`);
  }
});

test('unknown API paths and bad JSON give clean errors', async t => {
  const s = await start(t);
  assert.equal((await s.call('/api/nope')).status, 404);
  const r = await s.call('/api/memo', { method: 'POST', headers: { 'x-jarvis': '1', 'content-type': 'application/json' }, body: '{bad' });
  assert.equal(r.status, 400);
});
