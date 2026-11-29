'use strict';
const $ = id => document.getElementById(id);
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
const clear = n => { while (n.firstChild) n.removeChild(n.firstChild); };

const dir = n => (n > 0 ? 'up' : n < 0 ? 'down' : 'flat');
const sign = n => (n > 0 ? '+' : n < 0 ? '−' : '');
const pct = n => `${sign(n)}${Math.abs(n).toFixed(2)}%`;
const num = (n, d = 2) => n.toLocaleString('ko-KR', { minimumFractionDigits: d, maximumFractionDigits: d });
const won = n => Math.round(n).toLocaleString('ko-KR');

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
    const rv = Number.isFinite(r.rvol) ? `상대거래량 ${r.rvol.toFixed(1)}배 · ` : '';
    li.append(el('span', 'meta', `${rv}확신 ${r.held}/${r.counted} · ${won(r.price)}원 · ${r.sector}`));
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
const timeout = ms => (AbortSignal.timeout ? AbortSignal.timeout(ms) : undefined);
async function refresh() {
  if (inflight) return;
  inflight = true;
  try {
    const r = await fetch('/api/hub', { cache: 'no-store', signal: timeout(20000) });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const d = await r.json();
    lastOk = Date.now(); failedAt = 0;
    $('chip-age').textContent = '방금 갱신';
    $('greeting').textContent = greeting(new Date(d.now));
    renderMarket(d.market); renderBoard(d.board); renderVault(d.vault);
    const cb = $('chip-board'); cb.textContent = d.board.running ? '보드 켜짐' : '보드 꺼짐'; cb.className = `chip ${d.board.running ? 'ok' : 'bad'}`;
    const cv = $('chip-vault'); cv.textContent = d.vault.found ? '볼트 연결됨' : '볼트 없음'; cv.className = `chip ${d.vault.found ? 'ok' : 'bad'}`;
  } catch (e) {
    failedAt = Date.now();
    $('chip-age').textContent = '서버에 연결하지 못했습니다';
  } finally {
    inflight = false;
  }
}
setInterval(() => { if (!document.hidden) refresh(); }, 60000);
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
  const body = {}; if ($('cfg-vault').value.trim()) body.vaultDir = $('cfg-vault').value; if ($('cfg-board').value.trim()) body.boardUrl = $('cfg-board').value;
  const r = await post('/api/config', body);
  $('cfg-msg').textContent = r.ok ? '저장했습니다' : r.body.error ?? '저장하지 못했습니다';
  if (r.ok) refresh();
});
refresh();

// ---- the board tab: the board runs next to the hub (started by the hub) and is shown inside this page ----
let view = 'home';
function show(v) {
  view = v;
  const board = v === 'board';
  $('view-home').hidden = board; $('view-board').hidden = !board;
  for (const [id, on] of [['tab-home', !board], ['tab-board', board]]) { $(id).classList.toggle('on', on); $(id).setAttribute('aria-selected', String(on)); }
  document.body.classList.toggle('on-board', board);
  $('zoom-board').hidden = !board; $('zoom-ui').hidden = board; $('boardview-open').hidden = !board;
  history.replaceState(null, '', board ? '#board' : location.pathname);
  syncBoardView();
}
function syncBoardView() {
  if (view !== 'board') return;
  const frame = $('boardframe'), msg = $('boardview-msg');
  $('boardview-open').href = boardInfo.url || '#';
  $('boardview-status').textContent = boardInfo.running ? '' : '보드를 기다리는 중…';
  if (boardInfo.running) {
    msg.hidden = true; frame.hidden = false;
    if (!frame.getAttribute('src')) frame.setAttribute('src', boardInfo.url); // loaded once, the first time it can answer
  } else {
    frame.hidden = true; msg.hidden = false; msg.textContent = boardText(boardInfo);
    if (['managed', 'external'].includes(boardInfo.mode)) setTimeout(() => { if (view === 'board' && !boardInfo.running) refresh(); }, 3000); // keep looking while it starts
  }
}
// ---- sizes: the board has its own zoom (the page is scaled, so even small print in it gets big), the home page has a text size ----
const SIZES = { bz: { key: 'jarvis.boardZoom', css: '--bz', min: 0.7, max: 2.5, step: 0.1, dflt: 1 }, uz: { key: 'jarvis.uiZoom', css: '--ui', min: 1, max: 1.9, step: 0.1, dflt: 1.15 } };
const size = { bz: SIZES.bz.dflt, uz: SIZES.uz.dflt };
for (const [k, c] of Object.entries(SIZES)) { try { const v = Number(localStorage.getItem(c.key)); if (v >= c.min && v <= c.max) size[k] = v; } catch { /* no storage: defaults */ } }
function applySizes() {
  for (const [k, c] of Object.entries(SIZES)) document.documentElement.style.setProperty(c.css, String(size[k]));
  $('bz-reset').textContent = `${Math.round(size.bz * 100)}%`;
}
function nudge(k, dir) {
  const c = SIZES[k];
  size[k] = dir === 0 ? c.dflt : Math.min(c.max, Math.max(c.min, Math.round((size[k] + dir * c.step) * 100) / 100));
  try { localStorage.setItem(c.key, String(size[k])); } catch { /* not saved */ }
  applySizes();
}
$('bz-in').addEventListener('click', () => nudge('bz', 1)); $('bz-out').addEventListener('click', () => nudge('bz', -1)); $('bz-reset').addEventListener('click', () => nudge('bz', 0));
$('uz-in').addEventListener('click', () => nudge('uz', 1)); $('uz-out').addEventListener('click', () => nudge('uz', -1));
applySizes();
$('tab-home').addEventListener('click', () => show('home'));
$('tab-board').addEventListener('click', () => { show('board'); refresh(); });
$('to-board').addEventListener('click', () => { show('board'); refresh(); });
if (location.hash === '#board') show('board');


// ---- Claude Code on this Mac: which model, working or idle, tokens used, and (if switched on) how much of the limit is left ----
const modelName = id => { const m = /^claude-([a-z]+)-(\d+)-(\d+)/.exec(id ?? ''); return m ? `${m[1][0].toUpperCase()}${m[1].slice(1)} ${m[2]}.${m[3]}` : (id ?? '?'); };
const kmb = n => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${(n / 1e3).toFixed(1)}K` : String(n));
const ago = sec => (sec < 60 ? `${sec}초 전` : sec < 3600 ? `${Math.round(sec / 60)}분 전` : `${Math.round(sec / 3600)}시간 전`);
const hhmm = ms => new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', hour: '2-digit', minute: '2-digit', hour12: false }).format(ms);
const left = (ms, now) => { const m = Math.max(0, Math.round((ms - now) / 60000)); return m >= 60 * 24 ? `${Math.floor(m / 1440)}일 ${Math.floor((m % 1440) / 60)}시간 뒤` : m >= 60 ? `${Math.floor(m / 60)}시간 ${m % 60}분 뒤` : `${m}분 뒤`; };
const STATE_TEXT = { working: '작업 중', idle: '대기', stalled: '멈춘 듯' };

function qrow(label, w, now) {
  const row = el('div', 'qrow');
  const bar = el('div', 'bar'); const fill = el('i', w.percent >= 80 ? 'hot' : ''); fill.style.width = `${w.percent}%`; bar.append(fill);
  row.append(el('span', null, label), bar, el('span', null, `${Math.round(w.percent)}% 사용 · ${left(w.resetsAt, now)}(${hhmm(w.resetsAt)})`));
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
  if (!d.quota && !claudeHowShown) { $('claude-how').open = true; claudeHowShown = true; } // opened once, then left to the reader
  $('claude-cmd').textContent = `"statusLine": { "type": "command", "command": ${JSON.stringify(d.statusline.command)} }`;
  $('claude-setup').textContent = d.statusline.setup;
  if (!d.sessions.length) list.append(el('li', 'empty', '최근 6시간 안에 움직인 Claude Code 세션이 없습니다'));
  for (const s of d.sessions) {
    const li = el('li');
    li.append(el('span', `dot ${s.state}`), el('span', null, `${s.project} · ${STATE_TEXT[s.state] ?? s.state} · ${ago(s.ageSec)}`), el('span', 'chip model', modelName(s.model)));
    list.append(li);
  }
  const body = tbl.querySelector('tbody'); clear(body);
  const models = [...new Set([...d.windows.h5, ...d.windows.today, ...d.windows.d7].map(x => x.model))];
  const cell = (rows, m) => { const x = rows.find(r => r.model === m); return x ? `${kmb(x.input + x.output)} (${x.messages}회)` : '—'; };
  for (const m of models) { const tr = el('tr'); tr.append(el('td', null, modelName(m)), el('td', null, cell(d.windows.h5, m)), el('td', null, cell(d.windows.today, m)), el('td', null, cell(d.windows.d7, m))); body.append(tr); }
  tbl.hidden = !models.length;
}
// "copy" buttons: the text of the box next to them; if the browser refuses, the text is selected so Cmd+C works
for (const [btn, box] of [['claude-setup-copy', 'claude-setup'], ['claude-cmd-copy', 'claude-cmd']]) {
  $(btn).addEventListener('click', async () => {
    const pre = $(box);
    try { await navigator.clipboard.writeText(pre.textContent); $(btn).textContent = '복사했습니다'; }
    catch { const r = document.createRange(); r.selectNodeContents(pre); const sel = getSelection(); sel.removeAllRanges(); sel.addRange(r); $(btn).textContent = '선택했습니다. Cmd+C를 누르세요'; }
    setTimeout(() => { $(btn).textContent = btn.includes('setup') ? '명령 복사' : '줄 복사'; }, 2500);
  });
}
let claudeHowShown = false;
let claudeBusy = false;
async function refreshClaude() {
  if (claudeBusy || document.hidden) return;
  claudeBusy = true;
  try { const r = await fetch('/api/claude', { cache: 'no-store', signal: timeout(30000) }); if (r.ok) renderClaude(await r.json()); } catch { /* the page keeps its last numbers */ } finally { claudeBusy = false; }
}
setInterval(refreshClaude, 10000);
refreshClaude();
