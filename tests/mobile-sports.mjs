// The bowling, the billard, the golf and the pétanque on a phone, upright and on its side: the playing
// surface keeps its room, nothing is cut or covered, and each game plays with a finger.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { OUT, launch } from './harness.mjs';

const SIZES = [
  [320, 568], [360, 600], [360, 640], [375, 661], [375, 667], [390, 600], [390, 664], [390, 760], [430, 932],
  [568, 320], [667, 375], [740, 360], [844, 390], [932, 430]
];
const [only, size] = process.argv.slice(2); // some games, some sizes: node tests/mobile-sports.mjs golf,billard 390x664,844x390
const browser = await launch();
const mime = { js: 'text/javascript', css: 'text/css', html: 'text/html', svg: 'image/svg+xml', woff2: 'font/woff2', webp: 'image/webp' };

async function open(width, height) {
  const ctx = await browser.newContext({ viewport: { width, height }, hasTouch: true, isMobile: true, reducedMotion: 'reduce' });
  const page = await ctx.newPage();
  page.errors = [];
  page.on('pageerror', (e) => page.errors.push(e.message));
  await page.route('http://localhost/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path.startsWith('/api/')) return route.fulfill({ json: { ok: true } });
    const file = path.endsWith('/') ? path + 'index.html' : path;
    try {
      await route.fulfill({ contentType: mime[file.split('.').pop()], body: await readFile(new URL('../public' + file, import.meta.url)) });
    } catch {
      await route.fulfill({ status: 404, body: '' });
    }
  });
  return page;
}
const settle = (page) => page.evaluate(() => document.fonts.ready.then(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))));

// What is wrong on the screen: cut or small text, a key too small, two keys on each other, a box off the page.
const audit = () => {
  const rect = (e) => e.getBoundingClientRect(),
    issues = [],
    table = document.getElementById('table'),
    T = rect(table),
    name = (e) => e.id || e.className || e.textContent.trim().slice(0, 24),
    shown = (e) => e.getClientRects().length && getComputedStyle(e).visibility !== 'hidden';
  if (document.documentElement.scrollWidth > innerWidth) issues.push('the page is wider than the window');
  const msg = document.getElementById('msg');
  if (msg.scrollHeight > msg.clientHeight + 1 || msg.scrollWidth > msg.clientWidth + 1) issues.push('the message is cut');
  for (const e of table.querySelectorAll('*')) {
    if (!shown(e) || e.closest('svg,.pin,.mb,.sr,h2#panelTitle,#confetti,#ribbon,#band')) continue;
    const b = rect(e);
    if (!b.width) continue;
    if (b.left < -1 || b.right > innerWidth + 1 || b.top < T.top - 1 || b.bottom > Math.min(T.bottom, innerHeight) + 1) issues.push(['off the table', name(e), b.top, b.bottom]);
    if ([...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())) {
      if (e.clientWidth && e.scrollWidth > e.clientWidth + 1) issues.push(['cut', name(e), e.scrollWidth, e.clientWidth]);
      if (parseFloat(getComputedStyle(e).fontSize) < 13) issues.push(['small text', name(e)]);
      const range = document.createRange();
      range.selectNodeContents(e);
      const t = range.getBoundingClientRect(),
        box = rect(e.closest('button') ?? e.closest('.controls') ?? e.closest('.player') ?? e);
      if (t.left < box.left - 1 || t.right > box.right + 1 || t.top < box.top - 3 || t.bottom > box.bottom + 3) issues.push(['text outside', name(e), t.height, box.height]);
    }
    if (e.tagName === 'BUTTON' && (b.height < 43.5 || b.width < 43.5)) issues.push(['small key', name(e), b.width, b.height]);
  }
  const keys = [...table.querySelectorAll('button')].filter(shown);
  keys.forEach((a, i) =>
    keys.slice(i + 1).forEach((c) => {
      const A = rect(a),
        C = rect(c);
      if (Math.min(A.right, C.right) - Math.max(A.left, C.left) > 1 && Math.min(A.bottom, C.bottom) - Math.max(A.top, C.top) > 1) issues.push(['overlap', name(a), name(c)]);
    })
  );
  return issues;
};
// The least the playing surface may have, with a message of the game and with the longest one.
async function check(page, what, least) {
  await settle(page);
  const issues = await page.evaluate(audit),
    stage = await page.locator('#stage').boundingBox();
  if (process.env.SHOTS) await page.screenshot({ path: join(OUT, 'mobile-' + what.replace(/[ ,]+/g, '-') + '.png') });
  assert.deepEqual(issues, [], what + ' ' + JSON.stringify(issues));
  assert.ok(stage.height >= least && stage.width >= 150, what + ' surface ' + stage.width + '×' + stage.height);
}
const load = async (page, game, build, arg) => {
  await page.goto('http://localhost/' + game + '/');
  await page.waitForFunction(() => window.Kit && window.GG);
  await page.evaluate(
    async ([game, build, arg]) => {
      const E = await import('/' + game + '/engine.js');
      const data = await new Function('E', 'arg', 'return (' + build + ')(E, arg)')(E, arg);
      await GG.save(game, data, { summary: '' });
      await GG.flush();
    },
    [game, build.toString(), arg]
  );
  await page.reload();
  await page.locator('#hintBtn:not(:disabled)').waitFor();
  await settle(page);
};
const saved = (page, game) => page.evaluate(async (game) => (await GG.flush(), GG.load(game)), game);
const say = (page, text) => page.evaluate((t) => Kit.say(t), text);
const text = (page, id) => page.textContent(id);

const GAMES = {
  async bowling(page, w, h, at) {
    // First visit, then a game at Difficile with three-digit totals.
    await page.goto('http://localhost/bowling/');
    await page.locator('#shoot.coach').waitFor();
    assert.equal(await text(page, '#msg'), 'Réglez votre lancer, puis cliquez sur «\u00a0Lancer la boule\u00a0».');
    await check(page, at + ' first', 120);
    await load(page, 'bowling', (E) => {
      const g = E.fresh('fort', 0, 7);
      while (E.sheet(g).next < 9) E.play(g, E.hint(g));
      return g;
    });
    await check(page, at, 120);
    await say(page, 'Vous avez fait tomber 6 quilles. Il reste les quilles 4, 6, 7 et 10. Deuxième lancer : visez les quilles debout, puis cliquez sur « Lancer la boule ».');
    await check(page, at + ' long', 80);
    // The score sheet, on demand where it has no place of its own.
    const sheet = page.locator('#strip');
    if (await page.locator('#sheetBtn').isVisible()) {
      assert.equal(await sheet.isVisible(), false);
      await page.tap('#sheetBtn');
    }
    assert.ok(await sheet.isVisible());
    const crowded = await page.evaluate(() => [...document.querySelectorAll('#strip b, #strip i')].filter((e) => e.offsetParent && e.scrollWidth > e.clientWidth + 1).map((e) => e.textContent));
    assert.deepEqual(crowded, [], at + ' sheet');
    await check(page, at + ' sheet', 80);
    if (await page.locator('#sheetBtn').isVisible()) await page.tap('#sheetBtn');
    // Every setting is within reach, and the lane does not move when the panel shows the other two.
    const before = await page.locator('#stage').boundingBox();
    await page.tap('#right');
    await page.tap('#faster');
    const pair = await page.locator('#fineBtn').isVisible();
    if (pair) await page.tap('#fineBtn');
    for (const id of ['#startLeft', '#curveLeft', '#curveLeft', '#curveLeft']) await page.tap(id);
    assert.equal(await text(page, '#curveLabel'), 'Fort vers la gauche');
    await check(page, at + ' curve', 80);
    if (pair) {
      await say(page, 'Force 7 sur 10.');
      await page.tap('#fineBtn');
      assert.ok(await page.locator('#fineBtn.set').isVisible());
      await settle(page);
      const after = await page.locator('#stage').boundingBox();
      assert.ok(Math.abs(after.height - before.height) <= before.height * 0.25, at + ' lane moved');
    }
    // A throw with the ball rolling: the lane and the score stay on the screen.
    const n = (await saved(page, 'bowling')).throws.length;
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.tap('#shoot');
    await page.waitForFunction(() => document.querySelector('canvas').dataset.phase === 'roll');
    assert.ok((await page.locator('#stage').boundingBox()).height >= 100 && (await page.locator('#score').isVisible()), at + ' roll');
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.waitForFunction((n) => GG.load('bowling').throws.length === n + 1, n);
    const shot = (await saved(page, 'bowling')).throws.at(-1);
    assert.deepEqual([shot.aim, shot.speed, shot.start, shot.curve], [21, 7, 19, -3]);
  },
  async billard(page, w, h, at) {
    await page.goto('http://localhost/billard/');
    await page.locator('#shoot.coach').waitFor();
    await check(page, at + ' first', 140);
    // His family chosen, and the white in his hand: the widest row of keys.
    await load(page, 'billard', (E) => {
      const g = E.fresh('facile', 0, 5);
      g.groups.player = 'pleines';
      g.broken = true;
      g.ballInHand = true;
      g.behindLine = false;
      g.shots = 4;
      const spots = { 3: [0.5, 0.3], 11: [0.5, 0.36], 5: [1.6, 0.7], 8: [1.1, 0.2], 12: [1.7, 0.4] };
      g.balls = g.balls.filter((b) => spots[b.id]).map((b) => ({ ...b, x: spots[b.id][0], y: spots[b.id][1] }));
      return g;
    });
    assert.ok(await page.locator('#place').isVisible());
    await check(page, at + ' in hand', 140);
    await say(page, 'Faute de René : la blanche a d’abord touché la 3 rouge, une de vos billes. Vous avez la blanche en main : visez, ou cliquez sur « Déplacer la blanche ».');
    await check(page, at + ' long', 110);
    // The table is as large as its stage allows.
    const size = await page.evaluate(() => {
      const c = document.querySelector('canvas');
      return [c.clientWidth, c.clientHeight];
    });
    assert.ok(Math.max(...size) >= 300, at + ' ' + size);
    // A finger a few pixels off a small ball takes it, and his own ball before René's beside it.
    const c = await page.locator('#stage canvas').boundingBox(),
      three = await page.evaluate(() => document.querySelector('canvas').ballAt(3));
    await page.touchscreen.tap(c.x + three.x - 9, c.y + three.y - 5);
    const aimed = await text(page, '#msg');
    assert.match(aimed, /^Vous visez la rouge pleine/, at + ' tap: ' + aimed);
    await page.tap('#turnRight');
    const pair = await page.locator('#spinBtn').isVisible();
    if (pair) await page.tap('#spinBtn');
    await page.tap('#spinUp');
    assert.equal(await text(page, '#spinLabel'), 'Coulé');
    await check(page, at + ' spin', 110);
    if (pair) await page.tap('#spinBtn');
    await page.tap('#weaker');
    await page.tap('#stronger');
    const n = (await saved(page, 'billard')).shots;
    await page.tap('#shoot');
    await page.waitForFunction((n) => GG.load('billard').shots > n, n);
  },
  async golf(page, w, h, at) {
    await page.goto('http://localhost/golf/');
    await page.locator('#hintBtn.coach').waitFor();
    await check(page, at + ' first', 180);
    // The hole with the longest name of many courses, whole.
    const worst = await page.evaluate(async () => {
      const E = await import('/golf/engine.js');
      return Array.from({ length: 60 }, (_, seed) => E.course('fort', seed)).flat().reduce((a, b) => (b.name.length > a.name.length ? b : a)).name;
    });
    const name = await text(page, '#courseName');
    await page.evaluate((t) => (document.getElementById('courseName').textContent = t), worst);
    await check(page, at + ' name', 180);
    await page.evaluate((t) => (document.getElementById('courseName').textContent = t), name);
    await say(page, 'Ce coup rapproche la balle du trou : regardez le chemin, puis cliquez sur « Taper la balle ».');
    await check(page, at + ' long', 150);
    // A tap on the turf, the force, the ball, then the hint's shot.
    await page.tap('#hintBtn');
    await page.tap('#weaker');
    assert.match(await text(page, '#msg'), /^Force \d+ sur 10/);
    await page.tap('#shoot');
    await page.waitForFunction(() => document.querySelector('#strokes').textContent === '1');
    // The score card fits the width, with its way out in view.
    await page.locator('#score').tap();
    await page.locator('#over.on .scores').waitFor();
    if (process.env.SHOTS) await page.screenshot({ path: join(OUT, 'mobile-' + at.replace(/ /g, '-') + '-card.png') });
    const card = await page.evaluate(() => {
      const box = document.getElementById('box'),
        r = box.getBoundingClientRect(),
        key = document.querySelector('#overBtns button').getBoundingClientRect();
      return { in: r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight, wide: box.scrollWidth - box.clientWidth, key: key.bottom <= innerHeight && key.height >= 43.5 };
    });
    assert.deepEqual(card, { in: true, wide: 0, key: true }, at + ' card');
  },
  async petanque(page, w, h, at) {
    await page.goto('http://localhost/petanque/');
    await page.locator('#shoot.coach').waitFor();
    assert.equal(await text(page, '#msg'), 'Visez le sol, puis cliquez sur «\u00a0Lancer le cochonnet\u00a0».');
    await check(page, at + ' first', 180);
    // At Difficile on a slope, with boules on the gravel and the point to read.
    await load(page, 'petanque', (E) => {
      for (let seed = 1; seed < 60; seed++) {
        const g = E.fresh('fort', 0, seed);
        if (!E.terrainOf(g).slope) continue;
        E.play(g, { aim: { x: 0, z: 8 } });
        for (let i = 0; i < 8; i++) {
          const mine = E.turn(g)?.who === 'you',
            m = E.situation(g).mene;
          if (!m.cochonnet) break;
          if (mine && m.boules.length >= 2) return g;
          E.play(g, mine ? E.hint(g) : E.cpuChoice(g));
        }
      }
      throw new Error('no mène with two boules on his turn');
    });
    assert.ok(await page.locator('#pointBox').isVisible());
    await check(page, at, 160);
    await say(page, 'On mesure : votre boule est à 12 cm, celle de Marius à 15 cm. Marius a le point. Encore 2 boules : cliquez sur « Lancer la boule ».');
    await check(page, at + ' long', 140);
    // The three ways of throwing, in the place of the arrows on a small phone.
    const before = await page.locator('#stage').boundingBox(),
      swap = await page.locator('#styleBtn').isVisible();
    if (swap) {
      assert.equal(await page.locator('#styles').isVisible(), false);
      await page.tap('#styleBtn');
      await check(page, at + ' styles', 140);
      assert.ok(Math.abs((await page.locator('#stage').boundingBox()).height - before.height) <= 1, at + ' terrain moved');
    }
    await page.tap('#styles [data-style="plombee"]');
    assert.match(await text(page, '#msg'), /^Plombée/);
    if (swap) assert.equal(await text(page, '#styleBtn'), 'Plombée');
    for (const id of ['#left', '#longer', '#right', '#shorter']) await page.tap(id);
    await page.tap('#mode [data-mode="tirer"]');
    await check(page, at + ' tir', 140);
    await page.tap('#mode [data-mode="pointer"]');
    // A tap on the gravel aims there.
    const stage = await page.locator('#stage').boundingBox();
    await page.touchscreen.tap(stage.x + stage.width / 2, stage.y + stage.height * 0.7);
    assert.match(await text(page, '#msg'), /^Votre boule ira/);
    const n = (await saved(page, 'petanque')).actions.length;
    await page.tap('#shoot');
    await page.waitForFunction((n) => GG.load('petanque').actions.length > n, n);
  }
};

// A phone turned during a game, and back: the layout follows and the settings stay.
async function turned(game) {
  const page = await open(390, 664);
  await page.goto('http://localhost/' + game + '/');
  await page.locator('#hintBtn:not(:disabled)').waitFor();
  const key = { bowling: '#faster', billard: '#weaker', golf: '#hintBtn', petanque: '#longer' }[game],
    label = { bowling: '#meter span', billard: '#forceLabel', golf: '#msg', petanque: '#msg' }[game];
  await page.tap(key);
  const was = await text(page, label);
  for (const [w, h] of [[844, 390], [390, 664]]) {
    await page.setViewportSize({ width: w, height: h });
    await check(page, game + ' turned ' + w, 150);
    assert.equal(await text(page, label), was);
  }
  // Browser controls can leave only 460 px of height on an upright phone.
  await page.setViewportSize({ width: 320, height: 460 });
  await settle(page);
  await page.locator('#shoot').scrollIntoViewIfNeeded();
  await check(page, game + ' short portrait', 120);
  assert.ok(await page.locator('#shoot').isEnabled());
  assert.deepEqual(page.errors, []);
  await page.context().close();
}

const failures = [];
const jobs = Object.entries(GAMES)
  .filter(([id]) => !only || only.split(',').includes(id))
  .flatMap(([id, play]) => [
    [id + ' turned', () => turned(id)],
    ...SIZES.filter((s) => !size || size.split(',').includes(s.join('x'))).map(([w, h]) => [
      [id, w, h].join(' '),
      async () => {
        const page = await open(w, h);
        try {
          await play(page, w, h, [id, w, h].join(' '));
          assert.deepEqual(page.errors, []);
        } finally {
          await page.context().close();
        }
      }
    ])
  ]);
const total = jobs.length;
// A few pages at a time: each one draws in 3D without a graphics card.
await Promise.all(
  Array.from({ length: 4 }, async () => {
    for (let job; (job = jobs.shift()); ) {
      try {
        await job[1]();
      } catch (e) {
        failures.push(job[0]);
        console.error('FAIL ' + job[0] + ': ' + e.message.split('\n').slice(0, 3).join(' ').slice(0, 700));
      }
    }
  })
);
await browser.close();
console.log(total - failures.length + ' of ' + total + ' checks passed');
if (failures.length) {
  console.error(failures.length + ' failures');
  process.exit(1);
}
console.log('PASS mobile sports');
