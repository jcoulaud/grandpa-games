// Marius at his throw: a small figure in 3D, posed and timed here with no DOM and no Three.js, so the tests
// can check every frame: the boule leaves his hand where and when the physics starts, his feet stay in the
// circle while it flies, and he has left the throwing line before the camera walks up to the jeu.
//
// He walks in from behind on the left, looks at the jeu and weighs the boule, crouches to point or stands to
// shoot, swings back and forward, lets go, follows through with his arm up and his weight forward, watches
// the boule with his head, reacts (a raised fist on a good point, a shrug on a bad one, a nod otherwise),
// then walks out to the left, off the line, before the camera leaves the circle.
//
// Where he stands is in engine metres (x across, z down the terrain). The joints are 4×4 matrices,
// column-major as Three.js reads them, in Three's axes: x right, y up, z = -engine z. Each joint turns in its
// parent's frame; the figure faces its own -z.

import { point, gap } from './engine.js';

// The body of an old man of 1.68 m with his beret. Lengths in metres.
export const BODY = { ankle: 0.075, shin: 0.41, thigh: 0.41, hip: 0.09, waist: 0.06, neck: 0.47, shoulder: [0.15, 0.405], upper: 0.28, fore: 0.25, grip: [0, -0.08, -0.012] };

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
// Engine to Three and back.
const three = (p) => [p[0], p[1], -p[2]];

// ---------- Poses ----------
// The numbers of a pose: the pelvis (p), the spine's bend forward, twist and side lean (sb, st, ss), the
// shoulders' shrug (sh), the head's pitch up, yaw to the left and roll (hp, hy, hr), each arm's swing
// forward, spread out and elbow (ra rb re, la lb le) and the wrists (rw lw), each foot across and forward of
// where he stands (lfs lff, rfs rff), and each heel lifted (lfp rfp, negative).
const STAND = { px: 0, py: 0.875, pz: 0, sb: 0.06, st: 0, ss: 0, sh: 0, hp: 0.02, hy: 0, hr: 0, ra: 0.06, rb: 0.04, re: 0.35, rw: 0, la: 0.04, lb: -0.05, le: 0.22, lw: 0, lfs: -0.09, lff: 0.02, rfs: 0.09, rff: -0.02, lfp: 0, rfp: 0 };
const KEYS = Object.keys(STAND);
const pose = (over) => ({ ...STAND, ...over });
// He weighs the boule in front of him and looks at the jeu.
const WEIGH = pose({ sb: 0.12, hp: 0.12, ra: 0.5, rb: 0, re: 1.45, rw: -0.25, la: 0.1, le: 0.35, lfs: -0.06, lff: 0.1, rfs: 0.1, rff: 0.03 });
// Pointing: a squat with the hips back, the free arm forward for balance.
const POINT = {
  set: pose({ py: 0.6, pz: 0.2, sb: 0.62, hp: 0.6, ra: 0.1, rb: -0.08, re: 0.4, la: 0.75, lb: -0.3, le: 0.55, lfs: -0.05, lff: 0.17, rfs: 0.09, rff: 0.1 }),
  back: pose({ py: 0.62, pz: 0.2, sb: 0.56, hp: 0.55, st: -0.25, ra: -0.95, rb: -0.08, re: 0.1, la: 0.85, lb: -0.3, le: 0.5, lfs: -0.05, lff: 0.17, rfs: 0.09, rff: 0.1 }),
  release: pose({ py: 0.6, pz: 0.18, sb: 0.6, hp: 0.6, st: 0.05, rb: -0.1, re: 0.08, la: 0.8, lb: -0.3, le: 0.5, lfs: -0.05, lff: 0.17, rfs: 0.09, rff: 0.1 }),
  follow: pose({ py: 0.7, pz: 0.1, sb: 0.42, hp: 0.45, st: 0.18, ra: 2.3, rb: 0.3, re: 0.1, rw: -0.2, la: 0.55, lb: -0.35, le: 0.5, lfs: -0.05, lff: 0.17, rfs: 0.09, rff: 0.1, rfp: -0.3 }),
  watch: pose({ py: 0.7, pz: 0.1, sb: 0.42, hp: 0.45, st: 0.08, ra: 1.75, rb: 0.32, re: 0.35, la: 0.45, lb: -0.3, le: 0.7, lfs: -0.05, lff: 0.17, rfs: 0.09, rff: 0.1, rfp: -0.15 })
};
// Shooting: standing, the left foot forward, a long swing and a high follow-through.
const TIR = {
  set: pose({ py: 0.86, pz: 0.02, sb: 0.14, hp: 0.14, ra: 0.1, rb: -0.08, re: 0.35, la: 0.4, lb: -0.35, le: 0.5, lfs: -0.05, lff: 0.22, rfs: 0.09, rff: 0.04 }),
  back: pose({ py: 0.85, pz: 0.06, sb: 0.12, hp: 0.12, st: -0.35, ra: -1.35, rb: -0.08, re: 0.06, la: 0.55, lb: -0.4, le: 0.45, lfs: -0.05, lff: 0.22, rfs: 0.09, rff: 0.04 }),
  release: pose({ py: 0.86, pz: -0.01, sb: 0.12, hp: 0.12, st: 0.05, rb: -0.1, re: 0.06, la: 0.3, lb: -0.4, le: 0.45, lfs: -0.05, lff: 0.22, rfs: 0.09, rff: 0.04 }),
  follow: pose({ py: 0.87, pz: -0.05, sb: 0.12, hp: 0.15, st: 0.28, ra: 2.35, rb: 0.25, re: 0.12, rw: -0.2, la: -0.45, lb: -0.35, le: 0.3, lfs: -0.05, lff: 0.22, rfs: 0.09, rff: 0.04, rfp: -0.55 }),
  watch: pose({ py: 0.87, pz: -0.03, sb: 0.1, hp: 0.1, st: 0.1, ra: 1.2, rb: 0.25, re: 0.5, la: 0.0, lb: -0.25, le: 0.4, lfs: -0.05, lff: 0.22, rfs: 0.09, rff: 0.04, rfp: -0.3 })
};
// His reactions once everything has stopped.
const REACT = {
  good: pose({ sb: 0.02, hp: 0.14, ra: 2.75, rb: 0.3, re: 1.25, rw: 0, la: 0.1, le: 0.3, lfs: -0.07, lff: 0.04, rfs: 0.09, rff: -0.03 }),
  bad: pose({ sb: 0.04, sh: 0.045, hp: 0.06, hr: 0.16, ra: 0.42, rb: 0.5, re: 1.5, la: 0.42, lb: -0.5, le: 1.5, lfs: -0.07, lff: 0.04, rfs: 0.09, rff: -0.03 }),
  ok: pose({ sb: 0.05, hp: 0.05, ra: 0.1, rb: 0.1, re: 0.5, la: 0.08, le: 0.35, lfs: -0.07, lff: 0.04, rfs: 0.09, rff: -0.03 })
};

// ---------- The skeleton ----------
// The joints of a pose: { root, pelvis, spine, neck, shR, elR, haR, shL, elL, haL, hipL, knL, anL, hipR,
// knR, anR }. A pose holds where he stands (x, z, h: engine metres and heading in radians, 0 down the
// terrain), the numbers above, and each foot on the ground: { x, z, h, lift, pitch } in engine metres.
export function skeleton(p) {
  const B = BODY;
  const root = mul(tr(p.x, 0, -p.z), ry(-p.h));
  const pelvis = mul(root, tr(p.px, p.py, p.pz));
  const spine = mul(pelvis, tr(0, B.waist, 0), ry(p.st), rx(-p.sb), rz(p.ss));
  const neck = mul(spine, tr(0, B.neck, 0.01), ry(p.hy), rx(p.hp), rz(p.hr));
  const arm = (side, a, b, e, w) => {
    const sh = mul(spine, tr(side * B.shoulder[0], B.shoulder[1] + p.sh, 0), rx(a), rz(side * b));
    const el = mul(sh, tr(0, -B.upper, 0), rx(e));
    const ha = mul(el, tr(0, -B.fore, 0), rx(w));
    return [sh, el, ha];
  };
  const [shR, elR, haR] = arm(1, p.ra, p.rb, p.re, p.rw);
  const [shL, elL, haL] = arm(-1, p.la, p.lb, p.le, p.lw);
  // The legs reach each ankle: two bones in the plane of the leg, the knee forward, the shoe flat on the
  // gravel and turned its own way, its heel lifted by pitch about the ball of the foot.
  const leg = (side, f) => {
    const hip = mul(pelvis, tr(side * B.hip, 0, 0));
    const lift = Math.sin(-Math.min(0, f.pitch)) * 0.11;
    const fwd = [Math.sin(f.h), Math.cos(f.h)];
    const ankle = three([f.x - fwd[0] * (0.11 * (1 - Math.cos(f.pitch))), B.ankle + lift + f.lift, f.z - fwd[1] * (0.11 * (1 - Math.cos(f.pitch)))]);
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
    const foot = mul(knee, tr(0, -L2, 0), rx(k - a), rz(-c), ry(-(f.h - p.h) + side * -0.18), rx(f.pitch));
    return [thigh, knee, foot];
  };
  const [hipL, knL, anL] = leg(-1, p.feet.l);
  const [hipR, knR, anR] = leg(1, p.feet.r);
  return { root, pelvis, spine, neck, shR, elR, haR, shL, elL, haL, hipL, knL, anL, hipR, knR, anR };
}
// The centre of what he holds in his right hand, in engine metres.
export function gripOf(p, J = skeleton(p)) {
  return three(apply(J.haR, BODY.grip));
}
// The middle of his head, in engine metres.
export function headOf(p, J = skeleton(p)) {
  return three(apply(J.neck, [0, 0.14, -0.01]));
}

// ---------- The timing ----------
// A track of keyed poses: a cubic through each key, its speed the slope between its neighbours, zero at a
// key that holds, or set by hand (the arm at the release).
function keyed(keys) {
  const speed = (i, name) => {
    const k = keys[i];
    if (k.v && name in k.v) return k.v[name];
    if (k.hold || i === 0 || i === keys.length - 1) return 0;
    return (keys[i + 1].pose[name] - keys[i - 1].pose[name]) / (keys[i + 1].t - keys[i - 1].t);
  };
  return (t) => {
    if (t <= keys[0].t) return { ...keys[0].pose };
    if (t >= keys.at(-1).t) return { ...keys.at(-1).pose };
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
    const out = {};
    for (const n of KEYS) out[n] = h00 * a.pose[n] + h10 * d * speed(i, n) + h01 * b.pose[n] + h11 * d * speed(i + 1, n);
    return out;
  };
}
// A short walk: n steps, the first with the right foot, each landing a little farther along, the last one
// closing beside the other. The body moves on smoothly between the feet and bobs at each step.
function walk({ t0, t1, from, to, n }) {
  const d = (t1 - t0) / n;
  const turn = ((to.h - from.h + 3 * Math.PI) % (2 * Math.PI)) - Math.PI;
  const plants = (side) => {
    const list = [{ ...from.feet[side], h: from.h }];
    for (let i = side === 'r' ? 0 : 1; i < n; i += 2) {
      const f = Math.min(1, (i + 1) / (n - 1));
      list.push({ x: from.feet[side].x + (to.feet[side].x - from.feet[side].x) * f, z: from.feet[side].z + (to.feet[side].z - from.feet[side].z) * f, h: from.h + turn * f });
    }
    return list;
  };
  const P = { l: plants('l'), r: plants('r') };
  return (t) => {
    const p = clamp((t - t0) / (t1 - t0), 0, 1);
    const s = p - Math.sin(2 * Math.PI * p) / (2 * Math.PI);
    // Before the walk starts the step count would go negative: hold the first step.
    const i = Math.max(0, Math.min(n - 1, Math.floor((t - t0) / d)));
    const u = clamp((t - t0 - i * d) / d, 0, 1);
    const feet = {};
    for (const side of ['l', 'r']) {
      const moving = (i % 2 === 0) === (side === 'r') && t > t0 && t < t1;
      const done = side === 'r' ? Math.ceil(i / 2) : Math.floor(i / 2);
      const list = P[side];
      const a = list[Math.min(done, list.length - 1)],
        b = list[Math.min(done + 1, list.length - 1)];
      const k = moving ? smooth(u) : 0;
      feet[side] = { x: a.x + (b.x - a.x) * k, z: a.z + (b.z - a.z) * k, h: a.h + (b.h - a.h) * k, lift: moving ? 0.07 * Math.sin(Math.PI * u) : 0, pitch: moving ? -0.35 * Math.max(0, 1 - u * 3) : 0 };
    }
    const going = t > t0 && t < t1;
    return {
      x: from.x + (to.x - from.x) * s,
      z: from.z + (to.z - from.z) * s,
      h: from.h + turn * smooth(p * 1.3 - 0.3),
      feet,
      // The arms swing against the legs; the body is lowest as a foot lands.
      swing: going ? Math.sin(Math.PI * ((t - t0) / d)) : 0,
      bob: going ? -0.022 * (1 - Math.sin(Math.PI * u)) : 0
    };
  };
}
// Where the feet of a pose stand, in engine metres, for him at x, z, heading h.
function feetAt(q, x, z, h) {
  const f = [Math.sin(h), Math.cos(h)],
    r = [Math.cos(h), -Math.sin(h)];
  const at = (s, w) => ({ x: x + r[0] * s + f[0] * w, z: z + r[1] * s + f[1] * w, h, lift: 0, pitch: 0 });
  return { l: { ...at(q.lfs, q.lff), pitch: q.lfp }, r: { ...at(q.rfs, q.rff), pitch: q.rfp } };
}

// Where he comes from and goes to, behind the circle on the left, out of the frame of the aim.
export const WINGS = { x: -1.45, z: -0.75 };
// The times of his throw, in seconds from the start of the scene's animation.
export const WALK_IN = 2.1;
export const TIMES = { settle: 0.35, look: 1.15, set: 0.7, back: 0.6, forward: 0.33, follow: 0.45 };

// The whole throw. style: the style of the throw ('tir' stands, every other crouches); release: [x, y, z]
// where the physics starts; heading: the way the boule leaves; lead and end: the times in the camera's plan
// when the physics starts and when everything has stopped; look: [x, y, z] he looks at before he throws;
// outcome: 'good', 'bad' or 'ok'; path(tp): where the boule is, tp seconds into the physics, for his eyes.
// Returns { offset, release, react, leave, root, at(t) }: the
// camera's plan runs offset seconds behind the animation, so the physics starts at release = offset + lead.
export function choreography({ style, release, heading, lead, end, look, outcome = 'ok', path = null }) {
  const S = style === 'tir' ? TIR : POINT;
  const T = TIMES;
  const tSettle = WALK_IN + T.settle,
    tLook = tSettle + T.look,
    tSet = tLook + T.set,
    tBack = tSet + T.back,
    R = tBack + T.forward;
  const offset = R - lead;
  // The arm at the release: the swing that brings the boule to the height of the physics.
  const rel = { ...S.release, x: 0, z: 0, h: heading };
  let lo = -0.6,
    hi = 2.0;
  for (let i = 0; i < 50; i++) {
    const mid = (lo + hi) / 2;
    rel.ra = mid;
    rel.feet = feetAt(rel, 0, 0, heading);
    if (gripOf(rel)[1] < release[1]) lo = mid;
    else hi = mid;
  }
  rel.ra = (lo + hi) / 2;
  rel.feet = feetAt(rel, 0, 0, heading);
  const g = gripOf(rel);
  // Where he stands: so that his hand is exactly where the boule leaves.
  const x = release[0] - g[0],
    z = release[2] - g[2];
  const release_ = { ...S.release, ra: rel.ra };
  const physEnd = offset + end;
  const tReact = Math.max(R + 1.3, physEnd - 0.35);
  const react = REACT[outcome] ?? REACT.ok;
  const tLeave = Math.max(tReact + 1.05, physEnd + 0.55);
  const leaveDur = 1.45;
  const keys = [
    { t: 0, pose: STAND, hold: true },
    { t: WALK_IN, pose: STAND, hold: true },
    { t: tSettle, pose: WEIGH },
    { t: tLook - 0.1, pose: WEIGH, hold: true },
    { t: tSet, pose: S.set, hold: true },
    { t: tBack, pose: S.back, hold: true },
    // The arm comes through fastest as it lets go, then slows to the top of the follow-through.
    { t: R, pose: release_, v: { ra: 6.5, st: 0.9 } },
    { t: R + T.follow, pose: S.follow },
    { t: R + 1.15, pose: S.watch, hold: true },
    { t: tReact, pose: S.watch, hold: true },
    { t: tReact + 0.4, pose: react, hold: true },
    { t: tReact + 0.9, pose: react, hold: true },
    { t: tLeave, pose: STAND, hold: true },
    { t: tLeave + leaveDur, pose: STAND, hold: true }
  ];
  const track = keyed(keys);
  // The walks in and out, from and to the wings.
  const inStart = { x: WINGS.x, z: WINGS.z, h: Math.atan2(x - WINGS.x, z - WINGS.z) };
  inStart.feet = feetAt(STAND, inStart.x, inStart.z, inStart.h);
  const inEnd = { x, z, h: heading, feet: feetAt(STAND, x, z, heading) };
  const walkIn = walk({ t0: 0, t1: WALK_IN, from: inStart, to: inEnd, n: 5 });
  // The feet move from where he stands into the stance of the throw, a short step each, then back.
  const stanceOf = (q) => feetAt(q, x, z, heading);
  const outH = Math.atan2(WINGS.x - x, WINGS.z - z);
  const outFrom = { x, z, h: heading, feet: stanceOf(STAND) };
  const outTo = { x: WINGS.x, z: WINGS.z, h: outH, feet: feetAt(STAND, WINGS.x, WINGS.z, outH) };
  const walkOut = walk({ t0: tLeave + 0.05, t1: tLeave + 0.05 + leaveDur, from: outFrom, to: outTo, n: 4 });
  // His eyes: the jeu before he throws, the boule while it goes, then ahead again.
  const lookAt = (q, target, w) => {
    if (w <= 0) return;
    const J = skeleton(q);
    const at = apply(J.neck, [0, 0.14, 0]);
    const p = three(target);
    // The direction in the frame of the neck as it stands with no turn of its own.
    const base = mul(J.spine, tr(0, BODY.neck, 0.01));
    const d = into(base, [p[0] - at[0], p[1] - at[1], p[2] - at[2]]);
    const yaw = clamp(Math.atan2(-d[0], -d[2]), -1.0, 1.0),
      pitch = clamp(Math.atan2(d[1], Math.hypot(d[0], d[2])), -0.6, 0.9);
    q.hy += (yaw - q.hy) * w;
    q.hp += (pitch - q.hp) * w;
  };
  const leave = tLeave + 0.05 + leaveDur;
  function at(t) {
    const q = track(t);
    if (t < WALK_IN) {
      const w = walkIn(t);
      Object.assign(q, { x: w.x, z: w.z, h: w.h, feet: w.feet });
      q.py += w.bob;
      q.ra += 0.12 * w.swing;
      q.la -= 0.28 * w.swing;
      q.st += 0.06 * w.swing;
      // He glances at the jeu as he comes.
      q.hy += 0.25 * smooth((t - 1.2) / 0.8);
    } else if (t > tLeave + 0.05) {
      const w = walkOut(t);
      Object.assign(q, { x: w.x, z: w.z, h: w.h, feet: w.feet });
      q.py += w.bob;
      q.ra += 0.25 * w.swing;
      q.la -= 0.25 * w.swing;
    } else {
      Object.assign(q, { x, z, h: heading });
      // A foot that moves between two stances lifts a little on the way.
      q.feet = stanceOf(q);
      const a = track(t - 0.03),
        b = track(t + 0.03);
      for (const [side, s, f] of [['l', 'lfs', 'lff'], ['r', 'rfs', 'rff']]) q.feet[side].lift = Math.min(0.05, (Math.hypot(b[s] - a[s], b[f] - a[f]) / 0.06) * 0.3);
    }
    // Weighing the boule: two small bounces of the hand.
    const wu = (t - tSettle - 0.1) / 0.8;
    if (wu > 0 && wu < 1) q.re += 0.22 * Math.sin(2 * Math.PI * 2 * wu) * Math.sin(Math.PI * wu);
    // The reactions: a nod, or a slow shake of the head under the shrug.
    const ru = (t - tReact - 0.25) / 0.75;
    if (ru > 0 && ru < 1) {
      if (outcome === 'bad') q.hy += 0.22 * Math.sin(2 * Math.PI * 1.5 * ru) * Math.sin(Math.PI * ru);
      else q.hp -= 0.2 * Math.sin(2 * Math.PI * 2 * ru) ** 2 * Math.sin(Math.PI * ru);
    }
    // The eyes.
    const lookW = smooth((t - WALK_IN) / 0.4) * (1 - smooth((t - tLook + 0.1) / 0.4));
    lookAt(q, look, lookW);
    if (path) {
      const tp = t - R;
      const w = smooth((tp - 0.15) / 0.35) * (1 - smooth((t - tReact) / 0.4));
      if (w > 0) lookAt(q, path(tp), w);
    }
    q.shown = t < leave + 0.6;
    q.held = t < R;
    return q;
  }
  return { offset, release: R, react: tReact, leave, root: { x, z }, at };
}

// Marius's throw: where the boule leaves his hand and which way, what he looks at first (the cochonnet,
// or far down his line for the cochonnet itself), where the boule is for his eyes, and how he takes the
// result: a raised fist when his boule holds the point, a shrug when it is dead or far, else a nod.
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
