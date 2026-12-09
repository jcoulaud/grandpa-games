// The sudoku: the rules, the solver, the grid maker, the levels and the hint. No DOM, so the page,
// the Web Worker and the tests run the same code. The page makes its worker from this file's own source
// (Sudoku.source), so it also starts offline and from a file.
//
// The cells are numbered 0 to 80, row by row. A grid is a string of 81 characters, '0' for an empty cell.
// A game G: { level, seed, givens: the grid at the start, solution: the full grid, cells: the digits he
//   wrote ('0' where he wrote none, and always '0' on a given), result: '' or 'won' }.
//
// The levels follow the techniques a solver that reasons like a person needs, never a guess:
//   1, singles: a cell with one possible digit, or a digit with one possible cell in a row, column or block.
//   2, locked candidates (pointing and claiming), naked and hidden pairs, naked triples.
//   3, hidden triples, quads, the X-wing, the swordfish, the XY-wing and the XYZ-wing.
//   4, skyscraper, 2-string kite, W-wing, finned X-wing and empty rectangle.
// Facile needs level 1 only, with 38 to 42 givens. Moyen needs level 2 at least twice.
// Difficile targets 22 to 26 givens and requires either a level-4 step or at least 4 level-3 steps
// (with at least 7 non-single steps in total).
(function factory(root) {
  'use strict';

  // ---------- The shape of the grid ----------
  const ROW = i => Math.floor(i / 9), COL = i => i % 9, BOX = i => Math.floor(i / 27) * 3 + Math.floor(i % 9 / 3);
  const UNITS = [];
  for (let r = 0; r < 9; r++) UNITS.push(Array.from({ length: 9 }, (_, c) => r * 9 + c));
  for (let c = 0; c < 9; c++) UNITS.push(Array.from({ length: 9 }, (_, r) => r * 9 + c));
  for (let b = 0; b < 9; b++) UNITS.push(Array.from({ length: 9 }, (_, k) => (Math.floor(b / 3) * 3 + Math.floor(k / 3)) * 9 + b % 3 * 3 + k % 3));
  // The three units of each cell: its row, its column and its block.
  const CELL_UNITS = Array.from({ length: 81 }, (_, i) => [ROW(i), 9 + COL(i), 18 + BOX(i)]);
  const PEERS = Array.from({ length: 81 }, (_, i) => {
    const s = new Set();
    for (const u of CELL_UNITS[i]) for (const j of UNITS[u]) if (j !== i) s.add(j);
    return [...s];
  });
  const sees = (a, b) => a !== b && (ROW(a) === ROW(b) || COL(a) === COL(b) || BOX(a) === BOX(b));
  const ALL = 0x3FE; // bits 1 to 9
  const bits = m => { let n = 0; while (m) { m &= m - 1; n++; } return n; };
  const digitsOf = m => { const out = []; for (let d = 1; d <= 9; d++) if (m & (1 << d)) out.push(d); return out; };

  // A small seeded random source (mulberry32), so a seed always gives the same grid.
  function random(seed) {
    let a = seed >>> 0;
    return () => {
      a = (a + 0x6D2B79F5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function shuffle(list, rnd) {
    for (let i = list.length - 1; i > 0; i--) {
      const j = Math.floor(rnd() * (i + 1));
      [list[i], list[j]] = [list[j], list[i]];
    }
    return list;
  }
  const toArray = s => Array.from(s, Number);
  const toString = a => a.join('');

  // ---------- The search solver ----------
  // Counts the solutions of a grid (an array of 81 digits), up to limit. With rnd, it tries the digits
  // in a random order and fills the grid with its first solution: that makes a full grid.
  function search(g, limit, rnd) {
    const rows = new Int32Array(9), cols = new Int32Array(9), boxes = new Int32Array(9);
    for (let i = 0; i < 81; i++) {
      const d = g[i];
      if (!d) continue;
      const m = 1 << d, r = ROW(i), c = COL(i), b = BOX(i);
      if ((rows[r] | cols[c] | boxes[b]) & m) return 0;
      rows[r] |= m; cols[c] |= m; boxes[b] |= m;
    }
    let found = 0, first = null;
    const empties = [];
    for (let i = 0; i < 81; i++) if (!g[i]) empties.push(i);
    function rec() {
      let best = -1, bestMask = 0, bestCount = 10;
      for (const i of empties) {
        if (g[i]) continue;
        const m = ~(rows[ROW(i)] | cols[COL(i)] | boxes[BOX(i)]) & ALL;
        const n = bits(m);
        if (n < bestCount) { best = i; bestMask = m; bestCount = n; if (n <= 1) break; }
      }
      if (best < 0) { found++; if (rnd && !first) first = g.slice(); return; }
      if (!bestCount) return;
      const r = ROW(best), c = COL(best), b = BOX(best);
      const ds = digitsOf(bestMask);
      if (rnd) shuffle(ds, rnd);
      for (const d of ds) {
        const m = 1 << d;
        g[best] = d; rows[r] |= m; cols[c] |= m; boxes[b] |= m;
        rec();
        g[best] = 0; rows[r] &= ~m; cols[c] &= ~m; boxes[b] &= ~m;
        if (found >= limit) return;
      }
    }
    rec();
    if (rnd && first) for (let i = 0; i < 81; i++) g[i] = first[i];
    return found;
  }
  const countSolutions = (grid, limit = 2) => search(typeof grid === 'string' ? toArray(grid) : grid.slice(), limit);
  function solve(grid) {
    const g = toArray(grid);
    if (search(g.slice(), 2) !== 1) return null;
    search(g, 1, () => 0);
    return toString(g);
  }

  // ---------- The logical solver ----------
  // Works on the candidates of each empty cell. Each step finds the simplest technique that places a
  // digit or removes a candidate, so the hardest technique it needed is the level of the grid.
  function candidates(g) {
    const cand = new Int32Array(81);
    for (let i = 0; i < 81; i++) {
      if (g[i]) continue;
      let m = ALL;
      for (const j of PEERS[i]) if (g[j]) m &= ~(1 << g[j]);
      cand[i] = m;
    }
    return cand;
  }
  function place(g, cand, i, d) {
    g[i] = d; cand[i] = 0;
    const m = ~(1 << d);
    for (const j of PEERS[i]) cand[j] &= m;
  }
  // Each finder gives a step: { place: [i, d] } or { remove: [[i, mask], ...] }, with its name and its
  // level, or null. A step that removes nothing is never given.
  function nakedSingle(g, cand) {
    for (let i = 0; i < 81; i++) if (!g[i] && bits(cand[i]) === 1) return { name: 'naked', level: 1, place: [i, digitsOf(cand[i])[0]] };
    return null;
  }
  // Blocks first, then rows, then columns: a block is the easiest place to look for a person.
  const HIDDEN_ORDER = [...UNITS.keys()].slice(18).concat([...UNITS.keys()].slice(0, 18));
  function hiddenSingle(g, cand) {
    for (const u of HIDDEN_ORDER) {
      for (let d = 1; d <= 9; d++) {
        const m = 1 << d;
        let at = -1, n = 0, placed = false;
        for (const j of UNITS[u]) { if (g[j] === d) { placed = true; break; } if (cand[j] & m) { at = j; n++; } }
        if (!placed && n === 1) return { name: 'hidden', level: 1, place: [at, d], unit: u };
      }
    }
    return null;
  }
  // cells: the cells whose candidates make the reasoning, which the hint lights. need: what the reasoning
  // relies on, [cell, mask] for digits that must be out of that cell. extra: more for the hint.
  const removal = (list, name, level, cells, need, extra) => {
    const keep = list.filter(([, , has]) => has);
    return keep.length ? { name, level, remove: keep.map(([i, m]) => [i, m]), cells, need, ...extra } : null;
  };
  // Pointing: a digit of a block that sits in one row or column of it leaves the rest of that line.
  // Claiming: a digit of a line that sits in one block leaves the rest of that block.
  function locked(g, cand) {
    for (let d = 1; d <= 9; d++) {
      const m = 1 << d;
      for (let u = 0; u < 27; u++) {
        const where = UNITS[u].filter(j => !g[j] && cand[j] & m);
        if (where.length < 2) continue;
        const targets = [];
        if (u >= 18) {
          if (where.every(j => ROW(j) === ROW(where[0]))) targets.push(ROW(where[0]));
          if (where.every(j => COL(j) === COL(where[0]))) targets.push(9 + COL(where[0]));
        } else if (where.every(j => BOX(j) === BOX(where[0]))) targets.push(18 + BOX(where[0]));
        for (const t of targets) {
          const list = UNITS[t].filter(j => !where.includes(j) && !g[j]).map(j => [j, m, !!(cand[j] & m)]);
          const need = UNITS[u].filter(j => !g[j] && !where.includes(j)).map(j => [j, m]);
          const step = removal(list, u >= 18 ? 'pointing' : 'claiming', 2, where, need);
          if (step) return step;
        }
      }
    }
    return null;
  }
  function combos(list, k, start = 0, pick = [], out = []) {
    if (pick.length === k) { out.push(pick.slice()); return out; }
    for (let x = start; x <= list.length - (k - pick.length); x++) { pick.push(list[x]); combos(list, k, x + 1, pick, out); pick.pop(); }
    return out;
  }
  // k cells of a unit that share only k digits: the other cells of the unit lose those digits.
  function nakedSubset(g, cand, k, level) {
    for (let u = 0; u < 27; u++) {
      const open = UNITS[u].filter(j => !g[j]);
      if (open.length <= k) continue;
      const small = open.filter(j => bits(cand[j]) >= 2 && bits(cand[j]) <= k);
      for (const set of combos(small, k)) {
        let union = 0;
        for (const j of set) union |= cand[j];
        if (bits(union) !== k) continue;
        const step = removal(open.filter(j => !set.includes(j)).map(j => [j, union, !!(cand[j] & union)]), 'naked' + k, level, set,
          set.map(j => [j, ALL & ~union]));
        if (step) return step;
      }
    }
    return null;
  }
  // k digits of a unit that fit in only k cells: those cells lose their other digits.
  function hiddenSubset(g, cand, k, level) {
    for (let u = 0; u < 27; u++) {
      const open = UNITS[u].filter(j => !g[j]);
      if (open.length <= k) continue;
      const missing = [];
      for (let d = 1; d <= 9; d++) {
        const n = open.filter(j => cand[j] & (1 << d)).length;
        if (n >= 2 && n <= k) missing.push(d);
      }
      for (const set of combos(missing, k)) {
        const mask = set.reduce((m, d) => m | (1 << d), 0);
        const cells = open.filter(j => cand[j] & mask);
        if (cells.length !== k) continue;
        const step = removal(cells.map(j => [j, ALL & ~mask, !!(cand[j] & ~mask)]), 'hidden' + k, level, cells,
          open.filter(j => !cells.includes(j)).map(j => [j, mask]), { unit: u, digits: set });
        if (step) return step;
      }
    }
    return null;
  }
  // The X-wing (k = 2) and the swordfish (k = 3): a digit that fits in the same k columns of k rows
  // leaves the rest of those columns, and the same with rows and columns swapped.
  function fish(g, cand, k) {
    for (let d = 1; d <= 9; d++) {
      const m = 1 << d;
      for (const byRow of [true, false]) {
        const lines = [];
        for (let a = 0; a < 9; a++) {
          const where = [];
          for (let b = 0; b < 9; b++) { const i = byRow ? a * 9 + b : b * 9 + a; if (!g[i] && cand[i] & m) where.push(b); }
          if (where.length >= 2 && where.length <= k) lines.push([a, where]);
        }
        for (const set of combos(lines, k)) {
          const cross = new Set(set.flatMap(([, w]) => w));
          if (cross.size !== k) continue;
          const base = new Set(set.map(([a]) => a));
          const list = [];
          for (const b of cross) for (let a = 0; a < 9; a++) {
            if (base.has(a)) continue;
            const i = byRow ? a * 9 + b : b * 9 + a;
            if (!g[i]) list.push([i, m, !!(cand[i] & m)]);
          }
          const at = set.flatMap(([a, w]) => w.map(b => byRow ? a * 9 + b : b * 9 + a));
          const need = [];
          for (const a of base) for (let b = 0; b < 9; b++) {
            const i = byRow ? a * 9 + b : b * 9 + a;
            if (!g[i] && !cross.has(b)) need.push([i, m]);
          }
          const step = removal(list, k === 2 ? 'xwing' : 'swordfish', 3, at, need);
          if (step) return step;
        }
      }
    }
    return null;
  }
  // The XY-wing: a cell {x, y} sees a cell {x, z} and a cell {y, z}. Whatever the first holds, one of the
  // two others is z, so a cell that sees both of them cannot be z. The XYZ-wing: the first cell is
  // {x, y, z}, and a cell that sees all three cannot be z.
  function wing(g, cand, xyz) {
    for (let p = 0; p < 81; p++) {
      if (g[p] || bits(cand[p]) !== (xyz ? 3 : 2)) continue;
      const pairs = PEERS[p].filter(j => !g[j] && bits(cand[j]) === 2 && bits(cand[j] & cand[p]) === (xyz ? 2 : 1));
      for (let a = 0; a < pairs.length; a++) for (let b = a + 1; b < pairs.length; b++) {
        const A = cand[pairs[a]], B = cand[pairs[b]];
        if (A === B) continue;
        const z = xyz ? A & B & cand[p] : A & B & ~cand[p];
        if (bits(z) !== 1 || (!xyz && (A | B | cand[p]) !== (A | B))) continue;
        if (xyz && ((A | B) & ALL) !== cand[p]) continue;
        const list = [];
        for (let i = 0; i < 81; i++) {
          if (g[i] || i === p || i === pairs[a] || i === pairs[b]) continue;
          if (sees(i, pairs[a]) && sees(i, pairs[b]) && (!xyz || sees(i, p))) list.push([i, z, !!(cand[i] & z)]);
        }
        const three = [p, pairs[a], pairs[b]];
        const step = removal(list, xyz ? 'xyzwing' : 'xywing', 3, three, three.map(x => [x, ALL & ~cand[x]]));
        if (step) return step;
      }
    }
    return null;
  }

  // ---------- Level-4 expert techniques ----------
  // Skyscraper: two rows (or columns) each have digit d in exactly 2 cells, sharing one column (or row).
  // The other two endpoints (the roof) cannot both miss d, so any cell seeing both loses d.
  function skyscraper(g, cand) {
    for (let d = 1; d <= 9; d++) {
      const m = 1 << d;
      for (const byRow of [true, false]) {
        const pairs = [];
        for (let a = 0; a < 9; a++) {
          const u = byRow ? a : 9 + a;
          const where = [];
          for (const j of UNITS[u]) if (!g[j] && (cand[j] & m)) where.push(j);
          if (where.length === 2) pairs.push([u, where[0], where[1]]);
        }
        for (let x = 0; x < pairs.length; x++) for (let y = x + 1; y < pairs.length; y++) {
          const [u1, a1, a2] = pairs[x], [u2, b1, b2] = pairs[y];
          const cross = byRow ? COL : ROW;
          const configs = [
            [a1, b1, a2, b2], [a1, b2, a2, b1],
            [a2, b1, a1, b2], [a2, b2, a1, b1],
          ];
          for (const [baseA, baseB, roofA, roofB] of configs) {
            if (cross(baseA) !== cross(baseB) || cross(roofA) === cross(roofB)) continue;
            const list = [];
            for (const i of PEERS[roofA]) {
              if (!g[i] && i !== baseA && i !== baseB && i !== roofB && sees(i, roofB)) list.push([i, m, !!(cand[i] & m)]);
            }
            if (!list.some(([, , has]) => has)) continue;
            const need = [];
            for (const j of UNITS[u1]) if (!g[j] && j !== a1 && j !== a2) need.push([j, m]);
            for (const j of UNITS[u2]) if (!g[j] && j !== b1 && j !== b2) need.push([j, m]);
            const step = removal(list, 'skyscraper', 4, [baseA, roofA, baseB, roofB], need);
            if (step) return step;
          }
        }
      }
    }
    return null;
  }

  // 2-String Kite: a row and a column each hold digit d in exactly 2 cells, with one cell of each
  // sharing a block. Their other two endpoints cannot both miss d, so a cell seeing both loses d.
  function twoStringKite(g, cand) {
    for (let d = 1; d <= 9; d++) {
      const m = 1 << d;
      const rowPairs = [], colPairs = [];
      for (let r = 0; r < 9; r++) {
        const w = UNITS[r].filter(j => !g[j] && (cand[j] & m));
        if (w.length === 2) rowPairs.push([r, w[0], w[1]]);
      }
      for (let c = 0; c < 9; c++) {
        const w = UNITS[9 + c].filter(j => !g[j] && (cand[j] & m));
        if (w.length === 2) colPairs.push([9 + c, w[0], w[1]]);
      }
      for (const [ur, r1, r2] of rowPairs) for (const [uc, c1, c2] of colPairs) {
        if (r1 === c1 || r1 === c2 || r2 === c1 || r2 === c2) continue;
        const configs = [
          [r1, c1, r2, c2], [r1, c2, r2, c1],
          [r2, c1, r1, c2], [r2, c2, r1, c1],
        ];
        for (const [inR, inC, outR, outC] of configs) {
          if (BOX(inR) !== BOX(inC) || BOX(outR) === BOX(inR) || BOX(outC) === BOX(inC)) continue;
          const list = [];
          for (const i of PEERS[outR]) {
            if (!g[i] && i !== inR && i !== inC && i !== outC && sees(i, outC)) list.push([i, m, !!(cand[i] & m)]);
          }
          if (!list.some(([, , has]) => has)) continue;
          const need = [];
          for (const j of UNITS[ur]) if (!g[j] && j !== r1 && j !== r2) need.push([j, m]);
          for (const j of UNITS[uc]) if (!g[j] && j !== c1 && j !== c2) need.push([j, m]);
          const step = removal(list, 'kite', 4, [inR, outR, inC, outC], need);
          if (step) return step;
        }
      }
    }
    return null;
  }

  // W-Wing: two identical bi-value cells {x, y} linked through a strong link on x in some unit.
  // One of the two bi-value cells must be y, so any cell seeing both loses y.
  function wWing(g, cand) {
    const bival = [];
    for (let i = 0; i < 81; i++) if (!g[i] && bits(cand[i]) === 2) bival.push(i);
    if (bival.length < 2) return null;
    // Precompute strong links per digit across all 27 units.
    const links = Array.from({ length: 10 }, () => []);
    for (let d = 1; d <= 9; d++) {
      const m = 1 << d;
      for (let u = 0; u < 27; u++) {
        let a = -1, b = -1, n = 0;
        for (const j of UNITS[u]) if (!g[j] && (cand[j] & m)) { if (n === 0) a = j; else if (n === 1) b = j; n++; }
        if (n === 2) links[d].push([u, a, b]);
      }
    }
    for (let i = 0; i < bival.length; i++) for (let j = i + 1; j < bival.length; j++) {
      const p = bival[i], q = bival[j];
      if (cand[p] !== cand[q] || sees(p, q)) continue;
      const [d1, d2] = digitsOf(cand[p]);
      for (const [x, y] of [[d1, d2], [d2, d1]]) {
        const mx = 1 << x, my = 1 << y;
        // Quick check: is there any cell seeing both p and q with candidate y?
        const targets = [];
        for (const t of PEERS[p]) if (!g[t] && t !== q && sees(t, q) && (cand[t] & my)) targets.push(t);
        if (!targets.length) continue;
        for (const [u, s1, s2] of links[x]) {
          if (s1 === p || s1 === q || s2 === p || s2 === q) continue;
          const okLink = (sees(p, s1) && sees(q, s2)) || (sees(p, s2) && sees(q, s1));
          if (!okLink) continue;
          const need = [[p, ALL & ~cand[p]], [q, ALL & ~cand[q]]];
          for (const k of UNITS[u]) if (!g[k] && k !== s1 && k !== s2) need.push([k, mx]);
          const step = removal(targets.map(t => [t, my, true]), 'wwing', 4, [p, q, s1, s2], need);
          if (step) return step;
        }
      }
    }
    return null;
  }

  // Finned (and Sashimi) X-Wing: one clean base line has d in 2 cross-lines {c1, c2}; another base line
  // has d only in {c1, c2} plus 1-2 fins inside the same block as one corner. Any cell in that block
  // on that cross-line (outside both base lines) loses d.
  function finnedXWing(g, cand) {
    for (let d = 1; d <= 9; d++) {
      const m = 1 << d;
      for (const byRow of [true, false]) {
        const clean = [], finned = [];
        for (let a = 0; a < 9; a++) {
          const w = [];
          for (let b = 0; b < 9; b++) {
            const i = byRow ? a * 9 + b : b * 9 + a;
            if (!g[i] && (cand[i] & m)) w.push(b);
          }
          if (w.length === 2 && Math.floor(w[0] / 3) !== Math.floor(w[1] / 3)) clean.push([a, w[0], w[1]]);
          if (w.length >= 2 && w.length <= 4) finned.push([a, w]);
        }
        for (const [a1, c1, c2] of clean) {
          for (const [a2, w2] of finned) {
            if (a2 === a1 || Math.floor(a2 / 3) === Math.floor(a1 / 3)) continue;
            for (const [finC, otherC] of [[c1, c2], [c2, c1]]) {
              const finBand = Math.floor(finC / 3);
              let hasFin = false, valid = true;
              for (const c of w2) {
                if (c === c1 || c === c2) continue;
                if (Math.floor(c / 3) === finBand) hasFin = true;
                else { valid = false; break; }
              }
              if (!valid || !hasFin) continue;
              // Must also have the non-fin column (or if absent, finned cells alone still force it,
              // but requiring at least one cell in otherC avoids degenerate locked candidates).
              if (!w2.includes(otherC)) continue;
              const finBox = BOX(byRow ? a2 * 9 + finC : finC * 9 + a2);
              const list = [];
              for (let a = 0; a < 9; a++) {
                if (a === a1 || a === a2) continue;
                const i = byRow ? a * 9 + finC : finC * 9 + a;
                if (!g[i] && BOX(i) === finBox) list.push([i, m, !!(cand[i] & m)]);
              }
              if (!list.some(([, , has]) => has)) continue;
              const at = [
                byRow ? a1 * 9 + c1 : c1 * 9 + a1,
                byRow ? a1 * 9 + c2 : c2 * 9 + a1,
                ...w2.map(b => byRow ? a2 * 9 + b : b * 9 + a2),
              ];
              const need = [];
              for (let b = 0; b < 9; b++) {
                if (b !== c1 && b !== c2) {
                  const i1 = byRow ? a1 * 9 + b : b * 9 + a1;
                  if (!g[i1]) need.push([i1, m]);
                }
                if (b !== c1 && b !== c2 && Math.floor(b / 3) !== finBand) {
                  const i2 = byRow ? a2 * 9 + b : b * 9 + a2;
                  if (!g[i2]) need.push([i2, m]);
                }
              }
              const step = removal(list, 'finnedxwing', 4, at, need);
              if (step) return step;
            }
          }
        }
      }
    }
    return null;
  }

  // Empty Rectangle: inside a block, all candidates for d lie in one row + one column (an L/T shape).
  // Coupled with a conjugate pair for d on a line outside the block, it eliminates d at the opposite corner.
  function emptyRectangle(g, cand) {
    for (let d = 1; d <= 9; d++) {
      const m = 1 << d;
      const rowPairs = [], colPairs = [];
      for (let r = 0; r < 9; r++) {
        const w = UNITS[r].filter(j => !g[j] && (cand[j] & m));
        if (w.length === 2) rowPairs.push([r, w[0], w[1]]);
      }
      for (let c = 0; c < 9; c++) {
        const w = UNITS[9 + c].filter(j => !g[j] && (cand[j] & m));
        if (w.length === 2) colPairs.push([9 + c, w[0], w[1]]);
      }
      for (let b = 0; b < 9; b++) {
        const erCells = UNITS[18 + b].filter(j => !g[j] && (cand[j] & m));
        if (erCells.length < 2) continue;
        const br0 = Math.floor(b / 3) * 3, bc0 = (b % 3) * 3;
        for (let dr = 0; dr < 3; dr++) for (let dc = 0; dc < 3; dc++) {
          const erRow = br0 + dr, erCol = bc0 + dc;
          let offRow = false, offCol = false, ok = true;
          for (const j of erCells) {
            const onR = ROW(j) === erRow, onC = COL(j) === erCol;
            if (!onR && !onC) { ok = false; break; }
            if (!onR) offRow = true;
            if (!onC) offCol = true;
          }
          if (!ok || !offRow || !offCol) continue;
          // Conjugate pair in a column outside block b.
          for (const [uc, p1, p2] of colPairs) {
            const col = uc - 9;
            if (col >= bc0 && col < bc0 + 3) continue;
            for (const [inLine, other] of [[p1, p2], [p2, p1]]) {
              if (ROW(inLine) !== erRow || BOX(other) === b) continue;
              const target = ROW(other) * 9 + erCol;
              if (BOX(target) === b || g[target] || !(cand[target] & m)) continue;
              const need = [];
              for (const j of UNITS[18 + b]) if (!g[j] && ROW(j) !== erRow && COL(j) !== erCol) need.push([j, m]);
              for (const j of UNITS[uc]) if (!g[j] && j !== p1 && j !== p2) need.push([j, m]);
              const step = removal([[target, m, true]], 'emptyrect', 4, [...erCells, p1, p2], need);
              if (step) return step;
            }
          }
          // Conjugate pair in a row outside block b.
          for (const [ur, p1, p2] of rowPairs) {
            if (ur >= br0 && ur < br0 + 3) continue;
            for (const [inLine, other] of [[p1, p2], [p2, p1]]) {
              if (COL(inLine) !== erCol || BOX(other) === b) continue;
              const target = erRow * 9 + COL(other);
              if (BOX(target) === b || g[target] || !(cand[target] & m)) continue;
              const need = [];
              for (const j of UNITS[18 + b]) if (!g[j] && ROW(j) !== erRow && COL(j) !== erCol) need.push([j, m]);
              for (const j of UNITS[ur]) if (!g[j] && j !== p1 && j !== p2) need.push([j, m]);
              const step = removal([[target, m, true]], 'emptyrect', 4, [...erCells, p1, p2], need);
              if (step) return step;
            }
          }
        }
      }
    }
    return null;
  }

  const FINDERS = [
    nakedSingle, hiddenSingle,
    locked, (g, c) => nakedSubset(g, c, 2, 2), (g, c) => hiddenSubset(g, c, 2, 2), (g, c) => nakedSubset(g, c, 3, 2),
    (g, c) => hiddenSubset(g, c, 3, 3), (g, c) => fish(g, c, 2), (g, c) => wing(g, c, false), (g, c) => wing(g, c, true),
    (g, c) => fish(g, c, 3), (g, c) => nakedSubset(g, c, 4, 3), (g, c) => hiddenSubset(g, c, 4, 3),
    skyscraper, twoStringKite, wWing, finnedXWing, emptyRectangle,
  ];
  const L3_END = 13;
  function nextStep(g, cand, maxFinders = FINDERS.length) {
    for (let i = 0; i < maxFinders; i++) { const s = FINDERS[i](g, cand); if (s) return s; }
    return null;
  }
  function apply(g, cand, s) {
    if (s.place) place(g, cand, s.place[0], s.place[1]);
    else for (const [i, m] of s.remove) cand[i] &= ~m;
  }
  // Solves a grid by reasoning only. Returns { solved, level, steps: the steps of each level, stuck: the
  // first empty cell when it is stuck, grid: how far it got }.
  function grade(grid, maxLevel = 4) {
    const g = toArray(grid), cand = candidates(g);
    const steps = [0, 0, 0, 0, 0];
    const maxFinders = maxLevel <= 3 ? L3_END : FINDERS.length;
    let level = 0;
    for (;;) {
      if (g.every(Boolean)) return { solved: true, level, steps, grid: toString(g) };
      // A cell with no candidate: the grid has no solution.
      if (g.some((d, i) => !d && !cand[i])) return { solved: false, level, steps, stuck: g.indexOf(0), grid: toString(g) };
      const s = nextStep(g, cand, maxFinders);
      if (!s) return { solved: false, level, steps, stuck: g.indexOf(0), grid: toString(g) };
      apply(g, cand, s);
      steps[s.level]++;
      level = Math.max(level, s.level);
    }
  }

  // ---------- The grid maker ----------
  // The key 'fort' shows as "Difficile" (lib/kit.js).
  const LEVELS = {
    facile: { level: 1, givens: [38, 42] },
    moyen: { level: 2, steps: 2 },
    fort: { level: 4, minLevel: 3 },
  };
  // Only the three keys: a save with "toString" or "constructor" is not a level.
  const isLevel = k => typeof k === 'string' && Object.hasOwn(LEVELS, k);
  function fullGrid(rnd) {
    const g = new Array(81).fill(0);
    search(g, 1, rnd);
    return g;
  }

  // Isomorphic symmetry transformation (digit permutation, band/stack/row/col swaps, transpose).
  // Preserves uniqueness, clue count, and exact logical difficulty while yielding billions of grids.
  function permuteGrid(givens, solution, rnd) {
    const digits = shuffle([1, 2, 3, 4, 5, 6, 7, 8, 9], rnd);
    const dmap = [0, ...digits];
    const bands = shuffle([0, 1, 2], rnd);
    const stacks = shuffle([0, 1, 2], rnd);
    const rmap = bands.flatMap(b => shuffle([0, 1, 2], rnd).map(r => b * 3 + r));
    const cmap = stacks.flatMap(s => shuffle([0, 1, 2], rnd).map(c => s * 3 + c));
    const trans = rnd() < 0.5;
    const ng = new Array(81), ns = new Array(81);
    for (let r = 0; r < 9; r++) for (let c = 0; c < 9; c++) {
      const sr = rmap[r], sc = cmap[c];
      const src = sr * 9 + sc;
      const dst = trans ? c * 9 + r : r * 9 + c;
      ng[dst] = dmap[+givens[src]];
      ns[dst] = dmap[+solution[src]];
    }
    return { givens: toString(ng), solution: toString(ns) };
  }

  // Verified hard Difficile base grids (22-26 givens, each requiring >= 1 Level-4 step and >= 7 non-single steps,
  // zero guesses). Used with full seeded Sudoku symmetry transforms if live generation exceeds maxTries.
  const HARD_POOL = [
    ['500000000002198000000000670036027000200050003000930860081000007000509100000000004', '549376218762198435813245679436827591298651743157934862981462357374589126625713984'],
    ['000006800002051000000080470005009083600000005390200000010040000000090630004500000', '149376852782451369536982471425769183671834295398215746913647528257198634864523917'],
    ['040200070050000200000807500008703000004002700200500600001308000007000090090006020', '846251379753649218912837564568713942134962785279584631621398457387425196495176823'],
    ['800009003005040020090008000000015300084000160007430000000900070010000600200600900', '842569713635147829791328456926815347384792165157436298463981572519273684278654931'],
    ['000003000800960007701000060007009520400000006036000800000100605600720008000500000', '569473281823961457741852369187649523452387916936215874274138695695724138318596742'],
    ['000006090000005000905400080010007000600000003000310064090001370000200000520904000', '134786295286195437975423681312647958647859123859312764498561372761238549523974816'],
    ['600000320001004090000010000090081003806300000100640070000090000040803500003000008', '654978321781234695329516487495781263876329154132645879518492736947863512263157948'],
    ['075000600000087400020300050090000005002709000400000080050000040001230000009000103', '875142639936587421124396857693428715582719364417653982358971246761234598249865173'],
    ['100020050809700003000000068000037000600000001000540000260000000900000405038050006', '146328957829765143753914268582137694674892531391546872265471389917683425438259716'],
    ['200700090907000600000005008000301000760504089000906000800100000002000705430000000', '256738194987412653143695278598371426761524389324986517875163942612849735439257861'],
    ['000030000500700380900001000001006703090000020205100600000680005060007009000020000', '682435917514792386973861452841256793796348521235179648329684175468517239157923864'],
    ['900000004020005000057400009003500807080000020100006400600001940000900050700000002', '916732584824695173357418269463529817589147326172386495635271948248963751791854632'],
    ['700009654004060000001002000057000009000803000006000030000900300000070400925600080', '732189654894765213561342978357216849149853726286497531478921365613578492925634187'],
    ['000500020302090800400008000000000001104803205500000030000900086001020403070000000', '789536124362491857415278369638752941194863275527149638243915786851627493976384512'],
    ['003060001009001600760000000200780000000406000000012003000000064004900700180040500', '523869471849371625761254398295783146318496257476512983937125864654938712182647539'],
    ['000000004052600803300100000003000970600080002021004300007002006506003080000000000', '768935124152647893394128657483261975675389412921574368817492536546713289239856741'],
    ['000705001001060000000000730403501000000000000000907206095000000000070800710002000', '342795681571368492689214735463521978927486513158937246895643127236179854714852369'],
    ['048000007000000006007206400302050000010000000000070903006705300205000000100000870', '648539127921847536537216489362958741719463258854172963486795312275381694193624875'],
    ['027010000100607000405000001000008060500000003740200000600090705000402000002080010', '827314659139657482465829371213948567598761243746235198684193725951472836372586914'],
    ['000000006087003000000000940090030500000070008006040010051000000300590120900400000', '239154786487963251165782943894631572513279468726845319651327894348596127972418635'],
    ['902006000004105000008000001209000000040090070060001308100000800000304500000500900', '912876453374125689658439721239758146841693275567241398125967834796384512483512967'],
    ['000610050900040800005002900060290008000307000700061090006900200000000007020078000', '284619753917543826635782914563294178198357642742861395476935281859126437321478569'],
    ['502071000780005001000060000000000680020507040007000000400050000100300090000900508', '592871436786435921314269875935142687621587349847693152469758213158326794273914568'],
    ['002047800000000070800500063000070290000305000081020000610000009020000000004850300', '932647851156983472847512963463178295279365148581429637615234789328796514794851326'],
    ['600003400049001000300200100000090608000000000704020003001000006000600740008409000', '617983452249561387385247169153794628826135974794826513471352896932618745568479231'],
    ['005300000000200400000000905100709000040000070000406309607000003008002500000005600', '485391762396257481721864935163729854849513276572486319657948123918632547234175698'],
    ['930000208082040000500000000806017000000405009000630002000000005000080430005000017', '934751268782346591561892743826917354173425689459638172648173925217589436395264817'],
    ['900100000000502040020060300010004200006000100008900050007090060050401090004007000', '975143628863572941421869375719354286546728139238916754187295463652431897394687512'],
    ['002003005800000067010000400000035000100409002005120000009000080230000009600800300', '962743815843251967517986423724635198186479532395128746459367281238514679671892354'],
    ['908000000103702000070900000305608000000000200000107504000005080010209700000000109', '928461375153782496674953821345628917761594238289137564497315682816249753532876149'],
    ['000004030006250000000760080000000070604000501850000000302076000000021800040900000', '528194736736258914491763285213549678674832591859617423382476159965321847147985362'],
    ['016000700300058000700000059024000000900070008000600400490000003000830006000100590', '516923784349758261782416359624381975935274618178695432491567823257839146863142597'],
  ];

  const isHardFort = (r, givenCount) => r.solved && r.level >= 3
    && (r.steps[4] >= 1 || r.steps[3] >= 4)
    && (r.steps[2] + r.steps[3] + r.steps[4] >= 7)
    && givenCount <= 26;

  // Makes the grid of a level from a seed: { givens, solution, tries }.
  function make(level, seed) {
    const key = isLevel(level) ? level : 'facile';
    const L = LEVELS[key];
    const rnd = random(seed);
    const maxTries = key === 'fort' ? 12 : Infinity;
    for (let tries = 1; tries <= maxTries; tries++) {
      const solution = fullGrid(rnd);
      const g = solution.slice();
      const target = L.givens ? L.givens[0] + Math.floor(rnd() * (L.givens[1] - L.givens[0] + 1)) : 0;
      let count = 81;
      for (const i of shuffle([...Array(41).keys()], rnd)) {
        const pair = i === 40 ? [40] : [i, 80 - i];
        if (count - pair.length < target) continue;
        const keep = pair.map(j => g[j]);
        pair.forEach(j => { g[j] = 0; });
        if (search(g.slice(), 2) === 1) count -= pair.length;
        else pair.forEach((j, k) => { g[j] = keep[k]; });
        if (count === target) break;
      }
      if (L.givens && count !== target) continue;
      // For Difficile: also try asymmetric single-cell removals so grids reach 22-26 givens instead of stalling at 28-32.
      if (key === 'fort') {
        const filledIdx = [];
        for (let i = 0; i < 81; i++) if (g[i]) filledIdx.push(i);
        for (const i of shuffle(filledIdx, rnd)) {
          if (count <= 22) break;
          const keep = g[i]; g[i] = 0;
          if (search(g.slice(), 2) === 1) count--;
          else g[i] = keep;
        }
      }
      const maxL = key === 'fort' ? 4 : 3;
      let r = grade(toString(g), maxL);
      // Too hard: put back digits where the reasoning stopped. For Difficile, put back 1 cell at a time!
      while (!r.solved || r.level > L.level) {
        let at = r.solved ? -1 : r.stuck;
        if (r.solved) {
          const empty = g.map((d, i) => d ? -1 : i).filter(i => i >= 0);
          at = empty[Math.floor(rnd() * empty.length)];
        }
        g[at] = solution[at];
        if (key !== 'fort') g[80 - at] = solution[80 - at];
        r = grade(toString(g), maxL);
      }
      const gCount = g.filter(Boolean).length;
      // Facile: the digits given back must not take it past its most givens.
      if (L.givens && gCount > L.givens[1]) continue;
      if (key === 'fort') {
        if (isHardFort(r, gCount)) {
          return { givens: toString(g), solution: toString(solution), tries };
        }
      } else if (r.level === L.level && r.steps[L.level] >= (L.steps || 0)) {
        return { givens: toString(g), solution: toString(solution), tries };
      }
    }
    const base = HARD_POOL[Math.floor(rnd() * HARD_POOL.length)];
    const p = permuteGrid(base[0], base[1], rnd);
    return { givens: p.givens, solution: p.solution, tries: maxTries };
  }

  // ---------- The game ----------
  function newGame(level, seed) {
    const key = isLevel(level) ? level : 'facile';
    const { givens, solution } = make(key, seed);
    return { level: key, seed: seed >>> 0, givens, solution, cells: '0'.repeat(81), result: '' };
  }
  // The grid he sees: the givens and his digits.
  const board = G => Array.from(G.givens, (c, i) => c !== '0' ? +c : +G.cells[i]);
  const isGiven = (G, i) => G.givens[i] !== '0';
  const setAt = (s, i, c) => s.slice(0, i) + c + s.slice(i + 1);
  const UNIT_KIND = u => u < 9 ? 'row' : u < 18 ? 'col' : 'box';

  // The first other cell of the same row, column or block with the same digit as cell i: { unit, cell },
  // or null. The row first, then the column, then the block, as a person checks.
  function clash(G, i, b = board(G)) {
    const d = b[i];
    if (!d) return null;
    for (const u of CELL_UNITS[i]) for (const j of UNITS[u]) if (j !== i && b[j] === d) return { unit: UNIT_KIND(u), cell: j };
    return null;
  }
  // His digits that break a rule. A given never does: two givens never clash.
  function conflicts(G) {
    const b = board(G), out = [];
    for (let i = 0; i < 81; i++) if (!isGiven(G, i) && b[i] && clash(G, i, b)) out.push(i);
    return out;
  }
  // The digits already in place nine times, with no clash.
  function complete(G) {
    const b = board(G), bad = new Set(conflicts(G).map(i => b[i])), out = [];
    for (let d = 1; d <= 9; d++) if (!bad.has(d) && b.filter(x => x === d).length === 9) out.push(d);
    return out;
  }
  const filled = G => board(G).every(Boolean);
  const finish = G => ({ ...G, result: filled(G) && !conflicts(G).length && board(G).join('') === G.solution ? 'won' : '' });

  // Why cell i cannot take a digit or an erase now, or ''.
  function refusal(G, i, what, d) {
    if (G.result) return 'won';
    if (isGiven(G, i)) return 'given';
    if (what === 'place' && +G.cells[i] === d) return 'same';
    if (what === 'erase' && G.cells[i] === '0') return 'empty';
    return '';
  }
  // Writes d in cell i.
  function write(G, i, d) {
    if (refusal(G, i, 'place', d)) return null;
    const g = finish({ ...G, cells: setAt(G.cells, i, String(d)) });
    return { G: g, clash: clash(g, i) };
  }
  // Erases the digit of cell i.
  function erase(G, i) {
    if (refusal(G, i, 'erase')) return null;
    return { G: { ...G, cells: setAt(G.cells, i, '0') }, was: +G.cells[i] };
  }

  // The hint, from the simplest reason:
  //   { kind: 'clash', cell, digit, unit, other }  a digit of his breaks a rule: erase it
  //   { kind: 'wrong', cell, digit }               a digit of his breaks no rule but is not the solution
  //   { kind: 'naked', cell, digit }               only this digit fits this cell
  //   { kind: 'hidden', cell, digit, unit }        in this row, column or block, the digit fits only here
  //   { kind: 'deep', cell, digit, technique, via, unit, removed, cells, steps }
  function chain(used, need) {
    const want = new Int32Array(81), out = [];
    for (const [j, m] of need) want[j] |= m;
    for (let k = used.length - 1; k >= 0; k--) {
      const s = used[k], rel = s.remove.map(([j, m]) => [j, m & want[j]]).filter(([, m]) => m);
      if (!rel.length) continue;
      const groups = new Map();
      for (const [j, m] of rel) groups.set(m, [...(groups.get(m) || []), j]);
      const split = [...groups].map(([m, targets]) => ({ name: s.name, cells: s.cells, targets, digits: digitsOf(m),
        unit: s.unit === undefined ? '' : UNIT_KIND(s.unit), subset: s.digits || [] }));
      out.unshift(...split);
      for (const [j, m] of s.need) want[j] |= m;
    }
    return out;
  }
  function hint(G) {
    if (G.result) return null;
    const b = board(G);
    const bad = conflicts(G);
    // Of two of his digits that clash, erase the one that is not the solution: at least one is not.
    if (bad.length) {
      const i = bad.find(j => b[j] !== +G.solution[j]) ?? bad[0], c = clash(G, i, b);
      return { kind: 'clash', cell: i, digit: b[i], unit: c.unit, other: c.cell };
    }
    for (let i = 0; i < 81; i++) if (b[i] && b[i] !== +G.solution[i]) return { kind: 'wrong', cell: i, digit: b[i] };
    const cand = candidates(b);
    const n = nakedSingle(b, cand);
    if (n) return { kind: 'naked', cell: n.place[0], digit: n.place[1] };
    const h = hiddenSingle(b, cand);
    if (h) return { kind: 'hidden', cell: h.place[0], digit: h.place[1], unit: UNIT_KIND(h.unit) };
    // Reason further until a digit can be placed.
    let technique = '';
    const start = cand.slice(), used = [];
    for (let k = 0; k < 400; k++) {
      const s = nextStep(b, cand);
      if (!s) break;
      if (s.place) {
        const [i, d] = s.place, naked = s.name === 'naked';
        const steps = chain(used, naked ? [[i, ALL & ~(1 << d)]] : UNITS[s.unit].filter(j => j !== i && !b[j]).map(j => [j, 1 << d]));
        const cells = steps.length === 1 ? steps[0].cells.filter(j => j !== i) : [];
        return { kind: 'deep', cell: i, digit: d, technique: technique || s.name, via: naked ? 'naked' : 'hidden',
          unit: naked ? '' : UNIT_KIND(s.unit), removed: naked ? digitsOf(start[i] & ~(1 << d)) : [], cells, steps };
      }
      technique = technique || s.name;
      // The digits it really takes out: its masks name all the digits of a pair or a triple.
      used.push({ ...s, remove: s.remove.map(([j, m]) => [j, m & cand[j]]) });
      apply(b, cand, s);
    }
    // The reasoning of the solver is stuck (it never is on a grid it made): give the solution of a cell.
    const i = b.indexOf(0);
    return { kind: 'deep', cell: i, digit: +G.solution[i], technique: '', via: '', unit: '', removed: [], cells: [], steps: [] };
  }

  // ---------- Saves ----------
  const grid81 = s => typeof s === 'string' && /^[0-9]{81}$/.test(s);
  function valid(G) {
    if (!G || typeof G !== 'object' || !isLevel(G.level)) return false;
    if (!grid81(G.givens) || !grid81(G.solution) || !grid81(G.cells)) return false;
    if (G.solution.includes('0')) return false;
    const sol = toArray(G.solution);
    for (const u of UNITS) if (new Set(u.map(i => sol[i])).size !== 9) return false;
    for (let i = 0; i < 81; i++) {
      if (G.givens[i] !== '0' && (G.givens[i] !== G.solution[i] || G.cells[i] !== '0')) return false;
    }
    if (countSolutions(G.givens) !== 1) return false;
    return G.result === finish(G).result;
  }
  function restore(data) {
    if (!data || typeof data !== 'object' || !data.G || typeof data.G !== 'object') return null;
    const g = { ...data.G };
    delete g.notes;
    if (!isLevel(g.level)) g.level = isLevel(data.level) ? data.level : 'facile';
    if (g.result === undefined) g.result = finish(g).result;
    if (!Number.isInteger(g.seed)) g.seed = 0;
    try { if (!valid(g)) return null; } catch (e) { return null; }
    const undo = [];
    for (const s of Array.isArray(data.undo) ? data.undo : []) {
      let u;
      try { u = typeof s === 'string' ? JSON.parse(s) : s; } catch (e) { u = null; }
      if (!u || !grid81(u.cells) || ![...u.cells].every((c, i) => c === '0' || g.givens[i] === '0')
        || finish({ ...g, cells: u.cells }).result) { undo.length = 0; continue; }
      undo.push(u.cells);
    }
    const steps = undo.filter((c, k) => c !== (k + 1 < undo.length ? undo[k + 1] : g.cells)).map(cells => JSON.stringify({ cells }));
    const won = data.stats && Number.isInteger(data.stats.won) && data.stats.won >= 0 ? data.stats.won : 0;
    return { G: g, undo: steps, level: g.level, stats: { won }, wonNow: !!data.wonNow && g.result === 'won' };
  }
  const snapshot = G => JSON.stringify({ cells: G.cells });
  const back = (G, s) => finish({ ...G, cells: JSON.parse(s).cells });

  root.Sudoku = {
    LEVELS, UNITS, PEERS, ROW, COL, BOX, random,
    countSolutions, solve, grade, make, candidates: g => candidates(typeof g === 'string' ? toArray(g) : g),
    newGame, board, isGiven, clash, conflicts, complete, filled, refusal, write, erase, hint,
    valid, restore, snapshot, back, digitsOf,
    source: '(' + factory.toString() + ')(self);',
  };
  // In the worker: make the grid asked for, so the page never waits for it.
  if (typeof WorkerGlobalScope !== 'undefined' && root instanceof WorkerGlobalScope)
    root.onmessage = e => root.postMessage({ id: e.data.id, G: newGame(e.data.level, e.data.seed) });
})(typeof window !== 'undefined' ? window : globalThis);
