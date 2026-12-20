// The five games of words and numbers on a phone, upright and turned: every key in view, taps and swipes, the form
// of the pendu over a keyboard, and a game that goes on when the phone turns. Run: node tests/mobile-words.mjs
import { launch, gameUrl } from './harness.mjs';

const UPRIGHT = [[320, 568], [360, 640], [390, 600], [390, 664], [390, 760], [430, 932]], TURNED = [[568, 320], [667, 375], [844, 390], [932, 430]];
let fails = 0;
const ok = (good, text) => { if (!good) fails++; console.log((good ? 'PASS  ' : 'FAIL  ') + text); };
const browser = await launch(), errors = [];
async function open(id, w, h, init) {
  const p = await browser.newPage({ viewport: { width: w, height: h }, isMobile: true, hasTouch: true, reducedMotion: 'reduce' });
  p.on('pageerror', e => errors.push(`${id}: ${e.message}`));
  if (init) await p.addInitScript(init);
  await p.goto(gameUrl(id));
  await p.waitForFunction('!!G');
  return p;
}
const start = async (p, level) => {
  await p.evaluate(lv => newGame(lv), level);
  await p.waitForFunction('typeof making === "undefined" || !making');
};
const tap = async (p, selector) => {
  const b = await p.locator(selector).first().boundingBox();
  await p.touchscreen.tap(b.x + b.width / 2, b.y + b.height / 2);
};
// A finger that slides up by dy px, as the browser sees it: the page may scroll.
async function swipe(p, selector, dy) {
  const b = await p.locator(selector).boundingBox(), x = b.x + b.width / 2, y = b.y + b.height / 2;
  const cdp = await p.context().newCDPSession(p), send = (type, touchPoints) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints });
  await send('touchStart', [{ x, y }]);
  for (let k = 1; k <= 6; k++) await send('touchMove', [{ x, y: y - dy * k / 6 }]);
  await send('touchEnd', []);
  await p.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
}
// What sticks out of the table, or of the frame given.
const outside = (p, selector, frame = '#table') => p.evaluate(([selector, frame]) => {
  const t = document.querySelector(frame).getBoundingClientRect();
  return [...document.querySelectorAll(selector)].filter(e => e.getClientRects().length).filter(e => {
    const r = e.getBoundingClientRect();
    return r.left < t.left - 1 || r.right > t.right + 1 || r.top < t.top - 1 || r.bottom > t.bottom + 1;
  }).map(e => (e.id || e.className) + ' ' + e.textContent.trim().slice(0, 12));
}, [selector, frame]);

// 1. What he presses is in view at every size and level, 44 px high, its text 13 px or more. Only the grids of a
// phone turned sideways may scroll, and the one of the mots fléchés, in its own frame.
const CONTROLS = {
  sudoku: ['.key, #eraseBtn, #count', '.cell'],
  pendu: ['.key, #proposeBtn, .tile, #petals, #clue', ''],
  'code-secret': ['.pick, #okBtn, .col.now .hole, .col.now .count', ''],
  'mots-meles': ['#words li, #theme, #count', '.cell'],
  'mots-fleches': ['#keys button, #strip button, #def, #count', ''],
};
await Promise.all(Object.entries(CONTROLS).map(async ([id, [keys, grid]]) => {
  for (const [w, h] of [...UPRIGHT, ...TURNED]) {
    const p = await open(id, w, h), bad = [];
    for (const level of ['facile', 'moyen', 'fort']) {
      await start(p, level);
      const out = await outside(p, keys + (grid && w < h ? ', ' + grid : ''));
      if (out.length) bad.push(`${level}: ${out.length} out of view, ${out[0]}`);
      const r = await p.evaluate(() => {
        const t = document.getElementById('table');
        const shown = [...t.querySelectorAll('*')].filter(e => e.getClientRects().length && getComputedStyle(e).visibility !== 'hidden' && !e.closest('svg, .print'));
        return {
          low: shown.filter(e => e.tagName === 'BUTTON' && !e.matches('.cell') && e.getBoundingClientRect().height < 43.5).map(e => e.id || e.className),
          small: shown.filter(e => [...e.childNodes].some(n => n.nodeType === 3 && n.textContent.trim()) && parseFloat(getComputedStyle(e).fontSize) < 13).map(e => e.id || e.className),
          wide: t.scrollWidth > t.clientWidth + 1 || document.documentElement.scrollWidth > innerWidth,
        };
      });
      if (r.low.length || r.small.length || r.wide) bad.push(`${level}: ${JSON.stringify(r)}`);
    }
    ok(!bad.length, `${id} ${w}x${h}: everything to press is in view` + (bad.length ? ' ' + bad.join(' | ') : ''));
    await p.close();
  }
}));

// 2. The sudoku: a digit, an undo, « Effacer », and a grid that stays still under a long message.
{
  const p = await open('sudoku', 360, 640);
  const at = () => p.evaluate(() => { const r = document.getElementById('grid').getBoundingClientRect(); return [r.left, r.top, r.width].map(Math.round).join(); });
  const place = await at(), i = await p.evaluate(() => Sudoku.hint(G).cell), digit = await p.evaluate(() => Sudoku.hint(G).digit);
  const now = () => p.evaluate(i => Sudoku.board(G)[i], i);
  await tap(p, `.cell[data-i="${i}"]`);
  await tap(p, `.key[data-d="${digit}"]`);
  ok(await now() === digit, 'sudoku: a tap on a cell, then on a digit, writes it');
  await tap(p, '#undoBtn');
  ok(await now() === 0, 'sudoku: « Annuler » takes it back');
  await p.evaluate(i => { sel = i; render(); }, i);
  await tap(p, `.key[data-d="${digit % 9 + 1}"]`);
  await p.evaluate(i => { sel = i; render(); }, i);
  await tap(p, '#eraseBtn');
  ok(await now() === 0, 'sudoku: « Effacer » erases');
  await p.evaluate(() => Kit.say('Remplissez les cases vides. Cliquez sur une case vide de la grille, puis sur un chiffre.'));
  const long = await at();
  await p.evaluate(() => Kit.say('Court.'));
  ok(await at() === place && long === place, 'sudoku: the grid does not move when the message changes');
  await p.evaluate(i => { sel = i; render(); }, i);
  await p.setViewportSize({ width: 640, height: 360 });
  await p.waitForFunction(() => document.getElementById('stage').classList.contains('wide'));
  const beside = await p.evaluate(() => document.getElementById('pad').getBoundingClientRect().left >= document.getElementById('frame').getBoundingClientRect().right);
  ok(beside && !(await outside(p, '.key, #eraseBtn')).length && await p.evaluate(i => sel === i, i), 'sudoku: turned, the pad stands beside the grid and the cell stays chosen');
  await p.setViewportSize({ width: 360, height: 640 });
  await p.waitForFunction(() => !document.getElementById('stage').classList.contains('wide'));
  ok(await at() === place, 'sudoku: turned back, the grid is where it was');
  await p.close();
}

// The mots mêlés on the smallest phone, over many lists of words: a long list never pushes the grid out of view.
{
  const p = await open('mots-meles', 320, 568);
  const r = await p.evaluate(() => {
    const t = document.getElementById('table'), cells = [];
    let over = 0;
    for (let seed = 1; seed <= 80; seed++) { G = MotsMeles.newGame('fort', seed, []); anchor = -1; render(); cells.push(cell); over = Math.max(over, t.scrollHeight - t.clientHeight); }
    return { over, least: Math.min(...cells) };
  });
  ok(r.over <= 0 && r.least >= 20, `mots mêlés 320x568: 80 grids of Difficile fit with their words, squares of ${r.least} px or more` + (r.over > 0 ? `, ${r.over} px too high` : ''));
  await p.close();
}

// 3. The mots mêlés: a swipe on the letters changes nothing, two taps find a word.
for (const [w, h] of [[360, 640], [667, 375]]) {
  const p = await open('mots-meles', w, h), tag = `mots mêlés ${w}x${h}`;
  await start(p, 'fort');
  const before = await p.evaluate(() => document.getElementById('msg').textContent);
  await swipe(p, '.cell[data-i="70"]', 90);
  ok(await p.evaluate(b => anchor === -1 && document.getElementById('msg').textContent === b, before), `${tag}: a swipe chooses no letter and keeps the message`);
  const [a, b] = await p.evaluate(() => { const c = MotsMeles.cells(G, 0); return [c[0], c.at(-1)]; });
  const touch = async i => { await p.locator(`.cell[data-i="${i}"]`).scrollIntoViewIfNeeded(); await tap(p, `.cell[data-i="${i}"]`); };
  await touch(a);
  const chosen = await p.evaluate(() => document.getElementById('msg').textContent);
  await swipe(p, '.cell[data-i="58"]', -80);
  ok(await p.evaluate(([a, c]) => anchor === a && document.getElementById('msg').textContent === c, [a, chosen]), `${tag}: a swipe keeps the letter chosen and its message`);
  await touch(b);
  ok(await p.waitForFunction(() => G.found.includes(0), null, { timeout: 2000 }).then(() => true, () => false), `${tag}: two taps find the word`);
  if (w > h) {
    await p.evaluate(() => { document.getElementById('table').scrollTop = 999; });
    ok(!(await outside(p, '#words li')).length && !(await outside(p, `.cell[data-i="168"]`)).length, `${tag}: at the last row of the grid, the words are still in view`);
  }
  await p.close();
}

// The pendu, with every theme and every length of word: a long clue never pushes the last letters out of view.
await Promise.all([[320, 568], [360, 640], [390, 760], [568, 320], [667, 375]].map(async ([w, h]) => {
  const p = await open('pendu', w, h);
  const r = await p.evaluate(() => {
    const t = document.getElementById('table'), cases = new Map(), bad = [];
    for (const level of ['facile', 'moyen', 'fort']) for (const x of Pendu.bank(level)) cases.set([level, x.theme, x.key.length, x.key.includes('-')].join(), [level, x]);
    for (const [level, x] of cases.values()) {
      G = { level, word: x.word, theme: x.theme, tried: [], given: [], wrong: [], result: '' }; render();
      if (t.scrollHeight > t.clientHeight) bad.push(`${x.word} (${x.theme}) ${t.scrollHeight - t.clientHeight} px`);
    }
    return { n: cases.size, bad };
  });
  ok(!r.bad.length, `pendu ${w}x${h}: ${r.n} words and clues of every length fit` + (r.bad.length ? ': ' + r.bad.slice(0, 5).join(', ') : ''));
  await p.close();
}));

// 4. The pendu: the form of « Proposer » clears the word, also over a keyboard 280 px high.
for (const [w, h, keyboard] of [[320, 568, 230], [390, 760, 300], [844, 390, 0]]) {
  const p = await open('pendu', w, h, () => {
    const view = Object.assign(new EventTarget(), { height: 0, offsetTop: 0, scale: 1 });
    Object.defineProperty(window, 'visualViewport', { value: view });
    view.height = innerHeight;
    addEventListener('resize', () => { view.height = innerHeight; });
  });
  const tag = `pendu ${w}x${h}`;
  await start(p, 'fort');
  await tap(p, '#proposeBtn');
  const clear = () => p.evaluate(() => {
    const box = s => document.querySelector(s).getBoundingClientRect(), end = visualViewport.height + 1, top = box('#table').top;
    return { apart: box('#propose').top >= box('#word').bottom, field: box('#guessIn').top >= top && box('#guessIn').bottom <= end,
      send: box('#sendBtn').bottom <= end, back: box('#backBtn').bottom <= end, focus: document.activeElement.id === 'guessIn' };
  });
  let r = await clear();
  ok(Object.values(r).every(Boolean), `${tag}: the form stands under the word, its two buttons in view ${JSON.stringify(r)}`);
  if (keyboard) {
    await p.evaluate(k => { visualViewport.height = innerHeight - k; visualViewport.dispatchEvent(new Event('resize')); }, keyboard);
    r = await clear();
    ok(Object.values(r).every(Boolean), `${tag}: over a keyboard of ${keyboard} px, the field and its buttons are in view ${JSON.stringify(r)}`);
    await p.evaluate(() => { visualViewport.height = innerHeight; visualViewport.dispatchEvent(new Event('resize')); });
  }
  await tap(p, '#backBtn');
  ok(!(await outside(p, '.key, #proposeBtn')).length && await p.evaluate(() => !typing && !document.getElementById('table').style.paddingBottom), `${tag}: « Revenir aux lettres » brings every letter back`);
  await tap(p, '#proposeBtn');
  await p.fill('#guessIn', await p.evaluate(() => G.word));
  await tap(p, '#sendBtn');
  ok(await p.waitForFunction(() => G.result === 'won', null, { timeout: 2000 }).then(() => true, () => false), `${tag}: the word typed wins`);
  await p.close();
}

// 5. The code secret: five pegs, the last one changed, « Valider », and the clue read after a reload.
for (const [w, h] of [[320, 568], [568, 320]]) {
  const p = await open('code-secret', w, h), tag = `code secret ${w}x${h}`;
  await start(p, 'fort');
  const wrong = await p.evaluate(() => { const c = G.code; return [0, 1, 2, 3, 4, 5, 6, 7].find(x => x !== c[0]); });
  for (const c of [wrong, 1, 2, 3, 4]) await tap(p, `.pick[data-c="${c}"]`);
  // Beside the last hole, at the edge of its column.
  const last = await p.locator('#board .col.now .hole').last().boundingBox(), col = await p.locator('#board .col.now').boundingBox();
  await p.touchscreen.tap(col.x + 5, last.y + last.height / 2);
  ok(await p.evaluate(() => G.cur[4] === -1), `${tag}: a tap beside the fifth hole takes its peg out`);
  await tap(p, '.pick[data-c="6"]');
  ok(await p.evaluate(() => G.cur[4] === 6), `${tag}: another colour takes its place`);
  await tap(p, '#okBtn');
  await p.waitForSelector('#board .col.played');
  const read = async () => !(await outside(p, '#board .col.played .hole, #board .col.played .count, #board .col.now .hole', '#boardWrap')).length
    && await p.evaluate(() => { const t = G.tries[0], e = document.querySelector('#board .col.played .count'); return e.innerText.replace(/\D/g, '') === `${t.black}${t.white}`; });
  ok(await read(), `${tag}: the whole clue shows under its column`);
  await p.reload(); await p.waitForFunction('!!G');
  ok(await read(), `${tag}: and after a reload`);
  await p.close();
}

// 6. The mots fléchés: the cell of the next letter always shows in the frame of the grid, above keys that stay put.
for (const [w, h] of [[320, 568], [360, 640], [568, 320]]) {
  const p = await open('mots-fleches', w, h), tag = `mots fléchés ${w}x${h}`;
  await start(p, 'fort');
  const keysAt = () => p.evaluate(() => JSON.stringify(document.getElementById('keys').getBoundingClientRect()));
  const place = await keysAt(), hidden = [];
  for (let k = 0; k < await p.evaluate(() => M.wordsOf(G).length); k++) {
    await p.evaluate(k => choose(k), k);
    const r = await p.evaluate(() => {
      const f = document.getElementById('sheet').getBoundingClientRect(), b = cellEls[at].getBoundingClientRect(), t = document.getElementById('defText');
      return { seen: b.left >= f.left && b.right <= f.right && b.top >= f.top && b.bottom <= f.bottom, whole: t.scrollHeight <= t.clientHeight + 1 && t.scrollWidth <= t.clientWidth };
    });
    if (!r.seen || !r.whole) hidden.push(k + JSON.stringify(r));
  }
  ok(!hidden.length, `${tag}: each word chosen comes into view, its definition whole` + (hidden.length ? ': ' + hidden.join(' ') : ''));
  ok(await keysAt() === place, `${tag}: the keyboard never moves`);
  await p.evaluate(() => choose(0));
  for (const L of await p.evaluate(() => M.wordsOf(G)[0].word)) await tap(p, `#keys button[data-k="${L}"]`);
  ok(await p.evaluate(() => M.wordsOf(G)[0].cells.every(i => G.typed[i] === G.grid[i])), `${tag}: a word written with the keys of the screen`);
  const top = await p.evaluate(() => sheet.scrollTop), from = await p.evaluate(() => at);
  await swipe(p, '#sheet', 60);
  ok(await p.evaluate(([top, from]) => sheet.scrollTop > top && at === from, [top, from]), `${tag}: a swipe moves the grid and keeps the cell`);
  await p.close();
}

ok(!errors.length, 'no page error' + (errors.length ? ': ' + [...new Set(errors)].join(' | ') : ''));
await browser.close();
console.log(fails ? `\n${fails} FAILED` : '\nALL PASSED');
process.exit(fails ? 1 : 0);
