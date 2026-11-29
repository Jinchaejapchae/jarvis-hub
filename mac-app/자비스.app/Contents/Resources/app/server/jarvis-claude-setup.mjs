// One-time setup: puts the hub's status line script into Claude Code's settings.json, so the hub can show how much of the
// subscription limit is left. You run it yourself in a terminal; the hub never edits your settings.
//   - it shows exactly what will change and waits for "y" (or --yes)
//   - it saves a backup of settings.json first, and writes the file in one step
//   - a status line you already have is not replaced: it keeps working, chained behind the hub's script
//   - a settings.json it cannot read as JSON is left untouched
import { copyFile, mkdir, readFile, realpath, rename, stat, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { createInterface } from 'node:readline/promises';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { supportDir } from './statusline.mjs';

const shq = s => `'${String(s).replace(/'/g, `'\\''`)}'`;
export const CHAIN_VAR = 'JARVIS_STATUSLINE_CHAIN';

/** What to do with these settings. Pure. Returns { action: 'set' | 'already' | 'refuse', next?, reason? }. */
export function plan(settings, scriptPath, nodePath) {
  if (!settings || typeof settings !== 'object' || Array.isArray(settings)) return { action: 'refuse', reason: 'settings.json is not a JSON object' };
  const ours = `"${nodePath}" "${scriptPath}"`;
  const cur = settings.statusLine;
  if (cur === undefined || cur === null) return { action: 'set', next: { ...settings, statusLine: { type: 'command', command: ours } } };
  if (typeof cur !== 'object' || cur.type !== 'command' || typeof cur.command !== 'string') return { action: 'refuse', reason: 'the existing statusLine is not a plain command; change it by hand' };
  if (cur.command.includes(scriptPath) || cur.command.includes('/statusline.mjs"')) return { action: 'already' };
  return { action: 'set', next: { ...settings, statusLine: { ...cur, command: `${CHAIN_VAR}=${shq(cur.command)} ${ours}` } } };
}

export const settingsFile = (env = process.env) => join(env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude'), 'settings.json');

/** The file as it is now: { text, settings } (text is null when it does not exist yet). Throws { reason } when it is not usable. */
async function load(file) {
  let text = null;
  try { text = await readFile(file, 'utf8'); } catch (e) { if (e.code !== 'ENOENT') throw { reason: `cannot read ${file}: ${e.code ?? e.message}` }; }
  if (text === null) return { text, settings: {} };
  try { return { text, settings: JSON.parse(text) }; } catch { throw { reason: `${file} is not valid JSON. Nothing was changed. Fix it first, then run this again` }; }
}

async function main() {
  const yes = process.argv.includes('--yes');
  const asked = settingsFile();
  // a settings.json that is a link (a dotfiles repo) stays a link: the real file behind it is the one that is read and replaced
  let file = asked;
  try { file = await realpath(asked); } catch { /* does not exist yet */ }
  const here = dirname(fileURLToPath(import.meta.url));
  const stable = join(supportDir(), 'statusline.mjs'); // the copy the hub keeps at a fixed path
  const script = existsSync(stable) ? stable : join(here, 'statusline.mjs');
  const fail = reason => { console.log(`✗ ${reason}${/Nothing was changed/.test(reason) ? '' : '. Nothing was changed.'}`); process.exit(1); };
  let first;
  try { first = await load(file); } catch (e) { return fail(e.reason ?? e.message); }
  const p = plan(first.settings, script, process.execPath);
  if (p.action === 'already') { console.log('✓ The hub status line is already set up. Nothing to do.'); return; }
  if (p.action === 'refuse') return fail(p.reason);
  console.log(`File:    ${file}${first.text === null ? '  (does not exist yet; it will be created)' : asked !== file ? `  (the link ${asked} points here)` : ''}`);
  console.log(`Before:  ${JSON.stringify(first.settings.statusLine ?? null)}`);
  console.log(`After:   ${JSON.stringify(p.next.statusLine)}`);
  if (!yes) {
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    const a = (await rl.question('Apply this change? (y/N) ')).trim().toLowerCase();
    rl.close();
    if (a !== 'y' && a !== 'yes') { console.log('Cancelled. Nothing was changed.'); return; }
  }
  // The file is read again NOW: anything changed while the question was open is kept (only statusLine is ours to set).
  let now;
  try { now = await load(file); } catch (e) { return fail(e.reason ?? e.message); }
  let next = p.next;
  if (now.text !== first.text) {
    const again = plan(now.settings, script, process.execPath);
    if (again.action === 'already') { console.log('✓ The file changed meanwhile and the hub status line is already in it. Nothing to do.'); return; }
    if (again.action === 'refuse') return fail(again.reason);
    next = again.next;
    console.log('! The file changed while you were deciding; your newer changes are kept and only the status line is added.');
  }
  await mkdir(dirname(file), { recursive: true });
  let backup = null;
  if (now.text !== null) {
    backup = `${file}.jarvis-backup-${new Date().toISOString().replace(/[:.]/g, '-')}`;
    await copyFile(file, backup);
  }
  const mode = now.text !== null ? (await stat(file)).mode & 0o777 : 0o600;
  const tmp = `${file}.${process.pid}.tmp`;
  await writeFile(tmp, JSON.stringify(next, null, 2) + '\n', { mode });
  await rename(tmp, file);
  console.log(`✓ Done.${backup ? ` Backup: ${backup}` : ''}\n  Restart Claude Code (or open a new session) for it to take effect.`);
}

if (process.argv[1] && /jarvis-claude-setup\.mjs$/.test(process.argv[1])) main().catch(e => { console.log(`✗ ${e.message}`); process.exit(1); });
