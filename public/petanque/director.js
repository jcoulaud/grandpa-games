// The camera of the pétanque, with no DOM and no Three.js, so the tests can check every frame of a throw.
// Engine axes: x across the terrain, y up, z from the circle towards the far board. A shot is
// { eye: [x, y, z], look: [x, y, z], fov } with the vertical field of view in degrees.
//
// The camera never zooms: the lens stays at 40°, and the view only moves closer or farther. It always looks
// along the line from the circle to the jeu, so it never orbits. Three shots:
// - the aim: the jeu and the place where the boule will land, steady while he aims;
// - the throw: before the boule leaves the hand, the camera eases down behind the circle, low, then travels
//   with the boule, framing what moves in the next WINDOW seconds, never faster than 4 m/s and 25° a second,
//   so the boule stays large and is never lost;
// - the jeu: once everything has stopped and held still for a second, a slow move to a view from above
//   the cochonnet, where the point is read.
import { R, RC, LAUNCH, clamp } from './engine.js';

export const FOV = 40;
export const STEP = 1 / 60;
// The part of the frame the boule stays in, as a share of the half-width and half-height.
export const MARGIN = 0.7;
const HAND = { x: 0, z: 0.3 };
// The camera's speed limits while a boule moves, and while nothing moves.
export const LIMITS = { speed: 4, turn: 25, lag: 0.4, freeSpeed: 3.2, freeTurn: 24 };
export const HOLD = 1.0;

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a, b, k = 1) => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const len = (a) => Math.hypot(a[0], a[1], a[2]);
const norm = (a) => {
  const l = len(a) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const lerp = (a, b, k) => a + (b - a) * k;
const lerp3 = (a, b, k) => [lerp(a[0], b[0], k), lerp(a[1], b[1], k), lerp(a[2], b[2], k)];
// Quintic smootherstep: no jolt at either end of a move.
export const ease = (k) => {
  k = Math.min(1, Math.max(0, k));
  return k * k * k * (k * (k * 6 - 15) + 10);
};

// Where a point falls in the frame: x and y from -1 to 1 inside it, and its depth in metres.
export function project(shot, aspect, p) {
  const f = norm(sub(shot.look, shot.eye));
  const right = norm(cross([0, 1, 0], f));
  const up = cross(f, right);
  const d = sub(p, shot.eye);
  const z = dot(d, f);
  const t = Math.tan((shot.fov * Math.PI) / 360);
  return { x: dot(d, right) / (z * t * aspect), y: dot(d, up) / (z * t), z };
}
// The angle between two directions of view, in degrees.
export function turnOf(a, b) {
  const u = norm(sub(a.look, a.eye)),
    v = norm(sub(b.look, b.eye));
  return (Math.acos(Math.min(1, Math.max(-1, dot(u, v)))) * 180) / Math.PI;
}

// The pitch follows the distance: low over the whole terrain, so the village shows, and from above over the jeu.
const pitchFor = (D) => (Math.PI / 180) * Math.min(52, Math.max(17, 52 - (D - 2.4) * 5.2));
// The throw is seen low, from behind the circle, as a player watches it: the boule flies away from him.
// Never lower than 1.3 m, the height of the eyes of a man who bends to watch.
// The aim looks down on the terrain at 38°: steep enough to click a place within a few centimetres.
// The aim is seen from behind the circle and a little above a standing player, at 17°: the circle at the
// foot of the frame, the jeu in the middle, the end of the terrain and the village above it. The site owner
// found a close view from above too zoomed: he could not see his throw, nor tell one style from another.
const AIM_PITCH = (17 * Math.PI) / 180;
// How high the preview draws an arc that flies h metres high: true for a low throw, gently squeezed above,
// so a plombée of 4 m is drawn 1.45 m high and stays in the frame of the aim, still well above a demi-portée.
export const ARC_TOP = 1.6;
export const AIM_SIDE = (19 * Math.PI) / 180;
export const drawnHeight = (h) => ARC_TOP * (1 - Math.exp(-Math.max(0, h) / ARC_TOP));
const THROW_PITCH = (D) => Math.min((16 * Math.PI) / 180, Math.max((9 * Math.PI) / 180, Math.asin(Math.min(1, 1.05 / D))));
function shotAt(look, dir, D, pitch = pitchFor) {
  const p = typeof pitch === 'function' ? pitch(D) : pitch;
  return { eye: [look[0] - dir[0] * D * Math.cos(p), D * Math.sin(p), look[2] - dir[1] * D * Math.cos(p)], look, fov: FOV };
}
// The farthest a point of the list lies from the middle of the frame: 1 on its edge.
function reach(shot, aspect, points, top = 1) {
  let worst = 0;
  for (const p of points) {
    const q = project(shot, aspect, p);
    if (q.z < 0.3) return Infinity;
    // A sphere: its edge, not its centre, stays in.
    const r = (p[3] ?? 0) / (q.z * Math.tan((FOV * Math.PI) / 360));
    worst = Math.max(worst, Math.abs(q.x) + r / aspect, -q.y + r, (q.y + r) / top);
  }
  return worst;
}
// The nearest shot along dir that holds every point inside the margin, looking at their middle.
// top: the share of the upper half the points may take, so the aim leaves the sky and the village above.
export function fit(points, aspect, dir, margin = MARGIN, top = 1, pitch = pitchFor, least = 1.2) {
  let xs = points.map((p) => p[0]),
    zs = points.map((p) => p[2]);
  let look = [(Math.min(...xs) + Math.max(...xs)) / 2, 0, (Math.min(...zs) + Math.max(...zs)) / 2];
  let D = 2;
  for (let pass = 0; ; pass++) {
    let lo = least,
      hi = 60;
    for (let i = 0; i < 22; i++) {
      const mid = (lo + hi) / 2;
      if (reach(shotAt(look, dir, mid, pitch), aspect, points, top) <= margin) hi = mid;
      else lo = mid;
    }
    D = hi;
    if (pass === 3) break;
    // Centre the points in the frame, then fit again.
    const s = shotAt(look, dir, D, pitch);
    let x0 = Infinity,
      x1 = -Infinity,
      y0 = Infinity,
      y1 = -Infinity;
    for (const p of points) {
      const q = project(s, aspect, p);
      x0 = Math.min(x0, q.x);
      x1 = Math.max(x1, q.x);
      y0 = Math.min(y0, q.y);
      y1 = Math.max(y1, q.y);
    }
    const t = Math.tan((FOV * Math.PI) / 360),
      dist = len(sub(s.look, s.eye));
    const across = ((x0 + x1) / 2) * t * aspect * dist,
      along = (((y1 + top * y0) / (1 + top)) * t * dist) / Math.sin(typeof pitch === 'function' ? pitch(D) : pitch);
    look = [look[0] + dir[1] * across + dir[0] * along, 0, look[2] - dir[0] * across + dir[1] * along];
  }
  return shotAt(look, dir, D, pitch);
}
// The direction of view: from the hand to a point, on the ground.
export function dirTo(p) {
  const dx = p.x - HAND.x,
    dz = p.z - HAND.z,
    d = Math.hypot(dx, dz) || 1;
  // A gentle bearing: the camera never turns more than 12° off the terrain's axis.
  const a = Math.max(-0.21, Math.min(0.21, Math.atan2(dx, dz)));
  return [Math.sin(a), Math.cos(a)];
}
const ball = (x, y, z, r = R) => [x, y, z, r];
// A ring of points around the cochonnet, so the frame always leaves room to click around it.
const around = (c, r) => [ball(c.x - r, 0, c.z), ball(c.x + r, 0, c.z), ball(c.x, 0, c.z - r), ball(c.x, 0, c.z + r)];

// The aim: the jeu, the boules near it, and the extra points the page asks for (the gravel where a throw
// lands), held still for his whole turn. The village shows during the throw, which is seen low. m: the mène; extra: points of the preview, [{ x, z }].
export function aimShot(m, aspect, extra = []) {
  const c = m.cochonnet && !m.cochonnet.dead ? m.cochonnet : null;
  // The throwing circle, at the foot of the frame.
  const pts = [ball(-0.4, 0, -0.15), ball(0.4, 0, -0.15), ball(0, 0, -0.4), ...extra.map((p) => ball(p.x, 0, p.z))];
  const to = c ?? { x: 0, z: 10.4 };
  if (!c) pts.push(ball(-1.6, 0, 5.6), ball(1.6, 0, 5.6), ball(-1.6, 0, 10.4), ball(1.6, 0, 10.4));
  else {
    pts.push(...around(c, 0.7));
    for (const b of m.boules) if (!b.dead && Math.hypot(b.x - c.x, b.z - c.z) < 2.5) pts.push(ball(b.x, R, b.z));
  }
  // The room every drawn arc takes, whatever the style, so the view never moves when he changes it.
  for (const f of [0.3, 0.5, 0.7, 0.85, 0.95]) pts.push(ball(to.x * f, ARC_TOP - 0.1, 0.3 + (to.z - 0.3) * f));
  // Seen a little from the side, 19° off the line of the throw, so an arc stands out as a curve: from right
  // behind, every arc is a straight line up and the three styles look alike.
  // It stands on the side of a cochonnet thrown far to the left, so it never looks across under the trees.
  // A narrow window stands it farther back: then it turns less, so it stays between the rows of trees.
  const d = c ? dirTo(c) : [0, 1];
  let shot;
  for (const k of [1, 0.6, 0.3, 0]) {
    const a = Math.atan2(d[0], d[1]) + (c && c.x < -0.6 ? 1 : -1) * AIM_SIDE * k;
    shot = fit(pts, aspect, [Math.sin(a), Math.cos(a)], MARGIN, 0.72, AIM_PITCH, 3);
    if (Math.abs(shot.eye[0]) < 2.2) break;
  }
  return shot;
}
// The jeu from above: the cochonnet and the boules within 1.5 m of it.
export function jeuShot(m, aspect) {
  const c = m.cochonnet;
  if (!c || c.dead) return aimShot({ ...m, cochonnet: null }, aspect);
  const pts = [...around(c, 0.6)];
  for (const b of m.boules) if (!b.dead && Math.hypot(b.x - c.x, b.z - c.z) < 1.5) pts.push(ball(b.x, R, b.z));
  return fit(pts, aspect, dirTo(c), 0.78);
}

// A move from one shot to another, as slow as its length asks: at least min seconds, within the limits.
export function moveTime(a, b, min, speed = LIMITS.freeSpeed, turn = LIMITS.freeTurn) {
  // The quintic ease peaks at 1.875 times the mean speed.
  const far = Math.max(len(sub(a.eye, b.eye)), len(sub(a.look, b.look)) * 0.5);
  return Math.max(min, (1.875 * far) / speed, (1.875 * turnOf(a, b)) / turn);
}
export function blend(a, b, k) {
  return { eye: lerp3(a.eye, b.eye, k), look: lerp3(a.look, b.look, k), fov: lerp(a.fov, b.fov, k) };
}

// The camera of one throw. sim: the recorded simulation (frames of every body at 60 Hz); thrown: the
// index of the thrown body in the frames; radii: the radius of each body; from: the shot before the
// throw; after: the mène as it lies after the throw; who: 'cpu' when Marius throws, so his figure in the
// circle is in the first shot. Returns { lead, end, total, at(t), track } where t runs from the start of
// the move, and the physics starts at t = lead.
//
// The camera travels with the boule, a few metres behind it and low, as a player walks after his throw:
// at each moment it frames what the moving bodies will do in the next second (WINDOW), so the boule stays
// large on the screen, about three times larger than a frame of the whole path. The far end of the
// terrain and the village stay in the top of the frame, because the view is low.
export const WINDOW = 0.6;
const THROW_LEAST = 2.0;
export function throwPlan(sim, thrown, radii, from, after, aspect, who = null) {
  const frames = sim.frames;
  const n = frames.length;
  // The bodies that move, and the last frame each one moves in.
  const moving = radii.map((_, k) => {
    let last = -1;
    for (let i = 1; i < n; i++) {
      const a = frames[i - 1].b[k],
        b = frames[i].b[k];
      if (Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2]) > 1e-5) last = i;
    }
    return last;
  });
  const c = after.cochonnet && !after.cochonnet.dead ? after.cochonnet : sim.bodies.find((b) => b.id === 0) ?? { x: 0, z: 8 };
  const dir = dirTo(c);
  const span = Math.round(WINDOW / STEP);
  const every = 3;
  // At each frame, what the moving bodies will do in the next second, and where the thrown one stops
  // once that is near. Marius stands in the circle while he throws, so the first shots hold him too.
  const want = [];
  for (let i = 0; i < n; i += every) {
    const pts = [];
    const still = moving.some((m) => m >= i);
    for (let k = 0; k < radii.length; k++) {
      if (moving[k] < i) {
        // The thrown boule stays in the frame where it stopped while what it hit still rolls (GPT-6.2 Sol).
        if (k === thrown && still && moving[k] >= 0) {
          const p = frames[moving[k]].b[k];
          pts.push([p[0], p[1], p[2], radii[k]]);
        }
        continue;
      }
      const last = Math.min(moving[k], i + span);
      for (let j = i; j <= last; j += 3) {
        const p = frames[j].b[k];
        pts.push([p[0], p[1], p[2], radii[k]]);
      }
      if (moving[k] - i < span * 1.6) {
        const p = frames[moving[k]].b[k];
        pts.push([p[0], p[1], p[2], radii[k]]);
      }
    }
    if (who === 'cpu' && i * STEP < 0.4) pts.push([-0.3, 1.75, 0, 0.2], [-0.3, 0, 0, 0.2]);
    if (!pts.length) pts.push(...around(c, 0.5));
    want.push(fit(pts, aspect, dir, 0.62, 1, THROW_PITCH, THROW_LEAST));
  }
  const wanted = (i) => {
    const f = i / every,
      j = Math.min(want.length - 1, Math.floor(f)),
      k = Math.min(want.length - 1, j + 1);
    return blend(want[j], want[k], f - j);
  };
  // Before the boule leaves the hand, the camera eases down behind the circle.
  const first = want[0];
  const lead = moveTime(from, first, 1.2, 7, 40);
  const track = [];
  for (let t = 0; t < lead; t += STEP) track.push(blend(from, first, ease(t / lead)));
  // Then it follows, with a lag and within the limits. A spring with no overshoot: it starts and stops
  // gently, so the background never jerks.
  let cam = { ...first, eye: [...first.eye], look: [...first.look] };
  let vel = [0, 0, 0],
    velL = [0, 0, 0];
  const omega = 2 / LIMITS.lag;
  for (let i = 0; i < n; i++) {
    const goal = wanted(Math.min(n - 1, i + 6));
    const spring = (p, v, g) => {
      const a = add(sub(g, p), v, -2 / omega).map((x) => x * omega * omega);
      const nv = add(v, a, STEP);
      return { v: nv, p: add(p, nv, STEP) };
    };
    const se = spring(cam.eye, vel, goal.eye),
      sl = spring(cam.look, velL, goal.look);
    let eye = se.p,
      look = sl.p;
    vel = se.v;
    velL = sl.v;
    // Never faster than the limits.
    const stepE = sub(eye, cam.eye),
      stepL = sub(look, cam.look),
      most = LIMITS.speed * STEP;
    if (len(stepE) > most) {
      eye = add(cam.eye, stepE, most / len(stepE));
      vel = sub(eye, cam.eye).map((x) => x / STEP);
    }
    if (len(stepL) > most * 1.6) {
      look = add(cam.look, stepL, (most * 1.6) / len(stepL));
      velL = sub(look, cam.look).map((x) => x / STEP);
    }
    let next = { eye, look, fov: FOV };
    const turn = turnOf(cam, next);
    // A blend of eye and look turns a little more than its share: aim 3 % under the limit.
    if (turn > LIMITS.turn * 0.97 * STEP) next = blend(cam, next, (LIMITS.turn * 0.97 * STEP) / turn);
    cam = next;
    track.push(cam);
  }
  const end = track.length * STEP;
  // Hold still, then come down onto the jeu.
  for (let t = 0; t < HOLD; t += STEP) track.push(cam);
  const close = jeuShot(after, aspect);
  const down = moveTime(cam, close, 2, LIMITS.freeSpeed, LIMITS.freeTurn);
  for (let t = STEP; t <= down + 1e-9; t += STEP) track.push(blend(cam, close, ease(t / down)));
  track.push(close);
  const total = (track.length - 1) * STEP;
  return {
    lead,
    end,
    total,
    track,
    at(t) {
      const f = Math.max(0, Math.min(track.length - 1, t / STEP)),
        i = Math.min(track.length - 2, Math.floor(f));
      return blend(track[i], track[i + 1], f - i);
    }
  };
}
// The radius of each body, by its id.
export const radiusOf = (id) => (id === 0 ? RC : R);
