/* PrezEn · charts: bar, line and pie charts drawn as SVG at the element's real size (text never stretches,
 * stays vector in the PDF). DOM APIs only: labels are set as text, colours are validated ones.
 * Marks follow common data-viz rules: thin lines, a small gap of the slide colour between touching fills,
 * rounded data ends square at the baseline, a faint grid, text in the text colour (never the series colour),
 * a legend only when there are two series or more, a pie folds its 9th slice on into "Other". */
(function (PZ) {
  'use strict';
  const h = PZ.h, t = PZ.t;
  const f = (n) => Math.round(n * 100) / 100;
  const clean = (v) => +v.toPrecision(12); // 0.1 + 0.2 → 0.3

  /** Default series colours: a categorical palette checked for colour-blind readers, always used in this order. */
  PZ.CHART_COLORS = ['#257de0', '#f47230', '#00b894', '#f2a600', '#ee7fac', '#008a17', '#6a4ce2', '#ec4647'];
  const OTHER = '#9aa3b2';
  /** Colour of series i (bars, lines) or of category i (pie slices). */
  PZ.chartColor = (el, i) => PZ.color(el.colors && el.colors[i], '') || PZ.CHART_COLORS[i % PZ.CHART_COLORS.length];

  /** Round axis values: about n steps of 1, 2, 2.5 or 5 × 10^k covering lo..hi. Returns {lo, hi, step, ticks}. */
  PZ.niceTicks = function (lo, hi, n) {
    if (!isFinite(lo) || !isFinite(hi)) { lo = 0; hi = 1; }
    if (hi < lo) { const x = lo; lo = hi; hi = x; }
    if (hi === lo) { if (lo > 0) lo = 0; else if (lo < 0) hi = 0; else hi = 1; }
    n = Math.max(1, Math.floor(n) || 5);
    const raw = (hi - lo) / n, mag = Math.pow(10, Math.floor(Math.log10(raw))), r = raw / mag;
    const step = clean((r <= 1 ? 1 : r <= 2 ? 2 : r <= 2.5 ? 2.5 : r <= 5 ? 5 : 10) * mag);
    const a = clean(Math.floor(lo / step + 1e-9) * step), b = clean(Math.ceil(hi / step - 1e-9) * step);
    const ticks = [];
    for (let k = 0, v = a; v <= b + step * 1e-6 && k < 200; k++, v = clean(a + k * step)) ticks.push(v);
    return { lo: a, hi: b, step, ticks };
  };

  const fmts = new Map();
  const fmtOf = (o) => {
    const key = PZ.lang + JSON.stringify(o);
    if (!fmts.has(key)) { if (fmts.size > 50) fmts.clear(); fmts.set(key, new Intl.NumberFormat(PZ.lang, o)); }
    return fmts.get(key);
  };
  /** A number for an axis (step: its tick step, gives the decimals) or a label (no step: up to 2 decimals).
   *  big: the largest value shown; from 10 000 on (axis) or 100 000 (labels) numbers are written short (12K, 1.2M). */
  PZ.chartFmt = function (v, step, big) {
    big = Math.abs(big == null ? v : big);
    if (big >= (step ? 1e4 : 1e5)) return fmtOf({ notation: 'compact', maximumFractionDigits: 1 }).format(v);
    const dec = step ? PZ.clamp(-Math.floor(Math.log10(step) + 1e-9), 0, 6) : null;
    return fmtOf(dec == null ? { maximumFractionDigits: 2 } : { minimumFractionDigits: dec, maximumFractionDigits: dec }).format(v);
  };

  // ---------------------------------------------------------------- text size
  let ctx = null;
  function measure(s, size, family, bold) {
    if (ctx === null) { try { ctx = document.createElement('canvas').getContext('2d') || false; } catch (e) { ctx = false; } }
    if (!ctx) return String(s).length * size * 0.56;
    ctx.font = (bold ? '700 ' : '400 ') + size + 'px ' + family;
    return ctx.measureText(s).width;
  }
  /** s cut (with …) to fit max px. */
  function fit(s, max, size, family, bold) {
    s = String(s);
    if (measure(s, size, family, bold) <= max) return s;
    let a = 0, b = s.length;
    while (a < b) { const m = Math.ceil((a + b) / 2); if (measure(s.slice(0, m) + '…', size, family, bold) <= max) a = m; else b = m - 1; }
    return a ? s.slice(0, a).trimEnd() + '…' : '';
  }
  /** Dark or white text, whichever reads better on a fill. */
  function inkOn(fill) {
    const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(fill || '');
    if (!m) return '#ffffff';
    const x = m[1].length === 3 ? m[1].replace(/./g, '$&$&') : m[1];
    const lin = (i) => { const c = parseInt(x.slice(i, i + 2), 16) / 255; return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); };
    const L = 0.2126 * lin(0) + 0.7152 * lin(2) + 0.0722 * lin(4);
    return L > 0.4 ? '#1d2433' : '#ffffff';
  }

  /** A bar with its data end rounded (end: 'top' | 'bottom' | 'left' | 'right'), square at the baseline. */
  function barPath(x, y, w, hh, r, end) {
    r = Math.max(0, Math.min(r, end === 'top' || end === 'bottom' ? Math.min(w / 2, hh) : Math.min(hh / 2, w)));
    const R = (x2, y2) => `A${f(r)} ${f(r)} 0 0 1 ${f(x2)} ${f(y2)}`;
    if (!r) return `M${f(x)} ${f(y)}h${f(w)}v${f(hh)}h${f(-w)}Z`;
    if (end === 'top') return `M${f(x)} ${f(y + hh)}V${f(y + r)}${R(x + r, y)}H${f(x + w - r)}${R(x + w, y + r)}V${f(y + hh)}Z`;
    if (end === 'bottom') return `M${f(x + w)} ${f(y)}V${f(y + hh - r)}${R(x + w - r, y + hh)}H${f(x + r)}${R(x, y + hh - r)}V${f(y)}Z`;
    if (end === 'right') return `M${f(x)} ${f(y)}H${f(x + w - r)}${R(x + w, y + r)}V${f(y + hh - r)}${R(x + w - r, y + hh)}H${f(x)}Z`;
    return `M${f(x + w)} ${f(y + hh)}H${f(x + r)}${R(x, y + hh - r)}V${f(y + r)}${R(x + r, y)}H${f(x + w)}Z`;
  }

  /** Labels written outside their marks, along one axis: items [{pos, size}] (wanted centre, extent) get `at`, the
   *  nearest centres that keep them apart and inside lo..hi (sorted by pos). One that cannot fit gets `at` = null. */
  PZ.spreadLabels = function (items, lo, hi) {
    items.sort((a, b) => a.pos - b.pos);
    let e = -Infinity;
    for (const it of items) { it.at = Math.max(it.pos, lo + it.size / 2, e + it.size / 2); e = it.at + it.size / 2; }
    e = Infinity;
    for (let i = items.length - 1; i >= 0; i--) { const it = items[i]; it.at = Math.min(it.at, hi - it.size / 2, e - it.size / 2); e = it.at - it.size / 2; }
    items.forEach((it) => { if (it.at - it.size / 2 < lo - 0.5) it.at = null; });
    return items;
  };

  /** Layout of a Sankey diagram in box {x0, y0, x1, y1}: links [{from, to, value}] → nodes (columns by longest path
   *  from the sources, nodes without outgoing flow in the last column) and bands. Repeated pairs add up; flows of
   *  zero or less, loops and links closing a cycle are left out (counted in `dropped`). Node height: its larger
   *  side (in or out); a few passes move each node towards the middle of the nodes it is linked to. */
  PZ.sankeyLayout = function (links, box, nodeW, pad) {
    const byName = new Map(), nodes = [], pairs = new Map();
    let dropped = 0;
    const node = (name) => {
      if (!byName.has(name)) { const nd = { name, i: nodes.length, ins: [], outs: [], col: 0 }; byName.set(name, nd); nodes.push(nd); }
      return byName.get(name);
    };
    for (const l of links) {
      const a = String(l.from || '').trim(), b = String(l.to || '').trim();
      if (!a && !b && l.value == null) continue;
      if (!a || !b || a === b || !(l.value > 0)) { dropped++; continue; }
      const key = a + '\u0000' + b;
      if (pairs.has(key)) pairs.get(key).value += l.value;
      else { const k = { source: node(a), target: node(b), value: l.value }; pairs.set(key, k); }
    }
    // cycles: depth-first walk, a link back to a node still being walked is dropped
    const state = new Map(), kept = [];
    const out = new Map(nodes.map((n) => [n, []]));
    for (const k of pairs.values()) out.get(k.source).push(k);
    const walk = (n) => {
      state.set(n, 1);
      for (const k of out.get(n)) {
        const st = state.get(k.target);
        if (st === 1) { dropped++; continue; }
        kept.push(k);
        if (!st) walk(k.target);
      }
      state.set(n, 2);
    };
    nodes.forEach((n) => { if (!state.get(n)) walk(n); });
    kept.forEach((k) => { k.source.outs.push(k); k.target.ins.push(k); });
    const used = nodes.filter((n) => n.ins.length || n.outs.length);
    if (!used.length) return { nodes: [], links: [], dropped };
    // columns: longest path from a source (the walk above left no cycle), sinks to the last column
    const order = [], indeg = new Map(used.map((n) => [n, n.ins.length]));
    const queue = used.filter((n) => !n.ins.length);
    while (queue.length) { const n = queue.shift(); order.push(n); n.outs.forEach((k) => { k.target.col = Math.max(k.target.col, n.col + 1); indeg.set(k.target, indeg.get(k.target) - 1); if (!indeg.get(k.target)) queue.push(k.target); }); }
    const last = Math.max(...used.map((n) => n.col));
    used.forEach((n) => { if (!n.outs.length) n.col = last; n.value = Math.max(n.ins.reduce((a, k) => a + k.value, 0), n.outs.reduce((a, k) => a + k.value, 0)); });
    const cols = Array.from({ length: last + 1 }, () => []);
    used.forEach((n) => cols[n.col].push(n));
    const H = box.y1 - box.y0, most = Math.max(...cols.map((c) => c.length));
    pad = Math.max(0, Math.min(pad, (H * 0.5) / Math.max(1, most - 1)));
    const ky = Math.min(...cols.filter((c) => c.length).map((c) => (H - pad * (c.length - 1)) / c.reduce((a, n) => a + n.value, 0)));
    const step = last ? (box.x1 - box.x0 - nodeW) / last : 0;
    cols.forEach((c, ci) => {
      let y = box.y0 + (H - (c.reduce((a, n) => a + n.value * ky, 0) + pad * (c.length - 1))) / 2;
      c.forEach((n) => { n.x0 = box.x0 + (last ? ci * step : (box.x1 - box.x0 - nodeW) / 2); n.x1 = n.x0 + nodeW; n.y0 = y; n.y1 = y + n.value * ky; y = n.y1 + pad; });
    });
    const mid = (n) => (n.y0 + n.y1) / 2;
    const settle = (c) => {
      c.sort((a, b) => a.y0 - b.y0);
      let y = box.y0;
      c.forEach((n) => { const d = y - n.y0; if (d > 0) { n.y0 += d; n.y1 += d; } y = n.y1 + pad; });
      y = box.y1;
      for (let i = c.length - 1; i >= 0; i--) { const n = c[i], d = n.y1 - y; if (d > 0) { n.y0 -= d; n.y1 -= d; } y = n.y0 - pad; }
    };
    for (let it = 0, alpha = 1; it < 6; it++, alpha *= 0.85) {
      const pass = (list, side) => list.forEach((c) => {
        c.forEach((n) => {
          const ks = side === 'in' ? n.ins : n.outs;
          if (!ks.length) return;
          const w = ks.reduce((a, k) => a + k.value, 0);
          const target = ks.reduce((a, k) => a + mid(side === 'in' ? k.source : k.target) * k.value, 0) / w;
          const d = (target - mid(n)) * alpha;
          n.y0 += d; n.y1 += d;
        });
        settle(c);
      });
      pass(cols.slice(1), 'in');
      pass(cols.slice(0, -1).reverse(), 'out');
    }
    // where each band leaves and reaches its nodes: in the order of the nodes at the other end
    used.forEach((n) => {
      let y = n.y0;
      n.outs.sort((a, b) => a.target.y0 - b.target.y0).forEach((k) => { k.width = k.value * ky; k.y0 = y; y += k.width; });
      y = n.y0;
      n.ins.sort((a, b) => a.source.y0 - b.source.y0).forEach((k) => { k.y1 = y; y += k.value * ky; });
    });
    return { nodes: used, links: kept, dropped, cols: last + 1 };
  };

  /** The <svg> of a chart element. doc gives the slide colour used for the gaps between marks. */
  PZ.chartSvg = function (el, doc) {
    const W = Math.max(1, el.w), H = Math.max(1, el.h), st = el.style, fs = Math.max(4, st.size);
    const fam = PZ.fontStack(st.font), ink = PZ.color(st.color, '#1d2433'), bold = !!st.bold;
    const surface = PZ.color(doc && doc.theme && doc.theme.bg, '#ffffff');
    const svg = h('svg:svg', { class: 'pz-chart-svg', viewBox: `0 0 ${f(W)} ${f(H)}`, width: '100%', height: '100%', role: 'img',
      'aria-label': el.title || t('Chart'), 'font-weight': bold ? '700' : '400', 'font-style': st.italic ? 'italic' : null });
    svg.style.fontFamily = fam;
    const add = (tag, a) => svg.appendChild(h('svg:' + tag, a));
    const text = (x, y, s, o) => {
      o = o || {};
      const n = add('text', { x: f(x), y: f(y), dy: '0.35em', 'font-size': f(o.size || fs), fill: o.fill || ink, 'text-anchor': o.anchor || 'start',
        'font-weight': o.bold ? '700' : null, transform: o.rot ? `rotate(${o.rot} ${f(x)} ${f(y)})` : null, opacity: o.opacity != null ? String(o.opacity) : null });
      n.textContent = s;
      return n;
    };
    const wOf = (s, size, b) => measure(s, size || fs, fam, b == null ? bold : b);
    const pd = fs * 0.25;
    let top = pd, bottom = H - pd, left = pd, right = W - pd;

    // title
    if (el.title) {
      const ts = fs * 1.3, al = st.align;
      const x = al === 'left' || al === 'justify' ? left : al === 'right' ? right : W / 2;
      text(x, top + ts * 0.6, fit(el.title, right - left, ts, fam, true), { size: ts, bold: true, anchor: al === 'left' || al === 'justify' ? 'start' : al === 'right' ? 'end' : 'middle' });
      top += ts * 1.2 + fs * 0.6;
    }

    // what is drawn: series (bars, lines) or slices (pie)
    const labels = el.labels, n = labels.length;
    const series = el.series.map((s, i) => ({ name: s.name || t('Series {n}', { n: i + 1 }), values: s.values, color: PZ.chartColor(el, i) }));
    let slices = null;
    if (el.kind === 'pie') {
      const vals = (el.series[0] && el.series[0].values) || [];
      slices = labels.map((l, i) => ({ name: l || '—', v: vals[i], color: PZ.chartColor(el, i) })).filter((s) => s.v > 0);
      if (slices.length > 8) {
        const rest = slices.slice(7);
        slices = slices.slice(0, 7).concat({ name: t('Other'), v: rest.reduce((a, s) => a + s.v, 0), color: OTHER });
      }
    }

    // legend
    const items = el.kind === 'sankey' ? [] : slices ? slices : series.length >= 2 ? series : [];
    if (el.legend !== 'none' && items.length) {
      const sw = fs * 0.7, lineKey = el.kind === 'line', kw = lineKey ? fs * 1.1 : sw, gapT = fs * 0.35, gapI = fs * 1.1, rowH = fs * 1.5;
      const key = (x, yc, c) => {
        if (lineKey) { add('line', { x1: f(x), y1: f(yc), x2: f(x + kw), y2: f(yc), stroke: c, 'stroke-width': f(Math.max(2, fs * 0.15)), 'stroke-linecap': 'round' }); }
        else add('rect', { x: f(x), y: f(yc - sw / 2), width: f(sw), height: f(sw), rx: f(sw * 0.2), fill: c });
      };
      if (el.legend === 'right') {
        const colW = Math.min(Math.max(...items.map((it) => kw + gapT + wOf(it.name))), W * 0.38);
        const x0 = right - colW, fitN = Math.max(1, Math.floor((bottom - top) / rowH)), shown = items.slice(0, fitN);
        let y = (top + bottom) / 2 - (shown.length * rowH) / 2 + rowH / 2;
        for (const it of shown) { key(x0, y, it.color); text(x0 + kw + gapT, y, fit(it.name, colW - kw - gapT, fs, fam, bold)); y += rowH; }
        right = x0 - fs * 0.8;
      } else {
        const avail = right - left, rows = [[]];
        let used = 0;
        for (const it of items) {
          const label = fit(it.name, avail - kw - gapT, fs, fam, bold);
          const iw = kw + gapT + wOf(label);
          if (rows[rows.length - 1].length && used + gapI + iw > avail) { rows.push([]); used = 0; }
          used += (rows[rows.length - 1].length ? gapI : 0) + iw;
          rows[rows.length - 1].push({ it, label, iw });
        }
        const maxRows = Math.max(1, Math.floor((bottom - top) * 0.3 / rowH));
        const shown = rows.slice(0, maxRows), L = shown.length * rowH;
        let y = el.legend === 'top' ? top + rowH / 2 : bottom - L + rowH / 2;
        for (const row of shown) {
          const rw = row.reduce((a, c, i) => a + c.iw + (i ? gapI : 0), 0);
          let x = (left + right) / 2 - rw / 2;
          for (const c of row) { key(x, y, c.it.color); text(x + kw + gapT, y, c.label); x += c.iw + gapI; }
          y += rowH;
        }
        if (el.legend === 'top') top += L + fs * 0.5; else bottom -= L + fs * 0.5;
      }
    }
    if (bottom - top < fs || right - left < fs) return svg;

    if (slices) { drawPie(); return svg; }
    if (el.kind === 'sankey') { drawSankey(); return svg; }
    if (!n) return svg;
    drawAxes();
    return svg;

    // ------------------------------------------------------------ pie / donut
    // ------------------------------------------------------------ sankey
    function drawSankey() {
      const nodeW = Math.max(6, fs * 0.5), small = fs * 0.9;
      const L = PZ.sankeyLayout(el.links, { x0: left, y0: top + fs * 0.2, x1: right, y1: bottom - fs * 0.2 }, nodeW, fs * 0.9);
      if (!L.nodes.length) return;
      // node colours follow their place in the data (first appearance), like series
      const names = PZ.sankeyNodes(el), colorOf = (nd) => PZ.chartColor(el, names.indexOf(nd.name));
      for (const k of L.links) {
        const x0 = k.source.x1, x1 = k.target.x0, xm = (x0 + x1) / 2, w = k.width;
        add('path', { d: `M${f(x0)} ${f(k.y0)}C${f(xm)} ${f(k.y0)} ${f(xm)} ${f(k.y1)} ${f(x1)} ${f(k.y1)}L${f(x1)} ${f(k.y1 + w)}C${f(xm)} ${f(k.y1 + w)} ${f(xm)} ${f(k.y0 + w)} ${f(x0)} ${f(k.y0 + w)}Z`,
          fill: colorOf(k.source), opacity: '0.35' });
      }
      const gapW = L.cols > 1 ? (right - left - nodeW) / (L.cols - 1) - nodeW - fs * 0.8 : (right - left - nodeW) / 2 - fs * 0.8;
      for (const nd of L.nodes) {
        add('rect', { x: f(nd.x0), y: f(nd.y0), width: f(nodeW), height: f(Math.max(1, nd.y1 - nd.y0)), rx: f(Math.min(nodeW / 4, fs * 0.12)), fill: colorOf(nd) });
        const lastCol = nd.col === L.cols - 1 && L.cols > 1, x = lastCol ? nd.x0 - fs * 0.4 : nd.x1 + fs * 0.4;
        const num = el.values ? PZ.chartFmt(nd.value) : '';
        const room = Math.max(0, gapW - (num ? wOf(num, small) + fs * 0.4 : 0));
        const name = fit(nd.name, room, fs, fam, bold);
        if (!name && !num) continue;
        const tx = text(x, (nd.y0 + nd.y1) / 2, name, { anchor: lastCol ? 'end' : 'start' });
        if (num) { const sp = h('svg:tspan', { 'font-size': f(small), opacity: '0.7', dx: name ? f(fs * 0.4) : null }); sp.textContent = num; tx.appendChild(sp); }
      }
    }

    function drawPie() {
      const cx = (left + right) / 2, cy = (top + bottom) / 2, total = slices.reduce((a, s) => a + s.v, 0);
      let r = Math.min(right - left, bottom - top) / 2;
      const P = (a, rr) => `${f(cx + rr * Math.cos(a))} ${f(cy + rr * Math.sin(a))}`;
      if (!total) { add('circle', { cx: f(cx), cy: f(cy), r: f(r), fill: ink, opacity: '0.08' }); return; }
      const size = fs * 0.9, pct = fmtOf({ style: 'percent', maximumFractionDigits: 0 });
      const hole = (rr) => (el.donut ? rr * 0.58 : 0);
      let a0 = -Math.PI / 2;
      for (const s of slices) {
        const share = s.v / total;
        s.a0 = a0; s.a1 = a0 = a0 + share * Math.PI * 2;
        s.label = share < 0.005 ? '<' + pct.format(0.01) : pct.format(share);
        s.lw = wOf(s.label, size);
      }
      const fits = (s, rr) => {
        const ri = hole(rr), rl = ri ? (rr + ri) / 2 : rr * 0.62;
        return (s.a1 - s.a0) * rl >= s.lw + fs * 0.4 && !(ri && rr - ri < size * 1.2) && !(!ri && rr * 0.76 < s.lw);
      };
      // labels that do not fit their slice go outside, with a line to it: the pie shrinks to leave them room
      const reach = size * 0.8, run = size * 0.8, gapT = fs * 0.25, lh = size * 1.25;
      let out = [];
      if (el.values && el.callouts) {
        out = slices.filter((s) => !fits(s, r));
        if (out.length) {
          const lw = Math.max(...out.map((s) => s.lw));
          r = Math.max(r * 0.5, Math.min((right - left) / 2 - reach - run - gapT - lw, (bottom - top) / 2 - reach - lh / 2));
          out = slices.filter((s) => !fits(s, r));
        }
      }
      const ri = hole(r), gap = slices.length > 1 ? Math.max(2, fs * 0.08) : 0;
      for (const s of slices) {
        const large = s.a1 - s.a0 > Math.PI ? 1 : 0;
        let d;
        if (slices.length === 1) d = `M${P(0, r)}A${f(r)} ${f(r)} 0 1 1 ${P(Math.PI, r)}A${f(r)} ${f(r)} 0 1 1 ${P(0, r)}Z` + (ri ? `M${P(0, ri)}A${f(ri)} ${f(ri)} 0 1 0 ${P(Math.PI, ri)}A${f(ri)} ${f(ri)} 0 1 0 ${P(0, ri)}Z` : '');
        else if (ri) d = `M${P(s.a0, r)}A${f(r)} ${f(r)} 0 ${large} 1 ${P(s.a1, r)}L${P(s.a1, ri)}A${f(ri)} ${f(ri)} 0 ${large} 0 ${P(s.a0, ri)}Z`;
        else d = `M${f(cx)} ${f(cy)}L${P(s.a0, r)}A${f(r)} ${f(r)} 0 ${large} 1 ${P(s.a1, r)}Z`;
        add('path', { d, fill: s.color, 'fill-rule': 'evenodd', stroke: gap ? surface : null, 'stroke-width': gap ? f(gap) : null, 'stroke-linejoin': 'round' });
      }
      if (!el.values) return;
      const rl = ri ? (r + ri) / 2 : r * 0.62;
      for (const s of slices) {
        if (out.includes(s) || !fits(s, r)) continue;
        const am = (s.a0 + s.a1) / 2;
        text(cx + rl * Math.cos(am), cy + rl * Math.sin(am), s.label, { size, anchor: 'middle', fill: inkOn(s.color) });
      }
      // outside: right and left of the pie, kept apart, each joined to the middle of its slice's edge
      const lineW = f(Math.max(1, fs * 0.04));
      for (const side of [1, -1]) {
        const list = out.map((s) => { const am = (s.a0 + s.a1) / 2; return { s, am, pos: cy + (r + reach) * Math.sin(am), size: lh }; })
          .filter((it) => (Math.cos(it.am) >= 0) === (side > 0));
        PZ.spreadLabels(list, top, bottom);
        const colX = cx + side * (r + reach + run);
        for (const it of list) {
          const lx = colX + side * gapT;
          if (it.at == null || (side > 0 ? lx + it.s.lw > right + 0.5 : lx - it.s.lw < left - 0.5)) continue;
          const c = Math.cos(it.am), sn = Math.sin(it.am), r0 = r + gap / 2 + 1;
          add('polyline', { points: `${f(cx + r0 * c)},${f(cy + r0 * sn)} ${f(cx + (r + reach) * c)},${f(it.at)} ${f(colX)},${f(it.at)}`,
            fill: 'none', stroke: ink, 'stroke-width': lineW, opacity: '0.55', 'stroke-linejoin': 'round', 'stroke-linecap': 'round' });
          text(lx, it.at, it.s.label, { size, anchor: side > 0 ? 'start' : 'end' });
        }
      }
    }

    // ------------------------------------------------------------ bars and lines
    function drawAxes() {
      const horiz = el.kind === 'bar' && el.horiz, stack = el.kind === 'bar' && el.stack, isBar = el.kind === 'bar';
      const ns = series.length;
      let lo = Infinity, hi = -Infinity;
      for (let i = 0; i < n; i++) {
        if (stack) {
          let p = 0, q = 0;
          for (const s of series) { const v = s.values[i]; if (v > 0) p += v; else if (v < 0) q += v; }
          hi = Math.max(hi, p); lo = Math.min(lo, q);
        } else for (const s of series) { const v = s.values[i]; if (v != null) { hi = Math.max(hi, v); lo = Math.min(lo, v); } }
      }
      if (!isFinite(lo)) { lo = 0; hi = 1; }
      if (isBar) { lo = Math.min(lo, 0); hi = Math.max(hi, 0); }
      else if (lo >= 0 && lo <= hi * 0.5) lo = 0;
      else if (hi <= 0 && hi >= lo * 0.5) hi = 0;
      const small = fs * 0.9, gridW = Math.max(1, fs * 0.04), baseW = Math.max(1, fs * 0.06);
      const catText = labels.map((l) => l || '');
      const maxCat = Math.max(0, ...catText.map((l) => wOf(l)));
      let T, px0, px1, py0, py1;
      top += fs * 0.5; // room for the top tick label and labels above bars

      if (!horiz) {
        // value axis on the left, categories below
        let catH = fs * 1.6;
        T = PZ.niceTicks(lo, hi, Math.max(1, Math.floor((bottom - top - catH) / (fs * 2.4))));
        const tickTxt = T.ticks.map((v) => PZ.chartFmt(v, T.step, Math.max(Math.abs(T.lo), Math.abs(T.hi))));
        px0 = left + Math.max(...tickTxt.map((s) => wOf(s, small))) + fs * 0.5; px1 = right;
        let band = (px1 - px0) / n;
        const rot = maxCat > band * 0.92;
        let maxLab = band * 0.92, skip = 1;
        if (rot) {
          catH = Math.min(maxCat * 0.71 + fs * 0.9, (bottom - top) * 0.4);
          maxLab = (catH - fs * 0.9) / 0.71;
          // the first label leans left past its column: keep it inside the box
          const lean = Math.min(maxLab, wOf(catText[0] || '')) * 0.71 + fs * 0.1 - band / 2;
          if (px0 < left + lean) { px0 = Math.min(left + lean, (left + right) / 2); band = (px1 - px0) / n; }
          skip = Math.max(1, Math.ceil((fs * 1.3) / band));
        }
        py0 = top; py1 = bottom - catH;
        if (py1 - py0 < fs) return;
        const Y = (v) => py1 - ((v - T.lo) / (T.hi - T.lo)) * (py1 - py0);
        T.ticks.forEach((v, i) => {
          if (el.grid && v !== 0) add('line', { x1: f(px0), y1: f(Y(v)), x2: f(px1), y2: f(Y(v)), stroke: ink, 'stroke-width': f(gridW), opacity: '0.14' });
          text(px0 - fs * 0.4, Y(v), tickTxt[i], { size: small, anchor: 'end', opacity: 0.75 });
        });
        catText.forEach((l, i) => {
          if (!l || i % skip) return;
          const x = px0 + band * (i + 0.5);
          if (rot) text(x + fs * 0.3, py1 + fs * 0.6, fit(l, maxLab, fs, fam, bold), { anchor: 'end', rot: -45 });
          else text(x, py1 + fs * 0.85, fit(l, maxLab, fs, fam, bold), { anchor: 'middle' });
        });
        const zero = Y(PZ.clamp(0, T.lo, T.hi));
        if (isBar) bars(band, (c0, th, v0, v1) => ({ x: c0, y: Math.min(Y(v0), Y(v1)), w: th, h: Math.abs(Y(v1) - Y(v0)) }), (v) => (v >= 0 ? 'top' : 'bottom'), px0);
        else lines(band, Y, zero);
        add('line', { x1: f(px0), y1: f(zero), x2: f(px1), y2: f(zero), stroke: ink, 'stroke-width': f(baseW), opacity: '0.5' });
      } else {
        // categories on the left, value axis below
        const catW = Math.min(maxCat, W * 0.3);
        px0 = left + (catW ? catW + fs * 0.6 : 0); px1 = right; py0 = top; py1 = bottom - fs * 1.6;
        if (py1 - py0 < fs || px1 - px0 < fs) return;
        const est = Math.max(wOf(PZ.chartFmt(hi, 1, hi), small), wOf(PZ.chartFmt(lo, 1, lo), small)) + fs * 1.8;
        T = PZ.niceTicks(lo, hi, Math.max(1, Math.floor((px1 - px0) / est)));
        const big = Math.max(Math.abs(T.lo), Math.abs(T.hi));
        // the first and last tick labels are centred on the ends of the axis: keep them inside the box
        px1 = right - wOf(PZ.chartFmt(T.hi, T.step, big), small) / 2;
        px0 = Math.max(px0, left + wOf(PZ.chartFmt(T.lo, T.step, big), small) / 2);
        const X = (v) => px0 + ((v - T.lo) / (T.hi - T.lo)) * (px1 - px0);
        T.ticks.forEach((v) => {
          if (el.grid && v !== 0) add('line', { x1: f(X(v)), y1: f(py0), x2: f(X(v)), y2: f(py1), stroke: ink, 'stroke-width': f(gridW), opacity: '0.14' });
          text(X(v), py1 + fs * 0.85, PZ.chartFmt(v, T.step, big), { size: small, anchor: 'middle', opacity: 0.75 });
        });
        const band = (py1 - py0) / n, skip = Math.max(1, Math.ceil((fs * 1.15) / band));
        catText.forEach((l, i) => { if (l && !(i % skip)) text(px0 - fs * 0.4, py0 + band * (i + 0.5), fit(l, catW, fs, fam, bold), { anchor: 'end' }); });
        bars(band, (c0, th, v0, v1) => ({ x: Math.min(X(v0), X(v1)), y: c0, w: Math.abs(X(v1) - X(v0)), h: th }), (v) => (v >= 0 ? 'right' : 'left'), py0);
        const zero = X(PZ.clamp(0, T.lo, T.hi));
        add('line', { x1: f(zero), y1: f(py0), x2: f(zero), y2: f(py1), stroke: ink, 'stroke-width': f(baseW), opacity: '0.5' });
      }

      /** Bars of every series: grouped side by side, or stacked. rect(c0, thickness, v0, v1) maps to the slide. */
      function bars(band, rect, endOf, c00) {
        const gap = Math.max(2, fs * 0.08), group = band * 0.72, r = fs * 0.22, size = small;
        let thick = stack ? Math.min(group, fs * 4) : Math.min((group - gap * (ns - 1)) / ns, fs * 3.5);
        // stacked: a segment too small for its value can have it written beside the stack (on the right of a column,
        // above a lying bar), with a line to it. The stacks get thinner to keep that room inside their band.
        const lh = size * 1.25, run = size * 0.9, gapT = fs * 0.25, lineW = f(Math.max(1, fs * 0.04));
        const alongOf = (v) => { const b = rect(0, 1, 0, v); return horiz ? b.w : b.h; };
        const tooSmall = (v, along, th) => { const lw = wOf(PZ.chartFmt(v), size); return horiz ? along < lw + fs * 0.4 || th < size * 1.1 : along < size * 1.1 || th < lw + fs * 0.3; };
        let side = 0;
        if (stack && el.values && el.callouts) {
          const vals = [];
          for (let i = 0; i < n; i++) series.forEach((s) => { if (s.values[i]) vals.push(s.values[i]); });
          for (let k = 0; k < 2; k++) {
            const out = vals.filter((v) => tooSmall(v, alongOf(v) - gap, thick));
            side = !out.length ? 0 : horiz ? lh + run * 0.6 : run + gapT + Math.max(...out.map((v) => wOf(PZ.chartFmt(v), size)));
            if (!side) break;
            thick = Math.min(thick, Math.max(band * 0.3, band * 0.9 - side));
          }
        }
        if (thick < 0.5) return;
        const groupW = stack ? thick : thick * ns + gap * (ns - 1);
        const labelsOut = [], linesOut = [];
        for (let i = 0; i < n; i++) {
          const g0 = c00 + band * i + (band - groupW - side) / 2 + (horiz ? side : 0);
          if (stack) {
            const pend = [];
            let p = 0, q = 0, lastP = -1, lastQ = -1;
            series.forEach((s, k) => { const v = s.values[i]; if (v > 0) lastP = k; else if (v < 0) lastQ = k; });
            series.forEach((s, k) => {
              const v = s.values[i];
              if (!v) return;
              const v0 = v > 0 ? p : q, v1 = v0 + v;
              if (v > 0) p = v1; else q = v1;
              const outer = k === (v > 0 ? lastP : lastQ), end = endOf(v);
              const b = rect(g0, thick, v0, v1);
              if (!outer) shrink(b, end, gap); // the surface gap between segments
              if (b.w <= 0 || b.h <= 0) return;
              add('path', { d: barPath(b.x, b.y, b.w, b.h, outer ? r : 0, end), fill: s.color });
              if (el.values) {
                const s2 = PZ.chartFmt(v), lw = wOf(s2, size), along = horiz ? b.w : b.h, across = horiz ? b.h : b.w;
                if ((horiz ? along >= lw + fs * 0.4 && across >= size * 1.1 : along >= size * 1.1 && across >= lw + fs * 0.3)) labelsOut.push([b.x + b.w / 2, b.y + b.h / 2, s2, { size, anchor: 'middle', fill: inkOn(s.color) }]);
                else if (side) pend.push({ b, s2, lw, pos: horiz ? b.x + b.w / 2 : b.y + b.h / 2, size: horiz ? lw + fs * 0.4 : lh });
              }
            });
            if (pend.length) callouts(pend, g0, i);
          } else {
            series.forEach((s, k) => {
              const v = s.values[i];
              if (v == null) return;
              const b = rect(g0 + k * (thick + gap), thick, 0, v), end = endOf(v);
              if (b.w > 0 && b.h > 0) add('path', { d: barPath(b.x, b.y, b.w, b.h, r, end), fill: s.color });
              if (el.values) {
                const s2 = PZ.chartFmt(v);
                // outside the data end; a negative one that would reach the category labels goes inside the bar
                const lw = wOf(s2, size), inside = { size, anchor: 'middle', fill: inkOn(s.color) };
                if (end === 'top') labelsOut.push([b.x + b.w / 2, b.y - size * 0.6, s2, { size, anchor: 'middle' }]);
                else if (end === 'right') labelsOut.push([b.x + b.w + fs * 0.3, b.y + b.h / 2, s2, { size, anchor: 'start' }]);
                else if (end === 'bottom') {
                  if (b.y + b.h + size * 1.2 <= py1) labelsOut.push([b.x + b.w / 2, b.y + b.h + size * 0.65, s2, { size, anchor: 'middle' }]);
                  else if (b.h >= size * 1.3 && b.w >= lw + fs * 0.2) labelsOut.push([b.x + b.w / 2, b.y + b.h - size * 0.7, s2, inside]);
                } else if (b.x - fs * 0.3 - lw >= px0) labelsOut.push([b.x - fs * 0.3, b.y + b.h / 2, s2, { size, anchor: 'end' }]);
                else if (b.w >= lw + fs * 0.6 && b.h >= size * 1.1) labelsOut.push([b.x + fs * 0.3 + lw / 2, b.y + b.h / 2, s2, inside]);
              }
            });
          }
        }
        linesOut.forEach((pts) => add('polyline', { points: pts, fill: 'none', stroke: ink, 'stroke-width': lineW, opacity: '0.55', 'stroke-linejoin': 'round', 'stroke-linecap': 'round' }));
        labelsOut.forEach((a) => text(...a));

        /** The values written beside stack i (g0: where it starts across), kept apart along it. */
        function callouts(items, g0, i) {
          const P = (x, y) => f(x) + ',' + f(y);
          if (horiz) {
            PZ.spreadLabels(items, px0, right);
            const ly = g0 - run * 0.6 - lh / 2;
            for (const it of items) {
              if (it.at == null) continue;
              linesOut.push(`${P(it.pos, g0 - 1)} ${P(it.at, g0 - run * 0.6)}`);
              labelsOut.push([it.at, ly, it.s2, { size, anchor: 'middle' }]);
            }
          } else {
            PZ.spreadLabels(items, py0, py1);
            const bx = g0 + thick, end = c00 + band * (i + 1) + (i < n - 1 ? (band - thick - side) / 2 : 0);
            for (const it of items) {
              if (it.at == null || bx + run + gapT + it.lw > end + 0.5) continue;
              linesOut.push(`${P(bx + 1, it.pos)} ${P(bx + run * 0.45, it.at)} ${P(bx + run, it.at)}`);
              labelsOut.push([bx + run + gapT, it.at, it.s2, { size, anchor: 'start' }]);
            }
          }
        }
      }
      function shrink(b, end, gap) {
        if (end === 'top') { b.y += gap; b.h -= gap; } else if (end === 'bottom') b.h -= gap;
        else if (end === 'right') b.w -= gap; else { b.x += gap; b.w -= gap; }
      }

      /** Lines of every series, a point per category (breaks where a value is missing), optional area and points. */
      function lines(band, Y, zero) {
        const lw = Math.max(2, fs * 0.15), dot = Math.max(lw * 1.8, fs * 0.26), X = (i) => px0 + band * (i + 0.5);
        const runsOf = (s) => {
          const runs = [[]];
          s.values.slice(0, n).forEach((v, i) => { if (v == null) { if (runs[runs.length - 1].length) runs.push([]); } else runs[runs.length - 1].push([X(i), Y(v), v]); });
          return runs.filter((r) => r.length);
        };
        const all = series.map((s) => ({ s, runs: runsOf(s) }));
        const pts = (run) => run.map((p, j) => (j ? 'L' : 'M') + f(p[0]) + ' ' + f(p[1])).join('');
        if (el.area) all.forEach(({ s, runs }) => runs.forEach((run) => {
          if (run.length > 1) add('path', { d: pts(run) + `L${f(run[run.length - 1][0])} ${f(zero)}L${f(run[0][0])} ${f(zero)}Z`, fill: s.color, opacity: '0.16' });
        }));
        all.forEach(({ s, runs }) => runs.forEach((run) => {
          if (run.length > 1) add('path', { d: pts(run), fill: 'none', stroke: s.color, 'stroke-width': f(lw), 'stroke-linejoin': 'round', 'stroke-linecap': 'round' });
        }));
        all.forEach(({ s, runs }) => runs.forEach((run) => {
          if (!el.dots && run.length > 1) return; // a lone point always shows
          run.forEach((p) => add('circle', { cx: f(p[0]), cy: f(p[1]), r: f(dot), fill: s.color, stroke: surface, 'stroke-width': f(lw * 0.9) }));
        }));
        if (el.values) all.forEach(({ runs }) => runs.forEach((run) => run.forEach((p) => text(p[0], p[1] - dot - small * 0.6, PZ.chartFmt(p[2]), { size: small, anchor: 'middle' }))));
      }
    }
  };
})(window.PZ = window.PZ || {});
