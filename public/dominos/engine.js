// Rules of the dominos, the computer players and the hint. No DOM: the game page loads it with <script>,
// and the tests load it in Node.
//
// The French « domino à la pioche » of the cafés, for three: him (0) and two computer players. Play turns
// to the right, counter-clockwise: from him (0) to the player on his right (1), to the one on his left (2).
// The 28 dominoes of the double-six set: 7 each, 7 face down in the pioche. The highest double starts the
// manche. A domino goes at one end of the line when one of its halves shows the number of that end. A
// player who cannot play draws from the pioche, one domino at a time, until one fits; with the pioche
// empty, he passes. The first to lay all his dominoes says « Domino ! » and marks the points left in the
// two other hands. When nobody can play any more (pioche empty), the line is blocked: the smallest total
// in hand wins and marks the points of the two others; a tie for the smallest marks nothing. The first to
// 100 points wins the game.
//
// A tile is a number 0..27: Dominos.TILES[t] = [a, b] with a <= b.
// A game G = { v, level, rs, hands, stock, line, first, turn, opening, voids, scores, manche, last, end, result }:
//   rs       the state of the random numbers for the next deal
//   hands    three arrays of tiles; stock: the pioche, the next tile to draw last
//   line     the tiles laid, from one end to the other: { t, l, r }, l and r the numbers on each side;
//            first: the index in line of the domino that opened the manche
//   turn     whose turn it is, 0 him, 1 his right, 2 his left
//   opening  the tile that must open the manche while the line is empty, else null
//   voids    for each player, the numbers he showed he has none of (he drew or passed on them)
//   scores   the points of the three players; manche: the number of the manche, from 1
//   last     what was done last: { p, kind: 'play' | 'draw' | 'pass', t, side }, or null
//   end      null while the manche goes on, then { winner (or null), blocked, pips: [3], points }
//   result   null, then 'won' or 'lost' for him when a player reaches the target
//
//   Dominos.newGame(level, seed)        -> a game, the first manche dealt
//   Dominos.legal(G)                    -> the moves of the player whose turn it is: [{ t, side }]
//   Dominos.fits(G, t)                  -> the sides where t goes: [], ['L'], ['R'], ['L', 'R'] or ['C'] (the opening)
//   Dominos.play(G, t, side)            -> the game after the move, or G when it is not allowed
//   Dominos.draw(G), Dominos.pass(G)    -> the game after a draw or a pass, or G when not allowed
//   Dominos.nextManche(G)               -> the next manche, dealt
//   Dominos.autoTurn(G, level)          -> the steps of a whole turn played at a level: [{ did, t, side, G }]
//   Dominos.computerTurn(G)             -> autoTurn at the level of the game
//   Dominos.advice(G)                   -> { kind: 'play', t, side } | { kind: 'draw' } | { kind: 'pass' }
//   Dominos.valid(G)                    -> a saved game holds together
(function (root) {
  'use strict';

  const TILES = [];
  for (let a = 0; a <= 6; a++) for (let b = a; b <= 6; b++) TILES.push([a, b]);
  const PLAYERS = 3, HAND = 7, TARGET = 100;
  const LEVELS = { facile: {}, moyen: {}, fort: {} };
  const pips = t => TILES[t][0] + TILES[t][1];
  const isDouble = t => TILES[t][0] === TILES[t][1];
  const has = (t, n) => TILES[t][0] === n || TILES[t][1] === n;
  const other = (t, n) => TILES[t][0] === n ? TILES[t][1] : TILES[t][0];
  const handPips = h => h.reduce((a, t) => a + pips(t), 0);

  // Small, fast random numbers with a state of 32 bits (mulberry32).
  function next(s) {
    s = (s + 0x6D2B79F5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return [s, ((t ^ (t >>> 14)) >>> 0) / 4294967296];
  }
  function stream(seed) {
    let s = seed >>> 0;
    return () => { const [n, x] = next(s); s = n; return x; };
  }
  function shuffle(list, rand) {
    const a = list.slice();
    for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
    return a;
  }

  const ends = G => G.line.length ? [G.line[0].l, G.line[G.line.length - 1].r] : null;

  // The tile that opens: the highest double dealt, else the heaviest tile.
  function opener(hands) {
    let best = null, who = 0;
    hands.forEach((h, p) => h.forEach(t => {
      const k = (isDouble(t) ? 100 : 0) + pips(t) * 2 + (isDouble(t) ? 0 : TILES[t][1] / 10);
      if (best === null || k > best.k) { best = { k, t }; who = p; }
    }));
    return { t: best.t, p: who };
  }

  function deal(G) {
    const rand = stream(G.rs);
    const all = shuffle(TILES.map((x, i) => i), rand);
    const byHigh = (a, b) => TILES[b][1] - TILES[a][1] || TILES[b][0] - TILES[a][0];
    const hands = [0, 1, 2].map(p => all.slice(p * HAND, p * HAND + HAND).sort(byHigh));
    const stock = all.slice(PLAYERS * HAND);
    const { t, p } = opener(hands);
    const [rs] = next(Math.imul(G.rs ^ 0x9E3779B9, 0x85EBCA6B) >>> 0);
    return { ...G, rs, hands, stock, line: [], first: 0, turn: p, opening: t, voids: [[], [], []], manche: G.manche + 1, last: null, end: null };
  }

  function newGame(level, seed) {
    return deal({ v: 1, level, rs: seed >>> 0, hands: [[], [], []], stock: [], line: [], first: 0, turn: 0, opening: null,
      voids: [[], [], []], scores: [0, 0, 0], manche: 0, last: null, end: null, result: null });
  }

  function fits(G, t) {
    if (!G.line.length) return t === G.opening ? ['C'] : [];
    const [l, r] = ends(G), out = [];
    if (has(t, l)) out.push('L');
    if (has(t, r)) out.push('R');
    return out;
  }
  function legal(G, p = G.turn) {
    if (G.end || G.result) return [];
    const out = [];
    for (const t of G.hands[p]) for (const side of fits(G, t)) out.push({ t, side });
    return out;
  }
  const canPlay = (G, p) => G.hands[p].some(t => fits(G, t).length);

  // The end of a manche: who won, the pips left in each hand, and the points marked.
  function finish(G, winner, blocked) {
    const pipsLeft = G.hands.map(handPips);
    let points = 0;
    if (winner !== null) points = pipsLeft.reduce((a, v, p) => a + (p === winner ? 0 : v), 0);
    const scores = G.scores.map((s, p) => p === winner ? s + points : s);
    const done = scores.some(s => s >= TARGET);
    return { ...G, scores, end: { winner, blocked, pips: pipsLeft, points }, result: done ? (scores[0] >= TARGET ? 'won' : 'lost') : null };
  }
  // After a move: the next player, or the end of the manche when nobody can play any more.
  function after(G) {
    if (!G.hands[G.last.p].length) return finish(G, G.last.p, false);
    if (!G.stock.length && [0, 1, 2].every(p => !canPlay(G, p))) {
      const left = G.hands.map(handPips), low = Math.min(...left);
      const winners = left.map((v, p) => v === low ? p : -1).filter(p => p >= 0);
      return finish(G, winners.length === 1 ? winners[0] : null, true);
    }
    return G;
  }

  function play(G, t, side) {
    if (G.end || G.result || !G.hands[G.turn].includes(t) || !fits(G, t).includes(side)) return G;
    const p = G.turn, [a, b] = TILES[t];
    let line = G.line, first = G.first;
    if (side === 'C') line = [{ t, l: a, r: b }];
    else if (side === 'L') { const l = line[0].l; line = [{ t, l: other(t, l), r: l }, ...line]; first++; }
    else { const r = line[line.length - 1].r; line = [...line, { t, l: r, r: other(t, r) }]; }
    const hands = G.hands.map((h, q) => q === p ? h.filter(x => x !== t) : h);
    return after({ ...G, hands, line, first, opening: null, turn: (p + 1) % PLAYERS, last: { p, kind: 'play', t, side } });
  }
  // A player with no domino that fits takes one from the pioche, and plays again if it fits.
  // He showed he has none of the two ends: the computer players remember it (his other dominoes).
  function draw(G) {
    const p = G.turn;
    if (G.end || G.result || !G.stock.length || !G.line.length || canPlay(G, p)) return G;
    const t = G.stock[G.stock.length - 1];
    const voids = G.voids.map((v, q) => q === p ? [...new Set(ends(G))] : v);
    return { ...G, stock: G.stock.slice(0, -1), hands: G.hands.map((h, q) => q === p ? [...h, t] : h), voids, last: { p, kind: 'draw', t } };
  }
  function pass(G) {
    const p = G.turn;
    if (G.end || G.result || G.stock.length || !G.line.length || canPlay(G, p)) return G;
    const voids = G.voids.map((v, q) => q === p ? [...new Set([...v, ...ends(G)])] : v);
    return after({ ...G, voids, turn: (p + 1) % PLAYERS, last: { p, kind: 'pass' } });
  }
  function nextManche(G) {
    if (!G.end || G.result) return G;
    return deal(G);
  }

  /* ---------- The computer players ----------
     Facile lays any domino that fits. Moyen gets rid of its doubles, keeps a domino for the next end and
     lays heavy dominoes, so it keeps few points in hand.
     Difficile counts the dominoes: it knows the line, its own hand, how many each player holds, the opening
     double and the numbers each one showed it has none of. It samples exact valid deals of the unseen tiles,
     solves empty-pioche endgames with a 3-player MaxN search, runs void/pip/lock-aware tactical rollouts
     otherwise, and targets whoever is closest to 100 points. */
  const seedOf = (G, salt) => (G.rs ^ Math.imul(G.line.length + 1, 0x9E3779B1) ^ Math.imul(G.stock.length + 7, 0x85EBCA77) ^ Math.imul(salt + 13, 0xC2B2AE3D)) >>> 0;
  const openerKey = t => (isDouble(t) ? 100 : 0) + pips(t) * 2 + (isDouble(t) ? 0 : TILES[t][1] / 10);

  // Precomputed binomial coefficients C(n, k) for exact uniform sampling of unseen tiles.
  const COMB = Array.from({ length: 29 }, () => new Float64Array(29));
  for (let n = 0; n <= 28; n++) {
    COMB[n][0] = COMB[n][n] = 1;
    for (let k = 1; k < n; k++) COMB[n][k] = COMB[n - 1][k - 1] + COMB[n - 1][k];
  }
  const TILE_A = Int8Array.from(TILES, x => x[0]);
  const TILE_B = Int8Array.from(TILES, x => x[1]);
  const TILE_PIPS = Int8Array.from(TILES, x => x[0] + x[1]);
  const TILE_DBL = Uint8Array.from(TILES, x => x[0] === x[1] ? 1 : 0);

  // Moyen: its doubles first, then the domino that leaves it a domino for the new end, and the heaviest when
  // that is equal. In the tests, this wins 41 % of the manches against two Facile players, where Facile wins 32 %.
  function greedy(hand, l, r, empty) {
    let best = null, bk = -1;
    for (const t of hand) {
      const sides = empty ? ['C'] : [];
      if (!empty) { if (has(t, l)) sides.push('L'); if (has(t, r)) sides.push('R'); }
      for (const side of sides) {
        const open = side === 'L' ? other(t, l) : side === 'R' ? other(t, r) : TILES[t][1];
        let keep = 0;
        for (const u of hand) if (u !== t && has(u, open)) keep++;
        const k = pips(t) * 4 + (isDouble(t) ? 10 : 0) + keep * 10 + (side === 'R' ? .1 : 0);
        if (k > bk) { bk = k; best = { t, side }; }
      }
    }
    return best;
  }

  // Smooth match-score utility for player `pov` given a manche outcome (winner, pips[3], current scores[3]).
  // Weights opponents by urgency 1 / max(15, TARGET - score) plus a large match-ending bonus/penalty.
  function outcomeUtility(winner, leftPips, scores, pov) {
    let u = -leftPips[pov] * 0.05;
    if (winner === null) return u;
    const pts = leftPips[0] + leftPips[1] + leftPips[2] - leftPips[winner];
    const endsMatch = scores[winner] + pts >= TARGET;
    if (winner === pov) {
      const w = 100 / Math.max(15, TARGET - scores[pov]);
      u += pts * w + (endsMatch ? TARGET * 2.5 : 0);
    } else {
      const w = 65 / Math.max(15, TARGET - scores[winner]);
      u -= pts * w + (endsMatch ? TARGET * 2.5 : 0);
    }
    return u;
  }

  // Reusable scratch buffers for zero-allocation rollouts.
  const MY_PIP = new Int8Array(7);
  const PP_BUF = new Int8Array(7);
  const H_BUF = [new Int8Array(21), new Int8Array(21), new Int8Array(21)];
  const ST_BUF = new Int8Array(14);
  const LEN_BUF = new Int8Array(3);
  const VM_BUF = new Int16Array(3);
  const PIP_BUF = new Int16Array(3);

  // Tactical policy used during Difficile's rollouts: built on greedy's core (heavy pips, doubles, follow-up)
  // plus known-void exploitation, 1-2 tile opponent defense, pip-count dominance, equal-end lock control,
  // and low-pip blocking bias when the pioche is empty.
  // Returns packed `(tileIdx << 1) | side` (0 = L, 1 = R), or -1 if no legal tile.
  function tacticalMove(hand, n, l, r, voidMask, playedPip, handLens, stockLen, turn) {
    MY_PIP[0] = MY_PIP[1] = MY_PIP[2] = MY_PIP[3] = MY_PIP[4] = MY_PIP[5] = MY_PIP[6] = 0;
    let myPips = 0;
    for (let i = 0; i < n; i++) {
      const t = hand[i], a = TILE_A[t], b = TILE_B[t];
      myPips += a + b;
      MY_PIP[a]++;
      if (b !== a) MY_PIP[b]++;
    }
    const nextP = (turn + 1) % PLAYERS, prevP = (turn + 2) % PLAYERS;
    const nextLen = handLens[nextP], prevLen = handLens[prevP];
    const vNext = voidMask[nextP], vPrev = voidMask[prevP];

    let best = -1, bk = -1e9;
    for (let i = 0; i < n; i++) {
      const t = hand[i], a = TILE_A[t], b = TILE_B[t];
      const fitL = a === l || b === l, fitR = a === r || b === r;
      if (!fitL && !fitR) continue;
      if (n === 1) return (i << 1) | (fitL ? 0 : 1);
      const tp = a + b, dbl = a === b;
      const remPips = myPips - tp;
      for (let s = 0; s < 2; s++) {
        if (s === 0 ? !fitL : (!fitR || (l === r && fitL))) continue;
        const nl = s === 0 ? (a === l ? b : a) : l;
        const nr = s === 1 ? (a === r ? b : a) : r;

        const keepNl = MY_PIP[nl] - (a === nl || b === nl ? 1 : 0);
        const keepNr = MY_PIP[nr] - (a === nr || b === nr ? 1 : 0);
        const keepOpen = s === 0 ? keepNl : keepNr;
        const keepOther = s === 0 ? keepNr : keepNl;

        // Core strength: shed heavy pips & doubles (especially orphan doubles), keep follow-ups on the new end.
        let k = tp * 4 + (dbl ? (MY_PIP[a] === 1 ? 13 : 9) : 0) + keepOpen * 9.5 + (keepOther > 0 ? 3 : 0);

        // Exploit next player's known voids.
        const nVoidL = (vNext >> nl) & 1, nVoidR = (vNext >> nr) & 1;
        if (nVoidL && nVoidR) k += nextLen <= 2 ? 32 : 16;
        else if (nVoidL || nVoidR) k += nextLen <= 2 ? 8 : 2.5;

        // Defend against 1-tile previous player.
        if (prevLen === 1) {
          const pVoidL = (vPrev >> nl) & 1, pVoidR = (vPrev >> nr) & 1;
          if (pVoidL && pVoidR) k += 16;
          else if (pVoidL || pVoidR) k += 4;
        }

        // Pip-count dominance & equal-end lock control.
        const plL = playedPip[nl] + (a === nl || b === nl ? 1 : 0);
        const plR = playedPip[nr] + (a === nr || b === nr ? 1 : 0);
        let unL = 7 - plL - keepNl; if (unL < 0) unL = 0;
        let unR = 7 - plR - keepNr; if (unR < 0) unR = 0;

        if (nl === nr) {
          if (unL === 0) {
            if (keepNl === 0) {
              k += remPips <= 10 ? 28 : remPips >= 22 ? -24 : 0;
            } else {
              k += stockLen === 0 ? 26 : 18;
            }
          } else if (keepNl > 0 && unL <= 1) {
            k += 7;
          }
        }

        if (nextLen === 1) k -= (unL + unR) * 2.5;
        if (prevLen === 1) k -= (unL + unR) * 1.0;

        // Deliberate low-pip blocking bias when pioche is empty.
        if (stockLen === 0 && remPips <= 10) k -= (unL + unR) * 1.5;

        if (s === 1) k += 0.05;
        if (k > bk) { bk = k; best = (i << 1) | s; }
      }
    }
    return best;
  }

  // Plays a manche to its end from a determinized world using tacticalMove (zero-allocation buffers).
  // Returns winner (0..2 or -1 for blocked tie) and fills PIP_BUF[0..2].
  function rolloutTactical(hands, skipP, skipTile, stock, l, r, turn, initVoids, initPlayed) {
    for (let q = 0; q < 3; q++) {
      const src = hands[q], dst = H_BUF[q];
      let len = 0, sp = 0;
      for (let i = 0; i < src.length; i++) {
        const t = src[i];
        if (q === skipP && t === skipTile) continue;
        dst[len++] = t;
        sp += TILE_PIPS[t];
      }
      LEN_BUF[q] = len;
      PIP_BUF[q] = sp;
      VM_BUF[q] = initVoids[q];
    }
    let stLen = stock.length;
    for (let i = 0; i < stLen; i++) ST_BUF[i] = stock[i];
    for (let i = 0; i < 7; i++) PP_BUF[i] = initPlayed[i];
    if (skipTile >= 0) {
      const a = TILE_A[skipTile], b = TILE_B[skipTile];
      PP_BUF[a]++; if (b !== a) PP_BUF[b]++;
    }

    let passes = 0;
    for (let guard = 0; guard < 160; guard++) {
      const hand = H_BUF[turn];
      let len = LEN_BUF[turn];
      let m = tacticalMove(hand, len, l, r, VM_BUF, PP_BUF, LEN_BUF, stLen, turn);
      if (m < 0 && stLen > 0) {
        VM_BUF[turn] = (1 << l) | (1 << r);
        while (m < 0 && stLen > 0) {
          const dt = ST_BUF[--stLen];
          hand[len++] = dt;
          LEN_BUF[turn] = len;
          PIP_BUF[turn] += TILE_PIPS[dt];
          m = tacticalMove(hand, len, l, r, VM_BUF, PP_BUF, LEN_BUF, stLen, turn);
        }
      }
      if (m >= 0) {
        const idx = m >> 1, side = m & 1, t = hand[idx];
        hand[idx] = hand[--len];
        LEN_BUF[turn] = len;
        PIP_BUF[turn] -= TILE_PIPS[t];
        const a = TILE_A[t], b = TILE_B[t];
        PP_BUF[a]++; if (b !== a) PP_BUF[b]++;
        if (side === 0) l = a === l ? b : a; else r = a === r ? b : a;
        passes = 0;
        if (len === 0) return turn;
      } else {
        VM_BUF[turn] |= (1 << l) | (1 << r);
        if (++passes >= PLAYERS) {
          const p0 = PIP_BUF[0], p1 = PIP_BUF[1], p2 = PIP_BUF[2];
          const low = p0 < p1 ? (p0 < p2 ? p0 : p2) : (p1 < p2 ? p1 : p2);
          const ws = (p0 === low ? 1 : 0) + (p1 === low ? 1 : 0) + (p2 === low ? 1 : 0);
          return ws === 1 ? (p0 === low ? 0 : p1 === low ? 1 : 2) : -1;
        }
      }
      turn = (turn + 1) % PLAYERS;
    }
    return -1;
  }

  // Exact 3-player MaxN endgame solver for determinized worlds when the pioche is empty.
  // Represents all remaining tiles in the world as a single bitmask (each tile has a fixed owner),
  // with a shared transposition map and a per-world node cap (falling back to tactical rollout if exceeded).
  function makeEndgameSolver(worldHands, scores, initVoids, nodeLimit) {
    const tiles = [];
    const initMask = [0, 0, 0], initPips = [0, 0, 0];
    for (let q = 0; q < 3; q++) {
      for (const t of worldHands[q]) {
        const idx = tiles.length;
        tiles.push(t);
        initMask[q] |= (1 << idx);
        initPips[q] += TILE_PIPS[t];
      }
    }
    const cache = new Map();
    const emptyStock = [];
    const fallbackPlayed = new Int8Array(7);
    let nodes = 0, hitCap = false;

    function terminalVec(winner, p0, p1, p2) {
      const lp = [p0, p1, p2];
      return [
        outcomeUtility(winner, lp, scores, 0),
        outcomeUtility(winner, lp, scores, 1),
        outcomeUtility(winner, lp, scores, 2),
      ];
    }

    function search(m0, m1, m2, p0, p1, p2, l, r, turn, passes) {
      const lo = l < r ? l : r, hi = l < r ? r : l;
      const key = (m0 | m1 | m2) * 441 + ((lo * 7 + hi) * 9 + turn * 3 + passes);
      const hit = cache.get(key);
      if (hit !== undefined) return hit;

      if (++nodes > nodeLimit) {
        hitCap = true;
        // Reconstruct remaining hands and compute exact playedPip from remaining masks.
        const hs = [[], [], []];
        fallbackPlayed.fill(7);
        const ms = [m0, m1, m2];
        for (let q = 0; q < 3; q++) {
          let mm = ms[q];
          while (mm) {
            const bit = mm & -mm;
            const t = tiles[31 - Math.clz32(bit)];
            hs[q].push(t);
            const a = TILE_A[t], b = TILE_B[t];
            fallbackPlayed[a]--; if (b !== a) fallbackPlayed[b]--;
            mm ^= bit;
          }
        }
        const w = rolloutTactical(hs, -1, -1, emptyStock, l, r, turn, initVoids, fallbackPlayed);
        return terminalVec(w < 0 ? null : w, PIP_BUF[0], PIP_BUF[1], PIP_BUF[2]);
      }

      const startCap = hitCap;
      const hm = turn === 0 ? m0 : turn === 1 ? m1 : m2;
      let best = null, bestScore = -1e18;
      let mm = hm, moved = false;
      while (mm) {
        const bit = mm & -mm;
        mm ^= bit;
        const idx = 31 - Math.clz32(bit);
        const t = tiles[idx], a = TILE_A[t], b = TILE_B[t], tp = TILE_PIPS[t];
        const fitL = a === l || b === l, fitR = a === r || b === r;
        if (!fitL && !fitR) continue;
        moved = true;
        const nm0 = turn === 0 ? (m0 ^ bit) : m0;
        const nm1 = turn === 1 ? (m1 ^ bit) : m1;
        const nm2 = turn === 2 ? (m2 ^ bit) : m2;
        const np0 = turn === 0 ? p0 - tp : p0;
        const np1 = turn === 1 ? p1 - tp : p1;
        const np2 = turn === 2 ? p2 - tp : p2;

        if ((turn === 0 ? nm0 : turn === 1 ? nm1 : nm2) === 0) {
          const v = terminalVec(turn, np0, np1, np2);
          if (v[turn] > bestScore) { bestScore = v[turn]; best = v; }
          continue;
        }
        if (fitL) {
          const nl = a === l ? b : a;
          const v = search(nm0, nm1, nm2, np0, np1, np2, nl, r, (turn + 1) % 3, 0);
          if (v[turn] > bestScore) { bestScore = v[turn]; best = v; }
        }
        if (fitR && (l !== r || !fitL)) {
          const nr = a === r ? b : a;
          const v = search(nm0, nm1, nm2, np0, np1, np2, l, nr, (turn + 1) % 3, 0);
          if (v[turn] > bestScore) { bestScore = v[turn]; best = v; }
        }
      }

      if (!moved) {
        if (passes + 1 >= 3) {
          const low = p0 < p1 ? (p0 < p2 ? p0 : p2) : (p1 < p2 ? p1 : p2);
          const ws = (p0 === low ? 1 : 0) + (p1 === low ? 1 : 0) + (p2 === low ? 1 : 0);
          best = terminalVec(ws === 1 ? (p0 === low ? 0 : p1 === low ? 1 : 2) : null, p0, p1, p2);
        } else {
          best = search(m0, m1, m2, p0, p1, p2, l, r, (turn + 1) % 3, passes + 1);
        }
      }
      if (hitCap === startCap) cache.set(key, best);
      return best;
    }

    return function evalAfterMove(p, tile, nl, nr) {
      const idx = tiles.indexOf(tile);
      const bit = 1 << idx, tp = TILE_PIPS[tile];
      const nm0 = p === 0 ? (initMask[0] ^ bit) : initMask[0];
      const nm1 = p === 1 ? (initMask[1] ^ bit) : initMask[1];
      const nm2 = p === 2 ? (initMask[2] ^ bit) : initMask[2];
      const np0 = p === 0 ? initPips[0] - tp : initPips[0];
      const np1 = p === 1 ? initPips[1] - tp : initPips[1];
      const np2 = p === 2 ? initPips[2] - tp : initPips[2];
      if ((p === 0 ? nm0 : p === 1 ? nm1 : nm2) === 0) return terminalVec(p, np0, np1, np2)[p];
      nodes = 0;
      hitCap = false;
      return search(nm0, nm1, nm2, np0, np1, np2, nl, nr, (p + 1) % 3, 0)[p];
    };
  }

  // Exact uniform belief sampler for the unseen tiles across the two opponents and the pioche.
  // Precomputes the feasible partition and exact combinatorial weights once per decision, then draws
  // independent exact uniform deals in O(unseen) with zero rejection.
  function makeSampler(G, p) {
    const seen = new Uint8Array(28);
    for (const t of G.hands[p]) seen[t] = 1;
    for (const x of G.line) seen[x.t] = 1;
    const unseen = [];
    for (let t = 0; t < 28; t++) if (!seen[t]) unseen.push(t);
    const q1 = (p + 1) % PLAYERS, q2 = (p + 2) % PLAYERS;
    const n1 = G.hands[q1].length, n2 = G.hands[q2].length, ns = G.stock.length;

    const voidBits = q => G.voids[q].reduce((m, n) => m | (1 << n), 0);
    const v1 = voidBits(q1), v2 = voidBits(q2);

    // Opening-double inference: any double strictly higher than the opening double started in the pioche,
    // so an opponent who has never drawn (voids empty) cannot hold it.
    let openDblPip = -1;
    if (G.line.length && isDouble(G.line[G.first].t)) {
      const op = TILE_A[G.line[G.first].t];
      const selfConflict = G.voids[p].length === 0 && G.hands[p].some(t => TILE_DBL[t] && TILE_A[t] > op);
      if (!selfConflict) openDblPip = op;
    }

    function build(useVoids, useOpen) {
      const s0 = [], s1 = [], s2 = [], s12 = [];
      const b1 = useVoids ? v1 : 0, b2 = useVoids ? v2 : 0;
      const od1 = useOpen && openDblPip >= 0 && G.voids[q1].length === 0 ? openDblPip : 7;
      const od2 = useOpen && openDblPip >= 0 && G.voids[q2].length === 0 ? openDblPip : 7;
      for (const t of unseen) {
        const a = TILE_A[t], b = TILE_B[t], dbl = a === b;
        const ok1 = !((b1 >> a) & 1) && !((b1 >> b) & 1) && !(dbl && a > od1);
        const ok2 = !((b2 >> a) & 1) && !((b2 >> b) & 1) && !(dbl && a > od2);
        if (ok1 && ok2) s12.push(t);
        else if (ok1) s1.push(t);
        else if (ok2) s2.push(t);
        else s0.push(t);
      }
      const a0 = s0.length, a1 = s1.length, a2 = s2.length, a12 = s12.length;
      if (a0 > ns) return null;
      const pairs = [];
      let total = 0;
      const k1Min = Math.max(0, n1 - a12), k1Max = Math.min(a1, n1);
      for (let k1 = k1Min; k1 <= k1Max; k1++) {
        const k2Min = Math.max(0, n2 - a12, n1 + n2 - a12 - k1), k2Max = Math.min(a2, n2);
        for (let k2 = k2Min; k2 <= k2Max; k2++) {
          const m1 = n1 - k1, m2 = n2 - k2;
          const w = COMB[a1][k1] * COMB[a2][k2] * COMB[a12][m1] * COMB[a12 - m1][m2];
          if (w > 0) { total += w; pairs.push([k1, k2, total]); }
        }
      }
      if (!pairs.length) return null;
      return { s0, s1, s2, s12, pairs, total };
    }

    const plan = build(true, true) || build(true, false) || build(false, false);
    const myHand = G.hands[p].slice();
    return function sample(rand) {
      const target = rand() * plan.total;
      let lo = 0, hi = plan.pairs.length - 1;
      while (lo < hi) { const mid = (lo + hi) >> 1; if (plan.pairs[mid][2] < target) lo = mid + 1; else hi = mid; }
      const [k1, k2] = plan.pairs[lo];
      const m1 = n1 - k1, m2 = n2 - k2;
      const a1 = shuffle(plan.s1, rand), a2 = shuffle(plan.s2, rand), a12 = shuffle(plan.s12, rand);
      const hands = [null, null, null];
      hands[p] = myHand;
      hands[q1] = a1.slice(0, k1).concat(a12.slice(0, m1));
      hands[q2] = a2.slice(0, k2).concat(a12.slice(m1, m1 + m2));
      const stock = shuffle(plan.s0.concat(a1.slice(k1), a2.slice(k2), a12.slice(m1 + m2)), rand);
      return { hands, stock };
    };
  }

  function smart(G, moves, samples) {
    const p = G.turn;
    const [endL, endR] = ends(G);
    const uniq = [];
    for (const m of moves) {
      const nl = m.side === 'L' ? other(m.t, endL) : endL;
      const nr = m.side === 'R' ? other(m.t, endR) : endR;
      const key = `${nl},${nr}`;
      if (!uniq.some(u => u.t === m.t && u.key === key)) uniq.push({ ...m, nl, nr, key });
    }
    if (uniq.length === 1) return uniq[0];

    // If any move immediately wins the manche (last tile in hand), play it right away.
    if (G.hands[p].length === 1) return uniq[0];

    const emptyStock = G.stock.length === 0;
    const totalTiles = G.hands[0].length + G.hands[1].length + G.hands[2].length;
    const useExact = emptyStock && totalTiles <= 14;
    const count = samples || (useExact
      ? (uniq.length <= 2 ? 128 : uniq.length <= 4 ? 96 : 64)
      : (uniq.length <= 2 ? 180 : uniq.length <= 4 ? 144 : 112));
    const nodeLimit = totalTiles <= 10 ? 1200 : totalTiles <= 12 ? 450 : 180;

    const rand = stream(seedOf(G, p));
    const sample = makeSampler(G, p);
    const initVoids = G.voids.map(v => v.reduce((m, n) => m | (1 << n), 0));
    const initPlayed = new Int8Array(7);
    for (const x of G.line) {
      const a = TILE_A[x.t], b = TILE_B[x.t];
      initPlayed[a]++; if (b !== a) initPlayed[b]++;
    }

    const totals = new Float64Array(uniq.length);
    for (let k = 0; k < count; k++) {
      const w = sample(rand);
      if (useExact) {
        const solve = makeEndgameSolver(w.hands, G.scores, initVoids, nodeLimit);
        for (let i = 0; i < uniq.length; i++) {
          const m = uniq[i];
          totals[i] += solve(p, m.t, m.nl, m.nr);
        }
      } else {
        for (let i = 0; i < uniq.length; i++) {
          const m = uniq[i];
          const winner = rolloutTactical(w.hands, p, m.t, w.stock, m.nl, m.nr, (p + 1) % PLAYERS, initVoids, initPlayed);
          totals[i] += outcomeUtility(winner < 0 ? null : winner, PIP_BUF, G.scores, p);
        }
      }
    }

    let best = uniq[0], bv = -Infinity;
    for (let i = 0; i < uniq.length; i++) {
      const v = totals[i] + pips(uniq[i].t) * 0.01;
      if (v > bv) { bv = v; best = uniq[i]; }
    }
    return { t: best.t, side: best.side };
  }

  function choose(G, level) {
    const moves = legal(G);
    if (!moves.length) return null;
    if (moves.length === 1) return moves[0];
    if (level === 'facile') return moves[Math.floor(stream(seedOf(G, G.turn))() * moves.length)];
    const [l, r] = G.line.length ? ends(G) : [null, null];
    if (level === 'moyen') return greedy(G.hands[G.turn], l, r, !G.line.length);
    return smart(G, moves);
  }

  // One whole turn of the player whose turn it is: draws, then a domino or a pass.
  function autoTurn(G, level) {
    const steps = [];
    const p = G.turn;
    for (let guard = 0; guard < 30 && !G.end && G.turn === p; guard++) {
      const m = choose(G, level);
      if (m) { G = play(G, m.t, m.side); steps.push({ did: 'play', t: m.t, side: m.side, G }); }
      else if (G.stock.length) { G = draw(G); steps.push({ did: 'draw', t: G.last.t, G }); }
      else { G = pass(G); steps.push({ did: 'pass', G }); }
    }
    return steps;
  }
  const computerTurn = G => autoTurn(G, G.level);

  function advice(G) {
    if (G.end || G.result) return null;
    const moves = legal(G);
    if (!moves.length) return { kind: G.stock.length ? 'draw' : 'pass' };
    const m = moves.length === 1 ? moves[0] : smart(G, moves, 80);
    return { kind: 'play', t: m.t, side: m.side };
  }

  // A saved game holds together: each tile once, the line joins, the counts and the turn make sense.
  function valid(G) {
    try {
      const int = (v, lo, hi) => Number.isInteger(v) && v >= lo && v <= hi;
      if (!G || G.v !== 1 || !Object.hasOwn(LEVELS, G.level) || !int(G.rs, 0, 2 ** 32 - 1) || !int(G.turn, 0, 2) || !int(G.manche, 1, 999)) return false;
      if (!Array.isArray(G.hands) || G.hands.length !== 3 || !Array.isArray(G.stock) || !Array.isArray(G.line)) return false;
      if (!Array.isArray(G.scores) || G.scores.length !== 3 || !G.scores.every(s => int(s, 0, 9999))) return false;
      if (!Array.isArray(G.voids) || G.voids.length !== 3 || !G.voids.every(v => Array.isArray(v) && v.every(n => int(n, 0, 6)))) return false;
      const all = [...G.hands.flat(), ...G.stock, ...G.line.map(x => x && x.t)];
      if (all.length !== 28 || !all.every(t => int(t, 0, 27)) || new Set(all).size !== 28) return false;
      for (let i = 0; i < G.line.length; i++) {
        const x = G.line[i], [a, b] = TILES[x.t];
        if (!((x.l === a && x.r === b) || (x.l === b && x.r === a))) return false;
        if (i && G.line[i - 1].r !== x.l) return false;
      }
      if (G.line.length ? !int(G.first, 0, G.line.length - 1) || G.opening !== null : !int(G.opening, 0, 27) || G.first !== 0) return false;
      if (!G.line.length && !G.hands[G.turn].includes(G.opening)) return false;
      if (G.result !== null && G.result !== 'won' && G.result !== 'lost') return false;
      if (G.result && !G.end) return false;
      if (G.end) {
        const e = G.end;
        if (!(e.winner === null || int(e.winner, 0, 2)) || typeof e.blocked !== 'boolean' || !Array.isArray(e.pips) || !int(e.points, 0, 168)) return false;
      } else if (G.hands.some(h => !h.length)) return false;
      const done = G.scores.some(s => s >= TARGET);
      if (done !== !!G.result) return false;
      return true;
    } catch (e) { return false; }
  }

  // Words: "le double six", "le six-quatre", "le quatre-blanc".
  const NUM = ['blanc', 'un', 'deux', 'trois', 'quatre', 'cinq', 'six'];
  const name = t => { const [a, b] = TILES[t]; return a === b ? `le double ${NUM[a]}` : `le ${NUM[b]}-${NUM[a]}`; };

  root.Dominos = { opener, TILES, PLAYERS, HAND, TARGET, LEVELS, NUM, pips, isDouble, has, handPips, ends, name, stream,
    newGame, legal, fits, play, draw, pass, nextManche, choose, autoTurn, computerTurn, advice, valid, canPlay };
})(typeof window !== 'undefined' ? window : globalThis);
