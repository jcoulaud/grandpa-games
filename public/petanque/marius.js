// Marius at his throw: a figure in 3D, posed and timed here with no DOM and no Three.js, so the tests can
// check every frame: the boule leaves his hand where and when the physics starts, his feet stay in the
// circle while it flies, and he has left the throwing line before the camera walks up to the jeu.
//
// He waits at the side of the terrain, behind the circle on the left, while the camera steps back. Then he
// walks into the circle, heel to toe, his arms swinging; settles, turns his head to the cochonnet before his
// shoulders and his feet; weighs the boule in his palm; crouches on the balls of his feet to point, or
// stands and steps forward to shoot; swings once forward, back like a pendulum, then through, letting go
// with a flick of the wrist; holds his arm up pointing at the jeu; watches the boule with his head; reacts
// (a fist pump on a good point, a shrug with both palms up on a bad one, a nod otherwise); and walks back to
// the side, turning to watch the jeu again.
//
// Each group of joints runs a little ahead of or behind the others (the head first, the free arm last), so
// no two parts start and stop together. Every move is a cubic between held poses, never linear.
//
// Where he stands is in engine metres (x across, z down the terrain). The joints are 4×4 matrices,
// column-major as Three.js reads them, in Three's axes: x right, y up, z = -engine z. Each joint turns in its
// parent's frame; the figure faces its own -z.

import { point, gap } from './engine.js';

// An old man of 1.72 m with his beret. Lengths in metres. grip: the centre of the boule in his right hand's
// frame, held on the palm (the palm faces the hand's +z).
export const BODY = { ankle: 0.075, shin: 0.42, thigh: 0.43, hip: 0.085, waist: 0.08, neck: 0.5, shoulder: [0.155, 0.45], upper: 0.29, fore: 0.255, grip: [0, -0.068, 0.056] };

// ---------- Matrices ----------
const tr = (x, y, z) => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1];
const rx = (a) => {
  const c = Math.cos(a),
    s = Math.sin(a);
  return [1, 0, 0, 0, 0, c, s, 0, 0, -s, c, 0, 0, 0, 0, 1];
};
const ry = (a) => {
  const c = Math.cos(a),
    s = Math.sin(a);
  return [c, 0, -s, 0, 0, 1, 0, 0, s, 0, c, 0, 0, 0, 0, 1];
};
const rz = (a) => {
  const c = Math.cos(a),
    s = Math.sin(a);
  return [c, s, 0, 0, -s, c, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
};
function mul(...ms) {
  let a = ms[0];
  for (let n = 1; n < ms.length; n++) {
    const b = ms[n],
      o = new Array(16);
    for (let c = 0; c < 4; c++)
      for (let r = 0; r < 4; r++) o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
    a = o;
  }
  return a;
}
export const apply = (m, p) => [m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12], m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13], m[2] * p[0] + m[6] * p[1] + m[10] * p[2] + m[14]];
// A direction in a joint's own frame (the transpose of its turn).
const into = (m, d) => [m[0] * d[0] + m[1] * d[1] + m[2] * d[2], m[4] * d[0] + m[5] * d[1] + m[6] * d[2], m[8] * d[0] + m[9] * d[1] + m[10] * d[2]];
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const smooth = (k) => {
  k = clamp(k, 0, 1);
  return k * k * (3 - 2 * k);
};
// A bump: 0 before a, up to 1 by b, back to 0 from c to d.
const bump = (t, a, b, c, d) => smooth((t - a) / (b - a)) * (1 - smooth((t - c) / (d - c)));
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const three = (p) => [p[0], p[1], -p[2]];

// ---------- Poses ----------
// The numbers of a pose: the pelvis (px py pz); the spine's bend forward, twist and side lean (sb st ss);
// the shoulders' shrug (sh); the head's pitch up, yaw to the left and roll (hp hy hr); for each arm, its
// swing forward, its spread out, the elbow, the wrist, the turn of the forearm (0: palm back, ±π: palm up
// when the forearm points forward) and the curl of the fingers (0 open, 1 round a boule, 1.5 a fist):
// ra rb re rw rq rc and la lb le lw lq lc; each foot across and forward of where he stands (lfs lff, rfs
// rff), each heel lifted (lfp rfp, negative), and how far the knees spread out (ks).
const STAND = {
  px: 0, py: 0.9, pz: 0.01, sb: 0.1, st: 0, ss: 0, sh: 0, hp: 0.12, hy: 0, hr: 0,
  ra: 0.03, rb: 0.12, re: 0.32, rw: 0.08, rq: -0.6, rc: 0.95,
  la: 0.02, lb: -0.06, le: 0.28, lw: 0.1, lq: 1.25, lc: 0.45,
  lfs: -0.085, lff: 0.01, rfs: 0.085, rff: -0.01, lfp: 0, rfp: 0, ks: 0.06
};
const KEYS = Object.keys(STAND);
const pose = (over) => ({ ...STAND, ...over });
// With nothing in his hand.
const EMPTY = pose({ rq: -1.25, rc: 0.45, rb: 0.06 });
// He weighs the boule on his palm, in front of his belt, and looks at the jeu.
const WEIGH = pose({ sb: 0.14, hp: 0.16, ra: 0.3, rb: 0.08, re: 1.4, rw: -0.15, rq: 2.9, rc: 0.55, la: 0.06, le: 0.4, lfs: -0.07, lff: 0.07, rfs: 0.09, rff: 0.02 });
// Pointing: a deep knee bend, the heels up and the weight on the balls of his feet, the boule palm down,
// the free arm forward for balance. pre: the small swing forward before the backswing.
const crouch = { lfs: -0.07, lff: 0.17, rfs: 0.1, rff: 0.11, lfp: -0.32, rfp: -0.32, ks: 0.42 };
const POINT = {
  set: pose({ ...crouch, py: 0.6, pz: 0.12, sb: 0.5, hp: 0.5, ra: 0.06, rb: -0.04, re: 0.25, rw: 0.25, rq: 0, rc: 1.0, la: 0.7, lb: -0.25, le: 0.55, lq: 0.9 }),
  pre: pose({ ...crouch, py: 0.6, pz: 0.12, sb: 0.5, hp: 0.5, ra: 0.6, rb: -0.05, re: 0.12, rw: 0.15, rq: 0, rc: 1.0, la: 0.72, lb: -0.25, le: 0.55, lq: 0.9 }),
  back: pose({ ...crouch, py: 0.61, pz: 0.12, sb: 0.47, hp: 0.47, st: -0.2, ra: -0.9, rb: -0.05, re: 0.06, rw: 0.38, rq: 0, rc: 1.0, la: 0.8, lb: -0.25, le: 0.5, lq: 0.9 }),
  release: pose({ ...crouch, py: 0.6, pz: 0.11, sb: 0.5, hp: 0.5, st: 0.05, rb: -0.06, re: 0.05, rw: -0.05, rq: 0, rc: 0.9, la: 0.78, lb: -0.25, le: 0.5, lq: 0.9 }),
  follow: pose({ ...crouch, py: 0.66, pz: 0.07, sb: 0.4, hp: 0.42, st: 0.14, ra: 2.0, rb: 0.08, re: 0.04, rw: -0.45, rq: 0, rc: 0.12, la: 0.5, lb: -0.3, le: 0.5, lq: 0.9 }),
  watch: pose({ ...crouch, lfp: -0.15, rfp: -0.2, py: 0.68, pz: 0.07, sb: 0.36, hp: 0.4, st: 0.05, ra: 0.85, rb: 0.1, re: 0.45, rw: 0, rq: -0.6, rc: 0.4, la: 0.35, lb: -0.2, le: 0.75, lq: 1.1 })
};
// Shooting: standing, feet close, then a step forward with the left foot as the arm swings long and
// straight; the rear heel lifts in the follow-through.
const stride = { lfs: -0.06, lff: 0.23, rfs: 0.09, rff: -0.02 };
const TIR = {
  set: pose({ py: 0.87, pz: 0.02, sb: 0.2, hp: 0.2, ra: 0.06, rb: -0.05, re: 0.18, rw: 0.15, rq: 0, rc: 1.0, la: 0.3, lb: -0.3, le: 0.5, lq: 0.9, lfs: -0.07, lff: 0.05, rfs: 0.085, rff: -0.02 }),
  pre: pose({ py: 0.86, pz: 0.02, sb: 0.2, hp: 0.2, ra: 0.75, rb: -0.05, re: 0.08, rw: 0.1, rq: 0, rc: 1.0, la: 0.25, lb: -0.3, le: 0.5, lq: 0.9, lfs: -0.07, lff: 0.05, rfs: 0.085, rff: -0.02 }),
  back: pose({ ...stride, py: 0.84, pz: 0.07, sb: 0.2, hp: 0.2, st: -0.35, ra: -1.5, rb: -0.05, re: 0.02, rw: 0.3, rq: 0, rc: 1.0, la: 0.55, lb: -0.4, le: 0.45, lq: 0.9 }),
  release: pose({ ...stride, py: 0.85, pz: -0.01, sb: 0.18, hp: 0.18, st: 0.05, rb: -0.06, re: 0.02, rw: -0.05, rq: 0, rc: 0.9, la: 0.25, lb: -0.4, le: 0.45, lq: 0.9 }),
  follow: pose({ ...stride, rfp: -0.6, py: 0.86, pz: -0.06, sb: 0.14, hp: 0.16, st: 0.28, ra: 2.45, rb: 0.1, re: 0.04, rw: -0.4, rq: 0, rc: 0.12, la: -0.4, lb: -0.35, le: 0.35, lq: 0.9 }),
  watch: pose({ ...stride, rfp: -0.3, py: 0.87, pz: -0.03, sb: 0.12, hp: 0.12, st: 0.08, ra: 0.9, rb: 0.1, re: 0.45, rw: 0, rq: -0.6, rc: 0.4, la: 0.05, lb: -0.2, le: 0.45, lq: 1.2 })
};
// His reactions once everything has stopped: readable from far.
const REACT = {
  good: pose({ sb: 0.04, hp: 0.22, ra: 2.55, rb: 0.3, re: 1.7, rw: 0, rq: -1.3, rc: 1.5, la: 0.15, le: 0.45, lfs: -0.08, lff: 0.04, rfs: 0.09, rff: -0.02 }),
  bad: pose({ sb: 0.08, sh: 0.05, hp: 0.04, hr: 0.18, ra: 0.42, rb: 0.5, re: 1.45, rw: -0.1, rq: 2.9, rc: 0.15, la: 0.42, lb: -0.5, le: 1.45, lw: -0.1, lq: -2.9, lc: 0.15, lfs: -0.08, lff: 0.04, rfs: 0.09, rff: -0.02 }),
  ok: pose({ sb: 0.08, hp: 0.06, ra: 0.25, rb: 0.08, re: 0.9, rq: -1.0, rc: 0.4, la: 0.06, le: 0.35, lfs: -0.08, lff: 0.04, rfs: 0.09, rff: -0.02 })
};
// Groups of joints and how far each runs ahead (+) or behind (-) the timeline, in seconds.
const GROUPS = [
  { shift: 0.08, names: ['hp', 'hy', 'hr'] },
  { shift: 0, names: ['sb', 'st', 'ss', 'sh'] },
  { shift: -0.04, names: ['px', 'py', 'pz'] },
  { shift: 0, names: ['ra', 'rb', 're', 'rw', 'rq', 'rc'] },
  { shift: -0.1, names: ['la', 'lb', 'le', 'lw', 'lq', 'lc'] },
  { shift: 0, names: ['lfs', 'lff', 'rfs', 'rff', 'lfp', 'rfp', 'ks'] }
];

// ---------- The skeleton ----------
// The joints of a pose: { root, pelvis, spine, neck, shR, elR, haR, shL, elL, haL, hipL, knL, anL, hipR,
// knR, anR, fR0..fR3, tR, fL0..fL3, tL }. A pose holds where he stands (x, z, h: engine metres and
// heading in radians, 0 down the terrain), the numbers above, and each foot on the ground:
// { x, z, h, lift, pitch } in engine metres, pitch negative for a heel up, positive for a toe up.
export const FINGERS = [
  { x: -0.02, len: 0.048 },
  { x: -0.005, len: 0.052 },
  { x: 0.01, len: 0.049 },
  { x: 0.024, len: 0.04 }
];
export function skeleton(p) {
  const B = BODY;
  const root = mul(tr(p.x, 0, -p.z), ry(-p.h));
  const pelvis = mul(root, tr(p.px, p.py, p.pz));
  const spine = mul(pelvis, tr(0, B.waist, 0), ry(p.st), rx(-p.sb), rz(p.ss));
  const neck = mul(spine, tr(0, B.neck, 0.012), ry(p.hy), rx(p.hp), rz(p.hr));
  const J = { root, pelvis, spine, neck };
  const arm = (s, side, a, b, e, w, q, c) => {
    const sh = mul(spine, tr(side * B.shoulder[0], B.shoulder[1] + p.sh, 0.005), rx(a), rz(side * b));
    const el = mul(sh, tr(0, -B.upper, 0), rx(e), ry(q));
    const ha = mul(el, tr(0, -B.fore, 0), rx(w));
    Object.assign(J, { ['sh' + s]: sh, ['el' + s]: el, ['ha' + s]: ha });
    // The fingers bend towards the palm (+z); the thumb sits on the side towards the body.
    FINGERS.forEach((f, i) => (J['f' + s + i] = mul(ha, tr(side * f.x, -0.088, 0.004), rz(side * (i - 1.5) * -0.05), rx(-c * 1.3))));
    J['t' + s] = mul(ha, tr(side * -0.03, -0.035, 0.012), rz(side * 0.75), rx(-0.2 - c * 0.7));
  };
  arm('R', 1, p.ra, p.rb, p.re, p.rw, p.rq, p.rc);
  arm('L', -1, p.la, p.lb, p.le, p.lw, p.lq, p.lc);
  // The legs reach each ankle: two bones in the plane of the leg, the knee forward, the shoe flat on the
  // gravel and turned its own way, the heel lifted about the ball of the foot or the toe about the heel.
  const leg = (side, f) => {
    // The leg bends in a plane turned out by the spread of the knees.
    const spread = -side * p.ks;
    const hip = mul(pelvis, tr(side * B.hip, 0, 0), ry(spread));
    const up = f.pitch < 0 ? Math.sin(-f.pitch) * 0.11 : Math.sin(f.pitch) * 0.05;
    const back = f.pitch < 0 ? 0.11 * (1 - Math.cos(f.pitch)) : -0.05 * (1 - Math.cos(f.pitch));
    const fwd = [Math.sin(f.h), Math.cos(f.h)];
    const ankle = three([f.x - fwd[0] * back, B.ankle + up + f.lift, f.z - fwd[1] * back]);
    const at = apply(hip, [0, 0, 0]);
    const d = into(hip, [ankle[0] - at[0], ankle[1] - at[1], ankle[2] - at[2]]);
    const L1 = B.thigh,
      L2 = B.shin;
    const dist = clamp(Math.hypot(d[0], d[1], d[2]), 0.25, L1 + L2 - 1e-4);
    const k = Math.PI - Math.acos(clamp((L1 * L1 + L2 * L2 - dist * dist) / (2 * L1 * L2), -1, 1));
    const al = Math.atan2(L2 * Math.sin(k), L1 + L2 * Math.cos(k));
    const a = al + Math.asin(clamp(-d[2] / dist, -1, 1));
    const c = Math.atan2(d[0], -d[1]);
    const thigh = mul(hip, rz(c), rx(a));
    const knee = mul(thigh, tr(0, -L1, 0), rx(-k));
    const foot = mul(knee, tr(0, -L2, 0), rx(k - a), rz(-c), ry(-spread - wrap(f.h - p.h) + side * -0.16), rx(f.pitch));
    return [thigh, knee, foot];
  };
  [J.hipL, J.knL, J.anL] = leg(-1, p.feet.l);
  [J.hipR, J.knR, J.anR] = leg(1, p.feet.r);
  return J;
}
// The centre of what he holds in his right hand, in engine metres.
export function gripOf(p, J = skeleton(p)) {
  return three(apply(J.haR, BODY.grip));
}
// The middle of his head, in engine metres.
export const HEAD = [0, 0.125, -0.02];
export function headOf(p, J = skeleton(p)) {
  return three(apply(J.neck, HEAD));
}

// ---------- The timing ----------
// A track of keyed poses: a cubic through each key, its speed the slope between its neighbours, zero at a
// key that holds, or set by hand (the arm at the release). Each group of joints reads it at its own shift.
function keyed(keys) {
  const speed = (i, name) => {
    const k = keys[i];
    if (k.v && name in k.v) return k.v[name];
    if (k.hold || i === 0 || i === keys.length - 1) return 0;
    return (keys[i + 1].pose[name] - keys[i - 1].pose[name]) / (keys[i + 1].t - keys[i - 1].t);
  };
  const one = (t, names, out) => {
    if (t <= keys[0].t) {
      for (const n of names) out[n] = keys[0].pose[n];
      return;
    }
    if (t >= keys.at(-1).t) {
      for (const n of names) out[n] = keys.at(-1).pose[n];
      return;
    }
    let i = 0;
    while (keys[i + 1].t < t) i++;
    const a = keys[i],
      b = keys[i + 1],
      d = b.t - a.t,
      u = (t - a.t) / d;
    const h00 = 2 * u ** 3 - 3 * u ** 2 + 1,
      h10 = u ** 3 - 2 * u ** 2 + u,
      h01 = -2 * u ** 3 + 3 * u ** 2,
      h11 = u ** 3 - u ** 2;
    for (const n of names) out[n] = h00 * a.pose[n] + h10 * d * speed(i, n) + h01 * b.pose[n] + h11 * d * speed(i + 1, n);
  };
  return (t, shifted = true) => {
    const out = {};
    for (const g of GROUPS) one(t + (shifted ? g.shift : 0), g.names, out);
    return out;
  };
}
// A heading that holds at each key and turns smoothly between them: [[t, h], ...].
function headings(list) {
  for (let i = 1; i < list.length; i++) list[i][1] = list[i - 1][1] + wrap(list[i][1] - list[i - 1][1]);
  return (t) => {
    if (t <= list[0][0]) return list[0][1];
    for (let i = 1; i < list.length; i++) if (t < list[i][0]) return list[i - 1][1] + (list[i][1] - list[i - 1][1]) * smooth((t - list[i - 1][0]) / (list[i][0] - list[i - 1][0]));
    return list.at(-1)[1];
  };
}
// The feet over a list of steps { side, t0, t1, to: { x, z, h } }: a foot rolls off its toes as it lifts,
// swings with its toe up, lands on its heel and rolls down flat.
function stepper(start, steps) {
  const bySide = { l: steps.filter((s) => s.side === 'l'), r: steps.filter((s) => s.side === 'r') };
  return (t) => {
    const feet = {};
    let swing = null;
    for (const side of ['l', 'r']) {
      const list = bySide[side];
      let from = start[side],
        f = null;
      for (const s of list) {
        if (t >= s.t1) {
          from = s.to;
          continue;
        }
        if (t > s.t0) {
          const u = (t - s.t0) / (s.t1 - s.t0),
            k = smooth(u);
          f = {
            x: from.x + (s.to.x - from.x) * k,
            z: from.z + (s.to.z - from.z) * k,
            h: from.h + wrap(s.to.h - from.h) * k,
            lift: (s.lift ?? 0.06) * Math.sin(Math.PI * u) ** 0.8,
            pitch: -0.5 * (1 - smooth(u / 0.35)) + 0.28 * smooth((u - 0.55) / 0.35) * (1 - smooth((u - 0.92) / 0.08))
          };
          swing = { side, u, s };
        }
        break;
      }
      if (!f) {
        // Planted: the toe comes down after the heel lands, the heel lifts before the foot leaves.
        const landed = list.filter((s) => s.t1 <= t).at(-1),
          next = list.find((s) => s.t0 >= t);
        let pitch = 0;
        if (landed && t - landed.t1 < 0.14) pitch += 0.28 * (1 - smooth((t - landed.t1) / 0.14)) * (landed.lift ?? 0.06) / 0.06;
        if (next && next.t0 - t < 0.18) pitch -= 0.5 * smooth(1 - (next.t0 - t) / 0.18) * (next.lift ?? 0.06) / 0.06;
        f = { x: from.x, z: from.z, h: from.h, lift: 0, pitch };
      }
      feet[side] = f;
    }
    return { feet, swing };
  };
}
// Where the feet of a pose stand, in engine metres, for him at x, z, heading h.
function feetAt(q, x, z, h) {
  const f = [Math.sin(h), Math.cos(h)],
    r = [Math.cos(h), -Math.sin(h)];
  const at = (s, w) => ({ x: x + r[0] * s + f[0] * w, z: z + r[1] * s + f[1] * w, h, lift: 0, pitch: 0 });
  return { l: { ...at(q.lfs, q.lff), pitch: q.lfp }, r: { ...at(q.rfs, q.rff), pitch: q.rfp } };
}
// The footsteps of a straight walk of n steps from one stance to another, starting with the first foot.
function walkSteps(from, to, t0, d, n, hWalk, first = 'r') {
  const steps = [],
    r = [Math.cos(hWalk), -Math.sin(hWalk)];
  for (let i = 0; i < n; i++) {
    const side = (i % 2 === 0) === (first === 'r') ? 'r' : 'l',
      s = side === 'r' ? 1 : -1;
    const f = Math.min(1, (i + 1) / (n - 1));
    let target;
    if (i >= n - 2) target = to[side];
    else {
      const cx = from.x + (to.x - from.x) * f,
        cz = from.z + (to.z - from.z) * f;
      target = { x: cx + r[0] * s * 0.085, z: cz + r[1] * s * 0.085, h: hWalk };
    }
    steps.push({ side, t0: t0 + i * d, t1: t0 + (i + 1) * d + 0.04, to: target });
  }
  return steps;
}

// Where he waits, at the side of the terrain behind the circle on the left, out of the frame of the aim;
// and where he goes after his throw, along the left board, away from the camera walking up to the jeu.
export const WINGS = { x: -1.3, z: -0.55 };
export const EXIT = { x: -1.65, z: 0.55 };
// The times of his throw, from his first step to the release, in seconds.
export const TIMES = { walk: 1.8, settle: 0.65, look: 0.95, set: 0.65, pre: 0.32, back: 0.45, forward: 0.3 };
export const INTRO = Object.values(TIMES).reduce((a, b) => a + b, 0);
// He starts walking this long after the camera starts to step back.
export const CUE = 0.9;
const STEP_T = TIMES.walk / 4;

// The whole throw. style: the style of the throw ('tir' stands, every other crouches); release: [x, y, z]
// where the physics starts; heading: the way the boule leaves; lead and end: the times in the camera's plan
// when the physics starts and when everything has stopped; look: [x, y, z] he looks at before he throws;
// outcome: 'good', 'bad' or 'ok'; path(tp): where the boule is, tp seconds into the physics, for his eyes.
// Returns { offset, release, react, leave, root, at(t) }: the camera's plan runs offset seconds behind
// the animation, so the physics starts at release = offset + lead.
export function choreography({ style, release, heading, lead, end, look, outcome = 'ok', path = null }) {
  const S = style === 'tir' ? TIR : POINT;
  const T = TIMES;
  const W0 = Math.max(0, lead - INTRO),
    A = W0 + T.walk,
    tSettle = A + T.settle,
    tLook = tSettle + T.look,
    tSet = tLook + T.set,
    tPre = tSet + T.pre,
    tBack = tPre + T.back,
    R = tBack + T.forward;
  const offset = R - lead;
  const physEnd = offset + end;
  const tReact = Math.max(R + 1.7, physEnd - 0.45);
  const react = REACT[outcome] ?? REACT.ok;
  const tLeave = tReact + 1.15;
  const release_ = { ...S.release, ra: 1 };
  const keys = [
    { t: 0, pose: STAND, hold: true },
    { t: A, pose: STAND, hold: true },
    { t: tSettle, pose: STAND, hold: true },
    { t: tSettle + 0.45, pose: WEIGH },
    { t: tLook, pose: WEIGH, hold: true },
    { t: tSet, pose: S.set, hold: true },
    { t: tPre, pose: S.pre },
    { t: tBack, pose: S.back, hold: true },
    // Through the bottom of the pendulum fastest, the wrist flicking as it lets go.
    { t: R, pose: release_, v: { ra: 6.5, rw: -4, st: 0.8, rc: -2 } },
    { t: R + 0.42, pose: S.follow, hold: true },
    { t: R + 1.0, pose: S.follow, hold: true },
    { t: R + 1.6, pose: S.watch, hold: true },
    { t: tReact, pose: S.watch, hold: true },
    { t: tReact + 0.4, pose: react, hold: true },
    { t: tReact + 1.0, pose: react, hold: true },
    { t: tLeave, pose: EMPTY, hold: true },
    { t: tLeave + 3, pose: EMPTY, hold: true }
  ];
  const track = keyed(keys);
  // The arm at the release: the swing that brings the boule to the height of the physics, with every
  // other joint as the track has it then.
  const rel = { ...track(R), x: 0, z: 0, h: heading };
  let lo = -0.6,
    hi = 2.2;
  for (let i = 0; i < 60; i++) {
    const mid = (lo + hi) / 2;
    rel.ra = mid;
    rel.feet = feetAt(rel, 0, 0, heading);
    if (gripOf(rel)[1] < release[1]) lo = mid;
    else hi = mid;
  }
  release_.ra = rel.ra;
  rel.feet = feetAt(rel, 0, 0, heading);
  const g = gripOf(rel);
  // Where he stands: so that his hand is exactly where the boule leaves.
  const x = release[0] - g[0],
    z = release[2] - g[2];
  const stanceOf = (q, h = heading) => feetAt(q, x, z, h);
  const lookH = (p, q) => Math.atan2(q[0] - p.x, q[2] - p.z);
  // The walk in: he turns from the jeu to the circle, walks, arrives still half turned, then turns to his
  // line with two small steps, his head first.
  const hWait = lookH(WINGS, look),
    hWalk = Math.atan2(x - WINGS.x, z - WINGS.z),
    hArrive = heading + wrap(hWalk - heading) * 0.45;
  const waitFeet = feetAt(STAND, WINGS.x, WINGS.z, hWait);
  const arrive = feetAt(STAND, x, z, hArrive),
    settled = stanceOf(STAND);
  const stepsIn = [
    ...walkSteps({ ...WINGS }, { x, z, ...arrive }, W0, STEP_T, 4, hWalk),
    { side: 'r', t0: A + 0.05, t1: A + 0.38, to: settled.r, lift: 0.03 },
    { side: 'l', t0: A + 0.3, t1: A + 0.62, to: settled.l, lift: 0.03 }
  ];
  const feetIn = stepper(waitFeet, stepsIn);
  const hIn = headings([
    [W0 - 0.1, hWait],
    [W0 + 0.35, hWalk],
    [A - 0.45, hWalk],
    [A + 0.05, hArrive],
    [A + 0.6, heading]
  ]);
  // The walk out: his head turns to the side, then his shoulders; a pivot step, three steps, and a last
  // step that turns him to face the jeu again.
  const L0 = tLeave + 0.15,
    D = 0.47,
    hOut = Math.atan2(EXIT.x - x, EXIT.z - z),
    hEnd = lookH(EXIT, look);
  const endFeet = feetAt(STAND, EXIT.x, EXIT.z, hEnd);
  const fromFeet = stanceOf(STAND);
  const stepsOut = [{ side: 'r', t0: L0, t1: L0 + 0.4, to: feetAt(STAND, x, z, hOut).r, lift: 0.035 }, ...walkSteps({ x, z }, { x: EXIT.x, z: EXIT.z, ...endFeet }, L0 + 0.4, D, 4, hOut, 'l')];
  const feetOut = stepper(fromFeet, stepsOut);
  const L1 = L0 + 0.4 + 4 * D;
  const hLeave = headings([
    [L0 - 0.05, heading],
    [L0 + 0.5, hOut],
    [L1 - 0.55, hOut],
    [L1, hEnd]
  ]);
  const walkPos = (t, a, b, t0, t1) => {
    const k = smooth((t - t0) / (t1 - t0));
    return { x: a.x + (b.x - a.x) * k, z: a.z + (b.z - a.z) * k };
  };
  // His eyes, and how much each target holds them.
  const circle = [x, 0.2, z];
  const exit = [EXIT.x - 0.3, 0.3, EXIT.z + 0.6];
  const lookAt = (q, target, w) => {
    if (w <= 0.001) return;
    const J = skeleton(q);
    const at = apply(J.neck, [0, 0.125, 0]);
    const p = three(target);
    const base = mul(J.spine, tr(0, BODY.neck, 0.012));
    const d = into(base, [p[0] - at[0], p[1] - at[1], p[2] - at[2]]);
    const yaw = clamp(Math.atan2(-d[0], -d[2]), -1.1, 1.1),
      pitch = clamp(Math.atan2(d[1], Math.hypot(d[0], d[2])), -0.7, 0.9);
    q.hy += (yaw - q.hy) * w;
    q.hp += (pitch - q.hp) * w;
  };
  // How far to the right of his hips a target lies, for the shoulders that follow the head.
  const rootAt = (t) => {
    if (t < A) return { ...(t < W0 ? WINGS : walkPos(t, WINGS, { x, z }, W0, A)), h: hIn(t) };
    if (t < L0 + 0.4) return { x, z, h: t < tLeave ? hIn(t) : hLeave(t) };
    return { ...walkPos(t, { x, z }, EXIT, L0 + 0.4, L1), h: hLeave(t) };
  };
  const eyes = (t) => {
    const list = [
      [look, 1 - smooth((t - W0 + 0.25) / 0.3)],
      [circle, bump(t, W0 - 0.25, W0 + 0.05, A - 0.35, A - 0.05)],
      [look, bump(t, A - 0.3, A, tSet - 0.25, tSet + 0.1)],
      [exit, bump(t, tLeave - 0.1, tLeave + 0.25, L1 - 0.6, L1 - 0.2)],
      [look, smooth((t - L1 + 0.5) / 0.4)]
    ];
    if (path) list.push([path(t - R), bump(t, R + 0.15, R + 0.45, tReact + 0.1, tReact + 0.4)]);
    return list;
  };
  const twistTo = (t) => {
    const r = rootAt(t);
    let s = 0;
    for (const [target, w] of eyes(t)) if (w > 0) s += w * clamp(wrap(Math.atan2(target[0] - r.x, target[2] - r.z) - r.h), -0.9, 0.9);
    return s;
  };
  const shown = L1 + 10;
  function at(t) {
    const q = track(t);
    Object.assign(q, rootAt(t));
    const walking = t < A + 0.65 || t > tLeave + 0.2;
    if (walking) {
      const { feet, swing } = t < tSettle ? feetIn(t) : feetOut(t);
      q.feet = feet;
      // The body bobs, lowest as a heel lands, and sways over the foot that bears it; the arms swing
      // against the legs, a little late, the shoulders turning against the hips.
      const moving = t < A ? bump(t, W0, W0 + 0.3, A - 0.3, A + 0.1) : bump(t, L0 + 0.3, L0 + 0.6, L1 - 0.3, L1);
      if (swing) {
        const s = swing.side === 'r' ? 1 : -1;
        q.py += -0.022 * (1 - Math.sin(Math.PI * swing.u)) * moving;
        q.px += -0.016 * s * Math.sin(Math.PI * swing.u) * moving;
      }
      const lagged = (t - 0.08 - (t < A ? W0 : L0 + 0.4)) / (t < A ? STEP_T : D);
      const arm = Math.sin(Math.PI * lagged) * moving;
      q.ra -= 0.2 * arm;
      q.re += 0.12 * Math.max(0, arm);
      q.la += 0.3 * arm;
      q.le += 0.15 * Math.max(0, arm);
      q.st -= 0.07 * arm;
    } else {
      q.feet = stanceOf(q);
      // A foot that moves between two stances lifts a little on the way.
      const a = track(t - 0.03),
        b = track(t + 0.03);
      for (const [side, s, f] of [
        ['l', 'lfs', 'lff'],
        ['r', 'rfs', 'rff']
      ])
        q.feet[side].lift = Math.min(0.05, (Math.hypot(b[s] - a[s], b[f] - a[f]) / 0.06) * 0.35);
    }
    // He settles into the circle: a small give at the knees.
    q.py -= 0.025 * bump(t, A - 0.1, A + 0.15, A + 0.3, A + 0.65);
    // He breathes, except around the swing.
    const calm = 1 - bump(t, tSet - 0.2, tSet + 0.1, R + 0.4, R + 0.8);
    q.sb += 0.012 * Math.sin((2 * Math.PI * t) / 3.4) * calm;
    q.sh += 0.005 * Math.sin((2 * Math.PI * t) / 3.4 - 0.6) * calm;
    // Weighing the boule: two small lifts of the palm.
    const wu = (t - tSettle - 0.35) / 0.7;
    if (wu > 0 && wu < 1) q.re += 0.2 * Math.sin(2 * Math.PI * 2 * wu) * Math.sin(Math.PI * wu);
    // The reactions: two pumps of the fist; a slow shake of the head under the shrug; a nod.
    const ru = (t - tReact - 0.3) / 0.8;
    if (ru > 0 && ru < 1) {
      const env = Math.sin(Math.PI * ru);
      if (outcome === 'good') {
        q.ra -= 0.22 * Math.sin(2 * Math.PI * 2 * ru) ** 2 * env;
        q.re += 0.25 * Math.sin(2 * Math.PI * 2 * ru) ** 2 * env;
        q.py += 0.012 * Math.sin(2 * Math.PI * 2 * ru) * env;
      } else if (outcome === 'bad') q.hy += 0.25 * Math.sin(2 * Math.PI * 1.5 * ru) * env;
      else q.hp -= 0.22 * Math.sin(2 * Math.PI * 2 * ru) ** 2 * env;
    }
    // The eyes lead; the shoulders follow a quarter second later, partly.
    for (const [target, w] of eyes(t)) lookAt(q, target, w);
    q.st -= 0.35 * twistTo(t - 0.22);
    q.shown = t < shown;
    q.held = t < R;
    return q;
  }
  return { offset, release: R, react: tReact, leave: L1, root: { x, z }, at };
}

// Marius's throw: where the boule leaves his hand and which way, what he looks at first (the cochonnet,
// or far down his line for the cochonnet itself), where the boule is for his eyes, and how he takes the
// result: a fist pump when his boule holds the point, a shrug when it is dead or far, else a nod.
export function castOf(sim, ids, k, style, plan, after) {
  const frames = sim.frames,
    f0 = frames[0].b[k],
    f1 = frames[Math.min(2, frames.length - 1)].b[k];
  const heading = Math.atan2(f1[0] - f0[0], f1[2] - f0[2]);
  const c = ids.indexOf(0);
  const look = c >= 0 && c !== k ? [frames[0].b[c][0], 0, frames[0].b[c][2]] : [f0[0] + Math.sin(heading) * 8, 0, f0[2] + Math.cos(heading) * 8];
  let outcome = 'ok';
  if (ids[k] !== 0) {
    const b = after.boules.find((x) => x.id === ids[k]),
      co = after.cochonnet;
    if (!b || b.dead || !co || co.dead) outcome = 'bad';
    else if (point(after).holder === 'cpu') outcome = 'good';
    else if (gap(b, co) > 0.5) outcome = 'bad';
  }
  const path = (tp) => {
    const p = frames[Math.max(0, Math.min(frames.length - 1, Math.round(tp * 60)))].b[k];
    return [p[0], p[1], p[2]];
  };
  return choreography({ style, release: [f0[0], f0[1], f0[2]], heading, lead: plan.lead, end: plan.end, look, outcome, path });
}
