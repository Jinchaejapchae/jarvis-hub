// "둘이 같이": one question, answered by Claude (the Claude Code on this Mac) and by Gemini (Google's API), side by side.
//
// Rules this file keeps (each one is tested):
//  - Claude is the local `claude -p` with ALL tools off, one turn, run in an empty temp folder: it can only write text. The
//    environment it gets has the API-key variables removed, so it uses the Pro login and never an API key that bills money.
//  - Gemini is one HTTPS call with a key from the macOS Keychain. The key never appears in an answer, an error or a log.
//  - Nothing a model says is ever run. Answers are plain text.
//  - What is sent out is only the question typed on the page, and only if it does not look like a secret.
//  - One run at a time, a daily cap, a time limit, and a stop button.
import { execFile, spawn as nodeSpawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { looksSecret } from './vault.mjs';

export const MAX_QUESTION = 4000;
export const MAX_ANSWER = 20_000;
export const DEFAULT_DAILY_CAP = 10;
export const KEYCHAIN_SERVICE = 'jarvis-gemini';
const CLAUDE_TIMEOUT_MS = 120_000;
const GEMINI_TIMEOUT_MS = 60_000;

// Variables that make Claude Code bill an API account or another cloud instead of the subscription login.
export const BILLING_ENV = ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'CLAUDE_CODE_USE_BEDROCK', 'CLAUDE_CODE_USE_VERTEX', 'CLAUDE_CODE_USE_FOUNDRY', 'ANTHROPIC_BASE_URL', 'ANTHROPIC_BEDROCK_BASE_URL', 'ANTHROPIC_VERTEX_BASE_URL'];
export const claudeEnv = env => {
  const out = { ...env };
  for (const k of BILLING_ENV) delete out[k];
  return out;
};

export const SYSTEM_CLAUDE = '당신은 질문에 한국어로 간결하고 정직하게 답하는 어시스턴트입니다. 도구도 인터넷도 쓸 수 없으니 모르는 것은 모른다고 말하고, 추측은 추측이라고 밝히세요.';
export const SYSTEM_GEMINI = SYSTEM_CLAUDE;

// All of these flags are in Claude Code's CLI reference. Beyond "no tools, one turn": the user's own hooks are switched off for this call
// (a settings value given on the command line wins over settings.json), no MCP server is started, no skills or slash commands load, and
// no session file is saved. The user's CLAUDE.md is still read (it goes to Anthropic, who gets the question anyway).
export const claudeArgs = (model, system = SYSTEM_CLAUDE) => [
  '-p', '--tools', '', '--max-turns', '1', '--output-format', 'json', '--model', model, '--system-prompt', system,
  '--settings', '{"disableAllHooks":true}', '--strict-mcp-config', '--mcp-config', '{"mcpServers":{}}', '--disable-slash-commands', '--no-session-persistence',
];

/** The `claude` program: an explicit path, or the usual places, or the first one on PATH. */
export function findClaude(env = process.env, exists = existsSync) {
  const home = homedir();
  const isWin = process.platform === 'win32';
  const candidates = [env.JARVIS_CLAUDE_BIN, join(home, '.claude', 'local', 'claude'), join(home, '.local', 'bin', 'claude'), '/opt/homebrew/bin/claude', '/usr/local/bin/claude'];
  if (isWin) {
    candidates.push(join(home, '.local', 'bin', 'claude.exe'), join(home, '.claude', 'local', 'claude.exe'));
    if (env.APPDATA) candidates.push(join(env.APPDATA, 'npm', 'claude.cmd'));
  }
  const sepChar = isWin ? ';' : ':';
  for (const dir of String(env.PATH ?? '').split(sepChar).filter(Boolean)) {
    if (isWin) {
      candidates.push(join(dir, 'claude.exe'), join(dir, 'claude.cmd'));
    }
    candidates.push(join(dir, 'claude'));
  }
  return candidates.find(c => c && exists(c)) ?? null;
}

const clip = s => (String(s).length > MAX_ANSWER ? `${String(s).slice(0, MAX_ANSWER)}\n…(너무 길어 잘렸습니다)` : String(s));

/** The answer out of what `claude -p --output-format json` printed. Extra lines before it (a warning, a hook's output) are skipped:
 *  the last line that is a JSON object wins. */
export function parseClaudeOutput(text) {
  const t = String(text);
  const tries = [t.trim(), ...t.split('\n').map(l => l.trim()).filter(Boolean).reverse()];
  for (const c of tries) {
    if (!c.startsWith('{')) continue;
    try {
      const o = JSON.parse(c);
      if (o && typeof o === 'object' && 'result' in o) return o;
    } catch { /* not this one */ }
  }
  return null;
}

/** A reason NOT to run Claude Code from here, read from the user's own Claude settings: an API key there would make this call cost
 *  money instead of using the subscription login. Returns a message, or null when nothing in the settings points to an API account. */
export function claudeSettingsProblem(read = f => readFileSync(f, 'utf8'), env = process.env) {
  let o;
  try {
    o = JSON.parse(read(join(env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude'), 'settings.json')));
  } catch {
    return null; // no settings file (or not readable): nothing to object to
  }
  if (!o || typeof o !== 'object') return null;
  const bad = [o.apiKeyHelper ? 'apiKeyHelper' : null, ...BILLING_ENV.filter(k => o.env && typeof o.env === 'object' && k in o.env)].filter(Boolean);
  return bad.length ? `Claude Code 설정(settings.json)에 ${bad.join(', ')}가 있어 요금이 나갈 수 있어서 Claude 쪽은 쓰지 않습니다. 구독 로그인만 쓰도록 그 항목을 지운 뒤 다시 하세요` : null;
}

/** One question to the local Claude Code. Resolves { ok, text } or { ok:false, error }. Never throws, and leaves no process or folder behind. */
export async function askClaude(question, { bin, model = 'sonnet', env = process.env, spawn = nodeSpawn, signal, timeoutMs = CLAUDE_TIMEOUT_MS, settingsProblem = () => claudeSettingsProblem(undefined, env), makeTemp = () => mkdtemp(join(tmpdir(), 'jarvis-duo-')), removeTemp = d => rm(d, { recursive: true, force: true }) } = {}) {
  if (!bin) return { ok: false, error: '맥에서 Claude Code(claude)를 찾지 못했습니다' };
  const problem = settingsProblem();
  if (problem) return { ok: false, error: problem };
  let cwd;
  try {
    cwd = await makeTemp(); // empty: the model has no files to look at
  } catch {
    return { ok: false, error: '임시 폴더를 만들지 못했습니다' };
  }
  try {
    return await new Promise(done => {
      let out = '';
      let finished = false;
      let child = null;
      let timer = null;
      let grace = null;
      // the whole process group is killed on every way out, so nothing the program started is left running
      const kill = () => { if (!child?.pid) return; try { process.kill(-child.pid, 'SIGKILL'); } catch { try { child.kill('SIGKILL'); } catch { /* gone */ } } };
      const finish = r => {
        if (finished) return;
        finished = true;
        clearTimeout(timer);
        clearTimeout(grace);
        signal?.removeEventListener('abort', onAbort);
        kill();
        done(r);
      };
      const onAbort = () => finish({ ok: false, error: '중지했습니다' });
      const answer = code => {
        const obj = parseClaudeOutput(out);
        if (code === 0 && obj && typeof obj.result === 'string' && !obj.is_error) return finish({ ok: true, text: clip(obj.result.trim()) });
        finish({ ok: false, error: `Claude Code가 답하지 못했습니다 (종료 코드 ${code ?? '?'}). 터미널에서 claude를 열어 로그인되어 있는지, 최신 버전인지 확인하세요` });
      };
      try {
        child = spawn(bin, claudeArgs(model), { cwd, env: claudeEnv(env), stdio: ['pipe', 'pipe', 'ignore'], detached: true });
      } catch {
        return finish({ ok: false, error: 'Claude Code를 실행하지 못했습니다' });
      }
      timer = setTimeout(() => finish({ ok: false, error: '시간이 너무 오래 걸려 멈췄습니다 (2분)' }), timeoutMs);
      if (signal?.aborted) return onAbort();
      signal?.addEventListener('abort', onAbort, { once: true });
      child.stdout.on('data', c => { if (out.length < MAX_ANSWER * 4) out += c; });
      child.on('error', () => finish({ ok: false, error: 'Claude Code를 실행하지 못했습니다' }));
      // The program is done when it EXITS. Something it started may still hold its output open, so after the exit only a short
      // wait for the last output is made (the output end comes first in the normal case).
      let code = null;
      let ended = false;
      child.stdout.on('end', () => { ended = true; if (code !== null) answer(code); });
      child.on('exit', c => { code = c ?? 1; if (ended) answer(code); else grace = setTimeout(() => answer(code), 400); });
      child.stdin.on('error', () => {});
      child.stdin.end(question); // the question goes in through stdin, never on a command line
    });
  } finally {
    removeTemp(cwd).catch(() => {});
  }
}

/** What went wrong with a Gemini call, in words, without the key and without raw server text. */
export function geminiProblem(status, apiStatus) {
  const code = typeof apiStatus === 'string' && /^[A-Z_]{3,40}$/.test(apiStatus) ? ` · ${apiStatus}` : ''; // Google's own status word, e.g. RESOURCE_EXHAUSTED
  if (status === 402) return `Gemini가 결제(또는 선결제 잔액)를 요구합니다${code}. AI Studio에서 이 키의 프로젝트가 무료 등급인지 확인하거나 다른 모델 이름을 써 보세요`;
  if (status === 400) return `Gemini가 요청을 받아들이지 않았습니다${code} (모델 이름이나 키 설정을 확인하세요)`;
  if (status === 401 || status === 403) return 'Gemini 키가 맞지 않거나 권한이 없습니다';
  if (status === 404) return 'Gemini 모델을 찾지 못했습니다 (설정의 모델 이름을 확인하세요)';
  if (status === 429) return `Gemini 무료 한도에 걸렸습니다${code}. 잠시 뒤에 다시 하세요`;
  if (status === 500 || status === 503 || status === 504) return `Gemini 쪽이 일시적으로 몰리거나 불안정합니다${code}. 잠시 뒤에 다시 하세요`;
  return `Gemini가 답하지 못했습니다 (HTTP ${status}${code})`;
}

/** One question to Gemini. Resolves { ok, text } or { ok:false, error }. Never throws, never includes the key. */
export async function askGemini(question, { key, model = 'gemini-flash-latest', fetchFn = fetch, signal, timeoutMs = GEMINI_TIMEOUT_MS } = {}) {
  if (!key) return { ok: false, error: 'Gemini 키가 키체인에 없습니다 (아래 안내대로 한 번 넣어 주세요)' };
  if (!/^[A-Za-z0-9._-]{1,80}$/.test(model)) return { ok: false, error: 'Gemini 모델 이름이 올바르지 않습니다' };
  try {
    const sig = signal ? AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]) : AbortSignal.timeout(timeoutMs);
    const res = await fetchFn(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-goog-api-key': key },
      body: JSON.stringify({ systemInstruction: { parts: [{ text: SYSTEM_GEMINI }] }, contents: [{ role: 'user', parts: [{ text: question }] }], generationConfig: { maxOutputTokens: 2048 } }),
      signal: sig,
    });
    if (!res.ok) {
      let apiStatus;
      try {
        const err = (await res.json())?.error;
        // Google's machine-readable reason (e.g. API_KEY_INVALID) says more than the bare status; only a plain upper-case word is ever shown
        apiStatus = (Array.isArray(err?.details) ? err.details.map(d => d?.reason).find(r => typeof r === 'string' && /^[A-Z_]{3,40}$/.test(r)) : null) || err?.status;
      } catch { /* no body */ }
      return { ok: false, error: geminiProblem(res.status, apiStatus) };
    }
    const data = await res.json();
    const text = (data?.candidates?.[0]?.content?.parts ?? []).map(p => (typeof p?.text === 'string' ? p.text : '')).join('').trim();
    if (!text) return { ok: false, error: 'Gemini가 빈 답을 보냈습니다 (안전 필터에 걸렸을 수 있습니다)' };
    return { ok: true, text: clip(text) };
  } catch (e) {
    if (signal?.aborted) return { ok: false, error: '중지했습니다' };
    return { ok: false, error: e?.name === 'TimeoutError' ? '시간이 너무 오래 걸려 멈췄습니다 (1분)' : 'Gemini에 연결하지 못했습니다' };
  }
}

// ---- the key: macOS Keychain first; on Windows/Linux also supports env (JARVIS_GEMINI_KEY / GEMINI_API_KEY) or ~/.jarvis/gemini.key ----
const sec = (args, timeout = 5000) => new Promise(res => execFile('security', args, { timeout }, (err, stdout) => res(err ? null : String(stdout))));
const validGeminiKey = k => (k && /^[\x21-\x7e]{8,300}$/.test(k) ? k : null);
const localGeminiKey = (env = process.env) => {
  const fromEnv = validGeminiKey((env.JARVIS_GEMINI_KEY || env.GEMINI_API_KEY || '').trim());
  if (fromEnv) return fromEnv;
  try {
    const file = join(env.JARVIS_HOME || join(homedir(), '.jarvis'), 'gemini.key');
    return validGeminiKey(readFileSync(file, 'utf8').trim());
  } catch {
    return null;
  }
};
/** Is a key stored? Asks for the item's existence only, so the Keychain does not even ask for permission. */
export const keychainHas = async (platform = process.platform, env = process.env) => {
  if (platform === 'darwin') return (await sec(['find-generic-password', '-s', KEYCHAIN_SERVICE])) != null;
  return localGeminiKey(env) != null;
};
export const keychainKey = async (platform = process.platform, env = process.env) => {
  if (platform === 'darwin') {
    const out = await sec(['find-generic-password', '-s', KEYCHAIN_SERVICE, '-w']);
    return validGeminiKey(out?.trim());
  }
  return localGeminiKey(env);
};

// ---- the daily cap ----
const seoulDate = (d = new Date()) => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
// The cap fails CLOSED: a count file that is damaged counts as "used up" (it is written in one step, so damage means someone touched it),
// and a date in the future (the clock was set back) still counts, so moving the clock cannot reset the day.
const readRaw = async file => {
  let text;
  try { text = await readFile(file, 'utf8'); } catch { return null; } // no file yet: nothing used
  try {
    const o = JSON.parse(text);
    return o && typeof o.date === 'string' && Number.isInteger(o.count) && o.count >= 0 ? o : 'damaged';
  } catch {
    return 'damaged';
  }
};
export function fileUsage(file) {
  return {
    async read(date) {
      const o = await readRaw(file);
      if (o === null) return 0;
      if (o === 'damaged') return Infinity;
      return o.date >= date ? o.count : 0;
    },
    async write(date, count) {
      const o = await readRaw(file);
      const later = o && o !== 'damaged' && o.date > date; // the clock went back: keep the later day and its count
      await mkdir(dirname(file), { recursive: true });
      const tmp = `${file}.${process.pid}.tmp`;
      await writeFile(tmp, JSON.stringify(later ? { date: o.date, count: o.count + 1 } : { date, count }));
      await rename(tmp, file);
    },
  };
}

const httpError = (status, message) => Object.assign(new Error(message), { status });

const CLAUDE_LEAD_RE = /(코드|버그|에러|오류|리팩토|설계|아키텍처|알고리즘|함수|클래스|디버깅|테스트|스크립트|쿼리|정규식|보안|최적화|리뷰|검증|보고서|계약|초안|번역|sql|python|javascript|typescript|react|next\.?js|node|html|css|bash|zsh|git|docker|api|json|yaml|http|linux|macos)/i;

/** Decides which model leads and which model reviews/synthesizes based on question intent. */
export function routeQuestion(question) {
  const q = String(question ?? '');
  if (CLAUDE_LEAD_RE.test(q) || q.includes('```')) {
    return {
      lead: 'claude',
      support: 'gemini',
      reason: '코드·설계·정밀 분석 → Claude 주도, Gemini 보완·통합',
    };
  }
  return {
    lead: 'gemini',
    support: 'claude',
    reason: '구조화·아이디어·전략 분석 → Gemini 주도, Claude 검증·통합',
  };
}

function buildCollabPrompt(question, leadName, leadText) {
  const leadLabel = leadName === 'claude' ? 'Claude' : 'Gemini';
  return (
    `[사용자 질문]\n${question}\n\n` +
    `[1차 초안 (${leadLabel})]\n${leadText}\n\n` +
    `[협업 지시]\n` +
    `당신은 ${leadLabel}와 하나의 팀으로 협력하는 파트너입니다. 위 1차 초안을 검토하고:\n` +
    `1. 좋은 핵심 내용은 살리고, 빠진 엣지케이스·리스크·실전 대안을 자연스럽게 덧붙여 주세요.\n` +
    `2. "1차 초안에서~" 같은 메타 언급 없이, 두 모델의 장점이 합쳐진 하나의 완성된 최종 답변으로 한국어로 깔끔하게 정리해 주세요.`
  );
}

export function createDuo({ usage, cap = DEFAULT_DAILY_CAP, claudeModel = 'sonnet', geminiModel = 'gemini-flash-latest', env = process.env, now = () => new Date(), ask = { claude: askClaude, gemini: askGemini }, getKey = keychainKey, hasKey = keychainHas, find = findClaude, spawn = nodeSpawn, fetchFn = fetch } = {}) {
  const dailyCap = Number.isInteger(cap) ? Math.max(1, Math.min(50, cap)) : DEFAULT_DAILY_CAP;
  let controller = null;
  let lastCheck = 0;

  async function status() {
    const date = seoulDate(now());
    return { available: true, running: !!controller, claude: { found: !!find(env) }, gemini: { keyStored: await hasKey(), model: geminiModel }, usage: { used: Math.min(await usage.read(date), dailyCap), cap: dailyCap } };
  }

  /** Runs either side-by-side ('parallel') or 2-stage organic collaboration ('collab'). */
  async function run(question, { mode = 'parallel' } = {}) {
    if (typeof question !== 'string') throw httpError(400, '질문은 글자여야 합니다');
    const q = question.trim();
    if (!q) throw httpError(400, '질문이 비어 있습니다');
    if (q.length > MAX_QUESTION) throw httpError(400, `질문은 ${MAX_QUESTION}자까지 보낼 수 있습니다`);
    if (looksSecret(q)) throw httpError(400, '비밀번호, 키, 토큰, 계좌번호, 보유 수량 같은 내용은 밖으로 보내지 않습니다. 지우고 다시 해 주세요');
    if (controller) throw httpError(409, '이미 실행 중입니다. 끝나거나 중지한 뒤에 다시 하세요');
    controller = new AbortController(); // taken before anything slow (no await above), so a second click cannot start another run
    try {
      const date = seoulDate(now());
      const used = await usage.read(date);
      if (used >= dailyCap) throw httpError(429, Number.isFinite(used) ? `오늘 ${dailyCap}번을 다 썼습니다. 내일 다시 할 수 있습니다` : '사용 기록 파일이 손상되어 오늘은 쓸 수 없습니다 (duo-usage.json을 지우면 다시 시작합니다)');
      await usage.write(date, used + 1); // counted when it starts: a failed run still used a call
      const signal = controller.signal;
      const key = await getKey();
      const bin = find(env);
      const callSide = (side, prompt) => {
        const s0 = Date.now();
        const p = side === 'claude'
          ? ask.claude(prompt, { bin, model: claudeModel, env, spawn, signal })
          : ask.gemini(prompt, { key, model: geminiModel, fetchFn, signal });
        return p.then(r => ({ ...r, ms: Date.now() - s0 }));
      };

      if (mode === 'collab') {
        const t0 = Date.now();
        const routing = routeQuestion(q);
        const leadRes = await callSide(routing.lead, q);
        let supportRes;
        if (leadRes.ok) {
          supportRes = await callSide(routing.support, buildCollabPrompt(q, routing.lead, leadRes.text));
        } else {
          // Graceful fallback: if lead failed, support answers the original question directly
          supportRes = await callSide(routing.support, q);
        }
        const claude = routing.lead === 'claude' ? leadRes : supportRes;
        const gemini = routing.lead === 'gemini' ? leadRes : supportRes;
        const final = supportRes.ok
          ? { ok: true, text: supportRes.text, ms: Date.now() - t0, fallback: !leadRes.ok }
          : leadRes.ok
            ? { ok: true, text: leadRes.text, ms: Date.now() - t0, fallback: true }
            : { ok: false, error: `${routing.lead}: ${leadRes.error} / ${routing.support}: ${supportRes.error}`, ms: Date.now() - t0 };
        return { mode: 'collab', routing, final, claude, gemini, usage: { used: used + 1, cap: dailyCap } };
      }

      const [claude, gemini] = await Promise.all([callSide('claude', q), callSide('gemini', q)]);
      return { mode: 'parallel', claude, gemini, usage: { used: used + 1, cap: dailyCap } };
    } finally {
      controller = null;
    }
  }

  function cancel() {
    if (!controller) return false;
    controller.abort();
    return true;
  }

  /** A tiny call to each side, so the page can say what works. Not counted in the cap, but at most one per 30 seconds. */
  async function check() {
    const t = Date.now();
    if (t - lastCheck < 30_000) throw httpError(429, '점검은 30초에 한 번만 할 수 있습니다');
    if (controller) throw httpError(409, '실행 중에는 점검할 수 없습니다');
    lastCheck = t;
    controller = new AbortController();
    try {
      const signal = controller.signal;
      const q = "'확인'이라고만 답하세요.";
      const [claude, gemini] = await Promise.all([ask.claude(q, { bin: find(env), model: claudeModel, env, spawn, signal }), ask.gemini(q, { key: await getKey(), model: geminiModel, fetchFn, signal })]);
      return { claude: { ok: claude.ok, error: claude.error }, gemini: { ok: gemini.ok, error: gemini.error } };
    } finally {
      controller = null;
    }
  }

  return { status, run, cancel, check };
}
