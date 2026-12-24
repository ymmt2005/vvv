// This Video Is Three Files: a tour of VVV by a video that takes itself apart.
//
// The code on screen is read from these three files, the timeline is this movie's timeline,
// the piano roll shows the notes you hear, and the mouths follow the voice clips.
import {
  defineMovie, text, seg, clamp, lerp, tween, rng, spring, FONT_FAMILY,
  outBack, outCubic, inCubic, inOutCubic, outQuart, outExpo,
} from 'vvv';

const INK = '#15131c';
const PAPER = '#fbf3e4';
const RED = '#ff4a30';
const YELLOW = '#ffb70f';
const BLUE = '#2f55ff';
const PINK = '#ff9ac1';
const GREEN = '#12a67c';
const NAVY = '#1c37c4';

// Each host is a V, and each V speaks for one of the three files.
const HOSTS = [
  { who: 'red', color: RED, deep: '#b92a14', file: 'script.json', on: PAPER },
  { who: 'yellow', color: YELLOW, deep: '#d98a00', file: 'music.json', on: INK },
  { who: 'blue', color: BLUE, deep: NAVY, file: 'movie.js', on: PAPER },
];

const TAU = Math.PI * 2;

// ---------- what the movie knows about itself ----------

/** Loudness of each voice clip, 100 values a second from 0 to 1, by line id. */
const loudness = new Map();
/** The source text of the three files. */
const source = {};

const here = (path) => new URL(path, import.meta.url);

async function loadClips(timeline) {
  const ctx = new OfflineAudioContext(1, 1, 48000);
  await Promise.all(timeline.lines.filter((l) => l.file).map(async (l) => {
    const res = await fetch(here(`voice/${l.file}`));
    const pcm = (await ctx.decodeAudioData(await res.arrayBuffer())).getChannelData(0);
    const levels = Array.from({ length: Math.ceil(pcm.length / 480) }, (_, i) => {
      let sum = 0;
      for (let k = i * 480; k < Math.min(pcm.length, (i + 1) * 480); k++) sum += pcm[k] ** 2;
      return Math.sqrt(sum / 480);
    });
    const peak = Math.max(...levels);
    loudness.set(l.id, levels.map((v) => Math.min(1, (v / peak) * 1.25)));
  }));
}

/** How loud a line is at a time: from its clip, or a steady flap before "vvv voice" has run. */
function level(line, t) {
  if (t < line.start || t >= line.end) return 0;
  const clip = loudness.get(line.id);
  if (!clip) return 0.3 + 0.6 * Math.abs(Math.sin((t - line.start) * 16));
  const i = (t - line.start) * 100;
  const at = (k) => clip[clamp(Math.floor(k), 0, clip.length - 1)];
  return (at(i - 2) + at(i) + at(i + 2)) / 3;
}

/** How loud a speaker is now. */
const voiceOf = (s, who) => Math.max(0, ...s.lines.filter((l) => l.who === who).map((l) => level(l, s.t)));

/** 1 on each beat of the music, falling to 0 before the next. */
const beat = (s) => (1 - (s.beat % 1)) ** 2;

// ---------- drawing helpers ----------

function fill(g, color, w, h) {
  g.fillStyle = color;
  g.fillRect(0, 0, w, h);
}

function rect(g, x, y, w, h, r, color) {
  if (w <= 0 || h <= 0) return;
  g.beginPath();
  g.roundRect(x, y, w, h, Math.min(r, w / 2, h / 2));
  g.fillStyle = color;
  g.fill();
}

function oval(g, x, y, rx, ry, color, rot = 0) {
  g.beginPath();
  g.ellipse(x, y, Math.max(0, rx), Math.max(0, ry), rot, 0, TAU);
  g.fillStyle = color;
  g.fill();
}

function line(g, pts, width, color) {
  g.beginPath();
  pts.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
  g.lineWidth = width;
  g.lineCap = 'round';
  g.lineJoin = 'round';
  g.strokeStyle = color;
  g.stroke();
}

function shape(g, pts, color) {
  g.beginPath();
  pts.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
  g.closePath();
  g.fillStyle = color;
  g.fill();
}

/** Run fn with the origin at (x, y), scaled, turned and faded. */
function at(g, x, y, scale, fn, { rot = 0, alpha = 1, scaleY = scale } = {}) {
  if (scale <= 0 || alpha <= 0) return;
  g.save();
  g.translate(x, y);
  g.rotate(rot);
  g.scale(scale, scaleY);
  g.globalAlpha *= clamp(alpha);
  fn();
  g.restore();
}

const label = (g, str, x, y, size, color, o = {}) => text(g, str, { x, y, size, color, weight: 900, align: 'center', baseline: 'middle', ...o });

const mixRect = (a, b, p) => a.map((v, i) => lerp(v, b[i], p));

/** Names the style of the music when a new section of the score starts. */
function nowPlaying(g, s, delay = 0) {
  const section = s.music.sections.find((x) => s.T >= x.start && s.T < x.end);
  if (!section) return;
  const style = section.name;
  const t0 = section.start - s.scene.start + delay;
  const p = Math.min(outBack(seg(s.t, t0 + 0.3, t0 + 0.7)), 1 - inCubic(seg(s.t, t0 + 3, t0 + 3.3)));
  if (p <= 0) return;
  const { width } = text(g, style, { x: 0, y: 0, size: 34, weight: 800, measureOnly: true });
  const w = width + 104;
  const x = s.w - 60 - w;
  const y = lerp(-80, 48, p);
  rect(g, x, y, w, 64, 32, INK);
  const hop = beat(s) * 6;
  oval(g, x + 38, y + 42 - hop, 9, 7, YELLOW, -0.35);
  line(g, [[x + 45.5, y + 40 - hop], [x + 45.5, y + 17 - hop], [x + 57, y + 22 - hop]], 4, YELLOW);
  text(g, style, { x: x + 74, y: y + 32, size: 34, weight: 800, baseline: 'middle', color: PAPER });
}

// ---------- the hosts ----------

const ARM = 300;
const BODY = 124;
const SPREAD = 0.49;
/** The flat bar that a V folds up from. */
const BAR = { arm: 190, body: 44 };

const blinks = (t, seed) => ((t + seed * 1.37) % (2.7 + seed * 0.4)) < 0.11;

/** Draw a V. (x, y) is its foot; open is how far its mouth is open; fold 0 is a flat bar, and 1 a V. */
function drawHost(g, i, x, y, k, { t = 0, open = 0, look = 0, lookY = 0, fold = 1, rot = 0, squash = 1, alpha = 1, color = HOSTS[i].color, edge } = {}) {
  at(g, x, y, k / Math.sqrt(squash), () => {
    const a = lerp(Math.PI / 2, SPREAD, fold);
    const arm = lerp(BAR.arm, ARM, fold);
    const tip = [Math.sin(a) * arm, -Math.cos(a) * arm];
    if (edge) line(g, [[-tip[0], tip[1]], [0, 0], tip], BODY + 44, edge);
    line(g, [[-tip[0], tip[1]], [0, 0], tip], lerp(BAR.body, BODY, fold), color);
    const face = outBack(seg(fold, 0.6, 1));
    if (face < 0.01) return;
    for (const side of [-1, 1]) {
      const ex = side * tip[0] * 0.8;
      const ey = tip[1] * 0.8;
      if (blinks(t, i + 1)) {
        line(g, [[ex - 30, ey], [ex + 30, ey]], 10, INK);
      } else {
        oval(g, ex, ey, 45 * face, 50 * face, '#ffffff');
        oval(g, ex + look * 17, ey + lookY * 19 + 2, 23 * face, 26 * face, INK);
      }
    }
    if (open > 0.08) {
      oval(g, 0, -12, 25 + 12 * open, 7 + 34 * open, INK);
      oval(g, 0, -12 + 20 * open, 16 + 6 * open, 14 * open, '#ff8f8f');
    } else {
      g.beginPath();
      g.arc(0, -26, 28, 0.35, Math.PI - 0.35);
      g.lineWidth = 11;
      g.lineCap = 'round';
      g.strokeStyle = INK;
      g.stroke();
    }
  }, { rot, alpha, scaleY: k * squash });
}

/** The host who speaks looks in from the bottom corner, next to the subtitles. */
function cornerHosts(g, s, skip = []) {
  for (const l of s.lines) {
    const i = HOSTS.findIndex((h) => h.who === l.who);
    if (i < 0 || skip.includes(l.id)) continue;
    const p = Math.min(outBack(seg(s.t, l.start - 0.1, l.start + 0.25)), 1 - inCubic(seg(s.t, l.end - 0.1, l.end + 0.15)));
    if (p <= 0) continue;
    const open = level(l, s.t);
    const right = i === 1;
    drawHost(g, i, right ? s.w - 112 : 112, lerp(1260, 1012, p), 0.42, { t: s.T, open, edge: PAPER, look: right ? -1 : 1, lookY: -0.5, squash: 1 + open * 0.08 });
  }
}

/** The trio as shiny 3D toys. draw() poses them; x and y are in units of 100 pixels. */
async function toyHosts(s) {
  const L = await s.three({ fov: 30 });
  const { THREE, scene, renderer } = L;
  // A small studio of bright panels, for the plastic to reflect.
  const studio = new THREE.Scene();
  studio.background = new THREE.Color(0x8d8a96);
  for (const [x, y, z, w, h, power] of [[0, 9, 4, 14, 6, 9], [-10, 3, 6, 4, 10, 5], [10, 2, 6, 3, 10, 4], [0, -8, 0, 20, 20, 0.7]]) {
    const panel = new THREE.Mesh(new THREE.BoxGeometry(w, h, 0.1), new THREE.MeshBasicMaterial({ color: new THREE.Color(power, power, power) }));
    panel.position.set(x, y, z);
    panel.lookAt(0, 0, 0);
    studio.add(panel);
  }
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(studio, 0.03).texture;
  scene.environmentIntensity = 0.62;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;

  const sun = new THREE.DirectionalLight(0xffffff, 1.9);
  sun.position.set(-7, 14, 11);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -12, right: 12, top: 12, bottom: -12 });
  sun.shadow.radius = 5;
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(80, 60), new THREE.ShadowMaterial({ opacity: 0.2 }));
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  scene.add(sun, floor);

  const solid = (color, roughness = 0.28) => new THREE.MeshStandardMaterial({ color, roughness });
  const white = solid('#ffffff', 0.15);
  const black = solid(INK, 0.2);
  const tongue = solid('#ff8f8f', 0.5);
  const ball = new THREE.SphereGeometry(1, 32, 20);
  const mesh = (geometry, material, parent) => {
    const m = new THREE.Mesh(geometry, material);
    m.castShadow = true;
    parent.add(m);
    return m;
  };
  const toys = HOSTS.map((h) => {
    const group = new THREE.Group();
    const skin = solid(h.color);
    const arms = [-1, 1].map((side) => {
      const pivot = new THREE.Group();
      const m = mesh(new THREE.CapsuleGeometry(BODY / 200, ARM / 100, 12, 32), skin, pivot);
      m.position.y = ARM / 200;
      group.add(pivot);
      return { side, pivot };
    });
    const eyes = [-1, 1].map((side) => ({ side, white: mesh(ball, white, group), pupil: mesh(ball, black, group) }));
    const mouth = mesh(ball, black, group);
    const lick = mesh(ball, tongue, group);
    const smile = mesh(new THREE.TorusGeometry(0.26, 0.055, 10, 24, 2.3), black, group);
    smile.rotation.z = Math.PI + (Math.PI - 2.3) / 2;
    smile.position.set(0, 0.22, BODY / 200 - 0.03);
    scene.add(group);
    return { group, arms, eyes, mouth, lick, smile };
  });

  const pose = (i, { x, y, fold = 1, open = 0, look = 0, lookY = 0, turn = 0, tilt = 0, squash = 1, t = 0 }) => {
    const { group, arms, eyes, mouth, lick, smile } = toys[i];
    group.position.set(x, y, 0);
    group.rotation.set(0, turn, tilt);
    group.scale.set(1 / Math.sqrt(squash), squash, 1 / Math.sqrt(squash));
    const a = lerp(Math.PI / 2, SPREAD, fold);
    const thick = lerp(BAR.body / BODY, 1, clamp(fold));
    const long = lerp(BAR.arm / ARM, 1, fold);
    for (const { side, pivot } of arms) {
      pivot.rotation.z = -side * a;
      pivot.scale.set(thick, long, thick);
    }
    const face = Math.max(0.001, outBack(seg(fold, 0.6, 1)));
    const shut = blinks(t, i + 1);
    const front = BODY / 200;
    for (const e of eyes) {
      const ex = e.side * Math.sin(a) * (ARM / 100) * 0.8;
      const ey = Math.cos(a) * (ARM / 100) * 0.8;
      e.white.position.set(ex, ey, front - 0.1);
      e.white.scale.set(0.45, 0.5, 0.26).multiplyScalar(shut ? 0.001 : face);
      e.pupil.position.set(ex + (shut ? 0 : look * 0.16), ey + (shut ? 0 : lookY * 0.18), front + (shut ? -0.04 : 0.08));
      e.pupil.scale.set((shut ? 0.36 : 0.22) * face, (shut ? 0.05 : 0.25) * face, 0.12 * face);
    }
    const talking = open > 0.08 ? 1 : 0.001;
    mouth.position.set(0, 0.12, front - 0.05);
    mouth.scale.set((0.25 + 0.12 * open) * talking, (0.07 + 0.34 * open) * talking, 0.12 * talking);
    lick.position.set(0, 0.12 - 0.2 * open, front + 0.02);
    lick.scale.set((0.15 + 0.06 * open) * talking, 0.13 * open * talking + 0.001, 0.08 * talking);
    smile.scale.setScalar(talking === 1 || fold < 0.9 ? 0.001 : face);
  };

  return {
    /** Look at the trio from an angle around and above it; dist 1 shows 100 pixels per unit, as in 2D. */
    view(yaw, pitch, dist, floorY) {
      floor.position.y = floorY;
      const d = (5.4 / Math.tan((15 * Math.PI) / 180)) * dist;
      L.camera.position.set(Math.sin(yaw) * Math.cos(pitch) * d, Math.sin(pitch) * d, Math.cos(yaw) * Math.cos(pitch) * d);
      L.camera.lookAt(0, 0, 0);
    },
    pose,
    render: (g) => L.render(g),
  };
}

// ---------- Pochi and the park ----------

/** A running dog, side on. (x, y) is the ground under it, and phase counts its strides. */
function drawDog(g, x, y, k, phase, { bark = 0, sit = 0, tilt = 0 } = {}) {
  const a = phase * TAU;
  const run = 1 - sit;
  const hop = Math.max(0, Math.sin(a + 0.6)) * 34 * run;
  const coat = YELLOW;
  const shade = '#e08f00';
  at(g, x, y - hop * k, k, () => {
    g.rotate(Math.sin(a + 1.9) * 0.09 * run);
    const leg = (hx, hy, swing, color, front) => {
      const bend = front ? 0.5 : -0.5;
      const lower = swing + bend * (0.6 + 0.7 * Math.max(0, Math.cos(a + (front ? 0 : Math.PI)))) * run;
      const knee = [hx + Math.sin(swing) * 40, hy + Math.cos(swing) * 40];
      const paw = [knee[0] + Math.sin(lower) * 40, knee[1] + Math.cos(lower) * 40];
      line(g, [[hx, hy], knee, paw], 24, color);
      line(g, [paw, [paw[0] + 9, paw[1]]], 24, front ? PAPER : color);
    };
    const front = Math.sin(a) * 1.05 * run;
    const back = Math.sin(a + 2.7) * 1.05 * run;
    leg(66, -84, front + 0.28 * run, shade, true);
    leg(-70, -84, back - 0.28 * run, shade, false);
    // The curled tail.
    g.beginPath();
    g.arc(-112, -168 + Math.sin(a * 2) * 5, 27, 0.9, 5.6);
    g.lineWidth = 27;
    g.lineCap = 'round';
    g.strokeStyle = coat;
    g.stroke();
    line(g, [[-78, -122], [72, -128]], 88, coat);
    line(g, [[-30, -96], [74, -98]], 30, PAPER);
    leg(82, -84, front, coat, true);
    leg(-86, -84, back, coat, false);
    // Neck, collar and head.
    line(g, [[78, -138], [104, -196]], 70, coat);
    line(g, [[72, -168], [122, -150]], 15, RED);
    at(g, 112, -212, 1, () => {
      shape(g, [[-38, -22], [-30, -88], [6, -44]], shade);
      shape(g, [[-8, -40], [18, -96], [40, -34]], coat);
      oval(g, 6, 0, 55, 50, coat);
      line(g, [[34, 15], [70, 17]], 40, PAPER);
      if (bark > 0.05) {
        shape(g, [[38, 26], [88, 26], [78, 30 + 44 * bark], [44, 34 + 26 * bark]], '#8a1c2c');
        line(g, [[40, 32 + 26 * bark], [72, 34 + 42 * bark]], 17, PAPER);
        oval(g, 62, 30 + 24 * bark, 15, 9 * bark, '#ff8f8f', 0.3);
      }
      oval(g, 88, 4, 12, 10, INK);
      oval(g, 22, -10, 8, 10, INK);
      oval(g, 25, -14, 3, 3, '#ffffff');
    }, { rot: tilt - bark * 0.25 + Math.sin(a + 1) * 0.05 * run });
  });
}

const DOTS = (() => { const r = rng(11); return Array.from({ length: 34 }, () => [r(), r(), r()]); })();
const BIRDS = [[0.2, 0.16, 1], [0.27, 0.23, 0.75], [0.13, 0.25, 0.7]];

/** The dog in the park at time u. Everything here, down to the dust, is a function of u. */
function drawPark(g, w, h, u, phase) {
  fill(g, BLUE, w, h);
  oval(g, w * 0.76, h * 0.29, 150, 150, RED);
  BIRDS.forEach(([x, y, k], i) => {
    const flap = Math.sin(u * 11 + i) * 16;
    const bx = ((x * w + u * 60 * k) % (w + 200)) - 100;
    line(g, [[bx - 34 * k, y * h - flap * k], [bx, y * h + 16 * k], [bx + 34 * k, y * h - flap * k]], 11 * k, PAPER);
  });
  const hills = (speed, base, size, gap, color) => {
    for (let i = -1; i < w / gap + 2; i++) {
      const n = Math.floor((u * speed) / gap) + i;
      const wob = (Math.sin(n * 12.9898) * 43758.5453) % 1;
      oval(g, n * gap - u * speed + gap / 2, base, size * (1 + 0.25 * wob), size * (0.72 + 0.3 * wob), color);
    }
  };
  hills(70, h * 0.8, 330, 430, '#2546e0');
  hills(170, h * 0.83, 190, 390, NAVY);
  for (let i = -1; i < 6; i++) {
    const n = Math.floor((u * 420) / 460) + i;
    const x = n * 460 - u * 420 + 240 + Math.sin(n * 7.3) * 90;
    const r = 78 + Math.sin(n * 3.1) * 22;
    line(g, [[x, h * 0.79], [x, h * 0.79 - r * 1.9]], 18, INK);
    oval(g, x, h * 0.79 - r * 2.1, r, r * 1.15, GREEN);
  }
  g.fillStyle = PAPER;
  g.fillRect(0, h * 0.78, w, h);
  for (const [a, b, c] of DOTS) {
    const x = (((a * 2300 - u * 760) % 2300) + 2300) % 2300 - 190;
    line(g, [[x, h * (0.815 + b * 0.17)], [x + 40 + c * 90, h * (0.815 + b * 0.17)]], 7, '#ecdcbf');
  }
  const dx = w * 0.45;
  const ground = h * 0.86;
  oval(g, dx, ground + 6, 190, 17, '#dfcba6');
  for (let i = 0; i < 16; i++) {
    const age = (((u * 1.9 + i / 16) % 1) + 1) % 1;
    const n = Math.floor(u * 1.9 + i / 16) * 16 + i;
    const j = Math.abs(Math.sin(n * 91.7));
    oval(g, dx - 130 - age * 520, ground - 8 - Math.sin(age * Math.PI) * (40 + 100 * j), 17 * (1 - age) * (0.5 + j), 17 * (1 - age) * (0.5 + j), '#dfcba6');
  }
  drawDog(g, dx, ground, 1.55, phase);
}

/** The clock of the scene "time": it stops, runs backwards, and goes on, on the narrator's cue. */
function clockOf(line, d) {
  const stop = line('stop').start + 1;
  const back = line('back').start + 0.3;
  const go = line('once').start;
  const end = d - 0.4;
  return {
    stop, back, go, end,
    now: (t) => 10 + Math.min(t, stop) - 1.5 * (clamp(t, back, go) - back) + Math.max(0, Math.min(t, end) - go),
    /** The dog is at the top of its leap when time stops. */
    phase: (u) => (u - 10 - stop) * 2.1 + 0.16,
  };
}

// ---------- the source, set in type ----------

const CODE = { size: 27, line: 40, width: 960 };
const TOKENS = /(\/\/.*$|"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|\b(?:const|let|return|function|for|if|else|import|from|export|default|new|async|await|of)\b)|(\s+)|([^\s"']+|["'])/g;

/** Break a file into rows of coloured runs that fit the panel, each row knowing its line in the file. */
function typeset(src, accent) {
  const g = /** @type {CanvasRenderingContext2D} */ (document.createElement('canvas').getContext('2d'));
  g.font = `600 ${CODE.size}px ${FONT_FAMILY}`;
  const rows = [];
  src.split('\n').forEach((str, n) => {
    const indent = Math.min(8, str.length - str.trimStart().length) * 11;
    let row = { n, runs: [] };
    let x = indent;
    rows.push(row);
    for (const [tok, special] of str.trimStart().matchAll(TOKENS)) {
      const color = !special ? PAPER : tok.startsWith('//') ? '#8f8b9c' : accent;
      for (const word of tok.split(/(?<=\s)/)) {
        const width = g.measureText(word).width;
        if (x + width > CODE.width && x > indent + 40) {
          row = { n, runs: [] };
          rows.push(row);
          x = indent + 40;
        }
        row.runs.push({ x, str: word, color });
        x += width;
      }
    }
  });
  return rows;
}

/** Draw typeset rows in a dark panel, with row `centre` in its middle. mark gives a line's highlight, 0 to 1. */
function drawSource(g, rows, x, y, w, h, centre, mark) {
  g.save();
  g.beginPath();
  g.roundRect(x, y, w, h, 26);
  g.clip();
  g.fillStyle = INK;
  g.fillRect(x, y, w, h);
  g.font = `600 ${CODE.size}px ${FONT_FAMILY}`;
  g.textBaseline = 'middle';
  const first = Math.max(0, Math.floor(centre - h / 2 / CODE.line));
  for (let i = first; i < rows.length; i++) {
    const cy = y + h / 2 + (i - centre) * CODE.line;
    if (cy > y + h + CODE.line) break;
    const m = clamp(mark(rows[i].n));
    if (m > 0.01) {
      g.fillStyle = `rgba(255, 255, 255, ${0.24 * m})`;
      g.fillRect(x, cy - CODE.line / 2, w, CODE.line + 0.5);
    }
    g.globalAlpha = lerp(0.72, 1, m);
    for (const run of rows[i].runs) {
      g.fillStyle = run.color;
      g.fillText(run.str, x + 34 + run.x, cy);
    }
    g.globalAlpha = 1;
  }
  g.restore();
}

// ---------- layouts that two scenes share, so that a cut between them does not show ----------

const TRIO_X = [490, 960, 1430];
const TRIO_Y = 740;

/** The three files as columns, with the active one wide. */
function columns(w, active) {
  const weight = HOSTS.map((_, i) => 1 + 2.3 * active[i]);
  const total = weight.reduce((a, b) => a + b);
  let x = 0;
  return weight.map((v) => { const c = [x, (v / total) * w]; x += c[1]; return c; });
}

const LANES = [[110, 262, 1700, 172], [110, 494, 1700, 142], [110, 696, 1700, 92]];

/** The piano roll of the scenes "music" and "bark". */
const ROLL = {
  x: 660, speed: 250,
  tracks: [
    { name: 'melody', color: YELLOW, y: 200, h: 170, lo: 72, hi: 84 },
    { name: 'chords', color: RED, y: 420, h: 130, lo: 60, hi: 82 },
    { name: 'bass', color: BLUE, y: 592, h: 72, lo: 28, hi: 48 },
    { name: 'kick', color: PAPER, y: 706, h: 0, lo: 0, hi: 1 },
    { name: 'snare', color: PINK, y: 748, h: 0, lo: 0, hi: 1 },
    { name: 'hat', color: GREEN, y: 790, h: 0, lo: 0, hi: 1 },
  ],
};

function drawRoll(g, s) {
  fill(g, INK, s.w, s.h);
  // A line on each beat, brighter at the start of a bar.
  const section = s.music.sections.find((x) => x.end > s.timeline.scenes.find((sc) => sc.id === 'music').start);
  for (let b = 0; section.start + (b * 60) / section.bpm < section.end; b++) {
    g.fillStyle = b % 4 ? 'rgba(251, 243, 228, 0.05)' : 'rgba(251, 243, 228, 0.16)';
    g.fillRect(ROLL.x + (section.start + (b * 60) / section.bpm - s.T) * ROLL.speed, 170, 2, 650);
  }
  for (const tr of ROLL.tracks) {
    const thick = tr.h ? 20 : 26;
    for (const n of s.notes(tr.name)) {
      const x = ROLL.x + (n.start - s.t) * ROLL.speed;
      const len = tr.h ? Math.max(22, (n.end - n.start) * ROLL.speed - 5) : thick;
      if (x > s.w || x + len < 0) continue;
      const since = s.t - n.start;
      const hit = since >= 0 ? Math.exp(-since * 7) : 0;
      for (const p of n.pitch) {
        const y = tr.y + tr.h * (1 - (p - tr.lo) / (tr.hi - tr.lo)) * (tr.h ? 1 : 0);
        g.globalAlpha = since < 0 ? 0.85 : 0.2 + 0.8 * hit;
        rect(g, x - hit * 5, y - thick / 2 - hit * 6, len + hit * 10, thick + hit * 12, 13, hit > 0.5 ? '#ffffff' : tr.color);
        if (hit > 0.05) {
          g.globalAlpha = hit * 0.6;
          g.beginPath();
          g.arc(ROLL.x, y, 16 + (1 - hit) * 60, 0, TAU);
          g.lineWidth = 5 * hit;
          g.strokeStyle = tr.color;
          g.stroke();
        }
      }
    }
    g.globalAlpha = 1;
  }
  g.fillStyle = PAPER;
  g.fillRect(ROLL.x - 2, 170, 4, 650);
}

// ---------- letters that speak their language ----------

const TONGUES = [
  { id: 'en', glyph: 'V', name: 'English', bg: PAPER, fg: RED, ink: INK },
  { id: 'ja', glyph: 'あ', name: '日本語', bg: RED, fg: PAPER, ink: PAPER },
  { id: 'zh', glyph: '文', name: '中文', bg: YELLOW, fg: INK, ink: INK },
  { id: 'es', glyph: 'Ñ', name: 'español', bg: BLUE, fg: YELLOW, ink: PAPER },
  { id: 'fr', glyph: 'É', name: 'français', bg: PINK, fg: NAVY, ink: INK },
  { id: 'pt', glyph: 'Ã', name: 'português', bg: GREEN, fg: PAPER, ink: PAPER },
];

// ---------- the terminal ----------

const PROMPT = '/vvv:make-video Introduce VVV. Make it upbeat!';
const STEPS = ['validate', 'voice', 'hear', 'frames', 'check', 'render'];

// ---------- the movie ----------

export default defineMovie({
  background: INK,
  captionStyle: { size: 42, weight: 700, color: PAPER, box: 'rgba(21, 19, 28, 0.92)', bottom: 56, width: 0.78 },

  scenes: {
    // Three big claims, each struck out on a kick drum. The strokes become the hosts.
    open: {
      setup: (s) => loadClips(s.timeline),
      draw(g, s) {
        const { t, w, h } = s;
        fill(g, INK, w, h);
        const written = s.line('written');
        const drop = inCubic(seg(t, written.start - 0.05, written.start + 0.35));
        const lead = seg(t, 0.1, 0.5) * (1 - drop);
        g.globalAlpha = lead;
        label(g, 'This video was never', w / 2, 128, 62, PAPER, { weight: 700 });
        g.globalAlpha = 1;
        ['filmed', 'recorded', 'cut'].forEach((id, i) => {
          const l = s.line(id);
          const hit = s.notes(`strike-${id}`)[0].start;
          const y = 316 + i * 232;
          const pop = outBack(seg(t, l.start + 0.05, l.start + 0.35));
          const shake = Math.exp(-Math.max(0, t - hit) * 12) * (t > hit ? 1 : 0);
          const struck = seg(t, hit, hit + 0.12);
          const { width } = text(g, id, { x: 0, y: 0, size: 220, weight: 900, measureOnly: true });
          if (drop < 1) {
            at(g, w / 2 + Math.sin(t * 90) * shake * 12, y + drop * (900 - i * 120), pop, () => {
              label(g, id, 0, 0, 220, struck > 0 ? '#6d6979' : PAPER, { lineHeight: 1 });
            }, { rot: drop * (i - 1) * 0.5 });
          }
          // The strike: then it slides down to underline "written".
          const move = inOutCubic(seg(t, written.start + 0.02 + i * 0.06, written.start + 0.5 + i * 0.06));
          const half = lerp(width / 2 + 50, BAR.arm, move) * outQuart(struck);
          if (struck > 0) {
            const bx = lerp(w / 2 - (width / 2 + 50) * (1 - outQuart(struck)), TRIO_X[i], move);
            const by = lerp(y + 14, TRIO_Y, move);
            line(g, [[bx - half, by], [bx + half, by]], BAR.body, HOSTS[i].color);
          }
        });
        const word = 'It was written!';
        const typed = Math.floor(word.length * seg(t, written.start + 0.25, written.end - 0.35));
        const { width } = text(g, word, { x: 0, y: 0, size: 200, weight: 900, measureOnly: true });
        const gone = inCubic(seg(t, s.d - 0.25, s.d));
        if (t > written.start + 0.25) {
          g.globalAlpha = 1 - gone;
          text(g, word.slice(0, typed), { x: (w - width) / 2, y: 500 - gone * 60, size: 200, weight: 900, baseline: 'middle', color: PAPER });
          const cx = (w - width) / 2 + text(g, word.slice(0, typed), { x: 0, y: 0, size: 200, weight: 900, measureOnly: true }).width;
          rect(g, cx + 14, 405 - gone * 60, 14, 190, 2, YELLOW);
        }
      },
    },

    // Each stroke folds into a V as it says its name. The same shapes, now in 3D.
    title: {
      setup: (s) => toyHosts(s),
      draw(g, s) {
        const { t, w, h, state: toys } = s;
        const names = ['v1', 'v2', 'v3'].map((id) => s.line(id));
        const talk = s.line('name');
        fill(g, INK, w, h);
        const flood = inOutCubic(seg(t, names[2].start + 0.1, names[2].start + 0.75));
        if (flood > 0) oval(g, TRIO_X[2], TRIO_Y - 120, flood * 1900, flood * 1900, PAPER);

        const orbit = inOutCubic(seg(t, talk.start - 0.1, talk.start + 1.7));
        const swing = tween(t, talk.start + 1.4, s.d, 0, 1);
        toys.view(lerp(0, -0.62, orbit) + swing * 0.95, lerp(0, 0.22, orbit), lerp(1, 0.98, orbit), (540 - TRIO_Y) / 100 - BODY / 200);
        HOSTS.forEach((host, i) => {
          const up = t - names[i].start - 0.12;
          const open = voiceOf(s, host.who);
          const hop = seg(t, names[i].start, names[i].start + 0.12) * Math.max(0, Math.sin(seg(up, 0, 0.45) * Math.PI)) * 1.1;
          const dance = t > names[2].end ? beat(s) : 0;
          toys.pose(i, {
            x: (TRIO_X[i] - 960) / 100, y: (540 - TRIO_Y) / 100 + hop + (i === 1 && talk.active ? open * 0.4 : 0),
            fold: up <= 0 ? 0 : spring(up, { freq: 2.4, damping: 0.42 }), open, t: s.T,
            look: t > talk.start && i !== 1 ? 1 - i : 0, squash: 1 - dance * 0.07 + open * 0.06, turn: orbit * -0.18 + swing * 0.4,
            tilt: Math.sin(s.beat * Math.PI + i) * 0.05 * orbit,
          });
        });
        toys.render(g);
        const p = outExpo(seg(t, talk.start, talk.start + 0.7));
        if (p > 0) {
          at(g, w / 2, lerp(40, 142, p), 1, () => label(g, 'This video is three files', 0, 0, 104, INK, { letterSpacing: -2 }), { alpha: p });
        }
        // Out: the three files rise under their hosts.
        HOSTS.forEach((host, i) => {
          const up = inOutCubic(seg(t, s.d - 0.62 + i * 0.08, s.d - 0.18 + i * 0.08));
          g.fillStyle = host.color;
          g.fillRect((i * w) / 3, h * (1 - up), w / 3 + 1, h * up);
        });
        nowPlaying(g, s, names[2].end);
      },
    },

    // The three files themselves, each open at the part that is playing.
    files: {
      async setup() {
        for (const h of HOSTS) source[h.file] = await (await fetch(here(h.file))).text();
        return HOSTS.map((h) => ({ rows: typeset(source[h.file], h.color === BLUE ? '#8fa5ff' : h.color), lines: source[h.file].split('\n') }));
      },
      draw(g, s) {
        const { t, w, h, state } = s;
        const lines = ['storyboard', 'score', 'code'].map((id) => s.line(id));
        const active = lines.map((l, i) => {
          const into = inOutCubic(seg(t, l.start - 0.15, l.start + 0.45));
          const out = i < 2 ? lines[i + 1].start - 0.15 : s.d - 0.5;
          return into * (1 - inOutCubic(seg(t, out, out + (i < 2 ? 0.6 : 0.45))));
        });
        columns(w, active).forEach(([x, cw], i) => {
          const host = HOSTS[i];
          const { rows, lines: src } = state[i];
          const on = active[i];
          const open = voiceOf(s, host.who);
          g.save();
          g.beginPath();
          g.rect(x, 0, cw + 1, h);
          g.clip();
          fill(g, host.color, w, h);
          label(g, host.file, x + 50, 96, lerp(46, 68, on), host.on, { align: 'left' });

          if (on > 0.05) {
            const rowOf = (n) => rows.findIndex((r) => r.n === n);
            let centre = 0;
            let mark = (_) => 0;
            if (i === 0) {
              // The storyboard follows the line being spoken.
              const n = s.timeline.lines.findIndex((l) => l.id === 'storyboard');
              const at0 = src.findIndex((l) => l.includes(`"id": "${s.timeline.lines[Math.max(0, n - 1)].id}"`));
              const at1 = src.findIndex((l) => l.includes('"id": "storyboard"'));
              centre = lerp(rowOf(at0), rowOf(at1) + 1, inOutCubic(seg(t, lines[0].start + 0.2, lines[0].start + 1.3)));
              mark = (k) => (k === at1 ? 1 : 0);
            } else if (i === 1) {
              // The score lights up each track as it plays.
              const at0 = src.findIndex((l) => l.includes('"from": "title"'));
              const trackLines = src.flatMap((l, k) => (l.includes('"inst"') ? [k] : []));
              const glow = new Map(trackLines.map((k, j) => {
                const last = s.music.tracks[j].notes.findLast((n) => n.time <= s.T);
                return [k, last ? Math.exp(-(s.T - last.time) * 5) : 0];
              }));
              centre = rowOf(at0) + 5 + (t - lines[1].start) * 2.2;
              mark = (k) => glow.get(k) ?? 0;
            } else {
              // Hello! This is the code that draws this column, and you are reading it in the video.
              const hello = src.findIndex((l) => l.includes('// Hello! This'));
              centre = rowOf(hello) - lerp(16, 0, inOutCubic(seg(t, lines[2].start + 0.2, lines[2].start + 1.5)));
              mark = (k) => (k === hello ? seg(t, lines[2].start + 1.3, lines[2].start + 1.7) : 0);
            }
            g.globalAlpha = seg(on, 0.55, 0.95);
            drawSource(g, rows, x + 50, 168, CODE.width + 68, 640, centre, mark);
            g.globalAlpha = 1;
          }
          drawHost(g, i, lerp(x + cw / 2, x + cw - 108, on), lerp(700, 800, on) - open * 26 - beat(s) * 8, lerp(0.74, 0.5, on), {
            t: s.T, open, color: host.deep, look: on > 0.5 ? -1 : Math.sign(active.indexOf(Math.max(...active)) - i), squash: 1 + open * 0.08 - beat(s) * 0.05,
          });
          g.restore();
        });
      },
    },

    // The columns turn into the lanes of this movie's own timeline.
    timeline: {
      draw(g, s) {
        const { t, T, w, h, timeline: tl, music } = s;
        const now = s.line('here');
        const real = s.line('real');
        const change = s.line('change');
        fill(g, PAPER, w, h);

        // One later line grows, and pushes everything after it along.
        const grow = inOutCubic(seg(t, change.start + 0.35, change.start + 1.1)) * (1 - inOutCubic(seg(t, change.end - 0.55, change.end + 0.05)));
        const victim = tl.lines[tl.lines.findIndex((l) => l.id === 'change') + 1];
        const extra = (victim.end - victim.start) * 1.1 * grow;
        const stretch = 1 + extra / (victim.end - victim.start);
        const warp = (x) => (x <= victim.start ? x : x <= victim.end ? victim.start + (x - victim.start) * stretch : x + extra);

        // The camera: the whole movie, then the current moment, then the lines that follow.
        const zoom = inOutCubic(seg(t, now.start - 0.35, now.start + 0.15));
        const next = inOutCubic(seg(t, change.start - 0.3, change.start + 0.35));
        const start = tl.scenes.find((x) => x.id === s.scene.id).start;
        const close = [T - 1.6, T + 1.6];
        const after = [start + change.start - 5, start + change.start + 13];
        const [a, b] = mixRect(mixRect([0, tl.duration], close, zoom), after, next);

        // Each column first shrinks to its lane's height, then stretches to its width.
        const morph = (i) => inOutCubic(seg(t, 0.32 + i * 0.06, 0.72 + i * 0.06));
        const squeeze = (i) => inOutCubic(seg(t, i * 0.06, 0.38 + i * 0.06));
        const leave = inOutCubic(seg(t, s.d - 0.5, s.d - 0.02));
        const rects = LANES.map((lane, i) => {
          const col = [(i * w) / 3, 0, w / 3 + 1, h];
          const r = [0, 1, 2, 3].map((k) => lerp(col[k], lane[k], k % 2 ? squeeze(i) : morph(i)));
          return i === 2 ? mixRect(r, [0, 0, w, h], leave) : r;
        });
        const px = (time) => LANES[0][0] + ((warp(time) - a) / (b - a)) * LANES[0][2];
        const show = seg(t, 0.6, 1);
        const scale = LANES[0][2] / (b - a);

        const lane = (i, draw) => {
          const [x, y, rw, rh] = rects[i];
          g.save();
          g.beginPath();
          g.roundRect(x, y, rw, rh, lerp(0, 22, squeeze(i)) * (i === 2 ? 1 - leave : 1));
          g.clip();
          g.fillStyle = HOSTS[i].color;
          g.fillRect(x, y, rw, rh);
          g.globalAlpha = show * (i === 2 ? 1 - leave : 1);
          draw(y, rh);
          g.restore();
        };

        // script.json: every line as the sound of its clip.
        lane(0, (y, rh) => {
          for (const l of tl.lines) {
            const x0 = px(l.start);
            const x1 = px(l.end);
            if (x1 < 0 || x0 > w) continue;
            const grown = l === victim ? grow : 0;
            rect(g, x0 + 1, y + 12, x1 - x0 - 2, rh - 24, 10, grown > 0 ? PAPER : 'rgba(21, 19, 28, 0.2)');
            const clip = loudness.get(l.id) ?? [0.5];
            const step = scale > 150 ? 7 : 5;
            g.fillStyle = grown > 0 ? RED : PAPER;
            for (let x = Math.max(0, x0 + 4); x < Math.min(w, x1 - 4); x += step) {
              const k = ((x - x0) / (x1 - x0)) * clip.length;
              const v = Math.max(...clip.slice(Math.floor(k), Math.floor(k + (step / (x1 - x0)) * clip.length) + 1));
              const bar = Math.max(3, v * (rh - 74));
              g.fillRect(x, y + rh / 2 + 10 - bar / 2, step - 2, bar);
            }
            if (scale > 60) {
              g.save();
              g.beginPath();
              g.rect(x0, y, x1 - x0 - 8, rh);
              g.clip();
              text(g, l.text, { x: Math.max(x0, LANES[0][0]) + 12, y: y + 17, size: 21, weight: 700, color: grown > 0 ? INK : PAPER });
              g.restore();
            }
          }
        });
        // music.json: every note.
        lane(1, (y, rh) => {
          g.fillStyle = INK;
          for (const tr of music.tracks) {
            for (const n of tr.notes) {
              const x = px(n.time);
              if (x < 0 || x > w) continue;
              for (const p of n.pitch) g.fillRect(x, y + rh - 14 - ((p - 26) / 72) * (rh - 24), Math.max(2, n.len * scale * 0.85), scale > 60 ? 6 : 3);
            }
          }
        });
        // movie.js: the scenes.
        lane(2, (y, rh) => {
          tl.scenes.forEach((sc, k) => {
            const x0 = px(sc.start);
            const x1 = px(sc.end);
            if (k % 2) { g.fillStyle = NAVY; g.fillRect(x0, y, x1 - x0, rh); }
            const { width } = text(g, sc.id, { x: 0, y: 0, size: 25, weight: 800, measureOnly: true });
            const left = Math.max(x0, LANES[2][0]);
            if (x1 - left > width + 16) text(g, sc.id, { x: left + (scale > 60 ? 18 : (x1 - left - width) / 2), y: y + rh / 2, size: 25, weight: 800, baseline: 'middle', color: PAPER });
          });
        });

        const quiet = show * (1 - leave);
        g.globalAlpha = quiet;
        HOSTS.forEach((host, i) => text(g, host.file, { x: LANES[i][0] + 6, y: LANES[i][1] - 14, size: 27, weight: 800, baseline: 'bottom', lineHeight: 1, color: INK }));
        const clock = `${Math.floor(T / 60)}:${(T % 60).toFixed(2).padStart(5, '0')}`;
        text(g, clock, { x: 110, y: 64, size: 96, weight: 900, lineHeight: 1, letterSpacing: -2, color: INK });

        // You are here.
        const head = px(T);
        const bump = Math.exp(-Math.max(0, t - now.start - 0.2) * 5) * (t > now.start + 0.2 ? 1 : 0);
        rect(g, head - 4 - bump * 5, 214, 8 + bump * 10, 604, 5, INK);
        g.globalAlpha = 1;
        const blueIn = outBack(seg(t, now.start - 0.25, now.start + 0.1));
        HOSTS.forEach((host, i) => {
          const l = s.lines.filter((x) => x.who === host.who);
          const p = i === 2 ? blueIn * (1 - inCubic(seg(t, now.end - 0.1, now.end + 0.15)))
            : Math.max(...l.map((x) => Math.min(outBack(seg(t, x.start - 0.1, x.start + 0.25)), 1 - inCubic(seg(t, x.end - 0.12, x.end + 0.1)))));
          if (p <= 0) return;
          const open = voiceOf(s, host.who);
          const big = i === 2 ? 0.52 : 0.36;
          drawHost(g, i, head, lerp(-80, 214 - 62 * big, p) - open * 10, big, { t: s.T, open, look: i === 2 ? 0 : 1, lookY: 0.6, squash: 1 + open * 0.1 - bump * 0.2, alpha: quiet });
        });
        if (grow > 0.05) {
          const mid = clamp((px(victim.start) + px(victim.end)) / 2, 300, w - 300);
          at(g, mid, LANES[0][1] - 40, outBack(grow), () => {
            rect(g, -125, -34, 250, 62, 31, INK);
            label(g, `+${extra.toFixed(1)} s`, 0, -2, 36, YELLOW);
          });
        }
        nowPlaying(g, s);
      },
    },

    // A dog runs through the park, and time does what the hosts say.
    time: {
      draw(g, s) {
        const { t, w, h } = s;
        const clock = clockOf(s.line, s.d);
        const u = clock.now(t);
        const out = inOutCubic(seg(t, clock.go + 0.15, clock.go + 0.85)) * (1 - inOutCubic(seg(t, s.d - 0.85, s.d - 0.3)));
        const zoom = lerp(1, 0.25, out);
        const shift = (0.25 - zoom) / 0.75;
        // Sixteen moments side by side; at full size, only the current one shows.
        g.save();
        g.translate(shift * w, shift * h);
        g.scale(zoom, zoom);
        for (let k = 0; k < 16; k++) {
          const main = k === 5;
          if (!main && out === 0) continue;
          const v = u + (k - 5) * 0.06;
          g.save();
          g.translate((k % 4) * w, Math.floor(k / 4) * h);
          g.beginPath();
          g.rect(0, 0, w, h);
          g.clip();
          drawPark(g, w, h, v, clock.phase(v));
          if (out > 0) {
            g.globalAlpha = out;
            label(g, `t = ${v.toFixed(2)}`, 70, 120, 130, PAPER, { align: 'left' });
            g.lineWidth = 26;
            g.strokeStyle = INK;
            g.strokeRect(0, 0, w, h);
            g.globalAlpha = 1;
          }
          g.restore();
        }
        g.restore();

        const stopped = t >= clock.stop && t < clock.back;
        const back = t >= clock.back && t < clock.go;
        const flash = Math.exp(-Math.max(0, t - clock.stop) * 9) * (stopped ? 1 : 0);
        if (flash > 0.01) { g.globalAlpha = flash * 0.85; fill(g, '#ffffff', w, h); g.globalAlpha = 1; }
        const hud = seg(t, 0.35, 0.7) * (1 - seg(out, 0, 0.3)) * (1 - seg(t, s.d - 0.8, s.d - 0.7));
        if (hud > 0 && t < clock.go + 1) {
          at(g, 80, 128, 1 + flash * 0.12, () => {
            text(g, `t = ${u.toFixed(2)}`, { x: 0, y: 0, size: 150, weight: 900, baseline: 'middle', letterSpacing: -4, color: stopped || back ? YELLOW : PAPER });
            if (stopped) { rect(g, 6, 104, 24, 78, 5, YELLOW); rect(g, 48, 104, 24, 78, 5, YELLOW); }
            if (back) for (const x of [0, 58]) shape(g, [[x + 56, 100], [x + 56, 180], [x + 4, 140]], YELLOW);
          }, { alpha: hud });
        }
        if (back) {
          // Rewind lines, as on a tape.
          const r = rng(Math.floor(t * 30));
          g.fillStyle = 'rgba(255, 255, 255, 0.3)';
          for (let i = 0; i < 9; i++) g.fillRect(0, r() * h, w, 2 + r() * 9);
        }
        cornerHosts(g, s);
        nowPlaying(g, s);
      },
    },

    // The last frame of the park, cut into boxes that jump on the kick drum.
    depth: {
      async setup(s) {
        const COLS = 64;
        const ROWS = 36;
        const prev = s.timeline.scenes.find((x) => x.id === 'time');
        const clock = clockOf((id) => { const l = prev.lines.find((x) => x.id === id); return { start: l.start - prev.start }; }, prev.duration);
        const u = clock.now(prev.duration);
        const flat = document.createElement('canvas');
        flat.width = s.w;
        flat.height = s.h;
        drawPark(flat.getContext('2d'), s.w, s.h, u, clock.phase(u));
        const small = document.createElement('canvas');
        small.width = COLS;
        small.height = ROWS;
        const sg = small.getContext('2d');
        sg.imageSmoothingQuality = 'high';
        sg.drawImage(flat, 0, 0, COLS, ROWS);
        const pixels = sg.getImageData(0, 0, COLS, ROWS).data;

        const L = await s.three({ fov: 30 });
        const { THREE, scene } = L;
        const box = new THREE.BoxGeometry(0.29, 0.29, 1);
        box.translate(0, 0, -0.5);
        const boxes = new THREE.InstancedMesh(box, new THREE.MeshLambertMaterial(), COLS * ROWS);
        boxes.frustumCulled = false;
        // The lights add up to 1 on a face that looks at the camera, so that the first 3D frame matches the flat one.
        const front = new THREE.DirectionalLight(0xffffff, Math.PI * 0.55);
        front.position.set(0, 0, 10);
        const side = new THREE.DirectionalLight(0xffffff, 0.9);
        side.position.set(10, 4, -0.5);
        scene.add(boxes, front, side, new THREE.AmbientLight(0xffffff, Math.PI * 0.45));
        // How far each colour stands out: the sky stays back, and the dog comes forward.
        const near = [[BLUE, 0], ['#2546e0', 0.5], [NAVY, 0.9], [RED, 2.4], [GREEN, 1.7], [PAPER, 0.7], [YELLOW, 3.4], ['#e08f00', 3], [INK, 2.6]].map(([c, z]) => ({ c: new THREE.Color(c), z }));
        const cells = Array.from({ length: COLS * ROWS }, (_, i) => {
          const c = new THREE.Color().setRGB(pixels[i * 4] / 255, pixels[i * 4 + 1] / 255, pixels[i * 4 + 2] / 255, THREE.SRGBColorSpace);
          boxes.setColorAt(i, c);
          const far = (n) => (n.c.r - c.r) ** 2 + (n.c.g - c.g) ** 2 + (n.c.b - c.b) ** 2;
          const { z } = near.reduce((m, n) => (far(n) < far(m) ? n : m));
          return { x: ((i % COLS) - COLS / 2 + 0.5) * 0.3, y: (ROWS / 2 - Math.floor(i / COLS) - 0.5) * 0.3, z };
        });
        return { L, boxes, cells, flat, small, matrix: new THREE.Matrix4() };
      },
      draw(g, s) {
        const { t, w, h } = s;
        const { L, boxes, cells, flat, small, matrix } = s.state;
        const deep = s.line('deep').start;
        const kicks = s.notes('pulse').map((n) => n.start);
        fill(g, INK, w, h);
        const solid = seg(t, deep - 0.05, deep + 0.15);
        if (solid < 1) {
          g.drawImage(flat, 0, 0);
          // Pixels spread out from the dog.
          const reach = outCubic(seg(t, 0.35, deep - 0.1)) * 1500;
          if (reach > 0) {
            g.save();
            g.beginPath();
            for (let y = 0; y < 36; y++) for (let x = 0; x < 64; x++) if (Math.hypot(x * 30 - 860, y * 30 - 640) < reach) g.rect(x * 30, y * 30, 30, 30);
            g.clip();
            fill(g, INK, w, h);
            g.imageSmoothingEnabled = false;
            g.drawImage(small, 0, 0, w, h);
            g.fillStyle = INK;
            for (let x = 0; x <= 64; x++) g.fillRect(x * 30 - 0.5, 0, 1, h);
            for (let y = 0; y <= 36; y++) g.fillRect(0, y * 30 - 0.5, w, 1);
            g.restore();
          }
        }
        if (solid > 0) {
          const since = t - deep;
          const rise = spring(since - 0.1, { freq: 1.1, damping: 0.5 });
          const away = inCubic(seg(t, s.d - 0.8, s.d));
          cells.forEach((c, i) => {
            const r = Math.hypot(c.x + 1, c.y + 1);
            let wave = 0;
            for (const k of kicks) {
              const dt = t - k;
              if (k > deep + 0.2 && dt > 0 && dt < 1.6) wave += Math.exp(-dt * 1.7) * Math.exp(-((r - dt * 13) ** 2) / 1.6);
            }
            const z = Math.max(0.02, c.z * rise + wave * 1.7 * clamp(since) + 0.02);
            matrix.makeScale(1, 1, z + 0.6).setPosition(c.x, c.y, z + away * (4 + 26 * Math.abs(Math.sin(i * 78.233))));
            boxes.setMatrixAt(i, matrix);
          });
          boxes.instanceMatrix.needsUpdate = true;
          const orbit = inOutCubic(seg(since, 0.05, 1.5));
          const drift = Math.max(0, since - 0.6);
          const yaw = -0.62 * orbit + 0.2 * outCubic(clamp(drift / 5)) * drift;
          const pitch = -0.5 * orbit + 0.06 * drift;
          const d = lerp(20.15, 16.5, orbit) - away * 6;
          L.camera.position.set(Math.sin(yaw) * Math.cos(pitch) * d, Math.sin(pitch) * d, Math.cos(yaw) * Math.cos(pitch) * d);
          L.camera.lookAt(0, -0.3 * orbit, 0.8 * orbit);
          g.globalAlpha = solid;
          L.render(g);
          g.globalAlpha = seg(t, s.d - 0.35, s.d - 0.02);
          fill(g, INK, w, h);
          g.globalAlpha = 1;
        }
        cornerHosts(g, s);
        nowPlaying(g, s);
      },
    },

    // The score as it plays, one instrument after another.
    music: {
      draw(g, s) {
        const { t } = s;
        drawRoll(g, s);
        for (const [id, name, y, color] of [['chords', 'Chords', 485, RED], ['bass', 'Bass', 626, BLUE], ['drums', 'Drums', 748, PAPER]]) {
          const l = s.line(id);
          const p = outBack(seg(t, l.start + 0.1, l.start + 0.45));
          if (p <= 0) continue;
          const big = 1 + level(l, t) * 0.12;
          at(g, 80, y, p * big, () => {
            const { width } = text(g, name, { x: 0, y: 0, size: 92, weight: 900, measureOnly: true });
            rect(g, -30, -60, width + 60, 120, 26, INK);
            label(g, name, 0, 0, 92, color, { align: 'left', letterSpacing: -2 });
          });
        }
        // The score's host bounces on the melody.
        const notes = s.notes('melody');
        const last = notes.findLast((n) => n.start <= t);
        const hop = last ? Math.sin(seg(t, last.start, last.start + 0.22) * Math.PI) : 0;
        const open = voiceOf(s, 'yellow');
        const enter = outBack(seg(t, 0.1, 0.5));
        drawHost(g, 1, ROLL.x, lerp(-60, 156, enter) - hop * 16, 0.38, { t: s.T, open, look: 1, lookY: 0.3, squash: 1 + hop * 0.12, rot: Math.sin(s.T * 6) * 0.06 });
        cornerHosts(g, s, ['synth', 'chords', 'bass', 'drums']);
      },
    },

    bark: {
      draw(g, s) {
        const { t, w, h } = s;
        drawRoll(g, s);
        const barks = s.notes('barks').map((n) => n.start);
        drawHost(g, 1, ROLL.x, 156, 0.38, { t: s.T, look: 0.8, lookY: 1 });
        const pop = spring(t - 0.12, { freq: 1.7, damping: 0.45 });
        let bark = 0;
        for (const b of barks) bark = Math.max(bark, Math.sin(seg(t, b, b + 0.3) * Math.PI));
        const x = ROLL.x + 60;
        drawDog(g, x, lerp(1500, 1010, pop) - bark * 70, 2.6, 0, { sit: 1, bark });
        barks.forEach((b, i) => {
          const p = outBack(seg(t, b, b + 0.16));
          const final = i === barks.length - 1;
          if (p <= 0) return;
          const [bx, by, k] = [[1470, 230, 0.75], [1610, 610, 0.9], [1530, 420, 1.12]][i];
          const fade = final ? 0 : inCubic(seg(t, b + 0.35, b + 0.6));
          // The last bark is loud enough to fill the screen.
          const blast = final ? inCubic(seg(t, s.d - 0.42, s.d - 0.02)) : 0;
          at(g, bx, by, p * k * (1 + blast * 9), () => {
            const spikes = Array.from({ length: 26 }, (_, n) => {
              const r = n % 2 ? 150 : 225;
              return [Math.cos((n / 26) * TAU) * r * 1.35, Math.sin((n / 26) * TAU) * r];
            });
            shape(g, spikes, final ? PAPER : YELLOW);
            g.globalAlpha *= 1 - blast;
            label(g, i === 1 ? 'ワン！' : 'WOOF!', 0, 0, 108, RED);
          }, { rot: -0.12 + i * 0.1 + Math.sin(t * 40) * 0.02 * (1 - seg(t, b, b + 0.4)), alpha: 1 - fade });
        });
        if (t > s.d - 0.04) fill(g, PAPER, w, h);
      },
    },

    // Six letters, each speaking its own language in a native voice.
    voices: {
      draw(g, s) {
        const { t, w, h } = s;
        fill(g, PAPER, w, h);
        const lines = TONGUES.map((x) => s.line(x.id));
        const party = inOutCubic(seg(t, lines[5].end - 0.1, lines[5].end + 0.3));
        const focus = lines.map((l, i) => {
          const until = i < 5 ? lines[i + 1].start : l.end;
          return inOutCubic(seg(t, l.start - 0.12, l.start + 0.26)) * (1 - inOutCubic(seg(t, until - 0.12, until + 0.26)));
        });
        const weight = TONGUES.map((_, i) => 1 + 2.6 * focus[i]);
        const total = weight.reduce((a, b) => a + b);
        const leave = inOutCubic(seg(t, s.d - 0.42, s.d));
        let x = 0;
        TONGUES.forEach((tongue, i) => {
          const cw = (weight[i] / total) * w;
          const drop = i === 0 ? 1 : outCubic(seg(t, 0.05 + i * 0.07, 0.45 + i * 0.07));
          const open = level(lines[i], t);
          const y0 = (drop - 1) * h + (i % 2 ? 1 : -1) * leave * h;
          g.save();
          g.beginPath();
          g.rect(x, y0, cw + 1, h);
          g.clip();
          g.translate(0, y0);
          g.fillStyle = tongue.bg;
          g.fillRect(x, 0, cw + 1, h);
          const cx = x + cw / 2;
          const jump = beat(s) * (8 + 34 * party) * (i % 2 || !party ? 1 : 0.4) + open * 30;
          const k = clamp(cw / 310, 0.68, 1.35);
          at(g, cx, 545 - jump, k, () => {
            label(g, tongue.glyph, 0, 0, 330, tongue.fg, { lineHeight: 1 });
            const wide = 58;
            for (const side of [-1, 1]) {
              oval(g, side * wide, -86, 46, 50, '#ffffff');
              g.lineWidth = 8;
              g.strokeStyle = INK;
              g.stroke();
              const gaze = focus.findIndex((f) => f > 0.5);
              const look = gaze < 0 || gaze === i ? 0 : Math.sign(gaze - i);
              if (blinks(s.T, i + 1)) line(g, [[side * wide - 30, -86], [side * wide + 30, -86]], 8, INK);
              else oval(g, side * wide + look * 18, -84, 20, 23, INK);
            }
            const mouth = Math.max(open, party * (0.25 + 0.5 * beat(s)));
            oval(g, 0, 44, 44, 12 + 46 * mouth, INK);
            if (mouth > 0.15) oval(g, 0, 44 + 26 * mouth, 26, 17 * mouth, '#ff8f8f');
          }, { scaleY: k * (1 + open * 0.08), rot: Math.sin(s.T * 6.7 + i) * 0.05 * (0.4 + party) });
          text(g, tongue.name, { x: cx, y: 804, size: 34, weight: 800, align: 'center', baseline: 'middle', color: tongue.ink });
          const say = seg(focus[i], 0.55, 1);
          if (say > 0) {
            g.globalAlpha = say;
            const { width } = text(g, lines[i].text, { x: 0, y: 0, size: 76, weight: 900, measureOnly: true });
            label(g, lines[i].text, cx, 180, 76 * Math.min(1, (cw - 80) / width), tongue.ink, { lineHeight: 1.1 });
            g.globalAlpha = 1;
          }
          g.restore();
          x += cw;
        });
        nowPlaying(g, s);
      },
    },

    // Three kinds of video, and three styles of music, on the cards of the three hosts.
    yours: {
      draw(g, s) {
        const { t, w, h } = s;
        fill(g, PAPER, w, h);
        const cards = [
          { id: 'explainer', title: 'Explainer', draw: explainer },
          { id: 'demo', title: 'Product demo', draw: productDemo },
          { id: 'cartoon', title: 'Cartoon', draw: cartoon },
        ];
        cards.forEach((card, i) => {
          const l = s.line(card.id);
          const p = spring(t - l.start + 0.05, { freq: 1.6, damping: 0.55 });
          if (t < l.start - 0.05) return;
          const leave = inCubic(seg(t, s.d - 0.45 + i * 0.05, s.d - 0.1 + i * 0.05));
          const cx = 390 + i * 570;
          const open = voiceOf(s, HOSTS[i].who);
          at(g, cx, 520 + (1 - p) * 900 - leave * 1200, 0.93 - beat(s) * 0.012, () => {
            drawHost(g, i, 0, -262 - 40, 0.44, { t: s.T, open, lookY: 0.5, squash: 1 + open * 0.1 });
            rect(g, -280, -285, 560, 590, 34, HOSTS[i].color);
            g.save();
            g.beginPath();
            g.roundRect(-256, -261, 512, 430, 18);
            g.clip();
            g.translate(-256, -261);
            card.draw(g, 512, 430, Math.max(0, t - l.start), s);
            g.restore();
            label(g, card.title, 0, 236, 58, HOSTS[i].on);
          }, { rot: (1 - p) * 0.3 + (i - 1) * 0.02 });
        });
        nowPlaying(g, s);
      },
    },

    // You ask, and Claude writes the files. The last step is the render that made this frame.
    claude: {
      draw(g, s) {
        const { t, w, h, timeline: tl } = s;
        fill(g, INK, w, h);
        const ask = s.line('ask');
        const just = s.line('just');
        const proof = s.line('proof');
        const enter = outBack(seg(t, 0, 0.45));
        const y0 = lerp(1100, 262, enter);
        HOSTS.forEach((host, i) => {
          const open = voiceOf(s, host.who);
          const cheer = t > proof.start ? beat(s) * 30 : 0;
          const up = outBack(seg(t, 0.2 + i * 0.12, 0.6 + i * 0.12));
          drawHost(g, i, 620 + i * 340, y0 + lerp(330, -30, up) - open * 26 - cheer, 0.58, { t: s.T, open, lookY: t > ask.start ? 0.8 : 0, look: (1 - i) * 0.6, squash: 1 + open * 0.08 });
        });
        rect(g, 220, y0, 1480, 580, 30, PAPER);
        rect(g, 220, y0, 1480, 62, 30, '#e9dcc3');
        g.fillRect(220, y0 + 32, 1480, 30);
        HOSTS.forEach((host, i) => oval(g, 262 + i * 36, y0 + 31, 11, 11, host.color));
        label(g, 'Claude Code', w / 2, y0 + 31, 26, INK, { weight: 700 });

        // One key per note of the typing track.
        const keys = s.notes('typing');
        const typed = Math.round((keys.filter((n) => n.start <= t).length / keys.length) * PROMPT.length);
        const shown = PROMPT.slice(0, typed);
        const caret = Math.floor(s.T * 2.5) % 2 === 0 || (typed > 0 && typed < PROMPT.length);
        text(g, '›', { x: 270, y: y0 + 122, size: 46, weight: 900, baseline: 'middle', color: RED });
        const m = text(g, shown, { x: 312, y: y0 + 124, size: 42, weight: 700, baseline: 'middle', color: INK });
        if (caret) rect(g, 320 + m.width, y0 + 100, 20, 48, 2, INK);

        // The steps that made this video, and how far the video has got.
        STEPS.forEach((step, i) => {
          const at0 = just.start + 0.1 + i * 0.2;
          const p = outCubic(seg(t, at0, at0 + 0.25));
          if (p <= 0) return;
          const y = y0 + 208 + i * 58;
          g.globalAlpha = p;
          const last = i === STEPS.length - 1;
          const done = !last && t > at0 + 0.35;
          oval(g, 292, y, 17, 17, done ? GREEN : last ? BLUE : '#d9c9a8');
          if (done) line(g, [[284, y + 1], [290, y + 7], [301, y - 6]], 5, PAPER);
          text(g, `vvv ${step}`, { x: 330 + (1 - p) * 40, y, size: 36, weight: 700, baseline: 'middle', color: INK });
          if (last) {
            const frame = Math.round(s.T * tl.fps);
            rect(g, 560, y - 13, 700, 26, 13, '#e9dcc3');
            rect(g, 560, y - 13, 700 * (s.T / tl.duration), 26, 13, BLUE);
            text(g, `frame ${frame.toLocaleString('en-US')} of ${tl.frames.toLocaleString('en-US')}`, { x: 1290, y, size: 30, weight: 700, baseline: 'middle', color: INK });
          }
          g.globalAlpha = 1;
        });
        // The terminal opens up into the last scene.
        const grow = inOutCubic(seg(t, s.d - 0.45, s.d - 0.03));
        if (grow > 0) {
          const [x, y, rw, rh] = mixRect([220, y0, 1480, 580], [0, 0, w, h], grow);
          g.globalAlpha = seg(grow, 0, 0.35);
          rect(g, x, y, rw, rh, 30 * (1 - grow), PAPER);
          g.globalAlpha = 1;
        }
        nowPlaying(g, s);
      },
    },

    finale: {
      setup: (s) => toyHosts(s),
      draw(g, s) {
        const { t, w, h, state: toys } = s;
        const turn = s.line('turn');
        fill(g, PAPER, w, h);
        const swing = Math.sin(t * 0.7 - 0.6);
        toys.view(swing * 0.4, 0.16, 1.12, -2.9);
        HOSTS.forEach((host, i) => {
          const land = spring(t - 0.05 - i * 0.16, { freq: 1.5, damping: 0.5 });
          const open = Math.max(voiceOf(s, host.who), t > turn.end ? beat(s) * 0.6 : 0);
          const b = s.beat + i / 3;
          const jump = t > 0.9 ? Math.abs(Math.sin(b * Math.PI)) * 0.55 : 0;
          toys.pose(i, { x: (i - 1) * 4.7, y: lerp(11, -2.28, land) + jump, open, t: s.T, squash: 0.95 + jump * 0.12, tilt: Math.sin(b * Math.PI) * 0.1, turn: swing * 0.3 });
        });
        toys.render(g);
        const p = outExpo(seg(t, turn.start + 0.1, turn.start + 0.8));
        if (p > 0) {
          at(g, w / 2, lerp(20, 108, p), 1, () => label(g, 'github.com/ymmt2005/vvv', 0, 0, 92, INK, { letterSpacing: -2 }), { alpha: p });
          at(g, w / 2, lerp(110, 206, p), 1, () => {
            const command = '/plugin marketplace add ymmt2005/vvv';
            const { width } = text(g, command, { x: 0, y: 0, size: 38, weight: 700, measureOnly: true });
            rect(g, -width / 2 - 44, -36, width + 88, 72, 36, INK);
            label(g, command, 0, 0, 38, YELLOW, { weight: 700 });
          }, { alpha: p });
        }
        drawDog(g, lerp(-300, w + 400, seg(t, turn.start + 0.2, turn.start + 2.6)), 862, 1.1, s.T * 2.13);
      },
    },

    // The numbers are counted from this movie, and the hosts lie down where they began.
    credits: {
      draw(g, s) {
        const { t, w, h, timeline: tl } = s;
        fill(g, INK, w, h);
        const notes = s.music.tracks.reduce((n, tr) => n + tr.notes.length, 0);
        const stats = [[tl.frames, 'frames'], [notes, 'notes'], [tl.lines.length, 'spoken lines'], [0, 'cameras']];
        const fade = 1 - seg(t, s.d - 0.5, s.d - 0.05);
        stats.forEach(([n, name], i) => {
          const p = outCubic(seg(t, 0.4 + i * 0.12, 1 + i * 0.12));
          const x = 330 + i * 420;
          g.globalAlpha = p * fade;
          label(g, Math.round(n * outExpo(seg(t, 0.4 + i * 0.12, 1.6 + i * 0.12))).toLocaleString('en-US'), x, 250 + (1 - p) * 40, 124, i === 3 ? YELLOW : PAPER, { letterSpacing: -3 });
          label(g, name, x, 350 + (1 - p) * 40, 36, '#a7a2b5', { weight: 700 });
        });
        s.timeline.credits.forEach((c, i) => {
          g.globalAlpha = seg(t, 1.1 + i * 0.2, 1.6 + i * 0.2) * fade;
          label(g, c, w / 2, 890 + i * 62, 38, PAPER, { weight: 600 });
        });
        g.globalAlpha = 1;
        HOSTS.forEach((host, i) => {
          const rest = inOutCubic(seg(t, s.d - 1.9 + i * 0.16, s.d - 1.4 + i * 0.16));
          const shut = inOutCubic(seg(t, s.d - 0.6, s.d - 0.1));
          drawHost(g, i, TRIO_X[i], TRIO_Y - beat(s) * 10 * (1 - rest), (0.86 + rest * 0.14) * (1 - shut), { t: s.T, fold: 1 - rest, lookY: -0.4, look: (1 - i) * 0.3 });
        });
      },
    },
  },
});

// ---------- the cards ----------

/** Bars that grow, with a line drawn over them. */
function explainer(g, w, h, t, s) {
  fill(g, PAPER, w, h);
  const values = [0.32, 0.46, 0.4, 0.66, 0.9];
  const tops = values.map((v, i) => {
    const p = spring(t - 0.1 - i * 0.09, { freq: 1.8, damping: 0.5 });
    const bh = v * 320 * p * (1 + 0.03 * beat(s));
    rect(g, 46 + i * 88, h - 40 - bh, 66, bh, 10, i === 4 ? RED : '#f3c9b8');
    return [79 + i * 88, h - 70 - v * 320];
  });
  const shown = seg(t, 0.5, 1.2) * 4;
  const pts = tops.filter((_, i) => i <= shown);
  const k = Math.floor(shown);
  if (k < 4 && shown > 0) pts.push([lerp(tops[k][0], tops[k + 1][0], shown - k), lerp(tops[k][1], tops[k + 1][1], shown - k)]);
  if (shown > 0) line(g, pts, 9, INK);
  line(g, [[34, h - 36], [w - 34, h - 36]], 6, INK);
}

/** An app window: the camera moves in, and a pointer clicks the button. */
function productDemo(g, w, h, t) {
  fill(g, INK, w, h);
  const close = inOutCubic(seg(t, 0.35, 0.95));
  const click = t - 1.2;
  const pressed = click > 0 && click < 0.16;
  at(g, w / 2, h / 2, lerp(0.86, 1.45, close), () => {
    g.translate(-w / 2 - close * 70, -h / 2 - close * 62);
    rect(g, 0, 0, w, h, 20, PAPER);
    rect(g, 0, 0, 130, h, 20, '#ecdfc7');
    for (let i = 0; i < 5; i++) rect(g, 22, 42 + i * 46, 86, 20, 10, i === 1 ? YELLOW : '#d3c3a2');
    rect(g, 164, 40, 220, 30, 12, INK);
    for (let i = 0; i < 3; i++) rect(g, 164, 98 + i * 40, 300 - i * 48, 18, 9, '#d3c3a2');
    rect(g, 296, 246, 176, 74, 22, pressed ? '#d99600' : click > 0.16 ? GREEN : YELLOW);
    if (click > 0.16) line(g, [[364, 284], [379, 299], [406, 268]], 11, PAPER);
    else label(g, 'Send', 384, 283, 34, INK);
    if (click > 0) {
      g.globalAlpha = 1 - seg(click, 0, 0.5);
      g.beginPath();
      g.arc(400, 296, 20 + 120 * seg(click, 0, 0.5), 0, TAU);
      g.lineWidth = 7;
      g.strokeStyle = GREEN;
      g.stroke();
      g.globalAlpha = 1;
    }
    const m = inOutCubic(seg(t, 0.4, 1.1));
    at(g, lerp(190, 400, m), lerp(380, 298, m), pressed ? 0.88 : 1, () => {
      const arrow = [[0, 0], [0, 56], [14, 43], [25, 66], [36, 61], [25, 39], [43, 38]];
      g.lineJoin = 'round';
      shape(g, arrow, INK);
      g.lineWidth = 5;
      g.strokeStyle = '#ffffff';
      g.stroke();
    });
  });
}

function cartoon(g, w, h, t) {
  g.save();
  g.scale(h / 1080, h / 1080);
  g.translate(-320, 0);
  drawPark(g, 1920, 1080, 20 + t, t * 2.1);
  g.restore();
}
