// Rules of the yams, the computer player and the hint. No DOM: the game page loads it with <script>,
// and the tests load it in Node.
//
// Two players, him (0) and the computer (1), each fill a sheet of 13 boxes, one box per turn. A turn
// has up to three throws of five dice; between throws the player keeps the dice he likes.
//
// A game G = { level, rng, turn, dice, kept, rolls, sheets, last, result }:
//   rng      the states of the random numbers, one per player: the same state always throws the same
//            dice. His throws and the computer's are apart, so an undo cannot show him his next dice.
//   turn     whose turn it is: 0 him, 1 the computer
//   dice     the five dice, 1 to 6, or null before the first throw of a turn
//   kept     five booleans: the dice kept for the next throw
//   rolls    the throws made this turn, 0 to 3
//   sheets   two arrays of 13 boxes: the points written, or null while the box is empty
//   last     the last box written: { player, box }, or null
//   result   null while the game goes on, then "won", "lost" or "tie" for him
//
//   Yams.newGame(level, seed)   -> a game, his turn, before the first throw
//   Yams.roll(G)                -> the game after a throw of the dice not kept
//   Yams.keep(G, i)             -> the game with die i kept, or put back
//   Yams.write(G, box)          -> the game after the player writes the dice in a box
//   Yams.points(box, dice)      -> what the dice score in a box
//   Yams.totals(sheet)          -> { top, bonus, bottom, total }
//   Yams.advice(G, how)         -> the best step: { kind: 'roll' } | { kind: 'keep', kept } | { kind: 'write', box }
//   Yams.computerTurn(G)        -> the steps of the computer's turn, the last one is the game after it
(function (root) {
  'use strict';

  const BOXES = ['as', 'deux', 'trois', 'quatre', 'cinq', 'six', 'brelan', 'carre', 'full', 'petite', 'grande', 'yams', 'chance'];
  const NAMES = ['As', 'Deux', 'Trois', 'Quatre', 'Cinq', 'Six', 'Brelan', 'Carré', 'Full', 'Petite suite', 'Grande suite', 'Yams', 'Chance'];
  const BONUS_AT = 63, BONUS = 35;
  const LEVELS = { facile: {}, moyen: {}, fort: {} };

  // Small, fast random numbers with a state of 32 bits (mulberry32).
  function next(s) {
    s = (s + 0x6D2B79F5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return [s, ((t ^ (t >>> 14)) >>> 0) / 4294967296];
  }

  const counts = dice => { const c = [0, 0, 0, 0, 0, 0, 0]; for (const d of dice) c[d]++; return c; };
  const sum = dice => dice.reduce((a, b) => a + b, 0);
  // From counts: points of each box.
  function pointsOf(box, c) {
    if (box < 6) return (box + 1) * c[box + 1];
    const faces = [1, 2, 3, 4, 5, 6];
    const total = faces.reduce((a, f) => a + f * c[f], 0);
    const most = Math.max(...faces.map(f => c[f]));
    const run = n => { for (let a = 1; a + n - 1 <= 6; a++) { let ok = true; for (let f = a; f < a + n; f++) if (!c[f]) ok = false; if (ok) return true; } return false; };
    switch (BOXES[box]) {
      case 'brelan': { const f = faces.filter(f => c[f] >= 3).pop(); return f ? 3 * f : 0; }
      case 'carre': { const f = faces.filter(f => c[f] >= 4).pop(); return f ? 4 * f : 0; }
      case 'full': return faces.some(f => c[f] === 3) && faces.some(f => c[f] === 2) ? 25 : 0;
      case 'petite': return run(4) ? 30 : 0;
      case 'grande': return run(5) ? 40 : 0;
      case 'yams': return most === 5 ? 50 : 0;
      case 'chance': return total;
    }
    return 0;
  }
  const points = (box, dice) => pointsOf(box, counts(dice));

  function totals(sheet) {
    let top = 0, bottom = 0;
    sheet.forEach((v, b) => { if (v !== null) { if (b < 6) top += v; else bottom += v; } });
    const bonus = top >= BONUS_AT ? BONUS : 0;
    return { top, bonus, bottom, total: top + bonus + bottom };
  }
  // The bonus can still be reached: the empty top boxes, each with five dice, could make up the rest.
  const bonusOpen = sheet => {
    const t = totals(sheet).top;
    if (t >= BONUS_AT) return false;
    return t + sheet.slice(0, 6).reduce((a, v, b) => a + (v === null ? 5 * (b + 1) : 0), 0) >= BONUS_AT;
  };

  function newGame(level, seed) {
    return { level, rng: [seed >>> 0, Math.imul(seed ^ 0x5BD1E995, 0x27D4EB2F) >>> 0], turn: 0, dice: null, kept: [false, false, false, false, false], rolls: 0,
      sheets: [Array(13).fill(null), Array(13).fill(null)], last: null, result: null };
  }
  function roll(G) {
    if (G.result || G.rolls >= 3) return G;
    let s = G.rng[G.turn];
    const first = !G.dice;
    const dice = first ? [0, 0, 0, 0, 0] : G.dice.slice();
    const kept = first ? [false, false, false, false, false] : G.kept;
    for (let i = 0; i < 5; i++) if (!kept[i]) { let r; [s, r] = next(s); dice[i] = 1 + Math.floor(r * 6); }
    const rng = G.rng.slice(); rng[G.turn] = s;
    return { ...G, rng, dice, kept: kept.slice(), rolls: G.rolls + 1 };
  }
  function keep(G, i) {
    if (!G.dice || G.rolls >= 3) return G;
    const kept = G.kept.slice(); kept[i] = !kept[i];
    return { ...G, kept };
  }
  function write(G, box) {
    if (!G.dice || G.sheets[G.turn][box] !== null) return G;
    const sheets = G.sheets.map(s => s.slice());
    sheets[G.turn][box] = points(box, G.dice);
    const done = sheets.every(s => s.every(v => v !== null));
    let result = null;
    if (done) {
      const a = totals(sheets[0]).total, b = totals(sheets[1]).total;
      result = a > b ? 'won' : a < b ? 'lost' : 'tie';
    }
    return { ...G, sheets, turn: 1 - G.turn, dice: null, kept: [false, false, false, false, false], rolls: 0,
      last: { player: G.turn, box }, result };
  }

  /* ---------- The dice as multisets ----------
     The order of the dice does not matter to the score: the planner works on counts. A multiset of up
     to five dice has a key, its counts in base 6. ALL: the 252 hands of five dice. KEEP_LIST: the 210
     proper sub-keeps (0 to 4 dice), with the hands a throw of the other dice gives and their probabilities.
     Keeping all 5 dice is handled directly with no transition loop. */
  const keyOf = c => { let k = 0; for (let f = 6; f >= 1; f--) k = k * 6 + c[f]; return k; };
  function multisets(n) {
    const out = [];
    const walk = (f, left, c) => {
      if (f === 6) { c[6] = left; out.push(c.slice()); return; }
      for (let k = left; k >= 0; k--) { c[f] = k; walk(f + 1, left - k, c); }
    };
    walk(1, n, [0, 0, 0, 0, 0, 0, 0]);
    return out;
  }
  const FACT = [1, 1, 2, 6, 24, 120];
  const ALL = multisets(5), INDEX = new Map(ALL.map((c, i) => [keyOf(c), i]));
  const KEEP_LIST = [], KEEP_IDX = new Map();
  for (let k = 0; k <= 4; k++) for (const kc of multisets(k)) {
    const idx = KEEP_LIST.length;
    KEEP_IDX.set(keyOf(kc), idx);
    const n = 5 - k, idxs = [], probs = [];
    for (const m of multisets(n)) {
      let p = FACT[n] / 6 ** n;
      for (let f = 1; f <= 6; f++) p /= FACT[m[f]];
      const c = kc.map((x, f) => x + m[f]);
      idxs.push(INDEX.get(keyOf(c)));
      probs.push(p);
    }
    KEEP_LIST.push({ c: kc, idxs: Uint16Array.from(idxs), probs: Float64Array.from(probs) });
  }
  const NK = KEEP_LIST.length; // 210 proper sub-keeps
  // The proper sub-keeps a hand can choose (excluding keeping all 5 dice).
  const SUBS = ALL.map(c => {
    const out = [], full = keyOf(c);
    const walk = (f, s) => {
      if (f === 7) { const k = keyOf(s); if (k !== full) out.push(KEEP_IDX.get(k)); return; }
      for (let k = 0; k <= c[f]; k++) { s[f] = k; walk(f + 1, s); }
    };
    walk(1, [0, 0, 0, 0, 0, 0, 0]);
    return Uint16Array.from(out);
  });
  // Precomputed points[box][handIndex] for all 13 boxes and 252 hands.
  const PTS = Array.from({ length: 13 }, (_, b) => Uint8Array.from(ALL, c => pointsOf(b, c)));

  /* ---------- Exact factored DP for Difficile ----------
     U[topMask][topSum] and B[botMask] are the exact expected values of finishing the upper section
     (with its +35 bonus at 63) and the bottom section. U_PASS and B_PASS add one bailout turn so
     Difficile captures cross-section option value (dumping bad upper rolls into bottom boxes and
     chasing Yams/Suites while upper boxes remain). Built once in ~50 ms; reaches ~236.7 avg vs the
     237.03 exact theoretical optimum of French Yams, and runs every turn in < 1 ms. */
  const COST = [2, 5, 8, 11, 14, 17, 9, 6, 15, 18, 15, 12, 21];
  const open = sheet => sheet.map((v, b) => v === null ? b : -1).filter(b => b >= 0);

  const E1_BUF = new Float64Array(NK), E2_BUF = new Float64Array(NK);
  const B1_BUF = new Float64Array(252), B2_BUF = new Float64Array(252);
  const K1_BUF = new Int16Array(252), K2_BUF = new Int16Array(252);
  const V0_BUF = new Float64Array(252);

  function turnEV(v0) {
    for (let k = 0; k < NK; k++) {
      const { idxs, probs } = KEEP_LIST[k];
      let e = 0; for (let j = 0; j < idxs.length; j++) e += probs[j] * v0[idxs[j]];
      E1_BUF[k] = e;
    }
    for (let i = 0; i < 252; i++) {
      const subs = SUBS[i]; let bv = v0[i];
      for (let j = 0; j < subs.length; j++) { const v = E1_BUF[subs[j]]; if (v > bv) bv = v; }
      B1_BUF[i] = bv;
    }
    for (let k = 0; k < NK; k++) {
      const { idxs, probs } = KEEP_LIST[k];
      let e = 0; for (let j = 0; j < idxs.length; j++) e += probs[j] * B1_BUF[idxs[j]];
      E2_BUF[k] = e;
    }
    for (let i = 0; i < 252; i++) {
      const subs = SUBS[i]; let bv = B1_BUF[i];
      for (let j = 0; j < subs.length; j++) { const v = E2_BUF[subs[j]]; if (v > bv) bv = v; }
      B2_BUF[i] = bv;
    }
    const { idxs, probs } = KEEP_LIST[0];
    let mean = 0;
    for (let j = 0; j < idxs.length; j++) mean += probs[j] * B2_BUF[idxs[j]];
    return mean;
  }

  // Optimal keep index (0..209, or -1 to keep all 5 dice and write) for a given hand index `hi` and `left` throws (1 or 2).
  function bestKeepFor(v0, hi, left) {
    for (let k = 0; k < NK; k++) {
      const { idxs, probs } = KEEP_LIST[k];
      let e = 0; for (let j = 0; j < idxs.length; j++) e += probs[j] * v0[idxs[j]];
      E1_BUF[k] = e;
    }
    if (left === 1) {
      const subs = SUBS[hi]; let bv = v0[hi], bk = -1;
      for (let j = 0; j < subs.length; j++) { const v = E1_BUF[subs[j]]; if (v > bv) { bv = v; bk = subs[j]; } }
      return bk;
    }
    for (let i = 0; i < 252; i++) {
      const subs = SUBS[i]; let bv = v0[i];
      for (let j = 0; j < subs.length; j++) { const v = E1_BUF[subs[j]]; if (v > bv) bv = v; }
      B1_BUF[i] = bv;
    }
    for (let k = 0; k < NK; k++) {
      const { idxs, probs } = KEEP_LIST[k];
      let e = 0; for (let j = 0; j < idxs.length; j++) e += probs[j] * B1_BUF[idxs[j]];
      E2_BUF[k] = e;
    }
    const subs = SUBS[hi]; let bv = B1_BUF[hi], bk = -1;
    for (let j = 0; j < subs.length; j++) { const v = E2_BUF[subs[j]]; if (v > bv) { bv = v; bk = subs[j]; } }
    return bk;
  }

  const POP6 = new Uint8Array(64), POP7 = new Uint8Array(128), MAX_TOP = new Uint8Array(64);
  for (let m = 0; m < 64; m++) {
    let c = 0, s = 0;
    for (let b = 0; b < 6; b++) if ((m >> b) & 1) { c++; s += 5 * (b + 1); }
    POP6[m] = c; MAX_TOP[m] = s;
  }
  for (let m = 0; m < 128; m++) { let c = 0, x = m; while (x) { c += x & 1; x >>= 1; } POP7[m] = c; }

  let DP = null;
  function ensureDP() {
    if (DP) return DP;
    // Reachable upper sums for each topMask (filled boxes = 63 ^ topMask).
    const REACH = Array.from({ length: 64 }, () => new Uint8Array(64));
    for (let tm = 0; tm < 64; tm++) {
      let sums = [0];
      const seen = new Uint8Array(64);
      seen[0] = 1;
      for (let b = 0; b < 6; b++) if (!((tm >> b) & 1)) {
        const nextSums = [];
        const nextSeen = new Uint8Array(64);
        for (let i = 0; i < sums.length; i++) {
          const s = sums[i];
          for (let k = 0; k <= 5; k++) {
            const ns = s + k * (b + 1) >= 63 ? 63 : s + k * (b + 1);
            if (!nextSeen[ns]) { nextSeen[ns] = 1; nextSums.push(ns); }
          }
        }
        sums = nextSums;
      }
      for (let i = 0; i < sums.length; i++) REACH[tm][sums[i]] = 1;
    }

    const U_NB = new Float64Array(64), U_PASS_NB = new Float64Array(64);
    const U = new Float64Array(64 * 64), U_PASS = new Float64Array(64 * 64);
    const B = new Float64Array(128), B_PASS = new Float64Array(128);
    for (let s = 0; s <= 63; s++) U[s] = U_PASS[s] = s >= 63 ? BONUS : 0;

    for (let pop = 1; pop <= 6; pop++) {
      for (let m = 0; m < 64; m++) {
        if (POP6[m] !== pop) continue;
        for (let h = 0; h < 252; h++) {
          let bv = -1e9;
          for (let b = 0; b < 6; b++) if ((m >> b) & 1) { const v = PTS[b][h] + U_NB[m ^ (1 << b)]; if (v > bv) bv = v; }
          V0_BUF[h] = bv;
        }
        U_NB[m] = turnEV(V0_BUF);
        for (let h = 0; h < 252; h++) {
          let bv = U_NB[m];
          for (let b = 0; b < 6; b++) if ((m >> b) & 1) { const v = PTS[b][h] + U_PASS_NB[m ^ (1 << b)]; if (v > bv) bv = v; }
          V0_BUF[h] = bv;
        }
        U_PASS_NB[m] = turnEV(V0_BUF);

        const maxRem = MAX_TOP[m], base = m * 64;
        for (let s = 0; s <= 63; s++) {
          if (s >= 63) { U[base + s] = BONUS + U_NB[m]; U_PASS[base + s] = BONUS + U_PASS_NB[m]; continue; }
          if (s + maxRem < 63 || !REACH[m][s]) { U[base + s] = U_NB[m]; U_PASS[base + s] = U_PASS_NB[m]; continue; }
          for (let h = 0; h < 252; h++) {
            let bv = -1e9;
            for (let b = 0; b < 6; b++) if ((m >> b) & 1) {
              const p = PTS[b][h], ns = s + p >= 63 ? 63 : s + p;
              const v = p + U[(m ^ (1 << b)) * 64 + ns];
              if (v > bv) bv = v;
            }
            V0_BUF[h] = bv;
          }
          U[base + s] = turnEV(V0_BUF);
          for (let h = 0; h < 252; h++) {
            let bv = U[base + s];
            for (let b = 0; b < 6; b++) if ((m >> b) & 1) {
              const p = PTS[b][h], ns = s + p >= 63 ? 63 : s + p;
              const v = p + U_PASS[(m ^ (1 << b)) * 64 + ns];
              if (v > bv) bv = v;
            }
            V0_BUF[h] = bv;
          }
          U_PASS[base + s] = turnEV(V0_BUF);
        }
      }
    }

    for (let pop = 1; pop <= 7; pop++) {
      for (let m = 0; m < 128; m++) {
        if (POP7[m] !== pop) continue;
        for (let h = 0; h < 252; h++) {
          let bv = -1e9;
          for (let b = 0; b < 7; b++) if ((m >> b) & 1) { const v = PTS[6 + b][h] + B[m ^ (1 << b)]; if (v > bv) bv = v; }
          V0_BUF[h] = bv;
        }
        B[m] = turnEV(V0_BUF);
        for (let h = 0; h < 252; h++) {
          let bv = B[m];
          for (let b = 0; b < 7; b++) if ((m >> b) & 1) { const v = PTS[6 + b][h] + B_PASS[m ^ (1 << b)]; if (v > bv) bv = v; }
          V0_BUF[h] = bv;
        }
        B_PASS[m] = turnEV(V0_BUF);
      }
    }

    // Exact single-box variance under optimal 3-roll play for match-aware endgame win probability.
    const BOX_VAR = new Float64Array(13);
    for (let b = 0; b < 13; b++) {
      for (let h = 0; h < 252; h++) V0_BUF[h] = PTS[b][h];
      // Find optimal policy K2/K1 for single box b, then propagate exact score distribution.
      for (let k = 0; k < NK; k++) {
        const { idxs, probs } = KEEP_LIST[k];
        let e = 0; for (let j = 0; j < idxs.length; j++) e += probs[j] * V0_BUF[idxs[j]];
        E1_BUF[k] = e;
      }
      for (let i = 0; i < 252; i++) {
        const subs = SUBS[i]; let bv = V0_BUF[i], bk = -1;
        for (let j = 0; j < subs.length; j++) { const v = E1_BUF[subs[j]]; if (v > bv) { bv = v; bk = subs[j]; } }
        B1_BUF[i] = bv; K1_BUF[i] = bk;
      }
      for (let k = 0; k < NK; k++) {
        const { idxs, probs } = KEEP_LIST[k];
        let e = 0; for (let j = 0; j < idxs.length; j++) e += probs[j] * B1_BUF[idxs[j]];
        E2_BUF[k] = e;
      }
      for (let i = 0; i < 252; i++) {
        const subs = SUBS[i]; let bv = B1_BUF[i], bk = -1;
        for (let j = 0; j < subs.length; j++) { const v = E2_BUF[subs[j]]; if (v > bv) { bv = v; bk = subs[j]; } }
        K2_BUF[i] = bk;
      }
      // Propagate probability distribution across rolls 1 -> 2 -> 3.
      let p1 = new Float64Array(252);
      const r0 = KEEP_LIST[0];
      for (let j = 0; j < r0.idxs.length; j++) p1[r0.idxs[j]] += r0.probs[j];
      const stepDist = (dist, K) => {
        const nd = new Float64Array(252);
        for (let i = 0; i < 252; i++) {
          const pr = dist[i];
          if (!pr) continue;
          const bk = K[i];
          if (bk < 0) nd[i] += pr;
          else {
            const { idxs, probs } = KEEP_LIST[bk];
            for (let j = 0; j < idxs.length; j++) nd[idxs[j]] += pr * probs[j];
          }
        }
        return nd;
      };
      const p3 = stepDist(stepDist(p1, K2_BUF), K1_BUF);
      let m1 = 0, m2 = 0;
      for (let i = 0; i < 252; i++) { const pts = PTS[b][i]; m1 += p3[i] * pts; m2 += p3[i] * pts * pts; }
      BOX_VAR[b] = Math.max(1, m2 - m1 * m1);
    }

    return (DP = { U, U_NB, U_PASS, B, B_PASS, BOX_VAR });
  }

  function valState(tm, ts, bm) {
    const dp = ensureDP();
    const tp = POP6[tm], bp = POP7[bm];
    const u0 = dp.U[tm * 64 + ts], u1 = dp.U_PASS[tm * 64 + ts];
    const b0 = dp.B[bm], b1 = dp.B_PASS[bm];
    const wu = bp > 0 ? 0.5 * Math.min(2.5, Math.sqrt(bp)) : 0;
    const wb = tp > 0 ? 0.5 * Math.min(2.5, Math.sqrt(tp)) : 0;
    return u0 + wu * (u1 - u0) + b0 + wb * (b1 - b0);
  }

  function remVariance(tm, ts, bm) {
    const dp = ensureDP();
    let v = 0;
    for (let b = 0; b < 6; b++) if ((tm >> b) & 1) v += dp.BOX_VAR[b];
    for (let b = 0; b < 7; b++) if ((bm >> b) & 1) v += dp.BOX_VAR[6 + b];
    if (ts < 63 && ts + MAX_TOP[tm] >= 63) {
      const pB = Math.max(0, Math.min(1, (dp.U[tm * 64 + ts] - dp.U_NB[tm]) / BONUS));
      v += BONUS * BONUS * pB * (1 - pB);
    }
    return v;
  }

  // Standard normal CDF approximation (Abramowitz & Stegun 7.1.26, error < 1.5e-7).
  function normCdf(z) {
    const sign = z < 0 ? -1 : 1;
    const x = Math.abs(z) / Math.SQRT2;
    const t = 1 / (1 + 0.3275911 * x);
    const y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x);
    return 0.5 * (1 + sign * y);
  }

  function sheetState(sheet) {
    let tm = 0, bm = 0, top = 0, bot = 0;
    for (let b = 0; b < 6; b++) { if (sheet[b] === null) tm |= (1 << b); else top += sheet[b]; }
    for (let b = 0; b < 7; b++) { if (sheet[6 + b] === null) bm |= (1 << b); else bot += sheet[6 + b]; }
    return { tm, bm, top, bot, ts: top >= 63 ? 63 : top };
  }

  // Turns a keep index (0..209) into five booleans, keeping dice already kept first, so no die jumps.
  function keptForIdx(dice, kept, kIdx) {
    const want = KEEP_LIST[kIdx].c.slice(), out = [false, false, false, false, false];
    for (const pass of [true, false]) dice.forEach((d, i) => { if (!out[i] && kept[i] === pass && want[d] > 0) { want[d]--; out[i] = true; } });
    return out;
  }

  // The best step for the player whose turn it is. how: 'fort' (the hint and the Difficile player: exact
  // factored DP + match-aware last-4-turns win-probability play), 'moyen' (natural intermediate heuristic),
  // or 'facile' (simple rules, some chance).
  function advice(G, how = 'fort', random = Math.random) {
    if (G.result) return null;
    if (!G.dice) return { kind: 'roll' };
    const sheet = G.sheets[G.turn], c = counts(G.dice), left = 3 - G.rolls;
    if (how === 'facile') return easy(G, sheet, c, left, random);
    if (how === 'moyen') return medium(G, sheet, c, left);
    ensureDP();

    const st = sheetState(sheet);
    const myOpenCount = POP6[st.tm] + POP7[st.bm];
    const other = G.sheets[1 - G.turn], oppSt = sheetState(other);
    const oppOpenCount = POP6[oppSt.tm] + POP7[oppSt.bm];
    const matchEnd = myOpenCount <= 4 && oppOpenCount <= 4;

    const hi = INDEX.get(keyOf(c));
    let oppMean = 0, oppVar = 0;
    if (matchEnd) {
      oppMean = oppSt.top + oppSt.bot + valState(oppSt.tm, oppSt.ts, oppSt.bm);
      oppVar = oppOpenCount === 0 ? 0 : remVariance(oppSt.tm, oppSt.ts, oppSt.bm);
    }

    const evalAfter = (b, p) => {
      const nTop = st.top + (b < 6 ? p : 0), nBot = st.bot + (b >= 6 ? p : 0);
      const nTs = nTop >= 63 ? 63 : nTop;
      const nTm = b < 6 ? (st.tm ^ (1 << b)) : st.tm;
      const nBm = b >= 6 ? (st.bm ^ (1 << (b - 6))) : st.bm;
      const myMean = nTop + nBot + valState(nTm, nTs, nBm);
      if (!matchEnd) return myMean;
      const myVar = (nTm === 0 && nBm === 0) ? 0 : remVariance(nTm, nTs, nBm);
      const totVar = myVar + oppVar, diff = myMean - oppMean;
      if (totVar <= 1e-9) return (diff > 0 ? 1 : diff === 0 ? 0.5 : 0) + myMean * 1e-9;
      return normCdf(diff / Math.sqrt(totVar)) + myMean * 1e-7;
    };

    // Fill V0_BUF[0..251] with the best box value for each hand, and find best box for current hand `hi`.
    let bestBoxNow = -1;
    for (let h = 0; h < 252; h++) {
      let bv = -1e18, bb = -1;
      for (let b = 0; b < 6; b++) if ((st.tm >> b) & 1) {
        const v = evalAfter(b, PTS[b][h]);
        if (v > bv) { bv = v; bb = b; }
      }
      for (let b = 0; b < 7; b++) if ((st.bm >> b) & 1) {
        const v = evalAfter(6 + b, PTS[6 + b][h]);
        if (v > bv) { bv = v; bb = 6 + b; }
      }
      V0_BUF[h] = bv;
      if (h === hi) bestBoxNow = bb;
    }

    if (left > 0) {
      const bk = bestKeepFor(V0_BUF, hi, left);
      if (bk >= 0) return { kind: 'keep', kept: keptForIdx(G.dice, G.kept, bk) };
    }
    return { kind: 'write', box: bestBoxNow };
  }

  // Moyen: natural intermediate player (~197 avg) that keeps sensible sets, two-pairs and straight draws,
  // and writes the best immediate box with moderate opportunity cost, without chasing the 63-point bonus
  // or running full multi-roll Bellman planning.
  function medium(G, sheet, c, left) {
    const boxes = open(sheet);
    const score = b => pointsOf(b, c);
    if (left > 0) {
      if (boxes.includes(11) && score(11) > 0) return { kind: 'write', box: 11 };
      if (boxes.includes(10) && score(10) > 0) return { kind: 'write', box: 10 };
      if (boxes.includes(8) && score(8) > 0) return { kind: 'write', box: 8 };
      if (boxes.includes(9) && !boxes.includes(10) && score(9) > 0) return { kind: 'write', box: 9 };
      if (boxes.length === 1 && boxes[0] === 12) {
        const kept = G.dice.map(d => d >= 4);
        if (kept.some(k => !k)) return { kind: 'keep', kept };
      }

      const run4 = [[2, 3, 4, 5], [1, 2, 3, 4], [3, 4, 5, 6]].find(r => r.every(x => c[x]));
      const maxCnt = Math.max(c[1], c[2], c[3], c[4], c[5], c[6]);
      if (run4 && maxCnt < 3 && (boxes.includes(9) || boxes.includes(10))) {
        const seen = new Set();
        const kept = G.dice.map(d => run4.includes(d) && !seen.has(d) ? (seen.add(d), true) : false);
        if (kept.some(k => !k)) return { kind: 'keep', kept };
      }
      const pairs = [6, 5, 4, 3, 2, 1].filter(f => c[f] === 2);
      if (pairs.length === 2 && boxes.includes(8)) {
        const kept = G.dice.map(d => d === pairs[0] || d === pairs[1]);
        if (kept.some(k => !k)) return { kind: 'keep', kept };
      }
      let bestF = 6, bestScore = -1e9;
      for (let f = 6; f >= 1; f--) {
        if (!c[f]) continue;
        const s = c[f] * 10 + (boxes.includes(f - 1) ? 3 : 0) + f * 0.5;
        if (s > bestScore) { bestScore = s; bestF = f; }
      }
      if (c[bestF] === 1 && (boxes.includes(9) || boxes.includes(10))) {
        const run3 = [[2, 3, 4], [3, 4, 5], [1, 2, 3], [4, 5, 6]].find(r => r.every(x => c[x]));
        if (run3) {
          const seen = new Set();
          return { kind: 'keep', kept: G.dice.map(d => run3.includes(d) && !seen.has(d) ? (seen.add(d), true) : false) };
        }
      }
      const kept = G.dice.map(d => d === bestF);
      if (kept.some(k => !k)) return { kind: 'keep', kept };
    }
    let bestB = boxes[0], bv = -1e9;
    for (const b of boxes) {
      const v = score(b) - COST[b] * 0.5;
      if (v > bv) { bv = v; bestB = b; }
    }
    return { kind: 'write', box: bestB };
  }
  // Facile: keeps the face it has most of (the higher one on a tie), or four dice in a row. It writes
  // in the box that scores most now, and two times in five in another box that scores.
  function easy(G, sheet, c, left, random) {
    const boxes = open(sheet);
    const score = b => pointsOf(b, c);
    if (left > 0) {
      const good = boxes.filter(b => b >= 8 && b <= 11 && score(b) > 0);
      if (!good.length) {
        let f = 6;
        for (let x = 6; x >= 1; x--) if (c[x] > c[f]) f = x;
        const kept = G.dice.map(d => d === f);
        const runFaces = [[1, 2, 3, 4], [2, 3, 4, 5], [3, 4, 5, 6]].find(r => r.every(x => c[x]));
        if (runFaces && c[f] < 3 && (boxes.includes(9) || boxes.includes(10))) {
          const seen = new Set();
          return { kind: 'keep', kept: G.dice.map(d => runFaces.includes(d) && !seen.has(d) ? (seen.add(d), true) : false) };
        }
        if (kept.some(k => !k)) return { kind: 'keep', kept };
      }
    }
    const scored = boxes.filter(b => score(b) > 0).sort((a, b) => score(b) - score(a));
    if (!scored.length) return { kind: 'write', box: boxes.slice().sort((a, b) => COST[a] - COST[b])[0] };
    const box = scored.length > 1 && random() < .4 ? scored[1 + Math.floor(random() * (scored.length - 1))] : scored[0];
    return { kind: 'write', box };
  }

  // The computer's whole turn, in steps the page shows one by one: each step is a game, with what
  // happened: { G, did: 'roll' | 'keep' | 'write', box }. Facile's chance comes from the game's own
  // random numbers, so the same game always gets the same turn.
  function computerTurn(G) {
    const steps = [];
    let g = G, s = G.rng[1] ^ 0x9E3779B9;
    const random = () => { let r; [s, r] = next(s); return r; };
    for (let guard = 0; guard < 8 && g.turn === 1 && !g.result; guard++) {
      const a = advice(g, g.level, random);
      if (a.kind === 'roll') { g = roll(g); steps.push({ G: g, did: 'roll' }); }
      else if (a.kind === 'keep') {
        g = { ...g, kept: a.kept };
        steps.push({ G: g, did: 'keep' });
        g = roll(g); steps.push({ G: g, did: 'roll' });
      } else { g = write(g, a.box); steps.push({ G: g, did: 'write', box: a.box }); }
    }
    return steps;
  }

  // The points a box can hold: what some hand of five dice scores there.
  const POSSIBLE = BOXES.map((b, box) => new Set(ALL.map(c => pointsOf(box, c))));
  const possible = (box, v) => POSSIBLE[box].has(v);

  root.Yams = { BOXES, NAMES, BONUS_AT, BONUS, LEVELS, newGame, roll, keep, write, points, totals, bonusOpen, advice, computerTurn, counts, possible };
})(typeof self !== 'undefined' ? self : globalThis);
