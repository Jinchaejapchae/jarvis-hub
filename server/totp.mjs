// Pure Node.js RFC 6238 TOTP (Google Authenticator compatible, zero external packages).
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

const B32_ALPHA = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function base32Encode(buf) {
  let bits = 0;
  let val = 0;
  let out = '';
  for (const b of buf) {
    val = (val << 8) | b;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      out += B32_ALPHA[(val >>> bits) & 31];
    }
  }
  if (bits > 0) out += B32_ALPHA[(val << (5 - bits)) & 31];
  return out;
}

export function base32Decode(str) {
  const clean = String(str ?? '').toUpperCase().replace(/[^A-Z2-7]/g, '');
  let bits = 0;
  let val = 0;
  const out = [];
  for (const ch of clean) {
    const idx = B32_ALPHA.indexOf(ch);
    if (idx < 0) continue;
    val = (val << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      out.push((val >>> bits) & 0xff);
    }
  }
  return Buffer.from(out);
}

export function generateTotpSecret(bytes = 20) {
  return base32Encode(randomBytes(bytes));
}

export function buildOtpAuthUri({ secret, account = 'JarvisUser', issuer = 'JarvisHub' }) {
  const label = `${encodeURIComponent(issuer)}:${encodeURIComponent(account)}`;
  return `otpauth://totp/${label}?secret=${encodeURIComponent(secret)}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=6&period=30`;
}

export function totpCode(secret, { nowMs = Date.now(), stepSec = 30, digits = 6 } = {}) {
  const key = base32Decode(secret);
  if (!key.length) return null;
  const counter = Math.floor(nowMs / 1000 / stepSec);
  const msg = Buffer.alloc(8);
  msg.writeUInt32BE(Math.floor(counter / 0x100000000), 0);
  msg.writeUInt32BE(counter >>> 0, 4);
  const hmac = createHmac('sha1', key).update(msg).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const codeInt = ((hmac[offset] & 0x7f) << 24)
    | ((hmac[offset + 1] & 0xff) << 16)
    | ((hmac[offset + 2] & 0xff) << 8)
    | (hmac[offset + 3] & 0xff);
  return String(codeInt % (10 ** digits)).padStart(digits, '0');
}

export function verifyTotp(secret, inputCode, { nowMs = Date.now(), stepSec = 30, window = 1 } = {}) {
  const clean = String(inputCode ?? '').replace(/\s+/g, '');
  if (!/^\d{6}$/.test(clean)) return false;
  const a = Buffer.from(clean, 'utf8');
  for (let w = -window; w <= window; w++) {
    const expected = totpCode(secret, { nowMs: nowMs + w * stepSec * 1000, stepSec });
    if (!expected) continue;
    const b = Buffer.from(expected, 'utf8');
    if (a.length === b.length && timingSafeEqual(a, b)) return true;
  }
  return false;
}
