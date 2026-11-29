import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { mkdtemp, readFile, readdir, writeFile, stat, symlink, lstat, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { plan } from '../server/jarvis-claude-setup.mjs';

const SCRIPT = new URL('../server/jarvis-claude-setup.mjs', import.meta.url).pathname;
const SL = '/x/Jarvis/statusline.mjs';
const run = (dir, args = [], input = '', extraEnv = {}) => spawnSync(process.execPath, [SCRIPT, ...args], { input, env: { ...process.env, CLAUDE_CONFIG_DIR: dir, JARVIS_HOME: join(dir, 'jh'), ...extraEnv }, encoding: 'utf8', timeout: 15_000 });

test('plan: no status line -> set; ours already -> nothing; another one -> kept, chained behind ours; odd shapes -> refuse', () => {
  assert.equal(plan({ theme: 'dark' }, SL, '/n/node').next.theme, 'dark');
  assert.equal(plan({}, SL, '/n/node').next.statusLine.command, `"/n/node" "${SL}"`);
  assert.equal(plan({ statusLine: { type: 'command', command: `"/n/node" "${SL}"` } }, SL, '/n/node').action, 'already');
  const c = plan({ statusLine: { type: 'command', command: "my it's.sh", padding: 1 } }, SL, '/n/node');
  assert.equal(c.next.statusLine.command, `JARVIS_STATUSLINE_CHAIN='my it'\\''s.sh' "/n/node" "${SL}"`);
  assert.equal(c.next.statusLine.padding, 1);
  for (const bad of [null, [], 'x']) assert.equal(plan(bad, SL, '/n').action, 'refuse');
  assert.equal(plan({ statusLine: 'text' }, SL, '/n').action, 'refuse');
  assert.equal(plan({ statusLine: { type: 'static', command: 'x' } }, SL, '/n').action, 'refuse');
});

test('run: asks first, "n" changes nothing, "y" backs up the old file, keeps other settings and chains the old status line', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'setup-'));
  const file = join(dir, 'settings.json');
  const original = JSON.stringify({ model: 'opus', permissions: { allow: ['Bash(ls)'] }, statusLine: { type: 'command', command: 'echo hi' } }, null, 2);
  await writeFile(file, original, { mode: 0o640 });
  const no = run(dir, [], 'n\n');
  assert.equal(no.status, 0);
  assert.match(no.stdout, /Cancelled/);
  assert.equal(await readFile(file, 'utf8'), original);
  assert.deepEqual((await readdir(dir)).filter(n => n.includes('backup')), []);
  const yes = run(dir, [], 'y\n');
  assert.equal(yes.status, 0, yes.stdout + yes.stderr);
  const after = JSON.parse(await readFile(file, 'utf8'));
  assert.equal(after.model, 'opus');
  assert.deepEqual(after.permissions, { allow: ['Bash(ls)'] });
  assert.match(after.statusLine.command, /^JARVIS_STATUSLINE_CHAIN='echo hi' ".*" ".*statusline\.mjs"$/);
  const backups = (await readdir(dir)).filter(n => n.includes('backup'));
  assert.equal(backups.length, 1);
  assert.equal(await readFile(join(dir, backups[0]), 'utf8'), original);
  assert.equal((await stat(file)).mode & 0o777, 0o640, 'the file keeps its permissions');
  assert.match(run(dir, [], 'y\n').stdout, /already set up/); // running it again changes nothing
  assert.equal((await readdir(dir)).filter(n => n.includes('backup')).length, 1);
});

test('run: a missing settings.json is created; --yes skips the question; unreadable JSON is left alone', async () => {
  const fresh = await mkdtemp(join(tmpdir(), 'setup-'));
  const r = run(fresh, ['--yes']);
  assert.equal(r.status, 0, r.stdout);
  assert.match(JSON.parse(await readFile(join(fresh, 'settings.json'), 'utf8')).statusLine.command, /statusline\.mjs"$/);
  const broken = await mkdtemp(join(tmpdir(), 'setup-'));
  await writeFile(join(broken, 'settings.json'), '{ "a": ');
  const b = run(broken, ['--yes']);
  assert.equal(b.status, 1);
  assert.equal(await readFile(join(broken, 'settings.json'), 'utf8'), '{ "a": ');
  assert.deepEqual((await readdir(broken)).filter(n => n !== 'settings.json'), []);
});

test('a settings.json that is a link stays a link: the file behind it is changed, with its backup next to it', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'setup-'));
  const real = join(dir, 'dotfiles'); await mkdir(real);
  const target = join(real, 'settings.json');
  await writeFile(target, JSON.stringify({ model: 'opus' }));
  const cfg = join(dir, 'cc'); await mkdir(cfg);
  await symlink(target, join(cfg, 'settings.json'));
  const r = run(cfg, ['--yes']);
  assert.equal(r.status, 0, r.stdout);
  assert.ok((await lstat(join(cfg, 'settings.json'))).isSymbolicLink(), 'the link is still a link');
  const after = JSON.parse(await readFile(target, 'utf8'));
  assert.equal(after.model, 'opus');
  assert.match(after.statusLine.command, /statusline\.mjs"$/);
  assert.equal((await readdir(real)).filter(n => n.includes('backup')).length, 1);
});

test('what you change in settings.json while the question is open is kept', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'setup-'));
  const file = join(dir, 'settings.json');
  await writeFile(file, JSON.stringify({ model: 'opus' }));
  const child = spawn(process.execPath, [SCRIPT], { env: { ...process.env, CLAUDE_CONFIG_DIR: dir, JARVIS_HOME: join(dir, 'jh') }, stdio: ['pipe', 'pipe', 'ignore'] });
  let out = '';
  const asked = new Promise(res => child.stdout.on('data', c => { out += c; if (out.includes('(y/N)')) res(); }));
  const closed = new Promise(res => child.on('close', res));
  await asked;
  await writeFile(file, JSON.stringify({ model: 'opus', theme: 'dark', permissions: { allow: ['Bash(ls)'] } }));
  child.stdin.end('y\n');
  await closed;
  const after = JSON.parse(await readFile(file, 'utf8'));
  assert.equal(after.theme, 'dark');
  assert.deepEqual(after.permissions, { allow: ['Bash(ls)'] });
  assert.match(after.statusLine.command, /statusline\.mjs"$/);
  assert.match(out, /changed while you were deciding/);
  const backups = (await readdir(dir)).filter(n => n.includes('backup'));
  assert.equal(JSON.parse(await readFile(join(dir, backups[0]), 'utf8')).theme, 'dark', 'the backup holds the newer file');
});
