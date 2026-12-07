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
let lvSym = null, lvData = null, lvSeq = 0, lvVer = 0, lvKey = '';
let lvTab = 'chart', lvFitPending = false, lvStyles = null, lvLiveOn = false, lvChart = null, lvSeries = null, lvCh = null, lvRg = null, lvDg = null, lvTc = null, lvPt = null, lvSd = null, lvWeekly = false, lvChK = 5, lvZoomed = false, lvMa = {}, lvLines = [], lvBars = [], lvHz = 'short'; // the chart in the 종목 분석 panel (declared early: the mask switch below redraws its lines) // 종목 분석: the holding that was clicked, the answer for it, and a counter that throws old answers away
let histAt = 0, histPts = null; // the 자산 추이 cache (declared early: the mask switch below can redraw it)
let tossIns = null; // the last 수급 연결 answer (the home summary mentions my names in the ranking)
let tossGen = 0; // bumped when the key is saved or deleted: answers that were already on their way are thrown away

const maskBoxes = [$('toss-mask'), $('tsum-mask')];
const setMask = on => { document.body.classList.toggle('tossmask', on); for (const b of maskBoxes) b.checked = on; if (typeof renderHistory === 'function') renderHistory(); drawLvLines(); };
try { setMask(localStorage.getItem('toss-mask') === '1'); } catch { /* storage unavailable */ }
for (const b of maskBoxes) b.addEventListener('change', e => { setMask(e.target.checked); try { localStorage.setItem('toss-mask', e.target.checked ? '1' : '0'); } catch { /* storage unavailable */ } });

function tossOff(prefix, d, fallback) {
  const off = $(`${prefix}-off`);
  off.hidden = false; $(`${prefix}-body`).hidden = true;
  if (prefix === 'toss') { if (d && (d.available === false || d.hasKey === false || d.kind === 'creds')) closeLevels(); const so = $('tsum-off'); so.hidden = false; $('tsum-body').hidden = true; so.textContent = d && d.available === false ? '이 서버에서는 토스증권을 쓸 수 없습니다' : typeof d?.error === 'string' ? d.error : fallback; so.textContent += ' · 토스증권 탭에서 확인하세요'; clear($('tsum-tiles')); $('tsum-meta').textContent = ''; }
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
  msg.textContent = ''; closeLevels(); tossGen++; tossAcct = null; tossLive = null; tossIns = null; tossHas = false; histAt = 0; histPts = null; lastChartKey = ''; candleSeq++; candleSym = null; clear($('tasset-body')); clear($('tcandle-body')); clear($('toss-charts')); clear($('tcandle-sym')); btSeq++; clear($('tbt-body')); $('tbt-meta').textContent = ''; $('tbt-run').disabled = false; $('tasset-meta').textContent = ''; $('tcandle-meta').textContent = ''; $('tcandle-input').value = '';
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
  const ul = $('toss-rows'), focusSym = document.activeElement?.classList?.contains('namebtn') ? document.activeElement.dataset.sym : null; clear(ul);
  const names = {};
  if (!d.items.length) ul.append(el('li', 'empty', '보유 종목이 없습니다'));
  for (const h of d.items) {
    names[h.symbol] = h.name || h.symbol;
    const lp = live.prices?.[h.symbol];
    const price = lp && fin(lp.price) ? lp.price : h.lastPrice;
    const plr = fin(h.avgPrice) && h.avgPrice > 0 && fin(price) ? (price / h.avgPrice - 1) * 100 : fin(h.plRate) ? h.plRate * 100 : null;
    const bk = live.books?.[h.symbol];
    const li = el('li'), label = `${h.name || h.symbol} ${h.name ? `(${h.symbol})` : ''}`.trim();
    let nameEl = el('span', 'name', label);
    if (SYM_OK.test(h.symbol ?? '')) { // a click on the row (or Enter / Space on the name button) opens its 종목 분석
      li.className = h.symbol === lvSym ? 'pick sel' : 'pick'; li.dataset.sym = h.symbol;
      nameEl = el('button', 'name namebtn', label); nameEl.type = 'button'; nameEl.dataset.sym = h.symbol; nameEl.setAttribute('aria-expanded', String(h.symbol === lvSym)); nameEl.setAttribute('aria-controls', 'tlv-card');
      li.addEventListener('click', () => openLevels(h.symbol));
    }
    li.append(nameEl, el('span', `pct ${dir(plr)}`, pct(plr)));
    const book = bk && (bk.bid || bk.ask) ? ` · 매수1 ${money(bk.bid?.price, h.currency)} / 매도1 ${money(bk.ask?.price, h.currency)}` : '';
    li.append(el('span', 'meta amt', `${fin(h.quantity) ? h.quantity.toLocaleString('ko-KR') : '—'}주 · 평균 ${money(h.avgPrice, h.currency)} → ${money(price, h.currency)}${lp && live.state === 'open' ? ' (실시간)' : ''} · 평가 ${money(h.value, h.currency)}${book}`));
    ul.append(li);
  }
  if (focusSym) ul.querySelector(`button.namebtn[data-sym="${CSS.escape(focusSym)}"]`)?.focus({ preventScroll: true }); // the rows were rebuilt: put the focus back
  const nameOf = s => names[s] ?? s ?? '—';
  const op = $('toss-open'); clear(op);
  if (!d.openOrders?.length) op.append(el('li', 'empty', '미체결 주문이 없습니다'));
  for (const o of d.openOrders ?? []) op.append(orderLine(o, nameOf));
  const ev = $('toss-events'); clear(ev);
  if (!live.events?.length) ev.append(el('li', 'empty', '이번에 켠 뒤로 온 주문 알림이 없습니다'));
  for (const o of live.events ?? []) ev.append(orderLine(o, nameOf));
  const st = live.state === 'open' ? '실시간 연결됨' : live.state === 'connecting' ? '연결 중…' : '';
  $('toss-live-state').textContent = live.problem ? `· ${live.problem}` : st ? `· ${st}` : '';
  updateLvLive(); // the newest price moves today's candle
  if (lvSym) renderLevels(false); // my average price or the live price may have moved: redraw the open 종목 분석 only when a number it shows changed (no new request)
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

// 종목 분석: entry / stop / range lines for three horizons on Toss's daily bars (server/levels.mjs). A calculation by fixed rules: nothing is ordered, and it is not a forecast.
const LV_TREND = { up: '상승 추세', down: '하락 추세', side: '뚜렷한 추세 없음' };
const LV_ENTRY = { in: '진입가: 지금 가격이 눌림 구간(평균 ~ 평균+ATR) 안에 있어 지금 가격이 기준입니다', wait: '진입가: 가격이 평균에서 멀리 올라 있어, 평균 근처로 눌릴 때를 기다리는 가격입니다', reclaim: '진입가: 가격이 평균 아래라서, 종가가 이 가격 위로 회복했을 때를 진입 조건으로 봅니다. 아래 손절가·목표가도 이 가상의 진입가 기준이라 지금 종가보다 위에 있을 수 있습니다' };
const LV_FLOW = { up: '평균이 오르고 가격이 그 위에 있어 상승 흐름입니다. 이 규칙은 평균 근처 눌림에서의 진입을 봅니다.', down: '평균이 내리고 가격이 그 아래에 있어 하락 흐름입니다. 이 규칙에서는 평균을 되찾기 전엔 진입 조건이 아닙니다.', side: '가격과 평균의 방향이 엇갈려 뚜렷한 흐름이 없습니다.' };
const lvMoney = (n, cur) => (!fin(n) ? '—' : cur === 'USD' ? `$${num(n, 2)}` : `${won(n)}원`);
function markLevels(sym) { // which row is open: the highlight and aria-expanded follow lvSym
  for (const li of document.querySelectorAll('#toss-rows li.pick')) li.classList.toggle('sel', li.dataset.sym === sym);
  for (const b of document.querySelectorAll('#toss-rows .namebtn')) b.setAttribute('aria-expanded', String(b.dataset.sym === sym));
}
// tabs inside the 종목 분석 card: 차트 / 기간별 가격선 / 투자자 규칙 (a new stock always opens on the chart)
function setLvTab(tab, focus = false) {
  if (!['chart', 'levels', 'styles'].includes(tab)) tab = 'chart';
  lvTab = tab;
  for (const b of document.querySelectorAll('#tlv-tabs button')) { const on = b.dataset.tab === tab; b.setAttribute('aria-selected', String(on)); b.tabIndex = on ? 0 : -1; if (on && focus) b.focus(); }
  for (const k of ['chart', 'levels', 'styles']) $(`tlp-${k}`).hidden = k !== tab;
  if (tab === 'chart' && lvFitPending && lvChart) { lvFitPending = false; lvChart.timeScale().fitContent(); } // the chart was built while its tab was hidden: it had no width yet
}
for (const b of document.querySelectorAll('#tlv-tabs button')) b.addEventListener('click', () => setLvTab(b.dataset.tab));
$('tlv-tabs').addEventListener('keydown', e => {
  const tabs = [...document.querySelectorAll('#tlv-tabs button')], i = tabs.findIndex(b => b.dataset.tab === lvTab);
  const j = e.key === 'ArrowRight' ? (i + 1) % tabs.length : e.key === 'ArrowLeft' ? (i + tabs.length - 1) % tabs.length : e.key === 'Home' ? 0 : e.key === 'End' ? tabs.length - 1 : -1;
  if (j >= 0) { e.preventDefault(); setLvTab(tabs[j].dataset.tab, true); }
});
function closeLevels() {
  destroyLvChart(); lvSeq++; lvVer++; lvSym = null; lvData = null; lvStyles = null; $('tlv-card').hidden = true; clear($('tlv-body')); clear($('tlv-styles')); $('tlv-meta').textContent = ''; markLevels(null);
}
async function openLevels(sym) {
  if (!SYM_OK.test(sym ?? '')) return;
  const my = ++lvSeq, g = tossGen; destroyLvChart(); setLvTab('chart'); lvSym = sym; lvData = null; lvVer++; // another stock: its chart is gone until its own bars arrive
  lvStyles = null; clear($('tlv-styles'));
  markLevels(sym); renderLevels();
  $('tlv-card').scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  const q = encodeURIComponent(sym), pl = tossGet(`levels?symbol=${q}`), ps = tossGet(`styles?symbol=${q}`); // both start now; each is drawn when it arrives
  const d = await pl;
  if (my !== lvSeq) return; // another holding was picked, or the panel was closed
  if (g !== tossGen) { closeLevels(); return; } // the key changed while waiting: the answer is old
  lvData = d ?? { ok: false, error: '분석을 받지 못했습니다' }; lvVer++; if (lvData.ok === true) buildLvChart(lvData); renderLevels();
  const st = await ps;
  if (my !== lvSeq) return;
  if (g !== tossGen) { closeLevels(); return; }
  lvStyles = st ?? { ok: false, error: '투자자 규칙 분석을 받지 못했습니다' }; renderStyles();
}
// 투자자 규칙: published price / volume rules of well-known investors, checked mechanically on this stock's bars. Not what those investors would say.
function renderStyles() {
  const box = $('tlv-styles'); clear(box);
  const d = lvStyles; if (!lvSym || !d) return;
  box.append(el('h3', '', '투자자 규칙 · 구현 규칙으로 점검'));
  box.append(el('p', 'hint', '투자자 본인의 의견이 아닙니다. 이름에 "(구현)"이 붙은 평행 채널 규칙은 유튜브 영상 두 편의 눈으로 긋는 방식을 이 프로그램이 숫자로 정한 것이고, 나머지는 공개된 매매 규칙(가격·거래량으로 계산되는 것만)을 이 종목의 일봉에 기계적으로 대 본 결과입니다. 기준값이 출처마다 다른 규칙은 그렇다고 적었고, 이 투자자들의 방식을 주식에서 독립적으로 다시 검증한 연구는 확인하지 못했습니다(52주 고가 근접도만 학술 논문이 있음).'));
  if (d.ok !== true) { box.append(el('div', 'empty', typeof d.error === 'string' ? d.error : '계산하지 못했습니다')); return; }
  const cur = d.currency ?? tossAcct?.items?.find(x => x.symbol === lvSym)?.currency ?? (/^[0-9][0-9A-Z]{5}$/.test(lvSym) ? 'KRW' : 'USD'), M = n => lvMoney(n, cur);
  box.append(el('p', 'hint', `기준일 ${d.asOf} (토스 일봉의 마지막 봉) · 일봉 ${d.bars}개. 마지막 봉이 장중 봉이면 종가·거래량이 중간값일 수 있습니다.`));
  if (d.partial) box.append(el('p', 'hint', '토스에서 일부 기록만 받았습니다(시간 초과 또는 일부 쪽 실패). 계산이 짧은 기간 기준일 수 있으니 잠시 뒤 다시 눌러 보세요.'));
  for (const s of d.styles) {
    const det = el('details', 'tlvst'), sum = el('summary'); sum.append(el('b', '', s.label));
    if (s.ok === false) { sum.append(el('span', 'badge', '계산 불가')); det.append(sum, el('p', 'hint', s.reason ?? '계산하지 못했습니다')); box.append(det); continue; }
    if (s.key === 'high52') sum.append(el('span', 'badge', `고가 대비 ${num(s.ratio * 100, 1)}%`));
    else sum.append(el('span', s.signal ? 'badge on' : 'badge', s.signal ? '기준일 조건 모두 충족' : `조건 ${s.passed}/${s.of}`));
    det.append(sum); const inner = el('div', 'inner'); det.append(inner);
    inner.append(el('p', 'hint', `출처 수준: ${s.source}`));
    if (s.conds.length) { const ul = el('ul'); for (const c of s.conds) { const li = el('li'); li.append(el('span', c.ok ? 'yes' : 'no', c.ok ? '충족 ' : '미충족 '), document.createTextNode(c.label + (c.detail ? ` (${c.detail})` : ''))); ul.append(li); } inner.append(ul); }
    const L = s.levels ?? {};
    if (s.key === 'turtle20' || s.key === 'turtle55') inner.append(el('p', '', `돌파선(종가가 이 가격을 넘으면 신호) ${M(L.trigger)} · 손절 ${M(L.stop)} (${L.stopFrom === 'close' ? '오늘 종가' : '돌파선'} 기준 − 2×N, N=20일 평균 변동폭 ${M(L.N)}) · 청산선(종가가 이 아래면 청산) ${M(L.exit)}`));
    else if (s.key === 'minervini') inner.append(el('p', '', `이 템플릿은 종목을 고르는 조건이라 진입 가격이 따로 없습니다. 아래 이력은 "조건이 모두 맞는 날 다음 시가에 산다"고 정해서 계산한 것이고(구현 정의), 청산선은 50일 평균 ${M(L.exit)}입니다. 원래 조건에 있는 상대강도 순위는 전 종목 자료가 필요해 뺐습니다.`));
    else if (s.key === 'darvas') inner.append(el('p', '', fin(L.top) ? `${L.broken ? '종가가 넘은 박스' : '지금 박스'}: ${M(L.bottom)} ~ ${M(L.top)} · ${L.broken ? '손절은 이 박스의 하단' : '종가가 상단을 넘으면 신호, 손절은 박스 하단'}` : '지금은 3봉 이상 유지된 직전 60일 고점이 없어 박스가 없습니다'));
    else if (s.key === 'channel5' || s.key === 'channel10') inner.append(el('p', '', fin(L.trigger) ? `지금 채널(스윙 고점 ${L.from} · ${L.to}를 지나는 위쪽 선과 평행한 아래쪽 선), 다음 봉 기준: 위쪽 선 ${M(L.trigger)} · 가운데 ${M(L.mid)} · 아래쪽 선 ${M(L.exit)}. ${L.above ? '오늘 종가는 이미 위쪽 선 위라서 새로 넘은 것이 아니므로 신호가 아닙니다(선 아래로 내려갔다가 다시 넘어야 신호).' : '종가가 위쪽 선을 새로 넘으면 신호'}, 아래쪽 선 아래로 마감하면 청산, 손절 없음. 빗각 영상에는 수치 규칙이 없어 고점 정의·기준은 모두 이 프로그램이 정한 구현이며, 영상의 방식 그대로가 아닙니다.` : L.offscale ? '채널 선이 가격 0 이하로 내려가 가격으로 쓸 수 없어 선 가격을 보여주지 않습니다. 빗각 영상에는 수치 규칙이 없어 이 규칙은 구현 정의입니다.' : '지금은 확인된 스윙 고점 두 개로 만든 채널이 없습니다(최근 150봉 기준). 빗각 영상에는 수치 규칙이 없어 이 규칙은 구현 정의입니다.'));
    else if (s.key === 'diag_high') inner.append(el('p', '', fin(L.line) ? `지금 빗각(큰 하락 전 고점 ${L.from} → 스윙 고점 ${L.to}를 이은 접선, 하락선), 다음 봉 기준 선 ${M(L.line)}. ${L.above ? '오늘 종가는 선 위입니다.' : '오늘 종가는 선 아래입니다.'} 선을 넘은 뒤 그 위를 지키다 저가가 선까지 내려오고 종가가 선 위면 신호(눌림), 종가가 선 아래로 내려가면 청산, 손절 없음. 글에는 수치 규칙이 없어 점 선택·눌림 확인·청산 기준은 이 프로그램이 정한 구현이며 글의 방식 그대로가 아닙니다.` : L.offscale ? '빗각이 가격 0 이하로 내려가 선 가격을 보여주지 않습니다.' : '지금은 20% 이상 하락한 큰 고점이 없거나 그 아래에 확인된 스윙 고점이 없어 빗각이 없습니다.'));
    else if (s.key === 'diag_fib1' || s.key === 'diag_fib05') inner.append(el('p', '', fin(L.line) ? `지금 ${s.key === 'diag_fib1' ? '1' : '0.5'}번선(큰 하락 전 고점 ${L.from} → 스윙 고점 ${L.to}를 이은 빗각을 폭 ${M(L.gap)}만큼 위로 옮긴 평행선의 비율선), 다음 봉 기준 ${M(L.line)}. ${L.above ? '오늘 종가는 선 위입니다.' : '오늘 종가는 선 아래입니다.'} 어제 종가가 선 위, 오늘 저가가 선까지 내려오고 종가가 선 위면 신호(눌림 매수), 종가가 선 아래로 내려가면 청산(작성자는 주봉 종가 기준, 여기서는 일봉 종가), 별도 가격 손절 없음. 참고 차트에는 수치 규칙이 없어 선 정의·닿음 기준은 이 프로그램이 정한 구현입니다.` : L.offscale ? '선이 가격 0 이하로 내려가 선 가격을 보여주지 않습니다.' : '지금은 빗각이 없거나 선 위쪽에 확인된 스윙 고점이 없어 폭(비율선)이 없습니다.'));
    else if (s.key === 'oneil') inner.append(el('p', '', `돌파선 ${M(L.trigger)} (거래량이 직전 50일 평균의 1.5배 이상일 때만) · 손절 ${M(L.stop)} (${L.stopFrom === 'close' ? '오늘 종가' : '돌파선'}의 −7%) · 청산선 50일 평균 ${M(L.exit)}`));
    else if (s.key === 'high52') inner.append(el('p', '', `52주(최근 ${s.yearBars}거래일) 고가 ${M(s.high)} · 저가 ${M(s.low)}. 논문은 전 종목을 이 비율로 줄 세워 상위를 샀습니다. 한 종목만으로는 순위를 알 수 없어 비율만 보여줍니다.`));
    const t = s.sim;
    if (t) inner.append(el('p', '', `같은 규칙을 이 종목 과거(${t.from} ~ ${t.to})에 적용하면: ${t.trades}번 거래${t.trades ? `, 승률 ${Math.round(t.winRate * 100)}%, 거래당 평균 ${pct(t.avgRet * 100)}, 가장 나쁜 거래 ${pct(t.worst * 100)}` : ''} · 누적 ${pct(t.total * 100)} (같은 기간 사서 계속 보유 ${pct(t.hold * 100)})${t.open ? ' · 마지막 거래는 아직 보유 중(종가로 평가)' : ''}.`));
    if (t) inner.append(el('p', 'hint', `신호가 난 종가 다음 날 시가에 체결, 사고팔 때 각각 ${num(15 / 100, 2)}%의 비용을 가정(실제 수수료·세금과 다를 수 있음), 한 번에 한 포지션. 장중에 손절가에 닿으면 손절가에, 시가부터 그 아래면 시가에 체결로 계산했고, 전날 청산 신호가 있으면 손절보다 먼저 시가에 팝니다. 호가 단위·배당·분할은 반영하지 않았습니다.${t.enough ? '' : ` 거래가 ${t.trades}건뿐이라 이 숫자에 의미를 두기 어렵습니다(10건 이상일 때만 참고).`}`));
    box.append(det);
  }
  box.append(el('p', 'hint', '위 결과는 과거 가격에 규칙을 대 본 기록이고 앞날을 맞히지 못합니다. 사고팔라는 권유가 아닙니다. 판단과 결과는 본인 몫입니다.'));
}
function renderLevels(force = true) {
  const card = $('tlv-card'), box = $('tlv-body');
  if (!lvSym) { card.hidden = true; return; }
  const h = tossAcct?.items?.find(x => x.symbol === lvSym) ?? null; // my position, read from the account answer that is already on screen
  const d = lvData, live = tossLive?.prices?.[lvSym];
  const now = live && fin(live.price) ? live.price : fin(h?.lastPrice) ? h.lastPrice : d?.price ?? null; // the newest price this page knows
  const key = [lvSym, lvVer, now, h?.avgPrice].join('|');
  if (!force && key === lvKey) return; // nothing this panel shows has changed: leave it alone (keeps a text selection, a screen reader's place)
  lvKey = key; card.hidden = false; clear(box); drawLvLines(); // my average price or the hold line may have moved
  $('tlv-meta').textContent = `· ${h?.name ? `${h.name} (${lvSym})` : lvSym}`;
  if (!d) { box.append(el('div', 'empty', '계산 중…')); return; }
  if (d.ok !== true) { box.append(el('div', 'empty', typeof d.error === 'string' ? d.error : '분석을 계산하지 못했습니다')); return; }
  const cur = d.currency ?? h?.currency ?? (/^[0-9][0-9A-Z]{5}$/.test(lvSym) ? 'KRW' : 'USD'); // no currency in the answer: a 6-digit code is a Korean stock
  const vs = (x, base) => (fin(x) && fin(base) && base > 0 ? pct((x / base - 1) * 100) : '—');
  const M = n => lvMoney(n, cur);
  box.append(el('p', 'hint', `기준 ${d.asOf} 종가 ${M(d.price)} · 하루 평균 변동폭(ATR14) ${fin(d.atrPct) ? `${num(d.atrPct * 100, 2)}%` : '—'} · 최근 ${d.yearBars}거래일 범위에서 ${fin(d.posIn52) ? `${Math.round(d.posIn52 * 100)}%` : '—'} 위치(저점 0% ~ 고점 100%) · 일봉 ${d.bars}개`));
  const grid = el('div', 'tlvgrid');
  for (const t of d.horizons) {
    const col = el('div', 'tlv'), hd = el('h3', '', t.label); hd.append(el('span', 'hint', t.span)); col.append(hd);
    if (!t.ok) { col.append(el('p', 'hint', t.reason)); grid.append(col); continue; }
    col.append(el('p', '', `${LV_TREND[t.trend]} · ${t.ma}일 평균 ${M(t.avg)}`));
    const lines = [
      { label: '목표가 (손익비 1:2)', v: t.target }, { label: '변동 범위 상단 (약 68%)', v: t.range1.high, cls: 'rng' },
      { label: `진입가${t.entryKind === 'wait' ? ' (눌림 대기)' : t.entryKind === 'reclaim' ? ' (회복 확인 후)' : ''}`, v: t.entry },
      { label: '기준 종가', v: d.price, cls: 'now' }, { label: '손절가 (새 진입 기준)', v: t.stop }, { label: '변동 범위 하단 (약 68%)', v: t.range1.low, cls: 'rng' },
    ].sort((a, b) => b.v - a.v);
    const tb = el('table');
    for (const r of lines) { const tr = el('tr', r.cls ?? ''); tr.append(el('td', '', r.label), el('td', '', M(r.v)), el('td', dir(r.v - d.price), vs(r.v, d.price))); tb.append(tr); }
    col.append(tb);
    col.append(el('p', '', LV_ENTRY[t.entryKind]));
    col.append(el('p', '', `손절 폭: 진입가보다 ${pct(-t.riskPct * 100)} (하루 평균 변동폭의 ${t.atrK}배). 최근 ${t.swing}일 저점 ${M(t.swingLow)} · 고점 ${M(t.swingHigh)}.`));
    if (!t.targetInRange) col.append(el('p', 'hint', `이 목표가는 ${t.window}거래일 동안의 범위(약 68%) 밖이라 그 기간 안에 닿기 어려운 편입니다.`));
    col.append(el('p', '', `흐름 요약: ${LV_FLOW[t.trend]} 과거 변동성이 그대로라면 ${t.window}거래일 뒤 약 68% 범위는 ${M(t.range1.low)} ~ ${M(t.range1.high)}, 약 95% 범위는 ${M(t.range2.low)} ~ ${M(t.range2.high)}입니다. 예측이 아니라 과거 변동폭을 늘려 본 통계입니다.`));
    if (h && fin(h.avgPrice) && h.avgPrice > 0 && fin(t.holdStop)) { // my own numbers: blurred by 금액 가리기. The hold line is the close minus the same ATR distance (the new-entry stop above can lie above the close)
      col.append(el('p', 'mine amt', `이미 보유 중이라면: 기준 종가에서 ATR×${t.atrK} 아래인 선은 ${M(t.holdStop)} (내 평균단가 ${M(h.avgPrice)} 대비 ${vs(t.holdStop, h.avgPrice)}, 현재 ${M(now)} 대비 ${vs(t.holdStop, now)})${fin(now) && now <= t.holdStop ? ' · 현재가가 이 선 아래입니다' : ''}`));
    }
    grid.append(col);
  }
  box.append(grid);
  if (d.partial) box.append(el('p', 'hint', '토스에서 일부 기록만 받았습니다(시간 초과 또는 일부 쪽 실패). 계산이 짧은 기간 기준일 수 있으니 잠시 뒤 다시 눌러 보세요.'));
  box.append(el('p', 'hint', '위 가격은 이동평균·ATR(하루 평균 변동폭)·과거 변동성이라는 고정된 규칙으로 기계적으로 계산한 기준선입니다. 앞날을 맞히는 예측도, 사고팔라는 권유도 아닙니다. 호가 단위·세금·수수료와 손절가를 건너뛰는 급락(갭)은 반영하지 않았고, 토스 일봉이 배당·분할로 보정된 값인지는 확인하지 못했습니다. 판단과 결과는 본인 몫입니다.'));
}
$('tlv-close').addEventListener('click', closeLevels);

// 종목 분석 차트: TradingView Lightweight Charts (web/lightweight-charts.standalone.production.js, Apache-2.0, kept unmodified with its notice) draws Toss's daily bars here, on this computer. Nothing is sent anywhere.
const LV_LINE = { target: '#1f9d55', entry: '#7c88b8', stop: '#e07b00', hold: '#8a90a6', avg: '#b56a00', hi: '#e91e63', lo: '#00b8d4' };
const LV_MA = { 20: '#e6a700', 60: '#2c9cdb', 200: '#9b59b6' };
function lvTheme() { const cs = getComputedStyle(document.documentElement), g = v => cs.getPropertyValue(v).trim(); return { up: g('--up'), down: g('--down'), text: g('--muted'), line: g('--line'), ink: g('--ink') }; }
function lvApplyTheme() {
  if (!lvChart) return;
  const c = lvTheme();
  lvChart.applyOptions({ layout: { background: { type: 'solid', color: 'transparent' }, textColor: c.text }, grid: { vertLines: { color: c.line }, horzLines: { color: c.line } }, rightPriceScale: { borderColor: c.line }, timeScale: { borderColor: c.line } });
  if (lvCh) { for (const s of lvCh.series) s.applyOptions({ color: c.ink || '#111' }); } // a theme switch recolours the channel
  lvSeries?.applyOptions({ upColor: c.up, downColor: c.down, borderUpColor: c.up, borderDownColor: c.down, wickUpColor: c.up, wickDownColor: c.down });
}
function destroyLvChart() {
  if (lvChart) { try { lvChart.remove(); } catch { /* already gone */ } }
  lvChart = lvSeries = lvCh = lvRg = lvDg = lvTc = lvPt = lvSd = null; $('tlv-ptnote').textContent = ''; $('tlv-sdnote').textContent = ''; $('tlv-tcnote').textContent = ''; $('tlv-rgnote').textContent = ''; $('tlv-dgnote').textContent = ''; lvZoomed = false; $('tlv-chzoom').textContent = '채널 구간 확대'; lvMa = {}; lvLines = []; lvBars = [];
  $('tlv-chartbox').hidden = true; lvLiveOn = false; $('tlv-live').textContent = '';
}
const lvView = () => (lvWeekly && lvData?.weekly?.chart?.bars?.length ? lvData.weekly : lvData); // the daily answer, or the weekly one under it
function buildLvChart(d) {
  destroyLvChart();
  const v = lvWeekly && d?.weekly?.chart?.bars?.length ? d.weekly : d;
  if (typeof LightweightCharts === 'undefined' || !v?.chart?.bars?.length) return; // the library file is missing or there are no bars: the numbers below still work
  const L = LightweightCharts;
  $('tlv-chartbox').hidden = false;
  lvChart = L.createChart($('tlv-chart'), { autoSize: true, localization: { locale: 'ko-KR' } });
  const krw = (d.currency ?? tossAcct?.items?.find(x => x.symbol === lvSym)?.currency ?? (/^[0-9][0-9A-Z]{5}$/.test(lvSym) ? 'KRW' : 'USD')) !== 'USD'; // won: whole numbers, dollars: cents
  lvSeries = lvChart.addSeries(L.CandlestickSeries, { priceLineVisible: false, priceFormat: krw ? { type: 'price', precision: 0, minMove: 1 } : { type: 'price', precision: 2, minMove: 0.01 } });
  lvBars = v.chart.bars.map(b => ({ ...b }));
  lvSeries.setData(lvBars.map(b => ({ time: b.t, open: b.o, high: b.h, low: b.l, close: b.c })));
  for (const n of [20, 60, 200]) {
    const line = lvChart.addSeries(L.LineSeries, { color: LV_MA[n], lineWidth: 1, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false, visible: $('tlv-ma').checked });
    const pts = []; (v.chart.sma?.[n] ?? []).forEach((x, i) => { if (fin(x) && v.chart.bars[i]) pts.push({ time: v.chart.bars[i].t, value: x }); });
    line.setData(pts); lvMa[n] = line;
  }
  lvApplyTheme(); drawLvLines(); drawLvOverlays(v);
  lvFitPending = lvTab !== 'chart'; if (!lvFitPending) lvChart.timeScale().fitContent(); // the whole history Toss gave, from its first bar to the latest close
  lvLiveOn = false; lvNote();
}
// the parallel channel (server/styles.mjs channelOverlay): the same lines the 평행 채널 rules use today, drawn from the first swing high to the latest bar
// the channel is drawn in the page's text colour (solid, the middle dashed): no colour of the other lines on the chart (orange stop, pink / cyan extremes, the averages) can be mistaken for it, in both themes
// the lines run on to the right (빗/Ray): after the last bar, one point per coming bar (weekdays for daily bars, weeks for weekly), as far as the line stays within half to one and a half times the last close (a steep line would otherwise squash the candles)
const lvAhead = () => (lvWeekly ? 13 : 40);
function lvPts(pts) {
  if (!$('tlv-ray').checked || pts.length < 2 || !lvBars.length) return pts;
  const ix = t => lvBars.findIndex(b => b.t === t), i0 = ix(pts[0].t), i1 = ix(pts[1].t); if (i0 < 0 || i1 <= i0) return pts;
  const slope = (pts[1].v - pts[0].v) / (i1 - i0), out = pts.slice(), d = new Date(lvBars.at(-1).t + 'T00:00:00Z');
  for (let j = 1; j <= lvAhead(); j++) {
    d.setUTCDate(d.getUTCDate() + (lvWeekly ? 7 : (d.getUTCDay() === 5 ? 3 : d.getUTCDay() === 6 ? 2 : 1)));
    const v = pts[1].v + slope * (i1 === lvBars.length - 1 ? j : (lvBars.length - 1 - i1) + j), c = lvBars.at(-1).c; if (!(v > c * 0.5 && v < c * 1.5)) break;
    out.push({ t: d.toISOString().slice(0, 10), v });
  }
  return out;
}
function drawLvOverlays(d = lvView()) { drawLvChannel(d); drawLvRange(d); drawLvDiag(d); drawLvTrend(d); drawLvProtractor(d); drawLvSwing(d); }
const LV_SD = '#f06595'; // 스윙 고점↔저점 대각선: pink; base line and parallel solid, the ratio lines dashed
function drawLvSwing(d = lvView()) {
  if (!lvChart) return;
  if (lvSd) { for (const s of lvSd.series) { try { lvChart.removeSeries(s); } catch { /* gone */ } } }
  lvSd = null;
  const c = d?.swing?.[lvChK], on = $('tlv-sd').checked, note = $('tlv-sdnote'); note.textContent = '';
  if (!d?.swing) { if (on) note.textContent = '스윙 대각선 자료를 받지 못했습니다.'; return; }
  if (!c) { if (on) note.textContent = `스윙 대각선 없음(스윙 ${lvChK}봉 기준 확인된 고점과 저점이 둘 다 있어야 하고 봉이 62개 이상이어야 함).`; return; }
  if (c.offscale) { if (on) note.textContent = '스윙 대각선이 가격 0 이하로 내려가 그리지 않았습니다.'; return; }
  const L = LightweightCharts, lines = [{ r: 0, line: c.base }, ...c.fib, { r: 1, line: c.parallel }];
  const series = lines.map(lv => { const s = lvChart.addSeries(L.LineSeries, { color: LV_SD, lineWidth: lv.r === 0 || lv.r === 1 ? 2 : 1, lineStyle: lv.r === 0 || lv.r === 1 ? L.LineStyle.Solid : L.LineStyle.Dashed, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false, visible: on });
    s.setData(lvPts(lv.line).map(p => ({ time: p.t, value: p.v }))); return s; });
  lvSd = { series };
  if (on) note.textContent = `스윙 대각선(분홍, 스윙 ${lvChK}봉): 가장 최근 확인된 저점 ${c.lo.t}과 고점 ${c.hi.t}를 이은 ${c.rising ? '오름' : '내림'} 선, 그 선에서 가장 멀리 벗어난 ${c.side === 'above' ? '고가' : '저가'}를 지나는 평행선, 사이 0.382·0.5·0.618 점선. 설명에는 수치 규칙이 없어 점 선택은 이 프로그램이 정한 구현입니다.`;
}
$('tlv-sd').addEventListener('change', () => drawLvSwing());
$('tlv-ray').addEventListener('change', () => drawLvOverlays());
for (const b of document.querySelectorAll('#tlv-tf button')) b.addEventListener('click', () => {
  const w = b.dataset.tf === 'w'; if (w === lvWeekly) return;
  lvWeekly = w; for (const o of document.querySelectorAll('#tlv-tf button')) { o.classList.toggle('on', o === b); o.setAttribute('aria-pressed', String(o === b)); }
  if (lvData?.ok === true) buildLvChart(lvData);
});
const LV_TC = '#1e90ff'; // 추세 채널(피보나치): blue; the base line and the closing parallel (ratio 0 and 1) solid, the other ratios dashed
function drawLvTrend(d = lvView()) {
  if (!lvChart) return;
  if (lvTc) { for (const s of lvTc.series) { try { lvChart.removeSeries(s); } catch { /* gone */ } } }
  lvTc = null;
  const c = d?.trend?.[lvChK], on = $('tlv-tc').checked, note = $('tlv-tcnote'); note.textContent = '';
  if (!d?.trend) { if (on) note.textContent = '추세 채널 자료를 받지 못했습니다.'; return; }
  if (!c) { if (on) note.textContent = `추세 채널 없음(스윙 ${lvChK}봉 기준 마지막 두 고점·두 저점이 모두 높아지거나 모두 낮아지는 추세가 아니거나, 일봉이 62개 미만, 또는 첫 기준점이 250봉보다 오래됨).`; return; }
  if (c.offscale) { if (on) note.textContent = '추세 채널이 가격 0 이하로 내려가 그리지 않았습니다.'; return; }
  const L = LightweightCharts, series = c.levels.map(lv => { const s = lvChart.addSeries(L.LineSeries, { color: LV_TC, lineWidth: lv.r === 0 || lv.r === 1 ? 2 : 1, lineStyle: lv.r === 0 || lv.r === 1 ? L.LineStyle.Solid : L.LineStyle.Dashed, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false, visible: on });
    s.setData(lvPts(lv.line).map(p => ({ time: p.t, value: p.v }))); return s; });
  lvTc = { series };
  if (on) note.textContent = `추세 채널(파랑, 스윙 ${c.K}봉): ${c.dir === 'up' ? '상승 — 저점' : '하락 — 고점'} ${c.p1.t} · ${c.p2.t}를 이은 기준선, 반대편 ${c.dir === 'up' ? '고점' : '저점'}까지 끌어온 평행선(실선, 간격 ${Math.round(c.gap).toLocaleString('ko-KR')}), 그 사이 0.382·0.5·0.618 점선, 바깥 1.272·1.618 점선. 설명에는 수치 규칙이 없어 점 선택은 이 프로그램이 정한 구현입니다.`;
}
$('tlv-tc').addEventListener('change', () => drawLvTrend());
const LV_PT = '#66a80f'; // 각도기 채널(인범 각도기 제조법): lime (dark enough for the white theme); ratio 0 (the base line through two swing highs) and 1 (through the swing low between them) solid, 0.5 / 1.5 / 2 / 2.5 dashed
// the lines are drawn on to the LEFT edge of the chart as the video does (익스텐드 레프트); the right side follows the "선 오른쪽 연장" box (익스텐드 라이트). m = price change per bar.
function lvLeft(pts, m) {
  const i0 = lvBars.findIndex(b => b.t === pts[0].t); if (i0 <= 0) return pts;
  const c = lvBars.at(-1).c; let j = 0; while (j < i0 && !(pts[0].v - m * (i0 - j) > c * 0.5 && pts[0].v - m * (i0 - j) < c * 1.5)) j++; // same limit as on the right (half to one and a half times the last close): a steep line would otherwise stretch the price axis over the whole history
  return j < i0 ? [{ t: lvBars[j].t, v: pts[0].v - m * (i0 - j) }, ...pts] : pts;
}
function drawLvProtractor(d = lvView()) {
  if (!lvChart) return;
  if (lvPt) { for (const s of lvPt.series) { try { lvChart.removeSeries(s); } catch { /* gone */ } } }
  lvPt = null;
  const c = d?.protractor?.[lvChK], on = $('tlv-pt').checked, note = $('tlv-ptnote'); note.textContent = '';
  if (!d?.protractor) { if (on) note.textContent = '각도기 채널 자료를 받지 못했습니다.'; return; }
  if (!c) { if (on) note.textContent = `각도기 채널 없음(스윙 ${lvChK}봉 기준 확인된 고점이 둘 이상이고 두 고점 사이에 확인된 저점이 있어야 하며, 봉이 62개 이상, 첫 고점이 250봉 안이어야 함).`; return; }
  if (c.offscale) { if (on) note.textContent = '각도기 채널이 가격 0 이하로 내려가 그리지 않았습니다.'; return; }
  const L = LightweightCharts, series = c.levels.map(lv => { const solid = lv.r === 0 || lv.r === 1, s = lvChart.addSeries(L.LineSeries, { color: LV_PT, lineWidth: solid ? 2 : 1, lineStyle: solid ? L.LineStyle.Solid : L.LineStyle.Dashed, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false, visible: on });
    s.setData(lvPts(lvLeft(lv.line, c.m)).map(p => ({ time: p.t, value: p.v }))); return s; });
  lvPt = { series };
  if (on) note.textContent = `각도기 채널(연두, 스윙 ${c.K}봉): 마지막 두 스윙 고점 ${c.h1.t} · ${c.h2.t}를 이은 0번선, 두 고점 사이 가장 낮은 스윙 저점 ${c.low.t}를 지나는 평행선이 1번선(간격 ${Math.round(c.gap).toLocaleString('ko-KR')}), 0.5 간격으로 ${c.levels.map(l => l.r).join(' · ')}. 영상의 "인범 각도기 제조법"을 옮긴 것이고 점 선택 수치와 매매 규칙은 영상에 없어 이 프로그램이 정한 구현입니다.`;
}
$('tlv-pt').addEventListener('change', () => drawLvProtractor());
const LV_DG_HI = '#ff9f1a', LV_DG_LO = '#2fd1a5'; // 빗각: high line amber, low line green (the page text colour is the swing channel, purple the all-period parallels)
function drawLvDiag(d = lvView()) {
  if (!lvChart) return;
  if (lvDg) { for (const s of lvDg.series) { try { lvChart.removeSeries(s); } catch { /* gone */ } } }
  lvDg = null;
  const g = d?.diag, hiOn = $('tlv-dgh').checked, loOn = $('tlv-dgl').checked, note = $('tlv-dgnote'); note.textContent = '';
  if (!g) { if (hiOn || loOn) note.textContent = '빗각 자료를 받지 못했습니다.'; return; }
  const L = LightweightCharts, mk = (pts, color, on, style = L.LineStyle.Solid, w = 2) => { const s = lvChart.addSeries(L.LineSeries, { color, lineWidth: w, lineStyle: style, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false, visible: on });
    s.setData(lvPts(pts).map(p => ({ time: p.t, value: p.v }))); return s; };
  const series = [], msgs = [];
  if (g.high && !g.high.offscale) { series.push(mk(g.high.line, LV_DG_HI, hiOn)); for (const lv of g.high.levels ?? []) series.push(mk(lv.line, LV_DG_HI, hiOn, lv.r === 1 ? L.LineStyle.Solid : L.LineStyle.Dashed, lv.r === 1 ? 2 : 1)); if (hiOn) msgs.push(`고점 빗각(주황): 큰 하락 전 고점 ${g.high.a.t} → 스윙 고점 ${g.high.b.t}를 이은 접선(0번선)${g.high.above ? ' · 오늘 종가는 선 위' : ''}${g.high.q ? `, 폭은 선 위로 가장 멀리 벗어난 스윙 고점 ${g.high.q.t} 기준(1번선, 0.5·1·1.5 비율선)` : ', 선 위에 확인된 스윙 고점이 없어 폭(비율선)은 없음'}`); }
  else if (hiOn) msgs.push(g.high ? '고점 빗각이 가격 0 이하로 내려가 그리지 않았습니다' : '고점 빗각 없음(20% 이상 하락한 큰 고점이 없거나 그 아래 확인된 스윙 고점이 없음)');
  if (g.low) { series.push(mk(g.low.line, LV_DG_LO, loOn)); if (loOn) msgs.push(`저점 빗각(초록): 스윙 저점 ${g.low.p1.t} → ${g.low.p2.t}를 이은 상승선 · ${g.low.done ? `저-저-고 완성(그 뒤 고점 ${g.low.q.t})` : '아직 저-저-고 미완성(두 번째 저점 뒤 고점이 아직 없음)'}`); }
  else if (loOn) msgs.push('저점 빗각 없음(최근 300봉 안에 확인된 스윙 저점 두 개가 없거나 두 번째 저점이 더 낮음)');
  lvDg = { series };
  if (hiOn || loOn) note.textContent = msgs.join(' / ') + '. 글에는 수치 규칙이 없어 점 선택은 이 프로그램이 정한 구현입니다(스윙 10봉).';
}
$('tlv-dgh').addEventListener('change', () => drawLvDiag());
$('tlv-dgl').addEventListener('change', () => drawLvDiag());
const LV_RG = '#b07cff'; // 전체 기간 평행선: its own colour (purple), different from the swing channel (page text colour) and the orange stop line
function drawLvRange(d = lvView()) {
  if (!lvChart) return;
  if (lvRg) { for (const s of lvRg.series) { try { lvChart.removeSeries(s); } catch { /* gone */ } } try { lvRg.markers.detach(); } catch { /* gone */ } }
  lvRg = null;
  const c = d?.range, on = $('tlv-rg').checked, note = $('tlv-rgnote'); note.textContent = '';
  if (!d || !('range' in d)) { if (on) note.textContent = '전체 기간 평행선 자료를 받지 못했습니다.'; return; }
  if (!c) { if (on) note.textContent = '전체 기간 최고가와 최저가가 같은 봉이라 선을 그을 수 없습니다.'; return; }
  if (c.offscale) { if (on) note.textContent = '전체 기간 평행선이 가격 0 이하로 내려가 그리지 않았습니다.'; return; }
  const L = LightweightCharts, mk = (pts, style) => { const s = lvChart.addSeries(L.LineSeries, { color: LV_RG, lineWidth: 2, lineStyle: style, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false, visible: on });
    s.setData(lvPts(pts).map(p => ({ time: p.t, value: p.v }))); return s; };
  const series = [mk(c.base, L.LineStyle.Solid), mk(c.parallel, L.LineStyle.Solid), ...(c.fib || []).map(f => mk(f.line, L.LineStyle.Dashed))];
  const mkrs = [{ time: c.hi.t, position: 'aboveBar', shape: 'arrowDown', color: LV_RG, text: '최고가' }, { time: c.lo.t, position: 'belowBar', shape: 'arrowUp', color: LV_RG, text: '최저가' }].sort((a, b) => (a.time < b.time ? -1 : 1));
  lvRg = { series, markers: L.createSeriesMarkers(lvSeries, on ? mkrs : []), c };
  if (on) note.textContent = `전체 기간 평행선: 최저가(${c.lo.t})와 최고가(${c.hi.t})를 잇는 ${c.rising ? '오름' : '내림'} 선, 그 선에서 가장 멀리 벗어난 ${c.side === 'above' ? '고가' : '저가'}를 지나는 평행선(간격 ${Math.round(c.gap).toLocaleString('ko-KR')}), 그 사이를 0.382·0.5·0.618 비율로 나눈 점선 평행선 3개. 영상의 눈대중 선이 아니라 이 프로그램이 정한 규칙입니다.`;
}
$('tlv-rg').addEventListener('change', () => drawLvRange());
const lvChColor = () => lvTheme().ink || '#111';
function drawLvChannel(d = lvView()) {
  if (!lvChart) return;
  if (lvCh) { for (const s of lvCh.series) { try { lvChart.removeSeries(s); } catch { /* already gone */ } } }
  lvCh = null;
  const c = d?.channels?.[lvChK], on = $('tlv-ch').checked, note = $('tlv-chnote'), zoom = $('tlv-chzoom'); note.textContent = '';
  if (lvZoomed) { try { lvChart.timeScale().fitContent(); } catch { /* chart gone */ } } // K / checkbox changed while zoomed: back to the whole history
  lvZoomed = false; zoom.textContent = '채널 구간 확대'; zoom.disabled = true; // no channel drawn, nothing to zoom to
  if (!d?.channels) { if (on) note.textContent = '채널 자료를 받지 못했습니다.'; return; }
  if (!c) { if (on) note.textContent = `스윙 ${lvChK}봉 채널이 지금은 없습니다(일봉이 62개 미만이거나, 최근 150봉 안에 확인된 스윙 고점이 2개 미만이거나, 채널 폭이 없음).`; return; }
  if (c.offscale) { if (on) note.textContent = '채널 선이 가격 0 이하로 내려가 그리지 않았습니다(투자자 규칙 탭도 같은 이유로 선 가격을 보여주지 않습니다).'; return; }
  const L = LightweightCharts, mk = (pts, style) => { const s = lvChart.addSeries(L.LineSeries, { color: lvChColor(), lineWidth: 2, lineStyle: style, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false, visible: on });
    s.setData(lvPts(pts).map(p => ({ time: p.t, value: p.v }))); return s; };
  const series = [mk(c.upper, L.LineStyle.Solid), mk(c.mid, L.LineStyle.Dashed), mk(c.lower, L.LineStyle.Solid)];
  lvCh = { series, c }; zoom.disabled = !on;
  if (on) note.textContent = `채널(스윙 ${c.K}봉): 두 고점 ${c.p1.t} · ${c.p2.t}를 지나는 위쪽 선과 평행한 아래쪽 선${c.above ? ' · 오늘 종가는 위쪽 선 위' : ''}. 영상의 눈대중 선이 아니라 이 프로그램이 정한 규칙입니다.`;
}
$('tlv-ch').addEventListener('change', () => drawLvChannel());
$('tlv-chzoom').addEventListener('click', () => { // from a little before the first swing high to the latest bar; pressed again: the whole history
  if (!lvChart) return;
  if (!lvZoomed && lvCh?.c?.p1 && lvBars.length) {
    const i = lvBars.findIndex(b => b.t === lvCh.c.p1.t), from = lvBars[Math.max(0, i - 10)].t;
    lvChart.timeScale().setVisibleRange({ from, to: lvBars.at(-1).t }); lvZoomed = true; $('tlv-chzoom').textContent = '전체 기간 보기';
  } else { lvChart.timeScale().fitContent(); lvZoomed = false; $('tlv-chzoom').textContent = '채널 구간 확대'; }
});
for (const b of document.querySelectorAll('#tlv-chk button')) b.addEventListener('click', () => {
  lvChK = Number(b.dataset.k);
  for (const o of document.querySelectorAll('#tlv-chk button')) { o.classList.toggle('on', o === b); o.setAttribute('aria-pressed', String(o === b)); }
  drawLvChannel(); drawLvTrend(); drawLvProtractor(); drawLvSwing();
});
const lvNote = () => { const n = lvBars.length; $('tlv-live').textContent = n ? `· ${lvBars[0].t} ~ ${lvBars.at(-1).t} (${lvWeekly ? '토스 일봉을 합친 주봉' : '토스가 준 일봉'} ${n}개)${lvLiveOn ? ' · 오늘 봉에 실시간 가격 반영 중' : ''}` : ''; };
// the dotted lines on the chart are the numbers of the table, for the horizon picked above the chart; my own average price is left out while 금액 가리기 is on
function drawLvLines() {
  if (!lvSeries) return;
  const L = LightweightCharts;
  for (const l of lvLines) { try { lvSeries.removePriceLine(l); } catch { /* already gone */ } }
  lvLines = [];
  const add = (price, color, title, style = L.LineStyle.Dashed) => { if (fin(price) && price > 0) lvLines.push(lvSeries.createPriceLine({ price, color, lineWidth: 1, lineStyle: style, axisLabelVisible: true, title })); };
  if (lvBars.length) { // the highest high and the lowest low of the whole history: solid, thicker, loud colours
    const hi = Math.max(...lvBars.map(b => b.h)), lo = Math.min(...lvBars.map(b => b.l));
    for (const [price, color, title] of [[hi, LV_LINE.hi, '기간 최고'], [lo, LV_LINE.lo, '기간 최저']]) lvLines.push(lvSeries.createPriceLine({ price, color, lineWidth: 2, lineStyle: L.LineStyle.Solid, axisLabelVisible: true, title }));
  }
  const t = lvData?.horizons?.find(x => x.key === lvHz); if (!t?.ok) return;
  add(t.target, LV_LINE.target, '목표'); add(t.entry, LV_LINE.entry, t.entryKind === 'reclaim' ? '진입(회복)' : '진입'); add(t.stop, LV_LINE.stop, '손절(새 진입)');
  const h = tossAcct?.items?.find(x => x.symbol === lvSym);
  if (h && fin(t.holdStop)) add(t.holdStop, LV_LINE.hold, '보유 손절선', L.LineStyle.Dotted);
  if (h && fin(h.avgPrice) && h.avgPrice > 0 && !document.body.classList.contains('tossmask')) add(h.avgPrice, LV_LINE.avg, '내 평균');
}
const lvDay = tz => new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
// the real-time price moves today's candle (only when the newest bar IS today's in the stock's market; otherwise an old day would get today's price)
function updateLvLive() {
  if (!lvSeries || !lvBars.length || !lvSym) return;
  const p = tossLive?.prices?.[lvSym]?.price; if (!fin(p) || p <= 0) return;
  const h = tossAcct?.items?.find(x => x.symbol === lvSym), market = h?.market ?? (/^[0-9][0-9A-Z]{5}$/.test(lvSym) ? 'KR' : 'US');
  const last = lvBars.at(-1);
  if (last.t !== lvDay(market === 'US' ? 'America/New_York' : 'Asia/Seoul') || Math.abs(p / last.c - 1) > 0.5) return;
  last.c = p; last.h = Math.max(last.h, p); last.l = Math.min(last.l, p);
  lvSeries.update({ time: last.t, open: last.o, high: last.h, low: last.l, close: last.c });
  lvLiveOn = true; lvNote(); drawLvLines(); // a new extreme today moves the high / low line
}
for (const b of document.querySelectorAll('#tlv-hz button')) b.addEventListener('click', () => {
  lvHz = b.dataset.hz;
  for (const o of document.querySelectorAll('#tlv-hz button')) { o.classList.toggle('on', o === b); o.setAttribute('aria-pressed', String(o === b)); }
  drawLvLines();
});
$('tlv-ma').addEventListener('change', e => { for (const s of Object.values(lvMa)) s.applyOptions({ visible: e.target.checked }); });
try { matchMedia('(prefers-color-scheme: dark)').addEventListener('change', lvApplyTheme); } catch { /* an old browser: the theme is read on the next open */ }
