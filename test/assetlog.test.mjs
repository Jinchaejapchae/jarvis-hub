import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, stat, writeFile, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createAssetLog, kstDate } from '../server/assetlog.mjs';

const acct = (v, c = 5_000_000) => ({ totals: { value: { krw: v, usd: null }, cost: { krw: c, usd: null } } });
const T0 = Date.parse('2026-03-25T10:00:00+09:00');
async function setup(extra = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'assetlog-'));
  const file = join(dir, 'asset-log.json');
  let t = T0;
  const log = createAssetLog({ file, now: () => t, ...extra });
  return { dir, file, log, tick: ms => { t += ms; } };
}

test('kstDate is the Korean calendar day (a late UTC evening is already the next Korean day)', () => {
  assert.equal(kstDate(Date.parse('2026-03-25T16:30:00Z')), '2026-03-26');
  assert.equal(kstDate(Date.parse('2026-03-25T14:59:00Z')), '2026-03-25');
});

test('one point per day, the last value of the day wins; a new day adds a point; the file is private (0600) and holds only dates and totals', async () => {
  const { log, file, tick } = await setup();
  assert.equal(await log.record(acct(7_000_000)), true);
  tick(10 * 60_000); await log.record(acct(7_200_000));
  let pts = await log.points();
  assert.deepEqual(pts, [{ d: '2026-03-25', v: 7_200_000, c: 5_000_000 }]);
  tick(24 * 3600_000); await log.record(acct(7_300_000));
  pts = await log.points();
  assert.deepEqual(pts.map(p => p.d), ['2026-03-25', '2026-03-26']);
  assert.equal((await stat(file)).mode & 0o777, 0o600);
  const text = await readFile(file, 'utf8');
  assert.ok(!/symbol|name|quantity|account/i.test(text));
  assert.deepEqual(JSON.parse(text), pts);
});

test('writes are throttled within a day, a pending value is written by flush, and a new process reads the file back', async () => {
  const { log, file, dir, tick } = await setup();
  await log.record(acct(7_000_000));            // new day: written
  tick(60_000); await log.record(acct(7_100_000)); // 1 minute later: kept in memory only
  assert.equal(JSON.parse(await readFile(file, 'utf8'))[0].v, 7_000_000);
  assert.equal((await log.points())[0].v, 7_100_000);
  await log.flush();
  assert.equal(JSON.parse(await readFile(file, 'utf8'))[0].v, 7_100_000);
  const again = createAssetLog({ file, now: () => T0 });
  assert.equal((await again.points())[0].v, 7_100_000);
  assert.ok(!(await readdir(dir)).some(n => n.endsWith('.tmp')));
});

test('empty, zero, negative, NaN, string totals are never logged', async () => {
  const { log } = await setup();
  for (const bad of [null, {}, acct(0), acct(-5), acct(NaN), acct('7000000'), { totals: { value: { krw: Infinity } } }]) assert.equal(await log.record(bad), false);
  assert.deepEqual(await log.points(), []);
});

test('overseas holdings are added at the dollar-won rate; without a rate nothing is logged (no half total), and a dollar-only account counts', async () => {
  const { log } = await setup();
  const mixed = { totals: { value: { krw: 1_000_000, usd: 100 }, cost: { krw: 900_000, usd: 90 } } };
  assert.equal(await log.record(mixed), false);
  assert.equal(await log.record(mixed, 0), false);
  assert.equal(await log.record(mixed, 1400), true);
  assert.deepEqual(await log.points(), [{ d: '2026-03-25', v: 1_140_000, c: 1_026_000 }]);
  const usdOnly = createAssetLog({ now: () => T0 });
  assert.equal(await usdOnly.record({ totals: { value: { krw: 0, usd: 50 }, cost: { krw: 0, usd: 40 } } }, 1400), true);
  assert.equal((await usdOnly.points())[0].v, 70_000);
});

test('a clock that went back does not add an older day after a newer one', async () => {
  const { log, tick } = await setup();
  await log.record(acct(7_000_000)); tick(2 * 24 * 3600_000); await log.record(acct(7_100_000));
  tick(-3 * 24 * 3600_000);
  assert.equal(await log.record(acct(7_200_000)), false);
  assert.deepEqual((await log.points()).map(p => p.d), ['2026-03-25', '2026-03-27']);
});

test('a file that cannot be read, or has another shape, is never written over; clear() forgets everything', async () => {
  const { dir, file } = await setup();
  await writeFile(file, JSON.stringify({ rows: [{ d: '2026-01-01', v: 5 }] }));
  const l1 = createAssetLog({ file, now: () => T0 });
  await l1.record(acct(7_000_000));
  assert.ok((await readdir(dir)).some(n => n.startsWith('asset-log.json.bad-')));
  const { mkdir } = await import('node:fs/promises');
  const dirFile = join(dir, 'folder-in-the-way'); await mkdir(dirFile);
  const l2 = createAssetLog({ file: dirFile, now: () => T0 });
  await l2.record(acct(7_000_000)); await l2.flush();
  assert.ok((await stat(dirFile)).isDirectory()); // not replaced by a file
  await l1.clear();
  assert.deepEqual(await l1.points(), []);
  assert.ok(!(await readdir(dir)).includes('asset-log.json'));
});

test('an unreadable file is kept as .bad and the log starts empty; junk rows are dropped on load; the log is capped', async () => {
  const { dir, file } = await setup();
  await writeFile(file, '{not json');
  const log = createAssetLog({ file, now: () => T0 });
  assert.deepEqual(await log.points(), []);
  assert.ok((await readdir(dir)).some(n => n.startsWith('asset-log.json.bad-')));
  await writeFile(file, JSON.stringify([{ d: '2026-01-02', v: 5 }, { d: 'x', v: 5 }, { d: '2026-01-03', v: -1 }, { d: '2026-01-01', v: 4, c: 'a' }, null, { d: '2026-01-02', v: 6, c: 3 }]));
  const l2 = createAssetLog({ file, now: () => T0, maxDays: 1 });
  assert.deepEqual(await l2.points(), [{ d: '2026-01-02', v: 6, c: 3 }]);
});

test('overlapping records do not interleave their writes', async () => {
  const { log, file } = await setup({ minWriteGapMs: 0 });
  await Promise.all([1, 2, 3, 4, 5].map(i => log.record(acct(7_000_000 + i))));
  assert.equal(JSON.parse(await readFile(file, 'utf8')).length, 1);
  assert.equal((await log.points())[0].v, 7_000_005);
});

test('without a file the log still works in memory', async () => {
  const log = createAssetLog({ now: () => T0 });
  await log.record(acct(7_000_000));
  assert.equal((await log.points()).length, 1);
});

test('clear() also removes the kept unreadable copies, and a clear queued between two records leaves memory and disk in step', async () => {
  const { dir, file } = await setup({ minWriteGapMs: 0 });
  await writeFile(file, '{"not":"an array"}');
  const log = createAssetLog({ file, now: () => T0, minWriteGapMs: 0 });
  await log.record(acct(7_000_000));
  assert.ok((await readdir(dir)).some(n => n.startsWith('asset-log.json.bad-')));
  const a = log.record(acct(7_100_000)); const c = log.clear(); const b = log.record(acct(7_200_000));
  await Promise.all([a, c, b]);
  assert.deepEqual((await readdir(dir)).sort(), ['asset-log.json']); // the .bad copy is gone; the record after clear() wrote a fresh file
  assert.deepEqual(JSON.parse(await readFile(file, 'utf8')), await log.points());
  assert.equal((await log.points())[0].v, 7_200_000);
});
