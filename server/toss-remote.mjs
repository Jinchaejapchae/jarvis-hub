// The hub's side of the relay (server/toss-relay.mjs): the same methods as createToss(), answered by the relay over the SSH tunnel.
// It only talks to this computer's own loopback address (the tunnel's end), and every request is signed with the relay token while every
// answer must be signed back: the Toss key typed on the page is sent only after the other end has proved that it is the relay.
import { randomBytes } from 'node:crypto';
import { TossError, relayHash, relayMac, relayMacOk } from './toss.mjs';

/** The only accepted relay address: http://127.0.0.1:PORT or http://localhost:PORT. Returns the clean origin or null. */
export function relayUrl(raw) {
  try {
    const u = new URL(String(raw).trim());
    if (u.protocol !== 'http:' || !['127.0.0.1', 'localhost'].includes(u.hostname) || u.username || u.password || !u.port || (u.pathname !== '/' && u.pathname !== '') || u.search || u.hash) return null;
    return `http://${u.hostname}:${u.port}`;
  } catch { return null; }
}
const KIND = /^[a-z]{2,20}$/;

export const validRelayToken = t => typeof t === 'string' && /^[0-9a-f]{32,128}$/.test(t.trim());

export function createRemoteToss({ base, token, fetchFn = fetch, now = () => Date.now() } = {}) {
  const origin = relayUrl(base);
  if (!origin) throw new Error('중계 주소는 http://127.0.0.1:포트 형식이어야 합니다');
  const tok = typeof token === 'string' ? token.trim() : '';
  async function call(method, path, body, timeoutMs = 25_000) {
    if (!validRelayToken(tok)) throw new TossError('relaytoken', '중계 토큰이 없거나 형식이 맞지 않습니다. 서버의 ~/.config/jarvis-toss/relay-token 내용을 설정의 "토스 중계 토큰"에 넣어 주세요');
    const raw = body ? JSON.stringify(body) : '';
    const nonce = randomBytes(16).toString('hex'), ts = now();
    let res;
    try {
      res = await fetchFn(`${origin}${path}`, { method, redirect: 'error', signal: AbortSignal.timeout(timeoutMs), headers: { 'x-relay-nonce': nonce, 'x-relay-ts': String(ts), 'x-relay-sig': relayMac(tok, method, path, ts, nonce, relayHash(raw)), ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? raw : undefined });
    } catch { throw new TossError('network', '중계 서버에 연결하지 못했습니다. SSH 터널이 켜져 있는지 확인하세요'); }
    let text = '';
    try { text = await res.text(); } catch { /* below */ }
    // the answer must carry the relay's signature, or whatever is listening there is not the relay (or the token is wrong)
    if (text.length > 2_000_000 || !relayMacOk(res.headers.get('x-relay-sig'), relayMac(tok, nonce, res.status, relayHash(text)))) {
      throw new TossError('relaytoken', '중계 서버가 본인임을 증명하지 못했습니다. 토큰이 서버의 것과 같은지, 터널 포트에 다른 프로그램이 없는지 확인하세요');
    }
    let j = null;
    try { j = JSON.parse(text); } catch { /* below */ }
    if (!res.ok || !j || typeof j !== 'object') throw new TossError('network', '중계 서버가 이해할 수 없는 답을 했습니다. 중계 프로그램과 허브 버전을 확인하세요');
    if (j.ok === false) throw new TossError(typeof j.kind === 'string' && KIND.test(j.kind) ? j.kind : 'other', typeof j.error === 'string' ? j.error.slice(0, 300) : '토스증권 정보를 가져오지 못했습니다');
    const { available, ok, ...data } = j; void available; void ok;
    return data;
  }
  return {
    status: () => call('GET', '/status', null, 8_000),
    account: () => call('GET', '/account'), flow: () => call('GET', '/flow'), market: () => call('GET', '/market'),
    candles: args => call('POST', '/candles', { symbol: args?.symbol, interval: args?.interval, count: args?.count }),
    dailyHistory: args => call('POST', '/daily', { symbol: args?.symbol }),
    liveView: args => call('POST', '/live', { kr: args?.kr ?? [], us: args?.us ?? [], book: args?.book ?? [], seq: args?.seq ?? null }, 8_000),
    // the key is sent only after a signed handshake: a stranger on the tunnel port never sees it
    connect: async (id, secret) => { await call('GET', '/status', null, 8_000); await call('POST', '/key', { id, secret }, 40_000); return { connected: true }; },
    forget: async () => { await call('POST', '/forget', {}); },
    lock: () => call('POST', '/lock', {}, 5_000).catch(() => {}),
    stopLive: () => call('POST', '/stop', {}, 3_000).catch(() => {}),
  };
}

/** One object for the hub: the relay when a relay address is saved in the settings, otherwise this computer's own Toss connection.
 *  `relayAddress()` gives { url, token } from the settings. A saved but unusable address is an error, never a silent fall back to this computer. */
export function createTossRouter({ local, relayAddress, fetchFn = fetch }) {
  let remote = null, remoteKey = null;
  const broken = message => { const fail = () => Promise.reject(new TossError('network', message)); return { status: fail, account: fail, flow: fail, market: fail, candles: fail, dailyHistory: fail, liveView: fail, connect: fail, forget: fail, lock() {}, stopLive() {} }; };
  /** { backend, remote } for the current settings; the old relay connection is told to stop when the address changes or is turned off. */
  async function resolve() {
    const cfg = (await relayAddress().catch(() => null)) ?? {};
    const raw = typeof cfg.url === 'string' ? cfg.url.trim() : '';
    if (!raw) { if (remote) { remote.stopLive(); remote = null; remoteKey = null; } return { backend: local, remote: null }; }
    const base = relayUrl(raw);
    if (!base) return { backend: broken('저장된 토스 중계 주소가 올바르지 않습니다. 설정에서 http://127.0.0.1:포트 형식으로 다시 저장하세요'), remote: null };
    const key = `${base}|${cfg.token ?? ''}`;
    if (key !== remoteKey) { if (remote) remote.stopLive(); local.stopLive(); remote = createRemoteToss({ base, token: cfg.token, fetchFn }); remoteKey = key; }
    return { backend: remote, remote };
  }
  const pass = name => async (...a) => (await resolve()).backend[name](...a);
  return {
    status: pass('status'), account: pass('account'), flow: pass('flow'), market: pass('market'), candles: pass('candles'), dailyHistory: pass('dailyHistory'), liveView: pass('liveView'),
    connect: pass('connect'), forget: pass('forget'),
    // logout and shutdown reach the relay even when this hub process has not called it yet
    lock: () => { local.lock(); return resolve().then(r => r.remote?.lock()).catch(() => {}); },
    stopLive: () => { local.stopLive(); return resolve().then(r => r.remote?.stopLive()).catch(() => {}); },
    usingRelay: async () => (await resolve()).remote !== null,
  };
}
