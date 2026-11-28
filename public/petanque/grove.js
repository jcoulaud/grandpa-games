// Where the plane trees of the square stand and where their leaves hang, with no DOM and no Three.js, so the
// tests can check that no tree or leaf ever comes between the camera and the jeu.
// Engine axes: x across the terrain, y up, z from the circle towards the far board, in metres.
import { random } from './engine.js';

// A clump of leaves fades out as the camera comes near it: fully seen when its nearest edge is 3.5 m from
// the lens or more, gone at 2.5 m. The page draws by this rule and the tests check by it.
export const FADE = { near: 2.5, far: 3.5 };
// No leaf hangs over the terrain nearer than this to its middle line, nor lower than this (metres).
export const CLEAR = { x: 2.2, y: 2.6 };
// The sun, seen from the jeu: low in the west, behind him on the left.
const SUN = (() => {
  const v = [-0.62, 0.42, -0.66],
    l = Math.hypot(...v);
  return v.map((x) => x / l);
})();

// How much a clump shows from an eye [x, y, z]: 0 to 1.
export function leafAlpha(c, eye) {
  const edge = Math.hypot(c.x - eye[0], c.y - eye[1], c.z - eye[2]) - c.size / 2;
  const k = Math.min(1, Math.max(0, (edge - FADE.near) / (FADE.far - FADE.near)));
  return k * k * (3 - 2 * k);
}

// The grove: ten trees, five on each side of the terrain, each with a trunk, four limbs and a crown of
// clumps. trees: [{ x, z, s, turn, limbs: [{ a, lean, l }] }]; clumps: [{ x, y, z, size, light, phase, rot }].
export function grove(seed = 19) {
  const rnd = random(seed);
  const trees = [],
    clumps = [];
  const tree = (x, z, s) => {
    const t = { x, z, s, turn: rnd() * 6, limbs: [] };
    for (let k = 0; k < 4; k++) t.limbs.push({ a: (k / 4) * Math.PI * 2 + rnd() * 0.9, lean: 0.5 + rnd() * 0.3, l: (2.4 + rnd() * 0.8) * s });
    trees.push(t);
    // The crown: clumps in a wide dome, darker underneath and inside, sunlit on the west side.
    for (let i = 0; i < 56; i++) {
      const a = rnd() * Math.PI * 2,
        d = Math.sqrt(rnd());
      const px = Math.cos(a) * d * 3.8 * s,
        py = ((rnd() - 0.3) * 2.8 - d * d * 0.9) * s,
        pz = Math.sin(a) * d * 3.8 * s;
      const n = Math.hypot(px, py * 0.6, pz) || 1;
      const lightSide = 0.5 + 0.5 * ((px * SUN[0] + py * 0.6 * SUN[1] + pz * SUN[2]) / n);
      const height = Math.min(1, Math.max(0, py / (2.6 * s) + 0.45));
      const size = (1.5 + rnd() * 1.2) * s;
      const c = { x: x + px, y: 5.2 * s + py, z: z + pz, size, light: 0.42 + 0.38 * height * (0.55 + 0.45 * lightSide) + 0.1 * d, phase: rnd() * 6.28, rot: rnd() * 6.28 };
      // The crowns stay off the air over the terrain, where the camera travels.
      const side = Math.sign(c.x) || 1;
      if (Math.abs(c.x) - size / 2 < CLEAR.x) c.x = side * (CLEAR.x + size / 2);
      if (c.y - size / 2 < CLEAR.y) c.y = CLEAR.y + size / 2;
      clumps.push(c);
    }
  };
  for (const z of [-4.5, 1.5, 7.5, 13.5, 19.5]) {
    tree(-4.4 - rnd() * 0.6, z + rnd(), 1 + rnd() * 0.15);
    tree(4.4 + rnd() * 0.6, z + 2.5 + rnd(), 1 + rnd() * 0.15);
  }
  return { trees, clumps };
}
// The trunks and the benches, as upright cylinders { x, z, r, h }, for the tests.
export function props() {
  const { trees } = grove();
  return [...trees.map((t) => ({ x: t.x, z: t.z, r: 0.4 * t.s, h: 3.2 * t.s })), { x: -3.1, z: 4.2, r: 1, h: 0.95 }, { x: 3.2, z: 11.2, r: 1, h: 0.95 }];
}
