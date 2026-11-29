import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, readdir, stat, utimes, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { extract, format, safeId, save } from '../server/statusline.mjs';
import { readQuota } from '../server/claude.mjs';

const SECRET = 'my secret prompt text and /Users/me/private/folder';
const input = (over = {}) => ({
  session_id: 'abc-123', model: { id: 'claude-opus-5-5', display_name: 'Opus 5.5' }, cwd: '/Users/me/Projects/jarvis-hub', workspace: { current_dir: '/Users/me/Projects/jarvis-hub', project_dir: '/Users/me/Projects' },
  cost: { total_cost_usd: 1.5 }, context_window: { used_percentage: 33 }, transcript_path: '/Users/me/.claude/projects/x/abc-123.jsonl',
  prompt: SECRET, last_assistant_message: SECRET,
  rate_limits: { five_hour: { used_percentage: 41.5, resets_at: 1800000000 }, seven_day: { used_percentage: 12, resets_at: 1800500000 } }, ...over,
});

test('only the whitelisted fields are kept; the folder is reduced to its last name', () => {
  const d = extract(input(), 5);
  assert.equal(d.project, 'jarvis-hub');
  assert.equal(d.rate_limits.five_hour.used_percentage, 41.5);
  const json = JSON.stringify(d);
  for (const leak of ['secret', '/Users/me', 'transcript', 'prompt']) assert.ok(!json.includes(leak), `leaked: ${leak}`);
});

test('a session id that could escape the folder is refused', () => {
  for (const bad of ['../x', 'a/b', '', 'a b', 'x'.repeat(65), null, 5, '..']) assert.equal(safeId(bad), null, String(bad));
  assert.equal(safeId('abc-123_XY'), 'abc-123_XY');
  assert.equal(extract(input({ session_id: '../../etc/passwd' })), null);
  assert.equal(extract(null), null);
  assert.equal(extract('text'), null);
});

test('the printed line shows the model and the limits it knows', () => {
  assert.equal(format(extract(input())), 'Opus 5.5 · 5시간 42% · 주간 12%');
  assert.equal(format(extract(input({ rate_limits: undefined }))), 'Opus 5.5');
  assert.equal(format({}), 'Claude');
});

test('save() writes atomically with owner-only permissions and removes old files', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'sl-'));
  const folder = join(dir, 'claude-status');
  await mkdir(folder, { recursive: true });
  const old = join(folder, 'old.json');
  await writeFile(old, '{}');
  const past = new Date(Date.now() - 4 * 24 * 3600_000);
  await utimes(old, past, past);
  const target = save(dir, extract(input()));
  assert.equal((await stat(target)).mode & 0o777, 0o600);
  assert.deepEqual((await readdir(folder)).sort(), ['abc-123.json'], 'the old file is gone and no .tmp is left');
});

const run = (stdin, env = {}) => spawnSync(process.execPath, [new URL('../server/statusline.mjs', import.meta.url).pathname], { input: stdin, env: { ...process.env, ...env }, encoding: 'utf8', timeout: 10_000 });

test('run for real: prints a line, saves the file the hub reads, and the hub reads the limits back', async () => {
  const home = await mkdtemp(join(tmpdir(), 'sl-home-'));
  const now = Math.floor(Date.now() / 1000);
  const r = run(JSON.stringify(input({ rate_limits: { five_hour: { used_percentage: 50, resets_at: now + 3600 }, seven_day: { used_percentage: 20, resets_at: now + 86400 } } })), { JARVIS_HOME: home });
  assert.equal(r.status, 0);
  assert.equal(r.stdout, 'Opus 5.5 · 5시간 50% · 주간 20%');
  const q = await readQuota(join(home, 'claude-status'));
  assert.equal(q.fiveHour.percent, 50);
  assert.ok(!(await readFile(join(home, 'claude-status', 'abc-123.json'), 'utf8')).includes('secret'));
});

test('bad input never fails: exit 0, a harmless line, no file', async () => {
  const home = await mkdtemp(join(tmpdir(), 'sl-home-'));
  for (const bad of ['', 'not json', '[]', '{"session_id":"../x"}']) {
    const r = run(bad, { JARVIS_HOME: home });
    assert.equal(r.status, 0, bad);
    assert.equal(r.stdout, 'Claude', bad);
  }
  await assert.rejects(readdir(join(home, 'claude-status')));
});

test('a status line you already use keeps working through JARVIS_STATUSLINE_CHAIN', async () => {
  const home = await mkdtemp(join(tmpdir(), 'sl-home-'));
  const r = run(JSON.stringify(input()), { JARVIS_HOME: home, JARVIS_STATUSLINE_CHAIN: 'echo MY-OWN-LINE' });
  assert.equal(r.stdout.trim(), 'MY-OWN-LINE');
  assert.ok((await readdir(join(home, 'claude-status'))).includes('abc-123.json'), 'it still saved the numbers');
  const same = run(JSON.stringify(input()), { JARVIS_HOME: home, JARVIS_STATUSLINE_CHAIN: 'cat | head -c 12' });
  assert.equal(same.stdout, '{"session_id', 'the chained command receives the same input');
  const broken = run(JSON.stringify(input()), { JARVIS_HOME: home, JARVIS_STATUSLINE_CHAIN: 'exit 7' });
  assert.equal(broken.status, 0);
  assert.match(broken.stdout, /Opus 5\.5/, 'a failing chained command falls back to our own line');
});

test('a chained command that hangs does not hang Claude Code', async () => {
  const home = await mkdtemp(join(tmpdir(), 'sl-home-'));
  const t = Date.now();
  const r = run(JSON.stringify(input()), { JARVIS_HOME: home, JARVIS_STATUSLINE_CHAIN: 'sleep 30' });
  assert.equal(r.status, 0);
  assert.ok(Date.now() - t < 6000, `took ${Date.now() - t} ms`);
});

test('input that never ends does not hang Claude Code either (it stops waiting after about two seconds)', async () => {
  const { spawn } = await import('node:child_process');
  const home = await mkdtemp(join(tmpdir(), 'sl-home-'));
  const t = Date.now();
  const code = await new Promise(done => {
    const c = spawn(process.execPath, [new URL('../server/statusline.mjs', import.meta.url).pathname], { env: { ...process.env, JARVIS_HOME: home }, stdio: ['pipe', 'pipe', 'ignore'] });
    c.stdin.write('{"session_id":"x"'); // never finished, never closed
    const guard = setTimeout(() => { c.kill('SIGKILL'); done('HUNG'); }, 8000);
    c.on('close', code => { clearTimeout(guard); done(code); });
  });
  assert.equal(code, 0);
  assert.ok(Date.now() - t < 3500, `took ${Date.now() - t} ms (the 2 s wait for input must end it, not the 4 s backstop)`);
});

test('an empty JARVIS_HOME falls back to the default folder instead of writing into the current folder', async () => {
  const fakeHome = await mkdtemp(join(tmpdir(), 'sl-fakehome-'));
  const cwd = await mkdtemp(join(tmpdir(), 'sl-cwd-'));
  const r = spawnSync(process.execPath, [new URL('../server/statusline.mjs', import.meta.url).pathname], { input: JSON.stringify(input({})), cwd, env: { ...process.env, HOME: fakeHome, JARVIS_HOME: '' }, encoding: 'utf8', timeout: 10_000 });
  assert.equal(r.status, 0);
  assert.deepEqual(await readdir(cwd), [], 'nothing was written into the current folder');
  assert.ok((await readdir(join(fakeHome, process.platform === 'darwin' ? 'Library/Application Support/Jarvis' : '.jarvis', 'claude-status'))).length > 0);
});
