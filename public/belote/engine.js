// Rules of the belote for four players in two teams, and the computer players. No DOM: the page loads
// it with <script> and the tests load it in Node.
//
// A card is a number as in lib/cards.js: suit = card / 13 (0 pique, 1 cœur, 2 carreau, 3 trèfle),
// rank = card % 13 + 1 (1 = as, 11 valet, 12 dame, 13 roi). The belote uses the 32 cards from the 7 to the as.
// Seats: 0 the player (bottom), 1 right, 2 across (his partner), 3 left. Play goes to the right, as in
// France: 0, 1, 2, 3. Team 0 is seats 0 and 2, team 1 is seats 1 and 3.
//
// A game G, plain JSON so it can be saved:
//   scores   [2] the totals of the two teams before this hand; target: 501
//   handNo   the hand number, from 0; dealer: the seat that deals
//   phase    'bid1' (taking the suit of the retourne), 'bid2' (naming another suit), 'play', 'done' or 'over'
//   hands    [4] the cards each seat holds, sorted
//   turnup   the retourne, the card turned face up; stock: the 11 cards still to deal after the bids
//   bids     [[seat, bid]] what each said in this deal: 'pass', 'take' (round 1) or a suit (round 2)
//   redeal   true on a new deal after everyone passed twice
//   turn     the seat to bid or play; leader: the seat that led the trick in progress
//   taker, trump   who took, and the trump suit, once someone took
//   trick    the cards of the trick in progress, from the leader; tricks: the tricks done (0..8)
//   won      [2] the card points each team took in this hand, with the dix de der: 10 for the last trick,
//            100 in a capot (FFB 9.2), so a capot makes 252
//   tricksWon [2] the tricks each team took
//   belote   the seat that holds the king and the queen of trumps, or null; said: how many of the two it played
//   log      [[seat, card]] every card played in this hand, in order
//   voids    [4][4] voids[seat][suit]: the seat showed it has no card of that suit
//   caps     [4] the seat showed it has no trump above this trump order (8: nothing shown)
//   last     the last trick done: { leader, cards, winner, pts }, or null
//   handPts  [2] the points the hand gave each team once done; outcome: 'made', 'dedans' or 'capot';
//            capot: the team that took every trick, or null
//   seed     the seed of the computers' choices: the same position always gets the same answer
//   result   null, or { winner } at the end of the game: the team with the most points
//
//   Belote.newGame(rnd)                   a new game, the first hand dealt; the player bids first
//   Belote.bid(G, choice)                 the game after the seat to bid says choice: 'pass', 'take' or a suit
//   Belote.bidOptions(G)                  what the seat to bid may say
//   Belote.legal(G), refusal(G, card)     the cards the seat to play may play; why a card may not be played
//   Belote.play(G, card)                  the game after the seat to play plays card
//   Belote.nextHand(G, rnd)               the next hand, dealt by the next seat
//   Belote.chooseBid(G, level, rnd)       what a computer says for the seat to bid
//   Belote.choosePlay(G, level, rnd)      the card a computer plays for the seat to play
//   Belote.check(G)                       true if a saved game is whole and fits the rules
(function factory(root) {
  'use strict';
  const RANKS = [1, 7, 8, 9, 10, 11, 12, 13];
  const DECK = [];
  for (let s = 0; s < 4; s++) for (const r of RANKS) DECK.push(s * 13 + r - 1);
  const suit = c => (c / 13) | 0;
  const rank = c => c % 13 + 1;
  const team = seat => seat % 2;
  // Orders from 0 (weakest) to 7. Trumps: V 9 A 10 R D 8 7. Other suits: A 10 R D V 9 8 7.
  const PLAIN_ORDER = { 7: 0, 8: 1, 9: 2, 11: 3, 12: 4, 13: 5, 10: 6, 1: 7 };
  const TRUMP_ORDER = { 7: 0, 8: 1, 12: 2, 13: 3, 10: 4, 1: 5, 9: 6, 11: 7 };
  const PLAIN_PTS = { 1: 11, 10: 10, 13: 4, 12: 3, 11: 2, 9: 0, 8: 0, 7: 0 };
  const TRUMP_PTS = { 11: 20, 9: 14, 1: 11, 10: 10, 13: 4, 12: 3, 8: 0, 7: 0 };
  const order = (c, trump) => suit(c) === trump ? TRUMP_ORDER[rank(c)] : PLAIN_ORDER[rank(c)];
  const points = (c, trump) => suit(c) === trump ? TRUMP_PTS[rank(c)] : PLAIN_PTS[rank(c)];
  const clone = G => JSON.parse(JSON.stringify(G));
  const LAST_TRICK = 10, LAST_CAPOT = 100, BELOTE = 20, CAPOT = 252, TOTAL = 162, TARGET = 501;

  // Compact 32-bit bitmask tables per trump suit: bit = suit * 8 + order(card, trump).
  const CARD_BIT = [0, 1, 2, 3].map(T => {
    const a = new Int8Array(52).fill(-1);
    for (const c of DECK) a[c] = suit(c) * 8 + order(c, T);
    return a;
  });
  const BIT_CARD = [0, 1, 2, 3].map(T => {
    const a = new Int8Array(32);
    for (const c of DECK) a[suit(c) * 8 + order(c, T)] = c;
    return a;
  });
  const BIT_PTS = [0, 1, 2, 3].map(T => {
    const a = new Int8Array(32);
    for (const c of DECK) a[suit(c) * 8 + order(c, T)] = points(c, T);
    return a;
  });

  // A hand as it is held: the trumps first, then the other suits in turn red and black, the strongest
  // card on the left of each suit.
  function sortHand(h, trump = null) {
    const suits = [0, 1, 3, 2];
    if (trump !== null) { suits.splice(suits.indexOf(trump), 1); suits.unshift(trump); }
    // Keep the colours apart after the trump: no two suits of the same colour side by side, when possible.
    const red = s => s === 1 || s === 2;
    const have = suits.filter(s => h.some(c => suit(c) === s));
    for (let i = 1; i < have.length - 1; i++) if (red(have[i]) === red(have[i - 1])) {
      const j = have.findIndex((s, k) => k > i && red(s) !== red(have[i - 1]));
      if (j > 0) [have[i], have[j]] = [have[j], have[i]];
    }
    return h.slice().sort((a, b) => have.indexOf(suit(a)) - have.indexOf(suit(b)) || order(b, trump) - order(a, trump));
  }

  function shuffle(a, rnd) {
    for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
    return a;
  }

  // The deal: 3 cards, then 2, to each player from the one after the dealer, and the retourne face up.
  function deal(G, rnd) {
    const deck = shuffle(DECK.slice(), rnd);
    const hands = [[], [], [], []];
    let k = 0;
    for (const n of [3, 2]) for (let i = 1; i <= 4; i++) { const s = (G.dealer + i) % 4; hands[s].push(...deck.slice(k, k + n)); k += n; }
    G.hands = hands.map(h => sortHand(h));
    G.turnup = deck[k++];
    G.stock = deck.slice(k);
    G.phase = 'bid1'; G.bids = []; G.redeal = false;
    G.turn = (G.dealer + 1) % 4; G.leader = G.turn;
    G.taker = null; G.trump = null;
    G.trick = []; G.tricks = 0; G.won = [0, 0]; G.tricksWon = [0, 0];
    G.belote = null; G.said = 0; G.log = [];
    G.voids = [0, 1, 2, 3].map(() => [false, false, false, false]); G.caps = [8, 8, 8, 8];
    G.last = null; G.handPts = null; G.outcome = null; G.capot = null;
    G.seed = Math.floor(rnd() * 4294967296);
    return G;
  }

  // The first dealer is on his left, so he speaks first.
  function newGame(rnd = Math.random) {
    return deal({ v: 1, target: TARGET, scores: [0, 0], handNo: 0, dealer: 3, result: null }, rnd);
  }
  function nextHand(G, rnd = Math.random) {
    const g = clone(G);
    g.handNo++;
    g.dealer = (g.dealer + 1) % 4;
    return deal(g, rnd);
  }

  // What the seat to bid may say. In the first round, take the suit of the retourne or pass. In the
  // second, name one of the three other suits or pass.
  function bidOptions(G) {
    if (G.phase === 'bid1') return ['take', 'pass'];
    if (G.phase === 'bid2') return [0, 1, 2, 3].filter(s => s !== suit(G.turnup)).concat('pass');
    return [];
  }
  function bid(G, choice) {
    if (!bidOptions(G).includes(choice)) throw new Error('bad bid ' + choice);
    const g = clone(G);
    g.redeal = false;
    g.bids.push([g.turn, choice]);
    if (choice !== 'pass') return take(g, g.turn, choice === 'take' ? suit(g.turnup) : choice);
    g.turn = (g.turn + 1) % 4;
    if (g.turn === (g.dealer + 1) % 4) {
      if (g.phase === 'bid1') g.phase = 'bid2';
      else {
        // Everyone passed twice: the next player deals again. The scores do not change.
        const next = nextHand(g, seeded(g.seed ^ 0x2545F491));
        next.handNo = g.handNo;
        next.redeal = true;
        return next;
      }
    }
    return g;
  }
  // The taker gets the retourne and 2 cards, the others 3, from the player after the dealer.
  function take(g, seat, trump) {
    g.taker = seat; g.trump = trump;
    g.hands[seat].push(g.turnup);
    let k = 0;
    for (let i = 1; i <= 4; i++) {
      const s = (g.dealer + i) % 4, n = s === seat ? 2 : 3;
      g.hands[s].push(...g.stock.slice(k, k + n)); k += n;
    }
    g.stock = [];
    g.hands = g.hands.map(h => sortHand(h, trump));
    const K = trump * 13 + 12, Q = trump * 13 + 11;
    const holder = g.hands.findIndex(h => h.includes(K) && h.includes(Q));
    g.belote = holder >= 0 ? holder : null;
    g.phase = 'play';
    g.leader = g.turn = (g.dealer + 1) % 4;
    return g;
  }

  // The seat and the card that win the cards played so far.
  function bestOf(cards, trump) {
    let best = 0;
    for (let i = 1; i < cards.length; i++) {
      const c = cards[i], b = cards[best];
      if (suit(c) === suit(b) ? order(c, trump) > order(b, trump) : suit(c) === trump) best = i;
    }
    return best;
  }
  const trickWinner = (leader, cards, trump) => (leader + bestOf(cards, trump)) % 4;

  // Why a card in hand may not be played, for the seat to play, or null.
  //   'suit'  he has the suit led;  'monter'  trumps were led and he has a higher trump;
  //   'couper'  he has none of the suit led, his partner is not winning, and he has a trump;
  //   'surcouper'  the trick is trumped by the other team and he has a higher trump.
  // As in the FFB rules (5.2): a player who must trump and cannot go higher plays a lower trump; he
  // discards only when he has no trump.
  function refusal(G, card) {
    const hand = G.hands[G.turn], T = G.trump;
    if (!G.trick.length) return null;
    const led = suit(G.trick[0]);
    const win = bestOf(G.trick, T), top = G.trick[win];
    const higher = c => suit(c) === T && (suit(top) !== T || order(c, T) > order(top, T));
    if (hand.some(c => suit(c) === led)) {
      if (suit(card) !== led) return 'suit';
      if (led === T && !higher(card) && hand.some(higher)) return 'monter';
      return null;
    }
    // He has none of the suit led. His partner winning: any card. Otherwise a trump, a higher one if he has one.
    const partnerWins = team((G.leader + win) % 4) === team(G.turn);
    const trumps = hand.filter(c => suit(c) === T);
    if (partnerWins || !trumps.length) return null;
    if (suit(top) === T && trumps.some(higher)) return higher(card) ? null : 'surcouper';
    return suit(card) === T ? null : 'couper';
  }
  const legal = G => G.phase === 'play' ? G.hands[G.turn].filter(c => !refusal(G, c)) : [];

  // The points of a finished hand. The taking team must score more than the other, belote counted.
  // If not, it is "dedans": the other team scores 162. Each team keeps its belote. All 8 tricks: capot, 252.
  function scoreHand(g) {
    const T = team(g.taker), D = 1 - T, bel = [0, 0];
    if (g.belote !== null) bel[team(g.belote)] = BELOTE;
    const pts = [0, 0];
    g.capot = g.tricksWon[0] === 8 ? 0 : g.tricksWon[1] === 8 ? 1 : null;
    if (g.capot !== null) {
      pts[g.capot] = CAPOT + bel[g.capot]; pts[1 - g.capot] = bel[1 - g.capot];
      g.outcome = g.capot === T ? 'capot' : 'dedans';
    } else if (g.won[T] + bel[T] > g.won[D] + bel[D]) {
      pts[T] = g.won[T] + bel[T]; pts[D] = g.won[D] + bel[D];
      g.outcome = 'made';
    } else {
      pts[D] = TOTAL + bel[D]; pts[T] = bel[T];
      g.outcome = 'dedans';
    }
    g.handPts = pts;
    g.scores = g.scores.map((v, t) => v + pts[t]);
    g.phase = 'done';
    // The game ends once a team reaches the target; the larger total wins. A tie plays one more hand.
    const [a, b] = g.scores;
    if (Math.max(a, b) >= g.target && a !== b) { g.phase = 'over'; g.result = { winner: a > b ? 0 : 1 }; }
  }

  // Changes g in place: the fast path for the computer's look-ahead.
  function playInPlace(g, card) {
    const seat = g.turn, hand = g.hands[seat], T = g.trump;
    hand.splice(hand.indexOf(card), 1);
    // What the card shows about the rest of the hand.
    if (g.trick.length) {
      const led = suit(g.trick[0]), win = bestOf(g.trick, T), top = g.trick[win];
      const partnerWins = team((g.leader + win) % 4) === team(seat);
      if (suit(card) !== led) g.voids[seat][led] = true;
      const beats = suit(card) === T && (suit(top) !== T || order(card, T) > order(top, T));
      if (led === T) {
        if (suit(card) === T && !beats) g.caps[seat] = Math.min(g.caps[seat], order(top, T));
      } else if (suit(card) !== led && !partnerWins) {
        // He had to trump: a discard shows no trump, a trump under the one played shows none higher.
        if (suit(card) !== T) g.voids[seat][T] = true;
        else if (suit(top) === T && !beats) g.caps[seat] = Math.min(g.caps[seat], order(top, T));
      }
    }
    if (g.belote === seat && suit(card) === T && (rank(card) === 12 || rank(card) === 13)) g.said++;
    g.trick.push(card);
    g.log.push([seat, card]);
    if (g.trick.length < 4) { g.turn = (seat + 1) % 4; return g; }
    const winner = trickWinner(g.leader, g.trick, T);
    let p = 0;
    for (const c of g.trick) p += points(c, T);
    g.tricks++;
    // The dix de der is 100 when the same team took the seven tricks before: a capot (FFB 9.2).
    if (g.tricks === 8) p += g.tricksWon[team(winner)] === 7 ? LAST_CAPOT : LAST_TRICK;
    g.won[team(winner)] += p;
    g.tricksWon[team(winner)]++;
    g.last = { leader: g.leader, cards: g.trick, winner, pts: p };
    g.trick = [];
    g.leader = g.turn = winner;
    if (g.tricks === 8) scoreHand(g);
    return g;
  }
  function play(G, card) {
    if (G.phase !== 'play' || !G.hands[G.turn].includes(card) || refusal(G, card)) throw new Error('illegal card ' + card);
    return playInPlace(clone(G), card);
  }

  /* ---------- The computer players ----------
     Each one knows only its own hand, the retourne, the bids and the cards played, and what the cards
     played show: the suits a player has no more, and the trumps it cannot hold. */

  // The cards a seat has not seen yet.
  function unseen(G, seat) {
    const known = new Set(G.hands[seat]);
    for (const [, c] of G.log) known.add(c);
    return DECK.filter(c => !known.has(c));
  }

  // Bidding by counting: the jack and the nine of trumps, the other trumps, the belote and the aces.
  // cards: the 5 cards and the retourne, which the taker always gets.
  function strength(cards, trump) {
    let v = 0;
    const tr = cards.filter(c => suit(c) === trump);
    for (const c of tr) v += { 11: 3.2, 9: 2.3, 1: 1.3, 10: 1.1, 13: .9, 12: .8, 8: .7, 7: .7 }[rank(c)];
    if (tr.includes(trump * 13 + 12) && tr.includes(trump * 13 + 11)) v += 1;
    if (tr.length >= 4) v += 1;
    for (let s = 0; s < 4; s++) {
      if (s === trump) continue;
      const side = cards.filter(c => suit(c) === s);
      if (side.some(c => rank(c) === 1)) v += 1.1;
      if (side.some(c => rank(c) === 10)) v += side.some(c => rank(c) === 1) ? .6 : .2;
      if (!side.length) v += .4;
    }
    return v;
  }
  const bidCards = G => G.hands[G.turn].concat(G.turnup);
  const BID_LEVEL = { facile: 5.2, moyen: 6.1 };
  function countBid(G, level, rnd) {
    const cards = bidCards(G), need = BID_LEVEL[level] + (level === 'facile' ? (rnd() - .5) * 3 : 0);
    if (G.phase === 'bid1') return strength(cards, suit(G.turnup)) >= need ? 'take' : 'pass';
    let best = 'pass', top = need;
    for (const s of bidOptions(G)) if (s !== 'pass') { const v = strength(cards, s); if (v >= top) { top = v; best = s; } }
    return best;
  }
  // Difficile and his partner try each suit on 72 common-random-number deals weighted by prior passes,
  // played to the end with match-score awareness near 501.
  function simBid(G, rnd, trials = 72) {
    const seat = G.turn, mine = G.hands[seat], me = team(seat);
    const rest = DECK.filter(c => !mine.includes(c) && c !== G.turnup);
    const options = bidOptions(G).filter(b => b !== 'pass');
    const turnupSuit = suit(G.turnup);
    // Candidates worth simulating.
    const cands = options.filter(b => strength(mine.concat(G.turnup), b === 'take' ? turnupSuit : b) >= 4.2);
    if (!cands.length) return 'pass';

    // Prior passes from other seats inform which unseen hands are plausible.
    const passed1 = new Set(), passed2 = new Set();
    for (const [s, b] of G.bids) {
      if (s === seat || b !== 'pass') continue;
      if (passed1.has(s)) passed2.add(s); else passed1.add(s);
    }

    // Generate common random pools ONCE across all candidate suits, weighted by prior passes.
    const pools = [];
    for (let t = 0; t < trials; t++) {
      const pool = shuffle(rest.slice(), rnd);
      let w = 1, k = 0;
      for (let s = 0; s < 4; s++) {
        if (s === seat) continue;
        const h5 = pool.slice(k, k + 5); k += 5;
        if (passed1.has(s)) {
          const st1 = strength(h5.concat(G.turnup), turnupSuit);
          w *= 0.12 + 0.88 / (1 + Math.exp((st1 - 6.3) / 0.9));
        }
        if (passed2.has(s)) {
          let maxSt = 0;
          for (let su = 0; su < 4; su++) if (su !== turnupSuit) {
            const st2 = strength(h5.concat(G.turnup), su);
            if (st2 > maxSt) maxSt = st2;
          }
          w *= 0.12 + 0.88 / (1 + Math.exp((maxSt - 6.5) / 0.9));
        }
      }
      pools.push([pool, w]);
    }

    // Match-score-aware threshold near 501.
    const myScore = G.scores[me], oppScore = G.scores[1 - me];
    let top = 8;
    if (oppScore >= G.target - 110 && oppScore > myScore) top = 2;
    else if (myScore >= G.target - 90 && myScore > oppScore) top = 10;

    let best = 'pass';
    for (const b of cands) {
      const trump = b === 'take' ? turnupSuit : b;
      let sum = 0, wSum = 0;
      for (let t = 0; t < trials; t++) {
        const [pool, weight] = pools[t];
        const g = fastClone(G);
        let k = 0;
        for (let s = 0; s < 4; s++) if (s !== seat) { g.hands[s] = pool.slice(k, k + 5); k += 5; }
        g.stock = pool.slice(k);
        const w = take(g, seat, trump);
        while (w.phase === 'play') playInPlace(w, heuristic(w, legal(w)));
        let val = w.handPts[me] - w.handPts[1 - me];
        if (w.phase === 'over') val += (w.result.winner === me ? G.target : -G.target) * 0.45;
        sum += val * weight;
        wSum += weight;
      }
      const ev = wSum > 0 ? sum / wSum : 0;
      if (ev > top) { top = ev; best = b; }
    }
    return best;
  }

  // The heuristic player, used by Moyen, by simBid, and as a fast rollout/eval helper.
  function heuristic(G, cards) {
    if (cards.length === 1) return cards[0];
    const seat = G.turn, T = G.trump, hand = G.hands[seat], me = team(seat);
    const out = unseen(G, seat);
    const outTrumps = out.filter(c => suit(c) === T).length;
    // Nobody else can hold a card above c in its suit.
    const master = c => !out.some(o => suit(o) === suit(c) && order(o, T) > order(c, T));
    const opp = s => team(s) !== me;
    // A card's cost when it is given away: its points, a trump costs more, and a master card is worth keeping.
    const cost = c => points(c, T) * 2 + order(c, T) * .3 + (suit(c) === T ? 12 : 0) + (master(c) && suit(c) !== T ? 10 : 0);
    const cheapest = list => list.reduce((a, b) => cost(b) < cost(a) ? b : a);
    const dearest = list => list.reduce((a, b) => points(b, T) > points(a, T) || (points(b, T) === points(a, T) && order(b, T) < order(a, T)) ? b : a);
    // Opponents who may still trump a suit: known void in it, and not known void in trumps.
    const oppCuts = s => outTrumps > 0 && [1, 3].some(k => { const o = (seat + k) % 4; return G.voids[o][s] && !G.voids[o][T]; });

    if (!G.trick.length) {
      const trumps = cards.filter(c => suit(c) === T);
      const plain = cards.filter(c => suit(c) !== T);
      const takers = team(G.taker) === me;
      // The taking team draws trumps smartly: cash master trump, or flush trumps without suiciding 2 weak trumps into J+9.
      if (takers && outTrumps > 0 && trumps.length) {
        const top = trumps.find(master);
        if (top !== undefined) return top;
        const myBestTr = trumps.reduce((a, b) => order(b, T) > order(a, T) ? b : a);
        const higherTrOut = out.filter(c => suit(c) === T && order(c, T) > order(myBestTr, T)).length;
        const lowTr = trumps.reduce((a, b) => order(b, T) < order(a, T) ? b : a);
        if (G.taker === seat && ((trumps.length >= 3 && higherTrOut <= 1) || trumps.length >= 4 || (trumps.length >= 2 && higherTrOut === 1 && outTrumps <= 3))) {
          return lowTr;
        }
        if (G.taker !== seat && G.tricks < 2 && points(lowTr, T) <= 4 && (trumps.length >= 2 || !plain.some(c => master(c) && !oppCuts(suit(c))))) {
          return lowTr;
        }
      }
      // Cash a sure master plain card (defenders pushing for dedans at 82 or takers running side aces).
      const sure = plain.filter(c => master(c) && !oppCuts(suit(c)));
      if (sure.length) return dearest(sure);
      if (!plain.length) return trumps.find(master) ?? trumps.reduce((a, b) => order(b, T) < order(a, T) ? b : a);
      // Otherwise lead a small card: favor partner ruff, defender short-suit ruff setup, avoid breaking unprotected 10s.
      const partner = (seat + 2) % 4;
      let pick = null, key = Infinity;
      for (const c of plain) {
        const s = suit(c), n = hand.filter(x => suit(x) === s).length;
        let k = points(c, T) * 2 + order(c, T) * .4;
        if (oppCuts(s)) k += 14;
        if (G.voids[partner][s] && !G.voids[partner][T] && outTrumps > 0) k -= 6;
        if (!takers && n === 1 && !master(c) && trumps.length > 0 && points(c, T) <= 4) k -= 3;
        if (hand.some(x => suit(x) === s && rank(x) === 10) && !hand.some(x => suit(x) === s && rank(x) === 1)) {
          if (rank(c) === 10) k += 8;
          else if (n <= 2) k += 6;
        }
        if (k < key) { key = k; pick = c; }
      }
      return pick;
    }

    const win = bestOf(G.trick, T), winSeat = (G.leader + win) % 4, top = G.trick[win];
    const led = suit(G.trick[0]);
    let trickPts = 0;
    for (const c of G.trick) trickPts += points(c, T);
    const after = [];
    for (let k = G.trick.length + 1; k < 4; k++) after.push((G.leader + k) % 4);
    // Can a player of the other team, still to play, beat card c?
    const beaten = c => after.some(s => {
      if (!opp(s)) return false;
      const voidLed = G.voids[s][led] || !out.some(o => suit(o) === led);
      const higherTrump = o => suit(o) === T && order(o, T) < G.caps[s] && (suit(c) !== T || order(o, T) > order(c, T));
      const canTrump = !G.voids[s][T] && out.some(higherTrump);
      if (suit(c) === T) return (led === T || voidLed) && canTrump;
      if (!voidLed && out.some(o => suit(o) === suit(c) && order(o, T) > order(c, T))) return true;
      return voidLed && canTrump;
    });
    const beats = c => bestOf(G.trick.concat(c), T) === G.trick.length;

    if (!opp(winSeat)) {
      // Partner wins the trick. If partner's card is safe, load points while protecting master plain Aces
      // and allowing "charger à l'atout" (loading non-master 10/A of trumps onto partner's master trump).
      if (!beaten(top)) {
        if (led === T && suit(cards[0]) === T) {
          const loadTr = cards.filter(c => !master(c) && points(c, T) >= 10);
          if (loadTr.length) return dearest(loadTr);
          const loadMid = cards.filter(c => !master(c) && points(c, T) >= 3 && outTrumps > 0);
          if (loadMid.length) return dearest(loadMid);
          return cheapest(cards);
        }
        const plain = cards.filter(c => suit(c) !== T);
        if (plain.length) {
          // Never throw away a safe master plain Ace/card when a non-master plain card exists.
          const loadable = plain.filter(c => !master(c) || oppCuts(suit(c)));
          if (loadable.length) {
            return loadable.reduce((a, b) => {
              const sa = points(a, T) * 3 + (rank(a) === 10 && !master(a) ? 4 : 0) - order(a, T) * .1;
              const sb = points(b, T) * 3 + (rank(b) === 10 && !master(b) ? 4 : 0) - order(b, T) * .1;
              return sb > sa ? b : a;
            });
          }
          return cheapest(plain);
        }
      }
      return cheapest(cards);
    }
    const winners = cards.filter(beats);
    if (winners.length) {
      const safe = winners.filter(c => !beaten(c));
      // The cheapest card that wins for sure (prefer non-trump over trump).
      if (safe.length) return safe.reduce((a, b) => (suit(a) === T) !== (suit(b) === T) ? (suit(a) === T ? b : a) : order(b, T) < order(a, T) ? b : a);
      const cut = winners.filter(c => suit(c) === T && led !== T);
      if (cut.length) return cut.reduce((a, b) => order(b, T) < order(a, T) ? b : a);
      // 2nd seat: take with master or cheap winner instead of blindly ducking; take 10+ point leads.
      if (G.trick.length === 1) {
        const masterWin = winners.find(c => suit(c) === led && master(c));
        if (masterWin !== undefined && (trickPts >= 10 || !oppCuts(led))) return masterWin;
        if (trickPts >= 10) return winners.reduce((a, b) => order(b, T) < order(a, T) ? b : a);
        const cheapWin = winners.filter(c => points(c, T) <= 4);
        if (cheapWin.length && trickPts >= 3) return cheapWin.reduce((a, b) => order(b, T) < order(a, T) ? b : a);
      }
      // 3rd seat: win over opponent's card when points are at stake or with a low-risk winner.
      if (G.trick.length === 2) {
        if (trickPts >= 10) return winners.reduce((a, b) => order(b, T) > order(a, T) ? b : a);
        const cheapWin = winners.filter(c => points(c, T) <= 4);
        if (cheapWin.length) return cheapWin.reduce((a, b) => order(b, T) < order(a, T) ? b : a);
        if (trickPts >= 4) return winners.reduce((a, b) => order(b, T) < order(a, T) ? b : a);
      }
    }
    return cheapest(cards);
  }

  // Facile: often any legal card; otherwise its highest card when it can win, and its lowest when not.
  function easy(G, cards, rnd) {
    if (rnd() < .45) return cards[Math.floor(rnd() * cards.length)];
    const T = G.trump;
    if (!G.trick.length) return cards.reduce((a, b) => order(b, T) > order(a, T) ? b : a);
    const win = cards.filter(c => bestOf(G.trick.concat(c), T) === G.trick.length);
    if (win.length) return win.reduce((a, b) => order(b, T) > order(a, T) ? b : a);
    return cards.reduce((a, b) => order(b, T) < order(a, T) ? b : a);
  }

  // Deals of the unseen cards that fit what the seat knows: how many cards each seat holds, the voids,
  // the trumps a seat cannot hold, and the retourne, which the taker holds until played. Each fitting
  // deal is equally likely: a card goes to a seat in proportion to the ways to deal the rest after it.
  function dealer(G, seat) {
    const others = [0, 1, 2, 3].filter(s => s !== seat);
    const T = G.trump;
    const turnupOut = G.taker !== seat && !G.log.some(x => x[1] === G.turnup);
    // After "Belote !", the other card of the pair is still in the hand that said it.
    const K = T * 13 + 12, Q = T * 13 + 11;
    const pending = G.belote !== null && G.belote !== seat && G.said === 1 ? (G.log.some(x => x[1] === K) ? Q : K) : null;
    const fits = (c, s) => {
      if (turnupOut && c === G.turnup) return s === G.taker;
      if (c === pending) return s === G.belote;
      if (G.voids[s][suit(c)]) return false;
      if (suit(c) === T && order(c, T) >= G.caps[s]) return false;
      return true;
    };
    const cards = unseen(G, seat);
    const masks = cards.map(c => others.reduce((m, s, k) => fits(c, s) ? m | 1 << k : m, 0));
    const need = others.map(s => G.hands[s].length);
    const n = cards.length;
    const memo = new Map();
    const ways = (i, a, b) => {
      const c = n - i - a - b;
      if (a < 0 || b < 0 || c < 0) return 0;
      if (i === n) return 1;
      const k = (i * 10 + a) * 10 + b;
      let w = memo.get(k);
      if (w !== undefined) return w;
      const m = masks[i];
      w = (m & 1 ? ways(i + 1, a - 1, b) : 0) + (m & 2 ? ways(i + 1, a, b - 1) : 0) + (m & 4 ? ways(i + 1, a, b) : 0);
      memo.set(k, w);
      return w;
    };
    if (need[0] + need[1] + need[2] !== n || !ways(0, need[0], need[1])) return null;
    return rnd => {
      const g = clone(G);
      for (const s of others) g.hands[s] = [];
      let a = need[0], b = need[1];
      for (let i = 0; i < n; i++) {
        const m = masks[i];
        const w = [m & 1 ? ways(i + 1, a - 1, b) : 0, m & 2 ? ways(i + 1, a, b - 1) : 0, m & 4 ? ways(i + 1, a, b) : 0];
        let r = rnd() * (w[0] + w[1] + w[2]), k = 0;
        while (k < 2 && (r -= w[k]) >= 0) k++;
        while (!w[k]) k--;
        if (k === 0) a--; else if (k === 1) b--;
        g.hands[others[k]].push(cards[i]);
      }
      for (const s of others) g.hands[s] = sortHand(g.hands[s], T);
      // An unannounced belote is not known: it comes from the deal imagined, whether or not the real deal has one.
      if (g.belote !== seat && g.said === 0) {
        const h = g.hands.findIndex(x => x.includes(K) && x.includes(Q));
        g.belote = h >= 0 ? h : null;
      }
      return g;
    };
  }
  const sampleDeal = (G, seat, rnd) => { const d = dealer(G, seat); return d ? d(rnd) : null; };

  // Bid-informed likelihood weight P(bids | world) for importance sampling (strictly from public info).
  // Calibrated for reconstructed 8-card hands (which average ~2 strength points higher than 6-card bid hands).
  function bidWeight(G, world, seat) {
    const turnupSuit = suit(G.turnup);
    const passed1 = new Set(), passed2 = new Set();
    for (const [s, b] of G.bids) {
      if (s === seat || b !== 'pass') continue;
      if (passed1.has(s)) passed2.add(s); else passed1.add(s);
    }
    const full = [0, 1, 2, 3].map(s => world.hands[s].slice());
    for (const [s, c] of G.log) full[s].push(c);
    let w = 1;
    if (G.taker !== seat) {
      const hT = full[G.taker];
      const stT = strength(hT, G.trump);
      const trCnt = hT.filter(c => suit(c) === G.trump).length;
      // Taker very rarely takes with < 2 trumps or very low trump strength.
      w *= (trCnt < 2 ? 0.15 : 1) * (0.08 + 0.92 / (1 + Math.exp(-(stT - 8.2) / 1.3)));
    }
    for (const s of passed1) {
      // A seat that passed bid1 rarely holds monster turnupSuit trumps (e.g. J+9+trump).
      const hS = full[s];
      const st1 = strength(hS, turnupSuit);
      w *= 0.15 + 0.85 / (1 + Math.exp((st1 - 9.2) / 1.2));
    }
    for (const s of passed2) {
      let maxSt = 0;
      for (let su = 0; su < 4; su++) if (su !== turnupSuit) {
        const st2 = strength(full[s], su);
        if (st2 > maxSt) maxSt = st2;
      }
      w *= 0.18 + 0.82 / (1 + Math.exp((maxSt - 9.8) / 1.2));
    }
    return w;
  }

  // Fast bitmask double-dummy alpha-beta solver for Belote:
  // - Tricks 3..7: exact double-dummy minimax to trick 8 (with equivalent-card pruning, move ordering, TT,
  //   dix de der, dedans threshold, capot, and 501 match-win bonus).
  // - Tricks 0..2: depth-limited 2-trick alpha-beta with fast bitmask leaf evaluation.
  function solveWorld(world, rootSeat, rootCards) {
    const T = world.trump, me = team(rootSeat), takerTeam = team(world.taker);
    const c2b = CARD_BIT[T], b2c = BIT_CARD[T], bPts = BIT_PTS[T];
    const bel0 = world.belote !== null && team(world.belote) === 0 ? BELOTE : 0;
    const bel1 = world.belote !== null && team(world.belote) === 1 ? BELOTE : 0;
    const baseS0 = world.scores[0], baseS1 = world.scores[1], target = world.target;

    const h = [0, 0, 0, 0];
    for (let s = 0; s < 4; s++) {
      let m = 0;
      for (const c of world.hands[s]) m |= 1 << c2b[c];
      h[s] = m;
    }

    // Score a completed 8-trick hand from me's perspective.
    function termEval(won0, tricks0) {
      let p0, p1;
      if (tricks0 === 8) { p0 = CAPOT + bel0; p1 = bel1; }
      else if (tricks0 === 0) { p0 = bel0; p1 = CAPOT + bel1; }
      else {
        const t0 = won0 + bel0, t1 = (TOTAL - won0) + bel1;
        if (takerTeam === 0) {
          if (t0 > t1) { p0 = t0; p1 = t1; } else { p0 = bel0; p1 = TOTAL + bel1; }
        } else {
          if (t1 > t0) { p0 = t0; p1 = t1; } else { p0 = TOTAL + bel0; p1 = bel1; }
        }
      }
      const s0 = baseS0 + p0, s1 = baseS1 + p1;
      let match = 0;
      if (Math.max(s0, s1) >= target && s0 !== s1) match = (s0 > s1) === (me === 0) ? target : -target;
      return (me === 0 ? p0 - p1 : p1 - p0) + match;
    }

    // Fast zero-allocation bitmask rollout from a trick boundary to trick 8, returning exact termEval.
    function rolloutFrom(leader, won0, tricks0, tricksDone) {
      let h0 = h[0], h1 = h[1], h2 = h[2], h3 = h[3];
      const rh = [h0, h1, h2, h3];
      const tShift = T * 8;
      let ld = leader, w0 = won0, t0 = tricks0;
      for (let tr = tricksDone; tr < 8; tr++) {
        let led = 0, winS = ld, topS = 0, topO = -1, pts = 0;
        for (let k = 0; k < 4; k++) {
          const seat = (ld + k) & 3;
          const hand = rh[seat];
          const oppMask = rh[(seat + 1) & 3] | rh[(seat + 3) & 3];
          const allOther = oppMask | rh[(seat + 2) & 3];
          let mask;
          if (k === 0) {
            mask = hand;
          } else {
            const ledBits = hand & (0xFF << (led * 8));
            if (ledBits) {
              if (led === T) {
                const hiMask = topO < 7 ? (((0xFF << (topO + 1)) & 0xFF) << tShift) : 0;
                mask = (ledBits & hiMask) || ledBits;
              } else mask = ledBits;
            } else {
              const trBits = hand & (0xFF << tShift);
              if ((winS & 1) === (seat & 1) || !trBits) mask = hand;
              else if (topS === T) {
                const hiMask = topO < 7 ? (((0xFF << (topO + 1)) & 0xFF) << tShift) : 0;
                mask = (trBits & hiMask) || trBits;
              } else mask = trBits;
            }
          }
          let b;
          if ((mask & (mask - 1)) === 0) {
            b = 31 - Math.clz32(mask);
          } else if (k === 0) {
            // Lead policy: draw master trump as taker, cash master plain cards, else play lowest-cost card.
            const trM = (mask >>> tShift) & 0xFF;
            const oppTr = (oppMask >>> tShift) & 0xFF;
            const allTr = (allOther >>> tShift) & 0xFF;
            b = -1;
            if ((seat & 1) === takerTeam && allTr && trM) {
              const myHi = 31 - Math.clz32(trM);
              const outHi = 31 - Math.clz32(allTr);
              if (myHi > outHi) b = tShift + myHi;
              else if (seat === world.taker && (trM & (trM - 1)) && myHi >= outHi - 1) b = tShift + 31 - Math.clz32(trM & -trM);
            }
            if (b < 0) {
              // Cash sure master plain card (not cuttable by opps).
              let bestP = -1;
              for (let s = 0; s < 4; s++) {
                if (s === T) continue;
                const sh = s * 8, sm = (mask >>> sh) & 0xFF;
                if (!sm) continue;
                const myHi = 31 - Math.clz32(sm);
                const otherS = (allOther >>> sh) & 0xFF;
                if (!otherS || myHi > 31 - Math.clz32(otherS)) {
                  // Check if either opp is void in s and holds trump.
                  const o1 = (seat + 1) & 3, o2 = (seat + 3) & 3;
                  const cut1 = !((rh[o1] >>> sh) & 0xFF) && ((rh[o1] >>> tShift) & 0xFF);
                  const cut2 = !((rh[o2] >>> sh) & 0xFF) && ((rh[o2] >>> tShift) & 0xFF);
                  if (!cut1 && !cut2) {
                    const p = bPts[sh + myHi];
                    if (p > bestP) { bestP = p; b = sh + myHi; }
                  }
                }
              }
            }
            if (b < 0) {
              // Cheapest non-trump, else lowest trump.
              const plainM = mask & ~(0xFF << tShift);
              const src = plainM || mask;
              let bestK = 1e9;
              for (let x = src; x; x &= x - 1) {
                const bit = 31 - Math.clz32(x & -x);
                const s = bit >> 3, o = bit & 7;
                let sc = bPts[bit] * 2 + o * 0.4;
                if (s === T) sc += 20;
                const o1 = (seat + 1) & 3, o2 = (seat + 3) & 3;
                if (s !== T && oppTr && ((!((rh[o1] >>> (s * 8)) & 0xFF) && ((rh[o1] >>> tShift) & 0xFF)) || (!((rh[o2] >>> (s * 8)) & 0xFF) && ((rh[o2] >>> tShift) & 0xFF)))) sc += 12;
                if (sc < bestK) { bestK = sc; b = bit; }
              }
            }
          } else {
            // Follow / discard / trump policy.
            const partnerWins = (winS & 1) === (seat & 1);
            // Check if any remaining opponent can beat topS/topO.
            let topBeaten = false;
            for (let j = k + 1; j < 4; j++) {
              const os = (ld + j) & 3;
              if ((os & 1) === (seat & 1)) continue;
              const oh = rh[os], oLed = (oh >>> (led * 8)) & 0xFF, oTr = (oh >>> tShift) & 0xFF;
              if (topS === T) {
                if ((led === T || !oLed) && oTr && 31 - Math.clz32(oTr) > topO) { topBeaten = true; break; }
              } else {
                if (oLed) { if (31 - Math.clz32(oLed) > topO) { topBeaten = true; break; } }
                else if (oTr) { topBeaten = true; break; }
              }
            }
            if (partnerWins && !topBeaten) {
              // Load points onto partner's sure trick while protecting master plain cards.
              let bestV = -1e9;
              for (let x = mask; x; x &= x - 1) {
                const bit = 31 - Math.clz32(x & -x);
                const s = bit >> 3, o = bit & 7, sh = s * 8;
                const otherS = (allOther >>> sh) & 0xFF;
                const isMaster = !otherS || o > 31 - Math.clz32(otherS);
                let v;
                if (s === T) {
                  v = led === T ? (!isMaster && bPts[bit] >= 10 ? 40 + bPts[bit] : -5 - o) : -50 - bPts[bit];
                } else {
                  v = isMaster ? -15 - bPts[bit] : bPts[bit] * 3 + (bPts[bit] === 10 ? 4 : 0) - o * 0.1;
                }
                if (v > bestV) { bestV = v; b = bit; }
              }
            } else if (!partnerWins) {
              // Find winning cards; prefer cheapest safe winner, else cheap cut or tactical win, else cheapest card.
              let bestWin = -1, bestWinSc = 1e9, bestLose = -1, bestLoseSc = 1e9;
              for (let x = mask; x; x &= x - 1) {
                const bit = 31 - Math.clz32(x & -x);
                const s = bit >> 3, o = bit & 7, sh = s * 8;
                const wins = s === topS ? o > topO : s === T;
                if (wins) {
                  let beaten = false;
                  for (let j = k + 1; j < 4; j++) {
                    const os = (ld + j) & 3;
                    if ((os & 1) === (seat & 1)) continue;
                    const oh = rh[os], oLed = (oh >>> (led * 8)) & 0xFF, oTr = (oh >>> tShift) & 0xFF;
                    if (s === T) {
                      if ((led === T || !oLed) && oTr && 31 - Math.clz32(oTr) > o) { beaten = true; break; }
                    } else {
                      if (oLed) { if (31 - Math.clz32(oLed) > o) { beaten = true; break; } }
                      else if (oTr) { beaten = true; break; }
                    }
                  }
                  if (!beaten) {
                    const sc = (s === T ? 20 : 0) + o;
                    if (sc < bestWinSc) { bestWinSc = sc; bestWin = bit; }
                  } else if (bestWinSc > 100) {
                    if (s === T && led !== T) {
                      const sc = 100 + o;
                      if (sc < bestWinSc) { bestWinSc = sc; bestWin = bit; }
                    } else if (pts >= 10 || (k === 2 && bPts[bit] <= 4)) {
                      const sc = 200 + (pts >= 10 && k === 2 ? -o : o);
                      if (sc < bestWinSc) { bestWinSc = sc; bestWin = bit; }
                    }
                  }
                }
                const otherS = (allOther >>> sh) & 0xFF;
                const isMaster = !otherS || o > 31 - Math.clz32(otherS);
                const lsc = bPts[bit] * 2 + o * 0.3 + (s === T ? 14 : 0) + (isMaster && s !== T ? 10 : 0);
                if (lsc < bestLoseSc) { bestLoseSc = lsc; bestLose = bit; }
              }
              b = bestWin >= 0 ? bestWin : bestLose;
            } else {
              // Partner winning but may be beaten: play cheapest card.
              let bestLose = -1, bestLoseSc = 1e9;
              for (let x = mask; x; x &= x - 1) {
                const bit = 31 - Math.clz32(x & -x);
                const s = bit >> 3, o = bit & 7, sh = s * 8;
                const otherS = (allOther >>> sh) & 0xFF;
                const isMaster = !otherS || o > 31 - Math.clz32(otherS);
                const lsc = bPts[bit] * 2 + o * 0.3 + (s === T ? 14 : 0) + (isMaster && s !== T ? 10 : 0);
                if (lsc < bestLoseSc) { bestLoseSc = lsc; bestLose = bit; }
              }
              b = bestLose;
            }
          }
          rh[seat] ^= 1 << b;
          const cs = b >> 3, co = b & 7;
          pts += bPts[b];
          if (k === 0) { led = cs; winS = seat; topS = cs; topO = co; }
          else if (cs === topS ? co > topO : cs === T) { winS = seat; topS = cs; topO = co; }
        }
        const wt = winS & 1;
        if (tr === 7) pts += (wt === 0 ? t0 === 7 : t0 === 0) ? LAST_CAPOT : LAST_TRICK;
        if (wt === 0) { w0 += pts; t0++; }
        ld = winS;
      }
      return termEval(w0, t0);
    }

    // Legal bitmask for seat given current trick state.
    function legalMaskOf(seat, trickLen, led, winSeat, topSuit, topOrd) {
      const hand = h[seat];
      if (!trickLen) return hand;
      const ledBits = hand & (0xFF << (led * 8));
      if (ledBits) {
        if (led === T) {
          const hiMask = topOrd < 7 ? (((0xFF << (topOrd + 1)) & 0xFF) << (T * 8)) : 0;
          const hi = ledBits & hiMask;
          return hi || ledBits;
        }
        return ledBits;
      }
      const trBits = hand & (0xFF << (T * 8));
      if ((winSeat & 1) === (seat & 1) || !trBits) return hand;
      if (topSuit === T) {
        const hiMask = topOrd < 7 ? (((0xFF << (topOrd + 1)) & 0xFF) << (T * 8)) : 0;
        const hi = trBits & hiMask;
        return hi || trBits;
      }
      return trBits;
    }

    // Exact equivalent-card pruning: drop redundant 0-pt adjacent cards (7/8/9 plain, 7/8 trump).
    function pruneEquiv(mask, occ) {
      let out = mask;
      for (let s = 0; s < 4; s++) {
        const sh = s * 8;
        const m = (out >>> sh) & 0xFF;
        if (!(m & (m - 1))) continue;
        const o = (occ >>> sh) & 0xFF;
        let drop = 0;
        if (s === T) {
          if ((m & 3) === 3) drop |= 2; // 7 & 8 of trumps both 0 pts
        } else {
          if ((m & 3) === 3) drop |= 2;
          if ((m & 6) === 6) drop |= 4;
          else if ((m & 5) === 5 && !(o & 2)) drop |= 4;
        }
        if (drop) out &= ~(drop << sh);
      }
      return out;
    }

    const exact = world.tricks >= 3;
    // Tricks 3..7: exact double-dummy alpha-beta to trick 8.
    const maxTricks = exact ? 8 : world.tricks + 1;
    const nodeLimit = exact ? (world.tricks === 3 ? 7500 : 60000) : 4000;
    const tt = exact ? new Map() : null;
    let nodes = 0;

    // Order moves into a small preallocated array at each ply (no GC pressure).
    const moveBuf = Array.from({ length: 36 }, () => new Int8Array(8));

    function ab(ply, seat, leader, trickLen, led, winSeat, topSuit, topOrd, trickPts, trickMask, won0, tricks0, tricksDone, alpha, beta) {
      if (tricksDone === 8) return termEval(won0, tricks0);
      if (trickLen === 0 && (tricksDone === maxTricks || nodes > nodeLimit)) return rolloutFrom(leader, won0, tricks0, tricksDone);
      nodes++;

      const alpha0 = alpha, beta0 = beta;
      let ttKey = null;
      if (tt && trickLen === 0 && tricksDone >= 4 && tricksDone <= 6) {
        ttKey = `${leader}|${h[0]}|${h[1]}|${h[2]}|${h[3]}|${won0}|${tricks0}`;
        const hit = tt.get(ttKey);
        if (hit !== undefined) {
          const [v, flag] = hit;
          if (flag === 0) return v;
          if (flag === 1 && v >= beta) return v;
          if (flag === 2 && v <= alpha) return v;
          if (flag === 1 && v > alpha) alpha = v;
          if (flag === 2 && v < beta) beta = v;
        }
      }

      const raw = legalMaskOf(seat, trickLen, led, winSeat, topSuit, topOrd);
      const mask = pruneEquiv(raw, h[0] | h[1] | h[2] | h[3] | trickMask);
      const maximizing = (seat & 1) === me;

      // Extract & order moves: trumps first, then high-to-low (good alpha-beta cutoffs).
      const buf = moveBuf[ply];
      let cnt = 0;
      const tShift = T * 8;
      let tm = (mask >>> tShift) & 0xFF;
      while (tm) {
        const hi = 31 - Math.clz32(tm);
        buf[cnt++] = tShift + hi;
        tm ^= 1 << hi;
      }
      let pm = mask & ~(0xFF << tShift);
      while (pm) {
        const hi = 31 - Math.clz32(pm);
        buf[cnt++] = hi;
        pm ^= 1 << hi;
      }

      let best = maximizing ? -1e9 : 1e9;
      for (let i = 0; i < cnt; i++) {
        const b = buf[i];
        const bit = 1 << b;
        const cs = b >> 3, co = b & 7;
        h[seat] ^= bit;

        let nLed = led, nWin = winSeat, nTopS = topSuit, nTopO = topOrd;
        if (trickLen === 0) {
          nLed = cs; nWin = seat; nTopS = cs; nTopO = co;
        } else if (cs === topSuit ? co > topOrd : cs === T) {
          nWin = seat; nTopS = cs; nTopO = co;
        }
        const nPts = trickPts + bPts[b];
        let val;
        if (trickLen < 3) {
          val = ab(ply + 1, (seat + 1) & 3, leader, trickLen + 1, nLed, nWin, nTopS, nTopO, nPts, trickMask | bit, won0, tricks0, tricksDone, alpha, beta);
        } else {
          const nDone = tricksDone + 1;
          let add = nPts;
          const wt = nWin & 1;
          const nTricks0 = tricks0 + (wt === 0 ? 1 : 0);
          if (nDone === 8) add += (wt === 0 ? tricks0 === 7 : tricks0 === 0) ? LAST_CAPOT : LAST_TRICK;
          const nWon0 = won0 + (wt === 0 ? add : 0);
          val = ab(ply + 1, nWin, nWin, 0, 0, 0, 0, 0, 0, 0, nWon0, nTricks0, nDone, alpha, beta);
        }

        h[seat] ^= bit;
        if (maximizing) {
          if (val > best) best = val;
          if (best > alpha) alpha = best;
        } else {
          if (val < best) best = val;
          if (best < beta) beta = best;
        }
        if (alpha >= beta) break;
      }

      if (ttKey !== null && nodes <= nodeLimit && tt.size < 8192) {
        const flag = best <= alpha0 ? 2 : best >= beta0 ? 1 : 0;
        tt.set(ttKey, [best, flag]);
      }
      return best;
    }

    // Set up current trick state before rootSeat plays.
    const trickLen = world.trick.length;
    let led = 0, winSeat = world.leader, topSuit = 0, topOrd = -1, trickPts = 0, trickMask = 0;
    for (let i = 0; i < trickLen; i++) {
      const c = world.trick[i], b = c2b[c], cs = b >> 3, co = b & 7;
      trickMask |= 1 << b;
      trickPts += bPts[b];
      if (i === 0) { led = cs; winSeat = world.leader; topSuit = cs; topOrd = co; }
      else if (cs === topSuit ? co > topOrd : cs === T) { winSeat = (world.leader + i) & 3; topSuit = cs; topOrd = co; }
    }

    // Score each legal root card in this world.
    const scores = new Map();
    const occ0 = h[0] | h[1] | h[2] | h[3] | trickMask;
    // Deduplicate equivalent root cards so we don't search identical 7/8/9 twice.
    const evalDone = new Map();
    for (const c of rootCards) {
      const b = c2b[c], cs = b >> 3, co = b & 7;
      // Check if an equivalent lower card was already evaluated.
      let equiv = null;
      if (bPts[b] === 0 && co > 0) {
        for (const prev of rootCards) {
          if (prev === c) break;
          const pb = c2b[prev];
          if ((pb >> 3) === cs && bPts[pb] === 0) {
            const lo = Math.min(pb, b), hi = Math.max(pb, b);
            const between = hi - lo > 1 ? ((occ0 >>> (lo + 1)) & ((1 << (hi - lo - 1)) - 1)) : 0;
            if (!between) { equiv = prev; break; }
          }
        }
      }
      if (equiv !== null) { scores.set(c, scores.get(equiv)); continue; }
      nodes = 0;
      const bit = 1 << b;
      h[rootSeat] ^= bit;
      let nLed = led, nWin = winSeat, nTopS = topSuit, nTopO = topOrd;
      if (trickLen === 0) { nLed = cs; nWin = rootSeat; nTopS = cs; nTopO = co; }
      else if (cs === topSuit ? co > topOrd : cs === T) { nWin = rootSeat; nTopS = cs; nTopO = co; }
      const nPts = trickPts + bPts[b];
      let val;
      if (trickLen < 3) {
        val = ab(1, (rootSeat + 1) & 3, world.leader, trickLen + 1, nLed, nWin, nTopS, nTopO, nPts, trickMask | bit, world.won[0], world.tricksWon[0], world.tricks, -1e9, 1e9);
      } else {
        const nDone = world.tricks + 1;
        let add = nPts;
        const wt = nWin & 1;
        const nTricks0 = world.tricksWon[0] + (wt === 0 ? 1 : 0);
        if (nDone === 8) add += (wt === 0 ? world.tricksWon[0] === 7 : world.tricksWon[0] === 0) ? LAST_CAPOT : LAST_TRICK;
        const nWon0 = world.won[0] + (wt === 0 ? add : 0);
        val = ab(1, nWin, nWin, 0, 0, 0, 0, 0, 0, 0, nWon0, nTricks0, nDone, -1e9, 1e9);
      }
      h[rootSeat] ^= bit;
      evalDone.set(c, val);
      scores.set(c, val);
    }
    return scores;
  }

  // Lightweight state copy for fast rollouts (avoids JSON.parse/stringify overhead).
  function fastClone(g) {
    return {
      target: g.target, scores: [g.scores[0], g.scores[1]], dealer: g.dealer, phase: g.phase,
      hands: [g.hands[0].slice(), g.hands[1].slice(), g.hands[2].slice(), g.hands[3].slice()],
      turnup: g.turnup, stock: [], bids: g.bids, turn: g.turn, leader: g.leader,
      taker: g.taker, trump: g.trump, trick: g.trick.slice(), tricks: g.tricks,
      won: [g.won[0], g.won[1]], tricksWon: [g.tricksWon[0], g.tricksWon[1]],
      belote: g.belote, said: g.said, log: g.log.slice(),
      voids: [g.voids[0].slice(), g.voids[1].slice(), g.voids[2].slice(), g.voids[3].slice()],
      caps: g.caps.slice(), last: null, handPts: null, outcome: null, capot: null, result: null,
    };
  }

  // Difficile: bid-weighted sampling WITHOUT replacement over consistent worlds.
  // - Tricks 3..7: exact double-dummy alpha-beta solver (dix de der, dedans, capot, 501).
  // - Tricks 0..2: fast imperfect-information heuristic rollouts (avoids early double-dummy strategy fusion).
  function monteCarlo(G, cards, rnd, trials) {
    const seat = G.turn, me = team(seat), total = new Map(cards.map(c => [c, 0]));
    const deal = dealer(G, seat);
    if (!deal) return heuristic(G, cards);
    const exactDD = G.tricks >= 3;
    const nWorlds = Math.min(trials, exactDD ? (G.tricks === 3 ? 22 : 32) : 48);
    // Efraimidis-Spirakis weighted sampling WITHOUT replacement from 2.5x cheap worlds:
    // every evaluated world is 100% distinct and follows the bid-informed posterior.
    const poolSize = Math.round(nWorlds * 2.5);
    const cands = [];
    for (let i = 0; i < poolSize; i++) {
      const world = deal(rnd);
      const w = Math.max(1e-4, bidWeight(G, world, seat));
      const u = Math.max(1e-9, rnd());
      cands.push([Math.log(u) / w, world]);
    }
    cands.sort((a, b) => b[0] - a[0]);
    if (exactDD) {
      for (let t = 0; t < nWorlds; t++) {
        const scores = solveWorld(cands[t][1], seat, cards);
        for (const c of cards) total.set(c, total.get(c) + scores.get(c));
      }
    } else {
      for (let t = 0; t < nWorlds; t++) {
        const world = cands[t][1];
        for (const c of cards) {
          const g = playInPlace(fastClone(world), c);
          while (g.phase === 'play') playInPlace(g, heuristic(g, legal(g)));
          const margin = g.handPts[me] - g.handPts[1 - me];
          const match = g.phase === 'over' ? (g.result.winner === me ? G.target : -G.target) : 0;
          total.set(c, total.get(c) + margin + match);
        }
      }
    }
    let best = cards[0];
    for (const c of cards) if (total.get(c) > total.get(best)) best = c;
    return best;
  }

  // A random stream for one decision, from the hand's seed and the position.
  function seeded(seed) {
    return () => {
      seed = (seed + 0x6D2B79F5) >>> 0;
      let t = seed;
      t = Math.imul(t ^ t >>> 15, t | 1);
      t ^= t + Math.imul(t ^ t >>> 7, t | 61);
      return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
  }
  const decisionRnd = (G, salt) => seeded((G.seed ^ Math.imul(G.log.length + G.bids.length * 40 + 1, 0x9E3779B1) ^ Math.imul(salt + 7, 0x85EBCA77)) >>> 0);

  const LEVELS = { facile: 0, moyen: 1, fort: 2 };
  function choosePlay(G, level, rnd = decisionRnd(G, G.turn), opts = {}) {
    const cards = legal(G);
    if (cards.length === 1) return cards[0];
    if (level === 'facile') return easy(G, cards, rnd);
    if (level === 'moyen') return heuristic(G, cards);
    return monteCarlo(G, cards, rnd, opts.trials || 48);
  }
  function chooseBid(G, level, rnd = decisionRnd(G, 20 + G.turn)) {
    if (level === 'fort') return simBid(G, rnd);
    return countBid(G, level, rnd);
  }

  // A saved game read back: every field there, of the right kind, and the 32 cards each in one place.
  function check(G) {
    try {
      const isCard = c => Number.isInteger(c) && DECK.includes(c);
      const isSeat = s => Number.isInteger(s) && s >= 0 && s < 4;
      const isSuit = isSeat;
      if (!G || typeof G !== 'object') return false;
      if (!['bid1', 'bid2', 'play', 'done', 'over'].includes(G.phase)) return false;
      if (!Array.isArray(G.scores) || G.scores.length !== 2 || !G.scores.every(Number.isFinite)) return false;
      if (!Number.isInteger(G.target) || G.target < 1 || !isSeat(G.dealer) || !Number.isInteger(G.handNo)) return false;
      if (!Array.isArray(G.hands) || G.hands.length !== 4 || !G.hands.every(h => Array.isArray(h) && h.every(isCard))) return false;
      if (!Array.isArray(G.log) || !G.log.every(x => Array.isArray(x) && isSeat(x[0]) && isCard(x[1]))) return false;
      if (!Array.isArray(G.trick) || !G.trick.every(isCard) || G.trick.length > 3) return false;
      if (!Array.isArray(G.stock) || !G.stock.every(isCard) || !isCard(G.turnup)) return false;
      if (!Array.isArray(G.bids) || !Array.isArray(G.voids) || G.voids.length !== 4 || !Array.isArray(G.caps) || G.caps.length !== 4) return false;
      if (!Array.isArray(G.won) || !Array.isArray(G.tricksWon) || !Number.isInteger(G.seed) || !isSeat(G.turn)) return false;
      const pair = (a, ok) => Array.isArray(a) && a.length === 2 && a.every(ok);
      if (!pair(G.won, Number.isInteger) || !pair(G.tricksWon, Number.isInteger)) return false;
      if (!G.bids.every(b => Array.isArray(b) && b.length === 2 && isSeat(b[0]) && (b[1] === 'pass' || b[1] === 'take' || isSuit(b[1])))) return false;
      if (!G.voids.every(v => Array.isArray(v) && v.length === 4 && v.every(x => typeof x === 'boolean'))) return false;
      if (!G.caps.every(c => Number.isInteger(c) && c >= 0 && c <= 8)) return false;
      if (!Number.isInteger(G.tricks) || G.tricks < 0 || G.tricks > 8) return false;
      const all = G.hands.flat().concat(G.log.map(x => x[1]), G.stock);
      if (G.phase.startsWith('bid')) all.push(G.turnup);
      if (new Set(all).size !== all.length || all.length !== 32) return false;
      if (G.phase.startsWith('bid')) {
        if (G.taker !== null || G.trump !== null) return false;
        if (!G.hands.every(h => h.length === 5) || G.stock.length !== 11 || G.log.length || G.trick.length || G.tricks) return false;
      } else {
        if (!isSeat(G.taker) || !isSuit(G.trump) || !isSeat(G.leader) || G.stock.length) return false;
        if (G.log.length !== G.tricks * 4 + G.trick.length || G.trick.length !== G.log.length % 4) return false;
        if (!G.hands.every((h, s) => h.length === 8 - G.tricks - (G.trick.length > ((s - G.leader + 4) % 4) ? 1 : 0))) return false;
        if (G.phase === 'play' && (G.tricks === 8 || G.turn !== (G.leader + G.trick.length) % 4)) return false;
        if (!(G.belote === null || isSeat(G.belote)) || ![0, 1, 2].includes(G.said)) return false;
        const L = G.last;
        if (L !== null && !(L && isSeat(L.leader) && isSeat(L.winner) && Array.isArray(L.cards) && L.cards.length === 4 && L.cards.every(isCard) && Number.isInteger(L.pts))) return false;
        if (G.phase !== 'play' && (G.tricks !== 8 || !pair(G.handPts, Number.isInteger) || !['made', 'dedans', 'capot'].includes(G.outcome) || ![null, 0, 1].includes(G.capot))) return false;
        if (G.phase === 'over' && !(G.result && (G.result.winner === 0 || G.result.winner === 1))) return false;
      }
      return true;
    } catch (e) { return false; }
  }

  const api = { DECK, RANKS, TARGET, suit, rank, team, order, points, sortHand, newGame, nextHand, bidOptions, bid, legal, refusal,
    play, bestOf, trickWinner, strength, chooseBid, choosePlay, sampleDeal, unseen, seeded, check, LEVELS };
  root.Belote = api;
})(typeof self !== 'undefined' ? self : globalThis);
