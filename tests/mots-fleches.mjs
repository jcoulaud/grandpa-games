// Plays the mots fléchés with a real mouse and keyboard: the first visit and its coach, the rules, the look
// of the grid (a definition printed whole in every blue cell, its arrow on the first letter) and of the card,
// choosing a word by a cell, a definition, the letters of the card or Enter,
// typing on the keyboard and on the large keys, accents, Backspace and the arrows, the other word of a cell,
// a word found and its letters that stay, a word full but not right, « Vérifier », the hint, a reload, the
// win and its count, broken saves, a save of the old page, and the layout at every window of docs/design.md.
import { launch, gameUrl, OUT } from './harness.mjs';
const browser = await launch();
let fails = 0;
const ok = (c, m, extra = '') => { console.log((c ? 'PASS ' : 'FAIL ') + m + (c || !extra ? '' : ' ' + extra)); if (!c) fails++; };
const URL = gameUrl('mots-fleches');

const page = await browser.newPage({ viewport: { width: 1366, height: 680 } });
const errors = [];
page.on('pageerror', e => errors.push(e.message));
const g = (fn, arg) => page.evaluate(fn, arg);
const wait = ms => page.waitForTimeout(ms);
const msg = () => g(() => document.getElementById('msg').textContent);
const cellAt = i => page.locator(`#grid [data-i="${i}"]`);
const click = async i => { await cellAt(i).click(); await page.mouse.move(5, 5); await wait(560); };
const words = () => g(() => M.wordsOf(G).map(w => ({ word: w.word, cells: w.cells, dir: w.dir, clue: w.clue, part: w.part })));
const state = () => g(() => ({ word, at, typed: G.typed }));

// 1. The first visit: a game at Facile starts at once, with the coach on the key of the next letter.
await page.goto(URL);
await wait(500);
ok(!(await g(() => Kit.isOpen())) && await g(() => G.level === 'facile' && Kit.coaching()), 'the first visit starts a game at Facile at once, with the coach');
ok(await g(() => { const k = document.querySelector('#keys .coach'); const i = M.wordsOf(G)[word].cells.find(c => G.typed[c] === ' '); return !!k && k.dataset.k === G.grid[i]; }),
  'the coach rings the key of the next letter');
ok(await g(() => document.getElementById('defText').textContent === G.defs[word] && parseFloat(getComputedStyle(document.getElementById('defText')).fontSize) >= 28),
  'the card shows the definition of the word in large type');
// The look: as in a printed grid, every blue cell carries its one or two definitions, whole, and each word
// has its small arrow on the edge of its first letter. The keys follow the alphabet, the card shows the word
// letter by letter and counts the words found.
const printed = () => g(() => {
  const ws = M.wordsOf(G), z = window.Zoom ? Zoom.z() : 1, bad = [];
  let min = 99;
  for (const c of document.querySelectorAll('#grid .clue')) {
    const mine = ws.map((w, k) => w.clue === +c.dataset.i ? k : -1).filter(k => k >= 0);
    if (c.children.length !== mine.length || !mine.length) bad.push('parts ' + c.dataset.i);
    for (const p of c.children) {
      const t = p.querySelector('.print'), w = +p.dataset.w, a = t.getBoundingClientRect(), b = p.getBoundingClientRect();
      if (t.textContent.replace(/\u00AD/g, '') !== G.defs[w]) bad.push('text ' + G.defs[w]);
      // Whole in its cell or its half: nothing past an edge, no word wider than its line.
      if (a.left < b.left - .5 || a.right > b.right + .5 || a.top < b.top - .5 || a.bottom > b.bottom + .5 || t.scrollWidth > t.clientWidth) bad.push('cut ' + G.defs[w]);
      min = Math.min(min, parseFloat(getComputedStyle(t).fontSize));
    }
    // Two definitions: one above the other, the one that goes to the right on top.
    if (mine.length === 2) {
      const [top, low] = [...c.children], a = top.getBoundingClientRect(), b = low.getBoundingClientRect();
      if (ws[+top.dataset.w].part !== 0 || ws[+low.dataset.w].part !== 1 || a.bottom > b.top + 1 || Math.abs(a.left - b.left) > 1 || Math.abs(a.width - b.width) > 1 || Math.abs(a.height - b.height) > 3) bad.push('stack ' + c.dataset.i);
    }
  }
  // The arrow of each word: small, in the first letter of the word, against the edge of its definition.
  ws.forEach((w, k) => {
    const e = document.querySelector(`#arrows g[data-w="${k}"]`);
    if (!e) return bad.push('no arrow ' + w.word);
    const a = e.getBoundingClientRect(), f = document.querySelector(`#grid [data-i="${w.cells[0]}"]`).getBoundingClientRect(), q = document.querySelector(`#grid [data-i="${w.clue}"]`).getBoundingClientRect();
    const inside = a.left >= f.left - 2 && a.right <= f.right + 2 && a.top >= f.top - 2 && a.bottom <= f.bottom + 2;
    const touches = a.left <= q.right + 3 && a.right >= q.left - 3 && a.top <= q.bottom + 3 && a.bottom >= q.top - 3;
    if (!inside || !touches || a.width > f.width * .3 || a.height > f.height * .36 || a.width < 3 || a.height < 3) bad.push('arrow ' + w.word);
  });
  return { bad, min };
});
{
  const r = await printed();
  ok(!r.bad.length, 'every blue cell prints its definitions whole, two of them one above the other, and each word has its arrow on its first letter', r.bad.slice(0, 6).join(', '));
  ok(r.min >= 11, `the smallest definition of this Facile grid is printed in ${r.min} px at 1366 by 680`);
}
ok(await g(() => [...document.querySelectorAll('#keys button[data-k]')].map(b => b.dataset.k).join('') === 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'), 'the keys of the screen follow the alphabet');
ok(await g(() => { const w = M.wordsOf(G)[word], b = [...document.querySelectorAll('#strip button')]; return b.length === w.cells.length && b.every((e, k) => e.textContent === G.typed[w.cells[k]].trim()) && b.filter(e => e.classList.contains('cur')).length === 1; }),
  'the card shows the word letter by letter, with the yellow cell');
ok(/^\d+ mots? sur \d+$/.test(await g(() => document.getElementById('count').textContent)), 'the card counts the words found: ' + await g(() => document.getElementById('count').textContent));
// The word he is on is tied to its arrow: one frame around its cells, and its arrow in the same yellow.
ok(await g(() => {
  const w = M.wordsOf(G)[word], r = document.getElementById('run').getBoundingClientRect();
  const a = document.querySelector(`#grid [data-i="${w.cells[0]}"]`).getBoundingClientRect(), b = document.querySelector(`#grid [data-i="${w.cells[w.cells.length - 1]}"]`).getBoundingClientRect();
  const near = (x, y) => Math.abs(x - y) <= 4;
  const part = document.querySelector(`#grid .part[data-w="${word}"]`);
  return near(r.left, a.left) && near(r.top, a.top) && near(r.right, b.right) && near(r.bottom, b.bottom) && part.classList.contains('on')
    && getComputedStyle(part).backgroundColor === getComputedStyle(document.querySelector('#grid .cell.cur')).backgroundColor
    && getComputedStyle(part).backgroundColor === getComputedStyle(document.getElementById('defBadge')).backgroundColor;
}), 'one frame goes around the word he is on, and its arrow is yellow in the grid and on the card');
await page.click('#helpBtn');
ok(await g(() => Kit.isOpen()), 'the rules open on « Règles »');
const pages = await page.locator('#helpText .page').count();
ok(pages >= 3 && pages <= 5, `the rules have ${pages} pages`);
for (let n = 0; n < pages; n++) {
  ok(await g(() => { const t = document.getElementById('helpText'); return t.scrollHeight <= t.clientHeight + 1; }), `rules page ${n + 1} fits without scrolling`);
  await page.screenshot({ path: `${OUT}/mots-fleches-rules-${n + 1}.png` });
  await page.click('#helpNext');
}

// 2. A fixed grid, so the steps below meet the same grid each time.
await g(() => { G = M.newGame('facile', 0); word = 0; at = M.wordsOf(G)[0].cells[1] ?? M.wordsOf(G)[0].cells[0]; save(); render({ newDef: true }); });
const ws = await words();
const grid = await g(() => G.grid);
ok(await g(() => G.cols === 9 && G.rows === 7), 'Facile has a grid of 9 by 7 cells');
const box = await cellAt(ws[0].cells[0]).boundingBox();
ok(box.width >= 44, `the cells are large on his laptop: ${Math.round(box.width)} px`);
ok(await g(() => parseFloat(getComputedStyle(document.querySelector('.cell')).fontSize) >= 30), 'the letters are 30 px or more');
ok(await g(() => M.wordsOf(G).every(w => G.typed[w.cells[0]] === G.grid[w.cells[0]])), 'Facile shows the first letter of every word');
await page.screenshot({ path: `${OUT}/mots-fleches-start.png` });

// 3. A click on a white cell takes its word; a second click on the same cell takes the other word.
const across = ws.findIndex(w => w.dir === 'h' && w.cells.length >= 3 && ws.some(v => v.dir === 'v' && v.cells.includes(w.cells[1])));
const cross = ws[across].cells[1];
await click(cross);
let s = await state();
const first = s.word;
ok(s.at === cross && ws[s.word].cells.includes(cross), 'a click on a white cell chooses it and a word through it');
ok(/tapez les lettres/.test(await msg()) && (await msg()).includes(await g(() => G.defs[word])), 'the message line says the definition and what to do');
ok(await g(i => document.querySelector(`#grid [data-i="${i}"]`).classList.contains('cur'), cross), 'the chosen cell is yellow');
await click(cross);
s = await state();
ok(s.word !== first && ws[s.word].cells.includes(cross), 'a second click on the same cell takes the other word');
await page.keyboard.press('Space'); await wait(300);
ok((await state()).word === first && (await state()).at === cross, 'the space bar takes the other word of the cell too');
// The card holds the definition, its letters and the keys, and no button between them.
ok(await g(() => !document.getElementById('other') && !document.getElementById('nextBtn') && !document.getElementById('acts')
  && [...document.getElementById('side').children].map(e => e.id).join(' ') === 'sideTop def strip keys' && !/Mot suivant|autre mot/i.test(document.getElementById('side').textContent)),
  'the card is the count, the definition, its letter boxes and the keyboard: no « Mot suivant », no « L’autre mot »');

// 4. Typing: a letter goes in the yellow cell and the yellow moves on. Accents are dropped. A large key writes
// too. Backspace erases.
await g(([w, c]) => { word = w; at = c; render(); }, [across, ws[across].cells[1]]);
const target = ws[across].word;
await page.keyboard.press(target[1].toLowerCase());
s = await state();
ok(s.typed[ws[across].cells[1]] === target[1], `a key writes the letter ${target[1]}`);
// The next cell he can write: the letters given by the game are skipped.
const nextFree = await g(c => c.slice(2).find(i => G.given[i] !== '1'), ws[across].cells);
ok(s.at === nextFree, 'the yellow cell moves to the next empty cell of the word');
// A letter of the game and a letter of his do not look alike: the ink and the paper of the cell differ.
ok(await g(([a, b]) => { const A = getComputedStyle(document.querySelector(`#grid [data-i="${a}"]`)), B = getComputedStyle(document.querySelector(`#grid [data-i="${b}"]`));
  return A.color !== B.color && A.fontWeight !== B.fontWeight; }, [ws[across].cells[0], ws[across].cells[1]])
  && await g(a => { const c = document.querySelector(`#grid [data-i="${a}"]`); c.style.transition = 'none'; c.classList.remove('word', 'found'); const x = getComputedStyle(c); return x.backgroundColor === 'rgba(0, 0, 0, 0)' && x.backgroundImage !== 'none'; }, ws[across].cells[0]),
  'a letter given by the game is printed black and bold on the white paper, with a small corner; his own is in blue pen');
await g(() => render());
// A French keyboard sends é as its own key.
await g(() => dispatchEvent(new KeyboardEvent('keydown', { key: 'é', bubbles: true })));
ok((await state()).typed[nextFree] === 'E', 'é is written E, as in the newspaper');
await page.keyboard.press('Backspace');
s = await state();
ok(s.typed[nextFree] === ' ' && s.at === nextFree, 'Backspace erases the letter');
await g(([w, c]) => { word = w; at = c; render(); }, [across, nextFree]);
await page.click(`#keys button[data-k="${grid[nextFree]}"]`); await page.mouse.move(5, 5); await wait(200);
ok((await state()).typed[nextFree] === grid[nextFree], `a large key on the screen writes ${grid[nextFree]} in the yellow cell`);
ok(await g(() => document.activeElement === document.body), 'a key clicked with the mouse gives the focus back, so no ring stays on it');
// The arrow keys move the yellow cell to the next white cell.
await g(([w, c]) => { word = w; at = c; render(); }, [across, ws[across].cells[1]]);
await page.keyboard.press('ArrowRight');
ok((await state()).at === ws[across].cells[2], 'the right arrow moves the yellow cell to the right');

// 4b. A word found: its letters turn green and stay, its arrow becomes a check, the count goes up, the line
// says bravo and names the next word, and the game moves there by itself.
{
  const k = ws.findIndex(w => w.word === 'RAPE'), cells = ws[k].cells;
  await g(([w, c]) => { for (const i of c) G = M.write(G, i, ''); choose(w); }, [k, cells]);
  const count = () => g(() => +document.querySelector('#count b').textContent);
  const before = await count(), bar = await g(() => document.querySelector('#meter i').getBoundingClientRect().width);
  for (const i of cells) if (await g(i => G.typed[i] === ' ', i)) await page.keyboard.press(grid[i]);
  ok(await g(c => c.every(i => document.querySelector(`#grid [data-i="${i}"]`).classList.contains('found')), cells), 'the letters of a word found turn green');
  ok(await g(w => { const p = document.querySelector(`#grid .part[data-w="${w}"]`); return p.classList.contains('done') && p.textContent.replace(/\u00AD/g, '') === G.defs[w]
    && getComputedStyle(p).backgroundColor !== getComputedStyle(document.querySelector('#grid .part:not(.done):not(.on)')).backgroundColor && document.querySelector('#defBadge svg path').getAttribute('d').startsWith('M5 12.5'); }, k),
    'the definition of a word found turns green in the grid, still readable, and the card shows a check');
  ok(await count() > before, `the count of words found goes up: ${before} to ${await count()}`);
  ok(/^Bravo, .*RAPE.* (est juste|sont justes) ! Mot suivant : « /.test(await msg()), 'the line says bravo, names the word and the next one: ' + await msg());
  await wait(1300);
  s = await state();
  ok(s.word !== k && await g(w => M.wordsOf(G)[w].cells.some(i => G.typed[i] !== G.grid[i]), s.word), 'the game moves by itself to the next word to find');
  ok(await g(() => document.querySelector('#meter i').getBoundingClientRect().width) > bar, 'the green line of the words found grows');
  await page.screenshot({ path: `${OUT}/mots-fleches-found.png` });
  // The letters of a word found stay: a key and « Effacer » leave them, and say why.
  await click(cells[1]);
  if ((await state()).word !== k) await click(cells[1]);
  ok((await state()).word === k && (await msg()) === 'Le mot RAPE est trouvé. Cliquez sur une autre définition dans la grille.', 'a click on a word found says it is found, and what to click: ' + await msg());
  await page.keyboard.press(grid[cells[1]] === 'X' ? 'Y' : 'X');
  ok(await g(c => c.map(i => G.typed[i]).join(''), cells) === 'RAPE' && /déjà trouvé : ses lettres restent/.test(await msg()), 'a key on a word found changes nothing, and says its letters stay');
  await page.keyboard.press('Backspace');
  ok(await g(c => c.map(i => G.typed[i]).join(''), cells) === 'RAPE' && /elle reste/.test(await msg()), 'Backspace on a letter of a word found leaves it');
  // Enter goes to the next word to find, never to a word found.
  await g(() => document.activeElement.blur());
  await page.keyboard.press('Enter'); await wait(600);
  const n1 = (await state()).word;
  ok(n1 !== k && await g(w => M.wordsOf(G)[w].cells.some(i => G.typed[i] !== G.grid[i]), n1) && (await msg()).includes(await g(() => G.defs[word])), 'Enter takes the next word to find and says its definition');
  await page.keyboard.press('Enter'); await wait(600);
  const n2 = (await state()).word;
  ok(n2 !== n1 && n2 !== k && await g(w => M.wordsOf(G)[w].cells.some(i => G.typed[i] !== G.grid[i]), n2), 'Enter again takes the word after it');
  // A click on a letter of the card moves the yellow cell there.
  const far = await g(() => { const c = M.wordsOf(G)[word].cells; return c[c.length - 1]; });
  await page.locator('#strip button').last().click(); await page.mouse.move(5, 5); await wait(200);
  ok((await state()).at === far && (await state()).word === n2, 'a click on a letter of the card moves the yellow cell to it');
}

// 4c. A word full but not right: the game stays on it, says so kindly, and « Vérifier » is the next thing to press.
{
  const k = ws.findIndex(w => w.word === 'LYON'), cells = ws[k].cells;
  await g(([w, c]) => { for (const i of c) G = M.write(G, i, ''); choose(w); }, [k, cells]);
  const free = await g(c => c.filter(i => G.typed[i] === ' '), cells);
  for (const i of free) await page.keyboard.press(i === free[free.length - 1] ? (grid[i] === 'X' ? 'Y' : 'X') : grid[i]);
  await wait(1300);
  s = await state();
  ok(s.word === k && /^(Bravo, .* ! )?Presque : une lettre de ce mot ne va pas\. Cliquez sur « Vérifier » pour la voir\.$/.test(await msg()), 'a word full but not right keeps the game on it and says so: ' + await msg());
  ok(await g(() => 'nudge' in document.getElementById('checkBtn').dataset), 'then « Vérifier » is the next thing to press');
  ok(await g(c => !c.some(i => document.querySelector(`#grid [data-i="${i}"]`).classList.contains('found') && !M.wordsOf(G).some(w => w.cells.includes(i) && w.cells.every(j => G.typed[j] === G.grid[j]))), cells), 'its letters do not turn green');
  // On a letter of the game, a key cannot change this full word: he must click the letter to change.
  await click(cells[0]);
  if ((await state()).word !== k) await click(cells[0]);
  await page.keyboard.press('A');
  ok(/cliquez d’abord sur elle/.test(await msg()), 'a key on a letter that stays, in a full word, says to click the letter to change');
  await g(c => { G = M.write(G, c, ''); render(); }, free[free.length - 1]);
}

// 5. A click on a definition takes its word; on a cell with two definitions, each half takes its own.
const two = ws.findIndex((w, k) => ws.some((v, j) => j !== k && v.clue === w.clue) && w.part === 1);
const top = ws.findIndex(w => w.clue === ws[two].clue && w.part === 0);
const cb = await cellAt(ws[two].clue).boundingBox();
await page.mouse.click(cb.x + cb.width / 2, cb.y + cb.height * .78); await page.mouse.move(5, 5); await wait(560);
ok((await state()).word === two, 'the bottom definition of a blue cell takes its word, the one that goes down');
await page.mouse.click(cb.x + cb.width / 2, cb.y + cb.height * .22); await page.mouse.move(5, 5); await wait(560);
ok((await state()).word === top, 'the top definition takes the other word, the one that goes to the right');
ok(await g(t => document.querySelector(`#grid .part[data-w="${t}"]`).classList.contains('on'), top), 'the definition of the word he is on is lit in the grid');
// A click right on the rule between the two definitions still takes one of them.
await page.mouse.click(cb.x + cb.width / 2, cb.y + cb.height / 2); await page.mouse.move(5, 5); await wait(560);
ok([two, top].includes((await state()).word), 'a click on the rule between two definitions takes one of the two words');

// 5b. A word whose last letter is given: a click on that given letter, then a key, fills the first empty
// cell of the word, and never says the letters are all given (review: KOALA on Facile grid 0). Once the word
// is found, the same key changes nothing.
{
  const k = ws.findIndex(w => w.word === 'KOALA');
  ok(k >= 0, 'Facile grid 0 has KOALA');
  const cells = ws[k].cells, last = cells[cells.length - 1];
  // KOALA starts with only its given letters, whatever the steps above wrote in it.
  await g(c => { for (const i of c) G = M.write(G, i, ''); render(); }, cells);
  const pickClue = async () => {
    const kb = await cellAt(ws[k].clue).boundingBox(), parts = await g(c => document.querySelector(`#grid [data-i="${c}"]`).children.length, ws[k].clue);
    await page.mouse.click(kb.x + kb.width / 2, kb.y + kb.height * (parts > 1 ? (ws[k].part ? .8 : .2) : .5)); await page.mouse.move(5, 5); await wait(560);
  };
  await pickClue();
  ok((await state()).word === k, 'a click on its definition takes KOALA');
  ok(await g(i => G.given[i] === '1', last), 'the last A of KOALA is given by the game');
  await click(last);
  s = await state();
  ok(s.word === k && s.at === last, 'a click on the given last A keeps KOALA and puts the yellow on that A');
  const empty = await g(c => c.find(i => G.typed[i] === ' '), cells);
  await page.keyboard.press(grid[empty]);
  ok(await g(([i, L]) => G.typed[i] === L, [empty, grid[empty]]) && !/déjà données/.test(await msg()), `a key on the given last letter fills the first empty cell of KOALA with ${grid[empty]}`);
  // Fill the rest of KOALA, then type on its given A again: nothing changes.
  for (const i of cells) if (await g(i => G.typed[i] === ' ', i)) { await g(([w, c]) => { word = w; at = c; render(); }, [k, i]); await page.keyboard.press(grid[i]); }
  await wait(600);
  await pickClue();
  await click(last);
  s = await state();
  ok(s.word === k && s.at === last && cells.map(i => s.typed[i]).join('') === 'KOALA', 'KOALA is full, and the yellow is on its given A');
  await page.keyboard.press('A');
  ok(await g(c => c.map(i => G.typed[i]).join(''), cells) === 'KOALA' && /KOALA est déjà trouvé/.test(await msg()),
    'a key on the given letter of the word found changes nothing and says the word is found');
}

// 5c. Space presses a button reached with Tab, as everywhere. A button clicked with the mouse keeps the
// focus, but Space must not press it a second time: not a letter key, not the hint.
{
  const pick = () => g(() => { const ws = M.wordsOf(G); for (let k = 0; k < ws.length; k++) { const i = ws[k].cells.find(c => G.typed[c] === ' '); if (i !== undefined) { word = k; at = i; render(); return i; } } return -1; });
  let target = await pick();
  // With the keyboard: Tab to the key, then Space.
  const L = grid[target];
  await g(L => { const b = document.querySelector(`#keys button[data-k="${L}"]`); b.previousElementSibling ? b.previousElementSibling.focus() : document.querySelector('#keys button').focus(); }, L);
  const prev = await g(L => !!document.querySelector(`#keys button[data-k="${L}"]`).previousElementSibling, L);
  if (prev) await page.keyboard.press('Tab'); else await g(L => document.querySelector(`#keys button[data-k="${L}"]`).focus(), L);
  ok(await g(L => document.activeElement.dataset.k === L && document.activeElement.matches(':focus-visible'), L), `Tab reaches the key ${L}`);
  await page.keyboard.press('Space');
  ok(await g(([i, L]) => G.typed[i] === L, [target, L]), `Space on the key ${L} reached with Tab writes ${L}`);
  // With the mouse: a click on a key writes once; Space after it does not write it again.
  target = await pick();
  const M2 = grid[target];
  await page.click(`#keys button[data-k="${M2}"]`);
  const after = await g(() => G.typed);
  ok(after[target] === M2, `a click on the key ${M2} writes it`);
  await page.keyboard.press('Space');
  await wait(200);
  ok(await g(() => [...G.typed].filter(x => x !== ' ' && x !== '#').length) === [...after].filter(x => x !== ' ' && x !== '#').length,
    'Space after a mouse click on a key does not write the letter again');
  // The hint clicked with the mouse: Space does not give a second letter.
  await pick();
  await page.click('#hintBtn'); await wait(700);
  const aided = await g(() => [...G.given].filter(x => x === '1').length);
  await page.keyboard.press('Space'); await wait(600);
  ok(await g(() => [...G.given].filter(x => x === '1').length) === aided, 'Space after a mouse click on the hint does not give a second letter');
  // « Règles » reached with the keyboard opens on Space.
  await g(() => document.getElementById('checkBtn').focus());
  await page.keyboard.press('Tab');
  ok(await g(() => document.activeElement.id === 'helpBtn' && document.activeElement.matches(':focus-visible')), 'Tab reaches « Règles »');
  await page.keyboard.press('Space'); await wait(200);
  ok(await g(() => Kit.isOpen()), 'Space on « Règles » reached with Tab opens the rules');
  await page.keyboard.press('Escape');
  await g(() => document.activeElement.blur());
}

// 6. « Vérifier » strikes the wrong letters in red and says how many.
// A word with two empty cells or more, so one wrong letter does not fill it.
const spot = await g(() => { const ws = M.wordsOf(G); for (let k = 0; k < ws.length; k++) { const e = ws[k].cells.filter(i => G.typed[i] === ' '); if (e.length >= 2) return { w: k, i: e[0] }; } return null; });
const free = spot.i;
await g(([w, c]) => { word = w; at = c; render(); }, [spot.w, free]);
const wrong = grid[free] === 'Z' ? 'Y' : 'Z';
await page.keyboard.press(wrong);
await page.click('#checkBtn'); await page.mouse.move(5, 5); await wait(300);
ok(await g(i => document.querySelector(`#grid [data-i="${i}"]`).classList.contains('wrong'), free) && /ne va pas|ne vont pas/.test(await msg()), '« Vérifier » strikes a wrong letter in red and says so');
ok(await g(() => !!document.querySelector('#strip button.wrong')), 'the card strikes the same letter');
await page.screenshot({ path: `${OUT}/mots-fleches-check.png` });

// 7. The hint writes one right letter, first the wrong one of the word he is on, and says which.
await g(([w, c]) => { word = w; at = c; render(); }, [spot.w, free]);
await page.click('#hintBtn'); await page.mouse.move(5, 5); await wait(300);
ok(await g(i => G.typed[i] === G.grid[i] && G.given[i] === '1', free) && /Corrigé/.test(await msg()), 'the hint fixes the wrong letter and says it');
ok(await g(i => document.querySelector(`#grid [data-i="${i}"]`).classList.contains('aid'), free), 'the letter of the hint keeps a gold corner');

// 8. A reload keeps the grid, the letters and the word he is on.
const before = await g(() => ({ grid: G.grid, typed: G.typed, word }));
await wait(500);
await page.reload(); await wait(400);
ok(await g(b => G.grid === b.grid && G.typed === b.typed && word === b.word, before) && !(await g(() => Kit.isOpen())), 'a reload keeps the grid, the letters and the word');

// 9. The win: every letter typed. The letters lift in a wave, the dialog opens, the win is counted once.
const sent = { won: 0, start: 0 };
await page.exposeFunction('sent', kind => { sent[kind]++; });
await g(() => { GG.track = (game, kind) => window.sent(kind); });
for (let k = 0; k < ws.length; k++) {
  const empty = await g(k => M.wordsOf(G)[k].cells.filter(i => G.typed[i] !== G.grid[i]), k);
  if (!empty.length) continue;
  await g(([k, c]) => { word = k; at = c; render(); }, [k, empty[0]]);
  for (const i of empty) { await g(i => { at = i; }, i); await page.keyboard.press(grid[i]); }
  await wait(500);
}
await wait(300);
ok(await g(() => G.result === 'won'), 'every letter right wins the grid');
await page.waitForSelector('#over.on', { timeout: 6000 });
ok(/Bravo, vous avez gagné/.test(await g(() => document.getElementById('overTitle').textContent)), 'the win dialog says bravo');
ok(sent.won === 1 && await g(() => stats.won === 1 && GG.meta('mots-fleches').summary === '1 grille finie'), 'the win is counted once, and the tile says so');
ok(await g(() => document.getElementById('wins').textContent) === '1 victoire', 'the level line shows the grids finished');
await page.screenshot({ path: `${OUT}/mots-fleches-won.png` });
await page.keyboard.press('Escape');
await page.keyboard.press('A');
ok(/Cette grille est finie/.test(await msg()), 'a key after the win says to start a new grid');
ok(await g(() => document.getElementById('hintBtn').disabled && document.getElementById('checkBtn').disabled && 'nudge' in document.getElementById('newBtn').dataset && !('nudge' in document.getElementById('checkBtn').dataset)),
  'the hint and « Vérifier » rest, and « Nouvelle partie » is the next thing to press');
ok(await g(() => document.getElementById('count').textContent === 'Grille finie' && [...document.querySelectorAll('#grid .part')].every(p => p.classList.contains('done')) && getComputedStyle(document.getElementById('run')).display === 'none'),
  'the finished grid is all green, with no word chosen');
await page.reload(); await wait(400);
ok(await g(() => G.result === 'won' && !Kit.isOpen()) && /Bravo, la grille est finie/.test(await msg()), 'a reload after the win shows it without the dialog');

// 10. A new game, level-specific validation feedback (Moyen & Difficile), then broken saves.
await g(() => { GG.track = (game, kind) => window.sent(kind); });
await page.click('#newBtn');
await page.getByRole('button', { name: 'Moyen', exact: true }).click();
await wait(300);
ok(sent.start === 1 && await g(() => G.level === 'moyen' && G.cols === 11 && G.rows === 8 && !G.result), 'a new Moyen grid starts, 11 by 8, and is counted');
ok(await g(() => played.moyen.length === 1 && played.moyen[0] === G.n), 'the grid is remembered, so it does not come back soon');
// Moyen: green locking stays, but wrong-word feedback drops the exact wrong-letter count.
{
  const mw = await g(() => { const w = M.wordsOf(G)[0]; word = 0; at = w.cells[0]; render(); return { cells: w.cells, word: w.word }; });
  for (let idx = 0; idx < mw.cells.length; idx++) {
    const ch = idx === mw.cells.length - 1 ? (mw.word[idx] === 'Z' ? 'Y' : 'Z') : mw.word[idx];
    await page.keyboard.press(ch);
  }
  await wait(200);
  ok(/Ce mot ne va pas encore/.test(await msg()) && !/une lettre de ce mot/.test(await msg()), 'Moyen drops the exact wrong-letter count in almost(): ' + await msg());
  await g(([i, L]) => { at = i; }, [mw.cells[mw.cells.length - 1], mw.word[mw.cells.length - 1]]);
  await page.keyboard.press(mw.word[mw.cells.length - 1]);
  await wait(200);
  ok(await g(c => c.every(i => document.querySelector(`#grid [data-i="${i}"]`).classList.contains('found')), mw.cells), 'Moyen still locks a correct word in green');
}
await g(() => { const v = GG.load('mots-fleches'); v.G.grid = 'A' + v.G.grid.slice(1); return GG.save('mots-fleches', v); });
await page.reload(); await wait(400);
ok(await g(() => !Kit.isOpen() && G.level === 'facile' && stats.won === 1), 'a broken save starts a new grid at Facile and keeps the count');
for (const [label, cols] of [['Difficile', 13]]) {
  await page.click('#newBtn');
  await page.locator('#overBtns button', { hasText: label }).click();
  await wait(300);
  ok(await g(c => G.cols === c && G.level === 'fort' && G.defs.length === M.wordsOf(G).length, cols), `${label} has ${cols} columns`);
}
// Difficile: NO automatic green word-locking and NO almost() wrong-letter feedback; manual Vérifier and Hint still work.
{
  const fw = await g(() => { const w = M.wordsOf(G)[0]; word = 0; at = w.cells[0]; render(); return { cells: w.cells, word: w.word }; });
  // Type the exact right word -> must NOT lock green or say Bravo!
  for (const ch of fw.word) await page.keyboard.press(ch);
  await wait(250);
  ok(await g(c => c.every(i => !document.querySelector(`#grid [data-i="${i}"]`).classList.contains('found')), fw.cells)
    && await g(() => !document.querySelector('#grid .part[data-w="0"]').classList.contains('done'))
    && !/^Bravo/.test(await msg()), 'Difficile disables automatic green word-locking when a word is right');
  ok(/\d+ \/ \d+ cases/.test(await g(() => document.getElementById('count').textContent)), 'Difficile counts filled cells without revealing correctness');
  // Overwriting a right blue-pen letter still works (not locked!) and typing a wrong letter gives NO almost() spoiler or checkBtn nudge!
  const wrongCh = fw.word[0] === 'Z' ? 'Y' : 'Z';
  await g(i => { word = 0; at = i; render(); }, fw.cells[0]);
  await page.keyboard.press(wrongCh);
  await wait(200);
  ok(await g(([i, ch]) => G.typed[i] === ch, [fw.cells[0], wrongCh])
    && !/Presque|ne va pas/.test(await msg())
    && await g(() => !('nudge' in document.getElementById('checkBtn').dataset)), 'Difficile lets blue-pen letters be edited freely and hides almost() / check nudge');
  // Manual Vérifier still flags wrong letters in red
  await page.click('#checkBtn'); await page.mouse.move(5, 5); await wait(200);
  ok(await g(i => document.querySelector(`#grid [data-i="${i}"]`).classList.contains('wrong'), fw.cells[0]), 'Difficile manual « Vérifier » still marks wrong letters in red');
  // Manual Hint still fixes a wrong letter
  await g(i => { word = 0; at = i; render(); }, fw.cells[0]);
  await page.click('#hintBtn'); await page.mouse.move(5, 5); await wait(200);
  ok(await g(([i, ch]) => G.typed[i] === ch && G.given[i] === '1', [fw.cells[0], fw.word[0]]), 'Difficile manual « Que jouer maintenant ? » still fills a right letter');
}
// A save written by the page before this design has the same shape: it loads, with its letters, and the
// words it had right show as found.
{
  const old = await g(() => { const X = M.newGame('moyen', 5), w = M.wordsOf(X)[0]; let Y = X; for (const i of w.cells) Y = M.write(Y, i, X.grid[i]);
    const v = { v: 1, G: Y, level: 'moyen', stats: { won: 3 }, played: { facile: [1], moyen: [5], fort: [] }, wonNow: false, word: 1, at: M.wordsOf(X)[1].cells[0] };
    return GG.save('mots-fleches', v).then(() => ({ typed: Y.typed, first: w.cells })); });
  await page.reload(); await wait(400);
  ok(await g(o => G.level === 'moyen' && G.n === 5 && G.typed === o.typed && word === 1 && stats.won === 3, old), 'a save of the page before this design loads, with its letters, its word and its count');
  ok(await g(o => o.first.every(i => document.querySelector(`#grid [data-i="${i}"]`).classList.contains('found')) && document.querySelector('#count b').textContent !== '0', old), 'the word it had right shows as found');
  await page.click('#newBtn');
  await page.locator('#overBtns button', { hasText: 'Difficile' }).click();
  await wait(300);
}
// A new game during a game warns first.
await g(() => { const w = M.wordsOf(G)[0]; at = w.cells.find(i => G.typed[i] === ' '); word = 0; render(); });
await page.keyboard.press('A');
await page.click('#newBtn');
ok(/effacée/.test(await g(() => document.getElementById('overText').textContent)), 'a new game during a game warns first');
await page.keyboard.press('Escape');
await page.close();

// 11. The layout at every window: nothing past the sides, the grid and the card inside the table, no text
// under 20 px (13 px on a phone) but the print of the definitions, every definition whole in its cell, buttons
// and keys of 44 px, no overlap, the longest message in the line, the
// card as tall as the grid, the rules without scrolling in a window 620 px high or more.
const LONG = 'Bravo, ABRICOTIERS et CHAMPIGNONS sont justes ! Mot suivant : « Tous ses chemins y mènent », en 12 lettres.';
const WINDOWS = [[1366, 680, 1], [1093, 530, 1], [1920, 1000, 1], [1280, 620, 1], [390, 760, 1], [1366, 680, 1.3], [1920, 1000, 1.75]];
for (const [w, h, z] of WINDOWS) {
  const phone = w < 700;
  const p = await browser.newPage(phone ? { viewport: { width: w, height: h }, isMobile: true, hasTouch: true } : { viewport: { width: w, height: h } });
  p.on('pageerror', e => errors.push(e.message));
  await p.addInitScript(z => localStorage.setItem('gg:size', JSON.stringify(z)), z);
  await p.goto(URL);
  await p.waitForTimeout(400);
  const tag = `${w}x${h}${z !== 1 ? ' at ' + z * 100 + ' %' : ''}`;
  if (h / z >= 620) {
    let fit = true;
    await p.evaluate(() => Kit.openHelp());
    for (let k = 0; k < pages; k++) {
      fit = fit && await p.evaluate(() => { const t = document.getElementById('helpText'); return t.scrollHeight <= t.clientHeight + 1; });
      await p.click('#helpNext');
    }
    ok(fit, `${tag}: every rules page fits without scrolling`);
  }
  for (const label of ['Facile', 'Moyen', 'Difficile']) {
    if (await p.evaluate(() => !Kit.isOpen())) await p.click('#newBtn');
    await p.locator('#overBtns button', { hasText: label }).first().click();
    await p.waitForTimeout(200);
    // The longest word of the grid with the longest definition, so the card is at its fullest.
    await p.evaluate(LONG => { stats.won = 14; const ws = M.wordsOf(G);
      const crossing = (k, i) => ws.findIndex((v, j) => j !== k && v.cells.includes(i));
      let best = null;
      ws.forEach((w, k) => w.cells.forEach(i => { const o = crossing(k, i); if (o < 0) return; const score = w.cells.length * 100 + G.defs[o].length + G.defs[k].length; if (!best || score > best.score) best = { k, i, score }; }));
      word = best.k; at = best.i; render({ newDef: true }); Kit.say(LONG); }, LONG);
    const r = await p.evaluate(phone => {
      const inside = (e, box) => { const a = e.getBoundingClientRect(), b = box.getBoundingClientRect(); return a.left >= b.left - 1 && a.right <= b.right + 1 && a.top >= b.top - 1 && a.bottom <= b.bottom + 1; };
      const table = document.getElementById('table');
      const wide = document.scrollingElement.scrollWidth <= document.scrollingElement.clientWidth + 1 && [...document.querySelectorAll('#bar, #say, #table, #rail, #sheet, #side, #keys button, #strip button, .zoom button')].filter(e => e.getClientRects().length).every(e => e.getBoundingClientRect().right <= innerWidth + 1);
      // On a phone the card is under the grid and the table scrolls to it; elsewhere both fit in the table.
      const fits = phone ? true : inside(document.getElementById('sheet'), table) && inside(document.getElementById('side'), table);
      // The two sheets line up: the card is as tall as the grid, a few pixels more at most, and nothing of it
      // sticks out of its paper.
      const sh = document.getElementById('sheet').getBoundingClientRect(), sd = document.getElementById('side').getBoundingClientRect();
      const level = phone || (Math.abs(sh.top - sd.top) <= 1 && sd.height >= sh.height - 1 && sd.height <= sh.height + 12 * (window.Zoom ? Zoom.z() : 1));
      const held = [...document.querySelectorAll('#side > *, #keys button, #strip button')].filter(e => e.getClientRects().length && getComputedStyle(e).visibility !== 'hidden').every(e => inside(e, document.getElementById('side')));
      // The keys: wide enough for his hand.
      const keyW = Math.min(...[...document.querySelectorAll('#keys button[data-k]')].map(e => e.getBoundingClientRect().width)) / (window.Zoom ? Zoom.z() : 1);
      const small = [];
      for (const e of document.querySelectorAll('body *')) {
        if (e.closest('svg, #help, #over, .print') || !e.getClientRects().length) continue;
        if (![...e.childNodes].some(n => n.nodeType === 3 && n.textContent.trim())) continue;
        const f = parseFloat(getComputedStyle(e).fontSize);
        if (f < (phone ? 13 : 20)) small.push(e.tagName + '.' + e.className + ' ' + f);
      }
      const cut = [...document.querySelectorAll('#defText, #defMeta, #count, #kicker, #keys button, #strip button, #bar button, #wins, #title .name *')].filter(e => e.getClientRects().length && e.scrollWidth > e.clientWidth + 1).map(e => e.textContent);
      const buttons = [...document.querySelectorAll('#bar button, #bar #home, #rail button, #keys button, #strip button')].filter(e => e.getClientRects().length).map(e => e.getBoundingClientRect());
      const zz = window.Zoom ? Zoom.z() : 1;
      const lowButton = buttons.filter(b => b.height < 44 * zz - 1).length;
      let overlap = 0;
      for (let i = 0; i < buttons.length; i++) for (let j = i + 1; j < buttons.length; j++) {
        const a = buttons[i], b = buttons[j];
        if (a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1) overlap++;
      }
      const m = document.getElementById('msg');
      return { wide, fits, level, held, keyW, small, cut, lowButton, overlap, msg: m.scrollHeight <= m.clientHeight + 1 || phone,
        f: parseFloat(getComputedStyle(document.querySelector('.cell')).fontSize) * zz, c: document.querySelector('.cell').getBoundingClientRect().width };
    }, phone);
    // The new grid and the definition have settled before the picture.
    await p.waitForTimeout(650);
    // The print of the grid: every definition whole, and on his laptop never under 11, 9.5 and 7 px by level.
    const pr = await p.evaluate(printedSrc => (0, eval)(printedSrc)(), '(' + printed.toString().replace(/^\(\) => g\(/, '').replace(/\)$/, '') + ')');
    const least = w === 1366 && z === 1 ? { Facile: 11, Moyen: 9.5, Difficile: 7 }[label] : 3;
    ok(!pr.bad.length && pr.min >= least, `${tag} ${label}: every definition is printed whole in its cell, the smallest in ${pr.min} px`, pr.bad.slice(0, 6).join(', '));
    const good = r.wide && r.fits && r.level && r.held && r.keyW >= 28 && !r.small.length && !r.cut.length && !r.lowButton && !r.overlap && r.msg && r.f >= (phone ? 13 : 20);
    ok(good, `${tag} ${label}: fits, cells of ${Math.round(r.c)} px, letters of ${Math.round(r.f)} px, keys ${Math.round(r.keyW)} px wide` + (good ? '' : ' ' + JSON.stringify(r)));
    await p.screenshot({ path: `${OUT}/mots-fleches-${w}x${h}-${z}-${label.toLowerCase()}.png` });
  }
  await p.click('#newBtn');
  ok(await p.evaluate(() => { const b = document.getElementById('box').getBoundingClientRect(); return b.top >= 0 && b.bottom <= innerHeight + 1 && b.left >= 0 && b.right <= innerWidth + 1; }), `${tag}: the level dialog fits`);
  await p.close();
}

ok(!errors.length, 'no error in the page' + (errors.length ? ': ' + errors.join(' | ') : ''));
await browser.close();
if (fails) { console.log(`${fails} FAILED`); process.exit(1); }
console.log('All passed');
