'use strict';
// update check: newest GitHub release vs this version
const REL = 'https://api.github.com/repos/Emmett526/EquityDesk/releases?per_page=20';
const RELPAGE = 'https://github.com/Emmett526/EquityDesk/releases';
const semv = s => { const m = String(s).match(/(\d+)\.(\d+)\.(\d+)(?:-beta\.(\d+))?/); return m ? [+m[1], +m[2], +m[3], m[4] == null ? Infinity : +m[4]] : null; };
const vcmp = (a, b) => { for (let i = 0; i < 4; i++) if (a[i] !== b[i]) return a[i] > b[i] ? 1 : -1; return 0; };
const vname = v => v[3] === Infinity ? v.slice(0, 3).join('.') : v.slice(0, 3).join('.') + '-beta.' + v[3];
// release version: from asset file names first, then tag / title
const relVer = r => { const vs = (r.assets || []).map(a => semv(a.name)).filter(Boolean); if (!vs.length) [r.tag_name, r.name].forEach(t => { const v = semv(t); if (v) vs.push(v); }); return vs.sort(vcmp).pop() || null; };
async function check(current) {
  const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 10000);
  try {
    const r = await fetch(REL, { headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'EquityDesk' }, signal: ctl.signal });
    if (r.status === 404) return { error: 'Release page not found (the repository may be private).' };
    if (!r.ok) return { error: 'GitHub answered ' + r.status };
    const cur = semv(current); let best = null;
    for (const x of await r.json()) { if (x.draft) continue; const v = relVer(x); if (v && (!best || vcmp(v, best.v) > 0)) best = { v, url: /^https:\/\/github\.com\//.test(x.html_url) ? x.html_url : RELPAGE }; }
    if (!best) return { current: current, latest: null, newer: false, url: RELPAGE };
    return { current: current, latest: vname(best.v), newer: vcmp(best.v, cur) > 0, url: best.url };
  } catch (e) { return { error: e.name === 'AbortError' ? 'No answer from GitHub after 10 seconds' : 'Could not reach GitHub' }; } finally { clearTimeout(t); }
}
module.exports = { check, semv, vcmp, relVer };
