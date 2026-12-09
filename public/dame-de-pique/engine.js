// Rules of the dame de pique (Hearts) for four players, and the computer players. No DOM: the page
// loads it with <script> and the tests load it in Node.
//
// A card is 0..51 as in lib/cards.js: suit = card / 13 (0 pique, 1 cœur, 2 carreau, 3 trèfle),
// rank = card % 13 + 1 (1 = as). The as is the highest card of its suit.
// Seats: 0 the player (bottom), 1 left, 2 across, 3 right. Play goes to the left: 0, 1, 2, 3.
//
// A game G, plain JSON so it can be saved:
//   scores   [4] the totals before this hand
//   handNo   the hand number, from 0; it sets the pass: left, right, across, none
//   hands    [4] the cards each seat holds, sorted
//   phase    'pass' (choosing the 3 cards), 'play', 'done' (the hand is scored) or 'over'
//   gave     [4] the 3 cards each seat passed, or null before the pass or on a hand without pass
//   leader   the seat that led the trick in progress; turn: the seat to play
//   trick    the cards of the trick in progress, in order from the leader
//   tricks   the tricks done in this hand (0..13); broken: a heart has been played
//   pts      [4] the points taken in this hand
//   log      [[seat, card]] every card played in this hand, in order
//   voids    [4][4] voids[seat][suit]: the seat showed it has no card of that suit
//   only     [4] what a seat showed it holds only: 'points' (it threw a point card on the first trick),
//            'hearts' (it led a heart before hearts were broken), or null
//   seed     the seed of the computers' choices: the same position always gets the same answer,
//            so an undo followed by the same card replays the same game
//   last     the last trick done: { leader, cards, winner, pts }, or null
//   handPts  [4] the points scored by the hand once done, after the moon; moon: the seat that took
//            all 26 points, or null
//   qsTo     the seat that took the queen of spades in this hand, or null
//   result   null, or { winners, winner } at the end of the game: winners holds every seat with the
//            lowest score (they share the win); winner is the player (0) if he is one of them
//
//   DDP.newGame(rnd)                  a new game, hand 0 dealt
//   DDP.passTarget(G, seat)           the seat that receives this seat's cards, or null
//   DDP.doPass(G, picks)              the game after every seat passes picks[seat] (3 cards each)
//   DDP.legal(G)                      the cards the seat to play may play
//   DDP.refusal(G, card)              why a card in hand cannot be played: 'suit', 'first', 'hearts', or null
//   DDP.play(G, card)                 the game after the seat to play plays card
//   DDP.nextHand(G, rnd)              the next hand, dealt
//   DDP.choosePass(G, seat, level, rnd)  the 3 cards a computer passes
//   DDP.choosePlay(G, level, rnd)        the card a computer plays for the seat to play
(function factory(root) {
  'use strict';
  const QS = 11, TWO_CLUBS = 40, HEARTS = 1, SPADES = 0, CLUBS = 3;
  const suit = c => (c / 13) | 0;
  const power = c => { const r = c % 13 + 1; return r === 1 ? 14 : r; };
  const points = c => c === QS ? 13 : suit(c) === HEARTS ? 1 : 0;
  const isPoint = c => points(c) > 0;
  const sortHand = h => h.slice().sort((a, b) => suit(a) - suit(b) || power(a) - power(b));
  const PASS_OFFSET = [1, 3, 2, 0]; // left, right, across, none
  const clone = G => JSON.parse(JSON.stringify(G));

  function shuffle(a, rnd) {
    for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
    return a;
  }

  function deal(G, rnd) {
    const deck = shuffle([...Array(52).keys()], rnd);
    G.hands = [0, 1, 2, 3].map(s => sortHand(deck.slice(s * 13, s * 13 + 13)));
    G.gave = null; G.trick = []; G.tricks = 0; G.broken = false; G.pts = [0, 0, 0, 0];
    G.log = []; G.voids = [0, 1, 2, 3].map(() => [false, false, false, false]); G.only = [null, null, null, null];
    G.seed = Math.floor(rnd() * 4294967296);
    G.last = null; G.handPts = null; G.moon = null; G.qsTo = null;
    if (PASS_OFFSET[G.handNo % 4]) G.phase = 'pass';
    else startPlay(G);
    return G;
  }
  function startPlay(G) {
    G.phase = 'play';
    G.leader = G.turn = G.hands.findIndex(h => h.includes(TWO_CLUBS));
  }

  function newGame(rnd = Math.random) {
    return deal({ v: 1, scores: [0, 0, 0, 0], handNo: 0, result: null }, rnd);
  }
  function nextHand(G, rnd = Math.random) {
    const g = clone(G);
    g.handNo++;
    return deal(g, rnd);
  }

  const passTarget = (G, seat) => { const o = PASS_OFFSET[G.handNo % 4]; return o ? (seat + o) % 4 : null; };
  // Every seat gives its 3 cards at the same time, so nobody passes on a card just received.
  function doPass(G, picks) {
    const g = clone(G);
    for (let s = 0; s < 4; s++) {
      const p = picks[s];
      if (!Array.isArray(p) || p.length !== 3 || new Set(p).size !== 3 || !p.every(c => G.hands[s].includes(c)))
        throw new Error('bad pass for seat ' + s);
    }
    for (let s = 0; s < 4; s++) g.hands[s] = g.hands[s].filter(c => !picks[s].includes(c));
    for (let s = 0; s < 4; s++) g.hands[passTarget(G, s)].push(...picks[s]);
    g.hands = g.hands.map(sortHand);
    g.gave = picks.map(p => p.slice());
    startPlay(g);
    return g;
  }

  // Why a card cannot be played, for the seat to play.
  function refusal(G, card) {
    const hand = G.hands[G.turn];
    if (G.trick.length) {
      const led = suit(G.trick[0]);
      if (suit(card) !== led && hand.some(c => suit(c) === led)) return 'suit';
      if (G.tricks === 0 && isPoint(card) && hand.some(c => suit(c) !== led && !isPoint(c))) return 'first';
      return null;
    }
    if (G.tricks === 0) return card === TWO_CLUBS ? null : 'two';
    if (suit(card) === HEARTS && !G.broken && hand.some(c => suit(c) !== HEARTS)) return 'hearts';
    return null;
  }
  const legal = G => G.phase === 'play' ? G.hands[G.turn].filter(c => !refusal(G, c)) : [];

  function trickWinner(leader, cards) {
    const led = suit(cards[0]);
    let best = 0;
    for (let i = 1; i < cards.length; i++) if (suit(cards[i]) === led && power(cards[i]) > power(cards[best])) best = i;
    return (leader + best) % 4;
  }

  // The hand's points once all 13 tricks are done. Taking all 26 is "shooting the moon":
  // that player scores 0 and each other player 26.
  function scoreHand(g) {
    const moon = g.pts.indexOf(26);
    g.moon = moon >= 0 ? moon : null;
    g.handPts = moon >= 0 ? g.pts.map((_, s) => s === moon ? 0 : 26) : g.pts.slice();
    g.scores = g.scores.map((v, s) => v + g.handPts[s]);
    g.phase = 'done';
    // The game ends once a score reaches 100. The lowest score wins; players tied for it share the win,
    // as in the French rules and in Windows.
    if (Math.max(...g.scores) >= 100) {
      const low = Math.min(...g.scores);
      const winners = g.scores.flatMap((v, s) => v === low ? [s] : []);
      g.phase = 'over';
      g.result = { winners, winner: winners.includes(0) ? 0 : winners[0] };
    }
  }

  // Changes g in place: the fast path for the computer's look-ahead.
  function playInPlace(g, card) {
    const seat = g.turn, hand = g.hands[seat];
    hand.splice(hand.indexOf(card), 1);
    if (g.trick.length && suit(card) !== suit(g.trick[0])) {
      g.voids[seat][suit(g.trick[0])] = true;
      if (g.tricks === 0 && isPoint(card)) g.only[seat] = g.only[seat] || 'points';
    }
    if (!g.trick.length && suit(card) === HEARTS && !g.broken) g.only[seat] = 'hearts';
    if (suit(card) === HEARTS) g.broken = true;
    g.trick.push(card);
    g.log.push([seat, card]);
    if (g.trick.length < 4) { g.turn = (seat + 1) % 4; return g; }
    const winner = trickWinner(g.leader, g.trick);
    let p = 0;
    for (const c of g.trick) p += points(c);
    g.pts[winner] += p;
    if (g.trick.includes(QS)) g.qsTo = winner;
    g.last = { leader: g.leader, cards: g.trick, winner, pts: p };
    g.trick = []; g.tricks++;
    g.leader = g.turn = winner;
    if (g.tricks === 13) scoreHand(g);
    return g;
  }
  function play(G, card) {
    if (G.phase !== 'play' || !G.hands[G.turn].includes(card) || refusal(G, card)) throw new Error('illegal card ' + card);
    return playInPlace(clone(G), card);
  }

  /* ---------- The computer players ----------
     Each one knows only its own hand, the cards played, the voids shown, and the cards it passed.
     Facile plays simple rules with some chance. Moyen plays careful rules. Difficile tries each card
     on many possible deals of the unseen cards and keeps the card that costs it the fewest points. */

  // What a seat can see: the cards nobody has shown it yet.
  function unseen(G, seat) {
    const known = new Set(G.hands[seat]);
    for (const [, c] of G.log) known.add(c);
    const out = [];
    for (let c = 0; c < 52; c++) if (!known.has(c)) out.push(c);
    return out;
  }
  const played = (G, c) => G.log.some(x => x[1] === c);

  function cloneFast(g) {
    return {
      scores: g.scores.slice(),
      hands: [g.hands[0].slice(), g.hands[1].slice(), g.hands[2].slice(), g.hands[3].slice()],
      phase: g.phase,
      leader: g.leader,
      turn: g.turn,
      trick: g.trick.slice(),
      tricks: g.tricks,
      broken: g.broken,
      pts: g.pts.slice(),
      log: g.log.slice(),
      voids: [g.voids[0].slice(), g.voids[1].slice(), g.voids[2].slice(), g.voids[3].slice()],
      only: g.only.slice(),
      last: g.last,
      handPts: g.handPts,
      moon: g.moon,
      qsTo: g.qsTo,
      result: g.result,
      gave: null,
    };
  }

  // The heuristic player, used by Moyen, with clean void-aware leading and following.
  function heuristic(G, cards) {
    cards = cards.slice();
    const seat = G.turn, hand = G.hands[seat];
    if (cards.length === 1) return cards[0];
    const out = new Set(unseen(G, seat));
    const qsOut = out.has(QS);
    let heartsOut = 0;
    for (const o of out) if (suit(o) === HEARTS) heartsOut++;
    const bySuit = s => cards.filter(c => suit(c) === s);
    const high = list => list.reduce((a, b) => power(b) > power(a) ? b : a);
    const low = list => list.reduce((a, b) => power(b) < power(a) ? b : a);

    if (!G.trick.length) {
      // Lead. Without the queen of spades, low spades chase it out while it is still out.
      const spades = bySuit(SPADES);
      const lowSp = spades.filter(c => power(c) < 12);
      if (qsOut && lowSp.length >= 2 && !spades.some(c => power(c) > 12)) return low(lowSp);
      // Otherwise the lead least likely to win: the suit where more unseen cards beat it.
      let best = null, bestScore = Infinity;
      for (const c of cards) {
        if (c === QS) continue;
        const s = suit(c);
        let higher = 0, lower = 0;
        for (const o of out) if (suit(o) === s) { if (power(o) > power(c)) higher++; else lower++; }
        let voidOpp = 0;
        for (let o = 0; o < 4; o++) if (o !== seat && G.voids[o][s]) voidOpp++;
        let score = (higher ? -higher * 2 : 20) + lower;
        if (s === SPADES && power(c) > 12 && qsOut) score += 30;
        if (s === HEARTS) score += (higher === 0 && heartsOut > 0 ? 10 : 3);
        else if (voidOpp > 0 && higher === 0 && (qsOut || heartsOut > 0)) score += (qsOut ? 14 : 6) * voidOpp;
        if (score < bestScore) { bestScore = score; best = c; }
      }
      return best ?? low(cards);
    }

    const led = suit(G.trick[0]);
    const winner = trickWinner(G.leader, G.trick);
    const winCard = G.trick[(winner - G.leader + 4) % 4];
    const lastToPlay = G.trick.length === 3;
    let behindVoid = !lastToPlay;
    for (let k = G.trick.length + 1; k < 4; k++) {
      if (!G.voids[(G.leader + k) % 4][led]) { behindVoid = false; break; }
    }
    const effectiveLast = lastToPlay || behindVoid;
    let trickPts = 0;
    for (const c of G.trick) trickPts += points(c);

    // A moon in the making: the player winning this trick has taken every point so far, and enough of
    // them to go on. Give it no point card, and take the trick when it holds points: a few points
    // here cost less than 26.
    const taken = G.pts.reduce((a, b) => a + b, 0);
    const moonBy = winner !== seat && taken >= 8 && G.pts[winner] === taken;
    if (moonBy) {
      const beat = cards.filter(c => suit(c) === led && power(c) > power(winCard));
      if (trickPts > 0 && beat.length) {
        const noQ = beat.filter(c => c !== QS);
        return (noQ.length ? noQ : beat).reduce((a, b) => power(b) < power(a) ? b : a);
      }
      const clean = cards.filter(c => !isPoint(c));
      if (clean.length && clean.length < cards.length) cards = clean;
    }

    if (suit(cards[0]) === led && cards.every(c => suit(c) === led)) {
      // Following suit.
      const under = cards.filter(c => power(c) < power(winCard));
      if (led === SPADES && cards.includes(QS) && power(winCard) > 12) return QS; // the queen under the ace or king
      if (lastToPlay && trickPts === 0) {
        // A clean trick: win it with the highest card, but never with the queen of spades.
        const safe = cards.filter(c => c !== QS);
        if (safe.length) return high(safe);
      }
      if (under.length) {
        return high(under);
      }
      // Every card wins: the last player (or effectively last) wins with its highest; an earlier one hopes to be beaten.
      const noQ = cards.filter(c => c !== QS);
      if (led === SPADES && qsOut && !effectiveLast) {
        const belowQ = noQ.filter(c => power(c) < 12);
        if (belowQ.length) return high(belowQ);
      }
      const list = noQ.length ? noQ : cards;
      return effectiveLast ? high(list) : low(list);
    }

    // Void in the suit led: throw the most dangerous card.
    if (cards.includes(QS)) return QS;
    if (qsOut) {
      const big = cards.filter(c => suit(c) === SPADES && power(c) > 12);
      if (big.length) return high(big);
    }
    const hearts = bySuit(HEARTS);
    if (hearts.length) return high(hearts);
    // The highest card of the shortest suit, to make a new void.
    let pick = null, key = -Infinity;
    for (const c of cards) {
      const n = hand.filter(x => suit(x) === suit(c)).length;
      const k = power(c) * 2 - n * 3;
      if (k > key) { key = k; pick = c; }
    }
    return pick;
  }

  // Reusable scratch table for fast unseen-card queries inside rollouts (zero Set allocations).
  const _seen = new Uint8Array(52);
  const _suitHigh = new Int8Array(4);
  const _suitCnt = new Int8Array(4);

  // Stronger, fast rollout policy for Difficile: void-aware leads/follows, endplay avoidance,
  // proactive moon defense, and shoot-the-moon offense.
  function strongHeuristic(G, cards) {
    if (cards.length === 1) return cards[0];
    const seat = G.turn, hand = G.hands[seat];
    _seen.fill(0);
    for (let i = 0; i < hand.length; i++) _seen[hand[i]] = 1;
    const log = G.log;
    for (let i = 0; i < log.length; i++) _seen[log[i][1]] = 1;

    const qsOut = !_seen[QS];
    let heartsOut = 0;
    for (let c = 13; c < 26; c++) if (!_seen[c]) heartsOut++;

    const higherOut = c => {
      const s = suit(c), p = power(c);
      let h = 0;
      const base = s * 13;
      if (p < 14 && !_seen[base]) h++; // Ace
      for (let r = Math.max(2, p + 1); r <= 13; r++) if (!_seen[base + r - 1]) h++;
      return h;
    };
    const lowerOut = c => {
      const s = suit(c), p = power(c);
      let l = 0;
      const base = s * 13;
      const lim = Math.min(13, p - 1);
      for (let r = 2; r <= lim; r++) if (!_seen[base + r - 1]) l++;
      return l;
    };

    const high = list => { let b = list[0]; for (let i = 1; i < list.length; i++) if (power(list[i]) > power(b)) b = list[i]; return b; };
    const low = list => { let b = list[0]; for (let i = 1; i < list.length; i++) if (power(list[i]) < power(b)) b = list[i]; return b; };
    const taken = G.pts[0] + G.pts[1] + G.pts[2] + G.pts[3];

    // Detect shoot-the-moon offense ONLY when this seat holds every point taken so far AND has a
    // virtually locked-in moon (prevents suicidal failed moon attempts in rollouts).
    let shooting = false;
    if (G.pts[seat] === taken && taken >= 16) {
      let losers = 0, hasQ = false, hasAKSp = false;
      for (let i = 0; i < hand.length; i++) {
        const c = hand[i];
        if (higherOut(c) > 0) losers++;
        if (c === QS) hasQ = true;
        else if (suit(c) === SPADES && power(c) > 12) hasAKSp = true;
      }
      const canGetQ = G.qsTo === seat || hasQ || (qsOut && hasAKSp);
      if (canGetQ && (losers === 0 || (taken >= 20 && losers <= 1))) shooting = true;
    }

    // Detect an opponent moon threat: holds ALL points so far and >= 8 pts (including Q♠ = 13).
    let moonOpp = -1;
    if (taken >= 8 && G.pts[seat] === 0) {
      for (let o = 0; o < 4; o++) {
        if (o !== seat && G.pts[o] === taken) { moonOpp = o; break; }
      }
    }

    if (!G.trick.length) {
      if (shooting) {
        if (qsOut) {
          let bestSp = -1;
          for (let i = 0; i < cards.length; i++) {
            const c = cards[i];
            if (suit(c) === SPADES && power(c) > 12 && (bestSp < 0 || power(c) > power(bestSp))) bestSp = c;
          }
          if (bestSp >= 0) return bestSp;
        }
        let bossNH = -1, bossAny = -1;
        for (let i = 0; i < cards.length; i++) {
          const c = cards[i];
          if (higherOut(c) === 0) {
            if (bossAny < 0 || power(c) > power(bossAny)) bossAny = c;
            if (suit(c) !== HEARTS && (bossNH < 0 || power(c) > power(bossNH))) bossNH = c;
          }
        }
        if (bossNH >= 0) return bossNH;
        if (bossAny >= 0) return bossAny;
        return high(cards);
      }

      // Proactive moon defense on lead: when moon is imminent, cash a guaranteed boss heart to break it.
      if (moonOpp >= 0 && (G.qsTo === moonOpp ? taken >= 18 : taken >= 8) && G.broken && !G.voids[moonOpp][HEARTS]) {
        let bossH = -1;
        for (let i = 0; i < cards.length; i++) {
          const c = cards[i];
          if (suit(c) === HEARTS && higherOut(c) === 0 && (bossH < 0 || power(c) > power(bossH))) bossH = c;
        }
        if (bossH >= 0) return bossH;
      }

      // Chase Q♠ with low spades when holding ≥2 low spades and no A♠/K♠/Q♠.
      if (qsOut && moonOpp < 0) {
        let lowSpCnt = 0, lowestSp = -1, hasBigSp = false;
        for (let i = 0; i < cards.length; i++) {
          const c = cards[i];
          if (suit(c) === SPADES) {
            if (power(c) >= 12) hasBigSp = true;
            else { lowSpCnt++; if (lowestSp < 0 || power(c) < power(lowestSp)) lowestSp = c; }
          }
        }
        if (lowSpCnt >= 2 && !hasBigSp) return lowestSp;
      }

      let best = -1, bestScore = Infinity;
      for (let i = 0; i < cards.length; i++) {
        const c = cards[i];
        if (c === QS) continue;
        const s = suit(c), p = power(c);
        const higher = higherOut(c), lower = lowerOut(c);
        let voidOpp = 0;
        for (let o = 0; o < 4; o++) if (o !== seat && G.voids[o][s]) voidOpp++;
        let score = (higher ? -higher * 2.0 : 20) + lower;
        if (s === HEARTS) {
          score += higher === 0 ? (heartsOut > 0 ? 12 : 4) : 3;
        } else if (voidOpp > 0 && (qsOut || heartsOut > 0)) {
          if (higher === 0) score += (qsOut ? 18 : 7) * voidOpp;
          else if (lower === 0) score -= 5 * voidOpp;
          else if (higher === 1 && lower >= 2) score += (qsOut ? 4 : 1.5) * voidOpp;
        }
        if (s === SPADES && p > 12 && qsOut) score += 32;
        if (G.tricks >= 7 && higher > 0 && lower === 0) score -= 3;
        if (score < bestScore) { bestScore = score; best = c; }
      }
      return best >= 0 ? best : low(cards);
    }

    const led = suit(G.trick[0]);
    const winner = trickWinner(G.leader, G.trick);
    const winCard = G.trick[(winner - G.leader + 4) % 4];
    const winPow = power(winCard);
    const lastToPlay = G.trick.length === 3;
    let behindVoid = !lastToPlay;
    for (let k = G.trick.length + 1; k < 4; k++) {
      if (!G.voids[(G.leader + k) % 4][led]) { behindVoid = false; break; }
    }
    const effectiveLast = lastToPlay || behindVoid;
    let trickPts = 0;
    for (let i = 0; i < G.trick.length; i++) trickPts += points(G.trick[i]);
    const following = suit(cards[0]) === led && suit(cards[cards.length - 1]) === led;

    if (shooting) {
      if (following) {
        let bestBeat = -1;
        for (let i = 0; i < cards.length; i++) {
          const c = cards[i];
          if (power(c) > winPow) {
            if (bestBeat < 0 || (lastToPlay ? power(c) < power(bestBeat) : power(c) > power(bestBeat))) bestBeat = c;
          }
        }
        return bestBeat >= 0 ? bestBeat : low(cards);
      }
      let lowClean = -1;
      for (let i = 0; i < cards.length; i++) {
        const c = cards[i];
        if (!isPoint(c) && (lowClean < 0 || power(c) < power(lowClean))) lowClean = c;
      }
      return lowClean >= 0 ? lowClean : low(cards);
    }

    // Proactive moon defense.
    let pool = cards;
    if (moonOpp >= 0) {
      if (following) {
        if (winner === moonOpp && (trickPts > 0 || (lastToPlay && led === HEARTS))) {
          let lowBeat = -1, lowBeatQ = -1;
          for (let i = 0; i < cards.length; i++) {
            const c = cards[i];
            if (power(c) > winPow) {
              if (c === QS) lowBeatQ = c;
              else if (lowBeat < 0 || power(c) < power(lowBeat)) lowBeat = c;
            }
          }
          if (lowBeat >= 0) return lowBeat;
          if (lowBeatQ >= 0 && trickPts > 0) return lowBeatQ;
        }
      } else {
        if (winner !== moonOpp && winner !== seat && (lastToPlay || G.voids[moonOpp][led])) {
          // Dump Q♠ (if held) or a heart onto a 3rd player to immediately kill the moon!
          if (cards.includes(QS)) return QS;
          let hiH = -1;
          for (let i = 0; i < cards.length; i++) {
            const c = cards[i];
            if (suit(c) === HEARTS && (hiH < 0 || power(c) > power(hiH))) hiH = c;
          }
          if (hiH >= 0) return hiH;
        }
        if (winner === moonOpp) {
          const clean = [];
          for (let i = 0; i < cards.length; i++) if (!isPoint(cards[i])) clean.push(cards[i]);
          if (clean.length) pool = clean;
        }
      }
    }

    if (following) {
      if (led === SPADES && winPow > 12 && pool.includes(QS)) return QS;
      let hiUnder = -1;
      for (let i = 0; i < pool.length; i++) {
        const c = pool[i];
        if (power(c) < winPow && (hiUnder < 0 || power(c) > power(hiUnder))) hiUnder = c;
      }
      if (lastToPlay && trickPts === 0) {
        let bestSafe = -1;
        for (let i = 0; i < pool.length; i++) {
          const c = pool[i];
          if (c !== QS && (bestSafe < 0 || power(c) > power(bestSafe))) bestSafe = c;
        }
        if (bestSafe >= 0) {
          // Endplay avoidance: late in the hand, duck a clean trick if winning leaves zero safe exits
          // (only when bestSafe isn't shedding a dangerous boss card).
          if (G.tricks >= 8 && hiUnder >= 0 && power(bestSafe) > winPow && higherOut(bestSafe) > 0 && (qsOut || heartsOut > 0)) {
            let safeExits = 0;
            for (let i = 0; i < hand.length; i++) {
              const c = hand[i];
              if (c === bestSafe || c === QS) continue;
              if (suit(c) === SPADES && power(c) > 12 && qsOut) continue;
              if (higherOut(c) >= 1) { safeExits++; break; }
            }
            if (!safeExits) return hiUnder;
          }
          return bestSafe;
        }
      }
      if (hiUnder >= 0) return hiUnder;
      // Forced to overtake:
      if (led === SPADES && qsOut && !effectiveLast) {
        let hiBelowQ = -1;
        for (let i = 0; i < pool.length; i++) {
          const c = pool[i];
          if (power(c) < 12 && (hiBelowQ < 0 || power(c) > power(hiBelowQ))) hiBelowQ = c;
        }
        if (hiBelowQ >= 0) return hiBelowQ;
      }
      let pick = -1;
      for (let i = 0; i < pool.length; i++) {
        const c = pool[i];
        if (c === QS) continue;
        if (pick < 0 || (effectiveLast ? power(c) > power(pick) : power(c) < power(pick))) pick = c;
      }
      return pick >= 0 ? pick : pool[0];
    }

    // Void in the suit led: throw Q♠, unguarded A♠/K♠, highest heart, or highest card of shortest suit.
    if (pool.includes(QS)) return QS;
    if (qsOut) {
      let bigSp = -1;
      for (let i = 0; i < pool.length; i++) {
        const c = pool[i];
        if (suit(c) === SPADES && power(c) > 12 && (bigSp < 0 || power(c) > power(bigSp))) bigSp = c;
      }
      if (bigSp >= 0) return bigSp;
    }
    let hiH = -1;
    for (let i = 0; i < pool.length; i++) {
      const c = pool[i];
      if (suit(c) === HEARTS && (hiH < 0 || power(c) > power(hiH))) hiH = c;
    }
    if (hiH >= 0) return hiH;
    _suitCnt.fill(0);
    for (let i = 0; i < hand.length; i++) _suitCnt[suit(hand[i])]++;
    let pick = pool[0], key = -Infinity;
    for (let i = 0; i < pool.length; i++) {
      const c = pool[i];
      const k = power(c) * 2 - _suitCnt[suit(c)] * 3;
      if (k > key) { key = k; pick = c; }
    }
    return pick;
  }

  // Facile: follow with a low card, throw a high one, and often any legal card.
  function easy(G, cards, rnd) {
    if (rnd() < 0.35) return cards[Math.floor(rnd() * cards.length)];
    if (G.trick.length && suit(cards[0]) !== suit(G.trick[0])) return cards.reduce((a, b) => points(b) > points(a) || (points(b) === points(a) && power(b) > power(a)) ? b : a);
    return cards.reduce((a, b) => power(b) < power(a) ? b : a);
  }

  // Deals of the unseen cards that fit what the seat knows: how many cards each seat holds, the voids,
  // what a seat showed it holds only, and the cards this seat passed (still with the seat that got
  // them, unless played). Each fitting deal is equally likely: a card goes to a seat in proportion to
  // the number of ways to deal the rest after it. The counts are made once per decision.
  function dealer(G, seat) {
    const others = [0, 1, 2, 3].filter(s => s !== seat);
    const pinned = new Map();
    const to = passTarget(G, seat);
    if (G.gave && G.gave[seat] && to !== null) for (const c of G.gave[seat]) if (!played(G, c)) pinned.set(c, to);
    const fits = (c, s) => {
      if (pinned.has(c)) return pinned.get(c) === s;
      if (G.voids[s][suit(c)]) return false;
      if (G.only[s] === 'hearts') return suit(c) === HEARTS;
      if (G.only[s] === 'points') return isPoint(c);
      return true;
    };
    const cards = unseen(G, seat);
    // A card's possible seats as a mask of the three others (bit k for others[k]).
    const masks = cards.map(c => others.reduce((m, s, k) => fits(c, s) ? m | 1 << k : m, 0));
    const need = others.map(s => G.hands[s].length);
    const n = cards.length;
    // ways[i][a][b]: the ways to deal cards i.. with a places left for others[0] and b for others[1]
    // (others[2] takes the rest).
    const memo = new Map();
    const ways = (i, a, b) => {
      const c = n - i - a - b;
      if (a < 0 || b < 0 || c < 0) return 0;
      if (i === n) return 1;
      const k = (i * 14 + a) * 14 + b;
      let w = memo.get(k);
      if (w !== undefined) return w;
      const m = masks[i];
      w = (m & 1 ? ways(i + 1, a - 1, b) : 0) + (m & 2 ? ways(i + 1, a, b - 1) : 0) + (m & 4 ? ways(i + 1, a, b) : 0);
      memo.set(k, w);
      return w;
    };
    if (need[0] + need[1] + need[2] !== n || !ways(0, need[0], need[1])) return null;
    return rnd => {
      const g = cloneFast(G);
      for (const s of others) g.hands[s] = [];
      let a = need[0], b = need[1];
      for (let i = 0; i < n; i++) {
        const m = masks[i];
        const w = [m & 1 ? ways(i + 1, a - 1, b) : 0, m & 2 ? ways(i + 1, a, b - 1) : 0, m & 4 ? ways(i + 1, a, b) : 0];
        let r = rnd() * (w[0] + w[1] + w[2]), k = 0;
        while (k < 2 && (r -= w[k]) >= 0) k++;
        while (!w[k]) k--; // rounding at the very end of the range
        if (k === 0) a--; else if (k === 1) b--;
        g.hands[others[k]].push(cards[i]);
      }
      // Sorted as a real hand, so the trial players break ties as the real ones do.
      for (const s of others) g.hands[s] = sortHand(g.hands[s]);
      return g;
    };
  }
  const sampleDeal = (G, seat, rnd) => { const d = dealer(G, seat); return d ? d(rnd) : null; };

  // Observable play-history signals for gentle belief weighting (reads ONLY public G.log and G.hands[seat]).
  // Kept gentle so importance-sampling effective sample size stays high (>85%).
  function observeBeliefs(G, seat) {
    const qsWeight = [1, 1, 1, 1];
    const log = G.log;
    let qsSeen = G.hands[seat].includes(QS);
    for (let i = 0; i < log.length; ) {
      const end = Math.min(i + 4, log.length);
      const [leadSeat, leadCard] = log[i];
      const led = suit(leadCard);
      const trickNum = (i / 4) | 0;
      if (leadCard === QS) qsSeen = true;
      let sawBigSpade = led === SPADES && power(leadCard) > 12;
      for (let j = i + 1; j < end; j++) {
        const [s, c] = log[j];
        if (c === QS) qsSeen = true;
        if (s === seat) { if (suit(c) === SPADES && power(c) > 12) sawBigSpade = true; continue; }
        if (suit(c) === led) {
          // Following a low spade AFTER A♠/K♠ was already played: strong signal they lack Q♠.
          if (led === SPADES && sawBigSpade && !qsSeen && c !== QS && power(c) < 12) {
            qsWeight[s] *= 0.25;
          }
          if (led === SPADES && power(c) > 12) sawBigSpade = true;
        } else if (trickNum >= 1 && !qsSeen && !isPoint(c)) {
          // Sloughing a non-point card when void (outside trick 0): moderately unlikely to hold Q♠.
          qsWeight[s] *= 0.6;
        }
      }
      i = end;
    }
    return qsWeight;
  }

  function worldWeight(world, seat, qsWeight) {
    for (let s = 0; s < 4; s++) {
      if (s === seat || qsWeight[s] === 1) continue;
      if (world.hands[s].includes(QS)) return Math.max(0.2, qsWeight[s]);
    }
    return 1;
  }

  // Prune strategically equivalent legal cards (same suit, neither Q♠, no unseen/current-trick card between them).
  function pruneEquiv(G, seat, cards) {
    if (cards.length <= 1) return cards;
    const live = new Uint8Array(52);
    for (const c of unseen(G, seat)) live[c] = 1;
    for (const c of G.trick) live[c] = 1;
    const bySuit = [[], [], [], []];
    for (const c of cards) bySuit[suit(c)].push(c);
    const out = [];
    for (let s = 0; s < 4; s++) {
      const arr = bySuit[s];
      if (!arr.length) continue;
      arr.sort((a, b) => power(a) - power(b));
      out.push(arr[0]);
      for (let i = 1; i < arr.length; i++) {
        const prev = arr[i - 1], cur = arr[i];
        if (prev === QS || cur === QS) { out.push(cur); continue; }
        let sep = false;
        const p0 = power(prev), p1 = power(cur);
        for (let p = p0 + 1; p < p1; p++) {
          const cid = s * 13 + (p === 14 ? 0 : p - 1);
          if (live[cid]) { sep = true; break; }
        }
        if (sep) out.push(cur);
      }
    }
    return out;
  }

  // The cost of a finished trial hand for a seat: leader-targeted opponent weighting + match boundary awareness.
  function cost(g, seat) {
    const p = g.handPts || g.pts;
    if (g.phase === 'over') {
      if (g.result.winners.includes(seat)) return g.result.winners.length === 1 ? -90 : -35;
      const best = Math.min(...g.scores);
      return 90 + (g.scores[seat] - best) * 0.5;
    }
    let wSum = 0, wPts = 0;
    for (let s = 0; s < 4; s++) {
      if (s === seat) continue;
      const pre = g.scores[s] - p[s];
      const w = Math.max(15, 105 - pre);
      wSum += w;
      wPts += w * p[s];
    }
    let c = p[seat] - wPts / wSum;
    const myS = g.scores[seat];
    let minOpp = Infinity, maxOpp = -Infinity;
    for (let s = 0; s < 4; s++) if (s !== seat) {
      if (g.scores[s] < minOpp) minOpp = g.scores[s];
      if (g.scores[s] > maxOpp) maxOpp = g.scores[s];
    }
    if (maxOpp >= 85) {
      if (myS < minOpp) c -= (maxOpp - 84) * 0.4;
      else if (myS > minOpp) c += (maxOpp - 84) * 0.4;
    }
    return c;
  }
  function rollout(g) {
    while (g.phase === 'play') playInPlace(g, strongHeuristic(g, legal(g)));
    return g;
  }

  // Exact 4-player MaxN endgame solver for the final 4 tricks on a perfect-information sampled world.
  // Every seat rationally minimizes its own cost(), with equivalent-card pruning and early zero-remPts cutoff.
  function solveEndgameMaxN(world, rootSeat, budget) {
    let nodes = 0, aborted = false;
    const hands = world.hands.map(h => h.slice());
    const scores = world.scores.slice();
    const pts = world.pts.slice();
    const trick = world.trick.slice();

    function legalAt(turn, tLen, led, broken) {
      const h = hands[turn];
      if (tLen) {
        const same = [];
        for (let i = 0; i < h.length; i++) if (suit(h[i]) === led) same.push(h[i]);
        if (same.length) return same;
        return h.slice();
      }
      if (!broken) {
        const nonH = [];
        for (let i = 0; i < h.length; i++) if (suit(h[i]) !== HEARTS) nonH.push(h[i]);
        return nonH.length ? nonH : h.slice();
      }
      return h.slice();
    }

    function pruneMoves(turn, moves) {
      if (moves.length <= 1) return moves;
      const out = [];
      let prev = -1;
      for (let i = 0; i < moves.length; i++) {
        const cur = moves[i];
        if (prev < 0 || suit(cur) !== suit(prev) || prev === QS || cur === QS) {
          out.push(cur); prev = cur; continue;
        }
        const s = suit(cur), p0 = power(prev), p1 = power(cur);
        let sep = false;
        for (let o = 0; o < 4 && !sep; o++) {
          if (o === turn) continue;
          const oh = hands[o];
          for (let j = 0; j < oh.length; j++) {
            const x = oh[j];
            if (suit(x) === s) { const px = power(x); if (px > p0 && px < p1) { sep = true; break; } }
          }
        }
        for (let j = 0; j < trick.length && !sep; j++) {
          const x = trick[j];
          if (suit(x) === s) { const px = power(x); if (px > p0 && px < p1) sep = true; }
        }
        if (sep) { out.push(cur); prev = cur; }
      }
      return out;
    }

    function leafCosts() {
      const moon = pts.indexOf(26);
      const hp = moon >= 0 ? [0, 1, 2, 3].map(s => s === moon ? 0 : 26) : pts;
      const sc = [scores[0] + hp[0], scores[1] + hp[1], scores[2] + hp[2], scores[3] + hp[3]];
      let phase = 'done', result = null;
      if (Math.max(sc[0], sc[1], sc[2], sc[3]) >= 100) {
        const low = Math.min(sc[0], sc[1], sc[2], sc[3]);
        const winners = [];
        for (let s = 0; s < 4; s++) if (sc[s] === low) winners.push(s);
        phase = 'over';
        result = { winners };
      }
      const g = { scores: sc, handPts: hp, pts: hp, phase, result };
      return [cost(g, 0), cost(g, 1), cost(g, 2), cost(g, 3)];
    }

    function search(turn, leader, tricks, broken, remPts) {
      if (tricks === 13 || remPts === 0) return leafCosts();
      if (++nodes > budget) { aborted = true; return null; }
      const tLen = trick.length;
      const led = tLen ? suit(trick[0]) : -1;
      const moves = pruneMoves(turn, legalAt(turn, tLen, led, broken));
      if (moves.length > 1) {
        if (tLen && suit(moves[0]) !== led) moves.sort((a, b) => (points(b) - points(a)) || (power(b) - power(a)));
        else moves.sort((a, b) => (points(a) - points(b)) || (power(a) - power(b)));
      }

      let bestVec = null, bestVal = Infinity;
      const hand = hands[turn];
      for (let i = 0; i < moves.length; i++) {
        const c = moves[i];
        const idx = hand.indexOf(c);
        hand.splice(idx, 1);
        trick.push(c);
        const nb = broken || suit(c) === HEARTS;
        let vec;
        if (trick.length < 4) {
          vec = search((turn + 1) & 3, leader, tricks, nb, remPts);
        } else {
          const w = trickWinner(leader, trick);
          const tp = points(trick[0]) + points(trick[1]) + points(trick[2]) + points(trick[3]);
          pts[w] += tp;
          const saved = trick.splice(0, 4);
          vec = search(w, w, tricks + 1, nb, remPts - tp);
          for (let k = 0; k < 4; k++) trick.push(saved[k]);
          pts[w] -= tp;
        }
        trick.pop();
        hand.splice(idx, 0, c);
        if (aborted) return null;
        if (vec[turn] < bestVal) {
          bestVal = vec[turn];
          bestVec = vec;
        }
      }
      return bestVec;
    }

    const remPts = 26 - (pts[0] + pts[1] + pts[2] + pts[3]);
    const vec = search(world.turn, world.leader, world.tricks, world.broken, remPts);
    return aborted || !vec ? null : vec[rootSeat];
  }

  function monteCarlo(G, cards, rnd, trials) {
    const seat = G.turn;
    const pruned = pruneEquiv(G, seat, cards);
    if (pruned.length === 1) return pruned[0];
    const deal = dealer(G, seat);
    if (!deal) return strongHeuristic(G, pruned);

    const qsWeight = observeBeliefs(G, seat);
    const cardsLeft = G.hands[0].length + G.hands[1].length + G.hands[2].length + G.hands[3].length;
    const useExact = cardsLeft <= 16;
    const exactBudget = cardsLeft <= 12 ? 1500 : 500;
    const nTrials = useExact ? Math.min(trials, cardsLeft <= 12 ? 64 : 32) : trials;

    const total = new Map(pruned.map(c => [c, 0]));
    const scoresPerCard = new Float64Array(pruned.length);
    for (let t = 0; t < nTrials; t++) {
      const world = deal(rnd);
      const w = worldWeight(world, seat, qsWeight);
      let allExact = useExact;
      if (useExact) {
        for (let ci = 0; ci < pruned.length; ci++) {
          const next = playInPlace(cloneFast(world), pruned[ci]);
          const sc = next.phase === 'play' ? solveEndgameMaxN(next, seat, exactBudget) : cost(next, seat);
          if (sc === null) { allExact = false; break; }
          scoresPerCard[ci] = sc;
        }
      }
      if (allExact) {
        for (let ci = 0; ci < pruned.length; ci++) total.set(pruned[ci], total.get(pruned[ci]) + w * scoresPerCard[ci]);
      } else {
        for (let ci = 0; ci < pruned.length; ci++) {
          const next = playInPlace(cloneFast(world), pruned[ci]);
          const sc = cost(next.phase === 'play' ? rollout(next) : next, seat);
          total.set(pruned[ci], total.get(pruned[ci]) + w * sc);
        }
      }
    }
    let best = pruned[0];
    for (const c of pruned) if (total.get(c) < total.get(best)) best = c;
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
  const decisionRnd = (G, salt) => seeded((G.seed ^ Math.imul(G.log.length + 1, 0x9E3779B1) ^ Math.imul(salt + 7, 0x85EBCA77)) >>> 0);

  const LEVELS = { facile: 0, moyen: 1, fort: 2 };
  function choosePlay(G, level, rnd = decisionRnd(G, G.turn), opts = {}) {
    const cards = legal(G);
    if (cards.length === 1) return cards[0];
    if (level === 'facile') return easy(G, cards, rnd);
    if (level === 'moyen') return heuristic(G, cards);
    return monteCarlo(G, cards, rnd, opts.trials || 140);
  }

  // Subset-based pass evaluator for Difficile: evaluates all C(13,3) = 286 subsets for suit voids,
  // post-pass spade guards, pass direction, match standings, and shoot-the-moon hand detection.
  function choosePassFort(G, seat) {
    const hand = G.hands[seat];
    const dir = PASS_OFFSET[G.handNo % 4]; // 1 = left, 3 = right, 2 = across
    const target = passTarget(G, seat);
    const minOppScore = Math.min(...[0, 1, 2, 3].filter(s => s !== seat).map(s => G.scores[s]));
    const targetIsLeader = target !== null && G.scores[target] === minOppScore && Math.max(...G.scores) > 0;
    const n = hand.length;

    let bestSub = null, bestScore = -Infinity;
    for (let i = 0; i < n - 2; i++) {
      for (let j = i + 1; j < n - 1; j++) {
        for (let k = j + 1; k < n; k++) {
          const p0 = hand[i], p1 = hand[j], p2 = hand[k];
          const by = [[], [], [], []];
          for (let m = 0; m < n; m++) {
            if (m === i || m === j || m === k) continue;
            const c = hand[m];
            by[suit(c)].push(c);
          }
          const passedQ = p0 === QS || p1 === QS || p2 === QS;
          const passed2C = p0 === TWO_CLUBS || p1 === TWO_CLUBS || p2 === TWO_CLUBS;

          // --- 1. Normal point-avoidance evaluation of the 10 kept cards ---
          let norm = 0;

          // Clubs & Diamonds: reward voids/singletons, keep low ducks, penalize unguarded high cards.
          for (const s of [2, 3]) {
            const arr = by[s], len = arr.length;
            if (len === 0) {
              norm += 17;
            } else if (len === 1) {
              const p = power(arr[0]);
              if (arr[0] === TWO_CLUBS) norm += 10;
              else norm += p <= 6 ? 8 : p <= 9 ? 2 : -11;
            } else {
              if (len === 2 && power(arr[1]) <= 6) norm += 3;
              for (let idx = 0; idx < len; idx++) {
                const c = arr[idx], p = power(c);
                if (c === TWO_CLUBS) { norm += 4; continue; }
                if (p >= 10) {
                  // Only truly low cards below it count as reliable guards.
                  let lowBelow = 0;
                  for (let u = 0; u < idx; u++) if (power(arr[u]) <= 7) lowBelow++;
                  norm -= (p - 8) * Math.max(0.8, 3.3 - lowBelow * 0.9);
                } else if (p <= 5) {
                  norm += 3.0;
                } else if (p <= 7) {
                  norm += 1.2;
                }
              }
            }
          }

          // Spades: evaluate post-pass guard balance for Q♠, A♠, K♠.
          const sp = by[SPADES];
          let hasQ = false, hasA = false, hasK = false, lowSp = 0;
          for (let idx = 0; idx < sp.length; idx++) {
            const p = power(sp[idx]);
            if (p === 12) hasQ = true;
            else if (p === 14) hasA = true;
            else if (p === 13) hasK = true;
            else lowSp++;
          }
          const hasSideVoid = by[2].length === 0 || by[3].length === 0;
          norm += Math.min(lowSp, 4) * 3.0;
          if (hasQ) {
            if (lowSp >= 4) norm += hasSideVoid ? 8 : 2;
            else if (lowSp === 3) norm -= hasSideVoid ? 14 : 22;
            else norm -= 56 - lowSp * 10;
          }
          if (hasA || hasK) {
            const bigCount = (hasA ? 1 : 0) + (hasK ? 1 : 0);
            if (hasQ) {
              norm -= bigCount * (lowSp >= 3 ? 4 : 16);
            } else {
              // Require >= 4 low spades (or >= 5 with both A♠ and K♠) to safely hold A♠/K♠.
              const dirRisk = passedQ ? (dir === 1 ? 1.3 : dir === 2 ? 1.05 : 0.9) : 1.0;
              const need = bigCount + 3;
              if (lowSp >= need) norm -= bigCount * 4 * dirRisk;
              else if (lowSp === need - 1) norm -= bigCount * 16 * dirRisk;
              else norm -= bigCount * (36 - lowSp * 7) * dirRisk;
            }
          }

          // Hearts: keep low hearts (<= 6) as shields; never dump low hearts just to void hearts!
          const ht = by[HEARTS];
          let lowH = 0;
          for (let idx = 0; idx < ht.length; idx++) if (power(ht[idx]) <= 6) lowH++;
          for (let idx = 0; idx < ht.length; idx++) {
            const p = power(ht[idx]);
            if (p <= 5) norm += 5.0;
            else if (p <= 7) norm += 2.0;
            else {
              // High hearts are dangerous unless protected by genuinely low hearts below them.
              const guard = Math.min(lowH, 3);
              const pen = (p - 6.5) * Math.max(0.8, 3.2 - guard * 0.75);
              norm -= pen + (lowH === 0 ? 8 : 0);
            }
          }

          // Pass-direction & gift adjustments.
          let passedHiH = 0, passedAces = 0, passedBigSp = 0;
          for (const pc of [p0, p1, p2]) {
            const ps = suit(pc), pp = power(pc);
            if (ps === HEARTS && pp >= 11) passedHiH++;
            if (pp === 14) passedAces++;
            if (ps === SPADES && pp >= 12) passedBigSp++;
          }
          if (passedQ && passedHiH >= 1) norm -= 4 * passedHiH;
          if (passedHiH >= 2 && passedAces >= 1) norm -= 4;
          if (passed2C && dir === 1 && by[3].length === 0) norm += 3;
          if (targetIsLeader) norm += (passedQ ? 4 : 0) + passedBigSp * 1.5 + passedHiH * 1.2;
          if (hasQ && dir === 3 && passedBigSp > 0) norm += 4 * passedBigSp;
          if (hasQ && dir === 1 && passedBigSp > 0 && lowSp < 4) norm -= 4 * passedBigSp;

          // --- 2. Shoot-the-moon hand detection on the 10 kept cards ---
          let score = norm;
          if (ht.length >= 4 && power(ht[ht.length - 1]) >= 13) {
            let highHonors = 0, missingTop = 0, badCards = 0;
            for (let s = 0; s < 4; s++) {
              const arr = by[s], len = arr.length;
              for (let idx = 0; idx < len; idx++) {
                const p = power(arr[len - 1 - idx]);
                if (p >= 12) highHonors++;
                const miss = (14 - p) - idx;
                if (miss > 0 && idx < 3) missingTop += Math.min(miss, 2);
                if (miss >= 2 && !(len >= 5 && idx >= 3)) badCards++;
              }
            }
            const spadeCtrl = hasQ || hasA || (hasK && sp.length >= 3);
            if (highHonors >= 6 && badCards <= 1 && missingTop <= 3 && spadeCtrl && !passedQ) {
              let moon = 85 + ht.length * 6 + highHonors * 5 - badCards * 24 - missingTop * 10;
              if (hasQ) moon += 14;
              if (hasA) moon += 8;
              if (hasSideVoid) moon += 8;
              if (passedHiH > 0 || passedAces > 0) moon -= 24;
              if (moon > score) score = moon;
            }
          }

          if (score > bestScore) { bestScore = score; bestSub = [p0, p1, p2]; }
        }
      }
    }
    return bestSub;
  }

  // The 3 cards to pass. Facile gives 3 highest; Moyen uses per-card danger; Difficile evaluates all 286 subsets.
  function choosePass(G, seat, level, rnd = decisionRnd(G, 10 + seat)) {
    const hand = G.hands[seat];
    if (level === 'facile') {
      return shuffle(hand.slice(), rnd).sort((a, b) => power(b) - power(a)).slice(0, 3);
    }
    if (level === 'fort') return choosePassFort(G, seat);
    const spades = hand.filter(c => suit(c) === SPADES);
    const lowSpades = spades.filter(c => power(c) < 12).length;
    const danger = c => {
      const s = suit(c), p = power(c);
      if (s === SPADES) {
        if (p >= 12) return lowSpades >= 4 ? -5 : c === QS ? 40 : 30 + p;
        return -10;
      }
      const n = hand.filter(x => suit(x) === s).length;
      let d = p;
      if (s === HEARTS) d += 2;
      else if (n <= 3) d += 8 - n * 2; // empty a short suit
      if (s === CLUBS && c === TWO_CLUBS) d -= 5;
      return d;
    };
    return hand.slice().sort((a, b) => danger(b) - danger(a)).slice(0, 3);
  }

  const api = { QS, TWO_CLUBS, suit, power, points, sortHand, newGame, nextHand, passTarget, doPass, legal, refusal,
    play, trickWinner, choosePlay, choosePass, sampleDeal, unseen, seeded, LEVELS };
  root.DDP = api;
})(typeof self !== 'undefined' ? self : globalThis);
