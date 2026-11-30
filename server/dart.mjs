// Korean disclosures (DART OpenAPI, run by the Financial Supervisory Service). Read-only: lists recent filings for the stocks in config.
// The key lives only in the macOS Keychain (service "jarvis-dart"); it goes only to opendart.fss.or.kr, in the query string DART requires.
import { execFile } from 'node:child_process';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { inflateRawSync } from 'node:zlib';

export const DART_KEYCHAIN_SERVICE = 'jarvis-dart';
const BASE = 'https://opendart.fss.or.kr/api';
const MAX_ZIP = 20 * 1024 * 1024;
const MAX_XML = 80 * 1024 * 1024;
const CORP_TTL_MS = 7 * 24 * 3600 * 1000;
const MAX_STOCKS = 20;

/** DART's own message for each status code, in plain words (never the raw server text). */
export function dartProblem(status) {
  if (status === '010' || status === '011' || status === '901') return 'DART 키가 맞지 않거나 사용할 수 없습니다';
  if (status === '020') return 'DART 하루 요청 한도에 걸렸습니다. 내일 다시 하세요';
  if (status === '013') return '조회된 공시가 없습니다';
  if (status === '800') return 'DART가 점검 중입니다. 잠시 뒤에 다시 하세요';
  return `DART가 답하지 못했습니다 (${/^\d{3}$/.test(String(status)) ? status : '알 수 없음'})`;
}

// ---- the key (Keychain) ----
const sec = (args, timeout = 5000) => new Promise(res => execFile('security', args, { timeout }, (err, stdout) => res(err ? null : String(stdout))));
export const keychainHas = async (platform = process.platform) => (platform === 'darwin' ? (await sec(['find-generic-password', '-s', DART_KEYCHAIN_SERVICE])) != null : false);
export const keychainKey = async (platform = process.platform) => {
  if (platform !== 'darwin') return null;
  const key = (await sec(['find-generic-password', '-s', DART_KEYCHAIN_SERVICE, '-w']))?.trim();
  return key && /^[A-Za-z0-9]{20,64}$/.test(key) ? key : null; // DART keys are 40 hex characters
};

// ---- corpCode.zip -> { stock code -> { corp, name } } ----
/** The first file of a zip, read from the central directory (sizes in local headers can be zero). Throws on anything odd. */
export function unzipFirst(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 22 || buf.length > MAX_ZIP) throw new Error('zip');
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 65535); i--) if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error('zip');
  const cd = buf.readUInt32LE(eocd + 16);
  if (cd + 46 > buf.length || buf.readUInt32LE(cd) !== 0x02014b50) throw new Error('zip');
  const method = buf.readUInt16LE(cd + 10);
  const csize = buf.readUInt32LE(cd + 20);
  const lho = buf.readUInt32LE(cd + 42);
  if (lho + 30 > buf.length || buf.readUInt32LE(lho) !== 0x04034b50) throw new Error('zip');
  const start = lho + 30 + buf.readUInt16LE(lho + 26) + buf.readUInt16LE(lho + 28);
  if (start + csize > buf.length) throw new Error('zip');
  const data = buf.subarray(start, start + csize);
  if (method === 0) return data;
  if (method !== 8) throw new Error('zip');
  return inflateRawSync(data, { maxOutputLength: MAX_XML });
}

const unescapeXml = s => s.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'");
/** CORPCODE.xml -> only the listed companies: { '005930': { corp: '00126380', name: '삼성전자' } } */
export function parseCorpXml(xml) {
  const out = {};
  for (const m of String(xml).matchAll(/<list>([\s\S]*?)<\/list>/g)) {
    const f = tag => m[1].match(new RegExp(`<${tag}>([^<]*)</${tag}>`))?.[1]?.trim() ?? '';
    const stock = f('stock_code');
    const corp = f('corp_code');
    if (/^[0-9A-Z]{6}$/.test(stock) && /^\d{8}$/.test(corp)) out[stock] = { corp, name: unescapeXml(f('corp_name')).slice(0, 60) };
  }
  return out;
}

async function loadCorpMap({ file, key, fetchFn, now }) {
  try {
    const o = JSON.parse(await readFile(file, 'utf8'));
    if (o && typeof o.at === 'number' && now - o.at >= 0 && now - o.at < CORP_TTL_MS && o.map && typeof o.map === 'object') {
      const ok = Object.entries(o.map).every(([k, v]) => /^[0-9A-Z]{6}$/.test(k) && /^\d{8}$/.test(v?.corp));
      if (ok) return o.map;
    }
  } catch { /* no usable cache: download */ }
  const r = await fetchFn(`${BASE}/corpCode.xml?crtfc_key=${encodeURIComponent(key)}`, { signal: AbortSignal.timeout(30_000) });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  if (Number(r.headers?.get?.('content-length')) > MAX_ZIP) throw Object.assign(new Error('corp'), { dart: 'zip' });
  const buf = Buffer.from(await r.arrayBuffer());
  let xml;
  try { xml = unzipFirst(buf).toString('utf8'); } catch { // a refused key comes back as a small JSON/XML error instead of a zip
    const status = buf.toString('utf8').match(/<status>(\d+)<\/status>|"status"\s*:\s*"(\d+)"/);
    throw Object.assign(new Error('corp'), { dart: status?.[1] ?? status?.[2] ?? 'zip' });
  }
  const map = parseCorpXml(xml);
  if (!Object.keys(map).length) throw Object.assign(new Error('corp'), { dart: 'zip' });
  await mkdir(dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  await writeFile(tmp, JSON.stringify({ at: now, map }));
  await rename(tmp, file);
  return map;
}

const ymd = d => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d).replaceAll('-', '');
const clean = (s, n) => String(s ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, n);

/** DART list.json -> [{ date, title, filer, url }] (the link goes to DART's own viewer). */
export function parseList(json) {
  if (!json || typeof json !== 'object') return { error: 'DART 답을 읽지 못했습니다' };
  if (json.status && json.status !== '000') {
    if (json.status === '013') return { items: [] };
    return { error: dartProblem(json.status), stop: ['010', '011', '020', '901'].includes(String(json.status)) };
  }
  const items = (Array.isArray(json.list) ? json.list : [])
    .filter(x => /^\d{14}$/.test(String(x?.rcept_no)))
    .map(x => ({ date: /^\d{8}$/.test(String(x.rcept_dt)) ? (d => `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6)}`)(String(x.rcept_dt)) : '', title: clean(x.report_nm, 120), filer: clean(x.flr_nm, 40), url: `https://dart.fss.or.kr/dsaf001/main.do?rcpNo=${x.rcept_no}` }));
  return { items };
}

/**
 * createDart({ keyFn, corpFile, fetchFn, nowFn, stocks }): { status(), disclosures() }.
 * `stocks` is a (possibly async) function returning the 6-digit stock codes to watch (from config), so a change of the list needs no restart.
 */
export function createDart({ keyFn = keychainKey, corpFile, fetchFn = fetch, nowFn = Date.now, stocks = () => [], days = 14, ttlMs = 10 * 60_000 } = {}) {
  let cache = { at: 0, sig: '', data: null };
  let running = null;
  return {
    async status() {
      const list = cleanStocks(await stocks());
      return { available: true, hasKey: Boolean(await keyFn()), stocks: list };
    },
    /** Recent filings per watched stock. Never throws; a problem comes back as { error } with plain words. */
    async disclosures() {
      const list = cleanStocks(await stocks());
      if (!list.length) return { ok: false, stocks: [], error: '볼 종목이 없습니다. 설정의 watchKr에 종목코드(6자리)를 넣어 주세요' };
      const key = await keyFn();
      if (!key) return { ok: false, hasKey: false, stocks: list, error: 'DART 키가 키체인에 없습니다 (아래 안내대로 한 번 넣어 주세요)' };
      const now = nowFn();
      const sig = list.join(',');
      if (cache.data && cache.sig === sig && now - cache.at < ttlMs) return cache.data;
      if (running) return running;
      running = (async () => {
        try {
          const map = await loadCorpMap({ file: corpFile, key, fetchFn, now });
          const bgn = ymd(new Date(now - days * 86400_000));
          const end = ymd(new Date(now));
          const rows = [];
          for (const code of list) { // one at a time: DART is a free public service with a daily limit
            const c = map[code];
            if (!c) { rows.push({ code, name: '', error: '상장 회사 목록에 없는 종목코드입니다' }); continue; }
            try {
              const r = await fetchFn(`${BASE}/list.json?crtfc_key=${encodeURIComponent(key)}&corp_code=${encodeURIComponent(c.corp)}&bgn_de=${bgn}&end_de=${end}&page_count=10`, { signal: AbortSignal.timeout(10_000) });
              if (!r.ok) { rows.push({ code, name: c.name, error: `DART HTTP ${r.status}` }); continue; }
              const { stop, ...p } = parseList(await r.json());
              rows.push({ code, name: c.name, ...p });
              if (stop) { for (const rest of list.slice(rows.length)) rows.push({ code: rest, name: map[rest]?.name ?? '', error: p.error }); break; }
            } catch { rows.push({ code, name: c.name, error: 'DART에 연결하지 못했습니다' }); }
          }
          const data = { ok: true, hasKey: true, stocks: list, days, rows };
          if (rows.some(r => !r.error)) cache = { at: now, sig, data };
          return data;
        } catch (e) {
          return { ok: false, hasKey: true, stocks: list, error: e?.dart ? dartProblem(e.dart) : 'DART에 연결하지 못했습니다' };
        } finally { running = null; }
      })();
      return running;
    },
  };
}

export const cleanStocks = v => [...new Set((Array.isArray(v) ? v : []).map(x => String(x).trim().toUpperCase()).filter(x => /^[0-9A-Z]{6}$/.test(x)))].slice(0, MAX_STOCKS);
