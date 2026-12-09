// Rules of international draughts (le jeu de dames, FMJD rules) on a 10x10 board, and the computer player.
// No DOM: the game page loads it with <script>, the computer runs it again in a Web Worker made from
// its own source (Dames.source), and the tests load it in Node.
//
// Squares are numbered 1 to 50 as in the official notation: 1 is at the top left, black starts on
// 1-20, white on 31-50, and white moves up and promotes on 1-5. A board is an array of 51 numbers:
// b[n] is 0 (empty), 1 (white man), 2 (white king), -1 (black man) or -2 (black king). b[0] is unused.
//
// A game G = { b, turn, quiet, endLeft, reps, result }:
//   turn     1 (white) or -1 (black), the side to move
//   quiet    plies in a row made only of king moves without a capture (a draw at 50)
//   endLeft  plies left before the draw of a short ending, or null (FMJD articles 6.3 and 6.4)
//   reps     how many times each position occurred since the last capture or man move
//   result   null while the game goes on, else { winner: 1 | -1 | 0, why }
//
//   Dames.newGame()          -> the opening position, white to move
//   Dames.moves(b, turn)     -> the legal moves. Each is { from, to, caps, routes }: caps lists the
//                               squares taken, sorted, and routes holds every legal way to play it,
//                               each { path: [landing squares in order], caps: [squares taken in order] }.
//                               A quiet move has one route and no caps.
//   Dames.advance(G, move)   -> the next game, with its draw counters and its result
//   Dames.think(G, opts)     -> { move, score, depth } the computer's choice for the side to move
(function factory(root) {
  'use strict';
  const WHITE = 1, BLACK = -1;

  // Row and column of a square, from the top left, as white sees the board.
  const rowOf = n => Math.floor((n - 1) / 5);
  const colOf = n => { const r = rowOf(n), k = (n - 1) % 5; return r % 2 === 0 ? 2 * k + 1 : 2 * k; };
  const sqAt = (r, c) => (r < 0 || r > 9 || c < 0 || c > 9 || (r + c) % 2 === 0) ? 0 : r * 5 + Math.floor(c / 2) + 1;

  const ROW = new Int8Array(51);
  const COL = new Int8Array(51);
  for (let n = 1; n <= 50; n++) { ROW[n] = rowOf(n); COL[n] = colOf(n); }

  // RAY[n][d]: the squares along direction d from n, nearest first.
  // d: 0 up-left, 1 up-right, 2 down-left, 3 down-right ("up" is towards row 0, where white promotes).
  const DIRS = [[-1, -1], [-1, 1], [1, -1], [1, 1]];
  const RAY = [null];
  const STEP = new Int8Array(51 * 4);
  for (let n = 1; n <= 50; n++) {
    const rays = DIRS.map(([dr, dc], d) => {
      const out = [];
      for (let r = ROW[n] + dr, c = COL[n] + dc, s; (s = sqAt(r, c)); r += dr, c += dc) out.push(s);
      STEP[n * 4 + d] = out.length ? out[0] : 0;
      return out;
    });
    RAY.push(rays);
  }
  // Typed-array rays for hot search loops.
  const RAY_I8 = [null];
  for (let n = 1; n <= 50; n++) RAY_I8.push(RAY[n].map(arr => Int8Array.from(arr)));

  // A man moves forward: white up (directions 0 and 1), black down (2 and 3).
  const FORWARD = { [WHITE]: [0, 1], [BLACK]: [2, 3] };
  const promotes = (side, n) => ROW[n] === (side === WHITE ? 0 : 9);
  // The long diagonal, from 5 to 46, and the double diagonals flanking it.
  const LONG = new Set([5, 10, 14, 19, 23, 28, 32, 37, 41, 46]);
  const IS_LONG = new Uint8Array(51);
  for (const n of LONG) IS_LONG[n] = 1;
  const IS_DOUBLE = new Uint8Array(51);
  for (const n of [1, 6, 7, 11, 12, 16, 17, 18, 21, 22, 27, 29, 33, 34, 38, 39, 40, 44, 45, 50, 4, 9, 13, 15, 20, 24, 25, 26, 30, 31, 35, 36, 42, 47]) {
    if (!IS_LONG[n]) IS_DOUBLE[n] = 1;
  }

  function startBoard() {
    const b = new Array(51).fill(0);
    for (let n = 1; n <= 20; n++) b[n] = BLACK;
    for (let n = 31; n <= 50; n++) b[n] = WHITE;
    return b;
  }

  // Every capture route of the piece on `from`. The piece leaves its square when it starts, so it may
  // pass over it or finish on it. Taken pieces stay on the board until the end: they block the way,
  // and none can be taken twice. The piece keeps its kind during the move: a man that passes over the
  // last row and goes on taking is still a man.
  function captures(b, from, out) {
    const me = b[from], side = Math.sign(me), king = Math.abs(me) === 2;
    const taken = new Uint8Array(51), path = [], caps = [];
    const cell = s => (s === from ? 0 : b[s]);
    const step = at => {
      let more = false;
      for (let d = 0; d < 4; d++) {
        const ray = RAY[at][d];
        let i = 0;
        if (king) while (i < ray.length && cell(ray[i]) === 0) i++;
        if (i >= ray.length - 1) continue;
        const v = ray[i], p = cell(v);
        if (p === 0 || Math.sign(p) === side || taken[v]) continue;
        // Landing squares: the next one for a man, every empty one beyond the piece for a king.
        for (let j = i + 1; j < ray.length && cell(ray[j]) === 0; j++) {
          more = true;
          taken[v] = 1; caps.push(v); path.push(ray[j]);
          step(ray[j]);
          taken[v] = 0; caps.pop(); path.pop();
          if (!king) break;
        }
      }
      if (!more && caps.length) out.push({ from, to: at, path: path.slice(), caps: caps.slice() });
    };
    step(from);
  }

  // The legal moves. Taking is compulsory, and the player must take the most pieces possible, whatever
  // the pieces are (a king counts as one). Routes that take the same pieces and end on the same square
  // are one move: the engine weighs it once, and the player may still take any of its routes.
  function moves(b, turn) {
    const found = [];
    for (let n = 1; n <= 50; n++) if (Math.sign(b[n]) === turn) captures(b, n, found);
    if (found.length) {
      let most = 0;
      for (const r of found) most = Math.max(most, r.caps.length);
      const byKey = new Map();
      for (const r of found) {
        if (r.caps.length !== most) continue;
        const caps = r.caps.slice().sort((x, y) => x - y);
        const k = r.from + '-' + r.to + ':' + caps.join(',');
        let m = byKey.get(k);
        if (!m) byKey.set(k, m = { from: r.from, to: r.to, caps, routes: [] });
        m.routes.push({ path: r.path, caps: r.caps });
      }
      return [...byKey.values()];
    }
    const out = [];
    const quiet = (from, to) => out.push({ from, to, caps: [], routes: [{ path: [to], caps: [] }] });
    for (let n = 1; n <= 50; n++) {
      const p = b[n];
      if (Math.sign(p) !== turn) continue;
      if (Math.abs(p) === 2) {
        for (let d = 0; d < 4; d++) for (const s of RAY[n][d]) { if (b[s]) break; quiet(n, s); }
      } else {
        for (const d of FORWARD[turn]) { const s = RAY[n][d][0]; if (s && !b[s]) quiet(n, s); }
      }
    }
    return out;
  }

  // The board after a move. A man crowns only if it ends its move on the last row.
  function apply(b, m) {
    const nb = b.slice(), p = nb[m.from], side = Math.sign(p);
    nb[m.from] = 0;
    for (const c of m.caps) nb[c] = 0;
    nb[m.to] = Math.abs(p) === 1 && promotes(side, m.to) ? 2 * side : p;
    return nb;
  }

  // A short key of a position, for repetitions: the side to move, then each square.
  const key = (b, turn) => (turn === WHITE ? 'w' : 'b') + b.slice(1).map(v => 'KMeWQ'[v + 2]).join('');

  // The draw limit of a short ending, in plies, or null. One side has a lone king, and the other has
  // three pieces with at least one king (16 moves each, or 5 when the lone king holds the long diagonal
  // alone), or one or two pieces with at least one king (5 moves each).
  function endLimit(b) {
    const w = [], k = [];
    for (let n = 1; n <= 50; n++) if (b[n] > 0) w.push(n); else if (b[n] < 0) k.push(n);
    const check = (strong, lone) => {
      if (lone.length !== 1 || Math.abs(b[lone[0]]) !== 2) return null;
      if (!strong.some(n => Math.abs(b[n]) === 2)) return null;
      if (strong.length === 3) return LONG.has(lone[0]) && !strong.some(n => LONG.has(n)) ? 10 : 32;
      if (strong.length <= 2) return 10;
      return null;
    };
    const a = check(w, k), c = check(k, w);
    return a === null ? c : c === null ? a : Math.min(a, c);
  }

  // The plies left before an ending is drawn, after a move that leads to board nb. Once the count has
  // started, a capture never stops it, even when the pieces left are no longer such an ending: the
  // original deadline stays (FMJD article 6.3). A smaller ending may bring the deadline nearer.
  function nextEnd(prev, nb) {
    const lim = endLimit(nb);
    if (prev === null) return lim;
    return lim === null ? prev - 1 : Math.min(prev - 1, lim);
  }

  function newGame() {
    const b = startBoard();
    return { b, turn: WHITE, quiet: 0, endLeft: null, reps: { [key(b, WHITE)]: 1 }, result: null };
  }

  // The game after one move: the board, the side to move, the draw counters and the result.
  // A win comes first: taking the last piece or blocking the other side on the last allowed ply wins.
  function advance(G, m) {
    const p = G.b[m.from];
    const b = apply(G.b, m), turn = -G.turn;
    const reset = m.caps.length > 0 || Math.abs(p) === 1;
    const quiet = reset ? 0 : G.quiet + 1;
    const k = key(b, turn);
    const reps = reset ? {} : Object.assign({}, G.reps);
    reps[k] = (reps[k] || 0) + 1;
    const endLeft = nextEnd(G.endLeft, b);
    let result = null;
    if (!moves(b, turn).length) result = { winner: G.turn, why: hasPieces(b, turn) ? 'blocked' : 'taken' };
    else if (reps[k] >= 3) result = { winner: 0, why: 'repeat' };
    else if (quiet >= 50) result = { winner: 0, why: 'quiet' };
    else if (endLeft !== null && endLeft <= 0) result = { winner: 0, why: 'ending' };
    return { b, turn, quiet, endLeft, reps, result };
  }
  function hasPieces(b, side) { for (let n = 1; n <= 50; n++) if (Math.sign(b[n]) === side) return true; return false; }

  /* ---------- Zobrist hashing & Transposition Table ---------- */
  const Z1 = new Uint32Array(51 * 5);
  const Z2 = new Uint32Array(51 * 5);
  let zSeed = 0x5A17C3E9;
  const nextZ = () => {
    zSeed ^= zSeed << 13; zSeed ^= zSeed >>> 17; zSeed ^= zSeed << 5;
    return zSeed >>> 0;
  };
  for (let n = 1; n <= 50; n++) {
    for (let p = 0; p < 5; p++) {
      if (p === 2) continue; // empty square = 0
      Z1[n * 5 + p] = nextZ();
      Z2[n * 5 + p] = nextZ();
    }
  }
  const Z_SIDE1 = nextZ(), Z_SIDE2 = nextZ();

  function hashBoard(b, turn) {
    let h1 = turn === BLACK ? Z_SIDE1 : 0;
    let h2 = turn === BLACK ? Z_SIDE2 : 0;
    for (let n = 1; n <= 50; n++) {
      const v = b[n];
      if (v) {
        const idx = n * 5 + (v + 2);
        h1 = (h1 ^ Z1[idx]) >>> 0;
        h2 = (h2 ^ Z2[idx]) >>> 0;
      }
    }
    return [h1, h2];
  }
  const KEY_VAL = { K: -2, M: -1, e: 0, W: 1, Q: 2 };
  function hashKeyString(str) {
    let h1 = str[0] === 'b' ? Z_SIDE1 : 0;
    let h2 = str[0] === 'b' ? Z_SIDE2 : 0;
    for (let n = 1; n <= 50; n++) {
      const v = KEY_VAL[str[n]];
      if (v) {
        const idx = n * 5 + (v + 2);
        h1 = (h1 ^ Z1[idx]) >>> 0;
        h2 = (h2 ^ Z2[idx]) >>> 0;
      }
    }
    return [h1, h2];
  }

  // 2^18 entries (~4.2 MB): fast, zero GC, persists across moves of the same eval mode.
  const TT_BITS = 18;
  const TT_SIZE = 1 << TT_BITS;
  const TT_MASK = TT_SIZE - 1;
  const TT_EXACT = 1, TT_LOWER = 2, TT_UPPER = 3;
  const ttKey1 = new Uint32Array(TT_SIZE);
  const ttKey2 = new Uint32Array(TT_SIZE);
  const ttScore = new Int32Array(TT_SIZE);
  const ttDepth = new Int8Array(TT_SIZE);
  const ttFlag = new Uint8Array(TT_SIZE);
  const ttMove = new Uint16Array(TT_SIZE);
  let ttEvalMode = -1;

  /* ---------- Curated FMJD Opening Book (4-6 plies) ----------
     Built once by replaying standard international draughts lines through the rules engine,
     so every reply is guaranteed legal and transpositions merge naturally. */
  const BOOK_LINES = [
    // 32-28 (main classical opening)
    '32-28 18-23 33-29 23x32 37x28 17-22 28x17 11x22',
    '32-28 18-23 33-29 23x32 37x28 16-21 31-26 12-18',
    '32-28 18-23 38-32 12-18 43-38 7-12',
    '32-28 18-23 34-29 23x34 40x29 17-22 28x17 11x22',
    '32-28 17-22 28x17 11x22 33-28 22x33 39x28 19-23',
    '32-28 19-23 28x19 14x23 37-32 10-14 41-37 17-21',
    '32-28 19-23 28x19 14x23 35-30 20-25 40-35 15-20',
    '32-28 16-21 31-26 18-22 38-32 12-18',
    '32-28 20-25 37-32 15-20 41-37 18-23',
    // 33-28
    '33-28 18-23 39-33 12-18 44-39 7-12',
    '33-28 18-23 39-33 20-25 31-27 15-20',
    '33-28 18-23 31-27 20-25 36-31 15-20',
    '33-28 19-23 28x19 14x23 39-33 10-14 44-39 5-10',
    // 34-29
    '34-29 19-23 40-34 14-19 45-40 10-14',
    '34-29 18-22 40-34 12-18 32-28 7-12',
    // 34-30
    '34-30 20-25 31-27 25x34 39x30 19-23 40-34 14-19',
    '34-30 19-23 40-34 14-19 45-40 10-14',
    // 31-27 & 33-29 & 32-27 & 35-30 & 31-26
    '31-27 17-21 36-31 19-23 33-28 14-19',
    '31-27 18-23 33-28 12-18 39-33 7-12',
    '33-29 19-23 39-33 14-19 44-39 10-14',
    '33-29 17-22 31-26 11-17 39-33 6-11',
    '32-27 17-22 37-32 11-17 41-37 19-23',
    '35-30 20-25 40-35 15-20 33-28 18-23',
    '31-26 19-23 36-31 14-19 33-28 17-21',
    '31-26 17-22 32-28 11-17 37-32 19-23',
  ];
  const BOOK = new Map();
  (function initBook() {
    for (const line of BOOK_LINES) {
      let b = startBoard(), turn = WHITE;
      for (const tok of line.split(' ')) {
        const parts = tok.split(/[-x]/).map(Number);
        const from = parts[0], to = parts[parts.length - 1];
        const ms = moves(b, turn);
        const m = ms.find(x => x.from === from && x.to === to);
        if (!m) break;
        const k = key(b, turn);
        let list = BOOK.get(k);
        if (!list) BOOK.set(k, list = []);
        const tag = from + '-' + to;
        if (!list.includes(tag)) list.push(tag);
        b = apply(b, m);
        turn = -turn;
      }
    }
  })();

  /* ---------- Evaluation ---------- */
  const MAN = 100, KING = 325, WIN = 100000;
  // Simple evaluation (used for Facile and Moyen so progression is well spaced).
  const ADV_SIMPLE = [0, 2, 4, 6, 9, 12, 16, 22, 30, 0];
  function evalSimple(b, turn) {
    let s = 0, wk = 0, bk = 0, wm = 0, bm = 0;
    for (let n = 1; n <= 50; n++) {
      const v = b[n];
      if (!v) continue;
      const r = ROW[n], c = COL[n];
      const centre = c >= 2 && c <= 7 && r >= 2 && r <= 7 ? 4 : 0;
      if (v === 1) { wm++; s += MAN + ADV_SIMPLE[9 - r] + centre + (c === 0 || c === 9 ? -3 : 0); }
      else if (v === -1) { bm++; s -= MAN + ADV_SIMPLE[r] + centre + (c === 0 || c === 9 ? -3 : 0); }
      else if (v === 2) { wk++; s += KING + (IS_LONG[n] ? 12 : 0); }
      else { bk++; s -= KING + (IS_LONG[n] ? 12 : 0); }
    }
    if (!bk) { if (b[46] === 1) s += 6; if (b[48] === 1) s += 6; if (b[50] === 1) s += 6; }
    if (!wk) { if (b[1] === -1) s -= 6; if (b[3] === -1) s -= 6; if (b[5] === -1) s -= 6; }
    const wt = wm + 3 * wk, bt = bm + 3 * bk;
    if (wt !== bt) s += (wt > bt ? 1 : -1) * (40 - (wt + bt)) * 2;
    return turn === WHITE ? s : -s;
  }

  // Precomputed tapered piece-square tables for white men (mirrored 51 - n for black).
  const MAN_MG = new Int16Array(51);
  const MAN_EG = new Int16Array(51);
  const ADV_MG = [0, 3, 7, 11, 15, 19, 23, 28, 36, 0];
  const ADV_EG = [0, 4, 9, 16, 25, 37, 52, 70, 94, 0];
  for (let n = 1; n <= 50; n++) {
    const r = ROW[n], c = COL[n], adv = 9 - r;
    const edge = (c === 0 || c === 9) ? -7 : (c === 1 || c === 8) ? -1 : 0;
    const centerMG = (c >= 3 && c <= 6 && r >= 3 && r <= 6) ? 10 : (c >= 2 && c <= 7 && r >= 2 && r <= 7) ? 5 : 0;
    const centerEG = (c >= 2 && c <= 7 && r >= 2 && r <= 7) ? 3 : 0;
    MAN_MG[n] = ADV_MG[adv] + centerMG + edge;
    MAN_EG[n] = ADV_EG[adv] + centerEG + (c === 0 || c === 9 ? -2 : 0);
  }
  // Precompute runaway-cone masks for white men (rows 1..5) and black men (rows 4..8).
  // A white man at `n` (row r) is a clear runaway if no black man sits in rows [0..r-1] within |col - c| <= r - row + 1.
  const CONE_W = new Array(51);
  const CONE_B = new Array(51);
  for (let n = 1; n <= 50; n++) {
    const r = ROW[n], c = COL[n];
    if (r >= 1 && r <= 5) {
      const sqs = [];
      for (let m = 1; m <= 50; m++) {
        const rm = ROW[m], cm = COL[m];
        if (rm < r && Math.abs(cm - c) <= (r - rm) + 1) sqs.push(m);
      }
      CONE_W[n] = Int8Array.from(sqs);
    }
    if (r >= 4 && r <= 8) {
      const sqs = [];
      for (let m = 1; m <= 50; m++) {
        const rm = ROW[m], cm = COL[m];
        if (rm > r && Math.abs(cm - c) <= (rm - r) + 1) sqs.push(m);
      }
      CONE_B[n] = Int8Array.from(sqs);
    }
  }

  // Upgraded tapered international draughts evaluation (for Difficile & public Dames.evaluate).
  function evaluate(b, turn) {
    let mg = 0, eg = 0;
    let wm = 0, wk = 0, bm = 0, bk = 0;
    let wLeft = 0, wRight = 0, bLeft = 0, bRight = 0;
    let wkSq1 = 0, wkSq2 = 0, bkSq1 = 0, bkSq2 = 0;
    let wAnySq = 0, bAnySq = 0;
    let wLongK = 0, bLongK = 0;

    for (let n = 1; n <= 50; n++) {
      const v = b[n];
      if (!v) continue;
      const c = COL[n];
      if (v === 1) {
        wm++; wAnySq = n;
        if (c < 5) wLeft++; else wRight++;
        mg += MAN + MAN_MG[n];
        eg += MAN + MAN_EG[n];
        // Rear diagonal support (connected formations / pyramids).
        const s2 = STEP[n * 4 + 2], s3 = STEP[n * 4 + 3];
        const sup = (s2 && b[s2] === 1 ? 1 : 0) + (s3 && b[s3] === 1 ? 1 : 0);
        if (sup === 2) { mg += 9; eg += 3; }
        else if (sup === 1) { mg += 5; eg += 2; }
        else if (ROW[n] < 8) { mg -= 3; }
        // Forward mobility: penalize locked/immobile men.
        const f0 = STEP[n * 4], f1 = STEP[n * 4 + 1];
        const mob = (f0 && b[f0] === 0 ? 1 : 0) + (f1 && b[f1] === 0 ? 1 : 0);
        if (mob === 0) { mg -= 6; eg -= 8; }
        else if (ROW[n] === 1) { mg += 26; eg += 36; } // one step from crowning
      } else if (v === -1) {
        bm++; bAnySq = n;
        if (c < 5) bLeft++; else bRight++;
        const mir = 51 - n;
        mg -= MAN + MAN_MG[mir];
        eg -= MAN + MAN_EG[mir];
        const s0 = STEP[n * 4], s1 = STEP[n * 4 + 1];
        const sup = (s0 && b[s0] === -1 ? 1 : 0) + (s1 && b[s1] === -1 ? 1 : 0);
        if (sup === 2) { mg -= 9; eg -= 3; }
        else if (sup === 1) { mg -= 5; eg -= 2; }
        else if (ROW[n] > 1) { mg += 3; }
        const f2 = STEP[n * 4 + 2], f3 = STEP[n * 4 + 3];
        const mob = (f2 && b[f2] === 0 ? 1 : 0) + (f3 && b[f3] === 0 ? 1 : 0);
        if (mob === 0) { mg += 6; eg += 8; }
        else if (ROW[n] === 8) { mg -= 26; eg -= 36; }
      } else if (v === 2) {
        wk++; wAnySq = n;
        if (!wkSq1) wkSq1 = n; else if (!wkSq2) wkSq2 = n;
        const onL = IS_LONG[n];
        if (onL) wLongK = 1;
        mg += KING + (onL ? 16 : IS_DOUBLE[n] ? 6 : 0);
        eg += KING + 25 + (onL ? 24 : IS_DOUBLE[n] ? 10 : 0);
        // King mobility & trapped-king penalty.
        let kmob = 0;
        const base = n * 4;
        if (STEP[base] && b[STEP[base]] === 0) kmob++;
        if (STEP[base + 1] && b[STEP[base + 1]] === 0) kmob++;
        if (STEP[base + 2] && b[STEP[base + 2]] === 0) kmob++;
        if (STEP[base + 3] && b[STEP[base + 3]] === 0) kmob++;
        if (kmob === 0) { mg -= 42; eg -= 50; }
        else if (kmob === 1) { mg -= 14; eg -= 18; }
      } else {
        bk++; bAnySq = n;
        if (!bkSq1) bkSq1 = n; else if (!bkSq2) bkSq2 = n;
        const onL = IS_LONG[n];
        if (onL) bLongK = 1;
        mg -= KING + (onL ? 16 : IS_DOUBLE[n] ? 6 : 0);
        eg -= KING + 25 + (onL ? 24 : IS_DOUBLE[n] ? 10 : 0);
        let kmob = 0;
        const base = n * 4;
        if (STEP[base] && b[STEP[base]] === 0) kmob++;
        if (STEP[base + 1] && b[STEP[base + 1]] === 0) kmob++;
        if (STEP[base + 2] && b[STEP[base + 2]] === 0) kmob++;
        if (STEP[base + 3] && b[STEP[base + 3]] === 0) kmob++;
        if (kmob === 0) { mg += 42; eg += 50; }
        else if (kmob === 1) { mg += 14; eg += 18; }
      }
    }

    // Back-row integrity & pion d'or (48 for white, 3 for black) while opponent has no king.
    if (!bk) {
      let wBack = 0;
      if (b[46] === 1) { mg += 4; wBack++; }
      if (b[47] === 1) { mg += 9; wBack++; }
      if (b[48] === 1) { mg += 16; wBack++; } // pion d'or
      if (b[49] === 1) { mg += 9; wBack++; }
      if (b[50] === 1) { mg += 4; wBack++; }
      if (wBack >= 3) mg += 8;
      if (b[47] === 1 && b[48] === 1 && b[49] === 1) mg += 6;
    }
    if (!wk) {
      let bBack = 0;
      if (b[1] === -1) { mg -= 4; bBack++; }
      if (b[2] === -1) { mg -= 9; bBack++; }
      if (b[3] === -1) { mg -= 16; bBack++; } // pion d'or
      if (b[4] === -1) { mg -= 9; bBack++; }
      if (b[5] === -1) { mg -= 4; bBack++; }
      if (bBack >= 3) mg -= 8;
      if (b[2] === -1 && b[3] === -1 && b[4] === -1) mg -= 6;
    }

    // Wing balance in middlegame (penalize heavily lopsided flanks).
    if (wm >= 5) {
      const wd = Math.abs(wLeft - wRight);
      if (wd >= 3) mg -= Math.min(36, (wd - 2) * (wd - 2) * 5);
    }
    if (bm >= 5) {
      const bd = Math.abs(bLeft - bRight);
      if (bd >= 3) mg += Math.min(36, (bd - 2) * (bd - 2) * 5);
    }

    // Runaway passed-man (breakthrough) detection when opponent has no king.
    if (!bk && wm > 0 && wm + bm <= 24) {
      for (let n = 6; n <= 30; n++) {
        if (b[n] !== 1) continue;
        const cone = CONE_W[n];
        let clear = true;
        for (let i = 0; i < cone.length; i++) {
          if (b[cone[i]] < 0) { clear = false; break; }
        }
        if (clear) {
          const bonus = 75 + (5 - ROW[n]) * 26;
          mg += bonus >> 1;
          eg += bonus;
        }
      }
    }
    if (!wk && bm > 0 && wm + bm <= 24) {
      for (let n = 21; n <= 45; n++) {
        if (b[n] !== -1) continue;
        const cone = CONE_B[n];
        let clear = true;
        for (let i = 0; i < cone.length; i++) {
          if (b[cone[i]] > 0) { clear = false; break; }
        }
        if (clear) {
          const bonus = 75 + (ROW[n] - 4) * 26;
          mg -= bonus >> 1;
          eg -= bonus;
        }
      }
    }

    // Material simplification & endgame mop-up (driving/opposition for 3K vs 1K, K+M vs M, etc.).
    const wt = wm + 3 * wk, bt = bm + 3 * bk;
    const totalMat = wt + bt;
    if (wt !== bt) {
      const trade = (40 - Math.min(40, totalMat)) * 2;
      if (wt > bt) { mg += trade; eg += trade + 10; }
      else { mg -= trade; eg -= trade + 10; }
    }
    const pieces = wm + wk + bm + bk;
    if (pieces <= 8) {
      if (wt > bt + 1 && wk > 0 && (bm + bk) <= 2 && bAnySq) {
        // Drive weaker side off the long diagonal and close king distance.
        if (bk === 1 && !bLongK) eg += 35;
        if (wLongK) eg += 22;
        const er = ROW[bAnySq], ec = COL[bAnySq];
        const edgePush = Math.max(Math.abs(er * 2 - 9), Math.abs(ec * 2 - 9));
        eg += edgePush * 3;
        if (wkSq1) {
          const d1 = Math.abs(ROW[wkSq1] - er) + Math.abs(COL[wkSq1] - ec);
          eg += (14 - d1) * 3;
        }
        if (wkSq2) {
          const d2 = Math.abs(ROW[wkSq2] - er) + Math.abs(COL[wkSq2] - ec);
          eg += (14 - d2) * 2;
        }
      } else if (bt > wt + 1 && bk > 0 && (wm + wk) <= 2 && wAnySq) {
        if (wk === 1 && !wLongK) eg -= 35;
        if (bLongK) eg -= 22;
        const er = ROW[wAnySq], ec = COL[wAnySq];
        const edgePush = Math.max(Math.abs(er * 2 - 9), Math.abs(ec * 2 - 9));
        eg -= edgePush * 3;
        if (bkSq1) {
          const d1 = Math.abs(ROW[bkSq1] - er) + Math.abs(COL[bkSq1] - ec);
          eg -= (14 - d1) * 3;
        }
        if (bkSq2) {
          const d2 = Math.abs(ROW[bkSq2] - er) + Math.abs(COL[bkSq2] - ec);
          eg -= (14 - d2) * 2;
        }
      }
    }

    // Taper between middlegame and endgame based on remaining pieces.
    const mgW = Math.min(32, wm + bm + 2 * (wk + bk));
    const s = ((mg * mgW + eg * (32 - mgW)) >> 5);
    return turn === WHITE ? s : -s;
  }

  /* ---------- Fast Search Engine (Make/Unmake + Zobrist TT + PVS) ---------- */
  const MAX_PLY = 64;
  const MAX_MV = 192;
  const mvCode = new Uint16Array(MAX_PLY * MAX_MV);
  const mvCapStart = new Int32Array(MAX_PLY * MAX_MV);
  const mvCapLen = new Uint8Array(MAX_PLY * MAX_MV);
  const mvScore = new Int32Array(MAX_PLY * MAX_MV);
  const capLoArr = new Int32Array(MAX_MV);
  const capHiArr = new Int32Array(MAX_MV);
  const capPool = new Int8Array(MAX_PLY * 256);
  const takenMark = new Uint8Array(51);
  const tmpCaps = new Int8Array(24);
  const pathH1 = new Uint32Array(MAX_PLY + 8);
  const pathH2 = new Uint32Array(MAX_PLY + 8);
  const killer1 = new Uint16Array(MAX_PLY);
  const killer2 = new Uint16Array(MAX_PLY);
  const history = [new Int32Array(51 * 51), new Int32Array(51 * 51)];
  const savedCapPieces = new Int8Array(MAX_PLY * 20);

  // Fast endLimit check using piece counts: returns null unless one side has a lone king
  // and the other side has 1..3 pieces including at least one king.
  function fastEndLimit(b, wm, wk, bm, bk) {
    const wt = wm + wk, bt = bm + bk;
    if (bt === 1 && bk === 1 && wt <= 3 && wk >= 1) {
      if (wt <= 2) return 10;
      let loneLong = false, strongLong = false;
      for (let n = 1; n <= 50; n++) {
        const v = b[n];
        if (v === -2) loneLong = IS_LONG[n] === 1;
        else if (v > 0 && IS_LONG[n]) strongLong = true;
      }
      return loneLong && !strongLong ? 10 : 32;
    }
    if (wt === 1 && wk === 1 && bt <= 3 && bk >= 1) {
      if (bt <= 2) return 10;
      let loneLong = false, strongLong = false;
      for (let n = 1; n <= 50; n++) {
        const v = b[n];
        if (v === 2) loneLong = IS_LONG[n] === 1;
        else if (v < 0 && IS_LONG[n]) strongLong = true;
      }
      return loneLong && !strongLong ? 10 : 32;
    }
    return null;
  }

  // Generate legal moves at `ply` into mvCode[base..base+count-1].
  // When `capsOnly` is true (leaf quiescence): generates captures if any; otherwise returns
  // genCount = 1 as soon as ANY quiet move exists (0 if blocked/lost), skipping full quiet movegen.
  let genCount = 0, genForced = false, genPoolTop = 0;
  let _b = null, _turn = 1, _king = false, _from = 0, _base = 0, _maxCap = 0, _count = 0, _poolTop = 0, _poolBase = 0;

  function capDfs(at, len, lo, hi) {
    let more = false;
    const rays = RAY_I8[at];
    for (let d = 0; d < 4; d++) {
      const ray = rays[d];
      const rlen = ray.length;
      if (rlen < 2) continue;
      let i = 0;
      if (_king) while (i < rlen && _b[ray[i]] === 0) i++;
      if (i >= rlen - 1) continue;
      const v = ray[i], p = _b[v];
      if (p === 0 || (_turn === 1 ? p > 0 : p < 0) || takenMark[v]) continue;
      const nlo = v <= 25 ? (lo | (1 << (v - 1))) : lo;
      const nhi = v > 25 ? (hi | (1 << (v - 26))) : hi;
      for (let j = i + 1; j < rlen && _b[ray[j]] === 0; j++) {
        more = true;
        takenMark[v] = 1;
        tmpCaps[len] = v;
        capDfs(ray[j], len + 1, nlo, nhi);
        takenMark[v] = 0;
        if (!_king) break;
      }
    }
    if (!more && len > 0) {
      if (len < _maxCap) return;
      if (len > _maxCap) {
        _maxCap = len;
        _count = 0;
        _poolTop = _poolBase;
      }
      const code = _from | (at << 6) | ((len & 15) << 12);
      for (let k = 0; k < _count; k++) {
        if (mvCode[_base + k] === code && capLoArr[k] === lo && capHiArr[k] === hi) return;
      }
      const slot = _base + _count;
      mvCode[slot] = code;
      mvCapStart[slot] = _poolTop;
      mvCapLen[slot] = len;
      capLoArr[_count] = lo;
      capHiArr[_count] = hi;
      for (let k = 0; k < len; k++) capPool[_poolTop++] = tmpCaps[k];
      _count++;
    }
  }

  function genMoves(b, turn, ply, poolBase, capsOnly) {
    _b = b; _turn = turn; _base = ply * MAX_MV;
    _count = 0; _maxCap = 0; _poolTop = poolBase; _poolBase = poolBase;

    // 1. Check captures first (compulsory, maximum count).
    for (let from = 1; from <= 50; from++) {
      const me = b[from];
      if (me === 0 || (turn === 1 ? me < 0 : me > 0)) continue;
      const king = me === 2 || me === -2;
      if (!king) {
        let canCap = false;
        const sb = from * 4;
        for (let d = 0; d < 4; d++) {
          const v = STEP[sb + d];
          if (v && (turn === 1 ? b[v] < 0 : b[v] > 0)) {
            const land = STEP[v * 4 + d];
            if (land && b[land] === 0) { canCap = true; break; }
          }
        }
        if (!canCap) continue;
      }
      _from = from;
      _king = king;
      b[from] = 0;
      capDfs(from, 0, 0, 0);
      b[from] = me;
    }

    if (_count > 0) {
      genCount = _count;
      genForced = true;
      genPoolTop = _poolTop;
      return;
    }

    // 2. No captures: if capsOnly, just test whether at least one quiet move exists.
    const d0 = turn === 1 ? 0 : 2;
    const d1 = d0 + 1;
    if (capsOnly) {
      for (let from = 1; from <= 50; from++) {
        const me = b[from];
        if (me === 0 || (turn === 1 ? me < 0 : me > 0)) continue;
        if (me === 2 || me === -2) {
          const sb = from * 4;
          if ((STEP[sb] && b[STEP[sb]] === 0) || (STEP[sb + 1] && b[STEP[sb + 1]] === 0)
            || (STEP[sb + 2] && b[STEP[sb + 2]] === 0) || (STEP[sb + 3] && b[STEP[sb + 3]] === 0)) {
            genCount = 1; genForced = false; genPoolTop = poolBase; return;
          }
        } else {
          const s0 = STEP[from * 4 + d0], s1 = STEP[from * 4 + d1];
          if ((s0 && b[s0] === 0) || (s1 && b[s1] === 0)) {
            genCount = 1; genForced = false; genPoolTop = poolBase; return;
          }
        }
      }
      genCount = 0; genForced = false; genPoolTop = poolBase;
      return;
    }

    // 3. Full quiet move generation.
    const base = _base;
    let count = 0;
    for (let from = 1; from <= 50; from++) {
      const me = b[from];
      if (me === 0 || (turn === 1 ? me < 0 : me > 0)) continue;
      if (me === 2 || me === -2) {
        const rays = RAY_I8[from];
        for (let d = 0; d < 4; d++) {
          const ray = rays[d];
          for (let k = 0, rlen = ray.length; k < rlen; k++) {
            const to = ray[k];
            if (b[to] !== 0) break;
            const slot = base + count++;
            mvCode[slot] = from | (to << 6);
            mvCapLen[slot] = 0;
          }
        }
      } else {
        const s0 = STEP[from * 4 + d0];
        if (s0 && b[s0] === 0) {
          const slot = base + count++;
          mvCode[slot] = from | (s0 << 6);
          mvCapLen[slot] = 0;
        }
        const s1 = STEP[from * 4 + d1];
        if (s1 && b[s1] === 0) {
          const slot = base + count++;
          mvCode[slot] = from | (s1 << 6);
          mvCapLen[slot] = 0;
        }
      }
    }
    genCount = count;
    genForced = false;
    genPoolTop = poolBase;
  }

  // Root move ordering helper (for public move objects).
  function orderRoot(b, ms, first) {
    const score = m => {
      if (first && m.from === first.from && m.to === first.to && m.caps.length === first.caps.length && m.caps.every((c, i) => c === first.caps[i])) return 1e6;
      const p = b[m.from];
      let s = m.caps.length * 1000;
      for (const c of m.caps) if (Math.abs(b[c]) === 2) s += 300;
      if (Math.abs(p) === 1 && promotes(Math.sign(p), m.to)) s += 500;
      if (Math.abs(p) === 1) s += 10;
      return s;
    };
    return ms.map(m => [score(m), m]).sort((x, y) => y[0] - x[0]).map(x => x[1]);
  }

  // opts: { time (ms), depth (most plies), only (keys "from-to:caps" of the moves allowed),
  //         spread (Facile: points within which a weaker move may be chosen), chance (how often it is),
  //         random (a function; Math.random by default), simple (use simpler eval), book (use FMJD opening book) }
  function think(G, opts = {}) {
    const rnd = opts.random || Math.random;
    const time = opts.time || 500, maxDepth = opts.depth || 30;
    const deadline = Date.now() + time;
    let root = moves(G.b, G.turn);
    // The hint during a capture: only the moves that follow the landings already clicked.
    if (opts.only) root = root.filter(m => opts.only.includes(m.from + '-' + m.to + ':' + m.caps.join(',')));
    if (!root.length) return null;
    if (root.length === 1) return { move: root[0], score: 0, depth: 0 };

    // Curated FMJD opening book for Difficile (skipped when restricted by `only`).
    if (opts.book && !opts.only) {
      const bookTags = BOOK.get(key(G.b, G.turn));
      if (bookTags && bookTags.length) {
        const choices = root.filter(m => bookTags.includes(m.from + '-' + m.to));
        if (choices.length) {
          const pick = choices[Math.floor(rnd() * choices.length)];
          return { move: pick, score: 0, depth: 0 };
        }
      }
    }

    // Ties at the root are broken at random, so two games do not repeat.
    for (let i = root.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [root[i], root[j]] = [root[j], root[i]]; }

    const simple = !!opts.simple;
    const evalMode = simple ? 0 : 1;
    if (ttEvalMode !== evalMode) {
      ttFlag.fill(0);
      ttEvalMode = evalMode;
    }
    killer1.fill(0);
    killer2.fill(0);
    history[0].fill(0);
    history[1].fill(0);

    // Precompute repetition hashes from game history (positions already seen >= 2 times draw immediately).
    const rep2H1 = [], rep2H2 = [];
    if (G.reps) {
      for (const k in G.reps) {
        if (G.reps[k] >= 2) {
          const [rh1, rh2] = hashKeyString(k);
          rep2H1.push(rh1);
          rep2H2.push(rh2);
        }
      }
    }
    const hasRep2 = rep2H1.length > 0;

    // Single mutable Int8Array board & incremental state for the search.
    const sb = new Int8Array(51);
    let wm = 0, wk = 0, bm = 0, bk = 0;
    for (let n = 1; n <= 50; n++) {
      const v = G.b[n];
      sb[n] = v;
      if (v === 1) wm++; else if (v === 2) wk++; else if (v === -1) bm++; else if (v === -2) bk++;
    }
    let [sh1, sh2] = hashBoard(sb, G.turn);
    const evalFn = simple ? evalSimple : evaluate;

    let nodes = 0;
    const STOP = {};

    function search(turn, depth, alpha, beta, ply, quiet, endLeft, ext, poolBase) {
      if ((++nodes & 2047) === 0 && Date.now() > deadline) throw STOP;

      // Repetition & draw checks (only check repetitions when quiet > 0).
      if (ply > 0) {
        if (quiet >= 50 || (endLeft !== null && endLeft <= 0)) return 0;
        if (quiet > 0) {
          const minI = Math.max(0, ply - quiet);
          for (let i = ply - 2; i >= minI; i -= 2) {
            if (pathH1[i] === sh1 && pathH2[i] === sh2) return 0;
          }
          if (hasRep2) {
            for (let i = 0; i < rep2H1.length; i++) {
              if (rep2H1[i] === sh1 && rep2H2[i] === sh2) return 0;
            }
          }
        }
      }

      const origAlpha = alpha;
      const useTTScore = endLeft === null && quiet < 16;
      const ttIdx = sh1 & TT_MASK;
      let ttBest = 0;
      if (ttFlag[ttIdx] !== 0 && ttKey1[ttIdx] === sh1 && ttKey2[ttIdx] === sh2) {
        ttBest = ttMove[ttIdx];
        if (useTTScore && ttDepth[ttIdx] >= depth && (beta - alpha <= 1 || ttFlag[ttIdx] === TT_EXACT)) {
          let s = ttScore[ttIdx];
          if (s > WIN - 500) s -= ply;
          else if (s < -WIN + 500) s += ply;
          const fl = ttFlag[ttIdx];
          if (fl === TT_EXACT) return s;
          if (fl === TT_LOWER && s >= beta) return s;
          if (fl === TT_UPPER && s <= alpha) return s;
        }
      }

      if (ply >= MAX_PLY - 1) return evalFn(sb, turn);

      genMoves(sb, turn, ply, poolBase, depth <= 0);
      const count = genCount;
      const forced = genForced;
      const nextPool = genPoolTop;

      if (count === 0) return -WIN + ply;
      if (depth <= 0 && (!forced || ext >= 12)) return evalFn(sb, turn);

      const pvNode = (beta - alpha) > 1;
      // Safe Reverse Futility Pruning on quiet non-PV shallow nodes.
      if (!pvNode && !forced && depth <= 2 && Math.abs(beta) < WIN - 1000) {
        const se = evalFn(sb, turn);
        if (se - 140 * depth >= beta) return se;
      }

      // Score moves for on-the-fly selection sort (zero allocations).
      const base = ply * MAX_MV;
      const k1 = killer1[ply], k2 = killer2[ply];
      const hist = history[turn === 1 ? 0 : 1];
      for (let i = 0; i < count; i++) {
        const slot = base + i;
        const code = mvCode[slot];
        if (code === ttBest) { mvScore[slot] = 1000000; continue; }
        const from = code & 63, to = (code >> 6) & 63;
        const clen = mvCapLen[slot];
        let sc = 0;
        if (clen > 0) {
          sc = 500000 + clen * 1000;
          const cs = mvCapStart[slot];
          for (let c = 0; c < clen; c++) {
            const cv = sb[capPool[cs + c]];
            if (cv === 2 || cv === -2) sc += 300;
          }
          if ((sb[from] === 1 && ROW[to] === 0) || (sb[from] === -1 && ROW[to] === 9)) sc += 500;
        } else {
          const p = sb[from];
          if ((p === 1 && ROW[to] === 0) || (p === -1 && ROW[to] === 9)) sc = 200000;
          else if (code === k1) sc = 100000;
          else if (code === k2) sc = 90000;
          else sc = hist[from * 51 + to] + (p === 1 ? (9 - ROW[to]) * 2 : p === -1 ? ROW[to] * 2 : 0);
        }
        mvScore[slot] = sc;
      }

      pathH1[ply] = sh1;
      pathH2[ply] = sh2;

      const nextDepth = depth > 0 ? depth - 1 : 0;
      const nextExt = depth > 0 ? ext : ext + 1;

      let best = -WIN * 2;
      let bestCode = mvCode[base];
      const capSaveBase = ply * 20;

      for (let i = 0; i < count; i++) {
        // Pick best remaining move into slot base + i.
        let bi = i, bs = mvScore[base + i];
        for (let j = i + 1; j < count; j++) {
          const sj = mvScore[base + j];
          if (sj > bs) { bs = sj; bi = j; }
        }
        if (bi !== i) {
          const si = base + i, sbj = base + bi;
          const tc = mvCode[si]; mvCode[si] = mvCode[sbj]; mvCode[sbj] = tc;
          const ts = mvCapStart[si]; mvCapStart[si] = mvCapStart[sbj]; mvCapStart[sbj] = ts;
          const tl = mvCapLen[si]; mvCapLen[si] = mvCapLen[sbj]; mvCapLen[sbj] = tl;
          mvScore[sbj] = mvScore[si];
        }

        const slot = base + i;
        const code = mvCode[slot];
        const from = code & 63, to = (code >> 6) & 63;
        const clen = mvCapLen[slot], cstart = mvCapStart[slot];

        // Make move incrementally on sb, Zobrist hash, and piece counts.
        const oldPiece = sb[from];
        const isMan = oldPiece === 1 || oldPiece === -1;
        const newPiece = isMan && (turn === 1 ? ROW[to] === 0 : ROW[to] === 9) ? 2 * turn : oldPiece;
        const prevH1 = sh1, prevH2 = sh2;
        const prevWm = wm, prevWk = wk, prevBm = bm, prevBk = bk;

        let zIdx = from * 5 + (oldPiece + 2);
        sh1 = (sh1 ^ Z1[zIdx] ^ Z_SIDE1) >>> 0;
        sh2 = (sh2 ^ Z2[zIdx] ^ Z_SIDE2) >>> 0;
        sb[from] = 0;

        for (let c = 0; c < clen; c++) {
          const csq = capPool[cstart + c];
          const cp = sb[csq];
          savedCapPieces[capSaveBase + c] = cp;
          sb[csq] = 0;
          zIdx = csq * 5 + (cp + 2);
          sh1 = (sh1 ^ Z1[zIdx]) >>> 0;
          sh2 = (sh2 ^ Z2[zIdx]) >>> 0;
          if (cp === 1) wm--; else if (cp === 2) wk--; else if (cp === -1) bm--; else bk--;
        }

        sb[to] = newPiece;
        zIdx = to * 5 + (newPiece + 2);
        sh1 = (sh1 ^ Z1[zIdx]) >>> 0;
        sh2 = (sh2 ^ Z2[zIdx]) >>> 0;
        if (newPiece !== oldPiece) {
          if (turn === 1) { wm--; wk++; } else { bm--; bk++; }
        }

        const reset = clen > 0 || isMan;
        const nq = reset ? 0 : quiet + 1;
        let nel = endLeft;
        if (wm + wk <= 3 || bm + bk <= 3) {
          const lim = fastEndLimit(sb, wm, wk, bm, bk);
          nel = endLeft === null ? lim : (lim === null ? endLeft - 1 : Math.min(endLeft - 1, lim));
        } else if (endLeft !== null) {
          nel = endLeft - 1;
        }

        // Principal Variation Search (PVS) with Late Move Reductions (LMR) on quiet late moves.
        let v;
        if (i === 0) {
          v = -search(-turn, nextDepth, -beta, -alpha, ply + 1, nq, nel, nextExt, nextPool);
        } else {
          let r = 0;
          if (!forced && depth >= 3 && i >= 3 && newPiece === oldPiece && code !== k1 && code !== k2) {
            r = (i >= 6 && depth >= 5) ? 2 : 1;
          }
          v = -search(-turn, nextDepth - r, -alpha - 1, -alpha, ply + 1, nq, nel, nextExt, nextPool);
          if (r > 0 && v > alpha) {
            v = -search(-turn, nextDepth, -alpha - 1, -alpha, ply + 1, nq, nel, nextExt, nextPool);
          }
          if (v > alpha && v < beta) {
            v = -search(-turn, nextDepth, -beta, -alpha, ply + 1, nq, nel, nextExt, nextPool);
          }
        }

        // Unmake move (order matters when to === from!).
        sb[to] = 0;
        for (let c = 0; c < clen; c++) {
          sb[capPool[cstart + c]] = savedCapPieces[capSaveBase + c];
        }
        sb[from] = oldPiece;
        sh1 = prevH1; sh2 = prevH2;
        wm = prevWm; wk = prevWk; bm = prevBm; bk = prevBk;

        if (v > best) {
          best = v;
          bestCode = code;
        }
        if (v > alpha) {
          alpha = v;
          if (alpha >= beta) {
            // Update killer & history heuristics for quiet cutoffs.
            if (clen === 0) {
              if (killer1[ply] !== code) {
                killer2[ply] = killer1[ply];
                killer1[ply] = code;
              }
              const hIdx = from * 51 + to;
              hist[hIdx] = Math.min(40000, hist[hIdx] + depth * depth);
            }
            break;
          }
        }
      }

      // Store in Transposition Table.
      if (useTTScore && (ttFlag[ttIdx] === 0 || depth >= ttDepth[ttIdx] - 1)) {
        ttKey1[ttIdx] = sh1;
        ttKey2[ttIdx] = sh2;
        let st = best;
        if (st > WIN - 500) st += ply;
        else if (st < -WIN + 500) st -= ply;
        ttScore[ttIdx] = st;
        ttDepth[ttIdx] = depth;
        ttMove[ttIdx] = bestCode;
        ttFlag[ttIdx] = best <= origAlpha ? TT_UPPER : best >= beta ? TT_LOWER : TT_EXACT;
      }
      return best;
    }

    // Score one root move m using make/unmake on sb.
    const rootScore = (m, depth, alpha, beta) => {
      const from = m.from, to = m.to, caps = m.caps, clen = caps.length;
      const oldPiece = sb[from];
      const isMan = oldPiece === 1 || oldPiece === -1;
      const newPiece = isMan && (G.turn === 1 ? ROW[to] === 0 : ROW[to] === 9) ? 2 * G.turn : oldPiece;
      const prevH1 = sh1, prevH2 = sh2;
      const prevWm = wm, prevWk = wk, prevBm = bm, prevBk = bk;
      const capSaved = [];

      pathH1[0] = sh1;
      pathH2[0] = sh2;

      let zIdx = from * 5 + (oldPiece + 2);
      sh1 = (sh1 ^ Z1[zIdx] ^ Z_SIDE1) >>> 0;
      sh2 = (sh2 ^ Z2[zIdx] ^ Z_SIDE2) >>> 0;
      sb[from] = 0;

      for (let c = 0; c < clen; c++) {
        const csq = caps[c], cp = sb[csq];
        capSaved.push(cp);
        sb[csq] = 0;
        zIdx = csq * 5 + (cp + 2);
        sh1 = (sh1 ^ Z1[zIdx]) >>> 0;
        sh2 = (sh2 ^ Z2[zIdx]) >>> 0;
        if (cp === 1) wm--; else if (cp === 2) wk--; else if (cp === -1) bm--; else bk--;
      }

      sb[to] = newPiece;
      zIdx = to * 5 + (newPiece + 2);
      sh1 = (sh1 ^ Z1[zIdx]) >>> 0;
      sh2 = (sh2 ^ Z2[zIdx]) >>> 0;
      if (newPiece !== oldPiece) {
        if (G.turn === 1) { wm--; wk++; } else { bm--; bk++; }
      }

      const reset = clen > 0 || isMan;
      const nq = reset ? 0 : G.quiet + 1;
      let nel = G.endLeft;
      if (wm + wk <= 3 || bm + bk <= 3) {
        const lim = fastEndLimit(sb, wm, wk, bm, bk);
        nel = G.endLeft === null ? lim : (lim === null ? G.endLeft - 1 : Math.min(G.endLeft - 1, lim));
      } else if (G.endLeft !== null) {
        nel = G.endLeft - 1;
      }

      let v;
      try {
        // Check immediate draw by 3-fold repetition from game history.
        let repDraw = false;
        if (!reset && hasRep2) {
          for (let i = 0; i < rep2H1.length; i++) {
            if (rep2H1[i] === sh1 && rep2H2[i] === sh2) { repDraw = true; break; }
          }
        }
        if (repDraw) {
          v = 0;
        } else {
          // Check immediate win (opponent has no legal moves).
          genMoves(sb, -G.turn, 1, 0, true);
          if (genCount === 0) v = WIN;
          else v = -search(-G.turn, depth - 1, -beta, -alpha, 1, nq, nel, 0, 0);
        }
      } finally {
        sb[to] = 0;
        for (let c = 0; c < clen; c++) sb[caps[c]] = capSaved[c];
        sb[from] = oldPiece;
        sh1 = prevH1; sh2 = prevH2;
        wm = prevWm; wk = prevWk; bm = prevBm; bk = prevBk;
      }
      return v;
    };

    let best = { move: orderRoot(G.b, root)[0], score: 0, depth: 0 }, scored = null;
    try {
      for (let depth = 1; depth <= maxDepth; depth++) {
        const list = orderRoot(G.b, root, best.move);
        if (opts.spread) {
          const all = list.map(m => ({ m, v: rootScore(m, depth, -WIN * 2, WIN * 2) }));
          all.sort((x, y) => y.v - x.v);
          scored = all;
          best = { move: all[0].m, score: all[0].v, depth };
        } else {
          // Aspiration window around previous iteration's score for depth >= 4.
          let delta = depth >= 4 ? 45 : WIN * 2;
          let lo = depth >= 4 ? Math.max(-WIN * 2, best.score - delta) : -WIN * 2;
          let hi = depth >= 4 ? Math.min(WIN * 2, best.score + delta) : WIN * 2;
          let top = list[0], topScore = -WIN * 2;
          for (;;) {
            let alpha = lo, found = list[0], bestV = -WIN * 2;
            for (let i = 0; i < list.length; i++) {
              const m = list[i];
              let v;
              if (i === 0) {
                v = rootScore(m, depth, alpha, hi);
              } else {
                v = rootScore(m, depth, alpha, alpha + 1);
                if (v > alpha && v < hi) v = rootScore(m, depth, alpha, hi);
              }
              if (v > bestV) { bestV = v; found = m; }
              if (v > alpha) alpha = v;
              if (alpha >= hi) break;
            }
            if (bestV <= lo && lo > -WIN * 2) {
              lo = Math.max(-WIN * 2, lo - delta * 3);
              delta *= 3;
            } else if (bestV >= hi && hi < WIN * 2) {
              hi = Math.min(WIN * 2, hi + delta * 3);
              delta *= 3;
            } else {
              top = found;
              topScore = bestV;
              break;
            }
          }
          best = { move: top, score: topScore, depth };
        }
        if (Math.abs(best.score) > WIN - 1000) break; // a forced win or loss is found
      }
    } catch (e) { if (e !== STOP) throw e; }

    // Facile: now and then, a weaker move, but never one that loses much more than the best one.
    if (opts.spread && scored && rnd() < (opts.chance ?? 0.35)) {
      const near = scored.filter(x => x.v >= scored[0].v - opts.spread && x.v > -WIN + 1000);
      if (near.length > 1) { const x = near[1 + Math.floor(rnd() * (near.length - 1))]; return { move: x.m, score: x.v, depth: best.depth }; }
    }
    return best;
  }

  // The capture routes of one piece, whether or not they take the most pieces.
  const capturesFrom = (b, n) => { const out = []; captures(b, n, out); return out; };

  const api = { WHITE, BLACK, RAY, LONG, BOOK_LINES, rowOf, colOf, sqAt, startBoard, moves, capturesFrom, apply, key, endLimit, newGame, advance, think, evaluate };
  api.source = '(' + factory.toString() + ')(self);';
  root.Dames = api;

  // In a Web Worker: answer each request with the computer's move.
  if (typeof importScripts === 'function' && typeof root.postMessage === 'function') {
    root.onmessage = e => {
      const { id, G, opts } = e.data;
      root.postMessage({ id, best: think(G, opts) });
    };
  }
})(typeof self !== 'undefined' ? self : globalThis);
