// Exercise phone actions with touch input. A button can fit its parent but still be
// covered by a sticky panel, so check the centre before tapping it.
import assert from 'node:assert/strict';
import { launch, gameUrl, OUT } from './harness.mjs';

const browser = await launch();
const errors = [];
async function play(id, test) {
  const page = await browser.newPage({
    viewport: { width: 360, height: 640 }, hasTouch: true, isMobile: true, reducedMotion: 'reduce'
  });
  page.on('pageerror', e => errors.push(id + ': ' + e.message));
  page.setDefaultTimeout(6000);
  const size = async (width, height) => {
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(120);
  };
  const visible = async selector => {
    const target = page.locator(selector).first();
    await target.waitFor({ state: 'visible' });
    assert.ok(await target.evaluate(el => {
      const r = el.getBoundingClientRect();
      return r.left >= -1 && r.top >= -1 && r.right <= innerWidth + 1 && r.bottom <= innerHeight + 1 &&
        el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
    }), id + ' has a reachable ' + selector);
    return target;
  };
  const tap = async selector => (await visible(selector)).tap();
  const hard = async () => {
    await tap('#newBtn');
    await tap('#overBtns .choice:nth-child(3)');
    await page.waitForFunction(() => level === 'fort');
  };
  const shot = async name => page.screenshot({ path: OUT + '/' + id + '-phone-' + name + '.png' });
  try {
    await page.goto(gameUrl(id));
    await page.evaluate(() => document.fonts.ready);
    await page.waitForFunction(() => window.Kit && !!G);
    await test({ page, size, tap, visible, hard, shot });
    console.log('PASS', id);
  } finally { await page.close(); }
}

try {
  await play('demineur', async ({ page, size, tap, hard, shot }) => {
    await hard();
    for (const [w, h] of [[390, 664], [390, 620], [320, 568], [844, 390], [360, 640]]) {
      await size(w, h);
      assert.ok(await page.evaluate(() => [...document.querySelectorAll('#board .c')].every(e => {
        const r = e.getBoundingClientRect();
        return r.left >= 0 && r.right <= innerWidth;
      })), 'every column fits at ' + w + ' by ' + h);
    }
    await tap('#board .c[data-i="0"]');
    await page.waitForFunction(() => G.first === 0);
    await tap('#flagBtn');
    const last = await page.evaluate(() => G.cells.lastIndexOf('.'));
    const cell = '#board .c[data-i="' + last + '"]';
    await page.locator(cell).scrollIntoViewIfNeeded();
    await tap(cell);
    await page.waitForFunction(() => document.getElementById('flagCount').textContent.startsWith('1 '));
    await shot('flag');
  });

  await play('paires', async ({ page, size, hard, tap, visible, shot }) => {
    await size(320, 568);
    assert.ok(await page.locator('#quit').isHidden());
    await tap('#helpBtn');
    const sound = await visible('#guideSound button');
    const initial = await sound.getAttribute('aria-pressed');
    await sound.tap();
    assert.notEqual(await sound.getAttribute('aria-pressed'), initial);
    await sound.tap();
    assert.equal(await sound.getAttribute('aria-pressed'), initial);
    const pages = await page.locator('#helpText .page').count();
    for (let i = 1; i < pages; i++) await tap('#helpNext');
    assert.equal((await page.locator('#helpText .page.on .guide-btn').innerText()).trim(), 'Montrer');
    await tap('#helpNext');
    await hard();
    await visible('#turns');
    await tap('#grid .card[data-i="35"]');
    await page.waitForFunction(() => G.up === 35);
    await size(844, 390);
    await tap('#grid .card[data-i="0"]');
    await page.waitForFunction(() => G.turns === 1);
    await shot('pair');
  });

  await play('petits-chevaux', async ({ page, visible, tap, shot }) => {
    await visible('#die');
    await tap('#rollBtn');
    await page.waitForFunction(() => playing());
    await shot('roll');
  });

  await play('dominos', async ({ page, visible, tap, shot }) => {
    // Deal the double six to the player. A random hand can require a draw
    // after the two opponents have played.
    await page.evaluate(async () => {
      const random = crypto.getRandomValues;
      crypto.getRandomValues = a => a.fill(0);
      try { await newGame('facile'); } finally { crypto.getRandomValues = random; }
    });
    await visible('#drawBtn');
    await tap('#hand .dom.can');
    await page.waitForFunction(() => G.line.length > 0);
    await shot('placed');
  });

  await play('bataille-navale', async ({ page, tap, shot }) => {
    await tap('#side1 .q[data-i="44"]');
    await page.waitForFunction(() => fired(1) > 0);
    await tap('#toShips');
    await shot('fleet');
    await tap('#toShots');
    await page.waitForFunction(() => document.getElementById('table').scrollTop <= 1);
    await shot('shots');
  });

  await play('loto', async ({ page, hard, tap, visible, shot }) => {
    await hard();
    // Pick a reproducible deal with the first number on the bottom ticket.
    await page.evaluate(() => {
      for (let seed = 1; seed <= 200; seed++) {
        G = L.newGame('fort', seed);
        if (S().mine[2].flat().includes(S().order[0])) break;
      }
      buildCartons(); render(); layout();
    });
    await tap('#drawBtn');
    const n = await page.evaluate(() => lastN());
    const num = '.box.num[data-c="2"][data-n="' + n + '"]';
    await page.locator(num).evaluate(e => e.scrollIntoView({ block: 'center' }));
    await visible('#drawBtn');
    await visible('#callBtn');
    await tap(num);
    await page.waitForFunction(() => G.covered[2].length === 1);
    await shot('marked');
  });

  await play('yams', async ({ page, size, visible, tap, shot }) => {
    await size(320, 568);
    await tap('#rollBtn');
    await tap('#dice .die');
    await page.waitForFunction(() => G.kept[0]);
    await tap('#markBtn');
    const last = '#bottom td[data-p="0"][data-b="12"]';
    await page.locator(last).scrollIntoViewIfNeeded();
    await visible('#dice .die');
    await tap(last);
    await page.waitForFunction(() => pick === 12);
    await shot('choice');
    await page.waitForTimeout(550);
    await tap(last);
    await page.waitForFunction(() => G.sheets[0][12] !== null);
  });

  await play('dames', async ({ page, tap, shot }) => {
    await tap('#board .pc.coach');
    await tap('#board .sq.go');
    await page.waitForFunction(() => !document.getElementById('undoBtn').disabled);
    await shot('move');
  });

  await play('morpion', async ({ page, hard, size, tap, shot }) => {
    await hard();
    await size(320, 568);
    await tap('#grid .cell[data-i="0"]');
    await page.waitForFunction(() => G.moves.length === 2);
    await tap('#undoBtn');
    await page.waitForFunction(() => !G.moves.length);
    assert.equal(await page.locator('#grid .aim').count(), 0);
    await shot('undo');
  });
  assert.deepEqual(errors, []);
} finally { await browser.close(); }
