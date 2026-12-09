// Rules of the huit américain for four players, and the computer players. No DOM: the page loads it
// with <script> and the tests load it in Node.
//
// A card is 0..51 as in lib/cards.js: suit = card / 13 (0 pique, 1 cœur, 2 carreau, 3 trèfle),
// rank = card % 13 + 1 (1 = as, 11 = valet, 12 = dame, 13 = roi).
// Seats: 0 the player (bottom), 1 left, 2 across, 3 right. dir 1 plays 0, 1, 2, 3 (the way of the
// hands of a clock, seen from above), dir -1 plays 0, 3, 2, 1.
//
// The rules:
//   - 7 cards each. One card turned up starts the défausse; a special card turned up goes back under
//     the pioche and the next one is turned. Each round, the next player starts.
//   - Play a card of the colour asked or of the same rank as the top card.
//   - The 8 goes on any card, and its player names the colour to play next.
//   - The as changes the way of play. The 2 makes the next player draw 2 cards and miss the turn.
//     The valet makes the next player miss the turn.
//   - A player with no card to play draws one. If it fits, the player may play it; else the turn passes.
//     A player who can play may not draw.
//   - An empty pioche takes back the défausse, shuffled, except its top card.
//   - The first player with no card left wins the round, at once. Each player then scores the cards
//     left in hand: 8 = 50, roi, dame, valet = 10, as = 1, the others their value.
//   - With nothing to draw, the turn passes. Every card but the top of the défausse is then in a hand,
//     8s too, so some player can always play.
//   - The game ends after a round where a total reaches 100. The lowest total wins; ties share the win.
//
// A game G, plain JSON so it can be saved:
//   v 1, round (from 0), scores [4] the totals before this round is scored, hands [4], stock (the
//   pioche, the next card to draw last), pile (the défausse, the top card last), suit (the colour to
//   play: the top card's, or the one named after an 8), dir, turn, phase 'play' | 'drawn' (the seat to
//   play drew a card that fits: it may play it or pass) | 'done' (the round is scored) | 'over' (the
//   game too), drawn (the card drawn in phase 'drawn'), rs (the state of the random stream for the shuffles), seed (for the computers' choices),
//   n (the number of actions so far in the round), last (what just happened, for the page),
//   voids [4][4] (a seat showed it held no card of that colour), roundPts [4], out (who emptied the
//   hand), result null or { winners, winner }.
//
//   HA.newGame(rnd)              a new game, round 0 dealt
//   HA.nextRound(G, rnd)         the next round, dealt
//   HA.legal(G)                  the cards the seat to play may play
//   HA.refusal(G, card)          why a card cannot be played now: 'turn', 'drawn', 'fit', or null
//   HA.canDraw(G)                true when the seat to play has no card that fits
//   HA.play(G, card, suit)       the game after the seat to play plays card (suit: the colour named for an 8)
//   HA.draw(G)                   the game after the seat to play draws
//   HA.pass(G)                   the game after the seat to play keeps the card drawn and passes
//   HA.choose(G, level, rnd)     what a computer does: { type: 'play', card, suit } | { type: 'draw' } | { type: 'pass' }
//   HA.bestSuit(hand, without)   the colour a hand holds most of, without the 8s and without one card
//   HA.apply(G, action)          the game after that action
//   HA.valid(G)                  true when a saved game holds together
(function factory(root) {
  'use strict';
  const HAND = 7;
  const suit = c => (c / 13) | 0;
  const rank = c => c % 13 + 1;
  const EIGHT = 8, ACE = 1, TWO = 2, JACK = 11;
  const special = c => { const r = rank(c); return r === EIGHT || r === ACE || r === TWO || r === JACK; };
  const points = c => { const r = rank(c); return r === EIGHT ? 50 : r > 10 ? 10 : r; };
  const handPoints = h => h.reduce((a, c) => a + points(c), 0);
  const sortHand = h => h.slice().sort((a, b) => suit(a) - suit(b) || rank(a) - rank(b));
  const clone = G => JSON.parse(JSON.stringify(G));
  const next = (G, seat) => (seat + G.dir + 4) % 4;
  const top = G => G.pile[G.pile.length - 1];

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

  function deal(G, rnd) {
    G.rs = Math.floor(rnd() * 4294967296);
    G.seed = Math.floor(rnd() * 4294967296);
    const deck = shuffle([...Array(52).keys()], stream(G));
    G.hands = [0, 1, 2, 3].map(s => sortHand(deck.slice(s * HAND, s * HAND + HAND)));
    G.stock = deck.slice(4 * HAND);
    // The first card of the défausse is a plain one: a special card goes back under the pioche.
    let c = G.stock.pop();
    while (special(c)) { G.stock.unshift(c); c = G.stock.pop(); }
    G.pile = [c];
    G.suit = suit(c);
    G.dir = 1;
    G.turn = G.round % 4;
    G.phase = 'play';
    G.drawn = null; G.n = 0;
    G.last = { kind: 'deal', seat: null, card: c };
    G.voids = [0, 1, 2, 3].map(() => [false, false, false, false]);
    G.noEight = [false, false, false, false];
    G.rankVoid = [0, 0, 0, 0];
    G.roundPts = null; G.out = null;
    return G;
  }
  function newGame(rnd = Math.random) {
    return deal({ v: 1, round: 0, scores: [0, 0, 0, 0], result: null }, rnd);
  }
  function nextRound(G, rnd = Math.random) {
    if (G.phase !== 'done') throw new Error('the round is not over');
    const g = clone(G);
    g.round++;
    return deal(g, rnd);
  }

  const fits = (G, c) => rank(c) === EIGHT || suit(c) === G.suit || rank(c) === rank(top(G));
  function refusal(G, card) {
    if (G.phase !== 'play' && G.phase !== 'drawn') return 'turn';
    if (!G.hands[G.turn].includes(card)) return 'turn';
    if (G.phase === 'drawn' && card !== G.drawn) return 'drawn';
    return fits(G, card) ? null : 'fit';
  }
  const legal = G => G.phase === 'play' || G.phase === 'drawn' ? G.hands[G.turn].filter(c => !refusal(G, c)) : [];
  const canDraw = G => G.phase === 'play' && !legal(G).length;

  // Takes up to n cards from the pioche for a seat. An empty pioche first takes back the défausse,
  // shuffled, except its top card. Returns the cards taken, and whether the défausse was shuffled in.
  function take(g, seat, n, fast = false) {
    const got = fast ? null : [];
    let shuffled = false, countGot = 0, firstCard = undefined;
    for (let i = 0; i < n; i++) {
      if (!g.stock.length && g.pile.length > 1) {
        const t = g.pile.pop();
        g.stock = shuffle(g.pile, stream(g));
        g.pile = [t];
        shuffled = true;
      }
      if (!g.stock.length) break;
      const c = g.stock.pop();
      if (countGot === 0) firstCard = c;
      countGot++;
      if (fast) g.hands[seat].push(c);
      else got.push(c);
    }
    if (!fast && got.length) g.hands[seat] = sortHand(g.hands[seat].concat(got));
    return fast ? { card: firstCard, shuffled } : { got, shuffled };
  }

  function endRound(g, out) {
    g.out = out;
    g.roundPts = g.hands.map(handPoints);
    g.scores = g.scores.map((v, s) => v + g.roundPts[s]);
    g.phase = 'done';
    g.drawn = null;
    if (Math.max(...g.scores) >= 100) {
      const low = Math.min(...g.scores);
      const winners = g.scores.flatMap((v, s) => v === low ? [s] : []);
      g.phase = 'over';
      g.result = { winners, winner: winners.includes(0) ? 0 : winners[0] };
    }
  }

  // The actions change g in place: the fast path for the computer's look-ahead. The public ones copy.
  function playIn(g, card, chosen, fast = false) {
    const seat = g.turn, hand = g.hands[seat];
    hand.splice(hand.indexOf(card), 1);
    g.pile.push(card);
    g.n++;
    g.drawn = null;
    g.voids[seat][suit(card)] = false;
    const r = rank(card);
    if (g.noEight && r === EIGHT) g.noEight[seat] = false;
    if (g.rankVoid) g.rankVoid[seat] &= ~(1 << r);
    g.suit = r === EIGHT && [0, 1, 2, 3].includes(chosen) ? chosen : suit(card);
    const last = fast ? null : { kind: 'play', seat, card, suit: g.suit, effect: r === EIGHT ? 'eight' : null, victim: null, got: [], shuffled: false };
    if (!fast) g.last = last;
    if (!hand.length) { endRound(g, seat); return g; }
    g.phase = 'play';
    if (r === ACE) {
      g.dir = -g.dir;
      if (last) last.effect = 'ace';
      g.turn = next(g, seat);
    } else if (r === TWO || r === JACK) {
      const v = next(g, seat);
      if (last) { last.effect = r === TWO ? 'two' : 'jack'; last.victim = v; }
      if (r === TWO) {
        const t = take(g, v, 2, fast);
        g.voids[v] = [false, false, false, false];
        if (g.noEight) g.noEight[v] = false;
        if (g.rankVoid) g.rankVoid[v] = 0;
        if (last) { last.got = t.got; last.shuffled = t.shuffled; }
      }
      g.turn = next(g, v);
    } else g.turn = next(g, seat);
    return g;
  }
  function drawIn(g, fast = false) {
    const seat = g.turn;
    g.n++;
    if (!g.noEight) g.noEight = [false, false, false, false];
    if (!g.rankVoid) g.rankVoid = [0, 0, 0, 0];
    const tr = rank(top(g));
    const t = take(g, seat, 1, fast);
    const c = fast ? t.card : t.got[0];
    if (!fast) g.last = { kind: 'draw', seat, card: c ?? null, fits: false, shuffled: t.shuffled };
    if (c === undefined) {
      // Nothing to draw: voids still hold and we also know seat lacked g.suit, 8, and tr.
      g.voids[seat][g.suit] = true;
      g.noEight[seat] = true;
      if (tr !== EIGHT) g.rankVoid[seat] |= 1 << tr;
      if (!fast) g.last.kind = 'empty';
      g.turn = next(g, seat);
      return g;
    }
    if (fits(g, c)) {
      g.voids[seat][g.suit] = true;
      g.noEight[seat] = true;
      if (tr !== EIGHT) g.rankVoid[seat] |= 1 << tr;
      g.phase = 'drawn'; g.drawn = c;
      if (!fast) g.last.fits = true;
    } else {
      // Drew a non-fitting card: prior voids in OTHER suits/ranks may now be filled,
      // but g.suit, 8, and tr are still guaranteed absent.
      g.voids[seat] = [false, false, false, false];
      g.voids[seat][g.suit] = true;
      g.noEight[seat] = true;
      g.rankVoid[seat] = tr !== EIGHT ? 1 << tr : 0;
      g.turn = next(g, seat);
    }
    return g;
  }
  function passIn(g, fast = false) {
    const seat = g.turn;
    g.n++;
    // Seat kept a card that fit (g.suit, 8, or rank(top)): clear those voids.
    g.voids[seat][g.suit] = false;
    if (g.noEight) g.noEight[seat] = false;
    if (g.rankVoid) g.rankVoid[seat] &= ~(1 << rank(top(g)));
    g.phase = 'play'; g.drawn = null;
    if (!fast) g.last = { kind: 'pass', seat };
    g.turn = next(g, seat);
    return g;
  }

  function play(G, card, chosen) {
    if (refusal(G, card)) throw new Error('illegal card ' + card);
    return playIn(clone(G), card, chosen);
  }
  function draw(G) {
    if (!canDraw(G)) throw new Error('cannot draw');
    return drawIn(clone(G));
  }
  function pass(G) {
    if (G.phase !== 'drawn') throw new Error('nothing to pass');
    return passIn(clone(G));
  }

  /* ---------- The computer players ----------
     Each one sees only its own hand, the défausse, the number of cards of each player, the scores, and
     the colours a player showed it lacked by drawing.
     Facile plays any card that fits, at random, and names any colour after an 8.
     Moyen keeps its 8s for when nothing else fits, plays the colour it holds most of, and names it
     after an 8.
     Difficile also gets rid of its big cards first, and of its 8s once a player is about to go out. It
     counts the cards seen, names a colour the next player showed it lacks, and keeps its 2s, valets
     and as for the player about to go out. */

  // How many cards of a colour a hand holds, without the 8s and without one card.
  const count = (hand, s, without) => { let n = 0; for (const x of hand) if (x !== without && suit(x) === s && rank(x) !== EIGHT) n++; return n; };
  // The colour a hand holds most of, without the 8s; ties go to the first colour.
  function bestSuit(hand, without) {
    let s = 0;
    for (let k = 1; k < 4; k++) if (count(hand, k, without) > count(hand, s, without)) s = k;
    return s;
  }

  function easy(G, cards, rnd) {
    const c = cards[Math.floor(rnd() * cards.length)];
    return { type: 'play', card: c, suit: rank(c) === EIGHT ? Math.floor(rnd() * 4) : undefined };
  }

  function medium(G, cards) {
    const hand = G.hands[G.turn];
    let best = -1, most = -1;
    for (const c of cards) {
      if (rank(c) === EIGHT) continue;
      // The card after which it holds the most cards of the colour on the table.
      const left = count(hand, suit(c), c);
      if (left > most) { most = left; best = c; }
    }
    if (best < 0) return { type: 'play', card: cards[0], suit: bestSuit(hand, cards[0]) };
    return { type: 'play', card: best };
  }

  // Fast tactical policy:
  // - Bug 1 fixed: when sizes[nx] === 1, 2/J/A decisively beat harmless K/Q/10/9.
  // - Bug 2 fixed: conserves J/2/A when danger > 2 (K/Q/10 beat J, while J still sheds before tiny cards).
  // - Bug 3 fixed: guaranteed last-8 finish when holding [8, non-8], and 8 never overrides a 2/J/A blocker vs 1-card nx.
  // - Rank-bridge connectivity, void-suit targeting, rankVoid bonus, and passing on a drawn Ace reversing into 1-card opp.
  const _seen = new Uint8Array(52);
  const _out = new Int8Array(4);

  function tactical(G, cards) {
    const seat = G.turn, hand = G.hands[seat], hLen = hand.length;
    const nx = next(G, seat), back = (seat - G.dir + 4) % 4, across = (seat + 2) & 3;
    const sNx = G.hands[nx].length, sBack = G.hands[back].length, sAcross = G.hands[across].length;
    const rankVoid = G.rankVoid || [0, 0, 0, 0];

    if (G.phase === 'drawn') {
      const c = cards[0], r = rank(c);
      if (r === ACE && sBack === 1 && sNx > 1) return { type: 'pass' };
      if (r === EIGHT && hLen > 1) {
        let bestS = 0, bestV = -Infinity;
        for (let s = 0; s < 4; s++) {
          const v = count(hand, s, c) * 3 + (G.voids[nx][s] ? (sNx <= 1 ? 3.5 : 2.2) : 0);
          if (v > bestV) { bestV = v; bestS = s; }
        }
        return { type: 'play', card: c, suit: bestS };
      }
      return { type: 'play', card: c };
    }

    if (hLen === 1) return { type: 'play', card: cards[0], suit: rank(cards[0]) === EIGHT ? 0 : undefined };

    let danger = 99;
    for (let s = 0; s < 4; s++) if (s !== seat && G.hands[s].length < danger) danger = G.hands[s].length;

    // Bug 3: guaranteed last-8 finish when holding [8, non-8] and non-8 is legal.
    if (hLen === 2) {
      let hasEight = false, legalNon8 = -1;
      for (let i = 0; i < hLen; i++) if (rank(hand[i]) === EIGHT) hasEight = true;
      if (hasEight) {
        for (let i = 0; i < cards.length; i++) if (rank(cards[i]) !== EIGHT) { legalNon8 = cards[i]; break; }
        if (legalNon8 >= 0) return { type: 'play', card: legalNon8 };
      }
    }

    _seen.fill(0);
    for (let i = 0; i < hLen; i++) _seen[hand[i]] = 1;
    const pile = G.pile;
    for (let i = 0; i < pile.length; i++) _seen[pile[i]] = 1;
    _out.fill(0);
    for (let c = 0; c < 52; c++) if (!_seen[c] && rank(c) !== EIGHT) _out[suit(c)]++;

    const suitVal = (s, without) => {
      let n = 0, pts = 0;
      for (let i = 0; i < hLen; i++) {
        const x = hand[i];
        if (x !== without && suit(x) === s && rank(x) !== EIGHT) { n++; pts += points(x); }
      }
      const vb = G.voids[nx][s] ? (sNx <= 1 ? 3.5 : 2.2) : 0;
      return n * 3.0 + pts * 0.14 + vb - _out[s] * 0.02;
    };

    let hasBlocker = false;
    if (sNx === 1 && sAcross > 1 && sBack > 1) {
      for (let i = 0; i < cards.length; i++) {
        const r = rank(cards[i]);
        if (r === TWO || r === JACK || r === ACE) { hasBlocker = true; break; }
      }
    }

    // Match-score urgency: shed big points faster as our score nears 100 or an opponent is low.
    const urgent = G.scores[seat] >= 80 ? 0.25 : 0;
    const ptW = (danger <= 2 ? 1.0 : 0.5) + urgent;

    let bestCard = cards[0], bestSuit = undefined, bestKey = -Infinity;
    for (let i = 0; i < cards.length; i++) {
      const c = cards[i], r = rank(c);
      let k, named;
      if (r === EIGHT) {
        let v = -Infinity;
        for (let s = 0; s < 4; s++) {
          const sv = suitVal(s, c);
          if (sv > v) { v = sv; named = s; }
        }
        // Keep 8 unless an opponent is at 1 card (and we have no 2/J/A blocker against sole 1-card nx).
        k = (danger <= 1 && !hasBlocker) ? v + 50 : v - 120;
      } else {
        k = suitVal(suit(c), c) + points(c) * ptW;
        // Bug 1: decisive attack on 1-card next player (beats K/Q/10 in the same suit cleanly);
        // Bug 2: conserve specials early (opening hand, nobody low) so K/Q/10 shed before J/2/A.
        if (r === TWO) {
          if (sNx === 1) k += 12;
          else if (sNx === 2) k += 6;
          else if (danger >= 4 && hLen >= 6) k -= 1.0;
        } else if (r === JACK) {
          if (sNx === 1) k += 8;
          else if (sNx === 2) k += 4;
          else if (danger >= 4 && hLen >= 6) k -= 0.5;
        } else if (r === ACE) {
          if (sNx === 1 && sBack > 1) k += 10;
          else if (sNx === 2 && sBack > 2) k += 6;
          else if (sBack === 1 && sNx > 1) k -= 10;
          else if (sBack === 2 && sNx > 2) k -= 6;
          else if (danger >= 4 && hLen >= 6) k -= 0.5;
        }
        if (sNx <= 2 && (rankVoid[nx] & (1 << r))) k += 2.5;
      }
      if (k > bestKey) { bestKey = k; bestCard = c; bestSuit = named; }
    }
    return { type: 'play', card: bestCard, suit: bestSuit };
  }

  function cloneFast(g) {
    return {
      round: g.round,
      scores: g.scores.slice(),
      hands: [g.hands[0].slice(), g.hands[1].slice(), g.hands[2].slice(), g.hands[3].slice()],
      stock: g.stock.slice(),
      pile: g.pile.slice(),
      suit: g.suit,
      dir: g.dir,
      turn: g.turn,
      phase: g.phase,
      drawn: g.drawn,
      rs: g.rs,
      seed: g.seed,
      n: g.n,
      voids: [g.voids[0].slice(), g.voids[1].slice(), g.voids[2].slice(), g.voids[3].slice()],
      noEight: g.noEight ? g.noEight.slice() : [false, false, false, false],
      rankVoid: g.rankVoid ? g.rankVoid.slice() : [0, 0, 0, 0],
      roundPts: null,
      out: null,
      result: null,
      last: null,
    };
  }

  // Samples a consistent world of the unseen cards (3 opponent hands + stock) matching voids, noEight,
  // and rankVoid. Reads ONLY what seat can legally observe (never opponent hands or stock order).
  function sampleWorld(G, seat, unseenCards, need, others, noEight, rankVoid, rnd) {
    const uLen = unseenCards.length;
    const pool = unseenCards.slice();
    const hands = [null, null, null, null];
    hands[seat] = G.hands[seat].slice();

    // Order opponents by most constrained first.
    const order = [0, 1, 2];
    const scoreCon = k => {
      const s = others[k];
      let c = 0;
      for (let i = 0; i < 4; i++) if (G.voids[s][i]) c += 4;
      if (noEight[s]) c += 2;
      if (rankVoid[s]) c += 1;
      return c;
    };
    order.sort((a, b) => scoreCon(b) - scoreCon(a));

    const tryDeal = (useRank, useEight, useVoid) => {
      shuffle(pool, rnd);
      const used = new Uint8Array(uLen);
      for (let oi = 0; oi < 3; oi++) {
        const k = order[oi], s = others[k], want = need[k];
        const h = [];
        const vs = G.voids[s], ne = useEight && noEight[s], rv = useRank ? rankVoid[s] : 0;
        for (let i = 0; i < uLen && h.length < want; i++) {
          if (used[i]) continue;
          const c = pool[i], r = rank(c);
          if (ne && r === EIGHT) continue;
          if (useVoid && r !== EIGHT && vs[suit(c)]) continue;
          if (rv && (rv & (1 << r))) continue;
          used[i] = 1;
          h.push(c);
        }
        if (h.length < want) return null;
        hands[s] = h;
      }
      const stock = [];
      for (let i = 0; i < uLen; i++) if (!used[i]) stock.push(pool[i]);
      return { hands, stock };
    };

    let dealt = null;
    for (let t = 0; t < 4 && !dealt; t++) dealt = tryDeal(true, true, true);
    if (!dealt) dealt = tryDeal(false, true, true);
    if (!dealt) dealt = tryDeal(false, false, true);
    if (!dealt) dealt = tryDeal(false, false, false);

    return {
      round: G.round,
      scores: G.scores.slice(),
      hands: dealt.hands,
      stock: dealt.stock,
      pile: G.pile.slice(),
      suit: G.suit,
      dir: G.dir,
      turn: G.turn,
      phase: G.phase,
      drawn: G.drawn,
      rs: Math.floor(rnd() * 4294967296),
      seed: G.seed,
      n: G.n,
      voids: [G.voids[0].slice(), G.voids[1].slice(), G.voids[2].slice(), G.voids[3].slice()],
      noEight: noEight.slice(),
      rankVoid: rankVoid.slice(),
      roundPts: null,
      out: null,
      result: null,
      last: null,
    };
  }

  // Cost of a finished rollout round for seat: minimizes roundPts[seat] - leader-weighted avg(others),
  // with strong match-score awareness near the 100-point game-ending boundary.
  function roundCost(g, seat) {
    if (g.phase === 'over') {
      if (g.result.winners.includes(seat)) return g.result.winners.length === 1 ? -110 : -45;
      const best = Math.min(...g.scores);
      return 110 + (g.scores[seat] - best) * 0.6;
    }
    const rp = g.roundPts || g.hands.map(handPoints);
    let wSum = 0, wPts = 0;
    for (let s = 0; s < 4; s++) {
      if (s === seat) continue;
      const pre = g.scores[s] - (g.roundPts ? rp[s] : 0);
      const w = Math.max(15, 105 - pre);
      wSum += w;
      wPts += w * rp[s];
    }
    let c = rp[seat] - wPts / wSum;
    const myS = g.scores[seat];
    let minOpp = Infinity, maxOpp = -Infinity;
    for (let s = 0; s < 4; s++) if (s !== seat) {
      if (g.scores[s] < minOpp) minOpp = g.scores[s];
      if (g.scores[s] > maxOpp) maxOpp = g.scores[s];
    }
    if (maxOpp >= 80) {
      if (myS < minOpp) c -= (maxOpp - 79) * 0.6;
      else if (myS > minOpp) c += (maxOpp - 79) * 0.6;
    }
    return c;
  }

  function applyFast(g, a) {
    if (a.type === 'draw') return drawIn(g, true);
    if (a.type === 'pass') return passIn(g, true);
    return playIn(g, a.card, a.suit, true);
  }

  function rolloutFast(g) {
    for (let step = 0; step < 120 && (g.phase === 'play' || g.phase === 'drawn'); step++) {
      const h = g.hands[g.turn];
      let cards;
      if (g.phase === 'drawn') cards = [g.drawn];
      else {
        cards = [];
        const tr = rank(top(g)), gs = g.suit;
        for (let i = 0; i < h.length; i++) {
          const c = h[i], r = rank(c);
          if (r === EIGHT || suit(c) === gs || r === tr) cards.push(c);
        }
      }
      if (!cards.length) drawIn(g, true);
      else applyFast(g, tactical(g, cards));
    }
    return g;
  }

  // Difficile PIMC look-ahead: samples consistent worlds and rolls out each candidate action using
  // the fixed tactical policy, minimizing expected round + match cost.
  function hard(G, cards, rnd, trials = 48) {
    const seat = G.turn, hand = G.hands[seat], hLen = hand.length;
    // Instant forced/winning moves:
    if (hLen === 1) return { type: 'play', card: cards[0], suit: rank(cards[0]) === EIGHT ? 0 : undefined };

    const nx = next(G, seat), back = (seat - G.dir + 4) % 4, across = (seat + 2) & 3;
    const sNx = G.hands[nx].length, sBack = G.hands[back].length, sAcross = G.hands[across].length;

    let danger = 99;
    for (let s = 0; s < 4; s++) if (s !== seat && G.hands[s].length < danger) danger = G.hands[s].length;

    // Guaranteed last-8 finish: when holding [8, non-8] with non-8 legal, ALWAYS play non-8 first!
    if (G.phase === 'play' && hLen === 2) {
      let hasEight = false, legalNon8 = -1;
      for (let i = 0; i < hLen; i++) if (rank(hand[i]) === EIGHT) hasEight = true;
      if (hasEight) {
        for (let i = 0; i < cards.length; i++) if (rank(cards[i]) !== EIGHT) { legalNon8 = cards[i]; break; }
        if (legalNon8 >= 0) return { type: 'play', card: legalNon8 };
      }
    }

    // Build non-dominated candidate actions (never let PIMC noise pick 4H over KH of the same suit!).
    const actions = [];
    if (G.phase === 'drawn') {
      const c = cards[0], r = rank(c);
      if (r === EIGHT) {
        for (let s = 0; s < 4; s++) actions.push({ type: 'play', card: c, suit: s });
      } else {
        actions.push({ type: 'play', card: c });
        if (r === ACE && sBack <= 2) actions.push({ type: 'pass' });
      }
    } else {
      const hasNon8 = cards.some(x => rank(x) !== EIGHT);
      const rankCnt = new Int8Array(14);
      for (let i = 0; i < hLen; i++) { const r = rank(hand[i]); if (r !== EIGHT) rankCnt[r]++; }
      // For each suit, keep at most the highest-point plain card (and highest non-bridge plain card if different).
      const bestPlain = [-1, -1, -1, -1];
      const bestPlainNonBridge = [-1, -1, -1, -1];
      let eightAdded = false;
      for (let i = 0; i < cards.length; i++) {
        const c = cards[i], r = rank(c), s = suit(c);
        if (r === EIGHT) {
          if (eightAdded || (hasNon8 && danger >= 3)) continue;
          eightAdded = true;
          if (!hasNon8) {
            for (let k = 0; k < 4; k++) actions.push({ type: 'play', card: c, suit: k });
          } else {
            const suits = [0, 1, 2, 3].sort((a, b) =>
              (count(hand, b, c) * 3 + (G.voids[nx][b] ? 7 : 0)) - (count(hand, a, c) * 3 + (G.voids[nx][a] ? 7 : 0)));
            actions.push({ type: 'play', card: c, suit: suits[0] });
            actions.push({ type: 'play', card: c, suit: suits[1] });
          }
        } else if (r === TWO || r === JACK || r === ACE) {
          actions.push({ type: 'play', card: c });
        } else {
          if (bestPlain[s] < 0 || points(c) > points(bestPlain[s])) bestPlain[s] = c;
          if (rankCnt[r] === 1 && (bestPlainNonBridge[s] < 0 || points(c) > points(bestPlainNonBridge[s]))) bestPlainNonBridge[s] = c;
        }
      }
      for (let s = 0; s < 4; s++) {
        if (bestPlain[s] >= 0) {
          actions.push({ type: 'play', card: bestPlain[s] });
          if (bestPlainNonBridge[s] >= 0 && bestPlainNonBridge[s] !== bestPlain[s] && points(bestPlainNonBridge[s]) >= points(bestPlain[s]) - 2) {
            actions.push({ type: 'play', card: bestPlainNonBridge[s] });
          }
        }
      }
    }

    if (actions.length === 1) return actions[0];

    // If next player is the sole 1-card threat and we have a blocking 2/J/A, filter out non-blocking 8s
    // so an 8 never overrides a blocker against a 1-card opponent.
    let cands = actions;
    if (G.phase === 'play' && sNx === 1 && sAcross > 1 && sBack > 1) {
      const hasBlocker = actions.some(a => a.type === 'play' && (rank(a.card) === TWO || rank(a.card) === JACK || rank(a.card) === ACE));
      if (hasBlocker) cands = actions.filter(a => a.type !== 'play' || rank(a.card) !== EIGHT);
    }
    if (cands.length === 1) return cands[0];

    // Focus PIMC rollouts on high-leverage positions where lookahead has high signal-to-noise:
    // low opponent hand (danger <= 2), short own hand (hLen <= 3), playing an 8, drawn Ace, or match endgame (>= 75).
    const maxScore = Math.max(G.scores[0], G.scores[1], G.scores[2], G.scores[3]);
    const playingEight = cands.some(a => a.type === 'play' && rank(a.card) === EIGHT);
    const highLeverage = danger <= 2 || hLen <= 3 || playingEight || G.phase === 'drawn' || maxScore >= 75;
    if (!highLeverage) return tactical(G, cards);

    // Compute unseen cards once (everything not in seat's hand and not in G.pile).
    const known = new Uint8Array(52);
    for (let i = 0; i < hLen; i++) known[hand[i]] = 1;
    for (let i = 0; i < G.pile.length; i++) known[G.pile[i]] = 1;
    const unseenCards = [];
    for (let c = 0; c < 52; c++) if (!known[c]) unseenCards.push(c);

    const others = [0, 1, 2, 3].filter(s => s !== seat);
    const need = others.map(s => G.hands[s].length);
    const noEight = G.noEight || [false, false, false, false];
    const rankVoid = G.rankVoid || [0, 0, 0, 0];

    const nCands = cands.length;
    const tac = tactical(G, cards);
    let tacIdx = cands.findIndex(a => a.type === tac.type && a.card === tac.card && a.suit === tac.suit);
    if (tacIdx < 0) { cands.push(tac); tacIdx = cands.length - 1; }
    const mCands = cands.length;
    const sumDiff = new Float64Array(mCands);
    const sumSq = new Float64Array(mCands);
    const nTrials = mCands >= 5 ? Math.min(trials, 48) : trials;

    for (let t = 0; t < nTrials; t++) {
      const world = sampleWorld(G, seat, unseenCards, need, others, noEight, rankVoid, rnd);
      const baseG = applyFast(cloneFast(world), cands[tacIdx]);
      if (baseG.phase === 'play' || baseG.phase === 'drawn') rolloutFast(baseG);
      const baseCost = roundCost(baseG, seat);
      for (let ci = 0; ci < mCands; ci++) {
        if (ci === tacIdx) continue;
        const g = applyFast(cloneFast(world), cands[ci]);
        if (g.phase === 'play' || g.phase === 'drawn') rolloutFast(g);
        const d = roundCost(g, seat) - baseCost;
        sumDiff[ci] += d;
        sumSq[ci] += d * d;
      }
    }

    // Paired-SE gating: override tactical only when a candidate beats it by a statistically meaningful margin.
    let bestIdx = tacIdx, bestMean = 0;
    for (let ci = 0; ci < mCands; ci++) {
      if (ci === tacIdx) continue;
      const mean = sumDiff[ci] / nTrials;
      const variance = Math.max(0, sumSq[ci] / nTrials - mean * mean);
      const se = Math.sqrt(variance / nTrials);
      if (mean < -1.5 * se && mean < bestMean) { bestMean = mean; bestIdx = ci; }
    }
    return cands[bestIdx];
  }

  // A random stream for one decision, from the round's seed and the position.
  const decisionRnd = G => seeded((G.seed ^ Math.imul(G.n + 1, 0x9E3779B1) ^ Math.imul(G.turn + 7, 0x85EBCA77)) >>> 0);
  const LEVELS = { facile: 0, moyen: 1, fort: 2 };
  function choose(G, level, rnd = decisionRnd(G), opts = {}) {
    const cards = legal(G);
    if (G.phase === 'play' && !cards.length) return { type: 'draw' };
    if (level === 'fort') return hard(G, cards, rnd, opts.trials || 64);
    if (level === 'facile') return easy(G, cards, rnd);
    return medium(G, cards);
  }

  // Plays one action chosen for the seat to play.
  function apply(G, a) {
    if (a.type === 'draw') return draw(G);
    if (a.type === 'pass') return pass(G);
    return play(G, a.card, a.suit);
  }

  // A saved game holds together: each card once, a known phase and seat, numbers where numbers go.
  function valid(G) {
    try {
      if (!G || typeof G !== 'object' || G.v !== 1) return false;
      if (!['play', 'drawn', 'done', 'over'].includes(G.phase)) return false;
      if (!Array.isArray(G.hands) || G.hands.length !== 4 || !G.hands.every(Array.isArray) || !Array.isArray(G.stock) || !Array.isArray(G.pile) || !G.pile.length) return false;
      const all = [...G.hands.flat(), ...G.stock, ...G.pile];
      if (all.length !== 52 || new Set(all).size !== 52 || !all.every(c => Number.isInteger(c) && c >= 0 && c < 52)) return false;
      if (![0, 1, 2, 3].includes(G.turn) || ![1, -1].includes(G.dir) || ![0, 1, 2, 3].includes(G.suit)) return false;
      if (!Array.isArray(G.scores) || G.scores.length !== 4 || !G.scores.every(Number.isFinite)) return false;
      if (!Number.isInteger(G.round) || G.round < 0 || !Number.isFinite(G.rs) || !Number.isFinite(G.seed)) return false;
      const seat = s => [0, 1, 2, 3].includes(s);
      // The card drawn is in the hand and fits, so the seat can play it.
      if (G.phase === 'drawn' && (!G.hands[G.turn].includes(G.drawn) || !fits(G, G.drawn))) return false;
      if ((G.phase === 'done' || G.phase === 'over') && (!Array.isArray(G.roundPts) || G.roundPts.length !== 4 || !G.roundPts.every(Number.isFinite))) return false;
      if ((G.phase === 'done' || G.phase === 'over') && !seat(G.out)) return false;
      if (G.phase === 'over' && (!G.result || !Array.isArray(G.result.winners) || !G.result.winners.length || !G.result.winners.every(seat) || !seat(G.result.winner))) return false;
      if ((G.phase === 'play' || G.phase === 'drawn') && !G.hands.every(h => h.length)) return false;
      // Fields a computer only reads: an old save without them gets them.
      if (!Array.isArray(G.voids) || G.voids.length !== 4 || !G.voids.every(v => Array.isArray(v) && v.length === 4))
        G.voids = [0, 1, 2, 3].map(() => [false, false, false, false]);
      if (!Array.isArray(G.noEight) || G.noEight.length !== 4)
        G.noEight = [false, false, false, false];
      if (!Array.isArray(G.rankVoid) || G.rankVoid.length !== 4 || !G.rankVoid.every(Number.isInteger))
        G.rankVoid = [0, 0, 0, 0];
      if (!Number.isInteger(G.n)) G.n = 0;
      // What just happened only drives the page: one it cannot show is replaced by the deal.
      const e = G.last;
      if (!e || typeof e !== 'object' || !(e.seat === null || seat(e.seat)) || !(e.victim == null || seat(e.victim)) || !(e.got === undefined || Array.isArray(e.got)))
        G.last = { kind: 'deal', seat: null, card: top(G) };
      if (G.phase !== 'drawn') G.drawn = null;
      return true;
    } catch (e) { return false; }
  }

  const api = { HAND, suit, rank, points, handPoints, special, sortHand, seeded, newGame, nextRound, legal, refusal, canDraw,
    play, draw, pass, choose, bestSuit, apply, valid, next, top, LEVELS };
  root.HA = api;
})(typeof self !== 'undefined' ? self : globalThis);
