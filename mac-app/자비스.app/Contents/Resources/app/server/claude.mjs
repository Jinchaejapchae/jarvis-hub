// What the Claude Code sessions on this computer are doing, read from their own transcript files
// (~/.claude/projects/<project>/<session>.jsonl). Only numbers and names are used: the model, token counts, the state of
// the last turn, the project folder name, and the usage-limit notices Claude Code wrote. Message text is never kept or sent.
//
// What it can tell: which model a session uses, whether it is working or idle, how many tokens each model used in a window.
// What it cannot: how much of the subscription limit is LEFT. The limit is kept by Anthropic's servers; the transcript only
// records a notice when a request was rejected (with the time the limit resets).
import { open, readdir, readFile, stat } from 'node:fs/promises';
import { StringDecoder } from 'node:string_decoder';
import { homedir } from 'node:os';
import { basename, join } from 'node:path';

export const claudeDir = (env = process.env) => env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude');

const HOUR = 3_600_000;
const KEEP_DAYS = 8; // older transcripts are not read
const WORKING_MAX_AGE = 15 * 60_000; // a turn with no activity for longer than this is "stalled", not "working"
const isSynthetic = m => typeof m !== 'string' || !m || m.startsWith('<');
const count = v => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 0); // a transcript is outside input: only real numbers are added
const MIN_SCAN_GAP_MS = 2000;
const STAT_PARALLEL = 24; // transcript files are checked a few dozen at a time, not one after another
const CHUNK = 8 * 1024 * 1024; // a transcript is read in pieces of this size
const MAX_PARTIAL = 4 * 1024 * 1024; // a single "line" longer than this is not a transcript line; it is dropped

// Whitespace around the colon must not matter: a format change that only adds spaces would otherwise silently empty the page.
const WANTED = /"type"\s*:\s*"(?:assistant|user|cost-state)"|"quotaLimits"/;

export const hourKey = ts => Math.floor(ts / HOUR);

/** Fresh per-file state. `partial` holds a last line that was cut off in the middle (the file is still being written). */
export const newFileState = (project, sessionId) => ({ decoder: new StringDecoder('utf8'), project, sessionId, cwd: null, offset: 0, partial: '', hours: new Map(), last: null, model: null, cost: null, quota: null });

const add = (map, key, model, usage) => {
  let byModel = map.get(key);
  if (!byModel) map.set(key, (byModel = new Map()));
  const u = byModel.get(model) ?? { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, messages: 0 };
  u.input += count(usage.input_tokens);
  u.output += count(usage.output_tokens);
  u.cacheRead += count(usage.cache_read_input_tokens);
  u.cacheWrite += count(usage.cache_creation_input_tokens);
  u.messages += 1;
  byModel.set(model, u);
};

/** Reads complete JSONL lines into the state. Bad lines are skipped, never fatal. */
export function ingest(state, text) {
  const data = state.partial + text;
  const cut = data.lastIndexOf('\n');
  state.partial = cut < 0 ? data : data.slice(cut + 1);
  if (state.partial.length > MAX_PARTIAL) state.partial = '';
  if (cut < 0) return state;
  for (const line of data.slice(0, cut).split('\n')) {
    if (!line) continue;
    // cheap pre-filter: only these line kinds matter, so most of a big transcript is never parsed
    if (!WANTED.test(line)) continue;
    let o;
    try { o = JSON.parse(line); } catch { continue; }
    const ts = Date.parse(o.timestamp ?? '');
    if (o.quotaLimits && typeof o.quotaLimits === 'object') {
      const q = o.quotaLimits;
      state.quota = { status: q.status, type: q.rateLimitType, resetsAt: typeof q.resetsAt === 'number' ? q.resetsAt * 1000 : null, at: Number.isFinite(ts) ? ts : null };
    }
    if (o.type === 'cost-state') {
      state.cost = { usd: typeof o.totalCostUSD === 'number' ? o.totalCostUSD : null, models: Object.keys(o.modelUsage ?? {}) };
      continue;
    }
    if ((o.type !== 'assistant' && o.type !== 'user') || !Number.isFinite(ts)) continue;
    if (o.sessionId) state.sessionId = o.sessionId;
    if (typeof o.cwd === 'string' && o.cwd) state.cwd = basename(o.cwd); // the folder's own name; the folder-name guess below is only a fallback
    if (o.type === 'assistant') {
      const m = o.message ?? {};
      if (!isSynthetic(m.model)) {
        state.model = m.model;
        if (m.usage) add(state.hours, hourKey(ts), m.model, m.usage);
      }
      state.last = { at: ts, type: 'assistant', stop: m.stop_reason ?? null };
    } else {
      state.last = { at: ts, type: 'user', stop: null };
    }
  }
  return state;
}

/** working: a turn is under way (last event is a tool call or a user/tool message) and was active recently;
 *  idle: the last turn ended; stalled: a turn looks unfinished but nothing happened for a long time. */
export function sessionState(last, now) {
  if (!last) return 'old';
  const age = now - last.at;
  const open = last.type === 'user' || last.stop === 'tool_use' || last.stop == null;
  if (!open) return age > 6 * HOUR ? 'old' : 'idle';
  return age <= WORKING_MAX_AGE ? 'working' : age > 6 * HOUR ? 'old' : 'stalled';
}

const emptyUsage = () => ({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0, messages: 0 });

/** Tokens per model in [from, to) over all files. */
export function windowUsage(states, from, to) {
  const out = new Map();
  for (const st of states) {
    for (const [hk, byModel] of st.hours) {
      const h0 = hk * HOUR;
      if (h0 + HOUR <= from || h0 >= to) continue;
      for (const [model, u] of byModel) {
        const t = out.get(model) ?? emptyUsage();
        for (const k of Object.keys(t)) t[k] += u[k];
        out.set(model, t);
      }
    }
  }
  return [...out].map(([model, u]) => ({ model, ...u })).sort((a, b) => b.input + b.output - (a.input + a.output));
}

const seoulDayStart = now => {
  const kst = new Date(now + 9 * HOUR);
  return Date.UTC(kst.getUTCFullYear(), kst.getUTCMonth(), kst.getUTCDate()) - 9 * HOUR;
};

/** The summary the page shows. Pure: it only reads the states. */
export function summarize(states, now = Date.now()) {
  const sessions = states
    .filter(s => s.last)
    .map(s => ({ project: s.cwd || s.project, id: String(s.sessionId ?? '').slice(0, 8), model: s.model, state: sessionState(s.last, now), lastAt: s.last.at, ageSec: Math.max(0, Math.round((now - s.last.at) / 1000)), costUsd: s.cost?.usd ?? null }))
    .filter(s => s.state !== 'old')
    .sort((a, b) => b.lastAt - a.lastAt)
    .slice(0, 8);
  let q = null;
  for (const s of states) if (s.quota && (!q || (s.quota.at ?? 0) > (q.at ?? 0))) q = s.quota;
  const blocked = !!q && q.status === 'rejected' && q.resetsAt != null && q.resetsAt > now;
  return {
    now,
    sessions,
    working: sessions.filter(s => s.state === 'working').length,
    windows: { h5: windowUsage(states, now - 5 * HOUR, now + HOUR), today: windowUsage(states, seoulDayStart(now), now + HOUR), d7: windowUsage(states, now - 7 * 24 * HOUR, now + HOUR) },
    limit: { blocked, resetsAt: blocked ? q.resetsAt : null, type: q?.type ?? null, lastRejectedAt: q?.status === 'rejected' ? q.at : null },
  };
}

// ---- the subscription limit (the only place it exists): the status line's input, saved by statusline.mjs ----
// Claude Code gives a status line command JSON with rate_limits.five_hour / seven_day {used_percentage, resets_at}. The
// hub's statusline.mjs writes the few fields it needs to <supportDir>/claude-status/<session>.json; this reads them back.
const STATUS_MAX_AGE = 3 * 24 * HOUR;
const pct = v => (typeof v === 'number' && Number.isFinite(v) ? Math.max(0, Math.min(100, v)) : null);
const resets = v => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v * 1000 : null);

/** A saved status file -> { at, model, quota: {fiveHour, sevenDay} } or null. Windows whose reset time has passed are dropped. */
export function parseStatusFile(text, now) {
  let o;
  try { o = JSON.parse(text); } catch { return null; }
  if (!o || typeof o !== 'object') return null;
  const at = typeof o.written_at === 'number' ? o.written_at : null;
  if (at == null || now - at > STATUS_MAX_AGE) return null;
  const win = w => {
    const percent = pct(w?.used_percentage);
    const resetsAt = resets(w?.resets_at);
    return percent != null && resetsAt != null && resetsAt > now ? { percent, resetsAt } : null;
  };
  const rl = o.rate_limits ?? {};
  return { at, model: typeof o.model?.display_name === 'string' ? o.model.display_name : (typeof o.model?.id === 'string' ? o.model.id : null), quota: { fiveHour: win(rl.five_hour), sevenDay: win(rl.seven_day) } };
}

/** The freshest known limits over all sessions (the limit belongs to the account, so any session's newest numbers will do). */
export async function readQuota(statusDir, now = Date.now(), { list = readdir, read = p => readFile(p, 'utf8') } = {}) {
  let names;
  try { names = await list(statusDir); } catch { return null; }
  let best = null;
  for (const n of names) {
    if (!n.endsWith('.json')) continue;
    let text;
    try { text = await read(join(statusDir, n)); } catch { continue; }
    if (typeof text !== 'string' || text.length > 20_000) continue; // a status file is a few hundred bytes
    const f = parseStatusFile(text, now);
    if (f && (f.quota.fiveHour || f.quota.sevenDay) && (!best || f.at > best.at)) best = f;
  }
  return best ? { seenAt: best.at, fiveHour: best.quota.fiveHour, sevenDay: best.quota.sevenDay } : null;
}

/** Keeps the parsed state of every recent transcript and reads only what was appended since the last look. */
export class UsageIndex {
  constructor({ dir, readSlice = defaultReadSlice, list = defaultList, now = () => Date.now() } = {}) {
    Object.assign(this, { dir, readSlice, list, now });
    this.files = new Map(); // path -> state
  }

  async refresh() {
    const t = this.now();
    const found = await this.list(this.dir, t - KEEP_DAYS * 24 * HOUR);
    const keep = new Set();
    for (const f of found) {
      keep.add(f.path);
      let st = this.files.get(f.path);
      if (!st) this.files.set(f.path, (st = newFileState(f.project, f.sessionId)));
      if (f.size < st.offset) Object.assign(st, newFileState(f.project, f.sessionId)); // the file was replaced: start over
      try {
        while (f.size > st.offset) {
          const to = Math.min(f.size, st.offset + CHUNK);
          const got = await this.readSlice(f.path, st.offset, to);
          const bytes = typeof got === 'string' ? to - st.offset : got.length; // a short read moves the offset only as far as it read
          if (bytes <= 0) break;
          st.offset += bytes;
          ingest(st, typeof got === 'string' ? got : st.decoder.write(got)); // the decoder holds back a character cut at the end of a piece
        }
      } catch { /* this file vanished or cannot be read now; the others still count, and it is tried again next time */ }
    }
    for (const p of [...this.files.keys()]) if (!keep.has(p)) this.files.delete(p);
  }

  /**
   * One scan at a time: a second caller waits for the one in progress instead of reading the same files again.
   * A scan that finished less than two seconds ago is reused (the page, the status line and the MCP tool all ask, often together).
   */
  async summary() {
    const t = this.now();
    if (!this.inflight && !(this.scannedAt != null && t - this.scannedAt >= 0 && t - this.scannedAt < MIN_SCAN_GAP_MS)) {
      this.inflight = this.refresh().then(() => { this.scannedAt = this.now(); }).finally(() => { this.inflight = null; });
    }
    if (this.inflight) await this.inflight;
    return summarize([...this.files.values()], this.now());
  }
}

async function defaultReadSlice(path, from, to) {
  const fh = await open(path, 'r');
  try {
    const buf = Buffer.alloc(to - from);
    const { bytesRead } = await fh.read(buf, 0, buf.length, from);
    return buf.subarray(0, bytesRead);
  } finally {
    await fh.close();
  }
}

/** {path, size, project, sessionId} of the transcripts changed since `sinceMs`. The project name is the folder name of the cwd. */
async function defaultList(dir, sinceMs) {
  const root = join(dir, 'projects');
  let projects;
  try { projects = await readdir(root); } catch { return []; }
  const todo = [];
  for (const p of projects) {
    let names;
    try { names = await readdir(join(root, p)); } catch { continue; }
    for (const n of names) if (n.endsWith('.jsonl')) todo.push({ p, n, path: join(root, p, n) });
  }
  const out = new Array(todo.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(STAT_PARALLEL, todo.length) }, async () => {
    while (next < todo.length) {
      const i = next++;
      const { p, n, path } = todo[i];
      try {
        const s = await stat(path);
        if (s.isFile() && s.mtimeMs >= sinceMs) out[i] = { path, size: s.size, project: projectName(p), sessionId: basename(n, '.jsonl') };
      } catch { /* vanished */ }
    }
  }));
  return out.filter(Boolean); // the same order as before
}

/** "-Users-me-Projects-jarvis-hub" -> "jarvis-hub" (only the last part, never the whole path). */
export const projectName = folder => {
  let parts = folder.split('-').filter(Boolean);
  if (parts[0] === 'Users' || parts[0] === 'home') parts = parts.slice(2); // the first part after these is the account name: never show it
  return parts.length ? parts.slice(-2).join('-') : '~';
};
