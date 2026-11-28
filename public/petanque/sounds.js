// The sounds of the pétanque, made by the browser with Web Audio on top of lib/sound.js: no sound file.
// They follow « Couper le son » and play nothing before his first click, like every other sound.
//
//   land     the gravel crunch of a landing, louder and longer for a faster fall, a dull thud for a plombée
//   roll     a soft rumble of gravel that follows the speed of the rolling boule and fades as it stops
//   hit      a bright steel « clac » between two boules, a duller wooden « toc » on the cochonnet
//   board    the thud of a boule against an oak board
//   carreau, biberon   a short fanfare with a patter of applause, a two-note bell with an « oh » of the café
//   the square: very soft cicadas, the fountain, a few birds and the murmur of the café, ducked under the
//   game sounds, and stopped while the window is hidden.
//
// The sounds sit between about 200 and 2,000 Hz, as docs/design.md asks; only the cicadas and the birds of
// the ambience go higher, very softly. The roll lasts as long as the boule rolls.

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
// The loudness of the roll for a boule at v m/s: silent at rest, rising softly with the speed.
export const rollGain = (v) => (v <= 0.03 ? 0 : 0.26 * Math.min(1, v / 3) ** 0.7);
// The loudness of a landing: a faster fall into the gravel is louder. The light cochonnet lands softly, a
// second touch (the hop) at a fifth (GPT-6.2 Astra).
export const landGain = (speed, { id = 1, again = false } = {}) => clamp(speed / 7, 0.15, 1) * (id === 0 ? 0.35 : 1) * (again ? 0.2 : 1);
// The loudness of a hit, by the speed of the two bodies towards each other.
export const hitGain = (speed) => clamp(speed / 3, 0.12, 1);
// How long the crunch of a landing lasts, by style, in seconds.
const CRUNCH = { roulette: 0.16, demi: 0.28, plombee: 0.22, tir: 0.3, cochonnet: 0.12 };
const THUD = { roulette: 0.45, demi: 0.8, plombee: 1.25, tir: 0.9, cochonnet: 0.3 };

export function createSounds(win = window) {
  let ctx = null,
    out = null,
    bus = null,
    amb = null,
    noise = null,
    grain = null;
  // The audio of lib/sound.js, or null while the sound is off or before his first click.
  function ready() {
    const a = win.Sound?.audio?.();
    if (!a) return null;
    if (a.ctx !== ctx) {
      ctx = a.ctx;
      out = a.out;
      bus = ctx.createGain();
      bus.gain.value = 0.9;
      bus.connect(out);
      const len = ctx.sampleRate * 2;
      noise = ctx.createBuffer(1, len, ctx.sampleRate);
      grain = ctx.createBuffer(1, len, ctx.sampleRate);
      const n = noise.getChannelData(0),
        g = grain.getChannelData(0);
      for (let i = 0; i < len; i++) n[i] = Math.random() * 2 - 1;
      // Gravel: sparse little clicks of random strength, about 900 a second, each a few samples long.
      for (let i = 0; i < len; i += Math.floor(ctx.sampleRate / 900 * (0.3 + Math.random() * 1.4))) {
        const a = (Math.random() * 2 - 1) * (0.3 + Math.random() * 0.7);
        for (let k = 0; k < 6 && i + k < len; k++) g[i + k] += a * (1 - k / 6);
      }
    }
    return ctx;
  }
  const env = (node, t, vol, attack, len) => {
    node.gain.setValueAtTime(0.0001, t);
    node.gain.exponentialRampToValueAtTime(Math.max(0.0002, vol), t + attack);
    node.gain.exponentialRampToValueAtTime(0.0001, t + len);
  };
  function burst(buffer, at, len, vol, freq, q = 1, type = 'bandpass', sweep = 0, rate = 1, dest = bus) {
    const t = ctx.currentTime + at;
    const s = ctx.createBufferSource(),
      f = ctx.createBiquadFilter(),
      g = ctx.createGain();
    s.buffer = buffer;
    s.playbackRate.value = rate;
    f.type = type;
    f.Q.value = q;
    f.frequency.setValueAtTime(freq, t);
    if (sweep) f.frequency.exponentialRampToValueAtTime(freq * sweep, t + len);
    env(g, t, vol, 0.004, len);
    s.connect(f).connect(g).connect(dest);
    s.start(t, Math.random() * 1.5);
    s.stop(t + len + 0.05);
  }
  function tone(freq, at, len, vol, type = 'sine', slide = 0, dest = bus) {
    const t = ctx.currentTime + at;
    const o = ctx.createOscillator(),
      g = ctx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    if (slide) o.frequency.exponentialRampToValueAtTime(freq * slide, t + len);
    env(g, t, vol, 0.003, len);
    o.connect(g).connect(dest);
    o.start(t);
    o.stop(t + len + 0.05);
  }
  // The ambience steps aside for a moment under each game sound.
  function duck() {
    if (!amb) return;
    const t = ctx.currentTime;
    amb.gain.cancelScheduledValues(t);
    amb.gain.setTargetAtTime(0.45, t, 0.03);
    amb.gain.setTargetAtTime(1, t + 0.9, 0.5);
  }

  // ---------- The game ----------
  function land({ speed = 3, style = 'demi', id = 1, again = false } = {}) {
    if (!ready()) return;
    duck();
    const g = landGain(speed, { id, again });
    const len = CRUNCH[style] ?? 0.25;
    // The crunch: gravel grains, bright then darker as they settle.
    burst(grain, 0, len, 0.9 * g, 1500, 0.8, 'bandpass', 0.6, 1);
    burst(grain, 0.012, len * 0.8, 0.5 * g, 800, 0.9, 'bandpass', 0.7, 0.8);
    // The weight of steel into the ground: a short low thud, deep for a plombée.
    if (id !== 0) tone(200, 0, 0.14, 0.42 * g * (THUD[style] ?? 0.8), 'sine', 0.72);
    burst(noise, 0, 0.1, 0.25 * g, 420, 0.8, 'bandpass');
  }
  // The roll: one rumble that follows the speed, made of the same grains, slower and darker.
  let roller = null;
  function roll({ speed = 0 } = {}) {
    if (!ready()) return;
    const t = ctx.currentTime,
      g = rollGain(speed);
    if (!roller && g > 0) {
      const s = ctx.createBufferSource(),
        f = ctx.createBiquadFilter(),
        lo = ctx.createBiquadFilter(),
        gain = ctx.createGain();
      s.buffer = grain;
      s.loop = true;
      f.type = 'bandpass';
      f.frequency.value = 700;
      f.Q.value = 0.6;
      lo.type = 'lowpass';
      lo.frequency.value = 1800;
      gain.gain.value = 0.0001;
      s.connect(f).connect(lo).connect(gain).connect(bus);
      s.start(t, Math.random());
      roller = { s, f, gain };
    }
    if (!roller) return;
    roller.gain.gain.setTargetAtTime(Math.max(0.0001, g), t, g > 0 ? 0.05 : 0.12);
    roller.s.playbackRate.setTargetAtTime(0.55 + 0.25 * Math.min(speed, 3), t, 0.08);
    roller.f.frequency.setTargetAtTime(450 + 180 * Math.min(speed, 3), t, 0.08);
    if (g === 0) {
      const r = roller;
      roller = null;
      r.s.stop(t + 0.6);
    }
  }
  function hit({ speed = 1, wood = false } = {}) {
    if (!ready()) return;
    duck();
    const g = hitGain(speed);
    if (wood) {
      // The wooden cochonnet: a short hollow « toc ».
      tone(640, 0, 0.07, 0.35 * g, 'triangle', 0.85);
      tone(1010, 0, 0.045, 0.16 * g, 'sine');
      burst(noise, 0, 0.025, 0.25 * g, 1700, 2);
    } else {
      // Steel on steel: a bright « clac » of three ringing partials and a click.
      tone(1180, 0, 0.26, 0.3 * g);
      tone(1655, 0, 0.17, 0.2 * g);
      tone(1985, 0, 0.11, 0.14 * g);
      burst(noise, 0, 0.018, 0.45 * g, 2000, 1.5);
    }
  }
  function board() {
    if (!ready()) return;
    duck();
    tone(190, 0, 0.16, 0.42, 'sine', 0.8);
    tone(520, 0, 0.06, 0.18, 'triangle', 0.7);
    burst(noise, 0, 0.09, 0.3, 380, 0.9);
  }
  function celebrate(kind) {
    if (!ready()) return;
    duck();
    if (kind === 'carreau') {
      // A short fanfare, and the café claps.
      [523, 659, 784, 1047].forEach((f, i) => {
        const t = i * 0.1;
        tone(f, t, i === 3 ? 0.5 : 0.16, 0.16, 'sawtooth');
        tone(f, t, i === 3 ? 0.5 : 0.16, 0.12, 'triangle');
      });
      for (let i = 0; i < 26; i++) burst(noise, 0.35 + Math.random() * 0.6, 0.03, 0.12 + Math.random() * 0.1, 1200 + Math.random() * 800, 1.4);
    } else {
      // The biberon: a bell of two notes and a soft « oh ».
      tone(784, 0, 0.5, 0.18);
      tone(784 * 2.0, 0, 0.25, 0.04);
      tone(1047, 0.16, 0.6, 0.18);
      burst(noise, 0.05, 0.7, 0.1, 480, 3, 'bandpass', 1.4);
    }
  }

  // ---------- The square ----------
  let timers = [],
    wanted = false;
  function startAmbience() {
    wanted = true;
    if (amb || !ready() || win.document?.hidden) return;
    amb = ctx.createGain();
    amb.gain.value = 0.0001;
    amb.gain.setTargetAtTime(1, ctx.currentTime, 1.5);
    amb.connect(out);
    const nodes = [];
    const loop = (buffer, type, freq, q, vol) => {
      const s = ctx.createBufferSource(),
        f = ctx.createBiquadFilter(),
        g = ctx.createGain();
      s.buffer = buffer;
      s.loop = true;
      f.type = type;
      f.frequency.value = freq;
      f.Q.value = q;
      g.gain.value = vol;
      s.connect(f).connect(g).connect(amb);
      s.start(ctx.currentTime, Math.random() * 1.5);
      nodes.push(s);
      return g;
    };
    const lfo = (freq, depth, target, type = 'sine') => {
      const o = ctx.createOscillator(),
        d = ctx.createGain();
      o.type = type;
      o.frequency.value = freq;
      d.gain.value = depth;
      o.connect(d).connect(target);
      o.start();
      nodes.push(o);
    };
    // Two cicadas: a buzz that pulses 28 times a second, and swells and rests in turn.
    const cicadas = [4200, 3700].map((f, i) => {
      const g = loop(noise, 'bandpass', f, 7, 0.0001);
      const pulse = ctx.createGain();
      g.disconnect();
      g.connect(pulse).connect(amb);
      pulse.gain.value = 0.5;
      lfo(26 + i * 5, 0.5, pulse.gain, 'square');
      return g;
    });
    const swell = (g, i) => {
      const t = ctx.currentTime,
        on = 3 + Math.random() * 4;
      g.gain.setTargetAtTime(0.02 + Math.random() * 0.012, t, 0.6);
      g.gain.setTargetAtTime(0.0001, t + on, 0.8);
      timers.push(setTimeout(() => amb && swell(g, i), (on + 2 + Math.random() * 4) * 1000));
    };
    cicadas.forEach((g, i) => timers.push(setTimeout(() => amb && swell(g, i), i * 2500)));
    // The fountain: a soft splash that breathes.
    const water = loop(noise, 'bandpass', 950, 0.5, 0.012);
    lfo(0.23, 0.004, water.gain);
    // The café: a low murmur in the rhythm of talk.
    const talk = loop(noise, 'bandpass', 430, 1.3, 0.008);
    lfo(3.1, 0.004, talk.gain);
    lfo(4.7, 0.003, talk.gain);
    // Now and then a bird.
    const bird = () => {
      if (!amb) return;
      const n = 2 + Math.floor(Math.random() * 3),
        base = 2500 + Math.random() * 700;
      for (let i = 0; i < n; i++) tone(base, i * 0.11, 0.07, 0.012, 'sine', 1.25, amb);
      timers.push(setTimeout(bird, 7000 + Math.random() * 11000));
    };
    timers.push(setTimeout(bird, 4000));
    amb.nodes = nodes;
  }
  function stopAmbience(forget = true) {
    if (forget) wanted = false;
    timers.forEach(clearTimeout);
    timers = [];
    if (!amb) return;
    const a = amb;
    amb = null;
    a.gain.setTargetAtTime(0.0001, ctx.currentTime, 0.2);
    setTimeout(() => {
      a.nodes.forEach((n) => n.stop());
      a.disconnect();
    }, 900);
  }
  win.addEventListener?.('gg-sound', (e) => {
    if (!e.detail?.on) {
      stopAmbience(false);
      roll({ speed: 0 });
    } else if (wanted) setTimeout(startAmbience, 100);
  });
  win.document?.addEventListener?.('visibilitychange', () => {
    if (win.document.hidden) stopAmbience(false);
    else if (wanted) startAmbience();
  });
  return {
    land,
    roll,
    hit,
    board,
    celebrate,
    startAmbience,
    stopAmbience,
    // The scene's events: land, roll, hit and board, with what it knows of them.
    play(name, info = {}) {
      ({ land, roll, hit, board })[name]?.(info);
    },
    ambient: () => !!amb
  };
}
