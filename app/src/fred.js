'use strict';
// macro data from FRED (St. Louis Fed), main process
const fs = require('fs'), path = require('path');
const BASE = 'https://api.stlouisfed.org/fred/series/observations';

// [id, name, group, units, decimals, suffix, good when up]
const SERIES = [
  ['DFF', 'Fed funds rate', 'Rates', 'lin', 2, '%'],
  ['DGS2', '2-year Treasury', 'Rates', 'lin', 2, '%'],
  ['DGS10', '10-year Treasury', 'Rates', 'lin', 2, '%'],
  ['T10Y2Y', '10y minus 2y', 'Rates', 'lin', 2, ' pts'],
  ['MORTGAGE30US', '30-year mortgage', 'Rates', 'lin', 2, '%'],
  ['CPIAUCSL', 'CPI inflation (1 yr)', 'Inflation', 'pc1', 1, '%'],
  ['CPILFESL', 'Core CPI (1 yr)', 'Inflation', 'pc1', 1, '%'],
  ['PCEPILFE', 'Core PCE (1 yr)', 'Inflation', 'pc1', 1, '%'],
  ['UNRATE', 'Unemployment rate', 'Jobs', 'lin', 1, '%'],
  ['PAYEMS', 'Jobs added (month)', 'Jobs', 'chg', 0, 'K'],
  ['ICSA', 'Jobless claims (week)', 'Jobs', 'lin', 0, ''],
  ['A191RL1Q225SBEA', 'Real GDP growth', 'Growth', 'lin', 1, '%'],
  ['BAMLH0A0HYM2', 'High-yield spread', 'Credit', 'lin', 2, ' pts'],
  ['DTWEXBGS', 'US dollar index', 'Credit', 'lin', 2, '']
];
// yield curve tenors
const CURVE = [['DGS1MO', '1M'], ['DGS3MO', '3M'], ['DGS6MO', '6M'], ['DGS1', '1Y'], ['DGS2', '2Y'], ['DGS3', '3Y'], ['DGS5', '5Y'], ['DGS7', '7Y'], ['DGS10', '10Y'], ['DGS20', '20Y'], ['DGS30', '30Y']];
const TTL = 60 * 60e3;   // 1 hour cache
const mem = new Map();   // series cache

// parse FRED observations (value "." = missing)
function parseObs(j) {
  const obs = j && Array.isArray(j.observations) ? j.observations : [];
  return obs.map(o => ({ d: String(o.date), v: o.value === '.' || o.value == null || o.value === '' ? null : +o.value })).filter(o => o.v != null && Number.isFinite(o.v) && /^\d{4}-\d\d-\d\d$/.test(o.d));
}
// value about n days before the last date
function valueAgo(obs, days) {
  if (!obs.length) return null; const t = Date.parse(obs[obs.length - 1].d) - days * 86400e3;
  for (let i = obs.length - 1; i >= 0; i--) if (Date.parse(obs[i].d) <= t) return obs[i].v;
  return null;
}
// sparkline points (max n)
function thin(obs, n = 120) { if (obs.length <= n) return obs.map(o => o.v); const out = [], step = (obs.length - 1) / (n - 1); for (let i = 0; i < n; i++) out.push(obs[Math.round(i * step)].v); return out; }
// one tile
function tile(def, obs) {
  const [id, name, group, , dec, suf] = def, last = obs[obs.length - 1], prev = obs[obs.length - 2];
  if (!last) return { id, name, group, dec, suf, error: 'no data' };
  return { id, name, group, dec, suf, last: last.v, date: last.d, prev: prev ? prev.v : null, prevDate: prev ? prev.d : null, yearAgo: valueAgo(obs, 365), spark: thin(obs) };
}
// yield curve now vs 1 year ago
function curve(byId) {
  const pts = CURVE.map(([id, t]) => { const o = byId[id] || []; const last = o[o.length - 1]; return { t, now: last ? last.v : null, ago: valueAgo(o, 365), date: last ? last.d : null }; });
  const dates = pts.map(p => p.date).filter(Boolean).sort();
  return { pts, date: dates[dates.length - 1] || null, inverted: (() => { const a = pts.find(p => p.t === '3M'), b = pts.find(p => p.t === '10Y'); return a && b && a.now != null && b.now != null ? b.now < a.now : null; })() };
}

async function getJson(url, ms = 12000) {
  const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), ms);
  try {
    const r = await fetch(url, { headers: { Accept: 'application/json', 'User-Agent': 'EquityDesk research app' }, signal: ctl.signal });
    const txt = await r.text(); let j = null; try { j = JSON.parse(txt); } catch (e) {}
    if (!r.ok) throw new Error('FRED HTTP ' + r.status + (j && j.error_message ? ': ' + String(j.error_message).slice(0, 200) : ''));
    if (!j) throw new Error('FRED sent something that is not JSON');
    return j;
  } catch (e) { if (e.name === 'AbortError') throw new Error('FRED timed out'); throw e; } finally { clearTimeout(t); }
}
function startDate(daysBack) { return new Date(Date.now() - daysBack * 86400e3).toISOString().slice(0, 10); }
async function fetchSeries(key, id, units) {
  const k = id + ':' + units, c = mem.get(k); if (c && Date.now() - c.t < TTL) return c.obs;
  const u = `${BASE}?series_id=${encodeURIComponent(id)}&api_key=${encodeURIComponent(key)}&file_type=json&units=${units}&observation_start=${startDate(800)}`;
  const obs = parseObs(await getJson(u)); mem.set(k, { t: Date.now(), obs }); return obs;
}
async function pool(items, n, fn) { const out = new Array(items.length); let i = 0; await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => { while (i < items.length) { const k = i++; out[k] = await fn(items[k], k); } })); return out; }

// disk cache: last good answer, shown when offline
const diskFile = dir => path.join(dir, 'fred-cache.json');
function readDisk(dir) { try { return JSON.parse(fs.readFileSync(diskFile(dir), 'utf8')); } catch (e) { return null; } }
function writeDisk(dir, v) { try { const f = diskFile(dir); fs.writeFileSync(f + '.tmp', JSON.stringify(v)); fs.renameSync(f + '.tmp', f); } catch (e) {} }

// mock series for EQUITY_MOCK
function mockObs(id, units) {
  let x = 7; for (const ch of id) x = (x * 31 + ch.charCodeAt(0)) >>> 0; const rnd = () => (x = (x * 1664525 + 1013904223) >>> 0) / 4294967296;
  const base = { DFF: 4.3, DGS2: 3.9, DGS10: 4.2, T10Y2Y: 0.3, MORTGAGE30US: 6.4, CPIAUCSL: 2.9, CPILFESL: 3.1, PCEPILFE: 2.8, UNRATE: 4.3, PAYEMS: 120, ICSA: 225000, A191RL1Q225SBEA: 2.1, BAMLH0A0HYM2: 3.0, DTWEXBGS: 121,
    DGS1MO: 4.35, DGS3MO: 4.3, DGS6MO: 4.15, DGS1: 4.0, DGS3: 3.9, DGS5: 3.95, DGS7: 4.05, DGS20: 4.6, DGS30: 4.7 }[id] || 1;
  const step = ['CPIAUCSL', 'CPILFESL', 'PCEPILFE', 'UNRATE', 'PAYEMS'].includes(id) ? 30 : id === 'A191RL1Q225SBEA' ? 91 : ['ICSA', 'MORTGAGE30US'].includes(id) ? 7 : 1;
  const out = [], n = Math.floor(760 / step); let v = base * (0.9 + rnd() * 0.2);
  for (let i = n; i >= 0; i--) { v += (base - v) * 0.05 + base * (rnd() - 0.5) * (step > 1 ? 0.06 : 0.01); out.push({ d: new Date(Date.now() - (i * step + 2) * 86400e3).toISOString().slice(0, 10), v: +v.toFixed(id === 'ICSA' ? 0 : 2) }); }
  return out;
}

// all tiles + curve; keeps going if some series fail
async function macro(key, opts = {}) {
  const mock = !!opts.mock, dir = opts.dataDir;
  if (!key && !mock) return { error: 'nokey' };
  const jobs = [...SERIES.map(s => [s[0], s[3]]), ...CURVE.filter(([id]) => !SERIES.some(s => s[0] === id && s[3] === 'lin')).map(([id]) => [id, 'lin'])];
  const errors = [], byId = {};
  await pool(jobs, 4, async ([id, units]) => {
    try { byId[id + ':' + units] = mock ? mockObs(id, units) : await fetchSeries(key, id, units); }
    catch (e) { errors.push(id + ': ' + String(e.message || e)); byId[id + ':' + units] = []; }
  });
  const lin = Object.fromEntries(CURVE.map(([id]) => [id, byId[id + ':lin'] || []]));
  const out = { at: Date.now(), mock, tiles: SERIES.map(s => tile(s, byId[s[0] + ':' + s[3]] || [])), curve: curve(lin), errors };
  // every series failed: show last saved copy
  if (!mock && out.tiles.every(t => t.error)) {
    const old = dir && readDisk(dir);
    if (old && old.tiles) return Object.assign(old, { stale: true, errors });
    return { error: errors[0] || 'FRED failed', errors };
  }
  if (!mock && dir) writeDisk(dir, out);
  return out;
}
// key test: one small call
async function test(key) {
  const j = await getJson(`${BASE}?series_id=DGS10&api_key=${encodeURIComponent(key)}&file_type=json&sort_order=desc&limit=1`);
  const o = parseObs(j)[0]; return o ? `10-year Treasury ${o.v}% on ${o.d}` : 'key works';
}
function clearCache() { mem.clear(); }

module.exports = { macro, test, parseObs, valueAgo, thin, tile, curve, SERIES, CURVE, clearCache };
