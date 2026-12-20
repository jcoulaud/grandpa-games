// First game, idle hints and feedback for taps that don't change the board.
window.createGameCoach = function (kit) {
  'use strict';
  const { $, phone, icon, isOpen, tell, flashLine } = kit;
  // The first visit starts a game at Facile at once: he learns on the real table, with the coach. The rules
  // guide stays one click away, on "Règles".
  function firstVisit(start) {
    coaching = true; coachStarts = 0; coachSteps = 0;
    PH.capture('first visit', { coach: true });
    const size = () => { const t = $('table'); return t ? t.clientWidth + 'x' + t.clientHeight : ''; };
    start('facile');
    const before = size();
    // The level line appears under the name and the bar may change height after the start, without a resize:
    // a game that lays out from the size of its table measures again, only when the table did change size.
    let seen = before;
    const check = () => { const now = size(); if (now !== seen) { seen = now; dispatchEvent(new Event('resize')); } };
    requestAnimationFrame(check);
    setTimeout(check, 400);
  }
  // The nudge. When he has done nothing for a while on his turn, the next thing to press breathes with a
  // gold ring: a button the game marks with data-nudge (such as "Manche suivante"), else the hint button.
  // The wait depends on the level. At Facile, the hint then shows by itself, once, unless the hint button
  // has data-auto="no" because its hint plays the move for him (the sudoku fills a cell).
  // During the coach of his first game, the nudge comes after 4 s and the hint after 10 s.
  const NUDGE = { facile: [15, 40], moyen: [30, 0], fort: [60, 0] }, COACH = [4, 10];
  let shownLevel = null, idle = 0, nudged = null, autoDone = false;
  function stir() {
    idle = 0;
    if (nudged) { nudged.classList.remove('nudge'); if (pointed === nudged) unpoint(); nudged = null; }
  }

  // The coach of the first game. Kit.point(el) rings the real thing to click and points the white hand of the
  // rules guide at it, until his next click. The kit also points the hand at the nudged button. The coach ends
  // after his first 8 actions, a new game or a win.
  const COACH_STEPS = 8;
  let coaching = false, coachStarts = 0, coachSteps = 0, pointed = null, pointAt = .62, hand = null;
  function point(el, at) {
    unpoint();
    if (!coaching || !el || !el.isConnected) return;
    if (at === undefined) {
      const r = el.getBoundingClientRect(), top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height * .62);
      at = !top || el.contains(top) ? .62 : Math.min(.12, 22 / Math.max(r.height, 1));
    }
    pointed = el; pointAt = at;
    el.classList.add('coach');
    if (phone() && el.closest('#table')) {
      const r = el.getBoundingClientRect(), box = $('table').getBoundingClientRect();
      if (r.bottom < box.top || r.top > box.bottom) el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
    if (!hand) {
      document.body.insertAdjacentHTML('beforeend', `<div id="coachHand" aria-hidden="true">${icon('hand')}</div>`);
      hand = $('coachHand');
    }
    hand.hidden = false;
    if (!placing) place();
  }
  function unpoint() {
    if (pointed) pointed.classList.remove('coach');
    pointed = null;
    if (hand) hand.hidden = true;
  }
  // The hand follows the element, under it, its finger on the lower half. The page may be zoomed (lib/zoom.js).
  // One loop of frames at a time, however often the game points.
  let placing = false;
  function place() {
    placing = false;
    if (!pointed || !hand || hand.hidden) return;
    if (!pointed.isConnected || pointed.offsetParent === null) { unpoint(); return; }
    // A game that draws again may reset the classes of the element: the ring comes back.
    if (!pointed.classList.contains('coach')) pointed.classList.add('coach');
    const z = window.Zoom ? Zoom.z() : 1, r = pointed.getBoundingClientRect();
    const x = (r.left + r.width / 2) / z, y = (r.top + Math.min(r.height * pointAt, r.height - 6)) / z;
    if (phone()) {
      // The finger touches the edge of a labelled key. Flip it above a low
      // target instead of clamping it over the label or an unrelated control.
      const above = r.bottom + 34 > innerHeight || pointed.closest('#bar, #caller');
      const key = pointed.matches('button') && r.width >= 60;
      const tip = key ? (above ? r.top + 4 : r.bottom - 4) : y;
      const bounds = pointed.closest('#table')?.getBoundingClientRect();
      hand.style.visibility = bounds && (tip < Math.max(0, bounds.top) || tip > Math.min(innerHeight, bounds.bottom) || x < 0 || x > innerWidth) ? 'hidden' : '';
      hand.style.transform = above ? 'scaleY(-1)' : '';
      hand.style.left = Math.max(0, Math.min(innerWidth - 29, x - 14)) + 'px';
      hand.style.top = (above ? tip - 34 : tip) + 'px';
    } else {
      hand.style.visibility = hand.style.transform = '';
      hand.style.left = (x - 22) + 'px';
      hand.style.top = Math.min(y, innerHeight / z - 70) + 'px';
    }
    placing = true;
    requestAnimationFrame(place);
  }
  function endCoach() { coaching = false; unpoint(); }
  addEventListener('gg-track', e => {
    if (e.detail.kind === 'start') { gameOver(false); if (coaching && ++coachStarts > 1) endCoach(); }
    else endCoach();
  });
  addEventListener('pointerdown', e => {
    if (!e.isTrusted || !coaching) return;
    unpoint();
    if (e.target.closest && e.target.closest('#table, #bar button, #over button') && ++coachSteps >= COACH_STEPS) endCoach();
  }, true);

  // An undo, from the bar or from a result dialog, takes the game back into play: the end-of-game mark goes.
  addEventListener('click', e => {
    const b = e.target.closest && e.target.closest('#undoBtn, #overBtns button');
    if (b && (b.id === 'undoBtn' || /^Annuler/.test(b.textContent.trim()))) gameOver(false);
  }, true);
  // The game is over: "Nouvelle partie" becomes the next thing to press.
  function gameOver(on) {
    const b = $('newBtn');
    if (!b) return;
    if (on) b.dataset.nudge = ''; else delete b.dataset.nudge;
  }
  const visible = e => e && !e.disabled && !e.hidden && e.offsetParent !== null;
  function nudgeTarget() {
    // A button of the game, such as "Partie suivante", comes before "Nouvelle partie" of Kit.gameOver.
    const marked = [...document.querySelectorAll('[data-nudge]')].filter(visible);
    const hint = $('hintBtn');
    // "Nouvelle partie" of Kit.gameOver waits while the hint can still help: after an undo, the game goes on.
    const game = marked.find(e => e.id !== 'newBtn');
    if (game) return game;
    if (visible(hint)) return hint;
    return marked[0] || null;
  }
  function tick() {
    if (document.hidden || isOpen() || document.activeElement?.matches('input, textarea') || ($('table') && $('table').hidden)) { stir(); return; }
    idle++;
    const [pulse, auto] = coaching ? COACH : NUDGE[shownLevel] || NUDGE.moyen;
    const target = nudgeTarget();
    if (!target) { stir(); return; }
    if (idle >= pulse && target !== nudged) nudge(target);
    if (coaching && nudged && !pointed) point(nudged);
    if (auto && idle >= auto && !autoDone && target.id === 'hintBtn' && target.dataset.auto !== 'no' && !target.disabled) {
      autoDone = true;
      target.click();
    }
  }
  function nudge(target) {
    if (nudged) nudged.classList.remove('nudge');
    target.classList.add('nudge');
    nudged = target;
    PH.capture('nudge shown', { button: target.id || target.textContent.trim().slice(0, 40) });
  }
  setInterval(tick, 1000);

  // No silent click. A click on a greyed button says why (its data-why), else the message line flashes and the
  // next button pulses at once. A click on the table that changes nothing on the page within 0.45 s gets the
  // same answer. The canvas of the skill games draws without changing the page, so the games answer those
  // clicks themselves. Each silent click is counted, so the admin can see where he gets lost.
  const label = e => (e.id || e.getAttribute('aria-label') || e.textContent.trim()).slice(0, 40);
  function answer(why) {
    if (why) tell(why); else flashLine();
    const target = nudgeTarget();
    if (target) { idle = 0; nudge(target); }
  }
  // The second click of a double-click is not a silent click: the games ignore it on purpose.
  let watch = null, lastDown = { t: 0, x: 0, y: 0 };
  addEventListener('pointerdown', e => {
    if (!e.isTrusted || e.button !== 0 || isOpen()) return;
    const table = $('table');
    if (!table || !table.contains(e.target) || e.target.closest('canvas')) return;
    const again = e.timeStamp - lastDown.t < 500 && Math.hypot(e.clientX - lastDown.x, e.clientY - lastDown.y) < 24;
    lastDown = { t: e.timeStamp, x: e.clientX, y: e.clientY };
    if (watch) watch.obs.disconnect();
    if (again) { watch = null; return; }
    // The kit's own marks (the nudge, the coach ring and hand, the flash of the line) are not an answer of the game.
    const KIT = new Set(['nudge', 'coach', 'flash', 'long']);
    const rest = v => (v || '').split(/\s+/).filter(c => c && !KIT.has(c)).sort().join(' ');
    const own = r => r.type === 'attributes' && (r.target.id === 'coachHand' ||
      r.attributeName === 'class' && rest(r.oldValue) === rest(r.target.getAttribute('class')));
    const w = watch = { changed: false, obs: new MutationObserver(list => { if (list.some(r => !own(r))) w.changed = true; }) };
    w.obs.observe(document.body, { subtree: true, childList: true, attributes: true, attributeOldValue: true, characterData: true });
  }, true);
  addEventListener('pointerup', e => {
    if (!e.isTrusted || e.button !== 0 || isOpen()) return;
    const btn = e.target.closest && e.target.closest('button');
    if (btn && btn.disabled) {
      PH.capture('dead click', { target: 'grey ' + label(btn) });
      answer(btn.dataset.why);
      return;
    }
    const w = watch;
    if (!w) return;
    setTimeout(() => {
      w.obs.disconnect();
      if (watch === w) watch = null;
      if (w.changed || isOpen()) return;
      PH.capture('dead click', { target: label(e.target.closest('[id], [class]') || e.target) });
      answer();
    }, 450);
  }, true);

  // The time from the start of a game to his first action on it, to see where he does not know what to do.
  let startedAt = 0;
  addEventListener('gg-track', e => { if (e.detail.kind === 'start') startedAt = Date.now(); });
  addEventListener('pointerdown', e => {
    if (!e.isTrusted || !startedAt || !e.target.closest || !e.target.closest('#table, #bar button:not(#quit)')) return;
    PH.capture('first action', { seconds: Math.round((Date.now() - startedAt) / 1000), coach: coaching });
    startedAt = 0;
  }, true);
  // A hint asked by his hand, or shown by itself at Facile.
  addEventListener('click', e => {
    if (e.target.closest && e.target.closest('#hintBtn')) PH.capture('hint used', { automatic: !e.isTrusted });
  }, true);
  // A soft click on the keys of the bar, the dialogs and the rules, so he hears that his click was taken.
  // The game plays its own sounds for the moves on the table (lib/sound.js).
  addEventListener('click', e => {
    if (e.isTrusted && e.target.closest && e.target.closest('#bar button, #bar a, #over button, #helpBox button')) window.Sound?.play('tap');
  }, true);
  // Only his own hand or keys allow a new automatic hint.
  for (const type of ['pointerdown', 'keydown', 'wheel'])
    addEventListener(type, e => { stir(); if (e.isTrusted) autoDone = false; }, { capture: true, passive: true });

  return { firstVisit, point, coaching: () => coaching, gameOver, stir, setLevel(level) { shownLevel = level; } };
};
