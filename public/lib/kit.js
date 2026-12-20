// Shared behaviour of every game page. Link lib/kit.css, write the page like this, then load coach.js, guide.js and this file:
//
//   <div id="bar">
//     <div id="title">Solitaire</div>
//     <button id="undoBtn" data-icon="undo">Annuler le dernier coup</button>   icons: undo, bulb, help, close, hand
//     <span class="spacer"></span>
//     <button id="newBtn" class="game">Nouvelle partie</button>
//   </div>
//   <div id="say"><div id="msg" aria-live="polite"></div></div>
//   <div id="table"></div>
//   <footer id="rail"><div class="zoom"></div></footer>   the credit and the size keys only: never a count of the game
//   <div id="help" data-title="Comment jouer"><section class="page">…</section>…</div>
//
// This file adds the "Jeux" button that goes back to the library, the credit in the bottom bar, the button icons, the frame and
// the page buttons of the rules guide, and the dialog. The game then calls:
//
//   Kit.say(text)                           the message line; a \n starts a second line
//   Kit.showLevel(level), Kit.showWins(n)   the level line under the name: "Niveau facile · 3 victoires"
//   Kit.dialog(title, text, [[label, fn, primary]], soft)   text: a string or a node; soft: the win sheet, with a light backdrop
//   Kit.closeDialog(), Kit.openHelp(), Kit.closeHelp()
//   Kit.isOpen()                            true while the rules or a dialog are open
(() => {
  'use strict';
  const ICONS = {
    back: '<path d="M15 5l-7 7 7 7"/>',
    undo: '<path d="M9 14 4 9l5-5"/><path d="M4 9h10a6 6 0 0 1 0 12h-3"/>',
    bulb: '<path d="M9 18h6M10 21h4"/><path d="M12 3a6 6 0 0 0-3.5 10.9c.6.5 1 1.2 1 2.1h5c0-.9.4-1.6 1-2.1A6 6 0 0 0 12 3z"/>',
    help: '<circle cx="12" cy="12" r="9.5"/><path d="M9.3 9.2a2.8 2.8 0 0 1 5.4 1c0 2-2.7 2.4-2.7 4.3"/><path d="M12 17.6v.1"/>',
    close: '<path d="M6 6l12 12M18 6L6 18"/>',
  };
  // The pointing hand of the rules guide, drawn once in the page: Kit.icon('hand') shows it, and a picture in
  // SVG can show it with <use href="#kit-hand" width="40" height="48"/>.
  const HAND = '<path d="M15 27V7a4.5 4.5 0 0 1 9 0v12a4 4 0 0 1 7.5 1.6a4 4 0 0 1 7 2.4V33c0 8-5 13-12 13h-4c-5 0-8-2-11-6L4.5 32a4 4 0 0 1 6.3-4.6z" fill="#fff" stroke="#1B2422" stroke-width="2.6" stroke-linejoin="round"/>';
  const icon = name => name === 'hand' ? '<svg class="guide-hand" viewBox="0 0 40 48" aria-hidden="true"><use href="#kit-hand"/></svg>'
    : `<svg viewBox="0 0 24 24" aria-hidden="true">${ICONS[name]}</svg>`;
  const $ = id => document.getElementById(id);
  const libRoot = new URL('../', document.currentScript.src).href;

  // Top bar: the way back to the library first, then icons on the buttons that ask for one.
  const bar = $('bar');
  // For a screen reader: the bar, the name of the game as the heading of the page, the message line,
  // and the table as the main part.
  if (bar) bar.setAttribute('role', 'banner');
  if ($('title')) { $('title').setAttribute('role', 'heading'); $('title').setAttribute('aria-level', '1'); }
  if ($('table')) $('table').setAttribute('role', 'main');
  if (bar && !$('home')) {
    // Opened from a file, the folder alone would show a list of files: name the library page.
    const home = location.protocol === 'file:' ? libRoot + 'index.html' : libRoot;
    bar.insertAdjacentHTML('afterbegin', `<a id="home" href="${home}" aria-label="Retour aux jeux">${icon('back')}Jeux</a>`);
  }
  async function home() {
    await GG.flush();
    location.href = $('home').href;
  }
  $('home')?.addEventListener('click', event => {
    if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    home();
  });
  // A cross at the right end of the bar, where a window has its own: some players close the whole app
  // to leave a game. This one asks first, because a slip of the hand on it must not end a game by
  // surprise; staying is the yellow choice, and Escape stays too. A dialog the game opens meanwhile,
  // such as its result, waits behind the question and shows if he stays.
  if (bar && !$('quit')) {
    bar.insertAdjacentHTML('beforeend', '<button id="quit" data-icon="close" aria-label="Fermer le jeu" title="Fermer le jeu et revenir à la liste des jeux"></button>');
    $('quit').addEventListener('click', () => {
      if (isOpen()) return;
      quitting = true;
      show('Fermer le jeu ?', 'Vous revenez à la liste des jeux.', [
        ['Continuer la partie', null, true],
        ['Retour aux jeux', () => { held = null; staleHeld = false; home(); }]
      ]);
    });
  }
  if ($('rail') && !$('rail').querySelector('.credit'))
    $('rail').insertAdjacentHTML('afterbegin', `<a class="credit" href="https://x.com/JulienCoulaud" target="_blank" rel="noopener"><img src="${libRoot}icons/julien.webp" width="34" height="34" alt=""><span>Par <b>Julien Coulaud</b></span></a>`);
  // The icons of the buttons, and of the copies of buttons in the rules guide: a copy to click (.here) also gets the hand.
  document.querySelectorAll('button[data-icon], #help [data-icon]').forEach(b => b.insertAdjacentHTML('afterbegin', icon(b.dataset.icon)));
  document.querySelectorAll('#help .guide-btn.here').forEach(b => b.insertAdjacentHTML('beforeend', icon('hand')));
  document.body.insertAdjacentHTML('beforeend', `<svg width="0" height="0" style="position:absolute" aria-hidden="true"><symbol id="kit-hand" viewBox="0 0 40 48">${HAND}</symbol></svg>`);

  // Each label stays on one line: the bar takes the long labels if they fit, else the short ones, else one
  // word each, and last, without the name of the game (its felt still tells it). At each step the win count
  // on the level line goes first, so it never makes a label shorter. A phone puts its buttons on two rows
  // instead (kit.css).
  const FITS = [[], ['fit-short'], ['fit-tiny'], ['fit-tiny', 'fit-bare']];
  const phone = () => document.documentElement.classList.contains('phone-ui');
  function fitBar() {
    if (!bar) return;
    if (phone()) {
      bar.classList.remove('fit-nowins', 'fit-short', 'fit-tiny', 'fit-bare');
      return;
    }
    const over = () => bar.scrollWidth > bar.clientWidth;
    for (const fit of FITS) for (const nowins of [false, true]) {
      bar.classList.remove('fit-nowins', 'fit-short', 'fit-tiny', 'fit-bare');
      bar.classList.add(...fit);
      if (nowins) bar.classList.add('fit-nowins');
      if (!over()) return;
    }
  }
  fitBar();
  addEventListener('resize', fitBar);
  // A game may change a label later, such as the hint during the bids: the bar fits itself again.
  if (bar) new MutationObserver(fitBar).observe(bar, { childList: true, characterData: true, subtree: true });
  if (document.fonts) document.fonts.ready.then(fitBar);

  // Message line
  // One line in the usual size. A text too long for the window takes two lines, a little smaller, in the
  // same height, so the board never moves. Only a very narrow window (a phone) lets the line grow.
  const msg = $('msg');
  // Use the same names in instructions and examples as on the small buttons.
  const shortLabels = [...bar.querySelectorAll('button .long')].map(label =>
    [label.textContent, label.parentElement.querySelector('.tiny')?.textContent]).filter(([a,b]) => a && b && a !== b);
  function shortText(text) {
    let line = String(text);
    for (const [long, tiny] of shortLabels) {
      line = line.replaceAll(long, tiny).replaceAll(long.replace(' ?', '\u00a0?'), tiny);
    }
    return line.replaceAll('« ', '«\u00a0').replaceAll(' »', '\u00a0»');
  }
  let message = msg?.textContent;
  const fit = () => {
    if (!msg) return;
    const text = phone() ? shortText(message) : message;
    if (msg.textContent !== text) msg.textContent = text;
    msg.style.removeProperty('font-size');
    msg.classList.remove('long');
    if (phone()) {
      // Let exceptional messages grow rather than cutting off the next action.
      const height = parseFloat(getComputedStyle(msg).minHeight);
      for (let size = 15; size >= 13 && msg.offsetHeight > height + 1; size--) msg.style.fontSize = size + 'px';
      return;
    }
    // A text with a line break shows on two lines.
    if (msg.textContent.includes('\n') || msg.scrollWidth > msg.clientWidth + 1) msg.classList.add('long');
  };
  // A new text flashes once, so his eye goes to the line when it changes.
  const say = text => {
    stir();
    told = null;
    if (!msg) return;
    const changed = message !== text;
    message = text; fit();
    if (changed) { msg.classList.remove('flash'); void msg.offsetWidth; msg.classList.add('flash'); }
  };
  addEventListener('resize', fit);
  document.fonts?.ready.then(fit);
  // A short answer to a click, such as why a button is grey. The game's own line comes back after 4 s,
  // unless the game said something new meanwhile.
  let told = null;
  function tell(text) {
    if (!msg) return;
    const before = told ? told.before : message;
    say(text);
    const mine = told = { before, text };
    setTimeout(() => { if (told === mine && message === text) { say(before); } }, 4000);
  }
  const flashLine = () => { if (!msg) return; msg.classList.remove('flash'); void msg.offsetWidth; msg.classList.add('flash'); };

  // Dialog
  if (!$('over')) document.body.insertAdjacentHTML('beforeend',
    '<div id="over"><div id="box" role="dialog" aria-modal="true" aria-labelledby="overTitle"><h2 id="overTitle"></h2><p id="overText"></p><div id="overBtns"></div></div></div>');
  const over = $('over');
  // The control that had the focus before a dialog or the rules opened gets it back when they close.
  let opener = null;
  const remember = () => { if (!isOpen()) opener = document.activeElement; };
  const giveBack = () => { if (!isOpen() && opener && opener.isConnected) opener.focus({ preventScroll: true }); opener = null; };
  // While he answers the close cross, a dialog from the game is held, then shown if he stays.
  let quitting = false, held = null;
  const closeDialog = () => {
    over.classList.remove('on', 'soft');
    giveBack();
    if (!quitting) return;
    quitting = false;
    // After the click: a choice to leave drops the held dialog first.
    Promise.resolve().then(() => { const h = held; held = null; staleHeld = false; if (h) show(...h); });
  };
  // A held « Le jeu a changé ailleurs » keeps its place: a result that comes after it must not hide it.
  let staleHeld = false;
  const dialog = (...args) => {
    if (!quitting) show(...args);
    else if (!staleHeld) held = args;
  };
  function show(title, text, buttons, soft) {
    remember();
    $('overTitle').textContent = title;
    // The text is a string, or a page element such as the golf score card.
    if (typeof text === 'string') $('overText').textContent = text;
    else $('overText').replaceChildren(text);
    const b = $('overBtns'); b.innerHTML = '';
    let first = null;
    buttons.forEach(([label, fn, primary, note]) => {
      const e = document.createElement('button');
      e.textContent = label; if (primary) { e.className = 'primary'; first = first || e; }
      // A line under the label says what the choice means. It is drawn by the style sheet, so the
      // text of the button stays its label.
      // The label stays its name for a screen reader; the line is read as its description.
      // Leaving the game looks like the cross of the bar: dark, with the cross, and it says it closes the game.
      if (label === 'Retour aux jeux') { e.textContent = 'Fermer le jeu'; e.className = 'leave'; e.insertAdjacentHTML('afterbegin', icon('close')); }
      if (note) { e.classList.add('choice'); e.dataset.note = note; e.setAttribute('aria-label', label); e.setAttribute('aria-description', note); }
      e.onclick = () => { closeDialog(); if (fn) fn(); };
      b.appendChild(e);
    });
    $('box').classList.remove('levels'); $('overText').classList.remove('warn');
    over.classList.toggle('soft', !!soft);
    over.classList.add('on');
    (first || b.firstChild).focus();
  }

  // The key 'fort' shows as "Difficile". Keep the key: the saves on his PC hold it.
  const levelNames = { facile: 'Facile', moyen: 'Moyen', fort: 'Difficile' };
  const levelNotes = { facile: 'Pour commencer en douceur', moyen: 'Un peu plus de réflexion', fort: 'Pour les joueurs habitués' };
  // The level is said under the name of the game, on the left of the bar, with the count of wins after it:
  // "Niveau facile · 3 victoires". The "Nouvelle partie" button only says what it does.
  function levelLine() {
    if (!$('level')) {
      const title = $('title');
      const name = [...title.childNodes].filter(n => n.nodeType === 3 && n.textContent.trim());
      const box = document.createElement('span'); box.className = 'name';
      box.innerHTML = '<span></span><small id="level"><span id="levelName"></span><span id="wins"></span></small>';
      box.firstChild.textContent = name.map(n => n.textContent.trim()).join(' ');
      name.forEach(n => n.remove());
      title.appendChild(box);
    }
    return $('level');
  }
  function showLevel(level) {
    setLevel(level);
    PH.register({ level });
    levelLine();
    $('levelName').textContent = 'Niveau ' + levelNames[level].toLowerCase();
    fitBar();
  }
  // n: the games won at any level. Nothing shows for 0.
  function showWins(n) {
    levelLine();
    const text = n > 0 ? (n === 1 ? '1 victoire' : `${n} victoires`) : '';
    if ($('wins').textContent === text) return;
    $('wins').textContent = text;
    fitBar();
  }
  // The levels, one under the other: bars for how hard it is, the name, and a line that says what it means.
  // During a game the dialog asks a question, says plainly in a cream band that the game will be erased,
  // and the safe choice, the yellow "Continuer la partie", comes last under a line, with the focus.
  // Otherwise the last level played is yellow, or Facile the first time.
  const meter = n => '<svg class="lvl" viewBox="0 0 30 24" aria-hidden="true">'
    + [0, 1, 2].map(i => `<rect x="${i * 10 + 1}" y="${15 - i * 7}" width="8" height="${8 + i * 7}" rx="2"${i < n ? ' class="on"' : ''}/>`).join('') + '</svg>';
  function chooseLevel(level, playing, start, notes) {
    const keys = Object.keys(levelNames);
    const desc = notes ? { ...levelNotes, ...notes } : levelNotes;
    const levels = keys.map(key =>
      [levelNames[key], () => start(key), !playing && key === (level || 'facile'), desc[key]]);
    const buttons = playing ? [...levels, ['Continuer la partie', null, true]]
      : [...levels, level ? ['Continuer la partie', null] : ['Retour aux jeux', home]]; // shown as "Fermer le jeu"
    dialog(playing ? 'Commencer une nouvelle partie\u00a0?' : 'Nouvelle partie',
      playing ? 'La partie en cours sera effacée.' : 'Choisissez le niveau de difficulté.', buttons);
    $('box').classList.add('levels');
    $('overText').classList.toggle('warn', playing);
    [...$('overBtns').querySelectorAll('button.choice')].forEach((b, k) => {
      b.insertAdjacentHTML('afterbegin', meter(k + 1));
      if (playing && keys[k] === level) {
        b.classList.add('current');
        b.setAttribute('aria-description', b.dataset.note + '. Le niveau de la partie en cours.');
      }
    });
  }

  const { openHelp, closeHelp, helpOpen } =
    window.createGameGuide({ $, phone, icon, shortText, remember, giveBack });
  const isOpen = () => over.classList.contains('on') || helpOpen();
  function escape() {
    if (helpOpen()) { closeHelp(); return true; }
    if (over.classList.contains('on')) { closeDialog(); return true; }
    return false;
  }

  // Keep Tab inside the dialog. In a short window, include the scrollable rules.
  addEventListener('keydown', e => {
    if (e.key !== 'Tab' || !isOpen()) return;
    const box = over.classList.contains('on') ? $('box') : $('helpBox');
    const items = [...box.querySelectorAll('button, a[href], #helpText')].filter(e =>
      e.id === 'helpText' ? e.scrollHeight > e.clientHeight : !e.hidden && !e.disabled && e.offsetWidth);
    if (!items.length) return;
    e.preventDefault();
    const i = items.indexOf(document.activeElement);
    items[(i + (e.shiftKey ? -1 : 1) + items.length) % items.length].focus();
  }, true);

  const { firstVisit, point, coaching, gameOver, stir, setLevel } =
    window.createGameCoach({ $, phone, icon, isOpen, tell, flashLine });

  // A window that is behind (another window or the backup saved a newer game) cannot save:
  // it asks to reload, at each refused save, until it is reloaded.
  addEventListener('gg-stale', () => {
    if (quitting || !over.classList.contains('on')) dialog('Le jeu a changé ailleurs',
      'Ce jeu a été enregistré dans une autre fenêtre. Rechargez-le pour continuer la partie à jour.',
      [['Recharger le jeu', () => location.reload(), true]]);
    if (quitting) staleHeld = true;
  });

  window.Kit = { home, firstVisit, levelNames, showLevel, showWins, chooseLevel, say, tell, dialog, closeDialog, openHelp, closeHelp, isOpen, escape, icon,
    point, coaching, gameOver };
})();
