import { test } from 'node:test';
import assert from 'node:assert/strict';
import { UsageIndex, hourKey, ingest, newFileState, projectName, sessionState, summarize, windowUsage } from '../server/claude.mjs';

const H = 3_600_000;
const NOW = Date.UTC(2026, 10, 29, 3, 0, 0); // 2026-11-29 12:00 in Seoul
const iso = ms => new Date(ms).toISOString();
const SECRET = '비밀 질문 내용 hunter2';

const asst = (ms, model, usage = {}, stop = 'end_turn', extra = {}) => JSON.stringify({ type: 'assistant', timestamp: iso(ms), sessionId: 'sess-aaaaaaaa', cwd: '/Users/me/Projects/kr-flow-board', message: { model, stop_reason: stop, content: [{ type: 'text', text: SECRET }], usage: { input_tokens: 10, output_tokens: 20, cache_read_input_tokens: 1000, cache_creation_input_tokens: 5, ...usage } }, ...extra });
const user = ms => JSON.stringify({ type: 'user', timestamp: iso(ms), sessionId: 'sess-aaaaaaaa', cwd: '/Users/me/Projects/kr-flow-board', message: { role: 'user', content: SECRET } });
const lines = (...l) => l.join('\n') + '\n';
const state = (...l) => ingest(newFileState('folder-guess', 'x'), lines(...l));

test('tokens are added per model into hour buckets, and the synthetic model is ignored', () => {
  const st = state(asst(NOW - 10 * 60_000, 'claude-opus-5-5'), asst(NOW - 5 * 60_000, 'claude-opus-5-5', { output_tokens: 80 }), asst(NOW - 4 * 60_000, 'claude-sonnet-5-5'), asst(NOW - 3 * 60_000, '<synthetic>'));
  const w = windowUsage([st], NOW - 5 * H, NOW + H);
  assert.deepEqual(w.map(x => x.model), ['claude-opus-5-5', 'claude-sonnet-5-5']);
  assert.equal(w[0].output, 100);
  assert.equal(w[0].messages, 2);
  assert.equal(w[0].cacheRead, 2000);
});

test('windows cut at their edges (5 hours, today in Seoul, 7 days)', () => {
  const st = state(asst(NOW - 6 * H, 'claude-opus-5-5'), asst(NOW - 2 * H, 'claude-opus-5-5'), asst(NOW - 3 * 24 * H, 'claude-sonnet-5-5'));
  const s = summarize([st], NOW);
  assert.equal(s.windows.h5.reduce((n, x) => n + x.messages, 0), 1, 'only the message 2 hours ago is inside 5 hours');
  assert.equal(s.windows.d7.reduce((n, x) => n + x.messages, 0), 3);
  // 2026-11-29 12:00 Seoul: "today" starts at 00:00 Seoul = 15:00 UTC the day before; 6 hours ago (06:00 Seoul) is still today
  assert.equal(s.windows.today.reduce((n, x) => n + x.messages, 0), 2);
});

test('session state: working, idle, stalled, old', () => {
  const t = NOW;
  assert.equal(sessionState({ at: t - 30_000, type: 'assistant', stop: 'tool_use' }, t), 'working');
  assert.equal(sessionState({ at: t - 30_000, type: 'user', stop: null }, t), 'working');
  assert.equal(sessionState({ at: t - 30_000, type: 'assistant', stop: 'end_turn' }, t), 'idle');
  assert.equal(sessionState({ at: t - 30 * 60_000, type: 'assistant', stop: 'tool_use' }, t), 'stalled');
  assert.equal(sessionState({ at: t - 7 * H, type: 'assistant', stop: 'end_turn' }, t), 'old');
  assert.equal(sessionState({ at: t - 7 * H, type: 'assistant', stop: 'tool_use' }, t), 'old');
  assert.equal(sessionState(null, t), 'old');
});

test('the summary names the model, the project folder (from cwd) and the state', () => {
  const st = state(user(NOW - 60_000), asst(NOW - 20_000, 'claude-sonnet-5-5', {}, 'tool_use'));
  const s = summarize([st], NOW);
  assert.deepEqual([s.sessions[0].model, s.sessions[0].project, s.sessions[0].state, s.working], ['claude-sonnet-5-5', 'kr-flow-board', 'working', 1]);
  const fallback = ingest(newFileState('Projects-jarvis-hub', 'x'), lines(JSON.stringify({ type: 'assistant', timestamp: iso(NOW), message: { model: 'm', stop_reason: 'end_turn', usage: {} } })));
  assert.equal(summarize([fallback], NOW).sessions[0].project, 'Projects-jarvis-hub');
});

test('NO message text ever reaches the summary', () => {
  const st = state(user(NOW - 60_000), asst(NOW - 20_000, 'claude-opus-5-5'));
  const json = JSON.stringify(summarize([st], NOW)) + JSON.stringify([...st.hours]) + JSON.stringify({ ...st, hours: undefined });
  assert.ok(!json.includes('hunter2') && !json.includes('비밀'), 'the conversation text leaked');
});

test('a limit notice blocks only until its reset time', () => {
  const q = (status, resetsAtSec, at) => JSON.stringify({ type: 'assistant', timestamp: iso(at), message: { model: 'claude-opus-5-5', stop_reason: 'end_turn', usage: {} }, quotaLimits: { status, rateLimitType: 'five_hour', resetsAt: resetsAtSec } });
  const future = Math.floor((NOW + 2 * H) / 1000);
  const blocked = summarize([state(q('rejected', future, NOW - 60_000))], NOW).limit;
  assert.equal(blocked.blocked, true);
  assert.equal(blocked.resetsAt, future * 1000);
  const past = summarize([state(q('rejected', Math.floor((NOW - H) / 1000), NOW - 2 * H))], NOW).limit;
  assert.equal(past.blocked, false);
  assert.equal(past.lastRejectedAt, NOW - 2 * H);
  assert.equal(summarize([state(asst(NOW, 'claude-opus-5-5'))], NOW).limit.blocked, false);
  // the newest notice across files wins
  const older = state(q('rejected', future, NOW - 3 * H));
  const newer = state(q('allowed', future, NOW - H));
  assert.equal(summarize([older, newer], NOW).limit.blocked, false);
});

test('cost-state gives the session total; bad lines are skipped', () => {
  const st = state('not json {', JSON.stringify({ type: 'cost-state', totalCostUSD: 12.5, modelUsage: { 'claude-opus-5-5': {} } }), asst(NOW, 'claude-opus-5-5'));
  assert.equal(summarize([st], NOW).sessions[0].costUsd, 12.5);
});

test('a line cut in the middle is completed by the next read, not lost or parsed twice', () => {
  const a = asst(NOW - 5 * 60_000, 'claude-opus-5-5');
  const half = Math.floor(a.length / 2);
  const st = newFileState('p', 'x');
  ingest(st, a.slice(0, half));
  assert.equal(st.hours.size, 0);
  ingest(st, a.slice(half) + '\n');
  assert.equal(windowUsage([st], NOW - H, NOW + H)[0].messages, 1);
  ingest(st, '');
  assert.equal(windowUsage([st], NOW - H, NOW + H)[0].messages, 1);
});

test('UsageIndex reads only what was appended, and starts over when a file is replaced', async () => {
  const files = new Map([['/p/a.jsonl', lines(asst(NOW - 10 * 60_000, 'claude-opus-5-5'))]]);
  const reads = [];
  let clock = NOW; // each question comes 3 s after the last, so none is answered from the previous scan
  const idx = new UsageIndex({
    dir: '/x', now: () => clock,
    list: async () => [...files].map(([path, text]) => ({ path, size: Buffer.byteLength(text), project: 'p', sessionId: 'a' })),
    readSlice: async (path, from, to) => { reads.push([from, to]); return Buffer.from(files.get(path)).subarray(from, to).toString('utf8'); },
  });
  let s = await idx.summary();
  clock += 3000;
  assert.equal(s.windows.d7[0].messages, 1);
  await idx.summary();
  clock += 3000;
  assert.equal(reads.length, 1, 'nothing new: no read');
  const before = files.get('/p/a.jsonl');
  files.set('/p/a.jsonl', before + lines(asst(NOW - 60_000, 'claude-opus-5-5')));
  s = await idx.summary();
  clock += 3000;
  assert.equal(s.windows.d7[0].messages, 2);
  assert.equal(reads[1][0], Buffer.byteLength(before), 'only the new bytes');
  files.set('/p/a.jsonl', lines(asst(NOW - 60_000, 'claude-sonnet-5-5')));
  s = await idx.summary();
  clock += 3000;
  assert.deepEqual(s.windows.d7.map(x => x.model), ['claude-sonnet-5-5'], 'replaced file: old numbers dropped');
  files.delete('/p/a.jsonl');
  assert.equal((await idx.summary()).sessions.length, 0, 'a deleted transcript disappears');
});


test('UsageIndex: a scan that finished 2 s ago is reused, a later one is not; callers at the same moment share one scan', async () => {
  let clock = NOW, lists = 0;
  const idx = new UsageIndex({ dir: '/x', now: () => clock, list: async () => { lists++; await new Promise(r => setTimeout(r, 5)); return []; }, readSlice: async () => '' });
  await Promise.all([idx.summary(), idx.summary(), idx.summary()]);
  assert.equal(lists, 1, 'three at once: one scan');
  clock += 1500; await idx.summary();
  assert.equal(lists, 1, 'under two seconds: reused');
  clock += 1000; await idx.summary();
  assert.equal(lists, 2, 'after two seconds: scanned again');
  clock -= 10 * 60_000; await idx.summary();
  assert.equal(lists, 3, 'a clock that went back does not freeze the page');
});

test('the real transcript listing checks files in parallel and still returns the same set, skipping old and non-transcript files', async () => {
  const { mkdtemp, mkdir, writeFile, utimes, rm } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const dir = await mkdtemp(join(tmpdir(), 'usage-'));
  try {
    const old = new Date(Date.now() - 30 * 86400_000);
    let expected = 0;
    for (let p = 0; p < 4; p++) {
      const d = join(dir, 'projects', `-Users-x-Projects-p${p}`);
      await mkdir(d, { recursive: true });
      for (let f = 0; f < 40; f++) {
        const path = join(d, `s${f}.jsonl`);
        await writeFile(path, '{}\n');
        if (f % 5 === 0) await utimes(path, old, old); else expected++;
      }
      await writeFile(join(d, 'notes.txt'), 'x');
    }
    await mkdir(join(dir, 'projects', 'empty'), { recursive: true });
    const idx = new UsageIndex({ dir });
    const found = await idx.list(dir, Date.now() - 8 * 86400_000);
    assert.equal(found.length, expected);
    assert.ok(found.every(f => f.path.endsWith('.jsonl') && f.size === 3));
    assert.ok(found.every(Boolean));
  } finally { await rm(dir, { recursive: true, force: true }); }
});
test('projectName never returns more than the last two parts of the folder name', () => {
  assert.equal(projectName('-Users-me-Projects-jarvis-hub'), 'jarvis-hub');
  assert.equal(projectName(''), '~');
});

test('hourKey buckets by UTC hour', () => {
  assert.equal(hourKey(NOW), hourKey(NOW + 59 * 60_000));
  assert.notEqual(hourKey(NOW), hourKey(NOW + H));
});

// ---- the subscription limit, from the status line ----
import { parseStatusFile, readQuota } from '../server/claude.mjs';
const nowSec = Math.floor(NOW / 1000);
const status = (over = {}) => JSON.stringify({ written_at: NOW - 30_000, model: { id: 'claude-opus-5-5', display_name: 'Opus 5.5' }, rate_limits: { five_hour: { used_percentage: 41.5, resets_at: nowSec + 2 * 3600 }, seven_day: { used_percentage: 12, resets_at: nowSec + 3 * 86400 } }, ...over });

test('a status file gives the percent used and the reset time of each window', () => {
  const f = parseStatusFile(status(), NOW);
  assert.equal(f.quota.fiveHour.percent, 41.5);
  assert.equal(f.quota.fiveHour.resetsAt, (nowSec + 7200) * 1000);
  assert.equal(f.quota.sevenDay.percent, 12);
  assert.equal(f.model, 'Opus 5.5');
});

test('a window whose reset time has passed is dropped (it is a new window now)', () => {
  const f = parseStatusFile(status({ rate_limits: { five_hour: { used_percentage: 99, resets_at: nowSec - 60 }, seven_day: { used_percentage: 12, resets_at: nowSec + 86400 } } }), NOW);
  assert.equal(f.quota.fiveHour, null);
  assert.equal(f.quota.sevenDay.percent, 12);
});

test('nonsense in a status file is refused, never trusted', () => {
  assert.equal(parseStatusFile('{broken', NOW), null);
  assert.equal(parseStatusFile('[]', NOW), null);
  assert.equal(parseStatusFile(status({ written_at: NOW - 4 * 24 * 3600_000 }), NOW), null, 'too old');
  const weird = parseStatusFile(status({ rate_limits: { five_hour: { used_percentage: 'lots', resets_at: 'soon' }, seven_day: { used_percentage: 250, resets_at: nowSec + 100 } } }), NOW);
  assert.equal(weird.quota.fiveHour, null);
  assert.equal(weird.quota.sevenDay.percent, 100, 'clamped to 0..100');
});

test('readQuota takes the newest file that has limits, and is empty when there is none', async () => {
  const files = { 'a.json': status({ written_at: NOW - 600_000, rate_limits: { five_hour: { used_percentage: 10, resets_at: nowSec + 3600 } } }), 'b.json': status({ written_at: NOW - 10_000 }), 'c.json': status({ written_at: NOW - 1000, rate_limits: {} }), 'notes.txt': 'x' };
  const q = await readQuota('/s', NOW, { list: async () => Object.keys(files), read: async p => files[p.split('/').pop()] });
  assert.equal(q.fiveHour.percent, 41.5, 'b.json is the newest with limits; c.json has none');
  assert.equal(await readQuota('/s', NOW, { list: async () => { throw new Error('no folder'); } }), null);
  assert.equal(await readQuota('/s', NOW, { list: async () => ['c.json'], read: async () => files['c.json'] }), null);
});

test('JSON with spaces after the colons (another writer, another version) is read just the same', () => {
  const spaced = o => JSON.stringify(o, null, 0).replace(/":/g, '": ').replace(/,"/g, ', "');
  const st = ingest(newFileState('p', 'x'), lines(
    spaced({ type: 'user', timestamp: iso(NOW - 40_000), sessionId: 's', cwd: '/a/b/demo', message: { role: 'user', content: SECRET } }),
    spaced({ type: 'assistant', timestamp: iso(NOW - 30_000), sessionId: 's', cwd: '/a/b/demo', message: { model: 'claude-opus-5-5', stop_reason: 'tool_use', usage: { input_tokens: 5, output_tokens: 7 } } }),
    spaced({ type: 'cost-state', totalCostUSD: 2 }),
  ));
  const s = summarize([st], NOW);
  assert.deepEqual([s.sessions[0].project, s.sessions[0].model, s.sessions[0].state, s.sessions[0].costUsd], ['demo', 'claude-opus-5-5', 'working', 2]);
  assert.equal(s.windows.h5[0].output, 7);
});

test('odd values in a transcript line never break the page or the totals', async () => {
  const st = ingest(newFileState('p', 'x'), lines(
    JSON.stringify({ type: 'assistant', timestamp: iso(NOW - 5000), sessionId: 's', message: { model: 5, stop_reason: 'end_turn' } }),
    JSON.stringify({ type: 'assistant', timestamp: iso(NOW - 4000), sessionId: 's', message: { model: 'claude-opus-5-5', stop_reason: 'end_turn', usage: { input_tokens: '5', output_tokens: {}, cache_read_input_tokens: -3 } } }),
    JSON.stringify({ type: 'assistant', timestamp: iso(NOW - 3000), sessionId: 's', message: { model: 'claude-opus-5-5', stop_reason: 'end_turn', usage: { input_tokens: 4, output_tokens: 2 } } }),
  ));
  const u = summarize([st], NOW).windows.h5[0];
  assert.deepEqual([u.input, u.output, u.cacheRead], [4, 2, 0]);
});

test('a file that cannot be read does not hide the others; a character cut between two reads stays whole', async () => {
  const good = Buffer.from(JSON.stringify({ type: 'user', timestamp: iso(NOW - 1000), sessionId: 'g', cwd: '/a/한글' }) + '\n');
  const cut = good.indexOf(Buffer.from('한')) + 1; // inside the 3-byte letter
  const idx = new UsageIndex({
    dir: 'x', now: () => NOW,
    list: async () => [{ path: 'bad', size: 10, project: 'bad', sessionId: 'b' }, { path: 'good', size: good.length, project: 'good', sessionId: 'g' }],
    readSlice: async (path, from, to) => { if (path === 'bad') throw new Error('ENOENT'); return good.subarray(from, Math.min(to, from === 0 ? cut : to)); },
  });
  await idx.refresh(); // reads up to the cut
  await idx.refresh(); // the rest
  const s = await idx.summary();
  assert.equal(s.sessions[0].project, '한글');
});

test('the folder-name fallback never shows the account name', () => {
  assert.equal(projectName('-Users-alice-Projects-jarvis-hub'), 'jarvis-hub');
  assert.equal(projectName('-Users-alice'), '~');
  assert.equal(projectName('-home-bob-x'), 'x');
});
