'use strict';
// MACRO tab (FRED): rates, inflation, jobs, growth, credit, yield curve
window.MacroScreen = (() => {
  let data = null, busy = false, tok = 0;
  const host = () => document.getElementById('mcBody');
  const fmt = (v, t) => {
    if (v == null || !Number.isFinite(v)) return '—';
    if (t.id === 'ICSA') return (v / 1000).toFixed(0) + 'K';
    if (t.id === 'PAYEMS') return (v >= 0 ? '+' : '−') + Math.abs(v).toFixed(0) + 'K';
    return v.toFixed(t.dec) + t.suf;
  };
  const diff = (a, b, t) => {
    if (a == null || b == null) return ''; const d = a - b, z = Math.abs(d) < (t.id === 'ICSA' ? 50 : t.id === 'PAYEMS' ? 0.5 : 0.5 * Math.pow(10, -t.dec));
    const txt = t.id === 'ICSA' ? (Math.abs(d) / 1000).toFixed(1) + 'K' : t.id === 'PAYEMS' ? Math.abs(d).toFixed(0) + 'K' : Math.abs(d).toFixed(t.dec) + (t.suf === '%' ? ' pts' : t.suf);
    return z ? '<span class="mut">unchanged</span>' : `<span class="${d > 0 ? 'up' : 'dn'}">${d > 0 ? '▲' : '▼'} ${esc(txt)}</span>`;
  };
  const day = d => d ? new Date(d + 'T12:00:00Z').toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }) : '';
  // sparkline svg
  function spark(v) {
    v = (v || []).filter(x => x != null && Number.isFinite(x)); if (v.length < 2) return '';
    const lo = Math.min(...v), hi = Math.max(...v), r = hi - lo || 1, W = 160, H = 34;
    const pts = v.map((x, i) => `${(i / (v.length - 1) * W).toFixed(1)},${(H - 2 - (x - lo) / r * (H - 4)).toFixed(1)}`).join(' ');
    return `<svg class="mcSpark" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true"><polyline points="${pts}"/></svg>`;
  }
  // yield curve svg: now vs 1 year ago
  function curveSvg(c) {
    const pts = c.pts, all = pts.flatMap(p => [p.now, p.ago]).filter(x => x != null); if (all.length < 2) return '<div class="mut small pad">No yield curve data</div>';
    const lo = Math.floor(Math.min(...all) * 4) / 4 - 0.25, hi = Math.ceil(Math.max(...all) * 4) / 4 + 0.25, W = 640, H = 220, L = 44, R = 12, T = 12, B = 28;
    const x = i => L + i * (W - L - R) / (pts.length - 1), y = v => T + (hi - v) / (hi - lo) * (H - T - B);
    const line = k => { const seg = pts.map((p, i) => p[k] == null ? null : `${x(i).toFixed(1)},${y(p[k]).toFixed(1)}`).filter(Boolean); return seg.length > 1 ? seg.join(' ') : ''; };
    let grid = ''; for (let v = Math.ceil(lo * 2) / 2; v <= hi; v += 0.5) grid += `<line class="mcGrid" x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}"/><text class="mcAx" x="${L - 6}" y="${y(v) + 4}" text-anchor="end">${v.toFixed(1)}%</text>`;
    const ticks = pts.map((p, i) => `<text class="mcAx" x="${x(i)}" y="${H - 8}" text-anchor="middle">${p.t}</text>`).join('');
    const dots = pts.map((p, i) => p.now == null ? '' : `<circle class="mcNowDot" cx="${x(i)}" cy="${y(p.now)}" r="3"><title>${p.t}: ${p.now.toFixed(2)}%${p.ago != null ? ' (1 year ago ' + p.ago.toFixed(2) + '%)' : ''}</title></circle>`).join('');
    return `<svg class="mcCurve" viewBox="0 0 ${W} ${H}" role="img" aria-label="US Treasury yield curve">${grid}${ticks}<polyline class="mcAgo" points="${line('ago')}"/><polyline class="mcNow" points="${line('now')}"/>${dots}</svg>`;
  }
  function noKey() {
    host().innerHTML = `<div class="card2 mcEmpty"><h3>Add a free FRED key to see US macro data</h3>
      <ol class="small"><li>Make a free account at fredaccount.stlouisfed.org and open <b>API Keys</b>. <button class="x" id="mcGet">Open the FRED key page</button></li>
      <li>Request a key (any short reason, for example "personal research").</li><li>Paste it in <b>SET &gt; Data providers &gt; FRED API key</b>, press <b>Save</b>, then <b>Test</b>. <button class="x" id="mcSet">Open SET</button></li></ol>
      <div class="mut small">FRED is run by the Federal Reserve Bank of St. Louis. Prices and charts keep using Yahoo; MACRO is the only screen that uses FRED.</div></div>`;
    document.getElementById('mcGet').onclick = () => api.openUrl('https://fredaccount.stlouisfed.org/apikeys');
    document.getElementById('mcSet').onclick = () => go('set');
  }
  function draw() {
    const h = host(); if (!data) return;
    const groups = [...new Set(data.tiles.map(t => t.group))];
    const tile = t => t.error ? `<div class="mcTile"><small>${esc(t.name)}</small><b class="mut">—</b><i class="mut">${esc(t.error)}</i></div>`
      : `<div class="mcTile" title="${esc(t.id)} on FRED · previous ${esc(fmt(t.prev, t))} on ${esc(day(t.prevDate))}"><small>${esc(t.name)}</small><b>${esc(fmt(t.last, t))}</b>` +
        `<i>${diff(t.last, t.prev, t)} <span class="mut">vs previous</span></i>${spark(t.spark)}<i class="mut">${esc(day(t.date))}${t.yearAgo != null ? ` · <span>1 year ago</span> ${esc(fmt(t.yearAgo, t))}` : ''}</i></div>`;
    const c = data.curve, inv = c.inverted;
    h.innerHTML = (data.stale ? `<div class="oWarn yel small">FRED could not be reached, so this is the last saved copy (${esc(fmtLocal(data.at))}).</div>` : '') +
      `<div class="mcWrap"><div class="mcGroups">${groups.map(g => `<div class="mcGroup"><h3>${esc(g)}</h3><div class="mcTiles">${data.tiles.filter(t => t.group === g).map(tile).join('')}</div></div>`).join('')}</div>` +
      `<div class="card2 mcCurveBox"><h3>Treasury yield curve</h3><div class="small"><span class="mcKey now">━ <span>Latest</span>${c.date ? ' (' + esc(day(c.date)) + ')' : ''}</span> <span class="mcKey ago">━ <span>1 year ago</span></span>` +
      (inv == null ? '' : inv ? ' · <span class="dn">Inverted: 3-month yield is above 10-year</span>' : ' · <span class="up">Normal: 10-year yield is above 3-month</span>') + `</div>${curveSvg(c)}</div></div>` +
      `<div class="mut small pad"><span>Source: FRED, Federal Reserve Bank of St. Louis${data.mock ? ' (mock data)' : ''}.</span> <span>Daily rates update each business day; CPI, jobs and GDP change only on their release days. Inflation figures are change over 1 year. Research only.</span>` +
      (data.errors && data.errors.length ? ` <span class="dn" title="${esc(data.errors.join('\n'))}">${data.errors.length} series failed.</span>` : '') + '</div>';
  }
  async function load(force) {
    if (busy && !force) return; const t = ++tok; busy = true; document.getElementById('mcInfo').textContent = 'Loading…';
    const r = await api.macro(!!force); busy = false; if (t !== tok) return;
    if (!r || r.error === 'nokey') { data = null; document.getElementById('mcInfo').textContent = ''; return noKey(); }
    if (r.error) { document.getElementById('mcInfo').textContent = ''; if (!data) host().innerHTML = `<div class="dn small pad">${esc(r.error)}</div>`; else document.getElementById('mcInfo').textContent = r.error; return; }
    data = r; document.getElementById('mcInfo').textContent = (r.mock ? 'Mock data' : 'FRED') + ' · updated ' + fmtLocal(r.at); draw();
  }
  function show() { if (!data || Date.now() - data.at > 60 * 60e3) load(); }
  document.getElementById('mcRef').onclick = () => load(true);
  return { show, load, get data() { return data; } };
})();
