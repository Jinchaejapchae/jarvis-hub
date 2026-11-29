import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { BoardHost, MAX_CRASHES, backoffMs, localPort } from '../server/boardhost.mjs';

class FakeChild extends EventEmitter {
  constructor() { super(); this.killed = []; }
  kill(sig) { this.killed.push(sig); if (sig === 'SIGTERM' && !this.stubborn) queueMicrotask(() => this.emit('exit', null, sig)); return true; }
}

function make(over = {}) {
  const log = { spawns: [], timers: [], mkdirs: [], logs: [] };
  let t = 1_000_000;
  const host = new BoardHost({
    serverFile: '/app/board/server/server.mjs', url: 'http://localhost:5199', cacheDir: '/sup/board-cache', logFile: '/sup/board.log', nodePath: '/usr/bin/node',
    spawn: (cmd, args, opts) => { const c = new FakeChild(); log.spawns.push({ cmd, args, opts, child: c }); return c; },
    fetchFn: async () => ({ ok: false, text: async () => '' }),
    exists: () => true, openLog: f => { log.logs.push(f); return 99; }, mkdir: d => log.mkdirs.push(d),
    setTimer: (fn, ms) => { const h = { fn, ms, cleared: false, unref() {} }; log.timers.push(h); return h; },
    clearTimer: h => { if (h) h.cleared = true; },
    now: () => (t += 1000), killGraceMs: 3000, ...over,
  });
  return { host, log };
}
const healthy = { ok: true, text: async () => '{"ok":true,"markets":{"kr":{}}}' };

test('localPort accepts only this computer', () => {
  assert.equal(localPort('http://localhost:5199'), 5199);
  assert.equal(localPort('http://127.0.0.1:5199/'), 5199);
  for (const bad of ['http://example.com:5199', 'https://localhost:5199', 'http://localhost', 'http://localhost.evil.com:5199', '']) assert.equal(localPort(bad), null, bad);
});

test('a board that already answers is used as it is: nothing is started', async () => {
  const { host, log } = make({ fetchFn: async () => healthy });
  assert.equal((await host.start()).mode, 'external');
  assert.equal(log.spawns.length, 0);
});

test('another server on the port is not mistaken for the board', async () => {
  const { host, log } = make({ fetchFn: async () => ({ ok: true, text: async () => '<html>some other app</html>' }) });
  assert.equal((await host.start()).mode, 'managed');
  assert.equal(log.spawns.length, 1);
});

test('without a bundled board it says so and starts nothing', async () => {
  const { host, log } = make({ exists: () => false });
  assert.equal((await host.start()).mode, 'absent');
  assert.equal(log.spawns.length, 0);
});

test('disabled, or a board address that is not this computer, is left alone', async () => {
  assert.equal((await make({ enabled: false }).host.start()).mode, 'off');
  assert.equal((await make({ url: 'http://example.com:5199' }).host.start()).mode, 'off');
});

test('it starts the bundled board with its port and its own cache folder, output to a log file', async () => {
  const { host, log } = make();
  assert.equal((await host.start()).mode, 'managed');
  const s = log.spawns[0];
  assert.deepEqual([s.cmd, s.args], ['/usr/bin/node', ['/app/board/server/server.mjs']]);
  assert.equal(s.opts.env.PORT, '5199');
  assert.equal(s.opts.env.FLOW_CACHE_DIR, '/sup/board-cache');
  assert.deepEqual(s.opts.stdio, ['ignore', 99, 99]);
  assert.ok(log.mkdirs.includes('/sup/board-cache'));
  assert.deepEqual(log.logs, ['/sup/board.log']);
});

test('a crash restarts it after a pause that grows, and counts the restarts', async () => {
  const { host, log } = make();
  await host.start();
  log.spawns[0].child.emit('exit', 1);
  assert.equal(log.timers.at(-1).ms, backoffMs(1));
  log.timers.at(-1).fn();
  assert.equal(log.spawns.length, 2);
  log.spawns[1].child.emit('exit', 1);
  assert.equal(log.timers.at(-1).ms, backoffMs(2));
  assert.ok(backoffMs(2) > backoffMs(1) && backoffMs(20) === 30_000);
  assert.equal(host.status().restarts, 2);
});

test('after too many crashes in a short time it stops trying and reports failed', async () => {
  const { host, log } = make();
  await host.start();
  for (let i = 0; i < MAX_CRASHES; i++) {
    log.spawns.at(-1).child.emit('exit', 1);
    if (host.state === 'failed') break;
    log.timers.at(-1).fn();
  }
  assert.equal(host.state, 'failed');
  const n = log.spawns.length;
  assert.equal(n, MAX_CRASHES);
});

test('crashes spread over a long time do not add up to a failure', async () => {
  let t = 0;
  const { host, log } = make({ now: () => t });
  await host.start();
  for (let i = 0; i < MAX_CRASHES + 3; i++) {
    t += 11 * 60_000; // each crash is outside the previous window
    log.spawns.at(-1).child.emit('exit', 1);
    assert.equal(host.state, 'managed');
    log.timers.at(-1).fn();
  }
});

test('stop() ends the child it started and does not restart it', async () => {
  const { host, log } = make();
  await host.start();
  await host.stop();
  assert.deepEqual(log.spawns[0].child.killed, ['SIGTERM']);
  assert.equal(host.state, 'stopped');
  assert.equal(log.spawns.length, 1);
});

test('stop() kills a child that ignores SIGTERM after the grace time', async () => {
  const { host, log } = make();
  await host.start();
  const child = log.spawns[0].child;
  child.stubborn = true;
  const p = host.stop();
  const grace = log.timers.at(-1);
  assert.equal(grace.ms, 3000);
  grace.fn();
  await p;
  assert.deepEqual(child.killed, ['SIGTERM', 'SIGKILL']);
});

test('stop() cancels a restart that is waiting, and never touches an external board', async () => {
  const a = make();
  await a.host.start();
  a.log.spawns[0].child.emit('exit', 1);
  const pending = a.log.timers.at(-1);
  await a.host.stop();
  assert.equal(pending.cleared, true);
  pending.fn(); // even if that restart timer fires anyway (a race), a stopped host must not start the board again
  assert.equal(a.log.spawns.length, 1);
  const b = make({ fetchFn: async () => healthy });
  await b.host.start();
  await b.host.stop();
  assert.equal(b.log.spawns.length, 0);
});

test('an external board that goes away is taken over by check()', async () => {
  let up = true;
  const { host, log } = make({ fetchFn: async () => (up ? healthy : { ok: false, text: async () => '' }) });
  await host.start();
  assert.equal(host.state, 'external');
  await host.check();
  assert.equal(log.spawns.length, 0);
  up = false;
  await host.check();
  assert.equal(host.state, 'managed');
  assert.equal(log.spawns.length, 1);
});
