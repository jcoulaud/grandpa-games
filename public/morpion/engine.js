// Rules of the morpion and the computer players. Facile is the little morpion: 3 by 3, three in a row
// wins. Moyen and Difficile are the morpion of squared paper: 11 by 11, five in a row or more wins
// (freestyle gomoku). No DOM: the game page loads it with <script>, the computer runs it again in a
// Web Worker made from its own source (Morpion.source), and the tests load it in Node.
//
// A square is a number: row * n + column, from the top left. A board is an array of n * n numbers:
// 0 empty, 1 a cross (X, the player), 2 a ring (O, the computer).
//
// A game G = { level, n, k, first, moves, result }:
//   first    who played the first mark, 1 or 2. The players take turns after it.
//   moves    the squares played, in order. The board, the turn and the result follow from them, so a
//            save is only the level, the first player and the moves (see restore).
//   result   null while the game goes on, else { winner: 1 | 2 | 0 (a draw), line: [squares] | null }
//
//   Morpion.newGame(level, first, n) -> an empty board; n 13 keeps the sheet of the older saves
//   Morpion.play(G, square)         -> the next game, or null if the square is not free
//   Morpion.undo(G)                 -> the game before the player's last cross, or null
//   Morpion.think(G, level)         -> { cell, kind } the move of the computer for the side to move
//   Morpion.hint(G)                 -> { cell, why } a good square for the side to move, and why
//   Morpion.restore(save)           -> the game of a save, or null if the save is broken
(function factory(root) {
  'use strict';
  const X = 1, O = 2;
  // The key 'fort' shows as "Difficile" (see lib/kit.js).
  const LEVELS = { facile: { n: 3, k: 3 }, moyen: { n: 11, k: 5 }, fort: { n: 11, k: 5 } };
  // The big sheet was 13 by 13 before: a save of that size goes on with it.
  const OLD_N = 13;
  const DIRS = [[0, 1], [1, 0], [1, 1], [1, -1]];

  // A random stream from a seed. The computer's seed comes from the position, so the same position
  // always gets the same answer: an undo followed by the same move replays the same game.
  function rng(seed) {
    let a = seed >>> 0;
    return () => {
      a = (a + 0x6D2B79F5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function seedOf(G) {
    let h = 2166136261 ^ G.n;
    for (const c of [G.first, ...G.moves]) { h ^= c + 1; h = Math.imul(h, 16777619); }
    return h >>> 0;
  }

  /* ---------- Rules ---------- */
  function newGame(level, first, n) {
    const key = typeof level === 'string' && Object.hasOwn(LEVELS, level) ? level : 'facile';
    const size = key !== 'facile' && n === OLD_N ? OLD_N : LEVELS[key].n;
    return { level: key, n: size, k: LEVELS[key].k, first: first === O ? O : X, moves: [], result: null };
  }
  const mover = (G, i) => (i % 2 === 0 ? G.first : 3 - G.first);
  const turn = G => mover(G, G.moves.length);
  function board(G) {
    const b = new Uint8Array(G.n * G.n);
    G.moves.forEach((c, i) => { b[c] = mover(G, i); });
    return b;
  }
  // The whole run of marks through c that makes k in a row or more, in board order, or null.
  function lineThrough(b, n, k, c) {
    const p = b[c], r = Math.floor(c / n), q = c % n;
    const at = (rr, qq) => rr >= 0 && rr < n && qq >= 0 && qq < n && b[rr * n + qq] === p;
    for (const [dr, dc] of DIRS) {
      const run = [c];
      for (let s = 1; at(r + dr * s, q + dc * s); s++) run.push((r + dr * s) * n + q + dc * s);
      for (let s = 1; at(r - dr * s, q - dc * s); s++) run.unshift((r - dr * s) * n + q - dc * s);
      if (run.length >= k) return run;
    }
    return null;
  }
  function play(G, c) {
    if (!G || G.result || !Number.isInteger(c) || c < 0 || c >= G.n * G.n) return null;
    const b = board(G);
    if (b[c]) return null;
    const p = turn(G);
    b[c] = p;
    const moves = [...G.moves, c];
    const line = lineThrough(b, G.n, G.k, c);
    const result = line ? { winner: p, line } : moves.length === G.n * G.n ? { winner: 0, line: null } : null;
    return { ...G, moves, result };
  }
  // Why a square cannot take a mark now: 'over' (the game is finished), 'mine' (a cross is there),
  // 'theirs' (a ring is there), or null when it is free.
  function refusal(G, c) {
    if (G.result) return 'over';
    const v = board(G)[c];
    return v === X ? 'mine' : v === O ? 'theirs' : null;
  }
  const replay = (G, moves) => moves.reduce((g, c) => g && play(g, c), { ...G, moves: [], result: null });
  // Back to just before the player's last cross: it takes back his cross and the computer's answer.
  function undo(G) {
    let i = G.moves.length - 1;
    while (i >= 0 && mover(G, i) !== X) i--;
    return i < 0 ? null : replay(G, G.moves.slice(0, i));
  }
  // A save holds the level, the first player, the size of the sheet and the moves. An unknown level
  // reads as Facile, and any move that is not legal makes the save broken.
  function restore(v) {
    if (!v || typeof v !== 'object' || !Array.isArray(v.moves)) return null;
    const G = newGame(v.level, v.first, v.n);
    return replay(G, v.moves);
  }

  /* ---------- The little morpion, 3 by 3 ---------- */
  const LINES3 = [[0, 1, 2], [3, 4, 5], [6, 7, 8], [0, 3, 6], [1, 4, 7], [2, 5, 8], [0, 4, 8], [2, 4, 6]];
  const won3 = (b, p) => LINES3.some(l => l.every(c => b[c] === p));
  // The squares where p completes a line of three now.
  const wins3 = (b, p) => [...new Set(LINES3.filter(l => l.filter(c => b[c] === p).length === 2 && l.some(c => !b[c]))
    .map(l => l.find(c => !b[c])))];
  // Exact value of a position for p to move: above 0 a win, 0 a draw, below 0 a loss. A quicker win
  // is worth more and a later loss less bad, so a lost position still blocks the next line.
  const memo3 = new Map();
  const win3 = b => 10 - b.reduce((s, x) => s + (x ? 1 : 0), 0);
  function value3(b, p) {
    const key = b.join('') + p;
    if (memo3.has(key)) return memo3.get(key);
    let best = -99, free = 0;
    for (let c = 0; c < 9; c++) if (!b[c]) {
      free++;
      b[c] = p;
      const v = won3(b, p) ? win3(b) : -value3(b, 3 - p);
      b[c] = 0;
      if (v > best) best = v;
    }
    if (!free) best = 0;
    memo3.set(key, best);
    return best;
  }
  // The perfect player: among the best squares, the centre, then a corner, then an edge.
  const ORDER3 = [4, 0, 2, 6, 8, 1, 3, 5, 7];
  function perfect3(b, p) {
    let best = -99, cell = -1;
    for (const c of ORDER3) if (!b[c]) {
      b[c] = p;
      const v = won3(b, p) ? win3(b) : b.every(x => x) ? 0 : -value3(b, 3 - p);
      b[c] = 0;
      if (v > best) { best = v; cell = c; }
    }
    return cell;
  }
  // Facile: it often finishes its line and often blocks his, but not always, and it plays at random
  // otherwise. It never plays perfectly, so he can win often.
  function facile3(b, p, rnd) {
    const win = wins3(b, p), block = wins3(b, 3 - p);
    if (win.length && rnd() < 0.8) return win[0];
    if (block.length && rnd() < 0.5) return block[0];
    if (!b[4] && rnd() < 0.3) return 4;
    const free = [];
    for (let c = 0; c < 9; c++) if (!b[c]) free.push(c);
    return free[Math.floor(rnd() * free.length)];
  }

  /* ---------- Patterns of five in a row ----------
     The 8 squares around a square in one direction (4 each side) make a code: each is 0 empty, 1 the
     player's, 2 blocked (the other player's, or off the board). CLS[code] is what a mark in the middle
     makes in that line:
       8 five       five in a row
       7 open four  two squares make five: the other player cannot block both
       6 four       one square makes five
       5 open three one more mark makes an open four
       4 three      one more mark makes a four
       3 open two   one more mark makes an open three
       2 two        one more mark makes a three
       1 one        one more mark makes a two or an open two
       0 nothing    no five fits in this line any more */
  const POW = [1, 3, 9, 27, 81, 243, 729, 2187];
  const CLS = new Int8Array(6561).fill(-1);
  function five(L) {
    for (let s = 0; s <= 4; s++) {
      let all = true;
      for (let j = s; j < s + 5; j++) if (L[j] !== 1) { all = false; break; }
      if (all) return true;
    }
    return false;
  }
  function codeOf(L) { let x = 0, j = 0; for (let i = 0; i < 9; i++) if (i !== 4) x += L[i] * POW[j++]; return x; }
  function classify(L) {
    const code = codeOf(L);
    if (CLS[code] >= 0) return CLS[code];
    let res;
    if (five(L)) res = 8;
    else {
      let wins = 0;
      for (let e = 0; e < 9; e++) if (L[e] === 0) { L[e] = 1; if (five(L)) wins++; L[e] = 0; }
      if (wins >= 2) res = 7;
      else if (wins === 1) res = 6;
      else {
        let best = -1;
        for (let e = 0; e < 9; e++) if (L[e] === 0) { L[e] = 1; best = Math.max(best, classify(L)); L[e] = 0; }
        res = best >= 7 ? 5 : best === 6 ? 4 : best === 5 ? 3 : best === 4 ? 2 : best >= 2 ? 1 : 0;
      }
    }
    CLS[code] = res;
    return res;
  }
  for (let code = 0; code < 6561; code++) {
    const L = [0, 0, 0, 0, 1, 0, 0, 0, 0];
    let x = code;
    for (let i = 0; i < 9; i++) if (i !== 4) { L[i] = x % 3; x = Math.floor(x / 3); }
    classify(L);
  }

  // NB[n][c * 32 + d * 8 + j]: the square at offset -4, -3, -2, -1, 1, 2, 3, 4 from c in direction d,
  // or -1 off the board.
  const OFFS = [-4, -3, -2, -1, 1, 2, 3, 4];
  const NB = {};
  function nbOf(n) {
    if (NB[n]) return NB[n];
    const t = new Int16Array(n * n * 32);
    for (let c = 0; c < n * n; c++) {
      const r = Math.floor(c / n), q = c % n;
      DIRS.forEach(([dr, dc], d) => OFFS.forEach((o, j) => {
        const rr = r + dr * o, qq = q + dc * o;
        t[c * 32 + d * 8 + j] = rr >= 0 && rr < n && qq >= 0 && qq < n ? rr * n + qq : -1;
      }));
    }
    return (NB[n] = t);
  }
  // What a mark of p on c makes in direction d (unrolled for speed). c may be empty or already hold the mark.
  function cls(b, nb, c, p, d) {
    const o = c * 32 + d * 8;
    let s, x = 0;
    s = nb[o];     x += (s < 0 ? 2 : b[s] === 0 ? 0 : b[s] === p ? 1 : 2);
    s = nb[o + 1]; x += (s < 0 ? 2 : b[s] === 0 ? 0 : b[s] === p ? 1 : 2) * 3;
    s = nb[o + 2]; x += (s < 0 ? 2 : b[s] === 0 ? 0 : b[s] === p ? 1 : 2) * 9;
    s = nb[o + 3]; x += (s < 0 ? 2 : b[s] === 0 ? 0 : b[s] === p ? 1 : 2) * 27;
    s = nb[o + 4]; x += (s < 0 ? 2 : b[s] === 0 ? 0 : b[s] === p ? 1 : 2) * 81;
    s = nb[o + 5]; x += (s < 0 ? 2 : b[s] === 0 ? 0 : b[s] === p ? 1 : 2) * 243;
    s = nb[o + 6]; x += (s < 0 ? 2 : b[s] === 0 ? 0 : b[s] === p ? 1 : 2) * 729;
    s = nb[o + 7]; x += (s < 0 ? 2 : b[s] === 0 ? 0 : b[s] === p ? 1 : 2) * 2187;
    return CLS[x];
  }
  function maxCls(b, nb, c, p) {
    let m = 0;
    for (let d = 0; d < 4; d++) { const k = cls(b, nb, c, p, d); if (k > m) m = k; }
    return m;
  }
  // Everything a mark of p on c makes: the best line, the fours, open threes and open twos,
  // a double threat (an open four, two fours, or a four and an open three), and a score.
  const W = [0, 2, 6, 28, 36, 360, 460, 6500, 200000];
  function info(b, nb, c, p) {
    let v = 0, max = 0, n4 = 0, n3 = 0, n2 = 0;
    for (let d = 0; d < 4; d++) {
      const k = cls(b, nb, c, p, d);
      v += W[k];
      if (k > max) max = k;
      if (k === 6 || k === 7) n4++;
      if (k === 5) n3++;
      if (k === 3) n2++;
    }
    const threat = max < 8 && (max === 7 || n4 >= 2 || (n4 >= 1 && n3 >= 1));
    if (threat) v += 35000;
    else if (n3 >= 2) v += 10000;
    else if (n3 >= 1 && n2 >= 1) v += 240;
    else if (n2 >= 2) v += 80;
    return { max, n4, n3, n2, threat, double3: !threat && n3 >= 2, v };
  }
  // The empty squares at most 2 rows or columns from a mark, or the centre on an empty board.
  function candidates(b, n) {
    const seen = new Uint8Array(n * n), out = [];
    let any = false;
    for (let c = 0; c < n * n; c++) if (b[c]) {
      any = true;
      const r = Math.floor(c / n), q = c % n;
      for (let rr = Math.max(0, r - 2); rr <= Math.min(n - 1, r + 2); rr++)
        for (let qq = Math.max(0, q - 2); qq <= Math.min(n - 1, q + 2); qq++) {
          const s = rr * n + qq;
          if (!b[s] && !seen[s]) { seen[s] = 1; out.push(s); }
        }
    }
    if (!any) out.push(Math.floor(n / 2) * n + Math.floor(n / 2));
    return out;
  }
  // The squares on the lines through c where p now makes five.
  function fivePoints(b, nb, c, p) {
    const out = [];
    for (let d = 0; d < 4; d++) for (let j = 0; j < 8; j++) {
      const s = nb[c * 32 + d * 8 + j];
      if (s >= 0 && !b[s] && cls(b, nb, s, p, d) === 8 && !out.includes(s)) out.push(s);
    }
    return out;
  }
  // A small lead for the middle of the board, so equal squares are not chosen at the edge.
  const central = (n, c) => -(Math.abs(Math.floor(c / n) - (n - 1) / 2) + Math.abs(c % n - (n - 1) / 2)) * 0.5;
  // The score of a square for p: what it makes for p, and what it takes from the other player.
  const score = (b, nb, n, c, p, att = 1.1) => info(b, nb, c, p).v * att + info(b, nb, c, 3 - p).v + central(n, c);

  /* ---------- Moyen: the best square by its patterns, with no search ---------- */
  function greedy(b, n, me, rnd, noise) {
    const nb = nbOf(n), op = 3 - me, cs = candidates(b, n);
    for (const c of cs) if (maxCls(b, nb, c, me) === 8) return c;
    for (const c of cs) if (maxCls(b, nb, c, op) === 8) return c;
    let best = cs[0], top = -Infinity;
    for (const c of cs) {
      const v = score(b, nb, n, c, me) * (1 + noise * rnd());
      if (v > top) { top = v; best = c; }
    }
    return best;
  }

  /* ---------- Difficile: Zobrist TT, upgraded VCF/VCT, summed eval, iterative PVS ---------- */
  const IN_WORKER = typeof importScripts === 'function' && typeof root.postMessage === 'function';
  const MAX_CELLS = OLD_N * OLD_N;
  const Z1 = new Uint32Array(MAX_CELLS * 3);
  const Z2 = new Uint32Array(MAX_CELLS * 3);
  {
    const zr = rng(0x51f15e1d);
    for (let i = 0; i < MAX_CELLS * 3; i++) {
      Z1[i] = (zr() * 4294967296) >>> 0;
      Z2[i] = (zr() * 4294967296) >>> 0;
    }
  }
  const Z_TURN1 = 0x9e3779b9, Z_TURN2 = 0x85ebca6b;
  const TT_BITS = 17, TT_SIZE = 1 << TT_BITS, TT_MASK = TT_SIZE - 1;
  const ttKey1 = new Uint32Array(TT_SIZE);
  const ttKey2 = new Uint32Array(TT_SIZE);
  const ttDepth = new Int8Array(TT_SIZE);
  const ttFlag = new Uint8Array(TT_SIZE); // 1 exact, 2 lower, 3 upper
  const ttVal = new Int32Array(TT_SIZE);
  const ttMove = new Int16Array(TT_SIZE);
  const ttGen = new Uint16Array(TT_SIZE);
  let searchGen = 0;

  // Fast incremental proximity table for candidates within Chebyshev distance 2 of any stone.
  function makeNear(b, n) {
    const nn = n * n, near = new Uint8Array(nn);
    for (let c = 0; c < nn; c++) if (b[c]) addNear(near, n, c, 1);
    return near;
  }
  function addNear(near, n, c, delta) {
    const r = Math.floor(c / n), q = c % n;
    const r0 = r > 2 ? r - 2 : 0, r1 = r + 2 < n ? r + 2 : n - 1;
    const q0 = q > 2 ? q - 2 : 0, q1 = q + 2 < n ? q + 2 : n - 1;
    for (let rr = r0; rr <= r1; rr++) {
      const row = rr * n;
      for (let qq = q0; qq <= q1; qq++) near[row + qq] += delta;
    }
  }

  // VCF (victory by continuous fours): a line of fours, each forcing the other player to block the one
  // square that makes five, until a five or an open four.
  function vcfRec(b, near, nb, n, me, depth, budget) {
    if (budget.nodes-- <= 0) return null;
    const op = 3 - me, nn = n * n;
    let oppFiveCount = 0, oppFiveCell = -1;
    const fours = [];
    for (let c = 0; c < nn; c++) {
      if (b[c] || !near[c]) continue;
      const m = maxCls(b, nb, c, me);
      if (m === 8) return [c];
      if (m >= 6) fours.push(c, m);
      if (maxCls(b, nb, c, op) === 8) { oppFiveCount++; oppFiveCell = c; }
    }
    if (oppFiveCount > 1) return null;
    if (depth <= 0 || !fours.length) return null;
    // Order open-4s (m === 7) before closed-4s (m === 6).
    for (let pass = 7; pass >= 6; pass--) {
      for (let i = 0; i < fours.length; i += 2) {
        if (fours[i + 1] !== pass) continue;
        const c = fours[i];
        if (oppFiveCount === 1 && c !== oppFiveCell) continue;
        b[c] = me;
        addNear(near, n, c, 1);
        const pts = fivePoints(b, nb, c, me);
        let res = null;
        if (pts.length >= 2) res = [c];
        else if (pts.length === 1) {
          const p = pts[0];
          b[p] = op;
          addNear(near, n, p, 1);
          const rest = vcfRec(b, near, nb, n, me, depth - 1, budget);
          if (rest) res = [c, p, ...rest];
          b[p] = 0;
          addNear(near, n, p, -1);
        }
        b[c] = 0;
        addNear(near, n, c, -1);
        if (res) return res;
      }
    }
    return null;
  }
  function vcf(b, n, me, depth, budget) {
    return vcfRec(b, makeNear(b, n), nbOf(n), n, me, depth, budget);
  }

  // VCT (victory by continuous threats): includes closed fours (four -> open-three combos) and full
  // outer-square defenses of open threes, plus opponent counter-four replies.
  function vctRec(b, near, nb, n, me, depth, budget) {
    if (budget.nodes-- <= 0) return null;
    const op = 3 - me, nn = n * n;
    let oppFiveCount = 0, oppFiveCell = -1;
    const threats = [];
    for (let c = 0; c < nn; c++) {
      if (b[c] || !near[c]) continue;
      const inf = info(b, nb, c, me);
      if (inf.max === 8) return [c];
      if (maxCls(b, nb, c, op) === 8) { oppFiveCount++; oppFiveCell = c; }
      if (inf.max >= 5 || inf.double3) threats.push([c, inf]);
    }
    if (oppFiveCount > 1) return null;
    if (oppFiveCount === 1) {
      // Opponent played a counter-four: we must block `oppFiveCell`. Even if that block is quiet,
      // our existing double-3 / open-3 threats remain live unless opponent can stop all of them!
      const blk = oppFiveCell;
      const blkInf = info(b, nb, blk, me);
      b[blk] = me;
      addNear(near, n, blk, 1);
      let res = null;
      if (blkInf.max >= 6) {
        const pts = fivePoints(b, nb, blk, me);
        if (pts.length >= 2) res = [blk];
        else if (pts.length === 1 && depth > 0) {
          const p = pts[0];
          b[p] = op;
          addNear(near, n, p, 1);
          const w = vctRec(b, near, nb, n, me, depth - 0.5, budget);
          if (w) res = [blk, p, ...w];
          b[p] = 0;
          addNear(near, n, p, -1);
        }
      } else if (depth > 0) {
        const open4s = [];
        const opReplies = [];
        const seenR = new Uint8Array(nn);
        for (let e = 0; e < nn; e++) {
          if (b[e] || !near[e]) continue;
          if (maxCls(b, nb, e, me) >= 7) {
            open4s.push(e);
            if (!seenR[e]) { seenR[e] = 1; opReplies.push([e, 2]); }
          }
          const om = maxCls(b, nb, e, op);
          if (om === 8) { if (!seenR[e]) { seenR[e] = 1; opReplies.push([e, 4]); } }
          else if (om >= 6) { if (!seenR[e]) { seenR[e] = 1; opReplies.push([e, 3]); } }
        }
        if (open4s.length >= 1) {
          for (let oi = 0; oi < open4s.length; oi++) {
            const o4 = open4s[oi];
            for (let d = 0; d < 4; d++) {
              if (cls(b, nb, o4, me, d) < 7) continue;
              for (let j = 0; j < 8; j++) {
                const e = nb[o4 * 32 + d * 8 + j];
                if (e >= 0 && !b[e] && !seenR[e] && cls(b, nb, e, me, d) >= 6) {
                  seenR[e] = 1;
                  opReplies.push([e, 1]);
                }
              }
            }
          }
          opReplies.sort((x, y) => y[1] - x[1]);
          let allWin = opReplies.length > 0;
          for (let ri = 0; ri < opReplies.length; ri++) {
            const r = opReplies[ri][0];
            b[r] = op;
            addNear(near, n, r, 1);
            const w = vctRec(b, near, nb, n, me, depth - 1, budget);
            b[r] = 0;
            addNear(near, n, r, -1);
            if (!w || budget.nodes <= 0) { allWin = false; break; }
          }
          if (allWin) res = [blk];
        }
      }
      b[blk] = 0;
      addNear(near, n, blk, -1);
      return res;
    }
    // Only a true open-4 (max === 7) or double-4 (n4 >= 2) is an instant win without testing the reply;
    // a 4-3 must still test opponent's forced block in case that block creates a counter-four/open-4!
    for (let i = 0; i < threats.length; i++) {
      const inf = threats[i][1];
      if (inf.max === 7 || inf.n4 >= 2) return [threats[i][0]];
    }
    if (depth <= 0) {
      return vcfRec(b, near, nb, n, me, 8, budget);
    }
    if (!threats.length) return null;
    // Closed fours first (single forced reply), then double-threes, then open threes.
    threats.sort((x, y) => {
      const ax = x[1].max === 6 ? 2 : x[1].double3 ? 1 : 0;
      const ay = y[1].max === 6 ? 2 : y[1].double3 ? 1 : 0;
      return ay !== ax ? ay - ax : y[1].v - x[1].v;
    });
    if (threats.length > 10) threats.length = 10;

    for (let ti = 0; ti < threats.length; ti++) {
      const c = threats[ti][0], inf = threats[ti][1];
      b[c] = me;
      addNear(near, n, c, 1);
      if (inf.max >= 6) {
        const pts = fivePoints(b, nb, c, me);
        let res = null;
        if (pts.length >= 2) res = [c];
        else if (pts.length === 1) {
          const p = pts[0];
          b[p] = op;
          addNear(near, n, p, 1);
          const w = vctRec(b, near, nb, n, me, depth - 0.5, budget);
          if (w) res = [c, p, ...w];
          b[p] = 0;
          addNear(near, n, p, -1);
        }
        b[c] = 0;
        addNear(near, n, c, -1);
        if (res) return res;
      } else {
        const seen = new Uint8Array(nn);
        const replies = [];
        const addReply = (e, prio) => {
          if (!seen[e]) { seen[e] = 1; replies.push([e, prio]); }
        };
        for (let e = 0; e < nn; e++) {
          if (b[e] || !near[e]) continue;
          const om = maxCls(b, nb, e, op);
          if (om === 8) addReply(e, 4);
          else if (om >= 6) addReply(e, 3);
          const mm = maxCls(b, nb, e, me);
          if (mm >= 7) addReply(e, 2);
        }
        for (let d = 0; d < 4; d++) {
          for (let j = 0; j < 8; j++) {
            const e = nb[c * 32 + d * 8 + j];
            if (e >= 0 && !b[e] && cls(b, nb, e, me, d) >= 6) addReply(e, 1);
          }
        }
        replies.sort((x, y) => y[1] - x[1]);
        let all = replies.length > 0;
        for (let ri = 0; ri < replies.length; ri++) {
          const r = replies[ri][0];
          b[r] = op;
          addNear(near, n, r, 1);
          const w = vctRec(b, near, nb, n, me, depth - 1, budget);
          b[r] = 0;
          addNear(near, n, r, -1);
          if (!w || budget.nodes <= 0) { all = false; break; }
        }
        b[c] = 0;
        addNear(near, n, c, -1);
        if (all) return [c];
      }
    }
    return null;
  }
  function vct(b, n, me, depth, budget) {
    return vctRec(b, makeNear(b, n), nbOf(n), n, me, depth, budget);
  }

  const WIN = 1e7;
  // Precomputed lines of length >= 5 with direction index `dir` (0..3) for exact fork intersection detection.
  const LINES = {};
  function linesOf(n) {
    if (LINES[n]) return LINES[n];
    const list = [];
    for (let r = 0; r < n; r++) {
      const a = new Int16Array(n);
      for (let c = 0; c < n; c++) a[c] = r * n + c;
      list.push({ cells: a, dir: 0 });
    }
    for (let c = 0; c < n; c++) {
      const a = new Int16Array(n);
      for (let r = 0; r < n; r++) a[r] = r * n + c;
      list.push({ cells: a, dir: 1 });
    }
    for (let d = -(n - 5); d <= n - 5; d++) {
      const r0 = Math.max(0, d), c0 = Math.max(0, -d), len = n - Math.abs(d);
      const a = new Int16Array(len);
      for (let i = 0; i < len; i++) a[i] = (r0 + i) * n + (c0 + i);
      list.push({ cells: a, dir: 2 });
    }
    for (let s = 4; s <= 2 * n - 6; s++) {
      const r0 = Math.max(0, s - (n - 1)), r1 = Math.min(n - 1, s), len = r1 - r0 + 1;
      const a = new Int16Array(len);
      for (let i = 0; i < len; i++) a[i] = (r0 + i) * n + (s - (r0 + i));
      list.push({ cells: a, dir: 3 });
    }
    return (LINES[n] = list);
  }

  // Scratch direction-bitmask arrays for exact 1-move fork detection (4-4, 4-3, 3-3) inside leaf().
  const POP4 = new Uint8Array([0, 1, 1, 2, 1, 2, 2, 3, 1, 2, 2, 3, 2, 3, 3, 4]);
  const p4Dir = new Uint8Array(MAX_CELLS);
  const p3Dir = new Uint8Array(MAX_CELLS);
  const o4Dir = new Uint8Array(MAX_CELLS);
  const o3Dir = new Uint8Array(MAX_CELLS);

  // Exact summed 5-window line evaluation across all lines, plus per-cell 4-4 / 4-3 / 3-3 fork intersection detection.
  // Crucial Gomoku rule: a true live-3 (_XXX_) requires at least 6 open squares (one outer empty on either side),
  // otherwise O_XXX_O only makes a closed-4, NOT an open-4!
  function leaf(b, n, p) {
    const op = 3 - p, nn = n * n;
    const lines = linesOf(n);
    p4Dir.fill(0, 0, nn);
    p3Dir.fill(0, 0, nn);
    o4Dir.fill(0, 0, nn);
    o3Dir.fill(0, 0, nn);
    let myScore = 0, opScore = 0;
    let my4 = 0, op4 = 0, myO4 = 0, opO4 = 0;
    let myL3 = 0, opL3 = 0, myS3 = 0, opS3 = 0, myL2 = 0, opL2 = 0;

    for (let li = 0; li < lines.length; li++) {
      const L = lines[li].cells, len = L.length, bit = 1 << lines[li].dir;
      let last4P = -9, last4O = -9, lastL3P = -9, lastL3O = -9, lastS3P = -9, lastS3O = -9, lastL2P = -9, lastL2O = -9;
      for (let i = 0; i <= len - 5; i++) {
        const c0 = L[i], c1 = L[i + 1], c2 = L[i + 2], c3 = L[i + 3], c4 = L[i + 4];
        const v0 = b[c0], v1 = b[c1], v2 = b[c2], v3 = b[c3], v4 = b[c4];
        let cp = 0, co = 0;
        if (v0 === p) cp++; else if (v0 === op) co++;
        if (v1 === p) cp++; else if (v1 === op) co++;
        if (v2 === p) cp++; else if (v2 === op) co++;
        if (v3 === p) cp++; else if (v3 === op) co++;
        if (v4 === p) cp++; else if (v4 === op) co++;
        if (cp && co) continue;
        if (cp) {
          if (cp === 5) return WIN - 50;
          if (cp === 4) {
            if (last4P === i - 1) myO4++;
            else my4++;
            last4P = i;
          } else if (cp === 3) {
            if (!v0) p4Dir[c0] |= bit;
            if (!v1) p4Dir[c1] |= bit;
            if (!v2) p4Dir[c2] |= bit;
            if (!v3) p4Dir[c3] |= bit;
            if (!v4) p4Dir[c4] |= bit;
            const leftOpen = i > 0 && b[L[i - 1]] === 0;
            const rightOpen = i + 5 < len && b[L[i + 5]] === 0;
            const liveContig = v0 === 0 && v4 === 0 && (leftOpen || rightOpen);
            const liveBroken = v0 === p && v4 === 0 && leftOpen;
            if ((liveContig || liveBroken) && i - lastL3P >= 2) {
              myL3++;
              lastL3P = i;
              myScore += 1800;
            } else if (i - lastS3P >= 2) {
              myS3++;
              lastS3P = i;
              myScore += 80;
            }
          } else if (cp === 2) {
            const leftOpen = i > 0 && b[L[i - 1]] === 0;
            const rightOpen = i + 5 < len && b[L[i + 5]] === 0;
            if (v0 === 0 && v4 === 0 && (leftOpen || rightOpen)) {
              if (!v1) p3Dir[c1] |= bit;
              if (!v2) p3Dir[c2] |= bit;
              if (!v3) p3Dir[c3] |= bit;
              if (leftOpen) p3Dir[c0] |= bit;
              if (rightOpen) p3Dir[c4] |= bit;
              if (i - lastL2P >= 2) {
                myL2++;
                lastL2P = i;
                myScore += 120;
              }
            } else myScore += 12;
          } else {
            myScore += 2;
          }
        } else if (co) {
          if (co === 5) return -WIN + 50;
          if (co === 4) {
            if (last4O === i - 1) opO4++;
            else op4++;
            last4O = i;
          } else if (co === 3) {
            if (!v0) o4Dir[c0] |= bit;
            if (!v1) o4Dir[c1] |= bit;
            if (!v2) o4Dir[c2] |= bit;
            if (!v3) o4Dir[c3] |= bit;
            if (!v4) o4Dir[c4] |= bit;
            const leftOpen = i > 0 && b[L[i - 1]] === 0;
            const rightOpen = i + 5 < len && b[L[i + 5]] === 0;
            const liveContig = v0 === 0 && v4 === 0 && (leftOpen || rightOpen);
            const liveBroken = v0 === op && v4 === 0 && leftOpen;
            if ((liveContig || liveBroken) && i - lastL3O >= 2) {
              opL3++;
              lastL3O = i;
              opScore += 1800;
            } else if (i - lastS3O >= 2) {
              opS3++;
              lastS3O = i;
              opScore += 80;
            }
          } else if (co === 2) {
            const leftOpen = i > 0 && b[L[i - 1]] === 0;
            const rightOpen = i + 5 < len && b[L[i + 5]] === 0;
            if (v0 === 0 && v4 === 0 && (leftOpen || rightOpen)) {
              if (!v1) o3Dir[c1] |= bit;
              if (!v2) o3Dir[c2] |= bit;
              if (!v3) o3Dir[c3] |= bit;
              if (leftOpen) o3Dir[c0] |= bit;
              if (rightOpen) o3Dir[c4] |= bit;
              if (i - lastL2O >= 2) {
                opL2++;
                lastL2O = i;
                opScore += 120;
              }
            } else opScore += 12;
          } else {
            opScore += 2;
          }
        }
      }
    }

    if (my4 > 0 || myO4 > 0) return WIN - 100;
    if (opO4 > 0 || op4 >= 2) return -WIN + 200;
    if (op4 >= 1 && opL3 >= 1) return -WIN + 250;
    if (op4 === 0) {
      if (myL3 > 0) return WIN - 300;
      if (opL3 >= 2) return -WIN + 500;
    }

    // Count exact intersecting fork squares (4-4, 4-3, double-3) for both sides.
    let myF44 = 0, myF43 = 0, myF33 = 0;
    let opF44 = 0, opF43 = 0, opF33 = 0;
    for (let c = 0; c < nn; c++) {
      const m4 = p4Dir[c], m3 = p3Dir[c];
      if (m4 | m3) {
        const n4 = POP4[m4], n3 = POP4[m3];
        if (n4 >= 2) myF44++;
        else if (n4 >= 1 && (m3 & ~m4)) myF43++;
        else if (n3 >= 2) myF33++;
      }
      const d4 = o4Dir[c], d3 = o3Dir[c];
      if (d4 | d3) {
        const n4 = POP4[d4], n3 = POP4[d3];
        if (n4 >= 2) opF44++;
        else if (n4 >= 1 && (d3 & ~d4)) opF43++;
        else if (n3 >= 2) opF33++;
      }
    }

    if (op4 === 0 && opL3 === 0) {
      if (myF44 > 0) myScore += 4200;
      else if (myF43 > 0) myScore += 3200;
      else if (myF33 > 0) myScore += 1800;
    } else if (op4 === 0) {
      // Opponent has an open-3 we must answer, AND also has a follow-up fork square!
      if (opF44 > 0 || opF43 > 0) opScore += 3600;
      else if (opF33 > 0) opScore += 2000;
    }
    if (opF44 + opF43 >= 2) opScore += 3200;
    else if (opF44 > 0 || opF43 > 0) opScore += 1200;
    if (opF33 >= 2) opScore += 1400;
    else if (opF33 > 0) opScore += 700;

    if (myL2 >= 2) myScore += 150 * (myL2 - 1);
    if (myS3 >= 1 && myL2 >= 1) myScore += 130;
    if (opL2 >= 2) opScore += 150 * (opL2 - 1);
    if (opS3 >= 1 && opL2 >= 1) opScore += 130;
    const tempo = op4 ? -1400 : opL3 ? -1100 : 140;
    return Math.round(myScore * 1.06 - opScore + tempo);
  }

  // Per-ply flat typed-array move buffers for zero-allocation move ordering in PVS.
  const MAX_PLY = 32;
  const mvCells = new Int16Array(MAX_PLY * MAX_CELLS);
  const mvScores = new Float64Array(MAX_PLY * MAX_CELLS);
  const mvTac = new Uint8Array(MAX_PLY * MAX_CELLS);

  // Difficile: immediate tactics, upgraded VCF/VCT (offense + monotonic defense), then iterative-deepening PVS with Zobrist TT.
  function strong(b, n, me, useTimeBudget) {
    const nb = nbOf(n), op = 3 - me, nn = n * n;
    const cs = candidates(b, n);
    if (cs.length === 1) return { cell: cs[0], kind: 'best' };

    // 1. Immediate win or forced block of opponent five.
    const oppFives = [];
    for (let i = 0; i < cs.length; i++) {
      const c = cs[i];
      if (maxCls(b, nb, c, me) === 8) return { cell: c, kind: 'five' };
      if (maxCls(b, nb, c, op) === 8) oppFives.push(c);
    }
    if (oppFives.length === 1) return { cell: oppFives[0], kind: 'block' };

    const near = makeNear(b, n);
    let stoneCount = 0;
    for (let c = 0; c < nn; c++) if (b[c]) stoneCount++;

    const vcfBudget = useTimeBudget ? 14000 : 5500;
    const vctBudget = useTimeBudget ? 15000 : 6500;

    // 2. Own forced win by VCF or VCT.
    if (oppFives.length === 0 && stoneCount >= 5) {
      const ownF = vcfRec(b, near, nb, n, me, 14, { nodes: vcfBudget });
      if (ownF) return { cell: ownF[0], kind: 'vcf' };
      const ownT = vctRec(b, near, nb, n, me, stoneCount >= 12 ? 4.5 : stoneCount >= 8 ? 4 : 3, { nodes: vctBudget });
      if (ownT) return { cell: ownT[0], kind: 'vct' };
    }

    // 3. Monotonic defensive threat detection: in freestyle Gomoku, placing our stone can never CREATE
    // a new VCF/VCT/immediate-fork for opponent; so we only need per-move refutation checks if opponent
    // ALREADY holds a live VCF, VCT, or immediate 1-move double-threat on the current board.
    const oppImmediateThreat = () => {
      let myFiveCount = 0, myFiveCell = -1;
      for (let c = 0; c < nn; c++) {
        if (b[c] || !near[c]) continue;
        if (maxCls(b, nb, c, me) === 8) { myFiveCount++; myFiveCell = c; }
      }
      if (myFiveCount >= 2) return false;
      if (myFiveCount === 1) {
        // Spite-four check: opponent is forced to block at myFiveCell; if that block wins or leaves
        // opponent's open-4 / double-threat still unblocked, our closed-4 merely handed opponent a free stone!
        if (maxCls(b, nb, myFiveCell, op) >= 7) return true;
        b[myFiveCell] = op;
        addNear(near, n, myFiveCell, 1);
        let stillThreat = false;
        for (let c = 0; c < nn; c++) {
          if (b[c] || !near[c]) continue;
          const inf = info(b, nb, c, op);
          if (inf.max === 7 || inf.n4 >= 2 || inf.double3 || (inf.n4 >= 1 && inf.n3 >= 1)) {
            stillThreat = true;
            break;
          }
        }
        b[myFiveCell] = 0;
        addNear(near, n, myFiveCell, -1);
        return stillThreat;
      }
      for (let c = 0; c < nn; c++) {
        if (b[c] || !near[c]) continue;
        const inf = info(b, nb, c, op);
        if (inf.max === 7 || inf.n4 >= 2 || inf.double3 || (inf.n4 >= 1 && inf.n3 >= 1)) return true;
      }
      return false;
    };

    const oppHasVcf = oppFives.length === 0 && stoneCount >= 5 && vcfRec(b, near, nb, n, op, 10, { nodes: 2200 });
    const oppHasImm = oppFives.length === 0 && !oppHasVcf && oppImmediateThreat();
    const oppHasVct = oppFives.length === 0 && !oppHasVcf && !oppHasImm && stoneCount >= 6 && vctRec(b, near, nb, n, op, 3, { nodes: 2600 });

    // Precompute initial Zobrist hash.
    let h1 = 0, h2 = 0;
    for (let c = 0; c < nn; c++) {
      if (b[c]) {
        h1 = (h1 ^ Z1[c * 3 + b[c]]) >>> 0;
        h2 = (h2 ^ Z2[c * 3 + b[c]]) >>> 0;
      }
    }

    // Build root candidate list; expand with threat-line squares when opponent has an active threat.
    const rootPool = oppFives.length > 0 ? oppFives : cs;
    const rootScored = rootPool.map(c => [c, score(b, nb, n, c, me)]).sort((x, y) => y[1] - x[1]);
    const hasOppThreat = !!(oppHasVcf || oppHasImm || oppHasVct);
    const rootLimit = hasOppThreat ? Math.min(rootScored.length, 22) : Math.min(rootScored.length, 15);
    const rootMoves = rootScored.slice(0, rootLimit).map(x => x[0]);
    const addThreatBlocks = seq => {
      if (!seq || !seq.length) return;
      const t0 = seq[0];
      if (!b[t0] && !rootMoves.includes(t0)) rootMoves.push(t0);
      for (let d = 0; d < 4; d++) {
        for (let j = 0; j < 8; j++) {
          const e = nb[t0 * 32 + d * 8 + j];
          if (e >= 0 && !b[e] && cls(b, nb, e, op, d) >= 5 && !rootMoves.includes(e)) rootMoves.push(e);
        }
      }
    };
    if (oppHasVcf) addThreatBlocks(oppHasVcf);
    if (oppHasVct) addThreatBlocks(oppHasVct);

    let finalRoot = rootMoves;
    if (hasOppThreat) {
      const safeTag = new Map();
      const defBudget = useTimeBudget ? 2400 : 1600;
      for (let i = 0; i < rootMoves.length; i++) {
        const c = rootMoves[i];
        b[c] = me;
        addNear(near, n, c, 1);
        let bad = 0;
        if (oppHasVcf && vcfRec(b, near, nb, n, op, 10, { nodes: defBudget })) bad = 2;
        else if (oppImmediateThreat()) bad = 1;
        else if (vctRec(b, near, nb, n, op, 3, { nodes: defBudget })) bad = 1;
        b[c] = 0;
        addNear(near, n, c, -1);
        safeTag.set(c, bad);
      }
      const safeMoves = rootMoves.filter(c => safeTag.get(c) === 0);
      const halfSafe = safeMoves.length ? safeMoves : rootMoves.filter(c => safeTag.get(c) <= 1);
      finalRoot = halfSafe.length ? halfSafe : rootMoves;
    }
    if (finalRoot.length === 1) return { cell: finalRoot[0], kind: 'best' };

    searchGen = (searchGen + 1) & 0xffff || 1;
    const killers = new Int16Array(MAX_PLY * 2).fill(-1);
    const tStart = Date.now();
    const maxMs = useTimeBudget ? 650 : Infinity;
    const softMs = useTimeBudget ? 420 : Infinity;
    const nodeLimit = useTimeBudget ? 360000 : 24000;
    const maxDepth = useTimeBudget ? 11 : 7;
    let nodes = 0, aborted = false;

    // Zero-allocation move generator & partial selection sort into per-ply typed arrays.
    // Returns:
    //   -1 if immediate 5 (win at ply),
    //   -2 if unstoppable open-4 (opponent has no 4 to reply with 5; win at ply + 2),
    //   >= 0 number of candidate moves placed into mvCells[base .. base + count - 1].
    // Also sets exact forced-response pruning when opponent has an open-3 (dm === 7): every sound
    // defense (inner or outer square of contiguous or broken open-3) has dm >= 6, and every counter-four has am >= 6.
    function genMoves(p, ply, ttBest, limit) {
      const opP = 3 - p, base = ply * MAX_CELLS;
      const k1 = killers[ply * 2], k2 = killers[ply * 2 + 1];
      let count = 0, blkCount = 0, hasMyOpen4 = false, hasOppOpen3 = false;
      for (let c = 0; c < nn; c++) {
        if (b[c] || !near[c]) continue;
        let av = 0, am = 0, an4 = 0, an3 = 0, an2 = 0;
        let dv = 0, dm = 0, dn4 = 0, dn3 = 0, dn2 = 0;
        for (let d = 0; d < 4; d++) {
          const ka = cls(b, nb, c, p, d);
          av += W[ka];
          if (ka > am) am = ka;
          if (ka === 6 || ka === 7) an4++;
          else if (ka === 5) an3++;
          else if (ka === 3) an2++;
          const kd = cls(b, nb, c, opP, d);
          dv += W[kd];
          if (kd > dm) dm = kd;
          if (kd === 6 || kd === 7) dn4++;
          else if (kd === 5) dn3++;
          else if (kd === 3) dn2++;
        }
        if (am === 8) {
          mvCells[base] = c;
          return -1;
        }
        if (dm === 8) {
          if (blkCount === 0) count = 0;
          mvCells[base + blkCount] = c;
          mvScores[base + blkCount] = av * 1.2 + dv;
          blkCount++;
          continue;
        }
        if (blkCount > 0) continue;
        if (am === 7) hasMyOpen4 = true;
        if (dm === 7) hasOppOpen3 = true;
        if (am === 7 || an4 >= 2 || (an4 >= 1 && an3 >= 1)) av += 35000;
        else if (an3 >= 2) av += 12000;
        else if (an3 >= 1 && an2 >= 1) av += 600;
        else if (an2 >= 2) av += 220;
        if (dm === 7 || dn4 >= 2 || (dn4 >= 1 && dn3 >= 1)) dv += 35000;
        else if (dn3 >= 2) dv += 10000;
        let s = av * 1.2 + dv + central(n, c);
        if (c === ttBest) s += 1e8;
        else if (c === k1) s += 1500;
        else if (c === k2) s += 900;
        mvCells[base + count] = c;
        mvScores[base + count] = s;
        mvTac[base + count] = (am >= 6 || dm >= 6) ? 1 : 0;
        count++;
      }
      if (blkCount > 0) return blkCount;
      if (hasMyOpen4) return -2;
      if (hasOppOpen3) {
        // Compact to exact open-3 defenses and counter-fours only.
        let w = 0;
        for (let i = 0; i < count; i++) {
          if (mvTac[base + i]) {
            mvCells[base + w] = mvCells[base + i];
            mvScores[base + w] = mvScores[base + i];
            w++;
          }
        }
        count = w;
      }
      const lim = count < limit ? count : limit;
      // Partial selection sort for top `lim` moves.
      for (let i = 0; i < lim; i++) {
        let bestI = i, bestS = mvScores[base + i];
        for (let j = i + 1; j < count; j++) {
          const sj = mvScores[base + j];
          if (sj > bestS) { bestS = sj; bestI = j; }
        }
        if (bestI !== i) {
          const tc = mvCells[base + i]; mvCells[base + i] = mvCells[base + bestI]; mvCells[base + bestI] = tc;
          mvScores[base + bestI] = mvScores[base + i]; mvScores[base + i] = bestS;
        }
      }
      return lim;
    }

    function pvs(p, depth, ply, alpha, beta, kh1, kh2) {
      if (aborted) return 0;
      if ((++nodes & 511) === 0) {
        if (nodes >= nodeLimit || (useTimeBudget && Date.now() - tStart >= maxMs)) {
          aborted = true;
          return 0;
        }
      }
      const th1 = p === 2 ? (kh1 ^ Z_TURN1) >>> 0 : kh1;
      const th2 = p === 2 ? (kh2 ^ Z_TURN2) >>> 0 : kh2;
      const idx = th1 & TT_MASK;
      let ttBest = -1;
      if (ttGen[idx] === searchGen && ttKey1[idx] === th1 && ttKey2[idx] === th2) {
        ttBest = ttMove[idx];
        if (ttDepth[idx] >= depth) {
          let tv = ttVal[idx];
          if (tv > WIN - 2000) tv -= ply;
          else if (tv < -WIN + 2000) tv += ply;
          const tf = ttFlag[idx];
          if (tf === 1) return tv;
          if (tf === 2 && tv >= beta) return tv;
          if (tf === 3 && tv <= alpha) return tv;
        }
      }
      if (depth <= 0 || ply >= MAX_PLY - 1) {
        return leaf(b, n, p);
      }
      const limit = depth >= 5 ? 11 : depth >= 3 ? 9 : 7;
      const cnt = genMoves(p, ply, ttBest, limit);
      if (cnt === -1) return WIN - ply;
      if (cnt === -2) return WIN - ply - 2;
      if (cnt === 0) return 0;
      // Extend by 1 ply on forced single-reply blocks (keeps closed-4 sequences accurate past the horizon).
      const ext = cnt === 1 && ply < maxDepth + 6 ? 1 : 0;
      const base = ply * MAX_CELLS;
      const origAlpha = alpha;
      let bestVal = -Infinity, bestMove = mvCells[base];
      for (let i = 0; i < cnt; i++) {
        const c = mvCells[base + i];
        b[c] = p;
        addNear(near, n, c, 1);
        const nh1 = (kh1 ^ Z1[c * 3 + p]) >>> 0;
        const nh2 = (kh2 ^ Z2[c * 3 + p]) >>> 0;
        const nd = depth - 1 + ext;
        let v;
        if (i === 0) {
          v = -pvs(3 - p, nd, ply + 1, -beta, -alpha, nh1, nh2);
        } else {
          // Late Move Reductions on quiet late moves; re-search at full depth on fail-high.
          const red = (i >= 3 && nd >= 2 && ext === 0 && cnt > 3) ? (i >= 6 && nd >= 4 ? 2 : 1) : 0;
          v = -pvs(3 - p, nd - red, ply + 1, -alpha - 1, -alpha, nh1, nh2);
          if (!aborted && red && v > alpha) {
            v = -pvs(3 - p, nd, ply + 1, -alpha - 1, -alpha, nh1, nh2);
          }
          if (!aborted && v > alpha && v < beta) {
            v = -pvs(3 - p, nd, ply + 1, -beta, -alpha, nh1, nh2);
          }
        }
        b[c] = 0;
        addNear(near, n, c, -1);
        if (aborted) return 0;
        if (v > bestVal) { bestVal = v; bestMove = c; }
        if (v > alpha) alpha = v;
        if (alpha >= beta) {
          if (killers[ply * 2] !== c) {
            killers[ply * 2 + 1] = killers[ply * 2];
            killers[ply * 2] = c;
          }
          break;
        }
      }
      ttGen[idx] = searchGen;
      ttKey1[idx] = th1;
      ttKey2[idx] = th2;
      ttDepth[idx] = depth;
      let storeVal = bestVal;
      if (storeVal > WIN - 2000) storeVal += ply;
      else if (storeVal < -WIN + 2000) storeVal -= ply;
      ttVal[idx] = storeVal;
      ttMove[idx] = bestMove;
      ttFlag[idx] = bestVal <= origAlpha ? 3 : bestVal >= beta ? 2 : 1;
      return bestVal;
    }

    // Odd-depth iterative deepening (3, 5, 7, ...) keeps the leaf side-to-move on the opponent,
    // eliminating even-depth tactical optimism and preventing fallback to an even depth on cutoff.
    let best = finalRoot[0];
    let orderRoot = [...finalRoot];
    for (let d = 3; d <= maxDepth; d += 2) {
      let curBest = orderRoot[0], curTop = -Infinity;
      let alpha = -WIN * 2, beta = WIN * 2;
      const scoredD = [];
      for (let i = 0; i < orderRoot.length; i++) {
        const c = orderRoot[i];
        b[c] = me;
        addNear(near, n, c, 1);
        const nh1 = (h1 ^ Z1[c * 3 + me]) >>> 0;
        const nh2 = (h2 ^ Z2[c * 3 + me]) >>> 0;
        let v;
        if (i === 0) {
          v = -pvs(op, d - 1, 1, -beta, -alpha, nh1, nh2);
        } else {
          v = -pvs(op, d - 1, 1, -alpha - 1, -alpha, nh1, nh2);
          if (!aborted && v > alpha) {
            v = -pvs(op, d - 1, 1, -beta, -alpha, nh1, nh2);
          }
        }
        b[c] = 0;
        addNear(near, n, c, -1);
        if (aborted) break;
        scoredD.push([c, v]);
        if (v > curTop) { curTop = v; curBest = c; }
        if (v > alpha) alpha = v;
      }
      if (!aborted) {
        best = curBest;
        scoredD.sort((x, y) => y[1] - x[1]);
        orderRoot = scoredD.map(x => x[0]);
        if (curTop >= WIN - 50) break;
      }
      if (aborted || nodes >= nodeLimit * 0.55 || (useTimeBudget && Date.now() - tStart >= softMs)) break;
    }
    return { cell: best, kind: 'best' };
  }

  // The computer's move for the side to move. level: 'facile', 'moyen', 'fort', or 'parfait' (the
  // perfect player of the little morpion, for the hint and the tests).
  function think(G, level) {
    if (G.result) return null;
    const b = board(G), me = turn(G), rnd = rng(seedOf(G) ^ (level === 'moyen' ? 77 : 13));
    if (G.n === 3) return { cell: level === 'facile' ? facile3(b, me, rnd) : perfect3(b, me), kind: 'best' };
    if (level === 'moyen') return { cell: greedy(b, G.n, me, rnd, 0.15), kind: 'best' };
    return strong(b, G.n, me, IN_WORKER);
  }

  // A mark of p on c in direction d fills a gap: p has a mark on each side of it, so the three marks
  // that c makes into an open four are not in a row.
  const fillsGap = (b, nb, c, p, d) => b[nb[c * 32 + d * 8 + 3]] === p && b[nb[c * 32 + d * 8 + 4]] === p;
  // The squares where p makes five now.
  const fivesOf = (b, n, p) => { const nb = nbOf(n); return candidates(b, n).filter(c => maxCls(b, nb, c, p) === 8); };
  // What the side to move has to fear: 'win' when the other player can make his line at the next
  // move on one square, 'wins' on two squares or more, 'three' when he can make an open four from
  // three marks in a row, 'gap' when only from three marks with an empty square between them, else
  // null. Nothing to fear when the side to move can make his own line now.
  function danger(G) {
    if (G.result) return null;
    const b = board(G), me = turn(G), op = 3 - me;
    if (G.n === 3) {
      const w = wins3(b, op).length;
      return wins3(b, me).length ? null : w > 1 ? 'wins' : w ? 'win' : null;
    }
    const nb = nbOf(G.n), cs = candidates(b, G.n);
    if (cs.some(c => maxCls(b, nb, c, me) === 8)) return null;
    const w = cs.filter(c => maxCls(b, nb, c, op) === 8).length;
    if (w) return w > 1 ? 'wins' : 'win';
    let gap = false;
    for (const c of cs) for (let d = 0; d < 4; d++) if (cls(b, nb, c, op, d) === 7) {
      if (!fillsGap(b, nb, c, op, d)) return 'three';
      gap = true;
    }
    return gap ? 'gap' : null;
  }
  // The other player's mark that the move on c stopped: 'win' if he could have won there, 'three' if
  // he could have made an open four there, else null.
  function blocked(G, c) {
    const b = board(G), me = mover(G, G.moves.lastIndexOf(c)), op = 3 - me;
    b[c] = 0;
    if (G.n === 3) return wins3(b, op).includes(c) ? 'win' : null;
    const m = maxCls(b, nbOf(G.n), c, op);
    return m === 8 ? 'win' : m === 7 ? 'three' : null;
  }

  // The hint: the best square for the side to move, with one sentence that says why.
  function hint(G) {
    if (G.result) return null;
    const b = board(G), me = turn(G), op = 3 - me;
    if (G.n === 3) {
      const cell = perfect3(b, me);
      let why;
      if (wins3(b, me).includes(cell)) why = 'Ici, vous alignez trois croix et vous gagnez.';
      else if (wins3(b, op).length > 1) why = TWO_WINS(3, wins3(b, op).includes(cell));
      else if (wins3(b, op).includes(cell)) why = 'Ici, vous bloquez deux ronds alignés.';
      else {
        b[cell] = me;
        const fork = wins3(b, me).length >= 2;
        b[cell] = 0;
        why = fork ? 'Ici, vous préparez deux alignements à la fois : l’ordinateur ne pourra pas tout bloquer.'
          : cell === 4 ? 'Le centre est la meilleure case : il touche quatre alignements.'
          : [0, 2, 6, 8].includes(cell) ? 'Un coin touche trois alignements : c’est une bonne case.'
          : 'Ici, vous empêchez l’ordinateur de préparer un piège.';
      }
      return { cell, why };
    }
    const { cell, kind } = strong(b, G.n, me, false);
    return { cell, why: reason(b, G.n, cell, me, kind) };
  }
  // The other player can win on two squares or more: one cross cannot stop them all, so the hint says so.
  // It offers to block only when the hinted square is one of them.
  const TWO_WINS = (k, blocks) => `L’ordinateur peut aligner ${k === 3 ? 'trois' : 'cinq'} ronds à plusieurs endroits, et une croix n’en bloque qu’un. ` +
    (blocks ? 'Annulez votre dernier coup, ou bloquez ici.' : 'Annulez votre dernier coup.');
  function reason(b, n, c, me, kind) {
    const nb = nbOf(n), op = 3 - me, mine = info(b, nb, c, me), theirs = info(b, nb, c, op);
    if (mine.max === 8) return 'Ici, vous alignez cinq croix et vous gagnez.';
    if (fivesOf(b, n, op).length > 1) return TWO_WINS(5, theirs.max === 8);
    if (theirs.max === 8) return 'Ici, vous empêchez l’ordinateur d’aligner cinq ronds.';
    if (mine.max === 7) return 'Ici, vous alignez quatre croix libres aux deux bouts : l’ordinateur ne pourra pas tout bloquer.';
    if (mine.threat) return 'Ici, vous faites deux menaces à la fois : l’ordinateur ne pourra pas tout bloquer.';
    if (kind === 'vcf' || kind === 'vct') return 'Ici, vous lancez une attaque gagnante : continuez à aligner vos croix.';
    if (theirs.max === 7) {
      const gap = [0, 1, 2, 3].some(d => cls(b, nb, c, op, d) === 7 && fillsGap(b, nb, c, op, d));
      return gap ? 'Ici, vous bouchez le trou entre trois ronds de l’ordinateur.' : 'Ici, vous bloquez trois ronds alignés.';
    }
    if (theirs.threat || theirs.double3) return 'Ici, vous empêchez l’ordinateur de faire deux menaces à la fois.';
    if (mine.max === 6) return 'Ici, vous alignez quatre croix : l’ordinateur devra bloquer.';
    if (mine.max === 5) return 'Ici, vous alignez trois croix, avec de la place des deux côtés.';
    if (theirs.max === 5) return 'Ici, vous bloquez deux ronds alignés avant qu’ils deviennent dangereux.';
    if (!b.some(x => x)) return 'Commencez au milieu de la feuille : vous aurez de la place dans tous les sens.';
    if (!b.includes(me)) return 'Ici, vous posez votre croix contre son rond : vous le gênez déjà.';
    return 'Ici, vous rapprochez vos croix pour préparer un alignement.';
  }

  const api = { X, O, LEVELS, newGame, play, undo, refusal, restore, board, turn, mover, think, hint, danger, blocked,
    // For the tests.
    perfect3, info, cls, maxCls, nbOf, candidates, vcf, vct, rng };
  api.source = '(' + factory.toString() + ')(self);';
  root.Morpion = api;

  // In a Web Worker: answer each request with the computer's move or the hint.
  if (typeof importScripts === 'function' && typeof root.postMessage === 'function') {
    root.onmessage = e => {
      const { id, G, level } = e.data;
      root.postMessage({ id, answer: level === 'hint' ? hint(G) : think(G, level) });
    };
  }
})(typeof self !== 'undefined' ? self : globalThis);
