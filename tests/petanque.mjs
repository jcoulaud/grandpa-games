// Play the pétanque through the page controls, with local module requests served from disk.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { OUT, launch } from './harness.mjs';

const browser = await launch();
let failed = false;
try {
  const page = await browser.newPage({ viewport: { width: 1366, height: 680 }, reducedMotion: 'reduce' });
  // The software renderer on a busy machine can be slow: every wait gets two minutes, and waits on a state.
  const WAIT = 120000;
  page.setDefaultTimeout(WAIT);
  const errors = [];
  const stats = [];
  page.on('pageerror', (err) => {
    console.error(err);
    errors.push(err.message);
  });
  // Serve ES modules with their MIME types at a local origin, without an external service.
  const serve = async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path.startsWith('/api/')) {
      if (path === '/api/stats') stats.push(route.request().postDataJSON().kind);
      return route.fulfill({ json: { ok: true } });
    }
    const file = path.endsWith('/') ? path + 'index.html' : path;
    const mime = { js: 'text/javascript', css: 'text/css', html: 'text/html', svg: 'image/svg+xml', woff2: 'font/woff2', webp: 'image/webp' };
    try {
      await route.fulfill({ contentType: mime[file.split('.').pop()], body: await readFile(new URL('../public' + file, import.meta.url)) });
    } catch {
      await route.fulfill({ status: 404, body: '' });
    }
  };
  await page.route('http://localhost/**', serve);
  const sizes = [
    [1366, 680, 1],
    [1093, 530, 1],
    [1920, 1000, 1],
    [1280, 620, 1],
    [390, 760, 1],
    [1366, 680, 1.3],
    [1920, 1000, 1.75],
    [1024, 768, 1],
    [1280, 800, 1.2]
  ];
  const setSize = async (width, height, zoom) => {
    await page.setViewportSize({ width, height });
    await page.evaluate((z) => localStorage.setItem('gg:size', JSON.stringify(z)), zoom);
    await page.reload();
    await page.locator('#mene').waitFor();
  };
  const saved = () =>
    page.evaluate(async () => {
      await GG.flush();
      return GG.load('petanque');
    });
  const ready = () => page.waitForFunction(() => !document.querySelector('#shoot').disabled, null, { timeout: WAIT });
  const msg = () => page.textContent('#msg');

  // The first visit starts a game at Facile at once, with the coach on « Lancer le cochonnet ».
  await page.goto('http://localhost/petanque/');
  await page.locator('#shoot.coach').waitFor();
  assert.equal(await page.evaluate(() => Kit.isOpen()), false);
  assert.match(await page.textContent('#level'), /facile/);
  assert.match(await msg(), /cliquez sur « Lancer le cochonnet »\.$/);
  assert.equal(await page.textContent('#shoot'), 'Lancer le cochonnet');
  assert.match(await page.getAttribute('#undoBtn', 'data-why'), /pas encore de coup/);
  assert.equal(await page.textContent('#goalLine'), 'Partie en 7 points');
  // The cochonnet's length, half a metre per press, from 6 to 10 m.
  await page.click('#longer');
  assert.equal(await msg(), 'Le cochonnet ira à 8 m, puis cliquez sur « Lancer le cochonnet ».');
  assert.equal(await page.getAttribute('#shoot', 'data-nudge'), '');
  assert.equal(await page.getAttribute('#hintBtn', 'data-auto'), 'no');
  for (let i = 0; i < 5; i++) await page.click('#longer');
  assert.match(await msg(), /^Le cochonnet se lance à 10 m au plus\./);
  // A click on the gravel sets its length, to the half metre; a click off the terrain says where to click.
  // Where a point of the gravel is on the screen, once the camera has stopped moving: on a slow machine the
  // glide to the aim can still be under way when the keys come back.
  const still = () => page.waitForFunction(() => document.querySelector('canvas').dataset.phase === 'still');
  const at = async (x, z) => {
    await still();
    return page.evaluate(([x, z]) => document.querySelector('canvas').view.client(x, z), [x, z]);
  };
  let p = await at(0.02, 7.1);
  await page.mouse.click(p.x, p.y);
  assert.equal(await msg(), 'Le cochonnet ira à 7 m, puis cliquez sur « Lancer le cochonnet ».');
  // To a side too, with the keys or a click.
  await page.click('#left');
  assert.equal(await msg(), 'Le cochonnet ira à 7 m, 10 cm à gauche, puis cliquez sur « Lancer le cochonnet ».');
  await page.click('#right');
  p = await at(0.52, 7.4);
  await page.mouse.click(p.x, p.y);
  assert.equal(await msg(), 'Le cochonnet ira à 7,5 m, 50 cm à droite, puis cliquez sur « Lancer le cochonnet ».');
  p = await at(0.02, 7.1);
  await page.mouse.click(p.x, p.y);
  p = await at(2.3, 7);
  await page.mouse.click(p.x, p.y);
  assert.match(await msg(), /^Cliquez sur le gravier, entre les planches\. Cliquez sur « Lancer le cochonnet »\.$/);
  // The rules guide fits at every size, page after page.
  for (const [width, height, zoom] of sizes) {
    await setSize(width, height, zoom);
    await page.click('#helpBtn');
    await page.locator('#help.on').waitFor();
    for (let i = 0; i < 5; i++) {
      const fits = await page.evaluate(() => {
        const b = document.querySelector('#helpBox').getBoundingClientRect(),
          t = document.querySelector('#helpText');
        return b.left >= -1 && b.right <= innerWidth + 1 && b.bottom <= innerHeight + 1 && (innerHeight < 620 || t.scrollHeight <= t.clientHeight + 1);
      });
      assert.ok(fits, 'rules ' + [width, height, zoom, i]);
      if (i < 4) await page.click('#helpNext');
    }
    await page.keyboard.press('Escape');
  }
  await setSize(1366, 680, 1);

  // He throws the cochonnet, then his first boule.
  await page.click('#shoot');
  await ready();
  assert.match(await msg(), /^Votre cochonnet est à [0-9,]+ m\. Cliquez sur le terrain là où la boule doit s’arrêter, puis cliquez sur « Lancer la boule »\.$/);
  assert.equal((await saved()).actions.length, 1);
  // Every level may shoot, anywhere: with no boule of Marius yet, « Tirer » aims at the cochonnet, and a
  // click on the gravel moves where the tir strikes. Then back to pointing.
  assert.equal(await page.locator('#mode [data-mode="tirer"]').isEnabled(), true);
  await still();
  await page.click('#mode [data-mode="tirer"]');
  assert.match(await msg(), /^Tirer : la boule vole droit là où vous visez\./);
  assert.equal(await page.locator('#longer').isEnabled(), true);
  {
    const c0 = await page.evaluate(async () => {
      const E = await import('/petanque/engine.js');
      return E.situation(GG.load('petanque')).mene.cochonnet;
    });
    const q = await page.evaluate(([x, z]) => document.querySelector('canvas').view.client(x, z - 1), [c0.x, c0.z]);
    await page.mouse.click(q.x, q.y);
    assert.match(await msg(), /^Vous tirez [0-9,]+ c?m avant le cochonnet, puis cliquez sur « Lancer la boule »\.$/);
  }
  await page.click('#mode [data-mode="pointer"]');
  // While he aims, the camera holds still: a style, a key or a click on the terrain never moves it.
  await still();
  const view0 = await page.evaluate(() => JSON.stringify(document.querySelector('canvas').view.shot()));
  await page.click('#styles [data-style="plombee"]');
  assert.match(await msg(), /^Plombée : la boule monte haut et tombe près de sa cible, puis cliquez sur « Lancer la boule »\.$/);
  assert.equal(await page.getAttribute('#styles [data-style="plombee"]', 'aria-pressed'), 'true');
  await page.click('#shorter');
  assert.equal(await msg(), 'Votre boule ira 10 cm avant le cochonnet, puis cliquez sur « Lancer la boule ».');
  await page.click('#right');
  assert.equal(await msg(), 'Votre boule ira 10 cm avant le cochonnet, 5 cm à droite, puis cliquez sur « Lancer la boule ».');
  // A click on the gravel aims there; a click right by the cochonnet aims at it.
  const coch = await page.evaluate(async () => {
    const E = await import('/petanque/engine.js');
    return E.situation(GG.load('petanque')).mene.cochonnet;
  });
  p = await at(coch.x - 0.3, coch.z + 0.4);
  await page.mouse.click(p.x, p.y);
  assert.match(await msg(), /^Votre boule ira (3\d|4\d) cm après le cochonnet, (2\d|3\d) cm à gauche, puis cliquez sur « Lancer la boule »\.$/);
  p = await at(coch.x + 0.02, coch.z);
  await page.mouse.click(p.x, p.y);
  assert.equal(await msg(), 'Votre boule ira au cochonnet, puis cliquez sur « Lancer la boule ».');
  // Nothing moves the camera: once the page is still, the view is the one before the clicks.
  await still();
  assert.equal(await page.evaluate(() => JSON.stringify(document.querySelector('canvas').view.shot())), view0, 'the aim view moved while he aimed');
  await page.click('#shorter');
  await page.click('#right');
  await page.click('#shoot');
  await ready();
  const one = await saved();
  assert.ok(one.actions.length >= 2);
  assert.equal(one.actions[1].style, 'plombee');
  assert.equal(one.actions[1].who, 'you');
  // Every throw starts again from a demi-portée aimed at the cochonnet.
  if (await page.evaluate(() => document.querySelector('#shoot').textContent === 'Lancer la boule')) {
    assert.equal(await page.getAttribute('#styles [data-style="demi"]', 'aria-pressed'), 'true');
  }
  // The card says who has the point, and the nearest boules in order, none overlapping.
  assert.match(await page.textContent('#pointText'), /^(Vous avez le point|Marius a le point|Même distance : personne n’a le point)$/);
  const rows = await page.evaluate(() => [...document.querySelectorAll('#ranking li')].filter((li) => li.offsetParent).map((li) => { const r = li.getBoundingClientRect(); return [r.top, r.bottom, li.textContent]; }));
  assert.ok(rows.length >= 1);
  for (let i = 1; i < rows.length; i++) assert.ok(rows[i][0] >= rows[i - 1][1] - 0.5, 'rows overlap ' + JSON.stringify(rows));
  for (const r of rows) assert.match(r[2], /^\d(Vous|Marius)(\d+(,\d)? cm|\d+,\d m)$/);
  // Undo takes back his boule and Marius's answers; the same throw lands in the same place.
  const where = async () => (await page.evaluate(async () => {
    const E = await import('/petanque/engine.js');
    return E.situation(GG.load('petanque')).mene.boules.find((b) => b.id === 1);
  }));
  const first = await where();
  await page.click('#undoBtn');
  await page.waitForFunction(() => GG.load('petanque').actions.length === 1);
  assert.match(await msg(), /^Votre dernier lancer est annulé\./);
  await page.click('#styles [data-style="plombee"]');
  await page.click('#shorter');
  await page.click('#right');
  await page.click('#shoot');
  await ready();
  assert.deepEqual(await where(), first);
  // A reload keeps the game.
  const before = (await saved()).actions.length;
  await page.reload();
  await page.locator('#mene').waitFor();
  await ready();
  assert.ok((await saved()).actions.length >= before);

  // The hint sets a throw and ends with the button to press.
  await page.evaluate(async () => {
    const E = await import('/petanque/engine.js');
    const g = E.fresh('moyen', 3, 42);
    for (let guard = 0; guard < 40; guard++) {
      const t = E.turn(g);
      if (t.who === 'you' && t.kind === 'boule' && E.situation(g).mene.boules.filter((b) => b.owner === 'cpu').length >= 2) break;
      E.play(g, t.who === 'cpu' ? E.cpuChoice(g) : t.kind === 'cochonnet' ? { aim: { x: 0, z: 8 } } : { style: 'demi', aim: { x: 0.4, z: 9 } });
      g.ack = E.situation(g).menes.length;
    }
    await GG.save('petanque', g, { summary: '' });
  });
  await page.reload();
  await ready();
  await page.click('#hintBtn');
  assert.match(await msg(), /\. Cliquez sur « Lancer la boule »\.$/);
  assert.equal(await page.getAttribute('#hintBtn', 'data-auto'), null);
  // The tir: it starts on Marius's nearest boule, and every key moves where it strikes, freely.
  await page.click('#mode [data-mode="tirer"]');
  assert.match(await msg(), /^Tirer : la boule vise la boule de Marius la plus proche\./);
  assert.equal(await page.locator('#styles').isVisible(), false);
  for (const id of ['left', 'right', 'longer', 'shorter']) assert.equal(await page.locator('#' + id).isEnabled(), true, id);
  await still();
  for (let i = 0; i < 6; i++) await page.click('#left');
  assert.match(await msg(), /^Vous tirez .*gauche/);
  await page.click('#longer');
  assert.match(await msg(), /^Vous tirez /);
  const cpuBoule = await page.evaluate(async () => {
    const E = await import('/petanque/engine.js');
    const m = E.situation(GG.load('petanque')).mene;
    return m.boules.filter((b) => b.owner === 'cpu' && !b.dead).sort((a, b) => E.gap(b, m.cochonnet) - E.gap(a, m.cochonnet))[0];
  });
  await still();
  p = await page.evaluate(([x, z]) => document.querySelector('canvas').view.client(x, z, 0.0375), [cpuBoule.x, cpuBoule.z]);
  await page.mouse.click(p.x, p.y);
  assert.match(await msg(), /^Vous visez la boule de Marius à [0-9,]+ c?m du cochonnet, puis cliquez sur « Lancer la boule »\.$/);
  // Every screen fits: the longest message, the buttons, the panel.
  for (const [width, height, zoom] of sizes) {
    await setSize(width, height, zoom);
    await ready();
    for (const style of ['demi', 'tir']) {
      await page.click(style === 'tir' ? '#mode [data-mode="tirer"]' : '#mode [data-mode="pointer"]');
      await page.evaluate(() =>
        Kit.say('On mesure : votre boule est à 12 cm, celle de Marius à 15 cm. Marius a le point. Encore 2 boules : cliquez sur « Lancer la boule ».')
      );
      const problems = await page.evaluate(() => {
        const issue = [],
          r = (e) => e.getBoundingClientRect();
        const msg = document.querySelector('#msg');
        if (msg.scrollHeight > msg.clientHeight + 1 || msg.scrollWidth > msg.clientWidth + 1) issue.push(['#msg', 'cut']);
        const table = r(document.getElementById('table')),
          panel = r(document.getElementById('console'));
        for (const e of document.querySelectorAll('#bar button,#card,.player,#pointBox,#stage,#console,#console button')) {
          const b = r(e);
          if (!b.width) continue;
          if (b.x < -1 || b.right > innerWidth + 1 || b.bottom > innerHeight + 1) issue.push([e.id || e.textContent.trim(), 'bounds']);
          if (e.closest('#console') && e.tagName === 'BUTTON' && b.bottom > panel.bottom + 1) issue.push([e.id || e.textContent.trim(), 'hidden']);
          if (e.tagName === 'BUTTON' && b.height < 44 * Zoom.z() - 1) issue.push([e.id || e.textContent.trim(), 'height']);
          if (e.tagName === 'BUTTON' && e.scrollWidth > e.clientWidth + 1) issue.push([e.id || e.textContent.trim(), 'text cut']);
        }
        if (panel.bottom > table.bottom + 1) issue.push(['console', 'below the table']);
        for (const e of document.querySelectorAll('#card *, #console *'))
          if (!e.childElementCount && e.textContent.trim() && r(e).width && (e.scrollWidth > e.clientWidth + 1 || r(e).right > r(e.closest('#card,#console')).right + 1)) issue.push([e.textContent.trim(), 'cut']);
        const card = r(document.getElementById('card'));
        if (card.bottom > table.bottom + 1) issue.push(['card', 'below the table']);
        // Text is 20 px or more, 13 px or more on a phone.
        for (const e of document.querySelectorAll('#console *, #card *, #sheet *'))
          if (!e.childElementCount && e.textContent.trim() && r(e).width && parseFloat(getComputedStyle(e).fontSize) * Zoom.z() < (innerWidth < 700 ? 13 : 20) - 0.5)
            issue.push([e.textContent.trim(), 'small text']);
        const buttons = [...document.querySelectorAll('#console button')].filter((b) => r(b).width);
        for (const [i, a] of buttons.entries())
          for (const b of buttons.slice(i + 1)) {
            const A = r(a),
              B = r(b);
            if (Math.min(A.right, B.right) - Math.max(A.left, B.left) > 1 && Math.min(A.bottom, B.bottom) - Math.max(A.top, B.top) > 1)
              issue.push([a.textContent.trim(), b.textContent.trim(), 'overlap']);
          }
        if (r(document.getElementById('stage')).height < 180) issue.push('terrain too small');
        return issue;
      });
      assert.deepEqual(problems, [], 'screen ' + [width, height, zoom, style] + ' ' + JSON.stringify(problems));
      if (process.env.SHOTS && zoom === 1) await page.screenshot({ path: join(OUT, ['petanque', width, height, style].join('-') + '.png') });
    }
  }
  await setSize(1366, 680, 1);

  // The preview shows less at each level: the whole path and its stop at Facile, the flight and half the
  // roll at Moyen, and at Difficile only the first half of the way as a fading line, with no target.
  for (const [level, want] of [
    ['facile', { path: true, arc: true, roll: 1, stop: true, area: false, target: true, tir: false, start: 0 }],
    ['moyen', { path: true, arc: true, roll: 0.5, stop: false, area: false, target: true, tir: false, start: 0 }],
    ['fort', { path: true, arc: false, roll: 0, stop: false, area: false, target: false, tir: false, start: 0.5 }]
  ]) {
    await page.evaluate(async (level) => {
      const E = await import('/petanque/engine.js');
      const g = E.fresh(level, 0, 77);
      E.play(g, { aim: { x: 0, z: 8 } });
      await GG.save('petanque', g, { summary: '' });
    }, level);
    await page.reload();
    await ready();
    assert.deepEqual(await page.evaluate(() => document.querySelector('canvas').view.previewShown()), want, level);
    const slope = await page.evaluate(() => ({ hidden: document.getElementById('slopeLine').hidden, text: document.getElementById('slopeLine').textContent }));
    if (level === 'facile') assert.equal(slope.hidden, true, 'no slope badge in facile');
    else {
      assert.equal(slope.hidden, false, 'slope badge shown in ' + level);
      assert.match(slope.text, /Pente/, 'slope badge readable in ' + level);
    }
  }

  // A throw seen with motion: the camera keeps the boule on the screen through its flight and roll,
  // then comes down onto the jeu.
  {
    const live = await browser.newPage({ viewport: { width: 1366, height: 680 } });
    live.setDefaultTimeout(WAIT);
    live.on('pageerror', (err) => errors.push(err.message));
    await live.route('http://localhost/**', serve);
    await live.goto('http://localhost/petanque/');
    await live.waitForFunction(() => document.querySelector('canvas').view);
    await live.evaluate(async () => {
      const E = await import('/petanque/engine.js');
      const g = E.fresh('facile', 0, 77);
      E.play(g, { aim: { x: 0, z: 8 } });
      await GG.save('petanque', g, { summary: '' });
      await GG.flush();
    });
    await live.reload();
    await live.waitForFunction(() => !document.querySelector('#shoot').disabled, null, { timeout: WAIT });
    // The sounds of the throw: record what the scene asks for.
    await live.evaluate(() => {
      const s = document.querySelector('canvas').sounds,
        play = s.play;
      window.heard = [];
      s.play = (name, info = {}) => {
        window.heard.push([name, info.speed ?? 0]);
        play(name, info);
      };
    });
    // Every frame the page draws is sampled in the page itself, until the throw is over: however slow the
    // machine, the samples follow the frames, not a clock.
    await live.evaluate(() => {
      const c = document.querySelector('canvas');
      window.seen = [];
      window.thrown = false;
      const look = () => {
        const phase = c.dataset.phase;
        if (phase === 'fly') window.seen.push({ phase, at: c.view.bodyAt(1), w: c.clientWidth, h: c.clientHeight });
        if (phase === 'still' && window.seen.length) window.thrown = true;
        else requestAnimationFrame(look);
      };
      requestAnimationFrame(look);
    });
    await live.click('#shoot');
    await live.waitForFunction(() => window.thrown, null, { timeout: WAIT });
    const seen = await live.evaluate(() => window.seen);
    assert.ok(seen.length >= 3, 'samples of the flight and roll: ' + seen.length);
    // The camera stays where he aimed from, whose frame starts 1 m in front of the circle: the boule comes
    // up from under the foot of the frame as it leaves the hand, then never leaves the screen.
    const from = seen.findIndex((s) => s.at.y < s.h);
    assert.ok(from >= 0, 'the boule never shows');
    for (const s of seen.slice(from)) assert.ok(s.at.x > 0 && s.at.x < s.w && s.at.y > 0 && s.at.y < s.h, 'boule off the screen ' + JSON.stringify(s));
    // A landing, then a roll whose speed rises from the landing and comes back to silence at the stop.
    const heard = await live.evaluate(() => window.heard);
    const land = heard.findIndex(([n]) => n === 'land');
    const rolls = heard.filter(([n]) => n === 'roll').map(([, v]) => v);
    assert.ok(land >= 0, 'a landing sound');
    assert.ok(Math.max(...rolls) > 0.5, 'the roll is heard');
    assert.equal(rolls.at(-1), 0, 'the roll falls silent');
    const moving = rolls.filter((v) => v > 0);
    // The last frame before the stop is slower than the fastest roll, even with few frames a second.
    assert.ok(moving.at(-1) < Math.max(...moving) * 0.75, 'the roll slows down before it stops: ' + JSON.stringify(moving.slice(-5)) + ' of max ' + Math.max(...moving));
    await live.close();
  }
  // The end of a mène: the sheet on the terrain and « Mène suivante », also after a reload.
  await page.evaluate(async () => {
    const E = await import('/petanque/engine.js');
    const g = E.fresh('facile', 1, 9);
    while (!E.situation(g).menes.length) {
      const t = E.turn(g);
      E.play(g, t.who === 'cpu' ? E.cpuChoice(g) : t.kind === 'cochonnet' ? { aim: { x: 0, z: 7 } } : E.choiceFor(g, 'you', 'fort'));
    }
    await GG.save('petanque', g, { summary: '' });
  });
  await page.reload();
  await page.locator('#sheet:not([hidden])').waitFor();
  assert.equal(await page.textContent('#shoot'), 'Mène suivante');
  assert.match(await msg(), /^Fin de la mène : .*\. Cliquez sur « Mène suivante »\.$/);
  assert.equal(await page.getAttribute('#shoot', 'data-nudge'), '');
  assert.match(await page.textContent('#sheetText'), /^Vous \d+ · Marius \d+$/);
  // Only « Mène suivante » can be pressed: every key above it is grey, dashed, and says why.
  const keys = await page.evaluate(() =>
    [...document.querySelectorAll('#console button')].filter((b) => b.offsetParent).map((b) => [b.id || b.textContent.trim(), b.disabled, getComputedStyle(b).borderTopStyle, b.dataset.why ?? ''])
  );
  for (const [name, off, border, why] of keys) {
    if (name === 'shoot') assert.equal(off, false);
    else {
      assert.ok(off && border === 'dashed', 'grey ' + name);
      assert.equal(why, 'La mène est finie : cliquez sur « Mène suivante ».');
    }
  }
  for (const [width, height, zoom] of sizes) {
    await setSize(width, height, zoom);
    const fits = await page.evaluate(() => {
      const s = document.getElementById('sheet').getBoundingClientRect(),
        t = document.getElementById('stage').getBoundingClientRect();
      return s.left >= t.left - 1 && s.right <= t.right + 1 && s.bottom <= t.bottom + 1 && s.top >= t.top - 1;
    });
    assert.ok(fits, 'sheet ' + [width, height, zoom]);
  }
  await setSize(1366, 680, 1);
  await page.click('#shoot');
  await page.waitForFunction(() => document.getElementById('sheet').hidden);
  assert.equal((await saved()).ack, 1);
  assert.equal(await page.textContent('#mene'), 'Mène 2');

  // The last throw of a game that he wins: the result opens, and the win is counted once.
  await page.evaluate(async () => {
    const E = await import('/petanque/engine.js');
    for (let seed = 1; seed < 400; seed++) {
      const g = E.fresh('facile', 2, seed);
      for (let guard = 0; guard < 300 && E.turn(g); guard++) {
        const t = E.turn(g),
          s = E.situation(g),
          m = s.mene;
        if (t.who === 'you' && t.kind === 'boule' && m.left.you === 1 && !m.left.cpu) {
          const p = E.point(m);
          if (p.holder === 'you' && s.score.you + p.count >= 7) {
            g.ack = s.menes.length;
            await GG.save('petanque', g, { summary: '' });
            return seed;
          }
        }
        E.play(g, t.who === 'cpu' ? E.cpuChoice(g) : t.kind === 'cochonnet' ? { aim: { x: 0, z: 7 } } : E.choiceFor(g, 'you', 'fort'));
        g.ack = E.situation(g).menes.length;
      }
    }
    throw new Error('no game found');
  });
  await page.reload();
  await ready();
  // A roulette far to the side keeps his point.
  await page.click('#styles [data-style="roulette"]');
  for (let i = 0; i < 20; i++) await page.click('#left');
  for (let i = 0; i < 20; i++) await page.click('#shorter');
  await page.click('#shoot');
  await page.waitForSelector('#over.on');
  assert.match(await page.textContent('#overTitle'), /gagné/);
  assert.match(await page.textContent('#overText'), /Vous : \d+ points/);
  assert.equal((await saved()).wins, 3);
  for (const [width, height, zoom] of sizes) {
    await setSize(width, height, zoom);
    await page.waitForSelector('#over.on #overBtns .primary');
    assert.ok(
      await page.evaluate(() => {
        const box = document.querySelector('#box').getBoundingClientRect();
        return box.top >= 0 && box.bottom <= innerHeight + 1 && box.left >= 0 && box.right <= innerWidth + 1;
      }),
      'end sheet ' + [width, height, zoom]
    );
  }
  await setSize(1366, 680, 1);
  // Ctrl+Z after the result goes past the greyed « Annuler » key: the game stays won, the win counts once.
  const ended = (await saved()).actions.length;
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => !Kit.isOpen());
  await page.keyboard.press('Control+z');
  assert.match(await msg(), /La partie est terminée/);
  assert.equal((await saved()).actions.length, ended);
  assert.equal((await saved()).wins, 3);
  assert.equal(stats.filter((k) => k === 'won').length, 1);
  // A game that ends on Marius's last throw with his win still sends the win to the statistics, once.
  await page.evaluate(async () => {
    const E = await import('/petanque/engine.js');
    const g = E.fresh('facile', 0, 20);
    delete g.h;
    const play = () => {
      const t = E.turn(g);
      E.play(g, t.who === 'cpu' ? E.cpuChoice(g) : t.kind === 'cochonnet' ? { aim: { x: 0, z: 7.5 } } : { style: 'demi', aim: E.situation(g).mene.cochonnet });
      g.ack = E.situation(g).menes.length;
    };
    while (E.turn(g)) play();
    const all = g.actions.length;
    const h = E.fresh('facile', 0, 20);
    delete h.h;
    h.actions = g.actions.slice(0, all - 1);
    h.ack = E.situation(h).menes.length;
    await GG.save('petanque', h, { summary: '' });
  });
  await page.reload();
  await page.waitForSelector('#over.on', { timeout: WAIT });
  assert.match(await page.textContent('#overTitle'), /gagné/);
  assert.equal((await saved()).wins, 1);
  await page.waitForFunction(() => GG.load('petanque').reported === true);
  assert.equal(stats.filter((k) => k === 'won').length, 2);
  await page.reload();
  await page.waitForSelector('#over.on');
  assert.equal(stats.filter((k) => k === 'won').length, 2);
  // A broken save starts a new game and keeps the wins.
  await page.evaluate(async () => {
    await GG.save('petanque', { v: 1, level: 'fort', wins: 4, seed: 44, actions: [null] }, { summary: '' });
  });
  await page.reload();
  await page.waitForFunction(() => document.querySelector('#msg').textContent.includes('nouvelle partie'));
  assert.equal((await saved()).wins, 4);
  assert.equal((await saved()).actions.length, 0);
  // A newer save in another window blocks this window's start and its statistics.
  const starts = stats.filter((k) => k === 'start').length;
  await page.evaluate(() => {
    const record = JSON.parse(localStorage.getItem('gg:save:petanque'));
    record.updatedAt++;
    localStorage.setItem('gg:save:petanque', JSON.stringify(record));
  });
  await page.click('#newBtn');
  await page.getByRole('button', { name: 'Moyen', exact: true }).click();
  await page.getByRole('heading', { name: 'Le jeu a changé ailleurs' }).waitFor();
  assert.equal(stats.filter((k) => k === 'start').length, starts);
  assert.deepEqual(errors, []);
  assert.equal(stats.filter((k) => k === 'won').length, 2);
  console.log('PASS petanque');
} catch (e) {
  failed = true;
  console.error(e);
  // One line for the check that failed, with what it saw, on the same output as the verdict.
  console.log('FAIL check: ' + String(e?.message ?? e).split('\n')[0]);
  if (e && 'actual' in e) console.log('  saw ' + JSON.stringify(e.actual) + (e.expected !== undefined ? ', expected ' + JSON.stringify(e.expected) : ''));
  const at = String(e?.stack ?? '').split('\n').find((l) => l.includes('petanque.mjs'));
  if (at) console.log('  at ' + at.trim());
  console.log('FAIL petanque');
} finally {
  await browser.close();
  if (failed) process.exitCode = 1;
}
