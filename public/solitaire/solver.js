function createSolver() {
'use strict';
const rk = id => id % 13 + 1, st = id => (id / 13) | 0, rd = id => st(id) === 1 || st(id) === 2;
const last = a => a[a.length - 1];

/* ---------- Solver ----------
   Klondike with unlimited redeals:
   - Draw-1 (default): every stock/waste card can be reached by turning the deck, so the solver
     treats them as one unordered "talon" set x.t.
   - Draw-3 (x.draw === 3): x.t holds the ordered deck (waste followed by reversed stock) and x.w
     is waste.length; only positions reachable by 3-card draws and redeals can be played. */
function sClone(x) {
  const y = { cols: x.cols.map(c => ({ d: c.d.slice(), u: c.u.slice() })), f: x.f.slice(), t: x.t.slice() };
  if (x.draw === 3) { y.draw = 3; y.w = x.w || 0; }
  return y;
}
function sFlip(c) { if (!c.u.length && c.d.length) c.u.push(c.d.pop()); }
function sFits(id, onto) { return rd(id) !== rd(onto) && rk(onto) === rk(id) + 1; }
function sCanF(x, id) { return x.f[st(id)] === rk(id) - 1; }
// A card is safe to send home when no card that could still need it is left out.
function sSafe(x, id) {
  const r = rk(id); if (r <= 2) return true;
  const o = rd(id) ? [0, 3] : [1, 2];
  return x.f[o[0]] >= r - 1 && x.f[o[1]] >= r - 1;
}
// Reachable talon cards in Draw-3: { pos (1-based waste length), id }.
function sReachable(x) {
  const n = x.t.length;
  if (!n) return [];
  const seen = new Set(), out = [];
  const add = p => { if (p > 0 && p <= n && !seen.has(p)) { seen.add(p); out.push({ pos: p, id: x.t[p - 1] }); } };
  let p = x.w || 0;
  if (p > 0) add(p);
  while (p < n) { p = Math.min(n, p + 3); add(p); }
  p = 0;
  while (p < n) { p = Math.min(n, p + 3); add(p); }
  return out;
}
function sNormalize(x, log) {
  for (let moved = true; moved;) {
    moved = false;
    for (let i = 0; i < 7; i++) {
      const c = x.cols[i], id = last(c.u);
      if (id !== undefined && sCanF(x, id) && sSafe(x, id)) { c.u.pop(); sFlip(c); x.f[st(id)]++; log.push({ k: 'tf', src: i, id }); moved = true; }
    }
    if (x.draw !== 3) {
      for (let j = 0; j < x.t.length; j++) {
        const id = x.t[j];
        if (sCanF(x, id) && sSafe(x, id)) { x.t.splice(j--, 1); x.f[st(id)]++; log.push({ k: 'xf', id }); moved = true; }
      }
    }
  }
}
function sMoves(x) {
  const home = [], tt = [], xt = [];
  const talon = x.draw === 3 ? sReachable(x) : x.t.map(id => ({ id }));
  for (let i = 0; i < 7; i++) { const id = last(x.cols[i].u); if (id !== undefined && sCanF(x, id)) home.push({ k: 'tf', src: i, id }); }
  for (const r of talon) if (sCanF(x, r.id)) home.push(x.draw === 3 ? { k: 'xf', id: r.id, pos: r.pos } : { k: 'xf', id: r.id });
  for (let i = 0; i < 7; i++) {
    const c = x.cols[i];
    for (let n = 0; n < c.u.length; n++) {
      const id = c.u[n];
      let pri;
      if (n > 0) { const under = c.u[n - 1]; if (!sCanF(x, under)) continue; pri = 100; } // frees a card for home
      else if (c.d.length) pri = 10 + c.d.length;                                         // turns a card over
      else if (rk(id) === 13) continue;                                                    // king already at the bottom
      else pri = 0;                                                                        // empties a column
      let emptyDone = false;
      for (let j = 0; j < 7; j++) {
        if (j === i) continue;
        const top = last(x.cols[j].u);
        if (top === undefined) { if (rk(id) === 13 && !emptyDone) { emptyDone = true; tt.push({ k: 'tt', src: i, n, dst: j, id, pri }); } }
        else if (sFits(id, top)) tt.push({ k: 'tt', src: i, n, dst: j, id, pri });
      }
    }
  }
  for (const r of talon) {
    let emptyDone = false;
    for (let j = 0; j < 7; j++) {
      const top = last(x.cols[j].u);
      if (top === undefined) { if (rk(r.id) === 13 && !emptyDone) { emptyDone = true; xt.push(x.draw === 3 ? { k: 'xt', id: r.id, dst: j, pos: r.pos } : { k: 'xt', id: r.id, dst: j }); } }
      else if (sFits(r.id, top)) xt.push(x.draw === 3 ? { k: 'xt', id: r.id, dst: j, pos: r.pos } : { k: 'xt', id: r.id, dst: j });
    }
  }
  // A foundation card may come back down to hold a card. Safe cards would go straight back.
  const ft = [];
  for (let s = 0; s < 4; s++) {
    if (x.f[s] < 2) continue;
    const id = s * 13 + x.f[s] - 1;
    if (sSafe(x, id)) continue;
    let emptyDone = false;
    for (let j = 0; j < 7; j++) {
      const top = last(x.cols[j].u);
      if (top === undefined) { if (rk(id) === 13 && !emptyDone) { emptyDone = true; ft.push({ k: 'ft', id, dst: j }); } }
      else if (sFits(id, top)) ft.push({ k: 'ft', id, dst: j });
    }
  }
  tt.sort((a, b) => b.pri - a.pri);
  return home.concat(tt.filter(m => m.pri > 0), xt, tt.filter(m => m.pri === 0), ft);
}
function sApply(x, m) {
  const y = sClone(x);
  if (m.k === 'tf') { const c = y.cols[m.src]; c.u.pop(); sFlip(c); y.f[st(m.id)]++; }
  else if (m.k === 'xf') {
    if (y.draw === 3) { const idx = m.pos ? m.pos - 1 : y.t.indexOf(m.id); y.t.splice(idx, 1); y.w = idx; }
    else y.t.splice(y.t.indexOf(m.id), 1);
    y.f[st(m.id)]++;
  }
  else if (m.k === 'tt') { const c = y.cols[m.src]; y.cols[m.dst].u.push(...c.u.splice(m.n)); sFlip(c); }
  else if (m.k === 'ft') { y.f[st(m.id)]--; y.cols[m.dst].u.push(m.id); }
  else {
    if (y.draw === 3) { const idx = m.pos ? m.pos - 1 : y.t.indexOf(m.id); y.t.splice(idx, 1); y.w = idx; }
    else y.t.splice(y.t.indexOf(m.id), 1);
    y.cols[m.dst].u.push(m.id);
  }
  return y;
}
function sKey(x) {
  const cols = x.cols.map(c => c.d.length + '.' + (c.d[0] ?? '') + ':' + c.u.join(',')).sort().join('|');
  if (x.draw === 3) return cols + '#' + (x.w || 0) + ':' + x.t.join(',');
  return cols + '#' + x.t.slice().sort((a, b) => a - b).join(',');
}
// Returns { win: true, path } | { win: false } | { unknown: true }
function solve(x0, budget) {
  const seen = new Set(), path = [];
  let nodes = 0;
  const x = sClone(x0), pre = [];
  sNormalize(x, pre);
  const dfs = x => {
    if (x.f.every(n => n === 13)) return true;
    if (++nodes > budget || seen.size >= 400000) throw 'budget';
    const k = sKey(x);
    if (seen.has(k)) return false;
    seen.add(k);
    for (const m of sMoves(x)) {
      const y = sApply(x, m), log = [m];
      sNormalize(y, log);
      path.push(...log);
      if (dfs(y)) return true;
      path.length -= log.length;
    }
    return false;
  };
  try { return dfs(x) ? { win: true, nodes, path: pre.concat(path) } : { win: false }; }
  catch (e) { if (e === 'budget') return { unknown: true }; throw e; }
}
return { solve, sApply, sNormalize, sFits, sSafe, sMoves, sReachable };
}
globalThis.Solver = createSolver();
