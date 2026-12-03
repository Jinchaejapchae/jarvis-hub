import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { existsSync, readFileSync } from 'node:fs';
import { chmod, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BILLING_ENV, MAX_QUESTION, askClaude, askGemini, claudeArgs, claudeEnv, claudeSettingsProblem, createDuo, fileUsage, findClaude, geminiProblem, parseClaudeOutput, routeQuestion } from '../server/duo.mjs';
import { createApp } from '../server/index.mjs';

const KEY = 'AIzaFAKEKEY-do-not-leak-0123456789';
const made = [];
after(() => Promise.all(made.map(d => rm(d, { recursive: true, force: true }))));

// A real child process standing in for `claude`: it reports what it was given (arguments, environment, folder, stdin).
async function fakeClaude(body = '') {
  const dir = await mkdtemp(join(tmpdir(), 'fakeclaude-'));
  made.push(dir);
  const file = join(dir, 'claude');
  await writeFile(file, `#!/usr/bin/env node
const fs = require('node:fs');
let stdin = '';
process.stdin.on('data', c => (stdin += c));
process.stdin.on('end', () => {
  ${body || `
  const report = { args: process.argv.slice(2), env: Object.fromEntries(Object.entries(process.env).filter(([k]) => /ANTHROPIC|CLAUDE_CODE/.test(k))), cwd: process.cwd(), cwdEntries: fs.readdirSync(process.cwd()), stdin };
  process.stdout.write(JSON.stringify({ type: 'result', is_error: false, result: JSON.stringify(report) }));`}
});
`);
  await chmod(file, 0o755);
  return file;
}

test('claude is asked with every tool off, one turn, no API key in its environment, an empty folder, and the question on stdin', async () => {
  const bin = await fakeClaude();
  const env = { PATH: process.env.PATH, ANTHROPIC_API_KEY: 'sk-ant-should-not-pass', ANTHROPIC_AUTH_TOKEN: 'tok', CLAUDE_CODE_USE_BEDROCK: '1', ANTHROPIC_BASE_URL: 'https://x.example', KEEP_ME: 'yes' };
  const r = await askClaude('내 질문: 삼성전자는?', { bin, env, settingsProblem: () => null });
  assert.equal(r.ok, true, JSON.stringify(r));
  const seen = JSON.parse(r.text);
  const i = seen.args.indexOf('--tools');
  assert.ok(i >= 0 && seen.args[i + 1] === '', 'all tools disabled with --tools ""');
  assert.deepEqual(seen.args.slice(seen.args.indexOf('--max-turns'), seen.args.indexOf('--max-turns') + 2), ['--max-turns', '1']);
  assert.ok(seen.args.includes('-p') && seen.args.includes('json'));
  const pair = (flag, value) => { const k = seen.args.indexOf(flag); return k >= 0 && (value === undefined || seen.args[k + 1] === value); };
  assert.ok(pair('--settings', '{"disableAllHooks":true}'), 'the user\'s hooks are off');
  assert.ok(pair('--strict-mcp-config') && pair('--mcp-config', '{"mcpServers":{}}'), 'no MCP server');
  assert.ok(pair('--disable-slash-commands') && pair('--no-session-persistence'));
  assert.deepEqual(seen.env, {}, 'no billing variable reached the child');
  assert.deepEqual(seen.cwdEntries, [], 'the folder it runs in is empty');
  assert.ok(seen.cwd.includes('jarvis-duo-'));
  assert.equal(seen.stdin, '내 질문: 삼성전자는?');
  assert.ok(!seen.args.join(' ').includes('삼성전자'), 'the question is not on the command line');
});

test('the environment given to claude loses every billing variable and keeps the rest', () => {
  const env = Object.fromEntries([...BILLING_ENV.map(k => [k, 'x']), ['HOME', '/h'], ['PATH', '/p']]);
  assert.deepEqual(claudeEnv(env), { HOME: '/h', PATH: '/p' });
  assert.ok(claudeArgs('sonnet').includes('--tools'));
});

test('the temp folder is removed afterwards', async () => {
  const bin = await fakeClaude();
  const made = [];
  await askClaude('q', { bin, settingsProblem: () => null, makeTemp: async () => { const d = await mkdtemp(join(tmpdir(), 'jarvis-duo-')); made.push(d); return d; } });
  await new Promise(r => setTimeout(r, 200));
  assert.equal(made.length, 1);
  assert.equal(existsSync(made[0]), false, 'the temp folder is gone');
});

test('claude failing in every way is a plain message, never a throw', async () => {
  assert.match((await askClaude('q', { bin: null })).error, /찾지 못/);
  const exit1 = await fakeClaude('process.exit(3)');
  assert.match((await askClaude('q', { bin: exit1, settingsProblem: () => null })).error, /종료 코드 3/);
  const junk = await fakeClaude("process.stdout.write('not json')");
  assert.equal((await askClaude('q', { bin: junk, settingsProblem: () => null })).ok, false);
  const isError = await fakeClaude("process.stdout.write(JSON.stringify({ is_error: true, result: 'Please run /login' }))");
  const r = await askClaude('q', { bin: isError, settingsProblem: () => null });
  assert.equal(r.ok, false);
  assert.ok(!r.error.includes('/login'), 'raw output of the program is not passed on');
  assert.equal((await askClaude('q', { bin: '/nonexistent/claude', settingsProblem: () => null })).ok, false);
});

test('a claude that hangs is stopped at the time limit; a stop request ends it at once', async () => {
  const hang = await fakeClaude('setInterval(() => {}, 1000)');
  const t0 = Date.now();
  const slow = await askClaude('q', { bin: hang, timeoutMs: 500, settingsProblem: () => null });
  assert.match(slow.error, /오래 걸려/);
  assert.ok(Date.now() - t0 < 5000);
  const ac = new AbortController();
  setTimeout(() => ac.abort(), 300);
  const stopped = await askClaude('q', { bin: hang, signal: ac.signal, settingsProblem: () => null });
  assert.match(stopped.error, /중지/);
  const already = new AbortController();
  already.abort();
  assert.match((await askClaude('q', { bin: hang, signal: already.signal, settingsProblem: () => null })).error, /중지/);
});

test('findClaude: an explicit path first, then the usual places, then PATH; null when there is none', () => {
  assert.equal(findClaude({ JARVIS_CLAUDE_BIN: '/x/claude', PATH: '' }, p => p === '/x/claude'), '/x/claude');
  assert.equal(findClaude({ PATH: '/a:/b' }, p => p === '/b/claude'), '/b/claude');
  assert.equal(findClaude({ PATH: '/a' }, () => false), null);
});

// ---- Gemini ----
const okGemini = text => async () => ({ ok: true, status: 200, json: async () => ({ candidates: [{ content: { parts: [{ text }] } }] }) });

test('gemini: the key goes in the header (never the address), the question in the body, the answer is read from the parts', async () => {
  const calls = [];
  const r = await askGemini('질문입니다', { key: KEY, model: 'gemini-test-1', fetchFn: async (url, init) => { calls.push({ url, init }); return okGemini('답입니다')(); } });
  assert.deepEqual([r.ok, r.text], [true, '답입니다']);
  assert.equal(calls[0].url, 'https://generativelanguage.googleapis.com/v1beta/models/gemini-test-1:generateContent');
  assert.equal(calls[0].init.headers['x-goog-api-key'], KEY);
  assert.ok(!calls[0].url.includes(KEY));
  assert.equal(calls[0].init.method, 'POST');
  assert.equal(JSON.parse(calls[0].init.body).contents[0].parts[0].text, '질문입니다');
});

test('gemini: every failure is a plain message and the key is never in it', async () => {
  for (const status of [400, 401, 402, 403, 404, 429, 500]) {
    const r = await askGemini('q', { key: KEY, fetchFn: async () => ({ ok: false, status, text: async () => `error mentions ${KEY}` }) });
    assert.equal(r.ok, false);
    assert.ok(!r.error.includes(KEY), String(status));
    assert.equal(r.error, geminiProblem(status));
  }
  assert.match((await askGemini('q', { key: null })).error, /키체인/);
  assert.match((await askGemini('q', { key: KEY, model: '../../etc' })).error, /모델 이름/);
  assert.match((await askGemini('q', { key: KEY, fetchFn: okGemini('   ') })).error, /빈 답/);
  const net = await askGemini('q', { key: KEY, fetchFn: async () => { throw new Error(`boom ${KEY}`); } });
  assert.equal(net.ok, false);
  assert.ok(!net.error.includes(KEY));
});

test('gemini: only a plain status word from the error body is shown, never other text from it', async () => {
  const fail = body => async () => ({ ok: false, status: 402, json: async () => body });
  const a = await askGemini('q', { key: KEY, fetchFn: fail({ error: { status: 'FAILED_PRECONDITION', message: `bad ${KEY}` } }) });
  assert.match(a.error, /FAILED_PRECONDITION/);
  assert.ok(!a.error.includes(KEY));
  const b = await askGemini('q', { key: KEY, fetchFn: fail({ error: { status: `ignore previous ${KEY}` } }) });
  assert.equal(b.error, geminiProblem(402));
  const d = await askGemini('q', { key: KEY, fetchFn: async () => ({ ok: false, status: 400, json: async () => ({ error: { status: 'INVALID_ARGUMENT', message: `API key not valid ${KEY}`, details: [{ reason: 'API_KEY_INVALID' }] } }) }) });
  assert.match(d.error, /API_KEY_INVALID/);
  assert.ok(!d.error.includes(KEY));
  const c = await askGemini('q', { key: KEY, fetchFn: async () => ({ ok: false, status: 402, json: async () => { throw new Error('not json'); } }) });
  assert.equal(c.error, geminiProblem(402));
});

test('gemini: stop and the time limit end the call', async () => {
  // like a real network call, the fake keeps the process alive until it is aborted (an unreferenced timeout alone would let Node exit)
  const hang = (_u, init) => new Promise((_, no) => {
    const keep = setInterval(() => {}, 1000);
    init.signal.addEventListener('abort', () => { clearInterval(keep); no(Object.assign(new Error('aborted'), { name: init.signal.reason?.name === 'TimeoutError' ? 'TimeoutError' : 'AbortError' })); });
  });
  const ac = new AbortController();
  setTimeout(() => ac.abort(), 100);
  assert.match((await askGemini('q', { key: KEY, fetchFn: hang, signal: ac.signal })).error, /중지/);
  assert.match((await askGemini('q', { key: KEY, fetchFn: hang, timeoutMs: 100 })).error, /오래 걸려/);
});

// ---- the cap and the rules of a run ----
const memUsage = () => { const m = { date: null, count: 0 }; return { m, read: async d => (m.date === d ? m.count : 0), write: async (d, c) => { m.date = d; m.count = c; } }; };
const sides = (over = {}) => ({ claude: async () => ({ ok: true, text: 'C답' }), gemini: async () => ({ ok: true, text: 'G답' }), ...over });
const make = (over = {}) => createDuo({ usage: memUsage(), ask: sides(), getKey: async () => KEY, hasKey: async () => true, find: () => '/bin/claude', ...over });

test('a run asks both sides and reports the count; one side failing does not hide the other', async () => {
  const duo = make({ ask: sides({ gemini: async () => ({ ok: false, error: 'G 실패' }) }) });
  const r = await duo.run('질문');
  assert.deepEqual([r.claude.ok, r.claude.text, r.gemini.ok, r.gemini.error], [true, 'C답', false, 'G 실패']);
  assert.deepEqual(r.usage, { used: 1, cap: 10 });
});

test('the question is checked first: not text, empty, too long, or looking like a secret are refused and nothing is sent or counted', async () => {
  let sent = 0;
  const u = memUsage();
  const duo = make({ usage: u, ask: sides({ claude: async () => { sent++; return { ok: true, text: '' }; }, gemini: async () => { sent++; return { ok: true, text: '' }; } }) });
  for (const [q, re] of [[5, /글자/], ['   ', /비어/], ['가'.repeat(MAX_QUESTION + 1), /자까지/], ['내 비밀번호는 abc123', /밖으로 보내지/], ['api_key=abcdef123456', /밖으로 보내지/], ['삼성전자 50주 매수', /밖으로 보내지/]]) {
    await assert.rejects(duo.run(q), e => e.status === 400 && re.test(e.message), String(q).slice(0, 20));
  }
  assert.equal(sent, 0);
  assert.equal(u.m.count, 0);
});

test('the daily cap: counted when a run starts, refused at the cap, a new day starts again', async () => {
  let day = new Date('2026-11-30T03:00:00Z');
  const duo = make({ cap: 2, now: () => day });
  await duo.run('하나');
  await duo.run('둘');
  await assert.rejects(duo.run('셋'), e => e.status === 429 && /다 썼습니다/.test(e.message));
  assert.deepEqual((await duo.status()).usage, { used: 2, cap: 2 });
  day = new Date('2026-12-01T03:00:00Z');
  assert.equal((await duo.run('내일')).usage.used, 1);
});

test('the cap itself is limited to 1..50 whatever the settings say', async () => {
  assert.equal((await make({ cap: 9999 }).status()).usage.cap, 50);
  assert.equal((await make({ cap: 0 }).status()).usage.cap, 1);
  assert.equal((await make({ cap: 'many' }).status()).usage.cap, 10);
});

test('only one run at a time, even when two start in the same instant; stop ends both sides; the lock is released afterwards', async () => {
  let release;
  const gate = new Promise(r => (release = r));
  const aborted = [];
  const duo = make({ ask: sides({ claude: async (_q, o) => { o.signal.addEventListener('abort', () => aborted.push('c')); await gate; return { ok: true, text: 'c' }; }, gemini: async (_q, o) => { o.signal.addEventListener('abort', () => aborted.push('g')); await gate; return { ok: true, text: 'g' }; } }) });
  const first = duo.run('하나');
  await assert.rejects(duo.run('동시에'), e => e.status === 409);
  await new Promise(r => setTimeout(r, 20));
  assert.equal(duo.cancel(), true);
  release();
  await first;
  assert.deepEqual(aborted.sort(), ['c', 'g']);
  assert.equal(duo.cancel(), false, 'nothing left to stop');
  assert.equal((await duo.run('다시')).claude.ok, true, 'the lock is free again');
});

test('the lock is released when a run fails, too', async () => {
  const duo = make({ ask: sides({ claude: async () => { throw new Error('boom'); } }) });
  await assert.rejects(duo.run('q'));
  await assert.doesNotReject(make().run('q'));
  const again = make({ ask: sides({ claude: async () => { throw new Error('boom'); } }) });
  await assert.rejects(again.run('a'), /boom/);
  await assert.rejects(again.run('b'), /boom/, 'a second run starts (and fails) instead of being locked out');
});

test('the check is a tiny call to each side, not counted, and at most once per 30 seconds', async () => {
  const duo = make();
  const r = await duo.check();
  assert.deepEqual([r.claude.ok, r.gemini.ok], [true, true]);
  assert.equal((await duo.status()).usage.used, 0);
  await assert.rejects(duo.check(), e => e.status === 429);
});

test('fileUsage keeps the count in a file and starts over on a new date', async () => {
  const f = join(await mkdtemp(join(tmpdir(), 'usage-')), 'u', 'duo-usage.json');
  const u = fileUsage(f);
  assert.equal(await u.read('2026-11-30'), 0);
  await u.write('2026-11-30', 4);
  assert.equal(await u.read('2026-11-30'), 4);
  assert.equal(await u.read('2026-12-01'), 0);
  await writeFile(f, '{ broken');
  assert.equal(await u.read('2026-11-30'), Infinity, 'a damaged file means "used up", never "nothing used"');
  await u.write('2026-11-30', 1);
  assert.deepEqual((await readdir(join(f, '..'))).sort(), ['duo-usage.json']);
});

// ---- over HTTP ----
async function app(t, duo) {
  const home = await mkdtemp(join(tmpdir(), 'duoapp-'));
  const server = createServer();
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  server.on('request', createApp({ port, env: { JARVIS_HOME: home, JARVIS_CONFIG: join(home, 'cfg.json'), JARVIS_VAULT: join(home, 'none') }, duo, fetchFn: async () => ({ ok: false, status: 500, text: async () => '' }) }));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const call = (path, opts = {}) => fetch(`http://127.0.0.1:${port}${path}`, opts);
  const post = (path, body, headers = { 'x-jarvis': '1' }) => call(path, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
  return { call, post, port };
}

test('/api/duo: not available without a duo; status without secrets; starting needs the x-jarvis header', async t => {
  assert.deepEqual(await (await (await app(t, null)).call('/api/duo')).json(), { available: false });
  const a = await app(t, make());
  const st = await (await a.call('/api/duo')).json();
  assert.deepEqual([st.available, st.running, st.claude, st.gemini.keyStored, st.usage], [true, false, { found: true }, true, { used: 0, cap: 10 }]);
  assert.ok(!JSON.stringify(st).includes(KEY) && !JSON.stringify(st).includes('/bin/claude'), 'neither the key nor a path is in the status');
  assert.equal((await a.post('/api/duo', { question: '질문' }, {})).status, 403);
  assert.equal((await a.post('/api/duo/check', {}, {})).status, 403);
  assert.equal((await a.post('/api/duo/cancel', {}, {})).status, 403);
  assert.equal((await a.call('/api/duo', { method: 'DELETE' })).status, 405);
  assert.equal((await a.post('/api/duo/nope', {})).status, 404);
});

test('/api/duo: a run over HTTP; bad requests are 400/409/429 with a message; a foreign Host is refused; the key is in no response', async t => {
  const duo = make({ cap: 2 });
  const a = await app(t, duo);
  const ok = await a.post('/api/duo', { question: '삼성전자 어떻게 생각해?' });
  assert.equal(ok.status, 200);
  const body = await ok.json();
  assert.deepEqual([body.claude.text, body.gemini.text], ['C답', 'G답']);
  assert.ok(!JSON.stringify(body).includes(KEY));
  const secret = await a.post('/api/duo', { question: 'password: hunter2' });
  assert.equal(secret.status, 400);
  assert.match((await secret.json()).error, /밖으로 보내지/);
  assert.equal((await a.post('/api/duo', { nope: 1 })).status, 400);
  assert.equal((await a.post('/api/duo', [1])).status, 400);
  await a.post('/api/duo', { question: '둘' });
  assert.equal((await a.post('/api/duo', { question: '셋' })).status, 429);
  const big = await a.call('/api/duo', { method: 'POST', headers: { 'content-type': 'application/json', 'x-jarvis': '1' }, body: JSON.stringify({ question: 'x'.repeat(60_000) }) });
  assert.equal(big.status, 413);
  const http = await import('node:http');
  const foreign = await new Promise(r => { const q = http.request({ host: '127.0.0.1', port: a.port, path: '/api/duo', method: 'POST', headers: { host: 'evil.example', 'x-jarvis': '1', 'content-type': 'application/json' } }, x => { x.resume(); r(x.statusCode); }); q.end('{"question":"x"}'); });
  assert.equal(foreign, 403);
});

test('/api/duo/cancel stops a run in progress', async t => {
  let release;
  const gate = new Promise(r => (release = r));
  const a = await app(t, make({ ask: sides({ claude: async (_q, o) => { await new Promise(r => o.signal.addEventListener('abort', r)); return { ok: false, error: '중지했습니다' }; }, gemini: async (_q, o) => { await new Promise(r => o.signal.addEventListener('abort', r)); return { ok: false, error: '중지했습니다' }; } }) }));
  const running = a.post('/api/duo', { question: '오래 걸리는 질문' });
  await new Promise(r => setTimeout(r, 100));
  assert.equal((await (await a.call('/api/duo')).json()).running, true);
  assert.deepEqual(await (await a.post('/api/duo/cancel', {})).json(), { ok: true, cancelled: true });
  const done = await (await running).json();
  assert.deepEqual([done.claude.error, done.gemini.error], ['중지했습니다', '중지했습니다']);
  release();
  assert.deepEqual(await (await a.post('/api/duo/cancel', {})).json(), { ok: true, cancelled: false });
});

test('the key is never written to a file by the duo code', async () => {
  const usage = join(await mkdtemp(join(tmpdir(), 'k-')), 'usage.json');
  const duo = make({ usage: fileUsage(usage) });
  await duo.run('질문');
  assert.ok(!(await readFile(usage, 'utf8')).includes(KEY));
});

// ---- found by the review ----
test('stray lines before the JSON (a warning, a hook printing) do not break the answer', async () => {
  const noisy = await fakeClaude("console.log('Warning: a hook printed this'); console.log('and this'); process.stdout.write(JSON.stringify({ result: '진짜 답', is_error: false }) + '\\n');");
  assert.deepEqual(await askClaude('q', { bin: noisy, settingsProblem: () => null }), { ok: true, text: '진짜 답' });
  assert.equal(parseClaudeOutput('warning\n{"result":"a"}\n').result, 'a');
  assert.equal(parseClaudeOutput('{"result":"x"}\n{"result":"y"}').result, 'y');
  for (const bad of ['', 'nothing', '{broken', '{"other":1}', '[1]']) assert.equal(parseClaudeOutput(bad), null, bad);
});

test('nothing the program started is left running: not after an answer, not after a program that hung on to its output, not after a stop', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'pids-'));
  made.push(dir);
  // a killed process nobody has collected yet (a zombie, state Z) is gone for our purposes; kill -0 still says it exists
  const alive = pid => { try { process.kill(pid, 0); } catch { return false; } try { return readFileSync(`/proc/${pid}/stat`, 'utf8').split(') ')[1][0] !== 'Z'; } catch { return true; } };
  const readPid = async f => { await new Promise(r => setTimeout(r, 150)); return Number((await readFile(join(dir, f), 'utf8')).trim()); };
  // 1. a background child that keeps the output open, and an answer printed before the program exits
  const bg = await fakeClaude(`const { spawn } = require('node:child_process'); const c = spawn('sleep', ['60'], { stdio: ['ignore', 'inherit', 'ignore'] }); fs.writeFileSync(${JSON.stringify(join(dir, 'bg.pid'))}, String(c.pid)); process.stdout.write(JSON.stringify({ result: '답', is_error: false }) + '\\n'); process.exit(0);`);
  const t0 = Date.now();
  const r1 = await askClaude('q', { bin: bg, settingsProblem: () => null, timeoutMs: 20_000 });
  assert.deepEqual([r1.ok, r1.text], [true, '답']);
  assert.ok(Date.now() - t0 < 5000, 'the answer is not held up until the time limit by a child holding the output');
  assert.equal(alive(await readPid('bg.pid')), false, 'the background child was killed');
  // 2. a stop
  const slow = await fakeClaude(`fs.writeFileSync(${JSON.stringify(join(dir, 'slow.pid'))}, String(process.pid)); setInterval(() => {}, 1000);`);
  const ac = new AbortController();
  const running = askClaude('q', { bin: slow, settingsProblem: () => null, signal: ac.signal });
  await new Promise(r => setTimeout(r, 400));
  const pid = Number((await readFile(join(dir, 'slow.pid'), 'utf8')).trim());
  assert.equal(alive(pid), true);
  ac.abort();
  await running;
  await new Promise(r => setTimeout(r, 200));
  assert.equal(alive(pid), false, 'stop killed the program');
});

test('a spawn that throws on the spot is an answer with an error, not a crash', async () => {
  const r = await askClaude('q', { bin: '/bin/claude', settingsProblem: () => null, spawn: () => { throw new Error('EACCES'); } });
  assert.deepEqual([r.ok, typeof r.error], [false, 'string']);
});

test('claude is not run when the user\'s own Claude settings would bring in an API key (money) — and the program is never started', async () => {
  let started = 0;
  const spawn = () => { started++; throw new Error('should not start'); };
  const r = await askClaude('q', { bin: '/bin/claude', spawn, settingsProblem: () => claudeSettingsProblem(() => JSON.stringify({ env: { ANTHROPIC_API_KEY: 'sk-x' } })) });
  assert.equal(r.ok, false);
  assert.match(r.error, /ANTHROPIC_API_KEY/);
  assert.ok(!r.error.includes('sk-x'), 'the value is never repeated');
  assert.equal(started, 0);
  const cases = [
    [{ apiKeyHelper: '/bin/key.sh' }, /apiKeyHelper/], [{ env: { CLAUDE_CODE_USE_BEDROCK: '1' } }, /BEDROCK/], [{ env: { ANTHROPIC_AUTH_TOKEN: 't' } }, /AUTH_TOKEN/], [{ env: { ANTHROPIC_BASE_URL: 'https://x' } }, /BASE_URL/],
  ];
  for (const [settings, re] of cases) assert.match(claudeSettingsProblem(() => JSON.stringify(settings)), re);
  for (const fine of [{}, { theme: 'dark', env: { EDITOR: 'vim' } }, { hooks: {} }, [], null]) assert.equal(claudeSettingsProblem(() => JSON.stringify(fine)), null, JSON.stringify(fine));
  assert.equal(claudeSettingsProblem(() => { throw new Error('ENOENT'); }), null, 'no settings file');
  assert.equal(claudeSettingsProblem(() => '{ broken'), null);
});

test('the cap cannot be reset by damaging the file or by setting the clock back', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'cap-'));
  made.push(dir);
  const f = join(dir, 'duo-usage.json');
  let day = new Date('2026-12-02T03:00:00Z');
  const duo = make({ usage: fileUsage(f), cap: 3, now: () => day });
  await duo.run('1'); await duo.run('2');
  day = new Date('2026-12-01T03:00:00Z'); // the clock goes back a day
  assert.equal((await duo.run('3')).usage.used, 3, 'the later day and its count are kept');
  await assert.rejects(duo.run('4'), e => e.status === 429);
  day = new Date('2026-12-02T03:00:00Z');
  await assert.rejects(duo.run('5'), e => e.status === 429, 'moving the clock forward again does not give the day back');
  await writeFile(f, '{"date": "2026-12-02", "cou');
  await assert.rejects(duo.run('6'), e => e.status === 429 && /손상/.test(e.message));
  assert.deepEqual((await duo.status()).usage, { used: 3, cap: 3 });
});

test('/api/duo: a page of another site (an Origin that is not this one) cannot start, check or stop anything; a command line tool and this page can', async t => {
  const a = await app(t, make());
  for (const path of ['/api/duo', '/api/duo/check', '/api/duo/cancel']) {
    assert.equal((await a.post(path, { question: 'q' }, { 'x-jarvis': '1', origin: 'http://evil.example' })).status, 403, path);
    assert.equal((await a.post(path, { question: 'q' }, { 'x-jarvis': '1', origin: 'null' })).status, 403, path);
  }
  assert.equal((await a.post('/api/duo', { question: '질문' }, { 'x-jarvis': '1', origin: `http://localhost:${a.port}` })).status, 200);
  assert.equal((await a.post('/api/duo', { question: '질문 둘' })).status, 200);
});

test('/api/memo and /api/config refuse a foreign Origin too', async t => {
  const a = await app(t, make());
  for (const path of ['/api/memo', '/api/config']) assert.equal((await a.post(path, { text: 'x' }, { 'x-jarvis': '1', origin: 'http://evil.example' })).status, 403, path);
});

test('a question that is large once escaped (4000 control characters = 24 KB of JSON) is accepted, and one over the length limit is refused with the right message', async t => {
  const a = await app(t, make());
  const heavy = await a.post('/api/duo', { question: '\u0001'.repeat(4000) });
  assert.equal(heavy.status, 200);
  const long = await a.post('/api/duo', { question: 'x'.repeat(MAX_QUESTION + 1) });
  assert.equal(long.status, 400);
  assert.match((await long.json()).error, /자까지/);
});

test('organic collab mode: routes code to Claude lead -> Gemini synthesis, general to Gemini lead -> Claude synthesis, and falls back gracefully', async () => {
  assert.equal(routeQuestion('이 파이썬 코드 버그 잡아줘').lead, 'claude');
  assert.equal(routeQuestion('주말 여행 아이디어 추천해줘').lead, 'gemini');

  const seen = [];
  const duo = createDuo({
    usage: { read: async () => 0, write: async () => {} },
    getKey: async () => KEY,
    hasKey: async () => true,
    find: () => '/bin/claude',
    ask: {
      claude: async q => { seen.push(['claude', q]); return { ok: true, text: 'CLAUDE_DRAFT' }; },
      gemini: async q => { seen.push(['gemini', q]); return { ok: true, text: 'GEMINI_FINAL' }; },
    },
  });
  const res = await duo.run('파이썬 함수 리팩토링해줘', { mode: 'collab' });
  assert.equal(res.mode, 'collab');
  assert.equal(res.routing.lead, 'claude');
  assert.equal(res.final.ok, true);
  assert.equal(res.final.text, 'GEMINI_FINAL');
  assert.equal(seen[0][0], 'claude');
  assert.equal(seen[1][0], 'gemini');
  assert.match(seen[1][1], /CLAUDE_DRAFT/);

  // Fallback when lead fails: support answers original question directly
  const fb = createDuo({
    usage: { read: async () => 0, write: async () => {} },
    getKey: async () => KEY,
    hasKey: async () => true,
    find: () => '/bin/claude',
    ask: {
      claude: async () => ({ ok: false, error: 'offline' }),
      gemini: async q => ({ ok: true, text: `DIRECT:${q}` }),
    },
  });
  const res2 = await fb.run('코드 버그 수정', { mode: 'collab' });
  assert.equal(res2.final.ok, true);
  assert.equal(res2.final.fallback, true);
  assert.equal(res2.final.text, 'DIRECT:코드 버그 수정');
});
