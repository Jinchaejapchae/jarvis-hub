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
let tossIns = null; // the last 수급 연결 answer (the home summary mentions my names in the ranking)
let tossGen = 0; // bumped when the key is saved or deleted: answers that were already on their way are thrown away

const maskBoxes = [$('toss-mask'), $('tsum-mask')];
const setMask = on => { document.body.classList.toggle('tossmask', on); for (const b of maskBoxes) b.checked = on; };
try { setMask(localStorage.getItem('toss-mask') === '1'); } catch { /* storage unavailable */ }
for (const b of maskBoxes) b.addEventListener('change', e => { setMask(e.target.checked); try { localStorage.setItem('toss-mask', e.target.checked ? '1' : '0'); } catch { /* storage unavailable */ } });

function tossOff(prefix, d, fallback) {
  const off = $(`${prefix}-off`);
  off.hidden = false; $(`${prefix}-body`).hidden = true;
  if (prefix === 'toss') { const so = $('tsum-off'); so.hidden = false; $('tsum-body').hidden = true; so.textContent = d && d.available === false ? '이 서버에서는 토스증권을 쓸 수 없습니다' : typeof d?.error === 'string' ? d.error : fallback; so.textContent += ' · 토스증권 탭에서 확인하세요'; clear($('tsum-tiles')); $('tsum-meta').textContent = ''; }
  off.textContent = d && d.available === false ? '이 서버에서는 토스증권을 쓸 수 없습니다' : typeof d?.error === 'string' ? d.error : fallback;
  if (d && d.available !== false) showKeyForm(d.hasKey === false || d.kind === 'creds'); // no key, or Toss refused the saved one: ask again; otherwise never
}
// The key form exists only until a key is saved: once Toss accepted it, the fields are gone and nothing about the key is shown again.
function showKeyForm(on) {
  $('toss-help').hidden = !on; if (on) $('toss-help').open = true;
  $('toss-saved').hidden = on;
}
$('toss-keyform').addEventListener('submit', async e => {
  e.preventDefault();
  const idEl = $('toss-key-id'), secEl = $('toss-key-secret'), msg = $('toss-key-msg'), go = $('toss-key-go');
  const id = idEl.value.trim(), secret = secEl.value.trim();
  idEl.value = ''; secEl.value = ''; // the page does not keep the key
  go.disabled = true; msg.textContent = '토스에 접속해 확인하는 중…';
  try {
    const r = await fetch('/api/toss/key', { method: 'POST', headers: { 'content-type': 'application/json', 'x-jarvis': '1' }, body: JSON.stringify({ id, secret }), signal: timeout(30000) });
    const d = await r.json().catch(() => ({}));
    if (r.ok && d.ok === true) {
      msg.textContent = ''; tossGen++; tossHas = true; tossGone = false; showKeyForm(false);
      refreshTossAccount().then(refreshTossLive); refreshTossFlow(); refreshTossInsight();
    } else msg.textContent = typeof d.error === 'string' ? d.error : '연결하지 못했습니다';
  } catch { msg.textContent = '서버에 연결하지 못했습니다. 허브가 켜져 있는지 확인하세요'; }
  finally { go.disabled = false; }
});
$('toss-forget').addEventListener('click', async () => {
  if (!confirm('저장된 토스증권 키를 이 컴퓨터에서 삭제할까요? (토스 쪽 키는 그대로이니, 폐기는 토스증권에서 하세요)')) return;
  const msg = $('toss-saved-msg'); msg.textContent = '지우는 중…';
  let d = {}, ok = false;
  try { const r = await fetch('/api/toss/forget', { method: 'POST', headers: { 'x-jarvis': '1' }, signal: timeout(30000) }); d = await r.json().catch(() => ({})); ok = r.ok && d.ok === true; } catch { /* shown below */ }
  if (!ok) { msg.textContent = typeof d.error === 'string' ? d.error : '삭제하지 못했습니다. 허브가 켜져 있는지, 로그인(OTP)이 풀리지 않았는지 확인하세요'; return; } // the key is still saved: the page keeps saying so
  msg.textContent = ''; tossGen++; tossAcct = null; tossLive = null; tossIns = null; tossHas = false;
  tossOff('toss', { hasKey: false }, '토스증권 키가 없습니다'); tossOff('tflow', { hasKey: false }, '토스증권 키가 없습니다'); tossOff('tins', { hasKey: false }, '토스증권 키가 없습니다');
});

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
  renderTossSummary(d);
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
let acctBusy = -1, liveBusy = -1, flowBusy = -1; // the generation a request belongs to
async function refreshTossAccount() {
  const g = tossGen; if (acctBusy === g) return; acctBusy = g;
  try {
    const d = await tossGet('account');
    if (g !== tossGen) return; // the key changed while it was on its way
    if (!d) { tossAcct = null; tossOff('toss', null, '토스증권 정보를 받지 못했습니다'); return; } // the next poll tries again (tossHas stays on)
    if (d.ok !== true) { /* a key or IP problem is not fixed by asking every 20 s: the slow retry takes over */ tossHas = d.hasKey !== false && d.available !== false && !['creds', 'ip', 'blocked', 'forbidden', 'revoked', 'auth', 'relaytoken'].includes(d.kind); if (d.available === false) tossGone = true; tossAcct = null; tossOff('toss', d, '토스증권 정보를 받지 못했습니다'); return; }
    tossHas = true; tossAcct = d; showKeyForm(false); renderToss();
  } finally { if (acctBusy === g) acctBusy = -1; }
}
async function refreshTossLive() {
  const g = tossGen; if (liveBusy === g || !tossAcct) return; liveBusy = g;
  try { const d = await tossGet('live'); if (d && d.ok && g === tossGen) { tossLive = d; renderToss(); } } finally { if (liveBusy === g) liveBusy = -1; }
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
  const g = tossGen; if (flowBusy === g) return; flowBusy = g;
  try { const [f, m] = await Promise.all([tossGet('flow'), tossGet('market')]); if ((f || m) && g === tossGen) renderTossFlow(f, m); } finally { if (flowBusy === g) flowBusy = -1; }
}
setInterval(() => { if (!document.hidden && tossHas) refreshTossAccount(); }, 20_000);
setInterval(() => { if (!document.hidden && view === 'toss' && tossHas && tossAcct) refreshTossLive(); }, 3_000);
setInterval(() => { if (!document.hidden && view === 'toss' && tossHas) refreshTossFlow(); }, 60_000);
setInterval(() => { if (!document.hidden && !tossHas && !tossGone) { tossHas = true; refreshTossAccount(); refreshTossFlow(); refreshTossInsight(); } }, 120_000); // no key yet: look again now and then
refreshTossAccount().then(refreshTossLive);
refreshTossFlow();

// 수급 연결: my holdings and the Order-Flow-Board against Toss's investor ranking (computed on this computer's server)
function flowText(f) { return `${f.who} ${f.side === 'buy' ? '순매수' : '순매도'}${f.rank ? ` ${f.rank}위` : ''}${fin(f.amount) ? ` ${eok(f.amount)}` : ''}`; }
function insRow(r, extra, cls) {
  const li = el('li'); li.append(el('span', 'name', r.name || r.symbol));
  const buys = (r.flows ?? []).filter(f => f.side === 'buy').length, sells = (r.flows ?? []).length - buys;
  li.append(el('span', `pct ${cls ?? (buys > sells ? 'up' : sells > buys ? 'down' : '')}`.trim(), extra ?? ''));
  li.append(el('span', 'meta', (r.flows ?? []).map(flowText).join(' · ') || '토스 상위 목록에 없음'));
  return li;
}
function renderTossInsight(d) {
  if (!d || d.ok !== true) { tossOff('tins', d, '수급 연결 정보를 받지 못했습니다'); return; }
  $('tins-off').hidden = true; $('tins-body').hidden = false;
  const held = $('tins-held'); clear(held);
  if (!d.holdings) held.append(el('li', 'empty', '보유 종목을 받지 못했습니다'));
  else if (!d.holdings.held) held.append(el('li', 'empty', '보유한 한국 종목이 없습니다'));
  else if (!d.holdings.matched.length) held.append(el('li', 'empty', `보유 ${d.holdings.held}종목 중 오늘 수급 상위(투자자별 순매수·순매도 각 최대 5개)에 든 종목이 없습니다`));
  else for (const r of d.holdings.matched) held.append(insRow(r));
  const box = $('tins-board'); clear(box);
  const b = d.board;
  if (!b || b.running !== true) { const c = el('div', 'empty', '오더플로우 보드가 꺼져 있어 비교하지 못했습니다'); box.append(c); }
  else {
    for (const [title, list, empty] of [['같은 방향', b.agree, '없음'], ['엇갈림', b.conflict, '없음'], ['보드에만 있음', b.boardOnly, '없음'], ['토스에만 있음 (외국인·기관)', b.tossOnly, '없음']]) {
      const col = el('div'); col.append(el('h3', '', title));
      const ul = el('ul', 'rows');
      for (const r of list ?? []) ul.append(insRow(r, r.board ? `보드 ${r.board}${r.mixed ? ' · 혼재' : ''}` : '', r.board === '매집' ? 'up' : r.board === '분산' ? 'down' : ''));
      if (!(list ?? []).length) ul.append(el('li', 'empty', empty));
      col.append(ul); box.append(col);
    }
  }
  $('tins-meta').textContent = d.at ? `토스 기준 ${kst(d.at)}` : '';
}
let insBusy = -1;
async function refreshTossInsight() {
  const g = tossGen; if (insBusy === g) return; insBusy = g;
  try { const d = await tossGet('insight'); if (d && g === tossGen) { tossIns = d.ok === true ? d : null; renderTossInsight(d); if (tossAcct) renderTossSummary(tossAcct); } } finally { if (insBusy === g) insBusy = -1; }
}
setInterval(() => { if (!document.hidden && tossHas) refreshTossInsight(); }, 60_000);
refreshTossInsight();

// Home: one line about the account (the details live on the 토스증권 tab). The amounts blur with the same "금액 가리기" switch.
function renderTossSummary(d) {
  const T = d.totals ?? {};
  const t = $('tsum-tiles'); clear(t);
  const drate = fin(T.dayRate) ? T.dayRate * 100 : null;
  t.append(tile('평가금액', money(T.value?.krw, 'KRW'), null, '', true), tile('오늘 손익', money(T.dayPl?.krw, 'KRW'), pct(drate), dir(T.dayPl?.krw), true));
  const ins = tossIns;
  if (ins?.holdings?.held) { const m = ins.holdings.matched; t.append(tile('수급 상위에 든 내 종목', `${m.length}개`, m.length ? m.slice(0, 2).map(x => x.name || x.symbol).join(', ') : null, '', true)); }
  $('tsum-off').hidden = true; $('tsum-body').hidden = false;
  $('tsum-meta').textContent = d.accountType === 'BROKERAGE' ? '종합매매' : '';
}
