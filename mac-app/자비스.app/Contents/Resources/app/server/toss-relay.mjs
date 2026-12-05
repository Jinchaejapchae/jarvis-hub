// 토스증권 중계 (read-only): a small server for a computer with a FIXED public IP (e.g. the cloud server), because Toss only answers
// registered IPs and a home or phone connection changes its IP. The hub on the Mac talks to this relay through an SSH tunnel; the relay
// is the only program that holds the Toss key and calls Toss.
//  * It listens on 127.0.0.1 only (never on a public address) and is reached through `ssh -L`. The tunnel is the lock.
//  * Every request must be signed with the relay token (HMAC over method, path, time, a one-time nonce and the body), and every answer is
//    signed back: the hub only sends the Toss key to something that proves it knows the token, and nobody else can use the relay.
//    A request with an Origin header (a web page) is refused as well.
//  * It offers exactly what the hub offers (account, flow, market, candles, daily, live, key, forget, lock). All of it is read-only: toss.mjs has no order path.
//  * It copies nothing but toss.mjs and this file: `scp server/toss.mjs server/toss-relay.mjs <server>:~/toss-relay/`.
import { createServer } from 'node:http';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createToss, relayHash, relayMac, relayMacOk, tossFailure } from './toss.mjs';
import { randomBytes } from 'node:crypto';
import { chmod, mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';

const MAX_BODY = 4_000;
const MAX_SKEW_MS = 120_000;
/** The relay token: created once (random, private file), the same text is then put into the hub's settings. */
export async function loadRelayToken(file) {
  try { const t = (await readFile(file, 'utf8')).trim(); if (/^[0-9a-f]{32,128}$/.test(t)) return t; } catch { /* make one */ }
  const t = randomBytes(32).toString('hex');
  await mkdir(dirname(file), { recursive: true, mode: 0o700 });
  await writeFile(file, `${t}\n`, { mode: 0o600 }); await chmod(file, 0o600);
  return t;
}
const readBody = req => new Promise((ok, no) => {
  const parts = []; let size = 0, big = false;
  req.on('data', c => { size += c.length; if (size > MAX_BODY) { big = true; return; } parts.push(c); });
  req.on('end', () => (big ? no(Object.assign(new Error('too big'), { status: 413 })) : ok(Buffer.concat(parts).toString('utf8'))));
  req.on('error', no);
});

/** Builds the request handler. `toss` is a createToss() object. */
export function createRelay({ toss, token, now = () => Date.now() }) {
  if (typeof token !== 'string' || token.length < 32) throw new Error('relay token missing');
  const hostOk = h => typeof h === 'string' && /^(127\.0\.0\.1|localhost):\d{1,5}$/i.test(h); // the Mac end of the tunnel may use another port than the relay
  const seen = new Map(); // nonce -> time: a signed request cannot be played twice
  return async (req, res) => {
    let nonce = null;
    const send = (res, status, body) => {
      const text = JSON.stringify(body);
      const head = { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' };
      if (nonce) head['x-relay-sig'] = relayMac(token, nonce, status, relayHash(text)); // the answer is signed, so the hub knows who answered
      res.writeHead(status, head); res.end(text);
    };
    try {
      if (!hostOk(req.headers.host) || req.headers.origin !== undefined) return send(res, 403, { error: 'forbidden' });
      const path = new URL(req.url, 'http://x').pathname;
      const n = req.headers['x-relay-nonce'], ts = Number(req.headers['x-relay-ts']), sig = req.headers['x-relay-sig'];
      if (typeof n !== 'string' || !/^[0-9a-f]{16,64}$/.test(n) || !Number.isFinite(ts) || Math.abs(now() - ts) > MAX_SKEW_MS || seen.has(n)) return send(res, 403, { error: 'forbidden' });
      const get = { '/status': () => toss.status(), '/account': () => toss.account(), '/flow': () => toss.flow(), '/market': () => toss.market() };
      const post = {
        '/candles': b => toss.candles({ symbol: b.symbol, interval: b.interval, count: b.count }),
        '/daily': b => toss.dailyHistory({ symbol: b.symbol }),
        '/live': b => toss.liveView({ kr: b.kr, us: b.us, book: b.book, seq: b.seq }),
        '/key': async b => { if (typeof b.id !== 'string' || typeof b.secret !== 'string') return null; await toss.connect(b.id.trim(), b.secret.trim()); return {}; },
        '/forget': async () => { await toss.forget(); return {}; },
        '/lock': async () => { toss.lock(); return {}; },
        '/stop': async () => { toss.stopLive(); return {}; },
      };
      const isGet = req.method === 'GET' && get[path], isPost = req.method === 'POST' && post[path];
      let raw = '';
      if (isPost || req.method === 'POST') raw = await readBody(req);
      if (!relayMacOk(sig, relayMac(token, req.method, path, ts, n, relayHash(raw)))) return send(res, 403, { error: 'forbidden' });
      for (const [k, t] of seen) if (now() - t > MAX_SKEW_MS * 2) seen.delete(k);
      if (seen.size > 5000) return send(res, 429, { error: 'busy' });
      seen.set(n, now()); nonce = n; // from here on the answers are signed
      if (!isGet && !isPost) return send(res, 404, { error: 'not found' });
      let body = {};
      if (isPost) { try { body = raw ? JSON.parse(raw) : {}; } catch { return send(res, 400, { error: 'bad json' }); } if (!body || typeof body !== 'object' || Array.isArray(body)) return send(res, 400, { error: 'bad json' }); }
      try {
        const data = isGet ? await get[path]() : await post[path](body);
        if (data === null) return send(res, 400, { error: 'bad request' });
        return send(res, 200, { available: true, ok: true, ...data });
      } catch (e) { return send(res, 200, { available: true, ...tossFailure(e) }); } // never the server's own words
    } catch (e) {
      return send(res, e?.status === 413 ? 413 : 500, { error: e?.status === 413 ? 'too big' : 'server error' });
    }
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number(process.env.TOSS_RELAY_PORT ?? 5291);
  const keyFile = process.env.TOSS_RELAY_KEY_FILE || join(homedir(), '.config', 'jarvis-toss', 'toss-key.json');
  const toss = createToss({ keyFile, accountSeq: async () => (Number.isInteger(Number(process.env.TOSS_ACCOUNT_SEQ)) && Number(process.env.TOSS_ACCOUNT_SEQ) > 0 ? Number(process.env.TOSS_ACCOUNT_SEQ) : null) });
  const tokenFile = process.env.TOSS_RELAY_TOKEN_FILE || join(homedir(), '.config', 'jarvis-toss', 'relay-token');
  const token = await loadRelayToken(tokenFile);
  const server = createServer(createRelay({ toss, token }));
  server.listen(port, '127.0.0.1', () => console.log(`토스 중계  →  127.0.0.1:${port} (SSH 터널로만 접속)\n허브 설정에 넣을 토큰: ${tokenFile} 파일의 내용 (cat 으로 보세요)`));
  const stop = () => { toss.stopLive(); server.close(() => process.exit(0)); setTimeout(() => process.exit(0), 1500).unref(); };
  process.on('SIGTERM', stop); process.on('SIGINT', stop);
}
