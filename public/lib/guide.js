// Page controls, phone illustrations and navigation for the in-game rules.
window.createGameGuide = function (kit) {
  'use strict';
  const { $, phone, icon, shortText, remember, giveBack } = kit;
  // Rules guide: short pages, so they never need scrolling. "Fermer" works from every page.
  const help = $('help');
  let pages = [], at = 0;
  if (help) {
    const sections = help.innerHTML;
    help.innerHTML = `<div id="helpBox" role="dialog" aria-modal="true" aria-labelledby="helpTitle">
      <div class="head"><h2 id="helpTitle"></h2><span id="guideSound"></span><button id="helpClose">${icon('close')}Fermer</button></div>
      <div id="helpText" tabindex="-1" role="region" aria-labelledby="helpTopic">${sections}</div>
      <div class="end"><button id="helpPrev">Précédent</button><span id="helpPage" aria-hidden="true"></span><button id="helpNext" class="primary">Suivant</button></div>
      <span id="helpStatus" class="sr" role="status"></span>
    </div>`;
    $('helpTitle').textContent = help.dataset.title || 'Comment jouer';
    pages = [...help.querySelectorAll('#helpText .page')];
    const examples = [];
    const walker = document.createTreeWalker($('helpText'), NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const node = walker.currentNode;
      if (node.parentElement.closest('svg, #help .long, #help .short, #help .tiny')) continue;
      const short = shortText(node.data);
      if (short !== node.data) examples.push({ node, long: node.data, short });
    }
    const nameButtons = () => {
      for (const { node, long, short } of examples) node.data = phone() ? short : long;
    };
    nameButtons();
    addEventListener('resize', () => { nameButtons(); if (helpOpen()) fitPicture(); });
    document.fonts?.ready.then(() => { if (helpOpen()) fitPicture(); });
    $('helpClose').onclick = () => closeHelp();
    $('helpPrev').onclick = () => showPage(Math.max(0, at - 1));
    $('helpNext').onclick = () => at < pages.length - 1 ? showPage(at + 1) : closeHelp();
    help.addEventListener('click', e => { if (e.target === help) closeHelp(); });
  }
  // Some diagrams have fixed-size children centred in a flexible panel. Measure both
  // edges since the scroll width alone misses overflow to the left.
  function fitPicture() {
    const page = pages[at], box = $('helpText');
    const pic = page.querySelector(':scope > [aria-hidden="true"]');
    if (!pic) return;
    pic.style.zoom = '';
    if (!phone()) return;
    const available = page.clientWidth;
    const excess = Math.max(0, box.scrollWidth - box.clientWidth, pic.scrollWidth - pic.clientWidth);
    const tall = innerHeight >= 560 ? Math.max(0, box.scrollHeight - box.clientHeight) : 0;
    const scale = Math.min(available / (available + 2 * excess), 1 - tall / Math.max(1, pic.offsetHeight));
    if (scale < 1) pic.style.zoom = Math.max(.52, scale - .02);
  }
  function showPage(n) {
    at = n;
    pages.forEach((page, k) => {
      const active = k === n;
      page.classList.toggle('on', active);
      page.querySelector('h3').id = active ? 'helpTopic' : '';
    });
    const count = `Page ${n + 1} sur ${pages.length}`;
    $('helpPage').textContent = count;
    $('helpStatus').textContent = `${count}. ${$('helpTopic').textContent}`;
    $('helpPrev').hidden = n === 0;
    const next = $('helpNext');
    next.textContent = n === pages.length - 1 ? "J'ai compris" : 'Suivant';
    fitPicture();
    next.focus();
    $('helpText').scrollTop = 0;
  }
  function openHelp() {
    if (!help) return;
    remember(); help.classList.add('on'); showPage(0);
    PH.capture('rules guide opened', { first_visit: false });
  }
  function closeHelp() {
    if (!helpOpen()) return;
    PH.capture('rules guide closed', { page: at + 1, pages: pages.length, read_all: at === pages.length - 1 });
    help.classList.remove('on');
    giveBack();
  }
  const helpOpen = () => !!help && help.classList.contains('on');

  return { openHelp, closeHelp, helpOpen };
};
