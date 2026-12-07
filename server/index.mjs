// 자비스 허브: one local page that gathers the market, the board, and the vault's to-dos.
// Everything stays on this computer. The server listens on 127.0.0.1 only.
import { execFile, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { existsSync } from 'node:fs';
import { copyFile, cp, readFile, readdir, mkdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, extname, join, normalize, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
const execFileAsync = promisify(execFile);
import { boardHighlights } from './board.mjs';
import { BoardHost, safeBoardUrl } from './boardhost.mjs';
import { UsageIndex, claudeDir, readQuota } from './claude.mjs';
import { supportDir } from './statusline.mjs';
import { createDuo, fileUsage } from './duo.mjs';
import { cleanStocks, createDart } from './dart.mjs';
import { createMcp } from './mcp.mjs';
import { createAssetLog } from './assetlog.mjs';
import { boardVsToss, holdingsFlow } from './insight.mjs';
import { backtest, checkSettings } from './backtest.mjs';
import { computeLevels, chartData, weeklyRows } from './levels.mjs';
import { computeStyles, viewOverlays } from './styles.mjs';
import { createToss, isKrSymbol, tossFailure } from './toss.mjs';
import { createTossRouter, relayUrl, validRelayToken } from './toss-remote.mjs';
import { marketSnapshot } from './market.mjs';
import { buildOtpAuthUri, generateTotpSecret, verifyTotp } from './totp.mjs';
import { appendMemo, findVault, gitState, isVault, nextSteps, recentDaily } from './vault.mjs';

const HERE = import.meta.dirname;
const WEB = resolve(HERE, '..', 'web');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json; charset=utf-8' };

export const configPath = (env = process.env) =>
  env.JARVIS_CONFIG ?? join(env.JARVIS_HOME ?? (process.platform === 'darwin' ? join(homedir(), 'Library', 'Application Support', 'Jarvis') : join(homedir(), '.jarvis')), 'config.json');

const configCache = new Map(); // file -> { mtimeMs, size, data }
async function readConfig(file) {
  try {
    const st = await stat(file);
    const cached = configCache.get(file);
    if (cached && cached.mtimeMs === st.mtimeMs && cached.size === st.size) {
      return { ...cached.data };
    }
    const c = JSON.parse(await readFile(file, 'utf8'));
    const data = typeof c === 'object' && c ? c : {};
    configCache.set(file, { mtimeMs: st.mtimeMs, size: st.size, data });
    return { ...data };
  } catch {
    configCache.delete(file);
    return {};
  }
}
// written in one step (a reader never sees half a file)
async function writeConfig(file, c) {
  await mkdir(dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  await writeFile(tmp, JSON.stringify(c, null, 2));
  await rename(tmp, file);
  configCache.delete(file);
}

const tilde = p => (p && p.startsWith(homedir()) ? `~${p.slice(homedir().length)}` : p);
const json = (res, status, body, extra = {}) => {
  res.writeHead(status, { 'content-type': TYPES['.json'], 'cache-control': 'no-store', ...extra });
  res.end(JSON.stringify(body));
};
// Reads the body as bytes (a Korean character may be split across chunks); too big -> 413, the rest is drained.
const readBody = (req, limit = 10_000) =>
  new Promise((ok, no) => {
    const parts = [];
    let size = 0;
    let big = false;
    req.on('data', c => {
      size += c.length;
      if (size > limit) big = true;
      else parts.push(c);
    });
    req.on('end', () => (big ? no(Object.assign(new Error('요청이 너무 큽니다'), { status: 413 })) : ok(Buffer.concat(parts).toString('utf8'))));
    req.on('error', no);
  });
const parseObject = text => {
  const v = JSON.parse(text || '{}');
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw Object.assign(new Error('요청 형식이 올바르지 않습니다'), { status: 400 });
  return v;
};

/** Builds the request handler. `deps` lets tests replace the network and the clock. */
export function createApp({ port, fetchFn = fetch, env = process.env, now = () => Date.now(), boardHost = null, usage = null, duo = null, dart = null, toss = null, assetLog = null, onRestart = null, onShutdown = null } = {}) {
  const cfgFile = configPath(env);
  // settings changes run one after the other: two at once would each read the old file and the second write would drop the first one's field
  let queue = Promise.resolve();
  const serial = fn => { const run = queue.then(fn, fn); queue = run.catch(() => {}); return run; };
  // a page of another site always sends its own Origin; a command line tool sends none
  const originOk = origin => origin === undefined || [`http://localhost:${port}`, `http://127.0.0.1:${port}`].includes(origin);
  const hostOk = host => !!host && [`localhost:${port}`, `127.0.0.1:${port}`].includes(host);

  // ---- Optional Google Authenticator (TOTP) session lock for shared PCs ----
  const SESSION_IDLE_MS = 15 * 60_000;
  const sessions = new Map(); // token -> lastSeenMs
  let pendingTotpSecret = null;
  let failedAttempts = 0;
  let lockUntilMs = 0;

  const parseCookieToken = req => {
    const raw = String(req.headers.cookie ?? '');
    for (const part of raw.split(';')) {
      const idx = part.indexOf('=');
      if (idx < 0) continue;
      if (part.slice(0, idx).trim() === 'jarvis_sess') return part.slice(idx + 1).trim();
    }
    return '';
  };
  const isAuthed = (req, cfg) => {
    if (!cfg?.totpSecret) return true;
    const tok = parseCookieToken(req);
    if (!tok || !sessions.has(tok)) return false;
    const last = sessions.get(tok);
    const cur = now();
    if (cur - last > SESSION_IDLE_MS) {
      sessions.delete(tok);
      return false;
    }
    sessions.set(tok, cur);
    return true;
  };
  const issueSessionCookie = () => {
    const tok = randomBytes(24).toString('hex');
    sessions.set(tok, now());
    return `jarvis_sess=${tok}; Path=/; HttpOnly; SameSite=Lax`;
  };
  const clearSessionCookie = () => 'jarvis_sess=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0';

  const mcp = createMcp({
    market: () => marketSnapshot(fetchFn, now()),
    board: async () => { const cfg = await readConfig(cfgFile); return boardHighlights(safeBoardUrl(cfg.boardUrl || env.JARVIS_BOARD, port), fetchFn); },
    claude: async () => { if (!usage) throw new Error('no index'); return usage.summary(); },
  });

  function safeMyInvestUrl(raw, fallback = 'http://127.0.0.1:8765') {
    const s = typeof raw === 'string' ? raw.trim() : '';
    if (!s) return fallback;
    try {
      const u = new URL(s);
      if (u.protocol !== 'http:' && u.protocol !== 'https:') return fallback;
      const isLocal = u.hostname === 'localhost' || u.hostname === '127.0.0.1';
      if (isLocal && String(u.port || '') === String(port)) return fallback;
      return u.toString();
    } catch {
      return fallback;
    }
  }

  let miHealthCache = null; // { url, expiresAt, result }
  async function myinvestHealth(rawUrl) {
    const cur = now();
    if (miHealthCache && miHealthCache.url === rawUrl && cur < miHealthCache.expiresAt) {
      return miHealthCache.result;
    }
    let remote = false;
    let healthUrl = null;
    try {
      const u = new URL(rawUrl);
      remote = !(u.hostname === 'localhost' || u.hostname === '127.0.0.1');
      healthUrl = `${u.origin}/api/health`;
    } catch {
      return { url: rawUrl, running: false, remote: false };
    }
    let result;
    try {
      const r = await fetchFn(healthUrl, { signal: AbortSignal.timeout(2500) });
      result = { url: rawUrl, running: Boolean(r && r.ok), remote };
    } catch {
      result = { url: rawUrl, running: false, remote };
    }
    miHealthCache = { url: rawUrl, expiresAt: cur + 15_000, result };
    return result;
  }

  async function hub() {
    const cfg = await readConfig(cfgFile);
    const vault = await findVault(cfg.vaultDir, env);
    const boardUrl = safeBoardUrl(cfg.boardUrl || env.JARVIS_BOARD, port);
    const myinvestUrl = safeMyInvestUrl(cfg.myinvestUrl || env.JARVIS_MYINVEST);
    const [market, board, myinvest, vaultInfo] = await Promise.all([
      marketSnapshot(fetchFn, now()),
      boardHighlights(boardUrl, fetchFn),
      myinvestHealth(myinvestUrl),
      (async () => {
        if (!vault) return { found: false };
        const days = await recentDaily(vault, 3);
        return { found: true, dir: tilde(vault), recent: days, next: nextSteps(days), git: await gitState(vault) };
      })(),
    ]);
    return { now: now(), market, board: { url: boardUrl, mode: boardHost ? boardHost.status().mode : 'off', ...board }, myinvest, vault: vaultInfo };
  }

  return async function handle(req, res) {
    try {
      // Only this computer's own page may talk to the server (blocks other sites and DNS-rebinding tricks).
      if (!hostOk(req.headers.host)) return json(res, 403, { error: 'localhost에서만 열 수 있습니다' });
      const url = new URL(req.url ?? '/', 'http://localhost');

      // cheap and instant: lets the Mac app tell "the hub is running" from "some other server is on this port"
      if (url.pathname === '/api/ping' && req.method === 'GET') return json(res, 200, { app: 'jarvis-hub' });

      // ---- Google Authenticator (TOTP) login / logout / setup ----
      if (url.pathname === '/api/auth/status' && req.method === 'GET') {
        const cfg = await readConfig(cfgFile);
        const enabled = Boolean(cfg?.totpSecret);
        return json(res, 200, { enabled, authenticated: isAuthed(req, cfg), idleTimeoutMin: Math.round(SESSION_IDLE_MS / 60_000) });
      }
      if (url.pathname.startsWith('/api/auth/') && req.method === 'POST') {
        if (req.headers['x-jarvis'] !== '1' || !originOk(req.headers.origin)) return json(res, 403, { error: '허용되지 않은 요청입니다' });
        const body = parseObject(await readBody(req));
        const cfg = await readConfig(cfgFile);

        if (url.pathname === '/api/auth/login') {
          if (!cfg?.totpSecret) return json(res, 200, { ok: true, enabled: false });
          const cur = now();
          if (cur < lockUntilMs) {
            const waitSec = Math.ceil((lockUntilMs - cur) / 1000);
            return json(res, 429, { error: `너무 많이 틀렸습니다. ${waitSec}초 뒤에 다시 시도하세요` });
          }
          if (!verifyTotp(cfg.totpSecret, body.code, { nowMs: cur })) {
            failedAttempts += 1;
            if (failedAttempts >= 5) { lockUntilMs = cur + 60_000; failedAttempts = 0; }
            return json(res, 401, { error: '구글 인증기 6자리 코드가 일치하지 않습니다' });
          }
          failedAttempts = 0;
          lockUntilMs = 0;
          return json(res, 200, { ok: true, authenticated: true }, { 'set-cookie': issueSessionCookie() });
        }

        if (url.pathname === '/api/auth/logout') {
          sessions.clear();
          toss?.lock(); // the real-time connection and what it fetched go away with the session
          const stopServer = Boolean(body.stopServer && typeof onShutdown === 'function');
          json(res, 200, { ok: true, stopping: stopServer }, { 'set-cookie': clearSessionCookie() });
          if (stopServer) setTimeout(() => onShutdown(), 200);
          return;
        }

        if (url.pathname === '/api/auth/setup/start') {
          if (cfg?.totpSecret && !isAuthed(req, cfg)) return json(res, 401, { error: '구글 OTP 로그인이 필요합니다', authRequired: true });
          pendingTotpSecret = generateTotpSecret();
          const uri = buildOtpAuthUri({ secret: pendingTotpSecret, account: 'JarvisHub', issuer: 'JarvisHub' });
          return json(res, 200, { ok: true, secret: pendingTotpSecret, uri });
        }

        if (url.pathname === '/api/auth/setup/confirm') {
          if (cfg?.totpSecret && !isAuthed(req, cfg)) return json(res, 401, { error: '구글 OTP 로그인이 필요합니다', authRequired: true });
          if (!pendingTotpSecret) return json(res, 400, { error: '먼저 구글 OTP 등록을 시작해 주세요' });
          if (!verifyTotp(pendingTotpSecret, body.code, { nowMs: now() })) {
            return json(res, 400, { error: '6자리 코드가 맞지 않습니다. 폰의 Google Authenticator 숫자를 다시 확인해 주세요' });
          }
          const secretToSave = pendingTotpSecret;
          pendingTotpSecret = null;
          await serial(async () => {
            const latest = await readConfig(cfgFile);
            latest.totpSecret = secretToSave;
            await writeConfig(cfgFile, latest);
          });
          return json(res, 200, { ok: true, enabled: true, authenticated: true }, { 'set-cookie': issueSessionCookie() });
        }

        if (url.pathname === '/api/auth/disable') {
          if (!cfg?.totpSecret) return json(res, 200, { ok: true, enabled: false });
          if (!isAuthed(req, cfg)) return json(res, 401, { error: '구글 OTP 로그인이 필요합니다', authRequired: true });
          if (!verifyTotp(cfg.totpSecret, body.code, { nowMs: now() })) {
            return json(res, 401, { error: '잠금을 해제하려면 현재 구글 OTP 6자리 코드가 필요합니다' });
          }
          sessions.clear();
          await serial(async () => {
            const latest = await readConfig(cfgFile);
            delete latest.totpSecret;
            await writeConfig(cfgFile, latest);
          });
          return json(res, 200, { ok: true, enabled: false }, { 'set-cookie': clearSessionCookie() });
        }
        return json(res, 404, { error: '없는 인증 주소입니다' });
      }

      // Enforce Google OTP session on ALL other /api/* routes when enabled
      if (url.pathname.startsWith('/api/')) {
        const cfg = await readConfig(cfgFile);
        if (!isAuthed(req, cfg)) {
          return json(res, 401, { error: '구글 OTP 로그인이 필요합니다', authRequired: true });
        }
      }

      if (url.pathname === '/api/hub' && req.method === 'GET') return json(res, 200, await hub());

      // What the Claude Code sessions on this computer are doing (names and numbers only, never message text).
      if (url.pathname === '/api/claude' && req.method === 'GET') {
        if (!usage) return json(res, 200, { available: false });
        // the same folder the status line script writes to (it cannot see the hub's settings, only the environment)
        const dir = supportDir(env);
        const [summary, quota] = await Promise.all([usage.summary(), readQuota(join(dir, 'claude-status'), now())]);
        // shown to the person who pastes it into settings.json: $HOME instead of the real home folder, so no account name is sent
        const home = p => (p.startsWith(homedir() + sep) ? `$HOME${p.slice(homedir().length)}` : p);
        return json(res, 200, { available: true, ...summary, quota, statusline: { command: `"${home(process.execPath)}" "${home(join(dir, 'statusline.mjs'))}"`, setup: `"${home(process.execPath)}" "${home(join(dir, 'jarvis-claude-setup.mjs'))}"` } });
      }

      // The hub as a read-only MCP server (for Antigravity and the like). A browser page on another site must not reach it:
      // the Host check above stops DNS rebinding, and any Origin that is not this computer's own page is refused here.
      if (url.pathname === '/mcp') {
        if (req.method !== 'POST') return json(res, 405, { error: 'POST만 받습니다' }, { allow: 'POST' });
        if (!originOk(req.headers.origin)) return json(res, 403, { error: '허용되지 않은 출처입니다' });
        let body;
        try { body = JSON.parse((await readBody(req, 100_000)) || 'null'); } catch (e) { if (e.status === 413) throw e; return json(res, 400, { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }); }
        const reply = await mcp(body);
        if (reply === null) { res.writeHead(202, { 'cache-control': 'no-store' }); return res.end(); }
        return json(res, 200, reply);
      }

      // 둘이 같이: one question to Claude (the local Claude Code) and to Gemini. Starting anything needs the x-jarvis header, like the memo.
      if (url.pathname === '/api/duo' || url.pathname.startsWith('/api/duo/')) {
        if (!duo) return json(res, 200, { available: false });
        if (req.method === 'POST' && !originOk(req.headers.origin)) return json(res, 403, { error: '허용되지 않은 출처입니다' });
        if (url.pathname === '/api/duo' && req.method === 'GET') return json(res, 200, await duo.status());
        if (req.method !== 'POST') return json(res, 405, { error: '지원하지 않는 요청입니다' }, { allow: 'GET, POST' });
        if (req.headers['x-jarvis'] !== '1') return json(res, 403, { error: '허용되지 않은 요청입니다' });
        if (url.pathname === '/api/duo/cancel') return json(res, 200, { ok: true, cancelled: duo.cancel() });
        if (url.pathname === '/api/duo/check') return json(res, 200, await duo.check());
        if (url.pathname === '/api/duo') {
          const body = parseObject(await readBody(req, 40_000)); // 4000 characters can be 24 KB once every one is escaped (\u0001)
          const mode = body.mode === 'collab' ? 'collab' : 'parallel';
          return json(res, 200, await duo.run(body.question, { mode }));
        }
        return json(res, 404, { error: '없는 주소입니다' });
      }

      // 공시: recent DART filings of the stocks in config (read-only; the key stays in the Keychain, only 6-digit stock codes are stored)
      if (url.pathname === '/api/dart' && req.method === 'GET') {
        if (!dart) return json(res, 200, { available: false });
        // a page on another site can fire a GET without an Origin header, but cannot add this one: it spends DART requests, so it needs it
        if (req.headers['x-jarvis'] !== '1') return json(res, 403, { error: '허용되지 않은 요청입니다' });
        return json(res, 200, { available: true, ...(await dart.disclosures()) });
      }

      // 토스증권 (read-only): the account, the money flow, the market hours and real-time prices. Personal data: only for this computer's own page
      // (the x-jarvis header, which a page on another site cannot add), never cached, and never offered through the MCP server.
      // The key is typed once on the Toss card (POST), checked with Toss, and stored in the Keychain. It is never sent back, and the page
      // forgets it as soon as it is sent. Only this computer's own page (x-jarvis, same Origin, the OTP session when it is on).
      if (url.pathname === '/api/toss/key' || url.pathname === '/api/toss/forget' || url.pathname === '/api/toss/history-clear') {
        if (req.method !== 'POST') return json(res, 405, { error: '허용되지 않는 방법입니다' });
        if (!toss) return json(res, 200, { available: false });
        if (req.headers['x-jarvis'] !== '1' || !originOk(req.headers.origin)) return json(res, 403, { error: '허용되지 않은 요청입니다' });
        const raw = await readBody(req, 2_000); // too big -> 413
        let body;
        try { body = parseObject(raw); } catch { return json(res, 400, { error: '요청 형식이 올바르지 않습니다' }); } // a fixed text: the parser's own message would quote the input
        try {
          if (url.pathname === '/api/toss/history-clear') { await assetLog?.clear(); return json(res, 200, { available: true, ok: true }); }
          if (url.pathname === '/api/toss/forget') { await toss.forget(); return json(res, 200, { available: true, ok: true, hasKey: false }); }
          if (typeof body.id !== 'string' || typeof body.secret !== 'string') return json(res, 400, { error: 'client_id와 client_secret을 모두 넣어 주세요' });
          await toss.connect(body.id.trim(), body.secret.trim());
          return json(res, 200, { available: true, ok: true, hasKey: true });
        } catch (e) { return json(res, 200, { available: true, ...tossFailure(e) }); }
      }
      if (url.pathname.startsWith('/api/toss/') && req.method === 'GET') {
        if (!toss) return json(res, 200, { available: false });
        if (req.headers['x-jarvis'] !== '1' || !originOk(req.headers.origin)) return json(res, 403, { error: '허용되지 않은 요청입니다' });
        const part = url.pathname.slice('/api/toss/'.length);
        try {
          if (part === 'status') return json(res, 200, { available: true, ...(await toss.status()) });
          if (part === 'account') {
            const rate = (async () => (await toss.market())?.fx?.rate)().catch(() => null); // a failed rate is null, never a failed account
            const [acct, fxr] = await Promise.all([toss.account(), Promise.race([rate, new Promise(r => setTimeout(() => r(null), 2500).unref())])]); // and the card does not wait long for it
            const fx = Number.isFinite(fxr) && fxr > 0 ? fxr : null; // dollar-won, for the won totals of the charts (Toss's own totals never mix currencies)
            assetLog?.record(acct, fx).catch(() => {}); // one point a day for the 자산 추이 chart; a failed write never breaks the card
            return json(res, 200, { available: true, ok: true, ...acct, fx });
          }
          if (part === 'history') { // dates and totals only, this computer's page only; without a saved key nothing is shown (the file itself stays until "기록 지우기")
            const has = (await toss.status().catch(() => ({ hasKey: false }))).hasKey;
            return json(res, 200, { available: true, ok: true, points: has && assetLog ? await assetLog.points() : [] });
          }
          if (part === 'flow') return json(res, 200, { available: true, ok: true, ...(await toss.flow()) });
          if (part === 'market') return json(res, 200, { available: true, ok: true, ...(await toss.market()) });
          if (part === 'candles') return json(res, 200, { available: true, ok: true, ...(await toss.candles({ symbol: url.searchParams.get('symbol') ?? '', interval: url.searchParams.get('interval') ?? '1d', count: /^\d{1,3}$/.test(url.searchParams.get('count') ?? '') ? Number(url.searchParams.get('count')) : 100 })) });
          if (part === 'backtest') { // moving-average crossover on Toss's daily bars: past data only, nothing is ordered and nothing of the account is read
            const num = (k, d) => { const v = url.searchParams.get(k); return v === null || v === '' ? d : /^\d{1,4}(\.\d{1,2})?$/.test(v) ? Number(v) : NaN; };
            const settings = { short: num('short', 20), long: num('long', 60), costBp: num('costBp', 15) };
            try { checkSettings(settings); } catch (e) { return json(res, 200, { available: true, ok: false, kind: 'other', error: e.message }); } // a bad setting costs no Toss call
            const h = await toss.dailyHistory({ symbol: url.searchParams.get('symbol') ?? '' });
            try { return json(res, 200, { available: true, ok: true, symbol: h.symbol, currency: h.currency, partial: h.partial === true, ...backtest(h.candles.map(c => ({ t: c.t, c: c.c })), settings) }); }
            catch (e) { return json(res, 200, { available: true, ok: false, kind: 'other', error: e.message }); } // a bad setting or too little history: a plain sentence, not a crash
          }
          if (part === 'levels') { // rule-based entry / stop / range lines on Toss's daily bars: market data only, nothing of the account is read and nothing is ordered
            const h = await toss.dailyHistory({ symbol: url.searchParams.get('symbol') ?? '' });
            try { return json(res, 200, { available: true, ok: true, symbol: h.symbol, currency: h.currency, partial: h.partial === true, ...computeLevels(h.candles), chart: chartData(h.candles, Infinity), ...viewOverlays(h.candles), weekly: (w => ({ chart: chartData(w, Infinity), ...viewOverlays(w) }))(weeklyRows(h.candles)) }); }
            catch (e) { return json(res, 200, { available: true, ok: false, kind: 'other', error: e.message }); } // too little history: a plain sentence, not a crash
          }
          if (part === 'styles') { // well-known investors' published price / volume rules checked on Toss's daily bars: market data only, nothing of the account is read and nothing is ordered
            const h = await toss.dailyHistory({ symbol: url.searchParams.get('symbol') ?? '' });
            try { return json(res, 200, { available: true, ok: true, symbol: h.symbol, currency: h.currency, partial: h.partial === true, ...computeStyles(h.candles) }); }
            catch (e) { return json(res, 200, { available: true, ok: false, kind: 'other', error: e.message }); }
          }
          if (part === 'insight') {
            // my Korean holdings and the Order-Flow-Board's lists against Toss's investor ranking. Only flow rows are returned: nothing of the holdings but which names matched.
            const cfg = await readConfig(cfgFile);
            const [flow, acct, board] = await Promise.allSettled([toss.flow(), toss.account(), boardHighlights(safeBoardUrl(cfg.boardUrl || env.JARVIS_BOARD, port), fetchFn)]);
            if (flow.status === 'rejected') throw flow.reason; // without the ranking there is nothing to compare
            if (!['foreigner', 'institution', 'individual'].some(k => flow.value.investors?.[k])) return json(res, 200, { available: true, ok: false, kind: 'partial', error: '토스에서 투자자별 수급 순위를 받지 못했습니다. 잠시 뒤 다시 시도합니다' }); // not "nothing matched": the ranking itself is missing
            const at = flow.value.investors?.foreigner?.at ?? flow.value.investors?.institution?.at ?? null;
            return json(res, 200, { available: true, ok: true, at, holdings: acct.status === 'fulfilled' ? holdingsFlow(acct.value, flow.value) : null, board: boardVsToss(board.status === 'fulfilled' ? board.value : null, flow.value) });
          }
          if (part === 'live') {
            // the symbols come from the account's holdings and the watch list in settings; the account's own number never leaves toss.mjs
            const acct = await toss.account();
            const cfg = await readConfig(cfgFile);
            const held = acct.items.map(i => ({ s: i.symbol, kr: i.market ? i.market === 'KR' : isKrSymbol(i.symbol) }));
            const kr = [...new Set([...held.filter(h => h.kr).map(h => h.s), ...cleanStocks(cfg.watchKr ?? [])])];
            const us = held.filter(h => !h.kr).map(h => h.s);
            return json(res, 200, { available: true, ok: true, now: now(), ...(await toss.liveView({ kr, us, book: kr.slice(0, 10), seq: acct.accountSeq })) });
          }
        } catch (e) { return json(res, 200, { available: true, ...tossFailure(e) }); }
        return json(res, 404, { error: '없는 주소입니다' });
      }

      if (url.pathname === '/api/memo' && req.method === 'POST') {
        if (req.headers['x-jarvis'] !== '1' || !originOk(req.headers.origin)) return json(res, 403, { error: '허용되지 않은 요청입니다' });
        const cfg = await readConfig(cfgFile);
        const vault = await findVault(cfg.vaultDir, env);
        if (!vault) return json(res, 409, { error: '볼트를 찾지 못했습니다. 설정에서 경로를 알려 주세요' });
        const body = parseObject(await readBody(req));
        const file = await appendMemo(vault, body.text);
        return json(res, 200, { ok: true, file, note: '볼트에 썼습니다. 커밋과 푸시는 승인한 뒤에 합니다.' });
      }

      if (url.pathname === '/api/config' && req.method === 'POST') {
        if (req.headers['x-jarvis'] !== '1' || !originOk(req.headers.origin)) return json(res, 403, { error: '허용되지 않은 요청입니다' });
        const body = parseObject(await readBody(req));
        const result = await serial(async () => {
          const cfg = await readConfig(cfgFile);
          if (typeof body.vaultDir === 'string' && body.vaultDir.trim()) {
            const dir = resolve(body.vaultDir.trim().replace(/^~(?=$|\/)/, homedir()));
            if (!(await isVault(dir))) return { status: 400, error: '그 폴더에 00-Index.md가 없습니다. 볼트(vault) 폴더를 알려 주세요' };
            cfg.vaultDir = dir;
          }
          if (typeof body.boardUrl === 'string' && body.boardUrl.trim()) {
            if (safeBoardUrl(body.boardUrl, port, null) === null) return { status: 400, error: '보드 주소는 http://localhost:포트 형식이어야 하고, 허브 자신의 포트일 수 없습니다' };
            cfg.boardUrl = body.boardUrl.trim();
          }
          if (typeof body.myinvestUrl === 'string' && body.myinvestUrl.trim()) {
            const cleanMi = safeMyInvestUrl(body.myinvestUrl, null);
            if (cleanMi === null) return { status: 400, error: 'MyInvest 주소는 http:// 또는 https:// 형식이어야 하고, 허브 자신의 포트일 수 없습니다' };
            cfg.myinvestUrl = cleanMi;
            miHealthCache = null;
          }
          if (typeof body.tossRelay === 'string' && body.tossRelay.trim()) {
            if (body.tossRelay.trim() === '끄기') { delete cfg.tossRelay; delete cfg.tossRelayToken; }
            else {
              const clean = relayUrl(body.tossRelay);
              if (clean === null) return { status: 400, error: '토스 중계 주소는 http://127.0.0.1:포트 형식이어야 합니다 (SSH 터널의 끝). 끄려면 "끄기"라고 쓰세요' };
              cfg.tossRelay = clean;
            }
          }
          if (typeof body.tossRelayToken === 'string' && body.tossRelayToken.trim()) {
            if (!validRelayToken(body.tossRelayToken)) return { status: 400, error: '토스 중계 토큰은 서버에서 받은 16진수 글자(32자 이상)여야 합니다' };
            cfg.tossRelayToken = body.tossRelayToken.trim();
          }
          let watchKr;
          if (Array.isArray(body.watchKr)) { watchKr = cleanStocks(body.watchKr); cfg.watchKr = watchKr; }
          await writeConfig(cfgFile, cfg);
          return { status: 200, watchKr };
        });
        return result.error ? json(res, result.status, { error: result.error }) : json(res, 200, { ok: true, ...(result.watchKr ? { watchKr: result.watchKr } : {}) });
      }

      if (url.pathname === '/api/update' && req.method === 'POST') {
        if (req.headers['x-jarvis'] !== '1' || !originOk(req.headers.origin)) return json(res, 403, { error: '허용되지 않은 요청입니다' });
        const appRoot = resolve(HERE, '..');
        const candidates = [
          env.JARVIS_REPO,
          appRoot,
          join(homedir(), 'jarvis-hub'),
          join(homedir(), 'Documents', 'GitHub', 'jarvis-hub'),
          join(homedir(), 'Projects', 'jarvis-hub'),
          join(homedir(), 'Desktop', 'jarvis-hub'),
          join(homedir(), 'Jinchaejapchae', 'jarvis-hub'),
        ].filter(Boolean);
        let repoDir = null;
        for (const c of candidates) {
          try {
            const st = await stat(join(c, '.git'));
            if (st.isDirectory() || st.isFile()) { repoDir = c; break; }
          } catch { /* try next */ }
        }
        if (!repoDir) return json(res, 404, { ok: false, error: 'jarvis-hub git 폴더를 찾지 못했습니다' });
        try {
          // Clear macOS app code signature inside repo so git pull never conflicts with local codesign
          const macAppDir = join(repoDir, 'mac-app');
          try {
            for (const entry of await readdir(macAppDir)) {
              if (entry.endsWith('.app')) await rm(join(macAppDir, entry, 'Contents', '_CodeSignature'), { recursive: true, force: true });
            }
          } catch { /* no mac-app folder */ }
          const { stdout = '', stderr = '' } = await execFileAsync('git', ['-C', repoDir, 'pull', '--ff-only', 'origin', 'main'], { timeout: 30_000 });
          const out = stdout.trim();
          const err = stderr.trim();
          const updated = !out.includes('Already up to date');
          // If running from a copied .app bundle outside repoDir, sync updated server/ and web/ files into the running app
          if (resolve(repoDir) !== resolve(appRoot)) {
            for (const sub of ['server', 'web']) {
              await cp(join(repoDir, sub), join(appRoot, sub), { recursive: true, force: true }).catch(() => {});
            }
          }
          const restarting = Boolean((updated || resolve(repoDir) !== resolve(appRoot)) && typeof onRestart === 'function');
          json(res, 200, { ok: true, updated, restarting, stdout: out, stderr: err });
          if (restarting) setTimeout(() => onRestart(), 250);
        } catch (e) {
          return json(res, 500, { ok: false, error: e?.stderr?.trim() || e?.message || '업데이트에 실패했습니다' });
        }
        return;
      }

      if (req.method !== 'GET' && req.method !== 'HEAD') return json(res, 405, { error: '지원하지 않는 요청입니다' });
      if (url.pathname.startsWith('/api/')) return json(res, 404, { error: '없는 주소입니다' });

      let name;
      try {
        name = decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname);
      } catch {
        return json(res, 400, { error: '주소가 올바르지 않습니다' });
      }
      let path = normalize(join(WEB, name));
      if (path !== WEB && !path.startsWith(WEB + sep)) return json(res, 403, { error: 'Forbidden' });
      let data;
      try {
        data = await readFile(path);
      } catch {
        if (extname(name)) return json(res, 404, { error: '없는 파일입니다' }); // /favicon.ico etc.
        path = join(WEB, 'index.html');
        data = await readFile(path);
      }
      res.writeHead(200, { 'content-type': TYPES[extname(path)] ?? 'application/octet-stream', 'cache-control': 'no-store' });
      res.end(req.method === 'HEAD' ? undefined : data);
    } catch (e) {
      const status = e?.status ?? (e instanceof SyntaxError ? 400 : 500);
      json(res, status, { error: status === 500 ? '문제가 생겼습니다. server.log를 확인하세요' : e.message });
      if (status === 500) console.error(e);
    }
  };
}

const isMain = Boolean(process.argv[1]) && (import.meta.url === pathToFileURL(resolve(process.argv[1])).href || /[\\/]server[\\/]index\.mjs$/.test(process.argv[1]) || /[\\/]server\.mjs$/.test(process.argv[1]));
if (isMain) {
  const port = Number(process.env.PORT ?? 5290);
  const cfgFile = configPath();
  const cfg = await readConfig(cfgFile);
  const sup = supportDir(); // one folder for the settings, the board cache, the status files and the status line script
  // The board that ships inside this app (Contents/Resources/app/board). JARVIS_MANAGE_BOARD=0 turns the hosting off.
  const primaryBoard = resolve(HERE, '..', 'board', 'server', 'server.mjs');
  const bundledBoard = resolve(HERE, '..', 'mac-app', '자비스.app', 'Contents', 'Resources', 'app', 'board', 'server', 'server.mjs');
  const boardServerFile = process.env.JARVIS_BOARD_SERVER ?? (existsSync(primaryBoard) ? primaryBoard : bundledBoard);
  const boardHost = new BoardHost({
    serverFile: boardServerFile,
    url: safeBoardUrl(cfg.boardUrl || process.env.JARVIS_BOARD, port),
    cacheDir: join(sup, 'board-cache'),
    logFile: join(sup, 'board.log'),
    enabled: process.env.JARVIS_MANAGE_BOARD !== '0' && cfg.manageBoard !== false,
  });
  // The status line script (it tells the hub how much of the subscription limit is used) lives next to the settings, at a fixed path.
  for (const f of ['statusline.mjs', 'jarvis-claude-setup.mjs']) {
    copyFile(join(HERE, f), join(sup, f)).catch(async () => { await mkdir(sup, { recursive: true }); await copyFile(join(HERE, f), join(sup, f)).catch(() => {}); });
  }
  const usage = new UsageIndex({ dir: claudeDir() });
  const duo = createDuo({ usage: fileUsage(join(sup, 'duo-usage.json')), cap: cfg.duoDailyCap, claudeModel: cfg.duoClaudeModel || 'sonnet', geminiModel: cfg.duoGeminiModel || 'gemini-flash-latest' });
  const dart = createDart({ corpFile: join(sup, 'dart-corp.json'), stocks: async () => (await readConfig(cfgFile)).watchKr });
  const tossLocal = createToss({ keyFile: join(sup, 'toss-key.json'), accountSeq: async () => { const n = (await readConfig(cfgFile)).tossAccountSeq; return Number.isInteger(n) && n > 0 ? n : null; } });
  // with a relay address in the settings, Toss is called from the relay (a computer with a fixed IP) instead of from this one
  const toss = createTossRouter({ local: tossLocal, relayAddress: async () => { const c = await readConfig(cfgFile); return { url: c.tossRelay, token: c.tossRelayToken }; } });
  let server;
  const onRestart = async () => {
    await Promise.race([assetLog.flush(), new Promise(r => setTimeout(r, 800))]); // a value held back by the write throttle is written before the restart
    if (closing) return;
    closing = true;
    duo.cancel();
    await new Promise(r => setTimeout(r, 100));
    await boardHost.stop().catch(() => {});
    server.closeAllConnections?.();
    server.close(() => {
      const child = spawn(process.execPath, process.argv.slice(1), { detached: true, stdio: 'ignore', env: process.env });
      child.unref();
      process.exit(0);
    });
    setTimeout(() => {
      const child = spawn(process.execPath, process.argv.slice(1), { detached: true, stdio: 'ignore', env: process.env });
      child.unref();
      process.exit(0);
    }, 1500).unref();
  };
  const assetLog = createAssetLog({ file: join(sup, 'asset-log.json') }); // totals per day, this computer only (never the vault or git)
  server = createServer(createApp({ port, boardHost, usage, duo, dart, toss, assetLog, onRestart, onShutdown: () => shutdown() }));
  server.listen(port, '127.0.0.1', () => {
    console.log(`자비스 허브  →  http://localhost:${port}`);
    boardHost.start().then(st => console.log(`보드: ${st.mode} (${st.url})`)).catch(e => console.error('보드를 시작하지 못했습니다', e));
  });
  server.on('error', e => { console.error(e.code === 'EADDRINUSE' ? `포트 ${port}이(가) 이미 사용 중입니다` : e); process.exit(1); });
  const watch = setInterval(() => boardHost.check().catch(() => {}), 60_000);
  watch.unref();
  // Stopping the hub stops the board it started (never one started by hand or by the board app).
  let closing = false;
  const shutdown = async () => {
    if (closing) return;
    closing = true;
    setTimeout(() => process.exit(0), 6000).unref(); // never hang on the way out
    await Promise.race([assetLog.flush(), new Promise(r => setTimeout(r, 800))]); // a value held back by the write throttle is written now
    await Promise.race([toss.stopLive(), new Promise(r => setTimeout(r, 800))]); // the relay is told to close its Toss connection, but the hub never waits long
    duo.cancel(); // a run in progress is stopped (its Claude process group is killed) before the hub goes
    await new Promise(r => setTimeout(r, 100));
    await boardHost.stop();
    server.close(() => process.exit(0));
    server.closeAllConnections?.();
    process.exit(0);
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}
