'use strict';
// optional yfinance source (Python), main process
// one long-running Python process; Yahoo (JS) stays the main source
const fs = require('fs'), path = require('path'), { spawn } = require('child_process');

const PY_CANDS = process.platform === 'win32' ? [['py', ['-3']], ['python', []], ['python3', []]] : [['python3', []], ['python', []]];
const DOWN_MS = 5 * 60e3;   // after a start failure, wait 5 min
let proc = null, starting = null, seq = 0, buf = '', info = null, lastErr = '', downUntil = 0, dataDir = '', pyPath = () => '';
const jobs = new Map();

function init(dir, getPythonPath) { dataDir = dir; pyPath = getPythonPath || pyPath; }
function script() {   // copy bridge out of the asar so Python can read it
  const src = path.join(__dirname, 'yf_bridge.py'), dest = path.join(dataDir, 'yf_bridge.py'), t = fs.readFileSync(src, 'utf8');
  let cur = ''; try { cur = fs.readFileSync(dest, 'utf8'); } catch (e) {}
  if (cur !== t) { fs.mkdirSync(dataDir, { recursive: true }); fs.writeFileSync(dest, t); }
  return dest;
}
function onLine(line) {
  let m; try { m = JSON.parse(line); } catch (e) { return; }
  const j = jobs.get(m.id); if (!j) return; jobs.delete(m.id);
  if (m.error) j.reject(new Error('yfinance: ' + m.error)); else j.resolve(m.id === 0 ? m : m.out);
}
function tryStart(cmd, args, file) {
  return new Promise((resolve, reject) => {
    let p; try { p = spawn(cmd, [...args, '-u', file], { windowsHide: true, shell: false, stdio: ['pipe', 'pipe', 'pipe'] }); } catch (e) { return reject(e); }
    let err = '', done = false; const t = setTimeout(() => { if (!done) { done = true; p.kill(); reject(new Error('Python took too long to start yfinance')); } }, 30000);
    p.on('error', e => { if (!done) { done = true; clearTimeout(t); reject(e); } });
    p.stderr.on('data', d => { err = (err + d).slice(-2000); });
    p.stdout.on('data', d => { buf += d; let i; while ((i = buf.indexOf('\n')) >= 0) { const l = buf.slice(0, i); buf = buf.slice(i + 1); if (l.trim()) onLine(l); } });
    p.on('exit', code => { clearTimeout(t); if (proc === p) { proc = null; for (const j of jobs.values()) j.reject(new Error('yfinance stopped')); jobs.clear(); }
      if (!done) { done = true; reject(new Error(code === 9009 || /not found|No such file/i.test(err) ? 'notfound' : (err.trim().split('\n').pop() || 'Python exited ' + code))); } });
    jobs.set(0, { resolve: m => { if (done) return; done = true; clearTimeout(t); resolve({ p, m }); }, reject: e => { if (done) return; done = true; clearTimeout(t); p.kill(); reject(e); } });
  });
}
// start Python once, try each candidate
async function start() {
  if (proc) return; if (starting) return starting;
  if (Date.now() < downUntil) throw new Error(lastErr || 'yfinance is not available');
  starting = (async () => {
    const file = script(), custom = String(pyPath() || '').trim(), cands = custom ? [[custom, []]] : PY_CANDS;
    let last = null;
    for (const [cmd, args] of cands) {
      buf = '';
      try { const { p, m } = await tryStart(cmd, args, file); proc = p; info = { version: m.version, python: m.python, cmd: [cmd, ...args].join(' ') }; lastErr = ''; return; }
      catch (e) { last = e; if (!(e.code === 'ENOENT' || e.message === 'notfound')) break; }
    }
    lastErr = !last || last.code === 'ENOENT' || last.message === 'notfound' ? 'Python 3 was not found. Install it from python.org, then run: pip install yfinance' : String(last.message || last).slice(0, 300);
    downUntil = Date.now() + DOWN_MS; throw new Error(lastErr);
  })();
  try { await starting; } finally { starting = null; }
}
async function call(op, args, ms = 30000) {
  await start(); const id = ++seq;
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => { jobs.delete(id); reject(new Error('yfinance timed out')); }, ms);
    jobs.set(id, { resolve: v => { clearTimeout(t); resolve(v); }, reject: e => { clearTimeout(t); reject(e); } });
    proc.stdin.write(JSON.stringify(Object.assign({ id, op }, args)) + '\n');
  });
}
const quote = sym => call('quote', { sym });
const bars = (sym, period, interval) => call('bars', { sym, period, interval }, 45000);
const options = (sym, days) => call('options', { sym, days }, 60000);
// for SET: is it usable?
async function check() {
  downUntil = 0; try { await start(); return { ok: true, msg: `yfinance ${info.version} on Python ${info.python} (${info.cmd})` }; }
  catch (e) { return { ok: false, msg: String(e.message || e) }; }
}
function status() { return { running: !!proc, info, error: lastErr }; }
function stop() { if (proc) { try { proc.kill(); } catch (e) {} proc = null; } }

module.exports = { init, quote, bars, options, check, status, stop };
