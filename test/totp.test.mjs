import { test } from 'node:test';
import assert from 'node:assert/strict';
import { base32Decode, base32Encode, buildOtpAuthUri, generateTotpSecret, totpCode, verifyTotp } from '../server/totp.mjs';

test('base32 encode/decode round-trip and RFC 6238 SHA1 test vector', () => {
  const raw = Buffer.from('12345678901234567890', 'utf8');
  const b32 = base32Encode(raw);
  assert.equal(b32, 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ');
  assert.deepEqual(base32Decode(b32), raw);
  // RFC 6238 Appendix B: T = 59s -> 94287082 (8 digits) -> last 6 digits = 287082
  assert.equal(totpCode(b32, { nowMs: 59_000, stepSec: 30, digits: 6 }), '287082');
});

test('verifyTotp accepts current and +-1 window step and rejects wrong/malformed codes', () => {
  const secret = generateTotpSecret();
  assert.match(secret, /^[A-Z2-7]{32}$/);
  const t0 = 1_700_000_000_000;
  const codeNow = totpCode(secret, { nowMs: t0 });
  const codePrev = totpCode(secret, { nowMs: t0 - 30_000 });
  const codeFar = totpCode(secret, { nowMs: t0 - 120_000 });
  assert.equal(verifyTotp(secret, codeNow, { nowMs: t0 }), true);
  assert.equal(verifyTotp(secret, codePrev, { nowMs: t0 }), true);
  assert.equal(verifyTotp(secret, codeFar, { nowMs: t0 }), false);
  assert.equal(verifyTotp(secret, '00000', { nowMs: t0 }), false);
  assert.equal(verifyTotp(secret, 'abcdef', { nowMs: t0 }), false);
  assert.match(buildOtpAuthUri({ secret }), /^otpauth:\/\/totp\/JarvisHub:JarvisUser\?secret=[A-Z2-7]+&issuer=JarvisHub/);
});

test('HTTP auth flow: setup -> 401 when unauthenticated -> login with TOTP -> logout blocks /api/hub again', async t => {
  const { createServer } = await import('node:http');
  const { mkdtemp, rm } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { createApp } = await import('../server/index.mjs');

  const dir = await mkdtemp(join(tmpdir(), 'jarvis-totp-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const fixedNow = 1_700_000_000_000;
  let shutdownCalled = false;
  const srv = createServer((req, res) => handler(req, res));
  let handler;
  await new Promise(ok => srv.listen(0, '127.0.0.1', ok));
  const port = srv.address().port;
  t.after(() => srv.close());
  handler = createApp({
    port,
    env: { JARVIS_HOME: dir },
    now: () => fixedNow,
    fetchFn: async () => new Response('{}', { status: 200 }),
    onShutdown: () => { shutdownCalled = true; },
  });
  const base = `http://127.0.0.1:${port}`;
  const hdr = { 'content-type': 'application/json', 'x-jarvis': '1' };

  // 1. Start setup & confirm with valid code
  const s1 = await (await fetch(`${base}/api/auth/setup/start`, { method: 'POST', headers: hdr, body: '{}' })).json();
  assert.equal(s1.ok, true);
  const code = totpCode(s1.secret, { nowMs: fixedNow });
  const c1 = await fetch(`${base}/api/auth/setup/confirm`, { method: 'POST', headers: hdr, body: JSON.stringify({ code }) });
  assert.equal(c1.status, 200);

  // 2. Without cookie, /api/hub must return 401 (blocking vault + MyInvest URL)
  const unauth = await fetch(`${base}/api/hub`);
  assert.equal(unauth.status, 401);

  // 3. Login with valid TOTP code succeeds and sets HttpOnly session cookie
  const loginRes = await fetch(`${base}/api/auth/login`, { method: 'POST', headers: hdr, body: JSON.stringify({ code }) });
  assert.equal(loginRes.status, 200);
  const cookie = loginRes.headers.get('set-cookie');
  assert.match(cookie, /jarvis_sess=/);
  assert.match(cookie, /HttpOnly/);

  // 4. With session cookie, /api/hub returns 200
  const authed = await fetch(`${base}/api/hub`, { headers: { cookie: cookie.split(';')[0] } });
  assert.equal(authed.status, 200);

  // 5. Logout invalidates session and triggers server shutdown
  const outRes = await fetch(`${base}/api/auth/logout`, {
    method: 'POST',
    headers: { ...hdr, cookie: cookie.split(';')[0] },
    body: JSON.stringify({ stopServer: true }),
  });
  assert.equal(outRes.status, 200);
  const afterLogout = await fetch(`${base}/api/hub`, { headers: { cookie: cookie.split(';')[0] } });
  assert.equal(afterLogout.status, 401);
  await new Promise(ok => setTimeout(ok, 260));
  assert.equal(shutdownCalled, true);
});
