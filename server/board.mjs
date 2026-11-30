// Highlights from the Order Flow Board running on this computer (http://localhost:5199 by default).
const pick = r => ({
  symbol: r.symbol,
  name: r.name,
  sector: r.sector,
  changePct: r.changePct,
  price: r.price,
  label: r.buildUp?.label ?? '',
  held: r.conviction?.held ?? 0,
  counted: r.conviction?.counted ?? 0,
  rvol: r.relativeVolume ?? null,
});

const get = async (base, path, fetchFn) => {
  const r = await fetchFn(`${base}${path}`, { signal: AbortSignal.timeout(2500) });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.json();
};

/** Volume-backed risers and fallers from the Korean board, or { running: false } when the board is off. */
export async function boardHighlights(base, fetchFn = fetch, limit = 5) {
  try {
    const [up, down] = await Promise.all([
      get(base, `/api/flow/kr?buildUp=ACCUMULATION&minChecks=3&limit=${limit}`, fetchFn),
      get(base, `/api/flow/kr?buildUp=DISTRIBUTION&minChecks=3&limit=${limit}`, fetchFn),
    ]);
    return {
      running: true,
      marketOpen: !!up.marketOpen,
      asOf: up.asOf ?? null,
      sessionDate: up.sessionDate ?? null,
      counts: up.counts ?? null,
      up: (up.results ?? []).map(pick),
      down: (down.results ?? []).map(pick),
    };
  } catch (e) {
    return { running: false, error: e instanceof Error ? e.message : String(e) };
  }
}
