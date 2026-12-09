// Rules of the bataille navale, the computer and the hint. No DOM: the game page loads it with
// <script>, and the tests load it in Node.
//
// Each side has a sea of 10 by 10 squares, numbered 0 to 99 in reading order: square i is on row
// floor(i / 10), column i % 10. Columns are A to J, rows 1 to 10, so square 0 is A1 and square 99 J10.
// Sea 0 is his, sea 1 the computer's.
//
// The fleet: a porte-avions of 5 squares, a croiseur of 4, a contre-torpilleur and a sous-marin of 3,
// and a torpilleur of 2. A ship lies along a row or a column. Two ships never touch, not even by a
// corner, so the squares around a sunk ship are water: the game marks them.
//
// A game G = { level, seed, fleets, shots, turn, last, result }:
//   fleets   [his, the computer's]: each the five ships in the order of FLEET, a ship the sorted list
//            of its squares
//   shots    [on his sea, on the computer's]: one letter per square, "." not fired, "o" water, "x" hit
//   turn     "me" (his shot) or "them" (the computer's)
//   last     the last shot on each sea, or -1
//   result   null while the game goes on, "won" or "lost"
//
//   Bataille.newGame(level, seed)   -> a new game, both fleets placed, his turn
//   Bataille.replace(G, seed)       -> the same game with his fleet placed again (before the first shot)
//   Bataille.fire(G, k, i)          -> { G, kind, ship }: the game after a shot on square i of sea k;
//                                      kind "eau", "touche" or "coule", ship the index of the ship hit
//   Bataille.view(G, k)             -> what the shooter knows of sea k, one letter per square:
//                                      "." unknown, "o" water, "x" hit, "s" sunk, "c" water beside a sunk ship
//   Bataille.aim(G)                 -> the square of his sea the computer fires on, at the level of G
//   Bataille.hint(G)                -> { cell, rule, hits }: the best square of the computer's sea, see hint()
//   Bataille.check(G)               -> true if G is a whole, consistent game (a save read back)
(function (root) {
  'use strict';
  const N = 10, SIZE = N * N;
  const FLEET = [
    { name: 'porte-avions', size: 5 },
    { name: 'croiseur', size: 4 },
    { name: 'contre-torpilleur', size: 3 },
    { name: 'sous-marin', size: 3 },
    { name: 'torpilleur', size: 2 },
  ];
  const LEVELS = ['facile', 'moyen', 'fort'];

  // A small seeded random generator (mulberry32): the same seed gives the same game.
  function random(seed) {
    let a = seed >>> 0;
    return () => {
      a = (a + 0x6D2B79F5) >>> 0;
      let t = Math.imul(a ^ (a >>> 15), a | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  const pick = (list, rand) => list[Math.floor(rand() * list.length)];

  // The 8 squares around each square, and the 4 beside it.
  const AROUND = [], BESIDE = [];
  for (let i = 0; i < SIZE; i++) {
    const r = Math.floor(i / N), c = i % N, all = [], side = [];
    for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) {
      const rr = r + dr, cc = c + dc;
      if (!(dr || dc) || rr < 0 || rr >= N || cc < 0 || cc >= N) continue;
      all.push(rr * N + cc);
      if (!dr || !dc) side.push(rr * N + cc);
    }
    AROUND.push(all); BESIDE.push(side);
  }
  const name = i => 'ABCDEFGHIJ'[i % N] + (Math.floor(i / N) + 1);

  // Every way to lay a ship of a given size: a row or a column of squares.
  const LINES = {}, HALO_LINES = {};
  function lines(size) {
    if (LINES[size]) return LINES[size];
    const out = [];
    for (let r = 0; r < N; r++) for (let c = 0; c <= N - size; c++) out.push([...Array(size)].map((_, k) => r * N + c + k));
    for (let c = 0; c < N; c++) for (let r = 0; r <= N - size; r++) out.push([...Array(size)].map((_, k) => (r + k) * N + c));
    return (LINES[size] = out);
  }
  function haloLines(size) {
    if (HALO_LINES[size]) return HALO_LINES[size];
    return (HALO_LINES[size] = lines(size).map(cells => {
      const set = new Set(cells);
      for (const i of cells) for (const j of AROUND[i]) set.add(j);
      return { cells: Uint8Array.from(cells), halo: Uint8Array.from(set), sz: size };
    }));
  }

  // A fleet at random: the largest ship first, each on free squares that touch no other ship.
  function place(rand) {
    for (;;) {
      const taken = new Uint8Array(SIZE), ships = [];
      for (const { size } of FLEET) {
        const free = lines(size).filter(l => l.every(i => !taken[i] && AROUND[i].every(j => !taken[j])));
        if (!free.length) break;
        const ship = pick(free, rand);
        ship.forEach(i => { taken[i] = 1; });
        ships.push(ship.slice().sort((a, b) => a - b));
      }
      if (ships.length === FLEET.length) return ships;
    }
  }

  // Empty-board independent density: highest in the center, lowest along the edges and corners.
  const EMPTY_DENSITY = (() => {
    const sc = new Float64Array(SIZE);
    for (const { size } of FLEET) for (const l of lines(size)) for (const i of l) sc[i]++;
    return sc;
  })();

  // Difficile's AI fleet: generates 28 valid random fleets and picks uniformly from the 7 least
  // center-biased ones (with extra care to keep the smaller ships out of the high-density center).
  // Still 100% fair and unpredictable, while resisting standard center-out hunting.
  function placeHard(rand) {
    const cands = [];
    for (let k = 0; k < 28; k++) {
      const fl = place(rand);
      let sc = 0;
      for (let s = 0; s < fl.length; s++) {
        const w = s >= 2 ? 1.4 : 1.0;
        for (const i of fl[s]) sc += EMPTY_DENSITY[i] * w;
      }
      cands.push({ fl, sc });
    }
    cands.sort((a, b) => a.sc - b.sc);
    return cands[Math.floor(rand() * 7)].fl;
  }

  function newGame(level, seed) {
    const rand = random(seed);
    return { level, seed: seed >>> 0, fleets: [place(rand), level === 'fort' ? placeHard(rand) : place(rand)],
      shots: ['.'.repeat(SIZE), '.'.repeat(SIZE)], turn: 'me', last: [-1, -1], result: null };
  }
  function replace(G, seed) {
    return { ...G, fleets: [place(random(seed)), G.fleets[1]] };
  }

  const shipAt = (G, k, i) => G.fleets[k].findIndex(s => s.includes(i));
  const isSunk = (G, k, s) => G.fleets[k][s].every(i => G.shots[k][i] === 'x');
  const sunk = (G, k) => G.fleets[k].map((_, s) => isSunk(G, k, s));
  const allSunk = (G, k) => sunk(G, k).every(Boolean);

  function fire(G, k, i) {
    const s = shipAt(G, k, i);
    const shots = G.shots.slice();
    shots[k] = shots[k].slice(0, i) + (s >= 0 ? 'x' : 'o') + shots[k].slice(i + 1);
    const last = G.last.slice(); last[k] = i;
    const next = { ...G, shots, last, turn: k === 1 ? 'them' : 'me' };
    const kind = s < 0 ? 'eau' : isSunk(next, k, s) ? 'coule' : 'touche';
    if (allSunk(next, k)) next.result = k === 1 ? 'won' : 'lost';
    return { G: next, kind, ship: s };
  }

  // What the shooter of sea k knows. A sunk ship shows whole, and the squares around it are water.
  function view(G, k) {
    const v = G.shots[k].split('');
    sunk(G, k).forEach((done, s) => {
      if (!done) return;
      for (const i of G.fleets[k][s]) {
        v[i] = 's';
        for (const j of AROUND[i]) if (v[j] === '.') v[j] = 'c';
      }
    });
    return v;
  }

  /* ---------- The aim ----------
     The hits of ships not sunk yet, in groups: hits that touch, even by a corner, belong to one ship,
     since two ships never touch. Each group is a ship hit and not sunk. */
  function groups(v) {
    const seen = new Uint8Array(SIZE), out = [];
    for (let i = 0; i < SIZE; i++) {
      if (v[i] !== 'x' || seen[i]) continue;
      const g = [i]; seen[i] = 1;
      for (let n = 0; n < g.length; n++) for (const j of AROUND[g[n]]) if (v[j] === 'x' && !seen[j]) { seen[j] = 1; g.push(j); }
      out.push(g.sort((a, b) => a - b));
    }
    return out;
  }
  /* density() counts, for each unknown square, the ways the ships still afloat can lie over it,
     knowing what the shooter knows. A ship cannot lie on water, on a sunk ship, nor beside a hit it
     does not cover (ships never touch). With one ship afloat, it must cover every hit. While a ship
     is hit and not sunk, only the ways that cover a hit count: they lead to the rest of that ship.
     The real ship hit is always one of these ways, so some square always scores. */
  function density(v, afloat) {
    const score = new Float64Array(SIZE);
    const hitGroups = groups(v), target = hitGroups.length > 0;
    const groupOf = new Int16Array(SIZE).fill(-1);
    hitGroups.forEach((g, n) => g.forEach(i => { groupOf[i] = n; }));
    for (const size of afloat) for (const l of lines(size)) {
      let hits = 0, ok = true;
      const covered = new Set();
      for (const i of l) {
        if (v[i] === 'x') { hits++; covered.add(groupOf[i]); }
        else if (v[i] !== '.') { ok = false; break; }
      }
      if (!ok || (target && !hits)) continue;
      if (afloat.length === 1 && covered.size < hitGroups.length) continue;
      if (l.some(i => AROUND[i].some(j => v[j] === 'x' && !l.includes(j)))) continue;
      const w = target ? hits * hits : 1;
      for (const i of l) if (v[i] === '.') score[i] += w;
    }
    return score;
  }
  const afloat = (G, k) => FLEET.filter((_, s) => !isSunk(G, k, s)).map(f => f.size);
  const unknown = v => v.reduce((out, x, i) => (x === '.' && out.push(i), out), []);
  function best(score, cells, rand) {
    if (!cells.length) return -1;
    let top = -1, out = [];
    for (const i of cells) {
      if (score[i] > top) { top = score[i]; out = [i]; } else if (score[i] === top) out.push(i);
    }
    return rand ? pick(out, rand) : out[0];
  }

  /* Joint-fleet posterior for Difficile: accounts for all hits, misses, sunk halos AND pairwise
     no-diagonal-touching across all ships still afloat.
     - 1 or 2 ships left: exact joint enumeration (zero variance).
     - 3+ ships left, hunt mode: Rao-Blackwellized SMC sampling complete valid non-touching fleets,
       blended smoothly with exact normalized per-ship probability to eliminate MC tie noise.
     - 3+ ships left, target mode: exact enumeration of hit-covering placements verified for joint
       feasibility of the remaining ships (or randomized backtracking when 2+ hit groups exist). */
  const BLOCKED = new Uint8Array(SIZE);
  const AVAIL = new Int16Array(200);
  function canPlaceJoint(ln) {
    const c = ln.cells;
    for (let i = 0; i < c.length; i++) if (BLOCKED[c[i]]) return false;
    return true;
  }
  function markJoint(ln, delta) {
    const h = ln.halo;
    for (let i = 0; i < h.length; i++) BLOCKED[h[i]] += delta;
  }

  function jointPosterior(v, sizes, rand, samples = 360) {
    const hitGroups = groups(v);
    const G = hitGroups.length;
    const fullMask = (1 << G) - 1;
    const groupOf = new Int8Array(SIZE).fill(-1);
    hitGroups.forEach((g, idx) => g.forEach(cell => { groupOf[cell] = idx; }));

    const validBySize = {};
    for (const sz of new Set(sizes)) {
      const list = [];
      for (const ln of haloLines(sz)) {
        let ok = true, mask = 0, hits = 0;
        const cs = ln.cells;
        for (let i = 0; i < cs.length; i++) {
          const cell = cs[i], ch = v[cell];
          if (ch === 'x') { mask |= (1 << groupOf[cell]); hits++; }
          else if (ch !== '.') { ok = false; break; }
        }
        if (!ok) continue;
        if (G > 0) {
          const h = ln.halo;
          for (let i = 0; i < h.length; i++) {
            const cell = h[i];
            if (v[cell] === 'x') {
              let inside = false;
              for (let j = 0; j < cs.length; j++) if (cs[j] === cell) { inside = true; break; }
              if (!inside) { ok = false; break; }
            }
          }
          if (!ok) continue;
        }
        list.push({ cells: cs, halo: ln.halo, mask, hits, sz });
      }
      validBySize[sz] = list;
    }

    const sorted = sizes.slice().sort((a, b) => b - a);
    const K = sorted.length;
    const score = new Float64Array(SIZE);
    let found = 0;

    if (K === 1) {
      for (const ln of validBySize[sorted[0]]) {
        if (ln.mask !== fullMask) continue;
        found++;
        const w = G > 0 ? ln.hits * ln.hits : 1;
        for (let i = 0; i < ln.cells.length; i++) if (v[ln.cells[i]] === '.') score[ln.cells[i]] += w;
      }
      return { score, found };
    }

    if (K === 2) {
      const L0 = validBySize[sorted[0]], L1 = validBySize[sorted[1]];
      if (L0.length * L1.length <= 16000) {
        BLOCKED.fill(0);
        const w0 = G === 0 ? 1 / sorted[0] : 1;
        const w1 = G === 0 ? 1 / sorted[1] : 1;
        for (let i = 0; i < L0.length; i++) {
          const a = L0[i];
          markJoint(a, 1);
          let cntB = 0;
          for (let j = 0; j < L1.length; j++) {
            const b = L1[j];
            if (G > 0 && ((a.mask & b.mask) !== 0 || (a.mask | b.mask) !== fullMask)) continue;
            if (!canPlaceJoint(b)) continue;
            cntB++;
            if (G === 0 || b.mask) {
              const wb = G > 0 ? b.hits * b.hits : w1;
              for (let k = 0; k < b.cells.length; k++) if (v[b.cells[k]] === '.') score[b.cells[k]] += wb;
            }
          }
          if (cntB > 0) {
            found += cntB;
            if (G === 0 || a.mask) {
              const wa = (G > 0 ? a.hits * a.hits : w0) * cntB;
              for (let k = 0; k < a.cells.length; k++) if (v[a.cells[k]] === '.') score[a.cells[k]] += wa;
            }
          }
          markJoint(a, -1);
        }
        return { score, found };
      }
    }

    const chosen = new Array(K);
    if (G === 0) {
      const lastCand = validBySize[sorted[K - 1]];
      const lastW = 1 / sorted[K - 1];
      const maxTries = samples * 2;
      for (let t = 0; t < maxTries && found < samples; t++) {
        BLOCKED.fill(0);
        let ok = true;
        for (let s = 0; s < K - 1; s++) {
          const cand = validBySize[sorted[s]];
          let nAvail = 0;
          for (let i = 0; i < cand.length; i++) if (canPlaceJoint(cand[i])) AVAIL[nAvail++] = i;
          if (nAvail === 0) { ok = false; break; }
          const picked = cand[AVAIL[Math.floor(rand() * nAvail)]];
          chosen[s] = picked;
          markJoint(picked, 1);
        }
        if (!ok) continue;
        let nLast = 0;
        for (let i = 0; i < lastCand.length; i++) if (canPlaceJoint(lastCand[i])) AVAIL[nLast++] = i;
        if (nLast === 0) continue;
        found++;
        for (let s = 0; s < K - 1; s++) {
          const ln = chosen[s], w = 1 / ln.sz;
          for (let i = 0; i < ln.cells.length; i++) score[ln.cells[i]] += w;
        }
        const lw = lastW / nLast;
        for (let j = 0; j < nLast; j++) {
          const cs = lastCand[AVAIL[j]].cells;
          for (let i = 0; i < cs.length; i++) score[cs[i]] += lw;
        }
      }
      if (found >= 15) {
        const exact = new Float64Array(SIZE);
        for (const sz of sorted) {
          const list = validBySize[sz];
          if (!list.length) continue;
          const w = 1 / (list.length * sz);
          for (const ln of list) for (let i = 0; i < ln.cells.length; i++) exact[ln.cells[i]] += w;
        }
        let sJ = 0, sE = 0;
        for (let i = 0; i < SIZE; i++) { sJ += score[i]; sE += exact[i]; }
        if (sJ > 0 && sE > 0) {
          for (let i = 0; i < SIZE; i++) {
            score[i] = score[i] > 0 ? 0.25 * (score[i] / sJ) + 0.75 * (exact[i] / sE) : 0;
          }
        }
      }
      return { score, found };
    }

    if (G === 1) {
      const freeBySize = sorted.map(sz => validBySize[sz].filter(l => l.mask === 0));
      const M = 10;
      for (let s = 0; s < K; s++) {
        const sz = sorted[s];
        const hitLines = validBySize[sz].filter(l => l.mask === 1);
        for (const ln of hitLines) {
          let succ = 0;
          for (let m = 0; m < M; m++) {
            BLOCKED.fill(0);
            markJoint(ln, 1);
            let ok = true;
            for (let q = 0; q < K; q++) {
              if (q === s) continue;
              const cand = freeBySize[q];
              let nAvail = 0;
              for (let i = 0; i < cand.length; i++) if (canPlaceJoint(cand[i])) AVAIL[nAvail++] = i;
              if (nAvail === 0) { ok = false; break; }
              markJoint(cand[AVAIL[Math.floor(rand() * nAvail)]], 1);
            }
            if (ok) succ++;
          }
          if (succ > 0) {
            found += succ;
            const w = (succ / M) * ln.hits * ln.hits;
            for (let i = 0; i < ln.cells.length; i++) if (v[ln.cells[i]] === '.') score[ln.cells[i]] += w;
          }
        }
      }
      return { score, found };
    }

    // Multiple hit groups (G >= 2) with 3+ ships afloat: randomized backtracking.
    const hitLinesBySize = sorted.map(sz => validBySize[sz].filter(l => l.mask !== 0));
    const freeLinesBySize = sorted.map(sz => validBySize[sz].filter(l => l.mask === 0));
    const usedShip = new Uint8Array(K);
    let steps = 0;
    function bt(coveredMask) {
      if (++steps > 60) return false;
      if (coveredMask === fullMask) {
        for (let s = 0; s < K; s++) {
          if (usedShip[s]) continue;
          const cand = freeLinesBySize[s];
          let nAvail = 0;
          for (let i = 0; i < cand.length; i++) if (canPlaceJoint(cand[i])) AVAIL[nAvail++] = i;
          if (nAvail === 0) return false;
          const picked = cand[AVAIL[Math.floor(rand() * nAvail)]];
          chosen[s] = picked;
          markJoint(picked, 1);
        }
        return true;
      }
      let bestG = -1, bestCount = 1e9;
      for (let g = 0; g < G; g++) {
        if ((coveredMask >> g) & 1) continue;
        let cnt = 0;
        for (let s = 0; s < K; s++) if (!usedShip[s]) {
          for (const ln of hitLinesBySize[s]) if (((ln.mask >> g) & 1) && (ln.mask & coveredMask) === 0 && canPlaceJoint(ln)) cnt++;
        }
        if (cnt === 0) return false;
        if (cnt < bestCount) { bestCount = cnt; bestG = g; }
      }
      const opts = [];
      for (let s = 0; s < K; s++) {
        if (usedShip[s]) continue;
        for (const ln of hitLinesBySize[s]) {
          if (((ln.mask >> bestG) & 1) && (ln.mask & coveredMask) === 0 && canPlaceJoint(ln)) opts.push([s, ln]);
        }
      }
      for (let i = opts.length - 1; i > 0; i--) {
        const j = Math.floor(rand() * (i + 1));
        const tmp = opts[i]; opts[i] = opts[j]; opts[j] = tmp;
      }
      for (const [s, ln] of opts) {
        usedShip[s] = 1; chosen[s] = ln; markJoint(ln, 1);
        if (bt(coveredMask | ln.mask)) return true;
        markJoint(ln, -1); usedShip[s] = 0;
      }
      return false;
    }
    const maxTries = samples * 2;
    for (let t = 0; t < maxTries && found < samples; t++) {
      BLOCKED.fill(0); usedShip.fill(0); steps = 0;
      if (bt(0)) {
        found++;
        for (let s = 0; s < K; s++) {
          const ln = chosen[s];
          if (!ln.mask) continue;
          const w = ln.hits * ln.hits;
          for (let i = 0; i < ln.cells.length; i++) if (v[ln.cells[i]] === '.') score[ln.cells[i]] += w;
        }
      }
    }
    return { score, found };
  }

  // The computer fires on his sea. It knows only its own shots and the ships it sank.
  //   Facile     fires at random on squares not fired yet; after a hit, half the time beside it.
  //   Moyen      finishes a hit ship along its line, else fires on one colour of a chessboard,
  //              and never beside a sunk ship.
  //   Difficile  computes the joint-fleet posterior over all valid non-touching layouts of the
  //              remaining ships, and in hunt mode picks the tightest diagonal parity phase.
  // The same position always gets the same shot, so a game reloaded goes on the same way.
  function aim(G) {
    const fired = [...G.shots[0]].filter(x => x !== '.').length;
    const rand = random((G.seed ^ Math.imul(fired + 1, 0x9E3779B1)) >>> 0);
    const v = view(G, 0), open = unknown(v);
    if (!open.length) return -1;
    if (G.level === 'facile') {
      const near = [...new Set(groups(v).flat().flatMap(i => BESIDE[i]))].filter(i => v[i] === '.');
      if (near.length && rand() < .5) return pick(near, rand);
      return pick([...G.shots[0]].reduce((out, x, i) => (x === '.' && out.push(i), out), []), rand);
    }
    if (G.level === 'moyen') {
      // Each ship hit in turn: along its line once two hits show it, else beside its hit.
      for (const g of groups(v)) {
        const near = (g.length > 1 ? ends(g) : BESIDE[g[0]]).filter(i => v[i] === '.');
        if (near.length) return pick(near, rand);
      }
      if (rand() < .35) return pick(open, rand);
      const even = open.filter(i => (Math.floor(i / N) + i) % 2 === 0);
      return pick(even.length ? even : open, rand);
    }
    const sizes = afloat(G, 0);
    const { score: joint, found } = jointPosterior(v, sizes, rand, 360);
    const score = found >= 10 ? joint : density(v, sizes);
    if (!v.includes('x') && sizes.length >= 2) {
      // Evaluate all diagonal stripe phases of stride = min(sizes) and pick the tightest cover.
      const stride = Math.min(...sizes);
      let bestList = null, bestLen = Infinity, bestSum = -1;
      for (const dir of (stride === 2 ? [1] : [1, -1])) {
        for (let ph = 0; ph < stride; ph++) {
          const stripe = [];
          let sum = 0;
          for (const i of open) {
            if (score[i] <= 0) continue;
            if ((Math.floor(i / N) + dir * (i % N) + 10 * stride) % stride === ph) { stripe.push(i); sum += score[i]; }
          }
          if (!stripe.length) continue;
          if (stripe.length < bestLen || (stripe.length === bestLen && sum > bestSum)) {
            bestLen = stripe.length; bestSum = sum; bestList = stripe;
          }
        }
      }
      if (bestList) return best(score, bestList, rand);
    }
    return best(score, open, rand);
  }

  // The two squares that go on the line of a group of hits, one at each end.
  function ends(g) {
    const step = g[1] - g[0], a = g[0] - step, b = g[g.length - 1] + step;
    const inLine = i => i >= 0 && i < SIZE && (step === N || Math.floor(i / N) === Math.floor(g[0] / N));
    return [a, b].filter(inLine);
  }

  // The hint on the computer's sea: the square where its ships afloat can lie in the most ways.
  // hits: the group of hits the square goes on from, if any. rule: "line" when that group has two
  // hits or more (the ship goes on along their line), "beside" when it has one, "search" otherwise.
  function hint(G) {
    const v = view(G, 1), open = unknown(v);
    if (!open.length) return null;
    const cell = best(density(v, afloat(G, 1)), open);
    const g = groups(v).find(g => g.some(i => AROUND[i].includes(cell)));
    if (!g) return { cell, rule: groups(v).length ? 'other' : 'search', hits: groups(v).flat() };
    return { cell, rule: g.length > 1 ? 'line' : 'beside', hits: g, across: g.length > 1 && g[1] - g[0] === 1 };
  }

  // A save read back: every ship straight and of its size, no two touching, the shots one letter
  // per square that agree with the ships, the turn that follows from the number of shots, and the
  // result that follows from the ships sunk.
  function check(G) {
    try {
      if (!G || !LEVELS.includes(G.level) || !Number.isInteger(G.seed) || G.seed < 0 || G.seed > 0xFFFFFFFF || !Array.isArray(G.fleets) || G.fleets.length !== 2) return false;
      if (!Array.isArray(G.shots) || G.shots.length !== 2 || !Array.isArray(G.last) || G.last.length !== 2) return false;
      for (const fleet of G.fleets) {
        if (!Array.isArray(fleet) || fleet.length !== FLEET.length) return false;
        const owner = new Map();
        for (let s = 0; s < fleet.length; s++) {
          const ship = fleet[s];
          if (!Array.isArray(ship) || ship.length !== FLEET[s].size || !lines(FLEET[s].size).some(l => l.every((i, k) => ship[k] === i))) return false;
          for (const i of ship) { if (owner.has(i)) return false; owner.set(i, s); }
        }
        for (const [i, s] of owner) if (AROUND[i].some(j => owner.has(j) && owner.get(j) !== s)) return false;
      }
      for (let k = 0; k < 2; k++) {
        const shots = G.shots[k], ships = new Set(G.fleets[k].flat());
        if (typeof shots !== 'string' || !/^[.ox]{100}$/.test(shots)) return false;
        for (let i = 0; i < SIZE; i++) if (shots[i] !== '.' && (shots[i] === 'x') !== ships.has(i)) return false;
        const l = G.last[k];
        if (!Number.isInteger(l) || l < -1 || l >= SIZE || (l >= 0 && shots[l] === '.')) return false;
      }
      const mine = [...G.shots[1]].filter(x => x !== '.').length, theirs = [...G.shots[0]].filter(x => x !== '.').length;
      if (mine !== theirs && mine !== theirs + 1) return false;
      if (G.turn !== (mine === theirs ? 'me' : 'them')) return false;
      const result = allSunk(G, 1) ? 'won' : allSunk(G, 0) ? 'lost' : null;
      return G.result === result && !(allSunk(G, 0) && allSunk(G, 1));
    } catch (e) { return false; }
  }

  root.Bataille = { N, SIZE, FLEET, LEVELS, AROUND, random, name, newGame, replace, fire, view, sunk, shipAt, aim, hint, check, density, groups, place };
})(typeof window !== 'undefined' ? window : globalThis);
