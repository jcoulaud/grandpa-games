// Rules of the rami à 51 for two players, and the computer player. No DOM: the page loads it with
// <script> and the tests load it in Node.
//
// A card is 0..53: 0..51 as in lib/cards.js, suit = card / 13 (0 pique, 1 cœur, 2 carreau, 3 trèfle),
// rank = card % 13 + 1 (1 = as, 11 = valet, 12 = dame, 13 = roi). 52 and 53 are the two jokers.
// Seats: 0 the player, 1 Odette.
//
// The rules:
//   - 13 cards each. The next card starts the défausse, the rest is the pioche. The player starts.
//   - A turn: take the top card of the pioche or of the défausse. Then lay combinations and add cards
//     to the combinations on the table, if you like. Then throw one card on the défausse. A card taken
//     from the défausse cannot be thrown back the same turn.
//   - A suite: 3 or more cards of one suit that follow. The as goes before the 2 or after the roi, never
//     both. A brelan or a carré: 3 or 4 cards of one rank, all of different suits. A joker stands for any
//     one card, one joker at most in a combination.
//   - The first combinations a player lays ("ouvrir") must make 51 points, laid at once: 2 to 10 their
//     value, valet, dame and roi 10, the as 11 (1 in A-2-3), a joker the card it stands for. Before
//     opening, a player cannot add cards to the table. After, a player adds to any combination.
//   - The first with no card left wins: by throwing the last card or by laying the last cards.
//   - An empty pioche takes the défausse, shuffled, except its top card.
//   - The loser counts the cards left in hand: joker 20, as 11, figures 10, the others their value.
//
// A combination on the table: { owner, type: 'run' | 'set', slots: [[card, r], ...] }. r is the rank a
// card stands for: 1 to 14 in a suite (14 = the as after the roi), the rank in a brelan. A joker keeps
// the place it was laid in. A suite is kept in order.
//
// A game G, plain JSON so it can be saved:
//   v 1, hands [2], stock (the next card last), pile (the top card last), melds, opened [2], turn,
//   phase 'draw' | 'play' | 'over', taken (the card taken from the défausse this turn, or null),
//   took [2] (the cards each one took from the défausse, seen by the other), turns [2] (turns played),
//   rs (the random stream of the shuffles), seed (for the computer's choices), n (actions so far),
//   last (what just happened, for the page), result null or { winner, points }.
//
//   RA.newGame(rnd)                 a new game, dealt
//   RA.take(G, from)                'stock' or 'pile'
//   RA.layCheck(G, cards)           { groups, pts } or { why, ... }: can these cards be laid now?
//   RA.lay(G, cards)                lays them, split into combinations
//   RA.addCheck(G, i, cards)        null, or why these cards cannot go on combination i
//   RA.add(G, i, cards)
//   RA.throwCheck(G, card)          null, or why this card cannot be thrown
//   RA.discard(G, card)
//   RA.chooseDraw(G, level)         what the computer takes: 'stock' | 'pile'
//   RA.planTurn(G, level)           its actions after the draw: [{ type: 'lay', groups } | { type: 'add', meld, cards } | { type: 'throw', card }]
//   RA.apply(G, action)             the game after one action ({ type: 'take', from } too)
//   RA.hint(G)                      a good next action for the seat to play
//   RA.valid(G)                     true when a saved game holds together
(function factory(root) {
  'use strict';
  const HAND = 13, OPEN = 51, JOKERS = [52, 53], DECK = 54;
  const isJ = c => c >= 52;
  const suit = c => isJ(c) ? -1 : (c / 13) | 0;
  const rank = c => isJ(c) ? 0 : c % 13 + 1;
  // What a card counts in the hand at the end.
  const handValue = c => isJ(c) ? 20 : rank(c) === 1 ? 11 : rank(c) > 10 ? 10 : rank(c);
  const handPoints = h => h.reduce((a, c) => a + handValue(c), 0);
  // What a place counts in a combination: in a suite the as is 1 before the 2 and 11 after the roi.
  const runVal = r => r === 1 ? 1 : r === 14 ? 11 : r > 10 ? 10 : r;
  const setVal = r => r === 1 ? 11 : r > 10 ? 10 : r;
  const meldPoints = m => m.slots.reduce((a, [, r]) => a + (m.type === 'run' ? runVal(r) : setVal(r)), 0);
  const clone = G => JSON.parse(JSON.stringify(G));
  const top = G => G.pile[G.pile.length - 1];
  // By colour: the suits in turn, each from the as to the roi. By value: the ranks, each in the order of
  // the suits. The jokers at the end.
  const sortHand = (h, by = 'suit') => h.slice().sort((a, b) => isJ(a) - isJ(b) || (by === 'rank'
    ? rank(a) - rank(b) || suit(a) - suit(b) : suit(a) - suit(b) || rank(a) - rank(b)) || a - b);

  // A random stream whose state lives in the game, so a reload or an undo shuffles the same way.
  function stream(G) {
    return () => {
      G.rs = (G.rs + 0x6D2B79F5) >>> 0;
      let t = G.rs;
      t = Math.imul(t ^ t >>> 15, t | 1);
      t ^= t + Math.imul(t ^ t >>> 7, t | 61);
      return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
  }
  const seeded = seed => stream({ rs: seed >>> 0 });
  function shuffle(a, rnd) {
    for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
    return a;
  }

  /* ---------- Combinations ----------
     An item is { c, r }: r is the place a card already holds on the table, or null for a card from
     the hand, whose place is free (an as before the 2 or after the roi, a joker anywhere). */
  function makeRun(items) {
    if (items.length < 3) return null;
    const jokers = items.filter(it => isJ(it.c));
    if (jokers.length > 1) return null;
    const nat = items.filter(it => !isJ(it.c));
    if (!nat.length) return null;
    const s = suit(nat[0].c);
    if (nat.some(it => suit(it.c) !== s)) return null;
    const free = jokers.filter(it => it.r == null);
    let best = null;
    for (const high of [false, true]) {
      const slots = items.filter(it => !(isJ(it.c) && it.r == null))
        .map(it => [it.c, it.r != null ? it.r : rank(it.c) === 1 && high ? 14 : rank(it.c)]).sort((a, b) => a[1] - b[1]);
      if (slots.some((x, i) => i && x[1] === slots[i - 1][1])) continue;
      const lo = slots[0][1], hi = slots[slots.length - 1][1];
      const gaps = hi - lo + 1 - slots.length;
      if (gaps > free.length) continue;
      if (free.length) {
        let r = null;
        if (gaps === 1) { r = lo + 1; while (slots.some(x => x[1] === r)) r++; }
        // A joker at an end goes after the last card, or before the first when the suite ends on the as.
        else if (hi < 14 && !(lo === 1 && hi === 13)) r = hi + 1;
        else if (lo > 1 && !(lo === 2 && hi === 14)) r = lo - 1;
        if (r === null) continue;
        slots.push([free[0].c, r]);
        slots.sort((a, b) => a[1] - b[1]);
      }
      const L = slots[0][1], H = slots[slots.length - 1][1];
      if (L < 1 || H > 14 || (L === 1 && H === 14)) continue;
      const m = { type: 'run', slots };
      const pts = meldPoints(m);
      if (!best || pts > best.pts) best = { ...m, pts };
    }
    return best;
  }
  function makeSet(items) {
    if (items.length < 3 || items.length > 4) return null;
    const jokers = items.filter(it => isJ(it.c)), nat = items.filter(it => !isJ(it.c));
    if (jokers.length > 1 || !nat.length) return null;
    const r = rank(nat[0].c);
    if (nat.some(it => rank(it.c) !== r)) return null;
    if (new Set(nat.map(it => suit(it.c))).size !== nat.length) return null;
    const slots = nat.map(it => [it.c, r]).sort((a, b) => a[0] - b[0]).concat(jokers.map(it => [it.c, r]));
    const m = { type: 'set', slots };
    return { ...m, pts: meldPoints(m) };
  }
  // The combination these cards of a hand make, or null. A suite and a brelan cannot share 3 cards.
  const free = cards => cards.map(c => ({ c, r: null }));
  const combo = cards => makeRun(free(cards)) || makeSet(free(cards));
  // A combination of the table with more cards from a hand, or null. It stays a suite or a brelan.
  function extend(m, cards) {
    const items = m.slots.map(([c, r]) => ({ c, r })).concat(free(cards));
    return m.type === 'run' ? makeRun(items) : makeSet(items);
  }

  // Every combination a set of cards holds, each with a bit mask over the cards.
  function candidates(cards) {
    const out = [], seen = new Set();
    const idx = new Map(cards.map((c, i) => [c, i]));
    const push = cs => {
      const key = cs.slice().sort((a, b) => a - b).join();
      if (seen.has(key)) return;
      seen.add(key);
      const m = combo(cs);
      if (!m) return;
      let mask = 0;
      for (const c of cs) mask |= 1 << idx.get(c);
      out.push({ cards: cs, mask, pts: m.pts, value: handPoints(cs) });
    };
    const jok = cards.filter(isJ), nat = cards.filter(c => !isJ(c));
    for (let r = 1; r <= 13; r++) {
      const g = nat.filter(c => rank(c) === r);
      for (let mask = 1; mask < 1 << g.length; mask++) {
        const sub = g.filter((_, i) => mask >> i & 1);
        if (sub.length >= 3) push(sub);
        if (sub.length >= 2 && sub.length <= 3) for (const j of jok) push([...sub, j]);
      }
    }
    for (let s = 0; s < 4; s++) {
      const at = new Map();
      for (const c of nat) if (suit(c) === s) { at.set(rank(c), c); if (rank(c) === 1) at.set(14, c); }
      if (at.size < (jok.length ? 2 : 3)) continue;
      for (let lo = 1; lo <= 12; lo++) for (let hi = lo + 2; hi <= 14; hi++) {
        if (lo === 1 && hi === 14) continue;
        let miss = 0;
        const cs = [];
        for (let r = lo; r <= hi && miss < 2; r++) if (at.has(r)) cs.push(at.get(r)); else miss++;
        if (miss > 1) break;
        if (!miss) push(cs);
        else for (const j of jok) push([...cs, j]);
      }
    }
    return out;
  }

  // The best set of combinations that do not share a card. key 'pts': the most points (to open).
  // key 'value': the most points taken out of the hand (a joker 20). exact: every card in a combination.
  function bestPack(cards, key = 'pts', exact = false) {
    const n = cards.length, cands = candidates(cards);
    const byLow = Array.from({ length: n }, () => []);
    for (const k of cands) byLow[31 - Math.clz32(k.mask & -k.mask)].push(k);
    for (const list of byLow) list.sort((a, b) => b[key] - a[key]);
    const most = c => key === 'pts' ? 11 : handValue(c);
    const rest = Array(n + 1).fill(0);
    for (let i = n - 1; i >= 0; i--) rest[i] = rest[i + 1] + most(cards[i]);
    let best = null;
    const list = [];
    (function go(i, used, score) {
      while (i < n && used >> i & 1) i++;
      if (best && score + rest[i] <= best.score) return;
      if (i === n) { best = { score, groups: list.map(k => k.cards) }; return; }
      for (const k of byLow[i]) if (!(k.mask & used)) { list.push(k); go(i + 1, used | k.mask, score + k[key]); list.pop(); }
      if (!exact) go(i + 1, used | 1 << i, score);
    })(0, 0, 0);
    if (!best) return null;
    const groups = best.groups;
    return { groups, pts: groups.reduce((a, g) => a + combo(g).pts, 0), cards: groups.flat() };
  }
  // How the cards he chose split into combinations, with the most points: null if they do not.
  const split = cards => cards.length >= 3 && cards.length <= 14 && new Set(cards).size === cards.length ? bestPack(cards, 'pts', true) : null;

  // Why the cards chosen make no combination, in one short reason.
  function whyNot(cards) {
    if (cards.length < 3) return 'few';
    const nat = cards.filter(c => !isJ(c)), jok = cards.length - nat.length;
    if (jok > 1 && jok * 3 > cards.length) return 'jokers';
    if (nat.every(c => rank(c) === rank(nat[0]))) return 'set';
    if (nat.every(c => suit(c) === suit(nat[0]))) {
      const rs = nat.map(rank);
      if (rs.includes(1) && rs.includes(13) && rs.includes(2)) return 'ace';
      return 'gap';
    }
    return 'mixed';
  }

  /* ---------- The turn ---------- */
  // An empty pioche takes the défausse, shuffled, except its top card.
  function refill(g) {
    if (g.stock.length || g.pile.length < 2) return false;
    const t = g.pile.pop();
    g.stock = shuffle(g.pile, stream(g));
    g.pile = [t];
    return true;
  }
  function deal(rnd) {
    const G = { v: 1, rs: Math.floor(rnd() * 4294967296), seed: Math.floor(rnd() * 4294967296) };
    const deck = shuffle([...Array(DECK).keys()], stream(G));
    G.hands = [deck.slice(0, HAND), deck.slice(HAND, 2 * HAND)];
    G.pile = [deck[2 * HAND]];
    G.stock = deck.slice(2 * HAND + 1);
    Object.assign(G, { melds: [], opened: [false, false], turn: 0, phase: 'draw', taken: null, took: [[], []], threw: [[], []], turns: [0, 0], n: 0,
      last: { kind: 'deal', seat: null }, result: null });
    return G;
  }
  const newGame = (rnd = Math.random) => deal(rnd);

  const canTake = (G, from) => G.phase === 'draw' && (from === 'pile' ? G.pile.length > 0 : G.stock.length > 0);
  function takeIn(g, from) {
    const seat = g.turn, c = from === 'pile' ? g.pile.pop() : g.stock.pop();
    g.hands[seat].push(c);
    g.taken = from === 'pile' ? c : null;
    if (from === 'pile') g.took[seat].push(c);
    g.phase = 'play';
    g.n++;
    g.last = { kind: 'take', seat, from, card: c };
    return g;
  }
  function take(G, from) {
    if (!canTake(G, from)) throw new Error('cannot take from ' + from);
    return takeIn(clone(G), from);
  }

  // The hand left after these cards go: it must hold a card to throw, or nothing (the game is won).
  function leaves(G, cards) {
    const rest = G.hands[G.turn].filter(c => !cards.includes(c));
    return rest.length === 0 || rest.some(c => c !== G.taken);
  }
  function layCheck(G, cards) {
    if (G.phase !== 'play') return { why: 'phase' };
    const hand = G.hands[G.turn];
    if (!cards.length || cards.some(c => !hand.includes(c)) || new Set(cards).size !== cards.length) return { why: 'phase' };
    const s = split(cards);
    if (!s) return { why: whyNot(cards) };
    if (!G.opened[G.turn] && s.pts < OPEN) return { why: 'open', pts: s.pts, missing: OPEN - s.pts };
    if (!leaves(G, cards)) return { why: 'keep' };
    return { groups: s.groups, pts: s.pts };
  }
  function end(g, seat) {
    g.phase = 'over';
    g.taken = null;
    g.result = { winner: seat, points: handPoints(g.hands[1 - seat]) };
  }
  function layIn(g, groups) {
    const seat = g.turn, opening = !g.opened[seat], first = g.melds.length;
    let pts = 0;
    for (const cs of groups) {
      const m = combo(cs);
      pts += m.pts;
      g.melds.push({ owner: seat, type: m.type, slots: m.slots });
      g.hands[seat] = g.hands[seat].filter(c => !cs.includes(c));
    }
    g.opened[seat] = true;
    g.n++;
    g.last = { kind: 'lay', seat, melds: groups.map((_, i) => first + i), pts, opening };
    if (!g.hands[seat].length) end(g, seat);
    return g;
  }
  function lay(G, cards) {
    const c = layCheck(G, cards);
    if (c.why) throw new Error('cannot lay: ' + c.why);
    return layIn(clone(G), c.groups);
  }
  function layGroups(G, groups) {
    if (G.phase !== 'play' || !groups.length) throw new Error('cannot lay');
    const all = groups.flat(), hand = G.hands[G.turn];
    if (all.some(c => !hand.includes(c)) || new Set(all).size !== all.length || groups.some(g => !combo(g))) throw new Error('cannot lay these groups');
    if (!G.opened[G.turn] && groups.reduce((a, g) => a + combo(g).pts, 0) < OPEN) throw new Error('not enough to open');
    if (!leaves(G, all)) throw new Error('no card left to throw');
    return layIn(clone(G), groups);
  }

  function addCheck(G, i, cards) {
    if (G.phase !== 'play') return 'phase';
    const hand = G.hands[G.turn], m = G.melds[i];
    if (!m || !cards.length || cards.some(c => !hand.includes(c)) || new Set(cards).size !== cards.length) return 'phase';
    if (!G.opened[G.turn]) return 'closed';
    if (!extend(m, cards)) return cards.filter(isJ).length + m.slots.filter(([c]) => isJ(c)).length > 1 ? 'joker' : 'fit';
    if (!leaves(G, cards)) return 'keep';
    return null;
  }
  function addIn(g, i, cards) {
    const seat = g.turn;
    g.melds[i].slots = extend(g.melds[i], cards).slots;
    g.hands[seat] = g.hands[seat].filter(c => !cards.includes(c));
    g.n++;
    g.last = { kind: 'add', seat, meld: i, cards: cards.slice() };
    if (!g.hands[seat].length) end(g, seat);
    return g;
  }
  function add(G, i, cards) {
    const why = addCheck(G, i, cards);
    if (why) throw new Error('cannot add: ' + why);
    return addIn(clone(G), i, cards);
  }

  function throwCheck(G, card) {
    if (G.phase !== 'play' || !G.hands[G.turn].includes(card)) return 'phase';
    if (card === G.taken) return 'taken';
    return null;
  }
  function discardIn(g, card) {
    const seat = g.turn;
    g.hands[seat] = g.hands[seat].filter(c => c !== card);
    g.pile.push(card);
    if (g.threw && g.threw[seat]) g.threw[seat].push(card);
    g.n++;
    g.turns[seat]++;
    g.last = { kind: 'throw', seat, card, shuffled: false };
    if (!g.hands[seat].length) { end(g, seat); return g; }
    g.turn = 1 - seat;
    g.phase = 'draw';
    g.taken = null;
    g.last.shuffled = refill(g);
    return g;
  }
  function discard(G, card) {
    const why = throwCheck(G, card);
    if (why) throw new Error('cannot throw: ' + why);
    return discardIn(clone(G), card);
  }

  function apply(G, a) {
    if (a.type === 'take') return take(G, a.from);
    if (a.type === 'lay') return a.groups ? layGroups(G, a.groups) : lay(G, a.cards);
    if (a.type === 'add') return add(G, a.meld, a.cards);
    if (a.type === 'throw') return discard(G, a.card);
    throw new Error('unknown action');
  }

  /* ---------- The computer player ----------
     It sees its own hand, the table, the défausse, the cards the other player took from it, and the
     cards the other player threw.
     Facile always takes the pioche, waits 4 turns to open, and throws a random loose card.
     Moyen takes the défausse when it completes or extends a combination, opens as soon as it can, and
     throws its biggest loose card.
     Difficile uses unique-out phase-aware evaluation (prioritizing 51-point opening potential before
     opening, deadwood & card count after opening), exact 1-ply Stock-EV vs Pile draw, a joint new-meld
     + multi-card table-extension optimizer, and defensive discarding. */
  const LEVELS = { facile: 0, moyen: 1, fort: 2 };
  const decisionRnd = G => seeded((G.seed ^ Math.imul(G.n + 1, 0x9E3779B1) ^ Math.imul(G.turn + 7, 0x85EBCA77)) >>> 0);

  // Distance between two non-joker cards for combination synergy:
  // 0 = same rank (set mate), 1 = adjacent same suit, 2 = 1-gap same suit, 99 = unrelated.
  function nearDist(a, b) {
    if (isJ(a) || isJ(b) || a === b) return 99;
    if (rank(a) === rank(b)) return 0;
    if (suit(a) !== suit(b)) return 99;
    const ra = rank(a), rb = rank(b);
    const d = Math.min(Math.abs(ra - rb), ra === 1 ? 14 - rb : rb === 1 ? 14 - ra : 99);
    return d <= 2 ? d : 99;
  }
  const canAddAny = (G, c) => G.melds.some(m => extend(m, [c]));
  const packValue = cards => { const p = bestPack(cards, 'value'); return p ? p.groups.reduce((a, g) => a + handPoints(g), 0) : 0; };

  // Cards opponent took from the pile that are NOT yet visible on the table or back in the pile.
  function activeTook(g, opp) {
    const took = g.took[opp];
    if (!took || !took.length) return [];
    const gone = new Uint8Array(DECK);
    for (let i = 0; i < g.pile.length; i++) gone[g.pile[i]] = 1;
    for (let i = 0; i < g.melds.length; i++) {
      const sl = g.melds[i].slots;
      for (let j = 0; j < sl.length; j++) gone[sl[j][0]] = 1;
    }
    const out = [];
    for (let i = 0; i < took.length; i++) if (!gone[took[i]]) out.push(took[i]);
    return out;
  }

  // Unseen live cards (not in own hand, table melds, discard pile, or opponent's active took cards).
  function liveMask(g, seat) {
    const live = new Uint8Array(DECK);
    live.fill(1);
    const h = g.hands[seat];
    for (let i = 0; i < h.length; i++) live[h[i]] = 0;
    for (let i = 0; i < g.pile.length; i++) live[g.pile[i]] = 0;
    for (let i = 0; i < g.melds.length; i++) {
      const sl = g.melds[i].slots;
      for (let j = 0; j < sl.length; j++) live[sl[j][0]] = 0;
    }
    const oppHeld = activeTook(g, 1 - seat);
    for (let i = 0; i < oppHeld.length; i++) live[oppHeld[i]] = 0;
    return live;
  }

  // Unique live out score for loose cards (NO Joker double-counting: each natural live card ID is
  // counted at most once with its best meld weight, and each live Joker at most once overall!).
  const _outW = new Float64Array(52);
  function uniqueOutsScore(loose, live, opened, melds) {
    _outW.fill(0);
    let bestJokW = 0;
    const nat = [];
    for (let i = 0; i < loose.length; i++) if (!isJ(loose[i])) nat.push(loose[i]);
    const n = nat.length;

    const addNat = (cid, w) => { if (live[cid] && w > _outW[cid]) _outW[cid] = w; };

    for (let i = 0; i < n; i++) {
      const a = nat[i], sa = suit(a), ra = rank(a);
      for (let j = i + 1; j < n; j++) {
        const b = nat[j], sb = suit(b), rb = rank(b);
        if (ra === rb) {
          const pts = 3 * setVal(ra);
          const w = opened ? (1.8 + (handValue(a) + handValue(b)) / 10) : (0.7 + pts / 9);
          for (let s = 0; s < 4; s++) if (s !== sa && s !== sb) addNat(s * 13 + ra - 1, w);
          if (w > bestJokW) bestJokW = w;
          continue;
        }
        if (sa !== sb) continue;
        // Check Ace-low and Ace-high pairings.
        const pairs = [[ra, rb]];
        if (ra === 1) pairs.push([14, rb]);
        if (rb === 1) pairs.push([ra, 14]);
        for (let pi = 0; pi < pairs.length; pi++) {
          const x = pairs[pi][0], y = pairs[pi][1];
          const lo = x < y ? x : y, hi = x < y ? y : x;
          const d = hi - lo;
          if (d === 1) {
            if (lo > 1 && !(lo === 2 && hi === 14)) {
              const r0 = lo - 1, cid = sa * 13 + (r0 === 14 ? 0 : r0 - 1);
              const pts = runVal(r0) + runVal(lo) + runVal(hi);
              const w = opened ? (1.8 + (handValue(a) + handValue(b)) / 10) : (0.7 + pts / 9);
              addNat(cid, w);
              if (w > bestJokW) bestJokW = w;
            }
            if (hi < 14 && !(lo === 1 && hi === 13)) {
              const r1 = hi + 1, cid = sa * 13 + (r1 === 14 ? 0 : r1 - 1);
              const pts = runVal(lo) + runVal(hi) + runVal(r1);
              const w = opened ? (1.8 + (handValue(a) + handValue(b)) / 10) : (0.7 + pts / 9);
              addNat(cid, w);
              if (w > bestJokW) bestJokW = w;
            }
            break;
          }
          if (d === 2) {
            const rm = lo + 1, cid = sa * 13 + (rm === 14 ? 0 : rm - 1);
            const pts = runVal(lo) + runVal(rm) + runVal(hi);
            const w = opened ? (1.6 + (handValue(a) + handValue(b)) / 10) : (0.65 + pts / 9);
            addNat(cid, w);
            if (w > bestJokW) bestJokW = w;
            break;
          }
        }
      }
    }

    // Post-open: value live cards that directly bridge a loose card onto an existing table run (1-away extension).
    if (opened && melds && melds.length) {
      for (let i = 0; i < n; i++) {
        const c = nat[i], sc = suit(c), rc = rank(c);
        for (let mi = 0; mi < melds.length; mi++) {
          const m = melds[mi];
          if (m.type !== 'run') continue;
          const mSuit = suit(m.slots.find(([x]) => !isJ(x))[0]);
          if (mSuit !== sc) continue;
          const lo = m.slots[0][1], hi = m.slots[m.slots.length - 1][1];
          const w = 1.6 + handValue(c) / 10;
          if (rc === lo - 2 && lo - 1 >= 1) addNat(sc * 13 + (lo - 2), w);
          if (rc === hi + 2 && hi + 1 <= 14) addNat(sc * 13 + (hi + 1 === 14 ? 0 : hi), w);
          if (rc === 1 && hi === 12) addNat(sc * 13 + 12, w); // K bridges A-high onto ...-Q run
          // A live Joker also bridges this card onto a joker-free table run via [c, JK] multi-card add!
          if (!m.slots.some(([x]) => isJ(x)) && ((rc === lo - 2 && lo - 1 >= 1) || (rc === hi + 2 && hi + 1 <= 14) || (rc === 1 && hi === 12))) {
            if (w > bestJokW) bestJokW = w;
          }
        }
      }
    }

    let sum = 0;
    for (let c = 0; c < 52; c++) sum += _outW[c];
    const liveJokers = live[52] + live[53];
    if (liveJokers && bestJokW > 0) sum += liveJokers * bestJokW * 0.65;
    return sum;
  }

  // Phase-aware hand evaluation for Difficile.
  // Pre-open: focuses on reaching 51 opening points (high-rank melds & high-rank outs; keeps high cards
  // unless opponent is already open with <= 4 cards left!).
  // Post-open: minimizes remaining loose cards + deadwood, values melds, direct table extensions, and outs.
  function handEval(h, live, opened, melds, oppDanger, packOverride = undefined) {
    if (!opened) {
      const p = packOverride !== undefined ? packOverride : bestPack(h, 'pts', false);
      const pts = p ? p.pts : 0;
      const used = new Set(p ? p.cards : []);
      const loose = [];
      let looseJokers = 0, looseVal = 0;
      for (let i = 0; i < h.length; i++) {
        const c = h[i];
        if (used.has(c)) continue;
        loose.push(c);
        if (isJ(c)) looseJokers++;
        else looseVal += handValue(c);
      }
      let score = pts >= OPEN ? 140 + (pts - OPEN) * 1.5 + used.size * 4 : pts * 3.8;
      score += looseJokers * 46;
      score += 6.5 * uniqueOutsScore(loose, live, false, melds);
      // Pre-open: keep high cards that help build 51 points unless in deadwood-survival mode!
      if (oppDanger) score -= looseVal * 0.85;
      else score += looseVal * 0.35;
      return score;
    }

    // Post-open: evaluate remaining cards after taking out new melds and direct table extensions.
    const p = packOverride !== undefined ? packOverride : bestPack(h, 'value', false);
    const used = new Set(p ? p.cards : []);
    const loose = [];
    for (let i = 0; i < h.length; i++) {
      const c = h[i];
      if (used.has(c)) continue;
      if (melds && melds.length && melds.some(m => extend(m, [c]))) { used.add(c); continue; }
      loose.push(c);
    }
    if (!loose.length) return 400; // can empty hand!
    let loosePts = 0, looseJokers = 0;
    for (let i = 0; i < loose.length; i++) {
      if (isJ(loose[i])) looseJokers++;
      else loosePts += handValue(loose[i]);
    }
    let score = -24 * loose.length - 1.5 * loosePts + looseJokers * 22;
    score += 7.5 * uniqueOutsScore(loose, live, true, melds);
    return score;
  }

  // Fast 1-ply post-discard value of a 14-card hand (after drawing card x, discarding best allowed card).
  // Runs bestPack ONCE on h14 and scores discarding each loose card cleanly (fast: ~0.08 ms/card!).
  function bestPostDiscard(h14, forbid, live, opened, melds, oppDanger) {
    const key = opened ? 'value' : 'pts';
    const p14 = bestPack(h14, key, false);
    const inPack = new Set(p14 ? p14.cards : []);

    // If post-open and hand can lay/add down to 0 or 1 throwable card, huge bonus!
    if (opened) {
      let remCnt = 0, hasThrow = false;
      for (let i = 0; i < h14.length; i++) {
        const c = h14[i];
        if (inPack.has(c)) continue;
        if (melds.some(m => extend(m, [c]))) continue;
        remCnt++;
        if (c !== forbid) hasThrow = true;
      }
      if (remCnt === 0 || (remCnt === 1 && hasThrow)) return 450;
    } else if (p14 && p14.pts >= OPEN) {
      // Check if opening leaves a throwable card (or 0 cards).
      const rem = h14.filter(c => !inPack.has(c));
      if (!rem.length || rem.some(c => c !== forbid)) {
        // Compute exact best discard among rem without re-running bestPack!
        if (!rem.length) return 450;
        let best = -Infinity;
        for (let i = 0; i < rem.length; i++) {
          const d = rem[i];
          if (d === forbid) continue;
          const rest = h14.filter(c => c !== d);
          const sc = handEval(rest, live, false, melds, oppDanger, p14);
          if (sc > best) best = sc;
        }
        return best;
      }
    }

    // Collect loose candidate discards (cards outside p14 and not Jokers, and !== forbid).
    const loose = [];
    for (let i = 0; i < h14.length; i++) {
      const c = h14[i];
      if (c === forbid || isJ(c) || inPack.has(c)) continue;
      if (opened && melds.some(m => extend(m, [c]))) continue;
      loose.push(c);
    }
    if (loose.length) {
      // Dropping a loose card never changes p14! Reuse p14 directly for O(1) pack evaluation!
      let best = -Infinity;
      for (let i = 0; i < loose.length; i++) {
        const d = loose[i];
        const rest = h14.filter(c => c !== d);
        const sc = handEval(rest, live, opened, melds, oppDanger, p14);
        if (sc > best) best = sc;
      }
      return best;
    }
    // Every allowed card is in p14 (rare, e.g. 14-card full meld): evaluate allowed cards with fresh bestPack.
    let best = -Infinity;
    for (let i = 0; i < h14.length; i++) {
      const d = h14[i];
      if (d === forbid) continue;
      const rest = h14.filter(c => c !== d);
      const sc = handEval(rest, live, opened, melds, oppDanger);
      if (sc > best) best = sc;
    }
    return best;
  }

  function chooseDraw(G, level) {
    if (!G.pile.length) return 'stock';
    if (!G.stock.length) return 'pile';
    if (level === 'facile') return 'stock';
    const seat = G.turn, hand = G.hands[seat], t = top(G);
    if (isJ(t)) return 'pile';

    if (level === 'moyen') {
      if (G.opened[seat] && canAddAny(G, t)) return 'pile';
      const with_ = bestPack([...hand, t], 'value');
      if (with_ && with_.cards.includes(t) && packValue(with_.cards) > packValue(hand)) return 'pile';
      return 'stock';
    }

    // Difficile: immediate win/open/add check + exact 1-ply Stock-EV vs Pile-EV comparison.
    const opened = G.opened[seat], opp = 1 - seat;
    const oppDanger = G.opened[opp] && G.hands[opp].length <= 4;
    const hWithT = [...hand, t];

    // Check immediate direct add when open (shrinking hand immediately!).
    if (opened && canAddAny(G, t)) {
      // Taking t and immediately laying t on a table meld is a guaranteed net -1 card!
      return 'pile';
    }

    // Check if taking t wins this turn or clears multiple cards via joint meld + table-extension optimizer!
    if (!opened) {
      const pT = bestPack(hWithT, 'pts', false);
      const p0 = bestPack(hand, 'pts', false);
      if (pT && pT.pts >= OPEN && (!p0 || p0.pts < OPEN) && pT.cards.includes(t)) {
        const rem = hWithT.filter(c => !pT.cards.includes(c));
        if (!rem.length || rem.some(c => c !== t)) return 'pile';
      }
      if (pT && pT.cards.includes(t) && pT.pts - (p0 ? p0.pts : 0) >= 18) return 'pile';
    } else {
      const gTest = clone(G);
      takeIn(gTest, 'pile');
      const solved = solveOpenTurn(gTest);
      // Taking t and immediately laying/adding it shrinks our hand (net -1+ cards, or wins immediately!).
      if (solved && (solved.remCount <= 1 || solved.remCount < hand.length)) return 'pile';
    }

    const live = liveMask(G, seat);
    const curVal = handEval(hand, live, opened, G.melds, oppDanger);
    const pileVal = bestPostDiscard(hWithT, t, live, opened, G.melds, oppDanger);

    // Quick reject: if pile doesn't even improve over current hand, never take it!
    if (pileVal <= curVal + 0.5) return 'stock';

    // Exact 1-ply expected value of drawing an unknown live card from the stock.
    let stockSum = 0, liveCnt = 0;
    for (let x = 0; x < DECK; x++) {
      if (!live[x]) continue;
      liveCnt++;
      // Stock draw lets us throw x right back if useless, so post-discard value is at least curVal.
      const v = Math.max(curVal, bestPostDiscard([...hand, x], -1, live, opened, G.melds, oppDanger));
      stockSum += v;
    }
    const stockEV = liveCnt ? stockSum / liveCnt : curVal;
    // Partial (non-completing) pile take must beat Stock-EV by a clear margin to justify revealing info
    // and forfeiting a free stock draw.
    const margin = opened ? 22 : 34;
    return pileVal > stockEV + margin ? 'pile' : 'stock';
  }

  // Defensive discard penalty against opponent's active took cards, table melds, opponent discards,
  // and gentle dead-card safety (cards whose neighbors/mates are already dead are safer discards).
  function discardSafety(g, seat, c, oppHeld, oppThrew, live) {
    const opp = 1 - seat;
    const oppLen = g.hands[opp].length;
    const danger = g.opened[opp] ? (oppLen <= 2 ? 3.0 : oppLen <= 4 ? 2.0 : 1.3) : 1.0;

    let pen = 0;
    if (g.opened[opp] && canAddAny(g, c)) pen += 36 * danger;

    for (let i = 0; i < oppHeld.length; i++) {
      const d = nearDist(c, oppHeld[i]);
      if (d === 0 || d === 1) pen += 18 * danger;
      else if (d === 2) pen += 7 * danger;
    }

    // Gentle dead-card safety: cards with many unseen mates/neighbors are riskier to feed.
    let liveRisk = 0;
    if (!isJ(c) && live) {
      const sc = suit(c), rc = rank(c);
      for (let s = 0; s < 4; s++) if (s !== sc && live[s * 13 + rc - 1]) liveRisk += 0.6;
      if (rc > 1 && live[sc * 13 + rc - 2]) liveRisk += 0.7;
      if (rc < 13 && live[sc * 13 + rc]) liveRisk += 0.7;
      if (rc === 1 && live[sc * 13 + 12]) liveRisk += 0.7;
      if (rc === 13 && live[sc * 13]) liveRisk += 0.7;
    }

    // Cards the opponent already threw (or adjacent/same-rank to them) are safer discards!
    let safe = 0;
    for (let i = 0; i < oppThrew.length; i++) {
      const d = nearDist(c, oppThrew[i]);
      if (d === 0 || d === 1) { safe = Math.max(safe, 5); break; }
      else if (d === 2) safe = Math.max(safe, 2);
    }
    return safe - pen - liveRisk * danger;
  }

  // The card to throw, among those the seat may throw.
  function chooseThrow(g, level, rnd) {
    const seat = g.turn, hand = g.hands[seat], opp = 1 - seat;
    const allowed = hand.filter(c => c !== g.taken);
    if (allowed.length === 1) return allowed[0];

    const opened = g.opened[seat];
    const pack = bestPack(hand, opened ? 'value' : 'pts');
    const inPack = new Set(pack ? pack.cards : []);
    let pool = allowed.filter(c => !inPack.has(c) && !isJ(c));
    if (!pool.length) pool = allowed.filter(c => !isJ(c));
    if (!pool.length) pool = allowed;

    if (level === 'facile') return pool[Math.floor(rnd() * pool.length)];
    if (level === 'moyen') return pool.reduce((a, c) => handValue(c) > handValue(a) ? c : a);

    // Difficile: phase-aware handEval + clean defensive discarding + redundant 4th-card shedding.
    const live = liveMask(g, seat);
    const oppHeld = activeTook(g, opp);
    const oppThrew = (g.threw && g.threw[opp]) ? g.threw[opp] : [];
    const oppDanger = g.opened[opp] && g.hands[opp].length <= 4;

    // If opponent is open and close to winning, and every loose card in pool is dangerous, also allow
    // shedding a redundant 4th card of a 4+ card meld (e.g. 4th card of a carré or end of a 4-card run).
    if (oppDanger && pack && pack.groups.length) {
      const allRisky = pool.every(c => discardSafety(g, seat, c, oppHeld, oppThrew, live) <= -20);
      if (allRisky) {
        const extra = new Set(pool);
        for (const grp of pack.groups) {
          if (grp.length < 4) continue;
          for (const c of grp) {
            if (c === g.taken || isJ(c)) continue;
            if (combo(grp.filter(x => x !== c))) extra.add(c);
          }
        }
        pool = [...extra];
      }
    }

    let best = pool[0], bestKey = -Infinity;
    for (let i = 0; i < pool.length; i++) {
      const c = pool[i];
      const rest = hand.filter(d => d !== c);
      const ev = handEval(rest, live, opened, g.melds, oppDanger);
      const def = discardSafety(g, seat, c, oppHeld, oppThrew, live);
      // Tie-breaker: post-open (or survival) prefers shedding high deadwood; pre-open prefers shedding low dead cards!
      const tie = (opened || oppDanger) ? handValue(c) * 0.25 : -handValue(c) * 0.2;
      const k = ev + def + tie;
      if (k > bestKey) { bestKey = k; best = c; }
    }
    return best;
  }

  // Joint optimizer for an open player's turn (Difficile & hint):
  // Solves new melds + single- and multi-card table extensions (including [card, JK] gap fills!)
  // jointly so Odette never misses immediate wins or traps cards in suboptimal melds.
  function solveOpenTurn(g) {
    const seat = g.turn, hand = g.hands[seat], taken = g.taken;
    const baseMelds = g.melds;

    // Recursively find the sequence of table extensions (1-card and [c, JK] 2-card adds) clearing the most
    // cards & deadwood from `rem` onto `melds` (respecting `taken` if cards remain).
    function bestAdds(rem, melds) {
      let best = { rem, adds: [] };
      const better = (a, b) => {
        const aOk = !a.rem.length || a.rem.some(c => c !== taken);
        const bOk = !b.rem.length || b.rem.some(c => c !== taken);
        if (aOk !== bOk) return aOk;
        if (a.rem.length !== b.rem.length) return a.rem.length < b.rem.length;
        return handPoints(a.rem) < handPoints(b.rem);
      };
      let nodes = 0;

      function dfs(curRem, curMelds, curAdds) {
        if (!curRem.length) { best = { rem: curRem, adds: curAdds.slice() }; return; }
        if (better({ rem: curRem, adds: curAdds }, best)) best = { rem: curRem, adds: curAdds.slice() };
        if (++nodes > 60 || !best.rem.length) return;

        const joks = curRem.filter(isJ);
        const tried = new Set();
        for (let i = 0; i < curRem.length; i++) {
          const c = curRem[i];
          for (let mi = 0; mi < curMelds.length; mi++) {
            const m = curMelds[mi];
            const ext1 = extend(m, [c]);
            if (ext1) {
              const key = mi + ':' + c;
              if (tried.has(key)) continue;
              tried.add(key);
              const nextRem = curRem.filter(x => x !== c);
              const nextMelds = curMelds.slice();
              nextMelds[mi] = { ...m, slots: ext1.slots };
              curAdds.push({ meld: mi, cards: [c] });
              dfs(nextRem, nextMelds, curAdds);
              curAdds.pop();
              if (!best.rem.length) return;
            } else if (!isJ(c) && joks.length && m.type === 'run' && !m.slots.some(([x]) => isJ(x))) {
              // Multi-card [c, JK] extension (e.g. adding 3♥ + JK onto 5♥-6♥-7♥!).
              const jk = joks[0];
              const ext2 = extend(m, [c, jk]);
              if (ext2) {
                const key = mi + ':' + c + ',' + jk;
                if (tried.has(key)) continue;
                tried.add(key);
                const nextRem = curRem.filter(x => x !== c && x !== jk);
                const nextMelds = curMelds.slice();
                nextMelds[mi] = { ...m, slots: ext2.slots };
                curAdds.push({ meld: mi, cards: [c, jk] });
                dfs(nextRem, nextMelds, curAdds);
                curAdds.pop();
                if (!best.rem.length) return;
              }
            }
          }
        }
      }
      dfs(rem, melds, []);
      return best;
    }

    // Verify a candidate (groups, adds) plan can execute legally step-by-step respecting leaves().
    function buildLegalPlan(groups, adds) {
      // Try laying groups then adds; if laying groups alone would leave ONLY `taken`, run existing-meld adds first!
      const tryOrder = preAddsFirst => {
        const sim = clone(g), acts = [];
        const preAdds = preAddsFirst ? adds.filter(a => a.meld < baseMelds.length) : [];
        const postAdds = preAddsFirst ? adds.filter(a => a.meld >= baseMelds.length) : adds;
        for (const a of preAdds) {
          if (addCheck(sim, a.meld, a.cards)) return null;
          acts.push({ type: 'add', meld: a.meld, cards: a.cards });
          addIn(sim, a.meld, a.cards);
          if (sim.phase === 'over') return { acts, remCount: 0, remPts: 0 };
        }
        if (groups.length) {
          const all = groups.flat();
          if (!leaves(sim, all)) return null;
          acts.push({ type: 'lay', groups });
          layIn(sim, groups);
          if (sim.phase === 'over') return { acts, remCount: 0, remPts: 0 };
        }
        for (const a of postAdds) {
          if (addCheck(sim, a.meld, a.cards)) return null;
          acts.push({ type: 'add', meld: a.meld, cards: a.cards });
          addIn(sim, a.meld, a.cards);
          if (sim.phase === 'over') return { acts, remCount: 0, remPts: 0 };
        }
        const rem = sim.hands[seat];
        if (rem.length && !rem.some(c => c !== sim.taken)) return null;
        return { acts, remCount: rem.length, remPts: handPoints(rem) };
      };
      return tryOrder(false) || tryOrder(true);
    }

    const cands = candidates(hand);
    cands.sort((a, b) => b.cards.length - a.cards.length || b.value - a.value);

    let bestPlan = { acts: [], remCount: hand.length, remPts: handPoints(hand) };
    const isBetter = p => p && (p.remCount < bestPlan.remCount || (p.remCount === bestPlan.remCount && p.remPts < bestPlan.remPts));

    let packStates = 0;
    const chosen = [];
    function searchPacks(idx, usedMask) {
      if (++packStates > 80 || bestPlan.remCount === 0) return;
      const groups = chosen.map(k => k.cards);
      const remAfterLay = hand.filter((_, i) => !(usedMask >> i & 1));
      const newMelds = groups.map(cs => { const m = combo(cs); return { owner: seat, type: m.type, slots: m.slots }; });
      const ext = bestAdds(remAfterLay, baseMelds.concat(newMelds));
      const plan = buildLegalPlan(groups, ext.adds);
      if (isBetter(plan)) bestPlan = plan;
      if (bestPlan.remCount === 0) return;

      for (let i = idx; i < cands.length; i++) {
        const k = cands[i];
        if (k.mask & usedMask) continue;
        chosen.push(k);
        searchPacks(i + 1, usedMask | k.mask);
        chosen.pop();
        if (packStates > 80 || bestPlan.remCount === 0) return;
      }
    }
    searchPacks(0, 0);
    return bestPlan;
  }

  // Its actions after the draw, tried on a copy of the game: combinations, cards added, then the card thrown.
  function planTurn(G, level, rnd = decisionRnd(G)) {
    const g = clone(G), seat = g.turn, acts = [];
    if (g.phase !== 'play') return acts;
    if (!g.opened[seat]) {
      const p = bestPack(g.hands[seat], 'pts');
      let groups = p && p.pts >= OPEN ? p.groups.slice() : null;
      // Without a card to throw, the smallest combination stays in the hand.
      while (groups && !leaves(g, groups.flat())) {
        groups.sort((a, b) => combo(b).pts - combo(a).pts);
        groups.pop();
        if (!groups.length || groups.reduce((a, x) => a + combo(x).pts, 0) < OPEN) groups = null;
      }
      const all = groups && groups.flat().length === g.hands[seat].length;
      const wait = level === 'facile' ? 8 : 0;
      if (groups && (g.turns[seat] >= wait || all)) { acts.push({ type: 'lay', groups }); layIn(g, groups); }
    }
    if (g.opened[seat] && g.phase === 'play') {
      if (level === 'fort') {
        const solved = solveOpenTurn(g);
        for (const a of solved.acts) {
          acts.push(a);
          if (a.type === 'lay') layIn(g, a.groups);
          else if (a.type === 'add') addIn(g, a.meld, a.cards);
          if (g.phase === 'over') return acts;
        }
      } else {
        const p = bestPack(g.hands[seat], 'value');
        if (p && p.groups.length) {
          const groups = p.groups.slice();
          while (groups.length && !leaves(g, groups.flat())) groups.pop();
          if (groups.length) { acts.push({ type: 'lay', groups }); layIn(g, groups); }
        }
        // Cards added to the table, one at a time, while one fits.
        for (let more = true; more && g.phase === 'play';) {
          more = false;
          for (const c of g.hands[seat].slice()) {
            const i = g.melds.findIndex(m => extend(m, [c]));
            if (i < 0 || !leaves(g, [c])) continue;
            acts.push({ type: 'add', meld: i, cards: [c] });
            addIn(g, i, [c]);
            more = true;
            break;
          }
        }
      }
    }
    if (g.phase === 'play') acts.push({ type: 'throw', card: chooseThrow(g, level, rnd) });
    return acts;
  }

  // A good next action for the seat to play, as Difficile would play it, opening as soon as it can.
  function hint(G) {
    if (G.phase === 'draw') return { type: 'take', from: chooseDraw(G, 'fort') };
    if (G.phase !== 'play') return null;
    const a = planTurn(G, 'fort')[0];
    return a.type === 'lay' ? { type: 'lay', cards: a.groups.flat(), groups: a.groups } : a;
  }

  // A saved game holds together: each card once, combinations that are valid, a known phase and seat.
  function valid(G) {
    try {
      if (!G || typeof G !== 'object' || G.v !== 1) return false;
      if (!['draw', 'play', 'over'].includes(G.phase) || ![0, 1].includes(G.turn)) return false;
      if (!Array.isArray(G.hands) || G.hands.length !== 2 || !G.hands.every(Array.isArray) || !Array.isArray(G.stock) || !Array.isArray(G.pile)) return false;
      if (!Array.isArray(G.melds) || !G.melds.every(m => m && [0, 1].includes(m.owner) && ['run', 'set'].includes(m.type) && Array.isArray(m.slots)
        && m.slots.length >= 3 && m.slots.every(s => Array.isArray(s) && s.length === 2 && Number.isInteger(s[1])))) return false;
      const all = [...G.hands.flat(), ...G.stock, ...G.pile, ...G.melds.flatMap(m => m.slots.map(s => s[0]))];
      if (all.length !== DECK || new Set(all).size !== DECK || !all.every(c => Number.isInteger(c) && c >= 0 && c < DECK)) return false;
      // Each combination is laid as the rules say: the same places, in the same order.
      for (const m of G.melds) {
        const again = (m.type === 'run' ? makeRun : makeSet)(m.slots.map(([c, r]) => ({ c, r })));
        if (!again || JSON.stringify(again.slots) !== JSON.stringify(m.slots)) return false;
      }
      if (!Array.isArray(G.opened) || G.opened.length !== 2 || !Number.isFinite(G.rs) || !Number.isFinite(G.seed)) return false;
      for (const s of [0, 1]) if (G.melds.some(m => m.owner === s) && !G.opened[s]) return false;
      if (G.phase === 'over') {
        if (!G.result || ![0, 1].includes(G.result.winner) || G.hands[G.result.winner].length || !Number.isFinite(G.result.points)) return false;
      } else {
        if (!G.hands.every(h => h.length)) return false;
        if (G.taken != null && (G.phase !== 'play' || !G.hands[G.turn].includes(G.taken))) return false;
      }
      // Fields that only the computer or the page read: an old save without them gets them.
      if (!Array.isArray(G.took) || G.took.length !== 2 || !G.took.every(Array.isArray)) G.took = [[], []];
      if (!Array.isArray(G.threw) || G.threw.length !== 2 || !G.threw.every(Array.isArray)) G.threw = [[], []];
      if (!Array.isArray(G.turns) || G.turns.length !== 2 || !G.turns.every(Number.isInteger)) G.turns = [0, 0];
      if (!Number.isInteger(G.n)) G.n = 0;
      if (G.taken === undefined) G.taken = null;
      if (!G.last || typeof G.last !== 'object') G.last = { kind: 'deal', seat: null };
      return true;
    } catch (e) { return false; }
  }

  const api = { HAND, OPEN, JOKERS, isJ, suit, rank, handValue, handPoints, runVal, setVal, meldPoints, sortHand, seeded, combo, extend, split, whyNot,
    candidates, bestPack, newGame, canTake, take, layCheck, lay, layGroups, addCheck, add, throwCheck, discard, apply, chooseDraw, planTurn, hint,
    valid, top, LEVELS };
  root.RA = api;
})(typeof self !== 'undefined' ? self : globalThis);
