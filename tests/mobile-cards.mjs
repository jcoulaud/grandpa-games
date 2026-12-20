// The six card games on a phone, upright and on its side: the whole hand stays inside the table, each card shows a
// part wide enough for a finger, nothing covers anything else, and a game plays with taps.
// ONLY=rami,belote checks some of the games. SHOTS=folder also keeps a picture of each state.
import { launch, gameUrl, OUT } from './harness.mjs';

const SIZES = [[320, 460], [320, 568], [360, 640], [375, 667], [390, 600], [390, 760], [430, 932], [568, 320], [667, 375], [844, 390], [932, 430]];
const only = process.env.ONLY?.split(',');
const browser = await launch();
let fails = 0, passes = 0;
const ok = (c, m) => { if (c) passes++; else fails++; if (!c || process.env.VERBOSE) console.log((c ? 'PASS ' : 'FAIL ') + m); };

// Faults of the layout in view. solid: the places of the table that must not touch each other.
const faults = (page, solid, finger) => page.evaluate(([solid, finger]) => {
  const bad = [], table = document.getElementById('table'), T = table.getBoundingClientRect();
  const R = e => e.getBoundingClientRect(), name = e => '#' + (e.id || e.className);
  const shows = e => { const r = R(e), s = getComputedStyle(e); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none' && !e.closest('[hidden], .sr'); };
  for (const e of document.body.querySelectorAll('*')) {
    if (!shows(e) || e.closest('svg, .fly, .card, .fan, #coachHand, #help:not(.on), #over:not(.on), .shimmer, #mid, #ring, #ways')) continue;
    const r = R(e), own = [...e.childNodes].some(n => n.nodeType === 3 && n.textContent.trim());
    if (r.left < -1 || r.right > innerWidth + 1) bad.push('past the side: ' + name(e));
    if (own && parseFloat(getComputedStyle(e).fontSize) < 13) bad.push('small text: ' + e.textContent.trim().slice(0, 30));
    const box = e.closest('.seat, .sheet, button, .zone, #strip, #bidBar');
    if (own && box && box !== e) { const b = R(box); if (r.left < b.left - 1 || r.right > b.right + 1 || r.top < b.top - 1 || r.bottom > b.bottom + 1) bad.push('text out of its box: ' + e.textContent.trim().slice(0, 30)); }
    if (e.matches('#table button, .sheet button')) {
      if (r.height < 43.5) bad.push('low button: ' + e.textContent);
      if (e.scrollWidth > e.clientWidth + 1 || e.scrollHeight > e.clientHeight + 1) bad.push('cut button: ' + e.textContent);
    }
  }
  const boxes = solid.flatMap(s => [...document.querySelectorAll(s)]).filter(shows);
  const inner = e => { const r = R(e); return [r.left, r.top, r.right, r.bottom]; };
  for (const e of boxes) { const [l, t, r, b] = inner(e); if (l < T.left - 1 || r > T.right + 1 || b > innerHeight + 1 || t < (e.matches('.sheet') ? 0 : T.top - 1)) bad.push('outside the table: ' + name(e)); }
  for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
    const a = inner(boxes[i]), b = inner(boxes[j]);
    if (boxes[i].contains(boxes[j]) || boxes[j].contains(boxes[i])) continue;
    if (Math.min(a[2], b[2]) - Math.max(a[0], b[0]) > 1 && Math.min(a[3], b[3]) - Math.max(a[1], b[1]) > 1) bad.push(`${name(boxes[i])} touches ${name(boxes[j])}`);
  }
  // Nothing of the table lies behind his hand.
  for (const e of boxes) if (!e.matches('.sheet, .card')) for (const c of table.querySelectorAll('.card.hand')) {
    const [l, t, r, b] = inner(e), k = inner(c);
    if (Math.min(r, k[2]) - Math.max(l, k[0]) > 2 && Math.min(b, k[3]) - Math.max(t, k[1]) > 2) { bad.push(`${name(e)} lies behind his hand`); break; }
  }
  // His hand: whole inside the table, the corner of each card in view, and a strip of it wide enough to tap.
  const hand = [...table.querySelectorAll('.card.hand')];
  for (const e of hand) {
    const r = R(e), c = +e.dataset.c, at = (x, y) => document.elementFromPoint(x, y)?.closest('.card.hand');
    if (r.left < T.left - 1 || r.right > T.right + 1 || r.top < T.top || r.bottom > T.bottom + 1) bad.push(`card ${c} leaves the table`);
    const w = e.offsetWidth, y = r.top + w * (table.classList.contains('rows3') ? .2 : .3);
    // The suit is under the rank, or beside it in a hand of three rows.
    const suit = table.classList.contains('in-hand') ? [.2, .5] : [.55, .2];
    if (at(r.left + w * .2, r.top + w * .2) !== e || at(r.left + w * suit[0], r.top + w * suit[1]) !== e) bad.push(`the corner of card ${c} is covered`);
    let n = 0; for (let x = r.left + 1; x < r.right; x++) if (at(x, y) === e) n++;
    if (n < finger) bad.push(`card ${c} shows ${n} px`);
    if (w < 48) bad.push(`card ${c} is ${w} px wide`);
  }
  return [...new Set(bad)];
}, [solid, finger]);

const settle = page => page.waitForFunction(() => document.getAnimations().every(a => a.playState !== 'running' || a.effect.getTiming().iterations === Infinity || a.animationName === 'kitFlash'), null, { timeout: 5000 }).catch(() => {});

// Cards by name: "QS" the dame de pique, "10D", "JK" a joker.
const CARDS = `window.card = n => n === 'JK' ? 52 : n === 'JK2' ? 53 : 'SHDC'.indexOf(n.slice(-1)) * 13 + ['A','2','3','4','5','6','7','8','9','10','J','Q','K'].indexOf(n.slice(0, -1));
window.cards = s => s.split(' ').filter(Boolean).map(window.card);`;

const GAMES = {
  'dame-de-pique': {
    solid: ['.seat', '.card.trick', '.sheet'], sheets: ['#scoreSheet'],
    states: {
      pass: () => { cancelAll(); newGame('facile'); },
      picked: () => { for (const c of G.hands[0].slice(3, 6)) tapCard(c); },
      turn: () => { cancelAll(); picks = []; got = [];
        G = { v: 1, scores: [99, 88, 77, 66], handNo: 0, result: null, phase: 'play', hands: ['2C 5C 9C 3D 4D 8D JD KD 5S 10S 2H 9H QH', '3C 6D 7D 9D 5H 6H 7H 8H 2S 3S', '4C 10D QD 4H 10H JH KH 4S 6S 7S', '6C 2D 5D AD 3H AH 8S 9S JS KS'].map(h => DDP.sortHand(cards(h))),
          gave: null, leader: 1, turn: 0, trick: cards('10C JC QC'), tricks: 0, broken: true, pts: [10, 12, 13, 14], log: [], voids: [0, 1, 2, 3].map(() => [false, false, false, false]), only: [null, null, null, null], last: null, handPts: null, moon: null, seed: 1, qsTo: 1 };
        undo = []; hint = []; started = true; say(turnMessage()); render(); },
      refused: () => tapCard(card('KD')),
      hint: () => { hideBubble(); hint = [card('9C')]; render(); },
      score: () => { hint = []; G = { ...G, phase: 'done', hands: [[], [], [], []], trick: [], handPts: [10, 12, 2, 2] }; render(); },
    },
  },
  belote: {
    solid: ['.seat', '#strip', '#bidBar', '.card.trick'], sheets: ['#scoreSheet'],
    states: {
      bid: () => { cancelAll(); do { G = Belote.newGame(); } while (G.turn !== 0); undo = []; started = true; hint = null; clearBoard(); say(turnMessage()); render(); },
      bid2: () => { while (G.phase === 'bid1') G = Belote.bid(G, 'pass'); while (G.turn !== 0) G = Belote.bid(G, 'pass'); say(turnMessage()); render(); },
      turn: () => { cancelAll();
        const T = 1, hs = ['7S 8S QS KS 9H JH 10D AC', '9S 10S 8H 10H 7D 8D 7C', 'JS AS 7H QH 9D JD 8C', 'KH AH QD KD AD 9C 10C'].map(h => Belote.sortHand(cards(h), T)), trick = cards('JC QC KC'), held = new Set([...hs.flat(), ...trick]);
        G = { v: 1, target: 501, scores: [480, 495], handNo: 0, dealer: 0, phase: 'play', hands: hs, turnup: Belote.DECK.find(c => !held.has(c)) ?? card('9H'), stock: [], bids: [[0, 'take']], redeal: false, turn: 0, leader: 1, taker: 3, trump: T, trick, tricks: 0,
          won: [0, 0], tricksWon: [0, 0], belote: null, said: 0, log: trick.map((c, i) => [1 + i, c]), voids: [0, 1, 2, 3].map(() => [false, false, false, false]), caps: [8, 8, 8, 8], last: null, handPts: null, outcome: null, capot: null, seed: 1, result: null };
        clearBoard(); say(turnMessage()); render(); },
      refused: () => tapCard(card('10D')),
      score: () => { hideBubble(); G = { ...G, phase: 'done', hands: [[], [], [], []], trick: [], won: [80, 82], handPts: [0, 162], outcome: 'dedans', belote: 1, taker: 0 }; render(); },
      over: () => { G = { ...G, phase: 'over', scores: [505, 420], result: { winner: 0 } }; stats.won = 2; wonNow = true; render(); },
    },
  },
  'huit-americain': {
    solid: ['.seat', '#stock', '#badge', '.card.pile.top', '#drawBtn'], sheets: ['#suitSheet', '#scoreSheet'],
    states: {
      start: () => setRound('2C 5D 9H 10S JS QH KD', '9S'),
      draw: () => setRound('4C KC 3D 5D 6D 7D 10D JD QD 2C', '9S'),
      many: () => setRound('AS 2S 3S 4S 5S 6S AH 2H 3H AD 3D 5D 7D JD QD AC 4C 6C 9C KC', '9S'),
      drawn: () => { setRound('4C KC 3D 5D', '9S', '7S'); G = HA.draw(G); render(); say(turnMessage()); },
      eight: () => { setRound('8H 5D 9H 10S JS QH KD', '9S'); tapCard(card('8H')); },
      score: () => { closeSuits(true); G = { ...G, phase: 'done', out: 1, roundPts: [42, 0, 13, 27], scores: [142, 100, 113, 127] }; holdingScore = false; render(); },
    },
  },
  rami: {
    solid: ['#opp', '#stock', '#pileBox', '#zone0', '#zone1', '.act'],
    states: {
      draw: () => { setTable('AH AD AC 9S 3H 4H 6H 2S 5D 10D 2C 9C JC', '5C'); },
      play: () => { setTable('AH AD AC 9S 3H 4H 6H 2S 5D 10D 2C 9C JC KS', '5C', { phase: 'play' }); },
      picked: () => { for (const c of cards('AH AD AC')) tapCard(c); },
      melds: () => setTable('3H 4H 6H 2S 5D 10D 2C 3C', '5C', { phase: 'play', melds: [[0, 'KS KH KD'], [0, '7C 8C 9C 10C'], [0, '4S 5S 6S 7S'], [1, 'QS QH QD QC'], [1, '7H 8H 9H 10H']] }),
      add: () => { sel = new Set([card('6H')]); render(); },
    },
  },
  freecell: { states: {
    start: () => {},
    long: () => { clearTimeout(autoT); const d = []; for (let i = 0; i < 52; i++) d.push(i); S.tab = [d.splice(0, 13), d.splice(0, 9), ...[0, 0, 0, 0, 0, 0].map(() => d.splice(0, 5))]; S.cells = [null, null, null, null]; S.found = [[], [], [], []]; render({ instant: true }); clearTimeout(autoT); },
    chosen: () => { const id = last(S.tab[2]); clearSel(); sel = id; setMsg(chosenMsg(locate(id))); render({ instant: true }); },
  } },
  solitaire: { states: {
    start: () => {},
    long: () => { clearTimeout(autoT); const d = []; for (let i = 0; i < 52; i++) d.push(i); const up = (ids, n) => ids.map((id, k) => ({ id, up: k >= n })); S = { ...S, draw: 3, tab: [up(d.splice(0, 13), 4), up(d.splice(0, 9), 6), ...[0, 0, 0, 0, 0].map(() => up(d.splice(0, 3), 2))], found: [[], [], [], []], waste: up(d.splice(0, 5), 0), stock: d.map(id => ({ id, up: false })) }; render({ instant: true }); },
    chosen: () => { const c = S.tab[0][6]; clearSel(); sel = c.id; setMsg(chosenMsg(locate(c.id))); render({ instant: true }); },
  } },
};
// Puts a game on the table, in the page.
const HELPERS = {
  belote: `window.clearBoard = () => { for (const e of els.values()) e.remove(); els.clear(); };`,
  'huit-americain': `window.setRound = (mine, top, next = '') => { cancelAll(); closeSuits(true); hideBubble(); holdingScore = false;
    const me = HA.sortHand(cards(mine)), t = card(top), st = cards(next), used = new Set([...me, ...st, t]), rest = [...Array(52).keys()].filter(c => !used.has(c));
    const take = n => HA.sortHand(rest.splice(0, n)); const hs = [me, take(7), take(7), take(7)];
    G = { v: 1, round: 0, scores: [0, 100, 113, 127], result: null, hands: hs, stock: st, pile: [...rest, t], suit: (t / 13) | 0, dir: 1, turn: 0, phase: 'play', drawn: null, rs: 7, seed: 9, n: 0, last: { kind: 'deal', seat: null, card: t },
      voids: [0, 1, 2, 3].map(() => [false, false, false, false]), noEight: [false, false, false, false], rankVoid: [0, 0, 0, 0], roundPts: null, out: null };
    undo = []; hint = null; started = true; clearCards(); say(turnMessage()); render(); };`,
  rami: `window.setTable = (mine, pile, o = {}) => { cancelAll(); hideBubble?.(); const me = cards(mine), pl = cards(pile), ms = (o.melds || []).map(([owner, s]) => { const m = RA.combo(cards(s)); return { owner, type: m.type, slots: m.slots }; });
    const used = new Set([...me, ...pl, ...ms.flatMap(m => m.slots.map(x => x[0]))]), rest = [...Array(54).keys()].filter(c => !used.has(c));
    G = { v: 1, hands: [me, rest.splice(0, 13)], stock: rest, pile: pl, melds: ms, opened: [ms.some(m => m.owner === 0), ms.some(m => m.owner === 1)], turn: 0, phase: o.phase || 'draw', taken: null, took: [[], []], threw: [[], []], turns: [1, 1], rs: 7, seed: 9, n: 5, last: { kind: 'deal', seat: null }, result: null };
    undo = []; hint = null; sel = new Set(); started = true; clearCards(); say(turnMessage()); render(); };`,
};

for (const [id, game] of Object.entries(GAMES)) {
  if (only && !only.includes(id)) continue;
  for (const [W, H] of SIZES) {
    const page = await browser.newPage({ viewport: { width: W, height: H }, hasTouch: true, reducedMotion: 'reduce', deviceScaleFactor: process.env.SHOTS ? 2 : 1 });
    const errors = []; page.on('pageerror', e => errors.push(e.message));
    await page.goto(gameUrl(id)); await page.waitForTimeout(300);
    await page.addScriptTag({ content: CARDS + (HELPERS[id] || '') });
    for (const [state, set] of Object.entries(game.states)) {
      await page.evaluate(set); await page.waitForTimeout(120); await settle(page);
      // On a very short portrait screen, the toolbar can scroll away above the table.
      if (W < 560 && H < 550) await page.evaluate(() => document.scrollingElement.scrollTop = document.scrollingElement.scrollHeight);
      // The coach belongs to the first game only, and its hand is checked with the shared kit.
      await page.evaluate(() => document.querySelectorAll('#coachHand').forEach(e => e.hidden = true));
      if (process.env.SHOTS) await page.screenshot({ path: `${OUT}/${id}-${W}x${H}-${state}.png` });
      const solid = [...(game.solid || [])];
      let over = false;
      for (const s of game.sheets || []) if (await page.locator(s).isVisible()) { solid.length = 0; solid.push(s); over = s !== '#suitSheet'; }
      let bad = await faults(page, solid, W > H ? 24 : 30);
      if (over) bad = bad.filter(m => !/card \d+ (shows|is)|corner of card/.test(m));
      if (['freecell', 'solitaire'].includes(id)) bad.push(...await page.evaluate(() => {
        const out = [], T = table.getBoundingClientRect();
        if (table.scrollHeight > table.clientHeight + 1) out.push(`the table scrolls by ${table.scrollHeight - table.clientHeight} px`);
        for (const p of S.tab) { const ids = p.map(c => c.id ?? c); ids.forEach((id, k) => {
          const r = E[id].getBoundingClientRect(), up = p[k].up ?? true, next = ids[k + 1] !== undefined && E[ids[k + 1]].getBoundingClientRect();
          if (r.left < T.left || r.right > T.right || r.bottom > T.bottom + 1) out.push(`card ${id} leaves the table`);
          if (up && next && next.top - r.top < (innerHeight < 340 ? 13 : 15)) out.push(`card ${id} shows ${Math.round(next.top - r.top)} px`);
        }); }
        return [...new Set(out)];
      }));
      ok(!bad.length, `${id} ${W}x${H} ${state}: ${bad.join(' | ')}`);
    }
    ok(!errors.length, `${id} ${W}x${H}: no page error ${errors.join(' | ')}`);
    await page.close();
  }
}

// ---------- The games played with taps ----------
// Each one starts upright, plays, then the phone turns on its side: the game must be the same, and playable.
const PLAYS = {
  'dame-de-pique': async t => {
    await t.set(() => { cancelAll(); newGame('facile'); });
    const hand = await t.get(() => [...document.querySelectorAll('.card.hand')].sort((a, b) => a.style.zIndex - b.style.zIndex).map(e => +e.dataset.c));
    for (const c of hand.slice(3, 6)) await t.card(c);
    t.ok(await t.get(() => picks.length) === 3, 'three adjacent cards are chosen');
    await t.turn(true);
    await t.page.waitForTimeout(600);
    await t.card(hand[4]);
    t.ok(await t.get(c => picks.length === 2 && !picks.includes(c), hand[4]), 'a second tap takes one of them back');
    await t.card(hand[9]);
    const given = await t.get(() => picks.slice());
    await t.tap('#passSheet button');
    t.ok(await t.until(g => G.gave && !g.some(c => G.hands[0].includes(c)), given), 'the three cards are given');
  },
  belote: async t => {
    await t.set(GAMES.belote.states.bid);
    await t.tap('#bidBtns [data-bid="pass"]');
    t.ok(await t.until(() => G.bids.some(b => b[0] === 0 && b[1] === 'pass')), '« Je passe » answers the first round');
    await t.set(GAMES.belote.states.bid); await t.set(GAMES.belote.states.bid2);
    await t.turn(true);
    const suitBid = await t.get(() => +document.querySelector('#bidBtns [data-bid]').dataset.bid);
    await t.tap(`#bidBtns [data-bid="${suitBid}"]`);
    t.ok(await t.until(s => G.trump === s && G.taker === 0, suitBid), 'a colour answers the second round');
    await t.set(GAMES.belote.states.turn);
    await t.card(await t.get(() => card('AC')));
    t.ok(await t.until(() => !G.hands[0].includes(card('AC'))), 'the card tapped is played');
  },
  'huit-americain': async t => {
    await t.page.evaluate(() => setRound('4C KC 3D 5D 6D 7D 10D JD QD 2C', '9S', '3C 5C 7C 4H'));
    for (const n of [11, 12]) {
      await t.page.evaluate(() => { if (G.turn !== 0 || G.phase !== 'play') { cancelAll(); G = { ...G, turn: 0, phase: 'play', suit: 0 }; say(turnMessage()); render(); } });
      await t.page.waitForTimeout(600); // a tap at the same spot within half a second counts as one
      await t.tap('#drawBtn');
      t.ok(await t.until(n => G.hands[0].length >= n, n), `« Piocher » makes a hand of ${n}`);
    }
    await t.set(GAMES['huit-americain'].states.start); await t.page.evaluate(() => setRound('8H 5D 9H 10S JS QH KD', '9S'));
    await t.card(await t.get(() => card('8H')));
    await t.turn(true);
    await t.tap('#suits [data-suit="1"]');
    t.ok(await t.until(() => !G.hands[0].includes(card('8H')) && G.suit === 1), 'an 8, then its colour');
  },
  rami: async t => {
    await t.set(GAMES.rami.states.draw);
    await t.tap('#stock');
    t.ok(await t.until(() => G.hands[0].length === 14 && G.phase === 'play'), 'the pioche gives a 14th card');
    await t.still();
    const order = () => t.get(() => [...document.querySelectorAll('.card.hand')].sort((a, b) => a.style.zIndex - b.style.zIndex).map(e => +e.dataset.c));
    const before = await order();
    await t.tap('#sortBtn');
    t.ok(String(await order()) !== String(before), '« Trier » changes the order');
    await t.turn(true);
    const c = await t.get(() => card('JC'));
    await t.card(c);
    t.ok(await t.get(c => sel.size === 1 && sel.has(c), c), 'the card tapped is chosen');
    await t.tap('#throwBtn');
    t.ok(await t.until(c => G.hands[0].length === 13 && !G.hands[0].includes(c), c), '« Jeter » throws it');
    await t.turn(false);
    await t.set(() => setTable('3H 4H 6H 2S 5D 10D 2C 3C', '5C', { phase: 'play', melds: [
      [0, 'KS KH KD'], [0, '7C 8C 9C 10C'], [0, '4S 5S 6S 7S'], [0, 'AS AH AD AC'],
      [1, 'QS QH QD QC'], [1, '7H 8H 9H 10H'], [1, 'JS JH JD JC'], [1, '6D 7D 8D 9D']
    ] }));
    await t.still();
    if (process.env.SHOTS) await t.page.screenshot({ path: OUT + '/rami-phone-crowded-' + t.page.viewportSize().width + '.png' });
    t.ok(await t.get(() => meldEls.length === 8 && meldEls.every((el, i) => {
      const zone = document.getElementById('zone' + G.melds[i].owner).getBoundingClientRect();
      const r = el.getBoundingClientRect();
      return r.left >= zone.left && r.right <= zone.right && r.top >= zone.top && r.bottom <= zone.bottom;
    })), 'eight combinations stay in their own areas');
    await t.tap('.card.hand[data-c="' + await t.get(() => card('6H')) + '"]');
    await t.tap('.meld[data-m="5"]');
    t.ok(await t.until(() => G.melds[5].slots.length === 5), 'a card can join a run on a crowded table');
  },
  freecell: async t => {
    // A run of eight cards, from the king down, in alternate colours.
    await t.set(() => { clearTimeout(autoT); const run = [12, 24, 10, 22, 8, 20, 6, 18], d = [...Array(52).keys()].filter(i => ![...run, 35, 47].includes(i)).reverse(); S.tab = [run, ...[6, 6, 6, 6, 6, 6, 6].map(n => d.splice(0, n))]; S.tab[1].push(35); S.tab[2].push(47); S.cells = [null, null, null, null]; S.found = [[], [], [], []]; clearSel(); render({ instant: true }); clearTimeout(autoT); });
    const on = (i, c) => t.until(([i, c]) => S.tab[i].includes(c), [i, c]);
    await t.card(8);
    t.ok(await on(1, 8) && await t.get(() => S.tab[0].length) === 4, 'the middle rank tapped moves with the cards under it');
    await t.tap('#undoBtn');
    t.ok(await on(0, 8), '« Annuler » puts them back');
    await t.turn(true);
    await t.card(20);
    t.ok(await on(2, 20) && await t.get(() => S.tab[0].length) === 5, 'the next rank tapped moves alone with the cards under it');
  },
  solitaire: async t => {
    // Four cards face down, then a run of nine from the king; the red ten on the next column takes its 9.
    await t.set(() => { clearTimeout(autoT); const run = [12, 24, 10, 22, 8, 20, 6, 18, 4], d = [...Array(52).keys()].filter(i => ![...run, 35].includes(i)).reverse(), up = (ids, n) => ids.map((id, k) => ({ id, up: k >= n }));
      S = { ...S, draw: 3, tab: [up([...d.splice(0, 4), ...run], 4), up([...d.splice(0, 2), 35], 2), ...[0, 0, 0, 0, 0].map(() => up(d.splice(0, 3), 2))], found: [[], [], [], []], waste: up(d.splice(0, 5), 0), stock: d.map(id => ({ id, up: false })) }; clearSel(); render({ instant: true }); clearTimeout(autoT); });
    const n = await t.get(() => S.waste.length);
    await t.card(8);
    t.ok(await t.until(() => S.tab[0].length === 8 && S.tab[1].some(c => c.id === 8)), 'a run tapped in its middle moves whole');
    const top = await t.get(() => S.stock[S.stock.length - 1].id);
    await t.card(top);
    t.ok(await t.until(n => S.waste.length > n, n), 'the pioche turns cards');
    await t.turn(true);
    await t.tap('#undoBtn');
    t.ok(await t.until(n => S.waste.length === n, n), '« Annuler » puts them back');
  },
};
for (const [id, play] of Object.entries(PLAYS)) {
  if (only && !only.includes(id)) continue;
  for (const [W, H] of [[320, 568], [390, 760]]) {
    const page = await browser.newPage({ viewport: { width: W, height: H }, hasTouch: true, reducedMotion: 'reduce' });
    const errors = []; page.on('pageerror', e => errors.push(e.message));
    await page.goto(gameUrl(id)); await page.waitForTimeout(300);
    await page.addScriptTag({ content: CARDS + (HELPERS[id] || '') });
    const state = () => page.evaluate(() => JSON.stringify(typeof S === 'object' && S?.tab ? [S.tab, S.waste, S.cells, S.found] : G));
    const t = {
      page, ok: (c, m) => ok(c, `${id} ${W}x${H}: ${m}`), get: (f, a) => page.evaluate(f, a), set: f => page.evaluate(f),
      still: () => settle(page), until: (f, a) => page.waitForFunction(f, a, { timeout: 9000 }).then(() => true, () => false),
      tap: async s => { await settle(page); await page.locator(s).first().tap({ timeout: 5000 }); },
      // A finger on the corner of the card that shows.
      card: async c => { await settle(page); const [x, y] = await page.evaluate(c => { const e = document.querySelector(`.card[data-c="${c}"]`) || (typeof E === 'object' && E[c]); const r = e.getBoundingClientRect(); return [r.left + r.width * .25, r.top + Math.min(r.width * .25, 10)]; }, c); await page.touchscreen.tap(x, y); await page.waitForTimeout(80); },
      turn: async side => {
        const before = await state();
        await page.setViewportSize(side ? { width: H, height: W } : { width: W, height: H }); await page.waitForTimeout(250); await settle(page);
        ok(await state() === before, `${id} ${W}x${H}: the phone turned, the game stays`);
        ok(await page.evaluate(() => [...document.querySelectorAll('.seat, #bidBar.on')].every(e => {
          const r = e.getBoundingClientRect();
          return !r.width || (r.left >= -1 && r.right <= innerWidth + 1 && e.scrollWidth <= e.clientWidth + 1);
        })), `${id} ${W}x${H}: the seats and bids fit after the turn`);
        ok(await page.evaluate(() => { const table = document.getElementById('table'), T = table.getBoundingClientRect(); return [...table.querySelectorAll('.card.hand')].every(e => { const r = e.getBoundingClientRect(); return r.left >= T.left - 1 && r.right <= T.right + 1 && r.bottom <= T.bottom + 1; }); }), `${id} ${W}x${H}: the hand is whole after the turn`);
      },
    };
    try { await play(t); } catch (e) { ok(false, `${id} ${W}x${H}: ${e.message.split('\n').slice(0, 3).join(' ')}`); }
    ok(!errors.length, `${id} ${W}x${H}: no page error in play ${errors.join(' | ')}`);
    await page.close();
  }
}

await browser.close();
console.log(`${passes} checks passed, ${fails} failed`);
if (fails) process.exit(1);
