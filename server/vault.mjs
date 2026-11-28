// Reads the memory vault (markdown notes) and appends quick memos to its Inbox. Local files only.
import { readdir, readFile, appendFile, stat, mkdir, writeFile } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

export const candidateVaults = (env = process.env, home = homedir()) =>
  [
    env.JARVIS_VAULT,
    join(home, 'claude-config', 'vault'),
    join(home, 'Documents', 'GitHub', 'claude-config', 'vault'),
    join(home, 'Projects', 'claude-config', 'vault'),
    join(home, 'Documents', 'claude-config', 'vault'),
  ].filter(Boolean);

export async function isVault(dir) {
  try {
    return (await stat(join(dir, '00-Index.md'))).isFile();
  } catch {
    return false;
  }
}

/** The configured vault if it is one, else the first usual place that is. */
export async function findVault(saved, env = process.env, home = homedir()) {
  for (const d of [saved, ...candidateVaults(env, home)]) if (d && (await isVault(d))) return resolve(d);
  return null;
}

/** [[Note|shown]] -> shown, [[Note]] -> Note, and plain markdown marks removed. */
export const clean = s =>
  s
    .replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, '$2')
    .replace(/\[\[([^\]]+)\]\]/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .trim();

/** A daily note -> { index: [...], next: [...] } (the bullets under "## Index" and "## 내일 이어서"). */
export function parseDaily(md) {
  const sections = {};
  let cur = null;
  for (const line of md.split('\n')) {
    const m = /^##\s+(.+?)\s*$/.exec(line);
    if (m) {
      cur = m[1];
      sections[cur] = [];
    } else if (cur) {
      sections[cur].push(line);
    }
  }
  const bullets = name =>
    (sections[name] ?? [])
      .map(l => /^[-*]\s+(\S.*)$/.exec(l)?.[1])
      .filter(Boolean)
      .map(clean);
  return { index: bullets('Index'), next: bullets('내일 이어서') };
}

/** The newest daily notes, newest first. */
export async function recentDaily(vault, count = 3) {
  let names;
  try {
    names = await readdir(join(vault, '04-Daily'));
  } catch {
    return [];
  }
  const days = names
    .map(n => /^(\d{4}-\d{2}-\d{2})\.md$/.exec(n)?.[1])
    .filter(Boolean)
    .sort()
    .reverse()
    .slice(0, count);
  const out = [];
  for (const date of days) {
    try {
      out.push({ date, ...parseDaily(await readFile(join(vault, '04-Daily', `${date}.md`), 'utf8')) });
    } catch {
      /* unreadable note: skip */
    }
  }
  return out;
}

/** The most recent "내일 이어서" list that has anything in it. */
export const nextSteps = days => {
  const d = days.find(x => x.next.length);
  return d ? { date: d.date, items: d.next } : null;
};

const run = (cmd, args, timeout = 5000) =>
  new Promise(res => execFile(cmd, args, { timeout }, (err, stdout) => res(err ? null : String(stdout))));

/** How much of the vault is not on GitHub yet: changed files, and commits not pushed. */
export async function gitState(vault) {
  const status = await run('git', ['-C', vault, 'status', '--porcelain', '--', '.']);
  if (status == null) return { available: false };
  const ahead = await run('git', ['-C', vault, 'rev-list', '--count', '@{u}..HEAD']);
  const n = ahead == null ? null : Number(ahead.trim());
  return { available: true, changed: status.split('\n').filter(Boolean).length, ahead: Number.isFinite(n) ? n : null };
}

const SECRETISH = /(password|passwd|비밀번호|api[_ -]?key|secret|token|토큰|계좌|private key|\d{3,}-\d{2,}-\d{4,}|\d{10,})/i;
export const looksSecret = text => SECRETISH.test(text);

const seoulParts = (d = new Date()) => {
  const f = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });
  const p = Object.fromEntries(f.formatToParts(d).map(x => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}` };
};

/** Appends one memo to the vault's 05-Inbox (a new file per day). The change is NOT committed: that waits for the owner. */
export async function appendMemo(vault, text, now = new Date()) {
  const t = String(text ?? '').trim();
  if (!t) throw Object.assign(new Error('메모가 비어 있습니다'), { status: 400 });
  if (t.length > 2000) throw Object.assign(new Error('메모는 2000자까지 쓸 수 있습니다'), { status: 400 });
  if (looksSecret(t)) throw Object.assign(new Error('비밀번호, 키, 토큰, 계좌번호 같은 내용은 볼트에 쓰지 않습니다'), { status: 400 });
  const { date, time } = seoulParts(now);
  const dir = join(vault, '05-Inbox');
  await mkdir(dir, { recursive: true });
  const file = join(dir, `메모-${date}.md`);
  let exists = true;
  try {
    await stat(file);
  } catch {
    exists = false;
  }
  if (!exists) await writeFile(file, `# 메모 ${date}\n\n`);
  await appendFile(file, `- ${time} ${t.replace(/\r?\n/g, '\n  ')}\n`);
  return `05-Inbox/메모-${date}.md`;
}
