import * as E from './engine.js';
import { createScene } from './scene.js';
import { createSounds } from './sounds.js';
const $ = (id) => document.getElementById(id),
  canvas = document.querySelector('canvas');
const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const newSeed = () => crypto.getRandomValues(new Uint32Array(1))[0];
const NAME = E.NAME;
const THROW = 'cliquez sur « Lancer la boule ».',
  COCHONNET = 'cliquez sur « Lancer le cochonnet ».',
  NEXT = 'Cliquez sur « Mène suivante ».',
  OVER = 'La partie est terminée : cliquez sur « Nouvelle partie ».',
  WAIT = NAME + ' joue. Attendez la fin de son lancer.';
// Marius takes his time, so each throw can be followed and read. He thinks as he walks into the circle.
const PACE = { think: 300, read: 2200, mine: 1600 };
// The corrections: 10 cm longer or shorter, 5 cm to a side, for pointing and for a tir.
const STEP = { len: 0.1, side: 0.05 };
let game,
  view,
  busy = false,
  stale = false,
  shot,
  length = E.COCHONNET.start,
  side = 0;
addEventListener('gg-stale', () => {
  stale = true;
});
const sit = () => E.situation(game);
const mene = () => sit().mene;
const pending = () => sit().menes.length > (game.ack ?? 0) && !sit().over;
const turn = () => E.turn(game);
const myTurn = () => !!game && !pending() && turn()?.who === 'you';
const blocked = () => busy || stale || !game || Kit.isOpen() || !myTurn();
const ENDED = 'La mène est finie : cliquez sur « Mène suivante ».';
// Every throw starts as a demi-portée aimed at the cochonnet: one click on « Lancer la boule » always plays.
const fresh = () => ({ style: 'demi', aim: null, target: null, dx: 0 });

// ---------- Words ----------
const far = (d) => {
  const cm = Math.max(0, Math.round(d * 100));
  return cm < 100 ? cm + ' cm' : (Math.round(d * 100) / 100).toFixed(2).replace('.', ',') + ' m';
};
// Two distances that round to the same centimetre are told to the millimetre, so the words never
// contradict who has the point.
const fine = (d) => (Math.max(0, d) * 100).toFixed(1).replace('.', ',') + ' cm';
const metres = (z) => String(z).replace('.', ',') + ' m';
const plural = (n, word) => n + ' ' + word + (n > 1 ? 's' : '');
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
// A phone shows shorter lines, so the terrain keeps its room (lib/zoom.js sets the class).
const phone = () => document.documentElement.classList.contains('phone-ui');
// The line of his turn: what to do, then what to click.
function next() {
  const t = turn();
  if (!t) return OVER;
  if (pending()) return NEXT;
  if (t.who !== 'you') return NAME + ' joue.';
  if (t.kind === 'cochonnet') return phone() ? 'Visez le sol, puis ' + COCHONNET : 'À vous de lancer le cochonnet : cliquez sur le terrain pour sa longueur, puis ' + COCHONNET;
  const left = mene().left.you;
  return (left === 3 ? 'Cliquez sur le terrain là où la boule doit s’arrêter, puis ' : 'Encore ' + plural(left, 'boule') + ' : visez sur le terrain, puis ') + THROW;
}

// ---------- Saves ----------
async function save() {
  const s = sit(),
    summary = (s.over ? 'Partie terminée' : 'Partie en cours, ' + s.score.you + ' à ' + s.score.cpu) + ' · ' + plural(game.wins, 'victoire');
  const ok = await GG.save('petanque', game, { summary });
  if (!ok && !stale) Kit.say('La partie ne peut pas être enregistrée sur cet appareil.');
  return ok;
}
// Saves after a throw. A throw that ends the game with his win, his own or Marius's last one, counts the
// win in the statistics once.
function saveAndReport(res) {
  const won = res.after.over?.winner === 'you' && !game.reported;
  if (won) game.reported = true;
  return save().then((ok) => {
    if (ok && won && !stale) GG.track('petanque', 'won');
    return ok;
  });
}

// ---------- His aim ----------
const HAND = 0.3;
// Marius's boules he can shoot, nearest the cochonnet first.
function targets() {
  const m = mene();
  if (!m.cochonnet) return [];
  return m.boules.filter((b) => !b.dead && b.owner === 'cpu').sort((a, b) => E.gap(a, m.cochonnet) - E.gap(b, m.cochonnet));
}
// The line from his hand to a point, and the side to his right.
function lineTo(p) {
  const dz = p.z - HAND,
    d = Math.hypot(p.x, dz) || 1;
  return { u: { x: p.x / d, z: dz / d }, p: { x: dz / d, z: -p.x / d } };
}
const inside = (p) => ({ x: E.clamp(p.x, -E.HALF + 0.08, E.HALF - 0.08), z: E.clamp(p.z, 1, E.END - 0.08) });
// Where his boule should stop: his target, or the cochonnet.
const aimOf = () => shot.aim ?? { x: mene().cochonnet.x, z: mene().cochonnet.z };
function tirTarget() {
  const list = targets();
  return list.find((b) => b.id === shot.target) ?? list[0] ?? null;
}
// The choice he set, as the engine takes it.
function choice() {
  const t = turn();
  if (t.kind === 'cochonnet') return { aim: { x: side, z: length } };
  if (shot.style === 'tir') {
    // A tir aims at a boule of Marius he picked, or at any place on the gravel he clicked (the cochonnet
    // when he has picked nothing and Marius has no boule out).
    if (shot.target != null) {
      const b = tirTarget();
      if (b) {
        const { p } = lineTo(b);
        return { style: 'tir', aim: { x: b.x + p.x * shot.dx, z: b.z + p.z * shot.dx }, target: b.id };
      }
    }
    // A place within 15 cm of one of his boules still counts as a tir on that boule, for the words after.
    const a = aimOf(),
      near = targets().find((b) => Math.hypot(b.x - a.x, b.z - a.z) < 0.15);
    return { style: 'tir', aim: a, ...(near && { target: near.id }) };
  }
  return { style: shot.style, aim: aimOf() };
}
// The path and marks of the preview: Facile shows the whole path and where the boule stops, Moyen the
// flight and half the roll, Difficile only the zone where it lands. The tir shows its flight at Moyen and
// only the boule aimed at at Difficile.
function previewPath() {
  const t = turn();
  if (!t || t.who !== 'you' || pending() || busy) return view.clearPreview();
  const m = mene(),
    c = choice();
  const action = { ...c, who: 'you', kind: t.kind, id: t.kind === 'cochonnet' ? 0 : m.boules.length + 1 };
  const sim = E.simulate(t.kind === 'cochonnet' ? [] : E.onTerrain(m), E.launchOf(action, null, 1, E.physicsOf(game)), null, false, E.terrainOf(game));
  const path = sim.path,
    land = sim.events.find((e) => e.type === 'land' && e.id === action.id);
  const level = game.level;
  if (t.kind === 'cochonnet') return view.showPreview(path, { land, cut: 1, stop: true, aim: c.aim, cochonnet: true });
  // Difficile, pointing or shooting, shows only the first half of the way as a fading line on the gravel:
  // a hint of the direction, no target and no ring.
  if (level === 'fort') return view.showPreview(path, { start: 0.5 });
  // The tir's ring is where it strikes.
  if (c.style === 'tir') return view.showPreview(path, { land, cut: 0, stop: false, tir: c.aim });
  // The soft zone round his target: where his hand may send the boule, one and a half sigma.
  const spread = { ...E.spread(game, c), yaw: Math.atan2(c.aim.x, c.aim.z - HAND) };
  if (level === 'facile') view.showPreview(path, { land, cut: 1, stop: true, aim: c.aim, spread });
  else view.showPreview(path, { land, cut: 0.5, stop: false, aim: c.aim, spread });

}
// He set his throw himself, or took the hint's: « Lancer la boule » is the next thing to press. His own
// setting also stops the automatic hint of Facile, so it never replaces his throw.
function chosen(his) {
  $('shoot').dataset.nudge = '';
  if (his) $('hintBtn').dataset.auto = 'no';
  else delete $('hintBtn').dataset.auto;
  Kit.point($('shoot'));
}
// Where the boule goes, in words: « au cochonnet », « 30 cm avant le cochonnet, 10 cm à sa gauche ».
function aimWords() {
  const c = mene().cochonnet,
    a = aimOf();
  const { u, p } = lineTo(c);
  const along = Math.round(((a.x - c.x) * u.x + (a.z - c.z) * u.z) * 20) * 5,
    side = Math.round(((a.x - c.x) * p.x + (a.z - c.z) * p.z) * 20) * 5;
  if (!along && !side) return 'au cochonnet';
  const words = [];
  if (along) words.push(far(Math.abs(along) / 100) + (along < 0 ? ' avant le cochonnet' : ' après le cochonnet'));
  if (side) words.push(far(Math.abs(side) / 100) + (side < 0 ? ' à gauche' : ' à droite') + (along ? '' : ' du cochonnet'));
  return words.join(', ');
}

// ---------- The table ----------
function card() {
  const s = sit(),
    m = s.over || pending() ? s.menes.at(-1) : s.mene;
  $('mene').textContent = 'Mène ' + (m?.n ?? 1);
  $('goalLine').innerHTML = '<span class="wide">Partie </span>en ' + E.GOAL[game.level] + ' points';
  const { slope } = E.terrainOf(game);
  const sl = $('slopeLine');
  sl.hidden = !slope;
  $('card').classList.toggle('sloped', !!slope);
  if (slope) {
    const strong = Math.abs(slope) >= 1.5;
    sl.textContent = slope > 0
      ? (strong ? 'Pente à droite ↘' : 'Pente douce vers la droite')
      : (strong ? '↙ Pente à gauche' : 'Pente douce vers la gauche');
  }
  const live = pending() || s.over ? null : s.mene;
  const t = turn();
  for (const [who, id] of [
    ['you', 'pYou'],
    ['cpu', 'pCpu']
  ]) {
    const el = $(id);
    el.querySelector('.pts').textContent = s.score[who];
    const left = live ? live.left[who] : 0;
    el.querySelectorAll('.left i').forEach((i, k) => i.classList.toggle('used', k >= left));
    el.classList.toggle('turn', !!live && t?.who === who);
  }
  pointBox(m);
}
// Who has the point, in plain words, and the nearest boules in order: « 1 · Vous · 27 cm ».
function pointBox(m) {
  const box = $('pointBox');
  const c = m?.cochonnet;
  const list = c && !c.dead ? m.boules.filter((b) => !b.dead).map((b) => ({ ...b, d: E.gap(b, c) })) : [];
  box.hidden = !c;
  if (!c) return;
  list.sort((a, b) => a.d - b.d);
  const p = c.dead ? { holder: null } : E.point(m);
  box.className = p.holder ?? '';
  $('pointText').textContent = c.dead
    ? 'Le cochonnet est sorti'
    : !list.length
      ? 'Personne n’a encore joué'
      : p.tie
        ? 'Même distance : personne n’a le point'
        : p.holder === 'you'
          ? 'Vous avez le point'
          : NAME + ' a le point';
  const shown = list.slice(0, 3);
  const close = (i) => shown.some((b, k) => k !== i && Math.round(b.d * 100) === Math.round(shown[i].d * 100));
  $('ranking').replaceChildren(
    ...shown.map((b, i) => {
      const li = document.createElement('li');
      li.className = b.owner;
      li.innerHTML = `<span class="rk">${i + 1}</span><span class="who">${b.owner === 'you' ? 'Vous' : NAME}</span><span class="cm">${close(i) ? fine(b.d) : b.d < 1 ? far(b.d) : (Math.round(b.d * 10) / 10).toFixed(1).replace('.', ',') + ' m'}</span>`;
      return li;
    })
  );
}
// A small phone shows the three ways of throwing in the place of the arrows, until he picks one.
function showStyles(on) {
  $('console').classList.toggle('choosing', on);
  $('styleBtn').setAttribute('aria-expanded', String(on));
  $('styleBtn').textContent = on ? 'Voir les flèches' : E.STYLE_NAMES[shot.style] ?? '';
}
// The panel: the cochonnet's length, or the style and the corrections of a boule.
function panel() {
  const t = turn(),
    s = sit();
  const mine = myTurn(),
    kind = pending() ? 'next' : t?.kind ?? 'over';
  const coch = kind === 'cochonnet',
    tir = shot.style === 'tir';
  $('panelTitle').textContent = coch ? 'Le cochonnet' : 'Votre lancer';
  $('howTo').textContent = coch ? 'Cliquez sur le terrain là où il doit s’arrêter, de 6 à 10 m.' : tir ? 'Cliquez sur une boule de ' + NAME + ' ou sur le terrain, là où la boule doit frapper.' : 'Cliquez sur le terrain là où la boule doit s’arrêter.';
  $('mode').hidden = coch;
  $('styles').hidden = coch || tir;
  for (const b of $('mode').querySelectorAll('[data-mode]')) b.setAttribute('aria-pressed', String((b.dataset.mode === 'tirer') === tir));
  for (const b of $('styles').querySelectorAll('button')) b.setAttribute('aria-pressed', String(b.dataset.style === shot.style));
  showStyles(false);
  $('styleBtn').hidden = tir;
  $('shoot').textContent = { cochonnet: 'Lancer le cochonnet', boule: 'Lancer la boule', next: 'Mène suivante', over: 'Voir le résultat' }[kind];
  // Which keys can be pressed now, and why the others cannot.
  const why = s.over ? OVER : pending() ? ENDED : busy || !mine ? WAIT : '';
  for (const b of document.querySelectorAll('#console button')) {
    const free = b.id === 'shoot' ? !busy && (mine || pending() || !!s.over) : mine && !busy;
    b.disabled = !free;
    if (free) delete b.dataset.why;
    else b.dataset.why = why || WAIT;
  }
  const any = game.actions.some((a) => a.who === 'you');
  $('undoBtn').disabled = busy || !any || !!s.over;
  $('undoBtn').dataset.why = !any ? 'Il n’y a pas encore de coup à annuler.' : busy ? WAIT : OVER;
  $('hintBtn').disabled = !mine || busy;
  $('hintBtn').dataset.why = s.over ? OVER : pending() ? ENDED : WAIT;
  delete $('shoot').dataset.nudge;
  if (pending()) $('shoot').dataset.nudge = '';
  fit();
}
// The panel fits the table: measured in page pixels, so the size buttons count.
function fit() {
  const root = document.documentElement;
  root.classList.remove('tight', 'tighter', 'tightest');
  if (phone()) return;
  const over = () => {
    const table = $('table').getBoundingClientRect();
    return $('shoot').getBoundingClientRect().bottom > table.bottom + 1 || $('console').scrollHeight > $('console').clientHeight + 1 || $('card').scrollHeight > $('card').clientHeight + 1;
  };
  for (const step of ['tight', 'tighter', 'tightest']) if (over()) root.classList.add(step);
}
// The state on the terrain, the card, the panel and the message line.
function render(msg) {
  const s = sit();
  const m = pending() || s.over ? s.menes.at(-1) : s.mene;
  view.setState(m);
  rings(m);
  card();
  panel();
  Kit.showLevel(game.level);
  Kit.showWins(game.wins);
  Kit.gameOver(!!s.over);
  sheet();
  previewPath();
  if (msg !== undefined) Kit.say(msg);
  if (myTurn() && !busy) Kit.point($('shoot'));
}
// The rings on the terrain: the nearest boule of each player in his colour, the point holder's wider, and
// the tape from the cochonnet when the two are within 10 cm.
function rings(m) {
  const c = m?.cochonnet;
  if (!c || c.dead) return view.clearMeasure();
  const p = E.point(m);
  const list = ['you', 'cpu']
    .map((who) => m.boules.find((b) => b.id === p.near?.[who]))
    .filter(Boolean)
    .map((b) => ({ x: b.x, z: b.z, owner: b.owner, first: b.owner === p.holder }));
  view.measure(list, c, !!close(m));
}
// The paper sheet of a mène that is over, until « Mène suivante ».
function sheet() {
  const s = sit(),
    last = s.menes.at(-1),
    show = !!last && (pending() || !!s.over);
  $('sheet').hidden = !show;
  if (!show) return;
  $('sheetTitle').textContent = 'Mène ' + last.n + ' : ' + meneWords(last);
  $('sheetText').textContent = 'Vous ' + s.score.you + ' · ' + NAME + ' ' + s.score.cpu;
}
function meneWords(r) {
  if (!r.winner) return r.reason === 'out' ? 'le cochonnet est sorti, personne ne marque' : 'personne ne marque';
  return r.winner === 'you' ? 'vous marquez ' + plural(r.points, 'point') : NAME + ' marque ' + plural(r.points, 'point');
}
// The camera to the aim of whoever plays next, gently. It then holds still for the whole turn: the jeu,
// and the gravel before it where a demi-portée lands (at Difficile, where only the landing shows, also
// where a roulette lands).
function toAim() {
  const t = turn();
  if (!t || pending()) return Promise.resolve();
  const c = mene().cochonnet,
    extra = [];
  if (c && t.kind === 'boule') for (const k of game.level === 'fort' ? [0.55, 0.25] : [0.55]) extra.push({ x: c.x * k, z: HAND + (c.z - HAND) * k });
  return view.frame('aim', mene(), extra);
}

// ---------- A throw, his or Marius's ----------
// The sounds of the throw come from sounds.js: the gravel, the roll, the clac, the board, the square.
const sounds = createSounds();
const sound = (name, info) => sounds.play(name, info);
// What happened, in one or two sentences, from the point of view of the player who threw.
function describe(res) {
  const who = res.action.who,
    m = res.mene,
    c = m.cochonnet;
  if (res.action.kind === 'cochonnet') return (who === 'you' ? 'Votre cochonnet' : 'Le cochonnet de ' + NAME) + ' est à ' + metres(Math.round(c.z * 10) / 10) + '.';
  const b = m.boules.at(-1),
    name = who === 'you' ? 'Votre boule' : 'La boule de ' + NAME;
  let line;
  if (b.dead) line = name + ' a touché la planche : elle est morte.';
  else if (c.dead) line = name + ' a poussé le cochonnet hors du terrain.';
  else line = name + ' s’arrête à ' + far(E.gap(b, c)) + ' du cochonnet.';
  if (res.action.style === 'tir' && res.action.target != null) {
    const before = res.before.mene.boules.find((x) => x.id === res.action.target),
      after = m.boules.find((x) => x.id === res.action.target);
    if (before && (after.dead || Math.hypot(after.x - before.x, after.z - before.z) > 0.3))
      line = (who === 'you' ? 'Vous avez chassé la boule de ' + NAME : NAME + ' a chassé votre boule') + (carreau(res) ? ' : carreau !' : '.');
    else line = (who === 'you' ? 'Votre tir a manqué la boule de ' + NAME : 'Le tir de ' + NAME + ' a manqué votre boule') + '.';
  }
  return line;
}
// A carreau: the shooter's boule stays where the boule it hit was.
function carreau(res) {
  if (res.action.style !== 'tir') return false;
  const before = res.before.mene.boules.find((x) => x.id === res.action.target),
    after = res.mene.boules.find((x) => x.id === res.action.target),
    mine = res.mene.boules.at(-1);
  return !!before && !mine.dead && (after.dead || Math.hypot(after.x - before.x, after.z - before.z) > 0.5) && Math.hypot(mine.x - before.x, mine.z - before.z) < 0.15;
}
// Who has the point now.
function pointWords(m) {
  if (!m.cochonnet || m.cochonnet.dead) return '';
  const p = E.point(m);
  if (p.tie) return 'Les deux boules sont à la même distance.';
  if (!p.holder) return '';
  return p.holder === 'you' ? 'Vous avez le point.' : NAME + ' a le point.';
}
function close(m) {
  if (!m.cochonnet || m.cochonnet.dead) return null;
  const p = E.point(m);
  if (p.best.you === Infinity || p.best.cpu === Infinity || Math.abs(p.best.you - p.best.cpu) >= 0.1) return null;
  return p;
}
function celebrate(text, kind) {
  if (kind) sounds.celebrate(kind);
  if (reduced()) return;
  const ribbon = $('ribbon');
  ribbon.textContent = text;
  ribbon.classList.remove('on');
  void ribbon.offsetWidth;
  ribbon.classList.add('on');
  setTimeout(() => ribbon.classList.remove('on'), 1800);
}
function confetti() {
  if (reduced()) return;
  $('confetti').innerHTML = Array.from({ length: 40 }, (_, i) => `<i style="left:${(i * 37) % 100}%;animation-delay:${-(i % 9) * 0.05}s"></i>`).join('');
  setTimeout(() => $('confetti').replaceChildren(), 1900);
}
async function pause(ms) {
  await new Promise((r) => setTimeout(r, reduced() ? Math.min(ms, 400) : ms));
  while (Kit.isOpen() && !stale) await new Promise((r) => setTimeout(r, 300));
}
// The words after a throw: what it did, the measure when it is close, and who has the point.
function lineAfter(res) {
  const m = res.mene;
  let line = describe(res);
  if (res.action.kind !== 'boule') return line;
  const p = close(m);
  if (p) {
    const same = Math.round(p.best.you * 100) === Math.round(p.best.cpu * 100);
    const d = same ? fine : far;
    line = 'On mesure : votre boule est à ' + d(p.best.you) + ', celle de ' + NAME + ' à ' + d(p.best.cpu) + '.';
  }
  const words = pointWords(m);
  if (words && !res.ended) line += ' ' + words;
  return line;
}
// Plays a throw that the engine has decided, then tells what it did. Returns the line to show.
async function perform(res) {
  const before = res.before.mene;
  const ids = res.action.kind === 'cochonnet' ? [0] : [...E.onTerrain(before).map((b) => b.id), before.boules.length + 1];
  const owners = res.action.kind === 'cochonnet' ? [null] : [...E.onTerrain(before).map((b) => b.owner), res.action.who];
  view.clearMeasure();
  $('sheet').hidden = true;
  const line = lineAfter(res);
  // The words come as soon as everything has stopped, while the camera comes down onto the jeu.
  await view.animate(res.sim, ids, owners, res.mene, { sound, style: res.action.style, who: res.action.who, rest: () => !stale && Kit.say(line) });
  if (stale) return '';
  const m = res.mene;
  // A cochonnet thrown short or long is put back where it counts, as the umpire would.
  if (res.action.kind === 'cochonnet') {
    const end = res.sim.bodies[0];
    if (Math.hypot(end.x - m.cochonnet.x, end.z - m.cochonnet.z) > 0.005) await view.slide(0, m.cochonnet.x, m.cochonnet.z);
  }
  view.setState(m);
  const dead = m.boules.filter((b) => b.dead && !before.boules.find((x) => x.id === b.id)?.dead).map((b) => b.id);
  if (m.cochonnet?.dead) dead.push(0);
  if (dead.length) await view.fadeOut(dead);
  if (res.action.kind === 'boule') {
    const b = m.boules.at(-1);
    if (carreau(res)) celebrate('Carreau !', 'carreau');
    else if (!b.dead && m.cochonnet && !m.cochonnet.dead && E.gap(b, m.cochonnet) < 0.006) celebrate('Biberon !', 'biberon');
    rings(m);
    pointBox(m);
  }
  return line;
}
// The end of a mène: the sheet on the terrain and « Mène suivante ».
function meneOver(line) {
  const s = sit(),
    last = s.menes.at(-1);
  window.Sound?.play(last.winner === 'you' ? 'good' : last.winner ? 'bad' : 'tap');
  const words = 'Fin de la mène : ' + meneWords(last) + '.';
  if (s.over) {
    game.ack = s.menes.length;
    return end(line + ' ' + words);
  }
  render(line + ' ' + words + ' ' + NEXT);
}
async function shoot() {
  if (busy || stale || Kit.isOpen() || !game) return;
  const s = sit();
  if (s.over) return end();
  if (pending()) return nextMene();
  if (!myTurn()) return Kit.tell(WAIT);
  busy = true;
  const c = choice(),
    t = turn();
  const res = E.play(game, c, true);
  panel();
  view.clearPreview();
  Kit.say(t.kind === 'cochonnet' ? 'Le cochonnet part…' : c.style === 'tir' ? 'Votre boule part au tir…' : 'Votre boule part en ' + E.STYLE_NAMES[c.style].toLowerCase() + '…');
  if (res.after.over) game.ack = res.after.menes.length;
  const write = saveAndReport(res);
  const [, line] = await Promise.all([write, perform(res)]);
  busy = false;
  if (stale) return;
  if (res.ended) return meneOver(line);
  afterThrow(line);
}
// After a throw: his turn again, or Marius's.
async function afterThrow(line) {
  shot = fresh();
  if (turn()?.who === 'cpu') {
    render(line + ' ' + NAME + ' joue.');
    busy = true;
    panel();
    await pause(PACE.mine);
    busy = false;
    return opponent();
  }
  render(line);
  busy = true;
  panel();
  await pause(PACE.mine);
  await toAim();
  busy = false;
  render(line + ' ' + next());
}
async function nextMene() {
  if (busy || stale) return;
  game.ack = sit().menes.length;
  shot = fresh();
  view.clearMeasure();
  view.clearMarks();
  await save();
  window.Sound?.play('tap');
  if (turn()?.who === 'cpu') {
    render(NAME + ' lance le cochonnet.');
    return opponent();
  }
  busy = true;
  render(next());
  await toAim();
  busy = false;
  render(next());
}
// Marius plays by himself, one throw after the other, slowly enough to follow. While the rules or a
// dialog are open, he waits.
async function opponent() {
  if (busy || stale || !game) return;
  busy = true;
  panel();
  let line = '';
  while (!stale && turn()?.who === 'cpu' && !pending()) {
    const t = turn();
    Kit.say((line ? line + ' ' : '') + NAME + ' se prépare…');
    await toAim();
    await pause(PACE.think);
    if (stale) return;
    const c = E.cpuChoice(game);
    const res = E.play(game, c, true);
    if (res.after.over) game.ack = res.after.menes.length;
    Kit.say(t.kind === 'cochonnet' ? NAME + ' lance le cochonnet…' : c.style === 'tir' ? NAME + ' tire votre boule…' : NAME + ' pointe en ' + E.STYLE_NAMES[c.style].toLowerCase() + '…');
    const [, said] = await Promise.all([saveAndReport(res), perform(res)]);
    if (stale) return;
    line = said;
    card();
    if (res.ended) {
      busy = false;
      return meneOver(line);
    }
    Kit.say(line);
    await pause(PACE.read);
  }
  if (stale) return;
  shot = fresh();
  window.Sound?.play('turn');
  await toAim();
  busy = false;
  render(line + ' ' + next());
}

// ---------- The end of a game ----------
let endTimer = 0;
function end(line) {
  const s = sit(),
    won = s.over.winner === 'you';
  render((line ? line + ' ' : '') + (won ? 'Vous avez gagné la partie : bravo !' : NAME + ' a gagné la partie.') + ' Cliquez sur « Nouvelle partie » pour rejouer.');
  if (line) {
    window.Sound?.play(won ? 'win' : 'lose');
    if (won) {
      celebrate('Bravo !');
      confetti();
    }
  }
  clearTimeout(endTimer);
  const shown = game;
  const open = () => {
    if (shown !== game || stale) return;
    if (Kit.isOpen()) {
      endTimer = setTimeout(open, 300);
      return;
    }
    Kit.dialog(won ? 'Bravo, vous avez gagné !' : NAME + ' a gagné', 'Vous : ' + plural(s.score.you, 'point') + '\n' + NAME + ' : ' + plural(s.score.cpu, 'point'), [
      ['Nouvelle partie', choose, true],
      ['Retour aux jeux', Kit.home]
    ], won);
  };
  endTimer = setTimeout(open, line && won && !reduced() ? 1800 : 300);
}

// ---------- Games ----------
async function start(level) {
  if (busy || stale) return;
  clearTimeout(endTimer);
  game = E.fresh(level, game?.wins || 0, newSeed());
  shot = fresh();
  length = E.COCHONNET.start;
  side = 0;
  view.clearMeasure();
  view.clearMarks();
  render((phone() ? '' : 'Une nouvelle partie commence. ') + next());
  toAim();
  if (await save()) GG.track('petanque', 'start');
}
const LEVEL_NOTES = {
  facile: '7 points, terrain plat',
  moyen: '13 points, légère pente',
  fort: '13 points, pente et visée réduite'
};
function choose() {
  if (busy && game && !myTurn()) return Kit.tell(WAIT);
  if (!busy && !stale) Kit.chooseLevel(game?.level, !!game && !sit().over, start, LEVEL_NOTES);
}
async function back() {
  if (!game || busy || stale || Kit.isOpen()) return;
  // Ctrl+Z goes past the greyed « Annuler » key: a finished game cannot be taken back.
  if (sit().over) return Kit.tell(OVER);
  if (!E.undo(game)) return;
  clearTimeout(endTimer);
  busy = true;
  shot = fresh();
  view.clearMeasure();
  view.clearMarks();
  await save();
  busy = false;
  render('Votre dernier lancer est annulé. ' + next());
  toAim();
}
function hint() {
  if (blocked()) return;
  const h = E.hint(game);
  if (!h) return;
  if (turn().kind === 'cochonnet') {
    length = h.aim.z;
    side = h.aim.x ?? 0;
  }
  else if (h.style === 'tir') shot = { ...fresh(), style: 'tir', target: h.target };
  else shot = { ...fresh(), style: h.style, point: h.style, aim: inside(h.aim) };
  panel();
  previewPath();
  Kit.say(h.reason + ' Cliquez sur « ' + (turn().kind === 'cochonnet' ? 'Lancer le cochonnet' : 'Lancer la boule') + ' ».');
  chosen(false);
}
function refuse(text, then) {
  window.Sound?.play('bad');
  Kit.say(text + ' ' + cap(then));
  chosen(true);
}
// The aim is set: the preview, the words and « Lancer la boule ».
function aimed(words) {
  panel();
  previewPath();
  window.Sound?.play('tap');
  Kit.say(words);
  chosen(true);
}
function cochonnetTo(z, x = side) {
  const to = E.clamp(Math.round(z / E.COCHONNET.step) * E.COCHONNET.step, E.COCHONNET.min, E.COCHONNET.max);
  if (to === length && x === side) {
    if (z > E.COCHONNET.max) return refuse('Le cochonnet se lance à 10 m au plus.', COCHONNET);
    if (z < E.COCHONNET.min) return refuse('Le cochonnet se lance à 6 m au moins.', COCHONNET);
  }
  length = to;
  side = E.clamp(Math.round(x * 10) / 10, -E.COCHONNET_SIDE, E.COCHONNET_SIDE);
  const cm = Math.round(Math.abs(side) * 100);
  aimed('Le cochonnet ira à ' + metres(length) + (cm ? ', ' + far(cm / 100) + ' à ' + (side < 0 ? 'gauche' : 'droite') : '') + ', puis ' + COCHONNET);
}
// The keys of the panel: a little longer, shorter, to a side, or back to the cochonnet.
function step(key, by) {
  if (blocked()) return;
  const t = turn();
  if (t.kind === 'cochonnet') {
    if (key === 'side') {
      const to = E.clamp(Math.round((side + by * 0.1) * 10) / 10, -E.COCHONNET_SIDE, E.COCHONNET_SIDE);
      if (to === side) return refuse('Le cochonnet se lance à 1,2 m du milieu au plus.', COCHONNET);
      return cochonnetTo(length, to);
    }
    const to = E.clamp(length + by * E.COCHONNET.step, E.COCHONNET.min, E.COCHONNET.max);
    if (to === length) return refuse(by > 0 ? 'Le cochonnet se lance à 10 m au plus.' : 'Le cochonnet se lance à 6 m au moins.', COCHONNET);
    return cochonnetTo(to);
  }
  // At the tir, the keys move the place the boule strikes as freely as a pointing aim: a boule he picked
  // becomes a place on the gravel, which the keys then move.
  if (shot.style === 'tir' && shot.target != null) {
    const ch = choice();
    shot = { ...shot, target: null, dx: 0, aim: { x: ch.aim.x, z: ch.aim.z } };
  }
  const c = mene().cochonnet,
    a = aimOf();
  const { u, p } = lineTo(c);
  const d = key === 'len' ? STEP.len * by : STEP.side * by;
  const dir = key === 'len' ? u : p;
  const to = inside({ x: a.x + dir.x * d, z: a.z + dir.z * d });
  // The same bounds as a click: anywhere on the gravel, between the boards.
  if (Math.hypot(to.x - a.x, to.z - a.z) < 0.01) return refuse('C’est le plus loin que ce réglage peut aller.', THROW);
  shot.aim = to;
  aimed((shot.style === 'tir' ? 'Vous tirez ' : 'Votre boule ira ') + aimWords() + ', puis ' + THROW);
}
const STYLE_SAID = {
  roulette: 'Roulette : la boule roule presque tout le chemin',
  demi: 'Demi-portée : la boule vole la moitié du chemin, puis roule',
  plombee: 'Plombée : la boule monte haut et tombe près de sa cible'
};
// Pointing styles. The aim stays: he changes only how the boule gets there.
function setStyle(style) {
  if (blocked()) return;
  shot = { ...shot, style, point: style, dx: 0 };
  aimed(STYLE_SAID[style] + ', puis ' + THROW);
}
// Pointer or tirer.
function setMode(mode) {
  if (blocked()) return;
  if (mode === 'tirer') {
    const first = targets()[0];
    shot = { ...shot, style: 'tir', dx: 0, aim: null, target: first ? (shot.target ?? first.id) : null };
    return aimed(first ? 'Tirer : la boule vise la boule de ' + NAME + ' la plus proche. Cliquez sur une autre boule ou sur le terrain pour viser ailleurs, puis ' + THROW : 'Tirer : la boule vole droit là où vous visez. Cliquez sur le terrain pour choisir l’endroit, puis ' + THROW);
  }
  // Each way of throwing starts on the cochonnet: a place picked for a tir is not an aim for pointing.
  shot = { ...shot, style: shot.point ?? 'demi', dx: 0, aim: null, target: null };
  aimed('Pointer : la boule va là où vous visez, puis ' + THROW);
}
// A click on the terrain: the length of the cochonnet, where the boule should stop, or the boule to shoot.
function click(e) {
  if (!game || stale || Kit.isOpen()) return;
  if (sit().over) return Kit.tell(OVER);
  if (pending()) return Kit.tell(NEXT);
  if (busy || !myTurn()) return Kit.tell(WAIT);
  const at = view.pick(e.clientX, e.clientY);
  const onGravel = at && Math.abs(at.x) < E.HALF && at.z > E.BACK && at.z < E.END;
  const t = turn();
  if (t.kind === 'cochonnet') {
    if (!onGravel) return refuse('Cliquez sur le gravier, entre les planches.', COCHONNET);
    return cochonnetTo(at.z, at.x);
  }
  if (shot.style === 'tir') {
    // One of Marius's boules is picked only when the click is on it: within 10 cm of it on the gravel, or
    // 14 px of it on the screen (22 px for a finger) for a boule far away. A click on the gravel beside it aims at the gravel.
    let best = null;
    for (const b of targets()) {
      const p = view.client(b.x, b.z, E.R),
        d = Math.hypot(p.x - e.clientX, p.y - e.clientY),
        near = at && Math.hypot(at.x - b.x, at.z - b.z) < 0.1;
      if ((near || d < (phone() ? 22 : 14) * (window.Zoom ? Zoom.z() : 1)) && (!best || d < best.d)) best = { b, d };
    }
    if (!best) {
      if (!onGravel) return refuse('Cliquez sur le gravier, entre les planches.', THROW);
      shot.target = null;
      shot.dx = 0;
      shot.aim = inside(at);
      return aimed('Vous tirez ' + aimWords() + ', puis ' + THROW);
    }
    shot.target = best.b.id;
    shot.dx = 0;
    return aimed('Vous visez la boule de ' + NAME + ' à ' + far(E.gap(best.b, mene().cochonnet)) + ' du cochonnet, puis ' + THROW);
  }
  if (!onGravel) return refuse('Cliquez sur le gravier, entre les planches.', THROW);
  // A click within 12 cm of the cochonnet, or 10 px of it on the screen, aims right at it. The view from
  // behind the circle is wide, so a radius on the screen alone would swallow half a metre of gravel.
  const c = mene().cochonnet,
    cp = view.client(c.x, c.z);
  if (Math.hypot(at.x - c.x, at.z - c.z) < 0.12 || Math.hypot(cp.x - e.clientX, cp.y - e.clientY) < 10 * (window.Zoom ? Zoom.z() : 1)) shot.aim = null;
  else shot.aim = inside(at);
  aimed('Votre boule ira ' + aimWords() + ', puis ' + THROW);
}

function init() {
  try {
    view = createScene(canvas);
  } catch {
    Kit.dialog('Le terrain ne peut pas s’afficher', 'Pour jouer, activez l’accélération graphique dans Edge, puis rechargez la page.', [['Retour aux jeux', Kit.home, true]]);
    return;
  }
  canvas.view = view;
  canvas.sounds = sounds;
  new ResizeObserver(() => game && fit()).observe($('table'));
  for (const b of $('styles').querySelectorAll('button')) b.onclick = () => setStyle(b.dataset.style);
  for (const b of $('mode').querySelectorAll('[data-mode]')) b.onclick = () => setMode(b.dataset.mode);
  $('styleBtn').onclick = () => showStyles(!$('console').classList.contains('choosing'));
  $('left').onclick = () => step('side', -1);
  $('right').onclick = () => step('side', 1);
  $('shorter').onclick = () => step('len', -1);
  $('longer').onclick = () => step('len', 1);
  $('shoot').onclick = shoot;
  $('hintBtn').onclick = hint;
  $('undoBtn').onclick = back;
  $('newBtn').onclick = choose;
  $('helpBtn').onclick = () => Kit.openHelp();
  canvas.addEventListener('click', click);
  addEventListener('keydown', (e) => {
    if (e.key === 'Escape') Kit.escape();
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      back();
    }
  });
  const raw = GG.load('petanque');
  if (!raw) {
    Kit.firstVisit(start);
    return;
  }
  game = E.restore(raw, newSeed());
  shot = fresh();
  const reset = game.seed !== raw.seed || game.actions.length !== raw.actions?.length;
  if (reset) {
    render('Voici une nouvelle partie de pétanque. ' + next());
    view.frame('aim', mene());
    save();
    return;
  }
  const s = sit();
  if (s.over) {
    render(OVER);
    view.frame('jeu', s.menes.at(-1));
    end();
  } else if (pending()) {
    const last = s.menes.at(-1);
    render('Fin de la mène : ' + meneWords(last) + '. ' + NEXT);
    view.frame('jeu', last);
  } else if (turn().who === 'cpu') {
    render(NAME + ' joue.');
    view.frame('aim', mene());
    opponent();
  } else {
    render(next());
    view.frame('aim', mene());
  }
}
init();
