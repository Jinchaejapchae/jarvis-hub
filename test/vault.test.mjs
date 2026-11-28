import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, readdir, symlink } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { appendMemo, clean, findVault, gitState, looksSecret, nextSteps, parseDaily, recentDaily } from '../server/vault.mjs';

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

test('appendMemo rejects empty, too long, non-text and secret-looking text', async () => {
  const v = await makeVault();
  await assert.rejects(appendMemo(v, '   '), /비어/);
  await assert.rejects(appendMemo(v, 'a'.repeat(2001)), /2000/);
  await assert.rejects(appendMemo(v, null), /글자/);
  await assert.rejects(appendMemo(v, ['a', 'b']), /글자/);
  await assert.rejects(appendMemo(v, { x: 1 }), /글자/);
});

test('the secret filter blocks real secrets, including disguised ones', () => {
  const bad = [
    '내 비밀번호는 abc123', 'password: hunter2', 'passw0rd = qwerty1', '비번: 1q2w3e', '암호는 abcd',
    'pаssword: x1y2', // Cyrillic а
    'pass​word: x1y2', // zero-width character
    'api_key=abcdef123456', 'token: ghp_abcdefghijklmnopqrstuvwx',
    'sk-ant-api03-abcdefghijklmnop', 'ghp_abcdefghijklmnopqrstuvwxyz0123', 'AKIAIOSFODNN7EXAMPLE',
    '110-123-456789', '110 123 456789', '１１０-１２３-４５６７８９', // full-width digits
    '계좌번호 110123456789', '1234567890123', '1234 5678 9012 3456',
    '+82 10-1234-5678', '010-1234-5678', 'me@example.com',
    '120주 보유, 평단 71200', '삼성전자 50주 매수', '보유 수량 300',
  ];
  for (const t of bad) assert.equal(looksSecret(t), true, `should block: ${t}`);
});

test('the secret filter lets ordinary notes through', () => {
  const ok = [
    '오늘 코스피 4900 돌파', '계좌 개설 알아보기', '토큰 이코노미 공부', 'secretary 만나기', 'token bucket 알고리즘',
    '비밀번호 바꾸기 할 일', '1234567890원 받음', '2026-11-28 회의', '삼성전자 005930 확인', '가격 71,200원',
    '월요일 16:40 점검', '전화 걸기', 'API 문서 읽기',
  ];
  for (const t of ok) assert.equal(looksSecret(t), false, `should allow: ${t}`);
});

test('appendMemo refuses to write through a symlinked Inbox or memo file', async () => {
  const v = await makeVault();
  const outside = await mkdtemp(join(tmpdir(), 'outside-'));
  await symlink(outside, join(v, '05-Inbox'));
  await assert.rejects(appendMemo(v, '탈출'), /볼트 밖/);
  assert.deepEqual(await readdir(outside), []);
  const v2 = await makeVault();
  await mkdir(join(v2, '05-Inbox'));
  const target = join(outside, 'target.md');
  await writeFile(target, 'x');
  await symlink(target, join(v2, '05-Inbox', '메모-2026-11-28.md'));
  await assert.rejects(appendMemo(v2, '탈출', new Date('2026-11-28T03:00:00Z')), /링크/);
  assert.equal(await readFile(target, 'utf8'), 'x');
});

test('parseDaily handles Windows line endings and a byte-order mark', () => {
  const d = parseDaily('﻿# t\r\n\r\n## Index\r\n- 하나\r\n- 둘\r\n\r\n## 내일 이어서\r\n- 셋\r\n');
  assert.deepEqual(d.index, ['하나', '둘']);
  assert.deepEqual(d.next, ['셋']);
});

test('a ### heading does not start a new section', () => {
  const d = parseDaily('## Index\n- a\n### 하위\n- b\n## 내일 이어서\n- c\n');
  assert.deepEqual(d.index, ['a', 'b']);
});

const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd, stdio: 'pipe' });

test('gitState counts changes, and says null when there is no upstream', async () => {
  const v = await makeVault();
  assert.deepEqual(await gitState(await mkdtemp(join(tmpdir(), 'nogit-'))), { available: false });
  git(v, 'init', '-q', '-b', 'main');
  git(v, 'add', '-A'); git(v, 'commit', '-q', '-m', 'init');
  await writeFile(join(v, 'new.md'), 'x');
  assert.deepEqual(await gitState(v), { available: true, changed: 1, ahead: null });
});

test('gitState counts unpushed commits, only those touching the vault folder', async () => {
  const root = await mkdtemp(join(tmpdir(), 'repo-'));
  const bare = join(root, 'remote.git');
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', bare]);
  const work = join(root, 'work');
  execFileSync('git', ['clone', '-q', bare, work]);
  const v = join(work, 'vault');
  await mkdir(join(v, '04-Daily'), { recursive: true });
  await writeFile(join(v, '00-Index.md'), '# I\n');
  git(work, 'add', '-A'); git(work, 'commit', '-q', '-m', 'one'); git(work, 'push', '-q', '-u', 'origin', 'main');
  assert.deepEqual(await gitState(v), { available: true, changed: 0, ahead: 0 });
  await writeFile(join(work, 'other.txt'), 'x'); // outside the vault
  git(work, 'add', '-A'); git(work, 'commit', '-q', '-m', 'elsewhere');
  assert.equal((await gitState(v)).ahead, 0, 'a commit outside the vault does not count');
  await writeFile(join(v, 'n.md'), 'y');
  git(work, 'add', '-A'); git(work, 'commit', '-q', '-m', 'in vault');
  assert.equal((await gitState(v)).ahead, 1);
});
