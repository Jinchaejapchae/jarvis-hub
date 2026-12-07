'use strict';
const $ = id => document.getElementById(id);
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
const clear = n => { while (n.firstChild) n.removeChild(n.firstChild); };

const dir = n => (n > 0 ? 'up' : n < 0 ? 'down' : 'flat');
const sign = n => (n > 0 ? '+' : n < 0 ? '−' : '');
const pct = n => (fin(n) ? `${sign(n)}${Math.abs(n).toFixed(2)}%` : '—');
// every number from the server is checked before it is shown: a missing or odd value becomes a dash, never "NaN" or "null"
const fin = n => typeof n === 'number' && Number.isFinite(n);
const num = (n, d = 2) => (fin(n) ? n.toLocaleString('ko-KR', { minimumFractionDigits: d, maximumFractionDigits: d }) : '—');
const won = n => (fin(n) ? Math.round(n).toLocaleString('ko-KR') : '—');

function greeting(now) {
  const parts = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', month: 'long', day: 'numeric', weekday: 'long', hour: 'numeric', minute: '2-digit', hour12: false }).format(now);
  const h = Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Seoul', hour: '2-digit', hour12: false }).format(now));
  const hi = h < 6 ? '늦은 시간입니다' : h < 12 ? '좋은 아침입니다' : h < 18 ? '좋은 오후입니다' : '좋은 저녁입니다';
  return `${hi} · ${parts}`;
}

function renderMarket(list) {
  const box = $('market'); clear(box);
  for (const q of list) {
    const t = el('div', 'tile');
    t.append(el('div', 'n', q.name));
    if (q.error) { t.append(el('div', 'v flat', '—'), el('div', 'c flat', '받지 못함')); box.append(t); continue; }
    let v, c;
    if (q.kind === 'yield') { v = `${num(q.price, 3)}%`; const bp = q.changeBp; c = `${sign(bp)}${Math.abs(bp).toFixed(1)}bp`; }
    else if (q.kind === 'fx') { v = num(q.price, 2); c = `${sign(q.change)}${num(Math.abs(q.change), 2)} (${pct(q.changePct)})`; }
    else { v = num(q.price, 2); c = pct(q.changePct); }
    t.append(el('div', 'v', v), el('div', `c ${dir(q.change)}`, c));
    box.append(t);
  }
}

function boardRows(ul, rows) {
  clear(ul);
  if (!rows.length) { ul.append(el('li', 'empty', '조건에 맞는 종목이 없습니다')); return; }
  for (const r of rows) {
    const li = el('li');
    li.append(el('span', 'name', r.name), el('span', `pct ${dir(r.changePct)}`, pct(r.changePct)));
    const rv = fin(r.rvol) ? `상대거래량 ${r.rvol.toFixed(1)}배 · ` : '';
    li.append(el('span', 'meta', `${rv}확신 ${fin(r.held) ? r.held : '—'}/${fin(r.counted) ? r.counted : '—'} · ${fin(r.price) ? `${won(r.price)}원` : '—'} · ${typeof r.sector === 'string' && r.sector ? r.sector : '—'}`));
    ul.append(li);
  }
}

let boardInfo = { running: false, mode: 'off', url: '' };
const BOARD_TEXT = {
  managed: '허브가 켠 보드가 종목을 받는 중입니다. 처음에는 1~2분 걸립니다.',
  external: '따로 켜 둔 보드를 쓰고 있는데 아직 응답이 없습니다.',
  absent: '이 앱에는 보드가 들어 있지 않습니다. 오더플로우보드 앱을 따로 켜세요.',
  failed: '허브가 켠 보드가 계속 멈춰서 더 시도하지 않습니다. board.log를 확인하세요.',
  stopped: '보드가 멈춰 있습니다.',
  off: '보드 관리가 꺼져 있습니다. 오더플로우보드 앱을 따로 켜세요.',
};
const boardText = b => BOARD_TEXT[b.mode] ?? `${b.url}에서 보드가 응답하지 않습니다.`;

function renderBoard(b) {
  boardInfo = b;
  const off = $('board-off');
  if (!b.running) {
    $('board').hidden = true; off.hidden = false;
    off.textContent = boardText(b);
    $('board-meta').textContent = '';
    syncBoardView();
    return;
  }
  syncBoardView();
  off.hidden = true; $('board').hidden = false;
  $('board-meta').textContent = `${b.sessionDate ?? ''} ${b.marketOpen ? '장 중' : '장 마감'} · 약 20분 지연`;
  boardRows($('board-up'), b.up); boardRows($('board-down'), b.down);
}

function renderVault(v) {
  const next = $('next'), recent = $('recent'), box = $('vault');
  clear(next); clear(recent); clear(box);
  if (!v.found) {
    next.append(el('li', 'empty', '볼트를 찾지 못했습니다'));
    box.append(el('div', 'alert', '볼트 폴더를 찾지 못했습니다. 아래 설정에서 경로를 알려 주세요.'));
    $('settings').open = true;
    return;
  }
  $('next-date').textContent = v.next ? v.next.date : '';
  if (v.next) for (const t of v.next.items) next.append(el('li', null, t)); else next.append(el('li', 'empty', '적어 둔 할 일이 없습니다'));
  for (const d of v.recent) {
    const day = el('div', 'day'); day.append(el('b', null, d.date));
    const ul = el('ul'); for (const t of d.index) ul.append(el('li', null, t)); day.append(ul); recent.append(day);
  }
  if (!v.recent.length) recent.append(el('div', 'empty', '아직 일지가 없습니다'));
  box.append(el('div', 'okline', v.dir));
  if (!v.git.available) box.append(el('div', 'okline', 'git 상태를 읽지 못했습니다'));
  else {
    if (v.git.changed > 0) box.append(el('div', 'alert', `볼트에 올리지 않은 변경 ${v.git.changed}개가 있습니다. 올리려면 Claude에게 "올려"라고 하세요.`));
    if (v.git.ahead > 0) box.append(el('div', 'alert', `푸시하지 않은 커밋 ${v.git.ahead}개가 있습니다.`));
    if (v.git.ahead === null) box.append(el('div', 'okline', 'GitHub 원격과 비교하지 못했습니다 (연결된 원격이 없습니다)'));
    else if (!v.git.changed && !v.git.ahead) box.append(el('div', 'okline', '모두 올라가 있습니다'));
  }
}

let lastOk = 0;
let failedAt = 0;
let inflight = false;
let authLocked = false;
const timeout = ms => (AbortSignal.timeout ? AbortSignal.timeout(ms) : undefined);
async function refresh() {
  if (inflight || authLocked) return;
  inflight = true;
  try {
    const r = await fetch('/api/hub', { cache: 'no-store', signal: timeout(20000) });
    if (r.status === 401) { showAuthLock('세션이 만료되었습니다. Google Authenticator 6자리 코드를 입력하세요.'); return; }
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const d = await r.json();
    lastOk = Date.now(); failedAt = 0;
    $('chip-age').textContent = '방금 갱신';
    $('greeting').textContent = greeting(new Date(d.now));
    // each part is drawn on its own: one odd value must not blank the rest of the page or make it say the server is down
    for (const part of [() => renderMarket(d.market), () => renderBoard(d.board), () => renderMyInvest(d.myinvest), () => renderVault(d.vault), () => {
      const cb = $('chip-board'); cb.textContent = d.board?.running ? '보드 켜짐' : '보드 꺼짐'; cb.className = `chip ${d.board?.running ? 'ok' : 'bad'}`;
      const cm = $('chip-myinvest');
      if (cm) {
        const miLabel = d.myinvest?.remote ? '오라클' : 'MyInvest';
        cm.textContent = d.myinvest?.running ? `${miLabel} 연결됨` : `${miLabel} 꺼짐`;
        cm.className = `chip ${d.myinvest?.running ? 'ok' : 'bad'}`;
      }
      const cv = $('chip-vault'); cv.textContent = d.vault?.found ? '볼트 연결됨' : '볼트 없음'; cv.className = `chip ${d.vault?.found ? 'ok' : 'bad'}`;
    }]) { try { part(); } catch (e) { console.error(e); } }
  } catch (e) {
    failedAt = Date.now();
    $('chip-age').textContent = '서버에 연결하지 못했습니다';
  } finally {
    inflight = false;
  }
}
setInterval(() => { if (!document.hidden && !authLocked) refresh(); }, 60000);
setInterval(() => {
  if (failedAt) { $('chip-age').textContent = '서버에 연결하지 못했습니다'; return; } // stays until a refresh works again
  if (lastOk) { const s = Math.round((Date.now() - lastOk) / 1000); $('chip-age').textContent = s < 5 ? '방금 갱신' : `${s}초 전 갱신`; }
}, 5000);
document.addEventListener('visibilitychange', () => { if (!document.hidden && Date.now() - lastOk > 30000) refresh(); });

const post = async (path, body) => {
  try {
    const r = await fetch(path, { method: 'POST', headers: { 'content-type': 'application/json', 'x-jarvis': '1' }, body: JSON.stringify(body), signal: timeout(10000) });
    return { ok: r.ok, body: await r.json().catch(() => ({})) };
  } catch {
    return { ok: false, body: { error: '서버에 연결하지 못했습니다. 허브가 켜져 있는지 확인하세요' } };
  }
};

$('memo-form').addEventListener('submit', async e => {
  e.preventDefault();
  const msg = $('memo-msg'); msg.textContent = '저장 중…';
  const r = await post('/api/memo', { text: $('memo').value });
  msg.textContent = r.ok ? `저장했습니다 (${r.body.file}). ${r.body.note}` : r.body.error ?? '저장하지 못했습니다';
  if (r.ok) { $('memo').value = ''; refresh(); }
});
$('cfg-form').addEventListener('submit', async e => {
  e.preventDefault();
  const body = {};
  if ($('cfg-vault').value.trim()) body.vaultDir = $('cfg-vault').value;
  if ($('cfg-board').value.trim()) body.boardUrl = $('cfg-board').value;
  if ($('cfg-myinvest').value.trim()) body.myinvestUrl = $('cfg-myinvest').value;
  if ($('cfg-tossrelay').value.trim()) body.tossRelay = $('cfg-tossrelay').value;
  if ($('cfg-tossrelaytoken').value.trim()) body.tossRelayToken = $('cfg-tossrelaytoken').value;
  const r = await post('/api/config', body);
  $('cfg-tossrelaytoken').value = ''; // the token is not kept on the page
  $('cfg-msg').textContent = r.ok ? '저장했습니다' : r.body.error ?? '저장하지 못했습니다';
  if (r.ok) {
    if (body.myinvestUrl) $('myinvestframe').removeAttribute('src');
    refresh();
  }
});
refresh();

// ---- the board & MyInvest tabs: embedded inside the hub ----
let myinvestInfo = { url: 'http://127.0.0.1:8765' };
function renderMyInvest(m) {
  if (m && typeof m.url === 'string' && m.url) myinvestInfo = { url: m.url };
  const inp = $('cfg-myinvest');
  if (inp && document.activeElement !== inp && myinvestInfo.url) inp.value = myinvestInfo.url;
  syncMyInvestView();
}

let view = 'home';
function show(v) {
  const was = view;
  view = v;
  const board = v === 'board';
  const myinvest = v === 'myinvest';
  const framed = board || myinvest;
  $('view-home').hidden = v !== 'home';
  $('view-board').hidden = !board;
  $('view-myinvest').hidden = !myinvest;
  $('view-toss').hidden = v !== 'toss';
  $('view-duo').hidden = v !== 'duo';
  if (v === 'duo') duoRefresh();
  for (const [id, on] of [['tab-home', v === 'home'], ['tab-board', board], ['tab-toss', v === 'toss'], ['tab-myinvest', myinvest], ['tab-duo', v === 'duo']]) {
    $(id).classList.toggle('on', on);
    $(id).setAttribute('aria-selected', String(on));
  }
  document.body.classList.toggle('on-board', framed);
  $('zoom-ui').hidden = framed;
  $('boardview-open').hidden = !framed;
  if (!board) $('boardview-status').textContent = '';
  history.replaceState(null, '', board ? '#board' : myinvest ? '#myinvest' : v === 'duo' ? '#duo' : v === 'toss' ? '#toss' : location.pathname);
  if (was !== v) window.scrollTo(0, 0); // a new screen starts at its top
  if (v === 'toss' && was !== 'toss' && typeof refreshTossFlow === 'function') { refreshTossFlow(); refreshTossLive(); refreshTossHistory(true); refreshTossCandles(); } // these two only run while this tab is open
  syncBoardView();
  syncMyInvestView();
}
const LOCAL_BOARD = /^http:\/\/(localhost|127\.0\.0\.1):\d{2,5}\/?$/; // the board address goes into an iframe and a link: nothing else (javascript:, other sites) is ever used
const SAFE_MYINVEST = /^https?:\/\/.+/;
let boardRetry = null;
function syncBoardView() {
  if (view !== 'board') return;
  const frame = $('boardframe'), msg = $('boardview-msg');
  const boardOk = LOCAL_BOARD.test(String(boardInfo.url ?? '')) && new URL(boardInfo.url).port !== location.port; // never this page's own server
  $('boardview-open').href = boardOk ? boardInfo.url : '#';
  $('boardview-status').textContent = boardInfo.running ? '' : '보드를 기다리는 중…';
  if (boardInfo.running && boardOk) {
    msg.hidden = true; frame.hidden = false;
    if (!frame.getAttribute('src')) frame.setAttribute('src', boardInfo.url); // loaded once, the first time it can answer
  } else {
    frame.hidden = true; msg.hidden = false; msg.textContent = boardText(boardInfo);
    clearTimeout(boardRetry); // one retry loop at a time (every tab click used to start another)
    if (['managed', 'external'].includes(boardInfo.mode)) boardRetry = setTimeout(() => { if (view === 'board' && !boardInfo.running) refresh(); }, 3000); // keep looking while it starts
  }
}
function syncMyInvestView() {
  if (view !== 'myinvest') return;
  const frame = $('myinvestframe'), msg = $('myinvest-msg');
  const url = String(myinvestInfo.url ?? '').trim();
  const ok = SAFE_MYINVEST.test(url);
  $('boardview-open').href = ok ? url : '#';
  if (ok) {
    msg.hidden = true; frame.hidden = false;
    if (frame.getAttribute('src') !== url) frame.setAttribute('src', url);
  } else {
    frame.hidden = true; msg.hidden = false;
    msg.textContent = '설정에서 MyInvest 서버 주소를 입력하세요.';
  }
}
// ---- the text size of the home page (the board has its own magnifier: hover a name in it) ----
const UI = { key: 'jarvis.uiZoom', min: 1, max: 1.9, step: 0.1, dflt: 1.15 };
let uiZoom = UI.dflt;
try { const v = Number(localStorage.getItem(UI.key)); if (v >= UI.min && v <= UI.max) uiZoom = v; } catch { /* no storage: the default */ }
const applyUi = () => document.documentElement.style.setProperty('--ui', String(uiZoom));
function nudgeUi(dir) {
  uiZoom = Math.min(UI.max, Math.max(UI.min, Math.round((uiZoom + dir * UI.step) * 100) / 100));
  try { localStorage.setItem(UI.key, String(uiZoom)); } catch { /* not saved */ }
  applyUi();
}
$('uz-in').addEventListener('click', () => nudgeUi(1)); $('uz-out').addEventListener('click', () => nudgeUi(-1));
applyUi();
$('tab-home').addEventListener('click', () => show('home'));
$('tab-duo').addEventListener('click', () => show('duo'));
$('tab-toss').addEventListener('click', () => show('toss'));
$('to-toss').addEventListener('click', () => { show('toss'); $('tab-toss').focus(); });
$('tab-board').addEventListener('click', () => { show('board'); if (Date.now() - lastOk > 15000 || !boardInfo.running) refresh(); });
$('tab-myinvest').addEventListener('click', () => show('myinvest'));
$('to-board').addEventListener('click', () => { show('board'); if (Date.now() - lastOk > 15000 || !boardInfo.running) refresh(); });
$('btn-hub-update')?.addEventListener('click', async () => {
  const btn = $('btn-hub-update');
  const orig = btn.textContent;
  btn.disabled = true;
  btn.textContent = '업데이트 확인 중…';
  const r = await post('/api/update', {});
  if (!r.ok) {
    btn.textContent = '업데이트 실패';
    alert(r.body?.error ?? '업데이트에 실패했습니다');
    btn.disabled = false;
    setTimeout(() => { btn.textContent = orig; }, 2500);
    return;
  }
  if (!r.body.updated && !r.body.restarting) {
    btn.textContent = '이미 최신 버전';
    btn.disabled = false;
    setTimeout(() => { btn.textContent = orig; }, 2500);
    return;
  }
  btn.textContent = '재시작 중…';
  for (let i = 0; i < 30; i++) {
    await new Promise(ok => setTimeout(ok, 500));
    try {
      const p = await fetch('/api/ping', { cache: 'no-store', signal: timeout(2000) });
      if (p.ok) { location.reload(); return; }
    } catch { /* waiting for restarted server */ }
  }
  location.reload();
});
if (location.hash === '#board') show('board');
if (location.hash === '#myinvest') show('myinvest');
if (location.hash === '#duo') show('duo');
if (location.hash === '#toss') show('toss');


// ---- Claude Code on this Mac: which model, working or idle, tokens used, and (if switched on) how much of the limit is left ----
const modelName = id => { const m = /^claude-([a-z]+)-(\d+)-(\d+)/.exec(id ?? ''); return m ? `${m[1][0].toUpperCase()}${m[1].slice(1)} ${m[2]}.${m[3]}` : (id ?? '?'); };
const kmb = n => (!fin(n) ? '—' : n >= 1e12 ? '1T+' : n >= 1e9 ? `${(n / 1e9).toFixed(1)}B` : n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${(n / 1e3).toFixed(1)}K` : String(Math.round(n)));
const ago = s => { const sec = fin(s) ? Math.max(0, s) : 0; return sec < 60 ? `${Math.round(sec)}초 전` : sec < 3600 ? `${Math.round(sec / 60)}분 전` : `${Math.round(sec / 3600)}시간 전`; };
const hhmm = ms => new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', hour: '2-digit', minute: '2-digit', hour12: false }).format(ms);
const left = (ms, now) => { const m = Math.max(0, Math.round((ms - now) / 60000)); return m >= 60 * 24 ? `${Math.floor(m / 1440)}일 ${Math.floor((m % 1440) / 60)}시간 뒤` : m >= 60 ? `${Math.floor(m / 60)}시간 ${m % 60}분 뒤` : `${m}분 뒤`; };
const STATE_TEXT = { working: '작업 중', idle: '대기', stalled: '멈춘 듯' };

function qrow(label, w, now) {
  const row = el('div', 'qrow');
  const p = fin(w?.percent) ? Math.max(0, Math.min(100, w.percent)) : 0;
  const bar = el('div', 'bar'); const fill = el('i', p >= 80 ? 'hot' : ''); fill.style.width = `${p}%`; bar.append(fill);
  const when = fin(w?.resetsAt) && fin(now) ? ` · ${left(w.resetsAt, now)}(${hhmm(w.resetsAt)})` : ''; // no reset time: say nothing about it
  row.append(el('span', null, label), bar, el('span', null, `${fin(w?.percent) ? Math.round(p) : '—'}% 사용${when}`));
  return row;
}

function renderClaude(d) {
  const meta = $('claude-meta'), block = $('claude-block'), qbox = $('claude-quota'), list = $('claude-sessions'), tbl = $('claude-usage');
  clear(qbox); clear(list);
  if (!d.available) { meta.textContent = ''; list.append(el('li', 'empty', '이 앱에서는 Claude 기록을 읽지 않습니다')); tbl.hidden = true; return; }
  meta.textContent = d.working ? `지금 작업 중 ${d.working}개` : '지금은 모두 대기 중';
  block.hidden = !d.limit.blocked;
  if (d.limit.blocked) block.textContent = `5시간 사용 한도에 걸려 있습니다. ${hhmm(d.limit.resetsAt)}에 풀립니다 (${left(d.limit.resetsAt, d.now)}).`;
  if (d.quota) {
    if (d.quota.fiveHour) qbox.append(qrow('5시간 한도', d.quota.fiveHour, d.now));
    if (d.quota.sevenDay) qbox.append(qrow('주간 한도', d.quota.sevenDay, d.now));
  }
  if (!d.sessions.length) list.append(el('li', 'empty', '최근 6시간 안에 움직인 Claude Code 세션이 없습니다'));
  for (const s of d.sessions) {
    const li = el('li');
    li.append(el('span', `dot ${s.state}`), el('span', null, `${s.project} · ${STATE_TEXT[s.state] ?? s.state} · ${ago(s.ageSec)}`), el('span', 'chip model', modelName(s.model)));
    list.append(li);
  }
  const body = tbl.querySelector('tbody'); clear(body);
  const models = [...new Set([...d.windows.h5, ...d.windows.today, ...d.windows.d7].map(x => x.model))];
  const cell = (rows, m) => { const x = rows.find(r => r.model === m); return x ? `${kmb(x.input + x.output)} (${fin(x.messages) ? x.messages : '—'}회)` : '—'; };
  for (const m of models) { const tr = el('tr'); tr.append(el('td', null, modelName(m)), el('td', null, cell(d.windows.h5, m)), el('td', null, cell(d.windows.today, m)), el('td', null, cell(d.windows.d7, m))); body.append(tr); }
  tbl.hidden = !models.length;
}
let claudeBusy = false;
async function refreshClaude() {
  if (claudeBusy || document.hidden || authLocked) return;
  claudeBusy = true;
  try { const r = await fetch('/api/claude', { cache: 'no-store', signal: timeout(30000) }); if (r.ok) renderClaude(await r.json()); } catch { /* the page keeps its last numbers */ } finally { claudeBusy = false; }
}
setInterval(() => { if (!document.hidden && !authLocked) refreshClaude(); }, 10000);
refreshClaude();


// ---- 둘이 같이: one question to Claude (this Mac's Claude Code) and Gemini; the answers are shown as plain text ----
const duoPost = async (path, body, ms) => {
  try {
    const r = await fetch(path, { method: 'POST', headers: { 'content-type': 'application/json', 'x-jarvis': '1' }, body: JSON.stringify(body ?? {}), signal: timeout(ms) });
    return { ok: r.ok, body: await r.json().catch(() => ({})) };
  } catch {
    return { ok: false, body: { error: '서버에 연결하지 못했습니다. 허브가 켜져 있는지 확인하세요' } };
  }
};
const duoSide = (pre, msEl, side) => {
  pre.textContent = side?.ok ? side.text : (side?.error ?? '응답이 없습니다');
  pre.className = `duo-ans${side?.ok ? '' : ' err'}`;
  msEl.textContent = fin(side?.ms) ? `${(side.ms / 1000).toFixed(1)}초` : '';
};
async function duoRefresh() {
  try {
    const r = await fetch('/api/duo', { cache: 'no-store', signal: timeout(8000) });
    const d = await r.json();
    if (!d.available) { $('duo-status').textContent = '이 앱에서는 사용할 수 없습니다'; return; }
    $('duo-status').textContent = `Claude Code ${d.claude?.found ? '찾음' : '못 찾음'} · Gemini 키 ${d.gemini?.keyStored ? '있음' : '없음 (아래 안내 참고)'} · 오늘 ${d.usage?.used ?? '?'}/${d.usage?.cap ?? '?'}회 사용`;
    if (!d.gemini?.keyStored) $('duo-help').open = true;
  } catch { $('duo-status').textContent = '상태를 확인하지 못했습니다'; }
}
function duoBusy(on) {
  const hadFocus = document.activeElement === $('duo-go') || document.activeElement === $('duo-check');
  $('duo-go').disabled = on; $('duo-check').disabled = on; $('duo-stop').hidden = !on;
  if (on && hadFocus) $('duo-stop').focus(); // the focused button just went away: keep the keyboard on the page
  if (!on && document.activeElement === document.body) $('duo-go').focus();
}
$('duo-go').addEventListener('click', async () => {
  const q = $('duo-q').value;
  if (!q.trim()) { $('duo-msg').textContent = '질문을 먼저 쓰세요'; return; }
  const mode = document.querySelector('input[name="duo-mode"]:checked')?.value === 'parallel' ? 'parallel' : 'collab';
  duoBusy(true);
  $('duo-msg').textContent = mode === 'collab' ? '질문에 맞게 주담당 모델 배정 → 상호 보완 통합 중 (최대 2분)…' : '두 쪽에 묻는 중입니다 (최대 2분)…';
  const fw = $('duo-final-wrap');
  if (fw) {
    fw.hidden = mode !== 'collab';
    if (mode === 'collab') {
      $('duo-final').textContent = '주담당 초안 작성 → 파트너 보완·통합 중…';
      $('duo-final').className = 'duo-ans wait';
      $('duo-final-ms').textContent = '';
      $('duo-route-badge').textContent = '자동 배정 중…';
    }
  }
  for (const id of ['duo-c', 'duo-g']) { $(id).textContent = '기다리는 중…'; $(id).className = 'duo-ans wait'; }
  $('duo-c-ms').textContent = ''; $('duo-g-ms').textContent = '';
  const r = await duoPost('/api/duo', { question: q, mode }, 180000);
  duoBusy(false);
  if (!r.ok) {
    if (fw) fw.hidden = true;
    for (const id of ['duo-c', 'duo-g']) { $(id).textContent = ''; $(id).className = 'duo-ans'; }
    $('duo-msg').textContent = r.body.error ?? '실패했습니다';
    duoRefresh();
    return;
  }
  if (fw && r.body.mode === 'collab' && r.body.final) {
    fw.hidden = false;
    $('duo-route-badge').textContent = r.body.routing?.reason ?? '자동 협업 완료';
    duoSide($('duo-final'), $('duo-final-ms'), r.body.final);
  } else if (fw) {
    fw.hidden = true;
  }
  duoSide($('duo-c'), $('duo-c-ms'), r.body.claude); duoSide($('duo-g'), $('duo-g-ms'), r.body.gemini);
  $('duo-msg').textContent = '';
  duoRefresh();
});
$('duo-stop').addEventListener('click', async () => { $('duo-msg').textContent = '중지하는 중…'; await duoPost('/api/duo/cancel', {}, 8000); });
$('duo-check').addEventListener('click', async () => {
  duoBusy(true); $('duo-msg').textContent = '점검하는 중…';
  const r = await duoPost('/api/duo/check', {}, 130000);
  duoBusy(false);
  if (!r.ok) { $('duo-msg').textContent = r.body.error ?? '점검하지 못했습니다'; return; }
  const part = (name, s) => `${name}: ${s?.ok ? '정상' : (s?.error ?? '실패')}`;
  $('duo-msg').textContent = `${part('Claude', r.body.claude)}  ·  ${part('Gemini', r.body.gemini)}`;
});
$('duo-keycmd-copy').addEventListener('click', async () => {
  const b = $('duo-keycmd-copy');
  try { await navigator.clipboard.writeText($('duo-keycmd').textContent); b.textContent = '복사했습니다'; }
  catch { const rg = document.createRange(); rg.selectNodeContents($('duo-keycmd')); const sel = getSelection(); sel.removeAllRanges(); sel.addRange(rg); b.textContent = '선택했습니다. Cmd+C를 누르세요'; }
  setTimeout(() => { b.textContent = '명령 복사'; }, 2500);
});


// ---- 공시 (DART): recent filings of the stocks in config ----
let dartBusy = false;
function renderDart(d) {
  const off = $('dart-off'), ul = $('dart-rows'); clear(ul);
  if (!d || d.available === false) { off.hidden = false; off.textContent = '이 서버에서는 공시를 쓸 수 없습니다'; $('dart-meta').textContent = ''; return; }
  if (document.activeElement !== $('dart-stocks')) $('dart-stocks').value = (Array.isArray(d.stocks) ? d.stocks : []).join(', ');
  if (d.ok === false) { off.hidden = false; off.textContent = typeof d.error === 'string' ? d.error : '공시를 받지 못했습니다'; $('dart-meta').textContent = ''; if (d.hasKey === false || !(d.stocks || []).length) $('dart-help').open = true; return; }
  off.hidden = true;
  $('dart-meta').textContent = `최근 ${fin(d.days) ? d.days : 14}일`;
  for (const r of Array.isArray(d.rows) ? d.rows : []) {
    const li = el('li');
    li.append(el('b', '', `${typeof r.name === 'string' && r.name ? r.name : ''} ${typeof r.code === 'string' ? r.code : ''}`.trim()));
    if (r.error) { li.append(el('span', 'flat', ` ${typeof r.error === 'string' ? r.error : '받지 못함'}`)); ul.append(li); continue; }
    const items = Array.isArray(r.items) ? r.items : [];
    if (!items.length) { li.append(el('span', 'flat', ' 최근 공시가 없습니다')); ul.append(li); continue; }
    const sub = el('ul', 'rows');
    for (const it of items) {
      const row = el('li');
      row.append(el('span', 'hint', `${typeof it.date === 'string' ? it.date : ''} `));
      const url = typeof it.url === 'string' && /^https:\/\/dart\.fss\.or\.kr\//.test(it.url) ? it.url : null; // only DART's own viewer is ever linked
      if (url) { const a = el('a', '', typeof it.title === 'string' ? it.title : ''); a.href = url; a.target = '_blank'; a.rel = 'noopener noreferrer'; row.append(a); }
      else row.append(document.createTextNode(typeof it.title === 'string' ? it.title : ''));
      sub.append(row);
    }
    li.append(sub);
    ul.append(li);
  }
}
async function refreshDart() {
  if (dartBusy || authLocked) return;
  dartBusy = true;
  try { const r = await fetch('/api/dart', { cache: 'no-store', headers: { 'x-jarvis': '1' }, signal: timeout(40000) }); if (r.ok) renderDart(await r.json()); } catch { /* keeps the last list */ } finally { dartBusy = false; }
}
$('dart-save').addEventListener('click', async () => {
  const codes = $('dart-stocks').value.split(/[,\s]+/).filter(Boolean);
  const r = await fetch('/api/config', { method: 'POST', headers: { 'content-type': 'application/json', 'x-jarvis': '1' }, body: JSON.stringify({ watchKr: codes }) }).catch(() => null);
  const j = r && r.ok ? await r.json().catch(() => null) : null;
  const kept = Array.isArray(j?.watchKr) ? j.watchKr.length : null;
  $('dart-saved').textContent = !r || !r.ok ? '저장하지 못했습니다' : kept != null && kept < new Set(codes.map(c => c.toUpperCase())).size ? `${kept}개를 저장했습니다. 형식(영문 대문자·숫자 6자리)이 맞지 않은 코드는 뺐습니다` : '저장했습니다';
  if (r && r.ok) refreshDart();
});
setInterval(() => { if (!document.hidden && !authLocked) refreshDart(); }, 10 * 60_000);
refreshDart();

// ---- Google Authenticator (TOTP) lock, login, logout (wipes Toss/MyInvest & stops server) ----
function wipeSensitiveViews() {
  myinvestInfo = { url: '' };
  if (typeof closeLevels === 'function') closeLevels(); // the 종목 분석 panel and its chart (average price line) go with the lock
  const mf = $('myinvestframe');
  if (mf) { mf.setAttribute('src', 'about:blank'); mf.removeAttribute('src'); mf.hidden = true; }
  const bf = $('boardframe');
  if (bf) { bf.setAttribute('src', 'about:blank'); bf.removeAttribute('src'); bf.hidden = true; }
  if (view === 'myinvest' || view === 'board') show('home');
}

function showAuthLock(desc, stopped = false) {
  authLocked = true;
  wipeSensitiveViews();
  const ov = $('auth-lock');
  if (!ov) return;
  ov.hidden = false;
  if ($('auth-desc') && desc) $('auth-desc').textContent = desc;
  const codeEl = $('auth-code');
  const btnEl = $('btn-auth-login');
  if (codeEl) { codeEl.hidden = stopped; codeEl.value = ''; }
  if (btnEl) btnEl.hidden = stopped;
  if (!stopped && codeEl) setTimeout(() => codeEl.focus(), 50);
}

function updateOtpUi(st) {
  const enabled = Boolean(st?.enabled);
  const badge = $('otp-state');
  if (badge) {
    badge.textContent = enabled ? `활성화됨 (${st.idleTimeoutMin ?? 15}분 자동잠금)` : '미설정 (잠금 꺼짐)';
    badge.className = `chip ${enabled ? 'ok' : ''}`;
  }
  if ($('btn-auth-logout')) $('btn-auth-logout').hidden = !enabled;
  if ($('btn-otp-disable')) $('btn-otp-disable').hidden = !enabled;
  if ($('btn-otp-start')) $('btn-otp-start').textContent = enabled ? '구글 OTP 키 재발급' : '구글 OTP 등록 시작';
}

async function checkAuthStatus() {
  try {
    const r = await fetch('/api/auth/status', { cache: 'no-store', signal: timeout(5000) });
    if (!r.ok) return;
    const st = await r.json();
    updateOtpUi(st);
    if (st.enabled && !st.authenticated) {
      showAuthLock('Google Authenticator 6자리 코드를 입력해 로그인하세요.');
    } else {
      authLocked = false;
      if ($('auth-lock')) $('auth-lock').hidden = true;
    }
  } catch { /* server starting */ }
}

$('auth-form')?.addEventListener('submit', async e => {
  e.preventDefault();
  const code = ($('auth-code')?.value || '').trim();
  const errEl = $('auth-err');
  errEl.textContent = '';
  const r = await post('/api/auth/login', { code });
  if (!r.ok) {
    errEl.textContent = r.body?.error ?? '로그인에 실패했습니다';
    if ($('auth-code')) { $('auth-code').value = ''; $('auth-code').focus(); }
    return;
  }
  authLocked = false;
  $('auth-lock').hidden = true;
  await checkAuthStatus();
  refresh();
  refreshClaude();
  refreshDart();
});

$('btn-auth-logout')?.addEventListener('click', async () => {
  wipeSensitiveViews();
  await post('/api/auth/logout', { stopServer: true });
  showAuthLock('안전하게 로그아웃되었습니다. 토스증권(MyInvest)·볼트·자비스 서버가 모두 종료되었습니다. 다시 사용하려면 바탕화면 Jarvis Hub 아이콘을 실행하세요.', true);
});

$('btn-otp-start')?.addEventListener('click', async () => {
  const msg = $('otp-msg');
  msg.textContent = '설정 키 생성 중…';
  const r = await post('/api/auth/setup/start', {});
  if (!r.ok) { msg.textContent = r.body?.error ?? '생성 실패'; return; }
  $('otp-secret').textContent = r.body.secret;
  $('otp-setup-panel').hidden = false;
  $('otp-confirm-code').value = '';
  msg.textContent = '폰의 Google Authenticator에 위 설정 키를 등록한 뒤 6자리 코드를 입력하세요.';
});

$('btn-otp-copy')?.addEventListener('click', async () => {
  const sec = $('otp-secret')?.textContent || '';
  if (!sec) return;
  try { await navigator.clipboard.writeText(sec); $('otp-msg').textContent = '설정 키를 복사했습니다.'; }
  catch { $('otp-msg').textContent = '설정 키를 드래그해 복사하세요.'; }
});

$('btn-otp-confirm')?.addEventListener('click', async () => {
  const code = ($('otp-confirm-code')?.value || '').trim();
  const msg = $('otp-msg');
  const r = await post('/api/auth/setup/confirm', { code });
  if (!r.ok) { msg.textContent = r.body?.error ?? '코드 확인 실패'; return; }
  $('otp-setup-panel').hidden = true;
  msg.textContent = '구글 모바일 인증기 잠금이 활성화되었습니다! 이제 상단 🔒 로그아웃 버튼으로 언제든 잠그고 종료할 수 있습니다.';
  checkAuthStatus();
});

$('btn-otp-disable')?.addEventListener('click', async () => {
  const code = prompt('잠금을 해제하려면 Google Authenticator의 현재 6자리 코드를 입력하세요:');
  if (!code) return;
  const r = await post('/api/auth/disable', { code: code.trim() });
  $('otp-msg').textContent = r.ok ? '구글 OTP 잠금이 해제되었습니다.' : (r.body?.error ?? '해제 실패');
  if (r.ok) checkAuthStatus();
});

checkAuthStatus();
