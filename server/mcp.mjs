// The hub as an MCP server (read-only), so a tool like Antigravity can ask it questions.
//   POST /mcp   JSON-RPC 2.0 over "streamable HTTP" (plain JSON replies; no streaming, no sessions)
// What it gives: the market snapshot, the Order Flow Board's highlights, and how busy Claude Code is (counts, models, tokens).
// What it never gives: the vault (notes, to-dos, paths), project or folder names, file paths. Whatever a tool returns is read by
// the model on the other side (Google's, for Antigravity), so only data that is fine to leave this computer is offered.
// It can only read: there is no tool that writes, runs a command, or changes a setting.
const SERVER = { name: 'jarvis-hub', version: '1.0.0' };
const PROTOCOLS = ['2025-06-18', '2025-03-26', '2024-11-05']; // the versions this server speaks; a client asking for another gets the newest of these

export const TOOLS = [
  { name: 'market_snapshot', description: '주요 지수와 환율, 암호화폐의 현재 시세 요약 (자비스 허브가 모은 값)', inputSchema: { type: 'object', properties: {}, additionalProperties: false } },
  { name: 'order_flow_board', description: '오더플로우 보드의 하이라이트 (수급 상위 종목)', inputSchema: { type: 'object', properties: {}, additionalProperties: false } },
  { name: 'claude_usage', description: '이 컴퓨터에서 Claude Code가 지금 어떤 모델로 일하는지, 처리 중인지, 최근 토큰 사용량 (프로젝트 이름과 경로는 빠짐)', inputSchema: { type: 'object', properties: {}, additionalProperties: false } },
];

const ok = (id, result) => ({ jsonrpc: '2.0', id, result });
const fail = (id, code, message) => ({ jsonrpc: '2.0', id: id ?? null, error: { code, message } });
const validId = id => typeof id === 'string' || (typeof id === 'number' && Number.isFinite(id));
const text = value => ({ content: [{ type: 'text', text: JSON.stringify(value) }] });

// The board is another program on this computer. Whatever it sends is cut down to plain numbers and short names before it
// leaves: no free text from it (an error message, a path, a token) can pass through.
const num = v => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const word = (v, max = 40) => (typeof v === 'string' && v.length <= max && !/[\\/<>]/.test(v) ? v : null);
const stamp = v => (typeof v === 'string' && /^[0-9T:+\-. Z]{4,40}$/.test(v) ? v : null);
const rowPublic = r => ({ symbol: typeof r?.symbol === 'string' && /^[A-Za-z0-9._-]{1,20}$/.test(r.symbol) ? r.symbol : null, name: word(r?.name), sector: word(r?.sector), changePct: num(r?.changePct), price: num(r?.price), label: word(r?.label), held: num(r?.held), counted: num(r?.counted), rvol: num(r?.rvol) });
export function boardPublic(b) {
  if (!b || b.running !== true) return { running: false };
  const counts = {};
  if (b.counts && typeof b.counts === 'object') for (const [k, v] of Object.entries(b.counts).slice(0, 20)) if (/^[A-Za-z_]{1,30}$/.test(k) && num(v) != null) counts[k] = v;
  const rows = x => (Array.isArray(x) ? x.slice(0, 20).map(rowPublic) : []);
  return { running: true, marketOpen: !!b.marketOpen, asOf: stamp(b.asOf), sessionDate: stamp(b.sessionDate), counts, up: rows(b.up), down: rows(b.down) };
}

/** The part of a Claude summary that may leave this computer: no project names, no ids. */
export function claudePublic(s) {
  return {
    working: s.working,
    sessions: (s.sessions ?? []).map(x => ({ model: x.model, state: x.state, ageSec: x.ageSec })),
    windows: s.windows,
    limit: { blocked: !!s.limit?.blocked, resetsAt: s.limit?.resetsAt ?? null },
  };
}

/** `sources`: { market(), board(), claude() } each returning the data (or throwing). Returns async handle(message) -> reply | null. */
export function createMcp(sources) {
  async function one(m) {
    if (!m || typeof m !== 'object' || Array.isArray(m) || m.jsonrpc !== '2.0' || typeof m.method !== 'string') return fail(validId(m?.id) ? m.id : null, -32600, 'Invalid Request');
    if (m.id === undefined) return null; // a notification: accepted, never answered (and nothing it says is acted on)
    if (!validId(m.id)) return fail(null, -32600, 'Invalid Request');
    const isNote = false;
    try {
      switch (m.method) {
        case 'initialize': {
          const v = m.params?.protocolVersion;
          return ok(m.id, { protocolVersion: PROTOCOLS.includes(v) ? v : PROTOCOLS[0], capabilities: { tools: {} }, serverInfo: SERVER, instructions: '읽기 전용입니다. 시세, 오더플로우 보드, Claude Code 사용 현황만 줍니다.' });
        }
        case 'ping': return ok(m.id, {});
        case 'tools/list': return ok(m.id, { tools: TOOLS });
        case 'tools/call': {
          const name = m.params?.name;
          if (!TOOLS.some(t => t.name === name)) return fail(m.id, -32602, 'Unknown tool');
          try {
            const data = name === 'market_snapshot' ? await sources.market() : name === 'order_flow_board' ? boardPublic(await sources.board()) : claudePublic(await sources.claude());
            return ok(m.id, text(data));
          } catch {
            return ok(m.id, { ...text({ error: '지금은 가져오지 못했습니다' }), isError: true });
          }
        }
        default:
          if (m.method.startsWith('notifications/')) return null;
          return isNote ? null : fail(m.id, -32601, 'Method not found');
      }
    } catch {
      return isNote ? null : fail(m.id, -32603, 'Internal error');
    }
  }
  return async function handle(body) {
    if (Array.isArray(body)) {
      if (!body.length || body.length > 20) return fail(null, -32600, 'Invalid Request');
      const out = (await Promise.all(body.map(one))).filter(Boolean);
      return out.length ? out : null;
    }
    return one(body);
  };
}
