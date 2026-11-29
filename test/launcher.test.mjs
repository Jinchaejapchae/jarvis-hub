// The generated Mac launcher is bash inside a JS template: these tests read the real generated file and run its pieces.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const APP = resolve(import.meta.dirname, '..', 'mac-app', '자비스.app', 'Contents');
const LAUNCHER = process.env.LAUNCHER_FILE ?? resolve(APP, 'MacOS', 'launcher');
const TAIL = process.env.SERVER_TAIL ?? '/Contents/Resources/app/server/index.mjs';
const src = readFileSync(LAUNCHER, 'utf8');

test('the launcher and the server app script are valid bash', () => {
  for (const f of [LAUNCHER, ...(process.env.LAUNCHER_FILE ? [] : [resolve(APP, 'Resources', 'Server.app', 'Contents', 'MacOS', 'keeper')])]) {
    const r = spawnSync('bash', ['-n', f], { encoding: 'utf8' });
    assert.equal(r.status, 0, `${f}: ${r.stderr}`);
  }
});

test('the lock belongs to the start that made it (a slow start keeps it, a dead one loses it, only the owner removes it)', () => {
  assert.match(src, /echo \$\$ > "\$LOCK\/pid"/);
  assert.match(src, /kill -0 "\$OLD"/);
  assert.match(src, /-mmin \+10/);
  assert.match(src, /trap '\[ "\$\(cat "\$LOCK\/pid" 2>\/dev\/null\)" = "\$\$" \] && rm -rf "\$LOCK"' EXIT/);
  assert.ok(!/-mmin \+1\b/.test(src), 'a one-minute staleness limit would start a second download');
});

test('a start never waits on a foreign server, trims its logs, and picks the Apple Silicon Node even under Rosetta', () => {
  assert.match(src, /used by another program/);
  assert.match(src, /wc -c/);
  assert.match(src, /hw\.optional\.arm64/);
});

// Decoys run with a chosen command line (exec -a): a stranger that merely mentions the path must survive "끄기"
const alive = pid => { try { process.kill(pid, 0); return true; } catch { return false; } };
const decoy = cmdline => new Promise(done => {
  // `cat` takes no arguments, so the command line is exactly what exec -a sets; stdin stays open so it keeps running
  const p = spawn('bash', ['-c', `exec -a "${cmdline}" cat`], { stdio: ['pipe', 'ignore', 'ignore'] });
  setTimeout(() => done(p), 300);
});

test('끄기 stops node running this app\'s server file and nothing else', async () => {
  const fn = src.match(/stop_server\(\) \{[\s\S]*?\n\}\n/)?.[0];
  assert.ok(fn, 'stop_server not found');
  const real = await decoy(`/opt/x/node/bin/node /tmp/내 앱/자비스.app${TAIL}`);
  const realTail = await decoy(`/usr/local/bin/node /tmp/x.app${TAIL}`);
  const editor = await decoy(`vim /Users/me/Desktop/x.app${TAIL}`);
  const withArgs = await decoy(`/usr/local/bin/node /tmp/y.app${TAIL} --inspect`);
  const other = await decoy('/usr/local/bin/node /tmp/other-project/server/index.mjs');
  try {
    const r = spawnSync('bash', ['-c', `${fn}\nstop_server; echo "status=$?"`], { encoding: 'utf8' });
    await new Promise(r => setTimeout(r, 400));
    assert.match(r.stdout, /status=0/);
    assert.equal(alive(real.pid), false, 'the real server must be stopped');
    assert.equal(alive(realTail.pid), false);
    assert.equal(alive(editor.pid), true, 'an editor with the path in its command line must live');
    assert.equal(alive(withArgs.pid), true, 'something with extra arguments is not the app\'s server');
    assert.equal(alive(other.pid), true, 'another project must live');
  } finally {
    for (const p of [real, realTail, editor, withArgs, other]) try { p.stdin.destroy(); process.kill(p.pid, 'SIGKILL'); } catch { /* gone */ }
  }
});
