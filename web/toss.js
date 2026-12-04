'use strict';
// 토스증권 (read-only): my account, the money flow by investor type, market hours, real-time prices and order alerts.
// Loaded after app.js (it uses that file's helpers: $, el, clear, fin, num, won, pct, dir, timeout).
// Everything here comes from this computer's own server (x-jarvis header). The account is personal: "금액 가리기" blurs the numbers for screen sharing.
const tossGet = async part => { try { const r = await fetch(`/api/toss/${part}`, { cache: 'no-store', headers: { 'x-jarvis': '1' }, signal: timeout(20000) }); return r.ok ? await r.json() : null; } catch { return null; } };
const money = (n, c) => (!fin(n) ? '—' : c === 'USD' ? `$${num(n, 2)}` : `${won(n)}원`);
const eok = n => (fin(n) ? `${Math.round(n / 1e8).toLocaleString('ko-KR')}억` : '—');
const kst = iso => { const t = Date.parse(iso); return Number.isFinite(t) ? new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(t)) : '—'; };
const EVENT_TEXT = { PENDING: '접수', PARTIAL_FILL: '부분 체결', FILL: '체결', CANCELING: '취소 중', CANCELED: '취소됨', REPLACING: '정정 중', REPLACED: '정정됨', REJECTED: '거부됨', CANCEL_REJECTED: '취소 거부', REPLACE_REJECTED: '정정 거부', FILLED: '체결', PARTIAL_FILLED: '부분 체결' };
const SIDE_TEXT = { BUY: '매수', SELL: '매도' };
let tossHas = true, tossGone = false, tossAcct = null, tossLive = null;

try { const on = localStorage.getItem('toss-mask') === '1'; $('toss-mask').checked = on; $('toss').classList.toggle('mask', on); } catch { /* storage unavailable */ }
$('toss-mask').addEventListener('change', e => { $('toss').classList.toggle('mask', e.target.checked); try { localStorage.setItem('toss-mask', e.target.checked ? '1' : '0'); } catch { /* storage unavailable */ } });

function tossOff(prefix, d, fallback) {
  const off = $(`${prefix}-off`);
  off.hidden = false; $(`${prefix}-body`).hidden = true;
  off.textContent = d && d.available === false ? '이 서버에서는 토스증권을 쓸 수 없습니다' : typeof d?.error === 'string' ? d.error : fallback;
  if (d && d.hasKey === false) $('toss-help').open = true;
}
function tile(label, value, sub, cls = '', amt = false) {
  const t = el('div', 'tile');
  t.append(el('div', 'n', label), el('div', `v ${cls}${amt ? ' amt' : ''}`.trim(), value));
  if (sub != null) t.append(el('div', `c ${cls}${amt ? ' amt' : ''}`.trim(), sub));
  return t;
}
function orderLine(o, nameOf) {
  const li = el('li');
  const name = nameOf(o.symbol);
  li.append(el('span', 'name', `${SIDE_TEXT[o.side] ?? ''} ${name}`.trim()), el('span', 'pct flat', EVENT_TEXT[o.event ?? o.status] ?? o.status ?? '—'));
  const px = fin(o.avgFill) && o.avgFill > 0 ? `체결 ${money(o.avgFill, o.currency)}` : fin(o.price) ? money(o.price, o.currency) : '시장가';
  li.append(el('span', 'meta amt', `${fin(o.quantity) ? `${o.quantity.toLocaleString('ko-KR')}주` : '—'} · ${px}${fin(o.filled) && o.filled > 0 ? ` · 체결 ${o.filled}주` : ''}${o.at ? ` · ${kst(o.at)}` : ''}`));
  return li;
}
function renderToss() {
  const d = tossAcct;
  if (!d || d.ok !== true) return;
  const live = tossLive && tossLive.ok ? tossLive : { prices: {}, books: {}, events: [], state: 'off' };
  $('toss-off').hidden = true; $('toss-body').hidden = false;
  $('toss-meta').textContent = d.accountType === 'BROKERAGE' ? '종합매매' : '';
  const T = d.totals ?? {};
  const tiles = $('toss-tiles'); clear(tiles);
  const rate = fin(T.plRate) ? T.plRate * 100 : null, drate = fin(T.dayRate) ? T.dayRate * 100 : null;
  tiles.append(
    tile('평가금액', money(T.value?.krw, 'KRW'), fin(T.value?.usd) && T.value.usd ? money(T.value.usd, 'USD') : null, '', true),
    tile('평가손익', money(T.pl?.krw, 'KRW'), pct(rate), dir(T.pl?.krw), true),
    tile('오늘 손익', money(T.dayPl?.krw, 'KRW'), pct(drate), dir(T.dayPl?.krw), true),
    tile('매수 가능', money(d.cash?.krw, 'KRW'), fin(d.cash?.usd) && d.cash.usd ? money(d.cash.usd, 'USD') : null, '', true),
  );
  const ul = $('toss-rows'); clear(ul);
  const names = {};
  if (!d.items.length) ul.append(el('li', 'empty', '보유 종목이 없습니다'));
  for (const h of d.items) {
    names[h.symbol] = h.name || h.symbol;
    const lp = live.prices?.[h.symbol];
    const price = lp && fin(lp.price) ? lp.price : h.lastPrice;
    const plr = fin(h.avgPrice) && h.avgPrice > 0 && fin(price) ? (price / h.avgPrice - 1) * 100 : fin(h.plRate) ? h.plRate * 100 : null;
    const bk = live.books?.[h.symbol];
    const li = el('li');
    li.append(el('span', 'name', `${h.name || h.symbol} ${h.name ? `(${h.symbol})` : ''}`.trim()), el('span', `pct ${dir(plr)}`, pct(plr)));
    const book = bk && (bk.bid || bk.ask) ? ` · 매수1 ${money(bk.bid?.price, h.currency)} / 매도1 ${money(bk.ask?.price, h.currency)}` : '';
    li.append(el('span', 'meta amt', `${fin(h.quantity) ? h.quantity.toLocaleString('ko-KR') : '—'}주 · 평균 ${money(h.avgPrice, h.currency)} → ${money(price, h.currency)}${lp && live.state === 'open' ? ' (실시간)' : ''} · 평가 ${money(h.value, h.currency)}${book}`));
    ul.append(li);
  }
  const nameOf = s => names[s] ?? s ?? '—';
  const op = $('toss-open'); clear(op);
  if (!d.openOrders?.length) op.append(el('li', 'empty', '미체결 주문이 없습니다'));
  for (const o of d.openOrders ?? []) op.append(orderLine(o, nameOf));
  const ev = $('toss-events'); clear(ev);
  if (!live.events?.length) ev.append(el('li', 'empty', '이번에 켠 뒤로 온 주문 알림이 없습니다'));
  for (const o of live.events ?? []) ev.append(orderLine(o, nameOf));
  const st = live.state === 'open' ? '실시간 연결됨' : live.state === 'connecting' ? '연결 중…' : '';
  $('toss-live-state').textContent = live.problem ? `· ${live.problem}` : st ? `· ${st}` : '';
}
let tossAcctBusy = false, tossLiveBusy = false, tossFlowBusy = false;
async function refreshTossAccount() {
  if (tossAcctBusy) return; tossAcctBusy = true;
  try {
    const d = await tossGet('account');
    if (!d) return; // keeps what is shown
    if (d.ok !== true) { /* a key or IP problem is not fixed by asking every 20 s: the slow retry takes over */ tossHas = d.hasKey !== false && d.available !== false && !['creds', 'ip', 'blocked', 'forbidden', 'revoked', 'auth'].includes(d.kind); if (d.available === false) tossGone = true; tossAcct = null; tossOff('toss', d, '토스증권 정보를 받지 못했습니다'); return; }
    tossHas = true; tossAcct = d; renderToss();
  } finally { tossAcctBusy = false; }
}
async function refreshTossLive() {
  if (tossLiveBusy || !tossAcct) return; tossLiveBusy = true;
  try { const d = await tossGet('live'); if (d && d.ok) { tossLive = d; renderToss(); } } finally { tossLiveBusy = false; }
}
function renderTossFlow(f, m) {
  if ((!f || f.ok !== true) && (!m || m.ok !== true)) { tossOff('tflow', f ?? m, '토스증권 정보를 받지 못했습니다'); return; }
  $('tflow-off').hidden = true; $('tflow-body').hidden = false;
  const tiles = $('tflow-tiles'); clear(tiles);
  for (const x of f?.indices ?? []) tiles.append(tile(x.symbol, num(x.price, 2), null));
  if (m?.ok) {
    if (m.fx && fin(m.fx.rate)) tiles.append(tile('원/달러', num(m.fx.rate, 1), m.fx.change === 'UP' ? '▲ 상승' : m.fx.change === 'DOWN' ? '▼ 하락' : null, m.fx.change === 'UP' ? 'up' : m.fx.change === 'DOWN' ? 'down' : ''));
    const sess = (label, s) => s && tiles.append(tile(label, s.state, s.state === '닫힘' && s.nextAt ? `다음 ${s.nextName ?? '개장'} ${kst(s.nextAt)}` : null, s.state === '닫힘' ? 'flat' : 'up'));
    sess('한국 장', m.kr); sess('미국 장', m.us);
  }
  const box = $('tflow-inv'); clear(box);
  const NAMES = { foreigner: '외국인', institution: '기관', individual: '개인' };
  for (const k of ['foreigner', 'institution', 'individual']) {
    const g = f?.investors?.[k];
    const col = el('div'); col.append(el('h3', '', NAMES[k]));
    if (!g) { col.append(el('div', 'empty', '받지 못함')); box.append(col); continue; }
    for (const [label, rows, cls] of [['순매수 상위', g.buy, 'up'], ['순매도 상위', g.sell, 'down']]) {
      col.append(el('div', 'sub', label));
      const ul = el('ul', 'rows');
      for (const r of rows ?? []) { const li = el('li'); li.append(el('span', 'name', r.name || r.symbol), el('span', `pct ${cls}`, eok(r.amount))); ul.append(li); }
      if (!(rows ?? []).length) ul.append(el('li', 'empty', '—'));
      col.append(ul);
    }
    box.append(col);
  }
  const sl = $('tflow-sectors'); clear(sl);
  for (const s of f?.sectors ?? []) { const li = el('li'); li.append(el('span', 'name', s.name), el('span', `pct ${dir(s.changeRate)}`, pct(fin(s.changeRate) ? s.changeRate * 100 : null))); if (fin(s.amount)) li.append(el('span', 'meta', `거래대금 ${eok(s.amount)}`)); sl.append(li); }
  if (!(f?.sectors ?? []).length) sl.append(el('li', 'empty', '업종 정보를 받지 못했습니다'));
  const at = f?.investors?.foreigner?.at;
  $('tflow-meta').textContent = at ? `기준 ${kst(at)}` : '';
}
async function refreshTossFlow() {
  if (tossFlowBusy) return; tossFlowBusy = true;
  try { const [f, m] = await Promise.all([tossGet('flow'), tossGet('market')]); if (f || m) renderTossFlow(f, m); } finally { tossFlowBusy = false; }
}
setInterval(() => { if (!document.hidden && tossHas) refreshTossAccount(); }, 20_000);
setInterval(() => { if (!document.hidden && tossHas && tossAcct) refreshTossLive(); }, 3_000);
setInterval(() => { if (!document.hidden && tossHas) refreshTossFlow(); }, 60_000);
setInterval(() => { if (!document.hidden && !tossHas && !tossGone) { tossHas = true; refreshTossAccount(); refreshTossFlow(); } }, 120_000); // no key yet: look again now and then
refreshTossAccount().then(refreshTossLive);
refreshTossFlow();
