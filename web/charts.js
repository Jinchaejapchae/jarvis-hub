'use strict';
// Small chart helpers for the 토스증권 tab: pure SVG / CSS, no libraries. Loaded after app.js (uses its `el`).
// The geometry is plain functions (exported for tests when loaded by Node), the drawing is DOM code.
// Every chart has a text twin (legend, labels, a one-line summary) so colour is never the only carrier, and an aria-label.
const Charts = (() => {
  const NS = 'http://www.w3.org/2000/svg';
  const PALETTE = ['#2c66d4', '#d9822b', '#2fa75a', '#8a5bd6', '#d4467a', '#1fa5a5']; // readable on both the light and the dark card
  const OTHER = '#8d94a8';
  const fin = n => typeof n === 'number' && Number.isFinite(n);

  /** Biggest first, at most `max` named slices, the rest merged into one "기타". Non-positive and non-finite values are left out. */
  function slices(items, max = 6) {
    const good = items.filter(x => fin(x.value) && x.value > 0).sort((a, b) => b.value - a.value);
    const total = good.reduce((s, x) => s + x.value, 0);
    if (!(total > 0)) return { total: 0, slices: [] };
    const head = good.slice(0, max), rest = good.slice(max);
    const out = head.map((x, i) => ({ label: x.label, value: x.value, color: PALETTE[i % PALETTE.length] }));
    if (rest.length) out.push({ label: `기타 ${rest.length}개`, value: rest.reduce((s, x) => s + x.value, 0), color: OTHER });
    return { total, slices: out.map(x => ({ ...x, frac: x.value / total })) };
  }
  /** Where each slice starts (0..1) on the ring. */
  const ringStarts = fracs => { let acc = 0; return fracs.map(f => { const s = acc; acc += f; return s; }); };

  /** A signed bar: which side of the centre line and how long (0..100 %) against the largest absolute value. */
  const signedBar = (v, max) => ({ side: v >= 0 ? 'pos' : 'neg', pct: fin(v) && max > 0 ? Math.min(100, Math.abs(v) / max * 100) : 0 });

  /** Map values to pixel positions: x evenly, y from `lo`..`hi` (top = hi). A flat series sits in the middle. */
  function scaleLine(values, w, h, pad = 6) {
    const lo = Math.min(...values), hi = Math.max(...values), span = hi - lo;
    const n = values.length;
    return { lo, hi, pts: values.map((v, i) => [n === 1 ? w / 2 : pad + (w - 2 * pad) * i / (n - 1), span === 0 ? h / 2 : pad + (h - 2 * pad) * (1 - (v - lo) / span)]) };
  }
  /** Candle geometry: one entry per candle with the x centre, body (open..close) and wick (low..high) in pixels; `up` = close >= open. */
  function candleGeometry(cs, w, h, pad = 6) {
    if (!cs.length) return { lo: 0, hi: 0, items: [], bw: 0 };
    const lo = Math.min(...cs.map(c => c.l)), hi = Math.max(...cs.map(c => c.h)), span = hi - lo;
    const slot = (w - 2 * pad) / cs.length, bw = Math.max(1, Math.min(14, slot * 0.7));
    const y = v => (span === 0 ? h / 2 : pad + (h - 2 * pad) * (1 - (v - lo) / span)); // every price the same: the candle sits in the middle
    return { lo, hi, bw, items: cs.map((c, i) => ({ x: pad + slot * (i + 0.5), up: c.c >= c.o, bodyTop: Math.min(y(c.o), y(c.c)), bodyH: Math.max(1, Math.abs(y(c.o) - y(c.c))), wickTop: y(c.h), wickBottom: y(c.l) })) };
  }

  const svg = (tag, attrs = {}, kids = []) => { const e = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v)); for (const k of kids) e.append(k); return e; };
  const text = (s, attrs) => { const t = svg('text', attrs); t.textContent = s; return t; };

  /** Donut + legend. `label` is read by screen readers. */
  function donut(items, { label = '비중', center = '' } = {}) {
    const { slices: sl } = slices(items);
    const box = el('div', 'donut');
    if (!sl.length) { box.append(el('div', 'empty', '표시할 값이 없습니다')); return box; }
    const R = 42, C = 2 * Math.PI * R, starts = ringStarts(sl.map(s => s.frac));
    const g = svg('svg', { viewBox: '0 0 120 120', role: 'img', 'aria-label': `${label}: ${sl.map(s => `${s.label} ${(s.frac * 100).toFixed(1)}%`).join(', ')}`, class: 'donut-svg' });
    g.append(svg('circle', { cx: 60, cy: 60, r: R, fill: 'none', stroke: 'var(--line)', 'stroke-width': 16 }));
    sl.forEach((s, i) => {
      const len = Math.max(0, s.frac * C - (sl.length > 1 ? 1 : 0)); // a hair of gap between slices
      const c = svg('circle', { cx: 60, cy: 60, r: R, fill: 'none', stroke: s.color, 'stroke-width': 16, 'stroke-dasharray': `${len} ${C - len}`, 'stroke-dashoffset': -starts[i] * C, transform: 'rotate(-90 60 60)' });
      c.append(svg('title', {}, [document.createTextNode(`${s.label} ${(s.frac * 100).toFixed(1)}%`)]));
      g.append(c);
    });
    if (center) g.append(text(center, { x: 60, y: 64, 'text-anchor': 'middle', 'font-size': 12, fill: 'var(--muted)' }));
    const legend = el('ul', 'legend');
    for (const s of sl) { const li = el('li'); const sw = el('i'); sw.style.background = s.color; li.append(sw, el('span', 'lname', s.label), el('span', 'lpct', `${(s.frac * 100).toFixed(1)}%`)); legend.append(li); }
    box.append(g, legend);
    return box;
  }

  /** Rows of { label, value, text } as bars around a centre line (positive to the right in the "up" colour, negative to the left in "down"). */
  function signedBars(rows, { label = '막대 차트' } = {}) {
    const wrap = el('ul', 'sbars'); wrap.setAttribute('aria-label', label);
    const max = Math.max(0, ...rows.map(r => (fin(r.value) ? Math.abs(r.value) : 0)));
    for (const r of rows) {
      const b = signedBar(r.value, max);
      const li = el('li'); const track = el('span', 'sb-track'); const fill = el('i', `sb-${b.side}`); fill.style.width = `${b.pct / 2}%`; track.append(fill);
      li.append(el('span', 'sb-label', r.label), track, el('span', `sb-val ${b.side === 'pos' ? 'up' : 'down'}`, r.text));
      wrap.append(li);
    }
    if (!rows.length) wrap.append(el('li', 'empty', '표시할 값이 없습니다'));
    return wrap;
  }

  /** A thin bar under a list row, `frac` 0..1 of the row's group maximum. */
  function miniBar(frac, cls = 'up') { const t = el('span', 'minibar'); const i = el('i', cls); i.style.width = `${Math.max(2, Math.min(100, (fin(frac) ? frac : 0) * 100))}%`; t.append(i); return t; }

  /** Line chart of { d, v }. Values are shown only as text labels (so the mask can blur them). */
  function lineChart(points, { label = '추이', fmt = n => String(n), showValues = true } = {}) {
    const box = el('div', 'linebox');
    if (points.length < 2) { box.append(el('div', 'empty', points.length ? '기록이 쌓이는 중입니다 (1일). 내일부터 선이 그려집니다' : '아직 기록이 없습니다')); return box; }
    const W = 600, H = 160, { lo, hi, pts } = scaleLine(points.map(p => p.v), W, H, 8);
    const g = svg('svg', { viewBox: `0 0 ${W} ${H}`, class: 'line-svg', role: 'img', 'aria-label': `${label}: ${points[0].d}부터 ${points.at(-1).d}까지 ${points.length}일` });
    const area = `M${pts[0][0]},${H - 6} ${pts.map(p => `L${p[0]},${p[1]}`).join(' ')} L${pts.at(-1)[0]},${H - 6} Z`;
    g.append(svg('path', { d: area, fill: 'var(--chip)', opacity: 0.7 }), svg('polyline', { points: pts.map(p => p.join(',')).join(' '), fill: 'none', stroke: 'var(--accent)', 'stroke-width': 2, 'vector-effect': 'non-scaling-stroke' }));
    pts.forEach((p, i) => { const c = svg('circle', { cx: p[0], cy: p[1], r: points.length > 60 ? 0 : 3, fill: 'var(--accent)' }); c.append(svg('title', {}, [document.createTextNode(showValues ? `${points[i].d} ${fmt(points[i].v)}` : points[i].d)])); g.append(c); });
    const axis = el('div', 'line-axis amt');
    axis.append(el('span', '', `${points[0].d}`), el('span', '', `최저 ${fmt(lo)} · 최고 ${fmt(hi)}`), el('span', '', `${points.at(-1).d}`));
    box.append(g, axis);
    return box;
  }

  /** Candlesticks + volume. `cs` oldest first: { t, o, h, l, c, v }. Korean colours: up red, down blue. */
  function candleChart(cs, { label = '캔들 차트', fmt = n => String(n), dateFmt = t => t.slice(5, 10) } = {}) {
    const box = el('div', 'linebox');
    if (!cs.length) { box.append(el('div', 'empty', '받은 봉이 없습니다')); return box; }
    const W = 600, H = 220, VH = 44;
    const geo = candleGeometry(cs, W, H, 8), vmax = Math.max(1, ...cs.map(c => (fin(c.v) ? c.v : 0)));
    const g = svg('svg', { viewBox: `0 0 ${W} ${H + VH + 4}`, class: 'candle-svg', role: 'img', 'aria-label': `${label}: ${cs.length}개 봉, ${dateFmt(cs[0].t)}부터 ${dateFmt(cs.at(-1).t)}까지, 마지막 종가 ${fmt(cs.at(-1).c)}` });
    geo.items.forEach((it, i) => {
      const c = cs[i], col = it.up ? 'var(--up)' : 'var(--down)';
      const grp = svg('g', {});
      grp.append(svg('line', { x1: it.x, x2: it.x, y1: it.wickTop, y2: it.wickBottom, stroke: col, 'stroke-width': 1 }), svg('rect', { x: it.x - geo.bw / 2, y: it.bodyTop, width: geo.bw, height: it.bodyH, fill: col }));
      const vh = fin(c.v) ? Math.max(1, (c.v / vmax) * VH) : 0;
      grp.append(svg('rect', { x: it.x - geo.bw / 2, y: H + 4 + VH - vh, width: geo.bw, height: vh, fill: col, opacity: 0.45 }));
      grp.append(svg('title', {}, [document.createTextNode(`${dateFmt(c.t)} 시 ${fmt(c.o)} 고 ${fmt(c.h)} 저 ${fmt(c.l)} 종 ${fmt(c.c)}${fin(c.v) ? ` 거래량 ${c.v.toLocaleString('ko-KR')}` : ''}`)]));
      g.append(grp);
    });
    const axis = el('div', 'line-axis');
    axis.append(el('span', '', dateFmt(cs[0].t)), el('span', '', `최저 ${fmt(geo.lo)} · 최고 ${fmt(geo.hi)}`), el('span', '', dateFmt(cs.at(-1).t)));
    box.append(g, axis);
    return box;
  }

  return { slices, ringStarts, signedBar, scaleLine, candleGeometry, donut, signedBars, miniBar, lineChart, candleChart, PALETTE };
})();
if (typeof module !== 'undefined') module.exports = Charts;
