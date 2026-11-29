// Reads the memory vault (markdown notes) and appends quick memos to its Inbox. Local files only.
import { readdir, readFile, appendFile, stat, lstat, mkdir, realpath, writeFile } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { homedir } from 'node:os';
import { join, resolve, sep } from 'node:path';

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
  // Windows line endings and a byte-order mark must not hide the headings
  for (const line of md.replace(/^\uFEFF/, '').split(/\r?\n/)) {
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

// GIT_OPTIONAL_LOCKS=0: reading the status must never take .git/index.lock (it could collide with a commit).
// The vault is a folder the page can be pointed at, and a repository's own config can name programs git runs while reading it
// (core.fsmonitor, hooks): those are switched off for every call, so a hostile folder cannot run code on a page refresh.
const SAFE_GIT = ['-c', 'core.fsmonitor=false', '-c', 'core.hooksPath=/dev/null', '-c', 'core.untrackedCache=false'];
const run = (cmd, args, timeout = 5000) =>
  new Promise(res => execFile(cmd, cmd === 'git' ? [...SAFE_GIT, ...args] : args, { timeout, env: { ...process.env, GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0' } }, (err, stdout) => res(err ? null : String(stdout))));

/** How much of the vault is not on GitHub yet: changed files, and commits not pushed. */
export async function gitState(vault) {
  const status = await run('git', ['-C', vault, 'status', '--porcelain', '--', '.']);
  if (status == null) return { available: false };
  // only commits that touch the vault count (the repo around it holds other things too)
  const ahead = await run('git', ['-C', vault, 'rev-list', '--count', '@{u}..HEAD', '--', '.']);
  const n = ahead == null ? null : Number(ahead.trim());
  return { available: true, changed: status.split('\n').filter(Boolean).length, ahead: Number.isFinite(n) ? n : null };
}

// Look-alike Cyrillic letters that could hide a keyword ("pаssword"), zero-width characters, full-width digits.
const HOMOGLYPHS = { а: 'a', е: 'e', о: 'o', р: 'p', с: 'c', х: 'x', у: 'y', і: 'i', ѕ: 's', ԁ: 'd', ɡ: 'g', α: 'a', ε: 'e', ι: 'i', κ: 'k', ο: 'o', ρ: 'p', ν: 'v', τ: 't', υ: 'u', χ: 'x', ω: 'w' };
// a digit of any script (Arabic-Indic, Devanagari...) -> 0-9: the decimal digits of a script are consecutive, so count from its zero
const asciiDigit = d => {
  const cp = d.codePointAt(0);
  let zero = cp;
  while (/\p{Nd}/u.test(String.fromCodePoint(zero - 1))) zero--;
  return String((cp - zero) % 10);
};
const normalise = text =>
  text
    .normalize('NFKC')
    .replace(/[​-‏⁠﻿­]/g, '')
    .replace(/\p{Nd}/gu, asciiDigit)
    .replace(/[а-яёіѕԁɡα-ω]/gi, c => HOMOGLYPHS[c.toLowerCase()] ?? c);
// "p a s s w o r d : x": single letters separated by spaces are joined before the rules look at the text
const unspaced = t => t.replace(/(?:(?<![\p{L}\p{N}])[\p{L}\p{N}][ .\-_](?=[\p{L}\p{N}](?![\p{L}\p{N}]))){3,}[\p{L}\p{N}](?![\p{L}\p{N}])/gu, m => m.replace(/[ .\-_]/g, ''));

// Each rule names something that must never reach the vault. Rules need a value next to the keyword, so notes that merely
// MENTION passwords, tokens or accounts ("비밀번호 바꾸기", "토큰 이코노미 공부") still go through.
const SECRET_RULES = [
  /(비밀번호|패스워드|password|passwd|passw0rd|passcode|비번|암호|\bpin\b|\bpw\b)\s*(은|는|이|가|is|:|=|-)\s*\S+/i,
  /(비밀번호|패스워드|password|passwd|passcode|비번|\bpw\b)\s+\S*[\d!@#$%^&*]\S*/i, // "pw hunter2", "비밀번호 hunter2!": a value with a digit or symbol (a plain word after it is just a sentence)
  /(api[_ -]?key|secret|token|토큰|시크릿|private[_ -]?key|access[_ -]?key)\s*(:|=|is)\s*\S{6,}/i,
  /(api[_ -]?key|secret|token|토큰|시크릿)\s+(?=[A-Za-z0-9_-]*\d)[A-Za-z0-9_-]{10,}/i, // "api_key abcdef123456"
  /\b(sk-[A-Za-z0-9_-]{16,}|sk_(live|test)_[A-Za-z0-9]{10,}|rk_(live|test)_[A-Za-z0-9]{10,}|ghp_[A-Za-z0-9]{20,}|gho_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|glpat-[A-Za-z0-9_-]{15,}|npm_[A-Za-z0-9]{30,}|AKIA[0-9A-Z]{12,}|AIza[0-9A-Za-z_-]{20,}|xox[abprs]-[A-Za-z0-9-]{10,}|eyJ[A-Za-z0-9_-]{15,}\.[A-Za-z0-9_-]{10,})/,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /\b[a-z][a-z0-9+.-]*:\/\/[^\s:@\/]+:[^\s@\/]+@/i, // postgres://user:password@host
  /\b[A-Fa-f0-9]{32,}\b/,
  /계좌(번호)?\s*(은|는|이|가|:|=)?\s*[\d -]{8,}/,
  /\b\d{2,6}[-. ]\d{2,6}[-. ]\d{3,8}\b/, // 110-123-456789, 110 123 456789, 110.123.456789
  /\b(?:\d{4}[- ]){3}\d{4}\b/, // card numbers
  /\d{10,}(?!\s*원)/, // long digit runs (account numbers); amounts followed by 원 are fine
  /(\+82|\b0?1[016789])[-.\s]?\d{3,4}[-.\s]?\d{4}\b/, // phone numbers
  /[\w.+-]+@[\w-]+\.[\w.-]+/, // e-mail addresses
  /\d[\d,]*\s*주\s*(보유|매수|가지고|갖고|들고|샀)|평단|보유\s*(수량|금액|주식)/, // exact holdings
];
export const looksSecret = text => {
  const t = normalise(String(text));
  const joined = unspaced(t);
  return SECRET_RULES.some(r => r.test(t) || (joined !== t && r.test(joined)));
};

const seoulParts = (d = new Date()) => {
  const f = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });
  const p = Object.fromEntries(f.formatToParts(d).map(x => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}` };
};

/** Appends one memo to the vault's 05-Inbox (a new file per day). The change is NOT committed: that waits for the owner. */
export async function appendMemo(vault, text, now = new Date()) {
  if (typeof text !== 'string') throw Object.assign(new Error('메모는 글자여야 합니다'), { status: 400 });
  const t = text.trim();
  if (!t) throw Object.assign(new Error('메모가 비어 있습니다'), { status: 400 });
  if (t.length > 2000) throw Object.assign(new Error('메모는 2000자까지 쓸 수 있습니다'), { status: 400 });
  if (looksSecret(t)) throw Object.assign(new Error('비밀번호, 키, 토큰, 계좌번호, 보유 수량 같은 내용은 볼트에 쓰지 않습니다'), { status: 400 });
  const { date, time } = seoulParts(now);
  const dir = join(vault, '05-Inbox');
  await mkdir(dir, { recursive: true });
  // Never write outside the vault: the inbox (or the file) must not be a link that points somewhere else.
  const realVault = await realpath(vault);
  if (!(await realpath(dir)).startsWith(realVault + sep)) throw Object.assign(new Error('05-Inbox가 볼트 밖을 가리킵니다'), { status: 409 });
  const file = join(dir, `메모-${date}.md`);
  let info = null;
  try {
    info = await lstat(file);
  } catch {
    /* new day: no file yet */
  }
  if (info?.isSymbolicLink()) throw Object.assign(new Error('메모 파일이 링크입니다'), { status: 409 });
  if (info && info.nlink > 1) throw Object.assign(new Error('메모 파일이 다른 곳에도 연결되어 있습니다'), { status: 409 }); // a hard link would write outside the vault
  if (!info) {
    // two first memos of the day at once: the one that loses the race simply appends to the file the other made
    try { await writeFile(file, `# 메모 ${date}\n\n`, { flag: 'wx' }); } catch (e) { if (e?.code !== 'EEXIST') throw e; }
  }
  await appendFile(file, `- ${time} ${t.replace(/\r?\n/g, '\n  ')}\n`);
  return `05-Inbox/메모-${date}.md`;
}
