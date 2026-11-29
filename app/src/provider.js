'use strict';
// market data (main process)
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) EquityDesk/1.0';
const DAYS = { '1D': 1, '5D': 5, '1M': 31, '3M': 92, '6M': 183, '1Y': 366, '5Y': 1830 };
// intervals: [yahoo interval, seconds, merge, max range]
const IVS = { '1m': ['1m', 60, 1, '5D'], '2m': ['2m', 120, 1, '1M'], '5m': ['5m', 300, 1, '1M'], '15m': ['15m', 900, 1, '1M'], '30m': ['30m', 1800, 1, '1M'],
  '1h': ['60m', 3600, 1, '1Y'], '2h': ['60m', 7200, 2, '1Y'], '4h': ['60m', 14400, 4, '1Y'], 'D': ['1d', 86400, 1, '5Y'], 'W': ['1wk', 604800, 1, '5Y'], 'M': ['1mo', 2592000, 1, '5Y'] };
const YR = { '1D': '1d', '5D': '5d', '1M': '1mo', '3M': '3mo', '6M': '6mo', '1Y': '1y', '5Y': '5y' };
const RANGE_ORDER = ['1D', '5D', '1M', '3M', '6M', '1Y', '5Y'];
const AUTO_IV = { '1D': '5m', '5D': '15m', '1M': '1h', '3M': 'D', '6M': 'D', '1Y': 'D', '5Y': 'W' };
// range limit per interval
function plan(range, iv) {
  if (!YR[range]) range = '6M'; if (!iv || iv === 'auto' || !IVS[iv]) iv = AUTO_IV[range];
  if (RANGE_ORDER.indexOf(range) > RANGE_ORDER.indexOf(IVS[iv][3])) range = IVS[iv][3];
  return { range, iv };
}
// merge bars (2h / 4h)
function merge(bars, n) {
  if (n <= 1) return bars; const out = []; let cur = null, k = 0, day = null;
  for (const b of bars) { const d = Math.floor(b.time / 86400); if (!cur || k >= n || d !== day) { cur = { ...b }; out.push(cur); k = 0; day = d; } else { cur.high = Math.max(cur.high, b.high); cur.low = Math.min(cur.low, b.low); cur.close = b.close; cur.volume += b.volume; } k++; }
  return out;
}

async function getJson(url, timeoutMs = 12000) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const r = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'application/json' }, signal: ctl.signal });
    if (!r.ok) { let m = ''; try { const t = await r.text(); try { const j = JSON.parse(t); m = j['Error Message'] || j.message || j.error || (j.chart && j.chart.error && j.chart.error.description) || ''; } catch (e) { m = t.slice(0, 120); } } catch (e) {}
      throw new Error('HTTP ' + r.status + (m ? ' ' + String(typeof m === 'string' ? m : JSON.stringify(m)).slice(0, 200) : '')); }
    return await r.json();
  } finally { clearTimeout(t); }
}
const num = v => (v == null || Number.isNaN(+v) ? null : +v);
const clean = s => String(s).trim().toUpperCase().replace(/[^A-Z0-9.\-^=]/g, '');

// ---- Yahoo ----
async function yahooChart(sym, range, interval) {
  const u = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(sym)}?range=${range}&interval=${interval}&includePrePost=false`;
  const j = await getJson(u);
  const r = j && j.chart && j.chart.result && j.chart.result[0];
  if (!r) throw new Error('no data for ' + sym);
  return r;
}
async function yahooQuote(sym) {
  const r = await yahooChart(sym, '1d', '5m');
  const m = r.meta, price = num(m.regularMarketPrice), prev = num(m.chartPreviousClose) ?? num(m.previousClose);
  return { symbol: sym, price, prev, chg: price != null && prev ? price - prev : null,
    pct: price != null && prev ? (price / prev - 1) * 100 : null, high: num(m.regularMarketDayHigh),
    low: num(m.regularMarketDayLow), vol: num(m.regularMarketVolume), currency: m.currency,
    time: m.regularMarketTime ? m.regularMarketTime * 1000 : Date.now(), src: 'Yahoo' };
}
// longest history Yahoo gives per interval
const HIST = { '1m': '5d', '2m': '1mo', '5m': '1mo', '15m': '1mo', '30m': '1mo', '60m': '2y', '1d': '10y', '1wk': 'max', '1mo': 'max' };
const barPlan = (rg, iv, more) => { const [yi] = IVS[iv]; return { yi, yr: more ? HIST[yi] || YR[rg] : YR[rg] }; };
async function yahooBars(sym, rg, iv, more) {
  const { yi, yr } = barPlan(rg, iv, more);
  const r = await yahooChart(sym, yr, yi), q = r.indicators.quote[0], out = [];
  (r.timestamp || []).forEach((t, i) => {
    if (q.close[i] == null || q.open[i] == null) return;
    out.push({ time: t, open: q.open[i], high: q.high[i], low: q.low[i], close: q.close[i], volume: q.volume[i] || 0 });
  });
  if (!out.length) throw new Error('empty series');
  return merge(out, IVS[iv][2]);
}

// bid / ask (cookie + crumb)
let crumb = null, crumbP = null;
// one crumb request at a time
function yahooCrumb(force) {
  if (crumb && !force && Date.now() - crumb.at < 3600e3) return Promise.resolve(crumb);
  if (!crumbP) crumbP = newCrumb().finally(() => { crumbP = null; });
  return crumbP;
}
const T12 = () => AbortSignal.timeout(12000);
async function newCrumb() {
  const r1 = await fetch('https://fc.yahoo.com', { headers: { 'User-Agent': UA }, redirect: 'manual', signal: T12() }).catch(() => null);
  const set = r1 && (r1.headers.getSetCookie ? r1.headers.getSetCookie() : [r1.headers.get('set-cookie')]).filter(Boolean);
  const cookie = (set || []).map(c => c.split(';')[0]).join('; ');
  const r2 = await fetch('https://query2.finance.yahoo.com/v1/test/getcrumb', { headers: { 'User-Agent': UA, Cookie: cookie }, signal: T12() });
  const c = (await r2.text()).trim();
  if (!r2.ok || !c || c.length > 40 || /[<{]/.test(c)) throw new Error('Yahoo crumb unavailable');
  crumb = { cookie, crumb: c, at: Date.now() }; return crumb;
}
async function yahooBook(sym) {
  for (const force of [false, true]) {
    const c = await yahooCrumb(force);
    const r = await fetch(`https://query2.finance.yahoo.com/v7/finance/quote?symbols=${encodeURIComponent(sym)}&crumb=${encodeURIComponent(c.crumb)}`, { headers: { 'User-Agent': UA, Cookie: c.cookie, Accept: 'application/json' }, signal: T12() });
    if (r.status === 401 || r.status === 403) continue;
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const q = ((await r.json()).quoteResponse || {}).result || [];
    if (!q[0]) throw new Error('no quote for ' + sym);
    const x = q[0];
    return { symbol: sym, bid: num(x.bid), ask: num(x.ask), bidSize: num(x.bidSize), askSize: num(x.askSize), last: num(x.regularMarketPrice),
      prev: num(x.regularMarketPreviousClose), state: x.marketState || '', exch: x.exchange || '', levels: null, time: x.regularMarketTime ? x.regularMarketTime * 1000 : Date.now(), src: 'Yahoo L1' };
  }
  throw new Error('Yahoo refused the quote request');
}

// ---- FMP ----
// FMP is only used by fin.js
const testFmp = async key => {
  const j = await getJson(`https://financialmodelingprep.com/stable/profile?symbol=AAPL&apikey=${key}`);
  const p = Array.isArray(j) ? j[0] : null;
  if (!p || !p.companyName) throw new Error('FMP: ' + (j && (j['Error Message'] || j.message) || 'empty reply'));
  return p.companyName;
};

// mock data (EQUITY_MOCK=1)
function mockSeed(sym) { let h = 7; for (const c of sym) h = (h * 31 + c.charCodeAt(0)) >>> 0; return h; }
function mockBars(sym, n, step) { let x = mockSeed(sym), p = 50 + (x % 400); const rnd = () => (x = (x * 1664525 + 1013904223) >>> 0) / 4294967296, out = [], now = Math.floor(Date.now() / 1000);
  for (let i = n; i > 0; i--) { const o = p, c = o * (1 + (rnd() - 0.48) * 0.02), h = Math.max(o, c) * (1 + rnd() * 0.006), l = Math.min(o, c) * (1 - rnd() * 0.006); out.push({ time: now - i * step, open: o, high: h, low: l, close: c, volume: Math.floor(1e6 + rnd() * 5e6) }); p = c; } return out; }
// limited parallel requests
async function pool(items, n, fn) { const out = new Array(items.length); let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => { while (i < items.length) { const k = i++; out[k] = await fn(items[k]); } })); return out; }
// source order per panel: auto = Yahoo, then yfinance if Yahoo fails; yahoo = Yahoo only; yf = yfinance first
let srcPref = () => ({}), yf = null;
function useSources(getPref, yfMod) { srcPref = getPref; yf = yfMod; }
async function withBackup(kind, viaYahoo, viaYf) {
  const mode = (srcPref() || {})[kind] || 'auto';
  if (!yf || mode === 'yahoo') return viaYahoo();
  const [a, b] = mode === 'yf' ? [viaYf, viaYahoo] : [viaYahoo, viaYf];
  try { return await a(); }
  catch (e1) { try { return await b(); } catch (e2) { throw new Error(String(e1.message || e1) + ' · backup: ' + String(e2.message || e2)); } }
}
const MAX_SYMS = 500;
async function quotes(symbols) {
  if (process.env.EQUITY_MOCK) return symbols.map(clean).filter(Boolean).map(s => { const b = mockBars(s, 160, 86400), l = b[b.length - 1], pr = b[b.length - 2].close; return { symbol: s, price: l.close, prev: pr, chg: l.close - pr, pct: (l.close / pr - 1) * 100, high: l.high, low: l.low, vol: l.volume, src: 'Mock', time: Date.now() }; });
  const syms = [...new Set(symbols.map(clean).filter(Boolean))].slice(0, MAX_SYMS);
  const res = await pool(syms, 12, s => withBackup('quotes', () => yahooQuote(s), async () => Object.assign(await yf.quote(s), { time: Date.now(), src: 'yfinance' }))
    .catch(e => ({ symbol: s, error: String(e.message || e) })));
  return res;
}
async function bars(symbol, range, interval, more) {
  const s = clean(symbol), { range: rg, iv } = plan(range, interval);
  if (process.env.EQUITY_MOCK) { const step = IVS[iv][1], n = Math.max(20, Math.min(400, Math.round(step >= 86400 ? DAYS[rg] * 86400 * 0.69 / step : DAYS[rg] * 23400 / step))); return { symbol: s, range: rg, iv, more: !!more, bars: mockBars(s, more ? Math.min(2000, n * 4) : n, step) }; }
  let src = 'Yahoo';
  const data = await withBackup('bars', () => yahooBars(s, rg, iv, more), async () => { const { yi, yr } = barPlan(rg, iv, more), b = merge(await yf.bars(s, yr, yi), IVS[iv][2]); src = 'yfinance'; return b; });
  return { symbol: s, range: rg, iv, more: !!more, bars: data, src };
}
// latest trade
let mockTick = {};
async function tick(symbol) {
  const s = clean(symbol);
  if (process.env.EQUITY_MOCK) { const b = mockBars(s, 2, 60); let m = mockTick[s] || { p: b[1].close, v: 1e6 }; m = { p: m.p * (1 + (Math.random() - 0.5) * 0.0015), v: m.v + Math.round(Math.random() * 3000) }; mockTick[s] = m; return { symbol: s, price: m.p, volume: m.v, time: Date.now() }; }
  const j = await yJson(`https://query1.finance.yahoo.com/v7/finance/quote?symbols=${encodeURIComponent(s)}&fields=regularMarketPrice,regularMarketVolume,regularMarketTime,marketState`);
  const q = j && j.quoteResponse && j.quoteResponse.result && j.quoteResponse.result[0]; if (!q || q.regularMarketPrice == null) throw new Error('no tick for ' + s);
  return { symbol: s, price: q.regularMarketPrice, volume: q.regularMarketVolume || 0, time: Date.now(), tradeTime: q.regularMarketTime ? q.regularMarketTime * 1000 : null, state: q.marketState || '' };
}
// order book
async function book(symbol, settings, opts = {}) {
  const s = clean(symbol);
  if (process.env.EQUITY_MOCK) {   // mock depth
    const mb = mockBars(s, 160, 86400), b = mb[mb.length - 1], tick = 0.01, mid = Math.round(b.close * 100) / 100;
    let x = mockSeed(s) + Math.floor(Date.now() / 3000); const rnd = () => (x = (x * 1664525 + 1013904223) >>> 0) / 4294967296;
    const bids = [], asks = []; for (let i = 0; i < 12; i++) { bids.push([+(mid - tick * (i + 1)).toFixed(2), Math.round(100 + rnd() * 2400)]); asks.push([+(mid + tick * (i + 1)).toFixed(2), Math.round(100 + rnd() * 2400)]); }
    return { symbol: s, bid: bids[0][0], ask: asks[0][0], bidSize: bids[0][1], askSize: asks[0][1], last: mid, levels: opts.depth ? { bids, asks } : null, time: Date.now(), src: opts.depth ? 'Mock depth' : 'Mock L1' };
  }
  let l1, depthErr = '';
  try { l1 = await yahooBook(s); }
  catch (e) { const q = (await quotes([s]))[0] || {}; l1 = { symbol: s, bid: null, ask: null, last: q.price ?? null, levels: null, time: q.time || Date.now(), src: q.src || '', error: 'Bid/ask unavailable: ' + (e.message || e) }; }
  if (settings.ibkrDepth && opts.depth) {
    // US: exchange feed first, broker fallback
    const us = !/\.[A-Z]{1,2}$/.test(s) && !s.startsWith('^'), ex = l1.exch || '', nyse = /^(NYQ|NYSE)$/.test(ex), tries = [], errs = [];
    const db = (key, ds) => () => require('./dbdepth').book(s, key, ds).then(d => Object.assign(d, { label: d.label + ' via Databento' }));
    if (us) {
      const tv = settings.tvFeed === 'databento' && settings.tvKey, ob = settings.obFeed === 'databento' && settings.obKey;
      if (ob && nyse) tries.push(['NYSE OpenBook', db(settings.obKey, 'XNYS.PILLAR')]);
      if (tv) tries.push(['Nasdaq TotalView', db(settings.tvKey, 'XNAS.ITCH')]);
      if (ob && !nyse && !ex) tries.push(['NYSE OpenBook', db(settings.obKey, 'XNYS.PILLAR')]);
    }
    const B = require('./brokers').BROKERS[settings.depthSource];
    if (settings.depthSource === 'ibkr') tries.push(['IBKR', () => require('./ibdepth').book(s, settings).then(d => Object.assign(d, { label: 'IBKR ' + d.label }))]);
    else if (B) tries.push([B.name, () => B.book(s, settings, { exch: ex })]);
    for (const [name, fn] of tries) {
      try {
        const d = await fn();
        if (!d.bids.length && !d.asks.length) throw new Error('empty book (market closed or no data permission?)');
        l1.levels = { bids: d.bids, asks: d.asks }; l1.src = d.label + (l1.src ? ' + ' + l1.src : '');
        if (d.bids[0]) { l1.bid = d.bids[0][0]; l1.bidSize = d.bids[0][1]; } if (d.asks[0]) { l1.ask = d.asks[0][0]; l1.askSize = d.asks[0][1]; }
        delete l1.error; if (errs.length) l1.depthNote = 'Fell back because ' + errs.join(' · '); errs.length = 0; break;
      } catch (e) { errs.push(name + ': ' + String(e.message || e)); }
    }
    if (errs.length) depthErr = errs.join(' · ');
  }
  if (depthErr) l1.depthError = depthErr;
  return l1;
}
// ---- Chinese names ----
// Yahoo search in Chinese
// cached a day
const CJK = /[\u3400-\u9fff]/;
const zhCache = new Map();   // cache
async function zhInfo(sym) {
  sym = clean(sym); if (!sym) return null;
  const c = zhCache.get(sym); if (c && Date.now() - c.t < 86400e3) return c.v;
  if (process.env.EQUITY_MOCK) return null;
  let v = null;
  try {
    const j = await getJson(`https://query2.finance.yahoo.com/v1/finance/search?q=${encodeURIComponent(sym)}&lang=zh-Hant-HK&region=HK&quotesCount=5&newsCount=0&listsCount=0`, 8000);
    const q = ((j && j.quotes) || []).find(x => String(x.symbol || '').toUpperCase() === sym);
    if (q) { const nm = [q.longname, q.shortname].find(x => x && CJK.test(x)) || null;
      v = { name: nm, sector: CJK.test(q.sectorDisp || '') ? q.sectorDisp : null, industry: CJK.test(q.industryDisp || '') ? q.industryDisp : null }; }
  } catch (e) { if (c) return c.v; }
  zhCache.set(sym, { t: Date.now(), v }); return v;
}
async function zhName(sym) { const v = await zhInfo(sym); return v && v.name || null; }

// ---- watchlist stats ----
const statCache = new Map();   // cache
async function yJson(url, retry = true) {
  const c = await yahooCrumb(); const r = await fetch(url + (url.includes('?') ? '&' : '?') + 'crumb=' + encodeURIComponent(c.crumb), { headers: { 'User-Agent': UA, Cookie: c.cookie, Accept: 'application/json' }, signal: T12() });
  if (r.status === 401 && retry) { await yahooCrumb(true); return yJson(url, false); }
  if (!r.ok) throw new Error('HTTP ' + r.status); return r.json();
}
const nc = x => x && typeof x === 'object' && 'raw' in x ? num(x.raw) : num(x);
function normCdf(x) { const t = 1 / (1 + 0.2316419 * Math.abs(x)), d = 0.3989423 * Math.exp(-x * x / 2), p = d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274)))); return x > 0 ? 1 - p : p; }
// call delta and theta
function callGreeks(S, K, T, vol, r = 0.04) {
  if (!(S > 0 && K > 0 && T > 0 && vol > 0)) return { delta: null, theta: null };
  const sq = Math.sqrt(T), d1 = (Math.log(S / K) + (r + vol * vol / 2) * T) / (vol * sq), d2 = d1 - vol * sq, pdf = Math.exp(-d1 * d1 / 2) / Math.sqrt(2 * Math.PI);
  return { delta: normCdf(d1), theta: (-S * pdf * vol / (2 * sq) - r * K * Math.exp(-r * T) * normCdf(d2)) / 365 };
}
const rets = b => b.slice(1).map((x, i) => ({ t: x.time, r: x.close / b[i].close - 1 }));
function betaAlpha(bs, bm) {   // alpha vs SPY
  const m = new Map(rets(bm).map(x => [Math.floor(x.t / 86400), x.r])), pr = rets(bs).map(x => [x.r, m.get(Math.floor(x.t / 86400))]).filter(x => x[1] != null);
  if (pr.length < 30) return { beta: null, alpha: null, vol: null };
  const n = pr.length, ma = pr.reduce((s, x) => s + x[0], 0) / n, mb = pr.reduce((s, x) => s + x[1], 0) / n; let cov = 0, vb = 0, va = 0; pr.forEach(([a, b]) => { cov += (a - ma) * (b - mb); vb += (b - mb) ** 2; va += (a - ma) ** 2; });
  const beta = vb ? cov / vb : null; return { beta, alpha: beta == null ? null : (ma - beta * mb) * 252 * 100, vol: Math.sqrt(va / n * 252) };
}
async function oneStat(s, spy) {
  const out = { symbol: s, src: [] };
  const [q, sum, opt, bs] = await Promise.allSettled([
    yJson(`https://query2.finance.yahoo.com/v7/finance/quote?symbols=${encodeURIComponent(s)}`).then(j => j.quoteResponse.result[0]),
    yJson(`https://query2.finance.yahoo.com/v10/finance/quoteSummary/${encodeURIComponent(s)}?modules=summaryDetail,defaultKeyStatistics`).then(j => j.quoteSummary.result[0]),
    yJson(`https://query2.finance.yahoo.com/v7/finance/options/${encodeURIComponent(s)}`).then(j => j.optionChain.result[0]),
    yahooBars(s, '1Y', 'D')]);
  if (q.status === 'fulfilled' && q.value) { const v = q.value; Object.assign(out, { name: v.shortName || v.longName || '', currency: v.currency, price: num(v.regularMarketPrice), pe: num(v.trailingPE), fpe: num(v.forwardPE), eps: num(v.epsTrailingTwelveMonths), feps: num(v.epsForward),
    mcap: num(v.marketCap), div: num(v.trailingAnnualDividendYield) != null ? num(v.trailingAnnualDividendYield) * 100 : null, hi52: num(v.fiftyTwoWeekHigh), lo52: num(v.fiftyTwoWeekLow), pb: num(v.priceToBook), avgVol: num(v.averageDailyVolume3Month) }); out.src.push('Yahoo quote'); }
  if (sum.status === 'fulfilled' && sum.value) { const d = sum.value.summaryDetail || {}, k = sum.value.defaultKeyStatistics || {}; out.betaY = nc(d.beta) ?? nc(k.beta); out.peg = nc(k.pegRatio); out.short = nc(k.shortPercentOfFloat) != null ? nc(k.shortPercentOfFloat) * 100 : null; if (out.pe == null) out.pe = nc(d.trailingPE); }
  if (bs.status === 'fulfilled' && spy) { const ba = betaAlpha(bs.value, spy); out.beta = ba.beta; out.alpha = ba.alpha; out.hv = ba.vol; const b = bs.value, l = b[b.length - 1]; if (out.price == null) out.price = l.close;
    if (out.hi52 == null) { out.hi52 = Math.max(...b.map(x => x.high)); out.lo52 = Math.min(...b.map(x => x.low)); } out.ytd = (() => { const y = new Date().getFullYear(), f = b.find(x => new Date(x.time * 1000).getFullYear() === y); return f ? (l.close / f.close - 1) * 100 : null; })(); }
  // ATM call greeks
  if (opt.status === 'fulfilled' && opt.value && out.price) {
    try { let ch = opt.value; const now = Date.now() / 1000, exps = ch.expirationDates || [], e = exps.find(x => x - now > 7 * 86400) || exps[0];
      if (e && (!ch.options[0] || ch.options[0].expirationDate !== e)) ch = (await yJson(`https://query2.finance.yahoo.com/v7/finance/options/${encodeURIComponent(s)}?date=${e}`)).optionChain.result[0];
      const calls = (ch.options[0] || {}).calls || [], c = calls.reduce((a, x) => !a || Math.abs(x.strike - out.price) < Math.abs(a.strike - out.price) ? x : a, null);
      if (c) { const T = Math.max(1, (c.expiration - now) / 86400) / 365, iv = num(c.impliedVolatility); const g = callGreeks(out.price, c.strike, T, iv > 0.01 ? iv : out.hv);
        Object.assign(out, { delta: g.delta, theta: g.theta, iv: iv ? iv * 100 : null, optStrike: c.strike, optExp: c.expiration, optSrc: iv > 0.01 ? 'IV' : 'HV' }); } } catch (e) {}
  }
  if (out.delta == null && out.price && out.hv) { const g = callGreeks(out.price, out.price, 30 / 365, out.hv); Object.assign(out, { delta: g.delta, theta: g.theta, optStrike: out.price, optExp: Date.now() / 1000 + 30 * 86400, optSrc: 'HV' }); }
  if (out.beta == null) out.beta = out.betaY ?? null;
  return out;
}
async function stats(symbols, opts = {}) {
  const zh = !!opts.zh;
  const syms = [...new Set(symbols.map(clean).filter(Boolean))].slice(0, MAX_SYMS);
  if (process.env.EQUITY_MOCK) return syms.map(s => { const x = mockSeed(s), b = mockBars(s, 160, 86400), p = b[b.length - 1].close, r = k => ((x >> k) % 1000) / 1000, hv = 0.2 + r(3) * 0.4, g = callGreeks(p, Math.round(p), 30 / 365, hv);
    return { symbol: s, name: s + ' Inc (mock)', currency: 'USD', price: p, pe: 10 + r(1) * 40, fpe: 9 + r(2) * 30, eps: p / (10 + r(1) * 40), mcap: 1e9 * (5 + r(4) * 2000), div: r(5) * 3, hi52: Math.max(...b.map(q => q.high)), lo52: Math.min(...b.map(q => q.low)),
      pb: 1 + r(6) * 10, beta: 0.6 + r(7) * 1.2, alpha: (r(8) - 0.5) * 30, hv: hv, iv: hv * 110, delta: g.delta, theta: g.theta, optStrike: Math.round(p), optExp: Date.now() / 1000 + 30 * 86400, optSrc: 'mock', ytd: (r(9) - 0.4) * 40, peg: 1 + r(10) * 2, short: r(11) * 8, src: ['Mock'] }; });
  let spy = null; try { spy = await yahooBars('SPY', '1Y', 'D'); } catch (e) {}
  return pool(syms, 6, async s => { let c = statCache.get(s); if (c && Date.now() - c.t >= 30 * 60e3) c = null;
    try { let v = c && c.v; if (!v) { v = await oneStat(s, spy); statCache.set(s, { t: Date.now(), v }); } return zh ? await withZh(v) : v; } catch (e) { return { symbol: s, error: String(e.message || e) }; } });
}
// Chinese name
async function withZh(v) { const n = await zhName(v.symbol).catch(() => null); return n ? Object.assign({}, v, { name: n, nameEn: v.name }) : v; }
// FX rates
async function fx(pairs) {
  const out = {};
  await Promise.all((pairs || []).slice(0, 20).map(async ([f, t]) => { f = String(f).toUpperCase().slice(0, 3); t = String(t).toUpperCase().slice(0, 3); const k = f + t; if (f === t) { out[k] = 1; return; }
    if (process.env.EQUITY_MOCK) { const U = { USD: 1, EUR: 0.92, GBP: 0.79, JPY: 151, CNY: 7.2, HKD: 7.8, CAD: 1.37, AUD: 1.52, CHF: 0.88, INR: 84, SGD: 1.34, KRW: 1380, MYR: 4.4, THB: 34, TWD: 32 }; out[k] = (U[t] || 1) / (U[f] || 1); return; }
    try { const q = await yahooQuote(k + '=X'); if (q.price) out[k] = q.price; } catch (e) {} }));
  return out;
}

// option chains (GEX, max pain, OI walls, expected move)
const optCache = new Map();
const optRow = x => ({ k: num(x.strike), oi: num(x.openInterest) || 0, v: num(x.volume) || 0, iv: num(x.impliedVolatility) || 0, bid: num(x.bid), ask: num(x.ask), last: num(x.lastPrice) });
function mockChain(sym, spot) {
  let x = mockSeed(sym + 'opt'); const rnd = () => (x = (x * 1664525 + 1013904223) >>> 0) / 4294967296, now = Math.floor(Date.now() / 1000), day = 86400, exps = [];
  const S = spot > 0 ? spot : 50 + (mockSeed(sym) % 400), st = S > 500 ? 5 : S > 100 ? 2.5 : 1, base = Math.round(S / st) * st;
  for (const d of [1, 3, 8, 15, 22, 29, 45, 60]) {
    const e = Math.floor((now + d * day) / day) * day, calls = [], puts = [], w = 1 / Math.sqrt(d);
    for (let k = -25; k <= 25; k++) { const K = +(base + k * st).toFixed(2); if (K <= 0) continue; const m = Math.log(K / S), iv = 0.22 + 0.25 * m * m * 10 - 0.08 * m, near = Math.exp(-k * k / 120);
      const oiC = Math.round((800 + rnd() * 9000) * near * (k > 0 ? 1.4 : 0.7) * w * (k % 4 === 0 ? 2.5 : 1)), oiP = Math.round((800 + rnd() * 9000) * near * (k < 0 ? 1.5 : 0.6) * w * (k % 5 === 0 ? 2.5 : 1));
      const T = d / 365, sd = S * iv * Math.sqrt(T), c = Math.max(S - K, 0) + sd * 0.4 * Math.exp(-m * m / (2 * iv * iv * T)), pp = Math.max(K - S, 0) + sd * 0.4 * Math.exp(-m * m / (2 * iv * iv * T));
      calls.push({ k: K, oi: oiC, v: Math.round(oiC * rnd() * 0.5), iv, bid: c * 0.98, ask: c * 1.02, last: c }); puts.push({ k: K, oi: oiP, v: Math.round(oiP * rnd() * 0.5), iv: iv + 0.02, bid: pp * 0.98, ask: pp * 1.02, last: pp }); }
    exps.push({ exp: e, calls, puts }); }
  return { symbol: sym, spot: S, at: now, mock: true, hv: 0.3, exps };
}
// cached 5 min; force skips the cache
function options(symbol, days, spot, force) {
  const s = clean(symbol), d = Math.max(1, Math.min(120, +days || 60));
  if (process.env.EQUITY_MOCK) return Promise.resolve(mockChain(s, +spot));
  const key = s + '|' + d, c = optCache.get(key); if (c && !force && Date.now() - c.t < 5 * 60e3) return c.p;
  const p = withBackup('options', () => loadChain(s, d, spot), () => loadChainYf(s, d, spot)); optCache.set(key, { t: Date.now(), p }); p.catch(() => { if (optCache.get(key) && optCache.get(key).p === p) optCache.delete(key); });
  return p;
}
async function loadChain(s, d, spot) {
  const url = `https://query2.finance.yahoo.com/v7/finance/options/${encodeURIComponent(s)}`;
  const first = (await yJson(url)).optionChain.result[0];
  if (!first || !(first.expirationDates || []).length) throw new Error('No options data for ' + s + ' (Yahoo lists options for US symbols only)');
  const now = Date.now() / 1000, want = first.expirationDates.filter(e => e + 86400 > now && e - now <= d * 86400).slice(0, 12);
  if (!want.length) want.push(first.expirationDates[0]);
  const chains = await pool(want, 4, async e => { try { const o = first.options && first.options[0] && first.options[0].expirationDate === e ? first : (await yJson(url + '?date=' + e)).optionChain.result[0];
    const ch = (o.options || [])[0] || {}; return { exp: e, calls: (ch.calls || []).map(optRow).filter(x => x.k), puts: (ch.puts || []).map(optRow).filter(x => x.k) }; } catch (er) { return null; } });
  const q = first.quote || {}, v = { symbol: s, spot: num(q.regularMarketPrice) || +spot || null, at: Math.floor(now), exps: chains.filter(x => x && (x.calls.length || x.puts.length)) };
  await addHv(v, s);   // backup IV
  if (!v.exps.length) throw new Error('No options data for ' + s);
  return v;
}
// 1-year historical volatility
async function addHv(v, s) {
  try { const b = await bars(s, '1Y', 'D'); const r = rets(b.bars).map(x => x.r); if (r.length > 30) { const m = r.reduce((a, x) => a + x, 0) / r.length; v.hv = Math.sqrt(r.reduce((a, x) => a + (x - m) ** 2, 0) / r.length * 252); } } catch (e) {}
}
// same chain from yfinance
async function loadChainYf(s, d, spot) {
  const r = await yf.options(s, d), now = Date.now() / 1000;
  const exps = (r.chains || []).filter(c => c.expirationDate + 86400 > now).map(c => ({ exp: c.expirationDate, calls: (c.calls || []).map(optRow).filter(x => x.k), puts: (c.puts || []).map(optRow).filter(x => x.k) })).filter(x => x.calls.length || x.puts.length);
  if (!exps.length) throw new Error('No options data for ' + s);
  const v = { symbol: s, spot: num(r.spot) || +spot || null, at: Math.floor(now), exps, src: 'yfinance' };
  await addHv(v, s); return v;
}
module.exports = { useSources, withBackup, zhInfo, options, zhName, tick, quotes, bars, book, clean, stats, fx, testFmp, yJson, UA };
