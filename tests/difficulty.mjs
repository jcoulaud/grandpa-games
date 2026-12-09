// Exercise the same controls in each game, including resuming an existing game.
import assert from 'node:assert/strict';
import { gameUrl, launch } from './harness.mjs';

const browser = await launch();
try {
  for (const game of ['solitaire', 'freecell', 'dames', 'dame-de-pique', 'demineur', 'yams', 'bataille-navale', 'paires', 'huit-americain', 'rami', 'belote', 'morpion', 'petits-chevaux', 'mots-meles', 'sudoku', 'dominos', 'loto', 'pendu', 'code-secret', 'mots-fleches']) {
    const page = await browser.newPage({ reducedMotion: 'reduce' });
    await page.goto(gameUrl(game));
    // The first visit starts a game at Facile at once, with no guide and no dialog.
    if (game === 'sudoku') await page.waitForFunction(() => G && !making);
    assert.equal(await page.evaluate(() => Kit.isOpen()), false, game + ' opens on the table');
    assert.equal(await page.locator('#level').innerText(), 'Niveau facile');
    const choices = page.locator('#overBtns button');
    for (const label of ['Facile', 'Moyen', 'Difficile']) {
      await page.click('#newBtn');
      // During a game "Continuer la partie" comes after the levels, and it is the yellow one.
      const texts = await choices.allTextContents();
      const back = 'Continuer la partie';
      assert.ok([['Facile', 'Moyen', 'Difficile', back], [back, 'Facile', 'Moyen', 'Difficile']].some(o => o.join() === texts.join()), texts.join());
      if (await page.locator('#overText.warn').count()) assert.equal(await page.locator('#overBtns button.primary').textContent(), back);
      const choice = choices.getByText(label, { exact: true });
      if (game !== 'solitaire' && game !== 'freecell') {
        await choice.click();
        // The sudoku makes its grid in a worker: the save comes after it.
        if (game === 'sudoku') await page.waitForFunction(() => G && !making);
      } else {
        // Inspect the chosen deal in the click handler's turn, before automatic moves.
        const valid = await choice.evaluate(button => {
          button.click();
          const draw = typeof drawCount === 'function' ? drawCount() : 1;
          const budget = level === 'fort' ? (draw === 3 ? 12000 : 40000) : 2500;
          const result = solve(toSolver(), budget);
          return result.win && (typeof drawCount === 'function' ? dealLevel(result.nodes, draw) : dealLevel(result.nodes)) === level;
        });
        assert.ok(valid, game + ' ' + label);
      }
      if (game === 'belote') {
        const seats = await page.evaluate(() => [levelOf(1), levelOf(2), levelOf(3)]);
        const opponent = { Facile: 'facile', Moyen: 'moyen', Difficile: 'fort' }[label];
        assert.deepEqual(seats, [opponent, 'fort', opponent]);
      }
      const levelText = 'Niveau ' + label.toLowerCase();
      assert.equal(await page.locator('#level').innerText(), levelText);
      await page.evaluate(() => GG.flush());
      await page.reload();
      assert.equal(await page.locator('#level').innerText(), levelText);
      await page.click('#newBtn');
      await choices.getByText('Continuer la partie').click();
      assert.equal(await page.locator('#level').innerText(), levelText);
      assert.equal(await page.locator('#over').isVisible(), false);
    }
    if (game === 'solitaire' || game === 'freecell') {
      assert.ok(await page.evaluate(() => Object.entries(fallbackSeeds).every(([key, seeds]) => {
        const step = Math.max(1, Math.floor(seeds.length / 16));
        const sample = seeds.filter((_, i) => i % step === 0).slice(0, 16);
        const isSolitaire = typeof drawCount === 'function';
        const draw = isSolitaire && key === 'fort' ? 3 : 1;
        const budget = key === 'fort' ? (isSolitaire ? 12000 : 40000) : 2500;
        return sample.every(seed => {
          S = isSolitaire ? freshDeal(Cards.seededRandom(seed), draw) : freshDeal(Cards.seededRandom(seed));
          const result = solve(toSolver(), budget);
          return result.win && (isSolitaire ? dealLevel(result.nodes, draw) : dealLevel(result.nodes)) === key;
        });
      })));
    }
    await page.close();
    console.log('PASS difficulty selection and reload in ' + game);
  }
} finally {
  await browser.close();
}
