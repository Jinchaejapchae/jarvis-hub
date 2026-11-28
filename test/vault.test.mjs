import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { appendMemo, clean, findVault, looksSecret, nextSteps, parseDaily, recentDaily } from '../server/vault.mjs';

const DAILY = `# 2026-11-28

## Index
- 한국판 보드 ([[KR-Flow-Board]])
- 링크 [[A|보이는 글]] 와 **굵게** 와 \`코드\`
-
## 상세
- 이건 상세
### 하위
- 하위 항목

## 내일 이어서
- 월요일 점검 확인
-   
- 부업은 천천히
`;

async function makeVault() {
  const v = await mkdtemp(join(tmpdir(), 'vault-'));
  await mkdir(join(v, '04-Daily'));
  await writeFile(join(v, '00-Index.md'), '# Index\n');
  return v;
}

test('parseDaily reads Index and 내일 이어서 bullets only, and cleans markup', () => {
  const d = parseDaily(DAILY);
  assert.deepEqual(d.index, ['한국판 보드 (KR-Flow-Board)', '링크 보이는 글 와 굵게 와 코드']);
  assert.deepEqual(d.next, ['월요일 점검 확인', '부업은 천천히']);
});

test('clean handles wikilinks with and without a label', () => {
  assert.equal(clean('[[A|b]] [[C]]'), 'b C');
});

test('recentDaily sorts newest first, ignores the template and other files', async () => {
  const v = await makeVault();
  for (const n of ['2026-11-26.md', '2026-11-28.md', '2026-11-27.md', '_template.md', 'notes.md']) await writeFile(join(v, '04-Daily', n), DAILY);
  const days = await recentDaily(v, 2);
  assert.deepEqual(days.map(d => d.date), ['2026-11-28', '2026-11-27']);
});

test('recentDaily is empty when the folder is missing', async () => {
  assert.deepEqual(await recentDaily('/nonexistent-vault-xyz', 3), []);
});

test('nextSteps skips newer days that have no to-dos', () => {
  const days = [{ date: '2026-11-29', index: [], next: [] }, { date: '2026-11-28', index: [], next: ['a'] }];
  assert.deepEqual(nextSteps(days), { date: '2026-11-28', items: ['a'] });
  assert.equal(nextSteps([{ date: 'x', index: [], next: [] }]), null);
});

test('findVault prefers the saved folder, then the env folder, then the usual places', async () => {
  const v = await makeVault();
  const home = await mkdtemp(join(tmpdir(), 'home-'));
  assert.equal(await findVault(v, { JARVIS_VAULT: '/nope' }, home), v);
  assert.equal(await findVault('/nope', { JARVIS_VAULT: v }, home), v);
  assert.equal(await findVault(undefined, {}, home), null, 'nothing anywhere');
  await mkdir(join(home, 'Projects', 'claude-config', 'vault'), { recursive: true });
  await writeFile(join(home, 'Projects', 'claude-config', 'vault', '00-Index.md'), '# I\n');
  assert.equal(await findVault(undefined, {}, home), join(home, 'Projects', 'claude-config', 'vault'));
});

test('a folder without 00-Index.md is not a vault', async () => {
  const empty = await mkdtemp(join(tmpdir(), 'empty-'));
  const home = await mkdtemp(join(tmpdir(), 'home-'));
  assert.equal(await findVault(empty, {}, home), null);
});

test('appendMemo creates the Inbox file once and appends after that', async () => {
  const v = await makeVault();
  const t = new Date('2026-11-28T03:05:00Z'); // 12:05 in Seoul
  const f = await appendMemo(v, '첫 메모', t);
  await appendMemo(v, '둘째\n줄바꿈', t);
  assert.equal(f, '05-Inbox/메모-2026-11-28.md');
  const body = await readFile(join(v, f), 'utf8');
  assert.equal(body, '# 메모 2026-11-28\n\n- 12:05 첫 메모\n- 12:05 둘째\n  줄바꿈\n');
});

test('appendMemo uses the Seoul date even when UTC is still the day before', async () => {
  const v = await makeVault();
  const f = await appendMemo(v, 'x', new Date('2026-11-27T16:30:00Z')); // 01:30 on the 28th in Seoul
  assert.equal(f, '05-Inbox/메모-2026-11-28.md');
});

test('appendMemo rejects empty, too long, and secret-looking text', async () => {
  const v = await makeVault();
  await assert.rejects(appendMemo(v, '   '), /비어/);
  await assert.rejects(appendMemo(v, 'a'.repeat(2001)), /2000/);
  for (const bad of ['내 비밀번호는 abc', 'api_key=xyz', 'token 값', '계좌 123', '110-123-456789', '1234567890123']) {
    await assert.rejects(appendMemo(v, bad), /볼트에 쓰지 않습니다/, bad);
  }
  assert.equal(looksSecret('오늘 코스피 4900 돌파'), false);
});
