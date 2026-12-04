import test from 'node:test';
import assert from 'node:assert/strict';
import { boardVsToss, holdingsFlow, krCode } from '../server/insight.mjs';

const row = (symbol, amount, rank = 1, name = null) => ({ symbol, name, amount, rank });
const FLOW = {
  investors: {
    foreigner: { at: 'T', buy: [row('005930', 9e10, 1, '삼성전자'), row('000660', 5e10, 2, 'SK하이닉스')], sell: [row('035420', 4e10, 1, 'NAVER')] },
    institution: { at: 'T', buy: [row('035420', 3e10, 1, 'NAVER')], sell: [row('005380', 2e10, 1, '현대차')] },
    individual: { at: 'T', buy: [row('005380', 8e10, 1, '현대차')], sell: [row('005930', 7e10, 1, '삼성전자')] },
  },
};

test('krCode accepts Toss, Yahoo and A-prefixed Korean codes and nothing else', () => {
  assert.equal(krCode('005930'), '005930');
  assert.equal(krCode('005930.KS'), '005930');
  assert.equal(krCode('035720.kq'), '035720');
  assert.equal(krCode('A005930'), '005930');
  assert.equal(krCode('0000D0'), '0000D0');
  for (const bad of ['AAPL', '', null, 5930, '12345', '1234567', '005930.US', ' ']) assert.equal(krCode(bad), null, String(bad));
});

test('holdingsFlow: only my Korean holdings that are in the ranking, with every investor that lists them', () => {
  const acct = { items: [{ symbol: '005930', name: '삼성전자', market: 'KR' }, { symbol: '035420', name: 'NAVER', market: 'KR' }, { symbol: 'AAPL', name: 'Apple', market: 'US' }, { symbol: '373220', name: 'LG에너지솔루션', market: 'KR' }] };
  const r = holdingsFlow(acct, FLOW);
  assert.equal(r.held, 3); // AAPL is not counted: no Toss flow ranking for US stocks
  assert.deepEqual(r.matched.map(m => m.symbol).sort(), ['005930', '035420']);
  const ss = r.matched.find(m => m.symbol === '005930');
  assert.deepEqual(ss.flows.map(f => `${f.who}:${f.side}`).sort(), ['개인:sell', '외국인:buy']);
  assert.equal(ss.name, '삼성전자');
});

test('holdingsFlow carries nothing of the holdings but the name: no quantity, price or profit', () => {
  const acct = { items: [{ symbol: '005930', name: '삼성전자', market: 'KR', quantity: 123, value: 9e8, pl: 5e7, avgPrice: 71111 }] };
  const text = JSON.stringify(holdingsFlow(acct, FLOW));
  for (const secret of ['123', '900000000', '50000000', '71111']) assert.ok(!new RegExp(`(^|[^0-9])${secret}([^0-9]|$)`).test(text), secret);
  assert.ok(!/quantity|avgPrice|"pl"|"value"/.test(text));
});

test('holdingsFlow copes with no account, no flow and junk', () => {
  assert.deepEqual(holdingsFlow(null, FLOW), { held: 0, matched: [] });
  assert.deepEqual(holdingsFlow({ items: [{ symbol: '005930' }] }, null), { held: 1, matched: [] });
  assert.deepEqual(holdingsFlow({ items: 'x' }, { investors: { foreigner: { buy: 'x', sell: [null, {}] } } }), { held: 0, matched: [] });
});

const board = (up, down, extra = {}) => ({ running: true, marketOpen: false, asOf: 'B', up, down, ...extra });
const b = (symbol, name, changePct = 1.5) => ({ symbol, name, changePct, label: '라벨' });

test('boardVsToss: same direction, conflict, board-only and toss-only', () => {
  const r = boardVsToss(board(
    [b('005930', '삼성전자'), b('035420', 'NAVER'), b('999990', '보드만')],
    [b('005380', '현대차')],
  ), FLOW);
  // 삼성전자: board up + foreigner buys (+ individual sells, ignored) -> agree
  assert.ok(r.agree.some(x => x.symbol === '005930' && x.board === '매집'));
  // NAVER: board up, foreigner SELLS but institution BUYS -> mixed conflict, never a clean agreement
  const nv = r.conflict.find(x => x.symbol === '035420'); assert.ok(nv && nv.mixed === true);
  // 현대차: board down + institution sells (individual buys is ignored) -> agree
  assert.ok(r.agree.some(x => x.symbol === '005380' && x.board === '분산'));
  assert.deepEqual(r.boardOnly.map(x => x.symbol), ['999990']);
  assert.deepEqual(r.tossOnly.map(x => x.symbol), ['000660']); // SK하이닉스: foreigner buys but not on the board's lists
});

test('boardVsToss: a board riser that smart money sells is a plain conflict; individuals alone never count', () => {
  const flow = { investors: { foreigner: { buy: [], sell: [row('005930', 1e10)] }, institution: { buy: [], sell: [] }, individual: { buy: [row('000660', 1e10)], sell: [] } } };
  const r = boardVsToss(board([b('005930', '삼성전자'), b('000660', 'SK하이닉스')], []), flow);
  assert.deepEqual(r.conflict.map(x => x.symbol), ['005930']); assert.equal(r.conflict[0].mixed, undefined);
  assert.deepEqual(r.boardOnly.map(x => x.symbol), ['000660']); // only the individual list has it: not agreement
  assert.deepEqual(r.agree, []);
});

test('boardVsToss: Yahoo-style board symbols match Toss codes; duplicates are counted once; an off board says so', () => {
  const r = boardVsToss(board([b('005930.KS', '삼성전자')], [b('005930', '삼성전자')]), FLOW);
  assert.equal(r.agree.length + r.conflict.length + r.boardOnly.length, 1);
  assert.deepEqual(boardVsToss({ running: false, error: 'x' }, FLOW), { running: false });
  assert.deepEqual(boardVsToss(null, FLOW), { running: false });
});

test('boardVsToss survives junk rows', () => {
  const r = boardVsToss(board([null, {}, { symbol: 5 }, b('005930')], 'x'), { investors: { foreigner: { buy: [row('005930', NaN, 'a')], sell: [] } } });
  assert.equal(r.running, true);
  assert.equal(r.agree.length, 1); assert.equal(r.agree[0].flows[0].amount, null); assert.equal(r.agree[0].flows[0].rank, null);
});

test('boardVsToss: a name in both of the board\'s lists is shown once and not judged; a name only individuals buy is not "toss only"; one name in two lists is "toss only" once', () => {
  const flow = { investors: { foreigner: { buy: [row('000660', 1e10), row('035420', 1e10)], sell: [row('005930', 1e10)] }, institution: { buy: [row('000660', 2e10)], sell: [] }, individual: { buy: [row('373220', 9e10)], sell: [] } } };
  const r = boardVsToss(board([b('005930', '삼성전자')], [b('005930.KS', '삼성전자')]), flow);
  assert.deepEqual(r.boardOnly.map(x => x.symbol), ['005930']); assert.match(r.boardOnly[0].board, /매집·분산/);
  assert.deepEqual(r.agree.concat(r.conflict), []);
  assert.deepEqual(r.tossOnly.map(x => x.symbol).sort(), ['000660', '035420']); // 373220: individual only; 000660 once though two investors list it
});
