'use strict';
// maths checks: node test/maths.test.js
const assert = require('assert'), fs = require('fs'), path = require('path'), vm = require('vm');
const src = f => path.join(__dirname, '..', 'src', f);
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; };

(async () => {
  // options maths
  global.window = {}; require(src('options.js')); const Opt = window.Opt;
  process.env.EQUITY_MOCK = '1'; const provider = require(src('provider.js'));
  const o = await provider.options('NVDA', 60, 180), r = Opt.compute(o, 180, '30');
  const ks = r.rows.map(x => x.k);
  ok(Number.isFinite(r.net), 'net GEX is a number');
  ok(ks.includes(r.mp) && ks.includes(r.cw) && ks.includes(r.pw), 'max pain and walls are strikes');
  ok(r.zg > Math.min(...ks) && r.zg < Math.max(...ks), 'zero gamma inside the strike range');
  ok(r.mv > 0 && r.pcOI > 0, 'expected move and P/C');
  const o2 = JSON.parse(JSON.stringify(o)); o2.exps[0].puts.forEach(x => { x.bid = x.ask = x.last = 0; });
  const r2 = Opt.compute(o2, 180, 'near'), ivMove = 180 * r2.atm * Math.sqrt(Math.max(o2.exps[0].exp + 72000 - Date.now() / 1000, 3600) / (365 * 86400));
  ok(Math.abs(r2.mv - ivMove) < 1e-6, 'one unpriced leg -> IV move, not half a straddle');

  // market closed: Yahoo IV ~0 -> filled, GEX still works
  const o3 = JSON.parse(JSON.stringify(o)); o3.exps.forEach(e => e.calls.concat(e.puts).forEach((x, i) => { if (i % 3) x.iv = 0.00001; }));
  const r3 = Opt.compute(o3, 180, '30');
  ok(r3.ivFill > 0 && r3.ivHv === 0 && Math.abs(r3.net) > Math.abs(r.net) * 0.3, 'some IV missing -> filled from nearby strikes');
  const o4 = JSON.parse(JSON.stringify(o)); o4.exps.forEach(e => e.calls.concat(e.puts).forEach(x => { x.iv = 0; }));
  const r4 = Opt.compute(o4, 180, '30');
  ok(r4.ivFill === r4.ivTot && r4.ivHv === r4.ivTot && r4.net !== 0 && r4.atm === 0.3, 'all IV missing -> 1-year HV');

  // dcf
  const store = {}, ctx = { window: {}, localStorage: { getItem: k => store[k] || null, setItem: (k, v) => { store[k] = v; } }, document: {}, console };
  vm.createContext(ctx); vm.runInContext(fs.readFileSync(src('val-ui.js'), 'utf8') + '\nthis.ValScreen = ValScreen;', ctx);
  const a = { rev: 1000, m0: 0.2, m: 0.2, g: 0.1, gL: 0.05, gT: 0.025, r: 0.09, shares: 100, cash: 50, debt: 20 };
  const v = ctx.ValScreen.dcf(a), hiR = ctx.ValScreen.dcf(Object.assign({}, a, { r: 0.11 }));
  ok(v && v.ps > 0, 'dcf gives a price');
  ok(hiR.ps < v.ps, 'higher discount rate -> lower value');
  ok(ctx.ValScreen.dcf(Object.assign({}, a, { r: 0.02 })) === null, 'r <= terminal growth -> no value');
  ok(Math.abs(v.eq - (v.ev + 50 - 20)) < 1e-9, 'equity = EV + cash - debt');

  // MON stats with fake Yahoo (beta / alpha / HV / YTD must fill in)
  delete process.env.EQUITY_MOCK;
  let crumbs = 0; const day = 86400, t0 = Math.floor(Date.now() / 1000) - 300 * day;
  const chart = k => { const ts = [], c = []; let p = 100; for (let i = 0; i < 300; i++) { ts.push(t0 + i * day); p *= 1 + Math.sin(i * k) * 0.01; c.push(p); }
    return { chart: { result: [{ meta: {}, timestamp: ts, indicators: { quote: [{ open: c, high: c, low: c, close: c, volume: c.map(() => 1) }] } }] } }; };
  const res = (j, txt) => ({ ok: true, status: 200, headers: { getSetCookie: () => ['A=1; path=/'] }, json: async () => j, text: async () => txt || JSON.stringify(j) });
  global.fetch = async url => {
    if (url.includes('getcrumb')) { crumbs++; return res(null, 'abc'); }
    if (url.includes('fc.yahoo.com')) return res({});
    if (url.includes('/v8/finance/chart/SPY')) return res(chart(0.3));
    if (url.includes('/v8/finance/chart/')) return res(chart(0.31));
    if (url.includes('/v7/finance/quote')) return res({ quoteResponse: { result: [{ shortName: 'Test', regularMarketPrice: 120 }] } });
    if (url.includes('quoteSummary')) return res({ quoteSummary: { result: [{}] } });
    return res({ optionChain: { result: [{ expirationDates: [], options: [] }] } });
  };
  const [s] = await provider.stats(['TST', 'TS2', 'TS3']);
  ok(s.beta != null && s.alpha != null && s.hv > 0, 'beta, alpha and HV from daily bars');
  ok(crumbs === 1, 'one crumb request for many calls (got ' + crumbs + ')');

  // news: one bad character keeps the feed
  const news = require(src('news.js'));
  const items = news.parse('<rss><item><title>A &#99999999; B</title><link>https://x.com/a</link></item><item><title>C</title><link>https://x.com/c</link></item></rss>', ['t', 'T']);
  ok(items.length === 2, 'bad entity does not drop the feed');

  // update check
  const up = require(src('update.js'));
  ok(up.vcmp(up.semv('1.1.0-beta.6'), up.semv('1.1.0-beta.5')) > 0 && up.vcmp(up.semv('1.1.0'), up.semv('1.1.0-beta.9')) > 0 && up.vcmp(up.semv('1.1.0-beta.10'), up.semv('1.1.0-beta.9')) > 0, 'version order');
  const rel = [{ tag_name: 'beta-v1.0.0', assets: [{ name: 'EquityDesk-Setup-1.0.0-beta.1.exe' }], html_url: 'https://github.com/x/1' },
    { tag_name: 'v1.1.0-beta.7', assets: [], html_url: 'https://github.com/x/7' }, { tag_name: 'v9.0.0', draft: true, assets: [] }];
  global.fetch = async () => ({ ok: true, status: 200, json: async () => rel });
  const u1 = await up.check('1.1.0-beta.6'), u2 = await up.check('1.1.0-beta.7');
  ok(u1.newer && u1.latest === '1.1.0-beta.7' && u1.url === 'https://github.com/x/7' && !u2.newer, 'update check finds newer release, skips drafts');
  // 1.2.0-beta.1 sorts above every 1.1.0 build and below 1.2.0 / beta.2
  ok(['1.1.0-beta.1', '1.1.0-beta.6', '1.1.0', '1.0.0-beta.3'].every(v => up.vcmp(up.semv('1.2.0-beta.1'), up.semv(v)) > 0) && up.vcmp(up.semv('1.2.0-beta.2'), up.semv('1.2.0-beta.1')) > 0 && up.vcmp(up.semv('1.2.0'), up.semv('1.2.0-beta.1')) > 0, '1.2.0-beta.1 version order');
  const rel2 = [{ tag_name: 'v1.1.0-beta.6', assets: [{ name: 'EquityDesk-Setup-1.1.0-beta.6.exe' }], html_url: 'https://github.com/x/6' },
    { tag_name: 'v1.2.0-beta.1', assets: [{ name: 'EquityDesk-Setup-1.2.0-beta.1.exe' }, { name: 'EquityDesk-1.2.0-beta.1-win32-x64.zip' }], html_url: 'https://github.com/x/120b1' }];
  global.fetch = async () => ({ ok: true, status: 200, json: async () => rel2 });
  const u3 = await up.check('1.1.0-beta.6'), u4 = await up.check('1.2.0-beta.1'), u5 = await up.check('1.1.0-beta.2');
  ok(u3.newer && u3.latest === '1.2.0-beta.1' && u3.url === 'https://github.com/x/120b1' && !u4.newer && u5.newer, 'update check: old betas see 1.2.0-beta.1, which is up to date itself');
  global.fetch = async () => ({ ok: false, status: 404 });
  ok(/private/.test((await up.check('1.1.0-beta.6')).error), 'private repo -> clear message');

  // FRED: parse, tiles, curve, missing key, all-fail -> saved copy
  const fred = require(src('fred.js'));
  const obs = fred.parseObs({ observations: [{ date: '2025-01-02', value: '4.10' }, { date: '2025-01-03', value: '.' }, { date: '2026-01-02', value: '4.30' }, { date: '2026-01-05', value: '4.25' }] });
  ok(obs.length === 3 && obs[2].v === 4.25, 'FRED "." values dropped');
  ok(fred.valueAgo(obs, 365) === 4.10, 'FRED value 1 year ago');
  const t1 = fred.tile(fred.SERIES[2], obs); ok(t1.last === 4.25 && t1.prev === 4.30 && t1.date === '2026-01-05', 'FRED tile latest and previous');
  ok((await fred.macro('', {})).error === 'nokey', 'FRED without key -> asks for key');
  const mk = await fred.macro('', { mock: true });
  ok(mk.tiles.length === fred.SERIES.length && mk.tiles.every(t => Number.isFinite(t.last)) && mk.curve.pts.length === 11 && mk.curve.pts.every(p => Number.isFinite(p.now)), 'FRED mock: all tiles and curve');
  const tmp = fs.mkdtempSync(path.join(require('os').tmpdir(), 'eqd-')); let calls = 0;
  global.fetch = async u => { calls++; ok(/api_key=KEY/.test(u) && /file_type=json/.test(u), 'FRED url has key and json'); n--; return { ok: true, status: 200, text: async () => JSON.stringify({ observations: [{ date: '2026-11-20', value: '4.0' }, { date: '2026-11-21', value: '4.1' }] }) }; };
  const live = await fred.macro('KEY', { dataDir: tmp }); ok(!live.error && live.tiles[0].last === 4.1 && calls > 14, 'FRED live path (stubbed)');
  fred.clearCache(); global.fetch = async () => ({ ok: false, status: 400, text: async () => JSON.stringify({ error_message: 'Bad Request. The value for variable api_key is not registered.' }) });
  const stale = await fred.macro('KEY', { dataDir: tmp }); ok(stale.stale && stale.tiles[0].last === 4.1 && /not registered/.test(stale.errors[0]), 'FRED down -> last saved copy + reason');

  // FinBERT helpers (model itself is tested in the app)
  const sent = require(src('sentiment.js'));
  const lb = sent.label([0.8, 0.1, 0.1]); ok(lb.l === 'pos' && lb.s === 0.7, 'FinBERT label + score');
  const ms = sent.mockScore(['NVDA beats estimates', 'AAPL shares slip after guidance', 'Board meeting set', '']);
  ok(ms[0].l === 'pos' && ms[1].l === 'neg' && ms[2].l === 'neu' && ms[3] === null, 'mock sentiment words');
  const md = sent.mood(ms); ok(md.n === 3 && md.pos === 1 && md.neg === 1 && Math.abs(md.avg - (0.82 - 0.78 + 0.02) / 3) < 0.002, 'mood average');
  ok(sent.TOTAL > 110e6 && sent.FILES.some(f => f[0] === 'onnx/model_quantized.onnx' && /^[0-9a-f]{64}$/.test(f[2])), 'model file has a checksum');

  // Yahoo first, yfinance backup
  const calls2 = []; provider.useSources(() => ({ quotes: 'auto', bars: 'yf', options: 'yahoo' }), {});
  ok(await provider.withBackup('quotes', async () => 'Y', async () => 'F') === 'Y', 'auto: Yahoo when it works');
  ok(await provider.withBackup('quotes', async () => { throw new Error('429'); }, async () => 'F') === 'F', 'auto: yfinance when Yahoo fails');
  ok(await provider.withBackup('bars', async () => 'Y', async () => { throw new Error('no python'); }) === 'Y', 'yf first: Yahoo when yfinance fails');
  ok(await provider.withBackup('options', async () => 'Y', async () => { calls2.push(1); return 'F'; }) === 'Y' && !calls2.length, 'Yahoo only: never calls yfinance');
  try { await provider.withBackup('quotes', async () => { throw new Error('A'); }, async () => { throw new Error('B'); }); ok(false, 'both fail'); } catch (e) { ok(/A · backup: B/.test(e.message), 'both fail -> both reasons'); }
  provider.useSources(() => ({}), null);

  // tab order: 8 MACRO, 9 SET
  const skin = require(src('skin.js')), html = fs.readFileSync(src('index.html'), 'utf8');
  const navTabs = [...html.match(/<nav id="fkeys">[\s\S]*?<\/nav>/)[0].matchAll(/data-v="(\w+)"[^>]*><i>(\d)</g)].map(m => m[2] + m[1]).join(' ');
  ok(navTabs === '1desk 2watch 3gp 4fin 5lab 6quant 7news 8macro 9set' && skin.TABS.join() === 'desk,watch,gp,fin,lab,quant,news,macro,set', 'tab bar and theme tab order: 8 MACRO, 9 SET');
  const dr = []; ok(skin.sanitize({ tabs: ['NEWS', 'HELP', '8'] }, dr).tabs.slice(0, 2).join() === 'news,macro' && !dr.length, 'theme tabs: 8 = MACRO, old HELP ignored');
  const kw = {}; vm.runInNewContext(fs.readFileSync(src('keys.js'), 'utf8'), { window: kw, document: {} }); const D = kw.Keys.defaults;
  ok(D.vMacro === 'Ctrl+8' && D.vSet === 'Ctrl+9' && D.vInd === 'Ctrl+Shift+9' && D.vHelp === 'Ctrl+Shift+H' && new Set(Object.values(D)).size === Object.values(D).length, 'tab keys follow the tab order, no clashes');
  ok(kw.Keys.combo({ key: 'ArrowUp', code: 'Numpad8', ctrlKey: true }) === 'Ctrl+8', 'Ctrl+numpad 8 with NumLock off = Ctrl+8');

  console.log(n + ' checks passed');
})().catch(e => { console.error('FAIL:', e.message); process.exit(1); });
