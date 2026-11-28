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
import { R, RC, END } from './engine.js';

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
// The aim is the view of a player standing just behind the circle, on the axis of the terrain, looking
// straight down it with a natural lens, so both boards run symmetric to the far board and the village shows
// beyond. The lens never changes: the site owner found a narrow lens on the jeu too zoomed, a close view from
// above too zoomed, and a far view from the side too small and tilted. The frame runs from 2.5 m in front of
// the circle to just above the far board.
export const EYE = [0, 1.9, -1.0];
export const AIM_FOV = 30;
const AIM_NEAR = 2.5;
// How high the preview draws an arc that flies h metres high: true for a low throw, squeezed above, so every
// style stays in his view and the three still differ: a roulette 46 cm, a demi-portée 75 cm, a plombée 85 cm.
export const ARC_TOP = 0.9;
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
export function aimShot(m, aspect) {
  const eye = EYE;
  // The foot of the frame on the gravel 2.5 m in front of the circle; the rest follows from the lens. In a
  // narrow window the lens widens just enough that the zone where the cochonnet may lie (1.2 m to a side,
  // 6 to 10 m out, and the board beyond) stays across the frame, with a margin.
  const across = Math.atan(1.6 / (6 - eye[2]));
  const fov = Math.max(AIM_FOV, (2 * Math.atan(Math.tan(across) / Math.max(0.3, aspect)) * 180) / Math.PI);
  const bottom = Math.atan2(eye[1], AIM_NEAR - eye[2]);
  const pitch = bottom - (fov * Math.PI) / 360;
  return { eye: [...eye], look: [0, eye[1] - 10 * Math.sin(pitch), eye[2] + 10 * Math.cos(pitch)], fov };
}
// The jeu, close, from the same straight angle as the aim: a player who walked up to look. The eye stands
// 2.6 m short of the cochonnet, 1.6 m high, and looks at it with the same lens, so the boules round it are
// large and nothing turns or flips on the way in.
export const JEU = { back: 2.6, up: 1.6 };
export function jeuShot(m, aspect) {
  const c = m.cochonnet;
  if (!c || c.dead) return aimShot({ ...m, cochonnet: null }, aspect);
  const eye = [c.x * 0.6, JEU.up, Math.max(0.5, c.z - JEU.back)];
  return { eye, look: [c.x, 0, c.z + 0.25], fov: AIM_FOV };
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
// throw (the aim); after: the mène as it lies after the throw. Returns { lead, end, total, at(t), track }
// where t runs from the start of the move, and the physics starts at t = lead.
//
// The site owner found a camera that travelled with the boule horrible to watch. So the camera stays where
// he aimed from, with the whole terrain in view, and does not move or zoom while the boules fly and roll.
// It only tilts up, gently, to keep a high boule in the frame, as a head follows the boule, and back down.
// Once everything stops it holds still (HOLD), then walks slowly straight up to the jeu (jeuShot).
export const LEAD = 0.35;
export const WALK = 2.6;
const TILT = (24 * Math.PI) / 180;
// When Marius throws, the camera first steps back and to the right (WATCH), so he stands whole in the
// frame, a little left of the middle, with the terrain beyond him: from the place the player aims from,
// he would stand right in front of the lens.
export const WATCH = { eye: [1.3, 2.3, -4.6], look: [-0.1, 0.35, 4.5], fov: 36 };
const STEP_BACK = 1.4;
// intro: for Marius, how long he needs from his first step to the release; the camera holds still behind
// him that long after it has stepped back, so the physics starts as the boule leaves his hand.
export function throwPlan(sim, thrown, radii, from0, after, aspect, who = null, intro = 0) {
  const frames = sim.frames;
  const n = frames.length;
  const from = who === 'cpu' ? WATCH : from0;
  const eye = from.eye,
    half = (from.fov * Math.PI) / 360;
  const down = (p) => Math.atan2(eye[1] - p[1], p[2] - eye[2]);
  const base = down(from.look);
  const shotAt = (pitch) => ({ eye: [...eye], look: [from.look[0], eye[1] - 10 * Math.sin(pitch), eye[2] + 10 * Math.cos(pitch)], fov: from.fov });
  // The highest point of every moving body in the next half second, as an angle the frame must hold with
  // a quarter of the frame to spare above it.
  const need = new Array(n);
  for (let i = 0; i < n; i++) {
    let most = base;
    for (let j = i; j < Math.min(n, i + 30); j++)
      for (let k = 0; k < radii.length; k++) {
        const p = frames[j].b[k];
        if (p[2] > eye[2] + 0.5) most = Math.min(most, down([p[0], p[1] + radii[k], p[2]]) + 0.5 * half);
      }
    need[i] = most;
  }
  // The tilt looks ahead: going back from the end, each frame is set early enough that the head never
  // turns faster than TILT, so a plombée is already being followed as it leaves the hand. A high throw
  // waits a little in the hand while the eyes go up.
  const most = TILT * STEP;
  const ahead = need.slice();
  for (let i = n - 2; i >= 0; i--) ahead[i] = Math.min(ahead[i], ahead[i + 1] + most);
  const pre = Math.min(Math.round(2.0 / STEP), Math.ceil(Math.max(0, base - ahead[0]) / most));
  const backN = who === 'cpu' ? Math.ceil(STEP_BACK / STEP) : 0;
  const holdN = Math.max(Math.ceil(LEAD / STEP - 1e-9), Math.ceil(intro / STEP - 1e-9) - backN - pre);
  const lead = (backN + holdN + pre) * STEP;
  const track = [];
  const start = shotAt(base);
  for (let j = 0; j < backN; j++) track.push(blend(from0, start, ease(j / backN)));
  for (let j = 0; j < holdN; j++) track.push(start);
  for (let j = 1; j <= pre; j++) track.push(shotAt(base + (ahead[0] - base) * ease(j / pre)));
  let pitch = pre ? ahead[0] : base;
  for (let i = 0; i < n; i++) {
    const d = ahead[i] - pitch;
    pitch += Math.max(-most, Math.min(most, d));
    track.push(shotAt(pitch));
  }
  const end = track.length * STEP;
  // Back to the aim's angle while it holds still, then slowly up to the jeu.
  const tilted = pitch;
  for (let t = 0; t < HOLD; t += STEP) track.push(shotAt(tilted + (base - tilted) * ease(Math.min(1, t / (HOLD * 0.8)))));
  const still = track.at(-1);
  const close = jeuShot(after, aspect);
  for (let t = STEP; t <= WALK + 1e-9; t += STEP) track.push(blend(still, close, ease(t / WALK)));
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
