import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:net';
import { LABEL, buildPlist, installTunnel, probe } from '../scripts/toss-tunnel.mjs';

const ok = { key: '/Users/me/Downloads/my key.key', server: 'ubuntu@203.0.113.7', port: 5291, logDir: '/Users/me/Library/Logs' };
const strings = text => [...text.matchAll(/<string>(.*?)<\/string>/g)].map(m => m[1]);
const argsOf = t => strings(t.slice(t.indexOf('<array>'), t.indexOf('</array>')));

test('the LaunchAgent runs ssh without a shell, never asks a question, and forwards only a loopback port', () => {
  const t = buildPlist(ok), args = argsOf(t);
  assert.deepEqual(args.slice(0, 4), ['/usr/bin/ssh', '-i', '/Users/me/Downloads/my key.key', '-N']);
  for (const need of ['BatchMode=yes', 'ExitOnForwardFailure=yes', 'StrictHostKeyChecking=yes', 'IdentitiesOnly=yes', 'ServerAliveInterval=30', 'ConnectTimeout=15']) assert.ok(args.includes(need), need);
  assert.equal(args[args.indexOf('-L') + 1], '127.0.0.1:5291:127.0.0.1:5291');
  assert.deepEqual(args.slice(-2), ['--', 'ubuntu@203.0.113.7'], 'the server comes after --, so ssh cannot read it as an option');
  assert.ok(!/\/bin\/(ba)?sh|-c</.test(t), 'no shell');
  assert.match(t, new RegExp(`<key>Label</key><string>${LABEL}</string>`));
  assert.match(t, /<key>KeepAlive<\/key><true\/>/); assert.match(t, /<key>RunAtLoad<\/key><true\/>/);
  assert.match(t, /<key>ThrottleInterval<\/key><integer>30<\/integer>/);
  assert.match(t, /<key>StandardErrorPath<\/key><string>\/Users\/me\/Library\/Logs\/toss-tunnel\.log<\/string>/);
  assert.ok(!t.includes('0.0.0.0'), 'never listens on all addresses');
});

test('the Mac port and the relay port are separate; the default is 5291 for both', () => {
  assert.ok(argsOf(buildPlist({ ...ok, port: 6000 })).includes('127.0.0.1:6000:127.0.0.1:5291'));
  assert.ok(argsOf(buildPlist({ ...ok, port: 6000, remotePort: 7000 })).includes('127.0.0.1:6000:127.0.0.1:7000'));
  const { port, ...noPort } = ok; void port;
  assert.ok(argsOf(buildPlist(noPort)).includes('127.0.0.1:5291:127.0.0.1:5291'), 'default port');
});

test('odd characters are escaped and odd values are refused', () => {
  const t = buildPlist({ ...ok, key: '/Users/me/a&b<c>"d".key', logDir: '/Users/me/L&<>' });
  assert.ok(t.includes('/Users/me/a&amp;b&lt;c&gt;&quot;d&quot;.key') && !t.includes('a&b<c>'));
  assert.ok(t.includes('/Users/me/L&amp;&lt;&gt;/toss-tunnel.log'), 'the log path is escaped too');
  for (const bad of ['ubuntu@1.2.3.4; rm -rf ~', 'ubuntu 1.2.3.4', '-oProxyCommand=x@y', '-v@host', '-Fa@b', 'a@-x', 'a@.', 'a@..', 'a@', '@b', 'noat', 'a@b c', 'a@b\n']) assert.throws(() => buildPlist({ ...ok, server: bad }), /서버/, bad);
  for (const bad of ['relative/key', '', '/a\nb', '/a\rb', '/a\u0001b', '/a\u0000b', '/a\u007fb', 'Users/x', '/Users/me/100%.key', '/Users/me/${HOME}.key', '/Users/me/$HOME.key', '/Users/me/%d.key']) assert.throws(() => buildPlist({ ...ok, key: bad }), /키 파일/, JSON.stringify(bad));
  for (const bad of [80, 70000, 5291.5, '5291', NaN]) { assert.throws(() => buildPlist({ ...ok, port: bad }), /포트/); assert.throws(() => buildPlist({ ...ok, remotePort: bad }), /포트/); }
  for (const bad of ['rel', '/a\nb']) assert.throws(() => buildPlist({ ...ok, logDir: bad }), /로그/);
});

// ---- install: the order of the system calls, with a pretend launchctl
function fake({ exists = false, portBusy = false, bootstrapFails = 0, stillLoadedAfterBootout = 0, upAfter = 2 } = {}) {
  const log = []; let loaded = exists, printsAfterBootout = 0, bootstraps = 0, probes = 0;
  const d = {
    uid: 501, home: '/Users/me',
    launchctl: async (...a) => {
      log.push(a[0]);
      if (a[0] === 'print') { if (loaded) { if (log.includes('bootout') && ++printsAfterBootout > stillLoadedAfterBootout) loaded = false; if (loaded || printsAfterBootout <= stillLoadedAfterBootout) return 'x'; } throw new Error('not found'); }
      if (a[0] === 'bootout') return '';
      if (a[0] === 'bootstrap') { if (++bootstraps <= bootstrapFails) throw Object.assign(new Error('x'), { stderr: 'Bootstrap failed: 5: Input/output error' }); loaded = true; return ''; }
    },
    statFile: async () => ({ isFile: () => true }), chmodFile: async () => log.push('chmod'), mkdirp: async () => {}, write: async () => log.push('write'),
    wait: async () => {}, probePort: async () => (portBusy && !loaded ? true : (loaded ? ++probes > upAfter : false)),
  };
  return { d, log };
}
const opts = { key: '/Users/me/k.key', server: 'ubuntu@203.0.113.7' };

test('install: nothing on disk or in launchd changes when a value is wrong', async () => {
  const { d, log } = fake();
  await assert.rejects(installTunnel({ ...opts, server: 'bad' }, d), /서버/);
  await assert.rejects(installTunnel({ ...opts, port: 'abc' }, d), /숫자/);
  await assert.rejects(installTunnel({ ...opts, key: '/Users/me/100%.key' }, d), /키 파일/);
  assert.deepEqual(log, [], 'no chmod, no write, no launchctl before the checks pass');
});

test('install: a port that something else already holds (a manual tunnel) is refused before anything is changed', async () => {
  const { d, log } = fake({ portBusy: true });
  await assert.rejects(installTunnel(opts, d), /이미 다른 것이 쓰고/);
  assert.ok(!log.includes('write') && !log.includes('bootstrap') && !log.includes('chmod'));
});

test('install: a fresh install writes, registers, then waits until the tunnel really answers', async () => {
  const { d, log } = fake();
  const r = await installTunnel(opts, d);
  assert.equal(r.up, true);
  assert.deepEqual(log.filter(x => x !== 'print'), ['chmod', 'write', 'bootstrap']);
});

test('install twice: the old job is booted out and launchd is polled until it has let go, before bootstrap; a refused bootstrap is retried', async () => {
  const { d, log } = fake({ exists: true, stillLoadedAfterBootout: 2, bootstrapFails: 2 });
  const r = await installTunnel(opts, d);
  assert.equal(r.up, true);
  const order = log.filter(x => x !== 'chmod');
  assert.ok(order.indexOf('bootout') < order.indexOf('write') && order.indexOf('write') < order.indexOf('bootstrap'));
  assert.ok(order.slice(order.indexOf('bootout')).filter(x => x === 'print').length >= 2, 'polled for the old job to go');
  assert.equal(log.filter(x => x === 'bootstrap').length, 3, 'two refusals, then it worked');
});

test('install: when launchd keeps refusing, the error says what to check; when the tunnel never answers, it says so', async () => {
  await assert.rejects(installTunnel(opts, fake({ bootstrapFails: 99 }).d), /launchd가 등록을 거절/);
  const r = await installTunnel(opts, fake({ upAfter: 999 }).d);
  assert.equal(r.up, false);
});

test('probe: tells an open port from a closed one', async () => {
  const srv = createServer(c => c.end()); await new Promise(r => srv.listen(0, '127.0.0.1', r));
  const port = srv.address().port;
  assert.equal(await probe(port), true);
  await new Promise(r => srv.close(r));
  assert.equal(await probe(port), false);
});

test('install: a key in a folder macOS keeps private from login programs is refused up front, with the fix, and nothing changes', async () => {
  for (const dir of ['Downloads', 'Desktop', 'Documents']) {
    const { d, log } = fake();
    await assert.rejects(installTunnel({ ...opts, key: `/Users/me/${dir}/k.key` }, d), e => new RegExp(`~/${dir}`).test(e.message) && /~\/\.ssh/.test(e.message), dir);
    assert.deepEqual(log, []);
  }
  await installTunnel({ ...opts, key: '/Users/me/.ssh/k.key' }, fake().d); // other places are fine
  await installTunnel({ ...opts, key: '/Users/me/Downloads2/k.key' }, fake().d); // a folder that only starts with the same letters is not the protected one
});
