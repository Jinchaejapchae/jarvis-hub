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
let histAt = 0, histPts = null; // the 자산 추이 cache (declared early: the mask switch below can redraw it)
let tossIns = null; // the last 수급 연결 answer (the home summary mentions my names in the ranking)
let tossGen = 0; // bumped when the key is saved or deleted: answers that were already on their way are thrown away

const maskBoxes = [$('toss-mask'), $('tsum-mask')];
const setMask = on => { document.body.classList.toggle('tossmask', on); for (const b of maskBoxes) b.checked = on; if (typeof renderHistory === 'function') renderHistory(); };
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
      msg.textContent = ''; tossGen++; btSeq++; $('tbt-run').disabled = false; $('tbt-meta').textContent = ''; tossHas = true; tossGone = false; showKeyForm(false);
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
  msg.textContent = ''; tossGen++; tossAcct = null; tossLive = null; tossIns = null; tossHas = false; histAt = 0; histPts = null; lastChartKey = ''; candleSeq++; candleSym = null; clear($('tasset-body')); clear($('tcandle-body')); clear($('toss-charts')); clear($('tcandle-sym')); btSeq++; clear($('tbt-body')); $('tbt-meta').textContent = ''; $('tbt-run').disabled = false; $('tasset-meta').textContent = ''; $('tcandle-meta').textContent = ''; $('tcandle-input').value = '';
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
// Toss's { krw, usd } totals never mix the currencies (krw = domestic stocks only, usd = overseas only): add the dollars at the dollar-won rate
const wonOf = (pair, fx) => {
  const krw = pair?.krw, usd = pair?.usd;
  if (!fin(krw)) return { value: null, usd: null, partial: false };
  if (!(fin(usd) && usd !== 0)) return { value: krw, usd: null, partial: false };
  return fx ? { value: krw + usd * fx, usd, partial: false } : { value: krw, usd, partial: true };
};
const holdingRate = (h, live) => {
  const lp = live?.prices?.[h.symbol], price = lp && fin(lp.price) ? lp.price : h.lastPrice;
  return { price, lp, rate: fin(h.avgPrice) && h.avgPrice > 0 && fin(price) ? (price / h.avgPrice - 1) * 100 : fin(h.plRate) ? h.plRate * 100 : null };
};
// 내 계좌 charts: weight by stock (US stocks in won through the account's own total ratio), the Korea/US split, and the return of each holding
let lastChartKey = '';
function renderTossCharts(d, live) {
  const fx = fin(d.fx) && d.fx > 0 ? d.fx : null; // dollar-won from Toss's exchange-rate (Toss's own totals never mix the two currencies)
  const inWon = h => (h.currency === 'USD' || h.market === 'US' ? (fx && fin(h.value) ? h.value * fx : null) : h.value);
  const items = d.items.map(h => ({ label: h.name || h.symbol, value: inWon(h), us: h.currency === 'USD' || h.market === 'US', rate: holdingRate(h, live).rate }));
  const key = JSON.stringify([fx, items.map(x => [x.label, x.value, x.rate])]);
  if (key === lastChartKey) return; // the 3-second live refresh redraws only when a number moved (a hover tooltip survives)
  lastChartKey = key;
  const box = $('toss-charts'); clear(box);
  const left = el('div'); left.append(el('h3', '', '종목별 비중'));
  const named = items.map(x => ({ label: x.label, value: x.value }));
  const { total, slices } = Charts.slices(named);
  left.append(Charts.donut(named, { label: '종목별 비중' }));
  const droppedUs = items.some(x => x.us && x.value === null);
  if (total > 0) {
    const us = items.filter(x => x.us && fin(x.value)).reduce((a, x) => a + x.value, 0);
    const usPct = Math.round(us / total * 100); // the two figures always add up to 100
    if (!droppedUs) left.append(el('p', 'hint', `한국 ${100 - usPct}% · 미국 ${usPct}%${fx ? ` (환율 ${num(fx, 1)})` : ''}`)); // with dollar stocks left out the split would be wrong
    if (!droppedUs && slices[0].frac >= 0.3) left.append(el('p', 'warnline', `${slices[0].label} 한 종목이 ${Math.round(slices[0].frac * 100)}%입니다 (30% 이상이면 알려 드립니다)`));
  }
  if (droppedUs) left.append(el('p', 'hint', '환율을 받지 못해 달러 종목은 비중에서 뺐습니다'));
  const right = el('div'); right.append(el('h3', '', '종목별 수익률 (평균 매수가 대비)'));
  const rows = items.filter(x => fin(x.rate)).map(x => ({ label: x.label, value: x.rate })).sort((a, b) => b.value - a.value);
  right.append(Charts.signedBars(rows.map(r => ({ ...r, text: pct(r.value) })), { label: '종목별 수익률' }));
  box.append(left, right);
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
  const fx = fin(d.fx) && d.fx > 0 ? d.fx : null;
  const sub = w => (w.usd == null ? null : w.partial ? `국내만 · 해외 $${num(w.usd, 2)} 별도` : `해외 $${num(w.usd, 2)} 포함`);
  const vw = wonOf(T.value, fx), pw = wonOf(T.pl, fx), dw = wonOf(T.dayPl, fx);
  tiles.append(
    tile('평가금액', money(vw.value, 'KRW'), sub(vw), '', true),
    tile(pw.partial ? '평가손익 (국내만)' : '평가손익', money(pw.value, 'KRW'), pct(rate), dir(pw.value), true),
    tile(dw.partial ? '오늘 손익 (국내만)' : '오늘 손익', money(dw.value, 'KRW'), pct(drate), dir(dw.value), true),
    tile('매수 가능', money(d.cash?.krw, 'KRW'), fin(d.cash?.usd) && d.cash.usd ? money(d.cash.usd, 'USD') : null, '', true),
  );
  renderTossSummary(d);
  renderTossCharts(d, live);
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
    tossHas = true; tossAcct = d; showKeyForm(false); renderToss(); fillCandleSymbols(); if (view === 'toss') { refreshTossHistory(); if (!$('tcandle-body').querySelector('svg')) refreshTossCandles(); }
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
    const flowMax = g ? Math.max(0, ...[...(g.buy ?? []), ...(g.sell ?? [])].map(r => (fin(r.amount) ? r.amount : 0))) : 0; // one scale for the buy and the sell list of this investor
    if (!g) { col.append(el('div', 'empty', '받지 못함')); box.append(col); continue; }
    for (const [label, rows, cls] of [['순매수 상위', g.buy, 'up'], ['순매도 상위', g.sell, 'down']]) {
      col.append(el('div', 'sub', label));
      const ul = el('ul', 'rows');
      for (const r of rows ?? []) { const li = el('li'); li.append(el('span', 'name', r.name || r.symbol), el('span', `pct ${cls}`, eok(r.amount)), Charts.miniBar(fin(r.amount) && flowMax > 0 ? r.amount / flowMax : 0, cls)); ul.append(li); }
      if (!(rows ?? []).length) ul.append(el('li', 'empty', '—'));
      col.append(ul);
    }
    box.append(col);
  }
  const sl = $('tflow-sectors'); clear(sl);
  const secMax = Math.max(0, ...(f?.sectors ?? []).map(x => (fin(x.changeRate) ? Math.abs(x.changeRate) : 0)));
  for (const s of f?.sectors ?? []) { const li = el('li'); li.append(el('span', 'name', s.name), el('span', `pct ${dir(s.changeRate)}`, pct(fin(s.changeRate) ? s.changeRate * 100 : null))); if (fin(s.changeRate) && s.changeRate !== 0 && secMax > 0) li.append(Charts.miniBar(Math.abs(s.changeRate) / secMax, s.changeRate < 0 ? 'down' : 'up')); if (fin(s.amount)) li.append(el('span', 'meta', `거래대금 ${eok(s.amount)}`)); sl.append(li); }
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
  const fx = fin(d.fx) && d.fx > 0 ? d.fx : null;
  const vw = wonOf(T.value, fx), dw = wonOf(T.dayPl, fx);
  const sub = w => (w.usd == null ? null : w.partial ? `국내만 · 해외 $${num(w.usd, 2)} 별도` : `해외 $${num(w.usd, 2)} 포함`);
  t.append(tile('평가금액', money(vw.value, 'KRW'), sub(vw), '', true),
    tile(dw.partial ? '오늘 손익 (국내만)' : '오늘 손익', money(dw.value, 'KRW'), pct(drate), dir(dw.value), true));
  const ins = tossIns;
  if (ins?.holdings?.held) { const m = ins.holdings.matched; t.append(tile('수급 상위에 든 내 종목', `${m.length}개`, m.length ? m.slice(0, 2).map(x => x.name || x.symbol).join(', ') : null, '', true)); }
  $('tsum-off').hidden = true; $('tsum-body').hidden = false;
  $('tsum-meta').textContent = d.accountType === 'BROKERAGE' ? '종합매매' : '';
}

// 자산 추이: one point a day, kept in a file on this computer by the server
function renderHistory() {
  if (histPts === null) return;
  const masked = document.body.classList.contains('tossmask');
  const box = $('tasset-body'); clear(box);
  box.append(Charts.lineChart(histPts, { label: '총평가금액 추이', fmt: n => `${won(n)}원`, showValues: !masked })); // a hover tooltip would show the exact amount, so it carries only the date while the amounts are hidden
  if (histPts.length >= 2) {
    const a = histPts[0], b = histPts.at(-1), ch = b.v - a.v;
    box.append(el('p', `amt ${ch >= 0 ? 'up' : 'down'}`, `${a.d} → ${b.d}: ${ch >= 0 ? '+' : ''}${won(ch)}원 (${pct((b.v / a.v - 1) * 100)})`));
  }
  $('tasset-meta').textContent = histPts.length ? `${histPts.length}일 기록` : '';
}
async function refreshTossHistory(force = false) {
  if (!tossHas || !tossAcct) return; // no key (or nothing loaded yet): there is nothing to draw
  if (!force && Date.now() - histAt < 5 * 60_000) return;
  const g = tossGen; histAt = Date.now();
  const d = await tossGet('history');
  if (!d || d.ok !== true || g !== tossGen) { histAt = 0; return; }
  histPts = (d.points ?? []).filter(p => fin(p.v));
  renderHistory();
}
$('tasset-clear').addEventListener('click', async () => {
  if (!confirm('이 컴퓨터에 쌓인 자산 추이 기록을 모두 지울까요? (되돌릴 수 없습니다)')) return;
  try { const r = await fetch('/api/toss/history-clear', { method: 'POST', headers: { 'x-jarvis': '1' }, signal: timeout(15000) }); const d = await r.json().catch(() => ({})); if (!(r.ok && d.ok === true)) throw new Error('no'); } catch { $('tasset-meta').textContent = '지우지 못했습니다'; return; }
  histPts = []; histAt = 0; renderHistory();
});
setInterval(() => { if (!document.hidden && view === 'toss' && tossHas) refreshTossHistory(); }, 60_000);

// 종목 차트: candles from Toss (GET /api/v1/candles through this computer's server)
let candleSym = null, candleIv = '1d', candleSeq = 0;
const UNIT_TEXT = { '1m': '1분봉', '3m': '3분봉', '5m': '5분봉', '10m': '10분봉', '15m': '15분봉', '30m': '30분봉', '60m': '60분봉', '1d': '일봉', '1w': '주봉', '1M': '월봉' };
const SYM_OK = /^[A-Za-z0-9.\-]{1,20}$/;
function fillCandleSymbols() {
  const sel = $('tcandle-sym'), keep = candleSym; clear(sel);
  for (const h of tossAcct?.items ?? []) { const o = el('option', '', `${h.name || h.symbol} (${h.symbol})`); o.value = h.symbol; sel.append(o); }
  if (!sel.options.length) { const o = el('option', '', '보유 종목 없음'); o.value = ''; sel.append(o); }
  const ok = [...sel.options].some(o => o.value === keep);
  if (ok) sel.value = keep;
  else if (keep && $('tcandle-input').value) sel.selectedIndex = -1; // a typed symbol is shown: the list selects nothing, so picking any holding fires change
  else candleSym = sel.value || null;
}
async function refreshTossCandles() {
  const sym = candleSym; if (!sym || !SYM_OK.test(sym)) return;
  const my = ++candleSeq, g = tossGen, iv = candleIv;
  const d = await tossGet(`candles?symbol=${encodeURIComponent(sym)}&interval=${iv}&count=100`);
  if (my !== candleSeq || g !== tossGen) return; // a newer choice or a new key: this answer is old
  const box = $('tcandle-body'); clear(box);
  if (!d || d.ok !== true) { box.append(el('div', 'empty', typeof d?.error === 'string' ? d.error : '차트를 받지 못했습니다')); $('tcandle-meta').textContent = ''; return; }
  const cur = d.currency;
  const fmt = n => (cur === 'USD' ? `$${num(n, 2)}` : `${won(n)}원`);
  const isMinute = /^\d+m$/.test(iv); // '1M' (month) has a capital M
  const dateFmt = t => { const ms = Date.parse(t); if (!Number.isFinite(ms)) return '—'; return isMinute ? new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(ms)) : iv === '1M' ? t.slice(0, 7) : t.slice(5, 10); };
  box.append(Charts.candleChart(d.candles, { label: `${sym} ${UNIT_TEXT[iv] ?? iv}`, fmt, dateFmt }));
  const last = d.candles.at(-1), prev = d.candles.at(-2);
  if (last) { // what was really received: when it is fewer than asked, the limit is on Toss's side (it gives only so much history)
    const n = d.candles.length;
    box.append(el('p', 'hint', `받은 기간: ${dateFmt(d.candles[0].t)} ~ ${dateFmt(last.t)} · 봉 ${n}개${n < 100 ? ' (요청 100개보다 적음: 토스가 준 기록이 여기까지입니다)' : ''}`));
  }
  $('tcandle-meta').textContent = last ? `${sym} · 종가 ${fmt(last.c)}${prev ? ` (${pct((last.c / prev.c - 1) * 100)})` : ''}` : '';
}
$('tcandle-sym').addEventListener('change', e => { if (e.target.value) { candleSym = e.target.value; $('tcandle-input').value = ''; refreshTossCandles(); } });
$('tcandle-input').addEventListener('keydown', e => { if (e.key !== 'Enter') return; const v = e.target.value.trim().toUpperCase(); if (SYM_OK.test(v)) { candleSym = v; $('tcandle-sym').selectedIndex = -1; refreshTossCandles(); } else $('tcandle-meta').textContent = '종목 코드는 영문·숫자만 쓸 수 있습니다'; });
for (const b of document.querySelectorAll('#tcandle-units button')) b.addEventListener('click', () => {
  candleIv = b.dataset.iv;
  for (const o of document.querySelectorAll('#tcandle-units button')) { o.classList.toggle('on', o === b); o.setAttribute('aria-pressed', String(o === b)); }
  refreshTossCandles();
});
setInterval(() => { if (!document.hidden && view === 'toss' && tossHas) refreshTossCandles(); }, 60_000);

// 이동평균 백테스트: a read-only calculation on Toss's daily bars (nothing is ordered)
let btSeq = 0;
const btInt = (id, lo, hi, d) => { const v = $(id).value.trim(); const n = Number(v); return v !== '' && Number.isInteger(n) && n >= lo && n <= hi ? n : d === null ? null : d; };
async function runBacktest() {
  const sym = candleSym; const box = $('tbt-body'), meta = $('tbt-meta');
  if (!sym || !SYM_OK.test(sym)) { clear(box); box.append(el('div', 'empty', '위 종목 차트에서 종목을 먼저 고르세요')); return; }
  const s = btInt('tbt-short', 1, 399, null), l = btInt('tbt-long', 2, 400, null), c = btInt('tbt-cost', 0, 1000, null);
  if (s === null || l === null || c === null || s >= l) { clear(box); box.append(el('div', 'empty', '단기는 장기보다 작은 정수(1~399), 장기는 2~400, 비용은 0~1000bp로 넣어 주세요')); return; }
  const my = ++btSeq, g = tossGen; $('tbt-run').disabled = true; meta.textContent = '계산 중…';
  const d = await tossGet(`backtest?symbol=${encodeURIComponent(sym)}&short=${s}&long=${l}&costBp=${c}`);
  if (my !== btSeq || g !== tossGen) return;
  $('tbt-run').disabled = false; clear(box); meta.textContent = '';
  if (!d || d.ok !== true) { box.append(el('div', 'empty', typeof d?.error === 'string' ? d.error : '백테스트를 계산하지 못했습니다')); return; }
  const P = x => (fin(x) ? pct(x * 100) : '—');
  const tb = el('table', 'tbt'); const head = el('tr'); for (const h of ['', '총수익률', '연환산', '최대낙폭']) head.append(el('th', '', h)); tb.append(head);
  for (const [name, k] of [['이동평균 전략', 'strategy'], ['그냥 보유', 'hold']]) { const r = el('tr'); r.append(el('th', '', name)); for (const f of ['total', 'annual', 'maxDrawdown']) r.append(el('td', 'amt', P(d[k][f]))); tb.append(r); }
  box.append(tb);
  box.append(el('p', 'hint', `${sym} · ${d.from} ~ ${d.to} · 일봉 ${d.bars}개 · 단기 ${d.short} / 장기 ${d.long} · 비용 ${d.costBp}bp`));
  box.append(el('p', '', `거래 ${d.trades}회${d.open ? ' (마지막 1건은 아직 보유 중)' : ''} · 승률 ${d.winRate === null ? '—' : `${Math.round(d.winRate * 100)}%`}`));
  const pts = k => d.curve.map(p => ({ d: p.d, v: p[k] }));
  box.append(el('div', 'hint', '이동평균 전략 (시작=1)'), Charts.lineChart(pts('s'), { label: '전략 누적', fmt: n => `${n.toFixed(2)}배` }), el('div', 'hint', '그냥 보유 (시작=1)'), Charts.lineChart(pts('h'), { label: '보유 누적', fmt: n => `${n.toFixed(2)}배` }));
  if (d.partial) box.append(el('p', 'hint', '토스에서 일부 기록만 받았습니다(시간 초과 또는 일부 쪽 실패). 기간이 짧아졌을 수 있으니 잠시 뒤 다시 실행하세요'));
  if (d.bars < 250) box.append(el('p', 'hint', `받은 일봉이 ${d.bars}개뿐이라(약 ${(d.bars / 250).toFixed(1)}년) 결과를 믿기 어렵습니다`));
}
$('tbt-run').addEventListener('click', runBacktest);
