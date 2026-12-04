// macOS: keeps the SSH tunnel to the Toss relay (the fixed-IP server) open from login on, and restarts it when it drops.
//   node scripts/toss-tunnel.mjs install   --key ~/Downloads/키파일.key --server ubuntu@서버IP [--port 5291] [--remote-port 5291]
//   node scripts/toss-tunnel.mjs uninstall
//   node scripts/toss-tunnel.mjs status
// --port is the port on THIS Mac (what the hub's "토스 중계 주소" uses); --remote-port is the relay's port on the server (TOSS_RELAY_PORT there).
// It writes one LaunchAgent (a file in ~/Library/LaunchAgents that runs as this user only, no sudo). ssh is started without a shell, never
// asks a question (BatchMode), and only forwards 127.0.0.1:PORT on this Mac to 127.0.0.1:REMOTE_PORT on the server.
import { execFile } from 'node:child_process';
import { chmod, mkdir, rm, stat, writeFile } from 'node:fs/promises';
import { connect } from 'node:net';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';

const run = promisify(execFile);
export const LABEL = 'com.jarvis.toss-tunnel';
const xml = v => String(v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const CONTROL = /[\u0000-\u001f\u007f]/; // includes \r, which XML would silently turn into \n
const portOk = n => Number.isInteger(n) && n >= 1024 && n <= 65535;
/** The plist text for the LaunchAgent. Every value is checked here, so nothing odd can end up in the command. */
export function buildPlist({ key, server, port = 5291, remotePort = 5291, logDir }) {
  // ssh itself expands %x and ${ENV} inside an -i path, so those characters are refused as well (a shell is not the only thing that rewrites text)
  if (typeof key !== 'string' || !key.startsWith('/') || CONTROL.test(key) || /[%$]/.test(key)) throw new Error('키 파일은 전체 경로(/Users/…)여야 하고, 제어문자나 % $ 는 쓸 수 없습니다. 파일 이름을 바꿔 주세요');
  if (typeof server !== 'string' || !/^[A-Za-z0-9_][A-Za-z0-9._-]{0,31}@[A-Za-z0-9][A-Za-z0-9.-]{0,252}$/.test(server)) throw new Error('서버는 사용자이름@공용IP 형식이어야 합니다 (예: ubuntu@1.2.3.4)');
  if (!portOk(port) || !portOk(remotePort)) throw new Error('포트는 1024~65535 사이 숫자여야 합니다');
  if (typeof logDir !== 'string' || !logDir.startsWith('/') || CONTROL.test(logDir)) throw new Error('로그 폴더가 올바르지 않습니다');
  const args = ['/usr/bin/ssh', '-i', key, '-N', '-L', `127.0.0.1:${port}:127.0.0.1:${remotePort}`, '-o', 'BatchMode=yes', '-o', 'ExitOnForwardFailure=yes', '-o', 'ServerAliveInterval=30', '-o', 'ServerAliveCountMax=3', '-o', 'ConnectTimeout=15', '-o', 'IdentitiesOnly=yes', '-o', 'StrictHostKeyChecking=yes', '-o', 'LogLevel=ERROR', '--', server];
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${LABEL}</string>
  <key>ProgramArguments</key>
  <array>
${args.map(a => `    <string>${xml(a)}</string>`).join('\n')}
  </array>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ThrottleInterval</key><integer>30</integer>
  <key>StandardErrorPath</key><string>${xml(join(logDir, 'toss-tunnel.log'))}</string>
  <key>StandardOutPath</key><string>/dev/null</string>
</dict>
</plist>
`;
}

/** true when something answers on 127.0.0.1:port */
export const probe = (port, ms = 1000) => new Promise(res => {
  const c = connect({ host: '127.0.0.1', port, timeout: ms });
  c.on('connect', () => { c.destroy(); res(true); }); c.on('timeout', () => { c.destroy(); res(false); }); c.on('error', () => res(false));
});
const sleepMs = ms => new Promise(r => setTimeout(r, ms));
const strictInt = (v, name) => { if (v === undefined) return undefined; if (typeof v !== 'string' || !/^\d{1,5}$/.test(v)) throw new Error(`--${name} 값은 숫자여야 합니다`); return Number(v); };

/** Installs (or replaces) the LaunchAgent. `d` replaces the system calls in tests. */
export async function installTunnel(o, d = {}) {
  const { launchctl = (...a) => run('launchctl', a), statFile = stat, chmodFile = chmod, mkdirp = (p) => mkdir(p, { recursive: true }), write = writeFile, wait = sleepMs, probePort = probe, uid = process.getuid?.(), home = homedir() } = d;
  const key = expand(o.key, home), port = strictInt(o.port, 'port') ?? 5291, remotePort = strictInt(o['remote-port'], 'remote-port') ?? 5291;
  const plistFile = join(home, 'Library', 'LaunchAgents', `${LABEL}.plist`), logDir = join(home, 'Library', 'Logs');
  const text = buildPlist({ key, server: o.server, port, remotePort, logDir }); // every value is checked before anything on disk or in launchd changes
  // macOS keeps these folders private from programs that start by themselves (launchd): ssh would fail with "Operation not permitted" at every try
  for (const dir of ['Downloads', 'Desktop', 'Documents']) if (key === join(home, dir) || key.startsWith(`${join(home, dir)}/`)) throw new Error(`키 파일이 맥의 보호 폴더(~/${dir})에 있어서, 자동으로 시작되는 터널이 읽지 못합니다. ~/.ssh 로 복사한 뒤 그 경로로 다시 실행하세요:\n  mkdir -p ~/.ssh && chmod 700 ~/.ssh && cp "키파일경로" ~/.ssh/jarvis-oracle.key && chmod 600 ~/.ssh/jarvis-oracle.key\n  그리고 --key ~/.ssh/jarvis-oracle.key`);
  const st = await statFile(key).catch(() => null);
  if (!st?.isFile()) throw new Error(`키 파일을 찾지 못했습니다: ${key}`);
  const had = await launchctl('print', `gui/${uid}/${LABEL}`).then(() => true, () => false);
  if (!had && (await probePort(port))) throw new Error(`맥의 ${port} 번 포트를 이미 다른 것이 쓰고 있습니다. 6번에서 열어 둔 터널 창을 닫고 다시 실행하세요`);
  await chmodFile(key, 0o600);
  await mkdirp(join(home, 'Library', 'LaunchAgents')); await mkdirp(logDir);
  if (had) { // an older copy is replaced: wait until launchd really has let go of it, or bootstrap fails with "Input/output error"
    await launchctl('bootout', `gui/${uid}`, plistFile).catch(() => {});
    for (let i = 0; i < 20 && (await launchctl('print', `gui/${uid}/${LABEL}`).then(() => true, () => false)); i++) await wait(250);
  }
  await write(plistFile, text, { mode: 0o644 });
  let last;
  for (let i = 0; i < 4; i++) { try { await launchctl('bootstrap', `gui/${uid}`, plistFile); last = null; break; } catch (e) { last = e; await wait(500); } }
  if (last) throw new Error(`launchd가 등록을 거절했습니다 (${String(last.stderr || last.message).trim().split('\n')[0]}). 터미널을 맥에서 직접(원격 SSH 아님) 열어 실행했는지 확인하세요`);
  let up = false;
  for (let i = 0; i < 30 && !up; i++) { up = await probePort(port); if (!up) await wait(1000); }
  return { up, port, logFile: join(logDir, 'toss-tunnel.log') };
}

const parse = argv => { const o = {}; for (let i = 1; i < argv.length; i++) { if (!argv[i].startsWith('--')) throw new Error(`알 수 없는 인자: ${argv[i]}`); const v = argv[i + 1]; if (v === undefined || v.startsWith('--')) throw new Error(`${argv[i]} 뒤에 값이 필요합니다`); o[argv[i].slice(2)] = v; i++; } return o; };
const expand = (p, home = homedir()) => (typeof p === 'string' ? resolve(p.replace(/^~(?=$|\/)/, home)) : p);

async function main(argv) {
  if (process.platform !== 'darwin') { console.error('이 스크립트는 맥 전용입니다 (launchd).'); process.exit(1); }
  const cmd = argv[0], uid = process.getuid();
  const plistFile = join(homedir(), 'Library', 'LaunchAgents', `${LABEL}.plist`);
  if (cmd === 'install') {
    const o = parse(argv);
    const r = await installTunnel(o);
    console.log(r.up
      ? `설치했습니다. 터널이 열렸습니다 (맥의 ${r.port} 번 포트). 이제 로그인할 때마다 자동으로 열리고, 끊기면 다시 연결합니다.${r.port !== 5291 ? `\n허브 설정의 "토스 중계 주소"를 http://127.0.0.1:${r.port} 로 바꾸세요.` : ''}`
      : `설치는 됐지만 터널이 아직 열리지 않았습니다. 원인은 로그에 적힙니다:\n  tail -n 20 ${r.logFile}\n(키 파일 암호, 서버 IP, 서버 호스트 키가 맥에 저장돼 있는지 확인하세요. 계속 실패하면 uninstall 로 지울 수 있습니다)`);
    if (!r.up) process.exit(3);
  } else if (cmd === 'uninstall') {
    await run('launchctl', ['bootout', `gui/${uid}`, plistFile]).catch(() => {});
    const still = await run('launchctl', ['print', `gui/${uid}/${LABEL}`]).then(() => true, () => false);
    await rm(plistFile, { force: true });
    if (still) { console.error('파일은 지웠지만 터널이 아직 실행 중입니다. 로그아웃했다가 다시 로그인하면 사라집니다.'); process.exit(4); }
    console.log('자동 터널을 지웠습니다.');
  } else if (cmd === 'status') {
    const r = await run('launchctl', ['print', `gui/${uid}/${LABEL}`]).catch(() => null);
    const port = Number(parse(argv).port ?? 5291);
    console.log(r ? '등록되어 있습니다 (자동 시작).' : '등록되어 있지 않습니다.');
    console.log((await probe(port)) ? `터널 열림: 맥의 ${port} 번 포트가 응답합니다.` : `터널 닫힘: 맥의 ${port} 번 포트가 응답하지 않습니다. 잠시 뒤 다시 보거나 로그를 확인하세요 (tail -n 20 ~/Library/Logs/toss-tunnel.log).`);
  } else {
    console.error('사용법: node scripts/toss-tunnel.mjs install --key 키파일 --server 사용자@IP [--port 5291] [--remote-port 5291] | uninstall | status');
    process.exit(2);
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main(process.argv.slice(2)).catch(e => { console.error(`실패: ${e.message}`); process.exit(1); });
