import test from 'node:test';
import assert from 'node:assert/strict';
import * as E from '../public/petanque/engine.js';
import * as D from '../public/petanque/director.js';

const launch = (style, z, x = 0, id = 1) => E.launchOf({ kind: style === 'cochonnet' ? 'cochonnet' : 'boule', style, aim: { x, z }, id, who: 'you' });
const mene = (boules, cochonnet = { x: 0, z: 8 }, left = { you: 0, cpu: 0 }, last = 'cpu') => ({
  n: 1, starter: 'you', cochonnet, boules: boules.map((b, i) => ({ id: i + 1, dead: false, ...b })), left, last
});
// A whole game, each side playing as the level given.
function playGame(level, youLevel, seed) {
  const g = E.fresh(level, 0, seed);
  if (youLevel) g.you = youLevel;
  for (let guard = 0; E.turn(g) && guard < 500; guard++) {
    const t = E.turn(g);
    E.play(g, t.who === 'cpu' ? E.cpuChoice(g) : youLevel ? E.choiceFor(g, 'you', youLevel) : t.kind === 'cochonnet' ? { aim: { x: 0, z: 7.5 } } : E.choiceFor(g, 'you', 'facile'));
  }
  return g;
}

test('each way of pointing stops on its aim on empty gravel, and lands where its style says', () => {
  for (const d of [6, 8, 10]) {
    const lands = {};
    for (const style of ['roulette', 'demi', 'plombee']) {
      const sim = E.simulate([], launch(style, d));
      const end = sim.bodies[0];
      assert.ok(Math.abs(end.z - d) < 0.03 && Math.abs(end.x) < 1e-9, style + ' ' + d + ' ' + end.z);
      lands[style] = sim.events.find((e) => e.type === 'land').z / d;
      const apex = Math.max(...sim.path.map((p) => p.y));
      if (style === 'roulette') assert.ok(apex < 0.7);
      if (style === 'plombee') assert.ok(apex > 2.8 && d - sim.events.at(-1).z < 1.1);
    }
    assert.ok(lands.roulette < 0.3 && lands.demi > 0.4 && lands.demi < 0.65 && lands.plombee > 0.85, JSON.stringify(lands));
  }
  const c = E.simulate([], launch('cochonnet', 8)).bodies[0];
  assert.ok(Math.abs(c.z - 8) < 0.03);
});

test('a rolling boule sends the light cochonnet about 58 cm, and a tir au fer leaves a carreau', () => {
  // Astra's regression case: a boule rolling at 1 m/s square into the cochonnet sends it 0.58 m.
  const at = 0.3 + E.R + E.RC + 0.0005;
  const s = E.simulate([{ id: 0, x: 0, z: at }], { id: 1, owner: 'you', style: 'roulette', u: 1, up: 0, yaw: 0, release: E.R });
  const moved = s.bodies.find((b) => b.id === 0).z - at;
  assert.ok(moved > 0.5 && moved < 0.66, 'moved ' + moved);
  // A tir that lands square on a boule sends it far away and stops on its spot.
  const head = E.simulate([{ id: 1, owner: 'cpu', x: 0, z: 8 }], launch('tir', 8, 0, 2));
  const target = head.bodies.find((b) => b.id === 1),
    shooter = head.bodies.find((b) => b.id === 2);
  assert.ok(target.dead || target.z > 10, 'the hit boule flies far');
  assert.ok(Math.hypot(shooter.x, shooter.z - 8) < 0.1, 'carreau ' + shooter.z);
});

test('the same seed gives the same throw, and the pebbles spread the boules', () => {
  const bodies = [{ id: 0, x: 0.1, z: 8 }, { id: 1, owner: 'cpu', x: -0.2, z: 7.6 }];
  const a = E.random(99),
    b = E.random(99);
  const one = E.simulate(bodies, E.launchOf({ kind: 'boule', style: 'demi', aim: { x: 0.1, z: 8 }, id: 2, who: 'you' }, a, 1.3), a);
  const two = E.simulate(bodies, E.launchOf({ kind: 'boule', style: 'demi', aim: { x: 0.1, z: 8 }, id: 2, who: 'you' }, b, 1.3), b);
  assert.deepEqual(one.bodies, two.bodies);
  const ends = new Set();
  for (let k = 0; k < 20; k++) {
    const r = E.random(k + 1);
    ends.add(E.simulate([], E.launchOf({ kind: 'boule', style: 'roulette', aim: { x: 0, z: 8 }, id: 1 }, r), r).bodies[0].z.toFixed(3));
  }
  assert.ok(ends.size > 15);
});

test('the point, the turn and the score of a mène follow the rules', () => {
  // Two of his boules nearer than Marius's best: he holds the point with 2.
  const m = mene([
    { owner: 'you', x: 0.1, z: 8 },
    { owner: 'you', x: -0.15, z: 8 },
    { owner: 'cpu', x: 0.3, z: 8 },
    { owner: 'you', x: 0, z: 9 }
  ]);
  const p = E.point(m);
  assert.equal(p.holder, 'you');
  assert.equal(p.count, 2);
  assert.deepEqual(E.meneResult(m), { winner: 'you', points: 2, reason: 'point' });
  // The player who does not hold the point plays; one with no boule left gives the turn to the other.
  assert.equal(E.nextPlayer({ ...m, left: { you: 1, cpu: 2 } }), 'cpu');
  assert.equal(E.nextPlayer({ ...m, left: { you: 1, cpu: 0 } }), 'you');
  assert.equal(E.nextPlayer({ ...m, left: { you: 0, cpu: 0 } }), null);
  // The first boule of a mène belongs to the player who threw the cochonnet.
  assert.equal(E.nextPlayer(mene([], { x: 0, z: 8 }, { you: 3, cpu: 3 })), 'you');
  // A dead boule does not count; with no boule in play, the other player plays.
  const dead = mene([{ owner: 'you', x: 2, z: 8, dead: true }], { x: 0, z: 8 }, { you: 2, cpu: 3 }, 'you');
  assert.equal(E.point(dead).holder, null);
  assert.equal(E.nextPlayer(dead), 'cpu');
  // A tie: the last player plays again.
  const tie = mene([{ owner: 'you', x: 0.2, z: 8 }, { owner: 'cpu', x: -0.2, z: 8 }], { x: 0, z: 8 }, { you: 2, cpu: 2 }, 'cpu');
  assert.ok(E.point(tie).tie);
  assert.equal(E.nextPlayer(tie), 'cpu');
  assert.deepEqual(E.meneResult({ ...tie, left: { you: 0, cpu: 0 } }), { winner: null, points: 0, reason: 'tie' });
  // The cochonnet out: the player who still has boules scores them, else nobody.
  const out = (left) => E.meneResult(mene([{ owner: 'you', x: 0, z: 8 }], { x: 2, z: 8, dead: true }, left));
  assert.deepEqual(out({ you: 0, cpu: 2 }), { winner: 'cpu', points: 2, reason: 'out' });
  assert.deepEqual(out({ you: 1, cpu: 1 }), { winner: null, points: 0, reason: 'out' });
  // The measure runs from edge to edge, as a tape does.
  assert.ok(Math.abs(E.gap({ x: 0, z: 8.1 }, { x: 0, z: 8 }) - (0.1 - E.R - E.RC)) < 1e-12);
});

test('a game is played mène after mène until a player reaches the goal', () => {
  for (const [level, goal] of [['facile', 7], ['moyen', 13]]) {
    const g = playGame(level, null, 11);
    const s = E.situation(g);
    assert.ok(s.over);
    assert.equal(Math.max(s.score.you, s.score.cpu) >= goal, true);
    assert.equal(Math.min(s.score.you, s.score.cpu) < goal, true);
    assert.equal(s.over.winner, s.score.you >= goal ? 'you' : 'cpu');
    // The score is the sum of the mènes, each worth 0 to 3 points, and the winner of a mène throws the next cochonnet.
    const sum = { you: 0, cpu: 0 };
    for (const [i, m] of s.menes.entries()) {
      assert.ok(m.points >= 0 && m.points <= 3);
      if (m.winner) sum[m.winner] += m.points;
      const next = g.actions.find((a, k) => a.kind === 'cochonnet' && g.actions.slice(0, k).filter((b) => b.kind === 'cochonnet').length === i + 1);
      if (next && m.winner) assert.equal(next.who, m.winner);
    }
    assert.deepEqual(sum, s.score);
    assert.equal(E.GOAL[level], goal);
  }
});

test('undo takes back his throw and Marius’s answers, and the same throw replays the same way', () => {
  const g = E.fresh('moyen', 2, 1234);
  E.play(g, { aim: { x: 0, z: 8 } });
  const first = E.play(g, { style: 'demi', aim: { x: 0.2, z: 8.3 } });
  while (E.turn(g).who === 'cpu') E.play(g, E.cpuChoice(g));
  const after = JSON.stringify(E.situation(g).mene);
  assert.ok(g.actions.length > 2);
  assert.ok(E.undo(g));
  assert.equal(g.actions.length, 1);
  const again = E.play(g, { style: 'demi', aim: { x: 0.2, z: 8.3 } });
  assert.deepEqual(again.mene.boules, first.mene.boules);
  while (E.turn(g).who === 'cpu') E.play(g, E.cpuChoice(g));
  assert.equal(JSON.stringify(E.situation(g).mene), after);
  // A save read back replays to the same state; a broken one starts again with the wins kept.
  const back = E.restore(JSON.parse(JSON.stringify(g)), 5);
  assert.equal(JSON.stringify(E.situation(back)), JSON.stringify(E.situation(g)));
  const broken = E.restore({ ...JSON.parse(JSON.stringify(g)), actions: [{ who: 'cpu', kind: 'boule' }] }, 5);
  assert.equal(broken.actions.length, 0);
  assert.equal(broken.wins, 2);
  assert.equal(broken.level, 'moyen');
  assert.equal(E.restore({ v: 1, level: 'bizarre', seed: 3, actions: [] }, 5).level, 'facile');
  // Nothing to undo before his first throw.
  assert.equal(E.undo(E.fresh('facile', 0, 1)), false);
});

test('the hint and Marius only choose legal throws, and the hint never shoots at Facile', () => {
  for (const [level, seeds] of [['fort', [77]], ['facile', [77, 20, 31, 45, 58]]]) {
    let targets = 0;
    for (const seed of seeds) {
      const g = E.fresh(level, 0, seed);
      for (let guard = 0; E.turn(g) && guard < 60; guard++) {
        const t = E.turn(g);
        const c = t.who === 'you' ? E.hint(g) : E.cpuChoice(g);
        if (t.who === 'you') assert.match(c.reason, /\.$/);
        if (t.kind === 'boule') assert.ok(E.STYLES.includes(c.style));
        if (c.style === 'tir') assert.ok(E.situation(g).mene.boules.some((b) => b.id === c.target && !b.dead && b.owner !== t.who));
        // Facile has no « Tir » key, so its hint only points.
        if (level === 'facile' && t.who === 'you' && t.kind === 'boule') {
          assert.notEqual(c.style, 'tir', 'facile hint ' + seed);
          if (E.situation(g).mene.boules.some((b) => !b.dead && b.owner === 'cpu')) targets++;
        }
        E.play(g, c);
      }
    }
    if (level === 'facile') assert.ok(targets > 10, 'the hint met boules of Marius it could have shot');
  }
});

test('a finished game cannot be taken back, so its win counts once, also when Marius throws last', () => {
  // Facile, seed 20, the default throw each time, with the hand of a save from before 2026-11-28: he wins
  // 7 to 1 on Marius's last throw.
  const g = E.fresh('facile', 0, 20);
  delete g.h;
  delete g.p;
  let last;
  while (E.turn(g)) {
    const t = E.turn(g);
    last = t.who;
    E.play(g, t.who === 'cpu' ? E.cpuChoice(g) : t.kind === 'cochonnet' ? { aim: { x: 0, z: 7.5 } } : { style: 'demi', aim: E.situation(g).mene.cochonnet });
  }
  assert.deepEqual(E.situation(g).score, { you: 7, cpu: 1 });
  assert.equal(last, 'cpu');
  assert.equal(g.wins, 1);
  const n = g.actions.length;
  assert.equal(E.undo(g), false);
  assert.equal(g.actions.length, n);
  assert.equal(g.wins, 1);
});

test('each level of Marius beats the level below, and a steady player wins less often at each level', () => {
  let moyen = 0,
    fort = 0;
  for (let i = 0; i < 12; i++) if (E.situation(playGame('moyen', 'facile', 300 + i)).over.winner === 'cpu') moyen++;
  for (let i = 0; i < 12; i++) if (E.situation(playGame('fort', 'moyen', 1000 + i)).over.winner === 'cpu') fort++;
  console.log('Moyen beat Facile', moyen, 'of 12; Difficile beat Moyen', fort, 'of 12');
  assert.ok(moyen >= 10, 'moyen ' + moyen);
  assert.ok(fort >= 8, 'fort ' + fort);
  // His hand, always the throw the panel starts with: a demi-portée at the cochonnet.
  const wins = {};
  for (const [level, n] of [['facile', 12], ['moyen', 12], ['fort', 8]]) {
    wins[level] = 0;
    for (let i = 0; i < n; i++) if (E.situation(playGame(level, null, 500 + i)).over.winner === 'you') wins[level]++;
    wins[level] /= n;
  }
  console.log('A steady player wins', JSON.stringify(wins));
  assert.ok(wins.facile > wins.moyen && wins.moyen > wins.fort, JSON.stringify(wins));
});

test('the camera stays where he aimed from, keeps the thrown boule in view, and only tilts', () => {
  // Every throw of whole games at three levels, at the shapes of his laptop, the monitor and a phone.
  let throws = 0,
    worst = 0,
    turnMax = 0,
    speedMax = 0;
  for (const aspect of [1.55, 2.1, 1.1]) {
    for (const [level, seed] of [['facile', 3], ['moyen', 8], ['fort', 13]]) {
      const g = E.fresh(level, 0, seed);
      for (let guard = 0; E.turn(g) && guard < 26; guard++) {
        const t = E.turn(g);
        const before = E.situation(g).mene;
        const c = t.who === 'cpu' ? E.cpuChoice(g) : t.kind === 'cochonnet' ? { aim: { x: 0, z: 6 + (guard % 9) * 0.5 } } : E.choiceFor(g, 'you', 'moyen');
        const res = E.play(g, c, true);
        g.ack = E.situation(g).menes.length;
        const ids = t.kind === 'cochonnet' ? [0] : [...E.onTerrain(before).map((b) => b.id), before.boules.length + 1];
        const plan = D.throwPlan(res.sim, ids.length - 1, ids.map(D.radiusOf), D.aimShot(before, aspect), res.mene, aspect);
        const k = ids.length - 1,
          dead = res.sim.events.find((e) => e.type === 'board' && e.id === ids[k])?.t ?? Infinity;
        for (const f of res.sim.frames) {
          if (f.t > dead) break;
          // Near the circle, under the foot of the frame (2.5 m out): the boule comes into view as it leaves.
          if (f.b[k][2] < 2.6) continue;
          const q = D.project(plan.at(plan.lead + f.t), aspect, f.b[k]);
          assert.ok(q.z > 0, 'in front of the camera');
          worst = Math.max(worst, Math.abs(q.x), Math.abs(q.y));
        }
        // While the bodies move, the camera turns and travels within the limits.
        const from = Math.round(plan.lead / D.STEP) + 1,
          to = Math.round((plan.lead + res.sim.time) / D.STEP);
        for (let i = from; i < to && i < plan.track.length; i++) {
          const a = plan.track[i - 1],
            b = plan.track[i];
          turnMax = Math.max(turnMax, D.turnOf(a, b) / D.STEP);
          speedMax = Math.max(speedMax, Math.hypot(b.eye[0] - a.eye[0], b.eye[1] - a.eye[1], b.eye[2] - a.eye[2]) / D.STEP);
        }
        // It holds for a second once everything stops, then walks up to the jeu in 2 s or more.
        assert.ok(plan.total - plan.end >= D.HOLD + 2 - 1e-6);
        throws++;
      }
    }
  }
  console.log('camera:', throws, 'throws, the boule within', worst.toFixed(2), 'of the half-frame, turn', turnMax.toFixed(1), '°/s, travel', speedMax.toFixed(2), 'm/s');
  assert.ok(throws > 150);
  assert.ok(worst < 1, 'boule at ' + worst);
  assert.ok(turnMax <= D.LIMITS.turn + 0.01, 'turn ' + turnMax);
  // It never travels or zooms while the boules move: it only tilts.
  assert.equal(speedMax, 0, 'travel ' + speedMax);
});

test('the aim view is his own point of view: straight down the terrain, the jeu large, each style its own path', () => {
  const sizes = {};
  // The stage of his laptop (1366x680), the monitor, the laptop at 125 % and a phone: aspect and height.
  for (const [aspect, H, least] of [[1.6, 458, 4], [1.65, 728, 6], [1.6, 340, 3], [1.9, 200, 1.6]]) {
    for (const c of [{ x: 0, z: 6 }, { x: 0.3, z: 8 }, { x: -1.2, z: 10 }, { x: 1.2, z: 6.5 }]) {
      const m = { cochonnet: c, boules: [{ id: 1, owner: 'cpu', x: c.x + 0.5, z: c.z - 0.4 }, { id: 2, owner: 'you', x: c.x - 0.6, z: c.z + 0.5 }] };
      const shot = D.aimShot(m, aspect);
      const at = (p) => D.project(shot, aspect, p);
      const px = (p, r) => (2 * r * H) / 2 / (at(p).z * Math.tan((shot.fov * Math.PI) / 360));
      // On the axis of the terrain, looking straight down it: the two boards run symmetric in the frame.
      assert.equal(shot.eye[0], 0);
      assert.equal(shot.look[0], 0);
      assert.ok(shot.eye[1] >= 1.6 && shot.eye[1] <= 2.2 && shot.eye[2] < 0 && shot.eye[2] > -2, 'a player behind the circle');
      assert.ok(shot.fov >= D.AIM_FOV, 'never narrower than the natural lens');
      // The zone of the cochonnet is across the frame, in a narrow window too.
      for (const asp of [aspect, 0.75, 0.5]) {
        const sh = D.aimShot(m, asp);
        for (const [x, z] of [[-1.2, 6], [1.2, 6], [-1.2, 10], [1.2, 10]]) assert.ok(Math.abs(D.project(sh, asp, [x, 0, z]).x) < 0.95, 'the cochonnet zone in the frame at ' + asp);
      }
      // The whole width of the terrain shows from the middle of it to the far board.
      for (const z of [8, 15]) assert.ok(Math.abs(at([2, 0, z]).x) < 1, 'the boards in the frame at ' + z);
      for (const z of [10, 13, 15]) {
        const l = at([-2, 0, z]),
          r = at([2, 0, z]);
        assert.ok(Math.abs(l.x + r.x) < 1e-9 && Math.abs(l.y - r.y) < 1e-9, 'symmetric boards');
      }
      // The circle is under the foot of the frame; the cochonnet and the boules round it are inside, in the
      // middle of the frame or a little above.
      assert.ok(at([0, 0, 0]).y < -1, 'the circle below the frame');
      const q = at([c.x, 0, c.z]);
      assert.ok(Math.abs(q.x) < 0.85 && q.y > -0.4 && q.y < 0.6, 'the cochonnet ' + JSON.stringify([aspect, c, q]));
      for (const b of m.boules) {
        const p = at([b.x, E.R, b.z]);
        assert.ok(Math.abs(p.x) < 0.95 && Math.abs(p.y) < 0.95, 'a boule in the frame');
      }
      // Large enough to see: a boule by the cochonnet, and the cochonnet itself.
      const boule = px([c.x, E.R, c.z], E.R),
        coch = px([c.x, E.RC, c.z], E.RC);
      sizes[aspect + 'x' + H] = Math.min(sizes[aspect + 'x' + H] ?? Infinity, boule);
      assert.ok(boule >= least && coch >= least * 0.38, 'sizes ' + JSON.stringify([aspect, H, c, boule, coch]));
      // The preview of each style: never above or beside the frame (below it is the hand), the landing of a
      // demi-portée and of a plombée and the stop of every style inside it.
      const shapes = {};
      for (const style of ['roulette', 'demi', 'plombee']) {
        const sim = E.simulate(E.onTerrain(m), E.launchOf({ kind: 'boule', style, aim: { x: c.x, z: c.z }, id: 3 }), null);
        const land = sim.events.find((e) => e.type === 'land' && e.id === 3);
        const drawn = sim.path.map((p) => [p.x, D.drawnHeight(p.y), p.z]);
        for (const p of drawn) {
          const v = at(p);
          assert.ok(v.y < 1 && Math.abs(v.x) < 1, style + ' leaves the frame ' + JSON.stringify([aspect, c, p, v]));
        }
        const end = at(drawn.at(-1));
        assert.ok(Math.abs(end.y) < 0.95, style + ' stops out of view');
        if (style !== 'roulette') assert.ok(at([land.x, 0, land.z]).y > -1, style + ' lands out of view');
        // How high the arc stands over the gravel where he can see it.
        const lift = Math.max(...drawn.filter((p) => at([p[0], 0, p[2]]).y > -1).map((p) => at(p).y - at([p[0], 0, p[2]]).y), 0);
        shapes[style] = { land: (land.z - 0.3) / (c.z - 0.3), lift };
      }
      const { roulette: r, demi: d, plombee: p } = shapes;
      // A roulette lands early and runs along the gravel, a demi-portée lands about halfway, a plombée near
      // the cochonnet with a tall arc in view.
      assert.ok(r.land < 0.35 && d.land > 0.4 && d.land < 0.7 && p.land > 0.8, JSON.stringify(shapes));
      assert.ok(r.lift < d.lift && p.lift > d.lift && p.lift > 0.12, JSON.stringify([aspect, c, shapes]));
    }
  }
  console.log('the smallest boule by the cochonnet in the aim view, px:', JSON.stringify(sizes));
  // The cochonnet's own aim: the whole zone where it may go.
  const shot = D.aimShot({ cochonnet: null, boules: [] }, 1.6);
  for (const p of [[-1.6, 0, 6], [1.6, 0, 6], [-1.6, 0, 10], [1.6, 0, 10]]) assert.ok(Math.abs(D.project(shot, 1.6, p).x) < 1 && Math.abs(D.project(shot, 1.6, p).y) < 1);
});

test('his hand is steadier at the easier levels, the page shows the spread, and old saves keep their old hand', () => {
  // On empty gravel, a demi-portée at 8 m: the mean miss grows with the level.
  const miss = {};
  for (const level of ['facile', 'moyen', 'fort']) {
    const g = E.fresh(level, 0, 1);
    let sum = 0;
    for (let k = 0; k < 200; k++) {
      const r = E.random(k + 1);
      const b = E.simulate([], E.launchOf({ kind: 'boule', style: 'demi', aim: { x: 0, z: 8 }, id: 1, who: 'you' }, r, E.handOf(g, 'you')), r).bodies[0];
      sum += Math.hypot(b.x, b.z - 8);
    }
    miss[level] = sum / 200;
    const sp = E.spread(g, { style: 'demi', aim: { x: 0, z: 8 } });
    assert.ok(sp.across > 0 && sp.along > sp.across);
  }
  console.log('mean miss of his demi-portée at 8 m', JSON.stringify(miss));
  assert.ok(miss.facile < 0.2 && miss.facile < miss.moyen && miss.moyen < miss.fort, JSON.stringify(miss));
  // A save without h replays with the old hand of 1.3, so it reaches the same state.
  const old = E.fresh('facile', 0, 20);
  delete old.h;
  delete old.p;
  E.play(old, { aim: { x: 0, z: 7.5 } });
  E.play(old, { style: 'demi', aim: { x: 0, z: 7.5 } });
  const back = E.restore(JSON.parse(JSON.stringify(old)), 5);
  assert.equal(back.h, undefined);
  assert.deepEqual(E.situation(back).mene.boules, E.situation(old).mene.boules);
  assert.equal(E.restore(JSON.parse(JSON.stringify(E.fresh('moyen', 0, 3))), 5).h, 3);
  const previous = E.fresh('fort', 0, 20);
  delete previous.opponent;
  assert.equal(E.handOf(E.restore(previous, 5), 'cpu'), 1.2);
  assert.equal(E.handOf(E.fresh('fort'), 'cpu'), 0.9);
  // A v2 save (h: 2, p: 2, opponent: 2) still replays with its original hands and flat terrain.
  const v2 = { ...E.fresh('fort', 0, 20), h: 2, p: 2, opponent: 2 };
  assert.equal(E.handOf(E.restore(v2, 5), 'cpu'), 0.95);
  assert.equal(E.handOf(E.restore(v2, 5), 'you'), 1.3);
  assert.equal(E.terrainOf(E.restore(v2, 5)).slope, 0);
  // Throw styles differ physically: roulette is tightest, plombée widest.
  const g3 = E.fresh('moyen', 0, 7);
  const spR = E.spread(g3, { style: 'roulette', aim: { x: 0, z: 8 } });
  const spD = E.spread(g3, { style: 'demi', aim: { x: 0, z: 8 } });
  const spP = E.spread(g3, { style: 'plombee', aim: { x: 0, z: 8 } });
  assert.ok(spR.across < spD.across && spD.across < spP.across, JSON.stringify({ spR, spD, spP }));
  // Terrain slopes: flat at Facile, gentle in Moyen, stronger in Difficile, drifting roulette most and plombée least.
  assert.equal(E.terrainOf(E.fresh('facile', 0, 12)).slope, 0);
  const mSlope = Math.abs(E.terrainOf(E.fresh('moyen', 0, 12)).slope);
  const fSlope = Math.abs(E.terrainOf(E.fresh('fort', 0, 12)).slope);
  assert.ok(mSlope >= 0.8 && mSlope <= 1.4, 'moyen slope ' + mSlope);
  assert.ok(fSlope >= 1.4 && fSlope <= 2.4, 'fort slope ' + fSlope);
  const driftR = E.simulate([], E.launchOf({ kind: 'boule', style: 'roulette', aim: { x: 0, z: 8 }, id: 1 }, null, 1, 3), null, false, { slope: 2 }).bodies[0].x;
  const driftD = E.simulate([], E.launchOf({ kind: 'boule', style: 'demi', aim: { x: 0, z: 8 }, id: 1 }, null, 1, 3), null, false, { slope: 2 }).bodies[0].x;
  const driftP = E.simulate([], E.launchOf({ kind: 'boule', style: 'plombee', aim: { x: 0, z: 8 }, id: 1 }, null, 1, 3), null, false, { slope: 2 }).bodies[0].x;
  assert.ok(driftR > driftD && driftD > driftP && driftP > 0, JSON.stringify({ driftR, driftD, driftP }));
  // The cochonnet may go to a side, up to 1.2 m.
  const g = E.fresh('facile', 0, 4);
  E.play(g, { aim: { x: -0.8, z: 8 } });
  assert.ok(E.situation(g).mene.cochonnet.x < -0.5);
});

test('a new game has the physics of p: 3, and older saves replay with their original physics', () => {
  assert.equal(E.fresh('moyen', 0, 3).p, 3);
  assert.equal(E.restore(JSON.parse(JSON.stringify(E.fresh('moyen', 0, 3))), 5).p, 3);
  // An old game, played with the old numbers, reads back to the same places.
  const old = E.fresh('moyen', 0, 31);
  delete old.p;
  for (let i = 0; i < 6 && E.turn(old); i++) {
    const t = E.turn(old);
    E.play(old, t.who === 'cpu' ? E.cpuChoice(old) : t.kind === 'cochonnet' ? { aim: { x: 0, z: 8 } } : { style: 'roulette', aim: { x: 0.2, z: 8.2 } });
  }
  const back = E.restore(JSON.parse(JSON.stringify(old)), 5);
  assert.equal(back.p, undefined);
  assert.deepEqual(E.situation(back).mene, E.situation(old).mene);
  // The same throws with newer physics versions land elsewhere: the versions are really different.
  const pair = E.fresh('moyen', 0, 31);
  delete pair.p;
  E.play(pair, { aim: { x: 0, z: 8 } });
  E.play(pair, { style: 'roulette', aim: { x: 0.2, z: 8.2 } });
  const now2 = E.restore({ ...JSON.parse(JSON.stringify(pair)), p: 2 }, 5);
  const now3 = E.restore({ ...JSON.parse(JSON.stringify(pair)), p: 3 }, 5);
  assert.equal(now2.p, 2);
  assert.equal(now3.p, 3);
  assert.notDeepEqual(E.situation(now2).mene.boules, E.situation(pair).mene.boules);
  assert.notDeepEqual(E.situation(now3).mene.boules, E.situation(now2).mene.boules);
});

test('with the new physics a demi-portée hops and skids, a plombée beds in, and the end of the roll is firm', () => {
  const sim = (style, d, p = 2) => E.simulate([], E.launchOf({ kind: 'boule', style, aim: { x: 0, z: d }, id: 1 }, null, 1, p), null, true);
  // The demi-portée: one hop of about a centimetre after it first lands.
  const demi = sim('demi', 8);
  const land = demi.events.find((e) => e.type === 'land');
  const hop = Math.max(...demi.frames.filter((f) => f.t > land.t && f.t < land.t + 0.3).map((f) => f.b[0][1])) - E.R;
  assert.ok(hop > 0.004 && hop < 0.02, 'hop ' + hop);
  assert.equal(demi.events.filter((e) => e.type === 'land').length, 2);
  // The plombée settles 15 to 65 cm past its first contact, at every length.
  for (const d of [6, 8, 10]) {
    const s = sim('plombee', d);
    const run = s.bodies[0].z - s.events.find((e) => e.type === 'land').z;
    assert.ok(run > 0.15 && run < 0.65, 'plombée ' + d + ' ' + run);
  }
  // The roll: the last 10 cm take less time than with a steady 0.9 m/s² (a firmer stop).
  const end = (s) => {
    const z = s.bodies[0].z,
      f = s.frames.findLast((f) => z - f.b[0][2] > 0.1);
    return s.time - f.t;
  };
  assert.ok(end(sim('roulette', 8)) < end(sim('roulette', 8, 1)), 'a firmer stop');
  // The grooves turn with the roll the engine records: in a skid the roll is less than the speed.
  const skid = demi.frames.find((f) => f.t > land.t + 0.15);
  const [, , , qx, qz] = skid.b[0];
  assert.ok(Math.hypot(qx, qz) > 0);
});

test('the sounds of the throw follow the boule: the roll is silent at rest and louder when faster', async () => {
  const S = await import('../public/petanque/sounds.js');
  assert.equal(S.rollGain(0), 0);
  let last = 0;
  for (const v of [0.1, 0.3, 0.6, 1, 2, 3, 5]) {
    const g = S.rollGain(v);
    assert.ok(g >= last && g <= 0.26, 'roll at ' + v);
    last = g;
  }
  assert.ok(S.landGain(6) > S.landGain(2));
  assert.ok(Math.abs(S.landGain(6, { again: true }) - S.landGain(6) * 0.2) < 1e-12);
  assert.ok(S.landGain(6, { id: 0 }) < S.landGain(6));
  assert.ok(S.hitGain(2.5) > S.hitGain(0.5));
  // No background sound: the site owner asked for none.
  const sounds = S.createSounds({});
  assert.deepEqual(Object.keys(sounds).sort(), ['board', 'celebrate', 'hit', 'land', 'play', 'roll']);
});

test('no leaf, trunk or bench ever comes between the camera and the jeu, nor near the lens', async () => {
  const G = await import('../public/petanque/grove.js');
  const { clumps } = G.grove(),
    props = G.props();
  // Does the segment from a to b pass within r of the point c?
  const near = (a, b, c, r) => {
    const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]],
      w = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const k = Math.max(0, Math.min(1, (w[0] * d[0] + w[1] * d[1] + w[2] * d[2]) / (d[0] ** 2 + d[1] ** 2 + d[2] ** 2 || 1)));
    return Math.hypot(w[0] - d[0] * k, w[1] - d[1] * k, w[2] - d[2] * k) < r;
  };
  let shots = 0,
    worstLeaf = Infinity;
  const check = (shot, targets, what) => {
    shots++;
    const eye = shot.eye;
    for (const c of clumps) {
      const alpha = G.leafAlpha(c, eye);
      worstLeaf = Math.min(worstLeaf, alpha > 0 ? Math.hypot(c.x - eye[0], c.y - eye[1], c.z - eye[2]) - c.size / 2 : Infinity);
      if (alpha <= 0) continue;
      for (const t of targets) assert.ok(!near(eye, t, [c.x, c.y, c.z], c.size * 0.45), what + ': a clump of leaves hides ' + JSON.stringify(t));
    }
    for (const p of props) {
      assert.ok(Math.hypot(eye[0] - p.x, eye[2] - p.z) > p.r + 0.5 || eye[1] > p.h + 0.5, what + ': the camera is in a tree or a bench');
      for (const t of targets)
        for (let y = 0.2; y < p.h; y += 0.4) assert.ok(!near(eye, t, [p.x, y, p.z], p.r), what + ': a trunk or a bench hides ' + JSON.stringify(t));
    }
  };
  for (const aspect of [1.55, 2.1, 1.1, 0.6]) {
    // The aim and the jeu of every cochonnet the game allows, with boules round it.
    for (let z = 6; z <= 10; z += 0.5)
      for (const x of [-1.5, -0.8, 0, 0.8, 1.5]) {
        const m = { cochonnet: { x, z }, boules: [{ id: 1, owner: 'cpu', x: x + 0.6, z: z - 0.4 }, { id: 2, owner: 'you', x: x - 0.5, z: z + 0.7 }] };
        const targets = [[x, 0.02, z], ...m.boules.map((b) => [b.x, E.R, b.z])];
        check(D.aimShot(m, aspect, [{ x: x * 0.55, z: 0.3 + (z - 0.3) * 0.55 }]), targets, 'aim');
        check(D.jeuShot(m, aspect), targets, 'jeu');
      }
    check(D.aimShot({ cochonnet: null, boules: [] }, aspect), [[0, 0, 8]], 'cochonnet');
    // Every frame of the throws of whole games, his and Marius's.
    for (const [level, seed] of [['facile', 3], ['fort', 13]]) {
      const g = E.fresh(level, 0, seed);
      for (let guard = 0; E.turn(g) && guard < 16; guard++) {
        const t = E.turn(g);
        const before = E.situation(g).mene;
        const res = E.play(g, t.who === 'cpu' ? E.cpuChoice(g) : t.kind === 'cochonnet' ? { aim: { x: 0.6, z: 9 } } : E.choiceFor(g, 'you', 'moyen'), true);
        g.ack = E.situation(g).menes.length;
        const ids = t.kind === 'cochonnet' ? [0] : [...E.onTerrain(before).map((b) => b.id), before.boules.length + 1];
        const M = await import('../public/petanque/marius.js');
        const plan = D.throwPlan(res.sim, ids.length - 1, ids.map(D.radiusOf), D.aimShot(before, aspect), res.mene, aspect, t.who, t.who === 'cpu' ? M.INTRO + M.CUE : 0);
        for (let i = 0; i < plan.track.length; i += 6) {
          const f = res.sim.frames[Math.max(0, Math.min(res.sim.frames.length - 1, Math.round((i * D.STEP - plan.lead) * 60)))];
          const p = f.b[ids.length - 1];
          check(plan.track[i], [[p[0], p[1], p[2]]], 'throw');
        }
      }
    }
  }
  console.log('foliage:', shots, 'shots, the nearest leaf that shows is', worstLeaf.toFixed(2), 'm from the lens');
  assert.ok(shots > 1000);
  assert.ok(worstLeaf >= G.FADE.near);
});

test('Marius lets go of the boule on the first frame of the physics, keeps his feet in the circle, and is off the line when his throw ends', async () => {
  const M = await import('../public/petanque/marius.js');
  const F = 1 / 60;
  let throws = 0;
  const styles = new Set(),
    outcomes = new Set();
  for (const [level, seed] of [['facile', 3], ['moyen', 3], ['fort', 13], ['fort', 21]]) {
    const g = E.fresh(level, 0, seed);
    for (let guard = 0; E.turn(g) && guard < 40; guard++) {
      const t = E.turn(g);
      const before = E.situation(g).mene;
      const choice = t.who === 'cpu' ? E.cpuChoice(g) : t.kind === 'cochonnet' ? { aim: { x: 0.6, z: 9 } } : E.choiceFor(g, 'you', 'moyen');
      const res = E.play(g, choice, true);
      g.ack = E.situation(g).menes.length;
      if (t.who !== 'cpu') continue;
      const ids = t.kind === 'cochonnet' ? [0] : [...E.onTerrain(before).map((b) => b.id), before.boules.length + 1];
      const k = ids.length - 1,
        aspect = 1366 / 512;
      const plan = D.throwPlan(res.sim, k, ids.map(D.radiusOf), D.aimShot(before, aspect), res.mene, aspect, 'cpu', M.INTRO + M.CUE);
      const style = t.kind === 'cochonnet' ? 'cochonnet' : choice.style;
      const cast = M.castOf(res.sim, ids, k, style, plan, res.mene);
      throws++;
      styles.add(style);
      // Every moment the scene may ask for, from before he walks in to after he leaves, gives a pose: a
      // walk asked about before it starts once froze the game at Marius's throw.
      for (let tt = -1; tt <= cast.release + 12; tt += 0.05) assert.doesNotThrow(() => cast.at(tt), 'pose at ' + tt);
      // The scene runs the camera's plan offset seconds behind the clock: the physics starts at release.
      assert.ok(Math.abs(cast.offset + plan.lead - cast.release) < F, 'the release is the start of the physics');
      assert.ok(cast.at(cast.release - F).held && !cast.at(cast.release).held, 'the boule leaves the hand on that frame');
      const start = res.sim.frames[0].b[k];
      const g0 = M.gripOf(cast.at(cast.release - 1e-6));
      assert.ok(Math.hypot(g0[0] - start[0], g0[1] - start[1], g0[2] - start[2]) < 0.005, 'the hand is where the boule starts: ' + JSON.stringify([g0, start]));
      // In the frame before, the hand is close behind: the boule does not jump.
      const g1 = M.gripOf(cast.at(cast.release - F));
      assert.ok(Math.hypot(g1[0] - start[0], g1[1] - start[1], g1[2] - start[2]) < 0.15, 'the hand comes through smoothly');
      // Both feet in the circle from the swing until the boule has landed.
      const land = res.sim.events.find((e) => e.type === 'land' && e.id === ids[k])?.t ?? 0.5;
      for (let c = cast.release - 1.2; c <= cast.release + land; c += F) {
        const q = cast.at(c);
        for (const f of [q.feet.l, q.feet.r]) assert.ok(Math.hypot(f.x, f.z) < 0.25, 'a foot out of the circle at ' + c.toFixed(2) + ': ' + JSON.stringify(f));
      }
      // He never comes within 60 cm of the lens.
      const total = cast.offset + plan.total;
      for (let c = 0; c <= total; c += 4 * F) {
        const q = cast.at(c);
        if (!q.shown) continue;
        const h = M.headOf(q),
          eye = plan.at(c - cast.offset).eye;
        assert.ok(Math.hypot(h[0] - eye[0], h[1] - eye[1], h[2] - eye[2]) > 0.6, 'his head by the lens at ' + c.toFixed(2));
      }
      // He starts walking only once the camera has nearly stepped back, and starts at the side of the terrain.
      assert.ok(Math.abs(cast.offset) < 1e-6, 'the camera waits for his swing');
      assert.ok(Math.abs(cast.at(0).x - M.WINGS.x) < 1e-9, 'he waits at the side');
      // Off the throwing line when the throw ends, when the scene hides him, so he is never in the view when
      // the player aims; back at the side once his walk out is done.
      assert.ok(Math.abs(cast.at(total).x) > 0.6, 'still on the line at the end: ' + cast.at(total).x.toFixed(2));
      assert.ok(Math.hypot(cast.at(cast.leave).x - M.EXIT.x, cast.at(cast.leave).z - M.EXIT.z) < 0.05, 'back at the side');
      outcomes.add(cast.at(cast.react + 0.6).ra > 2 ? 'good' : 'other');
    }
  }
  console.log('Marius:', throws, 'throws checked,', [...styles].join(', '));
  assert.ok(throws > 20 && styles.has('tir') && styles.has('cochonnet') && outcomes.size === 2);
});
