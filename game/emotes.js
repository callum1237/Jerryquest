// JerryQuest v91 emotes: full-body moves for the storybook body (the Mesh2Motion human rig), made in code.
// Every move is a few key poses. A pose turns bones in the character's own space (x: tip forward/back,
// y: twist, z: lean sideways, in degrees), starting from the standing idle pose, plus an optional hip offset
// (fractions of the character's height). The clips are built once at start-up and added to the human model.
// The old KayKit bodies (shown on /og) play a similar stock move instead, so nobody ever stands still.

// in character space (facing +z): +x tips a bone forward, -x back. Arms hanging down: -x swings them forward,
// +z lifts the left arm out to the side (-z the right one). Legs: -x lifts the thigh forward, +x bends the knee back.
const P = (o) => o;
const mirror = (pose) => {
  const out = {};
  for (const [k, v] of Object.entries(pose)) {
    if (k === 'hips') { out.hips = [-v[0], v[1], v[2]]; continue; }
    const m = k.endsWith('_l') ? k.slice(0, -2) + '_r' : k.endsWith('_r') ? k.slice(0, -2) + '_l' : k;
    out[m] = [v[0], -v[1], -v[2]];
  }
  return out;
};
const ARMS_DOWN = { upperarm_l: [0, 0, 8], upperarm_r: [0, 0, -8] };

// each: key (the clip name), name, icon, group, loop, dur (seconds per loop), keys: [time 0-1, pose]
export const EMOTE_MOVES = [
  // ---- hello ----
  { key: 'em-bow', name: 'Bow', icon: '🙇', group: 'Hello', dur: 1.8, keys: [
    [0, P({})],
    [0.3, P({ spine_02: [28, 0, 0], spine_03: [18, 0, 0], neck_01: [10, 0, 0], upperarm_r: [-30, 0, -10], lowerarm_r: [-70, 0, 0], upperarm_l: [10, 0, 10], hips: [0, -0.01, -0.02] })],
    [0.7, P({ spine_02: [28, 0, 0], spine_03: [18, 0, 0], neck_01: [10, 0, 0], upperarm_r: [-30, 0, -10], lowerarm_r: [-70, 0, 0], upperarm_l: [10, 0, 10], hips: [0, -0.01, -0.02] })],
    [1, P({})],
  ] },
  { key: 'em-salute', name: 'Salute', icon: '🫡', group: 'Hello', dur: 1.6, keys: [
    [0, P({})],
    [0.25, P({ spine_03: [-6, 0, 0], upperarm_r: [-20, 0, -95], lowerarm_r: [0, 0, -120], hand_r: [0, 0, 0], head: [-6, 0, 0] })],
    [0.75, P({ spine_03: [-6, 0, 0], upperarm_r: [-20, 0, -95], lowerarm_r: [0, 0, -120], head: [-6, 0, 0] })],
    [1, P({})],
  ] },
  // ---- feelings ----
  { key: 'em-laugh', name: 'Laugh', icon: '😆', group: 'Feelings', dur: 1.8, keys: [
    [0, P({})],
    [0.15, P({ spine_02: [-14, 0, 0], spine_03: [-8, 0, 0], head: [-18, 0, 0], upperarm_l: [-25, 0, 20], lowerarm_l: [-80, 0, 0], upperarm_r: [-25, 0, -20], lowerarm_r: [-80, 0, 0] })],
    [0.3, P({ spine_02: [-8, 0, 3], spine_03: [-4, 0, 0], head: [-12, 0, 4], upperarm_l: [-25, 0, 20], lowerarm_l: [-80, 0, 0], upperarm_r: [-25, 0, -20], lowerarm_r: [-80, 0, 0], hips: [0, 0.01, 0] })],
    [0.45, P({ spine_02: [-16, 0, -3], spine_03: [-8, 0, 0], head: [-20, 0, -4], upperarm_l: [-25, 0, 20], lowerarm_l: [-80, 0, 0], upperarm_r: [-25, 0, -20], lowerarm_r: [-80, 0, 0] })],
    [0.6, P({ spine_02: [24, 0, 0], spine_03: [10, 0, 0], head: [8, 0, 0], upperarm_l: [-35, 0, 15], lowerarm_l: [-90, 0, 0], upperarm_r: [-35, 0, -15], lowerarm_r: [-90, 0, 0], hips: [0, -0.01, 0] })],
    [0.78, P({ spine_02: [18, 0, 0], spine_03: [8, 0, 0], head: [4, 0, 0], upperarm_l: [-35, 0, 15], lowerarm_l: [-90, 0, 0], upperarm_r: [-35, 0, -15], lowerarm_r: [-90, 0, 0] })],
    [1, P({})],
  ] },
  { key: 'em-shrug', name: 'Shrug', icon: '🤷', group: 'Feelings', dur: 1.5, keys: [
    [0, P({})],
    [0.3, P({ clavicle_l: [0, 0, 14], clavicle_r: [0, 0, -14], upperarm_l: [-20, 0, 28], lowerarm_l: [-60, 40, 0], upperarm_r: [-20, 0, -28], lowerarm_r: [-60, -40, 0], head: [0, 0, 14], hips: [0, 0.005, 0] })],
    [0.7, P({ clavicle_l: [0, 0, 14], clavicle_r: [0, 0, -14], upperarm_l: [-20, 0, 28], lowerarm_l: [-60, 40, 0], upperarm_r: [-20, 0, -28], lowerarm_r: [-60, -40, 0], head: [0, 0, 14] })],
    [1, P({})],
  ] },
  { key: 'em-facepalm', name: 'Facepalm', icon: '🤦', group: 'Feelings', dur: 2.0, keys: [
    [0, P({})],
    [0.25, P({ spine_03: [10, 0, 0], head: [22, 0, 0], upperarm_l: [-55, 0, 18], lowerarm_l: [-125, 0, 0] })],
    [0.45, P({ spine_03: [10, 0, 0], head: [26, 10, 0], upperarm_l: [-55, 0, 18], lowerarm_l: [-125, 0, 0] })],
    [0.6, P({ spine_03: [10, 0, 0], head: [26, -10, 0], upperarm_l: [-55, 0, 18], lowerarm_l: [-125, 0, 0] })],
    [0.8, P({ spine_03: [10, 0, 0], head: [24, 0, 0], upperarm_l: [-55, 0, 18], lowerarm_l: [-125, 0, 0] })],
    [1, P({})],
  ] },
  { key: 'em-angry', name: 'Stomp', icon: '💢', group: 'Feelings', dur: 1.4, keys: [
    [0, P({})],
    [0.15, P({ spine_02: [10, 0, 0], head: [12, 0, 0], upperarm_l: [0, 0, 20], lowerarm_l: [-60, 0, 0], upperarm_r: [0, 0, -20], lowerarm_r: [-60, 0, 0], thigh_l: [-45, 0, 0], calf_l: [60, 0, 0] })],
    [0.3, P({ spine_02: [14, 0, 0], head: [14, 0, 0], upperarm_l: [10, 0, 25], lowerarm_l: [-70, 0, 0], upperarm_r: [10, 0, -25], lowerarm_r: [-70, 0, 0], hips: [0, -0.015, 0] })],
    [0.5, P({ spine_02: [10, 0, 0], head: [12, 0, 0], upperarm_l: [0, 0, 20], lowerarm_l: [-60, 0, 0], upperarm_r: [0, 0, -20], lowerarm_r: [-60, 0, 0], thigh_r: [-45, 0, 0], calf_r: [60, 0, 0] })],
    [0.65, P({ spine_02: [14, 0, 0], head: [14, 0, 0], upperarm_l: [10, 0, 25], lowerarm_l: [-70, 0, 0], upperarm_r: [10, 0, -25], lowerarm_r: [-70, 0, 0], hips: [0, -0.015, 0] })],
    [1, P({})],
  ] },
  { key: 'em-sad', name: 'Sulk', icon: '😢', group: 'Feelings', dur: 3.0, loop: true, keys: [
    [0, P({ spine_02: [16, 0, 0], spine_03: [10, 0, 0], head: [26, 0, 0], clavicle_l: [0, 0, -6], clavicle_r: [0, 0, 6], ...ARMS_DOWN })],
    [0.5, P({ spine_02: [18, 0, 0], spine_03: [12, 0, 0], head: [30, 0, 4], clavicle_l: [0, 0, -8], clavicle_r: [0, 0, 8], ...ARMS_DOWN, hips: [0, -0.005, 0] })],
    [1, P({ spine_02: [16, 0, 0], spine_03: [10, 0, 0], head: [26, 0, 0], clavicle_l: [0, 0, -6], clavicle_r: [0, 0, 6], ...ARMS_DOWN })],
  ] },
  { key: 'em-flex', name: 'Flex', icon: '💪', group: 'Feelings', dur: 1.8, keys: [
    [0, P({})],
    [0.25, P({ spine_02: [-8, 0, 0], upperarm_l: [0, 0, 90], lowerarm_l: [0, 0, 110], upperarm_r: [0, 0, -90], lowerarm_r: [0, 0, -110], head: [-8, 0, 0], thigh_l: [0, 0, 8], thigh_r: [0, 0, -8] })],
    [0.5, P({ spine_02: [-10, 20, 0], upperarm_l: [0, 0, 95], lowerarm_l: [0, 0, 120], upperarm_r: [0, 0, -95], lowerarm_r: [0, 0, -120], head: [-8, -14, 0], thigh_l: [0, 0, 8], thigh_r: [0, 0, -8] })],
    [0.75, P({ spine_02: [-10, -20, 0], upperarm_l: [0, 0, 95], lowerarm_l: [0, 0, 120], upperarm_r: [0, 0, -95], lowerarm_r: [0, 0, -120], head: [-8, 14, 0], thigh_l: [0, 0, 8], thigh_r: [0, 0, -8] })],
    [1, P({})],
  ] },
  // ---- dances (all our own moves) ----
  { key: 'em-jig', name: 'Tavern Jig', icon: '🍻', group: 'Dances', dur: 1.0, loop: true, keys: [
    [0, P({ upperarm_l: [0, 0, 30], lowerarm_l: [0, 0, 100], upperarm_r: [0, 0, -30], lowerarm_r: [0, 0, -100], thigh_l: [-50, 0, 0], calf_l: [70, 0, 0], spine_02: [0, 0, -6], hips: [0, 0.03, 0] })],
    [0.25, P({ upperarm_l: [0, 0, 30], lowerarm_l: [0, 0, 100], upperarm_r: [0, 0, -30], lowerarm_r: [0, 0, -100], hips: [0, -0.01, 0] })],
    [0.5, P({ upperarm_l: [0, 0, 30], lowerarm_l: [0, 0, 100], upperarm_r: [0, 0, -30], lowerarm_r: [0, 0, -100], thigh_r: [-50, 0, 0], calf_r: [70, 0, 0], spine_02: [0, 0, 6], hips: [0, 0.03, 0] })],
    [0.75, P({ upperarm_l: [0, 0, 30], lowerarm_l: [0, 0, 100], upperarm_r: [0, 0, -30], lowerarm_r: [0, 0, -100], hips: [0, -0.01, 0] })],
    [1, P({ upperarm_l: [0, 0, 30], lowerarm_l: [0, 0, 100], upperarm_r: [0, 0, -30], lowerarm_r: [0, 0, -100], thigh_l: [-50, 0, 0], calf_l: [70, 0, 0], spine_02: [0, 0, -6], hips: [0, 0.03, 0] })],
  ] },
  { key: 'em-noodle', name: 'Noodle', icon: '🍜', group: 'Dances', dur: 1.6, loop: true, keys: [
    [0, P({ spine_01: [0, 0, 12], spine_02: [0, 0, -14], spine_03: [0, 0, 12], head: [0, 0, -14], upperarm_l: [0, 0, 70], lowerarm_l: [0, 0, -40], upperarm_r: [0, 0, -40], lowerarm_r: [0, 0, 40], hips: [0.02, -0.01, 0] })],
    [0.5, P({ spine_01: [0, 0, -12], spine_02: [0, 0, 14], spine_03: [0, 0, -12], head: [0, 0, 14], upperarm_l: [0, 0, 40], lowerarm_l: [0, 0, -40], upperarm_r: [0, 0, -70], lowerarm_r: [0, 0, 40], hips: [-0.02, -0.01, 0] })],
    [1, P({ spine_01: [0, 0, 12], spine_02: [0, 0, -14], spine_03: [0, 0, 12], head: [0, 0, -14], upperarm_l: [0, 0, 70], lowerarm_l: [0, 0, -40], upperarm_r: [0, 0, -40], lowerarm_r: [0, 0, 40], hips: [0.02, -0.01, 0] })],
  ] },
  { key: 'em-robot', name: 'Clockwork', icon: '🤖', group: 'Dances', dur: 2.0, loop: true, keys: [
    [0, P({ upperarm_l: [0, 0, 80], lowerarm_l: [-90, 0, 0], upperarm_r: [0, 0, -10], lowerarm_r: [-90, 0, 0] })],
    [0.22, P({ upperarm_l: [0, 0, 80], lowerarm_l: [-90, 0, 0], upperarm_r: [0, 0, -10], lowerarm_r: [-90, 0, 0] })],
    [0.25, P({ upperarm_l: [0, 0, 10], lowerarm_l: [-90, 0, 0], upperarm_r: [0, 0, -80], lowerarm_r: [-90, 0, 0], head: [0, 30, 0], spine_02: [0, -15, 0] })],
    [0.47, P({ upperarm_l: [0, 0, 10], lowerarm_l: [-90, 0, 0], upperarm_r: [0, 0, -80], lowerarm_r: [-90, 0, 0], head: [0, 30, 0], spine_02: [0, -15, 0] })],
    [0.5, P({ upperarm_l: [-80, 0, 10], lowerarm_l: [0, 0, 0], upperarm_r: [-80, 0, -10], lowerarm_r: [0, 0, 0], hips: [0, -0.03, 0], thigh_l: [-20, 0, 0], thigh_r: [-20, 0, 0], calf_l: [40, 0, 0], calf_r: [40, 0, 0] })],
    [0.72, P({ upperarm_l: [-80, 0, 10], lowerarm_l: [0, 0, 0], upperarm_r: [-80, 0, -10], lowerarm_r: [0, 0, 0], hips: [0, -0.03, 0], thigh_l: [-20, 0, 0], thigh_r: [-20, 0, 0], calf_l: [40, 0, 0], calf_r: [40, 0, 0] })],
    [0.75, P({ upperarm_l: [0, 0, 80], lowerarm_l: [0, 0, 90], upperarm_r: [0, 0, -80], lowerarm_r: [0, 0, -90], head: [0, -30, 0], spine_02: [0, 15, 0] })],
    [0.97, P({ upperarm_l: [0, 0, 80], lowerarm_l: [0, 0, 90], upperarm_r: [0, 0, -80], lowerarm_r: [0, 0, -90], head: [0, -30, 0], spine_02: [0, 15, 0] })],
    [1, P({ upperarm_l: [0, 0, 80], lowerarm_l: [-90, 0, 0], upperarm_r: [0, 0, -10], lowerarm_r: [-90, 0, 0] })],
  ] },
  { key: 'em-chicken', name: 'Chicken Strut', icon: '🐔', group: 'Dances', dur: 1.0, loop: true, keys: [
    [0, P({ upperarm_l: [10, 0, 40], lowerarm_l: [-120, 0, 0], upperarm_r: [10, 0, -40], lowerarm_r: [-120, 0, 0], head: [-10, 0, 0], neck_01: [0, 0, 0], spine_02: [12, 0, 0], thigh_l: [-30, 0, 0], calf_l: [40, 0, 0], hips: [0, -0.01, 0] })],
    [0.25, P({ upperarm_l: [10, 0, 15], lowerarm_l: [-120, 0, 0], upperarm_r: [10, 0, -15], lowerarm_r: [-120, 0, 0], head: [6, 0, 0], neck_01: [6, 0, 0], spine_02: [12, 0, 0], hips: [0, -0.02, 0] })],
    [0.5, P({ upperarm_l: [10, 0, 40], lowerarm_l: [-120, 0, 0], upperarm_r: [10, 0, -40], lowerarm_r: [-120, 0, 0], head: [-10, 0, 0], neck_01: [0, 0, 0], spine_02: [12, 0, 0], thigh_r: [-30, 0, 0], calf_r: [40, 0, 0], hips: [0, -0.01, 0] })],
    [0.75, P({ upperarm_l: [10, 0, 15], lowerarm_l: [-120, 0, 0], upperarm_r: [10, 0, -15], lowerarm_r: [-120, 0, 0], head: [6, 0, 0], neck_01: [6, 0, 0], spine_02: [12, 0, 0], hips: [0, -0.02, 0] })],
    [1, P({ upperarm_l: [10, 0, 40], lowerarm_l: [-120, 0, 0], upperarm_r: [10, 0, -40], lowerarm_r: [-120, 0, 0], head: [-10, 0, 0], neck_01: [0, 0, 0], spine_02: [12, 0, 0], thigh_l: [-30, 0, 0], calf_l: [40, 0, 0], hips: [0, -0.01, 0] })],
  ] },
  { key: 'em-disco', name: 'Starlight Point', icon: '🕺', group: 'Dances', dur: 1.2, loop: true, keys: [
    [0, P({ upperarm_r: [-20, 0, -150], lowerarm_r: [0, 0, -10], upperarm_l: [0, 0, 20], lowerarm_l: [-80, 0, 0], spine_02: [0, 0, 10], hips: [-0.02, 0, 0], thigh_l: [0, 0, 6], head: [-10, 0, -8] })],
    [0.5, P({ upperarm_r: [20, 0, -30], lowerarm_r: [0, 0, 0], upperarm_l: [0, 0, 20], lowerarm_l: [-80, 0, 0], spine_02: [0, 0, -8], hips: [0.02, -0.02, 0], thigh_r: [-10, 0, -8], calf_r: [20, 0, 0], head: [10, 0, 6] })],
    [1, P({ upperarm_r: [-20, 0, -150], lowerarm_r: [0, 0, -10], upperarm_l: [0, 0, 20], lowerarm_l: [-80, 0, 0], spine_02: [0, 0, 10], hips: [-0.02, 0, 0], thigh_l: [0, 0, 6], head: [-10, 0, -8] })],
  ] },
  { key: 'em-wave-dance', name: 'Arm Wave', icon: '🌊', group: 'Dances', dur: 1.4, loop: true, keys: [
    [0, P({ upperarm_l: [0, 0, 85], lowerarm_l: [0, 0, 30], hand_l: [0, 0, 30], upperarm_r: [0, 0, -85], lowerarm_r: [0, 0, 30], hand_r: [0, 0, 30], spine_03: [0, 0, 6] })],
    [0.25, P({ upperarm_l: [0, 0, 95], lowerarm_l: [0, 0, -20], hand_l: [0, 0, -30], upperarm_r: [0, 0, -75], lowerarm_r: [0, 0, 40], hand_r: [0, 0, 30], spine_03: [0, 0, 0], hips: [0, -0.01, 0] })],
    [0.5, P({ upperarm_l: [0, 0, 85], lowerarm_l: [0, 0, -30], hand_l: [0, 0, -30], upperarm_r: [0, 0, -85], lowerarm_r: [0, 0, -30], hand_r: [0, 0, -30], spine_03: [0, 0, -6] })],
    [0.75, P({ upperarm_l: [0, 0, 75], lowerarm_l: [0, 0, -40], hand_l: [0, 0, -30], upperarm_r: [0, 0, -95], lowerarm_r: [0, 0, 20], hand_r: [0, 0, 30], spine_03: [0, 0, 0], hips: [0, -0.01, 0] })],
    [1, P({ upperarm_l: [0, 0, 85], lowerarm_l: [0, 0, 30], hand_l: [0, 0, 30], upperarm_r: [0, 0, -85], lowerarm_r: [0, 0, 30], hand_r: [0, 0, 30], spine_03: [0, 0, 6] })],
  ] },
];
// moves that reuse a clip the human model already has
export const EMOTE_STOCK = [
  { key: 'greeting', name: 'Wave', icon: '👋', group: 'Hello', kk: 'Interact' },
  { key: 'victory', name: 'Cheer', icon: '🎉', group: 'Hello', kk: 'Cheer' },
  { key: 'sit-ground-idle', name: 'Sit', icon: '🪑', group: 'Chill', kk: 'Sit_Floor_Idle', loop: true },
  { key: 'sleeping', name: 'Nap', icon: '💤', group: 'Chill', kk: 'Lie_Idle', loop: true },
  { key: 'power-up', name: 'Power Up', icon: '✨', group: 'Chill', kk: 'Spellcasting' },
];

// Build the clips against the human model's idle pose. THREE and SkeletonUtils come from the caller.
export function buildEmoteClips(THREE, SkeletonUtils, gltf) {
  const root = SkeletonUtils.clone(gltf.scene);
  const idle = gltf.animations.find((c) => c.name === 'idle-a');
  const mixer = new THREE.AnimationMixer(root);
  if (idle) { mixer.clipAction(idle).play(); mixer.update(0); }
  root.updateMatrixWorld(true);
  const bones = {}; root.traverse((o) => { if (o.isBone) bones[o.name] = o; });
  const rootQ = root.getWorldQuaternion(new THREE.Quaternion()).invert();
  const rest = {};
  for (const [n, b] of Object.entries(bones)) {
    const pw = b.parent ? b.parent.getWorldQuaternion(new THREE.Quaternion()).premultiply(rootQ) : new THREE.Quaternion();
    rest[n] = { L: b.quaternion.clone(), Pw: pw, PwInv: pw.clone().invert(), pos: b.position.clone() };
  }
  // the character's height in model units, so hip offsets are in proportion
  const head = bones.head, pelvis = bones.pelvis;
  const hW = head ? head.getWorldPosition(new THREE.Vector3()) : new THREE.Vector3(0, 1.7, 0);
  const H = Math.max(0.1, hW.y - root.getWorldPosition(new THREE.Vector3()).y);
  const pelW = pelvis.getWorldPosition(new THREE.Vector3());
  const e = new THREE.Euler(), R = new THREE.Quaternion(), D = Math.PI / 180;
  const boneQ = (n, rot) => {
    const r = rest[n]; if (!rot) return r.L.clone();
    e.set(rot[0] * D, rot[1] * D, rot[2] * D, 'YXZ'); R.setFromEuler(e);
    return r.PwInv.clone().multiply(R).multiply(r.Pw).multiply(r.L);
  };
  const hipPos = (off) => {
    if (!off) return rest.pelvis.pos.clone();
    const w = pelW.clone().add(new THREE.Vector3(off[0] * H, off[1] * H, off[2] * H));
    return pelvis.parent.worldToLocal(w);
  };
  const clips = [];
  for (const m of EMOTE_MOVES) {
    const used = new Set(); for (const [, p] of m.keys) for (const k of Object.keys(p)) if (k !== 'hips' && rest[k]) used.add(k);
    const times = m.keys.map(([t]) => t * m.dur), tracks = [];
    for (const n of used) {
      const vals = []; for (const [, p] of m.keys) vals.push(...boneQ(n, p[n]).toArray());
      tracks.push(new THREE.QuaternionKeyframeTrack(`${n}.quaternion`, times, vals));
    }
    // bones the move doesn't use hold the idle pose
    for (const n of Object.keys(bones)) if (!used.has(n) && n !== 'root' && !/leaf|index|middle|pinky|ring|thumb/.test(n)) tracks.push(new THREE.QuaternionKeyframeTrack(`${n}.quaternion`, [0, m.dur], [...rest[n].L.toArray(), ...rest[n].L.toArray()]));
    const hv = []; for (const [, p] of m.keys) hv.push(...hipPos(p.hips).toArray());
    tracks.push(new THREE.VectorKeyframeTrack('pelvis.position', times, hv));
    clips.push(new THREE.AnimationClip(m.key, m.dur, tracks));
  }
  mixer.stopAllAction();
  return clips;
}
export { mirror };
