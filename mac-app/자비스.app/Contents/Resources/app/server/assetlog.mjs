// Daily asset log for the 자산 추이 chart. Personal money data: it stays in ONE file in this computer's support folder (0600), never in the vault,
// never in git, and is only handed to this computer's own page (x-jarvis route). One point per Korean calendar day; the last value of the day wins.
import { chmod, mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';

const KST_MS = 9 * 3600_000;
export const kstDate = t => new Date(t + KST_MS).toISOString().slice(0, 10);
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const fin = n => typeof n === 'number' && Number.isFinite(n);

/** A stored row is { d: 'YYYY-MM-DD', v: total value in KRW (> 0), c: total cost in KRW or null }. Anything else is dropped on load. */
function cleanRows(raw, maxDays) {
  const by = new Map();
  for (const r of Array.isArray(raw) ? raw : []) {
    if (r && typeof r.d === 'string' && DATE.test(r.d) && fin(r.v) && r.v > 0) by.set(r.d, { d: r.d, v: r.v, c: fin(r.c) && r.c >= 0 ? r.c : null });
  }
  return [...by.values()].sort((a, b) => (a.d < b.d ? -1 : 1)).slice(-maxDays);
}

export function createAssetLog({ file, now = Date.now, maxDays = 1500, minWriteGapMs = 5 * 60_000 } = {}) {
  let rows = null, lastWrite = 0, dirty = false, chain = Promise.resolve();

  let unreadable = false; // the file exists but could not be read: never write over it
  async function load() {
    if (rows) return rows;
    if (!file) return (rows = []);
    let text;
    try { text = await readFile(file, 'utf8'); } catch (e) {
      rows = [];
      if (e?.code !== 'ENOENT') unreadable = true; // permissions, a folder in the way, a disk error: the old log may be fine, so it is not replaced
      return rows;
    }
    let raw = null;
    try { raw = JSON.parse(text); } catch { /* handled below */ }
    if (!Array.isArray(raw)) {
      rows = [];
      await rename(file, `${file}.bad-${now()}`).catch(() => { unreadable = true; }); // an unrecognised file is kept for a look, never silently overwritten
      return rows;
    }
    rows = cleanRows(raw, maxDays);
    return rows;
  }

  async function persist() {
    if (!file || unreadable) return;
    await mkdir(dirname(file), { recursive: true });
    const tmp = `${file}.tmp`;
    await writeFile(tmp, JSON.stringify(rows), { mode: 0o600 });
    await chmod(tmp, 0o600).catch(() => {});
    await rename(tmp, file);
    lastWrite = now(); dirty = false;
  }

  /** Called with the account view (toss.account()) and the dollar-won rate. The total is domestic won + overseas dollars at that rate; with
   *  overseas holdings but no rate nothing is logged (a half total would draw a false drop). Returns true when a point was kept. */
  function record(acct, fx = null) {
    const run = async () => {
      const part = k => { const t = acct?.totals?.[k]; const krw = t?.krw, usd = t?.usd; if (!fin(krw) || krw < 0) return null; if (fin(usd) && usd > 0) return fin(fx) && fx > 0 ? krw + usd * fx : null; return krw; };
      const v = part('value'), c = part('cost');
      if (!fin(v) || v <= 0) return false;
      await load();
      const d = kstDate(now());
      const row = { d, v, c: fin(c) && c >= 0 ? c : null };
      const last = rows[rows.length - 1];
      if (last && last.d > d) return false; // the clock went back: an older day is not added after a newer one
      const newDay = !last || last.d !== d;
      if (newDay) rows.push(row); else if (last.v !== v || last.c !== row.c) rows[rows.length - 1] = row; else return true;
      while (rows.length > maxDays) rows.shift();
      dirty = true;
      if (newDay || now() - lastWrite >= minWriteGapMs) await persist();
      return true;
    };
    chain = chain.then(run, run); // one at a time: two overlapping records never write the file together
    return chain;
  }

  /** The points, oldest first. Pending (throttled) values are included. */
  async function points() { await chain.catch(() => {}); return (await load()).map(r => ({ ...r })); }
  /** Write a pending value now (at shutdown). */
  async function flush() { await chain.catch(() => {}); if (dirty) await persist().catch(() => {}); }
  /** Forget the whole log (the page's "기록 지우기"). */
  function clear() {
    const run = async () => {
      rows = []; dirty = false; unreadable = false;
      if (!file) return;
      await rm(file, { force: true }); await rm(`${file}.tmp`, { force: true });
      const names = await readdir(dirname(file)).catch(() => []);
      for (const n of names) if (n.startsWith(`${basename(file)}.bad-`)) await rm(join(dirname(file), n), { force: true }); // the copies kept of unreadable files hold the same money figures
    };
    chain = chain.then(run, run); // in line with record(): a record that started earlier finishes first, one that starts later writes a fresh file
    return chain;
  }
  return { record, points, flush, clear };
}
