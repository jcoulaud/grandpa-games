// Rules of the démineur, the board maker and the hint. No DOM: the game page loads it with <script>,
// and the tests load it in Node.
//
// A board is w by h squares, numbered 0 to w * h - 1 in reading order: square i is on row
// floor(i / w), column i % w. A game G = { level, w, h, mines, seed, first, layout, cells, boom, result }:
//   mines    how many mines the board holds
//   seed     the random number of this game: with the first square, it gives the board
//   first    the first square opened, or -1 before the first click
//   layout   the squares of the mines, sorted, or null before the first click
//   cells    one letter per square: "." closed, "o" open, "f" flag
//   boom     the mine that went off, or -1
//   result   null while the game goes on, "won" or "lost"
//
// Every board can be cleared without a guess. The first square and its neighbours hold no mine, and
// the board is kept only if the hint's own reasoning, from that first square, clears it:
//   one number   a number that touches as many flags as its value: its other closed squares are safe;
//                one whose closed squares are as many as its mines left: they are all mines;
//   two numbers  (Moyen and Difficile) when two numbers share closed squares: either one's closed
//                squares are a subset of the other's, or their partial overlap forces mines on one side
//                and safe squares on the other;
//   group (CSP)  (Moyen and Difficile) coupled multi-clue frontier components (and the global mine count)
//                that leave only one valid status for a square;
//   the count    with every mine found, the closed squares are safe; with as many closed squares as
//                mines left, they are all mines.
//
//   Demineur.newGame(level, seed)   -> a game before the first click
//   Demineur.open(G, i)             -> the game after a click on closed square i (the first one makes the board)
//   Demineur.openAround(G, i)       -> the game after a click on open number i that touches as many flags as its value
//   Demineur.flag(G, i)             -> the game with a flag put on, or taken off, closed square i
//   Demineur.number(G, i)           -> the mines around square i
//   Demineur.hint(G)                -> the next step, see hint() below
//   Demineur.sure(G)                -> { safe, mine }: every closed square the numbers prove, see sure() below
(function (root) {
  'use strict';
  // guided: the page marks on the board every square the numbers prove, and refuses a guess.
  const LEVELS = {
    facile: { w: 9, h: 9, mines: 10, pairs: false, guided: true },
    moyen: { w: 14, h: 10, mines: 24, pairs: true },
    fort: { w: 20, h: 10, mines: 43, pairs: true },
  };
  const TRIES = 2000;

  // A small seeded random generator (mulberry32): the same seed gives the same board.
  function random(seed) {
    let a = seed >>> 0;
    return () => {
      a = (a + 0x6D2B79F5) >>> 0;
      let t = Math.imul(a ^ (a >>> 15), a | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  // The neighbours of each square, in reading order, kept for each size of board.
  const cache = {};
  function neighbours(w, h) {
    const key = w + 'x' + h;
    if (cache[key]) return cache[key];
    const all = [];
    for (let i = 0; i < w * h; i++) {
      const r = Math.floor(i / w), c = i % w, out = [];
      for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) {
        const rr = r + dr, cc = c + dc;
        if ((dr || dc) && rr >= 0 && rr < h && cc >= 0 && cc < w) out.push(rr * w + cc);
      }
      all.push(out);
    }
    return (cache[key] = all);
  }

  /* ---------- The reasoning ----------
     K holds what is known of each square: a number (0 to 8) for an open square, MINE for a known
     mine, and UNKNOWN otherwise. step() returns the first thing that follows, in a fixed order
     (one number, two numbers subset, two numbers partial overlap, global count, then coupled group CSP),
     or null:
     { kind: 'safe' | 'mine', cells, rule: 'one' | 'two' | 'count' | 'group', a, b, left, overlap, clues, byCount } */
  const UNKNOWN = -1, MINE = -2;

  // Exact backtracking on a connected frontier component of <= maxVars unknown cells (<= 24 fits in 32-bit masks).
  // Returns null if search cap hit or inconsistent, else per-mine-count masks of cells always safe/mine.
  function solveComponent(vars, constraints, minAllowed, maxAllowed, maxNodes) {
    const nv = vars.length, nc = constraints.length;
    const varToCons = Array.from({ length: nv }, () => []);
    const remMines = new Int8Array(nc);
    const remVars = new Int8Array(nc);
    for (let c = 0; c < nc; c++) {
      remMines[c] = constraints[c].left;
      remVars[c] = constraints[c].vIdx.length;
      for (const vi of constraints[c].vIdx) varToCons[vi].push(c);
    }
    // Order variables by degree descending (most constrained first) for faster pruning.
    const order = Array.from({ length: nv }, (_, i) => i).sort((a, b) => varToCons[b].length - varToCons[a].length);
    const fullMask = (1 << nv) - 1;
    const countValid = new Uint8Array(nv + 1);
    const safeByM = new Int32Array(nv + 1).fill(fullMask);
    const mineByM = new Int32Array(nv + 1).fill(fullMask);
    let nodes = 0, aborted = false, anyValid = false;

    function dfs(idx, curMask, curMines) {
      if (aborted) return;
      if (++nodes > maxNodes) { aborted = true; return; }
      if (curMines > maxAllowed || curMines + (nv - idx) < minAllowed) return;
      if (idx === nv) {
        anyValid = true;
        countValid[curMines] = 1;
        mineByM[curMines] &= curMask;
        safeByM[curMines] &= (~curMask & fullMask);
        return;
      }
      const v = order[idx];
      const cs = varToCons[v];
      // Try val = 0 (safe) then val = 1 (mine).
      for (let val = 0; val <= 1; val++) {
        let ok = true;
        for (let k = 0; k < cs.length; k++) {
          const c = cs[k];
          remVars[c]--;
          remMines[c] -= val;
          if (remMines[c] < 0 || remMines[c] > remVars[c]) ok = false;
        }
        if (ok) dfs(idx + 1, val ? (curMask | (1 << v)) : curMask, curMines + val);
        for (let k = 0; k < cs.length; k++) {
          const c = cs[k];
          remVars[c]++;
          remMines[c] += val;
        }
      }
    }

    dfs(0, 0, 0);
    if (aborted || !anyValid) return null;
    let minM = nv + 1, maxM = -1;
    for (let m = 0; m <= nv; m++) {
      if (countValid[m]) { if (m < minM) minM = m; if (m > maxM) maxM = m; }
    }
    return { nv, vars, countValid, safeByM, mineByM, minM, maxM, fullMask };
  }

  function stepGroup(front, closedAll, remLeft, maxVars, maxNodes) {
    if (!front.length) return null;
    // Map each frontier unknown cell to the list of constraints touching it.
    const cellToFront = new Map();
    for (let fi = 0; fi < front.length; fi++) {
      for (const cell of front[fi].closed) {
        let list = cellToFront.get(cell);
        if (!list) cellToFront.set(cell, list = []);
        list.push(fi);
      }
    }
    const seenFront = new Uint8Array(front.length);
    const comps = [];
    for (let fi = 0; fi < front.length; fi++) {
      if (seenFront[fi]) continue;
      const q = [fi];
      seenFront[fi] = 1;
      const fIdx = [], cellSet = new Set();
      while (q.length) {
        const cur = q.pop();
        fIdx.push(cur);
        for (const cell of front[cur].closed) {
          if (cellSet.has(cell)) continue;
          cellSet.add(cell);
          for (const nf of cellToFront.get(cell)) {
            if (!seenFront[nf]) { seenFront[nf] = 1; q.push(nf); }
          }
        }
      }
      const vars = [...cellSet].sort((a, b) => a - b);
      const clues = fIdx.map(x => front[x].i).sort((a, b) => a - b);
      comps.push({ fIdx, vars, clues });
    }
    // Smallest components first: faster and cleaner explanations.
    comps.sort((a, b) => a.vars.length - b.vars.length);

    let frontierVarCount = 0;
    for (const c of comps) frontierVarCount += c.vars.length;
    const outside = [];
    if (closedAll.length > frontierVarCount) {
      for (const cell of closedAll) if (!cellToFront.has(cell)) outside.push(cell);
    }

    const solved = [];
    let allSolved = true;
    let fallbackMine = null;

    for (const comp of comps) {
      if (comp.vars.length > maxVars) { allSolved = false; continue; }
      const vMap = new Map();
      comp.vars.forEach((cell, idx) => vMap.set(cell, idx));
      // Deduplicate identical constraints inside the component.
      const seenKey = new Set();
      const cons = [];
      for (const fi of comp.fIdx) {
        const f = front[fi];
        const vIdx = f.closed.map(cell => vMap.get(cell));
        const key = vIdx.join(',') + ':' + f.left;
        if (seenKey.has(key)) continue;
        seenKey.add(key);
        cons.push({ vIdx, left: f.left });
      }
      const otherUnknown = closedAll.length - comp.vars.length;
      const minA = Math.max(0, remLeft - otherUnknown);
      const maxA = Math.min(comp.vars.length, remLeft);
      const res = solveComponent(comp.vars, cons, minA, maxA, maxNodes);
      if (!res) { allSolved = false; continue; }
      res.clues = comp.clues;
      solved.push(res);

      // Check immediate single-component deductions (safe before mine).
      let allSafe = res.fullMask, allMine = res.fullMask;
      for (let m = res.minM; m <= res.maxM; m++) {
        if (!res.countValid[m]) continue;
        allSafe &= res.safeByM[m];
        allMine &= res.mineByM[m];
      }
      if (allSafe) {
        const cells = [];
        for (let i = 0; i < res.nv; i++) if (allSafe & (1 << i)) cells.push(res.vars[i]);
        return { kind: 'safe', cells, rule: 'group', clues: comp.clues };
      }
      if (allMine && !fallbackMine) {
        const cells = [];
        for (let i = 0; i < res.nv; i++) if (allMine & (1 << i)) cells.push(res.vars[i]);
        fallbackMine = { kind: 'mine', cells, rule: 'group', clues: comp.clues };
      }
    }
    if (fallbackMine) return fallbackMine;

    // Coupled global mine-count reasoning across all frontier components (when all were small enough).
    if (allSolved && solved.length) {
      let sumMin = 0, sumMax = 0;
      for (const r of solved) { sumMin += r.minM; sumMax += r.maxM; }
      const allClues = solved.flatMap(r => r.clues).sort((a, b) => a - b);
      if (outside.length && remLeft === sumMin) {
        return { kind: 'safe', cells: outside, rule: 'group', clues: allClues, byCount: true };
      }
      if (outside.length && remLeft === sumMax + outside.length) {
        return { kind: 'mine', cells: outside, rule: 'group', clues: allClues, byCount: true };
      }
      // Tighten each component's allowed mine count using the other components + outside cells.
      let coupledMine = null;
      for (const r of solved) {
        const lo = Math.max(r.minM, remLeft - (sumMax - r.maxM) - outside.length);
        const hi = Math.min(r.maxM, remLeft - (sumMin - r.minM));
        if (lo <= r.minM && hi >= r.maxM) continue;
        let allSafe = r.fullMask, allMine = r.fullMask, any = false;
        for (let m = lo; m <= hi; m++) {
          if (!r.countValid[m]) continue;
          any = true;
          allSafe &= r.safeByM[m];
          allMine &= r.mineByM[m];
        }
        if (!any) continue;
        if (allSafe) {
          const cells = [];
          for (let i = 0; i < r.nv; i++) if (allSafe & (1 << i)) cells.push(r.vars[i]);
          return { kind: 'safe', cells, rule: 'group', clues: allClues, byCount: true };
        }
        if (allMine && !coupledMine) {
          const cells = [];
          for (let i = 0; i < r.nv; i++) if (allMine & (1 << i)) cells.push(r.vars[i]);
          coupledMine = { kind: 'mine', cells, rule: 'group', clues: allClues, byCount: true };
        }
      }
      if (coupledMine) return coupledMine;
    }
    return null;
  }

  function step(K, w, h, total, pairs, maxVars = 22, maxNodes = 12000) {
    const nb = neighbours(w, h);
    const front = [];
    for (let i = 0; i < K.length; i++) {
      if (K[i] < 0) continue;  // an open blank with a closed square: a flag taken off after it opened
      const closed = [];
      let found = 0;
      const nbi = nb[i];
      for (let k = 0; k < nbi.length; k++) {
        const j = nbi[k], v = K[j];
        if (v === UNKNOWN) closed.push(j); else if (v === MINE) found++;
      }
      if (closed.length) front.push({ i, closed, left: K[i] - found });
    }
    // 1. Single-number deductions.
    for (let k = 0; k < front.length; k++) if (front[k].left === 0) return { kind: 'safe', cells: front[k].closed, rule: 'one', a: front[k].i };
    for (let k = 0; k < front.length; k++) if (front[k].left === front[k].closed.length) return { kind: 'mine', cells: front[k].closed, rule: 'one', a: front[k].i };

    if (pairs && front.length > 1) {
      // 2a. Strict subset (A ⊂ B): B \ A holds b.left - a.left mines.
      let mine = null;
      let overlapSafe = null;
      for (let ia = 0; ia < front.length; ia++) {
        const a = front[ia], ac = a.closed, alen = ac.length;
        const ar = Math.floor(a.i / w), acol = a.i % w;
        for (let ib = 0; ib < front.length; ib++) {
          if (ia === ib) continue;
          const b = front[ib];
          // Two clues can only share a neighbour if within Chebyshev distance 2.
          if (Math.abs(ar - Math.floor(b.i / w)) > 2 || Math.abs(acol - (b.i % w)) > 2) continue;
          const bc = b.closed, blen = bc.length;
          // Count shared cells (ac and bc are in reading order, small length <= 8).
          let shared = 0;
          for (let p = 0; p < alen; p++) if (bc.includes(ac[p])) shared++;
          if (!shared) continue;
          if (shared === alen && blen > alen) {
            const extra = bc.filter(j => !ac.includes(j)), d = b.left - a.left;
            if (d === 0) return { kind: 'safe', cells: extra, rule: 'two', a: a.i, b: b.i };
            if (d === extra.length && !mine) mine = { kind: 'mine', cells: extra, rule: 'two', a: a.i, b: b.i };
          } else if (shared < alen && shared < blen && !overlapSafe) {
            // 2b. General partial overlap: if a.left - b.left === |A \ B|, then every cell in A \ B
            // is a mine and every cell in B \ A is safe!
            const onlyALen = alen - shared;
            if (a.left - b.left === onlyALen) {
              const onlyB = bc.filter(j => !ac.includes(j));
              overlapSafe = { kind: 'safe', cells: onlyB, rule: 'two', a: a.i, b: b.i, overlap: true };
            }
          }
        }
      }
      if (mine) return mine;
      if (overlapSafe) return overlapSafe;
    }

    // 3. Global remaining mine count.
    const closed = [];
    let found = 0;
    for (let i = 0; i < K.length; i++) { if (K[i] === UNKNOWN) closed.push(i); else if (K[i] === MINE) found++; }
    const left = total - found;
    if (closed.length && left === 0) return { kind: 'safe', cells: closed, rule: 'count', left };
    if (closed.length && left === closed.length) return { kind: 'mine', cells: closed, rule: 'count', left };

    // 4. Small-component exact CSP & coupled global mine-count deductions (Moyen and Difficile).
    if (pairs) {
      const g = stepGroup(front, closed, left, maxVars, maxNodes);
      if (g) return g;
    }
    return null;
  }

  // Opens square i in K, and the squares around each 0 it reaches. Returns how many it opened.
  function reveal(K, i, nums, nb) {
    const todo = [i];
    let n = 0;
    while (todo.length) {
      const j = todo.pop();
      if (K[j] !== UNKNOWN) continue;
      K[j] = nums[j]; n++;
      if (nums[j] === 0) for (const k of nb[j]) if (K[k] === UNKNOWN) todo.push(k);
    }
    return n;
  }
  function numbers(w, h, layout) {
    const nb = neighbours(w, h), mine = new Uint8Array(w * h), nums = new Int8Array(w * h);
    for (const m of layout) mine[m] = 1;
    for (let i = 0; i < w * h; i++) {
      if (mine[i]) { nums[i] = MINE; continue; }
      let n = 0;
      for (const j of nb[i]) n += mine[j];
      nums[i] = n;
    }
    return nums;
  }

  // Grade a layout by counting multi-clue and advanced (partial-overlap / CSP group) deductions.
  // Returns null if the logical solver gets stuck.
  function gradeLayout(level, layout, first) {
    const { w, h, mines, pairs } = LEVELS[level];
    const nb = neighbours(w, h), nums = numbers(w, h, layout);
    const K = new Int8Array(w * h).fill(UNKNOWN);
    let open = reveal(K, first, nums, nb), twoSteps = 0, advancedSteps = 0;
    for (;;) {
      if (open === w * h - mines) return { twoSteps, advancedSteps };
      const s = step(K, w, h, mines, pairs, 14, 2048);
      if (!s) return null;
      if (s.rule === 'two' || s.rule === 'group') {
        twoSteps++;
        if (s.overlap || s.rule === 'group') advancedSteps++;
      }
      for (const j of s.cells) {
        if (s.kind === 'mine') K[j] = MINE;
        else open += reveal(K, j, nums, nb);
      }
    }
  }

  const clears = (level, layout, first) => gradeLayout(level, layout, first) !== null;

  // The mines of a board that the reasoning clears from the first square, the same for the same seed
  // and first square. Enforces real multi-clue difficulty floors for Moyen and Difficile.
  function makeLayout(level, seed, first) {
    const { w, h, mines } = LEVELS[level];
    const nb = neighbours(w, h);
    const rnd = random((seed ^ Math.imul(first + 1, 0x9E3779B1)) >>> 0);
    const safe = new Set([first, ...nb[first]]);
    const spots = [];
    for (let i = 0; i < w * h; i++) if (!safe.has(i)) spots.push(i);
    let layout = null, fallback = null, bestScore = -1;
    const limit = level === 'fort' ? 250 : level === 'moyen' ? 80 : 0;
    for (let t = 0; t < TRIES; t++) {
      // The first squares of a shuffle of the free spots.
      const s = spots.slice();
      for (let k = 0; k < mines; k++) { const j = k + Math.floor(rnd() * (s.length - k)); [s[k], s[j]] = [s[j], s[k]]; }
      layout = s.slice(0, mines).sort((a, b) => a - b);
      const g = gradeLayout(level, layout, first);
      if (g) {
        if (level === 'facile') return layout;
        if (level === 'moyen' && g.twoSteps >= 2) return layout;
        if (level === 'fort' && g.twoSteps >= 6 && g.advancedSteps >= 2) return layout;
        const sc = g.advancedSteps * 20 + g.twoSteps;
        if (sc > bestScore) { bestScore = sc; fallback = layout; }
      }
      if (fallback && t >= limit) return fallback;
    }
    return fallback || layout;
  }

  /* ---------- The game ---------- */
  function newGame(level, seed) {
    const { w, h, mines } = LEVELS[level];
    return { level, w, h, mines, seed: seed >>> 0, first: -1, layout: null, cells: '.'.repeat(w * h), boom: -1, result: null };
  }
  const isMine = (G, i) => !!G.layout && G.layout.includes(i);
  const number = (G, i) => neighbours(G.w, G.h)[i].reduce((n, j) => n + (isMine(G, j) ? 1 : 0), 0);

  // Opens the squares of `list` (closed, without a flag), each 0 opening its neighbours.
  // A mine ends the game: the first one in reading order is the one that goes off.
  function openSquares(G, list) {
    const nb = neighbours(G.w, G.h), nums = numbers(G.w, G.h, G.layout);
    const cells = G.cells.split('');
    const hit = list.filter(i => cells[i] === '.' && nums[i] === MINE).sort((a, b) => a - b)[0];
    if (hit !== undefined) return { ...G, boom: hit, result: 'lost' };
    const todo = list.filter(i => cells[i] === '.');
    while (todo.length) {
      const j = todo.pop();
      if (cells[j] !== '.') continue;
      cells[j] = 'o';
      if (nums[j] === 0) for (const k of nb[j]) if (cells[k] === '.') todo.push(k);
    }
    return finish({ ...G, cells: cells.join('') });
  }
  // Every safe square open: won, and the mines left get their flags.
  function finish(G) {
    let open = 0;
    for (const c of G.cells) if (c === 'o') open++;
    if (open < G.w * G.h - G.mines) return G;
    return { ...G, cells: G.cells.replace(/\./g, 'f'), result: 'won' };
  }
  function open(G, i) {
    if (G.result || G.cells[i] !== '.') return G;
    if (G.first < 0) G = { ...G, first: i, layout: makeLayout(G.level, G.seed, i) };
    return openSquares(G, [i]);
  }
  function openAround(G, i) {
    if (G.result || G.cells[i] !== 'o') return G;
    return openSquares(G, neighbours(G.w, G.h)[i].filter(j => G.cells[j] === '.'));
  }
  function flag(G, i) {
    if (G.result || G.cells[i] === 'o') return G;
    const cells = G.cells.split('');
    cells[i] = cells[i] === 'f' ? '.' : 'f';
    return { ...G, cells: cells.join('') };
  }
  const flags = G => G.cells.split('').filter(c => c === 'f').length;

  /* ---------- The hint ----------
     What to do next, from what he sees: the open numbers and his flags.
     { kind: 'start' }                      before the first click
     { kind: 'wrong', cell }                a flag with no mine under it, the first in reading order
     { kind: 'safe' | 'mine', cell, ... }   a step of the reasoning (see step()): cell is the first square
                                            of its cells that he has not dealt with yet.
     A board made after TRIES failed boards can need a guess: the hint then shows a safe square
     ({ kind: 'safe', rule: 'peek' }). */
  // What he knows: the open numbers, and his flags that are right. A wrong flag counts as closed.
  function known(G, nums) {
    const K = new Int8Array(G.cells.length);
    for (let i = 0; i < G.cells.length; i++) {
      const c = G.cells[i];
      K[i] = c === 'o' ? nums[i] : c === 'f' && nums[i] === MINE ? MINE : UNKNOWN;
    }
    return K;
  }
  function hint(G) {
    if (G.result) return null;
    if (G.first < 0) return { kind: 'start' };
    for (let i = 0; i < G.cells.length; i++) if (G.cells[i] === 'f' && !isMine(G, i)) return { kind: 'wrong', cell: i };
    const { pairs } = LEVELS[G.level];
    const nums = numbers(G.w, G.h, G.layout);
    const s = step(known(G, nums), G.w, G.h, G.mines, pairs);
    if (s) return { ...s, cell: s.cells[0] };
    const cell = G.cells.split('').findIndex((c, i) => c === '.' && nums[i] !== MINE);
    return cell < 0 ? null : { kind: 'safe', cells: [cell], cell, rule: 'peek' };
  }

  /* ---------- What is sure ----------
     The closed squares the reasoning proves from what he knows, step after step: { safe, mine },
     each sorted. A proved safe square tells nothing more until it is opened. Before the first click,
     after the end, or when nothing follows, safe holds the square of the "peek" hint, if any. */
  const SAFE = -3;
  function sure(G) {
    if (G.first < 0 || G.result) return { safe: [], mine: [] };
    const { pairs } = LEVELS[G.level];
    const nums = numbers(G.w, G.h, G.layout);
    const K = known(G, nums);
    const safe = [], mine = [];
    for (let s; (s = step(K, G.w, G.h, G.mines, pairs));) {
      for (const j of s.cells) { K[j] = s.kind === 'mine' ? MINE : SAFE; (s.kind === 'mine' ? mine : safe).push(j); }
    }
    if (!safe.length && !mine.length) {
      const h = hint(G);
      if (h && h.rule === 'peek') safe.push(h.cell);
    }
    return { safe: safe.sort((a, b) => a - b), mine: mine.sort((a, b) => a - b) };
  }

  root.Demineur = { LEVELS, TRIES, random, neighbours, newGame, open, openAround, flag, flags, number, isMine, hint, sure, makeLayout, gradeLayout, clears, step };
})(typeof self !== 'undefined' ? self : globalThis);
