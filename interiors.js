// Rooms you can walk into. Each one is built far away from the valley (x ≈ 300+) and the
// player is moved there through a short fade when they step on a doorway.
import { THREE, scene, stylize, registerMesh, toon } from './engine.js?v=1ed9d04299d1b80e34125557cae786f9a4cc866d';
import { colliders, floorH } from './world.js?v=1ed9d04299d1b80e34125557cae786f9a4cc866d';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

let lib = {};
const T = 4; // dungeon tiles are 4 × 4 units

function put(name, x, z, { s = 1, ry = 0, y = 0, tint = null } = {}) {
  const src = lib[name];
  if (!src) { console.warn('missing', name); return null; }
  const o = src.clone(true);
  o.position.set(x, y, z); o.rotation.y = ry; o.scale.setScalar(s);
  stylize(o);
  if (tint) o.traverse((m) => { if (m.isMesh) { m.userData.mats.std = m.userData.mats.std.clone(); m.userData.mats.toon = m.userData.mats.toon.clone(); m.userData.mats.std.color.set(tint); m.userData.mats.toon.color.set(tint); m.material = m.userData.mats.toon; } });
  scene.add(o);
  return o;
}
const wallCollider = (x1, z1, x2, z2) => {
  const n = Math.ceil(Math.hypot(x2 - x1, z2 - z1) / 1.2);
  for (let i = 0; i <= n; i++) colliders.push({ x: x1 + ((x2 - x1) * i) / n, z: z1 + ((z2 - z1) * i) / n, r: 0.9 });
};
const boxMesh = (w, h, d, col, x, y, z) => {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d)); m.position.set(x, y, z);
  m.castShadow = m.receiveShadow = true; registerMesh(m, toon(col)); scene.add(m); return m;
};
const flat = (w, d, col, x, z, y = 0.06) => {
  const m = new THREE.Mesh(new THREE.PlaneGeometry(w, d)); m.rotation.x = -Math.PI / 2; m.position.set(x, y, z);
  m.receiveShadow = true; registerMesh(m, toon(col)); scene.add(m); return m;
};

// A rectangular room: floor, side and back walls, open front (the camera looks in from the south).
function room(cx, cz, w, d, floor, { windows = false, tint = null } = {}) {
  const x0 = cx - (w * T) / 2, z0 = cz - (d * T) / 2;
  for (let i = 0; i < w; i++) for (let j = 0; j < d; j++) put(floor, x0 + T / 2 + i * T, z0 + T / 2 + j * T, { tint });
  for (let i = 0; i < w; i++) put(windows && i % 2 ? 'wall_window_open' : 'wall', x0 + T / 2 + i * T, z0 - 0.5, { tint });
  for (let j = 0; j < d; j++) { put('wall', x0 - 0.5, z0 + T / 2 + j * T, { ry: Math.PI / 2, tint }); put('wall', x0 + w * T + 0.5, z0 + T / 2 + j * T, { ry: Math.PI / 2, tint }); }
  put('wall_corner', x0 - 0.5, z0 - 0.5, { tint }); put('wall_corner', x0 + w * T + 0.5, z0 - 0.5, { tint });
  // low front edge so the room reads as a room without hiding the inside
  const half = (w * T) / 2 - 2.2;
  boxMesh(half + 0.5, 0.7, 0.8, '#8d8a86', x0 - 0.5 + (half + 0.5) / 2, 0.35, z0 + d * T + 0.4);
  boxMesh(half + 0.5, 0.7, 0.8, '#8d8a86', x0 + w * T + 0.5 - (half + 0.5) / 2, 0.35, z0 + d * T + 0.4);
  wallCollider(x0, z0 - 0.4, x0 + w * T, z0 - 0.4);
  wallCollider(x0 - 0.4, z0, x0 - 0.4, z0 + d * T);
  wallCollider(x0 + w * T + 0.4, z0, x0 + w * T + 0.4, z0 + d * T);
  wallCollider(x0, z0 + d * T + 0.5, cx - 2.2, z0 + d * T + 0.5);
  wallCollider(cx + 2.2, z0 + d * T + 0.5, x0 + w * T, z0 + d * T + 0.5);
  // the doorway out, at the middle of the front edge
  return { x0, z0, x1: x0 + w * T, z1: z0 + d * T, door: { x: cx, z: z0 + d * T + 0.2 } };
}

export const INTERIORS = {};
export const lights = [];

// ---------- v99: King Jerrold's grand throne hall ----------
// A tall stone hall: a long royal carpet between two rows of columns, sunlight slanting in through tall
// arched windows, and a grand two-flight staircase up to a raised dais where the King waits by his throne.
// Everything is plain geometry with painted canvas textures. The light shafts are cheap glowing see-through
// boxes (no real lights), and the stairs are walkable: floorH tells the game how high the floor is.
const CX = 300, HW = 18, Z_FRONT = 18, Z_BACK = -46, WALL_H = 20, Z_APRON = Z_FRONT + 22; // the apron: the hall carries on past the gate, so the view from the door isn't empty
const STAIR_W = 4.5, STAIR_Z0 = -6, RISE = 0.3, TREAD = 1.05, STEPS = 8;
const LAND_Z0 = STAIR_Z0 - STEPS * TREAD, LAND_Z1 = LAND_Z0 - 3.6, DAIS_Z = LAND_Z1 - STEPS * TREAD, DAIS_H = RISE * STEPS * 2;
const LAND_H = RISE * STEPS, TZ_C = -40.6; // TZ_C: where the throne stands
// how high the floor is in the hall: a smooth ramp up each flight (on the middle of every step it is exactly the step top)
function castleFloor(x, z) {
  if (x < CX - HW - 1 || x > CX + HW + 1 || z > STAIR_Z0 + 1 || z < Z_BACK - 1) return 0;
  if (z <= DAIS_Z) return DAIS_H;
  if (Math.abs(x - CX) > STAIR_W + 0.6) return 0;
  const flight = (z0, base) => Math.max(0, Math.min(LAND_H, RISE * ((z0 - z) / TREAD + 0.5))) + base;
  if (z > LAND_Z0) return flight(STAIR_Z0, 0);
  if (z > LAND_Z1) return LAND_H;
  return flight(LAND_Z1, LAND_H);
}

// a small seeded random, so the painted textures look the same every time
const seeded = (s) => () => ((s = (s * 16807) % 2147483647) / 2147483647);
function paintTex(w, h, draw, repeat = true) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}
const tint = (hex, dl) => { const c = new THREE.Color(hex); c.offsetHSL(0, 0, dl); return '#' + c.getHexString(); };
const rr = (g, x, y, w, h, r) => { g.beginPath(); g.roundRect(x, y, w, h, r); g.fill(); };
// big cut sandstone blocks with soft painted bevels (one tile = 4 x 4 units)
function stoneTex(base, mortar, seed) {
  return paintTex(512, 512, (g, W, H) => {
    const R = seeded(seed); g.fillStyle = mortar; g.fillRect(0, 0, W, H);
    const rows = 5, rh = H / rows;
    for (let r = 0; r < rows; r++) {
      let x = -R() * 120;
      while (x < W) {
        const bw = 120 + R() * 130, col = tint(base, (R() - 0.5) * 0.08);
        for (const ox of [0, -W, W]) {
          const bx = x + ox, by = r * rh;
          if (bx > W || bx + bw < 0) continue;
          g.fillStyle = col; rr(g, bx + 3, by + 3, bw - 6, rh - 6, 7);
          g.fillStyle = 'rgba(255,250,235,0.22)'; rr(g, bx + 6, by + 5, bw - 12, 6, 3);
          g.fillStyle = 'rgba(90,60,40,0.13)'; rr(g, bx + 6, by + rh - 13, bw - 12, 7, 3);
        }
        x += bw;
      }
    }
    for (let i = 0; i < 900; i++) { g.fillStyle = R() < 0.5 ? 'rgba(255,255,255,0.05)' : 'rgba(80,50,30,0.05)'; g.fillRect(R() * W, R() * H, 2 + R() * 4, 2 + R() * 4); }
  });
}
// polished checkerboard marble with little gold diamonds where the corners meet (one tile = 4 x 4 units)
function floorTex() {
  return paintTex(512, 512, (g, W) => {
    const R = seeded(77), s = W / 2;
    for (let i = 0; i < 2; i++) for (let j = 0; j < 2; j++) {
      const light = (i + j) % 2 === 0, x = i * s, y = j * s;
      g.fillStyle = '#6f6157'; g.fillRect(x, y, s, s);
      const grd = g.createLinearGradient(x, y, x + s, y + s);
      grd.addColorStop(0, light ? '#e2d0b0' : '#8b9acb'); grd.addColorStop(1, light ? '#d2bd99' : '#7584b8');
      g.fillStyle = grd; g.fillRect(x + 3, y + 3, s - 6, s - 6);
      g.fillStyle = 'rgba(255,255,255,0.25)'; g.fillRect(x + 3, y + 3, s - 6, 4); g.fillRect(x + 3, y + 3, 4, s - 6);
      g.strokeStyle = light ? 'rgba(170,150,130,0.25)' : 'rgba(255,255,255,0.22)'; g.lineWidth = 1.5;
      for (let v = 0; v < 3; v++) { g.beginPath(); let px = x + R() * s, py = y + R() * s; g.moveTo(px, py); for (let k = 0; k < 4; k++) { px += (R() - 0.5) * 90; py += (R() - 0.5) * 90; g.lineTo(Math.max(x + 6, Math.min(x + s - 6, px)), Math.max(y + 6, Math.min(y + s - 6, py))); } g.stroke(); }
    }
    for (const [cx, cy] of [[0, 0], [s, 0], [0, s], [s, s], [W, 0], [0, W], [W, W], [s, W], [W, s]]) {
      g.fillStyle = '#c99a3a'; g.beginPath(); g.moveTo(cx, cy - 20); g.lineTo(cx + 20, cy); g.lineTo(cx, cy + 20); g.lineTo(cx - 20, cy); g.fill();
      g.fillStyle = '#f5d27a'; g.beginPath(); g.moveTo(cx, cy - 13); g.lineTo(cx + 13, cy); g.lineTo(cx, cy + 13); g.lineTo(cx - 13, cy); g.fill();
    }
  });
}
// the royal carpet: deep red, a gold border, a diamond every four units along its length
function carpetTex() {
  return paintTex(256, 512, (g, W, H) => {
    g.fillStyle = '#b3263a'; g.fillRect(0, 0, W, H);
    g.fillStyle = '#8c1a2d'; g.fillRect(34, 0, W - 68, H);
    g.fillStyle = '#b3263a'; g.fillRect(44, 0, W - 88, H);
    g.fillStyle = '#e9b949'; g.fillRect(12, 0, 16, H); g.fillRect(W - 28, 0, 16, H);
    g.fillStyle = '#fff0b0'; g.fillRect(16, 0, 3, H); g.fillRect(W - 24, 0, 3, H);
    for (const y of [H * 0.25, H * 0.75]) {
      g.fillStyle = '#e9b949'; g.beginPath(); g.moveTo(W / 2, y - 80); g.lineTo(W / 2 + 52, y); g.lineTo(W / 2, y + 80); g.lineTo(W / 2 - 52, y); g.fill();
      g.fillStyle = '#9c1d31'; g.beginPath(); g.moveTo(W / 2, y - 62); g.lineTo(W / 2 + 38, y); g.lineTo(W / 2, y + 62); g.lineTo(W / 2 - 38, y); g.fill();
      g.fillStyle = '#f3cf6a'; g.beginPath(); g.arc(W / 2, y, 13, 0, 7); g.fill();
    }
  });
}
// banners: a gold-edged swallow-tail flag with a crown or a star
function bannerTex(field, emblem) {
  return paintTex(256, 768, (g, W, H) => {
    const shape = (inset) => { g.beginPath(); g.moveTo(inset, inset); g.lineTo(W - inset, inset); g.lineTo(W - inset, H - inset * 0.6); g.lineTo(W / 2, H - 120 + inset * 1.4); g.lineTo(inset, H - inset * 0.6); g.closePath(); };
    shape(0); g.fillStyle = '#d9a232'; g.fill();
    shape(14); g.fillStyle = field; g.fill();
    shape(30); g.strokeStyle = 'rgba(255,225,140,0.85)'; g.lineWidth = 4; g.stroke();
    const grd = g.createLinearGradient(0, 0, W, 0); grd.addColorStop(0, 'rgba(0,0,0,0.18)'); grd.addColorStop(0.5, 'rgba(255,255,255,0.08)'); grd.addColorStop(1, 'rgba(0,0,0,0.18)');
    shape(14); g.fillStyle = grd; g.fill();
    const cx = W / 2, cy = 300;
    g.fillStyle = '#f2c14e'; g.strokeStyle = '#8a5a16'; g.lineWidth = 5;
    if (emblem === 'crown') {
      g.beginPath(); g.moveTo(cx - 70, cy + 40); g.lineTo(cx - 80, cy - 40); g.lineTo(cx - 40, cy - 5); g.lineTo(cx, cy - 60); g.lineTo(cx + 40, cy - 5); g.lineTo(cx + 80, cy - 40); g.lineTo(cx + 70, cy + 40); g.closePath(); g.fill(); g.stroke();
      g.fillRect(cx - 72, cy + 40, 144, 22); g.strokeRect(cx - 72, cy + 40, 144, 22);
      for (const [x, y, c] of [[cx - 80, cy - 44, '#fff3c0'], [cx, cy - 66, '#fff3c0'], [cx + 80, cy - 44, '#fff3c0'], [cx, cy + 12, '#e8445a'], [cx - 40, cy + 18, '#5aa8ff'], [cx + 40, cy + 18, '#5aa8ff']]) { g.fillStyle = c; g.beginPath(); g.arc(x, y, 11, 0, 7); g.fill(); }
    } else {
      g.beginPath();
      for (let i = 0; i < 16; i++) { const a = (i / 16) * Math.PI * 2 - Math.PI / 2, r = i % 2 ? 36 : 82; g.lineTo(cx + Math.cos(a) * r, cy + Math.sin(a) * r); }
      g.closePath(); g.fill(); g.stroke();
      g.fillStyle = '#fff3c0'; g.beginPath(); g.arc(cx, cy, 24, 0, 7); g.fill();
    }
    g.fillStyle = 'rgba(255,225,140,0.9)';
    for (const y of [470, 520]) { g.beginPath(); g.arc(cx, y, 8, 0, 7); g.fill(); }
  });
}
// a tall arched window, bright with daylight, leaded glass and a little stained glass in the arch
function windowTex() {
  return paintTex(256, 704, (g, W, H) => {
    const arch = (inset) => { g.beginPath(); g.moveTo(inset, H - inset); g.lineTo(inset, W / 2); g.arc(W / 2, W / 2, W / 2 - inset, Math.PI, 0); g.lineTo(W - inset, H - inset); g.closePath(); };
    arch(0); g.fillStyle = '#6d5f56'; g.fill();
    arch(10); const grd = g.createLinearGradient(0, 0, 0, H); grd.addColorStop(0, '#fff6d8'); grd.addColorStop(0.45, '#fffaf0'); grd.addColorStop(1, '#cfe6ff'); g.fillStyle = grd; g.fill();
    g.save(); arch(10); g.clip();
    const sky = g.createRadialGradient(W / 2, H * 0.55, 20, W / 2, H * 0.55, W * 1.1); sky.addColorStop(0, 'rgba(255,255,255,0)'); sky.addColorStop(1, 'rgba(140,190,255,0.45)'); g.fillStyle = sky; g.fillRect(0, 0, W, H);
    g.strokeStyle = 'rgba(120,100,90,0.45)'; g.lineWidth = 2;
    for (let k = -H; k < H + W; k += 40) { g.beginPath(); g.moveTo(0, k); g.lineTo(W, k + W * 0.7); g.stroke(); g.beginPath(); g.moveTo(W, k); g.lineTo(0, k + W * 0.7); g.stroke(); }
    // stained glass in the arch
    const jewel = [['#4f8cff', W / 2, W / 2 + 10, 46], ['#ffcf4a', W / 2, W / 2 + 10, 20], ['#e8505e', 52, W / 2 + 40, 22], ['#9a6aff', W - 52, W / 2 + 40, 22]];
    for (const [c, x, y, r] of jewel) { g.fillStyle = c; g.beginPath(); g.arc(x, y, r, 0, 7); g.fill(); g.strokeStyle = '#5a4a44'; g.lineWidth = 5; g.stroke(); }
    g.restore();
    g.fillStyle = '#7a6a5e';
    g.fillRect(W / 2 - 5, W / 2 + 60, 10, H); g.fillRect(0, H * 0.48, W, 10); g.fillRect(0, H * 0.76, W, 10);
    arch(5); g.strokeStyle = '#7a6a5e'; g.lineWidth = 10; g.stroke();
  }, false);
}
// the round rose window over the throne: a ring of jewel-coloured petals round a golden star
function roseTex() {
  return paintTex(512, 512, (g, W) => {
    const c = W / 2;
    g.fillStyle = '#4a3a44'; g.beginPath(); g.arc(c, c, 254, 0, 7); g.fill();
    const cols = ['#4f8cff', '#ffcf4a', '#e8505e', '#9a6aff', '#4fc8b0', '#ffcf4a'];
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      g.save(); g.translate(c + Math.cos(a) * 150, c + Math.sin(a) * 150); g.rotate(a);
      g.fillStyle = cols[i % cols.length]; g.beginPath(); g.ellipse(0, 0, 82, 38, 0, 0, 7); g.fill();
      g.fillStyle = 'rgba(255,255,255,0.35)'; g.beginPath(); g.ellipse(-10, -8, 40, 14, 0, 0, 7); g.fill();
      g.restore();
    }
    for (let i = 0; i < 12; i++) { const a = ((i + 0.5) / 12) * Math.PI * 2; g.fillStyle = i % 2 ? '#bfe2ff' : '#fff3c8'; g.beginPath(); g.arc(c + Math.cos(a) * 222, c + Math.sin(a) * 222, 22, 0, 7); g.fill(); }
    g.fillStyle = '#3a6ad8'; g.beginPath(); g.arc(c, c, 76, 0, 7); g.fill();
    g.fillStyle = '#ffd658'; g.beginPath();
    for (let i = 0; i < 16; i++) { const a = (i / 16) * Math.PI * 2, r = i % 2 ? 30 : 66; g.lineTo(c + Math.cos(a) * r, c + Math.sin(a) * r); }
    g.closePath(); g.fill();
    g.fillStyle = '#fff6d0'; g.beginPath(); g.arc(c, c, 18, 0, 7); g.fill();
  }, false);
}
// a soft arched patch of sunlight for the floor
function poolTex() {
  return paintTex(128, 352, (g, W, H) => {
    const arch = (i) => { g.beginPath(); g.moveTo(i, H - i); g.lineTo(i, W / 2); g.arc(W / 2, W / 2, W / 2 - i, Math.PI, 0); g.lineTo(W - i, H - i); g.closePath(); };
    for (let i = 0; i < 12; i++) { arch(4 + i * 2.4); g.fillStyle = 'rgba(255,255,255,0.12)'; g.fill(); }
    g.globalCompositeOperation = 'destination-out';
    g.fillStyle = 'rgba(0,0,0,0.55)'; g.fillRect(W / 2 - 3, W / 2 + 24, 6, H); g.fillRect(0, H * 0.48, W, 5); g.fillRect(0, H * 0.76, W, 5);
  }, false);
}

// glowing see-through light: soft at the edges, fading along its length, with slow drifting brightness
const castleTime = { value: 0 };
function shaftMat(col, k, cone = false) {
  return new THREE.ShaderMaterial({
    uniforms: { col: { value: new THREE.Color(col) }, k: { value: k }, time: castleTime },
    vertexShader: `varying vec2 vUv; varying vec3 vW; varying float vF;
      void main(){ vUv = uv; vec4 w = modelMatrix * vec4(position, 1.); vW = w.xyz; vec4 mv = viewMatrix * w;
        vF = abs(dot(normalize(mat3(viewMatrix) * mat3(modelMatrix) * normal), normalize(-mv.xyz)));
        gl_Position = projectionMatrix * mv; }`,
    fragmentShader: `uniform vec3 col; uniform float k, time; varying vec2 vUv; varying vec3 vW; varying float vF;
      void main(){
        ${cone ? 'float e = pow(vF, 1.6); float t = 1. - vUv.y;' : 'float e = smoothstep(0., .4, vUv.x) * smoothstep(1., .6, vUv.x); float t = vUv.y;'}
        float a = e * smoothstep(0., .08, t) * mix(1., .3, t);
        float n = .78 + .22 * sin(vW.x * .55 + vW.y * .4 - time * .5) * sin(vW.z * .45 + vW.y * .3 + time * .35);
        gl_FragColor = vec4(col * a * k * n, 1.); }`,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, fog: false,
  });
}
// a slanted box of light from a window opening: c0..c3 are the window's corners, d the way the light travels
function shaftGeo(c, d, len) {
  const far = c.map((p) => p.clone().addScaledVector(d, len));
  const pos = [], uv = [], idx = [];
  for (let f = 0; f < 4; f++) {
    const a = c[f], b = c[(f + 1) % 4], a2 = far[f], b2 = far[(f + 1) % 4], o = pos.length / 3;
    pos.push(a.x, a.y, a.z, b.x, b.y, b.z, b2.x, b2.y, b2.z, a2.x, a2.y, a2.z);
    uv.push(0, 0, 1, 0, 1, 1, 0, 1);
    idx.push(o, o + 1, o + 2, o, o + 2, o + 3);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx); g.computeVertexNormals();
  return g;
}

function castle() {
  floorH.fn = castleFloor;
  const x0 = CX - HW, x1 = CX + HW;
  const hall = new THREE.Group(); // every piece goes in here first; the still, solid ones are baked together at the end
  const tick = (m) => { m.onBeforeRender = () => { castleTime.value = performance.now() / 1000; }; };
  // ---- materials (shared, so the game can glue the static pieces together into a few big meshes)
  const T4 = (t, rx, ry) => { const c = t.clone(); c.needsUpdate = true; c.repeat.set(rx, ry); return c; };
  const wallT = stoneTex('#cfb995', '#8f7860', 11), floorT = floorTex(), carpetT = carpetTex();
  const M = {
    wall: toon('#ffffff', { map: wallT }), floor: toon('#ffffff', { map: floorT }),
    trim: toon('#e2d2b6'), stone: toon('#d6c6aa'), stoneDk: toon('#b29e82'), step: toon('#d9c8aa'),
    gold: toon('#d09a40'), goldDk: toon('#9c6a34'), throne: toon('#c98f36'), blue: toon('#3b56a8'), blueDk: toon('#2c3f80'), red: toon('#b3263a'), purple: toon('#6e3aa6'),
    wood: toon('#7a4a2c'),
  };
  const carpetM = (len) => toon('#ffffff', { map: T4(carpetT, 1, len / 4) });
  const glass = new THREE.MeshBasicMaterial({ map: windowTex(), alphaTest: 0.5, fog: false });
  const roseM = new THREE.MeshBasicMaterial({ map: roseTex(), alphaTest: 0.5, fog: false });
  const flameO = new THREE.MeshBasicMaterial({ color: '#ff8a2a', fog: false }), flameI = new THREE.MeshBasicMaterial({ color: '#ffe78a', fog: false });
  const gemR = new THREE.MeshBasicMaterial({ color: '#ff4a6a', fog: false }), gemB = new THREE.MeshBasicMaterial({ color: '#5ab0ff', fog: false });
  const geoCache = new Map();
  const G = (key, make) => { if (!geoCache.has(key)) geoCache.set(key, make()); return geoCache.get(key); };
  const boxG = (w, h, d) => G(`b${w},${h},${d}`, () => new THREE.BoxGeometry(w, h, d));
  // a box whose texture is laid out in world units (one texture tile per 4 units), so stone blocks stay the same size
  const tboxG = (w, h, d) => {
    const g = new THREE.BoxGeometry(w, h, d), uv = g.attributes.uv, dims = [[d, h], [d, h], [w, d], [w, d], [w, h], [w, h]];
    for (let f = 0; f < 6; f++) for (let i = 0; i < 4; i++) { const k = f * 4 + i; uv.setXY(k, (uv.getX(k) * dims[f][0]) / 4, (uv.getY(k) * dims[f][1]) / 4); }
    return g;
  };
  const add = (geo, mat, x, y, z, { ry = 0, rx = 0, rz = 0, cast = true, recv = true, layer = 0 } = {}) => {
    const m = new THREE.Mesh(geo); m.position.set(x, y, z); m.rotation.set(rx, ry, rz); m.castShadow = cast; m.receiveShadow = recv;
    if (mat.std) registerMesh(m, mat); else m.material = mat;
    if (layer) m.layers.set(layer);
    hall.add(m); return m;
  };
  const box = (w, h, d, mat, x, y, z, o) => add(boxG(w, h, d), mat, x, y, z, o);
  const glowFlame = (x, y, z, s = 1) => {
    const drop = (r, h) => new THREE.LatheGeometry(Array.from({ length: 9 }, (_, i) => { const t = i / 8; return new THREE.Vector2(r * Math.sin(Math.PI * Math.pow(t, 0.75)) * (1 - t * 0.35), h * t); }), 10);
    add(G('flo', () => drop(0.36, 1.0)), flameO, x, y, z, { cast: false }).scale.setScalar(s);
    add(G('fli', () => drop(0.2, 0.62)), flameI, x, y + 0.04 * s, z, { cast: false }).scale.setScalar(s);
  };

  // ---- floor, walls and the open front
  const fl = add(G('floor', () => { const g = new THREE.PlaneGeometry(HW * 2, Z_APRON - Z_BACK); g.rotateX(-Math.PI / 2); const uv = g.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setXY(i, (uv.getX(i) * HW * 2) / 4, (uv.getY(i) * (Z_APRON - Z_BACK)) / 4); return g; }), M.floor, CX, 0.02, (Z_APRON + Z_BACK) / 2, { cast: false });
  void fl;
  const len = Z_APRON - Z_BACK + 1;
  add(tboxG(1.2, WALL_H, len), M.wall, x0 - 0.6, WALL_H / 2, (Z_APRON + Z_BACK) / 2 - 0.5);
  add(tboxG(1.2, WALL_H, len), M.wall, x1 + 0.6, WALL_H / 2, (Z_APRON + Z_BACK) / 2 - 0.5);
  add(tboxG(HW * 2 + 2.4, WALL_H, 1.2), M.wall, CX, WALL_H / 2, Z_BACK - 0.6);
  // a cornice along the top of every wall, and a blue panelled wainscot with a gold rail round the bottom
  for (const sx of [-1, 1]) {
    const wx = CX + sx * HW;
    box(2.0, 0.9, len, M.trim, wx, WALL_H - 0.45, (Z_APRON + Z_BACK) / 2 - 0.5);
    box(1.6, 0.25, len, M.gold, wx, WALL_H - 1.0, (Z_APRON + Z_BACK) / 2 - 0.5);
    const hallLen = Z_APRON - DAIS_Z, daisLen = DAIS_Z - Z_BACK;
    box(0.5, 2.3, hallLen, M.blue, wx - sx * 0.2, 1.15, (Z_APRON + DAIS_Z) / 2, { cast: false });
    box(0.7, 0.22, hallLen, M.gold, wx - sx * 0.3, 2.35, (Z_APRON + DAIS_Z) / 2, { cast: false });
    box(0.5, 2.3, daisLen, M.blue, wx - sx * 0.2, DAIS_H + 1.15, (DAIS_Z + Z_BACK) / 2, { cast: false });
    box(0.7, 0.22, daisLen, M.gold, wx - sx * 0.3, DAIS_H + 2.35, (DAIS_Z + Z_BACK) / 2, { cast: false });
  }
  box(HW * 2 + 4, 0.9, 2.0, M.trim, CX, WALL_H - 0.45, Z_BACK);
  box(HW * 2, 0.25, 1.6, M.gold, CX, WALL_H - 1.0, Z_BACK);
  box(HW * 2, 2.3, 0.5, M.blue, CX, DAIS_H + 1.15, Z_BACK + 0.2, { cast: false });
  box(HW * 2, 0.22, 0.7, M.gold, CX, DAIS_H + 2.35, Z_BACK + 0.3, { cast: false });
  // pilasters between the windows, with gold capitals
  const pilZ = [];
  for (let z = Z_FRONT; z >= Z_BACK; z -= 9) pilZ.push(z);
  for (const z of pilZ) for (const sx of [-1, 1]) {
    const wx = CX + sx * (HW - 0.4), base = z < DAIS_Z ? DAIS_H : 0;
    box(1.0, WALL_H - base, 1.8, M.trim, wx, base + (WALL_H - base) / 2, z);
    box(1.3, 0.6, 2.2, M.gold, wx - sx * 0.1, WALL_H - 1.8, z);
    box(1.3, 0.5, 2.2, M.stoneDk, wx - sx * 0.1, base + 0.25, z);
  }
  // corner towers and a low balustrade across the open front, with the doorway in the middle
  for (const sx of [-1, 1]) {
    const tx = CX + sx * (HW + 0.2);
    box(2.6, WALL_H + 1.2, 2.6, M.trim, tx, (WALL_H + 1.2) / 2, Z_FRONT + 0.4);
    box(3.0, 0.5, 3.0, M.gold, tx, WALL_H + 1.4, Z_FRONT + 0.4);
    const a = CX + sx * 2.6, b = CX + sx * (HW - 1);
    box(Math.abs(b - a), 0.8, 0.8, M.stone, (a + b) / 2, 0.4, Z_FRONT + 0.4);
    box(Math.abs(b - a) + 0.2, 0.18, 1.0, M.gold, (a + b) / 2, 0.88, Z_FRONT + 0.4);
    // door posts with braziers
    box(1.1, 2.4, 1.1, M.stone, a, 1.2, Z_FRONT + 0.4);
    box(1.4, 0.25, 1.4, M.gold, a, 2.5, Z_FRONT + 0.4);
    add(G('bowl', () => new THREE.CylinderGeometry(0.75, 0.35, 0.5, 12)), M.goldDk, a, 2.85, Z_FRONT + 0.4);
    glowFlame(a, 3.0, Z_FRONT + 0.4, 1.1);
  }
  wallCollider(x0, Z_BACK - 0.4 + 0.1, x1, Z_BACK - 0.4 + 0.1);
  wallCollider(x0 - 0.4 + 0.6, Z_BACK, x0 - 0.4 + 0.6, Z_FRONT);
  wallCollider(x1 + 0.4 - 0.6, Z_BACK, x1 + 0.4 - 0.6, Z_FRONT);
  wallCollider(x0, Z_FRONT + 0.5, CX - 2.2, Z_FRONT + 0.5);
  wallCollider(CX + 2.2, Z_FRONT + 0.5, x1, Z_FRONT + 0.5);

  // ---- tall arched windows with sunbeams (the sun comes in from the east side, and through the back over the throne)
  const winW = 4, winH = 9; // straight part; plus a round arch of radius 2 on top
  const glassG = G('glass', () => new THREE.PlaneGeometry(winW, winH + winW / 2));
  const jambG = boxG(0.45, winH, 0.7), archG = G('arch', () => new THREE.TorusGeometry(winW / 2 + 0.22, 0.24, 6, 18, Math.PI)), sillG = boxG(winW + 1.0, 0.35, 1.0);
  const sunD = new THREE.Vector3(-1, -0.72, -0.12).normalize(), backD = new THREE.Vector3(0, -0.8, 1).normalize();
  const shaftM = shaftMat('#ffd890', 0.27), poolM = new THREE.MeshBasicMaterial({ map: poolTex(), color: '#ffd68a', transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false, polygonOffset: true, polygonOffsetFactor: -2 });
  const motes = [];
  // one window on a wall: (wx, wz) is the middle of its sill on the wall's inner face, n points into the room
  const windowAt = (wx, wz, sill, n, beam) => {
    const ry = Math.atan2(n.x, n.z), side = new THREE.Vector3(n.z, 0, -n.x); // along the wall
    const grp = new THREE.Group(); grp.position.set(wx, sill, wz); grp.rotation.y = ry; hall.add(grp);
    const part = (geo, mat, x, y, z, rz = 0) => { const m = new THREE.Mesh(geo); m.position.set(x, y, z); m.rotation.z = rz; m.castShadow = true; m.receiveShadow = true; if (mat.std) registerMesh(m, mat); else m.material = mat; grp.add(m); return m; };
    part(glassG, glass, 0, (winH + winW / 2) / 2, 0.06);
    part(jambG, M.trim, -winW / 2 - 0.22, winH / 2, 0.2); part(jambG, M.trim, winW / 2 + 0.22, winH / 2, 0.2);
    part(archG, M.trim, 0, winH, 0.2);
    part(sillG, M.trim, 0, -0.1, 0.35);
    part(boxG(0.6, 0.7, 0.5), M.gold, 0, winH + winW / 2 + 0.25, 0.3);
    if (!beam) return;
    const { d, floorY, k = 1 } = beam;
    // the light's opening: a little inside the frame, from the sill up to the top of the arch
    const inset = 0.25, top = winH + winW / 2 - 0.6, hw = winW / 2 - inset;
    const P = (s, y) => new THREE.Vector3(wx, sill + y, wz).addScaledVector(side, s).addScaledVector(n, 0.1);
    const c = [P(-hw, 0.3), P(hw, 0.3), P(hw, top), P(-hw, top)];
    const reach = (c[2].y - floorY) / -d.y + 1.5;
    const sh = add(shaftGeo(c, d, reach), k === 1 ? shaftM : shaftMat('#ffd890', 0.27 * k), 0, 0, 0, { cast: false, recv: false, layer: 1 });
    sh.frustumCulled = false; tick(sh);
    // where it lands: an arched patch of light on the floor
    const hit = (p) => p.clone().addScaledVector(d, (floorY - p.y) / d.y);
    const q = [hit(c[0]), hit(c[1]), hit(c[2]), hit(c[3])];
    const pg = new THREE.BufferGeometry();
    pg.setAttribute('position', new THREE.Float32BufferAttribute(q.flatMap((v) => [v.x, floorY + 0.12, v.z]), 3));
    pg.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 1, 0, 1, 1, 0, 1], 2));
    pg.setIndex([0, 2, 1, 0, 3, 2]); pg.computeVertexNormals();
    const pm = new THREE.Mesh(pg, k === 1 ? poolM : Object.assign(poolM.clone(), { opacity: 0.85 * k })); pm.layers.set(1); pm.renderOrder = 3; scene.add(pm);
    // a few specks of dust drifting in the light
    for (let i = 0; i < 7; i++) {
      const u = 0.15 + Math.random() * 0.7, v = 0.15 + Math.random() * 0.7, t = 0.2 + Math.random() * 0.7;
      const p = c[0].clone().lerp(c[1], u).lerp(c[3].clone().lerp(c[2], u), v).addScaledVector(d, t * ((c[3].y - floorY) / -d.y));
      if (p.y > floorY + 0.6) motes.push(p.x, p.y, p.z);
    }
  };
  const E = new THREE.Vector3(-1, 0, 0), Wn = new THREE.Vector3(1, 0, 0);
  for (let i = 0; i < pilZ.length - 1; i++) {
    const z = pilZ[i] - 4.5, dais = z < DAIS_Z, sill = dais ? DAIS_H + 2.6 : 2.6;
    windowAt(x1 - 0.05, z, sill, E, { d: sunD, floorY: dais ? DAIS_H : 0 });
    windowAt(x0 + 0.05, z, sill, Wn, null);
  }
  // the back wall: two tall lancets, a great rose window, and a royal drape behind the throne
  const S = new THREE.Vector3(0, 0, 1);
  for (const sx of [-1, 1]) windowAt(CX + sx * 9, Z_BACK + 0.05, DAIS_H + 2.6, S, { d: backD, floorY: DAIS_H, k: 0.45 });
  const roseY = 16.6, roseR = 2.9;
  add(G('rose', () => new THREE.CircleGeometry(roseR, 40)), roseM, CX, roseY, Z_BACK + 0.08, { cast: false });
  add(G('roseRim', () => new THREE.TorusGeometry(roseR + 0.25, 0.32, 8, 40)), M.gold, CX, roseY, Z_BACK + 0.2);
  {
    const top = new THREE.Vector3(CX, roseY, Z_BACK + 0.3), bot = new THREE.Vector3(CX, DAIS_H, TZ_C + 1.4);
    const h = top.distanceTo(bot), cone = new THREE.CylinderGeometry(roseR * 0.8, 3.0, h, 28, 1, true);
    const m = add(cone, shaftMat('#ffe2a8', 0.26, true), (top.x + bot.x) / 2, (top.y + bot.y) / 2, (top.z + bot.z) / 2, { cast: false, recv: false, layer: 1 });
    m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), top.clone().sub(bot).normalize()); tick(m);
    const spot = add(G('spot', () => new THREE.CircleGeometry(3.4, 32)), new THREE.MeshBasicMaterial({ map: paintTex(128, 128, (g) => { const r = g.createRadialGradient(64, 64, 4, 64, 64, 64); r.addColorStop(0, 'rgba(255,255,255,0.9)'); r.addColorStop(0.6, 'rgba(255,255,255,0.45)'); r.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = r; g.fillRect(0, 0, 128, 128); }, false), color: '#ffdca0', transparent: true, opacity: 0.38, blending: THREE.AdditiveBlending, depthWrite: false, fog: false }), CX, DAIS_H + 0.12, TZ_C + 1.6, { rx: -Math.PI / 2, cast: false, recv: false, layer: 1 });
    spot.scale.set(1, 1.25, 1); spot.renderOrder = 3;
  }
  // dust specks in the sunbeams
  if (motes.length) {
    const seed = new Float32Array(motes.length / 3).map(() => Math.random());
    const pg = new THREE.BufferGeometry(); pg.setAttribute('position', new THREE.Float32BufferAttribute(motes, 3)); pg.setAttribute('seed', new THREE.BufferAttribute(seed, 1));
    const pts = new THREE.Points(pg, new THREE.ShaderMaterial({
      uniforms: { time: castleTime, col: { value: new THREE.Color('#fff0c4') } },
      vertexShader: `attribute float seed; uniform float time; varying float vA;
        void main(){ vec3 p = position; p.y += sin(time * .3 + seed * 6.3) * .45; p.x += sin(time * .21 + seed * 11.) * .35; p.z += cos(time * .25 + seed * 7.) * .35;
          vec4 mv = modelViewMatrix * vec4(p, 1.); gl_Position = projectionMatrix * mv;
          gl_PointSize = (2.0 + seed * 2.0) * 90. / -mv.z; vA = .45 + .55 * sin(time * .7 + seed * 20.); }`,
      fragmentShader: `uniform vec3 col; varying float vA; void main(){ float a = smoothstep(.5, 0., length(gl_PointCoord - .5)); gl_FragColor = vec4(col * a * max(vA, 0.) * .55, 1.); }`,
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false,
    }));
    pts.layers.set(1); pts.frustumCulled = false; tick(pts); scene.add(pts);
  }

  // ---- the nave: two rows of tall columns joined by arches, each with a banner facing the carpet
  const colZ = [9, 0, -9, -18];
  const shaftG = G('colShaft', () => new THREE.CylinderGeometry(0.78, 0.86, 15.2, 16)), ringG = G('colRing', () => new THREE.TorusGeometry(0.9, 0.16, 6, 16));
  const capG = G('colCap', () => new THREE.CylinderGeometry(1.2, 0.82, 0.8, 16)), bnr = [bannerTex('#5a2a8c', 'crown'), bannerTex('#2a4aa0', 'star'), bannerTex('#a42234', 'crown')];
  const bannerM = bnr.map((t) => toon('#ffffff', { map: t, alphaTest: 0.5, side: THREE.DoubleSide }));
  const bannerG = G('banner', () => new THREE.PlaneGeometry(1.9, 5.7));
  for (const sx of [-1, 1]) {
    const x = CX + sx * 11;
    colZ.forEach((z, i) => {
      box(2.3, 0.6, 2.3, M.stoneDk, x, 0.3, z); box(1.9, 0.4, 1.9, M.stone, x, 0.8, z);
      add(shaftG, M.trim, x, 1.0 + 7.6, z);
      add(ringG, M.gold, x, 1.25, z, { rx: Math.PI / 2 }); add(ringG, M.gold, x, 15.4, z, { rx: Math.PI / 2 });
      add(capG, M.gold, x, 16.4, z); box(2.6, 0.5, 2.6, M.trim, x, 17.05, z);
      colliders.push({ x, z, r: 1.3 });
      // banner on a little gold rod, facing the carpet
      const bz = z + 0.95;
      box(2.6, 0.14, 0.14, M.gold, x, 12.6, bz);
      add(bannerG, bannerM[i % 3], x, 12.6 - 2.85, bz + 0.02, { cast: false });
    });
    // the entablature along the top and arches between the columns
    box(1.5, 1.0, colZ[0] - colZ[colZ.length - 1] + 2.6, M.trim, x, 17.8, (colZ[0] + colZ[colZ.length - 1]) / 2);
    box(1.6, 0.2, colZ[0] - colZ[colZ.length - 1] + 2.6, M.gold, x, 17.25, (colZ[0] + colZ[colZ.length - 1]) / 2);
    for (let i = 0; i < colZ.length - 1; i++) add(G('nave', () => new THREE.TorusGeometry(4.5, 0.42, 6, 20, Math.PI)), M.trim, x, 12.9, (colZ[i] + colZ[i + 1]) / 2, { ry: Math.PI / 2 });
  }

  // ---- the royal carpet from the door to the stairs
  const runW = 4.6, hallRun = Z_APRON - STAIR_Z0 - 0.4;
  add(G('run', () => { const g = new THREE.PlaneGeometry(runW, hallRun); g.rotateX(-Math.PI / 2); return g; }), carpetM(hallRun), CX, 0.07, (Z_APRON - 0.4 + STAIR_Z0) / 2, { cast: false });

  // ---- the grand staircase: two flights and a landing, carpeted, with balustrades and burning braziers
  const stairOuter = STAIR_W + 0.4;
  const flight = (z0, base) => {
    for (let i = 0; i < STEPS; i++) {
      const top = base + RISE * (i + 1), zc = z0 - TREAD * (i + 0.5);
      box(STAIR_W * 2, top, TREAD, M.step, CX, top / 2, zc);
      box(runW - 0.6, top + 0.04, TREAD + 0.04, M.red, CX, top / 2 + 0.01, zc + 0.01, { cast: false });
      for (const sx of [-1, 1]) box(0.3, top + 0.05, TREAD + 0.06, M.gold, CX + sx * (runW / 2 - 0.15), top / 2 + 0.015, zc + 0.015, { cast: false });
    }
  };
  flight(STAIR_Z0, 0);
  box(STAIR_W * 2, LAND_H, LAND_Z0 - LAND_Z1, M.step, CX, LAND_H / 2, (LAND_Z0 + LAND_Z1) / 2);
  add(G('landRun', () => { const g = new THREE.PlaneGeometry(runW, LAND_Z0 - LAND_Z1 + 0.02); g.rotateX(-Math.PI / 2); return g; }), carpetM(4), CX, LAND_H + 0.03, (LAND_Z0 + LAND_Z1) / 2, { cast: false });
  flight(LAND_Z1, LAND_H);
  // balustrade: a sloped stone rail on short gold-capped balusters, along both sides of both flights and the landing
  const balG = G('bal', () => new THREE.CylinderGeometry(0.13, 0.19, 0.95, 8));
  const rail = (za, ya, zb, yb, x) => {
    const L = Math.hypot(za - zb, ya - yb), m = box(0.55, 0.28, 1, M.trim, x, (ya + yb) / 2 + 1.12, (za + zb) / 2);
    m.scale.z = L; m.rotation.x = Math.atan2(yb - ya, za - zb);
    const n = Math.max(2, Math.round(L / 0.75));
    for (let i = 0; i <= n; i++) { const k = i / n, z = za + (zb - za) * k, y = ya + (yb - ya) * k; add(balG, M.stone, x, y + 0.5, z); }
    const base = box(0.75, 0.3, 1, M.stoneDk, x, (ya + yb) / 2 + 0.06, (za + zb) / 2); base.scale.z = L; base.rotation.x = m.rotation.x;
  };
  const newel = (x, z, y, fire) => {
    box(1.05, 1.9, 1.05, M.trim, x, y + 0.95, z); box(1.3, 0.24, 1.3, M.gold, x, y + 1.95, z);
    if (fire) { add(G('bowl', () => new THREE.CylinderGeometry(0.75, 0.35, 0.5, 12)), M.goldDk, x, y + 2.3, z); glowFlame(x, y + 2.45, z, 1.1); addLight(x, y + 3.4, z, '#ffb460', 26, 13); }
    else add(G('ball', () => new THREE.SphereGeometry(0.32, 12, 8)), M.gold, x, y + 2.35, z);
  };
  for (const sx of [-1, 1]) {
    const x = CX + sx * stairOuter;
    // the solid side of the stairs (a stone stringer) under the rail
    const side = (za, ya, zb, yb) => { const sh = new THREE.Shape([new THREE.Vector2(-za, 0), new THREE.Vector2(-zb, 0), new THREE.Vector2(-zb, yb + 0.2), new THREE.Vector2(-za, ya + 0.2)]); const g = new THREE.ExtrudeGeometry(sh, { depth: 0.8, bevelEnabled: false }); g.rotateY(Math.PI / 2); return g; };
    add(side(STAIR_Z0 + 0.2, 0.15, LAND_Z0, LAND_H), M.wall, x - 0.4, 0, 0);
    add(side(LAND_Z0, LAND_H, LAND_Z1, LAND_H), M.wall, x - 0.4, 0, 0);
    add(side(LAND_Z1, LAND_H, DAIS_Z, DAIS_H), M.wall, x - 0.4, 0, 0);
    rail(STAIR_Z0 - 0.4, 0.25, LAND_Z0 + 0.5, LAND_H, x);
    rail(LAND_Z0 - 0.5, LAND_H + 0.1, LAND_Z1 + 0.5, LAND_H + 0.1, x);
    rail(LAND_Z1 - 0.5, LAND_H + 0.2, DAIS_Z + 0.4, DAIS_H, x);
    newel(x, STAIR_Z0 + 0.2, 0, true);
    newel(x, LAND_Z0, LAND_H, false); newel(x, LAND_Z1, LAND_H, false);
    wallCollider(CX + sx * (STAIR_W + 0.6), STAIR_Z0 + 0.3, CX + sx * (STAIR_W + 0.6), DAIS_Z);
  }

  // ---- the dais: a raised stone terrace across the back of the hall
  const daisD = DAIS_Z - Z_BACK;
  add(tboxG(HW * 2, DAIS_H, daisD), M.wall, CX, DAIS_H / 2, (DAIS_Z + Z_BACK) / 2);
  add(G('daisTop', () => { const g = new THREE.PlaneGeometry(HW * 2, daisD); g.rotateX(-Math.PI / 2); const uv = g.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setXY(i, (uv.getX(i) * HW * 2) / 4, (uv.getY(i) * daisD) / 4); return g; }), M.floor, CX, DAIS_H + 0.02, (DAIS_Z + Z_BACK) / 2, { cast: false });
  box(HW * 2, 0.35, 0.5, M.gold, CX, DAIS_H - 0.3, DAIS_Z + 0.2, { cast: false });
  box(HW * 2, 0.6, 0.6, M.stoneDk, CX, 0.3, DAIS_Z + 0.25, { cast: false });
  // its edge: a balustrade either side of the stairs, banners hanging down the front
  for (const sx of [-1, 1]) {
    const a = CX + sx * (stairOuter + 0.5), b = CX + sx * (HW - 0.6), z = DAIS_Z - 0.3;
    const L = Math.abs(b - a), mid = (a + b) / 2;
    box(L, 0.3, 0.75, M.stoneDk, mid, DAIS_H + 0.15, z);
    box(L + 0.3, 0.28, 0.6, M.trim, mid, DAIS_H + 1.25, z);
    const n = Math.round(L / 0.75);
    for (let i = 0; i <= n; i++) add(balG, M.stone, a + ((b - a) * i) / n, DAIS_H + 0.62, z);
    newel(CX + sx * (stairOuter + 0.1), DAIS_Z - 0.2, DAIS_H, true);
    newel(b, z, DAIS_H, false);
    for (const k of [0.3, 0.72]) {
      const bx = a + (b - a) * k;
      add(G('bannerS', () => new THREE.PlaneGeometry(2.0, 4.3)), bannerM[k < 0.5 ? 0 : 1], bx, DAIS_H - 2.2, DAIS_Z + 0.08, { cast: false });
    }
    wallCollider(a - sx * 0.4, DAIS_Z, b + sx * 0.6, DAIS_Z);
  }

  { const L = DAIS_Z - (TZ_C + 2.6); add(G('daisRun', () => { const g = new THREE.PlaneGeometry(runW, L); g.rotateX(-Math.PI / 2); return g; }), carpetM(L), CX, DAIS_H + 0.07, DAIS_Z - L / 2, { cast: false }); }
  // ---- the throne: on a stepped plinth, under the rose window's light, in front of a great royal drape
  const TZ = TZ_C, ty = DAIS_H;
  box(8, 0.35, 5.6, M.stoneDk, CX, ty + 0.175, TZ + 0.2); box(6.4, 0.35, 4.4, M.trim, CX, ty + 0.525, TZ);
  box(6.5, 0.12, 4.5, M.gold, CX, ty + 0.71, TZ, { cast: false });
  const ty2 = ty + 0.7;
  box(2.9, 1.0, 2.3, M.throne, CX, ty2 + 0.5, TZ);
  box(2.4, 0.35, 1.9, M.purple, CX, ty2 + 1.15, TZ + 0.1);
  box(3.1, 5.6, 0.6, M.throne, CX, ty2 + 2.8, TZ - 1.0);
  box(2.2, 4.0, 0.2, M.purple, CX, ty2 + 3.1, TZ - 0.66);
  add(G('crest', () => new THREE.CylinderGeometry(1.55, 1.55, 0.6, 24, 1, false, -Math.PI / 2, Math.PI)), M.gold, CX, ty2 + 5.6, TZ - 1.0, { rx: Math.PI / 2 });
  for (const [dx, dy, r, m] of [[0, 6.85, 0.36, gemR], [-0.9, 6.45, 0.22, gemB], [0.9, 6.45, 0.22, gemB], [0, 4.6, 0.3, gemR]]) add(G('gem' + r, () => new THREE.OctahedronGeometry(r, 0)), m, CX + dx, ty2 + dy, TZ - 0.62, { cast: false });
  for (const sx of [-1, 1]) {
    box(0.5, 1.0, 2.3, M.gold, CX + sx * 1.45, ty2 + 1.5, TZ);
    add(G('ball', () => new THREE.SphereGeometry(0.32, 12, 8)), M.gold, CX + sx * 1.45, ty2 + 2.1, TZ + 1.0);
    add(G('spike', () => new THREE.ConeGeometry(0.25, 0.8, 8)), M.gold, CX + sx * 1.35, ty2 + 5.9, TZ - 1.0);
  }
  colliders.push({ x: CX, z: TZ + 0.2, r: 3.0 }, { x: CX - 2.4, z: TZ + 0.4, r: 1.6 }, { x: CX + 2.4, z: TZ + 0.4, r: 1.6 });
  // the drape behind the throne: a tall purple and gold hanging with the royal crown
  box(6.4, 0.3, 0.3, M.gold, CX, 14.6, Z_BACK + 0.4);
  add(G('drape', () => new THREE.PlaneGeometry(5.6, 8.8)), toon('#ffffff', { map: bannerTex('#5a2a8c', 'crown'), alphaTest: 0.5, side: THREE.DoubleSide }), CX, 14.6 - 4.4, Z_BACK + 0.3, { cast: false });
  // tall candelabras and the royal treasure either side of the throne
  for (const sx of [-1, 1]) {
    const x = CX + sx * 4.8, z = TZ + 1.6;
    add(G('cdlPole', () => new THREE.CylinderGeometry(0.1, 0.16, 3.4, 8)), M.goldDk, x, ty + 1.7, z);
    add(G('cdlFoot', () => new THREE.CylinderGeometry(0.55, 0.7, 0.3, 10)), M.goldDk, x, ty + 0.15, z);
    box(1.6, 0.14, 0.14, M.gold, x, ty + 3.3, z);
    for (const dx of [-0.75, 0, 0.75]) { add(G('candle', () => new THREE.CylinderGeometry(0.12, 0.12, 0.55, 8)), M.trim, x + dx, ty + 3.65 + (dx ? 0 : 0.25), z); glowFlame(x + dx, ty + 3.9 + (dx ? 0 : 0.25), z, 0.45); }
    colliders.push({ x, z, r: 0.7 });
    put('chest_gold', CX + sx * 9.5, Z_BACK + 3.2, { ry: sx * 0.35, s: 1.25, y: ty });
    put('coin_stack_large', CX + sx * 11.3, Z_BACK + 4.6, { s: 1.3, y: ty });
    put('coin_stack_large', CX + sx * 8.0, Z_BACK + 4.9, { s: 1.0, y: ty });
    colliders.push({ x: CX + sx * 9.5, z: Z_BACK + 3.2, r: 1.4 }, { x: CX + sx * 11.3, z: Z_BACK + 4.6, r: 1 });
  }
  addLight(CX, ty + 6, TZ + 3, '#ffd59a', 46, 18);
  addLight(CX, 7, 6, '#ffcf96', 30, 22);

  // Bake: glue every still, solid piece that shares a material into one mesh (a few dozen draws for the whole hall
  // instead of hundreds). The glowing see-through light stays as it is.
  hall.updateMatrixWorld(true);
  const bins = new Map(), keep = [];
  hall.traverse((o) => {
    if (!o.isMesh) return;
    if (o.material.transparent || o.layers.mask !== 1) { keep.push(o); return; }
    const mat = o.userData.mats || o.material, key = (mat.toon || mat).uuid + o.castShadow + o.receiveShadow;
    if (!bins.has(key)) bins.set(key, { mat, cast: o.castShadow, recv: o.receiveShadow, geos: [] });
    const g = (o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone()).applyMatrix4(o.matrixWorld);
    for (const a of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(a)) g.deleteAttribute(a);
    bins.get(key).geos.push(g);
  });
  for (const o of keep) scene.attach(o);
  for (const b of bins.values()) {
    const geo = mergeGeometries(b.geos, false); b.geos.forEach((g) => g.dispose());
    const m = new THREE.Mesh(geo); m.castShadow = b.cast; m.receiveShadow = b.recv;
    if (b.mat.std) registerMesh(m, b.mat); else m.material = b.mat;
    scene.add(m);
  }

  INTERIORS.castle = {
    name: 'Castle throne room',
    room: { x0, z0: Z_BACK, x1, z1: Z_FRONT, door: { x: CX, z: Z_FRONT + 0.2 } },
    outside: { x: 4, z: -52.4, face: Math.PI }, exitTo: { x: 4, z: -48.2 },
    king: { x: CX, z: -35.4 },
    guards: [[CX - 7.6, STAIR_Z0 + 1.2], [CX + 7.6, STAIR_Z0 + 1.2]],
  };
}

function tavern() {
  const cx = 360, cz = 0;
  const r = room(cx, cz, 5, 4, 'floor_wood_large');
  // bar counter along the back
  boxMesh(12, 1.4, 1.4, '#6e4426', cx - 1, 0.7, r.z0 + 3.4);
  boxMesh(12.4, 0.2, 1.8, '#86532f', cx - 1, 1.5, r.z0 + 3.4);
  colliders.push({ x: cx - 5, z: r.z0 + 3.4, r: 1.2 }, { x: cx - 1, z: r.z0 + 3.4, r: 1.2 }, { x: cx + 3, z: r.z0 + 3.4, r: 1.2 });
  put('wall_shelves', cx - 4, r.z0 + 0.1); put('shelf_large', cx + 3, r.z0 + 0.6);
  for (const x of [r.x1 - 2, r.x1 - 3.6]) put('keg', x, r.z0 + 2);
  for (const [x, z] of [[cx - 5, r.z0 + 9], [cx + 4, r.z0 + 9], [cx - 5, r.z0 + 13.5], [cx + 4, r.z0 + 13.5]]) {
    put(rngPick(x + z) ? 'table_medium_tablecloth_decorated_B' : 'table_long_tablecloth_decorated_A', x, z);
    for (const sx of [-1.6, 1.6]) put('stool', x + sx, z + 1.6);
    colliders.push({ x, z, r: 1.6 });
  }
  put('barrel_large', r.x0 + 1.5, r.z1 - 2); put('crates_stacked', r.x1 - 1.6, r.z1 - 2.4);
  colliders.push({ x: r.x0 + 1.5, z: r.z1 - 2, r: 1 }, { x: r.x1 - 1.6, z: r.z1 - 2.4, r: 1.3 });
  put('torch_mounted', r.x0 + 0.1, r.z0 + 8, { ry: Math.PI / 2 }); put('torch_mounted', r.x1 - 0.1, r.z0 + 8, { ry: -Math.PI / 2 });
  addLight(cx, 4, r.z0 + 6, '#ffc890', 30, 20);
  INTERIORS.tavern = { name: 'The Sleepy Boar tavern', room: r, outside: null, exitTo: null, barkeep: { x: cx - 1, z: r.z0 + 1.8 } };
}
// The Ember Cave: Gagron the Hideous sleeps on a hoard at the back, between pools of lava.
function cave() {
  const cx = 420, cz = 0;
  const r = room(cx, cz, 8, 9, 'floor_tile_large', { tint: '#8a7466' });
  const rock = toon('#6e5a4c'), lava = new THREE.MeshBasicMaterial({ color: '#ff7a24', fog: false }), lavaHot = new THREE.MeshBasicMaterial({ color: '#ffd04a', fog: false });
  // stalagmites and boulders around the edges
  const spike = (x, z, h) => { const m = new THREE.Mesh(new THREE.ConeGeometry(0.6 + h * 0.18, h, 6)); m.position.set(x, h / 2, z); m.castShadow = true; registerMesh(m, rock); scene.add(m); colliders.push({ x, z, r: 0.7 + h * 0.12 }); };
  const edgeSpots = [[r.x0 + 2, r.z0 + 3, 3.4], [r.x0 + 3.5, r.z0 + 12, 2.4], [r.x0 + 2, r.z0 + 22, 3], [r.x1 - 2, r.z0 + 4, 3.6], [r.x1 - 3, r.z0 + 14, 2.2], [r.x1 - 2, r.z0 + 25, 3.2], [r.x0 + 8, r.z0 + 2, 2.6], [r.x1 - 8, r.z0 + 2, 2.8]];
  for (const [x, z, h] of edgeSpots) spike(x, z, h);
  for (const [x, z, s] of [[r.x0 + 4, r.z1 - 5, 3], [r.x1 - 4, r.z1 - 6, 3.4], [r.x0 + 6, r.z0 + 7, 2.4]]) { const o = put(['rock_single_A', 'rock_single_B', 'rock_single_C'][Math.floor(s) % 3], x, z, { s, tint: '#7a6656' }); if (o) colliders.push({ x, z, r: s * 0.45 }); }
  // lava pools (glowing; walking on them is fine, they're just very warm-looking)
  for (const [x, z, w2, d2] of [[r.x0 + 6, r.z0 + 17, 5, 3], [r.x1 - 7, r.z0 + 9, 4, 3.5], [r.x1 - 6, r.z0 + 21, 3.5, 2.5]]) {
    const m = new THREE.Mesh(new THREE.CircleGeometry(1, 24), lava); m.rotation.x = -Math.PI / 2; m.scale.set(w2, d2, 1); m.position.set(x, 0.08, z); m.layers.set(1); scene.add(m);
    const m2 = new THREE.Mesh(new THREE.CircleGeometry(1, 24), lavaHot); m2.rotation.x = -Math.PI / 2; m2.scale.set(w2 * 0.55, d2 * 0.5, 1); m2.position.set(x, 0.09, z); m2.layers.set(1); scene.add(m2);
    addLight(x, 1.5, z, '#ff7a30', 30, 12);
    lavaPools.push(m2);
  }
  // Gagron's hoard
  for (const sx of [-1, 0, 1]) put('coin_stack_large', cx + sx * 3, r.z0 + 3.5, { s: 1.6 });
  put('chest_gold', cx - 5.5, r.z0 + 3, { ry: 0.4 }); put('chest_gold', cx + 5.5, r.z0 + 3.2, { ry: -0.5 });
  colliders.push({ x: cx - 5.5, z: r.z0 + 3, r: 1.2 }, { x: cx + 5.5, z: r.z0 + 3.2, r: 1.2 });
  for (const z of [r.z0 + 8, r.z0 + 20]) { put('torch_mounted', r.x0 + 0.1, z, { ry: Math.PI / 2 }); put('torch_mounted', r.x1 - 0.1, z, { ry: -Math.PI / 2 }); }
  addLight(cx, 6, r.z0 + 8, '#ff9a50', 50, 26);
  addLight(cx, 5, r.z1 - 6, '#ffb070', 30, 18);
  INTERIORS.cave = { name: 'The Ember Cave', room: r, outside: { x: CAVE.x, z: CAVE.z + 2.6 }, exitTo: { x: CAVE.x, z: CAVE.z + 5.4 }, lair: { x: cx, z: r.z0 + 11 } };
  caveMouth();
}
export const CAVE = { x: 62, z: -60 };
export const lavaPools = [];
// The way in, out in the valley: a rocky hill with a dark, glowing archway.
function caveMouth() {
  const { x, z } = CAVE;
  const hill = put('mountain_C_grass', x, z - 12, { s: 6.5 });
  if (hill) colliders.push({ x, z: z - 12, r: 6 });
  for (const [dx, dz, s] of [[-4.6, -0.6, 3.2], [4.6, -0.4, 3.4], [-6.5, -3, 3.8], [6.8, -3.2, 3.6]]) { const o = put('rock_single_C', x + dx, z + dz, { s, ry: dx }); if (o) colliders.push({ x: x + dx, z: z + dz, r: s * 0.42 }); }
  const archMat = toon('#7a6a5c');
  const arch = new THREE.Mesh(new THREE.TorusGeometry(3.2, 0.85, 8, 20, Math.PI)); arch.position.set(x, 0, z - 0.6); arch.castShadow = true; registerMesh(arch, archMat); scene.add(arch);
  const hole = new THREE.Mesh(new THREE.CircleGeometry(2.9, 24, 0, Math.PI), new THREE.MeshBasicMaterial({ color: '#160c08', fog: false })); hole.position.set(x, 0, z - 0.7); scene.add(hole);
  const glow = new THREE.PointLight('#ff7a30', 18, 9, 1.5); glow.position.set(x, 1.4, z - 0.2); scene.add(glow);
  colliders.push({ x: x - 3.1, z: z - 0.6, r: 0.9 }, { x: x + 3.1, z: z - 0.6, r: 0.9 }, { x, z: z - 1.6, r: 1.6 });
}
const rngPick = (v) => Math.abs(Math.sin(v * 12.9898)) > 0.5;

function addLight(x, y, z, col, intensity, dist) {
  const l = new THREE.PointLight(col, intensity, dist, 1.4); l.position.set(x, y, z); scene.add(l); lights.push(l);
}

export function buildInteriors(library, doors) {
  lib = library;
  // darkness around the rooms
  const dark = new THREE.Mesh(new THREE.PlaneGeometry(320, 140), new THREE.MeshBasicMaterial({ color: '#1c120c' }));
  dark.rotation.x = -Math.PI / 2; dark.position.set(360, -0.08, 0); scene.add(dark);
  castle();
  tavern();
  cave();
  // where each building's front door is in the valley
  Object.assign(INTERIORS.tavern, doors.tavern);
}
