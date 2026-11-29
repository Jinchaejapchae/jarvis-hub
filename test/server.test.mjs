import { homedir } from 'node:os';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, mkdir, writeFile, readFile, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../server/index.mjs';
import { resetMarketCache } from '../server/market.mjs';

const chart = { chart: { result: [{ meta: { regularMarketPrice: 101, chartPreviousClose: 100, regularMarketTime: 1795809594 } }] } };
const fakeFetch = async url => String(url).includes('localhost:5199')
  ? { ok: true, status: 200, json: async () => ({ marketOpen: true, results: [] }) }
  : { ok: true, status: 200, json: async () => chart };

async function start(t, withVault = true, boardHost = null, usage = null) {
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
  server.on('request', createApp({ port, fetchFn: fakeFetch, env, boardHost, usage }));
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
  for (const p of ['/..%2fpackage.json', '/..%2f..%2fpackage.json', '/%2e%2e/package.json', '/%2e%2e/%2e%2e/package.json', '/../package.json', '/..%5cpackage.json']) {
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

test('the vault folder is shown with ~ when it is under the home folder', async t => {
  const old = process.env.HOME;
  t.after(() => { process.env.HOME = old; });
  const s = await start(t);
  process.env.HOME = s.home;
  const d = await (await s.call('/api/hub')).json();
  assert.equal(d.vault.dir, '~/vault');
});

test('/api/ping is instant and names the app', async t => {
  const s = await start(t);
  assert.deepEqual(await (await s.call('/api/ping')).json(), { app: 'jarvis-hub' });
});

test('an oversized body gets 413, not a dropped connection', async t => {
  const s = await start(t);
  const r = await s.call('/api/memo', post({ text: 'a'.repeat(50_000) }, { 'x-jarvis': '1' }));
  assert.equal(r.status, 413);
});

test('a memo split across network chunks keeps its Korean characters', async t => {
  const s = await start(t);
  const body = Buffer.from(JSON.stringify({ text: '한글메모테스트' }));
  const cut = body.indexOf(Buffer.from('글')) + 1; // inside a 3-byte character
  const { request } = await import('node:http');
  const status = await new Promise(res => {
    const q = request({ host: '127.0.0.1', port: s.port, path: '/api/memo', method: 'POST', headers: { 'content-type': 'application/json', 'x-jarvis': '1', 'content-length': body.length } }, r => { r.resume(); res(r.statusCode); });
    q.write(body.subarray(0, cut));
    setTimeout(() => { q.end(body.subarray(cut)); }, 50);
  });
  assert.equal(status, 200);
  const day = (await readdir(join(s.vault, '05-Inbox')))[0];
  assert.match(await readFile(join(s.vault, '05-Inbox', day), 'utf8'), /한글메모테스트/);
});

test('bad memo bodies give 400, never 500', async t => {
  const s = await start(t);
  const h = { 'x-jarvis': '1', 'content-type': 'application/json' };
  for (const body of ['null', '[]', '"x"', '{"text":["a","b"]}', '{"text":{"a":1}}', '{"text":5}']) {
    const r = await s.call('/api/memo', { method: 'POST', headers: h, body });
    assert.equal(r.status, 400, body);
  }
});

test('a malformed URL gives 400 and unknown files give 404 (only pages fall back to the app)', async t => {
  const s = await start(t);
  assert.equal((await s.call('/%E0%A4%A')).status, 400);
  assert.equal((await s.call('/favicon.ico')).status, 404);
  assert.equal((await s.call('/some/page')).status, 200);
});

test('the hub says what its board hosting is doing (managed, external, absent...)', async t => {
  const s = await start(t, true, { status: () => ({ mode: 'managed', url: 'http://localhost:5199', restarts: 0 }) });
  assert.equal((await (await s.call('/api/hub')).json()).board.mode, 'managed');
  const plain = await start(t);
  assert.equal((await (await plain.call('/api/hub')).json()).board.mode, 'off');
});

test('the page has the board tab and a sandboxed frame for it', async t => {
  const s = await start(t);
  const html = await (await s.call('/')).text();
  assert.match(html, /id="tab-board"/);
  assert.match(html, /<iframe id="boardframe"[^>]*sandbox="[^"]*allow-scripts[^"]*"/);
});

test('/api/claude: unavailable without an index; with one it returns the summary, the limits and how to turn the limits on', async t => {
  const plain = await start(t);
  assert.deepEqual(await (await plain.call('/api/claude')).json(), { available: false });
  const s = await start(t, true, null, { summary: async () => ({ now: 1, sessions: [{ project: 'p', model: 'claude-opus-5-5', state: 'working' }], working: 1, windows: { h5: [], today: [], d7: [] }, limit: { blocked: false } }) });
  const d = await (await s.call('/api/claude')).json();
  assert.equal(d.available, true);
  assert.equal(d.working, 1);
  assert.equal(d.quota, null, 'no status file yet');
  assert.match(d.statusline.command, /statusline\.mjs"$/);
  assert.ok(!d.statusline.command.includes(homedir()), 'the real home folder (the account name) is not sent');
  assert.match(d.statusline.command, /\$HOME|^"\//);
});

test('/api/claude refuses a foreign Host like every other route', async t => {
  const s = await start(t, true, null, { summary: async () => ({}) });
  const { request } = await import('node:http');
  const code = await new Promise(res => request({ host: '127.0.0.1', port: s.port, path: '/api/claude', headers: { host: 'evil.example.com' } }, r => res(r.statusCode)).end());
  assert.equal(code, 403);
});
