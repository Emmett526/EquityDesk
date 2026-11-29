'use strict';
// FinBERT headline sentiment (main process)
// model runs in a hidden window (WASM), started only when needed
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const { BrowserWindow, ipcMain } = require('electron');

const REPO = 'https://huggingface.co/Xenova/finbert/resolve/main/';
// [file, bytes, sha256 or null]
const FILES = [
  ['config.json', 807, null],
  ['tokenizer_config.json', 366, null],
  ['tokenizer.json', 711396, null],
  ['onnx/model_quantized.onnx', 110717965, '56cd19c7068ca5670c326816845bb7d7edda508b68a228697a1460d0e821ce76']
];
const TOTAL = FILES.reduce((a, f) => a + f[1], 0);
const IDLE_MS = 10 * 60e3;   // close model after 10 min idle

let root = '', send = () => {}, dl = null, win = null, ready = null, idle = null, seq = 0, chain = Promise.resolve();
const jobs = new Map(), cache = new Map();
const mdir = () => path.join(root, 'models', 'finbert');
function init(dataDir, broadcast) { root = dataDir; send = broadcast || send; ipcMain.on('fb:msg', onMsg); }
function installed() { return FILES.every(([f, n]) => { try { const s = fs.statSync(path.join(mdir(), f)); return f.endsWith('.onnx') && !process.env.EQUITY_MOCK ? s.size === n : s.size > 0; } catch (e) { return false; } }); }
function status() { return { installed: installed(), downloading: !!dl, got: dl ? dl.got : 0, total: TOTAL, running: !!win, cached: cache.size }; }

// download model files with progress
async function download() {
  if (dl) return status(); if (installed()) return status();
  const ctl = new AbortController(); dl = { got: 0, ctl };
  try {
    fs.mkdirSync(path.join(mdir(), 'onnx'), { recursive: true });
    for (const [f, size, sha] of FILES) {
      const dest = path.join(mdir(), f); let ok = false; try { ok = fs.statSync(dest).size === size || (!f.endsWith('.onnx') && fs.statSync(dest).size > 0); } catch (e) {}
      if (ok) { dl.got += size; continue; }
      const r = await fetch(REPO + f, { signal: ctl.signal, headers: { 'User-Agent': 'EquityDesk research app' } });
      if (!r.ok || !r.body) throw new Error('Hugging Face HTTP ' + r.status + ' for ' + f);
      const part = dest + '.part', out = fs.createWriteStream(part), hash = crypto.createHash('sha256'); let n = 0, last = 0;
      try {
        for await (const chunk of r.body) {
          if (!out.write(chunk)) await new Promise(res => out.once('drain', res));
          hash.update(chunk); n += chunk.length; dl.got += chunk.length;
          if (Date.now() - last > 250) { last = Date.now(); send('sent:progress', status()); }
        }
      } finally { await new Promise(res => out.end(res)); }
      if (sha && hash.digest('hex') !== sha) { fs.rmSync(part, { force: true }); throw new Error('The downloaded model file is damaged (checksum mismatch). Try again.'); }
      if (f.endsWith('.onnx') && n !== size) { fs.rmSync(part, { force: true }); throw new Error('The model download was cut short. Try again.'); }
      fs.renameSync(part, dest);
    }
    return status();
  } catch (e) {
    if (e.name === 'AbortError') return Object.assign(status(), { cancelled: true });
    throw e;
  } finally { dl = null; send('sent:progress', status()); }
}
function cancel() { if (dl) dl.ctl.abort(); return true; }
function remove() { stop(); cancel(); cache.clear(); fs.rmSync(mdir(), { recursive: true, force: true }); return status(); }

// hidden model window
function start() {
  if (ready) return ready;
  ready = new Promise((resolve, reject) => {
    win = new BrowserWindow({ show: false, width: 300, height: 200, webPreferences: { preload: path.join(__dirname, 'finbert-preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false, spellcheck: false } });
    const t = setTimeout(() => { reject(new Error('FinBERT took too long to start')); stop(); }, 120e3);
    win.webContents.once('did-fail-load', (_e, c, d) => { clearTimeout(t); reject(new Error('FinBERT page failed: ' + d)); stop(); });
    win.webContents.on('render-process-gone', () => { for (const j of jobs.values()) j.reject(new Error('FinBERT stopped')); jobs.clear(); stop(); });
    win.on('closed', () => { win = null; ready = null; });
    jobs.set(0, { resolve: () => { clearTimeout(t); resolve(); }, reject: e => { clearTimeout(t); reject(e); stop(); } });
    win.loadURL('eqai://app/src/finbert.html');
  });
  return ready;
}
function stop() { clearTimeout(idle); if (win && !win.isDestroyed()) win.destroy(); win = null; ready = null; }
function onMsg(e, m) {
  if (!win || e.sender !== win.webContents || !m || typeof m !== 'object') return;
  const j = jobs.get(m.id); if (!j) return; jobs.delete(m.id);
  if (m.error) j.reject(new Error(String(m.error).slice(0, 300))); else j.resolve(m.out);
}
function run(texts) {
  const id = ++seq;
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => { jobs.delete(id); reject(new Error('FinBERT timed out')); }, 90e3);
    jobs.set(id, { resolve: v => { clearTimeout(t); resolve(v); }, reject: e => { clearTimeout(t); reject(e); } });
    win.webContents.send('fb:job', { id, texts });
  });
}
// probs [pos, neg, neu] -> short result
function label(p) {
  const [pos, neg, neu] = p, l = pos >= neg && pos >= neu ? 'pos' : neg >= neu ? 'neg' : 'neu';
  return { l, s: +(pos - neg).toFixed(3), p: p.map(x => +x.toFixed(3)) };
}
const key = t => String(t).trim().slice(0, 300);
// score English headlines; null for skipped ones
function score(texts) {
  const list = (Array.isArray(texts) ? texts : []).slice(0, 300).map(t => typeof t === 'string' ? key(t) : '');
  const todo = [...new Set(list.filter(t => t && !cache.has(t)))];
  const p = chain.then(async () => {
    if (todo.length) {
      if (!installed()) throw new Error('nomodel');
      await start(); clearTimeout(idle);
      for (let i = 0; i < todo.length; i += 16) {
        const part = todo.slice(i, i + 16), out = await run(part);
        part.forEach((t, k) => { if (Array.isArray(out[k])) cache.set(t, label(out[k])); });
      }
      if (cache.size > 5000) [...cache.keys()].slice(0, cache.size - 5000).forEach(k => cache.delete(k));
      idle = setTimeout(stop, IDLE_MS);
    }
    return list.map(t => (t && cache.get(t)) || null);
  });
  chain = p.catch(() => {});
  return p;
}
// mood of a list: average score + counts
function mood(rs) {
  const v = rs.filter(Boolean); if (!v.length) return null;
  return { n: v.length, avg: +(v.reduce((a, r) => a + r.s, 0) / v.length).toFixed(3), pos: v.filter(r => r.l === 'pos').length, neg: v.filter(r => r.l === 'neg').length, neu: v.filter(r => r.l === 'neu').length };
}
// mock scores (EQUITY_MOCK): simple word lists
const UP = /\b(beat|beats|raise|raises|jump|jumps|surge|record|strong|upgrade|gain|gains|rally)\b/i, DN = /\b(slip|slips|miss|misses|cut|cuts|fall|falls|drop|drops|weak|downgrade|loss|plunge)\b/i;
function mockScore(texts) { return (texts || []).map(t => { if (typeof t !== 'string' || !t) return null; const u = UP.test(t), d = DN.test(t); return label(u && !d ? [0.86, 0.04, 0.1] : d && !u ? [0.05, 0.83, 0.12] : [0.12, 0.1, 0.78]); }); }

module.exports = { init, status, download, cancel, remove, score, mood, label, mockScore, stop, FILES, TOTAL, mdir };
