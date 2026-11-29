// The 3D view of the boulodrome: a gravel terrain between oak boards on a village square in Provence, under
// plane trees, at the golden hour of a summer evening. Three.js 0.160.1, kept in lib/three/. The engine
// measures z away from the circle; Three.js sees the terrain along negative Z.
//
// The look: an illustrated, painted Provence, like the three paintings of the village around the square.
// The gravel, the bark, the oak and the leaves are painted textures (GPT Image); the boules are real
// polished steel and bronze, the cochonnet varnished red wood, so they stand out from the painted world.
//
// Light enough for a laptop: one sun with a small shadow map that covers only the boules near the jeu,
// the shade of the trees as one texture over the ground, the leaves as camera-facing clumps in one draw,
// and a frame drawn only while something moves (plus a breeze at 12 frames a second for a minute after
// each action). When frames come too slowly, the breeze stops, then the shadow map, then the pixel ratio.
import * as T from '../lib/three/three.module.min.js';
import { R, RC, HALF, END, BACK, random } from './engine.js';
import * as D from './director.js';
import * as Mar from './marius.js';
import { grove, FADE } from './grove.js';

const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const v = (x, y, z) => new T.Vector3(x, y, -z);
const vA = (p) => new T.Vector3(p[0], p[1], -p[2]);
// His colour and Marius's, as on the card beside the terrain.
export const COLOURS = { you: '#2f6fd6', cpu: '#c4502e' };
// Where the sun stands, seen from the jeu: low in the west, behind him on the left, as in the paintings.
// Its shadows fall to the right and away from him, and it lights the side of each boule he sees.
const SUN = new T.Vector3(-0.62, 0.42, -0.66).normalize();
const SHADOW = { x: -SUN.x / Math.hypot(SUN.x, SUN.z), z: -SUN.z / Math.hypot(SUN.x, SUN.z), k: Math.hypot(SUN.x, SUN.z) / SUN.y };
// The paint of the evening: warm sunlight, a blue sky light, and the haze of the far square.
const PALETTE = { sun: '#ffd29a', sky: '#bcd2ec', ground: '#c09466', fog: '#f0d6b0' };
// What a breeze looks like: how far the leaves and their shade drift, in metres.
const BREEZE = { fps: 12, leaves: 0.05, shade: 0.06, minutes: 1 };

function canvas2d(w, h) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}
function texture(w, h, paint, { repeat = false, color = true } = {}) {
  const c = canvas2d(w, h);
  paint(c.getContext('2d'), w, h);
  const t = new T.CanvasTexture(c);
  if (color) t.colorSpace = T.SRGBColorSpace;
  t.anisotropy = 4;
  if (repeat) t.wrapS = t.wrapT = T.RepeatWrapping;
  return t;
}
// Smooth noise, seeded, that repeats every n cells, so a texture made of it tiles.
function noise2(seed, n = 0) {
  const h = (i, j) => {
    if (n) {
      i = ((i % n) + n) % n;
      j = ((j % n) + n) % n;
    }
    let k = Math.imul(i, 374761393) ^ Math.imul(j, 668265263) ^ Math.imul(seed, 1442695041);
    k = Math.imul(k ^ (k >>> 13), 1274126177);
    return ((k ^ (k >>> 16)) >>> 0) / 4294967296;
  };
  const s = (t) => t * t * (3 - 2 * t);
  return (x, y) => {
    const i = Math.floor(x),
      j = Math.floor(y),
      fx = s(x - i),
      fy = s(y - j);
    const a = h(i, j),
      b = h(i + 1, j),
      c = h(i, j + 1),
      d = h(i + 1, j + 1);
    return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy;
  };
}
// A normal map from the brightness of a painted texture: light grains stand up, dark gaps sink.
function normalFrom(img, size, strength) {
  const c = canvas2d(size, size),
    g = c.getContext('2d', { willReadFrequently: true });
  g.drawImage(img, 0, 0, size, size);
  const src = g.getImageData(0, 0, size, size).data,
    out = g.createImageData(size, size);
  const H = new Float32Array(size * size);
  for (let i = 0; i < H.length; i++) H[i] = (src[i * 4] * 0.3 + src[i * 4 + 1] * 0.55 + src[i * 4 + 2] * 0.15) / 255;
  const at = (x, y) => H[((y + size) % size) * size + ((x + size) % size)];
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const dx = (at(x + 1, y) - at(x - 1, y)) * strength,
        dy = (at(x, y + 1) - at(x, y - 1)) * strength,
        l = Math.hypot(dx, dy, 1),
        o = (y * size + x) * 4;
      out.data[o] = (0.5 - dx / l / 2) * 255;
      out.data[o + 1] = (0.5 + dy / l / 2) * 255;
      out.data[o + 2] = (0.5 + 0.5 / l) * 255;
      out.data[o + 3] = 255;
    }
  g.putImageData(out, 0, 0);
  const t = new T.CanvasTexture(c);
  t.wrapS = t.wrapT = T.RepeatWrapping;
  t.anisotropy = 8;
  return t;
}
// The grooves of a boule, as a normal map: three V-cut lines round its equator and three round a
// meridian, and a fine brushed grain.
function grooveNormals() {
  const w = 1024,
    h = 512,
    c = canvas2d(w, h),
    g = c.getContext('2d');
  const H = new Float32Array(w * h).fill(1);
  const rnd = random(5);
  const cut = (d, width) => Math.max(0, 1 - Math.abs(d) / width);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      let k = 0;
      for (const o of [-11, 0, 11]) k = Math.max(k, cut(y - h / 2 - o, 3.2));
      // The meridian lines narrow towards the poles of the texture, as they do on the sphere.
      const lat = Math.sin((Math.PI * y) / h) || 0.01;
      for (const u of [0.25, 0.75]) for (const o of [-11, 0, 11]) k = Math.max(k, cut((x - u * w) * lat - o, 3.2));
      H[y * w + x] = 1 - k * 0.9 + (rnd() - 0.5) * 0.03;
    }
  const out = g.createImageData(w, h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const at = (i, j) => H[Math.min(h - 1, Math.max(0, j)) * w + ((i + w) % w)];
      const dx = (at(x + 1, y) - at(x - 1, y)) * 2.2,
        dy = (at(x, y + 1) - at(x, y - 1)) * 2.2,
        l = Math.hypot(dx, dy, 1),
        o = (y * w + x) * 4;
      out.data[o] = (0.5 - dx / l / 2) * 255;
      out.data[o + 1] = (0.5 + dy / l / 2) * 255;
      out.data[o + 2] = (0.5 + 0.5 / l) * 255;
      out.data[o + 3] = 255;
    }
  g.putImageData(out, 0, 0);
  const t = new T.CanvasTexture(c);
  t.anisotropy = 4;
  return t;
}
// A soft round spot: shadows, dust, glows.
function soft(r, g, b, a = 0.6, mid = 0.45) {
  return texture(64, 64, (c, w, h) => {
    const grad = c.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2);
    grad.addColorStop(0, `rgba(${r},${g},${b},${a})`);
    grad.addColorStop(0.5, `rgba(${r},${g},${b},${a * mid})`);
    grad.addColorStop(1, `rgba(${r},${g},${b},0)`);
    c.fillStyle = grad;
    c.fillRect(0, 0, w, h);
  });
}

export function createScene(canvas) {
  const renderer = new T.WebGLRenderer({ canvas, antialias: true, powerPreference: 'low-power' });
  let ratio = Math.min(devicePixelRatio || 1, 1.5);
  renderer.setPixelRatio(ratio);
  renderer.toneMapping = T.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.0;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = T.PCFSoftShadowMap;
  const scene = new T.Scene(),
    camera = new T.PerspectiveCamera(D.FOV, 1, 0.1, 180);
  scene.background = new T.Color('#e9c9a0');
  scene.fog = new T.Fog(PALETTE.fog, 24, 80);
  const loader = new T.TextureLoader();
  const load = (name, then) =>
    loader.load(name, (t) => {
      then(t);
      invalidate();
    });

  // ---------- Light ----------
  const hemi = new T.HemisphereLight(PALETTE.sky, PALETTE.ground, 1.15);
  scene.add(hemi);
  const sun = new T.DirectionalLight(PALETTE.sun, 2.7);
  sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024);
  Object.assign(sun.shadow.camera, { left: -2.2, right: 2.2, top: 2.2, bottom: -2.2, near: 1, far: 40 });
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.015;
  sun.shadow.radius = 3;
  scene.add(sun, sun.target);
  // The small shadow map follows the jeu, or the thrown boule while it moves.
  function aimSun(x, z) {
    sun.target.position.copy(v(x, 0, z));
    sun.position.copy(sun.target.position).addScaledVector(new T.Vector3(SUN.x, SUN.y, -SUN.z), 20);
    sun.shadow.needsUpdate = true;
  }
  aimSun(0, 8);

  // ---------- The shade of the plane trees ----------
  // One texture over the square: 1 in the sun, down to 0.5 under the leaves, with holes of light. The
  // middle of the terrain, where the jeu lies, keeps more sun. It drifts a few centimetres in the breeze.
  const n1 = noise2(3),
    n2 = noise2(9),
    n3 = noise2(17);
  const SHADE = { x0: -12, z0: -8, w: 24, d: 40 };
  function shadeAt(x, z) {
    const big = n1(x / 3.2 + 10, z / 3.2) * 0.65 + n2(x / 1.5, z / 1.5 + 5) * 0.35;
    const edge = Math.min(1, Math.max(0, (Math.abs(x) - 1.2) / 2.2));
    const cover = Math.min(1, Math.max(0, (big - 0.45) * 2.4 + edge * 0.9 + (Math.abs(x) > 4 ? 0.35 : 0)));
    const gaps = n3(x * 4.4, z * 4.4) * 0.7 + n2(x * 9, z * 9) * 0.3;
    const lit = gaps > 0.6 ? 1 : gaps > 0.53 ? (gaps - 0.53) / 0.07 : 0;
    return 1 - cover * 0.55 * (1 - lit * 0.9);
  }
  const shadeMap = texture(
    256,
    424,
    (c, w, h) => {
      const img = c.createImageData(w, h);
      for (let j = 0; j < h; j++)
        for (let i = 0; i < w; i++) {
          const s = shadeAt(SHADE.x0 + ((i + 0.5) / w) * SHADE.w, SHADE.z0 + ((j + 0.5) / h) * SHADE.d);
          const o = (j * w + i) * 4;
          img.data[o] = img.data[o + 1] = img.data[o + 2] = s * 255;
          img.data[o + 3] = 255;
        }
      c.putImageData(img, 0, 0);
    },
    { color: false }
  );
  shadeMap.wrapS = shadeMap.wrapT = T.ClampToEdgeWrapping;
  const macro = texture(
    128,
    128,
    (c, w, h) => {
      const a = noise2(41, 8),
        b = noise2(57, 16);
      const img = c.createImageData(w, h);
      for (let j = 0; j < h; j++)
        for (let i = 0; i < w; i++) {
          const o = (j * w + i) * 4;
          img.data[o] = a((i / w) * 8, (j / h) * 8) * 255;
          img.data[o + 1] = (a((i / w) * 8 + 3.1, (j / h) * 8) * 0.6 + b((i / w) * 16, (j / h) * 16) * 0.4) * 255;
          img.data[o + 2] = 128;
          img.data[o + 3] = 255;
        }
      c.putImageData(img, 0, 0);
    },
    { repeat: true, color: false }
  );
  const shared = { uShade: { value: shadeMap }, uSway: { value: new T.Vector2() }, uMacro: { value: macro }, uTime: { value: 0 } };
  // Every lit material on the square gets the shade of the trees on its sunlight: the gravel, the boards,
  // the benches and the boules, so a boule in a patch of shade is in shade too. gravel: the gravel's map is
  // read twice at two scales and turns, mixed by a slow noise, so its tiles never show.
  function dapple(material, { gravel = false } = {}) {
    material.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, shared);
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vDap;')
        .replace('#include <project_vertex>', '#include <project_vertex>\nvDap = (modelMatrix * vec4(transformed, 1.0)).xyz;');
      let f = sh.fragmentShader.replace(
        '#include <common>',
        `#include <common>
varying vec3 vDap;
uniform sampler2D uShade;
uniform sampler2D uMacro;
uniform vec2 uSway;
float dappleAt(vec3 p) {
  vec2 uv = vec2((p.x - (${SHADE.x0.toFixed(1)}) + uSway.x) / ${SHADE.w.toFixed(1)}, (-p.z - (${SHADE.z0.toFixed(1)}) + uSway.y) / ${SHADE.d.toFixed(1)});
  return texture2D(uShade, uv).r;
}`
      );
      if (gravel)
        f = f.replace(
          '#include <map_fragment>',
          `#ifdef USE_MAP
  vec4 g1 = texture2D(map, vMapUv);
  vec2 uv2 = mat2(0.8, -0.6, 0.6, 0.8) * vMapUv * 0.71 + vec2(0.31, 0.57);
  vec4 g2 = texture2D(map, uv2);
  vec4 mac = texture2D(uMacro, vDap.xz * 0.085);
  vec4 sampledDiffuseColor = mix(g1, g2, smoothstep(0.3, 0.7, mac.r));
  sampledDiffuseColor.rgb *= 0.9 + 0.2 * texture2D(uMacro, vDap.xz * 0.023).g;
  diffuseColor *= sampledDiffuseColor;
#endif`
        );
      f = f.replace(
        '#include <lights_fragment_end>',
        `#include <lights_fragment_end>
  float dap = dappleAt(vDap);
  reflectedLight.directDiffuse *= dap;
  reflectedLight.directSpecular *= dap;
  reflectedLight.indirectDiffuse *= 0.88 + 0.12 * dap;`
      );
      sh.fragmentShader = f;
    };
    material.customProgramCacheKey = () => (gravel ? 'dap-gravel' : 'dap');
    return material;
  }
  const mat = (color, extra) => dapple(new T.MeshStandardMaterial({ color, roughness: 0.85, ...extra }));
  const mesh = (geo, m, parent = scene) => {
    const o = new T.Mesh(geo, m);
    parent.add(o);
    return o;
  };

  // ---------- The sky and the village ----------
  // A painted evening sky on a far band, and the village on three paintings round the square: the café
  // terrace at the end, a dry-stone wall on the left, shops on the right. Their painted kerb meets the gravel.
  const skyMat = new T.MeshBasicMaterial({ color: '#ffffff', side: T.BackSide, fog: false, toneMapped: false });
  load('sky.webp', (t) => {
    t.colorSpace = T.SRGBColorSpace;
    t.wrapS = T.RepeatWrapping;
    t.repeat.x = -3;
    skyMat.map = t;
    skyMat.needsUpdate = true;
  });
  const skyBand = mesh(new T.CylinderGeometry(90, 90, 70, 48, 1, true), skyMat);
  skyBand.position.set(0, 38, -7);
  const ROUND = 17,
    MIDDLE = 7;
  for (const [name, angle, kerb] of [
    ['far', 0, 0.17],
    ['left', -Math.PI / 2, 0.15],
    ['right', Math.PI / 2, 0.17]
  ]) {
    const arc = Math.PI / 2 + 0.03,
      h = (ROUND * arc) / 1.5;
    const geo = new T.CylinderGeometry(ROUND, ROUND, h, 48, 1, true, Math.PI - angle - arc / 2, arc);
    const art = new T.MeshBasicMaterial({ color: '#d9c7ae', side: T.BackSide, fog: false, toneMapped: false });
    load(name + '.webp', (t) => {
      t.colorSpace = T.SRGBColorSpace;
      t.anisotropy = 4;
      // Seen from inside the curve, the painting would read mirrored.
      t.wrapS = T.RepeatWrapping;
      t.repeat.x = -1;
      art.map = t;
      // A breath of haze: the village is a little paler than the square.
      art.color.set('#efe3d2');
      art.needsUpdate = true;
      envDirty = true;
    });
    const wallArt = mesh(geo, art);
    wallArt.position.set(0, h / 2 - h * kerb + 0.12, -MIDDLE);
  }

  // ---------- The ground ----------
  const gravelMat = mat('#ffffff', { roughness: 0.96, vertexColors: true, normalScale: new T.Vector2(0.65, 0.65) });
  dapple(gravelMat, { gravel: true });
  const squareMat = mat('#ffffff', { roughness: 1, vertexColors: true, normalScale: new T.Vector2(0.7, 0.7) });
  dapple(squareMat, { gravel: true });
  load('gravel.webp', (t) => {
    t.colorSpace = T.SRGBColorSpace;
    t.wrapS = t.wrapT = T.RepeatWrapping;
    t.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
    const n = normalFrom(t.image, 512, 3.2);
    // One picture covers 60 cm of the terrain (grains of 2 to 6 mm), 80 cm of the coarser square.
    const fine = t,
      coarse = t.clone();
    fine.repeat.set((2 * HALF) / 0.6, (END - BACK) / 0.6);
    n.repeat.copy(fine.repeat);
    coarse.repeat.set(70 / 0.8, 70 / 0.8);
    const nc = n.clone();
    nc.repeat.copy(coarse.repeat);
    Object.assign(gravelMat, { map: fine, normalMap: n });
    Object.assign(squareMat, { map: coarse, normalMap: nc });
    gravelMat.needsUpdate = squareMat.needsUpdate = true;
    envDirty = true;
  });
  // The colour under the gravel map: worn paler along the middle where the boules roll, a little darker
  // and greyer near the boards and out on the square.
  function tint(geo, f) {
    const pos = geo.attributes.position,
      colours = new Float32Array(pos.count * 3),
      c = new T.Color();
    for (let i = 0; i < pos.count; i++) {
      f(c, pos.getX(i), pos.getY(i));
      colours.set([c.r, c.g, c.b], i * 3);
    }
    geo.setAttribute('color', new T.BufferAttribute(colours, 3));
  }
  // The geometry lies in x, y and is turned flat: its y is then the engine's z.
  const squareGeo = new T.PlaneGeometry(70, 70, 70, 70);
  squareGeo.translate(0, MIDDLE, 0);
  tint(squareGeo, (c, x, z) => c.setRGB(0.9, 0.84, 0.78).multiplyScalar(0.94 + 0.08 * n2(x * 0.3, z * 0.3)));
  const square = mesh(squareGeo, squareMat);
  square.rotation.x = -Math.PI / 2;
  square.position.y = -0.008;
  square.receiveShadow = true;
  const length = END - BACK;
  const terrainGeo = new T.PlaneGeometry(2 * HALF, length, 40, 160);
  terrainGeo.translate(0, (END + BACK) / 2, 0);
  tint(terrainGeo, (c, x, z) => {
    const wear = Math.exp(-((x / 0.8) ** 2)) * 0.05 * (0.6 + n2(x * 2, z * 0.7));
    const board = Math.max(0, 1 - (HALF - Math.abs(x)) / 0.25) * 0.08;
    c.setRGB(1, 0.98, 0.95).multiplyScalar(1 + wear - board);
  });
  const terrain = mesh(terrainGeo, gravelMat);
  terrain.rotation.x = -Math.PI / 2;
  terrain.receiveShadow = true;
  // Angular chips accumulate against the edging. The middle stays rolled and clear for aiming.
  const chips = new T.InstancedMesh(new T.IcosahedronGeometry(1, 0), mat('#e0cab0'), 760);
  const pebble = new T.Object3D(), gravelRand = random(62);
  for (let i = 0; i < chips.count; i++) {
    const side = i % 2 ? 1 : -1;
    const x = side * (HALF - 0.016 - gravelRand() ** 2 * 0.46);
    const size = 0.007 + gravelRand() * 0.011;
    pebble.position.copy(v(x, 0.003, BACK + gravelRand() * length));
    pebble.rotation.set(0, gravelRand() * Math.PI, 0);
    pebble.scale.set(size, size * 0.34, size * (0.5 + 0.5 * gravelRand()));
    pebble.updateMatrix();
    chips.setMatrixAt(i, pebble.matrix);
    chips.setColorAt(i, new T.Color().setScalar(0.48 + gravelRand() * 0.5));
  }
  scene.add(chips);

  // ---------- The boards and the circle ----------
  const oakMat = mat('#ffffff', { roughness: 0.8 });
  load('oak.webp', (t) => {
    t.colorSpace = T.SRGBColorSpace;
    t.wrapS = t.wrapT = T.RepeatWrapping;
    t.anisotropy = 4;
    oakMat.map = t;
    oakMat.needsUpdate = true;
  });
  // A board's texture runs along its length: its UVs are set in metres so one plank image covers 1.6 m.
  function plank(w, h, d) {
    const geo = new T.BoxGeometry(w, h, d);
    const uv = geo.attributes.uv,
      pos = geo.attributes.position;
    const alongX = w >= d;
    for (let i = 0; i < uv.count; i++) {
      const a = alongX ? pos.getX(i) : pos.getZ(i),
        b = pos.getY(i) + (alongX ? pos.getZ(i) : pos.getX(i));
      uv.setXY(i, a / 1.6, b / 0.5 + 0.2);
    }
    return geo;
  }
  function board(x, z, w, d) {
    const b = mesh(plank(w, 0.1, d), oakMat);
    b.position.copy(v(x, 0.05, z));
    b.castShadow = false;
    // A soft dark line where the board meets the gravel.
    const sh = mesh(new T.PlaneGeometry(w + 0.16, d + 0.16), new T.MeshBasicMaterial({ map: soft(50, 34, 18, 0.5, 0.8), transparent: true, depthWrite: false }));
    sh.rotation.x = -Math.PI / 2;
    sh.position.copy(v(x, 0.002, z));
  }
  board(-HALF - 0.035, (END + BACK) / 2, 0.07, length + 0.14);
  board(HALF + 0.035, (END + BACK) / 2, 0.07, length + 0.14);
  board(0, END + 0.035, 2 * HALF + 0.14, 0.07);
  board(0, BACK - 0.035, 2 * HALF + 0.14, 0.07);
  const stakeGeo = plank(0.05, 0.16, 0.05);
  for (let z = BACK; z <= END; z += 2)
    for (const x of [-HALF - 0.1, HALF + 0.1]) mesh(stakeGeo, oakMat).position.copy(v(x, 0.08, z));
  // The throwing circle: a red ring of 50 cm on the gravel.
  const circle = mesh(new T.TorusGeometry(0.25, 0.012, 10, 72), mat('#c8402a', { roughness: 0.45 }));
  circle.rotation.x = Math.PI / 2;
  circle.position.copy(v(0, 0.008, 0));

  // ---------- The plane trees ----------
  const barkMat = mat('#ffffff', { roughness: 0.92 });
  load('bark.webp', (t) => {
    t.colorSpace = T.SRGBColorSpace;
    t.wrapS = t.wrapT = T.RepeatWrapping;
    barkMat.map = t;
    barkMat.needsUpdate = true;
  });
  const { trees, clumps } = grove();
  // A trunk that leans and swells a little, with lumps in its bark, then four limbs that open like a vase.
  function limbGeo(len, r0, r1, bend, seed) {
    const n = noise2(seed);
    const pts = [];
    for (let i = 0; i <= 8; i++) {
      const t = i / 8;
      pts.push(new T.Vector3(Math.sin(t * 2.4) * bend * len * 0.12, t * len, Math.cos(t * 1.7) * bend * len * 0.05));
    }
    const curve = new T.CatmullRomCurve3(pts);
    const geo = new T.TubeGeometry(curve, 16, 1, 12, false);
    // Scale the radius along the tube, with bumps.
    const pos = geo.attributes.position,
      p = new T.Vector3(),
      c = new T.Vector3();
    for (let i = 0; i < pos.count; i++) {
      p.fromBufferAttribute(pos, i);
      const seg = Math.floor(i / 13),
        t = seg / 16;
      curve.getPointAt(Math.min(1, t), c);
      const r = (r0 + (r1 - r0) * t) * (1 + 0.12 * (n(p.x * 7 + t * 9, p.z * 7) - 0.5)) * (t < 0.06 ? 1.25 - t * 4 : 1);
      p.sub(c).multiplyScalar(r).add(c);
      pos.setXYZ(i, p.x, p.y, p.z);
    }
    const uv = geo.attributes.uv;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * 1.5 * (r0 / 0.3), uv.getY(i) * len * 0.8);
    geo.computeVertexNormals();
    return geo;
  }
  trees.forEach(({ x, z, s, turn, limbs }, n) => {
    const g = new T.Group();
    g.position.copy(v(x, 0, z));
    g.rotation.y = turn;
    scene.add(g);
    mesh(limbGeo(3.1 * s, 0.3 * s, 0.22 * s, 0.6, 3 + n * 56), barkMat, g);
    // Its foot on the gravel: a soft dark ring.
    const foot = mesh(new T.PlaneGeometry(1.6 * s, 1.6 * s), new T.MeshBasicMaterial({ map: soft(40, 30, 20, 0.55), transparent: true, depthWrite: false }), g);
    foot.rotation.x = -Math.PI / 2;
    foot.position.y = 0.004;
    limbs.forEach(({ a, lean, l }, k) => {
      const limb = mesh(limbGeo(l, 0.15 * s, 0.06 * s, 0.4, 11 + k), barkMat, g);
      limb.position.set(0, 2.9 * s, 0);
      limb.quaternion.setFromUnitVectors(new T.Vector3(0, 1, 0), new T.Vector3(Math.cos(a) * Math.sin(lean), Math.cos(lean), Math.sin(a) * Math.sin(lean)));
    });
  });
  // All the leaves in one draw: clumps that always face the camera, sorted far to near once.
  const leafUniforms = { map: { value: null }, uTime: shared.uTime, uSun: { value: new T.Color(PALETTE.sun) }, ...T.UniformsLib.fog };
  const leafMat = new T.ShaderMaterial({
    uniforms: leafUniforms,
    side: T.DoubleSide,
    fog: true,
    vertexShader: `
attribute vec4 aClump;
attribute vec3 aLook;
uniform float uTime;
varying vec2 vUv;
varying float vLight;
varying float vTone;
varying float vNear;
#include <fog_pars_vertex>
void main() {
  // A clump near the lens fades out (grove.js FADE), so no leaf ever covers the view.
  float edge = distance(cameraPosition, aClump.xyz) - abs(aClump.w) * 0.5;
  vNear = smoothstep(${FADE.near.toFixed(2)}, ${FADE.far.toFixed(2)}, edge);
  vec3 c = aClump.xyz + vec3(sin(uTime * 0.8 + aLook.y) * ${BREEZE.leaves.toFixed(3)}, sin(uTime * 1.1 + aLook.y * 1.7) * 0.02, cos(uTime * 0.6 + aLook.y) * ${BREEZE.leaves.toFixed(3)});
  vec4 mvPosition = viewMatrix * vec4(c, 1.0);
  float r = aLook.z + sin(uTime * 0.9 + aLook.y) * 0.04;
  mvPosition.xy += mat2(cos(r), -sin(r), sin(r), cos(r)) * position.xy * aClump.w;
  vUv = uv;
  vLight = aLook.x;
  vTone = fract(aLook.y * 7.13);
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}`,
    fragmentShader: `
uniform sampler2D map;
uniform vec3 uSun;
varying vec2 vUv;
varying float vLight;
varying float vTone;
varying float vNear;
#include <fog_pars_fragment>
void main() {
  vec4 t = texture2D(map, vUv);
  // Faded by distance as a dither, so it needs no sorting.
  float dither = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453);
  if (t.a < 0.6 || vNear < 0.01 || dither > vNear) discard;
  // No pink at the edges of the leaves: the magenta the picture was cut from.
  t.b = min(t.b, t.g * 0.9);
  t.r = min(t.r, t.g * 1.2 + 0.03);
  vec3 hue = mix(vec3(0.82, 1.0, 0.78), vec3(1.06, 1.0, 0.82), vTone);
  gl_FragColor = vec4(t.rgb * hue * mix(vec3(0.42, 0.5, 0.55), uSun * 1.15, vLight) * (0.35 + vLight * 0.95), 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  #include <fog_fragment>
}`
  });
  load('foliage.webp', (t) => {
    t.colorSpace = T.SRGBColorSpace;
    leafUniforms.map.value = t;
  });
  {
    const base = new T.PlaneGeometry(1, 1);
    const geo = new T.InstancedBufferGeometry();
    geo.index = base.index;
    geo.attributes.position = base.attributes.position;
    geo.attributes.uv = base.attributes.uv;
    const a = new Float32Array(clumps.length * 4),
      b = new Float32Array(clumps.length * 3);
    clumps.forEach((c, i) => {
      // Half the clumps are mirrored, so the same picture never reads twice.
      a.set([c.x, c.y, -c.z, c.size * (i % 2 ? -1 : 1)], i * 4);
      b.set([c.light, c.phase, c.rot], i * 3);
    });
    geo.setAttribute('aClump', new T.InstancedBufferAttribute(a, 4));
    geo.setAttribute('aLook', new T.InstancedBufferAttribute(b, 3));
    geo.instanceCount = clumps.length;
    const crowns = new T.Mesh(geo, leafMat);
    crowns.frustumCulled = false;
    scene.add(crowns);
  }

  // ---------- Two benches ----------
  // Oak slats on curved cast-iron frames, facing the terrain.
  const iron = mat('#3b5546', { roughness: 0.5, metalness: 0.4 });
  // The side of a frame, seen from the end of the bench: a front leg, a back leg that curves up into the
  // back rest, and the rail under the seat, each a round iron bar.
  const bar = (pts, r = 0.016) => new T.TubeGeometry(new T.CatmullRomCurve3(pts.map(([z, y]) => new T.Vector3(0, y, z))), 20, r, 8, false);
  const frameGeos = [
    bar([[-0.24, 0], [-0.23, 0.2], [-0.25, 0.42]]),
    bar([[0.2, 0], [0.16, 0.22], [0.2, 0.42], [0.28, 0.66], [0.36, 0.9]]),
    bar([[-0.29, 0.42], [0, 0.415], [0.22, 0.42]], 0.014),
    // An arm rest with a curl at its front.
    bar([[0.25, 0.62], [0, 0.63], [-0.24, 0.62], [-0.3, 0.57], [-0.25, 0.52]], 0.014)
  ];
  function slatGeo(l, w, t) {
    const s = new T.Shape();
    const r = Math.min(w, t) * 0.45;
    s.moveTo(-w / 2 + r, -t / 2);
    s.lineTo(w / 2 - r, -t / 2);
    s.quadraticCurveTo(w / 2, -t / 2, w / 2, -t / 2 + r);
    s.lineTo(w / 2, t / 2 - r);
    s.quadraticCurveTo(w / 2, t / 2, w / 2 - r, t / 2);
    s.lineTo(-w / 2 + r, t / 2);
    s.quadraticCurveTo(-w / 2, t / 2, -w / 2, t / 2 - r);
    s.lineTo(-w / 2, -t / 2 + r);
    s.quadraticCurveTo(-w / 2, -t / 2, -w / 2 + r, -t / 2);
    const g = new T.ExtrudeGeometry(s, { depth: l, bevelEnabled: false, curveSegments: 3 });
    g.translate(0, 0, -l / 2);
    g.rotateY(Math.PI / 2);
    const uv = g.attributes.uv,
      pos = g.attributes.position;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, pos.getX(i) / 1.6, (pos.getY(i) + pos.getZ(i)) / 0.5);
    return g;
  }
  const seatSlat = slatGeo(1.8, 0.085, 0.03);
  function bench(x, z, facing) {
    const g = new T.Group();
    g.position.copy(v(x, 0, z));
    g.rotation.y = facing;
    scene.add(g);
    for (const sx of [-0.8, 0.8])
      frameGeos.forEach((geo, i) => {
        if (i === 3 || sx) mesh(geo, iron, g).position.x = sx;
      });
    for (let i = 0; i < 4; i++) mesh(seatSlat, oakMat, g).position.set(0, 0.44, -0.22 + i * 0.1);
    for (let i = 0; i < 3; i++) {
      const s = mesh(seatSlat, oakMat, g);
      s.position.set(0, 0.58 + i * 0.1, 0.25 + i * 0.037);
      s.rotation.x = -1.2;
    }
    const sh = mesh(new T.PlaneGeometry(2.4, 1.3), new T.MeshBasicMaterial({ map: soft(40, 30, 20, 0.55), transparent: true, depthWrite: false }), g);
    sh.rotation.x = -Math.PI / 2;
    sh.position.set(0.25, 0.003, 0.25);
  }
  bench(-3.1, 4.2, -Math.PI / 2);
  bench(3.2, 11.2, Math.PI / 2);

  // Two canvas parasols give the café terrace a silhouette beyond the playing area.
  const parasols = [];
  const canopy = new T.BufferGeometry();
  const vertices = [], colours = [];
  for (let sector = 0; sector < 12; sector++) {
    const colour = new T.Color(sector % 2 ? '#fff0c8' : '#a44132');
    const edge = (fraction, radius, y) => {
      const angle = (sector + fraction) * Math.PI / 6;
      return [Math.cos(angle) * radius, y, Math.sin(angle) * radius];
    };
    const triangle = (a, b, c) => {
      vertices.push(...a, ...b, ...c);
      for (let i = 0; i < 3; i++) colours.push(colour.r, colour.g, colour.b);
    };
    for (let half = 0; half < 2; half++) {
      const a = half / 2, b = a + 0.5;
      const hem = t => edge(t, 1.15, t === 0.5 ? -0.59 : -0.48);
      const p = edge(a, 1.15, -0.42), q = edge(b, 1.15, -0.42);
      const u = edge(a, 0.65, -0.13), w = edge(b, 0.65, -0.13);
      triangle([0, 0, 0], w, u);
      triangle(u, w, p);
      triangle(p, w, q);
      triangle(p, q, hem(a));
      triangle(hem(a), q, hem(b));
    }
  }
  canopy.setAttribute('position', new T.Float32BufferAttribute(vertices, 3));
  canopy.setAttribute('color', new T.Float32BufferAttribute(colours, 3));
  canopy.computeVertexNormals();
  const linen = mat('#ffffff', { vertexColors: true, side: T.DoubleSide });
  const pole = new T.CylinderGeometry(0.025, 0.038, 2.6, 10);
  for (const [x, z] of [[-4.6, 5.2], [4.8, 12.8]]) {
    mesh(pole, oakMat).position.copy(v(x, 1.3, z));
    const shade = mesh(canopy, linen);
    shade.position.copy(v(x, 2.6, z));
    parasols.push(shade);
  }

  // ---------- The boules and the cochonnet ----------
  // The steel mirrors the square itself: a picture of the scene round the jeu, taken once the paintings
  // and the gravel have loaded.
  const pmrem = new T.PMREMGenerator(renderer);
  const cubeTarget = new T.WebGLCubeRenderTarget(128);
  cubeTarget.texture.colorSpace = T.SRGBColorSpace;
  const cubeCam = new T.CubeCamera(0.1, 120, cubeTarget);
  cubeCam.position.copy(v(0, 0.5, 6));
  scene.add(cubeCam);
  let envDirty = true,
    envMap = null;
  function refreshEnv() {
    envDirty = false;
    const hidden = [...bodies.values()].map((b) => b.m);
    hidden.forEach((m) => (m.visible = false));
    cubeCam.update(renderer, scene);
    hidden.forEach((m) => (m.visible = true));
    envMap?.dispose();
    envMap = pmrem.fromCubemap(cubeTarget.texture).texture;
    for (const m of [steel.you, steel.cpu, redWood]) {
      m.envMap = envMap;
      m.needsUpdate = true;
    }
  }
  const grooves = grooveNormals();
  function bouleInlay(owner) {
    return texture(512, 256, (c, w, h) => {
      c.fillStyle = '#fff';
      c.fillRect(0, 0, w, h);
      // Enamel in the machined channels. Opposing sets also differ by stripe count.
      c.fillStyle = owner === 'you' ? '#476990' : '#8f4730';
      for (const offset of owner === 'you' ? [0] : [-5.5, 5.5]) {
        c.fillRect(0, h / 2 + offset - 1.75, w, 3.5);
      }
      for (const x of [w / 4, 3 * w / 4]) {
        c.fillRect(x - 1.5, h * 0.19, 3, h * 0.62);
      }
    });
  }
  const steel = {
    you: dapple(new T.MeshStandardMaterial({ color: '#dfe3ea', map: bouleInlay('you'), metalness: 1, roughness: 0.2, normalMap: grooves, normalScale: new T.Vector2(1.4, 1.4), envMapIntensity: 1.1 })),
    cpu: dapple(new T.MeshStandardMaterial({ color: '#d0965a', map: bouleInlay('cpu'), metalness: 1, roughness: 0.27, normalMap: grooves, normalScale: new T.Vector2(1.4, 1.4), envMapIntensity: 1.0 }))
  };
  const redWood = dapple(
    new T.MeshPhysicalMaterial({
      color: '#d2341c',
      roughness: 0.5,
      clearcoat: 1,
      clearcoatRoughness: 0.08,
      envMapIntensity: 0.8,
      map: texture(256, 128, (c, w, h) => {
        c.fillStyle = '#ffffff';
        c.fillRect(0, 0, w, h);
        const r2 = random(12);
        for (let i = 0; i < 40; i++) {
          c.strokeStyle = `rgba(120,30,10,${0.05 + r2() * 0.12})`;
          c.lineWidth = 1 + r2() * 2;
          c.beginPath();
          const y = r2() * h;
          c.moveTo(0, y);
          for (let x = 0; x <= w; x += 16) c.lineTo(x, y + Math.sin(x / 30 + i) * 4);
          c.stroke();
        }
      })
    })
  );
  const contact = soft(28, 20, 12, 0.8, 0.5),
    sunShadow = soft(45, 38, 50, 0.5);
  const sphere = new T.SphereGeometry(1, 56, 40);
  const bodies = new Map();
  function makeBody(id, owner) {
    const r = id === 0 ? RC : R;
    const m = mesh(sphere, id === 0 ? redWood : steel[owner]);
    m.scale.setScalar(r);
    m.castShadow = true;
    m.rotation.set(Math.random() * 6, Math.random() * 6, 0);
    // A soft contact shadow under it, always; and the long sun shadow as a blurred ellipse when the
    // shadow map is off.
    const sh = mesh(new T.PlaneGeometry(r * 2.6, r * 2.6), new T.MeshBasicMaterial({ map: contact, transparent: true, depthWrite: false }));
    sh.rotation.x = -Math.PI / 2;
    sh.renderOrder = 1;
    const sun = mesh(new T.PlaneGeometry(r * 2.2, r * 2.2 + 2 * r * SHADOW.k), new T.MeshBasicMaterial({ map: sunShadow, transparent: true, depthWrite: false }));
    sun.rotation.set(-Math.PI / 2, 0, Math.atan2(SHADOW.x, SHADOW.z));
    sun.renderOrder = 1;
    sun.visible = !quality.shadows;
    const b = { id, owner, m, sh, sun, r, shake: 0, shakeAmp: 0, shakeDir: [1, 0] };
    bodies.set(id, b);
    return b;
  }
  function bodyOf(id, owner) {
    const b = bodies.get(id);
    if (b && (id === 0 || b.owner === owner)) return b;
    if (b) drop(id);
    return makeBody(id, owner);
  }
  function drop(id) {
    const b = bodies.get(id);
    if (!b) return;
    scene.remove(b.m, b.sh, b.sun);
    b.sh.geometry.dispose();
    b.sun.geometry.dispose();
    if (![redWood, steel.you, steel.cpu].includes(b.m.material)) b.m.material.dispose();
    bodies.delete(id);
  }
  function place(b, x, y, z) {
    // A struck boule trembles for a moment: 1.5 mm, gone in 60 ms (GPT-6.2 Sol).
    let ox = 0,
      oz = 0;
    if (b.shake > 0) {
      const k = Math.sin(b.shake * 140) * b.shakeAmp * (b.shake / 0.06);
      ox = b.shakeDir[0] * k;
      oz = b.shakeDir[1] * k;
    }
    b.m.position.copy(v(x + ox, y, z + oz));
    const lift = Math.max(0, y - b.r);
    b.sh.position.copy(v(x, 0.003, z));
    b.sh.material.opacity = Math.max(0, 1 - lift * 4);
    b.sh.scale.setScalar(1 + lift * 2);
    const off = y * SHADOW.k - b.r * 0.2;
    b.sun.position.copy(v(x + SHADOW.x * (off + b.r * SHADOW.k * 0.5), 0.004, z + SHADOW.z * (off + b.r * SHADOW.k * 0.5)));
    b.sun.material.opacity = Math.max(0.15, 1 - lift * 0.5);
    b.sun.scale.setScalar(1 + lift * 0.6);
  }
  // The roll: the grooves turn with the roll the engine recorded, [qx, qz] in m/s, so a skid shows as a
  // boule that slides more than it turns, and a backspin as grooves turning back. In flight they keep the
  // spin of the style (GPT-6.2 Astra and Sol).
  const axis = new T.Vector3(),
    turn = new T.Quaternion();
  function spin(b, qx, qz, dt) {
    const q = Math.hypot(qx, qz);
    if (dt <= 0 || q < 1e-6) return;
    axis.set(-qz / q, 0, -qx / q);
    turn.setFromAxisAngle(axis, (q / b.r) * dt);
    b.m.quaternion.premultiply(turn);
  }

  // ---------- Marius in the circle ----------
  // A figure in 3D, posed by marius.js at his own throws, in the colours of the paintings: black beret,
  // white hair, moustache and brows, cream shirt with its sleeves rolled to the elbow, brown wool waistcoat
  // with its strap and buckle, darker brown trousers, leather shoes. About sixty small meshes, smooth
  // enough at the size he shows, lit by the same sun and shade of the trees. His shadow is the same meshes
  // flattened onto the gravel along the sun, drawn once per pixel through the stencil, so it follows every
  // pose; soft dark spots under his shoes and his body set him on the gravel. He never casts into the
  // shadow map, which follows the boule.
  const marius = new T.Group();
  marius.visible = false;
  scene.add(marius);
  const cloth = (color, extra) => mat(color, { roughness: 0.95, ...extra });
  // Painted cloth: soft folds running along a limb (u goes round it, v along it), creases where it bends,
  // and a fine grain. seams: the u of darker seams; hem: a darker band at the bottom.
  function clothMap(base, { folds = 5, depth = 0.22, creases = [], seams = [], hem = 0, paint = null } = {}) {
    return texture(256, 256, (c, w, h) => {
      c.fillStyle = base;
      c.fillRect(0, 0, w, h);
      const rnd = random(base.length * 7 + folds);
      // Folds: soft dark and light streaks round the limb.
      for (let x = 0; x < w; x++) {
        const u = x / w;
        let k = 0;
        for (let i = 1; i <= 3; i++) k += Math.sin(u * Math.PI * 2 * folds * i * 0.7 + i * 1.7) / i;
        c.fillStyle = k > 0 ? `rgba(255,236,200,${(k * depth * 0.35).toFixed(3)})` : `rgba(30,15,5,${(-k * depth * 0.5).toFixed(3)})`;
        c.fillRect(x, 0, 1, h);
      }
      // Creases: soft bands across, a little wavy.
      for (const v of creases)
        for (let i = 0; i < 3; i++) {
          const y = (1 - v) * h + (i - 1) * 7;
          const g = c.createLinearGradient(0, y - 6, 0, y + 6);
          g.addColorStop(0, 'rgba(30,15,5,0)');
          g.addColorStop(0.5, 'rgba(30,15,5,0.22)');
          g.addColorStop(1, 'rgba(30,15,5,0)');
          c.fillStyle = g;
          c.beginPath();
          c.moveTo(0, y - 6);
          for (let x = 0; x <= w; x += 16) c.lineTo(x, y - 6 + Math.sin(x * 0.05 + i) * 3);
          c.lineTo(w, y + 6);
          c.lineTo(0, y + 6);
          c.fill();
        }
      for (const u of seams) {
        c.fillStyle = 'rgba(25,12,4,.35)';
        c.fillRect(u * w - 1, 0, 2, h);
      }
      if (hem) {
        const g = c.createLinearGradient(0, h * (1 - hem), 0, h);
        g.addColorStop(0, 'rgba(25,12,4,0)');
        g.addColorStop(1, 'rgba(25,12,4,.35)');
        c.fillStyle = g;
        c.fillRect(0, h * (1 - hem), w, h * hem);
      }
      for (let i = 0; i < 1400; i++) {
        c.fillStyle = `rgba(${rnd() < 0.5 ? '40,20,8' : '255,230,190'},${0.04 + rnd() * 0.05})`;
        c.fillRect(rnd() * w, rnd() * h, 1 + rnd() * 3, 1);
      }
      paint?.(c, w, h);
    });
  }
  // The waistcoat round the torso: u 0 is the middle of his back. Side seams, a back strap with its buckle
  // at the waist, a darker hem.
  const waistcoatMap = clothMap('#7c4a24', {
    folds: 3,
    depth: 0.25,
    seams: [0.27, 0.73],
    hem: 0.08,
    paint: (c, w, h) => {
      for (const x0 of [-30, w - 30]) {
        c.fillStyle = '#56301a';
        c.fillRect(x0, h * 0.74, 60, 9);
        c.fillStyle = 'rgba(255,220,170,.2)';
        c.fillRect(x0, h * 0.74, 60, 2);
      }
      c.strokeStyle = '#c9a25a';
      c.lineWidth = 2.5;
      for (const x0 of [-9, w - 9]) c.strokeRect(x0, h * 0.74 - 2, 18, 13);
    }
  });
  const MAT = {
    trousers: cloth('#ffffff', { map: clothMap('#5c3d28', { folds: 4, depth: 0.3, creases: [0.08, 0.9], hem: 0.06 }) }),
    waistcoat: cloth('#ffffff', { map: waistcoatMap }),
    shirt: cloth('#ffffff', { map: clothMap('#e4d6b6', { folds: 4, depth: 0.35, creases: [0.15, 0.85] }) }),
    collar: cloth('#e8dcc0'),
    skin: cloth('#d29673', { roughness: 0.72 }),
    hair: cloth('#e2ddd2'),
    beret: cloth('#272320', { roughness: 0.98 }),
    shoe: cloth('#4e2d17', { roughness: 0.5 }),
    sole: cloth('#2a1a10'),
    eye: cloth('#2a201a', { roughness: 0.4 })
  };
  // A limb: a smooth tapered capsule hanging from its joint, r0 at the joint, r1 at len below it, with a
  // slight swell (bulge) at mid-length, as a sleeve or a calf.
  function limb(r0, r1, len, bulge = 0) {
    const pts = [];
    for (let i = 0; i <= 7; i++) {
      const a = ((i / 7) * Math.PI) / 2;
      pts.push(new T.Vector2(r1 * Math.sin(a), -len - r1 * Math.cos(a)));
    }
    for (let i = 1; i < 6; i++) {
      const k = i / 6;
      pts.push(new T.Vector2(r1 + (r0 - r1) * k + bulge * Math.sin(Math.PI * k), -len * (1 - k)));
    }
    for (let i = 7; i >= 0; i--) {
      const a = ((i / 7) * Math.PI) / 2;
      pts.push(new T.Vector2(r0 * Math.sin(a), r0 * Math.cos(a)));
    }
    return new T.LatheGeometry(pts, 18);
  }
  const ball = new T.SphereGeometry(1, 24, 16);
  const small = new T.SphereGeometry(1, 10, 8);
  const torso = new T.LatheGeometry(
    [[0, -0.085], [0.122, -0.08], [0.132, -0.02], [0.134, 0.08], [0.146, 0.2], [0.162, 0.3], [0.17, 0.37], [0.168, 0.415], [0.15, 0.455], [0.112, 0.484], [0.06, 0.502], [0, 0.508]].map(([r, y]) => new T.Vector2(r, y)),
    28
  );
  const parts = [];
  const mariusShadow = new T.MeshBasicMaterial({
    color: '#3a2412',
    transparent: true,
    opacity: 0.3,
    depthWrite: false,
    stencilWrite: true,
    stencilRef: 1,
    stencilFunc: T.NotEqualStencilFunc,
    stencilZPass: T.ReplaceStencilOp,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2
  });
  // part(joint, geometry, material, position, scale, rotation, shadow): one mesh on a joint of marius.js.
  function part(joint, geo, m, [x, y, z] = [0, 0, 0], [sx, sy, sz] = [1, 1, 1], [ax, ay, az] = [0, 0, 0], cast = true) {
    const o = mesh(geo, m, marius);
    o.matrixAutoUpdate = false;
    const local = new T.Matrix4().compose(new T.Vector3(x, y, z), new T.Quaternion().setFromEuler(new T.Euler(ax, ay, az)), new T.Vector3(sx, sy, sz));
    let shadow = null;
    if (cast) {
      shadow = mesh(geo, mariusShadow, marius);
      shadow.matrixAutoUpdate = false;
      shadow.frustumCulled = false;
    }
    parts.push({ joint, o, local, shadow });
  }
  // The body.
  part('pelvis', ball, MAT.trousers, [0, -0.005, 0.0], [0.142, 0.108, 0.1]);
  part('spine', torso, MAT.waistcoat, [0, 0, 0], [1, 1, 0.68]);
  part('spine', ball, MAT.waistcoat, [0, 0.1, -0.045], [0.118, 0.125, 0.09], [0, 0, 0], false);
  part('spine', new T.TorusGeometry(0.05, 0.013, 10, 28), MAT.collar, [0, 0.492, 0.004], [1, 1, 0.9], [Math.PI / 2 - 0.15, 0, 0]);
  // The head: a skull a little longer than wide, the jaw, a big nose, the moustache and brows, the ears,
  // white hair under the beret.
  const H = Mar.HEAD;
  part('neck', limb(0.044, 0.047, 0.1), MAT.skin, [0, 0.07, -0.006]);
  part('neck', ball, MAT.skin, H, [0.082, 0.1, 0.092]);
  part('neck', ball, MAT.skin, [0, H[1] - 0.05, H[2] - 0.025], [0.068, 0.055, 0.07]);
  part('neck', small, MAT.skin, [0, H[1] - 0.012, H[2] - 0.092], [0.015, 0.026, 0.02], [0.3, 0, 0], false);
  for (const x of [-1, 1]) {
    part('neck', small, MAT.hair, [x * 0.021, H[1] - 0.037, H[2] - 0.083], [0.03, 0.012, 0.018], [0, x * 0.25, x * 0.4], false);
    part('neck', small, MAT.hair, [x * 0.03, H[1] + 0.024, H[2] - 0.079], [0.022, 0.008, 0.01], [0, 0, x * 0.15], false);
    part('neck', small, MAT.eye, [x * 0.029, H[1] + 0.008, H[2] - 0.083], [0.008, 0.008, 0.005], [0, 0, 0], false);
    part('neck', small, MAT.skin, [x * 0.082, H[1] - 0.003, H[2] + 0.01], [0.013, 0.028, 0.02], [0, x * 0.35, 0], false);
    part('neck', small, MAT.hair, [x * 0.078, H[1] + 0.035, H[2] + 0.025], [0.02, 0.026, 0.036], [0.3, 0, x * 0.35]);
  }
  part('neck', new T.SphereGeometry(1, 24, 12, -0.2, Math.PI + 0.4, 1.05, 0.9), MAT.hair, H, [0.086, 0.103, 0.097]);
  part('neck', ball, MAT.beret, [0.008, H[1] + 0.08, H[2] - 0.004], [0.108, 0.034, 0.112], [0.12, 0, -0.15]);
  part('neck', new T.CylinderGeometry(0.004, 0.006, 0.022, 6), MAT.beret, [0.016, H[1] + 0.118, H[2]], [1, 1, 1], [0.12, 0, -0.15], false);
  for (const side of ['R', 'L']) {
    // Shirt sleeves rolled to the elbow, the forearms bare.
    part('sh' + side, ball, MAT.shirt, [0, -0.018, 0], [0.056, 0.064, 0.056]);
    part('sh' + side, limb(0.052, 0.043, 0.25, 0.01), MAT.shirt);
    part('el' + side, new T.TorusGeometry(0.039, 0.016, 10, 22), MAT.shirt, [0, -0.022, 0], [1, 1, 1], [Math.PI / 2, 0, 0]);
    part('el' + side, new T.CylinderGeometry(0.044, 0.043, 0.04, 18), MAT.shirt, [0, -0.008, 0]);
    part('el' + side, limb(0.034, 0.027, 0.215, 0.004), MAT.skin, [0, -0.03, 0]);
    // The hand: a palm, four fingers and a thumb, each on its own joint.
    part('ha' + side, ball, MAT.skin, [0, -0.047, 0.003], [0.035, 0.046, 0.016]);
    Mar.FINGERS.forEach((f, i) => part('f' + side + i, limb(0.0085, 0.0074, f.len - 0.017), MAT.skin, [0, 0, 0], [1, 1, 1], [0, 0, 0], false));
    part('t' + side, limb(0.0105, 0.009, 0.03), MAT.skin, [0, 0, 0], [1, 1, 1], [0, 0, 0], false);
    // Trousers, falling a little wide over the shoes.
    part('hip' + side, limb(0.074, 0.058, 0.43, 0.004), MAT.trousers);
    part('kn' + side, limb(0.059, 0.054, 0.39, 0.004), MAT.trousers);
    part('kn' + side, new T.CylinderGeometry(0.055, 0.062, 0.05, 18), MAT.trousers, [0, -0.395, 0.004]);
    // Leather shoes with a darker sole.
    part('an' + side, ball, MAT.shoe, [0, -0.03, -0.045], [0.044, 0.04, 0.115]);
    part('an' + side, ball, MAT.sole, [0, -0.066, -0.045], [0.047, 0.012, 0.122]);
  }
  // Soft dark spots on the gravel under each shoe and under his body.
  const spot = soft(30, 20, 10, 0.75, 0.6);
  const spots = [0, 1, 2].map((i) => {
    const o = mesh(new T.PlaneGeometry(1, 1), new T.MeshBasicMaterial({ map: spot, transparent: true, depthWrite: false, opacity: i === 2 ? 0.35 : 0.6 }), marius);
    o.rotation.x = -Math.PI / 2;
    o.renderOrder = 1;
    return o;
  });
  // The gravel under the low sun: every point drops along the sun's rays onto the ground.
  const flat = (() => {
    const L = new T.Vector3(SUN.x, SUN.y, -SUN.z),
      h = 0.006;
    return new T.Matrix4().set(1, -L.x / L.y, 0, (L.x * h) / L.y, 0, 0, 0, h, 0, -L.z / L.y, 1, (L.z * h) / L.y, 0, 0, 0, 1);
  })();
  // pose: a pose of marius.js, or null to hide him.
  function showMarius(pose) {
    marius.visible = !!pose?.shown;
    if (!marius.visible) return;
    const J = Mar.skeleton(pose);
    for (const p of parts) {
      p.o.matrix.fromArray(J[p.joint]).multiply(p.local);
      p.o.matrixWorldNeedsUpdate = true;
      if (p.shadow) {
        p.shadow.matrix.multiplyMatrices(flat, p.o.matrix);
        p.shadow.matrixWorldNeedsUpdate = true;
      }
    }
    [pose.feet.l, pose.feet.r].forEach((f, i) => {
      const o = spots[i];
      o.position.copy(v(f.x - Math.sin(f.h) * 0.02, 0.004, f.z - Math.cos(f.h) * 0.02));
      o.rotation.z = -f.h;
      o.scale.set(0.15, 0.3, 1);
      o.material.opacity = 0.6 * Math.max(0, 1 - f.lift * 14) * (f.pitch < -0.2 ? 0.75 : 1);
    });
    const c = new T.Vector3().setFromMatrixPosition(new T.Matrix4().fromArray(J.pelvis));
    spots[2].position.set(c.x, 0.0035, c.z);
    spots[2].scale.set(0.55, 0.45, 1);
  }

  const tmp = new T.Vector3();
  function pixels(p) {
    const d = tmp.copy(p).sub(camera.position).length();
    return (2 * d * Math.tan((camera.fov * Math.PI) / 360)) / Math.max(1, canvas.clientHeight);
  }

  // ---------- Dust, grains and the marks of the landings ----------
  const dustTex = texture(96, 96, (c, w, h) => {
    const rnd = random(64);
    // Layer translucent lobes into one sprite so the expanding plume breaks up at its edges.
    for (let i = 0; i < 18; i++) {
      const angle = rnd() * Math.PI * 2, distance = rnd() * 25;
      const x = w / 2 + Math.cos(angle) * distance, y = h / 2 + Math.sin(angle) * distance;
      const r = 12 + rnd() * 10;
      const plume = c.createRadialGradient(x, y, 0, x, y, r);
      plume.addColorStop(0, 'rgba(226,200,156,.68)');
      plume.addColorStop(1, 'rgba(239,217,174,0)');
      c.fillStyle = plume;
      c.fillRect(x - r, y - r, r * 2, r * 2);
    }
  });
  const dust = [];
  for (let i = 0; i < 40; i++) {
    const s = new T.Sprite(new T.SpriteMaterial({ map: dustTex, transparent: true, depthWrite: false, opacity: 0 }));
    s.visible = false;
    s.renderOrder = 2;
    scene.add(s);
    dust.push({ s, t: 0, life: 0, vx: 0, vy: 0, vz: 0, x: 0, y: 0, z: 0, size: 0, grain: false });
  }
  const grainTex = soft(120, 96, 70, 1, 0.9);
  for (let i = 0; i < 30; i++) {
    const s = new T.Sprite(new T.SpriteMaterial({ map: grainTex, transparent: true, depthWrite: false, opacity: 0 }));
    s.visible = false;
    s.renderOrder = 2;
    scene.add(s);
    dust.push({ s, t: 0, life: 0, vx: 0, vy: 0, vz: 0, x: 0, y: 0, z: 0, size: 0, grain: true });
  }
  let dustSeed = 1;
  // A puff of dust and a spray of grains where a body meets the gravel. strength from 0 to 1 (the speed
  // into the ground over 8 m/s); dir: the way it travels, so the spray goes forward.
  function puff(x, z, strength, dir = [0, 1], grains = true) {
    const rnd = random(dustSeed++);
    const n = Math.round(4 + strength * 8),
      g = grains ? Math.round(4 + strength * 14) : 0;
    let made = 0,
      madeG = 0;
    for (const p of dust) {
      if (p.s.visible) continue;
      if (!p.grain && made >= n) continue;
      if (p.grain && madeG >= g) continue;
      const a = rnd() * Math.PI * 2;
      if (p.grain) {
        madeG++;
        const sp = (0.4 + rnd() * 1.1) * (0.4 + strength);
        Object.assign(p, { t: 0, life: 0.35 + rnd() * 0.25, x, y: 0.01, z, vx: Math.cos(a) * sp * 0.5 + dir[0] * sp * 0.6, vz: Math.sin(a) * sp * 0.5 + dir[1] * sp * 0.6, vy: 0.6 + rnd() * 1.2 * strength, size: 0.006 + rnd() * 0.006 });
      } else {
        made++;
        const sp = (0.12 + rnd() * 0.4) * (0.5 + strength);
        Object.assign(p, { t: 0, life: 0.6 + rnd() * 0.6, x, y: 0.02, z, vx: Math.cos(a) * sp + dir[0] * sp * 0.5, vz: Math.sin(a) * sp + dir[1] * sp * 0.5, vy: 0.12 + rnd() * 0.3 * strength, size: 0.04 + rnd() * 0.04 + strength * 0.06 });
      }
      p.s.material.rotation = a;
      p.s.visible = true;
    }
  }
  function stepDust(dt) {
    let any = false;
    for (const p of dust) {
      if (!p.s.visible) continue;
      p.t += dt;
      if (p.t >= p.life) {
        p.s.visible = false;
        continue;
      }
      any = true;
      const k = p.t / p.life;
      p.x += p.vx * dt;
      p.z += p.vz * dt;
      p.y += p.vy * dt;
      if (p.grain) {
        p.vy -= 9.81 * dt;
        if (p.y < 0.004) {
          p.y = 0.004;
          p.vy = Math.abs(p.vy) > 0.5 ? -p.vy * 0.23 : 0;
          p.vx *= 0.44;
          p.vz *= 0.44;
        }
        p.s.scale.setScalar(Math.max(p.size, 1.6 * pixels(p.s.position)));
        p.s.material.opacity = 0.9 * (1 - k * k);
      } else {
        const drag = Math.exp(-3.7 * dt);
        p.vx *= drag;
        p.vz *= drag;
        p.vy *= Math.exp(-6.3 * dt);
        p.x += dt * k * 0.09;
        p.s.scale.setScalar(p.size * (1 + k * 2.4));
        p.s.material.opacity = 0.5 * (1 - k) * Math.min(1, p.t * 12);
      }
      p.s.position.copy(v(p.x, p.y, p.z));
    }
    return any;
  }
  const marks = new T.Group();
  scene.add(marks);
  // A furrow in the gravel: a dark groove with paler pushed-up edges, longer for a low throw.
  const furrowTex = texture(64, 128, (c, w, h) => {
    for (let y = 0; y < h; y++) {
      const along = Math.sin((Math.PI * y) / h) ** 0.6;
      const g = c.createLinearGradient(0, 0, w, 0);
      g.addColorStop(0, 'rgba(255,246,225,0)');
      g.addColorStop(0.2, `rgba(255,246,225,${0.45 * along})`);
      g.addColorStop(0.36, `rgba(70,48,28,${0.55 * along})`);
      g.addColorStop(0.5, `rgba(60,40,22,${0.7 * along})`);
      g.addColorStop(0.64, `rgba(70,48,28,${0.55 * along})`);
      g.addColorStop(0.8, `rgba(255,246,225,${0.45 * along})`);
      g.addColorStop(1, 'rgba(255,246,225,0)');
      c.fillStyle = g;
      c.fillRect(0, y, w, 1);
    }
  });
  // A crater for a plombée: a dark round hollow with a pale rim.
  const craterTex = texture(64, 64, (c, w, h) => {
    const g = c.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2);
    g.addColorStop(0, 'rgba(60,40,22,.6)');
    g.addColorStop(0.5, 'rgba(80,56,32,.45)');
    g.addColorStop(0.72, 'rgba(255,246,225,.5)');
    g.addColorStop(1, 'rgba(255,246,225,0)');
    c.fillStyle = g;
    c.fillRect(0, 0, w, h);
  });
  function mark(x, z, len, width, dir, round = false) {
    const m = mesh(new T.PlaneGeometry(width, Math.max(width, len)), new T.MeshBasicMaterial({ map: round ? craterTex : furrowTex, transparent: true, depthWrite: false }), marks);
    m.rotation.set(-Math.PI / 2, 0, Math.atan2(-dir[0], dir[1]));
    // The furrow starts where the boule touched and runs on the way it goes.
    m.position.copy(v(x + (dir[0] * len) / 2 - dir[0] * width * 0.3, 0.0025, z + (dir[1] * len) / 2 - dir[1] * width * 0.3));
    m.renderOrder = 1;
  }
  function clearMarks() {
    for (const m of [...marks.children]) {
      marks.remove(m);
      m.geometry.dispose();
      m.material.dispose();
    }
    invalidate();
  }

  // ---------- Rings on the gravel ----------
  function ring(radius, width, color, edge = '#1d2125', edgeAlpha = 0.7) {
    const g = new T.Group();
    const mats = [];
    for (const [inner, outer, c, y, a] of [
      [radius - width / 2 - 0.006, radius + width / 2 + 0.006, edge, 0.005, edgeAlpha],
      [radius - width / 2, radius + width / 2, color, 0.006, 1]
    ]) {
      const m = new T.MeshBasicMaterial({ color: c, transparent: true, opacity: a, depthWrite: false, toneMapped: false });
      mats.push(m);
      const r = mesh(new T.RingGeometry(Math.max(0.001, inner), outer, 72), m, g);
      r.rotation.x = -Math.PI / 2;
      r.position.y = y;
      r.renderOrder = 4;
    }
    g.userData.mats = mats;
    g.visible = false;
    scene.add(g);
    return g;
  }
  // Marks that must stay large enough to see from far: { obj, r, px } keeps obj at least px pixels wide.
  const legible = [];
  const keepLegible = (obj, r, px) => legible.push({ obj, r, px });
  function sizeMarks() {
    for (const { obj, r, px } of legible) if (obj.visible) obj.scale.setScalar(Math.max(1, ((px / 2) * pixels(obj.position)) / r));
  }

  // ---------- The preview ----------
  // The flight: a slim warm white arc with its shadow on the gravel. The roll: a white line with a dark
  // edge. A white ring where the boule lands, a wide ring for the zone at Difficile, a ring where it stops
  // at Facile, and his gold target with a soft zone round it for the spread of his hand.
  // Thin and see-through: from his point of view the arc runs over the jeu, and must never hide it.
  const arcMat = new T.MeshBasicMaterial({ color: '#fff7e6', transparent: true, opacity: 0.6, depthWrite: false, toneMapped: false });
  const arcShadowMat = new T.MeshBasicMaterial({ color: '#2b2116', transparent: true, opacity: 0.2, depthWrite: false, side: T.DoubleSide });
  const lineMat = new T.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, toneMapped: false, side: T.DoubleSide });
  const lineEdgeMat = new T.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, toneMapped: false, side: T.DoubleSide });
  const preview = new T.Group();
  scene.add(preview);
  const landRing = ring(0.1, 0.022, '#fff1d6', '#5a4128', 0.55),
    landArea = ring(0.4, 0.03, '#ffffff', '#1d2125', 0.55),
    stopRing = ring(R + 0.03, 0.016, '#ffffff', '#1d2125', 0.55),
    target = ring(0.12, 0.026, '#ffc83d', '#3a2a08', 0.75),
    targetDot = ring(0.011, 0.022, '#ffc83d', '#3a2a08', 0.75),
    tirRing = ring(R + 0.045, 0.024, '#ffc83d', '#3a2a08', 0.75);
  const landDust = mesh(new T.CircleGeometry(0.16, 32), new T.MeshBasicMaterial({ map: soft(245, 228, 196, 0.8), transparent: true, depthWrite: false, toneMapped: false }));
  landDust.rotation.x = -Math.PI / 2;
  landDust.renderOrder = 3;
  landDust.visible = false;
  keepLegible(landDust, 0.16, 40);
  keepLegible(landRing, 0.1, 26);
  keepLegible(stopRing, R + 0.03, 20);
  keepLegible(target, 0.12, 34);
  keepLegible(targetDot, 0.011, 7);
  keepLegible(tirRing, R + 0.045, 30);
  const spreadZone = mesh(
    new T.CircleGeometry(1, 64),
    new T.MeshBasicMaterial({
      map: texture(128, 128, (c, w, h) => {
        const g = c.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2);
        g.addColorStop(0, 'rgba(255,214,102,.26)');
        g.addColorStop(0.7, 'rgba(255,214,102,.16)');
        g.addColorStop(0.97, 'rgba(255,214,102,.05)');
        g.addColorStop(1, 'rgba(255,214,102,0)');
        c.fillStyle = g;
        c.fillRect(0, 0, w, h);
        // A thin, soft dashed edge.
        c.setLineDash([6, 8]);
        c.lineWidth = 1.5;
        c.strokeStyle = 'rgba(255,200,61,.55)';
        c.beginPath();
        c.arc(w / 2, h / 2, w / 2 - 4, 0, Math.PI * 2);
        c.stroke();
      }),
      transparent: true,
      depthWrite: false,
      toneMapped: false
    })
  );
  spreadZone.rotation.order = 'YXZ';
  spreadZone.renderOrder = 3;
  spreadZone.visible = false;
  const zone = new T.Group();
  for (const z of [6, 10]) {
    const l = mesh(new T.PlaneGeometry(2 * HALF - 0.1, 0.03), new T.MeshBasicMaterial({ color: '#fffaf0', transparent: true, opacity: 0.75, depthWrite: false }), zone);
    l.rotation.x = -Math.PI / 2;
    l.position.copy(v(0, 0.004, z));
  }
  zone.visible = false;
  scene.add(zone);
  function ribbon(points, width, alphas, y, colour) {
    // A flat strip on the gravel along points [{ x, z }].
    const n = points.length;
    const pos = new Float32Array(n * 2 * 3),
      col = new Float32Array(n * 2 * 4),
      idx = [];
    const c = new T.Color(colour);
    for (let i = 0; i < n; i++) {
      const a = points[Math.max(0, i - 1)],
        b = points[Math.min(n - 1, i + 1)];
      const dx = b.x - a.x,
        dz = b.z - a.z;
      const l = Math.hypot(dx, dz) || 1;
      const nx = -dz / l,
        nz = dx / l;
      const p = points[i];
      for (const [k, s] of [
        [0, -1],
        [1, 1]
      ]) {
        pos.set([p.x + (nx * s * width) / 2, y, -(p.z + (nz * s * width) / 2)], (i * 2 + k) * 3);
        col.set([c.r, c.g, c.b, alphas[i]], (i * 2 + k) * 4);
      }
      if (i < n - 1) idx.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2);
    }
    const geo = new T.BufferGeometry();
    geo.setAttribute('position', new T.BufferAttribute(pos, 3));
    geo.setAttribute('color', new T.BufferAttribute(col, 4));
    geo.setIndex(idx);
    return geo;
  }
  function clearPreview() {
    for (const m of [...preview.children]) {
      preview.remove(m);
      m.geometry.dispose();
    }
    for (const r of [landRing, landArea, landDust, stopRing, target, targetDot, tirRing, spreadZone]) r.visible = false;
    zone.visible = false;
    shown = null;
    invalidate();
  }
  // path: the intended path; land: where it first touches the gravel; cut: the share of the roll to show
  // (1, 0.5 or 0); stop: the ring where it stops; area: only the zone where it lands; aim: his target,
  // { x, z }; tir: where the tir aims, { x, z }.
  let shown = null;
  // start: Difficile's only hint, the share of the way he sees as a line on the gravel from the circle,
  // fading out, with no arc and no ring.
  function showPreview(path, { land = null, cut = 1, stop = true, area = false, aim = null, tir = null, cochonnet = false, spread = null, start = 0 } = {}) {
    clearPreview();
    if (start > 0 && path) {
      shown = { path: true, arc: false, roll: 0, stop: false, area: false, target: false, tir: false, start };
      const ground = path.map((p) => ({ x: p.x, z: p.z }));
      let total = 0;
      for (let i = 1; i < ground.length; i++) total += Math.hypot(ground[i].x - ground[i - 1].x, ground[i].z - ground[i - 1].z);
      const pts = [],
        alphas = [];
      let along = 0;
      for (let i = 0; i < ground.length; i++) {
        if (i) along += Math.hypot(ground[i].x - ground[i - 1].x, ground[i].z - ground[i - 1].z);
        if (along > total * start) break;
        pts.push(ground[i]);
        alphas.push(Math.min(1, (total * start - along) / 1.2));
      }
      if (pts.length > 1) {
        const edge = new T.Mesh(ribbon(pts, 0.085, alphas.map((a) => a * 0.4), 0.0035, '#2a2118'), lineEdgeMat);
        edge.renderOrder = 4;
        const line = new T.Mesh(ribbon(pts, 0.045, alphas, 0.0045, '#fff7e6'), lineMat);
        line.renderOrder = 5;
        preview.add(edge, line);
      }
      return invalidate();
    }
    shown = { path: !!path, arc: !!path && !area, roll: path ? cut : 0, stop: !!path && stop && cut >= 1 && !tir, area, target: !!aim && !tir, tir: !!tir, start: 0 };
    zone.visible = cochonnet;
    if (aim) {
      target.position.copy(v(aim.x, 0, aim.z));
      targetDot.position.copy(target.position);
      target.visible = targetDot.visible = !tir;
      if (spread && !tir) {
        spreadZone.visible = true;
        spreadZone.position.copy(v(aim.x, 0.003, aim.z));
        spreadZone.rotation.set(-Math.PI / 2, -spread.yaw, 0);
        // One and a half sigma, and never smaller than the target ring.
        spreadZone.scale.set(Math.max(0.14, spread.across * 1.5), Math.max(0.14, spread.along * 1.5), 1);
      }
    }
    if (tir) {
      tirRing.position.copy(v(tir.x, 0, tir.z));
      tirRing.visible = true;
    }
    if (!path) return invalidate();
    // The flight ends where the engine says it first lands, not at the next sample of the path.
    let landing = path.findIndex((p, i) => i > 0 && (land ? p.t >= land.t - 1e-9 : !p.air));
    if (landing < 0) landing = path.length - 1;
    const flight = path.slice(0, landing);
    const landAt = land ?? path[landing];
    flight.push({ x: landAt.x, y: land ? (land.id === 0 ? RC : R) : landAt.y, z: landAt.z });
    if (!area && flight.length > 2) {
      // The arc stands up from the gravel as the boule flies: true for a roulette, gently squeezed for a high
      // throw (D.drawnHeight), so every style stays in the frame of the aim and looks like itself. Its shadow
      // on the gravel shows where it flies.
      const curve = new T.CatmullRomCurve3(flight.map((p) => v(p.x, Math.max(0.02, D.drawnHeight(p.y)), p.z)));
      const tube = new T.Mesh(new T.TubeGeometry(curve, Math.min(160, flight.length * 3), 0.009, 8), arcMat);
      tube.renderOrder = 5;
      preview.add(tube);
      const shadow = new T.Mesh(
        ribbon(
          flight,
          0.04,
          flight.map((_, i) => Math.min(1, i / 4)),
          0.003,
          '#2b2116'
        ),
        arcShadowMat
      );
      shadow.renderOrder = 3;
      preview.add(shadow);
    }
    if (cut > 0) {
      const roll = [landAt, ...path.slice(landing + 1)];
      let total = 0;
      for (let i = 1; i < roll.length; i++) total += Math.hypot(roll[i].x - roll[i - 1].x, roll[i].z - roll[i - 1].z);
      const pts = [],
        alphas = [];
      let along = 0;
      for (let i = 0; i < roll.length; i++) {
        if (i) along += Math.hypot(roll[i].x - roll[i - 1].x, roll[i].z - roll[i - 1].z);
        if (along > total * cut + 1e-6) break;
        pts.push(roll[i]);
        // A cut line fades over its last 60 cm, so the end does not look like a stop.
        const left = total * cut - along;
        alphas.push(cut < 1 ? Math.min(1, left / 0.6) : 1);
      }
      if (pts.length > 1) {
        const edge = new T.Mesh(ribbon(pts, 0.085, alphas.map((a) => a * 0.4), 0.0035, '#2a2118'), lineEdgeMat);
        edge.renderOrder = 4;
        const line = new T.Mesh(ribbon(pts, 0.045, alphas, 0.0045, '#fff7e6'), lineMat);
        line.renderOrder = 5;
        preview.add(edge, line);
      }
    }
    const lr = area ? landArea : landRing;
    lr.visible = !tir || area;
    lr.position.copy(v(landAt.x, 0, landAt.z));
    // A little cloud of dust where it lands.
    landDust.visible = lr.visible && !area;
    landDust.position.copy(v(landAt.x, 0.004, landAt.z));
    const end = path.at(-1);
    stopRing.visible = stop && cut >= 1 && !tir;
    stopRing.position.copy(v(end.x, 0, end.z));
    invalidate();
  }

  // ---------- The point and the measure ----------
  const marksOf = [];
  const tapes = new T.Group();
  scene.add(tapes);
  const tapeTex = texture(
    512,
    32,
    (c, w, h) => {
      c.fillStyle = '#ffe9a3';
      c.fillRect(0, 0, w, h);
      c.fillStyle = '#2a2116';
      for (let i = 0; i < 50; i++) c.fillRect(i * (w / 50), 0, 2, i % 5 ? 10 : 20);
    },
    { repeat: true }
  );
  function clearMeasure() {
    for (let i = legible.length - 1; i >= 0; i--) if (marksOf.includes(legible[i].obj)) legible.splice(i, 1);
    for (const g of marksOf.splice(0)) {
      scene.remove(g);
      g.traverse((o) => {
        o.geometry?.dispose();
        o.material?.dispose();
      });
    }
    for (const t of [...tapes.children]) {
      tapes.remove(t);
      t.geometry.dispose();
      t.material.map?.dispose();
      t.material.dispose();
    }
    invalidate();
  }
  // Rings round the boules: list [{ x, z, owner, first }]; tape: the tape from the cochonnet to each.
  function measure(list, c, tape = false) {
    clearMeasure();
    for (const b of list) {
      const g = ring(R + (b.first ? 0.035 : 0.028), b.first ? 0.024 : 0.016, COLOURS[b.owner], '#ffffff', 0.9);
      g.position.copy(v(b.x, 0, b.z));
      g.visible = true;
      marksOf.push(g);
      // Seen from the circle, a boule is small: its ring stays 22 px wide (26 for the point).
      legible.push({ obj: g, r: R + 0.035, px: b.first ? 26 : 22 });
      if (!tape || !c) continue;
      const dx = b.x - c.x,
        dz = b.z - c.z,
        d = Math.hypot(dx, dz);
      const from = { x: c.x + (dx / d) * RC, z: c.z + (dz / d) * RC },
        to = { x: b.x - (dx / d) * R, z: b.z - (dz / d) * R };
      const l = Math.max(0.005, Math.hypot(to.x - from.x, to.z - from.z));
      const map = tapeTex.clone();
      map.repeat.set(l / 0.5, 1);
      map.needsUpdate = true;
      const strip = new T.Mesh(new T.PlaneGeometry(l, 0.02), new T.MeshBasicMaterial({ map, depthTest: false, toneMapped: false }));
      strip.renderOrder = 6;
      strip.rotation.set(-Math.PI / 2, 0, Math.atan2(to.z - from.z, to.x - from.x));
      strip.position.copy(v((from.x + to.x) / 2, 0.01, (from.z + to.z) / 2));
      tapes.add(strip);
    }
    invalidate();
  }
  // The cochonnet's marker, the same size on the screen from any distance: a soft red pennant with a
  // white edge that points down at it, and a warm glow on the gravel round it.
  const pin = new T.Sprite(
    new T.SpriteMaterial({
      map: texture(128, 128, (c, w, h) => {
        const path = () => {
          c.beginPath();
          c.moveTo(w / 2, h - 10);
          c.bezierCurveTo(w / 2 - 8, h - 30, w / 2 - 40, h - 52, w / 2 - 40, 48);
          c.arc(w / 2, 48, 40, Math.PI, 0);
          c.bezierCurveTo(w / 2 + 40, h - 52, w / 2 + 8, h - 30, w / 2, h - 10);
          c.closePath();
        };
        c.shadowColor = 'rgba(30,20,10,.45)';
        c.shadowBlur = 8;
        c.shadowOffsetY = 3;
        path();
        c.fillStyle = '#ffffff';
        c.fill();
        c.shadowColor = 'transparent';
        c.save();
        c.translate(w / 2, 60);
        c.scale(0.78, 0.78);
        c.translate(-w / 2, -60);
        path();
        const g = c.createLinearGradient(0, 10, 0, h);
        g.addColorStop(0, '#e8553a');
        g.addColorStop(1, '#b52a17');
        c.fillStyle = g;
        c.fill();
        c.restore();
        c.fillStyle = '#ffffff';
        c.beginPath();
        c.arc(w / 2, 50, 13, 0, Math.PI * 2);
        c.fill();
      }),
      // Hidden behind Marius when he stands in front of it, never behind the gravel.
      depthTest: true,
      transparent: true,
      toneMapped: false
    })
  );
  pin.center.set(0.5, 0);
  pin.renderOrder = 8;
  pin.visible = false;
  scene.add(pin);
  const glow = mesh(new T.CircleGeometry(0.1, 32), new T.MeshBasicMaterial({ map: soft(255, 150, 80, 0.75), transparent: true, depthWrite: false, toneMapped: false }));
  glow.rotation.x = -Math.PI / 2;
  glow.visible = false;
  function placePin() {
    const b = bodies.get(0);
    if (!pin.visible || !b) return;
    glow.position.set(b.m.position.x, 0.003, b.m.position.z);
    glow.scale.setScalar(Math.max(1, (18 * pixels(b.m.position)) / 0.1));
    const k = pixels(b.m.position);
    pin.position.set(b.m.position.x, b.m.position.y + RC + 5 * k, b.m.position.z);
    pin.scale.set(32 * k, 32 * k, 1);
  }

  // ---------- The camera ----------
  let shot = D.aimShot({ cochonnet: null, boules: [] }, 1.5);
  let framing = { kind: 'aim', m: { cochonnet: null, boules: [] }, extra: [] };
  let nudge = 0;
  const aspect = () => Math.max(0.3, canvas.clientWidth / Math.max(1, canvas.clientHeight));
  function frameOf(f) {
    return f.kind === 'jeu' ? D.jeuShot(f.m, aspect()) : D.aimShot(f.m, aspect(), f.extra);
  }
  function applyShot(s) {
    camera.position.copy(vA(s.eye));
    // A heavy hit nudges the view by a centimetre, gone in 150 ms.
    if (nudge > 0) camera.position.y += Math.sin(nudge * 60) * 0.01 * (nudge / 0.15);
    camera.fov = s.fov;
    camera.aspect = aspect();
    camera.lookAt(vA(s.look));
    camera.updateProjectionMatrix();
  }

  // ---------- Drawing ----------
  // quality: what this PC can afford. A laptop that draws too slowly loses the breeze, then the shadow
  // map, then pixels.
  const quality = { shadows: true, breeze: !reduced(), ratio };
  let pending = 0,
    slow = 0,
    frames = 0,
    drawMs = 0;
  const times = [];
  function degrade() {
    if (quality.breeze) quality.breeze = false;
    else if (quality.shadows) {
      quality.shadows = false;
      renderer.shadowMap.enabled = false;
      for (const b of bodies.values()) b.sun.visible = true;
      for (const m of [gravelMat, squareMat, oakMat, barkMat, iron, steel.you, steel.cpu, redWood]) m.needsUpdate = true;
    } else if (ratio > 1) {
      ratio = quality.ratio = 1;
      renderer.setPixelRatio(1);
      renderer.setSize(canvas.clientWidth, canvas.clientHeight, false);
    }
  }
  function draw() {
    const w = canvas.clientWidth,
      h = canvas.clientHeight;
    if (!w || !h) return;
    if (envDirty && gravelMat.map) refreshEnv();
    applyShot(shot);
    sizeMarks();
    placePin();
    const t0 = performance.now();
    renderer.render(scene, camera);
    const dt = performance.now() - t0;
    frames++;
    drawMs += dt;
    times.push(dt);
    if (times.length > 120) times.shift();
    if (dt > 28 && ++slow > 24) {
      slow = 0;
      degrade();
    }
  }
  function invalidate() {
    if (!pending)
      pending = requestAnimationFrame(() => {
        pending = 0;
        draw();
      });
  }
  function resize() {
    const w = canvas.clientWidth,
      h = canvas.clientHeight;
    if (!w || !h) return;
    renderer.setSize(w, h, false);
    if (!moving) shot = frameOf(framing);
    draw();
  }
  new ResizeObserver(resize).observe(canvas);

  // ---------- The breeze ----------
  // For a minute after each action, the leaves and their shade stir very gently, 12 frames a second.
  let breezeUntil = 0,
    breezeTimer = 0;
  function breeze() {
    if (!quality.breeze || reduced()) return;
    breezeUntil = performance.now() + BREEZE.minutes * 60000;
    if (!breezeTimer) breezeTimer = setTimeout(stir, 1000 / BREEZE.fps);
  }
  function stir() {
    breezeTimer = 0;
    const now = performance.now();
    if (!quality.breeze || now > breezeUntil || reduced()) return;
    setWind(now / 1000);
    if (!moving && !document.hidden) invalidate();
    breezeTimer = setTimeout(stir, 1000 / BREEZE.fps);
  }
  function setWind(t) {
    parasols.forEach((shade, i) => { shade.rotation.z = 0.018 * Math.sin(t * 1.6 + i); });
    shared.uTime.value = t % 1000;
    shared.uSway.value.set(Math.sin(t * 0.7) * BREEZE.shade, Math.cos(t * 0.5) * BREEZE.shade);
  }
  addEventListener('pointerdown', breeze, { passive: true });

  // ---------- What lies on the terrain ----------
  let moving = false,
    cochonnet = null,
    glideId = 0;
  // Puts every body at rest where the game says: { cochonnet, boules: [{ id, owner, x, z, dead }] }.
  function setState(m) {
    const keep = new Set();
    cochonnet = m.cochonnet && !m.cochonnet.dead ? m.cochonnet : null;
    if (cochonnet) {
      place(bodyOf(0, null), cochonnet.x, RC, cochonnet.z);
      keep.add(0);
      glow.visible = pin.visible = true;
      aimSun(cochonnet.x, cochonnet.z);
    } else glow.visible = pin.visible = false;
    for (const b of m.boules) {
      if (b.dead) continue;
      place(bodyOf(b.id, b.owner), b.x, R, b.z);
      keep.add(b.id);
    }
    for (const id of [...bodies.keys()]) if (!keep.has(id)) drop(id);
    invalidate();
  }
  // The camera to the aim of a mène, or down to its jeu: kind 'aim' or 'jeu'. Eased, at a calm pace.
  // keep: stay still while the points are already well in view, so the place he clicked does not slide.
  function frame(kind, m, extra = [], keep = false) {
    framing = { kind, m, extra };
    breeze();
    if (
      keep &&
      !moving &&
      extra.every((p) => {
        const q = D.project(shot, aspect(), [p.x, 0, p.z]);
        return q.z > 0 && Math.abs(q.x) < 0.88 && Math.abs(q.y) < 0.88;
      })
    )
      return Promise.resolve();
    return glideTo(frameOf(framing));
  }
  function glideTo(to, min = 1.4) {
    const id = ++glideId;
    if (reduced() || moving) {
      if (!moving) shot = to;
      invalidate();
      return Promise.resolve();
    }
    const from = shot,
      ms = D.moveTime(from, to, min) * 1000;
    if (D.turnOf(from, to) < 0.05 && Math.hypot(from.eye[0] - to.eye[0], from.eye[1] - to.eye[1], from.eye[2] - to.eye[2]) < 0.01) {
      shot = to;
      invalidate();
      return Promise.resolve();
    }
    canvas.dataset.phase = 'glide';
    const start = performance.now();
    return new Promise((resolve) => {
      function tick(now) {
        if (id !== glideId) return resolve();
        const k = Math.min(1, (now - start) / ms);
        shot = D.blend(from, to, D.ease(k));
        draw();
        if (k < 1) requestAnimationFrame(tick);
        else {
          canvas.dataset.phase = 'still';
          resolve();
        }
      }
      requestAnimationFrame(tick);
    });
  }
  // Plays a throw. ids name the bodies in the order of the frames, owners their players, after the mène
  // as it lies after the throw. sound(name, info) plays the events: 'land', 'hit', 'board', and 'roll'
  // with the speed of the fastest body on the ground at every frame. rest() is called once everything has
  // stopped, before the camera comes down onto the jeu. who: 'cpu' shows Marius in the circle.
  const AIR_SPIN = { roulette: 0.5, demi: -1.5, plombee: -3, tir: -1, cochonnet: -1.5 };
  // The length of the furrow per style, in metres (GPT-6.2 Astra and Sol).
  const FURROW = { roulette: 0.05, demi: 0.14, plombee: 0.06, tir: 0.16, cochonnet: 0.05 };
  function animate(sim, ids, owners, after, { sound = () => {}, rest = () => {}, style = 'demi', who = null } = {}) {
    clearPreview();
    clearMeasure();
    glideId++;
    const items = ids.map((id, i) => bodyOf(id, owners[i]));
    const k = items.length - 1;
    const thrownStyle = ids[k] === 0 ? 'cochonnet' : style;
    // The marker waits for the cochonnet to land when it is the one thrown.
    if (ids[k] === 0) pin.visible = glow.visible = false;
    const frames = sim.frames;
    const final = after.cochonnet && !after.cochonnet.dead ? after : { ...after, cochonnet: null };
    framing = { kind: 'jeu', m: final, extra: [] };
    const firstLand = sim.events.find((x) => x.type === 'land' && x.id === ids[k]);
    const dirOf = (e) => {
      const i = Math.min(frames.length - 1, Math.round(e.t * 60) + 1),
        p = frames[Math.max(0, i - 2)].b[k],
        q = frames[i].b[k];
      const d = Math.hypot(q[0] - p[0], q[2] - p[2]) || 1;
      return [(q[0] - p[0]) / d, (q[2] - p[2]) / d];
    };
    const furrow = (e) => {
      const dir = dirOf(e);
      if (thrownStyle === 'plombee') mark(e.x, e.z, 0.06, 0.09, dir, true);
      else mark(e.x, e.z, FURROW[thrownStyle] ?? 0.1, e.id === 0 ? 0.035 : 0.06, dir);
    };
    if (reduced()) {
      const last = frames.at(-1).b;
      items.forEach((b, i) => place(b, last[i][0], last[i][1], last[i][2]));
      if (firstLand) furrow(firstLand);
      shot = frameOf(framing);
      aimSun(last[k][0], last[k][2]);
      sound('land', { speed: firstLand?.speed ?? 3, style: thrownStyle, id: ids[k] });
      rest();
      invalidate();
      return Promise.resolve();
    }
    const plan = D.throwPlan(sim, k, ids.map(D.radiusOf), shot, final, aspect(), who, who === 'cpu' ? Mar.INTRO + Mar.CUE : 0);
    // Marius's own throw: he walks in and throws, and the camera's plan waits for his swing, so the boule
    // leaves his hand on the first frame of the physics.
    const cast = who === 'cpu' ? Mar.castOf(sim, ids, k, thrownStyle, plan, after) : null;
    const offset = cast ? cast.offset : 0;
    moving = true;
    canvas.dataset.phase = 'throw';
    const events = sim.events.slice();
    const landed = new Set();
    const airSpin = AIR_SPIN[thrownStyle] ?? -1.5;
    let prevT = 0,
      late = 0,
      rested = false;
    items.forEach((b, i) => place(b, frames[0].b[i][0], frames[0].b[i][1], frames[0].b[i][2]));
    items[k].m.visible = false;
    items[k].sh.visible = items[k].sun.visible = false;
    const start = performance.now();
    let last = start;
    return new Promise((resolve) => {
      function tick(now) {
        const clock = (now - start) / 1000,
          t = Math.min(plan.total, clock - offset),
          dt = Math.min(0.1, (now - last) / 1000);
        // The time between two frames is what he sees: under 22 frames a second for 20 frames, this PC
        // gets a lighter picture (the time spent in render() alone misses the GPU's own work).
        if (now - last > 45 && ++late > 20) {
          late = 0;
          degrade();
        }
        last = now;
        const tp = Math.max(0, Math.min(sim.time, t - plan.lead));
        // The boule shows in the hand a moment before it leaves, or all along in Marius's hand.
        const shown = cast ? true : t >= plan.lead - 0.05;
        items[k].m.visible = items[k].sh.visible = shown;
        items[k].sun.visible = shown && !quality.shadows;
        let i = Math.min(frames.length - 2, Math.max(0, Math.floor(tp * 60)));
        while (i < frames.length - 2 && frames[i + 1].t < tp) i++;
        while (i > 0 && frames[i].t > tp) i--;
        const a = frames[i].b,
          b = frames[i + 1].b,
          f = Math.min(1, Math.max(0, (tp - frames[i].t) / (frames[i + 1].t - frames[i].t || 1)));
        const step = tp - prevT;
        let fastest = 0;
        items.forEach((body, n) => {
          const at = (j) => a[n][j] + (b[n][j] - a[n][j]) * f;
          const x = at(0),
            y = at(1),
            z = at(2);
          body.shake = Math.max(0, body.shake - dt);
          const air = y > body.r + 0.004;
          if (air) {
            // In flight: the spin of the style, round the axis across its way.
            const vx = b[n][0] - a[n][0],
              vz = b[n][2] - a[n][2],
              l = Math.hypot(vx, vz) || 1,
              q = 2 * Math.PI * body.r * (n === k ? airSpin : 0);
            spin(body, (vx / l) * q, (vz / l) * q, step);
          } else {
            const qx = a[n][3] ?? 0,
              qz = a[n][4] ?? 0;
            spin(body, qx + ((b[n][3] ?? 0) - qx) * f, qz + ((b[n][4] ?? 0) - qz) * f, step);
            if (step > 0) fastest = Math.max(fastest, Math.hypot(b[n][0] - a[n][0], b[n][2] - a[n][2]) / (frames[i + 1].t - frames[i].t || 1));
          }
          // The plombée beds in: 2 mm into the gravel where it settles (GPT-6.2 Sol).
          const bed = n === k && thrownStyle === 'plombee' && !air && firstLand && tp > firstLand.t ? 0.002 : 0;
          place(body, x, y - bed, z);
        });
        prevT = tp;
        const pose = cast ? cast.at(clock) : null;
        if (pose?.held) {
          const g = Mar.gripOf(pose);
          place(items[k], g[0], g[1], g[2]);
        }
        if (t >= plan.lead) sound('roll', { speed: fastest });
        while (events.length && events[0].t <= tp && t >= plan.lead) {
          const e = events.shift();
          if (e.type === 'land') {
            const first = !landed.has(e.id);
            sound('land', { speed: e.speed, style: e.id === ids[k] ? thrownStyle : 'demi', id: e.id, again: !first });
            if (first) {
              landed.add(e.id);
              const s = Math.min(1, e.speed / 8);
              puff(e.x, e.z, e.id === 0 ? s * 0.4 : s, dirOf(e), e.id !== 0);
              furrow(e);
            }
          } else if (e.type === 'hit' && e.speed > 0.2) {
            sound('hit', { speed: e.speed, wood: e.a === 0 || e.b === 0 });
            // The struck body trembles; a hard hit lifts a little dust and nudges the view.
            const struck = items.find((x) => x.id === e.b) ?? items.find((x) => x.id === e.a);
            if (struck) {
              struck.shake = 0.06;
              struck.shakeAmp = Math.min(0.0015, 0.0006 * e.speed);
              const sx = struck.m.position.x - e.x,
                sz = -struck.m.position.z - e.z,
                l = Math.hypot(sx, sz) || 1;
              struck.shakeDir = [sx / l, sz / l];
            }
            if (e.speed > 1) puff(e.x, e.z, Math.min(0.5, e.speed / 8), [0, 1], false);
            if (e.speed > 2.5 && !(e.a === 0 || e.b === 0)) nudge = 0.15;
          } else if (e.type === 'board') sound('board', { speed: 1 });
        }
        nudge = Math.max(0, nudge - dt);
        // The small shadow map follows the thrown body.
        const tb = items[k].m.position;
        aimSun(tb.x, -tb.z);
        const dusty = stepDust(dt);
        shot = plan.at(t);
        applyShot(shot);
        showMarius(pose);
        draw();
        if (!rested && t >= plan.end) {
          rested = true;
          canvas.dataset.phase = 'rest';
          sound('roll', { speed: 0 });
          rest();
        } else if (!rested && t >= plan.lead) canvas.dataset.phase = 'fly';
        if (t < plan.total || dusty) requestAnimationFrame(tick);
        else {
          moving = false;
          showMarius(null);
          canvas.dataset.phase = 'still';
          if (!rested) rest();
          sound('roll', { speed: 0 });
          shot = frameOf(framing);
          const c = final.cochonnet;
          if (c) aimSun(c.x, c.z);
          breeze();
          draw();
          resolve();
        }
      }
      requestAnimationFrame(tick);
    });
  }
  // A dead boule fades away after the throw.
  function fadeOut(ids) {
    const list = ids.map((id) => bodies.get(id)).filter(Boolean);
    if (!list.length) return Promise.resolve();
    if (reduced()) {
      ids.forEach(drop);
      invalidate();
      return Promise.resolve();
    }
    for (const b of list) {
      b.m.material = b.m.material.clone();
      b.m.material.transparent = true;
    }
    const start = performance.now();
    return new Promise((resolve) => {
      function tick(now) {
        const k = Math.min(1, (now - start) / 700);
        for (const b of list) {
          b.m.material.opacity = 1 - k;
          b.sh.material.opacity = b.sun.material.opacity = 1 - k;
        }
        draw();
        if (k < 1) requestAnimationFrame(tick);
        else {
          ids.forEach(drop);
          invalidate();
          resolve();
        }
      }
      requestAnimationFrame(tick);
    });
  }
  // The umpire puts the cochonnet back where it counts: it slides there in half a second.
  function slide(id, x, z) {
    const b = bodies.get(id);
    if (!b) return Promise.resolve();
    const from = { x: b.m.position.x, z: -b.m.position.z };
    if (reduced() || Math.hypot(from.x - x, from.z - z) < 0.002) {
      place(b, x, b.r, z);
      invalidate();
      return Promise.resolve();
    }
    const start = performance.now();
    return new Promise((resolve) => {
      function tick(now) {
        const k = D.ease((now - start) / 600);
        place(b, from.x + (x - from.x) * k, b.r, from.z + (z - from.z) * k);
        draw();
        if (k < 1) requestAnimationFrame(tick);
        else resolve();
      }
      requestAnimationFrame(tick);
    });
  }

  // ---------- The mouse, and the tests ----------
  const ray = new T.Raycaster(),
    ndc = new T.Vector2(),
    ground = new T.Plane(new T.Vector3(0, 1, 0), 0),
    hit = new T.Vector3();
  // The point of the gravel under a click, in engine metres, or null off the ground.
  function pick(clientX, clientY) {
    const r = canvas.getBoundingClientRect(),
      z = window.Zoom ? Zoom.z() : 1;
    const x = (clientX - r.left) / z,
      y = (clientY - r.top) / z;
    applyShot(shot);
    ndc.set((2 * x) / canvas.clientWidth - 1, 1 - (2 * y) / canvas.clientHeight);
    ray.setFromCamera(ndc, camera);
    if (!ray.ray.intersectPlane(ground, hit)) return null;
    return { x: hit.x, z: -hit.z };
  }
  // Where a point of the terrain is in the window, in the coordinates of a click.
  function client(x, z, y = 0) {
    applyShot(shot);
    const p = v(x, y, z).project(camera),
      r = canvas.getBoundingClientRect(),
      k = window.Zoom ? Zoom.z() : 1;
    return { x: r.left + ((1 + p.x) * canvas.clientWidth * k) / 2, y: r.top + ((1 - p.y) * canvas.clientHeight * k) / 2 };
  }
  // Where a body is drawn, in CSS pixels of the canvas, for the tests.
  function bodyAt(id) {
    const b = bodies.get(id);
    if (!b) return null;
    applyShot(shot);
    const p = b.m.position.clone().project(camera);
    return { x: ((1 + p.x) * canvas.clientWidth) / 2, y: ((1 - p.y) * canvas.clientHeight) / 2 };
  }
  // How many CSS pixels of the canvas 10 cm of gravel take at a point, across and along the terrain.
  function scale(x, z) {
    const a = client(x, z),
      b = client(x + 0.1, z),
      c = client(x, z + 0.1),
      k = window.Zoom ? Zoom.z() : 1;
    return { across: Math.hypot(b.x - a.x, b.y - a.y) / k, along: Math.hypot(c.x - a.x, c.y - a.y) / k };
  }
  resize();
  canvas.dataset.phase = 'still';
  breeze();
  return {
    setState,
    frame,
    showPreview,
    clearPreview,
    animate,
    measure,
    clearMeasure,
    clearMarks,
    fadeOut,
    slide,
    pick,
    client,
    bodyAt,
    scale,
    aspect,
    shot: () => shot,
    // What the preview shows, for the tests.
    previewShown: () => shown,
    // How this PC draws: the quality kept, and the time of the recent frames in milliseconds.
    quality: () => ({ ...quality, frames, meanMs: frames ? drawMs / frames : 0, recent: [...times] }),
    // For the tests: show one shot of the camera; draw n frames now and say how long they took.
    setShot(s) {
      shot = s;
      draw();
    },
    bench(n = 30) {
      const gl = renderer.getContext(),
        px = new Uint8Array(4),
        list = [];
      for (let i = 0; i < n; i++) {
        setWind(i * 0.1);
        const t0 = performance.now();
        draw();
        gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
        list.push(performance.now() - t0);
      }
      return list;
    },
    redraw: invalidate,
    // For checks by hand in the console.
    three: { scene, renderer, camera, steel, envMap: () => envMap }
  };
}
