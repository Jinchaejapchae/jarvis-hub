// A status line command for Claude Code that also tells the hub how much of the subscription limit is used.
// Claude Code runs it after every response and gives it JSON on stdin (model, session, cost, rate_limits...). This keeps ONLY
// a few numbers and names, saves them for the hub, and prints one short line for Claude Code to show.
//   - nothing else from the input is stored (no prompts, no file contents; the folder is reduced to its last name)
//   - it never fails or waits: bad input or a full disk just means no file, and the exit code is always 0
//   - a status line you already use can keep working: set JARVIS_STATUSLINE_CHAIN to its command and its output is shown
// Self-contained (no imports from the hub) because it is copied to ~/Library/Application Support/Jarvis/statusline.mjs.
import { spawn } from 'node:child_process';
import { mkdirSync, readdirSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, join } from 'node:path';

const KEEP_MS = 3 * 24 * 3_600_000;
const num = v => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const win = w => (w && typeof w === 'object' ? { used_percentage: num(w.used_percentage), resets_at: num(w.resets_at) } : null);

/** The session id as a safe file name part, or null. */
export const safeId = id => (typeof id === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(id) ? id : null);

/** The whitelist: everything the hub may keep. */
export function extract(input, now = Date.now()) {
  if (!input || typeof input !== 'object') return null;
  const id = safeId(input.session_id);
  if (!id) return null;
  const rl = input.rate_limits && typeof input.rate_limits === 'object' ? input.rate_limits : {};
  return {
    session_id: id,
    written_at: now,
    model: { id: typeof input.model?.id === 'string' ? input.model.id.slice(0, 80) : null, display_name: typeof input.model?.display_name === 'string' ? input.model.display_name.slice(0, 80) : null },
    project: typeof input.workspace?.current_dir === 'string' ? basename(input.workspace.current_dir) : (typeof input.cwd === 'string' ? basename(input.cwd) : null),
    cost_usd: num(input.cost?.total_cost_usd),
    context_used_percentage: num(input.context_window?.used_percentage),
    rate_limits: { five_hour: win(rl.five_hour), seven_day: win(rl.seven_day) },
  };
}

/** The line Claude Code shows. */
export function format(d) {
  const parts = [d.model?.display_name || d.model?.id || 'Claude'];
  const f = d.rate_limits?.five_hour, w = d.rate_limits?.seven_day;
  if (f?.used_percentage != null) parts.push(`5시간 ${Math.round(f.used_percentage)}%`);
  if (w?.used_percentage != null) parts.push(`주간 ${Math.round(w.used_percentage)}%`);
  return parts.join(' · ');
}

export const supportDir = (env = process.env, platform = process.platform) => env.JARVIS_HOME || (platform === 'darwin' ? join(homedir(), 'Library', 'Application Support', 'Jarvis') : join(homedir(), '.jarvis'));

/** Writes the file atomically (a reader never sees half a file) and removes files nobody has updated for days. */
export function save(dir, data, now = Date.now()) {
  const folder = join(dir, 'claude-status');
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  const target = join(folder, `${data.session_id}.json`);
  const tmp = `${target}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(data), { mode: 0o600 });
  renameSync(tmp, target);
  try {
    for (const n of readdirSync(folder)) {
      const p = join(folder, n);
      if (now - statSync(p).mtimeMs > KEEP_MS) unlinkSync(p);
    }
  } catch { /* cleaning is a courtesy */ }
  return target;
}

const readStdin = (limit = 512_000, ms = 2000) =>
  new Promise(done => {
    const parts = [];
    let size = 0;
    const end = () => done(Buffer.concat(parts).toString('utf8'));
    const timer = setTimeout(end, ms);
    process.stdin.on('data', c => { size += c.length; if (size <= limit) parts.push(c); });
    process.stdin.on('end', () => { clearTimeout(timer); end(); });
    process.stdin.on('error', () => { clearTimeout(timer); end(); });
  });

/** Runs the status line command the user already had, with the same input, and returns what it printed (or ''). */
const chain = (command, input, ms = 2000) =>
  new Promise(done => {
    let out = '';
    let child;
    try { child = spawn(command, { shell: true, detached: true, stdio: ['pipe', 'pipe', 'ignore'] }); } catch { return done(''); }
    // SIGKILL goes to the whole process group, so a chained command's own children end too
    const timer = setTimeout(() => { try { process.kill(-child.pid, 'SIGKILL'); } catch { try { child.kill('SIGKILL'); } catch { /* gone */ } } done(out); }, ms);
    child.stdout.on('data', c => { out += c; });
    child.on('error', () => { clearTimeout(timer); done(''); });
    child.on('close', () => { clearTimeout(timer); done(out); });
    child.stdin.on('error', () => {});
    child.stdin.end(input);
  });

async function main() {
  let shown = 'Claude'; // what the watchdog prints if the work below is still not done: a line, never an empty status bar
  setTimeout(() => { process.stdout.write(shown); process.exit(0); }, 4000).unref(); // never keep Claude Code waiting
  const raw = await readStdin();
  let parsed = null;
  try { parsed = JSON.parse(raw); } catch { /* bad input: print something harmless */ }
  const data = extract(parsed);
  if (data) shown = format(data);
  if (data) { try { save(supportDir(), data); } catch { /* no file this time */ } }
  const chained = process.env.JARVIS_STATUSLINE_CHAIN ? await chain(process.env.JARVIS_STATUSLINE_CHAIN, raw) : '';
  process.stdout.write(chained.trim() ? chained : data ? format(data) : 'Claude');
  process.exit(0);
}

if (process.argv[1] && /[\\/]statusline\.mjs$/.test(process.argv[1])) main().catch(() => process.exit(0));
