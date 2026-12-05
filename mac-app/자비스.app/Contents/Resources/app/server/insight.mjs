// 수급 연결 (read-only): puts the Toss investor-flow ranking next to (5) my own holdings and (8) the Korean Order-Flow-Board's lists.
// Pure functions: no network, nothing stored. The holdings only decide WHICH flow rows are shown; no quantity, price or amount of mine leaves this file.
// Limit that must stay visible on screen: Toss gives only the top 5 net-buy and top 5 net-sell names per investor type, so "not listed" does not mean "no trading".

export const INVESTORS = { foreigner: '외국인', institution: '기관', individual: '개인' };

/** A Korean code from either source: Toss "005930", Yahoo style "005930.KS" / "005930.KQ", or a leading "A". Anything else is not matched. */
export function krCode(s) {
  if (typeof s !== 'string') return null;
  const t = s.trim().toUpperCase().replace(/\.(KS|KQ)$/, '').replace(/^A(?=[0-9A-Z]{6}$)/, '');
  return /^[0-9][0-9A-Z]{5}$/.test(t) ? t : null; // new KRX codes may contain letters, but still start with a digit and have 6 characters
}

/** Every ranked row of the flow as { code, investor, side: 'buy'|'sell', amount, rank, name }. */
function flowRows(flow) {
  const out = [];
  for (const k of Object.keys(INVESTORS)) {
    const g = flow?.investors?.[k];
    if (!g) continue;
    for (const [side, rows] of [['buy', g.buy], ['sell', g.sell]]) {
      for (const r of Array.isArray(rows) ? rows : []) {
        const code = krCode(r?.symbol);
        if (code) out.push({ code, investor: k, side, amount: Number.isFinite(r.amount) ? r.amount : null, rank: Number.isFinite(r.rank) ? r.rank : null, name: typeof r.name === 'string' ? r.name : null });
      }
    }
  }
  return out;
}

const view = r => ({ investor: r.investor, who: INVESTORS[r.investor], side: r.side, amount: r.amount, rank: r.rank });

/**
 * 5. My holdings that appear in today's investor ranking.
 * Returns { held, matched: [{ symbol, name, flows: [...] }] }. `held` counts Korean holdings only (US stocks have no Toss flow ranking).
 */
export function holdingsFlow(account, flow) {
  const mine = new Map();
  for (const it of Array.isArray(account?.items) ? account.items : []) {
    if (it?.market === 'US') continue;
    const c = krCode(it?.symbol);
    if (c && !mine.has(c)) mine.set(c, typeof it.name === 'string' ? it.name : null);
  }
  const by = new Map();
  for (const r of flowRows(flow)) {
    if (!mine.has(r.code)) continue;
    if (!by.has(r.code)) by.set(r.code, { symbol: r.code, name: mine.get(r.code) ?? r.name, flows: [] });
    by.get(r.code).flows.push(view(r));
  }
  return { held: mine.size, matched: [...by.values()] };
}

/**
 * 8. The board's volume-backed risers (ACCUMULATION, `up`) and fallers (DISTRIBUTION, `down`) against Toss's net-buy / net-sell lists.
 * Smart-money investors are 외국인 and 기관; 개인 is shown but never counts as agreement.
 *   agree    board up   + foreigner/institution net BUY,  or board down + foreigner/institution net SELL
 *   conflict board up   + foreigner/institution net SELL, or board down + foreigner/institution net BUY
 *   boardOnly: on the board's lists but on none of Toss's. tossOnly: in Toss's foreigner/institution lists but not on the board's.
 */
export function boardVsToss(board, flow) {
  if (!board || board.running !== true) return { running: false };
  const rows = flowRows(flow);
  const bySym = new Map();
  for (const r of rows) { if (!bySym.has(r.code)) bySym.set(r.code, []); bySym.get(r.code).push(r); }
  const out = { running: true, agree: [], conflict: [], boardOnly: [], tossOnly: [], boardAsOf: board.asOf ?? null, marketOpen: !!board.marketOpen };
  const seen = new Set();
  const downCodes = new Set((Array.isArray(board.down) ? board.down : []).map(x => krCode(x?.symbol)).filter(Boolean));
  for (const [dir, list] of [['up', board.up], ['down', board.down]]) {
    for (const b of Array.isArray(list) ? list : []) {
      const code = krCode(b?.symbol);
      if (!code || seen.has(code)) continue;
      seen.add(code);
      const t = bySym.get(code) ?? [];
      const smart = t.filter(r => r.investor !== 'individual');
      const entry = { symbol: code, name: typeof b.name === 'string' ? b.name : (t[0]?.name ?? null), board: dir === 'up' ? '매집' : '분산', label: typeof b.label === 'string' ? b.label : '', changePct: Number.isFinite(b.changePct) ? b.changePct : null, flows: t.map(view) };
      if (dir === 'up' && downCodes.has(code)) { entry.board = '매집·분산 모두'; out.boardOnly.push(entry); continue; } // the board contradicts itself: no direction to compare
      const wantSide = dir === 'up' ? 'buy' : 'sell';
      const same = smart.some(r => r.side === wantSide), opposite = smart.some(r => r.side !== wantSide);
      if (same && !opposite) out.agree.push(entry);
      else if (opposite && !same) out.conflict.push(entry);
      else if (same && opposite) out.conflict.push({ ...entry, mixed: true }); // one investor type buys while another sells: not a clean agreement
      else out.boardOnly.push(entry);
    }
  }
  const tossSeen = new Set();
  for (const r of rows) {
    if (r.investor === 'individual' || seen.has(r.code) || tossSeen.has(r.code)) continue;
    tossSeen.add(r.code);
    out.tossOnly.push({ symbol: r.code, name: r.name, flows: (bySym.get(r.code) ?? []).map(view) });
  }
  return out;
}
