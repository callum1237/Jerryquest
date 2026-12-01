// JerryQuest: playable single-player slice. One hero shaped by gear and stat points, skills that level by use, gathering, combat and quests.
import { THREE, scene, camera, renderer, sun, sky, PRESETS, env, applyPreset, blendPresets, styled, setStyled, stylize, toon, registerMesh,
  loadModel, burst, updateParticles, render, rng, setQuality } from './engine.js';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';
import * as ENG from './engine.js';
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { terrainH, buildWorld, buildFlowers, buildMeadow, place, tentAt, S_PROP, S_BUILD, colliders, clouds, dynamic, LAKE, CAMP, MINE, S_NATURE, blocked, isFree, ZONES, WORLD_R, VS, TOWNS, ROADS, townFacing, VALLEY_ARENAS } from './world.js';
import { LANDS, landPt, VALLEY_DOCK, buildLands, makeSnow, makeEmbers, MAGMA_FX, landRoads, coastOf, SANDS_FX, palmNode, roundNode } from './lands.js';
import { ICONS } from './icons.js';
import { HUMAN_ALIAS, HUMAN_LOOPS, makeHumanHair } from './human.js';
import { EMOTE_MOVES, EMOTE_STOCK, buildEmoteClips } from './emotes.js';
import { buildInteriors, INTERIORS, lavaPools, CAVE } from './interiors.js';
import { unlockAudio, playMusic, sfx, setVolumes, fxMute } from './audio.js';
import { net, resume, signIn, signOut, loadCloud, cloudSave, flushSave, refreshBoard, setTown, connect, updateProfile, sendPos, sendChat, cleanChat, sendNet, isAdmin, adminSend, adminInbox, adminFindPlayer } from './online.js';

const $ = (id) => document.getElementById(id);
let resizeCount = 0; addEventListener('resize', () => { resizeCount++; });
// Labels and bars that follow things on screen: only touch the page when something actually
// changed, and slide them with `translate` (no page re-layout) where the browser supports it.
const CAN_TRANSLATE = typeof CSS !== 'undefined' && !!CSS.supports && CSS.supports('translate', '1px 1px');
function pin(el, v) { // v is a camera-projected point (-1..1)
  const x = Math.round((v.x * 0.5 + 0.5) * innerWidth * 2) / 2, y = Math.round((-v.y * 0.5 + 0.5) * innerHeight * 2) / 2;
  if (el._px === x && el._py === y) return;
  el._px = x; el._py = y;
  if (CAN_TRANSLATE) { if (!el._pinned) { el._pinned = 1; el.style.left = '0px'; el.style.top = '0px'; } el.style.translate = `${x}px ${y}px`; }
  else { el.style.left = `${x}px`; el.style.top = `${y}px`; }
}
const setShown = (el, on) => { if (el.hidden === on) el.hidden = !on; };
const setW = (el, pct) => { const w = `${Math.max(0, Math.min(100, pct)).toFixed(1)}%`; if (el._w !== w) { el._w = w; el.style.width = w; } };
const setText = (el, t) => { if (el.textContent !== t) el.textContent = t; };
const clock = new THREE.Clock();
let now = 0;

// ---------- rules ----------
const SKILLS = [
  ['woodcutting', 'Woodcutting'], ['mining', 'Mining'], ['fishing', 'Fishing'], ['crafting', 'Crafting'], ['speed', 'Speed'],
];
const SKILL_NAME = Object.fromEntries(SKILLS);
const XPT = [0, 0];
{ let pts = 0; for (let l = 1; l < 99; l++) { pts += Math.floor(l + 300 * Math.pow(2, l / 7)); XPT[l + 1] = Math.floor(pts / 4); } }
const levelOf = (xp) => { let l = 1; while (l < 99 && xp >= XPT[l + 1]) l++; return l; };
// Hero levels (v80 rework): levelling is slower and goes much higher. Reaching Brassbolt Sands (the 4th land)
// puts you around level 80-100, and the cap is 200. Each new level maps onto the old curve (LV_ANCHORS: new level ->
// old level), so the whole world rescales with it: monsters keep their old feel at the matching point in the story.
const LV_ANCHORS = [[1, 1], [8, 5], [12, 8], [20, 14], [26, 18], [50, 30], [76, 44], [108, 60], [140, 92]];
const invMap = (N) => {
  if (N <= 1) return N;
  for (let i = 1; i < LV_ANCHORS.length; i++) if (N <= LV_ANCHORS[i][0]) { const [a, b] = LV_ANCHORS[i - 1], [c, d] = LV_ANCHORS[i]; return b + ((d - b) * (N - a)) / (c - a); }
  return 92 + (N - 140);
};
const fwdMap = (o) => { // old level -> new level (for unlocks that used to sit at an old level)
  if (o <= 1) return o;
  for (let i = 1; i < LV_ANCHORS.length; i++) if (o <= LV_ANCHORS[i][1]) { const [a, b] = LV_ANCHORS[i - 1], [c, d] = LV_ANCHORS[i]; return a + ((c - a) * (o - b)) / (d - b); }
  return 140 + (o - 92);
};
const HERO_MAX = 200, HXT = [0, 0];
{
  const OLD = [0, 0]; for (let l = 1; l < 260; l++) OLD[l + 1] = OLD[l] + Math.round(60 + 40 * Math.pow(l, 1.6));
  const at = (o) => { const f = Math.floor(o), t = o - f; return OLD[f] + (OLD[f + 1] - OLD[f]) * t; };
  for (let l = 2; l <= HERO_MAX; l++) HXT[l] = Math.round(1.25 * at(invMap(l)));
}
// v93: remembers the last answer (this is asked dozens of times a frame, and walked up to 200 rungs each time)
let hloXp = -1, hloL = 1;
const heroLevelOf = (xp) => { if (xp === hloXp) return hloL; let l = 1; while (l < HERO_MAX && xp >= HXT[l + 1]) l++; hloXp = xp; hloL = l; return l; };

// ---------- the hero: one level, four stats ----------
// Every inside level gives +1 Attack, Defense, Health and Magic for free, plus 3 points (so +2 and 6 per shown level, see v87).
const STATS = { atk: ['Attack', 'melee'], def: ['Defense', 'shield'], hp: ['Health', 'heart'], mag: ['Magic', 'magic'] };
const AUTO_PER_LEVEL = 1, FREE_PER_LEVEL = 3;
// Attack multiplies sword, axe and bow damage. Magic multiplies staff and spell damage and is your magic defense.
// Defense blocks a share of every hit, with diminishing returns, and never more than DEF_CAP (75%).
// Health adds max health.
// Hero XP: bosses and quests give the most; hitting and beating monsters gives some;
// chopping, mining and fishing give a little (this share of the skill XP).
const GATHER_HERO_XP = 0.25, HIT_HERO_XP = 3;
const DEF_CAP = 0.75;
// defense needed to block the full 75% at your level: about 4 per level (420 at level 100)
const defFull = (L) => 4 * L + 20;
const blockPct = (D, L) => Math.min(DEF_CAP, DEF_CAP * Math.pow(Math.max(0, D) / defFull(L), 0.7));
const ATK_MULT = 0.1, HP_BASE = 50, HP_PER = 6, CRIT_CHANCE = 0.1;
// How each kind of weapon attacks. The weapon itself sets damage, reach (or range) and swing time.
const STYLES = {
  melee: { anim: '1H_Melee_Attack_Slice_Diagonal', heavy: '2H_Melee_Attack_Chop', hitAt: 0.32 },
  magic: { anim: 'Spellcast_Shoot', hitAt: 0.35, proj: 'orb' },
  ranged: { anim: '1H_Ranged_Shoot', hitAt: 0.22, proj: 'bolt' },
};
const STYLE_NAME = { melee: 'Melee', magic: 'Magic', ranged: 'Ranged' };
// v77 (Callum): four weapon kinds, each with its own combo and charged attack. The old R specials are gone.
// Axes are anything built on an axe model (great axes, cleavers, greataxes); daggers and swords are swords.
const wKind = (w) => (w.fist ? 'fist' : w.type === 'magic' ? 'staff' : w.type === 'ranged' ? 'bow' : /^axe/.test(w.model || '') ? 'axe' : 'sword');
const KIND_NAME = { sword: 'Sword', axe: 'Axe', bow: 'Bow', staff: 'Staff', fist: 'Fists' };
// the charged attack (hold K, or hold the star button) for each kind
const CHARGED = {
  sword: { name: 'Sword Wave', desc: 'a slash that flies through every monster in a line' },
  axe: { name: 'Whirling Cleave', desc: 'a full circle slash that hits everything around you' },
  bow: { name: 'Piercing Shot', desc: 'a heavy arrow that goes through every monster in a long line' },
  staff: { name: 'Arcane Burst', desc: 'a big slow orb that explodes where it lands' },
  fist: { name: 'Haymaker', desc: 'a big punch' },
};
const wIcon = (w) => (wKind(w) === 'axe' ? ICONS.woodcutting : ICONS[w.type]);
const ITEMS = {
  logs: 'Logs', oak_logs: 'Oak logs', copper_ore: 'Copper ore', iron_ore: 'Iron ore', frostsilver_ore: 'Frostsilver ore', silver_ore: 'Silver ore', gold_ore: 'Gold ore', shrimp: 'Raw shrimp', trout: 'Raw trout', bones: 'Bones',
  bread: 'Bread', pie: 'Apple pie', stew: 'Hearty stew', grilled_shrimp: 'Grilled shrimp', grilled_trout: 'Grilled trout', fish_pie: 'Fish pie',
  bone_dust: 'Bone dust', dark_essence: 'Dark essence',
  dragon_scale: "Gagron's fire scale", silver_ring: 'Silver ring', treasure_map: 'Treasure map', ruby: 'Ruby', golden_crown: 'Tiny golden crown', frost_gem: 'Frost gem',
  lucky_sock: "Bonecrusher's lucky sock", frost_crown: "Queen Frostwhisker's ice crown", gloom_hat: "Harold's droopy grey hat", rattle_tooth: "Rattlebones' gold tooth",
  dark_omen: 'Dark Omen',
  bogwood_logs: 'Bogwood logs', mireiron_ore: 'Mireiron ore', mire_charm: "Mother Mire's charm", rusty_helm: "Sir Soggington's rusty helm", gobbler_tooth: "The Gobbler's tooth", goon_hanky: "Goonshoe's giant hanky",
  palm_logs: 'Palm logs', sunstone_ore: 'Sunstone', sphinx_coin: 'Sphinx coin', pomp_monocle: "Pompington's golden monocle", colossus_core: 'Colossus core',
  magma_shard: 'Magma shard', obsidian_skull: 'Obsidian skull', dragon_heart: 'Dragon heart',
};
// Food heals; bought from Marta's stall in the market.
const FOOD = { bread: { heal: 8, price: 8 }, pie: { heal: 20, price: 20 }, stew: { heal: 40, price: 40 }, grilled_shrimp: { heal: 6 }, grilled_trout: { heal: 14 }, fish_pie: { heal: 32 } };
// Weapons. dmg = base damage (your Attack multiplies it), reach = swing radius for melee or range for
// magic and crossbows, cd = seconds between attacks (lower is faster). Your weapon decides how you fight.
const WEAPONS = {
  k_sword: { type: 'melee', name: 'Knight sword', dmg: 4, reach: 2.6, cd: 0.9, price: 0 },
  k_dagger: { type: 'melee', name: 'Quick dagger', dmg: 4, reach: 2.0, cd: 0.5, price: 40, model: 'dagger' },
  k_steel: { type: 'melee', name: 'Steel sword', dmg: 6, reach: 2.7, cd: 0.85, price: 45, model: 'sword_1handed' },
  k_axe: { type: 'melee', name: 'Great axe', dmg: 9, reach: 3.2, cd: 1.35, price: 140, model: 'axe_2handed', heavy: true },
  k_gold: { type: 'melee', name: 'Golden sword', dmg: 10, reach: 2.8, cd: 0.8, price: 320, model: 'sword_1handed', tint: '#ffd84a' },
  k_royal: { type: 'melee', name: 'Royal blade', dmg: 13, reach: 3.4, cd: 1.1, price: 600, model: 'sword_2handed_color', heavy: true },
  m_wand: { type: 'magic', name: 'Apprentice wand', dmg: 4, reach: 11, cd: 0.8, price: 45, model: 'wand' },
  m_staff: { type: 'magic', name: 'Oak staff', dmg: 6, reach: 12, cd: 1.2, price: 60, model: 'staff' },
  m_crystal: { type: 'magic', name: 'Crystal staff', dmg: 9, reach: 13, cd: 1.1, price: 160, model: 'staff', tint: '#8ff0ff' },
  m_star: { type: 'magic', name: 'Starlight wand', dmg: 9, reach: 12, cd: 0.7, price: 320, model: 'wand', tint: '#ffe27a' },
  m_ember: { type: 'magic', name: 'Ember staff', dmg: 14, reach: 14, cd: 1.2, price: 600, model: 'staff', tint: '#ff8a5a' },
  a_xbow: { type: 'ranged', name: 'Hunter crossbow', dmg: 4, reach: 13, cd: 0.75, price: 45, model: 'crossbow_1handed' },
  a_heavy: { type: 'ranged', name: 'Heavy crossbow', dmg: 8, reach: 15, cd: 1.2, price: 150, model: 'crossbow_2handed' },
  a_gold: { type: 'ranged', name: 'Golden crossbow', dmg: 10, reach: 14, cd: 0.8, price: 320, model: 'crossbow_1handed', tint: '#ffd84a' },
  a_shadow: { type: 'ranged', name: 'Shadow repeater', dmg: 9, reach: 13, cd: 0.5, price: 600, model: 'crossbow_2handed', tint: '#b896ff' },
  // unique boss weapons: only from boss drops, never sold
  k_cleaver: { type: 'melee', name: "Bonecrusher's Cleaver", dmg: 15, reach: 3.4, cd: 1.2, price: 0, unique: true, model: 'axe_2handed', tint: '#ff9a7a', heavy: true },
  m_gloom: { type: 'magic', name: 'Gloomstaff', dmg: 15, reach: 14, cd: 1.0, price: 0, unique: true, model: 'staff', tint: '#b07aff' },
  k_flame: { type: 'melee', name: "Gagron's Flamebrand", dmg: 14, reach: 3.0, cd: 0.9, price: 0, unique: true, model: 'sword_2handed_color', tint: '#ff8a3a', heavy: true },
  // Chapter 2: Frostsilver, sold by Frida in Snowdrop
  f_blade: { type: 'melee', tier: 2, name: 'Frostsilver blade', dmg: 17, reach: 2.9, cd: 0.85, price: 1400, model: 'sword_1handed', tint: '#9fe6ff' },
  f_maul: { type: 'melee', tier: 2, name: 'Glacier greataxe', dmg: 24, reach: 3.3, cd: 1.3, price: 2200, model: 'axe_2handed', tint: '#bfefff', heavy: true },
  f_rime: { type: 'magic', tier: 2, name: 'Rime staff', dmg: 17, reach: 14, cd: 1.1, price: 1500, model: 'staff', tint: '#9fe6ff' },
  f_bow: { type: 'ranged', tier: 2, name: 'Icicle crossbow', dmg: 16, reach: 15, cd: 0.75, price: 1500, model: 'crossbow_1handed', tint: '#9fe6ff' },
  a_twin: { type: 'ranged', name: 'Avalanche Twinbow', dmg: 20, reach: 15, cd: 0.6, price: 0, unique: true, model: 'crossbow_2handed', tint: '#e0f4ff' },
  // Chapter 3: Bogwood and Mireiron, sold by Bramblewick in Lilypad Landing. Their poison hurts over time.
  b_sword: { type: 'melee', tier: 3, name: 'Mireiron sword', dmg: 27, reach: 3.0, cd: 0.85, price: 3600, model: 'sword_1handed', tint: '#8adf6a', poison: true },
  b_axe: { type: 'melee', tier: 3, name: 'Mire axe', dmg: 38, reach: 3.4, cd: 1.3, price: 4200, model: 'axe_2handed', tint: '#6aaf4a', heavy: true, poison: true },
  b_staff: { type: 'magic', tier: 3, name: 'Bog staff', dmg: 27, reach: 15, cd: 1.1, price: 3800, model: 'staff', tint: '#8adf6a', poison: true },
  b_bow: { type: 'ranged', tier: 3, name: 'Reed crossbow', dmg: 26, reach: 16, cd: 0.75, price: 3800, model: 'crossbow_1handed', tint: '#b8d87a', poison: true },
  // path weapons: anyone can use them, but only your own path's smith will sell you one
  p_fang: { type: 'melee', tier: 3, path: 'vampire', name: 'Fangblade', dmg: 31, reach: 2.9, cd: 0.7, price: 6000, model: 'dagger', tint: '#e0243a', drain: 0.06 },
  p_radiant: { type: 'magic', tier: 3, path: 'angel', name: 'Radiant staff', dmg: 32, reach: 16, cd: 1.0, price: 6000, model: 'staff', tint: '#fff2a0' },
  p_great: { type: 'melee', tier: 3, path: 'human', name: 'Steel greatsword', dmg: 44, reach: 3.6, cd: 1.25, price: 6000, model: 'sword_2handed_color', tint: '#e8eef6', heavy: true },
  k_tongue: { type: 'melee', name: "Gobbler's Tongue", dmg: 36, reach: 4.4, cd: 0.95, price: 0, unique: true, model: 'sword_1handed', tint: '#ff7aa8', poison: true },
  // Chapter 4: Sunsteel, forged by Professor Tinkerwell at Oasis Rest from Sunstone. It burns brighter by day (+15% damage).
  s_sword: { type: 'melee', tier: 4, name: 'Sunsteel sword', dmg: 40, reach: 3.1, cd: 0.8, price: 9000, model: 'sword_1handed', tint: '#ffcf5a', sun: true },
  s_hammer: { type: 'melee', tier: 4, name: 'Sunsteel greataxe', dmg: 58, reach: 3.5, cd: 1.3, price: 11000, model: 'axe_2handed', tint: '#ffb347', heavy: true, sun: true },
  s_staff: { type: 'magic', tier: 4, name: 'Sunburst staff', dmg: 40, reach: 16, cd: 1.05, price: 9500, model: 'staff', tint: '#ffe27a', sun: true },
  s_bow: { type: 'ranged', tier: 4, name: 'Brassbolt crossbow', dmg: 38, reach: 17, cd: 0.7, price: 9500, model: 'crossbow_1handed', tint: '#d8a850', sun: true },
  p_night: { type: 'melee', tier: 4, path: 'vampire', name: 'Nightfang', dmg: 46, reach: 3.0, cd: 0.65, price: 15000, model: 'dagger', tint: '#8a0a2a', drain: 0.08 },
  p_dawn: { type: 'magic', tier: 4, path: 'angel', name: 'Dawnbringer', dmg: 48, reach: 17, cd: 0.95, price: 15000, model: 'staff', tint: '#ffffff' },
  p_cog: { type: 'melee', tier: 4, path: 'human', name: 'Clockwork greatsword', dmg: 66, reach: 3.8, cd: 1.2, price: 15000, model: 'sword_2handed_color', tint: '#d8a850', heavy: true },
  k_colossus: { type: 'melee', name: 'Colossus Fist', dmg: 72, reach: 3.9, cd: 1.35, price: 0, unique: true, model: 'axe_2handed', tint: '#ffd23f', heavy: true },
  a_pomp: { type: 'ranged', name: "Pompington's Popgun", dmg: 30, reach: 16, cd: 0.42, price: 0, unique: true, model: 'crossbow_2handed', tint: '#ffe28a' },
  // MYTHIC: the rarest things in the game. A tiny chance from Chapter 4 bosses and the world boss.
  my_star: { type: 'melee', name: 'Starfall Blade', dmg: 92, reach: 3.7, cd: 0.95, price: 0, unique: true, mythic: true, model: 'sword_2handed_color', tint: '#ff6ab0', heavy: true },
  my_root: { type: 'magic', name: 'Worldroot Staff', dmg: 80, reach: 19, cd: 0.95, price: 0, unique: true, mythic: true, model: 'staff', tint: '#7affc8' },
  my_dawn: { type: 'ranged', name: 'Dawnbreaker', dmg: 46, reach: 20, cd: 0.55, price: 0, unique: true, mythic: true, model: 'crossbow_2handed', tint: '#fff6d0' },
  // the Dark Blade: sold by the Chapter 1 smith for 250,000 gold (Callum, Nov 24). The best and fastest sword in the game,
  // shorter and thicker in dark steel with a normal slash (v76).
  my_dark: { type: 'melee', name: 'Dark Blade', dmg: 100, reach: 4.6, cd: 0.5, price: 250000, mythic: true, model: 'sword_2handed_color', tint: '#3c424a', big: 0.95, custom: 'darkblade' },
  a_rattle: { type: 'ranged', name: "Rattlebones' Repeater", dmg: 12, reach: 14, cd: 0.55, price: 0, unique: true, model: 'crossbow_2handed', tint: '#9effa8' },
};
// Shields and armour add Defense on top of your Defense points.
const ARMOUR = {
  sh_badge: { slot: 'shield', name: 'Badge shield', def: 2, price: 0 },
  sh_square: { slot: 'shield', name: 'Square shield', def: 4, price: 80, model: 'shield_square_color' },
  sh_spike: { slot: 'shield', name: 'Spiked shield', def: 6, price: 220, model: 'shield_spikes_color' },
  ar_cloth: { slot: 'armour', name: 'Cloth tunic', def: 0, price: 0 },
  ar_leather: { slot: 'armour', name: 'Leather armour', def: 2, price: 60, tint: '#e0b088' },
  ar_chain: { slot: 'armour', name: 'Chainmail', def: 4, price: 160, tint: '#cfd9e6' },
  ar_gold: { slot: 'armour', name: 'Golden plate', def: 7, price: 450, tint: '#ffe070' },
  sh_frost: { slot: 'shield', tier: 2, name: 'Frostsilver shield', def: 10, price: 1200, model: 'shield_square_color' },
  ar_frost: { slot: 'armour', tier: 2, name: 'Frostsilver plate', def: 11, price: 1600, tint: '#bfefff' },
  sh_mire: { slot: 'shield', tier: 3, name: 'Mireiron shield', def: 16, price: 3400, model: 'shield_spikes_color' },
  ar_mire: { slot: 'armour', tier: 3, name: 'Mireiron plate', def: 18, price: 4600, tint: '#9adf7a' },
  sh_sun: { slot: 'shield', tier: 4, name: 'Sunsteel shield', def: 24, price: 8000, model: 'shield_square_color' },
  ar_sun: { slot: 'armour', tier: 4, name: 'Sunsteel plate', def: 27, price: 10500, tint: '#ffd27a' },
  // gadgets: Professor Tinkerwell's clockwork trinkets. One gadget slot, a small bonus each.
  g_spring: { slot: 'gadget', tier: 4, name: 'Springheel boots', def: 0, price: 6000, bonus: { speed: 0.1 }, desc: '+10% speed' },
  g_lens: { slot: 'gadget', tier: 4, name: 'Brass aiming lens', def: 0, price: 7000, bonus: { dmg: 0.1 }, desc: '+10% damage' },
  g_cog: { slot: 'gadget', tier: 4, name: 'Cog ward', def: 0, price: 7000, bonus: { def: 0.12 }, desc: '+12% defense' },
  g_heart: { slot: 'gadget', name: 'Clockwork heart', def: 0, price: 0, unique: true, bonus: { dmg: 0.06, def: 0.06, hp: 0.06, speed: 0.04 }, desc: '+6% damage, defense and health, +4% speed' },
};
for (const w of Object.values(WEAPONS)) w.slot = 'weapon';
const GEAR = { ...WEAPONS, ...ARMOUR };
// spare gear sells back to the smiths for half price; boss weapons are worth a fortune
// ---------- rarity: Common, Uncommon, Rare, Epic, Legendary, Mythic ----------
// The top three barely show up before the late game. Mythics are a handful of things in the whole world.
const RARITY = [
  { id: 'common', name: 'Common', col: '#a89c88', sell: 1 }, { id: 'fine', name: 'Uncommon', col: '#4cb35a', sell: 1.3 },
  { id: 'rare', name: 'Rare', col: '#3a86e0', sell: 1.8 }, { id: 'epic', name: 'Epic', col: '#a04ae0', sell: 2.6 },
  { id: 'legendary', name: 'Legendary', col: '#ff9a1a', sell: 4 }, { id: 'mythic', name: 'Mythic', col: '#8e1020', sell: 8 },
];
const RAR_IX = Object.fromEntries(RARITY.map((r, i) => [r.id, i]));
function gearRarIx(g) {
  if (!g) return 0;
  if (g.mythic) return 5;
  if (g.unique) return g.dmg >= 60 || g.def >= 30 ? 4 : g.dmg >= 28 || g.def >= 15 ? 3 : 2;
  if (g.tier === 4) return g.path ? 4 : 3;
  if (g.tier === 3) return 2;
  if (g.tier === 2) return 1;
  return g.price >= 150 ? 1 : 0;
}
// shop gear always sells for less than it costs (half, up to three quarters for the rarest), so buying to sell never pays
const gearValue = (g) => Math.floor(g.unique ? [100, 200, 400, 1500, 6000, 40000][gearRarIx(g)] : g.price * [0.5, 0.55, 0.6, 0.65, 0.7, 0.75][gearRarIx(g)]);
const gearIcon = (g) => (g.slot === 'weapon' ? wIcon(g) : ICONS[g.slot]);
let gearKeyOf = null; // gear object -> its key, so stats can include smith upgrades
const gearStats = (g) => { if (!gearKeyOf) gearKeyOf = new Map(Object.entries(GEAR).map(([k, v]) => [v, k])); const k = gearKeyOf.get(g), p = k ? plusOf(k) : 0; return gearStatsRaw(g, p ? (WEAPONS[k] ? upDmg(k, p) : upDef(k, p)) : null); };
// v85: how a spare piece of gear compares with what you're wearing in that slot (green = better, red = worse)
function gearCompare(k) {
  const g = GEAR[k], cur = S.equip[g.slot]; if (!g || !cur || cur === k || !GEAR[cur]) return '';
  const c = GEAR[cur], d = (a, b, unit = '', inv = false) => { const v = Math.round((a - b) * 10) / 10; if (!v) return '<i class="cmpeq">same</i>'; const good = inv ? v < 0 : v > 0; return `<i class="${good ? 'cmpup' : 'cmpdn'}">${v > 0 ? '+' : ''}${v}${unit}</i>`; };
  if (g.slot === 'weapon') {
    const a = plusOf(k) ? upDmg(k, plusOf(k)) : g.dmg, b = plusOf(cur) ? upDmg(cur, plusOf(cur)) : c.dmg;
    const kindNote = wKind(g) !== wKind(c) ? ` <small>(a ${KIND_NAME[wKind(g)].toLowerCase()}${g.type === 'magic' ? ', uses Magic' : ', uses Attack'})</small>` : '';
    return `<div class="gcmp">Compared with your ${esc(c.name)}: damage ${d(a, b)}, damage per second ${d(a / g.cd, b / c.cd)}${g.type === c.type ? `, ${g.type === 'melee' ? 'reach' : 'range'} ${d(g.reach, c.reach)}` : ''}${kindNote}</div>`;
  }
  if (g.slot === 'gadget') return `<div class="gcmp">Now: ${esc(c.desc || c.name)}. This: ${esc(g.desc || g.name)}.</div>`;
  const a = upDef(k, plusOf(k)), b = upDef(cur, plusOf(cur));
  return `<div class="gcmp">Compared with your ${esc(c.name)}: defense ${d(a, b)}</div>`;
}
const gearStatsRaw = (g, up) => (g.slot === 'weapon'
  ? `${up ?? g.dmg} dmg · ${g.type === 'melee' ? 'reach' : 'range'} ${g.reach} · ${g.cd}s · ${KIND_NAME[wKind(g)]}: ${CHARGED[wKind(g)].name}${g.sun ? ' · +15% by day' : ''}`
  : g.slot === 'gadget' ? g.desc : `+${up ?? g.def} defense`);
// the equipped gadget's bonus for one stat (dmg, def, hp or speed), as a multiplier
const gadgetMult = (k) => 1 + (((ARMOUR[S.equip.gadget] || {}).bonus || {})[k] || 0);

// Who drops what. Regular monsters roll this table; bosses always drop their trophy and may drop their weapon.
const BOSS_WEAPON = { boss_gagron: 'k_flame', boss_crusher: 'k_cleaver', boss_gloom: 'm_gloom', boss_rattle: 'a_rattle', boss_twin_a: 'a_twin', boss_gobbler: 'k_tongue', boss_colossus: 'k_colossus', boss_pomp: 'a_pomp' };
const DARK_KING = 'Morgoth the Menacing'; // working name, change it here
// Everything can be sold. Treasures (rings, rubies, crowns) are rare drops worth a lot.
const SELL = { treasure_map: 150, magma_shard: 220, obsidian_skull: 1200, dragon_heart: 6500, goon_hanky: 650, palm_logs: 22, sunstone_ore: 70, sphinx_coin: 600, pomp_monocle: 900, colossus_core: 1500, bogwood_logs: 14, mireiron_ore: 40, mire_charm: 500, rusty_helm: 500, gobbler_tooth: 800, grilled_shrimp: 5, grilled_trout: 12, fish_pie: 26, dragon_scale: 90, bread: 4, pie: 10, stew: 20, silver_ring: 40, ruby: 120, golden_crown: 400, frost_gem: 260, bone_dust: 3, dark_essence: 15, lucky_sock: 60, frost_crown: 300, gloom_hat: 60, rattle_tooth: 60, dark_omen: 500, logs: 3, oak_logs: 6, copper_ore: 4, iron_ore: 8, silver_ore: 15, gold_ore: 30, frostsilver_ore: 22, shrimp: 3, trout: 8, bones: 2 };
const NODES = {
  tree: { skill: 'woodcutting', req: 1, xp: 25, item: 'logs', name: 'Tree', verb: 'Chop', doing: 'Chopping', deplete: 0.3, respawn: 14 },
  oak: { skill: 'woodcutting', req: 5, xp: 40, item: 'oak_logs', name: 'Oak tree', verb: 'Chop', doing: 'Chopping', deplete: 0.22, respawn: 20 },
  copper: { skill: 'mining', req: 1, xp: 18, item: 'copper_ore', name: 'Copper rock', verb: 'Mine', doing: 'Mining', deplete: 0.6, respawn: 10 },
  bogwood: { skill: 'woodcutting', req: 30, xp: 110, item: 'bogwood_logs', name: 'Bogwood tree', verb: 'Chop', doing: 'Chopping', deplete: 0.3, respawn: 26 },
  palm: { skill: 'woodcutting', req: 40, xp: 160, item: 'palm_logs', name: 'Desert palm', verb: 'Chop', doing: 'Chopping', deplete: 0.3, respawn: 28 },
  magmarock: { skill: 'mining', req: 55, xp: 260, item: 'magma_shard', name: 'Magma rock', verb: 'Mine', doing: 'Mining', deplete: 0.7, respawn: 35 },
  sunstone: { skill: 'mining', req: 40, xp: 180, item: 'sunstone_ore', name: 'Sunstone rock', verb: 'Mine', doing: 'Mining', deplete: 0.75, respawn: 30, sun: true },
  mireiron: { skill: 'fishing', req: 30, xp: 120, item: 'mireiron_ore', name: 'Mireiron in the deep pool', verb: 'Fish', doing: 'Fishing up', deplete: 0, respawn: 0 },
  frostsilver: { skill: 'mining', req: 15, xp: 70, item: 'frostsilver_ore', name: 'Frostsilver rock', verb: 'Mine', doing: 'Mining', deplete: 0.75, respawn: 24 },
  iron: { skill: 'mining', req: 6, xp: 35, item: 'iron_ore', name: 'Iron rock', verb: 'Mine', doing: 'Mining', deplete: 0.7, respawn: 18 },
  silver: { skill: 'mining', req: 10, xp: 50, item: 'silver_ore', name: 'Silver rock', verb: 'Mine', doing: 'Mining', deplete: 0.7, respawn: 20 },
  gold: { skill: 'mining', req: 20, xp: 85, item: 'gold_ore', name: 'Gold rock', verb: 'Mine', doing: 'Mining', deplete: 0.8, respawn: 28 },
  shrimp: { skill: 'fishing', req: 1, xp: 12, item: 'shrimp', name: 'Shrimp spot', verb: 'Fish', doing: 'Fishing', deplete: 0, respawn: 0 },
  trout: { skill: 'fishing', req: 5, xp: 45, item: 'trout', name: 'Trout spot', verb: 'Fish', doing: 'Fishing', deplete: 0, respawn: 0 },
};
// How many hits of health each tree/rock has, and the size of its hitbox.
const NODE_HP = { tree: 5, oak: 9, copper: 5, iron: 8, silver: 9, gold: 12, frostsilver: 11, bogwood: 14, palm: 16, sunstone: 16, magmarock: 18 };
const ENEMY_TYPES = {
  skel_minion: { name: 'Skeleton', hp: 12, maxHit: 3, weapon: 'Skeleton_Blade', xp: 15 },
  skel_warrior: { name: 'Skeleton Warrior', hp: 28, maxHit: 5, weapon: 'Skeleton_Blade', xp: 30 },
  skel_mage: { name: 'Skeleton Mage', hp: 22, maxHit: 4, weapon: 'Skeleton_Staff', xp: 25, ranged: true },
  // minibosses: big, tough, and every third attack is a giant slam you can see coming (jump or run!)
  boss_crusher: { name: 'Bonecrusher', model: 'skel_warrior', stuck: 2.2, stuckLine: 'Axe stuck! Mum!', hp: 280, maxHit: 8, weapon: 'axe_2handed', xp: 800, boss: true, scale: 2.5, coins: [90, 150], drop: 'lucky_sock', slam: 5.5 },
  // Harold the Grotesque: a pale, freckled giant with black curls who steals the colour from Glimmerwood
  boss_gloom: { name: 'Harold the Grotesque', title: 'Giant of Glimmerwood', model: 'barbarian', hp: 340, maxHit: 8, weapon: 'Skeleton_Staff', xp: 1300, boss: true, scale: 3.1, coins: [150, 240], drop: 'gloom_hat', ranged: true, spread: true, slam: 5.5, tint: '#ffffff', suit: '#7a7090', hide: ['Barbarian_Hat', 'Mug'],
    look: { skin: 'porcelain', eyes: 'grey', eyeStyle: 'sharp', mouth: 'fang', hair: 'afro', hairLen: 'short', hairCol: 'black', hairShade: -0.6, mark: 'freckles', head: 'big', skinShade: -0.42 } },
  // the first story boss: a fire dragon in a cave north-east of the castle. Breathes fire and rains fireballs.
  boss_gagron: { name: 'Gagron the Hideous', model: 'drake', hp: 400, maxHit: 7, xp: 900, boss: true, dragon: true, scale: 2.1, drake: 'gagron', coins: [120, 200], drop: 'dragon_scale', inside: 'cave', noBones: true },
  boss_rattle: { name: 'Captain Rattlebones', model: 'skel_minion', hp: 250, maxHit: 7, weapon: 'Skeleton_Blade', xp: 800, boss: true, scale: 2.3, coins: [90, 150], drop: 'rattle_tooth', slam: 6 },
  gloom_shadow: { name: 'Shadow copy', model: 'skel_mage', hp: 14, maxHit: 5, weapon: 'Skeleton_Staff', xp: 20, ranged: true, scale: 2.1, tint: '#4a2a6a', coins: [0, 2] },
  // Chapter 2, Frostwhisker Peaks: icy skeletons that hit harder and give much more XP
  frost_minion: { name: 'Frost Skeleton', model: 'skel_minion', hp: 48, maxHit: 7, weapon: 'Skeleton_Blade', xp: 70, tint: '#bfe6ff', inside: 'frost', coins: [10, 22] },
  frost_warrior: { name: 'Icebone Warrior', model: 'skel_warrior', hp: 80, maxHit: 9, weapon: 'Skeleton_Blade', xp: 120, tint: '#9fd0ff', inside: 'frost', coins: [16, 30] },
  frost_mage: { name: 'Frost Caster', model: 'skel_mage', hp: 56, maxHit: 8, weapon: 'Skeleton_Staff', xp: 100, ranged: true, tint: '#d8c8ff', inside: 'frost', coins: [14, 26] },
  boss_grumble: { name: 'Grumblefrost', title: 'Ogre of the Pass', model: 'barbarian', hp: 1000, maxHit: 13, weapon: 'axe_2handed', xp: 4000, boss: true, scale: 2.7, coins: [250, 380], drop: 'frost_gem', slam: 6, stuck: 2.2, stuckLine: 'Axe... frozen... in ice!', inside: 'frost', tint: '#e8f4ff',
    look: { skin: 'porcelain', eyes: 'sky', eyeStyle: 'sleepy', mouth: 'fang', hair: 'none', beard: 'full', hairCol: 'snow', head: 'chibi' } },
  boss_twin_a: { name: 'Avalanche Twin: Hail', title: 'The Avalanche Twins', model: 'archer', hp: 1200, maxHit: 12, weapon: 'crossbow_1handed', xp: 3000, boss: true, scale: 2.2, coins: [200, 300], drop: 'frost_gem', ranged: true, inside: 'frost', tint: '#cfe8ff', twin: 'boss_twin_b',
    look: { skin: 'peach', eyes: 'blue', eyeStyle: 'sharp', mouth: 'grin', hair: 'spiky', hairCol: 'snow' } },
  boss_twin_b: { name: 'Avalanche Twin: Sleet', title: 'The Avalanche Twins', model: 'mage', hp: 1200, maxHit: 12, weapon: 'Skeleton_Staff', xp: 3000, boss: true, scale: 2.2, coins: [200, 300], drop: 'frost_gem', ranged: true, spread: true, slam: 5, inside: 'frost', tint: '#e0d8ff', twin: 'boss_twin_a',
    look: { sex: 'f', skin: 'peach', eyes: 'blue', eyeStyle: 'sharp', mouth: 'cat', hair: 'pony', hairLen: 'long', hairCol: 'snow' } },
  thaw_shadow: { name: 'Shadow Wolf', model: 'skel_minion', hp: 70, maxHit: 9, weapon: 'Skeleton_Blade', xp: 90, tint: '#5a3a8a', inside: 'frost', coins: [8, 16] },
  // Chapter 3: Gobbler Marsh. Slimes and bats are Quaternius' low-poly monsters (CC0).
  bog_slime: { name: 'Bog Slime', model: 'slime', hp: 150, maxHit: 15, xp: 260, inside: 'marsh', coins: [22, 40], scale: 0.9, noBones: true, poof: true, mass: 1.4,
    alias: { Idle: 'Slime_Idle', Idle_Combat: 'Slime_Idle', Running_A: 'Slime_Walk', Walking_A: 'Slime_Walk', Hit_A: 'Slime_Idle', Death_A: 'Slime_Death', '1H_Melee_Attack_Chop': 'Slime_Attack', '2H_Melee_Attack_Chop': 'Slime_Attack', Spellcast_Shoot: 'Slime_Attack', Spellcasting: 'Slime_Attack' } },
  mud_gloop: { name: 'Mud Gloop', model: 'slime', hp: 130, maxHit: 14, xp: 200, inside: 'marsh', coins: [14, 26], scale: 0.8, noBones: true, poof: true, tintAll: '#9a7a52', mass: 1.2 },
  mire_bat: { name: 'Mire Bat', model: 'bat', hp: 110, maxHit: 14, xp: 240, inside: 'marsh', coins: [18, 34], scale: 0.8, noBones: true, poof: true, fly: 1.6, mass: 0.7,
    alias: { Idle: 'Bat_Flying', Idle_Combat: 'Bat_Flying', Running_A: 'Bat_Flying', Walking_A: 'Bat_Flying', Hit_A: 'Bat_Hit', Death_A: 'Bat_Death', '1H_Melee_Attack_Chop': 'Bat_Attack', '2H_Melee_Attack_Chop': 'Bat_Attack2', Spellcast_Shoot: 'Bat_Attack', Spellcasting: 'Bat_Attack2' } },
  bog_knight: { name: 'Bog Knight', model: 'skel_warrior', hp: 190, maxHit: 17, weapon: 'Skeleton_Blade', xp: 320, tint: '#9ac08a', inside: 'marsh', coins: [26, 46] },
  bog_witchling: { name: 'Marsh Witchling', model: 'skel_mage', hp: 150, maxHit: 16, weapon: 'Skeleton_Staff', xp: 300, ranged: true, tint: '#b8e09a', inside: 'marsh', coins: [24, 42] },
  boss_mire: { name: 'Mother Mire', title: 'Bog Witch of Mire Hollow', model: 'mage', hp: 1700, maxHit: 18, weapon: 'Skeleton_Staff', xp: 9000, boss: true, scale: 2.3, coins: [400, 600], drop: 'mire_charm', ranged: true, spread: true, slam: 5, inside: 'marsh', tint: '#a8d890',
    look: { sex: 'f', skin: 'green', eyes: 'gold', eyeStyle: 'sharp', mouth: 'fang', hair: 'long', hairLen: 'long', hairCol: 'snow', mark: 'paint', ears: 'elf' } },
  boss_sogg: { name: 'Sir Soggington', title: 'The Sunken Knight', model: 'knight', hp: 1900, maxHit: 19, weapon: 'sword_2handed_color', xp: 10000, boss: true, scale: 2.4, coins: [450, 650], drop: 'rusty_helm', slam: 5.5, stuck: 2.4, stuckLine: 'Glub! Water in me boots!', inside: 'marsh', tint: '#9ab0a0',
    look: { skin: 'blue', eyes: 'grey', eyeStyle: 'sleepy', mouth: 'calm', hair: 'none', beard: 'full', hairCol: 'green', hat: true } },
  // Chapter 4: Brassbolt Sands
  sand_gloop: { name: 'Sand Gloop', model: 'slime', hp: 230, maxHit: 21, xp: 420, inside: 'sands', coins: [34, 60], scale: 0.95, noBones: true, poof: true, tintAll: '#e8c070', mass: 1.4 },
  dust_bat: { name: 'Dust Bat', model: 'bat', hp: 170, maxHit: 20, xp: 380, inside: 'sands', coins: [28, 52], scale: 0.85, noBones: true, poof: true, fly: 1.7, mass: 0.7, tintAll: '#a8784a' },
  clock_soldier: { name: 'Clockwork Soldier', model: 'skel_warrior', hp: 290, maxHit: 24, weapon: 'Skeleton_Blade', xp: 520, tint: '#e0b058', inside: 'sands', coins: [40, 70], noBones: true },
  clock_conjurer: { name: 'Copper Conjurer', model: 'skel_mage', hp: 230, maxHit: 23, weapon: 'Skeleton_Staff', xp: 480, ranged: true, tint: '#d8885a', inside: 'sands', coins: [38, 66], noBones: true },
  boss_pomp: { name: 'Sir Percival Pompington', title: 'In a Stolen Battle-Suit', model: 'knight', hp: 3400, maxHit: 24, weapon: 'sword_2handed_color', xp: 20000, boss: true, scale: 2.2, coins: [800, 1100], drop: 'pomp_monocle', slam: 5.5, inside: 'sands', suit: '#ffcf5a' },
  boss_colossus: { name: 'The Brassbolt Colossus', title: 'Guardian of the Old Kingdom', model: 'skel_warrior', hp: 5200, maxHit: 28, weapon: 'axe_2handed', xp: 32000, boss: true, scale: 5.2, coins: [1200, 1600], drop: 'colossus_core', slam: 7, inside: 'sands', tintAll: '#d8a850', noBones: true, mass: 30 },
  // Goonshoe the Bogdweller: a stuffy-nosed giant who cannot breathe through his nose (so he cannot smell the bog)
  boss_goon: { name: 'Goonshoe the Bogdweller', title: 'Giant of the Stuffy Bog', model: 'barbarian', hp: 2200, maxHit: 20, weapon: 'axe_2handed', xp: 12000, boss: true, scale: 3.2, coins: [500, 750], drop: 'goon_hanky', slam: 6.5, inside: 'marsh', tint: '#ffffff', suit: '#f08a30', hide: ['Barbarian_Hat', 'Mug'],
    look: { sex: 'm', skin: 'peach', eyes: 'blue', eyeStyle: 'sleepy', mouth: 'calm', hair: 'bigafro', hairLen: 'short', hairCol: 'black', head: 'big', mark: 'rosy', beard: 'full', nose: 'big' } },
  boss_gobbler: { name: 'The Gobbler', title: 'Terror of Gobbler Marsh', model: 'slime', hp: 2600, maxHit: 21, xp: 15000, boss: true, scale: 3.4, coins: [600, 900], drop: 'gobbler_tooth', slam: 7, inside: 'marsh', noBones: true, tintAll: '#7ab05a', mass: 20 },
  boss_frost: { name: 'Queen Frostwhisker', model: 'mage', hp: 1400, maxHit: 13, weapon: 'Skeleton_Staff', xp: 3000, boss: true, scale: 2.4, coins: [300, 450], drop: 'frost_crown', ranged: true, spread: true, slam: 5.5, inside: 'frost', tint: '#cfeaff',
    look: { sex: 'f', skin: 'porcelain', eyes: 'sky', eyeStyle: 'sharp', mouth: 'cat', hair: 'hime', hairLen: 'long', hairCol: 'snow', mark: 'star', ears: 'elf' } },
};
// a few bosses move and swing a bit quicker (their warnings on the floor stay the same length)
for (const [k, f] of [['boss_crusher', 1.25], ['boss_rattle', 1.25], ['boss_grumble', 1.2], ['boss_twin_a', 1.2], ['boss_twin_b', 1.2], ['boss_sogg', 1.25], ['boss_mire', 1.15], ['boss_pomp', 1.2], ['boss_frost', 1.15], ['boss_goon', 1.1]]) if (ENEMY_TYPES[k]) ENEMY_TYPES[k].fast = f;
const QUESTS = {
  firewood: {
    name: 'Firewood for the Tavern', giver: 'bertha',
    intro: "The fire's nearly out and I've got a hall full of hungry folk! Bring me 5 logs from the trees around the village, would you?",
    ready: 'Oh, lovely dry logs! That will keep the stew bubbling for days.', done: "Fire's roaring, thanks to you. Come back when you're hungry!",
    need: { logs: 5 }, reward: { coins: 50, xp: { woodcutting: 150 } }, desc: 'Bring Bertha 5 logs.',
  },
  skeletons: {
    name: 'Bones in the Woods', giver: 'rowan',
    intro: 'Skeletons have made camp to the south-west, past the lumber mill. Knock down 4 of them and the road will be safe again.',
    ready: 'Four of them? Ha! You fight like a captain already.', done: "The camp keeps stirring, but you've shown them who's in charge.",
    need: { kills: 4 }, prefer: 'skel', reward: { coins: 80, xp: { hero: 200 } }, desc: 'Defeat 4 skeletons at the camp south-west of the village.',
  },
  supper: {
    name: "The Wizard's Supper", giver: 'fenwick',
    intro: 'Ahem. A wizard cannot live on spells alone. Fetch me 3 raw shrimp from the lake, and 2 copper ore from the Old Quarry out east, past the road to the dragon cave, for my new cauldron.',
    ready: 'Shrimp AND copper! My cauldron and my belly thank you.', done: 'Mmm, shrimp stew. Truly the finest magic.',
    need: { shrimp: 3, copper_ore: 2 }, reward: { coins: 100, xp: { fishing: 150, mining: 150 } }, desc: 'Bring Fenwick 3 raw shrimp and 2 copper ore.',
  },
  crusher: {
    name: 'The Big Bad Bones', giver: 'giles', bossType: 'boss_crusher',
    intro: "A giant skeleton called Bonecrusher stomps about the Grumble Crags, west of the valley. Every stomp sours my milk! Knock him down, and mind his big slam. Jump or run when the ground glows red! Oh, but he hides behind a magic seal until the dragon in the Ember Cave is beaten, so the King's quests come first.",
    ready: 'You beat Bonecrusher? My cows are cheering! Well, mooing.', done: 'Milk is sweet again, thanks to you.',
    need: { boss: 1 }, reward: { coins: 300, xp: { hero: 600 } }, desc: 'Defeat Bonecrusher in the Grumble Crags (west).',
  },
};

// v92.2: more side quests. Folk who used to only chat now have jobs for you, a few people have a second job once
// the first is done, and many rewards include items. A giver hands out their side quests one at a time, in order.
Object.assign(QUESTS, {
  trout_supper: {
    name: 'Fish Pie Friday', giver: 'bertha',
    intro: "It's fish pie night and the lake's been stingy with me! Catch me 4 trout and I'll bake you a pie or two for the road.",
    ready: 'Look at the size of them! Pies coming right up.', done: 'Best fish pie in the kingdom, if I say so myself. And I do.',
    need: { trout: 4 }, reward: { coins: 120, xp: { fishing: 400 }, items: { fish_pie: 2 } }, desc: 'Catch 4 trout and bring them to Bertha at the inn.',
  },
  crier_voice: {
    name: 'A Voice for the Crier', giver: 'crier',
    intro: "Hear ye... *cough*... hear ye! I've shouted my voice to bits. Granny says warm pie fixes anything. Fetch me 2 apple pies from Marta's stall in the market?",
    ready: 'HEAR YE! Ha! It is back! Thank you, hero!', done: 'HEAR YE! The kingdom thanks you! Mostly me. I thank you.',
    need: { pie: 2 }, reward: { coins: 90, xp: { hero: 350 }, items: { stew: 1 } }, desc: 'Buy 2 apple pies at Marta\'s stall and bring them to Bertram the Town Crier.',
  },
  lumi_wisps: {
    name: 'Supper for the Wisps', giver: 'lumi',
    intro: 'My wisps have gone dim, poor things. They feed on bone dust, the grey powder monsters drop. Bring me 4 and they will glow for a week.',
    ready: 'Oh, listen to them hum! Thank you. Take this. It was hidden in the moss.', done: 'The wisps say hello. Well, they hum it.',
    need: { bone_dust: 4 }, reward: { coins: 200, xp: { hero: 600 }, items: { silver_ring: 1 } }, desc: 'Bring Lumi in Glimmerwood 4 bone dust (monsters drop it).',
  },
  dot_iron: {
    name: "Dot's Big Dig", giver: 'dot',
    intro: 'I struck a seam so rich I fainted. Twice. My pick broke on the second faint. Dig me 5 iron ore while I fix it, and I will share the best thing I found.',
    ready: 'That is good, honest iron! Here. I found it in a rock shaped like a potato.', done: 'Keep your pick sharp and your knees bent!',
    need: { iron_ore: 5 }, reward: { coins: 220, xp: { mining: 500, hero: 400 }, items: { ruby: 1 } }, desc: 'Mine 5 iron ore and bring it to Prospector Dot in the Grumble Crags.',
  },
  mort_rest: {
    name: 'Back to Bed, Bones', giver: 'mort', land: 'out',
    intro: 'The skeletons keep climbing out of their graves and they never tidy up. Put 10 of the valley monsters back to sleep, would you? Skeletons, ghosts, I am not fussy.',
    ready: 'Ten! The graveyard has not been this quiet in years. Here, a dead man left this map. He will not miss it.', done: 'Quiet as the grave. Which is the right amount of quiet.',
    need: { kills: 10 }, reward: { coins: 260, xp: { hero: 900 }, items: { treasure_map: 1 } }, desc: 'Defeat 10 monsters in the valley for Gravekeeper Mort in Haunted Hollow.',
  },
  snow_hats: {
    name: 'The Snowmen\'s Hats', giver: 'snowkid', land: 'frost',
    intro: 'The skeletons stole all my snowmen\'s hats! Now the snowmen look sad. Well, sadder. Knock down 8 of the frosty skeletons and I bet the hats come back!',
    ready: 'The hats are back! The snowmen are smiling! I drew the smiles, but still!', done: 'Snowman Hills is happy again. Thank you!',
    need: { kills: 8 }, reward: { coins: 400, xp: { hero: 3500 }, items: { frost_gem: 1 } }, desc: 'Defeat 8 monsters in Frostwhisker Peaks for Pip Snowdrift.',
  },
  snow_silver: {
    name: 'A Shiny Present', giver: 'snowkid',
    intro: 'Granny\'s birthday is soon and I want to make her a ring. A real one! Can you mine me 4 frostsilver ore? I will give you my best treasure.',
    ready: 'It is so shiny! Granny will love it. Here, my best treasure. It is mostly a ring.', done: 'Granny cried. Happy crying!',
    need: { frostsilver_ore: 4 }, reward: { coins: 500, xp: { mining: 1500, hero: 2000 }, items: { silver_ring: 2 } }, desc: 'Mine 4 frostsilver ore in Frostwhisker Peaks for Pip Snowdrift.',
  },
  tad_wellies: {
    name: 'Revenge for the Wellies', giver: 'tadpole', land: 'marsh',
    intro: 'The Gobbler ate my wellies, and the bog monsters laughed at me! Teach 10 of them a lesson. Please. For the wellies.',
    ready: 'They will never laugh at wellies again! Here, I found this in the mud.', done: 'I have new wellies now. Yellow ones!',
    need: { kills: 10 }, reward: { coins: 700, xp: { hero: 9000 }, items: { ruby: 1 } }, desc: 'Defeat 10 monsters in Gobbler Marsh for Tadpole Tim.',
  },
  tad_bogwood: {
    name: 'A Raft for Tim', giver: 'tadpole',
    intro: 'I am building a raft to find my old wellies at the bottom of the Deep Pool. I need 5 bogwood logs. Grandpa says you need Woodcutting 30.',
    ready: 'A raft! An actual raft! You can have my lucky stew. I did not lick it. Much.', done: 'The raft floats! Mostly.',
    need: { bogwood_logs: 5 }, reward: { coins: 900, xp: { woodcutting: 4000, hero: 4000 }, items: { stew: 3 } }, desc: 'Chop 5 bogwood logs in Gobbler Marsh for Tadpole Tim.',
  },
  dun_goods: {
    name: 'Dunstan\'s Desert Goods', giver: 'dunstan',
    intro: 'Hats for statues, sunstone for tourists. Business is booming, but my shelves are empty! Bring me 4 palm logs and 2 sunstone, and I will pay you in something shiny.',
    ready: 'Splendid stock! Here, a tiny crown. A statue would not wear it anyway.', done: 'Shop is full! Tell your friends. And their statues.',
    need: { palm_logs: 4, sunstone_ore: 2 }, reward: { coins: 1500, xp: { hero: 15000 }, items: { golden_crown: 1 } }, desc: 'Bring Dusty Dunstan 4 palm logs and 2 sunstone (mine it in daylight).',
  },
  cinder_shards: {
    name: 'Old Cinder\'s Forge', giver: 'cinder',
    intro: 'My old forge has gone cold, and that is a shame down here. Six magma shards would light it again. Dig them out or win them off the fire beasts.',
    ready: 'Feel that heat! Here. I made this skull out of obsidian when I was bored. I am often bored.', done: 'The forge is roaring. So am I, a bit.',
    need: { magma_shard: 6 }, reward: { coins: 2500, xp: { hero: 22000 }, items: { obsidian_skull: 1 } }, desc: 'Bring Old Cinder 6 magma shards in the Magma Caverns.',
  },
});

// ---------- main story (optional: never locks you in, but it's the main path) ----------
// Chapter 1, "The Seal Breaks". More chapters and, far in the future, the Dark King himself.
Object.assign(QUESTS, {
  st_1: {
    story: true, chapter: 'Prologue', name: 'Darkness Stirs', giver: 'king', after: [],
    intro: `For a hundred years the Heartstone kept the dark magic sealed away, and the kingdom knew only peace. Last night the Heartstone cracked. The seal is broken, and ${DARK_KING}'s servants are waking. The skeletons south-west of the village are the first of them. Show me you can stand against them: defeat 3.`,
    ready: 'You stood firm. Good. The kingdom will need that courage, for this is only the beginning.',
    done: 'The Heartstone shattered into shards when the seal broke. Find them, hero.',
    need: { kills: 3 }, prefer: 'skel', reward: { coins: 60, xp: { hero: 200 } }, desc: 'Defeat 3 skeletons at the camp south-west of the village, then return to King Jerrold.',
  },
  st_dragon: {
    story: true, chapter: 'Chapter 1', name: "Gagron's Lair", giver: 'king', after: ['st_1'], bossType: 'boss_gagron',
    intro: `When the Heartstone broke, its biggest shard fell into the Ember Cave, north-east of the castle. Something woke up down there: Gagron the Hideous, a fire dragon, and he is guarding it. Watch the ground: when it glows, his fire is coming. Jump, dash or run!`,
    ready: 'You beat Gagron and brought back the shard! It is warm as a hearth. And Gagron says a GIANT threw it into his cave? A pale fellow with black curls... Harold. Harold the Grotesque. Oh dear.', done: 'The Ember shard glows on its stand. Gagron will sulk in his cave for a while.',
    need: { boss: 1 }, reward: { coins: 200, xp: { hero: 700 } }, desc: 'Defeat Gagron the Hideous in the Ember Cave (north-east of the castle).',
  },
  st_crags: {
    story: true, chapter: 'Chapter 1', name: 'The Shard of the Crags', giver: 'king', after: ['st_dragon'], bossType: 'boss_crusher',
    intro: `A shard of the Heartstone fell in the Grumble Crags, to the west. ${DARK_KING}'s brute, Bonecrusher, has claimed it. Defeat him and bring the shard home. Harold the Grotesque gave him that shard, I am sure of it.`,
    ready: 'The Crags shard! It still glows. One piece of the seal, restored.', done: 'The Crags shard rests in the throne room, humming softly.',
    need: { boss: 1 }, reward: { coins: 150, xp: { hero: 500 } }, desc: 'Defeat Bonecrusher in the Grumble Crags (west).',
  },
  st_glimmer: {
    story: true, chapter: 'Chapter 1', name: 'Harold the Grotesque', giver: 'king', after: ['st_crags', 'st_hollow'], bossType: 'boss_gloom',
    intro: `Bonecrusher and Rattlebones both said the same name: Harold. Harold the Grotesque, a giant as pale as milk, who handed out the shards like party favours. He sits in Glimmerwood, to the east, drinking the colour out of the forest with the last shard. He is ${DARK_KING}'s right hand in this land. Beat him, and bring that shard home.`,
    ready: 'The Glimmerwood shard! Feel how it sparkles. All four pieces are home... and yet the Heartstone will not mend. And Harold kept saying "he promised"... Who promised? Come back and speak with me.', done: 'The shards are home, but something is still wrong with the Heartstone.',
    need: { boss: 1 }, reward: { coins: 300, xp: { hero: 900 } }, desc: 'Defeat Harold the Grotesque in Glimmerwood (east).',
  },
  st_hollow: {
    story: true, chapter: 'Chapter 1', name: 'The Shard of the Hollow', giver: 'king', after: ['st_dragon'], bossType: 'boss_rattle',
    intro: `The third shard sank into Haunted Hollow, north of the castle. Captain Rattlebones leads ${DARK_KING}'s restless dead there. Put him to rest, if only for a while.`,
    ready: 'The Hollow shard, cold as moonlight. Only Glimmerwood is left now, where Harold the Grotesque waits.', done: 'The Hollow shard rests in the throne room, cold to the touch.',
    need: { boss: 1 }, reward: { coins: 150, xp: { hero: 500 } }, desc: 'Defeat Captain Rattlebones in Haunted Hollow (north).',
  },
  st_socket: {
    story: true, chapter: 'Chapter 1', name: 'The Empty Socket', giver: 'king', after: ['st_crags', 'st_glimmer', 'st_hollow'],
    intro: `All four shards sit in the Heartstone, but look: there is a hole right in its heart, where the core should be. Old Fenwick says a powder of ground bones can show whose hands last touched it. Bring me 6 bones from the skeletons and we shall see.`,
    ready: 'Fenwick sprinkles the powder... and the throne room glows! Scratch marks, all around the socket, from the INSIDE. Someone in this very room pried the core loose on purpose. And look: a footprint from a very shiny boot.',
    done: 'Someone close to the throne cracked the Heartstone. Until we know who, the core is lost. A cold wind blows from the north. Take the ship at the lake pier to Frostwhisker Peaks.',
    need: { bones: 6 }, reward: { coins: 250, xp: { hero: 1200 } }, desc: 'Defeat skeletons for bones (the camp south-west of the village), then bring King Jerrold 6 bones.',
  },
  // Chapter 2: a new land. Sail from the pier on the village lake to Frostwhisker Peaks.
  st_frost1: {
    story: true, chapter: 'Chapter 2', name: 'The Frozen North', giver: 'elder', after: ['st_socket'], land: 'frost',
    intro: 'Brr! You came all the way from Jerry Valley? Then you felt it too: the cold that crept south the night your Heartstone cracked. Queen Frostwhisker has woken up in her Ice Palace, and her frost skeletons are everywhere. Clear a few of them out of our woods and hills, and then we can talk about the Queen.',
    ready: 'You fought them off! Snowdrop has not been this brave in years. Come, warm your hands, and I will tell you about the Queen.', done: 'Snowdrop is safer thanks to you. The Queen still sits in her Ice Palace to the north.',
    need: { kills: 6 }, reward: { coins: 300, xp: { hero: 2500 } }, desc: 'Defeat 6 frost monsters in Frostwhisker Peaks.',
  },
  st_grumble: {
    story: true, chapter: 'Chapter 2', name: 'The Ogre of the Pass', giver: 'elder', after: ['st_frost1'], bossType: 'boss_grumble', land: 'frost',
    intro: 'The path to the Ice Palace is blocked by Grumblefrost, a snow ogre the size of a house. He rolls snowballs bigger than my cottage. When you see the long line on the ground, get out of its way! And when his axe sticks in the ice, hit him hard.',
    ready: 'Grumblefrost is snoring in a snowdrift! The pass is open.', done: 'The pass to the palace is clear, thanks to you.',
    need: { boss: 1 }, reward: { coins: 600, xp: { hero: 6000 } }, desc: 'Defeat Grumblefrost at Ogre\'s Pass (north-west of Snowdrop).',
  },
  st_twins: {
    story: true, chapter: 'Chapter 2', name: 'The Avalanche Twins', giver: 'elder', after: ['st_grumble'], bossType: 'boss_twin_a', land: 'frost',
    intro: 'Hail and Sleet, the Avalanche Twins, guard Twins\' Ridge for the Queen. They share one strength between them: hurt one and the other gets furious. Bring a friend if you can, one for each twin!',
    ready: 'Both twins beaten at once! The snowmen are cheering. Well, they would be, if they could move.', done: 'Twins\' Ridge is quiet again.',
    need: { boss: 1 }, reward: { coins: 700, xp: { hero: 7000 } }, desc: 'Defeat both Avalanche Twins on Twins\' Ridge (north-east).',
  },
  st_frost_boss: {
    story: true, chapter: 'Chapter 2', name: 'The Ice Queen', giver: 'elder', after: ['st_twins'], bossType: 'boss_frost', land: 'frost',
    intro: 'Queen Frostwhisker wants every land frozen solid, yours included. She thinks the cracked Heartstone means nobody can stop her. Her Ice Palace is straight north up the snowy path. Watch for her icy blasts, and when the ground glows, move!',
    ready: 'The Queen is beaten and the snow is just snow again! You are a hero of the north as well as the valley.', done: 'Frostwhisker Peaks is free. The Queen sulks in her palace, much less frosty.',
    need: { boss: 1 }, reward: { coins: 800, xp: { hero: 8000 } }, desc: 'Defeat Queen Frostwhisker in the Ice Palace (north).',
  },
  st_thaw: {
    story: true, chapter: 'Chapter 2', name: 'Thaw', giver: 'elder', after: ['st_frost_boss'], land: 'frost', onStart: () => startThaw(),
    intro: 'Oh dear, oh dear. The Queen was right: her cold was holding the darkness back. The Wardstone of the North is cracking, and shadow wolves are coming for it. She will re-freeze it, but she needs time. Go to the palace and hold them off!',
    ready: 'The Wardstone is frozen solid again! The Queen sends her thanks... and a warning. A man in VERY shiny armour came to her palace last month, asking all about Wardstones.',
    done: 'The north is safe. But who was the shiny man? Captain Barnaby can sail you south to Gobbler Marsh for Chapter 3.',
    need: { kills: 12 }, reward: { coins: 1200, xp: { hero: 12000 } }, desc: 'Defend the Wardstone at the Ice Palace: defeat 12 shadow wolves or frost monsters.',
  },
  // Chapter 3: Gobbler Marsh. Captain Barnaby sails there once the north is safe.
  st_marsh1: {
    story: true, chapter: 'Chapter 3', name: 'Welcome to the Murk', giver: 'croakley', after: ['st_thaw'], land: 'marsh',
    intro: 'Ribbit! Oh! Sorry, a visitor. I am Mayor Croakley of Lilypad Landing. Things keep VANISHING here: boots, boats, a whole bridge last Tuesday. Something is eating the marsh. And now slimes and bats are everywhere. Thin them out for us, would you?',
    ready: 'The bog is a bit less bitey already! Now, about those vanishing bridges...', done: 'Lilypad Landing breathes easier, thanks to you.',
    need: { kills: 8 }, reward: { coins: 1500, xp: { hero: 20000 } }, desc: 'Defeat 8 monsters in Gobbler Marsh.',
  },
  st_mire: {
    story: true, chapter: 'Chapter 3', name: 'Mother Mire', giver: 'croakley', after: ['st_marsh1'], bossType: 'boss_mire', land: 'marsh',
    intro: 'Mother Mire, the bog witch of Mire Hollow, says she is guarding the Marsh Wardstone from "the Gobbler". But her cauldron bubbles all night, and things vanish whenever it does. Go and ask her some questions. Politely! With your sword out.',
    ready: 'So she was FEEDING the Gobbler? For a promise of being young again? Oh, that is dreadful. And very on-brand for a witch.', done: 'Mire Hollow is quiet. The cauldron has gone cold.',
    need: { boss: 1 }, reward: { coins: 2500, xp: { hero: 30000 } }, desc: 'Defeat Mother Mire in Mire Hollow (west).',
  },
  st_sogg: {
    story: true, chapter: 'Chapter 3', name: 'The Sunken Knight', giver: 'croakley', after: ['st_mire'], bossType: 'boss_sogg', land: 'marsh',
    intro: 'A knight has risen out of the Sunken Ruins! Rusty, soggy and VERY cross. Mother Mire must have woken him. He has been underwater for a hundred years, so he might know where the Wardstone went. Beat some sense into him!',
    ready: 'Sir Soggington says the Wardstone is in the Gobbler\'s BELLY? Well, that explains the burping.', done: 'Sir Soggington dries out by the well now, teaching sword drills to the tadpoles.',
    need: { boss: 1 }, reward: { coins: 2800, xp: { hero: 34000 } }, desc: 'Defeat Sir Soggington in the Sunken Ruins (east).',
  },
  st_goon: {
    story: true, chapter: 'Chapter 3', name: 'Goonshoe the Bogdweller', giver: 'croakley', after: ['st_sogg'], bossType: 'boss_goon', land: 'marsh',
    intro: 'To bring the Gobbler up we need lanterns, and every drop of lantern oil in the marsh has gone to Goonshoe\'s Bog, north-east. Goonshoe is a giant. A big, sniffly giant. He cannot breathe through his nose, so he cannot smell the bog... which is why Mother Mire paid him to guard the Gobbler\'s pool. Watch out when he takes a BIG sniff: get away before he sneezes!',
    ready: 'The lantern oil! And Goonshoe says he never even LIKED guarding the pool, he just wanted somewhere quiet to blow his nose. Poor fellow.', done: 'Goonshoe has a pot of Fenwick\'s steam tea now. He can breathe through his nose for the first time in years. He cried a bit.',
    need: { boss: 1 }, reward: { coins: 2600, xp: { hero: 30000 } }, desc: "Defeat Goonshoe the Bogdweller in Goonshoe's Bog (north-east).",
  },
  st_lantern: {
    story: true, chapter: 'Chapter 3', name: 'Lantern Night', giver: 'croakley', after: ['st_goon'], land: 'marsh', onStart: () => startLanternNight(),
    intro: 'The Gobbler only comes up for light. Tonight the whole village floats lanterns! Light the five lantern posts around the marsh. Mud gloops will try to snuff you out, so be quick, and bring friends!',
    ready: 'All five lanterns are glowing! Look... out in Gobbler\'s Pool. Two big yellow eyes. It is coming up.', done: 'The lanterns still float on the pool. They look lovely, actually.',
    need: { lanterns: 5 }, reward: { coins: 2000, xp: { hero: 26000 } }, desc: 'Walk up to each of the 5 lantern posts around Gobbler Marsh to light it (orange dots on the map).',
  },
  st_gobbler: {
    story: true, chapter: 'Chapter 3', name: 'The Gobbler', giver: 'croakley', after: ['st_lantern'], bossType: 'boss_gobbler', land: 'marsh',
    intro: 'The Gobbler is awake in its pool, north of the village. It lashes with its tongue, hides under the lily pads, and if it catches you... it SWALLOWS you. If that happens, wriggle! Mash attack and it will spit you out.',
    ready: 'You beat the Gobbler! And it coughed up the Wardstone... but look. It has split in two.', done: 'The Gobbler sulks at the bottom of its pool. It has gone vegetarian.',
    need: { boss: 1 }, reward: { coins: 4000, xp: { hero: 50000 } }, desc: "Defeat the Gobbler in Gobbler's Pool (north).",
  },
  st_choice: {
    story: true, chapter: 'Chapter 3', name: 'Light or Dark', giver: 'croakley', after: ['st_gobbler'], land: 'marsh', onStart: () => openPathChoice(),
    intro: 'The Marsh Wardstone has split into a black half and a white half. They hum when you come near. Mother Mire says whoever touches them first takes in their power. Dark, light... or neither. Choose carefully, hero. (The King\'s wizard can undo it later, for a price.)',
    ready: 'It is done. The halves have gone quiet. You feel... different.', done: 'You made your choice at the Marsh Wardstone.',
    need: { choice: 1 }, reward: { coins: 3000, xp: { hero: 30000 } }, desc: 'Touch the Wardstone halves and choose: Vampire, Angel or Human. (Talk to Mayor Croakley.)',
  },
  // Chapter 4: Brassbolt Sands. Captain Barnaby sails there once you have chosen your path.
  st_sand1: {
    story: true, chapter: 'Chapter 4', name: 'Sand in Everything', giver: 'tinkerwell', after: ['st_choice'], land: 'sands',
    intro: 'Ah! A visitor! Mind the gears. I am Professor Tinkerwell, last engineer of old Brassbolt. Under this sand sleeps a whole clockwork kingdom, and something is WINDING IT BACK UP. Clockwork soldiers marching about, sand gloops in my socks... Clear some out so I can think!',
    ready: 'Splendid! Those soldiers had fresh oil in their joints. Someone is maintaining them. Someone with very shiny taste.', done: 'Oasis Rest can hear itself think again.',
    need: { kills: 10 }, reward: { coins: 5000, xp: { hero: 45000 } }, desc: 'Defeat 10 monsters in Brassbolt Sands.',
  },
  st_sphinx: {
    story: true, chapter: 'Chapter 4', name: 'The Sphinx Engine', giver: 'tinkerwell', after: ['st_sand1'], land: 'sands',
    intro: 'The Sphinx Engine guards the old kingdom\'s memory. It knows where the Desert Wardstone went, but it only talks to people who answer its riddles. Three right answers. Wrong answers make it... cross. Its voicebox, Cogsworth, stands between its paws.',
    ready: 'Three riddles! You clever thing. And it said the Wardstone was taken to power "the Colossus"? Oh no. Oh no no no.', done: 'The Sphinx Engine purrs when you walk past now.',
    need: { riddles: 3 }, reward: { coins: 4000, xp: { hero: 40000 } }, desc: 'Answer 3 riddles at the Sphinx Engine (west). Talk to Cogsworth.',
  },
  st_storm: {
    story: true, chapter: 'Chapter 4', name: 'Sandstorm', giver: 'tinkerwell', after: ['st_sphinx'], land: 'sands', onStart: () => startSandstorm(),
    intro: 'A SANDSTORM! And my supply caravan was out in it! Four crates of parts are scattered across the dunes. I need them to build something that can stop the Colossus. Find them before the dust bats do. Stick together out there!',
    ready: 'All four crates! Gears, springs, a lens, and... a very fancy invitation with a gold seal? "To Sir Percival Pompington, from His Darkness." Uh oh.', done: 'The storm has passed. The dunes are all different shapes now.',
    need: { crates: 4 }, reward: { coins: 4500, xp: { hero: 42000 } }, desc: 'Find the 4 lost caravan crates in the sandstorm.',
  },
  st_pomp: {
    story: true, chapter: 'Chapter 4', name: 'The Shiny Traitor', giver: 'tinkerwell', after: ['st_storm'], bossType: 'boss_pomp', land: 'sands',
    intro: 'Pompington is working for the Dark King! He has stolen my battle-suit from Rustwind Yard: rockets, a big sword, the lot. He was promised "glory beyond measure". Go and get my suit back. Try not to dent it. Actually, dent it as much as you like.',
    ready: 'He cried? In the suit? Oh dear. Well, he says the Dark King promised to make him famous, then sent him a letter calling him "the shiny one" and never wrote again. Poor silly man.', done: 'Pompington is polishing pots at Oasis Rest to say sorry. Slowly.',
    need: { boss: 1 }, reward: { coins: 7000, xp: { hero: 60000 } }, desc: 'Defeat Sir Percival Pompington in Rustwind Yard (east).',
  },
  st_colossus: {
    story: true, chapter: 'Chapter 4', name: 'The Brassbolt Colossus', giver: 'tinkerwell', after: ['st_pomp'], bossType: 'boss_colossus', land: 'sands',
    intro: 'The Colossus is awake in its plaza, north of here, with the Wardstone ticking in its chest. Watch its fists: when one gets stuck in the ground, a gear pops loose. Hit it there! When its knees glow, JUMP its laser, or stand on a glowing pressure plate to short it out. At the end its core opens. That is your moment!',
    ready: 'You did it! The Colossus is down and the Wardstone is safe. But... why is the sky going dark over the dunes?', done: 'The Colossus sits quietly in its plaza. Children climb on it now.',
    need: { boss: 1 }, reward: { coins: 10000, xp: { hero: 90000 } }, desc: 'Defeat the Brassbolt Colossus in Colossus Plaza (north).',
  },
  st_castle: {
    story: true, chapter: 'Chapter 4', name: 'The Floating Castle', giver: 'tinkerwell', after: ['st_colossus'], land: 'sands',
    intro: 'Something huge is rising behind the plaza. Go to the lookout on the north road and see what it is. Take your friends. Take biscuits.',
    ready: 'A castle. Floating. With purple windows. That is HIS castle, hero. The Dark King\'s. And it is flying towards the valley.', done: 'The Floating Castle hangs in the sky. Chapter 5 is coming soon!',
    need: { castle: 1 }, reward: { coins: 6000, xp: { hero: 50000 } }, desc: 'Go to the lookout north of Oasis Rest and see what is rising.',
  },
});
// The story is split into chapters, and each new chapter takes you to a new land.
// The Prologue and Chapters 1 to 4 are playable; Chapter 5 is the plan.
const CHAPTERS = [
  { id: 'pro', tag: 'Prologue', name: 'The Crack', land: 'Jerry Valley', quests: ['st_1'] },
  { id: 'c1', tag: 'Chapter 1', name: 'The Shards', land: 'Jerry Valley', quests: ['st_dragon', 'st_crags', 'st_glimmer', 'st_hollow', 'st_socket'] },
  { id: 'c2', tag: 'Chapter 2', name: 'The Frozen North', land: 'Frostwhisker Peaks', quests: ['st_frost1', 'st_grumble', 'st_twins', 'st_frost_boss', 'st_thaw'] },
  { id: 'c3', tag: 'Chapter 3', name: 'The Hungry Swamp', land: 'Gobbler Marsh', quests: ['st_marsh1', 'st_mire', 'st_sogg', 'st_goon', 'st_lantern', 'st_gobbler', 'st_choice'] },
  { id: 'c4', tag: 'Chapter 4', name: 'The Clockwork Ruins', land: 'Brassbolt Sands', quests: ['st_sand1', 'st_sphinx', 'st_storm', 'st_pomp', 'st_colossus', 'st_castle'] },
  { id: 'c5', tag: 'Chapter 5', name: 'The Dark King', land: 'The Floating Castle', quests: [], soon: true },
];
function chapterNow() {
  for (const c of CHAPTERS) if (c.soon || c.quests.some((k) => !S.quests[k] || S.quests[k].state !== 'done')) return c;
  return CHAPTERS[CHAPTERS.length - 1];
}
let shownChapter = null;
function renderChapter() {
  const c = chapterNow(), el = $('pchapter'); if (!el) return;
  el.textContent = c.tag === 'Prologue' ? 'Prologue' : c.tag.replace('Chapter ', 'Ch ');
  el.title = `${c.tag}: ${c.name} (${c.land})${c.soon ? '. Coming soon!' : ''}`;
  if (shownChapter && shownChapter !== c.id) toast(c.soon ? `${c.tag}: ${c.name} is coming soon! You've finished every chapter so far.` : `${c.tag}: ${c.name} begins!`, ICONS.quests || null, true);
  shownChapter = c.id;
}
const storyOpen = (k) => (S.quests[k] && S.quests[k].state !== 'todo') || (QUESTS[k].after || []).every((a) => S.quests[a] && S.quests[a].state === 'done');
const storyStep = () => Object.keys(QUESTS).filter((k) => QUESTS[k].story && storyOpen(k) && S.quests[k].state !== 'done');

// ---------- saved state ----------
const SAVE_KEY = 'jerryquest_save_v1';
const fresh = () => ({
  started: false, name: '', bank: 0, xp: Object.fromEntries(SKILLS.map(([k]) => [k, 0])), inv: {}, coins: 0,
  hero: { xp: 0, alloc: { atk: 0, def: 0, hp: 0, mag: 0 } }, perks: {}, v80: 1,
  quests: Object.fromEntries(Object.keys(QUESTS).map((k) => [k, { state: 'todo', kills: 0 }])),
  hp: 56, pos: [0, 6], preset: 'day',
  look: { outfit: 'none', trim: 'none', hat: false, cape: true, hair: 'swept', hairLen: 'short', hairCol: 'chestnut', skin: 'peach', eyes: 'brown', eyeStyle: 'round', head: 'big', ears: 'human', sex: 'm', mouth: 'smile', mark: 'none', beard: 'none' },
  owned: ['k_sword', 'sh_badge', 'ar_cloth'], equip: { weapon: 'k_sword', shield: 'sh_badge', armour: 'ar_cloth' },
});
let S = fresh();
const LOOK0 = fresh().look; // v93: the starting look, made once (peers fill gaps in their look from it)
// ---------- character slots ----------
// An account keeps up to three heroes. The cloud save holds { v: 2, cur, slots: [...] };
// an older single save simply becomes slot 1, so nobody loses progress.
const SLOTS = 3;
let slotBox = { v: 2, cur: 0, slots: Array(SLOTS).fill(null) };
function setSlotBox(d) {
  if (d && d.v === 2 && Array.isArray(d.slots)) slotBox = { v: 2, cur: Math.min(SLOTS - 1, d.cur || 0), slots: [...d.slots, ...Array(SLOTS).fill(null)].slice(0, SLOTS) };
  else slotBox = { v: 2, cur: 0, slots: [d && d.started ? d : null, null, null] };
}
// a quick look at a slot without switching to it
function slotInfo(d) {
  if (!d || !d.started) return null;
  const keep = S; parseSave(JSON.parse(JSON.stringify(d)));
  const info = { lvl: heroLvl(), ch: chapterNow(), coins: (S.coins || 0) + (S.bank || 0), look: S.look };
  S = keep; return info;
}
function loadSave() {
  try {
    const raw = localStorage.getItem(SAVE_KEY);
    if (raw) return parseSave(JSON.parse(raw));
  } catch (e) { /* storage unavailable */ }
  return false;
}
// turns saved data (from this browser or the cloud) into the game state
function parseSave(d) {
  {
    if (d) {
      const f = fresh();
      // older saves had classes and Melee/Magic/Ranged skills: fold that into the hero
      if (d.cls && !d.hero) {
        const old = d.xp || {};
        d.hero = { xp: (old.melee || 0) + (old.magic || 0) + (old.ranged || 0), alloc: { atk: 0, def: 0, hp: 0, mag: 0 } };
        d.equip = { weapon: (d.equip && d.equip[d.cls]) || 'k_sword', shield: 'sh_badge', armour: 'ar_cloth' };
        d.started = true;
      }
      S = { ...f, ...d, xp: { ...f.xp, ...d.xp }, hero: { ...f.hero, ...d.hero, alloc: { ...f.hero.alloc, ...(d.hero || {}).alloc } }, quests: { ...f.quests, ...d.quests }, look: { ...f.look, ...d.look }, equip: { ...f.equip, ...d.equip }, owned: [...new Set([...f.owned, ...(d.owned || [])])] };
      for (const k of Object.keys(S.xp)) if (!SKILL_NAME[k]) delete S.xp[k];
      // v85: rested bonus. Time away fills a pool of bonus XP (about a quarter of a level per 8 hours, up to 1.5 levels)
      // that doubles the XP from monsters until it's used up.
      if (d.seenAt && S.started) {
        const hrs = (Date.now() - d.seenAt) / 3.6e6, span = shownSpan();
        if (hrs >= 1 && span > 0) { const add = Math.round(span * 0.25 * Math.min(hrs, 48) / 8); S.rested = Math.min(Math.round(span * 1.5), (S.rested || 0) + add); S.restedNew = add; }
      }
      // v80: stats were reworked (Magic, 3 points a level, new levels), so everyone gets their points back once
      // v87: perks moved to levels 10, 25, 40, 50, then 60, 75, 90, 100 (inside levels 20, 50, 80, 100, 120...)
      if (!d.v87) { S.v87 = 1; if (S.started && S.hero.xp > 0) S.v87Note = 1; const mv = { 25: 20, 75: 80, 125: 120, 175: 180 }; for (const key of ['perks', 'perkBan']) if (S[key]) { const o = {}; for (const [k, v] of Object.entries(S[key])) o[mv[k] || k] = v; S[key] = o; } }
      if (!d.v80) { S.v80 = 1; if (Object.values(S.hero.alloc).some((v) => v > 0)) { S.hero.alloc = { atk: 0, def: 0, hp: 0, mag: 0 }; S.v80Refund = 1; } }
      S.owned = S.owned.filter((k) => GEAR[k]);
      for (const sl of ['weapon', 'shield', 'armour']) if (!GEAR[S.equip[sl]]) S.equip[sl] = f.equip[sl];
      delete S.cls;
      return true;
    }
  }
  return false;
}
function save() {
  if (!S.started || !player) return;
  S.pos = where === 'out' || LANDS[where] ? [player.root.position.x, player.root.position.z] : [INTERIORS[where].exitTo.x, INTERIORS[where].exitTo.z];
  S.land = LANDS[where] ? where : 'out';
  S.seenAt = Date.now();
  try { localStorage.setItem(SAVE_KEY, JSON.stringify(S)); } catch (e) { /* storage unavailable */ }
  if (net.on) { slotBox.slots[slotBox.cur] = S; cloudSave(slotBox, { name: heroName(), level: heroLvl(), worth: netWorth().total }); }
}
const lvl = (k) => levelOf(S.xp[k]);
// v87 (Callum: cap at 100, every 2 old levels is 1 new level): the game still counts power on the old 1-200 scale
// inside, so monsters, damage and stats are unchanged; each level you see is two old ones. heroLvl() is that inside
// power level (always even, 1 at the very start) and lvShow() turns any inside level into the one shown on screen.
const LV_CAP = 100;
const lvShow = (L) => Math.max(1, Math.ceil(L / 2));
const heroShown = () => lvShow(heroLevelOf(S.hero.xp));
const heroLvl = () => { const n = heroShown(); return n === 1 ? 1 : 2 * n; };
// the XP where a shown level starts
const shownXp = (n) => (n <= 1 ? 0 : HXT[Math.min(HERO_MAX, 2 * n - 1)]);
const shownSpan = () => { const n = heroShown(); return n >= LV_CAP ? shownXp(LV_CAP) - shownXp(LV_CAP - 1) : shownXp(n + 1) - shownXp(n); };
// a stat = 1 at level 1, +1 every level, plus whatever points you spent on it
const stat = (k) => heroLvl() * AUTO_PER_LEVEL + (S.hero.alloc[k] || 0);
const freePoints = () => (heroLvl() - 1) * FREE_PER_LEVEL - Object.values(S.hero.alloc).reduce((a, b) => a + b, 0);
// the equipped weapon, with any smith upgrades applied
const wCache = { k: '', p: -1, w: null };
// v67.3: picking an empty hotbar slot puts your weapon away; then you fight with your fists (very weak)
let unarmed = false;
const FISTS = { type: 'melee', fist: true, name: 'Bare hands', dmg: 1, reach: 2.3, cd: 0.4, price: 0 };
const W = () => {
  if (unarmed) return FISTS;
  const k = WEAPONS[S.equip.weapon] ? S.equip.weapon : 'k_sword', p = plusOf(k);
  if (!p) return WEAPONS[k];
  if (wCache.k !== k || wCache.p !== p) { const w = WEAPONS[k]; wCache.k = k; wCache.p = p; wCache.w = { ...w, dmg: upDmg(k, p), name: plusName(k) }; }
  return wCache.w;
};
const gearDef = () => ['shield', 'armour'].reduce((a, sl) => a + (ARMOUR[S.equip[sl]] ? upDef(S.equip[sl], plusOf(S.equip[sl])) : 0), 0);
const totalDef = () => stat('def') + gearDef();
// v71: fighting near a party member gives +10% damage (and +10% XP from kills)
let together = false;
// v71: pets each give one small bonus (see COS.pet)
let PETS = null;
// v74: pets level up as you fight together (to level 10), and their bonus grows by 10% of itself each level
const petLv = (id) => Math.min(10, Math.floor(Math.sqrt(((S.petXp || {})[id] || 0) / 10)));
const petBonus = (k) => { const id = S.cos && S.cos.eq && S.cos.eq.pet, P = PETS && id && PETS[id]; return P && P[k] ? P[k] * (1 + 0.1 * petLv(id)) * (perkOn('petbond') ? 1.5 : 1) : 0; };
// v74: the monster journal. Beat enough of one kind of monster to earn a hunter rank against it (+3% damage per rank)
const JOURNAL_AT = [25, 100, 500];
const journalTier = (t) => { const n = (S.journal || {})[t] || 0; return JOURNAL_AT.filter((x) => n >= x).length; };
// v72: weapon mastery. Every monster you beat with a kind of weapon (blades, bows, staffs) makes you better with that kind
const MASTERY = { melee: 'Sword', axe: 'Axe', ranged: 'Bow', magic: 'Staff' };
// which mastery a weapon trains: axes have their own since v77 (swords keep the old 'melee' count)
const mKey = (w) => (/^axe/.test(w.model || '') && w.type === 'melee' ? 'axe' : w.type);
const mIcon = (t) => (t === 'axe' ? ICONS.woodcutting : ICONS[t]);
const masteryLv = (t) => Math.min(10, Math.floor(Math.sqrt(((S.mastery || {})[t] || 0) / 8)));
// ---------- v80: perks ----------
// At shown levels 10, 25, 40, 50, 60, 75, 90 and 100 you pick one perk from three. Each tier has eight,
// and later tiers are stronger. The Point Allocation trainer can swap them for coins.
const PERK_AT = [20, 50, 80, 100, 120, 150, 180, 200]; // inside levels: shown as 10, 25, 40, 50, 60, 75, 90, 100
const PERKS = [
  { // tier 1, level 25
    lifesteal: ['Lifesteal', 'Each monster you defeat heals 3% of your max health.'],
    longdash: ['Long Dash', 'Dashes go 50% further and recharge 20% faster.'],
    thickskin: ['Thick Skin', '+10% Defense.'],
    nose: ['Treasure Nose', '+20% coins from monsters.'],
    petbond: ['Pet Bond', "Your pet's bonus is 50% stronger."],
    gatherer: ['Gatherer', '+30% Woodcutting, Mining and Fishing XP.'],
    spellweaver: ['Spellweaver', 'Spells recharge 20% faster.'],
    learner: ['Quick Learner', '+10% XP from everything.'],
  },
  { // tier 2, level 50
    secondwind: ['Second Wind', 'Once every 2 minutes, a knockout blow leaves you standing with 30% health.'],
    bloodthirst: ['Bloodthirst', 'Heal 2% of the damage you deal (1% against bosses).'],
    ironhide: ['Iron Hide', '+18% Defense.'],
    arcaneward: ['Arcane Ward', '+25% Magic defense.'],
    berserker: ['Berserker', '+20% damage while you are under half health.'],
    fortune: ['Fortune', '+35% coins from monsters.'],
    swift: ['Swift Feet', 'Move 8% faster.'],
    relentless: ['Relentless', 'A Rampage waits 9 seconds between kills instead of 6.'],
  },
  { // tier 3, level 75
    giantslayer: ['Giant Slayer', '+22% damage to bosses and Champions.'],
    bulwark: ['Bulwark', '+12% max health and +10% Defense.'],
    countermaster: ['Counter Master', 'Counters last 2.5 seconds and do triple damage.'],
    executioner: ['Executioner', '+30% damage to monsters under 30% health.'],
    chargemaster: ['Charge Master', 'Charged attacks charge 35% faster.'],
    lucky: ['Lucky Finds', 'Rare looks drop twice as often, and +20% coins.'],
    manasurge: ['Mana Surge', '+20% staff and spell damage.'],
    warpath: ['Warpath', '+12% damage and +8% XP.'],
  },
  { // tier 4, level 100 and every 25 levels after
    titan: ['Titan', '+20% max health.'],
    warlord: ['Warlord', '+18% damage.'],
    sanctuary: ['Sanctuary', '+20% Defense and +20% Magic defense.'],
    phoenix: ['Phoenix', 'Once every 3 minutes, when you are knocked out you rise again with full health.'],
    leechlord: ['Leech Lord', 'Heal 4% of the damage you deal, up to 3% of your max health each second.'],
    archmage: ['Archmage', 'Spells recharge 35% faster and hit 25% harder.'],
    golden: ['Golden Touch', '+50% coins from monsters and +20% XP.'],
    unbound: ['Unbound', 'Move 12% faster, dash 50% further, and +8% damage.'],
  },
];
const PERK_ICON = { lifesteal: 'heart', bloodthirst: 'heart', leechlord: 'heart', longdash: 'star', unbound: 'star', swift: 'star', thickskin: 'shield', ironhide: 'shield', bulwark: 'shield', sanctuary: 'shield', titan: 'heart', arcaneward: 'magic', spellweaver: 'magic', manasurge: 'magic', archmage: 'magic', nose: 'coins', fortune: 'coins', golden: 'coins', lucky: 'coins', petbond: 'star', gatherer: 'mining', learner: 'star', secondwind: 'heart', phoenix: 'heart', berserker: 'melee', giantslayer: 'melee', countermaster: 'melee', executioner: 'melee', chargemaster: 'melee', warpath: 'melee', warlord: 'melee', relentless: 'melee' };
const perkTier = (i) => PERKS[Math.min(3, i)];
const perkInfo = (id) => { for (const T of PERKS) if (T[id]) return T[id]; return null; };
const perkOn = (id) => !!S.perks && Object.values(S.perks).includes(id);
// sum of a perk-driven bonus: perkSum({ lifesteal: 0.03, bloodthirst: 0.05 })
const perkSum = (m) => { let t = 0; if (S.perks) for (const id of Object.values(S.perks)) if (m[id]) t += m[id]; return t; };
// perk picks waiting: tiers you have reached but not chosen yet
const perksDue = () => PERK_AT.map((L, i) => i).filter((i) => heroLvl() >= PERK_AT[i] && !(S.perks || {})[PERK_AT[i]]);
// the three choices offered for a tier: fixed per hero (rerolled when the trainer swaps it), never one you already have
function perkChoices(i) {
  const ban = (S.perkBan || {})[PERK_AT[i]];
  const pool = Object.keys(perkTier(i)).filter((id) => id !== ban && (!perkOn(id) || (S.perks || {})[PERK_AT[i]] === id));
  let h = ((S.perkSeed || 1) * 2654435761 + i * 40503) >>> 0;
  const out = [];
  while (out.length < 3 && pool.length) { h = (h * 1103515245 + 12345) >>> 0; out.push(pool.splice(h % pool.length, 1)[0]); }
  return out;
}
const dmgPerk = () => 1 + perkSum({ warpath: 0.12, warlord: 0.18, unbound: 0.08 }) + (perkOn('berserker') && S.hp < maxHp() * 0.5 ? 0.2 : 0);
// your power with a kind of attack: Attack for swords, axes and bows, Magic for staffs and spells
// v83.2 (Callum: rework how damage points add damage): your level gives your base power (+10% a level),
// and every point you put in Attack (or Magic) adds a clear +1% damage on top of that.
const ATK_PER_POINT = 0.01;
const lvPow = (L = heroLvl()) => 1 + ATK_MULT * L;
const ptPow = (k) => 1 + ATK_PER_POINT * (S.hero.alloc[k] || 0);
const powMult = (k) => lvPow() * ptPow(k) * renown() * (together ? 1.1 : 1) * (1 + petBonus('dmg')) * dmgPerk() * (k === 'mag' ? 1 + perkSum({ manasurge: 0.2 }) : 1);
const dmgMult = () => powMult(W().type === 'magic' ? 'mag' : 'atk') * (1 + 0.015 * masteryLv(mKey(W())));
const spellMult = () => powMult('mag') * (1 + perkSum({ archmage: 0.25 }));
// Defense: armour and your Defense stat add up; Angel path, gadgets, pets and perks multiply it.
// The share it blocks has diminishing returns and stops at 75%. defDiv() is what a hit is divided by.
const defPts = () => totalDef() * pathDef() * (1 + petBonus('def')) * (1 + perkSum({ thickskin: 0.1, ironhide: 0.18, bulwark: 0.1, sanctuary: 0.2 }));
const magPts = () => stat('mag') * (S.path === 'angel' ? 1.15 : 1) * (1 + petBonus('def')) * (1 + perkSum({ arcaneward: 0.25, sanctuary: 0.2 }));
const defBlock = () => blockPct(defPts(), heroLvl());
const magBlock = () => blockPct(magPts(), heroLvl());
const defDiv = () => 1 / (1 - defBlock());
const magDiv = () => 1 / (1 - magBlock());
const maxHp = () => Math.round((HP_BASE + HP_PER * stat('hp')) * pathHp() * renown() * (1 + petBonus('hp')) * (1 + perkSum({ bulwark: 0.12, titan: 0.2 })));
// v80: fighting monsters above your level is rough: they hit up to 60% harder, and your hits do up to half damage
const gapIn = (e) => 1 + Math.min(0.6, Math.max(0, ((e && e.T && e.T.lv) || 0) - heroLvl()) * 0.03);
const gapOut = (e) => Math.max(0.5, 1 - Math.max(0, ((e && e.T && e.T.lv) || 0) - heroLvl()) * 0.02);

// ---------- see-through silhouettes ----------
// When a tree or house hides the hero (or a boss), a soft glowing shape shows through it.
// The hero's visible pixels mark the stencil, so the glow only appears where they're actually hidden.
function markStencil(root) {
  root.traverse((o) => {
    if (!o.isMesh || !o.userData.mats || o.userData.stencilled) return;
    const m = { std: o.userData.mats.std.clone(), toon: o.userData.mats.toon.clone() };
    m.toon.onBeforeCompile = o.userData.mats.toon.onBeforeCompile;
    for (const mat of [m.std, m.toon]) { mat.stencilWrite = true; mat.stencilRef = 1; mat.stencilFunc = THREE.AlwaysStencilFunc; mat.stencilZPass = THREE.ReplaceStencilOp; }
    o.userData.stencilled = true;
    registerMesh(o, m);
  });
}
function silMat(col) {
  return new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.5, depthWrite: false, depthFunc: THREE.GreaterDepth, fog: false,
    stencilWrite: true, stencilRef: 1, stencilFunc: THREE.NotEqualStencilFunc, stencilFail: THREE.KeepStencilOp, stencilZFail: THREE.KeepStencilOp, stencilZPass: THREE.KeepStencilOp });
}
const silMats = {};
function addSilhouette(root, col) {
  markStencil(root);
  const mat = silMats[col] || (silMats[col] = silMat(col)), list = [];
  root.traverse((o) => { if (o.isMesh && o.userData.mats && !o.userData.isSil && !o.userData.hasSil) list.push(o); });
  for (const o of list) {
    o.userData.hasSil = true;
    const sil = o.isSkinnedMesh ? new THREE.SkinnedMesh(o.geometry, mat) : new THREE.Mesh(o.geometry, mat);
    sil.userData.isSil = true; sil.frustumCulled = false; sil.renderOrder = 20; sil.layers.set(1);
    // a child with no offset sits exactly on its mesh and hides with it
    o.add(sil); if (o.isSkinnedMesh) sil.bind(o.skeleton, o.bindMatrix);
  }
}

// ---------- characters ----------
class Actor {
  constructor(gltf, { hide = [], scale = 1.3 } = {}) {
    this.root = SkeletonUtils.clone(gltf.scene);
    this.root.traverse((o) => { if (hide.includes(o.name)) o.visible = false; });
    stylize(this.root);
    this.root.traverse((o) => { if (o.isMesh) o.frustumCulled = false; });
    this.root.scale.setScalar(scale);
    this.mixer = new THREE.AnimationMixer(this.root);
    this.clips = Object.fromEntries(gltf.animations.map((c) => [c.name, c]));
    this.current = null; this.name = '';
    scene.add(this.root);
    // v86.3: a one-shot move (an attack, a flinch) that ends with nothing queued after it used to leave the model in
    // its bind pose (the "T-pose"). Now anything that finishes without a follow-up eases back to idle.
    this.mixer.addEventListener('finished', (e) => {
      if (e.action !== this.current) return;
      const f = this.onFinish; this.onFinish = null;
      if (f) f();
      if (this.current === e.action && !e.action.clampWhenFinished && !e.action.isRunning() && !this.dead && this.state !== 'dead' && this.state !== 'gone') this.play(this.restClip(), { fade: 0.12 });
    });
  }
  play(name, { once = false, fade = 0.18, speed = 1, clamp = false, onFinish = null, from = 0 } = {}) {
    const clip = this.clips[name] || (this.alias && this.clips[this.alias[name]]);
    if (!clip) return 0;
    const a = this.mixer.clipAction(clip);
    if (this.current === a && !once) return clip.duration;
    a.reset(); a.setEffectiveTimeScale(speed); a.setEffectiveWeight(1);
    a.setLoop(once ? THREE.LoopOnce : THREE.LoopRepeat, Infinity);
    a.clampWhenFinished = clamp;
    a.play(); if (from) a.time = Math.min(from, clip.duration * 0.9);
    if (this.current && this.current !== a) this.current.crossFadeTo(a, fade, false);
    this.current = a; this.name = name; this.onFinish = onFinish;
    return (clip.duration - Math.min(from, clip.duration * 0.9)) / speed;
  }
  restClip() { const has = (n) => this.clips[n] || (this.alias && this.clips[this.alias[n]]); return has('Idle_Combat') && (this.state === 'chase' || this.state === 'slam') ? 'Idle_Combat' : has('Idle') ? 'Idle' : Object.keys(this.clips)[0]; }
  slot() { let s = null; this.root.traverse((o) => { if (!s && /handslotr$/i.test(o.name)) s = o; }); return s; }
  attach(obj) { const s = this.slot(); if (s) s.add(obj); return obj; }
  face(x, z) { this.root.rotation.y = Math.atan2(x - this.root.position.x, z - this.root.position.z); }
  get pos() { return this.root.position; }
}

const G = {}, lib = {};
let player = null, snowFx = null, emberFx = null;
const npcs = [];
const enemies = [];
const nodes = [];
let tool = null, rod = null, pick = null;

// ---------- boot ----------
const FILES = ['world', 'nature', 'gear', 'interior', 'dragon', 'drake', 'slime', 'bat', 'knight', 'heroine', 'mage', 'archer', 'barbarian', 'skel_warrior', 'skel_minion', 'skel_mage', 'human'];
async function main() {
  let n = 0;
  const loaded = await Promise.all(FILES.map((f) => loadModel(f).then((g) => { $('loadmsg').textContent = `${++n} of ${FILES.length} models`; $('ldfill').style.width = `${8 + 80 * n / FILES.length}%`; return g; })));
  FILES.forEach((f, i) => { G[f] = loaded[i]; });
  sbG = humanG = G.human; // v88 storybook bodies (also the /human body)
  setupEmotes();
  $('loadmsg').textContent = 'building the world'; $('ldfill').style.width = '94%'; await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
  for (const c of G.world.scene.children) lib[c.name] = c;
  for (const c of G.nature.scene.children) lib[c.name] = c; // v81 painted nature kit
  for (const c of G.gear.scene.children) lib[c.name] = c;
  for (const c of G.interior.scene.children) lib[c.name] = c;
  const before = new Set(scene.children);
  buildWorld(lib);
  buildLands();
  // the tavern door sits in front of the tavern, which moved out with the rest of the village
  buildInteriors(lib, { tavern: { outside: { x: -4.0 * VS, z: -17 * VS + 5.3 }, exitTo: { x: -4.0 * VS + 0.6, z: -17 * VS + 8.2 } } });
  groupRegions(scene.children.filter((o) => !before.has(o)));
  snowFx = makeSnow(); emberFx = makeEmbers();
  buildDoors();
  buildOccluders();
  buildChests();
  buildNodes();
  buildNpcs();
  buildEnemies();
  buildCrew();
  { // v93: the valley's flowers and grass carpet went straight onto the scene, so the whole map's worth (about 600,000
    // triangles) was drawn every frame, even in the other lands. Put them in the valley group so they are cut into
    // patches (only the ones on screen get drawn) and skipped entirely when you sail away. Looks exactly the same.
    const had = new Set(scene.children);
    buildFlowers();
    buildMeadow();
    for (const o of scene.children.filter((c) => !had.has(c))) regions.valley.attach(o);
  }
  buildTools();
  mergeStatic();
  poolLights();
  $('coinicon').src = ICONS.coins; $('hearticon').src = ICONS.heart; $('booticon').src = ICONS.boot;
  document.querySelectorAll('[data-icon]').forEach((im) => { im.src = ICONS[im.dataset.icon]; });
  const had = loadSave(); rebuildBinds();
  // entering the world, once the title screen is done
  const begin = () => {
    $('pick').hidden = true; document.body.classList.remove('titling');
    rebuildBinds(); applyTowns(); dayTick(0, true); makeGagronFriend(); makeSoggFriend(); makePompFriend();
    if (S.started) { startHero(); if (!S.name && !net.on) openCreator('new'); } else newHero();
    if (net.on) goOnline();
  };
  $('loadmsg').textContent = 'connecting to the server'; $('ldfill').style.width = '97%';
  if (net.enabled && await resume()) {
    try { const d = await loadCloud(); setSlotBox(d); S = fresh(); net.on = true; } catch (e) { console.warn(e); }
  }
  $('ldfill').style.width = '100%';
  $('loading').style.opacity = '0';
  setTimeout(() => $('loading').remove(), 700);
  { let ku = 0; try { ku = +localStorage.getItem('jq_kick') || 0; } catch (e) { /* ignore */ } if (ku > Date.now()) { kickScreen(ku); return; } }
  showTitle(had, begin);
  gfxSet(gfxMode);
  renderer.setAnimationLoop(tick);
}

// ---------- the title screen ----------
// The first thing anyone sees: the logo over the living village, with the camera drifting slowly
// around it. Sign in or make an account when online play is on, or just press Play.
const LOGO = `<svg class="crest" viewBox="0 0 120 132" aria-hidden="true">
  <defs><linearGradient id="lgG" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff1a8"/><stop offset="1" stop-color="#e8a93a"/></linearGradient>
  <linearGradient id="lgP" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#8f62d8"/><stop offset="1" stop-color="#55308f"/></linearGradient></defs>
  <path d="M60 6 L108 22 L104 70 C100 98 82 116 60 126 C38 116 20 98 16 70 L12 22 Z" fill="url(#lgG)" stroke="#4a2a17" stroke-width="5" stroke-linejoin="round"/>
  <path d="M60 17 L97 29 L94 69 C91 91 77 106 60 114 C43 106 29 91 26 69 L23 29 Z" fill="url(#lgP)" stroke="#4a2a17" stroke-width="2.5" stroke-linejoin="round"/>
  <g stroke="#4a2a17" stroke-width="3" stroke-linejoin="round" stroke-linecap="round">
    <path d="M40 92 L76 40 L82 36 L80 43 L44 95 Z" fill="#e9eef7"/><path d="M38 86 L48 96" fill="none"/><path d="M36 99 L41 94" fill="none"/>
    <path d="M80 92 L44 40 L38 36 L40 43 L76 95 Z" fill="#e9eef7"/><path d="M82 86 L72 96" fill="none"/><path d="M84 99 L79 94" fill="none"/>
    <path d="M60 46 L64.5 56 L75 56.5 L67 63 L70 73.5 L60 67.5 L50 73.5 L53 63 L45 56.5 L55.5 56 Z" fill="#ffd84a"/>
  </g>
</svg>`;
function titleShell(inner) {
  const pick = $('pick');
  pick.innerHTML = `<div class="title">
    <div class="logo">${LOGO}<h1 aria-label="JerryQuest"><span>Jerry</span><span>Quest</span></h1><p class="ribbon"><span>A storybook adventure with friends</span></p></div>
    <div class="tcard panel">${inner}</div>
    <p class="tfeat"><span>4 lands to explore</span><span>Free towns, be mayor</span><span>Play with friends</span></p>
    <p class="tfoot"><span class="srv ${net.enabled ? 'on' : ''}">${net.enabled ? 'Server online' : 'Server offline'}</span><span>Free art by KayKit and Quaternius</span><button id="t-music" class="linky" type="button">Music: tap anywhere</button></p>
  </div>`;
  pick.hidden = false; document.body.classList.add('titling');
  $('t-music').onclick = () => { unlockAudio(); $('t-music').textContent = 'Music on'; };
}
// Everyone plays on the one shared server. (Add ?dev to the address to test without it.)
const DEV = /[?&]dev\b/.test(location.search);
function showTitle(had, begin) {
  if (net.configured && !net.enabled && !DEV) return showNoServer();
  if (net.enabled && !net.on) return showAccount(had, begin);
  if (net.on) return showSlots(begin);
  if (!S.started) return showPick(begin);
  const l = heroLvl();
  titleShell(`<h2>Welcome back, ${heroName()}!</h2>
    <p class="tsub">Level ${lvShow(l)} · ${chapterNow().tag}: ${chapterNow().name}</p>
    <button id="t-play" class="primary big" type="button">Play</button>
    ${net.on ? '<button id="t-switch" class="linky" type="button">Not you? Log out</button>' : '<button id="t-new" class="linky" type="button">Start a new hero</button>'}`);
  $('t-play').onclick = () => { unlockAudio(); begin(); };
  if ($('t-switch')) $('t-switch').onclick = async () => { resetting = true; await signOut(); location.reload(); };
  if ($('t-new')) $('t-new').onclick = () => {
    const b = $('t-new');
    if (!b.dataset.sure) { b.dataset.sure = '1'; b.textContent = 'Tap again to erase this hero and start fresh'; return; }
    S = fresh(); showPick(begin);
  };
}
function showAccount(had, begin) {
  titleShell(`<div class="ttabs" role="tablist"><button id="tab-in" role="tab" aria-selected="true" type="button">Log in</button><button id="tab-new" role="tab" aria-selected="false" type="button">New account</button></div>
    <form id="acct" class="acct" autocomplete="on">
      <label>Username<input id="a-name" name="username" autocomplete="username" maxlength="16" required spellcheck="false" placeholder="3 to 16 letters or numbers"></label>
      <label>Password<input id="a-pass" name="password" type="password" autocomplete="current-password" minlength="6" required placeholder="At least 6 characters"></label>
      <p class="acct-msg" id="a-msg" role="status"></p>
      <button class="primary big" id="a-go" type="submit">Log in</button>
    </form>
`);
  let create = false;
  const setTab = (c) => {
    create = c; $('tab-in').setAttribute('aria-selected', String(!c)); $('tab-new').setAttribute('aria-selected', String(c));
    $('a-go').textContent = c ? 'Make my account' : 'Log in';
    $('a-pass').autocomplete = c ? 'new-password' : 'current-password';
    $('a-msg').textContent = c ? 'Your username is your hero name. Pick a good one!' : ''; $('a-msg').classList.remove('bad');
  };
  $('tab-in').onclick = () => setTab(false); $('tab-new').onclick = () => setTab(true);
  const busy = (on) => { for (const b of $('pick').querySelectorAll('button, input')) b.disabled = on; };
  $('acct').addEventListener('submit', async (ev) => {
    ev.preventDefault(); unlockAudio();
    const msg = $('a-msg'); msg.textContent = create ? 'Making your account...' : 'Logging in...'; msg.classList.remove('bad');
    busy(true);
    const r = await signIn($('a-name').value, $('a-pass').value, create);
    if (r.error) { msg.textContent = r.error; msg.classList.add('bad'); busy(false); return; }
    let d = null;
    try { d = await loadCloud(); } catch (e) { msg.textContent = `Logged in, but your save could not load. (${(e && (e.message || e.code)) || 'unknown error'})`; msg.classList.add('bad'); busy(false); return; }
    if (d) setSlotBox(d);
    else setSlotBox(create && had ? S : null); // a hero already saved in this browser moves into a brand new account
    S = fresh();
    net.on = true;
    showSlots(begin);
  });
}
// pick which of your heroes to play, or start a fresh one in an empty slot
function showSlots(begin) {
  const card = (d, i) => {
    const inf = slotInfo(d);
    if (!inf) return `<div class="slotcard empty"><b>Slot ${i + 1}</b><span>Empty</span><button class="primary" data-slot="${i}" type="button">New hero</button></div>`;
    return `<div class="slotcard"><img src="${portrait(inf.look)}" alt=""><b>Slot ${i + 1} · Level ${lvShow(inf.lvl)}</b><span>${inf.ch.tag}: ${inf.ch.name}</span><small>${fmt(inf.coins)} coins</small>
      <button class="primary" data-slot="${i}" type="button">Play</button><button class="linky" data-erase="${i}" type="button">Erase</button></div>`;
  };
  titleShell(`<h2>Choose your hero</h2><p class="tsub">Logged in as ${esc(net.user ? net.user.name : '')}. Each slot is its own adventure.</p>
    <div class="slots">${slotBox.slots.map(card).join('')}</div>
    <button id="t-switch" class="linky" type="button">Not you? Log out</button>`);
  $('pick').querySelectorAll('[data-slot]').forEach((b) => { b.onclick = () => {
    unlockAudio(); const i = +b.dataset.slot; slotBox.cur = i;
    if (slotBox.slots[i] && slotBox.slots[i].started) parseSave(JSON.parse(JSON.stringify(slotBox.slots[i]))); else { S = fresh(); S.started = false; }
    try { localStorage.setItem(SAVE_KEY, JSON.stringify(S)); } catch (e) { /* ignore */ }
    begin();
  }; });
  $('pick').querySelectorAll('[data-erase]').forEach((b) => { b.onclick = () => {
    if (!b.dataset.sure) { b.dataset.sure = '1'; b.textContent = 'Tap again to erase this hero for good'; return; }
    const i = +b.dataset.erase; slotBox.slots[i] = null;
    const other = slotBox.slots.find((x) => x && x.started);
    cloudSave(slotBox, { name: net.user.name, level: other ? heroLevelOf(other.hero.xp) : 1, worth: 0 }, true);
    showSlots(begin);
  }; });
  $('t-switch').onclick = async () => { resetting = true; await signOut(); try { localStorage.removeItem(SAVE_KEY); } catch (e) { /* ignore */ } location.reload(); };
}
function showNoServer() {
  titleShell(`<h2>Can't reach the game server</h2>
    <p class="tsub">JerryQuest is played online with everyone together. Check your internet connection, then try again.</p>
    <button id="t-retry" class="primary big" type="button">Try again</button>`);
  $('t-retry').onclick = () => location.reload();
}
// a brand new hero goes straight to the character creator
function newHero() {
  S.started = true; S.hp = maxHp();
  startHero(); save();
  openCreator('new');
}
function showPick(begin) {
  titleShell(`<h2>Begin your adventure</h2>
    <p class="tsub">Make your hero, then fight, chop, mine, fish and free the kingdom's towns. Level up to earn stat points and build your hero your way.</p>
    <p class="perk">${Object.values(STATS).map(([nm, ic]) => `<span class="statpill"><img src="${ICONS[ic]}" alt="">${nm}</span>`).join('')}</p>
    <button id="pick-begin" class="primary big" type="button">Play</button>`);
  $('pick-begin').onclick = () => { unlockAudio(); S.started = false; begin(); };
}
// the camera drifts slowly around the village behind the title
function titleCam() {
  const t = now * 0.045, r = camera.aspect < 1 ? 62 : 48;
  camPos.set(Math.sin(t) * r, 26, Math.cos(t) * r + 2);
  camera.position.copy(camPos);
  camera.lookAt(0, 3, -4);
}
let profileKey = '';
function profile() { const C = cosState(), t = heroTitle(); return { sm: shrinkUntil > Date.now() ? 1 : 0, wf: wolfOn ? 1 : 0, hm: humanOn ? 1 : 0, dg: dogOn ? 1 : 0, name: heroName(), lvl: heroLvl(), look: { ...S.look, path: S.path || '', cos: { ...C.eq }, ti: t ? t.name : '', tc: t ? t.col : '' }, w: where, x: player ? player.pos.x : 0, z: player ? player.pos.z : 0 }; }
function goOnline() {
  net.onTowns = syncTowns;
  net.onPeerGone = (id) => { dropPeer(id); partyPeerGone(id); if (trade && trade.with === id) tradeClose('Your trade partner left.'); };
  net.onNet = onNet;
  setInterval(() => { if (player && !document.hidden) adminInboxTick(); }, 8000); // v93: not while the tab is hidden
  connect(profile()).then(() => { toast(`Online as ${net.user.name}. Friends who are playing show up in the world.`, ICONS.star); sys('Press Enter to chat with everyone. Type /who to see who is online and where, or /p and a name to invite a friend to your party.'); });
  save();
}

// ---------- other players ----------
const peerActors = new Map();
const PEER_HATS = ['Barbarian_Hat', 'Mage_Hat', 'Knight_Helmet'];
function makePeer(id, p) {
  const look = { ...LOOK0, ...(p.look || {}) };
  const cos = look.cos || {}, skel = isSkel(cos);
  const a = skel ? new Actor(G.skel_minion, { hide: SKEL_HIDE }) : new Actor(look.sex === 'f' ? G.heroine : G.knight, { hide: look.hat ? [] : PEER_HATS });
  if (skel) skelPaint(a, COS.outfit[cos.outfit]); else { dressNpc(a, pathLook(look, look.path)); pathDecor(a, look.path); }
  setFlair(a, { rank: rankOf(p.lvl || 1), aura: cos.aura, trail: cos.trail, hat: cos.hat, helmet: look.hat });
  if (!skel && cos.outfit && COS.outfit[cos.outfit]) { paintOutfit(a, COS.outfit[cos.outfit]); dressOutfit(a, COS.outfit[cos.outfit], look.sex === 'f' ? G.heroine : G.knight); }
  setHeroScale(a, heroScale(look));
  if (!skel) a.sbSpec = sbSpec(look, cos, null);
  if (cos.cape && COS.cape[cos.cape]) capeColour(a, COS.cape[cos.cape].col, COS.cape[cos.cape].glow);
  a.root.position.set(p.x || 0, 0, p.z || 0);
  petSet(a, cos.pet || null);
  a.play('Idle');
  const tag = document.createElement('div'); tag.className = 'herotag peer'; tag.innerHTML = '<b title="Trade or invite"></b><s class="tagbar"><u></u></s>'; document.body.appendChild(tag);
  // click a friend's name to trade with them or invite them to your party
  const nameEl = tag.querySelector('b');
  nameEl.addEventListener('pointerdown', (ev) => { ev.preventDefault(); ev.stopPropagation(); peerMenu(id, nameEl); });
  const pa = { a, tag, key: JSON.stringify(look), anim: 'Idle' };
  peerActors.set(id, pa);
  return pa;
}
function dropPeer(id) {
  const pa = peerActors.get(id);
  if (!pa) return;
  if (pa.a.flair) auraKit(pa.a, null);
  if (pa.a.wolf) wolfSet(pa.a, false);
  petSet(pa.a, null);
  if (pa.a.human) humanSet(pa.a, false);
  if (pa.a.dog) dogSet(pa.a, false);
  sbSet(pa.a, false);
  scene.remove(pa.a.root); pa.tag.remove(); peerActors.delete(id);
}
const ONE_SHOT = /Attack|Hit_|Death|Jump|Dodge|Use_Item|Interact|Cheer|Spellcast|Block/;
function peersTick(dt) {
  if (!net.on || !player) return;
  if (trade && !net.peers.has(trade.with)) tradeClose(`${trade.name} left, so the trade was cancelled. Nothing was swapped.`);
  sendPos(player.pos.x, player.pos.z, player.root.rotation.y, player.name || 'Idle', where, `${Math.max(0, Math.round(S.hp))}/${maxHp()}`);
  shrinkEase(player, shrinkUntil > Date.now(), dt);
  if (now > (peersTick.keyAt || 0)) { // v93: check for a changed look or name a few times a second, not every frame
    peersTick.keyAt = now + 0.25;
    const key = `${wolfOn ? 'w' : ''}${humanOn ? 'h' : ''}${dogOn ? 'd' : ''}${shrinkUntil > Date.now() ? 's' : ''}|${heroName()}|${heroLvl()}|${JSON.stringify(S.look)}|${S.path || ''}|${JSON.stringify(cosState().eq)}|${S.title || ''}`;
    if (key !== profileKey) { profileKey = key; updateProfile(profile()); }
  }
  for (const [id, p] of net.peers) {
    let pa = peerActors.get(id);
    // v93: only compare looks when their look actually arrives again (this built a whole new save and a long
    // string for every player, every frame)
    if (pa && pa.lookRef !== p.look) { pa.lookRef = p.look; if (pa.key !== JSON.stringify({ ...LOOK0, ...(p.look || {}) })) { dropPeer(id); pa = null; } }
    if (!pa) { pa = makePeer(id, p); pa.lookRef = p.look; }
    const here = p.where === where && !creator.open;
    pa.a.root.visible = here;
    if (pa.a.wolf) pa.a.wolf.visible = here;
    if (pa.a.human) pa.a.human.root.visible = here;
    if (pa.a.dog) pa.a.dog.root.visible = here;
    if (!here) { setShown(pa.tag, false); continue; }
    // glide towards where they are now: their last update, nudged on by how fast they were moving
    const k = Math.min(1, dt * 12), still = !/Running|Walking|Dodge|Jump/.test(p.a || '');
    const ahead = still ? 0 : Math.min(0.2, (performance.now() - (p.t || 0)) / 1000);
    const tx = p.gx + (p.vx || 0) * ahead, tz = p.gz + (p.vz || 0) * ahead;
    p.x += (tx - p.x) * k; p.z += (tz - p.z) * k;
    if (Math.hypot(tx - p.x, tz - p.z) > 12) { p.x = tx; p.z = tz; }
    pa.a.root.position.set(p.x, 0, p.z);
    let dr = (p.ry || 0) - pa.a.root.rotation.y; dr = Math.atan2(Math.sin(dr), Math.cos(dr));
    pa.a.root.rotation.y += dr * Math.min(1, dt * 14);
    if (p.a && p.a !== pa.anim) { if (/Death/.test(p.a) && !/Death/.test(pa.anim || '')) deathFx(p.x, p.z); pa.anim = p.a; pa.a.play(p.a, { once: ONE_SHOT.test(p.a), clamp: /Death/.test(p.a) }); }
    shrinkEase(pa.a, !!p.sm, dt);
    wolfSet(pa.a, !!p.wf); wolfTick(pa.a, dt, pa.anim);
    pa.a.mixer.update(dt); headPose(pa.a); petTick(pa.a, dt);
    humanSet(pa.a, !!p.hm && !p.wf && !p.dg); humanTick(pa.a, dt);
    dogSet(pa.a, !!p.dg); dogTick(pa.a, dt);
    flairTick(pa.a, dt, /Running|Walking/.test(pa.anim));
    if (pa.shimAt === undefined || now > pa.shimAt) { pa.shimAt = now + 0.1; shimmerTick(pa.a, p.look && p.look.cos); }
    const v = tmpV.set(p.x, pa.a.wolf ? 7.4 : pa.a.dog ? 3.0 : pa.a.human ? 6.4 : 0.6 + 3.8 * (pa.a.shrinkK || 1), p.z).project(camera);
    if (v.z > 1 || bossIntro) { setShown(pa.tag, false); continue; }
    setShown(pa.tag, true);
    pin(pa.tag, v);
    const txt = `${p.name || 'Friend'} · Lv ${lvShow(p.lvl || 1)}`, col = tagColour(p.lvl || 1), tt = (p.look && p.look.ti) || '';
    if (pa.tag.dataset.t !== txt + col + tt) { pa.tag.dataset.t = txt + col + tt; pa.tag.querySelector('b').textContent = txt; pa.tag.style.setProperty('--tc', col); setTagTitle(pa.tag, tt, p.look && p.look.tc); }
    // everyone's health shows under their name (they send it with their position)
    if (pa.tag.dataset.h !== (p.h || '')) { pa.tag.dataset.h = p.h || ''; tagHp(pa.tag, p.h); }
  }
}


// ---------- parties and duels ----------
// Type in chat: /p name (or /party name) to invite, /p list, /p leave. The leader also has
// /p kick name, /p damage on|off and /p disband. A party of one disbands by itself.
// Party members show on each other's map with their health, share some monster XP,
// and can't hurt each other unless the leader turns party damage on.
// Outside the villages and indoors, players level 10 and up can fight each other.
// The whole Chapter 1 starting area around Jerry Village is always safe.
const PARTY_MAX = 6, PVP_LVL = 20; // inside level (shown level 10)
const esc = (t) => String(t).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
let party = null; // { leader, members: [{ id, name }], dmg }
const invites = new Map(); // id we invited -> time
const joinAsked = new Map(); // leaders whose invite we accepted -> time
const myId = () => (net.user ? net.user.id : 'me');
const sys = (t) => chatLine('', t, 'sys');
const inParty = (id) => !!party && party.members.some((m) => m.id === id);
const peerByName = (n) => { n = String(n || '').trim().toLowerCase(); for (const [id, p] of net.peers) if ((p.name || '').toLowerCase() === n) return [id, p]; return null; };
function partyPush() { if (party && party.leader === myId()) sendNet('ps', { party }); renderParty(); }
function partySet(p, why) {
  const was = party; party = p;
  if (!p && was && why) { sys(why); toast(why, ICONS.star); }
  renderParty();
}
// /give: an admin-only command (the server decides who is an admin). Gives items, gear, cosmetics or coins.
// ---------- admin commands ----------
// Only accounts in the server's admins table can use these. Giving to or kicking someone else goes
// through the server's admin_actions table, which only admins can write to: the other player's game
// picks the action up from there, so nobody can fake one by sending a message.
// typed amounts: "90k" = 90,000, "2.5m" = 2,500,000, "1b" = a billion; commas and spaces are ignored. NaN if it isn't a number.
const parseAmount = (t) => { const m = String(t ?? '').replace(/[,\s_]/g, '').toLowerCase().match(/^(\d+(?:\.\d+)?|\.\d+)([kmb])?$/); return m ? Math.floor(parseFloat(m[1]) * ({ k: 1e3, m: 1e6, b: 1e9 }[m[2]] || 1)) : NaN; };
const ADMIN_HELP = 'Admin: /give [player] thing [amount]. Things: coins, xp (or exp), any item, gear, look or spell by name (like /give prism aura or /give Bob dark blade), or an id like outfit:id, aura:id, hat:id, cape:id, trail:id, spell:id, or "all-looks" (also "all outfits"). /give find skins (or auras, hats, capes, trails, spells, gear, items) lists names; /give find word searches. /kick player (30 seconds). /remove player thing [amount]. /look player shows their hero and bag. /og switches everyone to the classic look (or back). /shrink player makes them tiny for 30 seconds. /wolf and /unwolf turn you into a giant wolf and back. /human and /unhuman turn you into your realistic human and back. /dog player turns someone into a realistic dog (/undog player changes them back; /dog on its own does you). /azap and /agust give you Admin Zap and Admin Gust (admin only, no cooldown).';
function giveThing(what, n) {
  if (what === 'coins' || what === 'gold') { S.coins += n; refreshUI(); return `${fmt(n)} coins`; }
  if (what === 'xp' || what === 'exp') { giveHeroXp(n); return `${fmt(n)} hero XP`; }
  if (what === 'all-looks' || what === 'all-skins') { const C = cosState(); let c = 0; for (const [slot, list] of Object.entries(COS)) for (const k of Object.keys(list)) if (!C.got[`${slot}:${k}`]) { C.got[`${slot}:${k}`] = 1; c++; } return `every look (${c} new)`; }
  if (what.includes(':')) {
    const [slot0, k] = what.split(':'), slot = { skin: 'outfit', skins: 'outfit', outfits: 'outfit', auras: 'aura', hats: 'hat' }[slot0] || slot0;
    if (slot === 'spell' && SPELLS[k]) { learnSpell(k); return `the ${SPELLS[k].name} spell`; }
    if (COS[slot] && COS[slot][k]) { cosState().got[`${slot}:${k}`] = 1; return `${COS[slot][k].name} (wear it from the Bag, Style tab)`; }
    return null;
  }
  if (GEAR[what]) { if (!S.owned.includes(what)) S.owned.push(what); refreshUI(); renderHotbar(); return GEAR[what].name; }
  if (ITEMS[what] || FOOD[what]) { addItem(what, n); return `${n} × ${ITEMS[what] || what}`; }
  return null;
}
// the opposite of giveThing, for /remove: takes away up to n of something. Equipped gear goes back to the starter kit.
// Bag: delete things you don't want. The first press asks to make sure, so nothing goes by accident.
let delArm = null;
function delBtns(k, n) {
  if (delArm !== k) return `<button class="danger" data-del="${k}" data-n="arm">Delete</button>`;
  return `<button class="danger" data-del="${k}" data-n="1">Delete 1</button>${n > 1 ? `<button class="danger" data-del="${k}" data-n="all">Delete all ${n}</button>` : ''}<button data-del="${k}" data-n="no">Keep</button>`;
}
function removeThing(what, n) {
  if (what === 'coins') { const a = Math.min(n, S.coins); S.coins -= a; refreshUI(); return a ? `${fmt(a)} coins` : null; }
  if (what === 'xp' || what === 'all-looks') return null;
  if (what.includes(':')) {
    const [sl, k] = what.split(':');
    if (sl === 'spell') { const own = spellsOwned(); if (!own[k]) return null; delete own[k]; S.hotbar = hotbar().map((x) => (x === what ? null : x)); renderHotbar(); return `the ${SPELLS[k].name} spell`; }
    const C = cosState(); if (!C.got[what]) return null;
    delete C.got[what];
    if (C.eq[sl] === k) { const wasSkel = heroSkel(); C.eq[sl] = null; if (sl === 'outfit' && wasSkel !== heroSkel()) rebuildHero(); else { applyLook(); equipGear(); } heroFlair(); }
    return COS[sl][k].name;
  }
  if (GEAR[what]) {
    if (!S.owned.includes(what) || Object.values(STARTER).includes(what) || what === 'sh_badge') return null;
    S.owned = S.owned.filter((x) => x !== what); S.hotbar = (S.hotbar || []).map((x) => (x === what ? null : x)); if (S.plus) delete S.plus[what];
    for (const [sl, k] of Object.entries(S.equip)) if (k === what) S.equip[sl] = sl === 'weapon' ? STARTER.weapon : sl === 'armour' ? STARTER.armour : sl === 'shield' ? 'sh_badge' : null;
    equipGear(); buildGearBar(); renderHotbar(); refreshUI(); return GEAR[what].name;
  }
  if (S.inv[what] > 0) { const a = Math.min(n, S.inv[what]); takeItem(what, a); refreshUI(); return `${a} × ${ITEMS[what] || what}`; }
  return null;
}
const knownThing = (w) => ['coins', 'gold', 'xp', 'exp', 'all-looks', 'all-skins'].includes(w) || !!GEAR[w] || !!ITEMS[w] || !!FOOD[w] || (w.includes(':') && (() => { const [a0, k] = w.split(':'), sl = { skin: 'outfit', skins: 'outfit', outfits: 'outfit', auras: 'aura', hats: 'hat' }[a0] || a0; return sl === 'spell' ? !!SPELLS[k] : !!(COS[sl] && COS[sl][k]); })());
// /give understands names as well as ids: "/give prism aura", "/give dark blade", "/give Bob apple pie 5".
const normName = (t) => String(t || '').toLowerCase().replace(/['’]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
let thingIndex = null;
function thingNames() {
  if (thingIndex) return thingIndex;
  const out = []; const add = (id, ...names) => { for (const n of names) if (n) out.push([normName(n), id]); };
  add('coins', 'coins', 'coin', 'gold'); add('xp', 'xp', 'exp', 'experience'); add('all-looks', 'all looks', 'all skins', 'all cosmetics', 'all outfits', 'all outfit', 'every outfit', 'all-outfits');
  for (const [k, v] of Object.entries(ITEMS)) add(k, k, v);
  for (const [k, g] of Object.entries(GEAR)) add(k, k, g.name);
  for (const [slot, list] of Object.entries(COS)) for (const [k, c] of Object.entries(list)) {
    const nm = c.name || k, sl = slot === 'outfit' ? 'skin' : slot;
    add(`${slot}:${k}`, `${slot}:${k}`, `${sl}:${k}`, `${k} ${slot}`, `${k} ${sl}`, normName(nm).includes(slot) || normName(nm).includes(sl) ? nm : `${nm} ${slot}`, nm);
  }
  for (const [k, sp] of Object.entries(SPELLS)) add(`spell:${k}`, `spell:${k}`, `${sp.name} spell`, sp.name);
  return (thingIndex = out);
}
// returns { id } for one clear match, { many: [names] } when several fit, or {} for nothing
function findThing(text) {
  const q = normName(text); if (!q) return {};
  const all = thingNames(), ids = (f) => [...new Set(all.filter(f).map(([, id]) => id))];
  for (const f of [([n]) => n === q, ([n]) => n.startsWith(q), ([n]) => n.split(' ').some((w, i, a) => a.slice(i).join(' ').startsWith(q)), ([n]) => n.includes(q)]) {
    const hit = ids(f); if (hit.length === 1) return { id: hit[0] }; if (hit.length > 1) return { many: hit };
  }
  // forgiving: every word you typed (or a word that means the same, like dark for shadow) starts a word of the name
  const SYN = { dark: ['dark', 'shadow', 'void', 'night'], shadow: ['shadow', 'dark'], blade: ['blade', 'sword'], sword: ['sword', 'blade'], skin: ['skin', 'outfit'], outfit: ['outfit', 'skin'], heal: ['heal'], big: ['big', 'great'], fire: ['fire', 'flame', 'scorch'], ice: ['ice', 'frost'], frost: ['frost', 'ice'] };
  const qw = q.split(' '), fits = (n) => { const nw = n.split(' '); return qw.every((w) => (SYN[w] || [w]).some((a) => nw.some((x) => x.startsWith(a)))); };
  const loose = ids(([n]) => fits(n)); if (loose.length === 1) return { id: loose[0], guess: true }; if (loose.length > 1) return { many: loose };
  // still nothing: suggest the closest names (most typed words in common)
  const score = new Map(); for (const [n, id] of all) { const nw = n.split(' '); const sc = qw.filter((w) => w.length > 2 && nw.some((x) => x.startsWith(w.slice(0, 3)))).length; if (sc > (score.get(id) || 0)) score.set(id, sc); }
  const near = [...score.entries()].filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([id]) => id);
  return near.length ? { near } : {};
}
const thingLabel = (id) => { if (GEAR[id]) return GEAR[id].name; if (ITEMS[id]) return ITEMS[id]; if (id.includes(':')) { const [a, k] = id.split(':'); return a === 'spell' ? `${SPELLS[k].name} spell` : (COS[a] && COS[a][k] && COS[a][k].name) || id; } return id; };
// "/give [player] thing words [amount]": a trailing number (90k works) is the amount
function parseGive(words) {
  let n = 1; const last = words[words.length - 1];
  if (words.length > 1 && parseAmount(last) > 0) { n = Math.min(1e9, parseAmount(last)); words = words.slice(0, -1); }
  return { ...findThing(words.join(' ')), n, text: words.join(' ') };
}
// v90 (Callum): /og switches everyone's game to the classic soft storybook look, and back. The switch is kept
// in the shared towns table (a row called '_look'), so players who join later get it too.
let ogOn = false, ogLook = false;
function ogApply(on) {
  if (on === ogOn) return; ogOn = on; ogChars(on);
  if (typeof ENG.setOG === 'function') { try { ENG.setOG(on); } catch (e) { console.error(e); } }
  if (S.started) toast(on ? 'The world has gone OG: the classic look is back!' : 'The world is back to its new look.', ICONS.star);
}
async function adminOG(rest) {
  if (!(await isAdmin())) { sys(net.on ? 'Only admins can use that command.' : 'Admin commands need you to be signed in and online.'); return; }
  const w = (rest[0] || '').toLowerCase(), on = w === 'on' ? true : w === 'off' ? false : !ogOn;
  await setTown('_look', { lvl: on ? 1 : 0, mayor_id: net.user.id, mayor_name: net.user.name });
  sendNet('og', { on }); ogApply(on);
  sys(`OG look ${on ? 'on' : 'off'} for everyone.${typeof ENG.setOG === 'function' ? '' : ' (The classic look itself is still being built, so nothing changes on screen yet.)'} Type /og again to switch.`);
}
async function adminGive(rest) {
  if (!(await isAdmin())) { sys(net.on ? 'Only admins can use that command.' : 'Admin commands need you to be signed in and online.'); return; }
  let args = rest.filter(Boolean);
  if (!args.length || args[0].toLowerCase() === 'help') { sys(ADMIN_HELP); return; }
  if (args[0].toLowerCase() === 'find' || args[0].toLowerCase() === 'list') {
    // "/give find skins" (or outfits, auras, hats, capes, trails, spells, weapons) lists everything of that kind by name
    const kind = normName(args.slice(1).join(' ')), slotOf = { skin: 'outfit', skins: 'outfit', outfit: 'outfit', outfits: 'outfit', aura: 'aura', auras: 'aura', hat: 'hat', hats: 'hat', cape: 'cape', capes: 'cape', trail: 'trail', trails: 'trail', looks: '*', cosmetics: '*' };
    if (slotOf[kind]) { const sls = slotOf[kind] === '*' ? Object.keys(COS) : [slotOf[kind]]; for (const sl of sls) if (COS[sl]) sys(`${COS_SLOTS[sl] || sl}: ${Object.entries(COS[sl]).map(([k, c]) => c.name || k).join(', ')}`); sys('Give one with /give name, like /give ' + (Object.values(COS[sls[0]] || {})[0] || {}).name + '.'); return; }
    if (/^spells?$/.test(kind)) { sys(`Spells: ${Object.values(SPELLS).map((sp) => sp.name).join(', ')}`); return; }
    if (/^(weapons?|gear|armou?r)$/.test(kind)) { sys(`Gear: ${Object.values(GEAR).map((g) => g.name).join(', ')}`); return; }
    if (/^items?$/.test(kind)) { sys(`Items: ${Object.values(ITEMS).join(', ')}`); return; }
    const q = (args[1] || '').toLowerCase(), hits = [];
    for (const [k, v] of Object.entries(ITEMS)) if (k.includes(q) || String(v).toLowerCase().includes(q)) hits.push(k);
    for (const [k, g] of Object.entries(GEAR)) if (k.includes(q) || (g.name || '').toLowerCase().includes(q)) hits.push(k);
    for (const [slot, list] of Object.entries(COS)) for (const [k, c] of Object.entries(list)) if (k.includes(q) || (c.name || '').toLowerCase().includes(q)) hits.push(`${slot}:${k}`);
    for (const [k, sp] of Object.entries(SPELLS)) if (k.includes(q) || sp.name.toLowerCase().includes(q)) hits.push(`spell:${k}`);
    sys(hits.length ? `Found: ${[...new Set(hits.slice(0, 40).map(thingLabel))].join(', ')}${hits.length > 40 ? '...' : ''}` : 'Nothing found. Try /give find skins, auras, hats, capes, trails, spells, gear or items.'); return;
  }
  // "/give Bob coins 500" gives to Bob; "/give coins 500" (or "/give me ...") gives to you
  let target = null, g = null;
  const first = args[0].toLowerCase();
  if (first === 'me' || first === heroName().toLowerCase()) g = parseGive(args.slice(1));
  else {
    // "/give Bob dark wave": if the first word is a player (online, or anyone with a save), the rest is the thing
    const whole = parseGive(args);
    if (args.length > 1 && !(whole.id && !whole.guess)) {
      const peer = peerByName(args[0]);
      const t = peer ? { id: peer[0], name: peer[1].name } : await adminTarget(args[0]);
      if (t && !t.error) { target = [t.id, { name: t.name }]; g = parseGive(args.slice(1)); }
    }
    if (!g) g = whole;
  }
  if (g.many) { sys(`"${g.text}" could be: ${g.many.slice(0, 8).map(thingLabel).join(', ')}${g.many.length > 8 ? '...' : ''}. Type more of the name.`); return; }
  if (!g.id) { sys(`I don't know "${g.text}".${g.near ? ` Did you mean: ${g.near.map(thingLabel).join(', ')}?` : ' Try /give find word.'}`); return; }
  if (g.guess) sys(`Giving ${thingLabel(g.id)} (closest match to "${g.text}").`);
  const what = g.id, n = g.n;
  if (target && /^spell:/.test(what) && SPELLS[what.slice(6)] && SPELLS[what.slice(6)].admin) { sys(`${thingLabel(what)} is an admin-only item, so it can only go to you.`); return; }
  if (!target) { const got = giveThing(what, n); save(); sys(`Gave yourself ${got}.`); return; }
  const r = await adminSend(target[0], 'give', { what, n });
  sys(r.error ? `Couldn't send that: ${r.error}` : `Sent ${what === 'coins' ? `${fmt(n)} coins` : what === 'xp' ? `${fmt(n)} XP` : `${n > 1 ? `${fmt(n)} × ` : ''}${thingLabel(what)}`} to ${target[1].name}. It arrives within a few seconds.`);
}
// find a player by name: online first, otherwise their save (so /give and /remove reach them next time they play)
async function adminTarget(name) {
  const on = peerByName(name); if (on) return { id: on[0], name: on[1].name, online: true };
  const r = await adminFindPlayer(name);
  if (r.row) return { id: r.row.user_id, name: r.row.name, online: false, row: r.row };
  if (r.error) return { error: /permission|policy|denied/i.test(r.error) ? 'run admin-setup-part3.sql in Supabase first' : r.error };
  return null;
}
async function adminRemove(rest) {
  if (!(await isAdmin())) { sys(net.on ? 'Only admins can use that command.' : 'Admin commands need you to be signed in and online.'); return; }
  const args = rest.filter(Boolean);
  if (args.length < 2) { sys('Remove: /remove player thing [amount]. Example: /remove Bob dark blade'); return; }
  const t = await adminTarget(args[0]);
  if (!t || t.error) { sys(t ? `Couldn't look them up: ${t.error}` : `Nobody called "${args[0]}" has played yet. Try /who.`); return; }
  const g = parseGive(args.slice(1));
  if (g.many) { sys(`"${g.text}" could be: ${g.many.slice(0, 8).map(thingLabel).join(', ')}. Type more of the name.`); return; }
  if (!g.id) { sys(`I don't know "${g.text}".${g.near ? ` Did you mean: ${g.near.map(thingLabel).join(', ')}?` : ' Try /give find word.'}`); return; }
  const r = await adminSend(t.id, 'remove', { what: g.id, n: g.n });
  sys(r.error ? `Couldn't send that: ${r.error}` : `Removing ${g.n > 1 ? `${fmt(g.n)} × ` : ''}${thingLabel(g.id)} from ${t.name}${t.online ? '. It happens within a few seconds.' : ". They're offline, so it happens next time they play."}`);
}
// /look player: their hero, gold, gear, looks and bag, from their latest save
async function adminLook(rest) {
  if (!(await isAdmin())) { sys(net.on ? 'Only admins can use that command.' : 'Admin commands need you to be signed in and online.'); return; }
  const nm = rest.filter(Boolean).join(' ');
  if (!nm) { sys('Look: /look player'); return; }
  const on = peerByName(nm), r = await adminFindPlayer(on ? on[1].name : nm);
  if (r.error) { sys(/permission|policy|denied/i.test(r.error) ? 'Run admin-setup-part3.sql in Supabase first, then try again.' : `Couldn't look them up: ${r.error}`); return; }
  if (!r.row) { sys(`Nobody called "${nm}" has a save yet.`); return; }
  showLook(r.row, !!on);
}
function showLook(row, online) {
  const box = row.data || {}, P = box.slots ? box.slots[box.cur || 0] || {} : box;
  const inv = P.inv || {}, owned = P.owned || [], eq = P.equip || {}, cos = P.cos || { got: {}, eq: {} }, spells = Object.keys(P.spells || {}).filter((k) => SPELLS[k]);
  const gearChip = (k) => { const g = GEAR[k]; if (!g) return ''; const ri = gearRarIx(g); return `<span class="lk-chip" style="--rc:${RARITY[ri].col}"><img src="${gearIcon(g)}" alt="">${esc(g.name)}${P.plus && P.plus[k] ? ` +${P.plus[k]}` : ''}</span>`; };
  const cosNames = Object.entries(cos.eq || {}).filter(([sl, k]) => k && COS[sl] && COS[sl][k]).map(([sl, k]) => `<span class="lk-chip" style="--rc:${RARITY[COS[sl][k].r || 0].col}">${COS_SLOTS[sl]}: ${esc(COS[sl][k].name)}</span>`).join('');
  const bag = Object.entries(inv).filter(([, n]) => n > 0).map(([k, n]) => `<span class="lk-item" title="${esc(ITEMS[k] || k)}"><img src="${ICONS[k] || ICONS.star}" alt=""><b>${fmt(n)}</b><small>${esc(ITEMS[k] || k)}</small></span>`).join('');
  const spare = owned.filter((k) => GEAR[k] && !Object.values(eq).includes(k)).map(gearChip).join('');
  const gotLooks = Object.keys(cos.got || {}).length;
  const seen = Math.max(0, Math.round((Date.now() - new Date(row.updated_at).getTime()) / 60000));
  const el = document.createElement('div'); el.className = 'overlay lookov';
  el.innerHTML = `<div class="panel lookpanel">
    <button class="sh-x" aria-label="Close">✕</button>
    <div class="lk-head"><img class="lk-face" src="${P.look ? portrait(P.look) : ''}" alt="">
      <div><h3>${esc(row.name)}</h3><p>Level ${lvShow(row.level || 1)} · ${online ? '<b class="lk-on">Online now</b>' : `last saved ${seen < 2 ? 'just now' : seen < 120 ? `${seen} minutes ago` : `${Math.round(seen / 60)} hours ago`}`}</p>
      <div class="lk-money"><span><img src="${ICONS.coins}" alt="">${fmt(P.coins || 0)} carried</span><span><img src="${ICONS.chest}" alt="">${fmt(P.bank || 0)} banked</span><span>Net worth ${fmt(row.net_worth || 0)}</span></div></div></div>
    <h4>Wearing</h4><div class="lk-row">${['weapon', 'shield', 'armour', 'gadget'].map((sl) => gearChip(eq[sl])).join('') || '<small>Nothing</small>'}${cosNames}</div>
    <h4>Bag</h4><div class="lk-bag">${bag || '<small>Empty</small>'}</div>
    <h4>Spare gear</h4><div class="lk-row">${spare || '<small>None</small>'}</div>
    <h4>Spells and looks</h4><div class="lk-row">${spells.map((k) => `<span class="lk-chip" style="--rc:${RARITY[SPELLS[k].r].col}">${SPELLS[k].name}</span>`).join('') || '<small>No spells</small>'}<small>${gotLooks} looks collected</small></div>
    <p class="hint">Take something back with /remove ${esc(row.name)} name. This is their last save, so it can be a few seconds behind.</p></div>`;
  document.body.appendChild(el);
  const close = () => el.remove();
  el.querySelector('.sh-x').onclick = close; el.onclick = (e) => { if (e.target === el) close(); };
  addEventListener('keydown', function esc2(e) { if (e.key === 'Escape') { close(); removeEventListener('keydown', esc2); } });
}
async function adminShrink(rest) {
  if (!(await isAdmin())) { sys(net.on ? 'Only admins can use that command.' : 'Admin commands need you to be signed in and online.'); return; }
  const nm = rest.filter(Boolean).join(' ');
  if (!nm) { sys('Shrink: /shrink player'); return; }
  if (nm.toLowerCase() === 'me' || nm.toLowerCase() === heroName().toLowerCase()) { shrinkMe(30); sys('You shrank yourself for 30 seconds.'); return; }
  const t = peerByName(nm);
  if (!t) { sys(`Nobody called "${nm}" is online. Try /who.`); return; }
  const r = await adminSend(t[0], 'shrink', { secs: 30 });
  sys(r.error ? `Couldn't shrink them: ${r.error}` : `${t[1].name} shrinks for 30 seconds!`);
}
function shrinkMe(secs) {
  shrinkUntil = Date.now() + secs * 1000; profileKey = '';
  burst(player.pos.clone().setY(1.5), '#c8a0ff', 30, 4, 1.2); sfx('special');
  toast(`Poof! You've been shrunk for ${secs} seconds!`, ICONS.star, true);
  setTimeout(() => { profileKey = ''; if (player) burst(player.pos.clone().setY(1), '#c8a0ff', 20, 3); }, secs * 1000 + 50);
}
// ---------- /wolf ----------
// Admins can turn into a giant wolf with /wolf until /unwolf. The wolf is built here from simple shapes in the
// same storybook style (ink outlines come from the renderer), so it's original and free. Everyone sees it.
let wolfOn = false;
function makeWolf() {
  const g = new THREE.Group(), parts = {};
  const M = (c) => toon(c);
  const fur = M('#8d939e'), dark = M('#5b616c'), pale = M('#e4e2dc'), black = M('#1d1c22'), eyeW = M('#fff6d8'), eyeC = M('#f2b632');
  const add = (geo, mats, x, y, z, parent = g) => { const m = new THREE.Mesh(geo, mats.std); registerMesh(m, mats); m.castShadow = true; m.position.set(x, y, z); parent.add(m); return m; };
  const body = new THREE.Group(); body.position.y = 1.55; g.add(body); parts.body = body;
  const torso = add(new THREE.CapsuleGeometry(0.62, 1.5, 6, 14), fur, 0, 0, -0.1, body); torso.rotation.x = Math.PI / 2; torso.scale.set(1, 1, 0.9);
  add(new THREE.SphereGeometry(0.5, 14, 10), pale, 0, -0.25, 0.25, body).scale.set(1, 0.75, 1.6); // belly
  add(new THREE.SphereGeometry(0.72, 16, 12), fur, 0, 0.25, 0.75, body).scale.set(1, 1.05, 0.9); // chest ruff
  add(new THREE.SphereGeometry(0.5, 14, 10), pale, 0, -0.05, 1.18, body).scale.set(0.9, 1, 0.55);
  add(new THREE.SphereGeometry(0.45, 12, 8), dark, 0, 0.5, -0.2, body).scale.set(1.15, 0.55, 2.2); // dark saddle
  // head: a big chibi head with a snout, pointed ears and bright anime eyes
  const head = new THREE.Group(); head.position.set(0, 0.85, 1.35); body.add(head); parts.head = head;
  add(new THREE.SphereGeometry(0.62, 18, 14), fur, 0, 0, 0, head).scale.set(1.05, 0.95, 1);
  add(new THREE.SphereGeometry(0.42, 14, 10), pale, 0, -0.22, 0.32, head).scale.set(1.1, 0.7, 0.9); // cheeks
  const snout = add(new THREE.CylinderGeometry(0.19, 0.3, 0.75, 12), fur, 0, -0.1, 0.8, head); snout.rotation.x = Math.PI / 2; snout.scale.z = 0.8;
  add(new THREE.SphereGeometry(0.24, 12, 8), pale, 0, -0.27, 0.78, head).scale.set(0.95, 0.5, 1.5); // muzzle underside
  add(new THREE.SphereGeometry(0.13, 10, 8), black, 0, -0.02, 1.17, head).scale.set(1.2, 0.85, 0.9); // nose
  add(new THREE.BoxGeometry(0.26, 0.03, 0.03), black, 0, -0.33, 1.02, head); // little mouth line
  for (const s of [-1, 1]) {
    const ear = add(new THREE.ConeGeometry(0.2, 0.55, 4), dark, s * 0.33, 0.6, -0.05, head); ear.rotation.set(-0.15, 0, -s * 0.25);
    add(new THREE.ConeGeometry(0.1, 0.3, 4), pale, s * 0.33, 0.55, 0.03, head).rotation.set(-0.15, 0, -s * 0.25);
    const ew = add(new THREE.SphereGeometry(0.15, 12, 10), eyeW, s * 0.25, 0.1, 0.5, head); ew.scale.set(1, 1.2, 0.5);
    add(new THREE.SphereGeometry(0.1, 10, 8), eyeC, s * 0.25, 0.09, 0.56, head).scale.set(1, 1.2, 0.5);
    add(new THREE.SphereGeometry(0.055, 8, 6), black, s * 0.25, 0.09, 0.6, head).scale.set(0.8, 1.3, 0.5);
    add(new THREE.SphereGeometry(0.03, 6, 4), eyeW, s * 0.22, 0.15, 0.63, head);
    add(new THREE.BoxGeometry(0.2, 0.05, 0.05), black, s * 0.25, 0.32, 0.5, head).rotation.z = s * 0.25; // brows
  }
  // legs swing from the hips
  parts.legs = [];
  for (const [x, z] of [[-0.38, 0.75], [0.38, 0.75], [-0.38, -0.85], [0.38, -0.85]]) {
    const hip = new THREE.Group(); hip.position.set(x, 1.45, z); g.add(hip);
    add(new THREE.CapsuleGeometry(0.17, 0.85, 4, 8), fur, 0, -0.6, 0, hip);
    add(new THREE.SphereGeometry(0.22, 10, 8), pale, 0, -1.22, 0.07, hip).scale.set(1, 0.6, 1.3);
    parts.legs.push(hip);
  }
  // a big bushy tail
  const tail = new THREE.Group(); tail.position.set(0, 1.85, -1.15); g.add(tail); parts.tail = tail;
  const t1 = add(new THREE.SphereGeometry(0.3, 12, 10), fur, 0, 0.15, -0.45, tail); t1.scale.set(1, 1, 2.1);
  add(new THREE.SphereGeometry(0.22, 10, 8), pale, 0, 0.3, -1.05, tail).scale.set(1, 1, 1.4);
  tail.rotation.x = -0.5;
  g.userData.parts = parts; g.userData.t = 0;
  g.scale.setScalar(2.1);
  scene.add(g);
  return g;
}
// swap an actor's body for a wolf (or back), and keep the wolf moving with them
function wolfSet(a, on) {
  if (!!a.wolf === on) return;
  if (on) {
    a.wolf = makeWolf(); a.wolfHid = [];
    a.root.traverse((o) => { if (o.isMesh && o.visible) { o.visible = false; a.wolfHid.push(o); } });
    burst(a.root.position.clone().setY(2), '#c8ccd6', 40, 6, 1.4);
  } else {
    scene.remove(a.wolf); a.wolf.traverse((o) => { if (o.geometry) o.geometry.dispose(); }); a.wolf = null;
    for (const o of a.wolfHid || []) o.visible = true; a.wolfHid = null;
    burst(a.root.position.clone().setY(2), '#c8ccd6', 30, 5, 1.2);
  }
}
function wolfTick(a, dt, anim) {
  const w = a.wolf; if (!w) return;
  if (now > (a.wolfHideAt || 0)) { a.wolfHideAt = now + 0.5; a.root.traverse((o) => { if (o.isMesh && o.visible) { o.visible = false; a.wolfHid.push(o); } }); }
  w.visible = a.root.visible;
  w.position.copy(a.root.position); w.rotation.y = a.root.rotation.y;
  const P = w.userData.parts, run = /Running|Walking|Dodge/.test(anim || ''), hit = /Attack|Spellcast/.test(anim || '');
  w.userData.t += dt * (run ? 11 : 2.2); const t = w.userData.t;
  P.legs.forEach((l, i) => { l.rotation.x = run ? Math.sin(t + (i === 0 || i === 3 ? 0 : Math.PI)) * 0.7 : l.rotation.x * 0.8; });
  P.body.position.y = 1.55 + (run ? Math.abs(Math.sin(t)) * 0.12 : Math.sin(t) * 0.03);
  P.tail.rotation.y = Math.sin(t * (run ? 0.5 : 2.5)) * 0.45;
  P.head.rotation.x += ((hit ? 0.35 : run ? 0.1 : -0.05) - P.head.rotation.x) * Math.min(1, dt * 10);
  P.head.position.z += ((hit ? 1.6 : 1.35) - P.head.position.z) * Math.min(1, dt * 12);
  if (/Death/.test(anim || '')) w.rotation.z = Math.min(Math.PI / 2, (w.rotation.z || 0) + dt * 4); else w.rotation.z = 0;
}
// ---------- /human ----------
// Admin-only: /human swaps the hero for Callum's realistic human (see human.js) until /unhuman. The model only
// downloads the first time someone needs it, and everyone online sees it, animated to match what the hero is doing.
let humanOn = false, humanG = null, humanLoad = null;
const HUMAN_SCALE = 2.9, HUMAN_BULK = 1.15; // about 1.5x as tall as the regular heroes, and broader too
function loadHuman() {
  if (!humanLoad) humanLoad = humanG ? Promise.resolve() : loadModel('human').then((g) => { humanG = g; }).catch((e) => { console.warn(e); humanLoad = null; });
  return humanLoad;
}
function humanSet(a, on) {
  if (!!a.human === on) return;
  if (on) {
    if (!humanG) { loadHuman(); return; } // tried again next frame once it has loaded
    const h = a.human = new Actor(humanG, { scale: HUMAN_SCALE });
    h.alias = HUMAN_ALIAS; h.root.position.copy(a.root.position);
    const head = h.root.getObjectByName('head'); if (head) { const hair = makeHumanHair(); stylize(hair); head.add(hair); }
    h.hand = h.root.getObjectByName('hand_r');
    if (a === player) addSilhouette(h.root, '#ffe9a0'); // glows through trees, and the quest arrow never covers it
    a.humanHid = []; humanHide(a);
    burst(a.root.position.clone().setY(2), '#ffe2a8', 40, 6, 1.4);
  } else {
    scene.remove(a.human.root); a.human.mixer.stopAllAction(); a.human = null;
    for (const o of a.humanHid || []) o.visible = true; a.humanHid = null;
    burst(a.root.position.clone().setY(2), '#ffe2a8', 30, 5, 1.2);
  }
}
// hide the hero's own meshes (they come back if the hero is rebuilt, so this runs again now and then) and give
// the human a copy of whatever the hero is holding
function humanHide(a) {
  const h = a.human, slot = a.slot();
  a.root.traverse((o) => { if (o.isMesh && o.visible) { o.visible = false; a.humanHid.push(o); } });
  const key = slot ? slot.children.map((c) => c.name + c.uuid).join() : '';
  if (key === h.heldKey || !h.hand) return;
  h.heldKey = key;
  if (h.held) { h.hand.remove(h.held); h.held = null; }
  if (!slot || !slot.children.length) return;
  const held = new THREE.Group();
  for (const c of slot.children) { const k = c.clone(true); k.traverse((o) => { if (o.isMesh) { o.visible = !o.userData.isSil; } }); held.add(k); }
  // same size in the world as in the hero's hand, gripped in the palm and pointing forward
  const ws = new THREE.Vector3(), hs = new THREE.Vector3();
  slot.updateWorldMatrix(true, false); h.hand.updateWorldMatrix(true, false);
  slot.getWorldScale(ws); h.hand.getWorldScale(hs);
  held.scale.setScalar(0.65 * ws.x / hs.x); held.position.set(0, 0.085, 0.02); held.rotation.set(0, Math.PI / 2, -Math.PI / 2);
  h.hand.add(held); h.held = held;
}
function humanTick(a, dt) {
  const h = a.human; if (!h) return;
  if (now > (a.humanHideAt || 0)) { a.humanHideAt = now + 0.5; humanHide(a); }
  h.root.visible = a.root.visible;
  h.root.position.copy(a.root.position); h.root.rotation.y = a.root.rotation.y;
  { const k = HUMAN_SCALE * a.root.scale.x / 1.3; h.root.scale.set(k * HUMAN_BULK, k, k * HUMAN_BULK); }
  const name = a.name || 'Idle', act = a.current;
  const restarted = act && (act !== h.mirrorAct || act.time + 0.02 < (h.mirrorT || 0)) && !HUMAN_LOOPS.has(HUMAN_ALIAS[name]);
  h.mirrorT = act ? act.time : 0;
  if (name !== h.mirror || restarted) {
    h.mirror = name; h.mirrorAct = act;
    const clip = HUMAN_ALIAS[name] || (/Attack/.test(name) ? 'sword-regular-a' : /Running/.test(name) ? 'jog' : /Walking/.test(name) ? 'walk' : 'idle-a');
    const loop = HUMAN_LOOPS.has(clip), mine = h.clips[clip];
    // one-off moves are timed to finish when the hero's own move does
    let speed = 1;
    if (!loop && act && mine) { const theirs = act.getClip().duration / Math.max(0.05, act.getEffectiveTimeScale() || 1); speed = Math.min(3, Math.max(0.5, mine.duration / Math.max(0.1, theirs))); }
    if (clip === 'jog') speed = 1.15;
    h.play(clip, { once: !loop, clamp: !loop, speed });
  }
  h.mixer.update(dt);
}
async function adminHuman(on) {
  if (!(await isAdmin())) { sys(net.on ? 'Only admins can use that command.' : 'Admin commands need you to be signed in and online.'); return; }
  if (on === humanOn) { sys(on ? 'You are already human! Type /unhuman to change back.' : 'You are not the human right now.'); return; }
  if (on) { if (wolfOn) { wolfOn = false; wolfSet(player, false); } sys('Loading your human...'); await loadHuman(); if (!humanG) { sys('Could not load the human model. Try again in a moment.'); return; } }
  humanOn = on; profileKey = ''; humanSet(player, on); sfx('special');
  if (on) { toast('You are human now. Type /unhuman (or /human again) to change back.', ICONS.star, true); sys('You turned into your human. Type /unhuman to change back.'); }
  else sys('You are yourself again.');
}
// ---------- v88 storybook bodies ----------
// Callum: "character models need a big rework to look closer to wizard101 people. outfits and bodies too".
// Every hero, friend, crew mate and townsperson now wears a slim, properly proportioned body (the Mesh2Motion human,
// CC0: the same rig and moves as /human) under their own face, hair and hat. The original chunky body still runs
// underneath, unseen, so the game logic, hands and animations work as before; the new body copies its moves.
// It is painted in flat outfit colours by which bone each part follows (skin, gloves, boots, legs, sleeves, top)
// and dressed with simple clean pieces: flared robes with a trim hem, tunics, tall boots, belts, small neat pads.
let sbG = null, sbKkRest = null, sbRest = null, sbDt = 0.016;
const SB_SCALE = 2.0, SB_HEADK = 0.94, SB_UP = 0.02;
const sbRegion = (n) => /^(head|neck)/.test(n) ? 0 : /^(hand|index|middle|pinky|ring|thumb)/.test(n) ? 1 : /^(foot|ball)/.test(n) ? 2 : /^calf/.test(n) ? 3 : /^thigh/.test(n) ? 4 : /^(lowerarm)/.test(n) ? 5 : 6;
function sbPaint(h, cols, glow = 0) {
  const C = cols.map((c) => new THREE.Color(c));
  h.root.traverse((o) => {
    if (!o.isSkinnedMesh) return;
    let g = o.geometry;
    if (!g.userData.sbSmooth) {
      // v88.2: the body ships with hard edges; weld it and give it smooth normals so the toon light rolls round it
      const w = g.clone(); w.deleteAttribute('normal'); if (w.attributes.uv) w.deleteAttribute('uv');
      for (const k of Object.keys(w.attributes)) if (w.attributes[k].isInterleavedBufferAttribute) w.setAttribute(k, w.attributes[k].clone());
      const sm = mergeVertices(w, 1e-4); sm.computeVertexNormals(); g.userData.sbSmooth = sm; sm.userData.sbSmooth = sm;
    }
    if (o.geometry !== g.userData.sbSmooth && !o.userData.sbOwn) { o.geometry = g = g.userData.sbSmooth; }
    if (!g.userData.sbReg) {
      const si = g.attributes.skinIndex, sw = g.attributes.skinWeight, reg = new Uint8Array(si.count);
      for (let i = 0; i < si.count; i++) {
        let best = 0, bw = -1; for (let k = 0; k < 4; k++) { const w = sw.getComponent(i, k); if (w > bw) { bw = w; best = si.getComponent(i, k); } }
        reg[i] = sbRegion(o.skeleton.bones[best].name);
      }
      // v97: only the upper neck is skin; its base belongs to the shirt, so the skin no longer fades down onto the
      // chest in a pale diamond under the head
      { const pa = g.attributes.position; let lo = 1e9, hi = -1e9; const nk = [];
        for (let i = 0; i < si.count; i++) { let best = 0, bw = -1; for (let k = 0; k < 4; k++) { const w = sw.getComponent(i, k); if (w > bw) { bw = w; best = si.getComponent(i, k); } }
          if (/^neck/.test(o.skeleton.bones[best].name)) { const y = pa.getY(i); nk.push([i, y]); lo = Math.min(lo, y); hi = Math.max(hi, y); } }
        for (const [i, y] of nk) if (y < lo + (hi - lo) * 0.5) reg[i] = 6; }
      g.userData.sbReg = reg;
    }
    const reg = g.userData.sbReg;
    if (!o.userData.sbOwn) { o.geometry = g = g.clone(); g.userData.sbReg = reg; o.userData.sbOwn = true; }
    // v90: seams: where one part of the outfit meets another (cuffs, boot tops, collar, sleeve ends) the cloth darkens
    // into a stitched edge; and a cloth flag so the fabric weave below only shows on clothes, not skin
    if (!g.userData.sbSeam) {
      const seam = new Float32Array(reg.length), ix = g.index;
      if (ix) for (let t = 0; t < ix.count; t += 3) { const a0 = ix.getX(t), b0 = ix.getX(t + 1), c0 = ix.getX(t + 2); if (reg[a0] !== reg[b0] || reg[b0] !== reg[c0]) { seam[a0] = seam[b0] = seam[c0] = 1; } }
      g.userData.sbSeam = seam;
    }
    const seam = g.userData.sbSeam, skinC = C[0];
    const col = new Float32Array(reg.length * 3), cloth = new Float32Array(reg.length);
    for (let i = 0; i < reg.length; i++) {
      const c = C[reg[i]], isSkin = c.equals(skinC); cloth[i] = isSkin ? 0 : 1;
      const k = seam[i] && !isSkin ? 0.74 : reg[i] === 0 ? 0.84 : 1; // (the neck sits in the head's shadow)
      col[i * 3] = c.r * k; col[i * 3 + 1] = c.g * k; col[i * 3 + 2] = c.b * k;
    }
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    g.setAttribute('sbCloth', new THREE.BufferAttribute(cloth, 1));
    if (!o.userData.ownMats) {
      o.userData.ownMats = { std: o.userData.mats.std.clone(), toon: o.userData.mats.toon.clone() };
      const rimHook = o.userData.mats.toon.onBeforeCompile;
      // v90: woven fabric: a fine weave and soft creases, fixed to the body (rest pose) so they move with it
      const weave = (sh) => {
        sh.vertexShader = 'attribute float sbCloth;\nvarying float vCloth;\nvarying vec3 vRest;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvCloth = sbCloth; vRest = position;');
        sh.fragmentShader = 'varying float vCloth;\nvarying vec3 vRest;\n' + sh.fragmentShader.replace('#include <color_fragment>', `#include <color_fragment>
          { vec3 q = vRest * 260.0; float wv = abs(sin(q.x + q.y * 0.7)) * abs(sin(q.z - q.y * 0.7));
            float crease = sin(vRest.y * 46.0 + sin(vRest.x * 31.0 + vRest.z * 27.0) * 2.2);
            float k = 1.0 - vCloth * (0.06 * wv + 0.07 * smoothstep(0.55, 1.0, crease));
            diffuseColor.rgb *= k; }`);
      };
      for (const m of [o.userData.ownMats.std, o.userData.ownMats.toon]) { const prev = m === o.userData.ownMats.toon ? rimHook : null; m.onBeforeCompile = (sh, r) => { if (prev) prev(sh, r); weave(sh); }; m.customProgramCacheKey = () => 'sbweave'; }
      o.userData.mats = o.userData.ownMats;
      for (const m of [o.userData.mats.std, o.userData.mats.toon]) { m.map = null; m.vertexColors = true; m.color.set('#ffffff'); m.needsUpdate = true; }
      o.material = styled.on ? o.userData.mats.toon : o.userData.mats.std;
    }
    for (const m of [o.userData.mats.std, o.userData.mats.toon]) if (m.emissive) m.emissive.set(cols[6]).multiplyScalar(glow * 0.35);
  });
}
function sbSet(a, on) {
  if (!!a.sb === on) return;
  if (on) {
    if (!sbG || !a.headInfo) return;
    const h = a.sb = new Actor(sbG, { scale: SB_SCALE });
    h.alias = HUMAN_ALIAS; h.root.position.copy(a.root.position); h.root.rotation.y = a.root.rotation.y;
    h.headBone = h.root.getObjectByName('head'); h.hand = h.root.getObjectByName('hand_r'); h.handL = h.root.getObjectByName('hand_l');
    // off-screen bodies are skipped when drawing (the bounds are padded for swinging arms and legs)
    h.root.traverse((o) => { if (o.isSkinnedMesh) { o.frustumCulled = true; o.computeBoundingSphere(); o.boundingSphere.radius *= 1.6; } });
    h.root.updateMatrixWorld(true);
    h.restQ = h.headBone.getWorldQuaternion(new THREE.Quaternion()).premultiply(h.root.quaternion.clone().invert());
    if (!sbKkRest) { const t = SkeletonUtils.clone(G.knight.scene); t.updateMatrixWorld(true); sbKkRest = t.getObjectByName('head').getWorldQuaternion(new THREE.Quaternion()); }
    a.sbHid = []; a.sbKey = '';
    sbDress(a);
  } else {
    scene.remove(a.sb.root); a.sb.mixer.stopAllAction(); a.sb = null;
    for (const o of a.sbHid || []) o.visible = true; a.sbHid = null;
    if (a.headInfo) a.headInfo.bone.matrixAutoUpdate = true;
  }
}
// hide the old body (not the head, hair, hats or helmet) and give the new hands copies of whatever the old ones hold
const SB_KEEP = /_(Head|Head_Hooded|Hat|Helmet|Hood)$/;
function sbHide(a) {
  const h = a.sb, kb = a.headInfo && a.headInfo.bone;
  let sr = null, sl = null; a.root.traverse((o) => { if (/handslotr$/i.test(o.name)) sr = o; else if (/handslotl$/i.test(o.name)) sl = o; });
  // what the old hands hold is hidden by switching the hand slots off, so the game's own show/hide of each item still reads true
  const under = (o) => { for (let p = o; p; p = p.parent) { if (p === kb) return 1; if (p === sr || p === sl) return 2; if (p === a.root) return 0; } return 0; };
  a.root.traverse((o) => { if (o.isMesh && o.visible && !SB_KEEP.test(o.name) && !under(o)) { o.visible = false; a.sbHid.push(o); } });
  for (const sl0 of [sr, sl]) if (sl0 && sl0.visible) { sl0.visible = false; a.sbHid.push(sl0); }
  sbHold(h, sr, h.hand, 'R'); sbHold(h, sl, h.handL, 'L');
}
function sbHold(h, slot, hand, side) {
  if (!hand) return;
  const kids = slot ? slot.children.filter((c) => c.visible !== false) : [];
  const key = kids.map((c) => c.name + c.uuid).join();
  if (key === h['heldKey' + side]) return;
  h['heldKey' + side] = key;
  if (h['held' + side]) { hand.remove(h['held' + side]); h['held' + side] = null; }
  if (!kids.length) return;
  const held = new THREE.Group();
  for (const c of kids) { const k = c.clone(true); k.traverse((o) => { if (o.isMesh) o.visible = o.visible && !o.userData.isSil; }); held.add(k); } // v95.1: hidden parts stay hidden (the Dark Blade hides the stock sword it is built on)
  const ws = new THREE.Vector3(), hs = new THREE.Vector3();
  slot.updateWorldMatrix(true, false); hand.updateWorldMatrix(true, false); slot.getWorldScale(ws); hand.getWorldScale(hs);
  held.scale.setScalar((side === "R" ? 0.62 : 0.55) * ws.y / hs.y);
  if (side === 'R') { held.position.set(0, 0.085, 0.02); held.rotation.set(0, Math.PI / 2, -Math.PI / 2); }
  else { held.position.set(0, 0.07, 0.04); held.rotation.set(0, -Math.PI / 2, Math.PI / 2); }
  const nm = kids.map((c) => c.name).join(' ').toLowerCase(); held.userData.kind = /bow/.test(nm) ? 'bow' : /staff|wand|rod/.test(nm) ? 'staff' : 'blade';
  hand.add(held); h['held' + side] = held;
}
function sbTick(a, dt) {
  const h = a.sb; if (!h) return;
  const show = a.root.visible && !a.wolf && !a.human && !a.dog;
  h.root.visible = show; if (!show) return;
  if (now > (a.sbHideAt || 0)) { a.sbHideAt = now + 0.5 + Math.random() * 0.2; sbHide(a); }
  h.root.position.copy(a.root.position); h.root.rotation.y = a.root.rotation.y;
  h.root.scale.setScalar(SB_SCALE * 0.95 * a.root.scale.y / ((a.tall || 1) * 1.3)); // v90: a tad shorter
  const name = a.name || 'Idle', act = a.current;
  const restarted = act && (act !== h.mirrorAct || act.time + 0.02 < (h.mirrorT || 0)) && !HUMAN_LOOPS.has(HUMAN_ALIAS[name]);
  h.mirrorT = act ? act.time : 0;
  if (name !== h.mirror || restarted) {
    h.mirror = name; h.mirrorAct = act;
    const clip = HUMAN_ALIAS[name] || (/Attack|Melee/.test(name) ? 'sword-regular-a' : /Spell/.test(name) ? 'spell-simple-shoot' : /Running/.test(name) ? 'jog' : /Walking/.test(name) ? 'walk' : /Death/.test(name) ? 'death-a' : /Hit/.test(name) ? 'hit-chest' : /Sit/.test(name) ? 'sit-ground-idle' : 'idle-a');
    const loop = HUMAN_LOOPS.has(clip), mine = h.clips[clip];
    let speed = 1;
    if (!loop && act && mine) { const theirs = act.getClip().duration / Math.max(0.05, act.getEffectiveTimeScale() || 1); speed = Math.min(3, Math.max(0.5, mine.duration / Math.max(0.1, theirs))); }
    if (clip === 'jog') speed = 1.15;
    h.play(clip, { once: !loop, clamp: !loop || /death/.test(clip), speed });
  }
  h.mixer.timeScale = a.mixer.timeScale;
  h.mixer.update(dt);
  // the cape swings back with speed and flutters a little
  if (h.cape && h.cape.parent) {
    const run = /Running|Dodge/.test(name) ? 1 : /Walking/.test(name) ? 0.45 : 0;
    h.capeK = (h.capeK || 0) + (run - (h.capeK || 0)) * Math.min(1, dt * 4);
    const sw = h.capeK * 0.5 + Math.sin(now * (2 + h.capeK * 6)) * (0.03 + h.capeK * 0.05);
    h.cape.quaternion.copy(h.cape.userData.q0); h.cape.rotateX(sw);
    if (h.cape.userData.drift) h.cape.userData.drift.offset.y = (now * 0.01) % 1, h.cape.userData.drift.wrapS = h.cape.userData.drift.wrapT = THREE.RepeatWrapping;
  }
  // slimmer shoulders than the base body (narrower still for the female build), a touch wider hips for her
  const fem = a.sbSpec && a.sbSpec.sex === 'f';
  if (h.buildFem !== fem) {
    h.buildFem = fem; h.build = []; h.bulk = []; h.shape = [];
    for (const nm of ['upperarm_l', 'upperarm_r', 'thigh_l', 'thigh_r']) { const b = h.root.getObjectByName(nm); if (b) h.build.push([b, (b.userData.p0 || (b.userData.p0 = b.position.clone())).clone().multiplyScalar(/thigh/.test(nm) ? (fem ? 1.0 : 1.04) : (fem ? 0.95 : 1))]); }
    // v88.2 (Callum: "not too slim"): sturdier limbs like the references: fuller arms and legs, big hands, chunky boots.
    // Each bone's own y runs along the limb, so x and z set its thickness (and the hand and foot inherit it).
    // v94: the upper arm is a little less full and the forearm (which inherits it) makes up the rest, so the shoulder no
    // longer bulges up like a pad; her arms and hands are a little slimmer, and her thighs a little less (her wider hips
    // already fill them out)
    const ua = fem ? 1.2 : 1.3, la = fem ? 1.08 : 1.09, hd = fem ? 1.0 : 1.08, th = fem ? 1.1 : 1.2;
    for (const [nm, x, y] of [['upperarm_l', ua, 1], ['upperarm_r', ua, 1], ['lowerarm_l', la, 1], ['lowerarm_r', la, 1], ['hand_l', hd, 1.12], ['hand_r', hd, 1.12], ['thigh_l', th, 1], ['thigh_r', th, 1], ['calf_l', 1.12, 1], ['calf_r', 1.12, 1], ['foot_l', 1.12, 1.12], ['foot_r', 1.12, 1.12]]) { const b = h.root.getObjectByName(nm); if (b) h.bulk.push([b, x, y]); }
    // v94 (Callum: "make sure female bodies are good"): her torso is shaped down the spine: wider hips, a nipped-in
    // waist, a fuller chest. Each spine bone's x is its width and z its depth; each one undoes its parent's shaping
    // so only its own slice of the body changes (SB_SHAPE holds the wanted width and depth of each slice)
    let px = 1, pz = 1;
    for (const [nm, x, z] of SB_SHAPE[fem ? 'f' : 'm']) { const b = h.root.getObjectByName(nm); if (b) h.shape.push([b, x / px, z / pz]); px = x; pz = z; }
  }
  for (const [b, p] of h.build) b.position.copy(p);
  for (const [b, x, y] of h.bulk) b.scale.set(x, y, x);
  for (const [b, x, z] of h.shape) b.scale.set(x, 1, z);
  // v95: in a long robe the steps are a little shorter, so knees and feet stay inside the skirt
  if (a.sbSpec && a.sbSpec.style === 'robe') {
    if (!h.thighs) { h.thighs = []; for (const [nm, k] of [['thigh_l', 0.65], ['thigh_r', 0.65], ['calf_l', 0.6], ['calf_r', 0.6]]) { const b = h.root.getObjectByName(nm), r = sbRestRig()[nm]; if (b && r) h.thighs.push([b, r.quaternion.clone(), k]); } }
    for (const [b, q0, k] of h.thighs) b.quaternion.slerp(q0, k);
  }
  // v90 (Callum): when standing, walking or running, a sword or axe is held out in front, blade up and forward,
  // and a staff stands upright; in attacks the swing animation takes the blade where it needs to go
  const hr = h.heldR;
  if (hr && h.hand) {
    const calm = /^(Idle|Walking|Running)/.test(name) && hr.userData.kind !== 'bow';
    h.holdK = (h.holdK || 0) + ((calm ? 1 : 0) - (h.holdK || 0)) * Math.min(1, dt * 10);
    if (!hr.userData.q0) hr.userData.q0 = hr.quaternion.clone();
    if (h.holdK > 0.01) {
      h.root.updateMatrixWorld(true); h.hand.getWorldQuaternion(_sbHq);
      _sbHw.setFromEuler(_sbHe.set(hr.userData.kind === 'staff' ? 0.1 : 1.0, 0, 0)).premultiply(h.root.quaternion);
      _sbHq.invert().multiply(_sbHw);
      hr.quaternion.copy(hr.userData.q0).slerp(_sbHq, h.holdK);
    } else hr.quaternion.copy(hr.userData.q0);
  }
}
const SB_SHAPE = { f: [['pelvis', 1.1, 1.05], ['spine_01', 0.87, 0.95], ['spine_02', 0.93, 1.08], ['spine_03', 0.96, 1.04]], m: [['pelvis', 1, 1], ['spine_01', 1, 1], ['spine_02', 1.03, 1.01], ['spine_03', 1.03, 1.01]] };
const _sbHq = new THREE.Quaternion(), _sbHw = new THREE.Quaternion(), _sbHe = new THREE.Euler();
// after the hero's own pose: hide the body's own head and seat the hero's head on its neck
const _sbP = new THREE.Vector3(), _sbQ = new THREE.Quaternion(), _sbM = new THREE.Matrix4(), _sbI = new THREE.Matrix4(), _sbS = new THREE.Vector3(), _sbQ2 = new THREE.Quaternion(), _sbU = new THREE.Vector3();
function sbHead(a) {
  const h = a.sb, kb = a.headInfo && a.headInfo.bone; if (!h || !kb || !h.root.visible) return;
  const hb = h.headBone; hb.scale.setScalar(0.01);
  h.root.updateMatrixWorld(true);
  hb.getWorldPosition(_sbP); hb.getWorldQuaternion(_sbQ);
  _sbQ.multiply(_sbQ2.copy(h.restQ).invert()).multiply(sbKkRest);
  _sbP.add(_sbU.set(0, SB_UP * h.root.scale.y, 0.012 * h.root.scale.y).applyQuaternion(_sbQ));
  const k = (a.root.scale.y / (a.tall || 1)) * (a.headScale || 1) * HEAD_K * SB_HEADK; _sbS.set(k, k, k);
  kb.matrixAutoUpdate = false; kb.parent.updateWorldMatrix(true, false);
  _sbM.compose(_sbP, _sbQ, _sbS); kb.matrix.copy(_sbI.copy(kb.parent.matrixWorld).invert()).multiply(_sbM); kb.matrixWorldNeedsUpdate = true;
}
// ----- the wardrobe -----
// sp: { skin, top, sleeve, leg, boot, glove, trim, style: 'robe' | 'tunic' | 'armour', pads, layers, gem, glow, cape, collar }
// v94: a lathe drawn from the top down faces inward; turn it to face out, so the ink pass (which only sees front faces)
// sees the cloth instead of the legs inside it (that drew a stray triangle of outline on skirts)
function sbOut(g) {
  const p = g.attributes.position, n = g.attributes.normal, ix = g.index, a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  a.fromBufferAttribute(p, ix.getX(0)); b.fromBufferAttribute(p, ix.getX(1)); c.fromBufferAttribute(p, ix.getX(2));
  const f = b.clone().sub(a).cross(c.clone().sub(a)), m = a.clone().add(b).add(c); m.y = 0;
  if (f.dot(m) >= 0) return g;
  for (let t = 0; t < ix.count; t += 3) { const k = ix.getX(t + 1); ix.setX(t + 1, ix.getX(t + 2)); ix.setX(t + 2, k); }
  for (let i = 0; i < n.count; i++) n.setXYZ(i, -n.getX(i), -n.getY(i), -n.getZ(i));
  return g;
}
const sbLathe = (pts, n, a0, al) => sbOut(new THREE.LatheGeometry(pts.map(([x, y]) => new THREE.Vector2(x, y)), n, a0, al));
const sbSkirtGeo = sbLathe([[0.158, 0.06], [0.172, 0], [0.19, -0.14], [0.235, -0.42], [0.29, -0.7], [0.335, -0.92], [0.34, -0.95]], 32);
const sbTunicGeo = sbLathe([[0.158, 0.06], [0.172, 0], [0.19, -0.12], [0.22, -0.26], [0.235, -0.33]], 28);
// v94: her robe and tunic are fitted at the waist and flare over the hips; her tunic runs longer, like a short dress
const sbSkirtGeoF = sbLathe([[0.14, 0.06], [0.148, 0], [0.198, -0.07], [0.225, -0.2], [0.25, -0.42], [0.295, -0.7], [0.335, -0.92], [0.34, -0.95]], 32);
const sbTunicGeoF = sbLathe([[0.14, 0.06], [0.148, 0], [0.2, -0.06], [0.228, -0.14], [0.25, -0.26], [0.272, -0.4], [0.278, -0.42]], 28);
// a robe's shoulder mantle (a short capelet from the neck over the shoulders), a stand-up wizard collar behind the
// neck for the grandest robes and vampire coats, and a breastplate shell for armour (heights here are on the body)
const sbMantleGeo = sbLathe([[0.095, 1.478], [0.13, 1.466], [0.19, 1.43], [0.232, 1.37], [0.248, 1.315], [0.25, 1.305]], 28);
const sbHiCollarGeo = sbLathe([[0.1, 1.45], [0.106, 1.5], [0.135, 1.56], [0.17, 1.6]], 12, Math.PI * 0.6, Math.PI * 0.8);
const sbPlateGeo = sbLathe([[0.164, 1.075], [0.172, 1.15], [0.178, 1.25], [0.176, 1.33], [0.162, 1.4], [0.13, 1.448], [0.11, 1.462]], 24);
const sbSleeveGeo = sbLathe([[0.05, 0], [0.056, -0.06], [0.075, -0.15], [0.095, -0.22]], 18);
// v88.2 capes: hang from the shoulders (y = 0) to the calves, wrap round the shoulder blades, flare and fold
// into soft pleats towards a gently curved hem; the hem band is a separate strip in the trim colour
const sbCapeShape = (u, t) => { const w = 0.25 + t * 0.24 + t * t * 0.08, a = u * (1.25 - t * 0.35); const fold = Math.sin(u * Math.PI * 3) * 0.018 * t; return [Math.sin(a) * w, -t * 1.02 + Math.abs(u) * 0.05 * t * t, -Math.cos(a) * w * 0.55 + 0.1 - fold]; };
const sbCapeGeo = (() => { const g = new THREE.PlaneGeometry(1, 1, 14, 14), p = g.attributes.position; for (let i = 0; i < p.count; i++) { const [x, y, z] = sbCapeShape(p.getX(i) * 2, 0.5 - p.getY(i)); p.setXYZ(i, x, y, z); } g.computeVertexNormals(); return g; })();
const sbCapeHemGeo = (() => { const g = new THREE.PlaneGeometry(1, 1, 14, 1), p = g.attributes.position; for (let i = 0; i < p.count; i++) { const t = 0.94 + (0.5 - p.getY(i)) * 0.07, [x, y, z] = sbCapeShape(p.getX(i) * 2, t); p.setXYZ(i, x * 1.005, y, z - 0.003); } g.computeVertexNormals(); return g; })();
const sbRing = new THREE.TorusGeometry(1, 0.12, 8, 32), sbRingS = new THREE.TorusGeometry(1, 0.12, 6, 18), /* v94: a lighter ring for the small ones */ sbDome = new THREE.SphereGeometry(1, 18, 10, 0, Math.PI * 2, 0, Math.PI / 2), sbGem = new THREE.OctahedronGeometry(1, 0), sbBand = new THREE.BoxGeometry(1, 1, 1), sbCyl = new THREE.CylinderGeometry(1, 1, 1, 16, 1, true);
// v90 capes: each cape is painted: soft folds, a woven border and a design (plain, starry constellations, zodiac,
// flames, a leafy vine, a royal damask, a rainbow prism). Stars and runes glow a little in the dark.
const capeTexCache = new Map();
function capeTex(design, col, trim) {
  const key = design + col + trim; if (capeTexCache.has(key)) return capeTexCache.get(key);
  const W = 512, H = 1024, cv = document.createElement('canvas'); cv.width = W; cv.height = H; const g = cv.getContext('2d');
  const ev = document.createElement('canvas'); ev.width = W / 2; ev.height = H / 2; const e = ev.getContext('2d'); e.fillStyle = '#000'; e.fillRect(0, 0, W / 2, H / 2); e.scale(0.5, 0.5);
  let seed = 7; for (const ch of key) seed = (seed * 31 + ch.charCodeAt(0)) % 2147483647; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const dark = mixHex(col, '#0a0618', 0.45), lite = mixHex(col, '#ffffff', 0.18);
  // cloth: lighter at the shoulders, deeper at the hem
  { const bg = g.createLinearGradient(0, 0, 0, H); bg.addColorStop(0, lite); bg.addColorStop(0.5, col); bg.addColorStop(1, dark); g.fillStyle = bg; g.fillRect(0, 0, W, H); }
  const star = (c, x, y, r, glow = 1) => { for (const [cx, k] of [[c, 1], [e, glow]]) { if (!k) continue; cx.save(); cx.translate(x, y); cx.fillStyle = '#fffbe8'; cx.beginPath(); for (let i = 0; i < 8; i++) { const rr = i % 2 ? r * 0.28 : r, a = i * Math.PI / 4 - Math.PI / 2; cx.lineTo(Math.cos(a) * rr, Math.sin(a) * rr); } cx.closePath(); cx.fill(); cx.restore(); } };
  const dot = (x, y, r, a = 1) => { for (const cx of [g, e]) { cx.globalAlpha = a; cx.fillStyle = '#fff6dc'; cx.beginPath(); cx.arc(x, y, r, 0, Math.PI * 2); cx.fill(); cx.globalAlpha = 1; } };
  if (design === 'stars' || design === 'zodiac' || design === 'astral') {
    // a night sky: soft nebula clouds, dust of tiny stars, bright twinkles and drawn constellations
    const neb = design === 'astral' ? ['#ff6ad5', '#6ad5ff', '#b48aff'] : design === 'zodiac' ? ['#8a5aff', '#ff9ad8', '#5ab4ff'] : ['#5a8aff', '#9a6aff', '#3ac8ff'];
    for (let i = 0; i < 9; i++) { const x = rnd() * W, y = 150 + rnd() * (H - 200), r = 90 + rnd() * 160, rg = g.createRadialGradient(x, y, 0, x, y, r); rg.addColorStop(0, neb[i % 3] + '55'); rg.addColorStop(1, neb[i % 3] + '00'); g.fillStyle = rg; g.fillRect(0, 0, W, H); }
    for (let i = 0; i < 420; i++) dot(rnd() * W, rnd() * H, rnd() < 0.85 ? 0.8 + rnd() * 1.2 : 2 + rnd() * 1.5, 0.4 + rnd() * 0.6);
    const cons = [[[0.2, 0.18], [0.3, 0.13], [0.42, 0.17], [0.5, 0.26], [0.62, 0.24], [0.7, 0.3]], [[0.18, 0.5], [0.27, 0.42], [0.36, 0.48], [0.3, 0.58], [0.18, 0.5]], [[0.6, 0.55], [0.7, 0.48], [0.8, 0.52], [0.76, 0.62], [0.86, 0.68]], [[0.35, 0.75], [0.45, 0.7], [0.55, 0.78], [0.5, 0.88], [0.62, 0.86]]];
    for (const c of cons) { for (const cx of [g, e]) { cx.strokeStyle = 'rgba(255,240,200,0.55)'; cx.lineWidth = 2; cx.beginPath(); c.forEach(([x, y], i) => i ? cx.lineTo(x * W, y * H) : cx.moveTo(x * W, y * H)); cx.stroke(); } for (const [x, y] of c) star(g, x * W, y * H, 9 + rnd() * 6); }
    for (let i = 0; i < 14; i++) star(g, rnd() * W, rnd() * H, 6 + rnd() * 8);
    // a crescent moon high on one side
    { const mx = W * 0.76, my = H * 0.12, mr = 34; for (const cx of [g, e]) { cx.fillStyle = '#fff1c4'; cx.beginPath(); cx.arc(mx, my, mr, 0, Math.PI * 2); cx.fill(); } g.fillStyle = mixHex(lite, col, 0.3); e.fillStyle = '#000'; for (const cx of [g, e]) { cx.beginPath(); cx.arc(mx + 14, my - 8, mr * 0.88, 0, Math.PI * 2); cx.fill(); } }
    if (design !== 'stars') {
      // a ring of our own sky-signs round a sun near the hem
      const cx0 = W / 2, cy0 = H * 0.8, R = 150;
      for (const cx of [g, e]) { cx.strokeStyle = trim; cx.lineWidth = 5; cx.beginPath(); cx.arc(cx0, cy0, R, 0, Math.PI * 2); cx.stroke(); cx.lineWidth = 2; cx.beginPath(); cx.arc(cx0, cy0, R - 22, 0, Math.PI * 2); cx.stroke(); cx.beginPath(); cx.arc(cx0, cy0, R + 12, 0, Math.PI * 2); cx.stroke(); }
      for (let i = 0; i < 12; i++) { const a = i / 12 * Math.PI * 2, x = cx0 + Math.cos(a) * (R - 11), y = cy0 + Math.sin(a) * (R - 11);
        for (const cx of [g, e]) { cx.save(); cx.translate(x, y); cx.rotate(a + Math.PI / 2); cx.strokeStyle = trim; cx.lineWidth = 2.5; cx.beginPath();
          const k = i % 4; if (k === 0) { cx.arc(0, 0, 6, 0, Math.PI * 2); cx.moveTo(-8, 8); cx.lineTo(8, 8); } else if (k === 1) { cx.moveTo(-7, 7); cx.lineTo(0, -8); cx.lineTo(7, 7); cx.moveTo(-4, 1); cx.lineTo(4, 1); } else if (k === 2) { cx.arc(-4, 0, 5, -1.2, 1.2); cx.moveTo(6, -8); cx.lineTo(6, 8); } else { cx.moveTo(-7, -6); cx.quadraticCurveTo(0, 8, 7, -6); cx.moveTo(0, 2); cx.lineTo(0, 9); }
          cx.stroke(); cx.restore(); } }
      for (const cx of [g, e]) { cx.fillStyle = trim; cx.beginPath(); for (let i = 0; i < 24; i++) { const r = i % 2 ? 26 : 44, a = i * Math.PI / 12; cx.lineTo(cx0 + Math.cos(a) * r, cy0 + Math.sin(a) * r); } cx.closePath(); cx.fill(); cx.fillStyle = mixHex(trim, '#ffffff', 0.4); cx.beginPath(); cx.arc(cx0, cy0, 18, 0, Math.PI * 2); cx.fill(); }
    }
  } else if (design === 'flame') {
    // rising flame tongues and a scatter of embers from the hem
    for (let row = 0; row < 3; row++) { const base = H - row * 120, ht = 330 - row * 70; g.fillStyle = ['#ffcf4a', '#ff8a2a', '#e8401a'][2 - row] + 'cc';
      g.beginPath(); g.moveTo(0, H); for (let x = 0; x <= W; x += 64) { const h2 = ht * (0.6 + rnd() * 0.5); g.quadraticCurveTo(x + 10, base - h2 * 0.5, x + 32, base - h2); g.quadraticCurveTo(x + 40, base - h2 * 0.4, x + 64, base - 30); } g.lineTo(W, H); g.closePath(); g.fill(); }
    for (let i = 0; i < 60; i++) { const x = rnd() * W, y = H * 0.3 + rnd() * H * 0.6; g.fillStyle = '#ffd36a'; g.globalAlpha = 0.5 + rnd() * 0.5; g.beginPath(); g.arc(x, y, 1.5 + rnd() * 2.5, 0, Math.PI * 2); g.fill(); e.fillStyle = '#ffb44a'; e.beginPath(); e.arc(x, y, 2 + rnd() * 2, 0, Math.PI * 2); e.fill(); } g.globalAlpha = 1;
    // a phoenix-feather fan at the shoulders
    for (let i = -3; i <= 3; i++) { g.save(); g.translate(W / 2, 40); g.rotate(i * 0.22); g.fillStyle = i % 2 ? '#ffb43a' : '#ff6a2a'; g.beginPath(); g.ellipse(0, 120, 24, 110, 0, 0, Math.PI * 2); g.fill(); g.strokeStyle = 'rgba(80,20,0,0.5)'; g.lineWidth = 2; g.beginPath(); g.moveTo(0, 20); g.lineTo(0, 220); g.stroke(); g.restore(); }
  } else if (design === 'vine') {
    // a leafy vine winds down each side
    for (const sx of [0.18, 0.82]) { g.strokeStyle = shade(trim, 0.7); g.lineWidth = 6; g.beginPath(); for (let y = 30; y < H - 60; y += 8) { const x = W * sx + Math.sin(y / 70) * 30; y === 30 ? g.moveTo(x, y) : g.lineTo(x, y); } g.stroke();
      for (let y = 60; y < H - 80; y += 56) { const x = W * sx + Math.sin(y / 70) * 30, d = (y / 56) % 2 ? 1 : -1; g.save(); g.translate(x, y); g.rotate(d * 0.8); g.fillStyle = mixHex(trim, '#c8f08a', 0.35); g.beginPath(); g.ellipse(d * 18, 0, 20, 9, 0, 0, Math.PI * 2); g.fill(); g.strokeStyle = shade(trim, 0.6); g.lineWidth = 1.5; g.beginPath(); g.moveTo(0, 0); g.lineTo(d * 34, 0); g.stroke(); g.restore(); } }
  } else if (design === 'royal' || design === 'prism') {
    if (design === 'prism') { const pg = g.createLinearGradient(0, 0, W, H); ['#ff6ad5', '#ffb46a', '#fff36a', '#6aff9a', '#6ad5ff', '#b46aff'].forEach((c, i) => pg.addColorStop(i / 5, c)); g.fillStyle = pg; g.globalAlpha = 0.85; g.fillRect(0, 0, W, H); g.globalAlpha = 1; }
    // a damask of little lily-and-diamond motifs
    g.fillStyle = design === 'prism' ? 'rgba(255,255,255,0.35)' : mixHex(col, trim, 0.4);
    for (let y = 80; y < H - 120; y += 120) for (let x = (y / 120) % 2 ? 64 : 0; x <= W; x += 128) {
      g.save(); g.translate(x, y); g.beginPath(); g.moveTo(0, -30); g.quadraticCurveTo(14, -10, 0, 24); g.quadraticCurveTo(-14, -10, 0, -30); g.fill();
      for (const sx of [-1, 1]) { g.beginPath(); g.ellipse(sx * 16, 4, 12, 6, sx * 0.6, 0, Math.PI * 2); g.fill(); } g.beginPath(); g.moveTo(-6, 30); g.lineTo(0, 40); g.lineTo(6, 30); g.lineTo(0, 22); g.fill(); g.restore(); }
    if (design === 'prism') for (let i = 0; i < 40; i++) star(g, rnd() * W, rnd() * H, 5 + rnd() * 6);
  } else {
    // plain: a crest on the back
    g.fillStyle = mixHex(col, trim, 0.5); g.beginPath(); g.moveTo(W / 2, 190); g.lineTo(W / 2 + 70, 230); g.lineTo(W / 2 + 60, 340); g.quadraticCurveTo(W / 2 + 30, 400, W / 2, 420); g.quadraticCurveTo(W / 2 - 30, 400, W / 2 - 60, 340); g.lineTo(W / 2 - 70, 230); g.closePath(); g.fill();
    g.strokeStyle = trim; g.lineWidth = 6; g.stroke(); star(g, W / 2, 300, 34, 0);
  }
  // folds: soft light and shade running down the cloth
  for (let x = 0; x < W; x++) { const k = Math.sin(x / W * Math.PI * 6) * 0.5 + Math.sin(x / W * Math.PI * 13 + 1) * 0.2; g.fillStyle = k > 0 ? `rgba(255,255,255,${k * 0.07})` : `rgba(10,0,20,${-k * 0.16})`; g.fillRect(x, 0, 1, H); }
  // shade under the shoulders
  { const sg = g.createLinearGradient(0, 0, 0, 120); sg.addColorStop(0, 'rgba(10,0,20,0.35)'); sg.addColorStop(1, 'rgba(10,0,20,0)'); g.fillStyle = sg; g.fillRect(0, 0, W, 120); }
  // v96 (Callum didn't like the thick borders): a fine edging instead: the cloth darkens softly towards its edges,
  // a thin line of muted gold runs a little in from each side, and the hem ends in soft scallops with a delicate
  // band of tiny motifs above them (the scallops are cut out of the cloth itself)
  const gold = mixHex(trim, col, 0.3), goldD = mixHex(gold, '#000000', 0.35), SC = 16, scH = 26;
  for (const [x0, dir] of [[0, 1], [W, -1]]) { const eg = g.createLinearGradient(x0, 0, x0 + dir * 46, 0); eg.addColorStop(0, 'rgba(10,0,20,0.45)'); eg.addColorStop(1, 'rgba(10,0,20,0)'); g.fillStyle = eg; g.fillRect(dir > 0 ? 0 : W - 46, 0, 46, H); }
  { const hg = g.createLinearGradient(0, H - 150, 0, H); hg.addColorStop(0, 'rgba(10,0,20,0)'); hg.addColorStop(1, 'rgba(10,0,20,0.35)'); g.fillStyle = hg; g.fillRect(0, H - 150, W, 150); }
  g.strokeStyle = goldD; g.lineWidth = 5; g.beginPath(); g.moveTo(14, 0); g.lineTo(14, H - scH - 46); g.lineTo(W - 14, H - scH - 46); g.lineTo(W - 14, 0); g.stroke();
  g.strokeStyle = gold; g.lineWidth = 2.5; g.stroke();
  g.strokeStyle = goldD; g.lineWidth = 1.5; g.beginPath(); g.moveTo(0, H - scH - 20); g.lineTo(W, H - scH - 20); g.stroke();
  // little motifs between the two lines: a diamond, then a dot
  for (let x = 30, i = 0; x < W - 20; x += 22, i++) { g.fillStyle = i % 2 ? goldD : gold; if (i % 2) { g.beginPath(); g.arc(x, H - scH - 33, 2.2, 0, Math.PI * 2); g.fill(); } else { g.beginPath(); g.moveTo(x, H - scH - 40); g.lineTo(x + 5, H - scH - 33); g.lineTo(x, H - scH - 26); g.lineTo(x - 5, H - scH - 33); g.closePath(); g.fill(); } }
  // scalloped hem: a thin gold piping along each scallop
  const sw = W / SC;
  g.strokeStyle = gold; g.lineWidth = 3; g.beginPath(); for (let i = 0; i < SC; i++) { g.moveTo(i * sw, H - scH - 4); g.quadraticCurveTo((i + 0.5) * sw, H + 6, (i + 1) * sw, H - scH - 4); } g.stroke();
  const ac = document.createElement('canvas'); ac.width = W / 4; ac.height = H / 4; const ax = ac.getContext('2d'); ax.scale(0.25, 0.25);
  ax.fillStyle = '#000'; ax.fillRect(0, 0, W, H); ax.fillStyle = '#fff'; ax.beginPath(); ax.moveTo(0, 0); ax.lineTo(W, 0); ax.lineTo(W, H - scH - 4);
  for (let i = SC - 1; i >= 0; i--) ax.quadraticCurveTo((i + 0.5) * sw, H + 4, i * sw, H - scH - 4);
  ax.closePath(); ax.fill();
  const alpha = new THREE.CanvasTexture(ac);
  const map = new THREE.CanvasTexture(cv); map.colorSpace = THREE.SRGBColorSpace; map.anisotropy = 4;
  const glows = design === 'stars' || design === 'zodiac' || design === 'astral' || design === 'flame' || design === 'prism';
  const emis = glows ? new THREE.CanvasTexture(ev) : null; if (emis) emis.colorSpace = THREE.SRGBColorSpace;
  const r = { map, emis, alpha }; capeTexCache.set(key, r); return r;
}
// v96: trims read as old gold or rich thread rather than bright neon: very vivid, light trims lose some
// saturation and brightness and take a touch of the garment's own colour
const _stH = {};
function softTrim(c, base) {
  const t = new THREE.Color(c); t.getHSL(_stH);
  if (_stH.s > 0.55 && _stH.l > 0.45) t.setHSL(_stH.h, _stH.s * 0.72, _stH.l * 0.86);
  return mixHex('#' + t.getHexString(), base || c, 0.1);
}
const clothTexCache = new Map();
// v94: cloth gets its outfit's own embroidery (stars, flames, leaves, frost, dragon scales, damask, runes, waves, petals),
// robes get a front panel down the opening, rare outfits (rich) get a second embroidered band, and the shimmering
// ones have their embroidery glow softly (emis: a matching glow map)
function clothTex(col, trim, style, pat = '', rich = 0) {
  const key = col + trim + style + pat + rich; if (clothTexCache.has(key)) return clothTexCache.get(key);
  // u runs round the garment (0 = front centre), v runs down it: the top of the canvas is the hem
  const W = 512, H = 256, cv = document.createElement('canvas'); cv.width = W; cv.height = H; const g = cv.getContext('2d');
  let ev = null, e = null; if (rich >= 2) { ev = document.createElement('canvas'); ev.width = W; ev.height = H; e = ev.getContext('2d'); e.fillStyle = '#000'; e.fillRect(0, 0, W, H); }
  let seed = 11; for (const ch of key) seed = (seed * 31 + ch.charCodeAt(0)) % 2147483647; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  { const bg = g.createLinearGradient(0, 0, 0, H); bg.addColorStop(0, mixHex(col, '#120a20', 0.22)); bg.addColorStop(1, mixHex(col, '#ffffff', 0.06)); g.fillStyle = bg; g.fillRect(0, 0, W, H); }
  const bh = style === 'robe' || style === 'sleeve' ? 26 : 30, y0 = 12 + bh + (rich ? 18 : 0); // the pattern starts above the hem band(s)
  // the embroidery, drawn in a thread colour between the trim and the cloth (and on the glow map too when it shimmers)
  const pc = mixHex(trim, col, 0.3), both = (f) => { g.save(); f(g, pc); g.restore(); if (e) { e.save(); e.globalAlpha = 1; f(e, '#ffffff'); e.restore(); } };
  const spread = (n, f) => { for (let i = 0; i < n; i++) { const x = rnd() * W, y = y0 + 6 + rnd() * (H - y0 - 10); both((c, cl) => { c.translate(x, y); f(c, cl, rnd); }); } };
  const star4 = (c, r) => { c.beginPath(); for (let i = 0; i < 8; i++) { const rr = i % 2 ? r * 0.3 : r, a = i * Math.PI / 4; c.lineTo(Math.cos(a) * rr, Math.sin(a) * rr); } c.closePath(); c.fill(); };
  if (!pat) {
    // a faint woven pattern of little diamonds
    g.fillStyle = mixHex(col, trim, 0.18); g.globalAlpha = 0.45;
    for (let y = 40; y < H; y += 34) for (let x = (y / 34) % 2 ? 0 : 16; x < W; x += 32) { g.beginPath(); g.moveTo(x, y - 5); g.lineTo(x + 4, y); g.lineTo(x, y + 5); g.lineTo(x - 4, y); g.closePath(); g.fill(); }
    g.globalAlpha = 1;
  } else if (pat === 'stars') {
    spread(26, (c, cl, r) => { c.globalAlpha = 0.85; c.fillStyle = cl; star4(c, 4 + r() * 6); });
    spread(60, (c, cl, r) => { c.globalAlpha = 0.6; c.fillStyle = cl; c.beginPath(); c.arc(0, 0, 0.8 + r() * 1.2, 0, Math.PI * 2); c.fill(); });
    // a few little crescent moons
    spread(4, (c, cl) => { c.globalAlpha = 0.8; c.fillStyle = cl; c.beginPath(); c.arc(0, 0, 7, 0, Math.PI * 2); c.arc(3, -2, 6, 0, Math.PI * 2, true); c.fill('evenodd'); });
  } else if (pat === 'flame') {
    // flame tongues licking up from the hem
    both((c, cl) => { c.fillStyle = cl; c.globalAlpha = 0.55; c.beginPath(); c.moveTo(0, y0); for (let x = 0; x <= W; x += 32) { const h2 = 40 + ((x * 7919) % 50); c.quadraticCurveTo(x + 6, y0 + h2 * 0.6, x + 14, y0 + h2); c.quadraticCurveTo(x + 18, y0 + h2 * 0.5, x + 32, y0); } c.closePath(); c.fill(); });
    spread(30, (c, cl, r) => { c.globalAlpha = 0.6; c.fillStyle = cl; c.beginPath(); c.ellipse(0, 0, 1.5, 3 + r() * 2, 0, 0, Math.PI * 2); c.fill(); });
  } else if (pat === 'leaf' || pat === 'petal') {
    spread(pat === 'leaf' ? 30 : 34, (c, cl, r) => { c.rotate(r() * 6.3); c.globalAlpha = 0.6; c.fillStyle = cl;
      if (pat === 'leaf') { c.beginPath(); c.ellipse(0, 0, 9, 4, 0, 0, Math.PI * 2); c.fill(); c.strokeStyle = cl; c.lineWidth = 1.2; c.beginPath(); c.moveTo(-14, 0); c.lineTo(9, 0); c.stroke(); }
      else for (let k = 0; k < 5; k++) { c.rotate(Math.PI * 0.4); c.beginPath(); c.ellipse(0, 5, 3, 5, 0, 0, Math.PI * 2); c.fill(); } });
  } else if (pat === 'frost') {
    spread(22, (c, cl, r) => { c.globalAlpha = 0.7; c.strokeStyle = cl; c.lineWidth = 1.4; const s = 5 + r() * 5; c.beginPath(); for (let k = 0; k < 6; k++) { const a = k * Math.PI / 3; c.moveTo(0, 0); c.lineTo(Math.cos(a) * s, Math.sin(a) * s); c.moveTo(Math.cos(a) * s * 0.6 + Math.cos(a + 0.8) * 3, Math.sin(a) * s * 0.6 + Math.sin(a + 0.8) * 3); c.lineTo(Math.cos(a) * s * 0.6, Math.sin(a) * s * 0.6); c.lineTo(Math.cos(a) * s * 0.6 + Math.cos(a - 0.8) * 3, Math.sin(a) * s * 0.6 + Math.sin(a - 0.8) * 3); } c.stroke(); });
  } else if (pat === 'scale') {
    // overlapping dragon scales
    both((c, cl) => { c.strokeStyle = cl; c.globalAlpha = 0.45; c.lineWidth = 1.6; for (let y = y0 + 4, row = 0; y < H + 8; y += 11, row++) for (let x = row % 2 ? 0 : 8; x < W + 16; x += 16) { c.beginPath(); c.arc(x, y, 8, 0, Math.PI); c.stroke(); } });
  } else if (pat === 'damask') {
    both((c, cl) => { c.fillStyle = cl; c.globalAlpha = 0.4; for (let y = y0 + 26, row = 0; y < H; y += 54, row++) for (let x = row % 2 ? 32 : 0; x <= W; x += 64) {
      c.save(); c.translate(x, y); c.beginPath(); c.moveTo(0, -14); c.quadraticCurveTo(7, -4, 0, 12); c.quadraticCurveTo(-7, -4, 0, -14); c.fill();
      for (const sx of [-1, 1]) { c.beginPath(); c.ellipse(sx * 8, 2, 6, 3, sx * 0.6, 0, Math.PI * 2); c.fill(); } c.restore(); } });
  } else if (pat === 'rune') {
    // angular runes set in a row of little frames
    both((c, cl) => { c.strokeStyle = cl; c.globalAlpha = 0.55; c.lineWidth = 1.8; for (let y = y0 + 22; y < H - 10; y += 48) for (let x = 14; x < W; x += 40) {
      const k = (x * 13 + y * 7) % 5; c.beginPath(); c.moveTo(x, y - 9); c.lineTo(x, y + 9);
      if (k === 0) { c.moveTo(x, y - 9); c.lineTo(x + 7, y - 3); c.lineTo(x, y + 2); } else if (k === 1) { c.moveTo(x - 6, y - 4); c.lineTo(x + 6, y + 4); } else if (k === 2) { c.moveTo(x, y - 2); c.lineTo(x + 7, y - 9); c.moveTo(x, y + 2); c.lineTo(x - 7, y + 9); } else if (k === 3) { c.moveTo(x - 6, y - 9); c.lineTo(x + 6, y - 9); } else { c.moveTo(x, y); c.lineTo(x + 6, y + 6); c.lineTo(x + 6, y - 6); c.closePath(); }
      c.stroke(); } });
  } else if (pat === 'wave') {
    both((c, cl) => { c.strokeStyle = cl; c.globalAlpha = 0.5; c.lineWidth = 2; for (let y = y0 + 12; y < H; y += 22) { c.beginPath(); for (let x = 0; x <= W; x += 4) c.lineTo(x, y + Math.sin(x / 512 * Math.PI * 16 + y) * 4); c.stroke(); } });
  } else if (pat === 'bolt') {
    spread(14, (c, cl, r) => { c.globalAlpha = 0.65; c.fillStyle = cl; c.rotate(r() - 0.5); c.beginPath(); c.moveTo(-2, -12); c.lineTo(5, -12); c.lineTo(1, -2); c.lineTo(6, -2); c.lineTo(-4, 12); c.lineTo(-1, 1); c.lineTo(-6, 1); c.closePath(); c.fill(); });
  }
  // folds: vertical light and shade
  for (let x = 0; x < W; x++) { const k = Math.sin(x / W * Math.PI * 16) * 0.6 + Math.sin(x / W * Math.PI * 38 + 2) * 0.25; g.fillStyle = k > 0 ? `rgba(255,255,255,${k * 0.06})` : `rgba(15,5,25,${-k * 0.14})`; g.fillRect(x, 0, 1, H); }
  // robes: an embroidered front panel down the opening (u = 0 is the front, so it wraps round the canvas edges)
  if (style === 'robe') {
    const pw = 22, pn = mixHex(col, trim, 0.28), ln = mixHex(trim, '#000000', 0.2);
    for (const x0 of [-pw, W - pw]) { g.fillStyle = pn; g.fillRect(x0, 0, pw * 2, H); g.fillStyle = trim; g.fillRect(x0 - 3, 0, 4, H); g.fillRect(x0 + pw * 2 - 1, 0, 4, H); g.fillStyle = ln; g.fillRect(x0 - 4, 0, 1.5, H); g.fillRect(x0 + pw * 2 + 3, 0, 1.5, H); }
    g.fillStyle = trim; for (let y = 10; y < H; y += 22) for (const x of [0, W]) { g.beginPath(); g.moveTo(x, y - 6); g.lineTo(x + 5, y); g.lineTo(x, y + 6); g.lineTo(x - 5, y); g.closePath(); g.fill(); }
  }
  // embroidered hem: a band in the trim colour with a running pattern and stitching
  const band = (y, h) => {
    g.fillStyle = mixHex(trim, col, 0.15); g.fillRect(0, y, W, h);
    g.fillStyle = mixHex(trim, '#000000', 0.3); g.fillRect(0, y + h, W, 2); g.fillRect(0, y - 1, W, 2);
    g.fillStyle = mixHex(col, '#120a20', 0.1);
    for (let x = 0; x < W; x += 24) { g.beginPath(); g.moveTo(x, y + h / 2); g.lineTo(x + 12, y + 3); g.lineTo(x + 24, y + h / 2); g.lineTo(x + 12, y + h - 3); g.closePath(); g.fill(); }
    g.fillStyle = mixHex(trim, '#ffffff', 0.4); for (let x = 12; x < W; x += 24) { g.beginPath(); g.arc(x, y + h / 2, Math.min(2.6, h / 6), 0, Math.PI * 2); g.fill(); }
    g.fillStyle = mixHex(trim, '#ffffff', 0.3); for (let x = 0; x < W; x += 10) g.fillRect(x, y + h + 6, 5, 1.5);
  };
  band(4, bh);
  // rare outfits: a second, thinner band of gold-thread scrollwork above the hem
  if (rich) { const y = 4 + bh + 12; g.fillStyle = mixHex(trim, col, 0.5); g.fillRect(0, y, W, 9); g.strokeStyle = mixHex(trim, '#ffffff', 0.35); g.lineWidth = 1.5; g.beginPath(); for (let x = 0; x < W; x += 18) { g.moveTo(x, y + 4.5); g.quadraticCurveTo(x + 4.5, y - 1, x + 9, y + 4.5); g.quadraticCurveTo(x + 13.5, y + 10, x + 18, y + 4.5); } g.stroke(); }
  const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = THREE.RepeatWrapping; t.anisotropy = 4;
  if (ev) { const et = new THREE.CanvasTexture(ev); et.colorSpace = THREE.SRGBColorSpace; et.wrapS = THREE.RepeatWrapping; t.userData.emis = et; }
  clothTexCache.set(key, t); return t;
}
// v94: plate armour: brushed metal with a bright shine down the front, darker sides, engraved lines along the edges;
// leather armour instead gets a stitched seam and soft scuffs
function plateTex(col, trim, leather) {
  const key = 'p' + col + trim + leather; if (clothTexCache.has(key)) return clothTexCache.get(key);
  const W = 256, H = 128, cv = document.createElement('canvas'); cv.width = W; cv.height = H; const g = cv.getContext('2d');
  for (let x = 0; x < W; x++) { const u = x / W, f = Math.cos(u * Math.PI * 2); // 1 at the front, -1 at the back
    const k = leather ? 0.9 + f * 0.1 : 0.84 + f * 0.12 + Math.max(0, 1 - Math.abs(u - 0.09) * 16) * 0.3 + Math.max(0, 1 - Math.abs(u - 0.91) * 16) * 0.3;
    g.fillStyle = k > 1 ? mixHex(col, '#ffffff', Math.min(0.3, k - 1)) : mixHex(col, '#0e0816', 1 - k); g.fillRect(x, 0, 1, H); }
  if (leather) { g.fillStyle = 'rgba(40,20,5,0.12)'; for (let i = 0; i < 40; i++) g.fillRect(((i * 97) % W), ((i * 53) % H), 8 + (i % 5) * 3, 2); g.strokeStyle = mixHex(trim, '#ffffff', 0.25); g.setLineDash([5, 4]); g.lineWidth = 1.5; for (const y of [8, H - 8]) { g.beginPath(); g.moveTo(0, y); g.lineTo(W, y); g.stroke(); } g.beginPath(); g.moveTo(1, 0); g.lineTo(1, H); g.moveTo(W - 1, 0); g.lineTo(W - 1, H); g.stroke(); }
  else { g.strokeStyle = mixHex(trim, '#000000', 0.15); g.lineWidth = 2; for (const y of [10, H - 12]) { g.beginPath(); g.moveTo(0, y); g.lineTo(W, y); g.stroke(); } g.strokeStyle = 'rgba(255,255,255,0.35)'; g.lineWidth = 1; for (const y of [13, H - 9]) { g.beginPath(); g.moveTo(0, y); g.lineTo(W, y); g.stroke(); } }
  const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = THREE.RepeatWrapping;
  clothTexCache.set(key, t); return t;
}
function sbRestRig() {
  if (sbRest) return sbRest;
  const r = SkeletonUtils.clone(sbG.scene); r.updateMatrixWorld(true);
  sbRest = {}; r.traverse((o) => { if (o.isBone) sbRest[o.name] = o; });
  return sbRest;
}
function sbDress(a) {
  const h = a.sb, sp = a.sbSpec; if (!h || !sp) return;
  const key = JSON.stringify(sp); if (key === a.sbKey) return; a.sbKey = key;
  if (h.parts) for (const m of h.parts) m.removeFromParent();
  if (h.cape) { h.cape.removeFromParent(); h.cape = null; }
  h.parts = [];
  const glow = sp.glow || 0;
  sbPaint(h, [sp.skin, sp.glove || sp.skin, sp.boot, sp.bootHi || sp.boot, sp.leg, sp.sleeve || sp.top, sp.top], glow);
  const rest = sbRestRig(), live = {}; h.root.traverse((o) => { if (o.isBone) live[o.name] = o; });
  const W2L = new THREE.Matrix4(), M = new THREE.Matrix4(), q = new THREE.Quaternion(), sc = new THREE.Vector3();
  const mc = new Map(), mat = (c, g = 0, ex = {}) => { const k = c + '|' + g + '|' + (ex.side || 0); if (!mc.has(k)) mc.set(k, toon(c, g ? { emissive: new THREE.Color(c).multiplyScalar(g), ...ex } : ex)); return mc.get(k); };
  const put = (bn, geo, mats, pos, rot, size) => {
    const bone = rest[bn]; if (!bone || !live[bn]) return null;
    const m = new THREE.Mesh(geo); registerMesh(m, mats); m.castShadow = bn === 'pelvis'; // small pieces skip the shadow pass
    q.setFromEuler(rot); M.compose(pos, q, sc.copy(size));
    W2L.copy(bone.matrixWorld).invert().multiply(M); W2L.decompose(m.position, m.quaternion, m.scale);
    live[bn].add(m); h.parts.push(m); return m;
  };
  const V = (x, y, z) => new THREE.Vector3(x, y, z), E = (x, y, z) => new THREE.Euler(x, y, z), one = V(1, 1, 1);
  // v90: robes, tunics and sleeves are painted cloth: soft folds, a woven pattern and an embroidered hem in the trim colour
  // (v94: plus the outfit's own embroidery; sleeves and mantles use the same cloth without the robe's front panel)
  const fem = sp.sex === 'f', rich = sp.rich || 0, armour = sp.style === 'armour', robe = sp.style === 'robe';
  const tr0 = softTrim(sp.trim, sp.top);
  const clothT = clothTex(sp.top, tr0, sp.style, sp.pat, rich), sleeveT = robe ? clothTex(sp.top, tr0, 'sleeve', sp.pat, rich) : clothT;
  const clothM = (t) => toon('#ffffff', { side: THREE.DoubleSide, map: t, ...(t.userData.emis ? { emissive: new THREE.Color(mixHex(sp.trim, '#ffffff', 0.3)), emissiveMap: t.userData.emis, emissiveIntensity: 0.5 + glow } : glow ? { emissive: new THREE.Color(sp.top).multiplyScalar(glow * 0.4) } : {}) });
  const top = clothM(clothT), sleeveM = sleeveT === clothT ? top : clothM(sleeveT);
  // (few colours on purpose: the pieces on each bone that share a colour are merged into one draw at the end, so buckles,
  // buttons, rivets and rims reuse the trim, and the belt and pouch share the tunic's under-layer colour)
  const trim = mat(tr0, glow ? 0.1 + glow * 0.5 : 0), metal = trim, under = mat(sp.under || mixHex(sp.leg, sp.boot, 0.45), 0, { side: THREE.DoubleSide });
  const sx = fem ? 0.95 : 1; // her shoulders sit a little narrower
  // pieces on the pelvis are shaped for each build already, so they ignore the hips' own widening (SB_SHAPE)
  const [, hx, hz] = SB_SHAPE[fem ? 'f' : 'm'][0];
  // waist pieces: a long flared robe or a short tunic (with a darker under-layer peeking below), each with a trim hem
  // (the body's middle sits a touch forward of the hip bone, ZC; garments are a little deeper than wide so legs stay inside)
  const W = 1.02, ZC = 0.01;
  if (robe) {
    put('pelvis', fem ? sbSkirtGeoF : sbSkirtGeo, top, V(0, W, ZC), E(0, 0, 0), V(1 / hx, 1, 0.98 / hz));
    put('pelvis', sbRing, trim, V(0, W - 0.935, ZC), E(Math.PI / 2, 0, 0), V(0.338 / hx, 0.338 * 0.98 / hz, 0.13));
    // a sash knotted at the hip, its two tails hanging down the skirt
    const sash = trim, sa = 0.62;
    for (const [len, da] of [[0.3, 0], [0.22, 0.2]]) put('pelvis', sbBand, sash, V(Math.sin(sa + da) * 0.205 / hx, W - 0.03 - len / 2, (Math.cos(sa + da) * 0.205 * 0.98 + ZC) / hz), new THREE.Euler(-0.2, sa + da, 0, 'YXZ'), V(0.042, len, 0.01));
    put('pelvis', sbGem, sash, V(Math.sin(sa) * 0.16 / hx, W + 0.01, (Math.cos(sa) * 0.17 * 0.98 + ZC) / hz), E(0, sa, Math.PI / 4), V(0.03, 0.03, 0.022));
  } else {
    const tg = fem ? sbTunicGeoF : sbTunicGeo, hem = fem ? 0.415 : 0.325, hr = fem ? 0.276 : 0.233;
    put('pelvis', tg, top, V(0, W, ZC), E(0, 0, 0), V(1 / hx, 1, 0.86 / hz));
    put('pelvis', tg, under, V(0, W, ZC), E(0, 0, 0), V(0.99 / hx, 1.14, 0.85 / hz));
    put('pelvis', sbRing, trim, V(0, W - hem, ZC), E(Math.PI / 2, 0, 0), V(hr / hx, hr * 0.86 / hz, 0.12));
    // a leather pouch on the right hip
    const pa = -1.05, pr = fem ? 0.215 : 0.2;
    put('pelvis', sbBand, under, V(Math.sin(pa) * pr / hx, W - 0.085, (Math.cos(pa) * pr * 0.86 + ZC) / hz), new THREE.Euler(-0.15, pa, 0, 'YXZ'), V(0.065, 0.07, 0.035));
    put('pelvis', sbGem, metal, V(Math.sin(pa) * (pr + 0.02) / hx, W - 0.07, (Math.cos(pa) * (pr + 0.02) * 0.86 + ZC) / hz), E(0, pa, Math.PI / 4), V(0.012, 0.012, 0.008));
  }
  // belt (in the under-layer colour, or the trim colour on robes) with a buckle round a gem
  // (sized to sit just outside the waist, which is fuller in front than behind)
  const br = fem ? 0.158 : 0.176, bz = br * 0.86 + 0.012;
  put('pelvis', sbRing, robe ? trim : under, V(0, W + 0.01, ZC), E(Math.PI / 2, 0, 0), V(br / hx, bz / hz, 0.17));
  put('pelvis', sbBand, metal, V(0, W + 0.01, (bz + ZC + 0.006) / hz), E(0, 0, 0), V(0.05, 0.044, 0.012));
  put('pelvis', sbGem, mat(sp.gem || '#ffd34a', 0.35), V(0, W + 0.01, (bz + ZC + 0.014) / hz), E(0, 0, Math.PI / 4), V(0.018, 0.018, 0.01));
  // the chest: tunics get a row of buttons, robes a shoulder mantle, armour a breastplate
  if (!robe && !armour) {
    for (const y of [1.12, 1.19, 1.26]) put('spine_02', sbGem, trim, V(0, y, 0.157 - (y - 1.12) * 0.07), E(0, 0, Math.PI / 4), V(0.017, 0.017, 0.01));
    // hers is fitted under the bust with a trim band (an empire line), which shapes the bodice
    if (fem) put('spine_02', sbRing, trim, V(0, 1.2, 0.03), E(Math.PI / 2, 0, 0), V(0.165, 0.128, 0.09));
  }
  if (robe) {
    put('spine_03', sbMantleGeo, sleeveM, V(0, 0, -0.012), E(0, 0, 0), V(1, 1, 0.84));
    put('spine_03', sbGem, trim, V(0, 1.4, 0.175), E(0, 0, Math.PI / 4), V(0.026, 0.03, 0.014)); // the mantle's brooch
  }
  if (sp.hiCollar) { put('spine_03', sbHiCollarGeo, robe ? sleeveM : top, V(0, 0, -0.01), E(0, 0, 0), V(1, 1, 0.9)); }
  // collar (on robes it edges the mantle's neckline)
  if (sp.collar !== false) put('spine_03', sbRingS, trim, robe ? V(0, 1.474, -0.012) : V(0, 1.445, -0.02), E(Math.PI / 2 + (robe ? 0 : 0.3), 0, 0), robe ? V(0.1, 0.084, 0.16) : V(0.098, 0.088, 0.22));
  const pm = mat(sp.pads || sp.top, glow * 0.4), tm = mat(sp.padTrim || sp.trim, glow * 0.5), layers = sp.layers || 1;
  const rivet = tm;
  if (armour) {
    // a breastplate shell (brushed metal or stitched leather) with trim bands at the waist and neckline, rivets along the
    // bottom band on proper plate, and an emblem gem
    const plate = toon('#ffffff', { map: plateTex(sp.plate || sp.top, sp.padTrim || sp.trim, layers < 2), ...(glow ? { emissive: new THREE.Color(sp.plate || sp.top).multiplyScalar(glow * 0.3) } : {}) });
    put('spine_02', sbPlateGeo, plate, V(0, 0, 0.012), E(0, 0, 0), V(1, 1, 0.8));
    put('spine_02', sbRing, tm, V(0, 1.085, 0.012), E(Math.PI / 2, 0, 0), V(0.166, 0.166 * 0.8, 0.12));
    put('spine_02', sbRing, tm, V(0, 1.452, 0.012), E(Math.PI / 2, 0, 0), V(0.122, 0.122 * 0.8, 0.11));
    if (layers >= 2) for (let i = -3; i <= 3; i++) { const a = i * 0.36; put('spine_02', sbGem, rivet, V(Math.sin(a) * 0.17, 1.1, Math.cos(a) * 0.17 * 0.8 + 0.017), E(0, a, Math.PI / 4), V(0.009, 0.009, 0.006)); }
    if (sp.gem) put('spine_02', sbGem, mat(sp.gem, 0.5), V(0, 1.29, 0.162), E(0, 0, 0), V(0.03, 0.042, 0.018));
  }
  // sleeves: wide bell cuffs on robes, bracers on plate, flared gauntlet cuffs over gloves, a neat cuff otherwise
  for (const sd of ['l', 'r']) {
    const a0 = rest['lowerarm_' + sd], a1 = rest['hand_' + sd]; if (!a0 || !a1) continue;
    const p0 = V(0, 0, 0).setFromMatrixPosition(a0.matrixWorld), p1 = V(0, 0, 0).setFromMatrixPosition(a1.matrixWorld), dir = p1.clone().sub(p0).normalize();
    const e = new THREE.Euler().setFromQuaternion(new THREE.Quaternion().setFromUnitVectors(V(0, -1, 0), dir));
    const eu = new THREE.Euler().setFromQuaternion(new THREE.Quaternion().setFromUnitVectors(V(0, 1, 0), dir));
    if (robe) {
      put('lowerarm_' + sd, sbSleeveGeo, sleeveM, p0.clone().lerp(p1, 0.38), e, one);
      put('lowerarm_' + sd, sbRingS, trim, p0.clone().lerp(p1, 0.38).addScaledVector(dir, 0.215), e.clone(), V(0.094, 0.094, 0.1)).rotateX(Math.PI / 2);
    } else if (armour && layers >= 2) {
      put('lowerarm_' + sd, sbCyl, pm, p0.clone().lerp(p1, 0.72), e, V(0.048, 0.13, 0.048));
      for (const k of [0.53, 0.91]) put('lowerarm_' + sd, sbRingS, pm, p0.clone().lerp(p1, k), e.clone(), V(0.05, 0.05, 0.1)).rotateX(Math.PI / 2);
    } else if (sp.glove) {
      const gm = mat(sp.glove, glow * 0.3);
      put('lowerarm_' + sd, sbSleeveGeo, gm, p0.clone().lerp(p1, 0.97), eu, V(0.82, 0.5, 0.82));
      put('lowerarm_' + sd, sbRingS, gm, p0.clone().lerp(p1, 0.97).addScaledVector(dir, -0.108), e.clone(), V(0.077, 0.077, 0.1)).rotateX(Math.PI / 2);
    } else {
      put('lowerarm_' + sd, sbRingS, trim, p0.clone().lerp(p1, 0.86), e.clone(), V(0.046, 0.046, 0.12)).rotateX(Math.PI / 2);
    }
    // tall boots end in a turned-down cuff below the knee, with a strap round the ankle
    const c0 = rest['calf_' + sd]; if (c0) {
      const cp = V(0, 0, 0).setFromMatrixPosition(c0.matrixWorld), cuff = mat(sp.bootCuff || mixHex(sp.boot, '#ffffff', 0.18));
      put('calf_' + sd, sbRingS, cuff, V(cp.x, 0.4, cp.z + 0.005), E(Math.PI / 2, 0, 0), V(0.062, 0.066, 0.3));
      put('calf_' + sd, sbRingS, cuff, V(cp.x * 1.04, 0.2, cp.z - 0.005), E(Math.PI / 2 + 0.12, 0, 0), V(0.05, 0.055, 0.16));
    }
  }
  // armour: small, neat pauldrons sitting on the shoulders (they ride the collarbone, so they stay put as the arms
  // move): a domed cap with a trim rim, a second plate below it on heavier armour, a rivet or gem on top
  if (sp.pads) {
    for (const sd of ['l', 'r']) {
      const out = sd === 'l' ? 1 : -1, cb = 'clavicle_' + sd;
      put(cb, sbDome, pm, V(out * 0.168 * sx, 1.462, -0.035), E(0, 0, -out * 0.42), V(0.096, 0.066, 0.1));
      put(cb, sbRingS, tm, V(out * 0.168 * sx, 1.462, -0.035), new THREE.Euler(Math.PI / 2, 0, -out * 0.42, 'ZYX'), V(0.096, 0.1, 0.07));
      if (layers >= 2) { put(cb, sbDome, pm, V(out * 0.205 * sx, 1.418, -0.035), E(0, 0, -out * 0.9), V(0.072, 0.045, 0.084)); put(cb, sbRingS, tm, V(out * 0.205 * sx, 1.418, -0.035), new THREE.Euler(Math.PI / 2, 0, -out * 0.9, 'ZYX'), V(0.072, 0.084, 0.065)); }
      put(cb, sbGem, layers >= 3 ? mat(sp.gem || sp.trim, 0.4) : rivet, V(out * 0.185 * sx, 1.512, -0.035), E(0, 0, -out * 0.42), layers >= 3 ? V(0.016, 0.022, 0.016) : V(0.011, 0.011, 0.011));
    }
  }
  // a cape hangs from the shoulders
  if (sp.cape) {
    // the cape is its own piece (not merged) so it can sway: it lifts behind you when you run
    const cg = new THREE.Group(), ct = capeTex(sp.capeDesign || 'plain', sp.cape, sp.capeTrim || sp.trim);
    // the outside of the cape (the back face, seen from behind) is painted; the inside is a plain darker lining
    const cm = toon('#ffffff', { side: THREE.BackSide, map: ct.map, alphaMap: ct.alpha, alphaTest: 0.5, ...(ct.emis ? { emissive: new THREE.Color('#ffffff'), emissiveMap: ct.emis, emissiveIntensity: 0.55 + (sp.capeGlow || 0) } : {}) });
    const lm = toon(mixHex(sp.cape, '#140a20', 0.4), { side: THREE.FrontSide, alphaMap: ct.alpha, alphaTest: 0.5 });
    const body = new THREE.Mesh(sbCapeGeo); registerMesh(body, cm); body.castShadow = true; cg.add(body);
    const lining = new THREE.Mesh(sbCapeGeo); registerMesh(lining, lm); cg.add(lining);
    if (sp.capeDesign === 'astral' && ct.emis) cg.userData.drift = ct.emis;
    const bone = rest.spine_03, live3 = live.spine_03;
    if (bone && live3) {
      M.compose(V(0, 1.44, -0.13), q.setFromEuler(E(0.06, 0, 0)), one); W2L.copy(bone.matrixWorld).invert().multiply(M); W2L.decompose(cg.position, cg.quaternion, cg.scale);
      live3.add(cg); h.cape = cg; cg.userData.q0 = cg.quaternion.clone();
      for (const m of [body, lining]) markStencil(m);
      // a clasp at each shoulder
      put('spine_03', sbGem, mat(sp.capeTrim || sp.trim, 0.3), V(0.13, 1.43, 0.02), E(0, 0, Math.PI / 4), V(0.022, 0.022, 0.014));
      put('spine_03', sbGem, mat(sp.capeTrim || sp.trim, 0.3), V(-0.13, 1.43, 0.02), E(0, 0, Math.PI / 4), V(0.022, 0.022, 0.014));
    }
  } else h.cape = null;
  // fewer draw calls: the pieces on each bone that share a colour become one mesh
  const groups = new Map();
  for (const m of h.parts) { const k = m.parent.uuid + '|' + m.userData.mats.toon.uuid; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(m); }
  h.parts = [];
  for (const list of groups.values()) {
    if (list.length === 1) { h.parts.push(list[0]); continue; }
    const geos = list.map((m) => { m.updateMatrix(); const g = (m.geometry.index ? m.geometry.toNonIndexed() : m.geometry.clone()); g.applyMatrix4(m.matrix); for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(k)) g.deleteAttribute(k); return g; });
    const merged = mergeGeometries(geos, false); if (!merged) { h.parts.push(...list); continue; }
    const bone = list[0].parent, mm = new THREE.Mesh(merged); registerMesh(mm, list[0].userData.mats); mm.castShadow = bone.name === 'pelvis';
    for (const m of list) m.removeFromParent();
    bone.add(mm); h.parts.push(mm);
  }
  for (const m of h.parts) markStencil(m); // the outline post pass draws their edges; no extra ink shells (always-drawn) per piece
}
// what a hero wears, from their look, their equipped outfit and their armour
function sbSpec(L, eq = {}, armour = null) {
  const skin = skinOf(L), oc = eq.outfit && COS.outfit[eq.outfit];
  if (oc && oc.skin) return null; // the skeleton looks keep their own bodies
  const capeC = eq.cape && COS.cape[eq.cape];
  const tunic = L.outfit && L.outfit !== 'none' ? tone(LOOK_COLOURS[L.outfit][1], L.outfitShade) : '#4a72c0';
  const tr = L.trim && L.trim !== 'none' ? tone(LOOK_COLOURS[L.trim][1], L.trimShade) : '#e8c45a';
  // v90: a cape only shows when one is worn in the cape slot (and the Looks "Cape" switch isn't off)
  const cape = capeC && L.cape !== false ? capeC.col : null;
  const base = { skin, sex: L.sex || 'm', boot: '#5a3a24', leg: '#4a3a5a', cape, capeGlow: capeC ? capeC.glow || 0 : 0, capeDesign: capeC ? capeC.design || 'plain' : null, capeTrim: capeC ? capeC.trim || null : null };
  if (oc) {
    // v94: knights wear real plate (breastplate, pauldrons, bracers, knee guards); rarer outfits get their own embroidery,
    // a second embroidered band (rare) and glowing embroidery (shimmering or top rarity); grand robes and vampire coats
    // get a tall collar
    const r = oc.r || 0, knight = oc.style === 'knight', st = oc.style === 'robe' ? 'robe' : knight ? 'armour' : 'tunic', deep = mixHex(oc.body, '#1a1030', 0.35);
    return { ...base, style: st, top: oc.body, trim: oc.trim, leg: deep, boot: mixHex(oc.trim, '#3a2414', 0.7), glove: st === 'robe' ? null : mixHex(oc.trim, '#3a2414', 0.5), glow: oc.glow || 0,
      pads: knight ? mixHex(oc.helm || oc.body, '#ffffff', 0.15) : null, plate: knight ? mixHex(oc.helm || oc.body, '#ffffff', 0.08) : null, padTrim: oc.trim, layers: knight ? (r >= 5 ? 3 : 2) : 1, gem: r >= 3 ? oc.trim : null,
      pat: oc.pat || '', rich: oc.shimmer || r >= 5 ? 2 : r >= 3 ? 1 : 0, hiCollar: oc.style === 'vamp' || (st === 'robe' && r >= 4) };
  }
  const A = armour && ARMOUR_LOOK[armour];
  if (A) return { ...base, style: 'armour', top: A.col, sleeve: mixHex(tunic, '#000000', 0.08), trim: A.trim, leg: mixHex(tunic, '#1a1030', 0.45), boot: mixHex(A.trim, '#2a1a10', 0.5), glove: A.trim,
    plate: A.col, pads: mixHex(A.col, '#ffffff', 0.3), padTrim: A.trim, layers: A.layers || 1, gem: A.gem || null, glow: A.glow ? 0.3 : 0, pat: A.pat || '' };
  return { ...base, style: 'tunic', top: tunic, trim: tr, leg: mixHex(tunic, '#1a1030', 0.5) };
}
// townsfolk and crew: a look from their model and colour
function sbSpecNpc(model, tint, L) {
  const skin = skinOf(L || NPC_BASE), t = tint || { knight: '#6a8ad0', mage: '#7a4ac8', barbarian: '#a8683a', archer: '#4a8a4a', heroine: '#c8607a' }[model] || '#6a8ad0';
  const base = { skin, sex: model === 'heroine' || (L && L.sex === 'f') ? 'f' : 'm', boot: '#4a3020', leg: mixHex(t, '#1a1030', 0.5), top: t, trim: '#e8c45a' };
  if (model === 'mage') return { ...base, style: 'robe', trim: '#ffd25a' };
  if (model === 'knight') return { ...base, style: 'armour', top: '#c3cedc', sleeve: t, trim: '#7d8796', pads: '#c3cedc', padTrim: t, layers: 2, glove: '#7d8796', cape: tint ? t : null };
  if (model === 'barbarian') return { ...base, style: 'tunic', trim: '#6e3f1e', collar: false };
  return { ...base, style: 'tunic' };
}
const SB_MODELS = new Set(['knight', 'mage', 'barbarian', 'archer', 'heroine']);
// every frame, from headPose: start, move and pose the body
function sbPose(a) {
  if (ogLook) { if (a.sb) sbSet(a, false); return; }
  if (!a.sbSpec || !sbG) { if (a.sb && !a.sbSpec) sbSet(a, false); return; }
  if (!a.sb) sbSet(a, true);
  if (!a.sb) return;
  if (a.sbKey !== JSON.stringify(a.sbSpec)) sbDress(a);
  // townsfolk far off the screen keep their last pose until you come near
  if (a !== player && player && Math.abs(a.root.position.x - player.pos.x) + Math.abs(a.root.position.z - player.pos.z) > 90 && a.sb.mirror) return;
  sbTick(a, sbDt); sbHead(a);
}
// ---------- /dog ----------
// Admin prank: /dog name turns that hero into a dog until /undog name (or until they reload). Everyone online sees
// the dog, running, walking, biting and flopping over to match what the hero does. Model: Quaternius Shiba Inu (CC0),
// welded with smooth normals when packed (tools: packdog) so it looks less blocky. It only downloads the first time someone needs it.
let dogOn = false, dogG = null, dogLoad = null;
const DOG_SCALE = 0.75;
const DOG_ALIAS = { Idle: 'Idle', Idle_Combat: 'Idle', Walking_A: 'Walk', Walking_B: 'Walk', Running_A: 'Gallop', Running_B: 'Gallop', Hit_A: 'Idle_HitReact1', Hit_B: 'Idle_HitReact2', Death_A: 'Death', Jump_Full_Short: 'Gallop_Jump', Jump_Start: 'Gallop_Jump', Cheer: 'Idle_2', Interact: 'Eating', Use_Item: 'Eating' };
const DOG_LOOPS = new Set(['Idle', 'Walk', 'Gallop', 'Idle_2', 'Eating']);
function loadDog() {
  if (!dogLoad) dogLoad = loadModel('dog').then((g) => {
    dogG = g;
  }).catch((e) => { console.warn(e); dogLoad = null; });
  return dogLoad;
}
function dogSet(a, on) {
  if (!!a.dog === on) return;
  if (on) {
    if (!dogG) { loadDog(); return; }
    const d = a.dog = new Actor(dogG, { scale: DOG_SCALE });
    d.alias = DOG_ALIAS; d.root.position.copy(a.root.position);
    if (a === player) addSilhouette(d.root, '#ffe9a0');
    a.dogHid = []; a.root.traverse((o) => { if (o.isMesh && o.visible) { o.visible = false; a.dogHid.push(o); } });
    burst(a.root.position.clone().setY(1.5), '#e8c9a0', 40, 5, 1.3); sfx('special');
  } else {
    scene.remove(a.dog.root); a.dog.mixer.stopAllAction(); a.dog = null;
    for (const o of a.dogHid || []) o.visible = true; a.dogHid = null;
    burst(a.root.position.clone().setY(1.5), '#e8c9a0', 30, 5, 1.2);
  }
}
function dogTick(a, dt) {
  const d = a.dog; if (!d) return;
  if (now > (a.dogHideAt || 0)) { a.dogHideAt = now + 0.5; a.root.traverse((o) => { if (o.isMesh && o.visible) { o.visible = false; a.dogHid.push(o); } }); }
  d.root.visible = a.root.visible;
  d.root.position.copy(a.root.position); d.root.rotation.y = a.root.rotation.y;
  d.root.scale.setScalar(DOG_SCALE * a.root.scale.x / 1.3);
  const name = a.name || 'Idle', act = a.current;
  const clip = DOG_ALIAS[name] || (/Attack|Spellcast|Melee/.test(name) ? 'Attack' : /Running|Dodge/.test(name) ? 'Gallop' : /Walking/.test(name) ? 'Walk' : /Death/.test(name) ? 'Death' : /Hit/.test(name) ? 'Idle_HitReact1' : /Jump/.test(name) ? 'Gallop_Jump' : 'Idle');
  const restarted = act && (act !== d.mirrorAct || act.time + 0.02 < (d.mirrorT || 0)) && !DOG_LOOPS.has(clip);
  d.mirrorT = act ? act.time : 0;
  if (name !== d.mirror || restarted) {
    d.mirror = name; d.mirrorAct = act;
    const loop = DOG_LOOPS.has(clip);
    d.play(clip, { once: !loop, clamp: !loop, speed: clip === 'Gallop' ? 1.25 : clip === 'Attack' ? 1.4 : 1 });
  }
  d.mixer.update(dt);
}
function dogMe(on) {
  if (on === dogOn) return;
  if (on) { if (wolfOn) { wolfOn = false; wolfSet(player, false); } if (humanOn) { humanOn = false; humanSet(player, false); } }
  dogOn = on; profileKey = '';
  if (!on) dogSet(player, false); else loadDog();
  toast(on ? 'WOOF! An admin turned you into a dog!' : 'You are yourself again.', ICONS.star, on);
}
async function adminDog(rest, on) {
  if (!(await isAdmin())) { sys(net.on ? 'Only admins can use that command.' : 'Admin commands need you to be signed in and online.'); return; }
  const nm = rest.join(' ').trim();
  if (!nm || nm.toLowerCase() === 'me' || nm.toLowerCase() === heroName().toLowerCase()) { dogMe(on); sys(on ? 'Woof! You are a dog. Type /undog to change back.' : 'You are yourself again.'); return; }
  const t = peerByName(nm);
  if (!t) { sys(`Nobody called "${nm}" is online. Try /who.`); return; }
  const r = await adminSend(t[0], 'dog', { on: on ? 1 : 0 });
  sys(r.error ? `Couldn't do that: ${r.error}` : on ? `${t[1].name} is a dog now! /undog ${t[1].name} changes them back.` : `${t[1].name} is back to normal.`);
}
async function adminWolf(on) {
  if (!(await isAdmin())) { sys(net.on ? 'Only admins can use that command.' : 'Admin commands need you to be signed in and online.'); return; }
  if (on === wolfOn) { sys(on ? 'You are already a wolf! Type /unwolf to change back.' : 'You are not a wolf right now.'); return; }
  if (on && humanOn) { humanOn = false; humanSet(player, false); }
  wolfOn = on; profileKey = ''; wolfSet(player, on); sfx('special');
  if (on) { toast('AWOOOO! You are a giant wolf. Type /unwolf to change back.', ICONS.star, true); sys('You turned into a giant wolf. Type /unwolf to change back.'); }
  else sys('You are yourself again.');
}
async function adminKick(rest) {
  if (!(await isAdmin())) { sys(net.on ? 'Only admins can use that command.' : 'Admin commands need you to be signed in and online.'); return; }
  const t = peerByName(rest[0]);
  if (!t) { sys(rest[0] ? `Nobody called "${rest[0]}" is online. Try /who.` : 'Kick who? /kick name'); return; }
  const r = await adminSend(t[0], 'kick', { secs: 30 });
  sys(r.error ? `Couldn't kick: ${r.error}` : `Kicked ${t[1].name} for 30 seconds.`);
}
// the target's side: every few seconds, pick up anything an admin sent
async function adminInboxTick() {
  const rows = await adminInbox(); if (!rows || !rows.length) return;
  for (const r of rows) {
    if (r.action === 'give') { const got = giveThing(String(r.data.what || '').toLowerCase(), Math.max(1, Math.min(1e9, +r.data.n || 1))); if (got) { toast(`An admin gave you ${got}!`, ICONS.star, true); burst(player.pos.clone().setY(2), '#ffe07a', 40, 6, 1.2); } save(); }
    if (r.action === 'dog') dogMe(!!r.data.on);
    if (r.action === 'shrink') shrinkMe(Math.max(5, Math.min(300, +r.data.secs || 30)));
    if (r.action === 'kick') kickedOut(Math.max(5, Math.min(600, +r.data.secs || 30)));
    if (r.action === 'remove') { const gone = removeThing(String(r.data.what || '').toLowerCase(), Math.max(1, Math.min(1e9, +r.data.n || 1))); if (gone) toast(`An admin took back ${gone}.`, ICONS.star); save(); }
  }
}
// kicked: back to a loading screen that counts down, then the game reloads. Reloading early doesn't skip it.
async function kickedOut(secs) {
  const until = Date.now() + secs * 1000;
  try { localStorage.setItem('jq_kick', String(until)); } catch (e) { /* ignore */ }
  save(); try { await flushSave(); } catch (e) { /* ignore */ }
  kickScreen(until);
}
function kickScreen(until) {
  resetting = true;
  const el = document.createElement('div'); el.id = 'kicked'; el.className = 'overlay';
  el.innerHTML = '<div class="ld"><h1 class="ldtitle"><span>Jerry</span><span>Quest</span></h1><p class="ldline">You were kicked by an admin.</p><div class="ldbar"><i id="kickfill"></i></div><small id="kickmsg"></small></div>';
  document.body.appendChild(el);
  const total = Math.max(1, until - Date.now());
  const step = () => { const left = until - Date.now(); if (left <= 0) { try { localStorage.removeItem('jq_kick'); } catch (e) { /* ignore */ } location.reload(); return; } $('kickmsg').textContent = `You can come back in ${Math.ceil(left / 1000)} seconds`; $('kickfill').style.width = `${100 - (left / total) * 100}%`; setTimeout(step, 250); };
  step();
}
function chatCommand(line) {
  const [cmd, ...rest] = line.slice(1).split(/\s+/), arg = rest.join(' ');
  if (/^give$/i.test(cmd)) { adminGive(rest); return; }
  if (/^kick$/i.test(cmd)) { adminKick(rest); return; }
  if (/^shrink$/i.test(cmd)) { adminShrink(rest); return; }
  if (/^wolf$/i.test(cmd)) { adminWolf(true); return; }
  if (/^human$/i.test(cmd)) { adminHuman(!humanOn); return; }
  if (/^unhuman$/i.test(cmd)) { adminHuman(false); return; }
  if (/^dog$/i.test(cmd)) { adminDog(rest, true); return; }
  if (/^undog$/i.test(cmd)) { adminDog(rest, false); return; }
  if (/^agust$/i.test(cmd)) { (async () => { if (!(await isAdmin())) { sys(net.on ? 'Only admins can use that command.' : 'Admin commands need you to be signed in and online.'); return; } learnSpell('agust'); sys('Admin Gust is on your hotbar. No cooldown: blow them all away.'); toast('You learned Admin Gust!', spellIcon('agust'), true); })(); return; }
  if (/^azap$/i.test(cmd)) { (async () => { if (!(await isAdmin())) { sys(net.on ? 'Only admins can use that command.' : 'Admin commands need you to be signed in and online.'); return; }
    // /azap damage 50: Admin Zap hits for that percent of its full power (saved with your hero)
    if (/^(damage|dmg)$/i.test(rest[0] || '')) { const v = parseFloat(rest[1]); if (!(v >= 0)) { sys(`Admin Zap damage is ${S.azapPct ?? 100}%. Change it with /azap damage 50 (any percent from 0 up to 1000).`); return; } S.azapPct = Math.min(1000, v); save(); sys(`Admin Zap now hits for ${S.azapPct}% damage.`); return; }
    learnSpell('azap'); sys('Admin Zap is on your hotbar. No cooldown: go wild.'); toast('You learned Admin Zap!', spellIcon('azap'), true); })(); return; }
  if (/^unwolf$/i.test(cmd)) { adminWolf(false); return; }
  if (/^remove$/i.test(cmd)) { adminRemove(rest); return; }
  if (/^og$/i.test(cmd)) { adminOG(rest); return; }
  if (/^friends?$/i.test(cmd)) { friendCmd(rest); return; }
  if (/^(msg|m|w|whisper|pm|tell)$/i.test(cmd)) { privateMsg(rest[0], rest.slice(1).join(' ')); return; }
  if (/^look$/i.test(cmd)) { adminLook(rest); return; }
  if (/^(who|online)$/i.test(cmd)) {
    if (!net.on) { sys('You are not online.'); return; }
    const place = (w) => (w === 'out' ? 'Jerry Valley' : LANDS[w] ? LANDS[w].name : w ? `indoors (${w})` : 'loading in');
    const list = [...net.peers.values()].map((p) => `${p.name || 'Someone'} (Lv ${lvShow(p.lvl || 1)}, ${place(p.where)}${p.where === where ? ', near you' : ''})`);
    sys(list.length ? `Online now: ${list.join(', ')}. You only see players in the same land and the same building as you.` : 'Nobody else is online right now.');
    return;
  }
  if (/^(t|trade)$/i.test(cmd)) { if (!arg) sys('Trade: /trade name, standing near them.'); else tradeInvite(arg); return; }
  if (!/^(p|party)$/i.test(cmd)) { sys('Commands: /p name to invite, /p list, /p leave, /p kick name, /p damage on|off, /p disband, /trade name'); return; }
  if (!net.on) { sys('Parties need the game server.'); return; }
  const sub = (rest[0] || '').toLowerCase(), me = myId(), lead = party && party.leader === me;
  if (!sub || sub === 'help') { sys('Party: /p name invites someone. /p list shows your party. /p leave. Leader only: /p kick name, /p damage on or off, /p disband.'); return; }
  if (sub === 'list') {
    if (!party) { sys('You are not in a party. Invite someone with /p name'); return; }
    sys(`Party (${party.members.length}/${PARTY_MAX}), damage between members ${party.dmg ? 'ON' : 'off'}: ${party.members.map((m) => `${m.id === party.leader ? '★ ' : ''}${m.id === me ? heroName() : m.name}${m.id !== me ? ` (${(net.peers.get(m.id) || {}).h || '?'} HP)` : ''}`).join(', ')}`);
    return;
  }
  if (sub === 'leave') { if (!party) { sys('You are not in a party.'); return; } partyLeave(); return; }
  if (sub === 'disband') {
    if (!party) { sys('You are not in a party.'); return; }
    if (!lead) { sys('Only the party leader can disband. Use /p leave to leave.'); return; }
    sendNet('ps', { party: { ...party, gone: true } }); partySet(null, 'You disbanded the party.'); return;
  }
  if (sub === 'kick') {
    if (!lead) { sys(party ? 'Only the party leader can kick.' : 'You are not in a party.'); return; }
    const nm = rest.slice(1).join(' ').toLowerCase(), m = party.members.find((x) => x.id !== me && (x.name || '').toLowerCase() === nm);
    if (!m) { sys(`Nobody called "${rest.slice(1).join(' ')}" is in your party.`); return; }
    party.members = party.members.filter((x) => x !== m);
    sys(`${m.name} was removed from the party.`);
    partyPush(); partyCheckSize(); return;
  }
  if (sub === 'damage') {
    if (!lead) { sys(party ? 'Only the party leader can change that.' : 'You are not in a party.'); return; }
    const on = /^on$/i.test(rest[1] || '') ? true : /^off$/i.test(rest[1] || '') ? false : !party.dmg;
    party.dmg = on; sys(`Party members ${on ? 'CAN now' : 'can no longer'} hurt each other.`); partyPush(); return;
  }
  // otherwise it's an invite
  if (party && !lead) { sys('Only the party leader can invite people.'); return; }
  const found = peerByName(arg);
  if (!found) { sys(`Nobody called "${arg}" is online right now.`); return; }
  const [id, p] = found;
  if (inParty(id)) { sys(`${p.name} is already in your party.`); return; }
  if (party && party.members.length >= PARTY_MAX) { sys(`A party can have ${PARTY_MAX} heroes at most.`); return; }
  invites.set(id, now);
  sendNet('pi', { to: id, name: heroName() });
  sys(`Party invite sent to ${p.name}.`);
}
function partyLeave() {
  const me = myId();
  if (!party) return;
  if (party.leader === me) {
    // hand the crown to the next hero in line, then step out
    const rest = party.members.filter((m) => m.id !== me);
    if (rest.length >= 2) sendNet('ps', { party: { ...party, leader: rest[0].id, members: rest } });
    else sendNet('ps', { party: { ...party, gone: true } });
  } else sendNet('pl', { to: party.leader });
  partySet(null, 'You left the party.');
}
function partyCheckSize() {
  if (party && party.members.length < 2) { sendNet('ps', { party: { ...party, gone: true } }); partySet(null, 'Your party disbanded because nobody else is left.'); }
}
function partyPeerGone(id) {
  if (!party || !inParty(id)) return;
  const me = myId();
  const m = party.members.find((x) => x.id === id);
  party.members = party.members.filter((x) => x.id !== id);
  sys(`${m ? m.name : 'Someone'} left the game and the party.`);
  // if the leader went, the next hero in the list takes over
  if (party.leader === id) party.leader = party.members[0] ? party.members[0].id : me;
  if (party.leader === me) { partyPush(); partyCheckSize(); } else renderParty();
}
function invitePrompt(from, name) {
  const el = document.createElement('div'); el.className = 'pinvite panel';
  el.innerHTML = `<p><b></b> invites you to a party!</p><div class="row"><button class="primary" type="button">Join</button><button type="button">No thanks</button></div>`;
  el.querySelector('b').textContent = name;
  const [yes, no] = el.querySelectorAll('button');
  const close = () => el.remove();
  yes.onclick = () => {
    close();
    if (party) partyLeave();
    joinAsked.set(from, now); sendNet('pa', { to: from, name: heroName() });
    sys(`Joining ${name}'s party...`);
  };
  no.onclick = close;
  setTimeout(close, 30000);
  document.body.appendChild(el);
  sfx('coin');
}
function onNet(ev, m) {
  const me = myId(), from = m.id, peer = net.peers.get(from);
  if (['ti', 'ta', 'to', 'tx'].includes(ev)) { tradeNet(ev, from, m); return; }
  if (ev === 'wb') { wbNet(m); return; }
  if (ev === 'bh' || ev === 'bs') { bossNet(ev, m); return; }
  if (ev === 'mh') { mobNet(m); return; }
  if (ev === 'es') { esNet(m); return; }
  if (ev === 'og') { ogApply(!!m.on); return; }
  if (ev === 'pm' || ev === 'fr') { friendNet(ev, from, m); return; }
  if (ev === 'ann') { const p = net.peers.get(from); annLine((p && p.name) || 'A hero', String(m.t || 'a boss').slice(0, 40), Array.isArray(m.h) ? m.h.map((x) => String(x).slice(0, 16)).slice(0, 5) : []); return; }
  if (ev === 'ea') { enemyAttackNet(m); return; }
  if (ev === 'hz') { hzNet(m); return; }
  if (ev === 'bfx') { bfxNet(m); return; }
  if (ev === 'pi') { if (peer) invitePrompt(from, (peer && peer.name) || m.name || 'Someone'); return; }
  if (ev === 'pa') {
    if (!invites.has(from) || now - invites.get(from) > 60) return;
    invites.delete(from);
    if (!party) party = { leader: me, members: [{ id: me, name: heroName() }], dmg: false };
    if (party.leader !== me || party.members.length >= PARTY_MAX || inParty(from)) return;
    party.members.push({ id: from, name: (peer && peer.name) || m.name || 'Friend' });
    sys(`${(peer && peer.name) || m.name} joined your party!`); toast(`${(peer && peer.name) || m.name} joined your party!`, ICONS.star);
    partyPush(); return;
  }
  if (ev === 'pl') {
    if (!party || party.leader !== me || !inParty(from)) return;
    const who = party.members.find((x) => x.id === from);
    party.members = party.members.filter((x) => x.id !== from);
    sys(`${who.name} left the party.`); partyPush(); partyCheckSize(); return;
  }
  if (ev === 'ps') {
    const p = m.party; if (!p || !Array.isArray(p.members)) return;
    const mine = p.members.some((x) => x.id === me);
    if (p.gone) { if (party && (party.leader === from || inParty(from)) && mine) partySet(null, 'The party was disbanded.'); return; }
    if (mine) {
      const fresh = !party || party.leader !== p.leader && !inParty(from);
      if (fresh && !(joinAsked.has(from) && now - joinAsked.get(from) < 60)) return;
      if (fresh) joinAsked.delete(from);
      if (party && party.dmg !== p.dmg) sys(`Party damage is now ${p.dmg ? 'ON' : 'off'}.`);
      party = { leader: p.leader, members: p.members.slice(0, PARTY_MAX).map((x) => ({ id: String(x.id), name: String(x.name || 'Friend').slice(0, 16) })), dmg: !!p.dmg };
      if (fresh) { sys(`You joined ${(peer && peer.name) || 'the'} party! Type /p list to see who is in it.`); toast('You joined a party!', ICONS.star); }
      renderParty();
    } else if (party && party.leader === from && party.leader !== me) partySet(null, 'You were removed from the party.');
    return;
  }
  if (ev === 'spell') { if (m.w === where && SPELL_FX[m.k]) SPELL_FX[m.k](+m.x || 0, +m.z || 0, +m.ry || 0, false, m.c !== undefined ? +m.c : undefined); return; }
  if (ev === 'push') { if (player && !player.dead) { const vx = Math.max(-60, Math.min(60, +m.x || 0)), vz = Math.max(-60, Math.min(60, +m.z || 0)); moveTarget = null; player.vy = Math.max(player.vy || 0, 7); player.air = true; tween(0.7, (k, dt) => { player.pos.x += vx * dt * (1 - k) * 2; player.pos.z += vz * dt * (1 - k) * 2; collide(player.pos); }); toast('Whoosh! A gust blew you away!', ICONS.star); } return; }
  if (ev === 'hit') { if (canFight(from, true)) hurtPlayer(Math.max(1, Math.min(9999, +m.dmg || 0)), from); return; }
  if (ev === 'ko') { if (peer && m.offer) duelPrize(from, peer.name || 'a hero', m.offer); return; }
  if (ev === 'loot') { takeDuelLoss(from, m.pick, m.wait); return; }
  if (ev === 'rv') { if (m.to === me && inParty(from)) helpedUp((peer && peer.name) || 'A friend'); return; }
  if (ev === 'px') {
    if (!inParty(from) || m.w !== where || !player || player.dead) return;
    if (Math.hypot(player.pos.x - m.x, player.pos.z - m.z) > 40) return;
    giveHeroXp(Math.max(1, Math.round((+m.xp || 0) * 0.4)), player.pos.clone().setY(4.4));
  }
}
// a monster your party helped with: nearby members get a share of its XP
function partyShareXp(xp, pos) { if (party && party.members.length > 1) sendNet('px', { xp, x: pos.x, z: pos.z, w: where }); }
// Heroes level 10+ can fight anywhere outdoors, villages and towns included (Callum, Nov 24).
// Only indoors and the small square where new heroes appear in Jerry Village stay safe.
function safeSpot(x, z, w) {
  if (w !== 'out' && !LANDS[w]) return true;
  if (w === 'out' && Math.hypot(x, z) < 12) return true; // the spawn square
  return false;
}
function canFight(id, incoming = false) {
  const p = net.peers.get(id);
  if (!p || !player || player.dead || p.where !== where) return false;
  if (inParty(id) && !party.dmg) return false;
  if (heroLvl() < PVP_LVL || (p.lvl || 1) < PVP_LVL) return false;
  if (safeSpot(player.pos.x, player.pos.z, where) || safeSpot(p.x, p.z, p.where)) return false;
  if (incoming && Math.hypot(player.pos.x - p.x, player.pos.z - p.z) > 30) return false;
  return true;
}
// why a hit on another hero did nothing (shown at most every 6 seconds, so it doesn't nag)
let pvpWhyAt = 0;
function pvpWhyNot(id) {
  if (now < pvpWhyAt) return; const p = net.peers.get(id); if (!p || !player) return;
  let why = '';
  if (inParty(id) && !party.dmg) why = `${p.name || 'They'} is in your party. The leader can turn on /p damage on.`;
  else if (heroLvl() < PVP_LVL) why = `You can fight other players from level ${lvShow(PVP_LVL)}.`;
  else if ((p.lvl || 1) < PVP_LVL) why = `${p.name || 'They'} is under level ${lvShow(PVP_LVL)}, so you can't fight them yet.`;
  else if (safeSpot(player.pos.x, player.pos.z, where) || safeSpot(p.x, p.z, p.where)) why = 'No fighting here: indoors and the spawn square in Jerry Village are safe.';
  if (why) { pvpWhyAt = now + 6; toast(why, ICONS.star); }
}
// called from the attack code: strike any other hero inside the hit shape
function hitPeers(test, dmg) {
  let n = 0;
  for (const [id, p] of net.peers) {
    if (p.where !== where || !test(p.x, p.z)) continue;
    if (!canFight(id)) { pvpWhyNot(id); continue; }
    sendNet('hit', { to: id, dmg: Math.round(dmg) });
    burst(new THREE.Vector3(p.x, 1.5, p.z), '#ff8a7a', 10, 4); floatText(new THREE.Vector3(p.x, 3.8, p.z), String(Math.round(dmg)), 'big');
    n++;
  }
  return n;
}
// a flying shot (bolt, orb or slash wave) reaching another hero. Returns true if it struck someone.
// seen: heroes this shot (or this fan of shots) already struck; a second hit from the same fan only grazes.
function shotHitsPeer(pp, R, dmg, seen, pierce) {
  if (!net.on || !dmg) return false;
  for (const [id, p] of net.peers) {
    if (p.where !== where || p.x === undefined || Math.hypot(p.x - pp.x, p.z - pp.z) > R) continue;
    if (pierce && pierce.has(id)) continue;
    if (!canFight(id)) { pvpWhyNot(id); continue; }
    const d = Math.max(1, Math.round(dmg * (seen && seen.has(id) ? 0.25 : 1)));
    if (seen) seen.add(id); if (pierce) pierce.add(id);
    sendNet('hit', { to: id, dmg: d });
    burst(new THREE.Vector3(p.x, 1.5, p.z), '#ff8a7a', 10, 4); floatText(new THREE.Vector3(p.x, 3.8, p.z), String(d), 'big');
    return true;
  }
  return false;
}
// party frame under the hero card: names and health bars
function renderParty() {
  let el = $('partyframe');
  if (!party || party.members.length < 2) { if (el) el.hidden = true; return; }
  if (!el) { el = document.createElement('div'); el.id = 'partyframe'; el.className = 'panel'; document.body.appendChild(el); }
  el.hidden = false;
  const me = myId();
  const rows = party.members.filter((m) => m.id !== me).map((m) => {
    const p = net.peers.get(m.id) || {}, [h, mx] = String(p.h || '0/1').split('/').map(Number), k = mx ? Math.max(0, Math.min(1, h / mx)) : 0;
    const far = p.where !== where ? ' far' : '';
    return `<div class="pm${far}"><span>${m.id === party.leader ? '★ ' : ''}${esc(m.name)}${far ? ' · elsewhere' : ''}</span><i><b style="width:${(k * 100).toFixed(0)}%"></b></i><small>${p.h ? `${h} / ${mx}` : '...'}</small></div>`;
  }).join('');
  const html = `<h4>${party.leader === me ? '★ Your party' : 'Party'}${party.dmg ? ' · damage on' : ''}</h4>${rows}`;
  if (el.dataset.h !== html) { el.dataset.h = html; el.innerHTML = html; }
}
let partyUiAt = 0;
function partyTick() { if (party && now > partyUiAt) { partyUiAt = now + 0.5; renderParty(); } }

// ---------- duel prizes ----------
// The winner picks ONE: 80% of the coins the loser carried, their weapon, their armour, or 2 bag items.
// Starter gear can't be taken. Banked coins are always safe.
const STARTER = { weapon: 'k_sword', armour: 'ar_cloth' };
let duelLoss = null;
function duelOffer() {
  const o = { coins: Math.floor(S.coins * 0.8) };
  for (const sl of ['weapon', 'armour']) { const k = S.equip[sl]; if (k && GEAR[k] && k !== STARTER[sl]) o[sl] = [k, plusOf(k)]; }
  // the two most valuable things in the bag
  const best = Object.entries(S.inv).filter(([k, n]) => n > 0 && SELL[k]).sort((a, b) => SELL[b[0]] - SELL[a[0]]);
  const items = []; let left = 2;
  for (const [k, n] of best) { if (!left) break; const t = Math.min(n, left); items.push([k, t]); left -= t; }
  if (items.length) o.items = items;
  return o;
}
function duelPrize(from, name, offer) {
  const el = document.createElement('div'); el.className = 'pinvite duelprize panel';
  const opts = [];
  const c = Math.max(0, Math.floor(+offer.coins || 0));
  if (c > 0) opts.push(['coins', `<img src="${ICONS.coins}" alt="">${fmt(c)} coins`]);
  for (const sl of ['weapon', 'armour']) { const g = offer[sl] && GEAR[offer[sl][0]]; if (g) opts.push([sl, `<img src="${gearIcon(g)}" alt="">${esc(g.name)}${offer[sl][1] ? ` +${offer[sl][1]}` : ''}`]); }
  const items = (Array.isArray(offer.items) ? offer.items : []).filter(([k]) => ITEMS[k]);
  if (items.length) opts.push(['items', items.map(([k, n]) => `<img src="${ICONS[k]}" alt="">${n} × ${esc(ITEMS[k])}`).join(' ')]);
  sfx('win');
  if (!opts.length) { toast(`You won the duel against ${name}! They had nothing worth taking.`, ICONS.star, true); return; }
  el.innerHTML = `<p>You beat <b></b>! Pick one prize:</p><div class="prizes">${opts.map(([k, h]) => `<button type="button" data-pz="${k}">${h}</button>`).join('')}<button type="button" class="mercy" data-pz="none">Take nothing (show mercy)</button></div>
    <label class="sitout">Make them sit out: <b>0s</b><input type="range" min="0" max="60" step="5" value="0" aria-label="Seconds they sit out"></label>`;
  el.querySelector('b').textContent = name;
  const sit = el.querySelector('.sitout input'), sitB = el.querySelector('.sitout b'), wait = () => +sit.value || 0;
  sit.oninput = () => { sitB.textContent = `${sit.value}s`; };
  el.querySelectorAll('[data-pz]').forEach((b) => { b.onclick = () => {
    const k = b.dataset.pz; el.remove();
    if (k === 'none') { sendNet('loot', { to: from, pick: 'none', wait: wait() }); toast(`You let ${name} keep everything. How kind!`, ICONS.star, true); giveHeroXp(60 + heroLvl() * 10); refreshUI(); save(); return; }
    if (k === 'coins') S.coins += c;
    else if (k === 'items') for (const [id, n] of items) addItem(id, Math.max(1, Math.min(2, n | 0)));
    else {
      const [gk, plus] = offer[k];
      if (!S.owned.includes(gk)) S.owned.push(gk);
      if (plus > plusOf(gk)) S.plus = { ...(S.plus || {}), [gk]: Math.min(PLUS_MAX, plus | 0) };
    }
    sendNet('loot', { to: from, pick: k, wait: wait() });
    toast(`Prize taken from ${name}!`, ICONS.coins, true); sfx('coin'); giveHeroXp(60 + heroLvl() * 10); refreshUI(); save();
  }; });
  setTimeout(() => el.remove(), 45000);
  document.body.appendChild(el);
}
function takeDuelLoss(from, pick, wait = 0) {
  if (!duelLoss || duelLoss.from !== from || now > duelLoss.until) return;
  const o = duelLoss.offer; duelLoss = null;
  const who = (net.peers.get(from) || {}).name || 'The winner';
  koSitOut(+wait || 0, who);
  if (pick === 'none') toast(`${who} showed mercy and took nothing!`, ICONS.star, true);
  else if (pick === 'coins') { const c = Math.min(S.coins, o.coins || 0); S.coins -= c; toast(`${who} took ${fmt(c)} of your coins.`, ICONS.coins, true); }
  else if (pick === 'items' && o.items) { for (const [k, n] of o.items) if (S.inv[k]) takeItem(k, Math.min(S.inv[k], n)); toast(`${who} took ${o.items.map(([k, n]) => `${n} ${ITEMS[k]}`).join(' and ')} from your bag.`, ICONS.bag, true); }
  else if ((pick === 'weapon' || pick === 'armour') && o[pick]) {
    const k = o[pick][0];
    S.owned = S.owned.filter((x) => x !== k);
    if (S.plus) delete S.plus[k];
    if (S.equip[pick] === k) S.equip[pick] = STARTER[pick];
    if (!S.owned.includes(STARTER[pick])) S.owned.push(STARTER[pick]);
    equipGear(); if (typeof buildGearBar === 'function') buildGearBar();
    toast(`${who} took your ${GEAR[k].name}!`, gearIcon(GEAR[k]), true);
  }
  refreshUI(); save();
}

// ---------- world bosses ----------
// Every 20 minutes (by the real clock, so every player sees the same one at the same time) King Wobblegut,
// a giant golden jelly, flops down in one of the lands for 7 minutes. Everyone hits the same health bar:
// each hit is shared as a fraction of its health, so a level 5 and a level 80 hero both matter.
// Anyone who helped gets the reward, and it's tougher the more heroes are close by.
const WB_EVERY = 20 * 60 * 1000, WB_LIVE = 7 * 60 * 1000;
const WB_SPOTS = [['out', 50, 6, 'the Glimmerwood road'], ['frost', 1000, -4, 'the Frostwhisker road'], ['marsh', 2000, -4, 'the Gobbler Marsh road'], ['sands', 3000, 2, 'the Brassbolt dunes']];
ENEMY_TYPES.wb_wobble = { name: 'King Wobblegut', title: 'World Boss · everyone can help', model: 'slime', hp: 3000, maxHit: 10, xp: 0, boss: true, world: true, scale: 4, coins: [0, 1], drop: 'royal_jelly', slam: 8, noBones: true, poof: true, tintAll: '#ffcf3a', mass: 40 };
ITEMS.royal_jelly = 'Royal jelly'; SELL.royal_jelly = 400;
ITEMS.golden_acorn = 'Golden acorn'; SELL.golden_acorn = 250;
let wb = null, wbSlot = -1, wbWarned = -1, wbDmg = 0, wbAt = 0, wbRemote = false;
const wbInfo = (t = Date.now()) => { const slot = Math.floor(t / WB_EVERY), into = t - slot * WB_EVERY; return { slot, spot: WB_SPOTS[slot % WB_SPOTS.length], live: into < WB_LIVE, left: WB_LIVE - into, next: (slot + 1) * WB_EVERY - t }; };
const landName = (w) => (w === 'out' ? 'the Valley' : w === 'frost' ? 'Frostwhisker Peaks' : w === 'marsh' ? 'Gobbler Marsh' : w === 'magma' ? 'Magma Caverns' : 'Brassbolt Sands');
const landOpen = (w) => w === 'out' || where === w || (LANDS[w] && LANDS[w].optional) || Object.keys(QUESTS).some((k) => QUESTS[k].land === w && S.quests[k] && S.quests[k].state !== 'todo');
const WB_ON = false; // Callum asked to take the golden jelly world boss out
function wbTick() {
  if (!WB_ON || !player || now < wbAt) return;
  wbAt = now + 1;
  const I = wbInfo();
  if (I.next < 60000 && wbWarned !== I.slot + 1 && !creator.open && heroLvl() >= 3) {
    wbWarned = I.slot + 1; const sp = WB_SPOTS[(I.slot + 1) % WB_SPOTS.length];
    if (!landOpen(sp[0])) return;
    const t = `World boss! King Wobblegut lands on ${sp[3]} in ${landName(sp[0])} in one minute. Bring friends!`;
    sys(t); toast(t, ICONS.star, true);
  }
  // reward once it falls
  if (wb && wb.state === 'dead' && !wb.paid) {
    wb.paid = true;
    if (wbDmg > 0) {
      S.wbKills = (S.wbKills || 0) + 1; S.wbDone = { [wbSlot]: 1 };
      const c = 200 + heroLvl() * 60; S.coins += c;
      giveHeroXp(Math.round(shownSpan() * 0.35), player.pos.clone().setY(4.4));
      toast(`King Wobblegut is beaten! You helped and earned ${fmt(c)} coins.`, ICONS.coins, true);
    } else toast('King Wobblegut was beaten by other heroes. Hit it next time to share the reward!', ICONS.star);
    refreshUI(); save();
  }
  const here = I.live && where === I.spot[0] && !(S.wbDone || {})[I.slot];
  if (wb && (!here || wbSlot !== I.slot) && wb.state !== 'dead') { removeEnemy(wb); wb = null; $('bossbar').hidden = true; }
  if (wb && wb.state === 'dead' && wbSlot !== I.slot) wb = null;
  if (here && !wb) {
    // scale to this hero: about 70 of your hits alone, more with friends nearby; it hits for about a tenth of your health
    let near = 0; for (const [, p] of net.peers) if (p.where === where && Math.hypot(p.x - I.spot[1], p.z - I.spot[2]) < 60) near++;
    const T = ENEMY_TYPES.wb_wobble, hit = W().dmg * dmgMult() * pathDmg();
    T.hp = Math.max(400, Math.round(hit * 70 * (1 + 0.7 * near))); T.maxHit = Math.max(4, Math.round(maxHp() * 0.1));
    wbSlot = I.slot; wbDmg = 0;
    wb = spawnEnemy('wb_wobble', I.spot[1], I.spot[2]); wb.temp = true; wb.inside = where;
    burst(wb.pos.clone().setY(3), '#ffe07a', 80, 10, 1.8);
  }
}
// Story bosses are shared too: everyone fighting the same boss nearby hits one health bar.
// Each hit goes out as a share of its health; every couple of seconds fighters also send where the bar is,
// so a friend who joins late sees the same health.
let bossRemote = false, bossSyncAt = 0, mobRemote = false;
// Monsters are shared with other heroes nearby too: every monster has the same id on every screen, so each hit
// is sent as a share of its health (a few times a second, bundled), and a kill is sent as a kill. Whoever lands
// a hit gets the XP, loot and quest credit when it falls, wherever the final blow came from.
const mobOut = new Map(); let mobFlushAt = 0;
const peersHere = () => { for (const p of net.peers.values()) if (p.where === where) return true; return false; };
function mobShare(e, dmg) {
  if (!net.on || e.T.world || !e.nid || e.temp || dmg <= 0 || !peersHere()) return;
  const o = mobOut.get(e.nid) || { f: 0, k: 0 }; o.f += dmg / e.T.hp; if (e.hp <= 0) o.k = 1; mobOut.set(e.nid, o);
}
function mobFlush() {
  if (!mobOut.size || now < mobFlushAt) return; mobFlushAt = now + 0.2;
  sendNet('mh', { w: where, h: [...mobOut].slice(0, 40).map(([n, o]) => [n, +o.f.toFixed(4), o.k]) }); mobOut.clear();
}
function mobNet(m) {
  if (!player || m.w !== where || !Array.isArray(m.h)) return;
  mobAggro(m);
  for (const [n] of m.h) { const e = enemies.find((x) => x.nid === n && x.T.boss); if (e) helpedBy(e, m.id); }
  for (const [n, f, k] of m.h) {
    const e = enemies.find((x) => x.nid === n && x.inside === where && x.hp > 0 && x.state !== 'dead' && x.state !== 'rising'); if (!e) continue;
    if (e.T.boss && !k) continue; // boss health already travels on its own channel
    const d = Math.max(0, Math.min(1, +f || 0)) * e.T.hp;
    if (!k && e.hp - d > 0) { e.hp -= d; e.lastHit = now; continue; }
    // the killing blow: it falls here too, but you only get rewards if you hit it yourself
    const quiet = !e.myDmg && ['idle', 'walk', 'return'].includes(e.state);
    if (e.T.boss) bossRemote = true; else mobRemote = true;
    fxMute.on = quiet;
    try { hurtEnemy(e, Math.ceil(e.hp) + 1); } finally { bossRemote = false; mobRemote = false; fxMute.on = false; }
  }
}
// ---------- shared monsters: one hero runs each fight (v67) ----------
// Every monster is run by one hero's game: the hero with the lowest id among the heroes near it (within 90,
// which is further than the screen shows, so two heroes apart in the same land still see the same monsters).
// That game moves it, picks who it chases (any hero nearby, not just its own) and decides its attacks.
// Four times a second it sends where its monsters are, which way they face, what they're doing and their health.
// Everyone else's copy glides there instead of thinking for itself. If those updates stop (the hero walked away
// or left), your own game takes over smoothly from where the monster was.
// An attack on another hero is sent to that hero, who takes the hit on their own screen, so dodging still works.
// Boss danger zones, slams and helpers are sent to everyone too, and everyone takes damage from what they stand in.
const heroesNear = []; // other living heroes in this area: { id, pos, dead }
let netDrive = false, esAt = 0, netFxIn = false, aimPeer = null;
const r2 = (v) => Math.round((+v || 0) * 100) / 100;
const hitUnit = () => maxHp() * 0.075 * defDiv(); // boss hits are measured against each hero's own health and defense
const netDriven = (e) => now - (e.netAt || -9) < 2;
const NET_R = 90; // further than anyone can see, so every monster on your screen is run by one game
function netHeroesTick() {
  heroesNear.length = 0; netDrive = false;
  if (!net.on || !player) return;
  for (const [id, p] of net.peers) {
    if (p.where !== where || p.x === undefined) continue;
    p._v ||= new THREE.Vector3(); p._v.set(p.x, 0, p.z);
    heroesNear.push({ id, pos: p._v, dead: /Death/.test(p.a || '') || /^0\//.test(p.h || '') });
  }
  netDrive = heroesNear.length > 0;
}
// is a hero with a lower id than mine close enough to this monster to be running it?
// who should this monster go after? null means me
function pickTarget(e) {
  if (!netDrive) return null;
  const big = !!e.T.boss, meOk = !player.dead && !uiLock() && where === e.inside;
  const ok = (h) => h && !h.dead && Math.hypot(h.pos.x - e.pos.x, h.pos.z - e.pos.z) < (big ? 34 : 22);
  if (now < (e.tgtAt || 0)) {
    if (e.tgtId === '' && meOk) return null;
    const h = heroesNear.find((x) => x.id === e.tgtId); if (ok(h)) return h;
  }
  const cand = [];
  if (meOk) cand.push({ h: null, d: Math.hypot(player.pos.x - e.pos.x, player.pos.z - e.pos.z) });
  for (const h of heroesNear) if (ok(h)) cand.push({ h, d: Math.hypot(h.pos.x - e.pos.x, h.pos.z - e.pos.z) });
  if (!cand.length) return null;
  cand.sort((a, b) => a.d - b.d);
  // bosses spread their attention around everyone close by; small monsters go for the nearest hero
  const close = big ? cand.filter((c) => c.d < 14) : [];
  const pick = close.length > 1 ? close[Math.floor(rng() * close.length)] : cand[0];
  e.tgtId = pick.h ? pick.h.id : ''; e.tgtAt = now + (big ? 4 + rng() * 2 : 1.5);
  return pick.h;
}
// run a boss move aimed at another hero: for that instant the move "sees" them where you stand
function aimAt(h, e, fn) {
  if (!h) { const was = foeNow; foeNow = e; try { return fn(); } finally { foeNow = was; } }
  const P = player.pos, sx = P.x, sz = P.z;
  aimPeer = { id: h.id, big: !!e.T.boss }; P.x = h.pos.x; P.z = h.pos.z; const was = foeNow; foeNow = e;
  try { return fn(); } finally { P.x = sx; P.z = sz; aimPeer = null; foeNow = was; }
}
// v80: the monster whose move is being worked out right now (so its floor attacks know if they are magic)
let foeNow = null;
const MAGIC_BOSS = new Set(['boss_gloom', 'boss_frost', 'boss_mire', 'boss_twin_b', 'boss_pyrrhax']);
const isMagicFoe = (e) => !!e && !!e.T && (MAGIC_BOSS.has(e.type) || (!!e.T.ranged && !/bow/i.test(e.T.weapon || '')));
function hitMsg(dmg, big) { return big ? { b: +(dmg / hitUnit()).toFixed(3) } : { d: Math.round(dmg) }; }
function hitFrom(m) { return m.b ? Math.max(1, Math.round(m.b * hitUnit())) : Math.max(0, m.d | 0); }
// a basic swing or shot at another hero
function attackPeer(e, h, dmg) {
  const ranged = !!e.T.ranged;
  e.play(ranged ? 'Spellcast_Shoot' : '1H_Melee_Attack_Chop', { once: true, fade: 0.08, onFinish: () => e.play('Idle_Combat') });
  sendNet('ea', { w: where, n: e.nid, t: h.id, r: ranged ? (e.T.spread ? 3 : 1) : 0, x: r2(e.pos.x), z: r2(e.pos.z), R: e.T.boss ? 3.6 : 2.4, ...hitMsg(dmg, e.T.boss) });
  if (ranged) later(0.35, () => { if (e.hp > 0) enemyShotFx(e, h.pos, e.T.spread, null); });
}
function enemyShotFx(e, tq, spread, onHit) {
  const big = e.T.boss, dir = new THREE.Vector3(tq.x - e.pos.x, 0, tq.z - e.pos.z);
  for (const sp of spread ? [-0.3, 0, 0.3] : [0]) {
    const d2 = dir.clone().applyAxisAngle(new THREE.Vector3(0, 1, 0), sp);
    shoot(e.pos.clone().setY(big ? 3 : 1.8).addScaledVector(d2.clone().normalize(), big ? 1.4 : 0.6), d2, 'dark', big ? 15 : 12, 'enemy', onHit || (() => {}));
  }
}
function enemyAttackNet(m) {
  if (!player || m.w !== where) return;
  const e = m.n ? enemies.find((x) => x.nid === m.n && x.inside === where && x.hp > 0) : null;
  const mine = m.t === myId(), d = hitFrom(m);
  // a hit that already landed on the sender's screen (a boss move): take it now
  if (m.i) { if (!mine || player.dead) return; if (dodging()) dodgedFx(); else hurtPlayer(d); return; }
  const tgt = mine ? player.pos : (net.peers.get(m.t) || {})._v;
  if (e) {
    if (tgt) e.face(tgt.x, tgt.z);
    e.play(m.r ? 'Spellcast_Shoot' : '1H_Melee_Attack_Chop', { once: true, fade: 0.08, onFinish: () => e.play('Idle_Combat') });
    e.netAnim = m.r ? 'Spellcast_Shoot' : '1H_Melee_Attack_Chop';
  }
  const src = e ? e.pos : new THREE.Vector3(+m.x || 0, 0, +m.z || 0);
  if (m.r) {
    if (!tgt) return;
    const fake = e || { pos: src, T: { boss: m.R > 3 } };
    later(0.35, () => enemyShotFx(fake, mine ? player.pos : tgt, m.r === 3, mine ? () => hurtPlayer(d) : null));
  } else if (mine) {
    later(0.4, () => {
      if (player.dead || Math.hypot(player.pos.x - src.x, player.pos.z - src.z) > (+m.R || 2.4) + 1.6) return;
      if (dodging()) { dodgedFx(); return; }
      hurtPlayer(d);
    });
  }
}
// boss danger zones go to everyone nearby (unless another hero is running the boss here)
function hzShare(o) {
  if (netFxIn || !netDrive || !player) return;
  if (!heroesNear.some((h) => Math.hypot(h.pos.x - o.x, h.pos.z - o.z) < 45)) return;
  if (enemies.some((e) => e.T.boss && netDriven(e) && e.inside === where && Math.hypot(e.pos.x - o.x, e.pos.z - o.z) < 60)) return;
  sendNet('hz', { w: where, x: r2(o.x), z: r2(o.z), R: r2(o.R), dir: r2(o.dir || 0), half: r2(o.half ?? Math.PI), dur: r2(o.dur ?? 1.1), fire: o.fire === false ? 0 : 1, col: o.col || '', inner: r2(o.inner || 0), mg: o.magic ? 1 : 0, b: o.dmg ? +(o.dmg / hitUnit()).toFixed(3) : 0 });
}
function hzNet(m) {
  if (!player || m.w !== where || !(m.R > 0) || m.R > 40) return;
  netFxIn = true;
  try { hazard({ x: +m.x, z: +m.z, R: +m.R, dir: +m.dir || 0, half: Math.min(Math.PI, +m.half || Math.PI), dur: Math.max(0.2, Math.min(4, +m.dur || 1.1)), fire: !!m.fire, col: m.col || null, inner: +m.inner || 0, magic: !!m.mg, dmg: m.b ? Math.max(1, Math.round(m.b * hitUnit())) : 0 }); } finally { netFxIn = false; }
}
function bfxShare(k, e, extra = {}) { if (!netFxIn && netDrive && e && e.nid && !netDriven(e)) sendNet('bfx', { w: where, k, n: e.nid, ...extra }); }
function aimTargetPos() { if (!aimPeer) return player.pos; const h = heroesNear.find((x) => x.id === aimPeer.id); return h ? h.pos : player.pos; }
function bfxNet(m) {
  if (!player || m.w !== where) return;
  const e = enemies.find((x) => x.nid === m.n && x.inside === where && x.hp > 0); if (!e) return;
  netFxIn = true;
  try {
    if (m.k === 'slam' && e.T.slam) bossSlam(e);
    else if (m.k === 'aura') {
      // a spinning or charging boss: anyone it touches gets hurt, at most every tick seconds
      const R = Math.min(8, +m.R || 3.6), tick = Math.max(0.3, +m.tick || 0.5), d = hitFrom(m); let at = 0;
      tween(Math.min(6, +m.dur || 3), () => {
        if (e.hp <= 0 || player.dead || where !== e.inside || now < at) return;
        if (Math.hypot(player.pos.x - e.pos.x, player.pos.z - e.pos.z) < R) { at = now + tick; if (dodging()) dodgedFx(); else hurtPlayer(d); }
      });
    } else if (m.k === 'flame' && e.T.drake) { e.face(e.pos.x + Math.sin(+m.d || 0), e.pos.z + Math.cos(+m.d || 0)); e.play('Spellcast_Shoot', { once: true, fade: 0.1 }); dragonFlame(e, +m.d || 0, 12);
    } else if (m.k === 'ring') { toast('Its knees are glowing! Jump the laser (Space)!', ICONS.star); laserRing(e, +m.x, +m.z, hitFrom(m)); }
    else if (m.k === 'pull') sniffPull(e, +m.x, +m.z);
    else if (m.k === 'add' && ENEMY_TYPES[m.t] && !enemies.some((a) => a.nid === `${m.t}@${(+m.x).toFixed(1)},${(+m.z).toFixed(1)}` && a.hp > 0)) bossAdd(e, m.t, +m.x, +m.z);
  } finally { netFxIn = false; }
}
// four times a second: where my monsters are, for the heroes near them
function esTick() {
  if (!netDrive || now < esAt) return; esAt = now + 0.25;
  const out = [];
  for (const e of enemies) {
    if (!e.nid || e.T.world || (e.temp && !e.boss) || e.inside !== where || e.hp <= 0 || ['dead', 'gone', 'rising'].includes(e.state) || netDriven(e)) continue;
    let nearest = 1e9; for (const h of heroesNear) nearest = Math.min(nearest, Math.hypot(h.pos.x - e.pos.x, h.pos.z - e.pos.z));
    if (nearest > NET_R) continue;
    if (nearest > 55 && now - (e.esSent || 0) < 1) continue; // far from everyone else: once a second is plenty
    const row = [e.nid, Math.round(e.pos.x * 10), Math.round(e.pos.z * 10), Math.round(e.root.rotation.y * 100), e.name || '', e.state, Math.max(1, Math.round((e.hp / e.T.hp) * 1000))];
    const key = row.join();
    if (key === e.esKey && now - (e.esSent || 0) < 0.9) continue;
    e.esKey = key; e.esSent = now; out.push(row);
    if (out.length >= 60) break;
  }
  if (out.length) sendNet('es', { w: where, e: out });
}
function esNet(m) {
  if (!player || m.w !== where || !Array.isArray(m.e)) return;
  const me = myId(), lower = m.id < me;
  for (const r of m.e) {
    if (!Array.isArray(r) || r.length < 7) continue;
    const e = enemies.find((x) => x.nid === r[0] && x.inside === where); if (!e || e.hp <= 0 || ['dead', 'gone', 'rising'].includes(e.state)) continue;
    // two heroes both think they run it: the lower id wins
    if (!lower && !netDriven(e) && Math.hypot(player.pos.x - e.pos.x, player.pos.z - e.pos.z) < NET_R) continue;
    const x = r[1] / 10, z = r[2] / 10, n = e.net, t = now;
    let vx = 0, vz = 0;
    if (n && t - n.t > 0.05 && t - n.t < 0.8) { vx = (x - n.x) / (t - n.t); vz = (z - n.z) / (t - n.t); if (Math.hypot(vx, vz) > 25) vx = vz = 0; }
    e.net = { x, z, ry: r[3] / 100, a: String(r[4] || ''), s: String(r[5] || ''), f: r[6] / 1000, t, vx, vz };
    if (!netDriven(e)) { e.nextHit = now + 1; e.foe = null; }
    e.netAt = now;
    // health: only ever comes down, except when the monster went home and healed
    const hp = Math.max(1, e.net.f * e.T.hp);
    if (e.net.s === 'idle' && e.net.f >= 1) e.hp = e.T.hp; else if (hp < e.hp - 0.5) { e.hp = hp; if (e.T.boss && e.state !== 'idle') phaseCheck(e); }
  }
}
// a monster someone else runs: glide to where they say it is, a little ahead so it doesn't lag behind
function netMobTick(e, dt) {
  const n = e.net; if (!n) return;
  const ahead = Math.min(0.25, now - n.t), tx = n.x + n.vx * ahead, tz = n.z + n.vz * ahead;
  // your own hit's knockback plays out first, so hits feel instant even on a monster someone else runs
  const k = Math.abs(e.kb.x) + Math.abs(e.kb.y) > 0.3 ? 0 : Math.min(1, dt * 10), ep = e.pos;
  if (Math.hypot(tx - ep.x, tz - ep.z) > 10) { ep.x = tx; ep.z = tz; } else { ep.x += (tx - ep.x) * k; ep.z += (tz - ep.z) * k; }
  let dr = n.ry - e.root.rotation.y; dr = Math.atan2(Math.sin(dr), Math.cos(dr)); e.root.rotation.y += dr * Math.min(1, dt * 12);
  const was = e.state;
  if (n.s && was !== n.s && !(was === 'slam' && n.s === 'chase')) {
    e.state = n.s;
    if (e.T.boss && n.s === 'idle' && was !== 'idle') { e.hp = e.T.hp; e.swings = 0; bossCleanup(e, true); }
  }
  if (n.a && n.a !== e.netAnim) {
    e.netAnim = n.a;
    if (e.name !== n.a) e.play(n.a, ONE_SHOT.test(n.a) ? { once: true, fade: 0.1, onFinish: () => e.play(e.state === 'idle' || e.state === 'walk' ? 'Idle' : 'Idle_Combat') } : { fade: 0.15 });
  }
}
// your hit on a monster someone else runs makes it come after you on their screen too
function mobAggro(m) {
  if (!Array.isArray(m.h) || !m.id) return;
  const h = heroesNear.find((x) => x.id === m.id); if (!h) return;
  for (const [n] of m.h) {
    const e = enemies.find((x) => x.nid === n && x.inside === where && x.hp > 0); if (!e || netDriven(e)) continue;
    if (e.state === 'idle' || e.state === 'walk') { e.state = 'chase'; e.tgtId = h.id; e.tgtAt = now + 3; }
  }
}
// Everyone online hears who beat a boss: whoever landed the final blow, plus everyone who helped.
// (Helpers still get their loot and quest credit, as before.)
function helpedBy(e, id) { const p = net.peers.get(id); if (p && p.name) (e.helpers ||= new Set()).add(p.name); }
function bossAnnounce(e) {
  const helpers = [...(e.helpers || [])].filter((n) => n !== heroName()).slice(0, 5);
  const t = e.T.name || 'a boss';
  annLine(heroName(), t, helpers);
  if (net.on) sendNet('ann', { t, h: helpers });
  e.helpers = null;
}
function annLine(who, t, helpers) {
  const h = helpers && helpers.length ? ` with help from ${helpers.length > 1 ? helpers.slice(0, -1).join(', ') + ' and ' + helpers[helpers.length - 1] : helpers[0]}` : '';
  chatLine('', `⚔ ${who} has slain ${t}${h}!`, 'sys ann');
}
function bossShare(e, dmg) {
  if (!e.T.boss || e.T.world || bossRemote || dmg <= 0 || !net.on) return;
  sendNet('bh', { t: e.type, f: dmg / e.T.hp, w: where, x: e.pos.x, z: e.pos.z });
}
function sharedBoss(m) {
  if (!player || m.w !== where || !ENEMY_TYPES[m.t]) return null;
  return enemies.find((e) => e.type === m.t && e.hp > 0 && e.state !== 'dead' && e.inside === where && Math.hypot(e.pos.x - m.x, e.pos.z - m.z) < 50 && Math.hypot(e.pos.x - player.pos.x, e.pos.z - player.pos.z) < 60) || null;
}
function bossNet(ev, m) {
  const e = sharedBoss(m); if (!e) return;
  if (ev === 'bh') {
    helpedBy(e, m.id);
    const d = Math.max(0, Math.min(0.25, +m.f || 0)) * e.T.hp; if (d <= 0) return;
    // someone else's fight only moves the health bar: it never pulls the boss onto you
    const mine = !!e.myDmg || !['idle', 'walk', 'return'].includes(e.state);
    if (e.hp - d > 0) { e.hp -= d; if (mine) phaseCheck(e); return; }
    bossRemote = true; fxMute.on = !mine; try { hurtEnemy(e, Math.ceil(e.hp)); } finally { bossRemote = false; fxMute.on = false; }
  } else if (ev === 'bs') {
    // only ever bring the bar down, and only once this boss is in a fight here
    const f = Math.max(0.01, Math.min(1, +m.f || 1));
    if (f * e.T.hp < e.hp - 1) { e.hp = f * e.T.hp; if (e.state !== 'idle') phaseCheck(e); }
  }
}
function bossSyncTick() {
  if (!net.on || !player || now < bossSyncAt) return;
  bossSyncAt = now + 2;
  for (const e of enemies) if (e.T.boss && !e.T.world && e.hp > 0 && e.state !== 'idle' && e.state !== 'dead' && e.inside === where && Math.hypot(e.pos.x - player.pos.x, e.pos.z - player.pos.z) < 40) sendNet('bs', { t: e.type, f: e.hp / e.T.hp, w: where, x: e.pos.x, z: e.pos.z });
}
// called from hurtEnemy for our own hits
function wbShare(e, dmg) { if (e.T.world && !wbRemote && dmg > 0) { wbDmg += dmg; sendNet('wb', { slot: wbSlot, f: dmg / e.T.hp }); } }
function wbNet(m) {
  if (!wb || wb.state === 'dead' || m.slot !== wbSlot) return;
  helpedBy(wb, m.id);
  const d = Math.max(0, Math.min(0.2, +m.f || 0)) * wb.T.hp;
  if (d <= 0) return;
  if (wb.hp - d > 0) { wb.hp -= d; return; }
  const mine = !!wb.myDmg || !['idle', 'walk', 'return'].includes(wb.state);
  wbRemote = true; fxMute.on = !mine; try { hurtEnemy(wb, Math.ceil(wb.hp)); } finally { wbRemote = false; fxMute.on = false; }
}

// ---------- trading ----------
// /trade name opens a trade window with another hero. Both sides put in coins, bag items or spare gear,
// press Ready, and the swap happens only when both are ready with the exact same deal on screen.
// Changing anything un-readies both sides, so nobody can sneak a swap.
let trade = null; // { with, name, mine: {coins, items:{}, gear:[]}, theirs, ready, theirReady, el }
const tradeAsked = new Map();
const emptyOffer = () => ({ coins: 0, items: {}, gear: [] });
const offerKey = (o) => JSON.stringify([o.coins | 0, Object.entries(o.items || {}).filter(([, n]) => n > 0).sort(), [...(o.gear || [])].sort()]);
const spareGear = () => S.owned.filter((k) => GEAR[k] && !Object.values(S.equip).includes(k) && k !== STARTER.weapon && k !== STARTER.armour);
let peerMenuEl = null;
function peerMenu(id, anchor) {
  if (peerMenuEl) peerMenuEl.remove();
  const p = net.peers.get(id); if (!p) return;
  const el = peerMenuEl = document.createElement('div'); el.className = 'peermenu panel';
  el.innerHTML = `<b></b><button type="button" data-a="trade">Trade</button><button type="button" data-a="party">Invite to party</button><button type="button" data-a="x">Close</button>`;
  el.querySelector('b').textContent = `${p.name || 'Friend'} · Lv ${lvShow(p.lvl || 1)}`;
  const r = anchor.getBoundingClientRect();
  el.style.left = `${Math.max(8, Math.min(innerWidth - 180, r.left + r.width / 2 - 85))}px`; el.style.top = `${Math.max(8, r.top - 128)}px`;
  el.addEventListener('pointerdown', (ev) => ev.stopPropagation());
  el.onclick = (ev) => {
    const a = ev.target.dataset && ev.target.dataset.a; if (!a) return;
    el.remove(); peerMenuEl = null;
    if (a === 'trade') tradeInvite(p.name || '');
    if (a === 'party') chatCommand(`/p ${p.name || ''}`);
  };
  document.body.appendChild(el);
  setTimeout(() => { if (peerMenuEl === el) { el.remove(); peerMenuEl = null; } }, 8000);
}
function tradeInvite(arg) {
  if (!net.on) { sys('Trading needs the game server.'); return; }
  const found = peerByName(arg);
  if (!found) { sys(`Nobody called "${arg}" is online right now.`); return; }
  const [id, p] = found;
  if (trade) { sys('Finish your current trade first.'); return; }
  if (p.where !== where || Math.hypot(player.pos.x - p.x, player.pos.z - p.z) > 20) { sys(`Walk closer to ${p.name} to trade.`); toast(`Walk closer to ${p.name} to trade.`, ICONS.coins); return; }
  tradeAsked.set(id, now); sendNet('ti', { to: id, name: heroName() });
  sys(`Trade request sent to ${p.name}.`); toast(`Trade request sent to ${p.name}. They have to accept.`, ICONS.coins);
}
function tradePrompt(from, name) {
  if (trade) return;
  const el = document.createElement('div'); el.className = 'pinvite panel';
  el.innerHTML = `<p><b></b> wants to trade with you!</p><div class="row"><button class="primary" type="button">Trade</button><button type="button">No thanks</button></div>`;
  el.querySelector('b').textContent = name;
  const [yes, no] = el.querySelectorAll('button');
  yes.onclick = () => { el.remove(); if (trade) return; sendNet('ta', { to: from }); tradeOpen(from, name); };
  no.onclick = () => el.remove();
  setTimeout(() => el.remove(), 30000);
  document.body.appendChild(el); sfx('coin');
}
addEventListener('keydown', (e) => { if (e.key === 'Escape' && trade) { sendNet('tx', { to: trade.with }); tradeClose('Trade cancelled.'); } });
function tradeOpen(id, name) {
  trade = { with: id, name, mine: emptyOffer(), theirs: emptyOffer(), ready: false, theirReady: false, el: document.createElement('div') };
  trade.el.className = 'tradewin panel'; document.body.appendChild(trade.el);
  sys(`Trading with ${name}. Add things, then press Ready.`);
  tradeRender();
}
function tradeClose(msg) {
  if (!trade) return;
  trade.el.remove(); trade = null;
  if (msg) { sys(msg); toast(msg, ICONS.coins); }
}
function tradeSend() { if (trade) sendNet('to', { to: trade.with, offer: trade.mine, ready: trade.ready, sees: offerKey(trade.theirs) }); }
function tradeChanged() { trade.ready = false; trade.theirReady = false; tradeSend(); tradeRender(); }
function offerHtml(o, mine) {
  const rows = [];
  if (o.coins > 0) rows.push(`<button type="button" data-tc="1" ${mine ? '' : 'disabled'}><img src="${ICONS.coins}" alt="">${fmt(o.coins)} coins</button>`);
  for (const [k, n] of Object.entries(o.items || {})) if (n > 0 && ITEMS[k]) rows.push(`<button type="button" data-ti="${k}" ${mine ? '' : 'disabled'}><img src="${ICONS[k]}" alt="">${n} × ${esc(ITEMS[k])}</button>`);
  for (const k of o.gear || []) if (GEAR[k]) rows.push(`<button type="button" data-tg="${k}" ${mine ? '' : 'disabled'}><img src="${gearIcon(GEAR[k])}" alt="">${esc(GEAR[k].name)}</button>`);
  return rows.join('') || '<em>Nothing yet</em>';
}
function tradeRender() {
  if (!trade) return;
  const T = trade, el = T.el;
  const bag = Object.entries(S.inv).filter(([k, n]) => ITEMS[k] && n - (T.mine.items[k] || 0) > 0);
  const gear = spareGear().filter((k) => !T.mine.gear.includes(k));
  el.innerHTML = `<h3>Trade with <span></span></h3>
    <div class="tcols"><div><h4>You give${T.ready ? ' <b class="rdy">Ready</b>' : ''}</h4><div class="toffer">${offerHtml(T.mine, true)}</div></div>
    <div><h4>They give${T.theirReady ? ' <b class="rdy">Ready</b>' : ''}</h4><div class="toffer">${offerHtml(T.theirs, false)}</div></div></div>
    <div class="tadd"><label>Coins <input type="text" inputmode="decimal" autocomplete="off" value="${T.mine.coins || ''}" placeholder="0 (try 90k)"></label>
    <div class="tbag">${bag.map(([k, n]) => `<button type="button" data-add="${k}" title="${esc(ITEMS[k])}"><img src="${ICONS[k]}" alt=""><small>${n - (T.mine.items[k] || 0)}</small></button>`).join('')}${gear.map((k) => `<button type="button" data-addg="${k}" title="${esc(GEAR[k].name)}" class="g"><img src="${gearIcon(GEAR[k])}" alt=""></button>`).join('')}</div>
    <p class="hint">Tap things in your bag to add them. Tap them in "You give" to take them back. Worn gear can't be traded. Nothing swaps until you BOTH press Ready on the same deal, and any change un-readies you both.</p></div>
    <div class="row"><button type="button" class="primary" id="tready">${T.ready ? 'Waiting for them...' : 'Ready'}</button><button type="button" id="tcancel">Cancel</button></div>`;
  el.querySelector('h3 span').textContent = T.name;
  const inp = el.querySelector('input');
  inp.onchange = () => { T.mine.coins = Math.max(0, Math.min(S.coins, parseAmount(inp.value) || 0)); inp.value = T.mine.coins || ''; tradeChanged(); };
  inp.onkeydown = (e) => e.stopPropagation(); inp.onkeyup = (e) => e.stopPropagation();
  el.querySelectorAll('[data-add]').forEach((b) => { b.onclick = () => { const k = b.dataset.add; T.mine.items[k] = (T.mine.items[k] || 0) + 1; tradeChanged(); }; });
  el.querySelectorAll('[data-addg]').forEach((b) => { b.onclick = () => { T.mine.gear.push(b.dataset.addg); tradeChanged(); }; });
  el.querySelectorAll('.toffer [data-ti]:not([disabled])').forEach((b) => { b.onclick = () => { const k = b.dataset.ti; T.mine.items[k]--; if (T.mine.items[k] <= 0) delete T.mine.items[k]; tradeChanged(); }; });
  el.querySelectorAll('.toffer [data-tg]:not([disabled])').forEach((b) => { b.onclick = () => { T.mine.gear = T.mine.gear.filter((k) => k !== b.dataset.tg); tradeChanged(); }; });
  el.querySelectorAll('.toffer [data-tc]:not([disabled])').forEach((b) => { b.onclick = () => { T.mine.coins = 0; tradeChanged(); }; });
  el.querySelector('#tready').onclick = () => { if (T.ready) return; T.ready = true; tradeSend(); tradeRender(); tradeTry(); };
  el.querySelector('#tcancel').onclick = () => { sendNet('tx', { to: T.with }); tradeClose('Trade cancelled.'); };
}
// both ready and both see the same deal: swap
function tradeTry() {
  const T = trade;
  if (!T || !T.ready || !T.theirReady || T.theySee !== offerKey(T.mine)) return;
  const o = T.mine;
  if ((T.theirs.gear || []).some((k) => S.owned.includes(k))) { sendNet('tx', { to: T.with }); tradeClose('Trade cancelled: you already own some of that gear.'); return; }
  // check we still have everything we offered
  if (S.coins < o.coins || Object.entries(o.items).some(([k, n]) => (S.inv[k] || 0) < n) || o.gear.some((k) => !spareGear().includes(k))) { sendNet('tx', { to: T.with }); tradeClose('Trade cancelled: something in your offer is gone.'); return; }
  S.coins -= o.coins;
  for (const [k, n] of Object.entries(o.items)) takeItem(k, n);
  S.owned = S.owned.filter((k) => !o.gear.includes(k));
  if (S.plus) for (const k of o.gear) delete S.plus[k];
  const t = T.theirs;
  S.coins += Math.max(0, t.coins | 0);
  for (const [k, n] of Object.entries(t.items || {})) if (ITEMS[k] && n > 0) addItem(k, Math.min(9999, n | 0));
  for (const k of t.gear || []) if (GEAR[k] && !S.owned.includes(k)) S.owned.push(k);
  sfx('win'); burst(player.pos.clone().setY(2), '#ffe07a', 40, 6, 1.2);
  const got = [t.coins > 0 ? `${fmt(t.coins)} coins` : '', ...Object.entries(t.items || {}).map(([k, n]) => `${n} ${ITEMS[k]}`), ...(t.gear || []).map((k) => GEAR[k].name)].filter(Boolean);
  const name = T.name; tradeClose(`Trade with ${name} done! You got ${got.length ? got.join(', ') : 'nothing'}.`);
  S.trades = (S.trades || 0) + 1;
  refreshUI(); save();
}
function tradeNet(ev, from, m) {
  const peer = net.peers.get(from);
  if (ev === 'ti') { if (peer) tradePrompt(from, peer.name || m.name || 'Someone'); return; }
  if (ev === 'ta') { if (!tradeAsked.has(from) || now - tradeAsked.get(from) > 60 || trade) return; tradeAsked.delete(from); tradeOpen(from, (peer && peer.name) || 'Friend'); return; }
  if (!trade || trade.with !== from) return;
  if (ev === 'tx') { tradeClose(`${trade.name} cancelled the trade.`); return; }
  if (ev === 'to') {
    const o = m.offer || {}, clean = { coins: Math.max(0, Math.floor(+o.coins || 0)), items: {}, gear: (Array.isArray(o.gear) ? o.gear : []).filter((k) => GEAR[k]).slice(0, 8) };
    for (const [k, n] of Object.entries(o.items || {}).slice(0, 20)) if (ITEMS[k] && n > 0) clean.items[k] = Math.floor(n);
    const changed = offerKey(clean) !== offerKey(trade.theirs);
    trade.theirs = clean; trade.theirReady = !!m.ready; trade.theySee = m.sees;
    if (changed) trade.ready = false;
    tradeRender(); tradeTry();
  }
}

// ---------- chat ----------
// Enter opens the chat box; Enter again sends to everyone on the server. Messages fade from the corner
// after a while and pop up in a speech bubble over the speaker's head.
const chatEl = { box: $('chat'), log: $('chatlog'), form: $('chatform'), inp: $('chatin'), btn: $('chatbtn') };
let chatUnread = 0;
const chatSpam = new Map(); // id -> recent message times, so one noisy player can't flood everyone
function chatLine(name, text, cls = '') {
  const p = document.createElement('p'); if (cls) p.className = cls;
  if (name) { const b = document.createElement('b'); b.textContent = `${name}: `; p.appendChild(b); }
  p.appendChild(document.createTextNode(text));
  chatEl.log.appendChild(p);
  while (chatEl.log.children.length > 50) chatEl.log.firstChild.remove();
  chatEl.log.scrollTop = chatEl.log.scrollHeight;
  setTimeout(() => p.classList.add('old'), 14000);
  if (!chatEl.box.classList.contains('open') && !cls) { chatUnread++; chatBadge(); }
}
function chatBadge() {
  let n = chatEl.btn.querySelector('small');
  if (!chatUnread) { if (n) n.remove(); return; }
  if (!n) { n = document.createElement('small'); chatEl.btn.appendChild(n); }
  n.textContent = chatUnread > 9 ? '9+' : chatUnread;
}
function sayBubble(tag, text) {
  if (!tag) return;
  let i = tag.querySelector('i');
  if (!i) { i = document.createElement('i'); tag.appendChild(i); }
  i.textContent = text.length > 80 ? `${text.slice(0, 78)}...` : text;
  clearTimeout(i.timer); i.timer = setTimeout(() => i.remove(), 4000 + text.length * 60);
}
function openChat() {
  chatEl.box.classList.add('open'); chatUnread = 0; chatBadge();
  keys.clear();
  chatEl.inp.focus();
  chatEl.log.scrollTop = chatEl.log.scrollHeight;
}
function closeChat() { chatEl.box.classList.remove('open'); chatEl.inp.blur(); chatEl.inp.value = ''; }
chatEl.btn.onclick = openChat;
chatEl.inp.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); closeChat(); } e.stopPropagation(); });
chatEl.inp.addEventListener('keyup', (e) => e.stopPropagation());
chatEl.form.addEventListener('submit', (e) => {
  e.preventDefault();
  const raw = chatEl.inp.value;
  if (!cleanChat(raw)) { closeChat(); return; }
  if (/^\//.test(raw.trim())) { chatCommand(raw.trim()); chatEl.inp.value = ''; if (matchMedia('(pointer: coarse)').matches) closeChat(); return; }
  if (!net.on && !DEV) { chatLine('', 'Chat needs the game server. Try again in a moment.', 'sys'); return; }
  const r = sendChat(raw);
  if (r.error) { chatLine('', r.error, 'sys'); return; }
  chatLine(heroName(), r.text, 'me');
  heroTag(); sayBubble(heroTagEl, r.text);
  chatEl.inp.value = '';
  if (matchMedia('(pointer: coarse)').matches) closeChat();
  else chatEl.inp.focus();
});
// ---------- v92: friends and private messages ----------
// /friend name adds a friend, /friend remove name removes one, /friends (or L) opens the Friends menu.
// /msg name text sends a private message (light blue). Friends are kept with your hero; anyone online can be messaged.
const friendKey = (n) => String(n || '').trim().toLowerCase();
const friendsList = () => (S.friends = Array.isArray(S.friends) ? S.friends : []);
const friendPeer = (n) => { const k = friendKey(n); for (const [id, p] of net.peers) if (friendKey(p.name) === k) return { id, ...p }; return null; };
const isFriend = (n) => friendsList().some((f) => friendKey(f) === friendKey(n));
let lastPmFrom = '';
function friendCmd(rest) {
  const a = (rest[0] || '').toLowerCase();
  if (!rest.length || a === 'list' || a === 'menu') { toggleFriends(true); return; }
  if (a === 'remove' || a === 'rm' || a === 'delete') { friendRemove(rest.slice(1).join(' ')); return; }
  friendAdd(rest.join(' '));
}
function friendAdd(name) {
  name = String(name || '').trim().slice(0, 16);
  if (!name) { sys('Add a friend with /friend name.'); return; }
  if (friendKey(name) === friendKey(heroName()) || (net.user && friendKey(name) === friendKey(net.user.name))) { sys("You're already your own best friend!"); return; }
  if (isFriend(name)) { sys(`${name} is already your friend.`); return; }
  if (friendsList().length >= 50) { sys('Your friends list is full (50).'); return; }
  const p = friendPeer(name), shown = p ? p.name : name;
  friendsList().push(shown); save();
  chatLine('', `${shown} is now on your friends list.`, 'pm');
  if (p) sendNet('fr', { to: p.id, n: net.user ? net.user.name : heroName() });
  renderFriends();
}
function friendRemove(name) {
  const k = friendKey(name), L = friendsList(), i = L.findIndex((f) => friendKey(f) === k);
  if (i < 0) { sys(name ? `${name} isn't on your friends list.` : 'Remove a friend with /friend remove name.'); return; }
  const [gone] = L.splice(i, 1); save();
  chatLine('', `${gone} was removed from your friends list.`, 'pm');
  renderFriends();
}
const pmTimes = [];
function privateMsg(name, text) {
  if (!name && lastPmFrom) name = lastPmFrom;
  const t = cleanChat(text);
  if (!name || !t) { sys('Send a private message with /msg name your message.'); return; }
  if (!net.on) { sys('Private messages need the game server.'); return; }
  const p = friendPeer(name);
  if (!p) { sys(`${name} isn't online right now.`); return; }
  const ms = performance.now(); while (pmTimes.length && ms - pmTimes[0] > 8000) pmTimes.shift();
  if (pmTimes.length >= 4) { sys('Slow down a little! Wait a few seconds.'); return; }
  pmTimes.push(ms);
  sendNet('pm', { to: p.id, n: net.user.name, t });
  chatLine(`To ${p.name}`, t, 'pm');
}
function friendNet(ev, from, m) {
  const p = net.peers.get(from), name = (p && p.name) || String(m.n || 'Someone').slice(0, 16);
  if (ev === 'fr') { chatLine('', `${name} added you as a friend!${isFriend(name) ? '' : ` Type /friend ${name} to add them back.`}`, 'pm'); renderFriends(); return; }
  const t = performance.now(), list = (chatSpam.get(`pm${from}`) || []).filter((x) => t - x < 8000);
  if (list.length >= 5) return; list.push(t); chatSpam.set(`pm${from}`, list);
  const text = cleanChat(m.t); if (!text) return;
  lastPmFrom = name;
  chatLine(`From ${name}`, text, 'pm pmin'); chatUnread++; chatBadge();
  sfx('coin');
}
let friendsEl = null;
const placeName = (w) => (w === 'out' ? 'Jerry Valley' : LANDS[w] ? LANDS[w].name : w ? 'indoors' : 'loading in');
function toggleFriends(force) {
  if (!friendsEl) {
    friendsEl = document.createElement('div'); friendsEl.id = 'friendsui'; friendsEl.hidden = true;
    friendsEl.addEventListener('pointerdown', (e) => { if (!e.target.closest('.fr-panel')) toggleFriends(false); });
    friendsEl.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Escape') toggleFriends(false); });
    document.body.appendChild(friendsEl);
  }
  const show = force ?? friendsEl.hidden;
  if (show && (!player || uiLock())) return;
  friendsEl.hidden = !show;
  if (show) renderFriends();
}
function renderFriends() {
  if (!friendsEl || friendsEl.hidden) return;
  const esc2 = (x) => esc(String(x));
  const rows = friendsList().map((f) => { const p = friendPeer(f); return { f, p }; }).sort((a, b) => (!!b.p - !!a.p) || a.f.localeCompare(b.f));
  const others = [...net.peers.values()].filter((p) => p.name && !isFriend(p.name)).slice(0, 20);
  const on = rows.filter((r) => r.p).length;
  friendsEl.innerHTML = `<div class="fr-panel" role="dialog" aria-label="Friends">
    <div class="fr-head"><b>Friends</b><small>${on} of ${rows.length} online</small><button class="fr-x" data-fx type="button" aria-label="Close">✕</button></div>
    <form class="fr-add"><input id="fr-name" maxlength="16" placeholder="Add a friend by name" autocomplete="off"><button class="primary" type="submit">Add</button></form>
    ${rows.length ? `<div class="fr-list">${rows.map(({ f, p }) => `<div class="fr-row ${p ? 'on' : 'off'}"><i class="fr-dot"></i><div class="fr-who"><b>${esc2(p ? p.name : f)}</b><small>${p ? `Lv ${lvShow(p.lvl || 1)} · ${placeName(p.where)}` : 'Offline'}</small></div>
      <div class="fr-acts">${p ? `<button data-fmsg="${esc2(p.name)}" type="button">Message</button><button data-fparty="${esc2(p.name)}" type="button">Party</button>` : ''}<button class="fr-rm" data-frm="${esc2(f)}" type="button" title="Remove">✕</button></div></div>`).join('')}</div>`
      : '<p class="fr-empty">No friends yet. Add someone by name above, or from the players online below.</p>'}
    ${others.length ? `<h4>Online now</h4><div class="fr-list">${others.map((p) => `<div class="fr-row on"><i class="fr-dot"></i><div class="fr-who"><b>${esc2(p.name)}</b><small>Lv ${lvShow(p.lvl || 1)} · ${placeName(p.where)}</small></div><div class="fr-acts"><button data-fadd="${esc2(p.name)}" type="button">Add friend</button></div></div>`).join('')}</div>` : ''}
    <p class="fr-hint">${net.on ? 'Tip: /msg name message sends a private message. /friend remove name removes a friend.' : "You're offline: friends show as online when you play on the server."}</p></div>`;
  friendsEl.querySelector('[data-fx]').onclick = () => toggleFriends(false);
  friendsEl.querySelector('.fr-add').onsubmit = (e) => { e.preventDefault(); friendAdd($('fr-name').value); };
  friendsEl.querySelectorAll('[data-frm]').forEach((b) => { b.onclick = () => friendRemove(b.dataset.frm); });
  friendsEl.querySelectorAll('[data-fadd]').forEach((b) => { b.onclick = () => friendAdd(b.dataset.fadd); });
  friendsEl.querySelectorAll('[data-fparty]').forEach((b) => { b.onclick = () => { toggleFriends(false); chatCommand(`/p ${b.dataset.fparty}`); }; });
  friendsEl.querySelectorAll('[data-fmsg]').forEach((b) => { b.onclick = () => { toggleFriends(false); openChat(); chatEl.inp.value = `/msg ${b.dataset.fmsg} `; }; });
}
net.onChat = (m) => {
  const t = performance.now(), list = (chatSpam.get(m.id) || []).filter((x) => t - x < 8000);
  if (list.length >= 4 || !m.text) return;
  list.push(t); chatSpam.set(m.id, list);
  chatLine(m.name, m.text);
  const pa = peerActors.get(m.id);
  if (pa) sayBubble(pa.tag, m.text);
};

function startHero() {
  player = new Actor(heroModel(), { hide: heroSkel() ? SKEL_HIDE : [] });
  player.root.position.set(S.pos[0], 0, S.pos[1]);
  if (S.land && LANDS[S.land]) where = S.land;
  player.base = {};
  player.root.traverse((o) => { if (o.name === '1H_Sword') player.base.weapon = o; if (o.name === 'Badge_Shield') player.base.shield = o; });
  borrowKnightGear();
  player.weapons = [];
  addSilhouette(player.root, '#ffe9a0');
  equipGear();
  player.play('Idle');
  player.busyUntil = 0; player.task = null; player.nextHit = 0; player.dead = false;
  S.hp = Math.min(S.hp > 0 ? S.hp : maxHp(), maxHp());
  if (tool) { tool.removeFromParent(); player.attach(tool); tool.visible = false; }
  if (rod) { rod.removeFromParent(); player.attach(rod); rod.visible = false; }
  if (pick) { pick.removeFromParent(); player.attach(pick); pick.visible = false; }
  updateTitle();
  buildGearBar();
  refreshUI();
}
const LOOK_COLOURS = {
  none: ['Original', '#ffffff'], ruby: ['Ruby', '#ff8f8f'], ocean: ['Ocean', '#8fc2ff'], meadow: ['Meadow', '#a8ec8a'],
  plum: ['Plum', '#d0a4ff'], sunny: ['Sunny', '#ffe27a'], rose: ['Rose', '#ffb8e0'], shadow: ['Shadow', '#9a93a8'],
  ember: ['Ember', '#ffa86a'], forest: ['Forest', '#6ab87a'], navy: ['Navy', '#6a7ad8'], snowy: ['Snowy', '#f4f8ff'],
};
const HAIR_COLOURS = {
  chestnut: ['Chestnut', '#8a4f2a'], black: ['Black', '#2e2630'], blonde: ['Blonde', '#f2c75c'], ginger: ['Ginger', '#e0742f'],
  snow: ['Snow', '#f1ece4'], pink: ['Pink', '#ff8fc8'], blue: ['Blue', '#5f9ef0'], green: ['Green', '#66c46a'],
  auburn: ['Auburn', '#a8322a'], silver: ['Silver', '#b8bcc8'], purple: ['Purple', '#9a5fd8'], teal: ['Teal', '#2fb0a8'], honey: ['Honey', '#d8a04a'], mint: ['Mint', '#9fe8c8'],
};
const HAIR_STYLES = { short: 'Neat', hero: 'Hero spikes', spiky: 'Spiky', swept: 'Swept fringe', shag: 'Messy layers', wavy: 'Soft waves', bob: 'Bob', hime: 'Straight bangs', long: 'Ponytail', sidepony: 'Side ponytail', braid: 'Braid', twin: 'Pigtails', bun: 'Top bun', curls: 'Curls', afro: 'Afro', bigafro: 'Huge afro', mohawk: 'Mohawk', none: 'Bald' };
const HAIR_LENGTHS = { short: 'Short', chin: 'Chin', shoulder: 'Shoulder', long: 'Long', vlong: 'Very long' };
const SKIN_TONES = {
  porcelain: ['Porcelain', '#ffe9dc'], peach: ['Peach', '#f9cfb0'], honey: ['Honey', '#e7b085'], tan: ['Tan', '#c98d5e'],
  bronze: ['Bronze', '#b37548'], umber: ['Umber', '#93603d'], ebony: ['Ebony', '#74493a'], green: ['Orc green', '#8fc46a'], blue: ['Frost blue', '#9cc8ec'],
};
const EYE_COLOURS = {
  brown: ['Brown', '#8a5228'], hazel: ['Hazel', '#a88a3a'], blue: ['Blue', '#3d8fe0'], sky: ['Sky', '#7fd0ff'], green: ['Green', '#3fae4a'],
  emerald: ['Emerald', '#1fd18a'], violet: ['Violet', '#9a5ff0'], red: ['Red', '#e0393f'], gold: ['Gold', '#f2b51c'], grey: ['Grey', '#8a96a8'],
  pink: ['Pink', '#ff6fb0'], teal: ['Teal', '#1fb8b0'], amber: ['Amber', '#e08a1a'],
};
const EYE_STYLES = { round: 'Big and round', sharp: 'Determined', sleepy: 'Sleepy', happy: 'Happy', classic: 'Little dots' };
const HEAD_SIZES = { normal: ['Normal', 1.02], big: ['Big', 1.17], chibi: ['Chibi', 1.34] };
// height slider: -1 (short) to 1 (tall); everyone is a touch bigger than before so outfits read clearly
const heroScale = (L) => 1.3 * 1.05 * (1 + Math.max(-1, Math.min(1, +(L && L.height) || 0)) * 0.1);
// heroes stand a little taller than the chunky models: still chibi, a bit closer to regular people.
// The head is scaled back so it stays round.
// v82 (Callum: "a bit taller and less chunky"): taller and slimmer bodies, the big round head is kept as it was.
// v84: the height now comes mostly from longer legs and a longer body (bone by bone), not from stretching the whole figure,
// so heroes read clearly taller and leaner while the big round chibi head stays the same
// v88: slimmer storybook-wizard build: narrow chest, thin limbs, small hands and feet
const TALL = 1.1, SLIM = 0.86, SHIN = 1.35, LEG = 1.6, BODY = 1.4, ARM = 0.74, ARM_LEN = 1.3, WAIST = 0.84, THIGH = 0.82, HAND = 0.78, FOOT = 0.8;
function setHeroScale(a, s) { const T = ogLook ? 1.22 : TALL, Sl = ogLook ? 0.9 : SLIM; a.tall = T; a.slim = Sl; a.lanky = true; a.s0 = s; a.ogScaled = ogLook; const k = s * (a.shrinkK || 1) * Sl; a.root.scale.set(k, s * T * (a.shrinkK || 1), k); }
// v90 admin /og: everyone goes back to the small, cute chibi heroes of the early versions (the KayKit bodies with big
// round heads, no storybook bodies), and back again. Checked on every actor each frame, so newcomers follow it too.
function ogChars(on) { ogLook = !!on; }
// /shrink: an admin can make a hero tiny for a while. The size eases down and back up again.
let shrinkUntil = 0;
function shrinkEase(a, small, dt) { const goal = small ? 0.35 : 1, k = a.shrinkK || 1; if (Math.abs(goal - k) < 0.002 && k === goal) return; a.shrinkK = Math.abs(goal - k) < 0.01 ? goal : k + (goal - k) * Math.min(1, dt * 5); if (a.s0) setHeroScale(a, a.s0); }
// a lower, closer camera than a straight top-down view, so you can see everyone's faces
const CAM_OFF = new THREE.Vector3(0, 15, 26);
const BEARDS = { none: 'None', stache: 'Moustache', curly: 'Curly moustache', goatee: 'Goatee', full: 'Big beard', wizard: 'Wizard beard' };
let hairMatId = 0;
function hairMatsFor(col) {
  const m = toon(col); m.uid = ++hairMatId;
  for (const mat of [m.std, m.toon]) mat.vertexColors = true; // every hair piece carries its painted shading (hairShade)
  for (const mat of [m.std, m.toon]) { mat.stencilWrite = true; mat.stencilRef = 1; mat.stencilFunc = THREE.AlwaysStencilFunc; mat.stencilZPass = THREE.ReplaceStencilOp; }
  return m;
}
const HERO_HAIR = hairMatsFor('#8a4f2a'), hairMats = HERO_HAIR;
const hairCache = new Map();
function hairGroup(style, len = 'short', hairMats = HERO_HAIR) {
  const key = `${style}|${len}|${hairMats.uid || 0}`;
  if (hairCache.has(key)) return hairCache.get(key);
  const g = new THREE.Group();
  const add = (geo, x, y, z, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1) => {
    const m = new THREE.Mesh(geo); m.position.set(x, y, z); m.rotation.set(rx, ry, rz); m.scale.set(sx, sy, sz);
    m.castShadow = true; registerMesh(m, hairMats); g.add(m); return m;
  };
  // A lock of hair: a flattened cone hanging from a point on the head, leaning out to follow the skull.
  // az: 0 is the front of the face, +/- toward the sides, PI the back. el: height on the head in radians.
  const lock = (az, el, h, r = 0.12, lean = 0, twist = 0, flat = 0.5, out = 1.07) => {
    r *= 1.45; h *= 1.08; out *= 1.05; // v88.2: chunkier clumps that overlap
    const k = `${r}|${h}`; if (!lockGeos[k]) {
      // v88.2: smoother locks that curl out a little at the tip, like painted storybook hair
      // v97: rounded locks: full near the root, gently tapering to a soft rounded tip (not a sharp paper point)
      const cg = new THREE.CylinderGeometry(r, r * 0.34, h, 12, 6).rotateX(Math.PI).translate(0, -h / 2, 0), cp = cg.attributes.position;
      for (let i = 0; i < cp.count; i++) { const t = -cp.getY(i) / h, bul = 1 + Math.sin(t * Math.PI) * 0.18 - Math.pow(Math.max(0, t - 0.82) / 0.18, 2) * 0.55; cp.setX(i, cp.getX(i) * bul); cp.setZ(i, cp.getZ(i) * bul + 0.14 * h * t * t); }
      cg.computeVertexNormals(); lockGeos[k] = cg;
    }
    const holder = new THREE.Group();
    holder.position.set(HC.x + Math.sin(az) * Math.cos(el) * HR.x * out, HC.y + Math.sin(el) * HR.y * out, HC.z + Math.cos(az) * Math.cos(el) * HR.z * out);
    holder.rotation.set(-(Math.max(0, el) + 0.1 + lean), az, twist, 'YXZ');
    const m = new THREE.Mesh(lockGeos[k]); m.scale.z = flat; m.castShadow = true; registerMesh(m, hairMats);
    holder.add(m); g.add(holder); return holder;
  };
  // The hair "shell": a sphere a little bigger than the head, cut along a hairline.
  // front is how low it comes over the forehead, side over the ears, back at the nape.
  const shell = (front = 0.42, side = -0.05, back = -0.78) => {
    const k = `${front}|${side}|${back}`;
    if (!shellGeos[k]) {
      const src = new THREE.SphereGeometry(1, 64, 40), p = src.attributes.position;
      for (let i = 0; i < p.count; i++) {
        const x = p.getX(i), y = p.getY(i), z = p.getZ(i), hz = Math.hypot(x, z);
        const f = hz > 1e-4 ? z / hz : 0; // +1 front, -1 back
        const az = Math.atan2(x, z);
        // v88.2: a scalloped hairline (little points of hair, not a straight cut) and soft clumps round the head
        const hl = (f > 0 ? THREE.MathUtils.lerp(side, front, Math.pow(f, 1.6)) : THREE.MathUtils.lerp(side, back, Math.pow(-f, 0.8))) - Math.sqrt(Math.abs(Math.sin(az * 8))) * 0.07; // v97: soft rounded lobes of hair at the hairline, not sharp teeth
        if (y < hl) { const r = Math.sqrt(Math.max(0, 1 - hl * hl)); p.setXYZ(i, hz > 1e-4 ? (x / hz) * r : 0, hl, hz > 1e-4 ? (z / hz) * r : 0); }
        else if (y < 0.97) {
          // v97: strands: soft ridges that sweep down from the crown and twist a little, so the shell reads as combed
          // hair rather than a smooth cap (stronger at the back and sides, faint on top)
          const sw = az * 9 + (0.97 - y) * 2.4, rid = Math.pow(1 - Math.abs(Math.sin(sw)), 3), fine = Math.sin(az * 31 + y * 5);
          const k = 1 + (rid * 0.07 + fine * 0.01) * Math.min(1, (0.97 - y) * 1.6); p.setXYZ(i, x * k, y, z * k);
        }
      }
      src.computeVertexNormals(); shellGeos[k] = src;
    }
    return add(shellGeos[k], HC.x, HC.y + 0.035, HC.z - 0.01, 0, 0, 0, HR.x * 1.14, HR.y * 1.15, HR.z * 1.13); // v88.2: fuller, lifted at the crown
  };
  const bangs = (kind) => {
    if (kind === 'blunt') { for (let i = -3; i <= 3; i++) lock(i * 0.2, 0.78, 0.32, 0.16, 0.02, 0, 0.45); return; }
    if (kind === 'side') { for (let i = -3; i <= 3; i++) lock(i * 0.2, 0.8, 0.3 - Math.abs(i + 1) * 0.02, 0.16, 0.04, -0.35, 0.45); return; }
    if (kind === 'centre') { for (const i of [-3, -2, -1, 1, 2, 3]) lock(i * 0.2, 0.8, 0.3, 0.16, 0.04, Math.sign(i) * 0.3, 0.45); return; }
    if (kind === 'spiky') { for (let i = -3; i <= 3; i++) lock(i * 0.19, 0.82, 0.34 - (i % 2 ? 0.08 : 0), 0.15, 0.08, i * 0.12, 0.5); return; }
    if (kind === 'swept') { for (let i = -3; i <= 2; i++) lock(i * 0.18 - 0.12, 0.84, 0.3 + (i > 0 ? 0.05 : 0), 0.15, -0.02, -0.3, 0.4, 0.96); return; } // v97: lies on the head, not a visor
  };
  const sidelocks = (h = 0.6) => { for (const s of [-1, 1]) lock(s * 1.0, 0.2, h, 0.12, 0.0, 0, 0.85, 1.03); };
  const LEN = { short: 0, chin: 0.28, shoulder: 0.55, long: 0.95, vlong: 1.4 }[len] || 0;
  const backHair = (L) => {
    if (!L) return;
    for (let i = 0; i < 9; i++) { const az = Math.PI * (0.52 + i * 0.12); lock(az, 0.0, 0.55 + L * 0.65, 0.22, 0.0, 0, 0.8, 1.0); }
    // a soft mass under the locks so long hair has body from behind
    add(new THREE.CapsuleGeometry(0.3, 0.2 + L * 0.5, 4, 12), HC.x, HC.y - 0.2 - L * 0.32, HC.z - HR.z * 0.62, 0.1, 0, 0, 1.55, 1, 0.62);
    sidelocks(0.45 + L * 0.35);
  };
  const spikes = (n = 9, big = 1) => {
    for (let i = 0; i < n; i++) { const a = (i / n) * Math.PI * 2; lock(a, 0.95, 0.42 * big, 0.15, 1.4, 0, 0.8, 0.95); }
  };
  if (style === 'short') { shell(); bangs('side'); }
  if (style === 'spiky') { shell(); bangs('spiky'); spikes(10); }
  if (style === 'hero') {
    shell(); bangs('spiky');
    const sp = [[0.25, 1.05, 0.42], [-0.3, 1.05, 0.4], [1.0, 0.8, 0.38], [-1.0, 0.8, 0.38], [2.2, 0.6, 0.45], [-2.2, 0.6, 0.45], [Math.PI, 0.6, 0.5], [1.6, 0.45, 0.32], [-1.6, 0.45, 0.32]];
    for (const [az, el, h] of sp) lock(az, el, h, 0.17, 2.45 - el, 0, 0.7, 0.92);
  }
  if (style === 'swept') { shell(0.38); bangs('swept'); }
  if (style === 'bun') { shell(0.48, -0.05, -0.7); bangs('centre'); add(new THREE.SphereGeometry(0.25, 16, 12), HC.x, HC.y + HR.y * 0.95, HC.z - HR.z * 0.55); }
  if (style === 'long') {
    shell(0.45, -0.05, -0.72); bangs('centre');
    add(new THREE.TorusGeometry(0.1, 0.04, 6, 12), HC.x, HC.y + HR.y * 0.62, HC.z - HR.z * 1.0, 0.6);
    const t = lock(Math.PI, 0.55, 0.9 + LEN * 0.55, 0.2, -0.15, 0, 0.75, 1.12);
    t.position.y += 0.05;
  }
  if (style === 'bob') { shell(0.42, -0.62, -0.75); bangs('blunt'); for (const s of [-1, 1]) lock(s * 1.2, 0.05, 0.42, 0.16, -0.12, 0, 0.9, 1.0); }
  if (style === 'hime') { shell(0.42, -0.1, -0.8); bangs('blunt'); sidelocks(0.75); backHair(Math.max(LEN, 0.95)); }
  if (style === 'twin') {
    shell(0.45, -0.05, -0.72); bangs('centre');
    for (const s of [-1, 1]) { add(new THREE.SphereGeometry(0.09, 10, 8), HC.x + s * HR.x * 0.82, HC.y + HR.y * 0.55, HC.z - HR.z * 0.45); const t = lock(s * 2.0, 0.55, 0.7 + LEN * 0.5, 0.18, 0.7, 0, 0.75, 1.15); t.rotation.z = s * 0.25; }
  }
  if (style === 'afro' || style === 'bigafro') {
    // a big round puff of curls sitting up and back, leaving the whole face clear ('bigafro' is a huge one)
    shell(0.55, 0.05, -0.5);
    if (style === 'bigafro') {
      // one huge round puff up and behind the head, covered in curls so it reads as hair
      const px = HC.x, py = HC.y + HR.y * 0.9, pz = HC.z - HR.z * 0.55, R = Math.max(HR.x, HR.y) * 1.45;
      add(new THREE.SphereGeometry(1, 24, 18), px, py, pz, 0, 0, 0, R * 1.05, R * 0.92, R);
      for (let i = 0; i < 90; i++) {
        const y = 1 - (i + 0.5) / 90 * 2, r = Math.sqrt(1 - y * y), az = i * 2.399;
        const dx = Math.sin(az) * r, dz = Math.cos(az) * r;
        if (py + y * R * 0.92 < HC.y - HR.y * 0.2 || (dz > 0.1 && py + y * R * 0.92 < HC.y + HR.y * 0.95)) continue; // keep the face clear
        add(curlGeo, px + dx * R * 1.03, py + y * R * 0.95, pz + dz * R * 1.0, 0, 0, 0, 1.5, 1.5, 1.5);
      }
    } else
    for (let i = 0; i < 46; i++) {
      const az = (i * 2.399) % (Math.PI * 2), el = 0.25 + (i % 6) * 0.22;
      if (Math.cos(az) > 0.15 && el < 1.05) continue;
      add(curlGeo, HC.x + Math.sin(az) * Math.cos(el) * HR.x * 1.32, HC.y + 0.12 + Math.sin(el) * HR.y * 1.25, HC.z - 0.1 + Math.cos(az) * Math.cos(el) * HR.z * 1.25, 0, 0, 0, 1.25, 1.25, 1.25);
    }
  }
  if (style === 'curls') {
    shell(0.4, 0.0, -0.45);
    for (let i = 0; i < 26; i++) { const az = (i * 2.399) % (Math.PI * 2), el = 0.15 + (i % 5) * 0.2; if (Math.cos(az) > 0.55 && el < 0.7) continue; add(curlGeo, HC.x + Math.sin(az) * Math.cos(el) * HR.x * 1.1, HC.y + Math.sin(el) * HR.y * 1.1, HC.z + Math.cos(az) * Math.cos(el) * HR.z * 1.1); }
    for (let i = -2; i <= 2; i++) add(curlGeo, HC.x + Math.sin(i * 0.3) * HR.x * 0.95, HC.y + HR.y * 0.72, HC.z + Math.cos(i * 0.3) * HR.z * 0.8, 0, 0, 0, 0.8, 0.8, 0.8);
  }
  if (style === 'mohawk') {
    for (let i = 0; i < 6; i++) { const el = 1.15 - Math.abs(i - 2) * 0.08; lock(Math.PI * (i / 5) * 0.9 - 0.15, el, 0.5, 0.13, 2.85 - el, 0, 0.5, 0.92); }
  }
  if (style === 'wavy') {
    // soft layered waves that frame the face and fall to the chosen length
    shell(0.44, -0.12, -0.76); bangs('side');
    for (let i = 0; i < 13; i++) { const az = 0.95 + (i / 12) * (Math.PI * 2 - 1.9), w = i % 2 ? 0.12 : -0.12; lock(az, 0.2, 0.42 + LEN * 0.75, 0.22, -0.3, w, 0.55, 1.0); }
    for (let i = 0; i < 9; i++) { const az = 1.2 + (i / 8) * (Math.PI * 2 - 2.4); lock(az, 0.5, 0.36 + LEN * 0.35, 0.21, -0.25, i % 2 ? -0.1 : 0.1, 0.55, 0.98); }
    for (const s of [-1, 1]) { lock(s * 0.8, 0.36, 0.48 + LEN * 0.45, 0.15, -0.36, s * 0.15, 0.65, 1.0); }
    if (LEN > 0.3) add(new THREE.CapsuleGeometry(0.3, 0.1 + LEN * 0.45, 4, 12), HC.x, HC.y - 0.15 - LEN * 0.3, HC.z - HR.z * 0.6, 0.1, 0, 0, 1.55, 1, 0.62);
  }
  if (style === 'shag') {
    // a messy, choppy cut: lots of little layers flicking out
    shell(0.45, -0.12, -0.7); bangs('spiky');
    for (let i = 0; i < 14; i++) { const az = (i / 14) * Math.PI * 2 + 0.2; if (Math.cos(az) > 0.7) continue; lock(az, 0.58, 0.3, 0.15, 0.6, i % 2 ? 0.35 : -0.35, 0.6, 1.0); }
    for (let i = 0; i < 10; i++) { const az = 1.0 + (i / 9) * (Math.PI * 2 - 2.0); lock(az, 0.18, 0.34 + LEN * 0.5, 0.16, -0.25, i % 2 ? 0.3 : -0.3, 0.65, 1.02); }
  }
  if (style === 'sidepony') {
    shell(0.45, -0.05, -0.72); bangs('swept');
    add(new THREE.SphereGeometry(0.1, 10, 8), HC.x - HR.x * 0.78, HC.y + HR.y * 0.25, HC.z - HR.z * 0.5);
    const t = lock(-2.0, 0.28, 0.85 + LEN * 0.6, 0.21, -0.35, 0.2, 0.75, 1.16); t.position.y += 0.02;
  }
  if (style === 'braid') {
    shell(0.46, -0.05, -0.76); bangs('centre'); sidelocks(0.4);
    const n = 4 + Math.round(LEN * 4), seg = new THREE.SphereGeometry(0.12, 10, 8);
    for (let i = 0; i < n; i++) add(seg, HC.x + (i % 2 ? 0.03 : -0.03), HC.y - 0.05 - i * 0.17, HC.z - HR.z * 1.02 - Math.min(i, 2) * 0.04, 0, 0, (i % 2 ? 0.4 : -0.4), 1, 0.85, 0.8);
    add(new THREE.TorusGeometry(0.07, 0.03, 6, 12), HC.x, HC.y - 0.05 - n * 0.17 + 0.05, HC.z - HR.z * 1.1, Math.PI / 2);
    lock(Math.PI, -0.2 - n * 0.12, 0.2, 0.1, 0, 0, 0.8, 1.0).position.set(HC.x, HC.y - 0.1 - n * 0.17, HC.z - HR.z * 1.1);
  }
  if (!['none', 'mohawk', 'long', 'bob', 'hime', 'twin', 'wavy', 'sidepony', 'braid'].includes(style)) backHair(LEN);
  hairShade(g); // painted shading first (a colour per vertex), then join the pieces
  mergeHair(g);
  hairCache.set(key, g);
  return g;
}
// v88.2: painted hair shading baked into each piece: darker underneath and at the roots, a sunny crown,
// a soft shine band round the top of the head, and faint strand streaks
function hairShade(g) {
  g.updateMatrixWorld(true);
  const v = new THREE.Vector3(), top = HC.y + HR.y * 1.05, bot = HC.y - HR.y * 1.8, band = HC.y + HR.y * 0.5;
  g.traverse((m) => {
    if (!m.isMesh || m.userData.shaded) return;
    m.userData.shaded = true;
    const geo = m.geometry.clone(), p = geo.attributes.position, col = new Float32Array(p.count * 3);
    for (let i = 0; i < p.count; i++) {
      v.fromBufferAttribute(p, i).applyMatrix4(m.matrixWorld);
      const h = THREE.MathUtils.clamp((v.y - bot) / (top - bot), 0, 1), az = Math.atan2(v.x - HC.x, v.z - HC.z);
      let k = 0.62 + 0.38 * Math.pow(h, 0.8);
      k += Math.exp(-Math.pow((v.y - band) / (HR.y * 0.11), 2)) * 0.22 * (0.6 + 0.4 * Math.cos(az));
      k *= 1 + Math.sin(az * 17 + v.y * 9) * 0.05;
      col[i * 3] = col[i * 3 + 1] = col[i * 3 + 2] = Math.min(1.25, k);
    }
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    m.geometry = geo;
  });
}
// v89 speed: a hairstyle was built from up to 70 little spheres and cones, each drawn on its own (twice, with its ink
// outline). They never move against each other, so they're joined into one mesh per material: same look, a few draws.
function mergeHair(g) {
  g.updateMatrixWorld(true);
  const bins = new Map();
  g.traverse((o) => { if (o.isMesh && o.userData.mats && !o.userData.isInk) { const k = o.userData.mats; if (!bins.has(k)) bins.set(k, []); bins.get(k).push(o); } });
  const inv = new THREE.Matrix4().copy(g.matrixWorld).invert(), m4 = new THREE.Matrix4();
  for (const [mats, list] of bins) {
    if (list.length < 2) continue;
    const geos = list.map((o) => {
      let geo = o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone();
      for (const n of Object.keys(geo.attributes)) if (n !== 'position' && n !== 'normal' && n !== 'color') geo.deleteAttribute(n);
      if (!geo.attributes.normal) geo.computeVertexNormals();
      geo = floatGeo(geo); m4.multiplyMatrices(inv, o.matrixWorld);
      if (m4.determinant() < 0) { const p = geo.attributes.position.array, q = geo.attributes.normal.array; for (let i = 0; i < p.length; i += 9) for (let j = 0; j < 3; j++) { const a = p[i + 3 + j]; p[i + 3 + j] = p[i + 6 + j]; p[i + 6 + j] = a; const b = q[i + 3 + j]; q[i + 3 + j] = q[i + 6 + j]; q[i + 6 + j] = b; const c = geo.attributes.color && geo.attributes.color.array; if (c) { const t = c[i + 3 + j]; c[i + 3 + j] = c[i + 6 + j]; c[i + 6 + j] = t; } } }
      return geo.applyMatrix4(m4);
    });
    const merged = mergeGeometries(geos, false);
    if (!merged) continue;
    merged.computeBoundingSphere();
    const m = new THREE.Mesh(merged); m.castShadow = list.some((o) => o.castShadow); registerMesh(m, mats);
    for (const o of list) o.removeFromParent();
    g.add(m);
  }
  // drop the empty holders the locks hung from
  for (const c of [...g.children]) if (!c.isMesh && !c.children.length) c.removeFromParent();
}
const lockGeos = {}, shellGeos = {}, curlGeo = new THREE.SphereGeometry(0.15, 10, 8);
// centre and radii of the code-built head in head-bone space (matches buildFace)
const HC = new THREE.Vector3(0, 0.546, 0.024), HR = new THREE.Vector3(0.543, 0.516, 0.508);

// ---------- face, skin, head size, ears ----------
// Every hero gets a soft round chibi head built in code, with an anime face painted on a canvas:
// big glossy eyes, brows in the hair colour, a mouth, cheeks and optional face marks.
// The face blinks every few seconds and winces when you are hit.
const MOUTHS = { smile: 'Smile', grin: 'Big grin', calm: 'Calm', cat: 'Cat smile', fang: 'Little fang', pout: 'Pout' };
const MARKS = { none: 'None', freckles: 'Freckles', rosy: 'Rosy cheeks', scar: 'Hero scar', paint: 'War paint', star: 'Star mark' };
const SEXES = { m: 'Male', f: 'Female' };
// Where the original model's head sat, measured once on the knight so both bodies get the same head.
let headRef = null;
function measureHead(root) {
  let head = null, bone = null;
  root.traverse((o) => { if (o.isSkinnedMesh && /_Head(_Hooded)?$/.test(o.name)) head = o; if (o.isBone && o.name === 'head') bone = o; });
  if (!head || !bone) return null;
  root.updateMatrixWorld(true);
  const inv = bone.matrixWorld.clone().invert(), v = new THREE.Vector3(), box = new THREE.Box3();
  const pos = head.geometry.attributes.position;
  for (let i = 0; i < pos.count; i++) { v.fromBufferAttribute(pos, i); head.applyBoneTransform(i, v); v.applyMatrix4(head.matrixWorld).applyMatrix4(inv); box.expandByPoint(v); }
  return box;
}
function headParts(a = player) {
  if (a.headInfo) return a.headInfo;
  let head = null, bone = null;
  a.root.traverse((o) => { if (o.isSkinnedMesh && /_Head(_Hooded)?$/.test(o.name)) head = o; if (o.isBone && o.name === 'head') bone = o; });
  if (!bone) return null;
  if (!headRef) {
    const tmp = SkeletonUtils.clone(G.knight.scene); tmp.scale.setScalar(1.3);
    headRef = measureHead(tmp) || new THREE.Box3(new THREE.Vector3(-0.5, 0, -0.45), new THREE.Vector3(0.5, 1.1, 0.5));
  }
  a.headInfo = { head, bone, box: headRef };
  return a.headInfo;
}
// The big chibi head sits low on the shoulders, so there is no long bare neck.
// Animations may or may not move the head bone, so only lower it when the mixer has just set it.
const NECK_DROP = 0.2;
// v84: smaller heads (storybook-adventurer proportions, not chibi); the Head size choice still scales from here
const HEAD_K = 0.52;
// v84: the valley has rolling hills. Game logic stays flat (every position keeps y as before); just for drawing,
// everything standing in the open (heroes, monsters, props, effects) and the camera ride up onto the hills.
const _lifted = [];
function hillLift(dir) {
  if (dir > 0) {
    _lifted.length = 0;
    for (const o of scene.children) {
      if (o.isLight || o === sky || o.userData.noLift) continue;
      const p = o.position, u = o.userData;
      if (u.hx !== p.x || u.hz !== p.z) { u.hx = p.x; u.hz = p.z; u.hh = terrainH(p.x, p.z); }
      if (u.hh > 0.001) { p.y += u.hh; _lifted.push(o); }
    }
    const fh = player ? terrainH(player.pos.x, player.pos.z) : 0; camera.position.y += fh; camera.userData.hh = fh; camera.updateMatrixWorld();
  } else {
    for (const o of _lifted) o.position.y -= o.userData.hh;
    camera.position.y -= camera.userData.hh || 0; camera.updateMatrixWorld();
  }
}
function headPose(a) {
  if (!a || !a.headInfo || !a.headScale) return;
  if (a.s0 !== undefined && a.ogScaled !== ogLook) setHeroScale(a, a.s0);
  const HK = ogLook ? 1 : HEAD_K;
  const b = a.headInfo.bone; b.scale.setScalar(a.headScale * HK); if (a.tall) b.scale.y /= a.tall; if (a.slim) { b.scale.x /= a.slim; b.scale.z /= a.slim; }
  if (b.position.y !== a.headY) a.headBase = b.position.y;
  b.position.y = a.headBase - NECK_DROP * a.headScale * HK; a.headY = b.position.y;
  if (a.lanky === undefined) a.lanky = true; // v84: NPCs get the longer build too
  if (a.lanky) lankyPose(a, b);
  sbPose(a);
}
// v84: longer legs and body, slimmer arms, set after the animation each frame (like the head)
const _anInv = new THREE.Matrix4(), _anM = new THREE.Matrix4(), _anS = new THREE.Vector3(), _anQ = new THREE.Quaternion();
function lankyPose(a, head) {
  let L = a.limbs;
  if (!L) {
    const n = {}; a.root.traverse((o) => { if (o.isBone) n[o.name] = o; });
    if (!n.hips || !n.upperlegl || !n.upperlegr || !n.spine) { a.lanky = false; return; }
    L = a.limbs = n;
    L.lift = (n.lowerlegl ? n.lowerlegl.position.length() : 0) * (LEG - 1) + (n.footl ? n.footl.position.length() : 0) * (LEG * SHIN - 1);
  }
  // (/og: the classic chibi build, every bone at its own size)
  const og = ogLook, THIGH_ = og ? 1 : THIGH, LEG_ = og ? 1 : LEG, SHIN_ = og ? 1 : SHIN, FOOT_ = og ? 1 : FOOT, WAIST_ = og ? 1 : WAIST, BODY_ = og ? 1 : BODY, ARM_ = og ? 1 : ARM, ARM_LEN_ = og ? 1 : ARM_LEN, HAND_ = og ? 1 : HAND;
  for (const k of ['upperlegl', 'upperlegr']) { const o = L[k]; o.scale.set(THIGH_, LEG_, THIGH_); }
  for (const k of ['lowerlegl', 'lowerlegr']) { const o = L[k]; if (o) o.scale.set(1, SHIN_, 1); }
  for (const k of ['footl', 'footr']) { const o = L[k]; if (o) o.scale.set(FOOT_ / THIGH_, FOOT_ / (LEG_ * SHIN_), FOOT_ / THIGH_); }
  L.spine.scale.set(WAIST_, BODY_, WAIST_);
  for (const k of ['upperarml', 'upperarmr']) { const o = L[k]; if (o) o.scale.set(ARM_, ARM_LEN_ / BODY_, ARM_); }
  for (const k of ['handl', 'handr']) { const o = L[k]; if (o) o.scale.set(HAND_ / (WAIST_ * ARM_), HAND_ / ARM_LEN_, HAND_ / (WAIST_ * ARM_)); }
  // the head sits on the (longer) body; undo the body's stretch on it so it stays round
  head.scale.y /= BODY_; head.scale.x /= WAIST_; head.scale.z /= WAIST_;
  // worn pieces (pads, collars, gorgets, sleeves) keep their own shape instead of stretching with the longer body:
  // each rides on an unstretched anchor that follows its bone's position and turn every frame
  for (const list of [a.armourParts, a.outfitParts]) if (list) for (let i = 0; i < list.length; i++) {
    const m = list[i], k = m.userData.lk; if (!k || m.userData.held) continue;
    m.userData.held = true; if (k === 'hips' || !m.parent || !m.parent.isBone) continue;
    const an = new THREE.Object3D(); an.userData.bone = m.parent; a.root.add(an); an.add(m); list[i] = an;
    (a.anchors || (a.anchors = [])).push(an);
  }
  if (a.anchors) {
    a.root.updateWorldMatrix(true, false); _anInv.copy(a.root.matrixWorld).invert();
    for (let i = a.anchors.length - 1; i >= 0; i--) {
      const an = a.anchors[i]; if (!an.parent) { a.anchors.splice(i, 1); continue; }
      const b = an.userData.bone; b.updateWorldMatrix(true, false);
      _anM.multiplyMatrices(_anInv, b.matrixWorld).decompose(an.position, _anQ, _anS);
      // pads, collars and badges stay upright with the body; only sleeves turn with the forearm
      if (an.userData.turn === undefined) an.userData.turn = /^lowerarm/.test(an.children[0] && an.children[0].userData.lk || '');
      if (an.userData.turn) an.quaternion.copy(_anQ); else an.quaternion.identity();
    }
  }
  // stand on the longer legs (only when the animation has just set the hips, so it never creeps)
  const h = L.hips;
  if (h.position.y !== a.hipsY) a.hipsBase = h.position.y;
  h.position.y = a.hipsBase + (ogLook ? 0 : L.lift); a.hipsY = h.position.y;
}
const headGeo = (() => {
  // v90 (Wizard101-style references, our own sculpt): a taller oval face with a defined jaw and a narrow chin,
  // soft cheekbones, a gentle brow ridge, shallow eye sockets and a real little nose. The face picture is painted
  // on the u = 0.25 column, which points forward (+z): eyes sit near y = -0.07, the nose tip near y = -0.33,
  // the mouth near y = -0.58 on the unit sphere.
  const g = new THREE.SphereGeometry(1, 48, 36), p = g.attributes.position, v = new THREE.Vector3(); // (fewer triangles: every villager has one)
  const bump = (x, y, cx, cy, sx, sy) => Math.exp(-((x - cx) ** 2) / (2 * sx * sx) - ((y - cy) ** 2) / (2 * sy * sy));
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    const x0 = v.x, y0 = v.y, f = Math.max(0, v.z); // f: how much this point faces forward
    v.x *= 0.9; v.z *= 0.97;
    // the lower face: longer, tapering to a defined jaw and a narrow, slightly squared chin
    if (v.y < 0) {
      const k = -v.y;
      // v97: a rounder U-shaped jaw (not a V), the chin tucked under rather than jutting forward
      v.x *= 1 - 0.07 * Math.pow(k, 1.2) - 0.3 * Math.pow(k, 6);
      v.z *= 1 - 0.14 * k * k;
      v.y *= 1.12 + 0.22 * k * k;
    } else v.y *= 0.97;
    if (v.z < 0) v.z *= 0.92;
    // cheekbones just under and outside the eyes, a soft hollow below them
    v.x *= 1 + bump(Math.abs(x0), y0, 0.66, -0.24, 0.2, 0.14) * 0.045 * f;
    v.x *= 1 - bump(Math.abs(x0), y0, 0.55, -0.48, 0.16, 0.1) * 0.03 * f;
    if (f > 0) {
      const ax = Math.abs(x0);
      let dz = 0;
      dz += bump(x0, y0, 0, -0.27, 0.075, 0.1) * 0.085;           // the nose
      dz += bump(x0, y0, 0, -0.14, 0.05, 0.09) * 0.035;           // its bridge
      dz += bump(ax, y0, 0.4, 0.14, 0.2, 0.06) * 0.03;           // brow ridge
      dz -= bump(ax, y0, 0.44, -0.06, 0.13, 0.08) * 0.03;         // eye sockets
      dz += bump(x0, y0, 0, -0.62, 0.11, 0.05) * 0.02;            // lips
      dz += bump(x0, y0, 0, -0.84, 0.16, 0.08) * 0.012;           // chin
      v.z += dz * f;
    }
    p.setXYZ(i, v.x, v.y, v.z);
  }
  g.computeVertexNormals();
  return g;
})();
const earGeo = new THREE.ConeGeometry(0.13, 0.5, 10);
const humanEarGeo = new THREE.SphereGeometry(1, 12, 10);
const FW = 1024, FH = 512, FX = 256, EY = 268, ESEP = 70, EYE_K = 0.96; // v88: smaller storybook eyes (were big anime eyes, 1.32)
function shade(hex, k) { return `#${new THREE.Color(hex).multiplyScalar(k).getHexString()}`; }
// Lighter/darker sliders: -1 is much darker, +1 much lighter, 0 is the swatch colour.
const _tc = new THREE.Color(), _tw = new THREE.Color('#ffffff'), _tk = new THREE.Color('#1c1216');
function tone(hex, s = 0) { if (!s) return hex; _tc.set(hex).lerp(s > 0 ? _tw : _tk, Math.abs(s) * (s > 0 ? 0.6 : 0.65)); return `#${_tc.getHexString()}`; }
const skinOf = (L) => tone((SKIN_TONES[L.skin] || SKIN_TONES.peach)[1], L.skinShade);
const hairOf = (L) => tone((HAIR_COLOURS[L.hairCol] || HAIR_COLOURS.chestnut)[1], L.hairShade);
const eyeOf = (L) => tone((EYE_COLOURS[L.eyes] || EYE_COLOURS.brown)[1], L.eyeShade);
const shadeKey = (L) => [L.skinShade || 0, L.hairShade || 0, L.eyeShade || 0].map((v) => Math.round(v * 20)).join(',');
function mixHex(a, b, t) { return `#${new THREE.Color(a).lerp(new THREE.Color(b), t).getHexString()}`; }
// One eye, centred at (x, y). side is -1 for the eye on the viewer's left, +1 for the right.
function drawEye(g, x, y, side, L, state) {
  const ink = '#2b160c', female = L.sex === 'f', col = eyeOf(L);
  const lidCol = shade(skinOf(L), 0.86);
  const sq = state === 'blink' || state === 'hurt' || L.eyeStyle === 'happy' || (L.eyeStyle !== 'sleepy' && L.eyeStyle !== 'sharp') ? 1 : 0.76; // v88: almond-shaped, wider than tall
  g.save(); g.translate(x, y); g.scale(side * EYE_K, EYE_K * sq); // draw as the right eye; the outer corner is +x
  g.lineCap = 'round'; g.lineJoin = 'round';
  const lashFlicks = () => {
    if (!female) return;
    g.lineWidth = 5; g.beginPath(); g.moveTo(30, -26); g.quadraticCurveTo(42, -32, 48, -42); g.moveTo(35, -16); g.quadraticCurveTo(48, -18, 54, -26); g.stroke();
  };
  if (state === 'blink' || L.eyeStyle === 'happy') {
    g.strokeStyle = ink; g.lineWidth = 8; g.beginPath();
    if (state === 'blink') { g.moveTo(-32, 2); g.quadraticCurveTo(0, 18, 34, 0); g.stroke(); g.lineWidth = 5; g.beginPath(); g.moveTo(34, 0); g.lineTo(42, -6); g.stroke(); }
    else { g.moveTo(-32, 10); g.quadraticCurveTo(0, -30, 34, 8); g.stroke(); }
    if (female) { g.lineWidth = 4.5; g.beginPath(); g.moveTo(30, state === 'blink' ? 2 : 0); g.lineTo(44, -10); g.stroke(); }
    g.restore(); return;
  }
  if (state === 'hurt') {
    g.strokeStyle = ink; g.lineWidth = 8; g.beginPath(); g.moveTo(26, -20); g.lineTo(-18, 0); g.lineTo(26, 18); g.stroke();
    g.restore(); return;
  }
  if (L.eyeStyle === 'classic') {
    g.fillStyle = ink; g.beginPath(); g.ellipse(0, 4, 15, 22, 0, 0, Math.PI * 2); g.fill();
    g.fillStyle = '#fff'; g.beginPath(); g.arc(-4, -6, 6, 0, Math.PI * 2); g.fill();
    if (female) { g.strokeStyle = ink; g.lineWidth = 4.5; g.beginPath(); g.moveTo(12, -14); g.lineTo(24, -24); g.stroke(); }
    g.restore(); return;
  }
  if (L.eyeStyle !== 'sleepy' && L.eyeStyle !== 'sharp') {
    // v90: painted storybook eyes in the spirit of Callum's references: an almond with a lifted outer corner,
    // a soft lid shadow and crease, a ringed iris with one bright catch-light, and a strong upper lash line
    const skin = skinOf(L);
    const almond = () => { g.beginPath(); g.moveTo(-36, 6); g.bezierCurveTo(-22, -24, 18, -30, 40, -6); g.bezierCurveTo(22, 20, -14, 22, -36, 6); g.closePath(); };
    // eyeshadow: the lid and the socket above it sit in soft shade
    { const sg = g.createRadialGradient(4, -16, 6, 4, -16, 58); sg.addColorStop(0, female ? 'rgba(120,60,90,0.32)' : 'rgba(110,60,45,0.26)'); sg.addColorStop(1, 'rgba(110,60,45,0)');
      g.fillStyle = sg; g.beginPath(); g.ellipse(4, -14, 58, 34, -0.08, 0, Math.PI * 2); g.fill(); }
    // lid crease
    g.strokeStyle = shade(skin, 0.7); g.lineWidth = 3.2; g.beginPath(); g.moveTo(-28, -18); g.bezierCurveTo(-10, -40, 22, -40, 40, -20); g.stroke();
    g.save(); almond(); g.clip();
    { const wg = g.createLinearGradient(0, -24, 0, 20); wg.addColorStop(0, '#d9ccc4'); wg.addColorStop(0.45, '#f6f1ec'); wg.addColorStop(1, '#fbf8f4'); g.fillStyle = wg; g.fillRect(-60, -60, 120, 120); }
    const ix = 2, iy = 0, ir = 20;
    const gr = g.createRadialGradient(ix, iy + 6, 2, ix, iy, ir);
    gr.addColorStop(0, mixHex(col, '#ffffff', 0.35)); gr.addColorStop(0.55, col); gr.addColorStop(1, shade(col, 0.45));
    g.fillStyle = gr; g.beginPath(); g.arc(ix, iy, ir, 0, Math.PI * 2); g.fill();
    g.strokeStyle = shade(col, 0.25); g.lineWidth = 3; g.stroke();                          // dark ring round the iris
    g.strokeStyle = mixHex(col, '#ffffff', 0.25); g.lineWidth = 1.2; g.globalAlpha = 0.6;     // fine iris streaks
    for (let k = 0; k < 14; k++) { const an = k / 14 * Math.PI * 2; g.beginPath(); g.moveTo(ix + Math.cos(an) * 9, iy + Math.sin(an) * 9); g.lineTo(ix + Math.cos(an) * 17, iy + Math.sin(an) * 17); g.stroke(); }
    g.globalAlpha = 1;
    g.fillStyle = '#140a08'; g.beginPath(); g.arc(ix, iy, 8, 0, Math.PI * 2); g.fill();
    g.fillStyle = '#ffffff'; g.beginPath(); g.ellipse(ix - 7, iy - 7, 5, 4, -0.5, 0, Math.PI * 2); g.fill();
    g.globalAlpha = 0.55; g.beginPath(); g.arc(ix + 8, iy + 7, 2.2, 0, Math.PI * 2); g.fill(); g.globalAlpha = 1;
    // the upper lid casts a shadow across the top of the eye
    g.fillStyle = 'rgba(50,25,18,0.3)'; g.beginPath(); g.moveTo(-40, 4); g.bezierCurveTo(-22, -26, 18, -32, 44, -6); g.bezierCurveTo(18, -16, -16, -12, -40, 4); g.fill();
    g.restore();
    // upper lash line: thin at the inner corner, heavy over the iris, a small wing at the outer corner
    g.fillStyle = ink; g.beginPath();
    g.moveTo(-37, 6); g.bezierCurveTo(-22, -25, 18, -31, 41, -7);
    g.lineTo(female ? 54 : 49, female ? -16 : -12); g.lineTo(39, 2);
    g.bezierCurveTo(16, -17, -20, -12, -37, 8); // v97: a heavier lash line g.closePath(); g.fill();
    if (female) { g.strokeStyle = ink; g.lineWidth = 3; g.beginPath(); g.moveTo(34, -14); g.lineTo(44, -26); g.moveTo(24, -20); g.lineTo(31, -33); g.moveTo(13, -23); g.lineTo(17, -35); g.stroke(); }
    // lower lid: a soft line on the outer half and a tiny pink inner corner
    g.strokeStyle = shade(skin, 0.55); g.lineWidth = 2.4; g.beginPath(); g.moveTo(-18, 17); g.bezierCurveTo(2, 22, 24, 14, 38, -2); g.stroke();
    g.fillStyle = 'rgba(220,120,120,0.55)'; g.beginPath(); g.ellipse(-34, 7, 4, 3, 0, 0, Math.PI * 2); g.fill();
    g.restore(); return;
  }
  const rx = 33, ry = L.eyeStyle === 'sleepy' ? 38 : 44;
  // white of the eye
  g.save();
  g.beginPath(); g.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2); g.clip();
  g.fillStyle = '#ffffff'; g.fillRect(-60, -60, 120, 120);
  // iris: dark at the top, the chosen colour in the middle, a bright glow at the bottom
  const ix = -3, iy = 6, irx = 25, iry = 34;
  const gr = g.createLinearGradient(0, iy - iry, 0, iy + iry);
  gr.addColorStop(0, shade(col, 0.35)); gr.addColorStop(0.45, col); gr.addColorStop(1, mixHex(col, '#ffffff', 0.55));
  g.fillStyle = gr; g.beginPath(); g.ellipse(ix, iy, irx, iry, 0, 0, Math.PI * 2); g.fill();
  g.strokeStyle = shade(col, 0.3); g.lineWidth = 3; g.stroke();
  // pupil and a soft ring
  g.fillStyle = shade(col, 0.22); g.beginPath(); g.ellipse(ix, iy - 2, 12, 17, 0, 0, Math.PI * 2); g.fill();
  // sparkles
  g.fillStyle = '#ffffff';
  g.beginPath(); g.ellipse(ix - 9, iy - 14, 9, 11, -0.3, 0, Math.PI * 2); g.fill();
  g.beginPath(); g.arc(ix + 10, iy + 16, 4.5, 0, Math.PI * 2); g.fill();
  g.globalAlpha = 0.55; g.beginPath(); g.arc(ix + 12, iy - 6, 3, 0, Math.PI * 2); g.fill(); g.globalAlpha = 1;
  g.beginPath(); for (let k = 0; k < 8; k++) { const r = k % 2 ? 2.2 : 7, a = k * Math.PI / 4; g.lineTo(ix + 9 + Math.cos(a) * r, iy - 20 + Math.sin(a) * r); } g.closePath(); g.fill();
  // shadow from the upper lid
  g.fillStyle = 'rgba(60,30,20,0.18)'; g.beginPath(); g.ellipse(0, -ry + 6, rx + 4, 14, 0, 0, Math.PI * 2); g.fill();
  // lids: determined eyes are cut by a slanted lid, sleepy ones are half closed
  g.fillStyle = lidCol;
  if (L.eyeStyle === 'sharp') { g.beginPath(); g.moveTo(-60, -60); g.lineTo(60, -60); g.lineTo(60, -34); g.lineTo(-60, -12); g.closePath(); g.fill(); }
  if (L.eyeStyle === 'sleepy') g.fillRect(-60, -60, 120, 52);
  g.restore();
  // upper lash line: thick, with a flick at the outer corner
  g.strokeStyle = ink; g.fillStyle = ink; g.lineWidth = female ? 9 : 8;
  g.beginPath();
  if (L.eyeStyle === 'sharp') { g.moveTo(-32, -10); g.lineTo(34, -34); g.lineTo(44, -38); }
  else if (L.eyeStyle === 'sleepy') { g.moveTo(-32, -8); g.quadraticCurveTo(0, -12, 34, -8); g.lineTo(42, -12); }
  else { g.ellipse(0, 0, rx, ry, 0, Math.PI * 1.06, Math.PI * 1.93); g.lineTo(43, -26); }
  g.stroke();
  lashFlicks();
  // a short lower lash
  g.lineWidth = 3.5; g.beginPath(); g.ellipse(0, 0, rx, ry, 0, Math.PI * 0.22, Math.PI * 0.62); g.stroke();
  g.restore();
}
function drawBrow(g, x, y, side, L) {
  const hc = hairOf(L), female = L.sex === 'f';
  g.save(); g.translate(x, y); g.scale(side, 1); g.lineCap = 'round';
  if (L.eyeStyle === 'sharp' || L.eyeStyle === 'sleepy') {
    g.strokeStyle = shade(hc, 0.62); g.lineWidth = female ? 9 : 13; g.beginPath();
    if (L.eyeStyle === 'sharp') { g.moveTo(-28, 10); g.lineTo(34, -8); } else { g.moveTo(-28, 2); g.quadraticCurveTo(4, -6, 34, 4); }
    g.stroke(); g.restore(); return;
  }
  // v90: a painted, tapered brow: full at the inner end, arching up, thinning to a fine tail
  const t = female ? 0.95 : 1.35, lift = female ? -6 : 0; // v97: fuller brows
  g.fillStyle = shade(hc, 0.58); g.beginPath();
  g.moveTo(-30, 6 * t + 4); g.bezierCurveTo(-14, -8 * t + lift, 14, -16 + lift, 40, -4 + lift * 0.5);
  g.bezierCurveTo(16, -9 + lift, -10, -2 + lift, -28, 13 * t + 4); g.closePath(); g.fill();
  g.strokeStyle = shade(hc, 0.45); g.lineWidth = 1.5; g.globalAlpha = 0.7;
  for (let k = 0; k < 7; k++) { const bx = -24 + k * 8; g.beginPath(); g.moveTo(bx, 6 - k * 1.6 + lift * k / 7); g.lineTo(bx + 7, 1 - k * 1.8 + lift * k / 7); g.stroke(); }
  g.globalAlpha = 1; g.restore();
}
function drawMouth(g, x, y, L, state) {
  const ink = '#4a1c12', skin = skinOf(L);
  g.save(); g.translate(x, y); g.lineCap = 'round'; g.lineJoin = 'round'; g.strokeStyle = ink; g.lineWidth = 5;
  const m = state === 'hurt' ? 'hurt' : state === 'talk' ? 'talk' : L.mouth;
  if (m === 'talk') { g.fillStyle = '#7a2a22'; g.beginPath(); g.ellipse(0, 5, 12, 11, 0, 0, Math.PI * 2); g.fill(); g.fillStyle = '#ff8f8f'; g.beginPath(); g.ellipse(0, 10, 7, 4.5, 0, 0, Math.PI * 2); g.fill(); g.beginPath(); g.ellipse(0, 5, 12, 11, 0, 0, Math.PI * 2); g.stroke(); }
  else if (m === 'hurt') { g.beginPath(); g.moveTo(-14, 4); g.lineTo(-7, -2); g.lineTo(0, 4); g.lineTo(7, -2); g.lineTo(14, 4); g.stroke(); }
  else if (m === 'grin') {
    g.fillStyle = '#7a2a22'; g.beginPath(); g.moveTo(-16, -4); g.quadraticCurveTo(0, -1, 16, -4); g.quadraticCurveTo(14, 18, 0, 19); g.quadraticCurveTo(-14, 18, -16, -4); g.closePath(); g.fill();
    g.fillStyle = '#ff8f8f'; g.beginPath(); g.ellipse(0, 13, 8, 5, 0, 0, Math.PI * 2); g.fill();
    g.fillStyle = '#fff'; g.fillRect(-12, -3, 24, 5);
    g.beginPath(); g.moveTo(-16, -4); g.quadraticCurveTo(0, -1, 16, -4); g.quadraticCurveTo(14, 18, 0, 19); g.quadraticCurveTo(-14, 18, -16, -4); g.stroke();
  } else if (m === 'calm' || m === 'smile') {
    // v90: wider painted lips: a darker upper lip with a soft bow, a fuller lit lower lip, little dimpled corners
    g.scale(2.3, 1.8);
    const lip = mixHex(skin, L.sex === 'f' ? '#b03a5a' : '#9a4a48', L.sex === 'f' ? 0.52 : 0.3), up = m === 'smile' ? 4 : 0.5;
    g.fillStyle = 'rgba(110,50,40,0.18)'; g.beginPath(); g.ellipse(0, 16, 9, 3.5, 0, 0, Math.PI * 2); g.fill();      // shadow under the lower lip
    g.fillStyle = 'rgba(110,50,40,0.12)'; g.fillRect(-2.5, -16, 5, 11);                                             // the groove above the lip
    g.fillStyle = mixHex(lip, '#ffffff', 0.08); g.beginPath(); g.moveTo(-16, 1 - up * 0.5); g.bezierCurveTo(-9, 14, 9, 14, 16, 1 - up * 0.5); g.quadraticCurveTo(0, 4, -16, 1 - up * 0.5); g.fill();
    g.fillStyle = shade(lip, 0.8); g.beginPath(); g.moveTo(-16, 1 - up * 0.5); g.bezierCurveTo(-10, -4, -4, -6, 0, -3); g.bezierCurveTo(4, -6, 10, -4, 16, 1 - up * 0.5); g.quadraticCurveTo(0, 3, -16, 1 - up * 0.5); g.fill();
    g.fillStyle = 'rgba(255,255,255,0.4)'; g.beginPath(); g.ellipse(-2, 8, 5, 1.8, 0, 0, Math.PI * 2); g.fill();
    g.strokeStyle = shade(lip, 0.45); g.lineWidth = 2.2; g.beginPath(); g.moveTo(-16, 1 - up * 0.6); g.quadraticCurveTo(0, 3 + up * 0.8, 16, 1 - up * 0.6); g.stroke();
    g.lineWidth = 1.6; for (const sx of [-1, 1]) { g.beginPath(); g.moveTo(sx * 16, 1 - up * 0.6); g.quadraticCurveTo(sx * 19, -1 - up * 0.6, sx * 19.5, -3 - up); g.stroke(); }
  }
  else if (m === 'cat') { g.beginPath(); g.moveTo(-16, -2); g.quadraticCurveTo(-8, 10, 0, 0); g.quadraticCurveTo(8, 10, 16, -2); g.stroke(); }
  else if (m === 'pout') { g.fillStyle = shade(skin, 0.7); g.beginPath(); g.ellipse(0, 3, 6, 5, 0, 0, Math.PI * 2); g.fill(); g.stroke(); }
  else {
    g.beginPath(); g.moveTo(-14, -2); g.quadraticCurveTo(0, 12, 14, -2); g.stroke();
    if (m === 'fang') { g.fillStyle = '#fff'; g.lineWidth = 2.5; g.beginPath(); g.moveTo(4, 3.5); g.lineTo(10, 2); g.lineTo(8, 11); g.closePath(); g.fill(); g.stroke(); }
  }
  g.restore();
}
function paintFace(g, L, state) {
  const skin = skinOf(L);
  g.fillStyle = skin; g.fillRect(0, 0, FW, FH);
  // v88.2: painted shading: a warm lit middle, cooler sides and jaw, a soft shadow under the chin
  { const rg = g.createRadialGradient(FX, EY + 20, 40, FX, EY + 20, 300); rg.addColorStop(0, 'rgba(255,240,225,0.18)'); rg.addColorStop(0.55, 'rgba(255,240,225,0)'); rg.addColorStop(1, 'rgba(110,50,40,0.22)'); g.fillStyle = rg; g.fillRect(0, 0, FW, FH);
    const jg = g.createLinearGradient(0, EY + 120, 0, EY + 200); jg.addColorStop(0, 'rgba(110,50,40,0)'); jg.addColorStop(1, 'rgba(110,50,40,0.25)'); g.fillStyle = jg; g.fillRect(0, EY + 120, FW, FH);
    // under the brow ridge and down each side of the nose
    g.fillStyle = 'rgba(120,60,45,0.08)'; for (const sx of [-1, 1]) { g.beginPath(); g.ellipse(FX + sx * 84, EY - 34, 46, 14, 0, 0, Math.PI * 2); g.fill(); } }
  // a gentle darker band low on the back of the head so the toon light reads as roundness
  // cheeks
  const blush = L.mark === 'rosy' ? 0.55 : 0.28;
  for (const s of [-1, 1]) {
    const cx = FX + s * 100, cy = EY + 58, rg = g.createRadialGradient(cx, cy, 2, cx, cy, 40);
    rg.addColorStop(0, `rgba(255,110,120,${blush})`); rg.addColorStop(1, 'rgba(255,110,120,0)');
    g.fillStyle = rg; g.fillRect(cx - 44, cy - 44, 88, 88);
    if (L.mark === 'rosy') { g.strokeStyle = 'rgba(220,70,90,0.6)'; g.lineWidth = 3; g.lineCap = 'round'; for (let i = -1; i <= 1; i++) { g.beginPath(); g.moveTo(cx + i * 11 - 4, cy + 5); g.lineTo(cx + i * 11 + 4, cy - 5); g.stroke(); } }
  }
  // little nose (a big 3D nose is added on the head instead)
  // v88: a small storybook nose: a soft shadow down one side and a little curved tip
  if (L.nose !== 'big') {
    // v90: a painted nose to go with the sculpted one: shade down one side of the bridge, a lit tip, two nostrils
    { const ng = g.createLinearGradient(FX - 4, 0, FX + 22, 0); ng.addColorStop(0, 'rgba(120,55,40,0)'); ng.addColorStop(0.5, 'rgba(120,55,40,0.22)'); ng.addColorStop(1, 'rgba(120,55,40,0)');
      g.fillStyle = ng; g.beginPath(); g.moveTo(FX + 2, EY - 6); g.quadraticCurveTo(FX + 16, EY + 20, FX + 16, EY + 40); g.lineTo(FX + 4, EY + 40); g.quadraticCurveTo(FX + 6, EY + 18, FX - 2, EY - 6); g.fill(); }
    g.fillStyle = 'rgba(255,240,228,0.35)'; g.beginPath(); g.ellipse(FX - 3, EY + 34, 7, 6, 0, 0, Math.PI * 2); g.fill();
    g.fillStyle = 'rgba(120,55,40,0.22)'; g.beginPath(); g.ellipse(FX, EY + 50, 16, 4, 0, 0, Math.PI * 2); g.fill();
    g.fillStyle = shade(skin, 0.5); for (const sx of [-1, 1]) { g.beginPath(); g.ellipse(FX + sx * 8, EY + 47, 4.2, 2.4, sx * 0.4, 0, Math.PI * 2); g.fill(); }
    g.strokeStyle = shade(skin, 0.66); g.lineWidth = 2.4; g.lineCap = 'round'; for (const sx of [-1, 1]) { g.beginPath(); g.moveTo(FX + sx * 13, EY + 38); g.quadraticCurveTo(FX + sx * 17, EY + 46, FX + sx * 11, EY + 50); g.stroke(); }
  }
  // v90: contour: soft shade under the cheekbones and along the jaw, light on the forehead, nose bridge and chin
  for (const sx of [-1, 1]) { const rg = g.createRadialGradient(FX + sx * 120, EY + 86, 4, FX + sx * 120, EY + 86, 60); rg.addColorStop(0, 'rgba(120,55,40,0.14)'); rg.addColorStop(1, 'rgba(120,55,40,0)'); g.fillStyle = rg; g.fillRect(FX + sx * 120 - 64, EY + 22, 128, 128); }
  for (const [x, y, r, a] of [[FX, EY - 100, 70, 0.14], [FX, EY + 150, 26, 0.16], [FX + 58, EY + 32, 26, 0.1], [FX - 58, EY + 32, 26, 0.1]]) { const rg = g.createRadialGradient(x, y, 2, x, y, r); rg.addColorStop(0, `rgba(255,246,236,${a})`); rg.addColorStop(1, 'rgba(255,246,236,0)'); g.fillStyle = rg; g.fillRect(x - r, y - r, r * 2, r * 2); }
  for (const s of [-1, 1]) { drawEye(g, FX + s * ESEP, EY, s, L, state); drawBrow(g, FX + s * (ESEP - 4), EY - 62, s, L); }
  drawMouth(g, FX, EY + 82, L, state);
  if (L.mark === 'freckles') { g.fillStyle = shade(skin, 0.58); for (const [dx, dy] of [[-120, 44], [-104, 56], [-92, 42], [-112, 66], [92, 42], [104, 56], [120, 44], [112, 66], [-12, 40], [14, 40], [-128, 60], [128, 60], [-98, 72], [98, 72]]) { g.beginPath(); g.arc(FX + dx, EY + dy, 4.6, 0, Math.PI * 2); g.fill(); } }
  if (L.mark === 'scar') { g.strokeStyle = shade(skin, 0.62); g.lineWidth = 6; g.lineCap = 'round'; g.beginPath(); g.moveTo(FX - 44, EY + 18); g.lineTo(FX + 36, EY + 58); g.stroke(); g.strokeStyle = '#ffd9cc'; g.lineWidth = 2; g.stroke(); }
  if (L.mark === 'paint') { g.fillStyle = '#d9483b'; for (const s of [-1, 1]) for (let i = 0; i < 2; i++) { g.beginPath(); g.moveTo(FX + s * 54, EY + 44 + i * 14); g.lineTo(FX + s * 112, EY + 36 + i * 14); g.lineTo(FX + s * 110, EY + 44 + i * 14); g.lineTo(FX + s * 56, EY + 52 + i * 14); g.closePath(); g.fill(); } }
  if (L.mark === 'star') { g.fillStyle = '#ffd34a'; g.strokeStyle = '#b8742a'; g.lineWidth = 2.5; const cx = FX + 118, cy = EY + 40; g.beginPath(); for (let i = 0; i < 10; i++) { const r = i % 2 ? 6 : 14, a = -Math.PI / 2 + i * Math.PI / 5; g.lineTo(cx + Math.cos(a) * r, cy + Math.sin(a) * r); } g.closePath(); g.fill(); g.stroke(); }
}
const faceTexCache = new Map();
function faceTexture(L, state) {
  const key = [L.sex, L.skin, L.eyes, L.eyeStyle, L.mouth, L.mark, L.hairCol, shadeKey(L), L.nose, state].join('|');
  if (faceTexCache.has(key)) return faceTexCache.get(key);
  if (faceTexCache.size > 90) { for (const t of faceTexCache.values()) t.dispose(); faceTexCache.clear(); }
  const cv = document.createElement('canvas'); cv.width = FW; cv.height = FH;
  paintFace(cv.getContext('2d'), L, state);
  const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  faceTexCache.set(key, t);
  return t;
}
// A small picture of part of a face, for the buttons in the hero creator.
let previewCv = null;
function facePreview(L, part) {
  if (!previewCv) { previewCv = document.createElement('canvas'); previewCv.width = FW; previewCv.height = FH; }
  paintFace(previewCv.getContext('2d'), L, 'open');
  const crop = part === 'mouth' ? [FX - 60, EY + 50, 120, 70] : part === 'mark' ? [FX - 150, EY - 30, 300, 140] : [FX - 130, EY - 90, 260, 150];
  const out = document.createElement('canvas'); out.width = 160; out.height = Math.round(160 * crop[3] / crop[2]);
  out.getContext('2d').drawImage(previewCv, crop[0], crop[1], crop[2], crop[3], 0, 0, out.width, out.height);
  return out.toDataURL();
}

// A storybook portrait of anyone's face (hero, villagers, crew), painted from the same face art as their 3D head,
// with their hair drawn on top. Used in conversations and on your hero badge.
const portraitCache = new Map();
let portraitFaceCv = null;
function portrait(L) {
  const key = [L.sex, L.skin, L.eyes, L.eyeStyle, L.mouth, L.mark, L.hair, L.hairLen, L.hairCol, L.beard, L.ears, L.hat, shadeKey(L)].join('|');
  if (portraitCache.has(key)) return portraitCache.get(key);
  if (!portraitFaceCv) { portraitFaceCv = document.createElement('canvas'); portraitFaceCv.width = FW; portraitFaceCv.height = FH; }
  paintFace(portraitFaceCv.getContext('2d'), L, 'open');
  const cv = document.createElement('canvas'); cv.width = cv.height = 256;
  const g = cv.getContext('2d'), ink = '#2b160c';
  const skin = skinOf(L), hair = hairOf(L), hairDk = shade(hair, 0.72);
  const cx = 128, cy = 150, rx = 98, ry = 92, H = L.hair, long = ['long', 'twin', 'hime', 'bob', 'curls'].includes(H) || ['long', 'vlong'].includes(L.hairLen) && H !== 'none' && H !== 'mohawk';
  g.lineJoin = 'round'; g.lineCap = 'round'; g.lineWidth = 7; g.strokeStyle = ink;
  // hair that hangs behind the face
  if (long) { g.fillStyle = hairDk; g.beginPath(); g.ellipse(cx, cy + 14, rx + 22, ry + 30, 0, 0, Math.PI * 2); g.fill(); g.stroke(); }
  // ears
  g.fillStyle = skin;
  for (const sx of [-1, 1]) {
    g.beginPath();
    if (L.ears === 'elf') { g.moveTo(cx + sx * (rx - 8), cy - 4); g.lineTo(cx + sx * (rx + 40), cy - 40); g.lineTo(cx + sx * (rx - 4), cy + 26); }
    else g.ellipse(cx + sx * (rx - 2), cy + 8, 16, 21, 0, 0, Math.PI * 2);
    g.closePath(); g.fill(); g.stroke();
  }
  // the face itself, cut from the face texture
  g.save(); g.beginPath(); g.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2); g.clip();
  g.fillStyle = skin; g.fillRect(0, 0, 256, 256);
  g.drawImage(portraitFaceCv, FX - 175, EY - 128, 350, 330, cx - rx - 4, cy - ry + 4, (rx + 4) * 2, (rx + 4) * 2 * 330 / 350);
  g.restore();
  g.beginPath(); g.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2); g.stroke();
  // beard
  if (L.beard === 'full' || L.beard === 'wizard') {
    g.fillStyle = hairDk; g.beginPath(); g.moveTo(cx - rx + 4, cy + 4);
    g.quadraticCurveTo(cx - rx + 10, cy + ry + (L.beard === 'wizard' ? 70 : 30), cx, cy + ry + (L.beard === 'wizard' ? 80 : 34));
    g.quadraticCurveTo(cx + rx - 10, cy + ry + (L.beard === 'wizard' ? 70 : 30), cx + rx - 4, cy + 4);
    g.quadraticCurveTo(cx + 30, cy + 70, cx, cy + 58); g.quadraticCurveTo(cx - 30, cy + 70, cx - rx + 4, cy + 4); g.fill(); g.stroke();
  }
  if (['stache', 'curly', 'full', 'wizard'].includes(L.beard)) {
    g.fillStyle = hairDk;
    for (const sx of [-1, 1]) { g.beginPath(); g.ellipse(cx + sx * 20, cy + 50, 24, 9, sx * -0.25, 0, Math.PI * 2); g.fill(); g.stroke(); }
  }
  if (L.beard === 'goatee') { g.fillStyle = hairDk; g.beginPath(); g.moveTo(cx - 16, cy + 76); g.lineTo(cx + 16, cy + 76); g.lineTo(cx, cy + 110); g.closePath(); g.fill(); g.stroke(); }
  // hair on top, with a zig-zag fringe
  if (H !== 'none') {
    g.fillStyle = hair; g.beginPath();
    const top = cy - ry - (H === 'bigafro' ? 50 : H === 'afro' ? 34 : H === 'curls' || H === 'bun' ? 18 : 10);
    if (H === 'mohawk') { g.moveTo(cx - 22, cy - ry + 18); g.lineTo(cx - 16, top - 30); g.lineTo(cx, top - 44); g.lineTo(cx + 16, top - 30); g.lineTo(cx + 22, cy - ry + 18); g.closePath(); }
    else {
      g.moveTo(cx - rx - 8, cy + (long ? 30 : 0));
      g.bezierCurveTo(cx - rx - 14, top - 10, cx + rx + 14, top - 10, cx + rx + 8, cy + (long ? 30 : 0));
      const n = H === 'spiky' || H === 'hero' ? 6 : 5;
      for (let i = 0; i <= n; i++) { const x = cx + rx + 4 - (i / n) * (rx * 2 + 8), dip = i % 2 ? 22 : 44; g.lineTo(x, cy - 46 + (i === 0 || i === n ? 40 : dip - 22)); }
      g.closePath();
    }
    g.fill(); g.stroke();
    if (H === 'spiky' || H === 'hero') { for (const [x, h] of [[-50, 40], [-10, 54], [34, 46], [70, 30]]) { g.beginPath(); g.moveTo(cx + x - 22, top + 18); g.lineTo(cx + x + 4, top - h + 10); g.lineTo(cx + x + 22, top + 20); g.fill(); g.stroke(); } }
    if (H === 'bun') { g.beginPath(); g.arc(cx, top - 14, 30, 0, Math.PI * 2); g.fill(); g.stroke(); }
    if (H === 'twin') for (const sx of [-1, 1]) { g.beginPath(); g.ellipse(cx + sx * (rx + 18), cy - 30, 22, 34, sx * 0.4, 0, Math.PI * 2); g.fill(); g.stroke(); }
    // shine
    g.strokeStyle = 'rgba(255,255,255,.45)'; g.lineWidth = 6; g.beginPath(); g.arc(cx - 20, cy - 20, ry - 14, -2.3, -1.7); g.stroke();
  }
  const url = cv.toDataURL();
  portraitCache.set(key, url);
  return url;
}
// Facial hair, built in head space from the same head measurements as the face.
const neckGeo = new THREE.CylinderGeometry(1, 1.1, 1, 16), beardGeo = new THREE.SphereGeometry(1, 20, 14), stacheGeo = new THREE.CapsuleGeometry(0.5, 1.2, 4, 10), goateeGeo = new THREE.ConeGeometry(0.5, 1, 12).rotateX(Math.PI);
function addBeard(fg, kind, c, rx, ry, rz, mats) {
  if (!kind || kind === 'none') return;
  const put = (geo, x, y, z, sx, sy, sz, rxx = 0, ryy = 0, rzz = 0) => { const m = new THREE.Mesh(geo); registerMesh(m, mats); m.castShadow = true; m.position.set(c.x + x * rx, c.y + y * ry, c.z + z * rz); m.scale.set(sx * rx, sy * ry, sz * rz); m.rotation.set(rxx, ryy, rzz); fg.add(m); return m; };
  if (kind === 'full' || kind === 'wizard') {
    // a big round beard that wraps the jaw from ear to ear
    put(beardGeo, 0, -0.78, 0.3, 0.84, 0.46, 0.62);
    for (const sx of [-1, 1]) put(beardGeo, sx * 0.62, -0.45, 0.12, 0.3, 0.42, 0.42);
    if (kind === 'wizard') { put(goateeGeo, 0, -1.25, 0.62, 0.95, 0.9, 0.7, -0.35); put(goateeGeo, 0, -1.75, 0.82, 0.55, 0.6, 0.45, -0.5); }
  }
  if (kind === 'goatee') put(goateeGeo, 0, -0.98, 0.78, 0.36, 0.42, 0.3, -0.5);
  if (kind === 'stache' || kind === 'curly' || kind === 'full' || kind === 'wizard') {
    for (const sx of [-1, 1]) {
      put(stacheGeo, sx * 0.19, -0.37, 0.94, 0.2, 0.12, 0.11, 0, 0, sx * (kind === 'curly' ? 1.95 : 1.4));
      if (kind === 'curly') put(beardGeo, sx * 0.47, -0.3, 0.84, 0.1, 0.1, 0.08);
    }
  }
}
// The code-built chibi head: a round head with a painted face, ears and facial hair.
// Works for the hero and for every villager (a is any Actor, L a look).
function buildFace(a = player, L = S.look) {
  const H = headParts(a);
  if (!H) return;
  if (H.head) { H.head.visible = false; }
  if (a.faceGroup) { a.faceGroup.removeFromParent(); a.faceGroup.traverse((o) => { if (o.material && o.material.dispose && !o.userData.keepMat && !o.userData.isInk) o.material.dispose(); }); }
  const fg = new THREE.Group(); a.faceGroup = fg; H.bone.add(fg);
  const box = H.box, c = box.getCenter(new THREE.Vector3()), sz = box.getSize(new THREE.Vector3());
  const rx = sz.x * 0.5, ry = sz.y * 0.47, rz = sz.z * 0.5;
  const mats = toon('#e9e2de'); // v88.2: a touch darker so sunlight and bloom don't wash the face out
  mats.toon.onBeforeCompile = () => {};
  mats.std.map = faceTexture(L, 'open'); mats.toon.map = mats.std.map;
  for (const mat of [mats.std, mats.toon]) { mat.stencilWrite = true; mat.stencilRef = 1; mat.stencilFunc = THREE.AlwaysStencilFunc; mat.stencilZPass = THREE.ReplaceStencilOp; }
  const head = new THREE.Mesh(headGeo); registerMesh(head, mats); head.castShadow = true;
  head.userData.stencilled = true;
  head.scale.set(rx, ry, rz); head.position.set(c.x, c.y + sz.y * 0.02, c.z);
  // the sphere's u = 0.25 column, where the face is painted, already points forward (+z)
  fg.add(head);
  a.faceMats = mats; a.faceState = 'open'; a.faceLook = L;
  const skinMat = toon(skinOf(L));
  for (const sx of [-1, 1]) {
    const e = new THREE.Mesh(L.ears === 'elf' ? earGeo : humanEarGeo); registerMesh(e, skinMat); e.castShadow = true;
    if (L.ears === 'elf') { e.position.set(sx * (rx + 0.1), c.y - ry * 0.02, c.z - rz * 0.08); e.rotation.set(-0.3, 0, -sx * 1.12); e.scale.set(1, 1, 0.6); }
    else { e.position.set(sx * rx * 0.88, c.y - ry * 0.24, c.z - rz * 0.08); e.scale.set(rx * 0.09, ry * 0.24, rz * 0.17); e.rotation.set(0, sx * 0.35, sx * 0.12); } // v97: flatter, taller ears
    e.visible = !L.hat; // a helmet covers the ears; otherwise they poke through its sides
    fg.add(e);
  }
  // the face group grows with the head bone, so shrink the neck by the head size or it pokes out of the collar
  const hsz = HEAD_SIZES[L.head] ? HEAD_SIZES[L.head][1] : 1.17, nk = 1.4 / hsz;
  const neck = new THREE.Mesh(neckGeo); registerMesh(neck, toon(shade(skinOf(L), 0.84))); neck.position.set(c.x, c.y - ry * (1.12 + 0.12 * nk), c.z - rz * 0.12); neck.scale.set(rx * 0.3 * Math.min(1, nk * 1.1), ry * 0.7 * nk, rz * 0.3 * Math.min(1, nk * 1.1)); fg.add(neck); // v97: a visible neck under the longer jaw, a shade darker (it sits in the chin's shadow)
  // lift the knight helmet so its visor clears the big eyes and the chin guard stops hanging over the chest
  a.root.traverse((o) => {
    if (o.name !== 'Knight_Helmet') return;
    if (!o.userData.base) o.userData.base = { y: o.position.y, s: o.scale.x };
    const hk = (HEAD_SIZES[L.head] ? HEAD_SIZES[L.head][1] : 1.17) / 1.4; o.position.y = o.userData.base.y + 0.17 * hk; o.scale.setScalar(o.userData.base.s * 1.13 * Math.max(0.8, hk));
  });
  const hc = new THREE.Color(hairOf(L)).multiplyScalar(0.78);
  addBeard(fg, L.beard, c, rx, ry, rz, toon(`#${hc.getHexString()}`));
  if (L.nose === 'big') { // a big round cartoon nose (Goonshoe)
    const n = new THREE.Mesh(beardGeo); registerMesh(n, toon(`#${new THREE.Color(skinOf(L)).lerp(new THREE.Color('#e86a6a'), 0.3).getHexString()}`)); n.castShadow = true;
    n.position.set(c.x, c.y - ry * 0.16, c.z + rz * 1.02); n.scale.set(rx * 0.33, ry * 0.27, rz * 0.3); fg.add(n);
  }
  a.headScale = HEAD_SIZES[L.head] ? HEAD_SIZES[L.head][1] : 1.17;
  markStencil(fg);
  addInk(fg);
}
// Blink every few seconds; wince for a moment when hurt; chatter while talking.
function faceTick(a = player) {
  if (!a || !a.faceMats) return;
  let st = 'open';
  if (a.dead || now < (a.hurtFace || 0)) st = 'hurt';
  else if (now < (a.emoteUntil || 0)) st = a.emoteFace;
  else if (now < (a.talkUntil || 0) && Math.sin(now * 26) > -0.2) st = 'talk';
  else if (now < (a.blinkUntil || 0)) st = 'blink';
  else if (now > (a.blinkAt || 0)) { a.blinkUntil = now + 0.14; a.blinkAt = now + 2.2 + Math.random() * 3.5; st = 'blink'; }
  if (st !== a.faceState) {
    a.faceState = st;
    const t = faceTexture(a.faceLook || S.look, st);
    a.faceMats.std.map = t; a.faceMats.toon.map = t;
  }
}
// Bold storybook ink lines around characters: an inverted shell pushed out a fixed number of pixels.
const inkW = { value: 0.0015 };
const inkMat = new THREE.MeshBasicMaterial({ color: '#4a2a1c', side: THREE.BackSide, fog: false });
inkMat.onBeforeCompile = (sh) => {
  sh.uniforms.inkW = inkW;
  sh.vertexShader = 'uniform float inkW;\n' + sh.vertexShader.replace('#include <project_vertex>', `
    #ifdef USE_SKINNING
      vec3 inkN = objectNormal;
    #else
      vec3 inkN = normal;
    #endif
    vec4 mvPosition = modelViewMatrix * vec4(transformed, 1.0);
    mvPosition.xyz += normalize(normalMatrix * inkN) * inkW * -mvPosition.z;
    gl_Position = projectionMatrix * mvPosition;`);
};
function addInk(root) {
  const list = [];
  root.traverse((o) => { if (o.isMesh && o.visible && o.userData.mats && !o.userData.isSil && !o.userData.isInk && !o.userData.hasInk) list.push(o); });
  for (const o of list) {
    o.userData.hasInk = true;
    const h = o.isSkinnedMesh ? new THREE.SkinnedMesh(o.geometry, inkMat) : new THREE.Mesh(o.geometry, inkMat);
    h.userData.isInk = true; h.frustumCulled = !!o.isSkinnedMesh === false && o.frustumCulled; h.layers.set(1); h.castShadow = false; // v89: still outlines draw only when on screen (skinned ones can't be culled safely)
    o.add(h); if (o.isSkinnedMesh) h.bind(o.skeleton, o.bindMatrix);
  }
}
function applyLook() {
  if (!player) return;
  const L = S.look;
  if ($('badgeicon')) $('badgeicon').src = portrait(L);
  for (const [k, g] of hairCache) if (k.endsWith(`|${HERO_HAIR.uid}`)) g.removeFromParent();
  // a touch darker than the swatch so sunlight doesn't bleach the top of the hair
  const hcol = new THREE.Color(hairOf(L)).multiplyScalar(0.72);
  hairMats.std.color.copy(hcol); hairMats.toon.color.copy(hcol);
  const ofc0 = COS.outfit[cosState().eq.outfit || ''], helmOn = !!(ofc0 && ofc0.helm && !L.helmOff);
  const showHair = L.hair !== 'none' && !L.hat && !helmOn;
  const arm = ARMOUR[S.equip.armour] || ARMOUR.ar_cloth;
  const skel = heroSkel();
  if (showHair && !skel) { let head; player.root.traverse((o) => { if (o.isBone && o.name === 'head') head = o; }); if (head) head.add(hairGroup(L.hair, L.hairLen)); }
  if (!skel) buildFace(player, pathLook(L, S.path));
  pathDecor(player, S.path);
  player.root.traverse((o) => {
    if (!o.isMesh || !o.userData.mats) return;
    const n = o.name;
    const isCape = /_Cape$/.test(n), isBody = /_Body$/.test(n), isHat = /_(Helmet|Hat)$/.test(n), isLimb = /_(ArmLeft|ArmRight|LegLeft|LegRight)$/.test(n);
    if (isHat) o.visible = L.hat || (helmOn && /Knight_Helmet$/.test(n));
    if (isCape) o.visible = L.cape;
    if (isCape || isBody || isLimb) {
      if (!o.userData.ownMats) {
        o.userData.ownMats = { std: o.userData.mats.std.clone(), toon: o.userData.mats.toon.clone() };
        const rimHook = o.userData.mats.toon.onBeforeCompile;
      // v90: woven fabric: a fine weave and soft creases, fixed to the body (rest pose) so they move with it
      const weave = (sh) => {
        sh.vertexShader = 'attribute float sbCloth;\nvarying float vCloth;\nvarying vec3 vRest;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvCloth = sbCloth; vRest = position;');
        sh.fragmentShader = 'varying float vCloth;\nvarying vec3 vRest;\n' + sh.fragmentShader.replace('#include <color_fragment>', `#include <color_fragment>
          { vec3 q = vRest * 260.0; float wv = abs(sin(q.x + q.y * 0.7)) * abs(sin(q.z - q.y * 0.7));
            float crease = sin(vRest.y * 46.0 + sin(vRest.x * 31.0 + vRest.z * 27.0) * 2.2);
            float k = 1.0 - vCloth * (0.06 * wv + 0.07 * smoothstep(0.55, 1.0, crease));
            diffuseColor.rgb *= k; }`);
      };
      for (const m of [o.userData.ownMats.std, o.userData.ownMats.toon]) { const prev = m === o.userData.ownMats.toon ? rimHook : null; m.onBeforeCompile = (sh, r) => { if (prev) prev(sh, r); weave(sh); }; m.customProgramCacheKey = () => 'sbweave'; }
        o.userData.mats = o.userData.ownMats;
        o.material = styled.on ? o.userData.mats.toon : o.userData.mats.std;
      }
      const key = isCape ? L.trim : L.outfit, col = isLimb ? arm.tint || '#ffffff' : tone(LOOK_COLOURS[key][1], key === 'none' ? 0 : isCape ? L.trimShade : L.outfitShade);
      const amt = isLimb || key === 'none' ? 0 : isCape ? 1 : 0.75;
      for (const mat of [o.userData.mats.std, o.userData.mats.toon]) { colourise(mat, amt); mat.color.set(amt ? mixHex(col, '#ffffff', 0.12) : col); }
    }
  });
  dressArmour();
  if (helmOn) player.root.traverse((o) => { if (o.isMesh && /Knight_Helmet$/.test(o.name) && o.userData.mats && !Array.isArray(o.userData.mats.toon)) { if (!o.userData.ownMats) { o.userData.ownMats = { std: o.userData.mats.std.clone(), toon: o.userData.mats.toon.clone() }; o.userData.ownMats.toon.onBeforeCompile = o.userData.mats.toon.onBeforeCompile; o.userData.mats = o.userData.ownMats; o.material = styled.on ? o.userData.mats.toon : o.userData.mats.std; } for (const m of [o.userData.mats.std, o.userData.mats.toon]) { colourise(m, 0.7); m.color.set(ofc0.helm); if (m.emissive) m.emissive.set('#000000'); } } });
  const ofC = cosState().eq.outfit; if (skel) skelPaint(player, COS.outfit[ofC]); else if (ofC && COS.outfit[ofC]) paintOutfit(player, COS.outfit[ofC]);
  player.baseScale = heroScale(L); if (!tinyUntil) setHeroScale(player, player.baseScale);
  const capeC = cosState().eq.cape; if (capeC && COS.cape[capeC]) capeColour(player, COS.cape[capeC].col, COS.cape[capeC].glow);
  addInk(player.root);
  player.sbSpec = sbSpec(S.look, cosState().eq, outfitOn() ? null : S.equip.armour);
  heroFlair();
}
// paint a hero's cape (cosmetic capes)
function capeColour(a, col, glow = 0) {
  a.root.traverse((o) => {
    if (!o.isMesh || !o.userData.mats || !/_Cape$/.test(o.name) || Array.isArray(o.userData.mats.toon)) return;
    if (!o.userData.ownMats) { o.userData.ownMats = { std: o.userData.mats.std.clone(), toon: o.userData.mats.toon.clone() }; o.userData.ownMats.toon.onBeforeCompile = o.userData.mats.toon.onBeforeCompile; o.userData.mats = o.userData.ownMats; o.material = styled.on ? o.userData.mats.toon : o.userData.mats.std; }
    for (const m of [o.userData.mats.std, o.userData.mats.toon]) { colourise(m, 1); m.color.set(col); if (m.emissive) m.emissive.set(col).multiplyScalar(0.12 + glow); }
  });
}
// outfits: recolour the hero's tunic and trim (cosmetic only)
function paintOutfit(a, c) {
  a.root.traverse((o) => {
    if (!o.isMesh || !o.userData.mats || Array.isArray(o.userData.mats.toon)) return;
    const body = /_Body$/.test(o.name), cape = /_Cape$/.test(o.name), arm = /_Arm(Left|Right)$/.test(o.name), leg = /_Leg(Left|Right)$/.test(o.name);
    if (!body && !cape && !arm && !leg) return;
    if (!o.userData.ownMats) { o.userData.ownMats = { std: o.userData.mats.std.clone(), toon: o.userData.mats.toon.clone() }; o.userData.ownMats.toon.onBeforeCompile = o.userData.mats.toon.onBeforeCompile; o.userData.mats = o.userData.ownMats; o.material = styled.on ? o.userData.mats.toon : o.userData.mats.std; }
    // the whole hero wears the outfit: tunic and sleeves in the main colour, legs a blend toward the trim
    const col = body ? c.body : arm ? mixHex(c.body, '#000000', 0.08) : leg ? mixHex(c.trim, c.body, 0.4) : c.trim;
    for (const m of [o.userData.mats.std, o.userData.mats.toon]) { colourise(m, cape ? 1 : 0.85); m.color.set(col); if (m.emissive) m.emissive.set(col).multiplyScalar((c.glow || 0) * (body || cape ? 1 : 0.5)); }
  });
}
// Outfits get a few clean trim pieces in their second colour: a collar, a belt with a buckle,
// a sash on some, and a glowing chest charm on the rarer ones. Simple shapes, bold colours.
const OUTFIT_TRIM = { ranger: 'sash', pirate: 'sash', nomad: 'sash', shadow: 'sash', bog: 'sash' };
const sashGeo = new THREE.TorusGeometry(1, 0.1, 6, 32), collarGeo = new THREE.TorusGeometry(1, 0.22, 8, 28), charmGeo = new THREE.OctahedronGeometry(1, 0);
function dressOutfit(a, c, model, armour = null) {
  if (a.outfitParts) for (const m of a.outfitParts) m.removeFromParent();
  a.outfitParts = [];
  if (!c || !model || c.skin) return;
  if (!restRigs.has(model)) { const r = SkeletonUtils.clone(model.scene); r.scale.setScalar(1.3); r.updateMatrixWorld(true); const b = {}; r.traverse((o) => { if (o.isBone) b[o.name.replace(/[^a-z]/gi, '').toLowerCase()] = o; }); restRigs.set(model, b); }
  const rest = restRigs.get(model), live = {};
  a.root.traverse((o) => { if (o.isBone) live[o.name.replace(/[^a-z]/gi, '').toLowerCase()] = o; });
  if (!rest.chest || !live.chest) return;
  const r = c.r || 0, glow = c.glow || 0;
  const trim = toon(c.trim, glow ? { emissive: new THREE.Color(c.trim).multiplyScalar(glow * 0.8) } : {});
  const W2L = new THREE.Matrix4(), M = new THREE.Matrix4(), q = new THREE.Quaternion(), sc = new THREE.Vector3();
  const put = (bn, geo, mats, pos, rot, size) => {
    const bone = rest[bn], key = bn; if (!bone || !live[key]) return;
    const m = new THREE.Mesh(geo); registerMesh(m, mats); m.castShadow = true;
    q.setFromEuler(rot); M.compose(pos, q, sc.copy(size));
    W2L.copy(bone.matrixWorld).invert().multiply(M); W2L.decompose(m.position, m.quaternion, m.scale);
    live[key].add(m); m.userData.lk = key; m.userData.ls = m.scale.clone(); a.outfitParts.push(m); return m;
  };
  const wp = (b) => new THREE.Vector3().setFromMatrixPosition(rest[b].matrixWorld);
  const S1 = 1.3, ch = wp('chest');
  if (!(armour && armour.gorget)) put('chest', collarGeo, trim, ch.clone().add(new THREE.Vector3(0, 0.34 * S1, 0.01 * S1)), new THREE.Euler(Math.PI / 2, 0, 0), new THREE.Vector3(0.22 * S1, 0.2 * S1, 0.22 * S1));
  if (OUTFIT_TRIM[c.id || ''] === 'sash' || c.sash) put('chest', sashGeo, trim, ch.clone().add(new THREE.Vector3(0, 0.06 * S1, 0.02 * S1)), new THREE.Euler(Math.PI / 2, 0, 0.62, 'ZYX'), new THREE.Vector3(0.43 * S1, 0.36 * S1, 0.9 * S1));
  if (rest.hips && !(armour && armour.belt)) {
    const hp = wp('hips');
    put('hips', sashGeo, trim, hp.clone().add(new THREE.Vector3(0, 0.12 * S1, 0.01 * S1)), new THREE.Euler(Math.PI / 2, 0, 0), new THREE.Vector3(0.33 * S1, 0.29 * S1, 0.8 * S1));
    put('hips', charmGeo, toon(r >= 3 ? c.trim : '#ffd34a', { emissive: r >= 3 ? new THREE.Color(c.trim).multiplyScalar(0.4) : '#3a2400' }), hp.clone().add(new THREE.Vector3(0, 0.12 * S1, 0.36 * S1)), new THREE.Euler(0, 0, Math.PI / 4), new THREE.Vector3(0.07 * S1, 0.07 * S1, 0.035 * S1));
  }
  // themed pieces
  const st = c.style, dark = toon(c.helm ? mixHex(c.helm, '#ffffff', 0.18) : c.body), side2 = THREE.DoubleSide;
  if (st === 'knight') for (const sd of ['l', 'r']) {
    const arm = rest[`upperarm${sd}`]; if (!arm) continue;
    const sp = wp(`upperarm${sd}`), out = Math.sign(sp.x) || (sd === 'l' ? 1 : -1), R0 = 0.21 * S1;
    put(`upperarm${sd}`, padGeo, dark, sp.clone().add(new THREE.Vector3(out * 0.07 * S1, 0.1 * S1, 0)), new THREE.Euler(0, 0, -out * 0.5), new THREE.Vector3(R0, R0 * 0.8, R0 * 1.05));
    put(`upperarm${sd}`, padGeo, trim, sp.clone().add(new THREE.Vector3(out * 0.15 * S1, -0.02 * S1, 0)), new THREE.Euler(0, 0, -out * 0.75), new THREE.Vector3(R0 * 0.75, R0 * 0.6, R0 * 0.85));
    put(`upperarm${sd}`, spikeGeo, trim, sp.clone().add(new THREE.Vector3(out * 0.22 * S1, 0.4 * S1, 0)), new THREE.Euler(0, 0, -out * 0.55), new THREE.Vector3(0.055 * S1, 0.08 * S1, 0.055 * S1));
  }
  // v85: robes. A long flared skirt from the belt to the shins with a trim hem, and wide bell sleeves at the wrists.
  if (st === 'robe' && rest.hips) {
    const hp = wp('hips'), body = toon(c.body, glow ? { emissive: new THREE.Color(c.body).multiplyScalar(glow * 0.5) } : {}), L = 0.64 * S1;
    const sk = put('hips', robeGeo, body, hp.clone().add(new THREE.Vector3(0, 0.1 * S1 - L / 2, 0)), new THREE.Euler(0, 0, 0), new THREE.Vector3(1, L, 1));
    put('hips', hemGeo, trim, hp.clone().add(new THREE.Vector3(0, 0.1 * S1 - L + 0.02 * S1, 0)), new THREE.Euler(Math.PI / 2, 0, 0), new THREE.Vector3(0.51, 0.51, 0.7));
    for (const sd of ['l', 'r']) {
      if (!rest[`lowerarm${sd}`] || !rest[`wrist${sd}`]) continue;
      const a0 = wp(`lowerarm${sd}`), a1 = wp(`wrist${sd}`), mid = a0.clone().lerp(a1, 0.62), dir = a1.clone().sub(a0).normalize();
      const qq = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, -1, 0), dir), e = new THREE.Euler().setFromQuaternion(qq);
      put(`lowerarm${sd}`, sleeveGeo, body, mid, e, new THREE.Vector3(1, a0.distanceTo(a1) * 0.85, 1));
    }
  }
  if (st === 'holy' && live.head && a.headInfo) {
    const H = a.headInfo, ring = new THREE.Mesh(new THREE.TorusGeometry(0.5, 0.045, 8, 32)); registerMesh(ring, toon(c.trim, { emissive: new THREE.Color(c.trim).multiplyScalar(0.6) }));
    ring.rotation.x = Math.PI / 2 + 0.12; ring.position.y = H.box.max.y - 0.12; live.head.add(ring); a.outfitParts.push(ring);
  }
  if (r >= 3 && !(armour && armour.gem)) put('chest', charmGeo, toon(c.trim, { emissive: new THREE.Color(c.trim).multiplyScalar(0.5 + glow) }), ch.clone().add(new THREE.Vector3(0, 0.14 * S1, 0.35 * S1)), new THREE.Euler(0, 0, 0), new THREE.Vector3(0.075 * S1, 0.1 * S1, 0.04 * S1));
  for (const m of a.outfitParts) { markStencil(m); addInk(m); }
}
// shimmering looks (mythic outfits, prism cape) slowly cycle through the colours
const _shim = new THREE.Color();
let shimAt = 0;
function shimmerTick(a, cos) {
  if (!a || !cos) return;
  const of = cos.outfit && COS.outfit[cos.outfit], cp = cos.cape && COS.cape[cos.cape];
  if (!(of && of.shimmer) && !(cp && cp.shimmer)) return;
  a.root.traverse((o) => {
    if (!o.isMesh || !o.userData.ownMats) return;
    const body = /_Body$/.test(o.name), cape = /_Cape$/.test(o.name);
    if (cape && cp && cp.shimmer) { _shim.setHSL((now * 0.12) % 1, 0.75, 0.6); for (const m of [o.userData.mats.std, o.userData.mats.toon]) { m.color.copy(_shim); if (m.emissive) m.emissive.copy(_shim).multiplyScalar(0.35); } }
    else if (body && of && of.shimmer) { const k = 0.5 + 0.5 * Math.sin(now * 2.2); for (const m of [o.userData.mats.std, o.userData.mats.toon]) if (m.emissive) m.emissive.set(of.body).lerp(_shim.set(of.trim), 0.25 * k).multiplyScalar(0.35 + 0.15 * k); }
  });
}
// Armour you wear shows on your hero: chunky shoulder pads, a belt, a chest badge. Bigger armour, bigger pads.
const ARMOUR_LOOK = {
  ar_leather: { col: '#a8683a', trim: '#6e3f1e', pad: 0.26, belt: true },
  ar_chain: { col: '#c3cedc', trim: '#7d8796', pad: 0.3, belt: true, layers: 2, gorget: true },
  ar_gold: { col: '#dca63c', trim: '#a8661a', pad: 0.36, belt: true, layers: 2, gorget: true, gem: '#e0444f', spike: true },
  ar_frost: { col: '#cfefff', trim: '#5aa8d8', pad: 0.38, belt: true, layers: 2, gorget: true, gem: '#7fe8ff', spike: true },
  ar_mire: { col: '#9adf7a', trim: '#3a6a2a', pad: 0.41, belt: true, layers: 3, gorget: true, gem: '#c8ff9a', spike: true, glow: '#1a4a10' },
  ar_sun: { col: '#ffd27a', trim: '#c87a1a', pad: 0.45, belt: true, layers: 3, gorget: true, gem: '#ff6a2a', spike: true, glow: '#6a3a00' },
};
const restRigs = new Map();
// v85 robe pieces: an open flared skirt (top at y = +0.5, hem at -0.5), its hem band, and a bell sleeve
const robeGeo = new THREE.CylinderGeometry(0.31, 0.56, 1, 28, 3, true), hemGeo = new THREE.TorusGeometry(1.08, 0.06, 6, 32), sleeveGeo = new THREE.CylinderGeometry(0.12, 0.24, 1, 16, 1, true);
const padGeo = new THREE.SphereGeometry(1, 20, 12, 0, Math.PI * 2, 0, Math.PI / 2), ringGeo = new THREE.TorusGeometry(1, 0.16, 8, 28), gemGeo = new THREE.OctahedronGeometry(1, 0), spikeGeo = new THREE.ConeGeometry(1, 2.4, 8);
// an outfit is a full look of its own: armour pieces and the shield stay hidden under it (their stats still count)
const outfitOn = () => { const oc = cosState().eq.outfit; return !!(oc && COS.outfit[oc]); };
function dressArmour() {
  { const oc = cosState().eq.outfit; dressOutfit(player, oc && COS.outfit[oc], heroModel(), null); }
  if (player.armourParts) for (const m of player.armourParts) m.removeFromParent();
  player.armourParts = [];
  const A = outfitOn() ? null : ARMOUR_LOOK[S.equip.armour];
  if (!A) return;
  // measure on an untouched copy of the body in its rest pose, then hang each piece on the
  // matching bone of the hero, so it sits the same way whatever animation is playing
  const model = heroModel();
  if (!restRigs.has(model)) { const r = SkeletonUtils.clone(model.scene); r.scale.setScalar(1.3); r.updateMatrixWorld(true); const b = {}; r.traverse((o) => { if (o.isBone) b[o.name.replace(/[^a-z]/gi, '').toLowerCase()] = o; }); restRigs.set(model, b); }
  const rest = restRigs.get(model), live = {};
  player.root.traverse((o) => { if (o.isBone) live[o.name.replace(/[^a-z]/gi, '').toLowerCase()] = o; });
  const bones = rest;
  if (!bones.chest || !live.chest) return;
  const main = toon(A.col, A.glow ? { emissive: A.glow } : A.gem ? { emissive: '#3a2400' } : {}), trim = toon(A.trim);
  const W2L = new THREE.Matrix4(), M = new THREE.Matrix4(), q = new THREE.Quaternion(), sc = new THREE.Vector3();
  const place = (bone, geo, mats, pos, rot, size) => {
    const m = new THREE.Mesh(geo); registerMesh(m, mats); m.castShadow = true;
    q.setFromEuler(rot); M.compose(pos, q, sc.copy(size));
    W2L.copy(bone.matrixWorld).invert().multiply(M);
    W2L.decompose(m.position, m.quaternion, m.scale);
    const key = Object.keys(rest).find((k) => rest[k] === bone);
    live[key].add(m); m.userData.lk = key; m.userData.ls = m.scale.clone(); player.armourParts.push(m); return m;
  };
  const wp = (b) => new THREE.Vector3().setFromMatrixPosition(bones[b].matrixWorld);
  const S1 = 1.3;
  for (const side of ['l', 'r']) {
    const arm = bones[`upperarm${side}`]; if (!arm) continue;
    const sp = wp(`upperarm${side}`), out = Math.sign(sp.x) || (side === 'l' ? 1 : -1);
    const r = A.pad * S1 * 0.7; // v88: smaller, neater shoulder pads (Callum: they looked weird)
    for (let i = 0; i < (A.layers || 1); i++) {
      const k = 1 - i * 0.22;
      place(arm, padGeo, i ? trim : main, sp.clone().add(new THREE.Vector3(out * (0.1 + i * 0.05) * S1, (0.08 - i * 0.07) * S1, 0)), new THREE.Euler(0, 0, -out * (0.5 + i * 0.25)), new THREE.Vector3(r * k, r * 0.6 * k, r * 1.1 * k));
    }
    place(arm, ringGeo, trim, sp.clone().add(new THREE.Vector3(out * 0.1 * S1, 0.08 * S1, 0)), new THREE.Euler(Math.PI / 2, 0, -out * 0.5), new THREE.Vector3(r * 0.98, r * 1.08, r * 0.5));
    if (A.spike) place(arm, spikeGeo, trim, sp.clone().add(new THREE.Vector3(out * 0.17 * S1, 0.22 * S1, 0)), new THREE.Euler(0, 0, -out * 0.6), new THREE.Vector3(0.035 * S1, 0.04 * S1, 0.035 * S1));
  }
  const ch = wp('chest');
  if (A.gorget) place(bones.chest, ringGeo, main, ch.clone().add(new THREE.Vector3(0, 0.36 * S1, 0.02 * S1)), new THREE.Euler(Math.PI / 2, 0, 0), new THREE.Vector3(0.26 * S1, 0.24 * S1, 0.4 * S1));
  if (A.gem) {
    place(bones.chest, gemGeo, toon(A.gem, { emissive: '#400' }), ch.clone().add(new THREE.Vector3(0, 0.12 * S1, 0.36 * S1)), new THREE.Euler(0, 0, 0), new THREE.Vector3(0.09 * S1, 0.12 * S1, 0.05 * S1));
    place(bones.chest, ringGeo, main, ch.clone().add(new THREE.Vector3(0, 0.12 * S1, 0.33 * S1)), new THREE.Euler(0, 0, 0), new THREE.Vector3(0.12 * S1, 0.14 * S1, 0.12 * S1));
  }
  if (A.belt && bones.hips) {
    const hp = wp('hips');
    place(bones.hips, ringGeo, trim, hp.clone().add(new THREE.Vector3(0, 0.12 * S1, 0.01 * S1)), new THREE.Euler(Math.PI / 2, 0, 0), new THREE.Vector3(0.33 * S1, 0.29 * S1, 0.45 * S1));
    place(bones.hips, gemGeo, main, hp.clone().add(new THREE.Vector3(0, 0.12 * S1, 0.36 * S1)), new THREE.Euler(0, 0, Math.PI / 4), new THREE.Vector3(0.08 * S1, 0.08 * S1, 0.04 * S1));
  }
  for (const m of player.armourParts) { markStencil(m); addInk(m); }
}
function colourise(mat, amt) {
  if (!mat.userData.colourise) {
    mat.userData.colourise = { value: amt };
    const prev = mat.onBeforeCompile;
    mat.onBeforeCompile = (sh, r) => {
      if (prev) prev(sh, r);
      sh.uniforms.colourise = mat.userData.colourise;
      sh.fragmentShader = 'uniform float colourise;\n' + sh.fragmentShader.replace('#include <map_fragment>',
        `#ifdef USE_MAP
          vec4 texel = texture2D(map, vMapUv);
          float lum = dot(texel.rgb, vec3(0.299, 0.587, 0.114));
          diffuseColor *= vec4(mix(texel.rgb, vec3(min(1.0, 0.62 + lum * 0.55)), colourise), texel.a);
        #endif`);
    };
    mat.customProgramCacheKey = () => 'colourise';
    mat.needsUpdate = true;
  }
  mat.userData.colourise.value = amt;
}
function tinted(obj, col) {
  obj.traverse((o) => {
    if (!o.isMesh || !o.userData.mats) return;
    const m = { std: o.userData.mats.std.clone(), toon: o.userData.mats.toon.clone() };
    m.toon.onBeforeCompile = o.userData.mats.toon.onBeforeCompile;
    m.std.color.set(col); m.toon.color.set(col); registerMesh(o, m);
  });
  return obj;
}
// Put the equipped weapon in the right hand, the shield in the left, and tint the armour.
function handSlot(side) { let s = null; player.root.traverse((o) => { if (!s && new RegExp(`handslot${side}$`, 'i').test(o.name)) s = o; }); return s; }
// weapons in hand are drawn a bit longer than the models come, so blades and staffs read as heroic
function stretchBlade(m) {
  const box = new THREE.Box3(), sz = new THREE.Vector3();
  m.updateMatrixWorld(true);
  const inv = new THREE.Matrix4().copy(m.matrixWorld).invert();
  m.traverse((o) => { if (o.isMesh && o.geometry) { o.geometry.computeBoundingBox(); const b = o.geometry.boundingBox.clone().applyMatrix4(new THREE.Matrix4().multiplyMatrices(inv, o.matrixWorld)); box.union(b); } });
  box.getSize(sz);
  const ax = sz.x >= sz.y && sz.x >= sz.z ? 'x' : sz.y >= sz.z ? 'y' : 'z';
  for (const k of ['x', 'y', 'z']) m.scale[k] *= k === ax ? 1.28 : 1.08;
}
// ---------- the Dark Blade's own model ----------
// v76 (Callum, Nov 24): shorter and thicker, all dark steel, no red. A broad, straight double-edged blade of
// gunmetal steel with bright honed edges and a dark fuller down the middle, a heavy squared crossguard, a wrapped
// leather grip and a faceted pommel. Built along +Y from the pommel (0) to the tip (L).
// v90 (Callum: "cool and simple"): a sleek black blade with one clean glowing violet edge, a plain bar guard,
// a wrapped grip and a small glowing gem pommel. Few pieces, strong silhouette.
function darkBladeModel(L0) {
  const L = L0 * 0.84, g = new THREE.Group();
  const mesh = (geo, mats) => { const m = new THREE.Mesh(geo, mats.std); registerMesh(m, mats); g.add(m); return m; };
  const b0 = 0.24 * L, BL = L - b0, w = 0.07 * L, th = 0.016 * L;
  // straight back, a long angled cut to the point on the edge side
  const blade = (k, dx = 0) => {
    const sh = new THREE.Shape(), y = (t) => b0 + t * BL;
    sh.moveTo(-w * k + dx, y(0)); sh.lineTo(-w * k + dx, y(0.97)); sh.lineTo(-w * 0.2 * k + dx, y(1));
    sh.lineTo(w * k + dx, y(0.74)); sh.lineTo(w * k + dx, y(0)); sh.closePath();
    return sh;
  };
  const core = new THREE.ExtrudeGeometry(blade(1), { depth: th, bevelEnabled: true, bevelThickness: th * 0.3, bevelSize: w * 0.05, bevelSegments: 1 });
  core.translate(0, 0, -th / 2); mesh(core, toon('#2b2e38'));
  // the glowing edge: a thin strip along the cutting side and up the angled tip
  const edge = new THREE.Shape(), y = (t) => b0 + t * BL, e = w * 0.3;
  edge.moveTo(w - e, y(0.02)); edge.lineTo(w + e * 0.6, y(0.02)); edge.lineTo(w + e * 0.6, y(0.74)); edge.lineTo(-w * 0.2, y(1.005)); edge.lineTo(-w * 0.28, y(0.985)); edge.lineTo(w - e, y(0.73)); edge.closePath();
  const eg = new THREE.ExtrudeGeometry(edge, { depth: th * 1.5, bevelEnabled: false }); eg.translate(0, 0, -th * 0.75);
  mesh(eg, toon('#d6b6ff', { emissive: '#9a5cff', emissiveIntensity: 1.6 }));
  // plain bar guard and a dark wrapped grip
  const guard = mesh(new THREE.BoxGeometry(w * 3.2, 0.045 * L, th * 3.6), toon('#2c2f38')); guard.position.y = b0 - 0.01 * L;
  const grip = mesh(new THREE.CylinderGeometry(w * 0.4, w * 0.44, 0.2 * L, 8), toon('#1a1b20')); grip.position.y = 0.12 * L;
  for (const yy of [0.06, 0.12, 0.18]) { const r = mesh(new THREE.CylinderGeometry(w * 0.47, w * 0.47, 0.012 * L, 8), toon('#3a3e48')); r.position.y = yy * L; }
  // a small violet gem for a pommel
  const pom = mesh(new THREE.OctahedronGeometry(w * 0.62, 0), toon('#d6b6ff', { emissive: '#9a5cff', emissiveIntensity: 1.6 })); pom.position.y = 0.01 * L; pom.scale.set(1, 1.25, 1);
  return g;
}
// put the custom model where the stock sword was: same length, same axis, pommel at the hand end
function fitCustomBlade(m, item) {
  const box = new THREE.Box3(), sz = new THREE.Vector3(), mid = new THREE.Vector3();
  m.updateMatrixWorld(true);
  const inv = new THREE.Matrix4().copy(m.matrixWorld).invert();
  m.traverse((o) => { if (o.isMesh && o.geometry) { o.geometry.computeBoundingBox(); box.union(o.geometry.boundingBox.clone().applyMatrix4(new THREE.Matrix4().multiplyMatrices(inv, o.matrixWorld))); o.visible = false; } });
  box.getSize(sz); box.getCenter(mid);
  const ax = sz.x >= sz.y && sz.x >= sz.z ? 'x' : sz.y >= sz.z ? 'y' : 'z';
  const up = Math.abs(box.max[ax]) >= Math.abs(box.min[ax]) ? 1 : -1, L = sz[ax];
  const blade = darkBladeModel(L), dir = new THREE.Vector3(); dir[ax] = up;
  blade.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir).multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI / 2)); // flat of the blade faces out
  blade.position.copy(mid); blade.position[ax] = up > 0 ? box.min[ax] : box.max[ax];
  m.add(blade);
}
function equipGear() {
  if (!player) return;
  const w = W(), sh = ARMOUR[S.equip.shield] || ARMOUR.sh_badge;
  for (const m of player.customs || []) m.removeFromParent();
  player.customs = []; player.weapons = [];
  const hold = (item, base, side) => {
    if (item.fist) { if (base) base.visible = false; return; } // bare hands: nothing in your hand
    if (side === 'l' && outfitOn()) { if (base) base.visible = false; return; }
    if (base) base.visible = !item.model;
    // shields are held a bit smaller so they don't hide the hero's outfit
    if (base && side === 'r' && !item.model && !base.userData.stretched) { base.userData.stretched = true; stretchBlade(base); }
    if (base && side === 'l') { if (base.userData.s0 == null) base.userData.s0 = base.scale.x; base.scale.setScalar(base.userData.s0 * 0.64); }
    if (!item.model) { if (base) player.weapons.push(base); return; }
    if (!lib[item.model]) return;
    const m = lib[item.model].clone(true); stylize(m);
    if (item.custom === 'darkblade') fitCustomBlade(m, item);
    else if (item.tint) tinted(m, item.tint);
    addSilhouette(m, '#ffe9a0');
    const slot = handSlot(side);
    if (side === 'l') m.scale.multiplyScalar(0.64);
    else if (item.type !== 'ranged') { stretchBlade(m); if (item.big) m.scale.multiplyScalar(item.big); }
    if (slot) slot.add(m);
    player.customs.push(m); player.weapons.push(m);
  };
  hold(w, player.base.weapon, 'r');
  hold(sh, player.base.shield, 'l');
  // higher tier weapons glow
  const wm = player.customs.find((m) => player.weapons.includes(m)); if (wm && w.model && !w.custom) glowMesh(wm, w.glow || w.tint || '#ffe9a0', gearGlow(w, S.equip.weapon));
  heroFlair();
  for (const g of player.weapons) g.visible = !player.task;
  // the ground wedge shows how far your weapon reaches
  arcMesh.scale.setScalar(w.type === 'melee' ? (w.reach + 0.6) / (MELEE_REACH + 0.6) : 1);
  applyLook();
}
// ---------- Fire Breath charging ----------
// Hold its hotbar key (or press and hold its button): your hero breathes in deeply, embers swirl into their mouth
// and a hot glow builds. Let go to breathe fire. It's full after 1.6 seconds, and lets go by itself after 3.
let breath = null, hotKeyCode = null;
const BREATH_FULL = 1.6;
function breathStart(k) {
  if (breath || !player) return;
  const orb = fxMesh(new THREE.SphereGeometry(0.22, 12, 10), '#ffb347', { opacity: 0.9 }); orb.userData.op = 0.9;
  breath = { k, t0: now, code: hotKeyCode, orb, emberAt: 0 };
  player.play('Spellcasting', { fade: 0.15, speed: 0.45 });
  player.busyUntil = now + 0.3;
  sfx('bigsniff');
}
function breathTick() {
  if (!breath) return;
  if (!player || player.dead || uiLock()) { breathCancel(); return; }
  const c = Math.min(1, (now - breath.t0) / BREATH_FULL), ry = player.root.rotation.y, fx = Math.sin(ry), fz = Math.cos(ry);
  const mouth = new THREE.Vector3(player.pos.x + fx * 0.75, player.pos.y + 2.25, player.pos.z + fz * 0.75);
  breath.orb.position.copy(mouth); breath.orb.scale.setScalar(0.4 + c * 1.6 + Math.sin(now * 20) * 0.08 * c);
  breath.orb.material.color.set(c >= 1 ? '#fff1a0' : '#ffb347');
  player.busyUntil = now + 0.15;
  // embers drift in from all around and get sucked into the mouth
  if (now > breath.emberAt) {
    breath.emberAt = now + 0.05;
    for (let i = 0; i < 2; i++) {
      const a = rng() * 6.28, r = 2.2 + rng() * 1.6, e = fxMesh(new THREE.SphereGeometry(0.07, 6, 4), rng() < 0.5 ? '#ffcf5a' : '#ff6a1a', { opacity: 1 }); e.userData.op = 1;
      const sx = mouth.x + Math.cos(a) * r, sy = 0.4 + rng() * 2.6, sz = mouth.z + Math.sin(a) * r;
      fade(e, 0.45, (k) => { const q = k * k; e.position.set(sx + (mouth.x - sx) * q, sy + (mouth.y - sy) * q, sz + (mouth.z - sz) * q); });
    }
  }
  if (c >= 1 && Math.floor(now * 8) % 2 === 0) burst(mouth.clone(), '#ffd27a', 1, 1.5, 0.5);
  if (now - breath.t0 > 3) breathRelease();
}
function breathRelease() {
  if (!breath) return;
  const B = breath; breath = null; scene.remove(B.orb); B.orb.geometry.dispose(); B.orb.material.dispose();
  const c = Math.max(0.2, Math.min(1, (now - B.t0) / BREATH_FULL)), sp = SPELLS[B.k];
  if (!player || player.dead) return;
  spellCd[B.k] = now + sp.cd * spellCdK();
  const ry = player.root.rotation.y, x = player.pos.x, z = player.pos.z;
  player.play('Spellcast_Shoot', { once: true, fade: 0.06, speed: 0.9, onFinish: () => player.play('Idle') });
  player.busyUntil = now + 0.6;
  SPELL_FX[B.k](x, z, ry, true, c);
  if (net.on) sendNet('spell', { k: B.k, x: +x.toFixed(2), z: +z.toFixed(2), ry: +ry.toFixed(3), w: where, c: +c.toFixed(2) });
  renderHotbar();
}
function breathCancel() { if (!breath) return; scene.remove(breath.orb); breath = null; }
addEventListener('keyup', (e) => { if (breath && breath.code && e.code === breath.code) breathRelease(); });
addEventListener('pointerup', () => { if (breath && breath.code === 'ptr') breathRelease(); });
addEventListener('blur', () => { if (breath) breathRelease(); });
// ---------- hover tooltips ----------
// Hovering anything with a title in the bag, hotbar, shops or menus shows a neat label right away
// (instead of the browser's slow little one). Touch screens keep tap-to-see.
const tipEl = document.createElement('div'); tipEl.id = 'hovertip'; tipEl.hidden = true; document.body.appendChild(tipEl);
let tipFor = null;
addEventListener('pointerover', (ev) => {
  if (ev.pointerType === 'touch') return;
  const t = ev.target.closest && ev.target.closest('#sheet [title], #hotbar [title], #dialog [title], .shop [title], [data-tip]');
  if (t === tipFor) return;
  if (tipFor && tipFor.dataset.tipT) { tipFor.title = tipFor.dataset.tipT; delete tipFor.dataset.tipT; }
  tipFor = t; if (!t) { tipEl.hidden = true; return; }
  const txt = t.getAttribute('title') || t.dataset.tip; if (!txt) { tipEl.hidden = true; return; }
  if (t.hasAttribute('title')) { t.dataset.tipT = txt; t.removeAttribute('title'); }
  const parts = txt.split(' · ');
  tipEl.innerHTML = `<b>${esc(parts[0])}</b>${parts.slice(1).map((p) => { const r = RARITY.find((x) => x.name === p); return r ? `<i style="color:${r.col}">${esc(p)}</i>` : `<span>${esc(p)}</span>`; }).join('')}`;
  tipEl.hidden = false;
});
addEventListener('pointermove', (ev) => {
  if (tipEl.hidden) return;
  const w = tipEl.offsetWidth, h = tipEl.offsetHeight;
  tipEl.style.left = `${Math.min(innerWidth - w - 8, ev.clientX + 14)}px`; tipEl.style.top = `${Math.max(8, ev.clientY - h - 12)}px`;
});
addEventListener('pointerdown', () => { tipEl.hidden = true; });
// ---------- hotbar ----------
// Eight slots along the bottom. Put food or gear on it from the Bag, then press 1-8 (or tap) to eat or equip.
const HOT_N = 8;
function hotbar() { if (!Array.isArray(S.hotbar) || S.hotbar.length !== HOT_N) S.hotbar = [...(S.hotbar || []), ...Array(HOT_N).fill(null)].slice(0, HOT_N); return S.hotbar; }
let hotPick = -1; // a slot the player tapped to fill next
const hotName = (k) => (k.startsWith('spell:') ? (SPELLS[k.slice(6)] || {}).name || 'Spell' : ITEMS[k] || (GEAR[k] && GEAR[k].name) || k);
const hotIcon = (k) => (k.startsWith('spell:') ? spellIcon(k.slice(6)) : ICONS[k] || (GEAR[k] && gearIcon(GEAR[k])) || ICONS.star);
function pinToHotbar(k) {
  const hb = hotbar(), at = hb.indexOf(k);
  if (at >= 0 && hotPick < 0) { hb[at] = null; toast(`Took ${hotName(k)} off the hotbar.`); }
  else {
    if (at >= 0) hb[at] = null;
    let i = hotPick >= 0 ? hotPick : hb.indexOf(null);
    if (i < 0) i = HOT_N - 1;
    hb[i] = k; hotPick = -1;
    toast(`${hotName(k)} is on hotbar slot ${i + 1}.`, hotIcon(k));
  }
  save(); renderHotbar();
}
function useHotbar(i) {
  const k = hotbar()[i];
  const slotEl = $('hotbar').children[i];
  if (slotEl) { slotEl.classList.remove('used'); void slotEl.offsetWidth; slotEl.classList.add('used'); }
  if (!k && !unarmed) { unarmed = true; cancelTask(); equipGear(); buildGearBar(); toast('Bare hands! Punch with J, hold K for a charged punch. Press this slot again to put something in it.', ICONS.star); renderHotbar(); return; }
  if (!k) { hotPick = i; bagTab = 'items'; if (sheetMode !== 'bag') openSheet('bag'); else renderSheet(); toast(`Pick something in your bag for slot ${i + 1} (press +).`); renderHotbar(); return; }
  if (k.startsWith('spell:')) { castSpell(k.slice(6)); return; }
  if (FOOD[k]) { if (!S.inv[k]) { toast(`You're out of ${ITEMS[k]}.`, ICONS[k]); return; } eat(k); renderHotbar(); return; }
  const g = GEAR[k];
  if (!g && ITEMS[k]) { toast(`${ITEMS[k]}: ${S.inv[k] || 0} in your bag.`, ICONS[k]); return; }
  if (g && S.owned.includes(k)) {
    if (unarmed && g.slot === 'weapon') { unarmed = false; S.equip.weapon = k; cancelTask(); equipGear(); buildGearBar(); save(); toast(`Drew your ${g.name}.`, gearIcon(g)); renderHotbar(); return; }
    if (S.equip[g.slot] === k) { toast(`${g.name} is already equipped.`, gearIcon(g)); return; }
    S.equip[g.slot] = k; cancelTask(); equipGear(); buildGearBar(); updateTitle(); save();
    burst(player.pos.clone().setY(1.6), '#ffe07a', 20, 4); toast(`Equipped ${g.name}.`, gearIcon(g));
    if (sheetMode) renderSheet(); renderHotbar();
  }
}
function renderHotbar() {
  const el = $('hotbar'); if (!el || !S.started) return;
  const hb = hotbar(), kb = binds();
  // gear you sold, traded or lost in a duel leaves the hotbar
  for (let i = 0; i < HOT_N; i++) if (GEAR[hb[i]] && !S.owned.includes(hb[i])) hb[i] = null;
  // first time: fill it with your weapons, then your food, so switching weapons is one key away
  if (!S.hotAuto) {
    S.hotAuto = 1;
    const mine = [S.equip.weapon, ...S.owned.filter((k) => GEAR[k] && GEAR[k].slot === 'weapon' && k !== S.equip.weapon)].filter(Boolean);
    const foods = Object.keys(FOOD).filter((k) => S.inv[k]);
    for (const k of [...mine.slice(0, 5), ...foods]) { const at = hb.indexOf(null); if (at < 0 || hb.includes(k)) continue; hb[at] = k; }
  }
  // a new weapon you get goes straight into a free slot
  S.hotSeen = S.hotSeen || [...S.owned];
  for (const k of S.owned) if (!S.hotSeen.includes(k)) { S.hotSeen.push(k); if (GEAR[k] && GEAR[k].slot === 'weapon' && !hb.includes(k)) { const at = hb.indexOf(null); if (at >= 0) hb[at] = k; } }
  el.innerHTML = hb.map((k, i) => {
    const key = keyLabel(kb[`hot${i + 1}`][0] || kb[`hot${i + 1}`][1]);
    if (!k) return `<button class="hot empty${hotPick === i ? ' picking' : ''}" data-hot="${i}" title="Empty: tap, then press + on something in your bag"><kbd>${key}</kbd></button>`;
    if (k.startsWith('spell:')) { const sk = k.slice(6), sp = SPELLS[sk]; if (!sp || !spellsOwned()[sk]) return `<button class="hot empty" data-hot="${i}"><kbd>${key}</kbd></button>`; return `<button class="hot spell" data-hot="${i}" data-drag="${k}" data-spell="${sk}" style="--sc:${sp.col}" title="Cast ${sp.name} (${sp.cd}s cooldown). Drag to move, right-click to clear."><img src="${spellIcon(sk)}" alt=""><kbd>${key}</kbd><span></span></button>`; }
    const food = FOOD[k], g = GEAR[k], item = !g && ITEMS[k], n = !g ? (S.inv[k] || 0) : null;
    if (!g && !item) return `<button class="hot empty" data-hot="${i}"><kbd>${key}</kbd></button>`;
    const on = g && S.equip[g.slot] === k;
    const [hrc, hrn] = g ? gearRarity(g) : itemRarity(k);
    const tip = `${food ? `Eat ${ITEMS[k]} (heals ${food.heal})` : g ? `${g.name} · ${gearStats(g)}` : `${ITEMS[k]} (${n} in your bag)`} · ${hrn}`;
    return `<button class="hot ${hrc}${on ? ' on' : ''}${!g && !n ? ' out' : ''}" data-hot="${i}" data-drag="${k}" title="${tip}. Drag to move, right-click to clear."><img src="${g ? gearIcon(g) : ICONS[k]}" alt=""><kbd>${key}</kbd>${!g ? `<span>${n}</span>` : ''}</button>`;
  }).join('');
  el.querySelectorAll('[data-hot]').forEach((b) => {
    const i = +b.dataset.hot;
    const chg = () => { const k = hotbar()[i]; return k && k.startsWith('spell:') && SPELLS[k.slice(6)] && SPELLS[k.slice(6)].charge; };
    b.onpointerdown = (ev) => { if (!chg()) return; ev.preventDefault(); hotKeyCode = 'ptr'; try { useHotbar(i); } finally { hotKeyCode = null; } };
    b.onclick = () => { if (!chg()) useHotbar(i); };
    b.oncontextmenu = (e) => { e.preventDefault(); hotbar()[i] = null; save(); renderHotbar(); };
  });
}
function buildGearBar() {
  const w = W(), free = freePoints();
  $('classes').innerHTML = `<div class="classchip"><img src="${wIcon(w)}" alt="">${w.name}<small>${KIND_NAME[wKind(w)]}</small></div>`
    + (free > 0 ? `<button id="spendpts" class="spend"><img src="${ICONS.star}" alt="">${free} stat point${free > 1 ? 's' : ''} to spend</button>` : '')
    + (perksDue().length ? `<button id="pickperk" class="spend"><img src="${ICONS.star}" alt="">Choose your perk!</button>` : '');
  if (free > 0) $('spendpts').onclick = () => openSheet('skills');
  if (perksDue().length) $('pickperk').onclick = () => openPerkPick();
}
function updateTitle() {
  $('pname').textContent = heroName();
  $('pclass').textContent = `Level ${heroShown()} · ${stat('atk')} atk · ${totalDef()} def`;
  $('badgeicon').src = portrait(S.look); $('badgeicon').classList.add('face');
  $('badgelvl').textContent = heroShown();
}

// ---------- gathering nodes ----------
const crystalGeo = new THREE.OctahedronGeometry(0.5, 0);
function hpNode(n) {
  n.maxHp = n.hp = NODE_HP[n.kind]; n.lastHit = -99;
  const bar = document.createElement('div'); bar.className = 'hpbar node'; bar.hidden = true; bar.innerHTML = '<i></i>';
  document.body.appendChild(bar); n.bar = bar;
  return n;
}
const ORE_COL = { copper: ['#ff9b3d', '#5a2600'], iron: ['#a8c8f0', '#1b2f52'], silver: ['#eef3fa', '#4a5a6e'], gold: ['#ffe04a', '#7a5200'], frostsilver: ['#7fe8ff', '#1a5a70'], sunstone: ['#ffc84a', '#8a4a00'], magmarock: ['#ff7a2a', '#b03000'] };
function buildNodes() {
  const addTree = (x, z, kind) => {
    if (blocked(x, z) || !isFree(x, z, 2.5) || Math.hypot(x, z) < 12) return;
    const { full, cut } = roundNode(x, z, kind === 'oak', kind === 'oak' ? 2.5 : 2.1); addInk(full); addInk(cut);
    cut.visible = false;
    nodes.push(hpNode({ kind, def: NODES[kind], x, z, full, cut, alive: true, respawnAt: 0, reach: 2.6, r: 1.1 }));
  };
  for (let i = 0; i < 80 && nodes.length < 18; i++) { const a = rng() * Math.PI * 2, r = 24 + rng() * 30; /* v84: further out, so the spawn is roomier */ addTree(Math.cos(a) * r, Math.sin(a) * r, 'tree'); }
  for (let i = 0; i < 60 && nodes.filter((n) => n.kind === 'oak').length < 8; i++) addTree(6 + rng() * 26, 30 + rng() * 14, 'oak');

  const addRock = (x, z, kind) => {
    const rk = place(rng() > 0.5 ? 'rock_single_D' : 'rock_single_E', x, z, S_NATURE * 2.6, rng() * 6, { shrink: 0.5 });
    if (rk && kind === 'magmarock') rk.traverse((m) => { if (m.isMesh) tinted(m, '#4e4246'); }); // dark basalt, not valley grey
    const gems = new THREE.Group();
    const [col, glow] = ORE_COL[kind] || ORE_COL.iron, mats = toon(col, { emissive: glow });
    for (let i = 0; i < 4; i++) {
      const c = new THREE.Mesh(crystalGeo);
      const a = (i / 4) * Math.PI * 2 + rng();
      c.position.set(Math.cos(a) * 0.7, 0.35 + rng() * 0.35, Math.sin(a) * 0.7);
      c.scale.set(0.55, 0.9, 0.55).multiplyScalar(0.7 + rng() * 0.5);
      c.rotation.set(rng(), rng(), rng());
      c.castShadow = true; registerMesh(c, mats); gems.add(c);
    }
    gems.position.set(x, 0, z); scene.add(gems);
    nodes.push(hpNode({ kind, def: NODES[kind], x, z, full: gems, alive: true, respawnAt: 0, reach: 2.6, r: 1.3 }));
  };
  // the Old Quarry: copper by the way in, then iron, silver, and gold at the very back by the mine shaft
  const rockSpots = [[-12, -3, 'copper'], [-11, 4, 'copper'], [-8, -9, 'copper'], [-8, 9, 'copper'], [-6, 0, 'copper'], [-3, -12, 'copper'],
    [-2, 5, 'iron'], [0, -6, 'iron'], [-1, 12, 'iron'], [3, 0, 'iron'], [4, -12, 'iron'],
    [6, 7, 'silver'], [7, -7, 'silver'], [9, 13, 'silver'], [3, 14, 'silver'],
    [11, -10, 'gold'], [12, 6, 'gold'], [9, 1, 'gold']];
  for (const [dx, dz, k] of rockSpots) addRock(MINE.x + dx, MINE.z + dz, k);
  // Frostsilver only grows in the north, around Snowman Hills
  for (const [dx, dz] of [[14, -13], [16, -2], [3, -16], [2, 15], [-8, 14]]) addRock(LANDS.frost.zones.hills.x + dx, LANDS.frost.zones.hills.z + dz, 'frostsilver');
  // Bogwood: dark, mossy trees around Lilypad Landing (Woodcutting 30)
  const ML = LANDS.marsh;
  for (const [dx, dz] of [[-12, -12], [12, -12], [-20, -20], [20, -20], [-20, 14], [20, 14], [-28, -14], [28, -14]]) {
    const x = ML.village.x + dx, z = ML.village.z + dz;
    if (!isFree(x, z, 2)) continue;
    const full = place('tree_single_A', x, z, S_NATURE * 1.35, rng() * 6, { shrink: 0.35 });
    const cut = place('tree_single_A_cut', x, z, S_NATURE * 1.35, full.rotation.y, { collide: false });
    for (const o of [full, cut]) o.traverse((m) => { if (m.isMesh && m.userData.mats) { for (const k of ['std', 'toon']) { m.userData.mats[k] = m.userData.mats[k].clone(); m.userData.mats[k].color.multiply(new THREE.Color('#6a8a4a')); } m.material = styled.on ? m.userData.mats.toon : m.userData.mats.std; } });
    cut.visible = false;
    nodes.push(hpNode({ kind: 'bogwood', def: NODES.bogwood, x, z, full, cut, alive: true, respawnAt: 0, reach: 2.6, r: 1.1 }));
  }
  // Mireiron glints at the bottom of the Deep Pool (Fishing 30)
  for (const a of [0.4, 2.4, 4.4]) {
    const P = ML.pond, x = P.x + Math.cos(a) * (P.r - 1.2), z = P.z + Math.sin(a) * (P.r - 1.2);
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.6, 0.9, 24), new THREE.MeshBasicMaterial({ color: '#c8ff9a', transparent: true, opacity: 0.8, depthWrite: false, fog: false }));
    ring.rotation.x = -Math.PI / 2; ring.position.set(x, 0.09, z); ring.layers.set(1); scene.add(ring);
    nodes.push({ kind: 'mireiron', def: NODES.mireiron, x, z, full: ring, alive: true, reach: 3.6, ring });
  }
  // v68.3 Magma Caverns: glowing magma rocks along the edge of the camp (Mining 55). Shards sell well.
  const KL = LANDS.magma;
  for (const [dx, dz] of [[-16, 14], [-20, 4], [17, 13], [21, 3], [-12, 22], [13, 22]]) { const x = KL.village.x + dx, z = KL.village.z + dz - 10; if (isFree(x, z, 2)) addRock(x, z, 'magmarock'); }
  // Brassbolt Sands: Sunstone rocks round the Sphinx (Mining 40, daylight only) and desert palms by the oasis road (Woodcutting 40)
  const SL = LANDS.sands;
  for (const [dx, dz] of [[14, 8], [18, -2], [10, 16], [-4, 18], [20, 12]]) { const x = SL.zones.sphinx.x + dx, z = SL.zones.sphinx.z + dz; if (isFree(x, z, 2)) addRock(x, z, 'sunstone'); }
  for (const [dx, dz] of [[-18, 6], [-22, -6], [18, 4], [24, -8], [-14, -16], [12, -18]]) {
    const x = SL.village.x + dx, z = SL.village.z + dz;
    if (!isFree(x, z, 2)) continue;
    const { full, cut } = palmNode(x, z); addInk(full); addInk(cut);
    cut.visible = false;
    nodes.push(hpNode({ kind: 'palm', def: NODES.palm, x, z, full, cut, alive: true, respawnAt: 0, reach: 2.6, r: 1.1 }));
  }

  const ringGeo = new THREE.RingGeometry(0.6, 0.9, 24);
  const spots = [[Math.PI * 0.82, 'shrimp'], [Math.PI * 1.02, 'shrimp'], [Math.PI * 0.6, 'trout']];
  for (const [a, kind] of spots) {
    const x = LAKE.x + Math.cos(a) * (LAKE.r - 1.4), z = LAKE.z + Math.sin(a) * (LAKE.r - 1.4);
    const ring = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.8, depthWrite: false, fog: false }));
    ring.rotation.x = -Math.PI / 2; ring.position.set(x, 0.09, z); ring.layers.set(1);
    scene.add(ring);
    nodes.push({ kind, def: NODES[kind], x, z, full: ring, alive: true, reach: 3.6, ring });
  }
}

function buildTools() {
  tool = lib.axe_1handed.clone(true); stylize(tool); tool.visible = false;
  pick = new THREE.Group();
  const handle = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.07, 1.5, 6));
  handle.position.y = 0.5; registerMesh(handle, toon('#8a5a32')); pick.add(handle);
  const head = new THREE.Mesh(new THREE.TorusGeometry(0.55, 0.08, 6, 14, Math.PI * 0.9));
  head.position.y = 0.95; head.rotation.z = Math.PI * 0.05; head.scale.set(1, 0.55, 1.4); registerMesh(head, toon('#c3cad3')); pick.add(head);
  pick.visible = false;
  rod = new THREE.Group();
  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.05, 2.6, 6));
  pole.position.y = 1.1; registerMesh(pole, toon('#8a5a32')); rod.add(pole);
  const line = new THREE.Mesh(new THREE.CylinderGeometry(0.01, 0.01, 1.6, 4));
  line.position.set(0, 1.6, 0.6); line.rotation.x = 0.9; registerMesh(line, toon('#f4f4f4')); rod.add(line);
  rod.rotation.x = 1.1; rod.visible = false;
}

// ---------- NPCs ----------
function markerSprite() {
  const c = document.createElement('canvas'); c.width = 64; c.height = 96;
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false, fog: false }));
  sp.scale.set(1.0, 1.5, 1); sp.layers.set(1); sp.renderOrder = 5;
  sp.userData.draw = (ch) => {
    // v93: only repaint when the mark changes (every HUD refresh used to repaint and re-upload all 40 marks);
    // it paints once more when the game's font has arrived
    const key = ch + (document.fonts ? document.fonts.status : '');
    if (sp.userData.key === key) return; sp.userData.key = key;
    const g = c.getContext('2d'); g.clearRect(0, 0, 64, 96);
    if (!ch) { sp.visible = false; return; }
    sp.visible = true;
    g.font = '700 84px Fredoka, Trebuchet MS, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
    if (ch === '$') {
      g.lineWidth = 7; g.strokeStyle = '#4a2a17'; g.fillStyle = '#ffcc33';
      g.beginPath(); g.arc(32, 52, 24, 0, 7); g.fill(); g.stroke();
      g.lineWidth = 4; g.beginPath(); g.arc(32, 52, 13, 0, 7); g.stroke();
      g.fillStyle = 'rgba(255,255,255,.8)'; g.beginPath(); g.ellipse(22, 42, 6, 3.5, -0.6, 0, 7); g.fill();
    } else if (ch === '♛') {
      g.lineWidth = 6; g.strokeStyle = '#4a2a17'; g.fillStyle = '#ffcc33';
      g.beginPath(); g.moveTo(8, 70); g.lineTo(6, 34); g.lineTo(20, 50); g.lineTo(32, 26); g.lineTo(44, 50); g.lineTo(58, 34); g.lineTo(56, 70); g.closePath(); g.fill(); g.stroke();
      g.fillStyle = '#e0444f'; g.beginPath(); g.arc(32, 58, 5, 0, 7); g.fill();
    } else { g.lineWidth = 10; g.strokeStyle = '#4a2a17'; g.strokeText(ch, 32, 52); g.fillStyle = ch === '?' ? '#9cff6b' : '#ffd23f'; g.fillText(ch, 32, 52); }
    tex.needsUpdate = true;
  };
  return sp;
}
function makeCrown() {
  const g = new THREE.Group(), gold = toon('#ffcc33', { emissive: '#4a2a00' }), gem = toon('#e0444f', { emissive: '#400' });
  const band = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.46, 0.22, 16, 1, true)); band.material = gold.std;
  band.position.y = 1.05; registerMesh(band, gold); g.add(band);
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    const sp = new THREE.Mesh(new THREE.ConeGeometry(0.1, 0.26, 4)); sp.position.set(Math.cos(a) * 0.47, 1.27, Math.sin(a) * 0.47); registerMesh(sp, gold); g.add(sp);
  }
  const j = new THREE.Mesh(new THREE.OctahedronGeometry(0.1)); j.position.set(0, 1.07, 0.5); registerMesh(j, gem); g.add(j);
  return g;
}
function buildNpcs() {
  const defs = [
    { id: 'bertha', name: 'Bertha the Innkeeper', model: 'barbarian', x: -7.2 * VS, z: -11 * VS, hide: [] },
    { id: 'rowan', name: 'Captain Rowan', model: 'knight', x: 12 * VS, z: -18 * VS, hide: [] },
    { id: 'fenwick', name: 'Old Fenwick', model: 'mage', x: LAKE.x - LAKE.r - 2.5, z: LAKE.z + 4, hide: [] }, // v88: on the (bigger) lake's west shore
    { id: 'marta', name: 'Marta the Baker', model: 'barbarian', x: 7.5 * VS, z: 10.2 * VS, hide: [], shop: 'food', tint: '#bfe3ff' },
    { id: 'pip', name: 'Pip of the Request Board', model: 'archer', x: -9.5 * VS, z: 11.5 * VS, hide: [], board: true, tint: '#ffd8a0' },
    { id: 'brom', name: 'Brom the Blacksmith', model: 'barbarian', x: 5.5 * VS, z: -19.8 * VS, hide: [], shop: 'melee', tint: '#ffb38a' },
    { id: 'wisteria', name: 'Madame Wisteria, spell seller', model: 'mage', x: 18.4 * VS, z: -21.6 * VS, hide: [], shop: 'magic', tint: '#f0b0ff' },
    { id: 'orrin', name: 'Master Orrin, Point Allocation', model: 'knight', x: 22.6 * VS, z: -18.2 * VS, hide: ['Knight_Helmet'], alloc: true, tint: '#ffe08a' },
    { id: 'hazel', name: 'Hazel the Fletcher', model: 'heroine', x: -22 * VS, z: 10.5 * VS, hide: [], shop: 'ranged', tint: '#d8f0a0' },
    { id: 'king', name: 'King Jerrold', model: 'knight', x: INTERIORS.castle.king.x, z: INTERIORS.castle.king.z, hide: ['Knight_Helmet'], king: true, tint: '#b98cff', inside: 'castle' },
    ...INTERIORS.castle.guards.map(([x, z], i) => ({ id: `guard${i}`, name: 'Royal Guard', model: 'knight', x, z, hide: [], inside: 'castle', tint: '#8fb8ff',
      lines: ['Long live King Jerrold!', 'The King grants a new calling to any hero who asks.', 'Mind the carpet. The King had it cleaned this morning.'] })),
    { id: 'giles', name: 'Farmer Giles', model: 'barbarian', x: ZONES.meadow.x + 3, z: ZONES.meadow.z + 5, hide: [], tint: '#d8c070' },
    { id: 'pip', name: 'Granny Pip', model: 'mage', x: ZONES.meadow.x - 6, z: ZONES.meadow.z + 1, hide: [], tint: '#ffc0d8',
      lines: ['Back in my day, skeletons said please before they stabbed you.', 'Have you tried my apple pie? Marta in the village sells it. I taught her!', 'The windmill squeaks a little song at night. Listen closely.'] },
    { id: 'crier', name: 'Bertram the Town Crier', model: 'knight', x: -6 * VS, z: 5 * VS, hide: ['Knight_Helmet'], tint: '#ffd08a',
      lines: ['Hear ye! Four lands lie beyond the woods: Glimmerwood to the east, Grumble Crags to the west, Honeymeadow to the south and Haunted Hollow to the north!', 'Hear ye! Each land has a fearsome boss. Watch for the red glow on the ground and get out of the way!', 'Hear ye! Hold Shift to sprint, press C (or tap any direction twice) to dash in any direction, J or click to attack, hold K for a charged attack, and M for the map. Hear ye!', 'Hear ye! Coins in the bank are safe. Coins in your pocket? Half of them fall out when you get knocked out!', 'Hear ye! Adventurers wander the valley. Talk to them or open the Crew menu to make them allies, leave them be, or make them your rivals!', 'Hear ye! Monsters have taken Thornbury, Mossbrook and Cinderholt! Defeat each town\'s tyrant to free it, and the townsfolk will send you coins.'] },
    { id: 'lumi', name: 'Lumi the Wisp-keeper', model: 'mage', x: ZONES.glimmer.x - 22, z: ZONES.glimmer.z + 8, hide: [], tint: '#9ff0ff',
      lines: ['Harold the Grotesque stole the colour from half my mushrooms. The rest glow twice as bright out of spite!', 'Glimmerwood hums at night. Can you hear it? No? Try humming back.'] },
    { id: 'dot', name: 'Prospector Dot', model: 'heroine', x: ZONES.crags.x + 23, z: ZONES.crags.z + 6, hide: [], tint: '#e8b080',
      lines: ['Bonecrusher sleeps in the middle of the Crags. Well, "sleeps". Mostly he stomps.', 'When the ground glows red, jump! I learned that one the hard way. Twice.'] },
    { id: 'mort', name: 'Gravekeeper Mort', model: 'barbarian', x: ZONES.hollow.x - 16, z: ZONES.hollow.z + 16, hide: [], tint: '#a8a8c0',
      lines: ['Captain Rattlebones keeps getting up. I keep putting him down. It is a living. Well. Sort of.', 'Do not mind the gravestones. Most of them are empty. Most.'] },
    { id: 'penny', name: 'Penny the Banker', model: 'mage', x: -3 * VS, z: 13.5 * VS, hide: [], bank: true, tint: '#ffe08a' },
    { id: 'tom', name: 'Old Tom the Barkeep', model: 'barbarian', x: INTERIORS.tavern.barkeep.x, z: INTERIORS.tavern.barkeep.z, hide: [], shop: 'food', tint: '#e8c89a', inside: 'tavern', face: 'south' },
    { id: 'captain', name: 'Captain Barnaby Gale', model: 'barbarian', x: VALLEY_DOCK.x, z: VALLEY_DOCK.z, hide: [], tint: '#5a8ad8', sail: 'frost',
      look: { skin: 'tan', eyes: 'blue', eyeStyle: 'happy', mouth: 'grin', hair: 'short', beard: 'full', hairCol: 'ginger' } },
    { id: 'captain2', name: 'Captain Barnaby Gale', model: 'barbarian', x: LANDS.frost.captain.x, z: LANDS.frost.captain.z, hide: [], tint: '#5a8ad8', sail: 'out', inside: 'frost',
      look: { skin: 'tan', eyes: 'blue', eyeStyle: 'happy', mouth: 'grin', hair: 'short', beard: 'full', hairCol: 'ginger' } },
    { id: 'elder', name: 'Elder Mittens', model: 'mage', x: LANDS.frost.elder.x, z: LANDS.frost.elder.z, hide: [], tint: '#9fd0ff', inside: 'frost',
      look: { sex: 'f', skin: 'porcelain', eyes: 'sky', eyeStyle: 'happy', mouth: 'smile', hair: 'bun', hairCol: 'snow', mark: 'rosy', hat: true } },
    // travelling merchants: one in every land village. They sell food and buy anything, gear included.
    { id: 'trader_frost', name: 'Pip the Peddler', model: 'heroine', x: LANDS.frost.village.x + 5, z: LANDS.frost.village.z - 7, hide: [], shop: 'food', tint: '#ffd0a0', inside: 'frost' },
    { id: 'trader_marsh', name: 'Moss the Merchant', model: 'barbarian', x: LANDS.marsh.village.x + 5, z: LANDS.marsh.village.z - 7, hide: [], shop: 'food', tint: '#b8e0a0', inside: 'marsh' },
    { id: 'trader_sands', name: 'Saffi the Trader', model: 'mage', x: LANDS.sands.village.x + 5, z: LANDS.sands.village.z - 7, hide: [], shop: 'food', tint: '#ffcf8a', inside: 'sands' },
    { id: 'trader_out', name: 'Wandering Wim', model: 'barbarian', x: CAMP.x + 9, z: CAMP.z - 6, hide: [], shop: 'food', tint: '#d8c0ff' },
    { id: 'frida', name: 'Frida the Frostsmith', model: 'barbarian', x: LANDS.frost.village.x - 7, z: LANDS.frost.village.z + 6, hide: [], shop: 'frost', tint: '#9fd8ff', inside: 'frost',
      look: { sex: 'f', skin: 'tan', eyes: 'sky', eyeStyle: 'sharp', mouth: 'grin', hair: 'braid', hairLen: 'long', hairCol: 'snow' } },
    { id: 'snowkid', name: 'Pip Snowdrift', model: 'heroine', x: LANDS.frost.village.x + 6, z: LANDS.frost.village.z + 5, hide: [], tint: '#ff9ab8', inside: 'frost',
      look: { sex: 'f', skin: 'peach', eyes: 'green', eyeStyle: 'round', mouth: 'grin', hair: 'twin', hairLen: 'shoulder', hairCol: 'ginger', mark: 'freckles' },
      lines: ['I built every snowman on Snowman Hills! Well, most of them. Some of them built themselves...', 'Queen Frostwhisker used to be nice, Granny says. Then she got bored of everyone being warm.', 'Watch out on the frozen pond. It is very slippy. I know from experience!'] },
    // Chapter 3: Lilypad Landing in Gobbler Marsh
    { id: 'captain3', name: 'Captain Barnaby Gale', model: 'barbarian', x: LANDS.marsh.captain.x, z: LANDS.marsh.captain.z, hide: [], tint: '#5a8ad8', sail: 'out', inside: 'marsh',
      look: { skin: 'tan', eyes: 'blue', eyeStyle: 'happy', mouth: 'grin', hair: 'short', beard: 'full', hairCol: 'ginger' } },
    { id: 'croakley', name: 'Mayor Croakley', model: 'barbarian', x: LANDS.marsh.elder.x, z: LANDS.marsh.elder.z, hide: [], tint: '#7ac05a', inside: 'marsh',
      look: { skin: 'green', eyes: 'gold', eyeStyle: 'round', mouth: 'cat', hair: 'none', hairCol: 'green', mark: 'freckles', head: 'chibi' } },
    { id: 'bramble', name: 'Bramblewick the Bogsmith', model: 'mage', x: LANDS.marsh.village.x - 7, z: LANDS.marsh.village.z + 6, hide: [], shop: 'marsh', tint: '#8ac06a', inside: 'marsh',
      look: { sex: 'f', skin: 'tan', eyes: 'green', eyeStyle: 'sharp', mouth: 'grin', hair: 'curls', hairLen: 'shoulder', hairCol: 'green', mark: 'freckles' } },
    { id: 'tadpole', name: 'Tadpole Tim', model: 'knight', x: LANDS.marsh.village.x + 6, z: LANDS.marsh.village.z + 5, hide: [], tint: '#9ad87a', inside: 'marsh',
      look: { skin: 'green', eyes: 'brown', eyeStyle: 'happy', mouth: 'grin', hair: 'mohawk', hairCol: 'green', head: 'chibi' },
      lines: ['The Gobbler ate my wellies! Both of them! I only had them for a week!', 'If you stand really still by the Deep Pool you can hear Mireiron clinking at the bottom. Fishing it up takes ages though.', 'Bogwood trees only let strong woodcutters chop them. My grandpa says level 30. I am level 2.'] },
    // Brassbolt Sands
    { id: 'captain4', name: 'Captain Barnaby Gale', model: 'barbarian', x: LANDS.sands.captain.x, z: LANDS.sands.captain.z, hide: [], tint: '#5a8ad8', sail: 'out', inside: 'sands',
      look: { skin: 'tan', eyes: 'blue', eyeStyle: 'happy', mouth: 'grin', hair: 'short', beard: 'full', hairCol: 'ginger' } },
    // Magma Caverns (optional): a captain and a trader at Cinder Camp
    { id: 'captain5', name: 'Captain Barnaby Gale', model: 'barbarian', x: LANDS.magma.captain.x, z: LANDS.magma.captain.z, hide: [], tint: '#5a8ad8', sail: 'out', inside: 'magma',
      look: { skin: 'tan', eyes: 'blue', eyeStyle: 'happy', mouth: 'grin', hair: 'short', beard: 'full', hairCol: 'ginger' } },
    { id: 'trader_magma', name: 'Ash the Ember Trader', model: 'barbarian', x: LANDS.magma.village.x + 5, z: LANDS.magma.village.z - 7, hide: [], shop: 'food', tint: '#ff9a6a', inside: 'magma',
      look: { skin: 'bronze', eyes: 'gold', eyeStyle: 'sharp', mouth: 'grin', hair: 'mohawk', hairCol: 'ginger', beard: 'stache' } },
    { id: 'cinder', name: 'Old Cinder', model: 'mage', x: LANDS.magma.village.x - 6, z: LANDS.magma.village.z + 5, hide: [], tint: '#c86a4a', inside: 'magma',
      look: { skin: 'tan', eyes: 'red', eyeStyle: 'sleepy', mouth: 'calm', hair: 'none', beard: 'long', hairCol: 'snow', hat: true },
      lines: ['These caverns are not on any quest map, hero. Folk only come here to get rich... or get roasted.', 'The skeletons here burn forever. Their bones are hot enough to cook an egg on. Do not ask how I know.', 'Dragons nest in the Roost to the north-west. The really old ones sleep in the Molten Heart. Level 40 and up. Do not poke them.', 'Mind the lava pools. They will not kill you on the spot, but they will make you dance.'] },
    { id: 'tinkerwell', name: 'Professor Tinkerwell', model: 'mage', x: LANDS.sands.elder.x, z: LANDS.sands.elder.z, hide: [], tint: '#d8a850', inside: 'sands',
      look: { skin: 'bronze', eyes: 'sky', eyeStyle: 'round', mouth: 'grin', hair: 'none', beard: 'long', hairCol: 'snow', head: 'chibi' } },
    { id: 'gizmo', name: 'Gizmo the Gearsmith', model: 'heroine', x: LANDS.sands.village.x - 7, z: LANDS.sands.village.z + 6, hide: [], shop: 'sands', tint: '#e0a050', inside: 'sands',
      look: { sex: 'f', skin: 'ebony', eyes: 'gold', eyeStyle: 'sharp', mouth: 'grin', hair: 'pony', hairLen: 'long', hairCol: 'ginger', mark: 'paint' } },
    { id: 'cogsworth', name: 'Cogsworth, Voice of the Sphinx', model: 'skel_mage', x: LANDS.sands.zones.sphinx.x, z: LANDS.sands.zones.sphinx.z + 2, hide: [], tint: '#e0b058', inside: 'sands' },
    { id: 'dunstan', name: 'Dusty Dunstan', model: 'barbarian', x: LANDS.sands.village.x + 6, z: LANDS.sands.village.z + 5, hide: [], tint: '#e8c890', inside: 'sands',
      look: { skin: 'honey', eyes: 'brown', eyeStyle: 'sleepy', mouth: 'smile', hair: 'shag', hairCol: 'blonde', beard: 'stache', head: 'chibi' },
      lines: ['Sunstone only goes soft in daylight. Mine it at night and you will just bonk your pickaxe. Mining 40, mind.', 'Desert palms are as tough as old boots. You need Woodcutting 40 to chop one.', 'I once sold the Colossus a hat. It did not say thank you. It did not say anything. It is a statue.'] },
  ];
  for (const d of defs) makeNpc(d);
}
function makeNpc(d) {
  {
    const look = d.look ? { ...NPC_BASE, ...d.look } : NPC_LOOKS[d.id] || NPC_LOOKS[d.id.replace(/\d+$/, '')];
    const hide = [...d.hide];
    if (look && !look.hat) hide.push('Barbarian_Hat', 'Mage_Hat', 'Knight_Helmet');
    const a = new Actor(G[d.model], { hide, scale: 1.3 });
    if (look) dressNpc(a, look);
    if (look && SB_MODELS.has(d.model) && a.headInfo) a.sbSpec = sbSpecNpc(d.model, d.tint, look);
    a.root.position.set(d.x, 0, d.z);
    if (d.inside) a.root.rotation.y = 0; else a.face(0, 0);
    a.play(d.id === 'fenwick' ? 'Spellcasting' : 'Idle');
    if (d.id === 'fenwick') a.mixer.timeScale = 0.4;
    if (d.king) a.root.traverse((o) => { if (o.isBone && o.name === 'head') o.add(makeCrown()); });
    if (d.tint) a.root.traverse((o) => {
      if (!o.isMesh || !/_(Body|Cape)$/.test(o.name)) return;
      if (/_Cape$/.test(o.name) && !d.king) return;
      const m = { std: o.userData.mats.std.clone(), toon: o.userData.mats.toon.clone() };
      m.toon.onBeforeCompile = o.userData.mats.toon.onBeforeCompile;
      m.std.color.set(d.tint); m.toon.color.set(d.tint); registerMesh(o, m);
    });
    const m = markerSprite(); m.position.set(d.x, 4.6, d.z); scene.add(m);
    colliders.push({ x: d.x, z: d.z, r: 0.9 });
    if (d.shop && !d.inside && d.id !== 'trader_out') shopBoard(d);
    const n = { ...d, look, actor: a, marker: m, reach: 3.2, accent: d.king ? '#e0a21c' : d.shop ? '#e8743a' : d.bank ? '#d9a21c' : d.lines ? '#3a9ad9' : '#8f62d8' };
    npcs.push(n);
    return n;
  }
}
// Each villager gets a hand-made look in the same chibi style as the hero: big head, painted face, hair.
const NPC_LOOKS = (() => {
  const base = { skin: 'peach', eyes: 'brown', eyeStyle: 'round', mouth: 'smile', mark: 'none', hair: 'short', hairLen: 'short', hairCol: 'chestnut', ears: 'human', head: 'big', beard: 'none', hat: false, sex: 'm' };
  const L = (o) => ({ ...base, ...o });
  return {
    bertha: L({ sex: 'f', skin: 'honey', eyes: 'green', eyeStyle: 'happy', mouth: 'grin', hair: 'bun', hairCol: 'ginger', mark: 'rosy' }),
    rowan: L({ skin: 'tan', eyes: 'blue', eyeStyle: 'sharp', mouth: 'calm', hair: 'swept', hairCol: 'black', mark: 'scar', beard: 'stache' }),
    fenwick: L({ skin: 'porcelain', eyes: 'grey', eyeStyle: 'sleepy', mouth: 'calm', hair: 'none', hairCol: 'snow', beard: 'wizard', hat: true }),
    marta: L({ sex: 'f', skin: 'porcelain', eyes: 'sky', eyeStyle: 'happy', mouth: 'grin', hair: 'twin', hairLen: 'shoulder', hairCol: 'blonde', mark: 'freckles' }),
    brom: L({ skin: 'bronze', eyes: 'gold', eyeStyle: 'sharp', mouth: 'grin', hair: 'none', hairCol: 'ginger', beard: 'full', hat: true }),
    wisteria: L({ sex: 'f', skin: 'peach', eyes: 'violet', eyeStyle: 'sleepy', mouth: 'cat', hair: 'hime', hairLen: 'long', hairCol: 'pink', mark: 'star', hat: true }),
    orrin: L({ skin: 'bronze', eyes: 'gold', eyeStyle: 'sharp', mouth: 'calm', hair: 'swept', hairCol: 'snow', beard: 'full' }),
    hazel: L({ sex: 'f', skin: 'tan', eyes: 'hazel', eyeStyle: 'round', mouth: 'smile', hair: 'long', hairLen: 'long', hairCol: 'green', mark: 'freckles', ears: 'elf' }),
    king: L({ skin: 'peach', eyes: 'blue', eyeStyle: 'happy', mouth: 'grin', hair: 'curls', hairCol: 'snow', beard: 'full', head: 'chibi' }),
    guard: L({ skin: 'honey', eyes: 'brown', eyeStyle: 'sharp', mouth: 'calm', hair: 'none', beard: 'stache', hairCol: 'chestnut', hat: true }),
    giles: L({ skin: 'tan', eyes: 'brown', eyeStyle: 'happy', mouth: 'grin', hair: 'spiky', hairCol: 'chestnut', mark: 'freckles', beard: 'goatee' }),
    pip: L({ sex: 'f', skin: 'porcelain', eyes: 'blue', eyeStyle: 'sleepy', mouth: 'smile', hair: 'bun', hairCol: 'snow', mark: 'rosy', head: 'chibi' }),
    crier: L({ skin: 'peach', eyes: 'green', eyeStyle: 'round', mouth: 'grin', hair: 'curls', hairCol: 'ginger', beard: 'curly' }),
    lumi: L({ sex: 'f', skin: 'blue', eyes: 'sky', eyeStyle: 'round', mouth: 'cat', hair: 'bob', hairCol: 'snow', mark: 'star', ears: 'elf', hat: true }),
    dot: L({ sex: 'f', skin: 'bronze', eyes: 'gold', eyeStyle: 'sharp', mouth: 'fang', hair: 'short', hairCol: 'black', mark: 'paint' }),
    mort: L({ skin: 'green', eyes: 'red', eyeStyle: 'sleepy', mouth: 'calm', hair: 'mohawk', hairCol: 'black', beard: 'goatee' }),
    penny: L({ sex: 'f', skin: 'ebony', eyes: 'gold', eyeStyle: 'round', mouth: 'smile', hair: 'hime', hairLen: 'shoulder', hairCol: 'black' }),
    tom: L({ skin: 'peach', eyes: 'brown', eyeStyle: 'happy', mouth: 'grin', hair: 'none', hairCol: 'snow', beard: 'curly', head: 'chibi' }),
  };
})();
function npcLife(n, dt) {
  const a = n.actor;
  if (player && Math.hypot(a.root.position.x - player.pos.x, a.root.position.z - player.pos.z) > 55) return;
  n.marker.position.y = 4.6 + Math.sin(now * 3 + n.x) * 0.15;
  // v65: shop coins only show when you're close, so the village isn't covered in floating coins
  if (n.shop || n.bank) n.marker.material.opacity = player && Math.hypot(a.root.position.x - player.pos.x, a.root.position.z - player.pos.z) < 20 ? 1 : 0;
  if (!a.root.visible) return;
  if (!animSeen(a, dt)) return;
  headPose(a);
  faceTick(a);
  // a gentle squash-and-stretch breath, bouncier while chatting
  const chat = talking === n, hop = Math.max(0, (a.hopUntil || 0) - now);
  const k = Math.sin(now * (chat ? 7 : 2.4) + (a.breathPh || 0)) * (chat ? 0.045 : 0.022);
  a.root.scale.set(1.3 * (1 - k * 0.5), 1.3 * (1 + k), 1.3 * (1 - k * 0.5));
  a.root.position.y = hop > 0 ? Math.sin((1 - hop / 0.35) * Math.PI) * 0.45 : 0;
  // turn to look at the hero when they come close
  if (player && (n.inside || 'out') === where) {
    const dx = player.pos.x - n.x, dz = player.pos.z - n.z, d = Math.hypot(dx, dz);
    if (d < 7 || chat) {
      const want = Math.atan2(dx, dz); let diff = want - a.root.rotation.y; diff = Math.atan2(Math.sin(diff), Math.cos(diff));
      a.root.rotation.y += diff * Math.min(1, dt * 5);
      if (!n.greeted && d < 5) { n.greeted = true; a.hopUntil = now + 0.35; if (!n.shop && !chat) a.play('Cheer', { once: true, fade: 0.15, speed: 1.3, onFinish: () => npcIdle(n) }); }
    } else if (d > 10) n.greeted = false;
  }
}
function dressNpc(a, L) {
  buildFace(a, L);
  if (L.hair !== 'none') {
    const col = new THREE.Color(hairOf(L)).multiplyScalar(0.72);
    const mats = hairMatsFor(`#${col.getHexString()}`);
    const g = hairGroup(L.hair, L.hairLen, mats);
    a.headInfo.bone.add(g); addInk(g);
  }
  addInk(a.root);
  a.blinkAt = Math.random() * 4; a.breathPh = Math.random() * 6;
}
const npcIdle = (n) => n.actor.play(n.id === 'fenwick' ? 'Spellcasting' : 'Idle');

// ---------- enemies ----------
for (const k of ['mud_gloop', 'boss_gobbler', 'sand_gloop']) ENEMY_TYPES[k].alias = ENEMY_TYPES.bog_slime.alias;
ENEMY_TYPES.dust_bat.alias = ENEMY_TYPES.mire_bat.alias;
// ---------- monster levels (v68, Callum: "level will determine their damage, defense, health") ----------
// Every monster and boss has a level. The level alone sets its health, hit, defense and XP; a small
// per-body shape keeps minions flimsy, warriors beefy and dragons enormous.
// Chapter 1 mobs are 1-5 and its bosses 10-20, rising every chapter; Magma Caverns sits above all of them.
const MON_LV = {
  jelly_slime: 1, skel_minion: 2, honey_slime: 3, mint_slime: 4, skel_mage: 5, hollow_bat: 6, skel_warrior: 8, gloom_shadow: 12,
  boss_rattle: 14, boss_crusher: 17, boss_gloom: 20, boss_gagron: 26,
  frost_minion: 26, frost_mage: 28, frost_warrior: 31, thaw_shadow: 33,
  boss_grumble: 40, boss_twin_a: 44, boss_twin_b: 44, boss_frost: 50,
  mire_bat: 50, mud_gloop: 52, bog_slime: 54, bog_witchling: 56, bog_knight: 59,
  boss_mire: 64, boss_sogg: 67, boss_goon: 70, boss_gobbler: 76,
  dust_bat: 80, sand_gloop: 83, clock_conjurer: 86, clock_soldier: 89,
  boss_pomp: 98, boss_colossus: 108,
};
// boss-specific shape: [health, damage]
const BOSS_SHAPE = { boss_pyrrhax: [0.8, 0.9], boss_gagron: [0.75, 0.75], boss_twin_a: [0.75, 1], boss_twin_b: [0.75, 1], boss_colossus: [1.25, 1.05], boss_gobbler: [0.95, 0.95] };
// body shape for ordinary monsters: [health, damage]
const MOB_SHAPE = { skel_minion: [0.85, 0.9], skel_warrior: [1.15, 1.1], skel_mage: [0.9, 1], slime: [1.05, 0.95], bat: [0.75, 1], dragon: [3, 1.35] };
const lvHp = (L, boss) => (boss ? 1300 * Math.pow(L / 12, 2.15) : 28 + 7 * L + 0.62 * L * L);
const lvHit = (L, boss) => (boss ? 22 * Math.pow(L / 12, 1.3) : 5 + 0.6 * L + 0.045 * L * L);
const lvXp = (L, boss) => (boss ? 900 * Math.pow(L / 12, 2.2) : 10 + 4 * L + 0.2 * L * L);
// defense: each point takes about 1% off every hit it receives (level 40 shrugs off about a sixth)
const lvDef = (L) => Math.round(L * 0.5);
// v80: monster levels use the new, longer scale. Stats come from the old formulas at the matching old level,
// scaled by how much stronger (or tougher) a typical hero at that level is under the new stat rules, then
// made a touch harder (LV_HARD). Typical hero: a third of free points each in Attack, Defense and Health,
// and the armour of that part of the story.
const LV_HARD = 1.1;
const gearAt = (o) => (o < 10 ? 4 : o < 18 ? 8 : o < 30 ? 21 : o < 44 ? 34 : o < 60 ? 51 : 75);
function heroRatio(N) {
  const o = invMap(N), oS = o + (2 * (o - 1)) / 3, nS = N + (N - 1), g = gearAt(o);
  const dmg = ((1 + 0.1 * N) * (1 + 0.01 * (N - 1))) / (1 + 0.1 * oS); // typical hero: a third of its points in Attack
  const ehpOld = (50 + 6 * oS) * (1 + 0.1 * (oS + g)), ehpNew = (50 + 6 * nS) / (1 - blockPct(nS + g, N));
  return [dmg, ehpNew / ehpOld, o];
}
function setLevel(T, L, sh = T.shape || [1, 1]) {
  T.lv = L; T.shape = sh;
  const [rD, rE, o] = heroRatio(L);
  T.hp = Math.round(lvHp(o, T.boss) * sh[0] * rD * LV_HARD);
  // v80.1 (playtest): monsters hit at least as hard as before the rework, and bosses 30% harder than that
  T.maxHit = Math.max(1, Math.round(lvHit(o, T.boss) * sh[1] * (T.boss ? Math.max(rE, 1) * 1.3 : Math.max(rE, 0.85)) * LV_HARD));
  T.xp = Math.round(lvXp(o, T.boss) * (sh[2] || 1));
  T.def = lvDef(o);
}
function farMult(w, x, z) {
  const c = w === 'out' || !LANDS[w] ? { x: 0, z: 0 } : LANDS[w].village;
  if (!c || (w !== 'out' && !LANDS[w])) return 1;
  const d = Math.hypot(x - c.x, z - c.z);
  return 1 + Math.min(0.8, Math.max(0, (d - 35) / 110));
}
// Boss hits always matter: at least a share of your max health (after your defence), however strong you are.
// v80.1: the least a boss hit can do is 5% of your max health (before your Defense or Magic), so armour still matters
const BOSS_FLOOR = 0.05;
function bossDmg(e, k = 1) {
  const g = gapIn(e) * enrageMult(e);
  if (!e.T.boss) return Math.max(1, Math.round(e.T.maxHit * k * g));
  return Math.max(Math.round(e.T.maxHit * k * g), Math.round(maxHp() * BOSS_FLOOR * k * g * (isMagicFoe(e) ? magDiv() : defDiv())));
}
function toughen(T, k) {
  if (T.world || T.toughened) return; T.toughened = true;
  const L = T.lv || MON_LV[k];
  if (L) { setLevel(T, L, T.boss ? (BOSS_SHAPE[k] || T.shape || [1, 1]) : (T.shape || MOB_SHAPE[T.model || k] || [1, 1])); return; }
  // anything without a level yet: guess one from its strength so it still shows a sensible number
  T.lv = Math.max(1, Math.round(fwdMap(T.boss ? 12 * Math.pow(T.hp * 4.5 / 1300, 1 / 2.15) : Math.sqrt(T.hp * 2.9 / 0.62) * 0.8)));
  setLevel(T, T.lv, T.boss ? [1, 1] : (MOB_SHAPE[T.model || k] || [1, 1]));
}
// Valley critters: round, goofy monsters alongside the skeletons (Quaternius CC0 slime and bat)
Object.assign(ENEMY_TYPES, {
  jelly_slime: { name: 'Jelly Slime', model: 'slime', hp: 14, maxHit: 3, xp: 18, scale: 0.6, noBones: true, poof: true, tintAll: '#ff8ac8', mass: 0.9, coins: [3, 10], alias: ENEMY_TYPES.bog_slime.alias },
  honey_slime: { name: 'Honey Slime', model: 'slime', hp: 20, maxHit: 4, xp: 24, scale: 0.7, noBones: true, poof: true, tintAll: '#ffc83a', mass: 1, coins: [4, 12], alias: ENEMY_TYPES.bog_slime.alias },
  mint_slime: { name: 'Mint Slime', model: 'slime', hp: 22, maxHit: 4, xp: 26, scale: 0.7, noBones: true, poof: true, tintAll: '#7fe8c8', mass: 1, coins: [4, 12], alias: ENEMY_TYPES.bog_slime.alias },
  hollow_bat: { name: 'Hollow Bat', model: 'bat', hp: 16, maxHit: 4, xp: 24, scale: 0.6, noBones: true, poof: true, fly: 1.5, mass: 0.6, tintAll: '#8a6ac8', coins: [4, 12], alias: ENEMY_TYPES.mire_bat.alias },
});
// v68: Magma Caverns. Flaming skeletons everywhere, and dragons: high-level, very hard, very rewarding.
Object.assign(ENEMY_TYPES, {
  flame_minion: { name: 'Flaming Skeleton', model: 'skel_minion', hp: 1, maxHit: 1, xp: 1, weapon: 'Skeleton_Blade', tint: '#5a4440', inside: 'magma', coins: [110, 200], flame: true, noBones: true },
  flame_mage: { name: 'Cinder Caster', model: 'skel_mage', hp: 1, maxHit: 1, xp: 1, weapon: 'Skeleton_Staff', ranged: true, tint: '#6a3a30', inside: 'magma', coins: [130, 230], flame: true, noBones: true },
  flame_warrior: { name: 'Blazebone Warrior', model: 'skel_warrior', hp: 1, maxHit: 1, xp: 1, weapon: 'Skeleton_Blade', tint: '#4a3634', inside: 'magma', coins: [150, 260], flame: true, noBones: true, scale: 1.45 },
  flame_knight: { name: 'Inferno Knight', model: 'skel_warrior', hp: 1, maxHit: 1, xp: 1, weapon: 'axe_2handed', tint: '#2e2424', inside: 'magma', coins: [200, 340], flame: true, noBones: true, scale: 1.7, mass: 2.5 },
  magma_drake: { name: 'Magma Drake', model: 'drake', hp: 1, maxHit: 1, xp: 1, dragon: true, scale: 1.5, drake: 'magma', inside: 'magma', coins: [700, 1100], noBones: true, mass: 10 },
  // the lord of the caverns: an ancient ash-black dragon sleeping in the Molten Heart. Optional, and brutal.
  boss_pyrrhax: { name: 'Pyrrhax the Ashen', title: 'Lord of the Magma Caverns', model: 'drake', hp: 1, maxHit: 1, xp: 1, boss: true, dragon: true, scale: 3.0, drake: 'pyrrhax', inside: 'magma', coins: [6000, 9000], drop: 'dragon_heart', noBones: true, mass: 40 },
  elder_dragon: { name: 'Elder Flame Dragon', model: 'drake', hp: 1, maxHit: 1, xp: 1, dragon: true, scale: 2.0, drake: 'elder', inside: 'magma', coins: [1600, 2600], noBones: true, mass: 16, shape: [4.2, 1.5, 1.6] },
});
Object.assign(MON_LV, { boss_pyrrhax: 140, flame_minion: 110, flame_mage: 113, flame_warrior: 117, flame_knight: 122, magma_drake: 128, elder_dragon: 135 });
MOB_SHAPE.dragon = [3, 1.35, 1.3];
for (const [k, T] of Object.entries(ENEMY_TYPES)) toughen(T, k);
// v69: the big dragons use a proper four-legged, winged dragon (Mesh2Motion, CC0) with walk, roar and fire-breath animations
const DRAKE_ALIAS = { Idle: 'Idle', Idle_Combat: 'Idle', Running_A: 'Walk', Walking_A: 'Walk', Hit_A: 'Hurt', Death_A: 'Death', '1H_Melee_Attack_Chop': 'Attack', '2H_Melee_Attack_Chop': 'Attack', '2H_Melee_Attack_Spin': 'Attack', Spellcast_Shoot: 'Fire_Breath', Spellcasting: 'Roar', Cheer: 'Roar' };
// Each big dragon gets its own painted skin, and chibi proportions: a bigger head and shorter wings and tail.
const drakeTex = {};
function drakeLook(e, skin) {
  if (!drakeTex[skin]) { const t = new THREE.TextureLoader().load(`tex/drake_${skin}.png`); t.flipY = false; t.colorSpace = THREE.SRGBColorSpace; drakeTex[skin] = t; }
  e.root.traverse((o) => {
    if (o.isMesh && o.userData.mats) { const m = { std: o.userData.mats.std.clone(), toon: o.userData.mats.toon.clone() }; m.toon.onBeforeCompile = o.userData.mats.toon.onBeforeCompile; m.std.map = m.toon.map = drakeTex[skin]; registerMesh(o, m); }
    if (!o.isBone) return;
    if (o.name === 'head') o.scale.setScalar(1.65);
    else if (o.name === 'wing_1_l' || o.name === 'wing_1_r') o.scale.setScalar(0.78);
    else if (o.name === 'tail_1') o.scale.setScalar(0.8);
    else if (o.name === 'horn_base_l' || o.name === 'horn_base_r') o.scale.setScalar(1.35);
  });
}
// v83: a big painted rune circle that turns slowly under every boss, glowing in the boss's colour
let bossRuneTex = null;
function bossRuneTexture() {
  if (bossRuneTex) return bossRuneTex;
  const c = document.createElement('canvas'); c.width = c.height = 512; const x = c.getContext('2d');
  x.translate(256, 256); x.strokeStyle = '#fff'; x.fillStyle = '#fff'; x.lineCap = 'round';
  const ring = (r, w) => { x.lineWidth = w; x.beginPath(); x.arc(0, 0, r, 0, Math.PI * 2); x.stroke(); };
  ring(244, 7); ring(222, 3); ring(150, 4); ring(132, 2);
  // little runes round the band
  x.font = 'bold 30px serif'; x.textAlign = 'center'; x.textBaseline = 'middle';
  const glyphs = 'ᚠᚢᚦᚨᚱᚲᚷᚹᚺᚾᛁᛃᛇᛈᛉᛊᛏᛒᛖᛗᛚᛜᛞᛟ';
  for (let i = 0; i < 24; i++) { x.save(); x.rotate((i / 24) * Math.PI * 2); x.fillText(glyphs[i], 0, -186); x.restore(); }
  // a six-pointed star inside
  x.lineWidth = 4;
  for (const off of [0, Math.PI / 3]) { x.beginPath(); for (let i = 0; i <= 3; i++) { const a = off + (i / 3) * Math.PI * 2 - Math.PI / 2; x[i ? 'lineTo' : 'moveTo'](Math.cos(a) * 132, Math.sin(a) * 132); } x.stroke(); }
  for (let i = 0; i < 6; i++) { const a = (i / 6) * Math.PI * 2; x.beginPath(); x.arc(Math.cos(a) * 222, Math.sin(a) * 222, 10, 0, Math.PI * 2); x.fill(); }
  bossRuneTex = new THREE.CanvasTexture(c); bossRuneTex.colorSpace = THREE.SRGBColorSpace; bossRuneTex.anisotropy = 4;
  return bossRuneTex;
}
function bossRune(e) {
  const col = e.T.runeCol || (e.T.dragon ? '#ff7a2a' : '#a060ff');
  const r = (e.T.boss && e.T.scale ? Math.min(3, e.T.scale) : 1.6) * 2.2;
  const m = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ map: bossRuneTexture(), color: col, transparent: true, opacity: 0.8, depthWrite: false, fog: false }));
  m.rotation.x = -Math.PI / 2; m.position.y = 0.07; m.layers.set(1); m.renderOrder = 2;
  m.onBeforeRender = () => { m.rotation.z = performance.now() * 0.00025; m.material.opacity = 0.68 + Math.sin(performance.now() * 0.002) * 0.14; };
  // the circle is the same size on the ground whatever the boss's own scale
  const s = r / Math.max(0.01, e.root.scale.x); m.scale.set(s, s, s);
  e.root.add(m); e.rune = m;
}
const nidHash = (s) => { let h = 7; for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0; return h; };
function spawnEnemy(k, x, z) {
  const T = ENEMY_TYPES[k];
  const e = new Actor(G[T.model || k], { scale: T.scale || 1.3, hide: T.hide || [] });
  if (T.weapon) { const w = lib[T.weapon].clone(true); stylize(w); e.attach(w); }
  if (T.alias) e.alias = T.alias;
  if (T.drake) drakeLook(e, T.drake);
  if (T.tintAll) e.root.traverse((o) => { if (o.isMesh && !/Eye/i.test((o.userData.mats && o.userData.mats.std.name) || (o.material && o.material.name) || '')) tinted(o, T.tintAll); });
  if (T.dragon) e.alias = T.model === 'drake' ? DRAKE_ALIAS : { Idle: 'Flying_Idle', Idle_Combat: 'Flying_Idle', Running_A: 'Fast_Flying', Walking_A: 'Flying_Idle', Hit_A: 'HitReact', Death_A: 'Death', '1H_Melee_Attack_Chop': 'Headbutt', Spellcast_Shoot: 'Punch', Spellcasting: 'Yes', '2H_Melee_Attack_Chop': 'Punch' };
  e.inside = T.inside || 'out';
  e.type = k; e.T = T; e.home = new THREE.Vector2(x, z);
  e.nid = `${k}@${x.toFixed(1)},${z.toFixed(1)}`; // the same on every player's screen, so hits can be shared
  // monsters far from the land's village are naturally fiercer (up to +80% health and damage, and better rewards)
  // v68: they are a few levels higher (up to +6), which raises everything else with it
  const far = farMult(e.inside, x, z), extra = Math.round((far - 1) * 8);
  if (!T.boss && !T.town && !T.world && T.lv && extra >= 1) {
    e.T = { ...T, coins: T.coins ? T.coins.map((c) => Math.round(c * (1 + extra * 0.15))) : T.coins, name: extra >= 2 ? `Fierce ${T.name}` : T.name };
    setLevel(e.T, T.lv + extra);
  }
  // v68.2: now and then a Champion: a few levels higher, tougher, glowing gold, with much better rewards.
  // Which monsters are Champions comes from their spot on the map, so every player sees the same ones.
  if (!T.boss && !T.town && !T.world && !T.dragon && e.T.lv && nidHash(e.nid) % 100 < 6) {
    const B = e.T; e.T = { ...B, elite: true, name: `Champion ${B.name.replace(/^Fierce /, '')}`, coins: B.coins ? B.coins.map((c) => c * 3) : [20, 60] };
    setLevel(e.T, B.lv + 5); e.T.hp = Math.round(e.T.hp * 1.5); e.T.xp *= 2;
    // v71: every Champion has one trick of its own (the same one for every player)
    const AF = CHAMP_AFFIX[Math.floor(nidHash(e.nid) / 100) % CHAMP_AFFIX.length];
    e.T.affix = AF.k; e.T.affixName = AF.name; if (AF.k === 'swift') e.T.fast = 1.35;
  }
  e.root.position.set(x, 0, z); e.root.rotation.y = rng() * 6;
  e.hp = e.T.hp; e.state = 'idle'; e.timer = rng() * 3; e.target = new THREE.Vector2(); e.nextHit = 0; e.swings = 0;
  e.play('Idle');
  if ((T.boss || T.tint) && !T.tintAll) e.root.traverse((o) => { if (o.isMesh && (T.town && !T.boss ? /Body/ : T.look ? (T.hide ? /Body|Arm|Leg|Cape/ : /Body/) : /Body|Head/).test(o.name)) tinted(o, T.tint || (k === 'boss_gloom' ? '#c8a8ff' : k === 'boss_crusher' ? '#ffd0a0' : '#c0ffc8')); });
  if (T.boss) { addSilhouette(e.root, '#ff8a9a'); bossRune(e); }
  if (e.T.elite) {
    addSilhouette(e.root, '#ffd23f'); e.root.scale.multiplyScalar(1.15);
    // a slowly turning golden ring at a Champion's feet, so you can spot one across a field
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.75, 0.95, 32), new THREE.MeshBasicMaterial({ color: '#ffd23f', transparent: true, opacity: 0.7, depthWrite: false, fog: false, side: THREE.DoubleSide }));
    ring.rotation.x = -Math.PI / 2; ring.position.y = 0.06; ring.layers.set(1); e.root.add(ring);
    affixFx(e);
  }
  if ((T.model || k).startsWith('skel')) skeletonize(e, T);
  if (T.flame) flameUp(e);
  if (T.look) { const hat = e.root.getObjectByName('Mage_Hat'); if (hat) hat.visible = false; const helm = !T.look.hat && e.root.getObjectByName('Knight_Helmet'); if (helm) helm.visible = false; dressNpc(e, { ...NPC_BASE, ...T.look }); if (k === 'boss_frost') e.root.traverse((o) => { if (o.isBone && o.name === 'head') { const c = makeCrown(); c.traverse((m) => { if (m.isMesh) registerMesh(m, toon('#bfefff')); }); o.add(c); } }); }
  if (!T.boss) { const bar = document.createElement('div'); bar.className = 'hpbar'; bar.hidden = true; bar.innerHTML = '<i></i>'; document.body.appendChild(bar); e.bar = bar; }
  if (!T.boss && e.T.lv) { const t = document.createElement('div'); t.className = 'lvtag'; t.hidden = true; document.body.appendChild(t); e.lvTag = t; }
  else e.bar = { hidden: true, style: {}, firstChild: { style: {} } };
  e.flashMats = [];
  e.root.traverse((o) => {
    if (!o.isMesh || !o.userData.mats || o.userData.isSil || Array.isArray(o.userData.mats.toon)) return;
    const m = { std: o.userData.mats.std.clone(), toon: o.userData.mats.toon.clone() };
    m.toon.onBeforeCompile = o.userData.mats.toon.onBeforeCompile;
    registerMesh(o, m); e.flashMats.push(m.std, m.toon);
    // a painted suit of armour (Pompington's stolen battle-suit): recolour the body and limbs like the hero's outfit
    if (T.suit && /_(Body|ArmLeft|ArmRight|LegLeft|LegRight)$/.test(o.name)) for (const x of [m.std, m.toon]) { colourise(x, 0.9); x.color.set(T.suit); x.needsUpdate = true; }
  });
  // heavier enemies barely budge: minions fly, warriors stagger, bosses rock on their heels
  e.mass = T.mass || (T.dragon ? 16 : T.boss ? 7 : k === 'skel_minion' ? 0.8 : k === 'skel_warrior' ? 1.3 : 1);
  e.kb = new THREE.Vector2(); e.vy = 0; e.lift = 0; e.staggerUntil = 0; e.flashT = 0;
  enemies.push(e);
  return e;
}

// v68: flaming skeletons wear a crown of fire on their skulls that flickers as they move
// a teardrop of fire (lathe-turned), drawn in three soft additive layers that flicker out of step
const flameGeo = (() => { const pts = []; for (let i = 0; i <= 10; i++) { const t = i / 10; pts.push(new THREE.Vector2(Math.sin(Math.PI * Math.pow(t, 0.7)) * 0.55 * (1 - t * 0.35), t * 1.8)); } return new THREE.LatheGeometry(pts, 10); })();
const flameMat = (c, o) => new THREE.MeshBasicMaterial({ color: c, transparent: true, opacity: o, blending: THREE.AdditiveBlending, depthWrite: false, fog: false });
const flameMats = [flameMat('#ff3a0a', 0.55), flameMat('#ff8a1a', 0.6), flameMat('#ffe07a', 0.75)];
function flameUp(e) {
  let head = null; e.root.traverse((o) => { if (!head && o.isBone && o.name === 'head') head = o; });
  if (!head) return;
  const box = skullBoxes[e.T.model || e.type], sz = box ? box.getSize(new THREE.Vector3()) : new THREE.Vector3(0.8, 0.8, 0.8);
  const g = new THREE.Group(); g.position.set(0, (box ? box.max.y : 0.8) - sz.y * 0.35, (box ? (box.min.z + box.max.z) / 2 : 0) - sz.z * 0.05);
  const W = sz.x, parts = [];
  for (const [i, sc, h, ox] of [[0, 1.0, 0.6, 0], [1, 0.72, 0.5, 0.12], [2, 0.42, 0.34, -0.06]]) {
    const m = new THREE.Mesh(flameGeo, flameMats[i]); m.layers.set(1); m.renderOrder = 5 + i;
    m.scale.set(W * sc, W * h, W * sc); m.position.x = W * ox; g.add(m); parts.push([m, h, i * 1.7]);
  }
  // a little tongue of flame that flicks off to one side
  const tongue = new THREE.Mesh(flameGeo, flameMats[1]); tongue.layers.set(1); tongue.scale.set(W * 0.3, W * 0.4, W * 0.3); tongue.position.set(-W * 0.28, W * 0.15, 0); tongue.rotation.z = 0.5; g.add(tongue);
  const ph = rng() * 6;
  parts[0][0].onBeforeRender = () => {
    for (const [m, h, o] of parts) m.scale.y = W * h * (1 + Math.sin(now * 11 + ph + o) * 0.14 + Math.sin(now * 6.3 + ph + o * 2) * 0.1);
    tongue.scale.y = W * 0.4 * (0.6 + 0.4 * Math.abs(Math.sin(now * 5 + ph)));
    g.rotation.y = now * 2 + ph; g.rotation.z = Math.sin(now * 3 + ph) * 0.08;
  };
  head.add(g); e.flame = g;
}
// lava pools burn (a little, often); the lava itself slowly pulses
let lavaHurtAt = 0;
function magmaTick(dt) {
  if (MAGMA_FX.lava) for (const m of [MAGMA_FX.lava.std, MAGMA_FX.lava.toon]) m.emissiveIntensity = 0.85 + Math.sin(now * 1.6) * 0.15;
  if (!player || player.dead || fading || player.pos.y > 0.4) return;
  const pool = (LANDS.magma.lava || []).find((p) => Math.hypot(player.pos.x - p.x, player.pos.z - p.z) < p.r);
  if (pool && now > lavaHurtAt) {
    lavaHurtAt = now + 0.6;
    hurtPlayer(Math.max(1, Math.round(maxHp() * 0.06 * defDiv())));
    burst(player.pos.clone().setY(0.4), '#ff7a2a', 10, 3);
    if (rng() < 0.35) floatText(player.pos.clone().setY(3.4), 'HOT! Lava!', 'miss');
  }
  // the flaming skeletons shed a few embers
  if (rng() < 0.3) { const e = enemies[Math.floor(rng() * enemies.length)]; if (e && e.flame && e.hp > 0 && e.inside === 'magma' && e.root.visible && Math.hypot(e.pos.x - player.pos.x, e.pos.z - player.pos.z) < 30) burst(e.pos.clone().setY(2.6 * (e.T.scale || 1.3) / 1.3), '#ff8a3a', 2, 1.2); }
}
// Skeletons get cool bone-white skulls and glowing eyes, so they never read as bald villagers.
const skullBoxes = {}, eyeGeo = new THREE.SphereGeometry(1, 10, 8);
function skeletonize(e, T) {
  const model = T.model || e.type;
  if (!T.boss && !T.tint) e.root.traverse((o) => { if (o.isMesh && /Head|Body/.test(o.name)) tinted(o, '#d4e0ff'); });
  else if (T.flame) e.root.traverse((o) => { if (o.isMesh && /Head/.test(o.name)) tinted(o, '#4a3a38'); }); // charred skulls
  else if (!T.boss) e.root.traverse((o) => { if (o.isMesh && /Head/.test(o.name)) tinted(o, '#d4e0ff'); });
  if (!(model in skullBoxes)) { const tmp = SkeletonUtils.clone(G[model].scene); skullBoxes[model] = measureHead(tmp); }
  const box = skullBoxes[model];
  let bone = null; e.root.traverse((o) => { if (!bone && o.isBone && o.name === 'head') bone = o; });
  if (!box || !bone) return;
  const sz = box.getSize(new THREE.Vector3()), col = T.flame ? '#ffb83a' : T.boss || T.town ? '#ff5a3a' : '#7ff6ff';
  const mat = new THREE.MeshBasicMaterial({ color: col, fog: false });
  for (const sx of [-1, 1]) {
    const m = new THREE.Mesh(eyeGeo, mat); m.layers.set(1);
    m.position.set((box.min.x + box.max.x) / 2 + sx * sz.x * 0.19, box.min.y + sz.y * 0.42, box.max.z - sz.z * 0.1);
    m.scale.setScalar(sz.x * 0.075); bone.add(m);
  }
}
function buildEnemies() {
  for (const [k, dx, dz] of [['skel_warrior', -3, -4], ['skel_minion', -6, 3], ['skel_mage', 2, 6], ['skel_minion', 5, -1], ['skel_minion', -1, 9]]) spawnEnemy(k, CAMP.x + dx, CAMP.z + dz);
  const ring = (Z, list, r) => list.forEach((k, i) => { const a = (i / list.length) * Math.PI * 2 + 0.4; spawnEnemy(k, Z.x + Math.cos(a) * r, Z.z + Math.sin(a) * r); });
  ring(ZONES.crags, ['skel_warrior', 'skel_minion', 'skel_warrior', 'skel_minion'], 34);
  ring(ZONES.glimmer, ['skel_mage', 'mint_slime', 'skel_mage', 'mint_slime', 'jelly_slime'], 35);
  ring(ZONES.hollow, ['skel_minion', 'hollow_bat', 'skel_warrior', 'hollow_bat', 'skel_mage', 'hollow_bat'], 31);
  ring(ZONES.meadow, ['honey_slime', 'jelly_slime', 'honey_slime', 'jelly_slime', 'honey_slime'], 18);
  // a few soft starter critters on the roads near the village
  for (const [x, z] of [[30, 34], [-34, 40], [44, -30]]) spawnEnemy('jelly_slime', x, z);
  spawnEnemy('boss_crusher', ZONES.crags.x, ZONES.crags.z);
  spawnEnemy('boss_gloom', ZONES.glimmer.x + 4, ZONES.glimmer.z);
  spawnEnemy('boss_rattle', ZONES.hollow.x, ZONES.hollow.z + 2);
  spawnEnemy('boss_gagron', INTERIORS.cave.lair.x, INTERIORS.cave.lair.z);
  buildTownMonsters();
  const FZs = LANDS.frost.zones;
  // v78: land packs spread out more (1.5x the old spacing) so they have room to roam
  const fring = (Z, list, r) => list.forEach((k, i) => { const a = (i / list.length) * Math.PI * 2 + 0.7, rr = r * 1.5; spawnEnemy(k, Z.x + Math.cos(a) * rr, Z.z + Math.sin(a) * rr); });
  fring(FZs.woods, ['frost_minion', 'frost_warrior', 'frost_minion', 'frost_mage', 'frost_minion'], 11);
  fring(FZs.hills, ['frost_mage', 'frost_minion', 'frost_warrior', 'frost_minion'], 6);
  fring({ x: FZs.palace.x + 16, z: FZs.palace.z + 18 }, ['frost_warrior', 'frost_mage', 'frost_warrior'], 5);
  spawnEnemy('boss_frost', FZs.palace.x, FZs.palace.z - 1);
  const FA = LANDS.frost.arenas;
  spawnEnemy('boss_grumble', FA.grumble.x, FA.grumble.z);
  spawnEnemy('boss_twin_a', FA.twins.x - 3, FA.twins.z + 2);
  spawnEnemy('boss_twin_b', FA.twins.x + 3, FA.twins.z - 2);
  // Gobbler Marsh
  const MZs = LANDS.marsh.zones, MV = LANDS.marsh.village;
  // the bog's monsters live in four camps out in the open, away from the boss stages and the boardwalks
  const MC = LANDS.marsh.camps;
  fring(MC[0], ['bog_slime', 'bog_witchling', 'mire_bat', 'bog_slime', 'bog_witchling'], MC[0].r);
  fring(MC[1], ['bog_knight', 'mire_bat', 'bog_knight', 'bog_slime'], MC[1].r);
  fring(MC[2], ['bog_knight', 'mire_bat', 'bog_slime'], MC[2].r);
  fring(MC[3], ['bog_slime', 'mire_bat', 'bog_slime'], MC[3].r);
  spawnEnemy('boss_mire', MZs.mire.x + 1, MZs.mire.z + 1);
  spawnEnemy('boss_sogg', MZs.ruins.x, MZs.ruins.z);
  spawnEnemy('boss_gobbler', MZs.gobbler.x, MZs.gobbler.z);
  spawnEnemy('boss_goon', MZs.goon.x - 2, MZs.goon.z + 2);
  // Brassbolt Sands
  const DZs = LANDS.sands.zones, DV = LANDS.sands.village;
  fring({ x: DZs.sphinx.x + 4, z: DZs.sphinx.z + 18 }, ['sand_gloop', 'clock_conjurer', 'dust_bat', 'sand_gloop'], 8);
  fring({ x: DZs.workshop.x - 8, z: DZs.workshop.z + 24 }, ['clock_soldier', 'dust_bat', 'clock_soldier', 'clock_conjurer'], 6);
  fring({ x: DZs.colossus.x + 16, z: DZs.colossus.z + 26 }, ['clock_soldier', 'dust_bat', 'sand_gloop'], 5);
  // Magma Caverns: skeleton packs in the Bonefield and Ashen Hollow, drakes in the Roost, elder dragons in the Molten Heart
  const KZs = LANDS.magma.zones;
  fring(KZs.bones, ['flame_minion', 'flame_mage', 'flame_minion', 'flame_warrior', 'flame_minion', 'flame_mage'], 9);
  fring(KZs.ash, ['flame_warrior', 'flame_mage', 'flame_knight', 'flame_minion', 'flame_warrior'], 8);
  fring({ x: LANDS.magma.x - 18, z: LANDS.magma.z - 22 }, ['flame_minion', 'flame_mage', 'flame_minion'], 4);
  fring({ x: LANDS.magma.x + 16, z: LANDS.magma.z - 22 }, ['flame_warrior', 'flame_minion', 'flame_knight'], 4);
  fring(KZs.roost, ['magma_drake', 'elder_dragon', 'magma_drake'], 8);
  fring(KZs.heart, ['flame_knight', 'flame_knight'], 13);
  spawnEnemy('boss_pyrrhax', KZs.heart.x, KZs.heart.z - 2);
  fring({ x: DV.x, z: DV.z - 18 }, ['sand_gloop', 'dust_bat', 'sand_gloop'], 7);
  spawnEnemy('boss_pomp', DZs.workshop.x, DZs.workshop.z);
  spawnEnemy('boss_colossus', DZs.colossus.x, DZs.colossus.z - 2);
  // v76: the bigger maps' outskirts have their own roaming packs (they come out Fierce, being so far from home)
  const pack = (land, x, z, list) => { const [px, pz] = land ? landPt(LANDS[land], x, z) : [x, z]; fring({ x: px, z: pz }, list, 5); };
  pack(null, 120, -130, ['skel_warrior', 'skel_mage', 'skel_minion', 'skel_warrior']);
  pack(null, -176, -20, ['skel_warrior', 'skel_minion', 'skel_warrior']);
  pack(null, 135, 122, ['honey_slime', 'mint_slime', 'jelly_slime', 'honey_slime']);
  pack(null, -122, 148, ['skel_minion', 'hollow_bat', 'skel_mage', 'hollow_bat']);
  pack(null, 30, -182, ['hollow_bat', 'skel_warrior', 'hollow_bat', 'skel_mage']);
  pack('frost', -100, 40, ['frost_minion', 'frost_warrior', 'frost_mage', 'frost_minion']);
  pack('frost', 100, 40, ['frost_warrior', 'frost_minion', 'frost_mage']);
  pack('frost', 0, -108, ['frost_warrior', 'frost_mage', 'frost_warrior']);
  pack('marsh', 100, 20, ['bog_knight', 'bog_slime', 'mire_bat', 'bog_knight']);
  pack('marsh', -100, -50, ['bog_witchling', 'mire_bat', 'bog_slime']);
  pack('marsh', 60, -100, ['bog_knight', 'bog_witchling', 'mire_bat']);
  pack('sands', -70, -60, ['clock_soldier', 'dust_bat', 'sand_gloop', 'clock_conjurer']);
  pack('sands', 70, -62, ['clock_soldier', 'clock_conjurer', 'clock_soldier']);
  pack('sands', 0, -86, ['sand_gloop', 'dust_bat', 'clock_soldier']);
  pack('magma', -72, -30, ['flame_warrior', 'flame_mage', 'flame_minion']);
  pack('magma', 72, -40, ['flame_knight', 'flame_minion', 'flame_mage']);
}

// ---------- inventory, xp, quests ----------
function addItem(id, n = 1) { S.inv[id] = (S.inv[id] || 0) + n; refreshUI(); if (!$('sheet').hidden && sheetMode === 'craft') renderSheet(); }
function takeItem(id, n) { S.inv[id] -= n; if (S.inv[id] <= 0) delete S.inv[id]; }
function giveXp(skill, amount, at) {
  if (skill !== 'speed') amount *= 1 + perkSum({ gatherer: 0.3 });
  const before = lvl(skill);
  S.xp[skill] += amount;
  const after = lvl(skill);
  if (at) floatText(at, `+${Math.round(amount)} ${SKILL_NAME[skill]}`, 'gain');
  if (after > before) {
    toast(`${SKILL_NAME[skill]} level ${after}!`, ICONS[skill], true);
    if (skill !== 'speed' || after % 5 === 0) { levelFanfare('#9cf0ff'); const el = $('banner'); el.textContent = `Level up! ${SKILL_NAME[skill]} ${after}`; el.classList.add('lvl'); el.classList.remove('show'); void el.offsetWidth; el.classList.add('show'); zoneNow = null; setTimeout(() => el.classList.remove('lvl'), 3300); }
    burst(player.pos.clone().setY(1.5), '#ffd23f', 50, 7, 1.4);
    if (!player.task && now > player.busyUntil && !player.dead) { player.play('Cheer', { once: true, onFinish: () => player.play('Idle') }); player.busyUntil = now + 1.2; }
    updateTitle();
    refreshUI();
  }
  // gathering also trains the hero a little (bosses and quests give the most)
  if (skill !== 'speed' && amount > 0) giveHeroXp(Math.max(1, Math.round(amount * GATHER_HERO_XP)));
  else if (!$('sheet').hidden && sheetMode === 'card' && skill !== 'speed') renderSheet();
}
function giveHeroXp(amount, at) {
  amount *= 1 + perkSum({ learner: 0.1, warpath: 0.08, golden: 0.2 });
  const before = heroLvl();
  S.hero.xp += amount;
  const after = heroLvl();
  if (at) floatText(at, `+${Math.round(amount)} XP`, 'gain');
  if (after > before) {
    const n = after - before;
    // levelling up heals you fully, but not in the middle of a fight (that made fights too easy)
    const fighting = player && (inCombat() || !$('bossbar').hidden);
    if (!fighting) S.hp = maxHp();
    toast(`Level ${lvShow(after)}! Spend your new points on your Hero card (Tab).`, ICONS.star, true);
    unlockNotes(before, after);
    levelFanfare('#ffd84a'); petCheer();
    const el = $('banner'); el.textContent = `Level up! Hero ${lvShow(after)}`; el.classList.add('lvl'); el.classList.remove('show'); void el.offsetWidth; el.classList.add('show'); zoneNow = null; setTimeout(() => el.classList.remove('lvl'), 3300);
    burst(player.pos.clone().setY(1.5), '#ffd23f', 60, 7, 1.5);
    if (!player.task && now > player.busyUntil && !player.dead) { player.play('Cheer', { once: true, onFinish: () => player.play('Idle') }); player.busyUntil = now + 1.2; }
    buildGearBar();
    if (PERK_AT.some((L) => before < L && after >= L)) later(2.5, perkNudge);
  }
  updateTitle(); refreshUI();
  if (!$('sheet').hidden && sheetMode === 'card') renderSheet();
}
// a perk tier reached: open the choice right away when it's calm, otherwise point at the Hero card
function perkNudge() {
  if (!perksDue().length || !player) return;
  if (player.dead || inCombat() || !$('bossbar').hidden || uiLock() || talking) { toast('A perk is waiting! Open your Hero card (Tab) to choose it.', ICONS.star, true); return; }
  openPerkPick();
}
// v80: one-time note after the level and stat rework
function v80Note() {
  if (S.restedNew) { toast(`Well rested! Your next ${fmt(S.rested)} XP from monsters is doubled.`, ICONS.star, true); delete S.restedNew; }
  if (S.v80Refund) { delete S.v80Refund; toast('Big update: levels and stats are reworked, with a new Magic stat and 6 points a level. All your stat points are refunded, so spend them again on your Hero card (Tab).', ICONS.star, true); save(); }
  if (S.v87Note) { delete S.v87Note; later(2, () => toast(`Levels are now out of 100 instead of 200: each level counts double, so you're level ${heroShown()}. Your stats and strength haven't changed.`, ICONS.star, true)); save(); }
  if (perksDue().length) later(4, () => toast(`You can choose a perk! Open your Hero card (Tab).`, ICONS.star, true));
}
// v83.2: + buttons for 1, 5, 10 or all your points at once
function plusBtns(k, nm, free) {
  const opts = [1, 5, 10].filter((n) => n < free);
  return `<span class="plusset">${opts.map((n) => `<button class="${n === 1 ? 'plus' : 'plusn'}" data-stat="${k}" data-n="${n}" aria-label="Add ${n} point${n > 1 ? 's' : ''} to ${nm}">+${n === 1 ? '' : n}</button>`).join('')}<button class="plusn" data-stat="${k}" data-n="${free}" aria-label="Add all ${free} points to ${nm}">All</button></span>`;
}
function spendPoint(k, n = 1) {
  n = Math.min(Math.max(1, Math.floor(n)), freePoints());
  if (n <= 0) return;
  const before = maxHp();
  S.hero.alloc[k] = (S.hero.alloc[k] || 0) + n;
  if (k === 'hp') S.hp += maxHp() - before;
  burst(player.pos.clone().setY(1.6), k === 'hp' ? '#ff7a8a' : k === 'def' ? '#8fc2ff' : k === 'mag' ? '#c8a0ff' : '#ffd84a', 16, 4);
  updateTitle(); buildGearBar(); refreshUI(); save(); renderSheet();
}
// v80: what each stat does right now, in plain words (with the 75% block cap spelled out)
function statEffect() {
  const L = heroLvl(), dp = Math.round(defPts()), mp = Math.round(magPts()), full = defFull(L), pc = (v) => Math.round(v * 100);
  const capNote = (pts) => (pts >= full ? ' <b>Maxed!</b>' : `. Max at ${fmt(full)} (you have ${fmt(pts)})`);
  const capDef = (pts) => (pts >= full ? capNote(pts) : `. Max at ${fmt(full)} (you have ${fmt(pts)}${gearDef() ? `, ${fmt(gearDef())} from armour` : ""})`);
  return {
    atk: `Sword, axe and bow damage × ${powMult('atk').toFixed(1)}. Each point adds +1% (now +${S.hero.alloc.atk || 0}%)`,
    def: `Blocks ${pc(defBlock())}% of hits, max 75%${capDef(dp)}`,
    hp: `${maxHp()} max health`,
    mag: `Staff and spell damage × ${powMult('mag').toFixed(1)}, +1% a point (now +${S.hero.alloc.mag || 0}%). Blocks ${pc(magBlock())}% of magic, max 75%${capNote(mp)}`,
  };
}
// the Perks part of the Hero card: what you have, and a big button when one is waiting
function perksHtml() {
  const due = perksDue(), got = PERK_AT.filter((L) => (S.perks || {})[L]);
  const next = PERK_AT.find((L) => heroLvl() < L);
  return `<h4 class="sub">Perks <small>pick one at level 10, 25, 40, 50, then 60, 75, 90 and 100</small></h4>
    ${due.length ? `<button class="primary perkready" data-perkpick="1" type="button">★ Choose your level ${lvShow(PERK_AT[due[0]])} perk</button>` : ''}
    ${got.length ? `<div class="perklist">${got.map((L) => { const id = S.perks[L], P = perkInfo(id); return P ? `<div class="perkrow"><img src="${ICONS[PERK_ICON[id]] || ICONS.star}" alt=""><b>${P[0]}</b><small>Lv ${lvShow(L)} · ${P[1]}</small></div>` : ''; }).join('')}</div>` : due.length ? '' : `<p class="hint">Your first perk comes at level 25.</p>`}
    ${next && !due.length && got.length ? `<p class="hint">Next perk at level ${lvShow(next)}.</p>` : ''}`;
}
// pick one of three perks for the earliest tier you have reached
function openPerkPick(after) {
  const due = perksDue(); if (!due.length) return;
  const i = due[0], L = PERK_AT[i], ch = perkChoices(i), d = $('dialog');
  talking = null;
  d.innerHTML = `<h3>Choose a perk <small>Level ${lvShow(L)}</small></h3><p>Pick one. It lasts forever (Master Orrin in Jerry Village can swap it later for coins).</p>
    <div class="perkcards">${ch.map((id) => { const P = perkInfo(id); return `<button class="perkcard" data-perk="${id}" type="button"><img src="${ICONS[PERK_ICON[id]] || ICONS.star}" alt=""><b>${P[0]}</b><span>${P[1]}</span></button>`; }).join('')}</div>
    <div class="row"><button id="perklater" type="button">Decide later</button></div>`;
  d.querySelectorAll('[data-perk]').forEach((b) => { b.onclick = () => {
    const hpWas = maxHp(); S.perks = { ...(S.perks || {}), [L]: b.dataset.perk }; if (S.perkBan) delete S.perkBan[L]; if (maxHp() > hpWas) S.hp += maxHp() - hpWas; closeDialog(); sfx('levelup'); buildGearBar();
    burst(player.pos.clone().setY(1.6), '#ffd84a', 50, 6, 1.4);
    toast(`New perk: ${perkInfo(b.dataset.perk)[0]}!`, ICONS[PERK_ICON[b.dataset.perk]] || ICONS.star, true);
    refreshUI(); save(); if (!$('sheet').hidden) renderSheet();
    if (perksDue().length) later(0.4, () => openPerkPick(after)); else if (after) after();
  }; });
  $('perklater').onclick = () => { closeDialog(); if (after) after(); };
  showDialog(d);
}
// ---------- v80: Point Allocation (Master Orrin, Jerry Village) ----------
// Reset all your stat points for coins, or swap a perk you picked.
const allocCost = () => 100 * heroLvl();
const perkSwapCost = (L) => 100 * L;
function openAlloc(npc) {
  talking = npc;
  const d = $('dialog'), A = S.hero.alloc, spent = Object.values(A).reduce((a, b) => a + b, 0), cost = allocCost();
  const got = PERK_AT.filter((L) => (S.perks || {})[L]), due = perksDue();
  d.innerHTML = `<h3>${npc.name}</h3><p>Point Allocation! Spent your points badly? I can take them all back so you can spend them again. I can swap your perks too.</p>
    <div class="allocrow">${Object.entries(STATS).map(([k, [nm, ic]]) => `<span><img src="${ICONS[ic]}" alt="">${nm} <b>+${A[k] || 0}</b></span>`).join('')}</div>
    <div class="row"><button id="areset" class="primary" type="button" ${!spent || S.coins < cost ? 'disabled' : ''}>Reset my ${spent} points (${fmt(cost)} coins)</button></div>
    ${due.length ? `<div class="row"><button id="apick" class="primary" type="button">★ Choose my level ${lvShow(PERK_AT[due[0]])} perk</button></div>` : ''}
    ${got.length ? `<h4 class="sub">Swap a perk</h4><div class="perklist">${got.map((L) => { const id = S.perks[L], P = perkInfo(id) || ['?', '']; return `<div class="perkrow"><img src="${ICONS[PERK_ICON[id]] || ICONS.star}" alt=""><b>${P[0]}</b><small>Lv ${lvShow(L)}</small><button data-swap="${L}" type="button" ${S.coins < perkSwapCost(L) ? 'disabled' : ''}>Swap (${fmt(perkSwapCost(L))})</button></div>`; }).join('')}</div><p class="hint">Swapping gives you three fresh choices for that level.</p>` : '<p class="hint">Perks come at level 10, 25, 40 and 50, then again at 60, 75, 90 and 100.</p>'}
    <div class="row"><button id="abye" type="button">Bye</button></div>`;
  $('areset').onclick = () => {
    if (S.coins < cost || !spent) return;
    S.coins -= cost; S.hero.alloc = { atk: 0, def: 0, hp: 0, mag: 0 }; S.hp = Math.min(S.hp, maxHp());
    sfx('special'); burst(player.pos.clone().setY(2), '#ffe08a', 60, 7, 1.4);
    toast(`Your ${spent} points are back. Spend them on your Hero card (Tab).`, ICONS.star, true);
    updateTitle(); refreshUI(); save(); openAlloc(npc);
  };
  if ($('apick')) $('apick').onclick = () => openPerkPick(() => openAlloc(npc));
  d.querySelectorAll('[data-swap]').forEach((b) => { b.onclick = () => {
    const L = +b.dataset.swap; if (S.coins < perkSwapCost(L)) return;
    S.coins -= perkSwapCost(L); S.perkBan = { ...(S.perkBan || {}), [L]: S.perks[L] }; delete S.perks[L]; S.perkSeed = (S.perkSeed || 1) + 1; S.hp = Math.min(S.hp, maxHp()); buildGearBar();
    refreshUI(); save(); openPerkPick(() => openAlloc(npc));
  }; });
  $('abye').onclick = closeDialog;
  showDialog(d);
}
function levelFanfare(col) {
  if (!player) return;
  sfx('levelup');
  const c = player.pos;
  for (let i = 0; i < 16; i++) { const a = (i / 16) * Math.PI * 2; burst(new THREE.Vector3(c.x + Math.cos(a) * 1.6, 0.4, c.z + Math.sin(a) * 1.6), i % 2 ? col : '#ffffff', 5, 2.5, 1.2); }
  burst(c.clone().setY(2.8), col, 40, 6, 1.5);
  const ring = new THREE.Mesh(new THREE.RingGeometry(0.7, 1, 40), new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.9, depthWrite: false, fog: false, side: THREE.DoubleSide }));
  ring.rotation.x = -Math.PI / 2; ring.position.set(c.x, 0.2, c.z); ring.layers.set(1); scene.add(ring);
  fx.push({ m: ring, t: 0, dur: 0.7, R: 3.2 });
  if (!player.air) { player.air = true; player.vy = 9; }
  player.play('Cheer', { once: true, fade: 0.1, speed: 1.2 });
}
const QUEST_COUNTERS = ['kills', 'boss', 'lanterns', 'choice', 'riddles', 'crates', 'castle'];
const needHave = (k, st) => (QUEST_COUNTERS.includes(k) ? st[k] || 0 : S.inv[k] || 0);
function questReady(id) {
  const q = QUESTS[id], st = S.quests[id];
  if (st.state !== 'active') return false;
  return Object.entries(q.need).every(([k, n]) => needHave(k, st) >= n);
}
// v92.2: a giver's side quests come one at a time, in order. Returns the one they're on now (or null when all are done).
const sideQuestOf = (nid) => Object.keys(QUESTS).find((k) => QUESTS[k].giver === nid && !QUESTS[k].story && S.quests[k] && S.quests[k].state !== 'done') || null;
// every reward as [icon, text] pairs: coins, XP and items
function rewardList(q) {
  const r = q.reward || {}, out = [];
  if (r.coins) out.push([ICONS.coins, `${fmt(r.coins)} coins`]);
  for (const [k, v] of Object.entries(r.xp || {})) out.push([k === 'hero' ? ICONS.star : (ICONS[k] || ICONS.star), `${fmt(v)} ${k === 'hero' ? 'XP' : `${SKILL_NAME[k]} XP`}`]);
  for (const [k, n] of Object.entries(r.items || {})) out.push([ICONS[k] || ICONS.chest || ICONS.star, `${n > 1 ? `${n} × ` : ''}${ITEMS[k] || k}`]);
  return out;
}
// what a quest asks for, one line per objective: { label, have, n }
function questNeeds(id) {
  const q = QUESTS[id], st = S.quests[id];
  return Object.entries(q.need).map(([k, n]) => ({
    key: k, n, have: Math.min(n, needHave(k, st)),
    label: k === 'kills' ? (q.prefer === 'skel' ? 'Skeletons defeated' : 'Monsters defeated') : k === 'boss' ? `Defeat ${q.bossType === 'boss_twin_a' ? 'the Avalanche Twins' : ENEMY_TYPES[q.bossType].name}` : k === 'lanterns' ? 'Lanterns lit' : k === 'choice' ? 'Choose your path' : k === 'riddles' ? 'Riddles answered' : k === 'crates' ? 'Crates found' : k === 'castle' ? 'Reach the lookout' : ITEMS[k],
  }));
}
// ---------- quest guide arrow ----------
// The followed quest: the one you picked, or else the first one you're on.
function trackedQuest() {
  const ok = (k) => k && QUESTS[k] && S.quests[k] && S.quests[k].state !== 'done' && (!QUESTS[k].story || storyOpen(k));
  if (ok(S.track)) return S.track;
  const act = Object.keys(QUESTS).filter((k) => S.quests[k].state === 'active');
  return act.find((k) => QUESTS[k].story) || act[0] || storyStep().find((k) => S.quests[k].state === 'todo') || null;
}
// Where the arrow points for a quest, as { x, z, inside } (inside: which building it is in, or 'out').
function questTarget(id) {
  const q = QUESTS[id], st = S.quests[id];
  const npcAt = (nid) => { const n = npcs.find((m) => m.id === nid); return n && { x: n.x, z: n.z, inside: n.inside || 'out' }; };
  if (st.state !== 'active' || questReady(id)) return npcAt(q.giver);
  const P = player.pos;
  if (q.bossType) {
    const b = enemies.find((e) => e.type === q.bossType);
    if (b) return { x: b.home.x, z: b.home.y, inside: b.inside };
  }
  if (id === 'st_thaw') { const z = LANDS.frost.zones.palace; return { x: z.x, z: z.z, inside: 'frost' }; }
  if (q.need.kills || q.need.bones) {
    let best = null, bd = 1e9;
    const zone = q.land || 'out', skel = q.prefer === 'skel' || q.need.bones;
    for (const e of enemies) if (!e.T.boss && e.hp > 0 && e.inside === zone && !e.T.town && (!skel || /^skel_/.test(e.type))) { const d = Math.hypot(e.pos.x - P.x, e.pos.z - P.z); if (d < bd) { bd = d; best = e; } }
    if (skel && zone === 'out' && (!best || bd > 60)) return { x: CAMP.x, z: CAMP.z, inside: 'out' };
    return best ? { x: best.pos.x, z: best.pos.z, inside: zone } : zone === 'out' ? { x: CAMP.x, z: CAMP.z, inside: 'out' } : { x: LANDS[zone].x, z: LANDS[zone].z, inside: zone };
  }
  if (q.need.riddles) { const c = npcAt('cogsworth'); if (c) return c; }
  if (q.need.crates) {
    const c = crates.filter((x) => !x.got).sort((a, b) => Math.hypot(a.x - P.x, a.z - P.z) - Math.hypot(b.x - P.x, b.z - P.z))[0];
    if (c) return { x: c.x, z: c.z, inside: 'sands' };
  }
  if (q.need.castle) return { x: LANDS.sands.lookout.x, z: LANDS.sands.lookout.z, inside: 'sands' };
  if (q.need.lanterns) {
    const l = lanterns.filter((x) => !x.lit).sort((a, b) => Math.hypot(a.x - P.x, a.z - P.z) - Math.hypot(b.x - P.x, b.z - P.z))[0];
    if (l) return { x: l.x, z: l.z, inside: 'marsh' };
  }
  const missing = Object.keys(q.need).find((k) => (S.inv[k] || 0) < q.need[k]);
  let best = null, bd = 1e9;
  // nodes in the land you're standing in come first; ones in other lands mean a trip on the ship
  const landOf = (x) => (x > 3500 ? 'magma' : x > 2500 ? 'sands' : x > 1500 ? 'marsh' : x > 500 ? 'frost' : 'out');
  for (const n of nodes) if (n.def.item === missing) { const d = Math.hypot(n.x - P.x, n.z - P.z) + (landOf(n.x) === where ? 0 : 5000) + (n.alive === false ? 60 : 0); if (d < bd) { bd = d; best = n; } }
  return best ? { x: best.x, z: best.z, inside: landOf(best.x) } : npcAt(q.giver);
}
// The name of the place a quest is taking you (a valley zone or town, a land's area, or a building), for the arrow's sign.
function placeOf(t) {
  if (!t) return '';
  if (INTERIORS[t.inside]) return INTERIORS[t.inside].name.replace(/^The /, '');
  const near = (list) => list.find((Z) => Z && Z.name && Math.hypot(t.x - Z.x, t.z - Z.z) < (Z.r || 10) + 6);
  if (t.inside === 'out') { const z = near(Object.values(ZONES)) || near(TOWNS); return z ? z.name : Math.hypot(t.x - CAMP.x, t.z - CAMP.z) < 16 ? 'Skeleton camp' : ''; }
  const L = LANDS[t.inside]; if (!L) return '';
  const z = near(Object.values(L.zones || {}));
  return z ? z.name : '';
}
let guide = null;
function buildGuide() {
  // a chunky golden arrow that circles the hero's feet, and a bouncing star over the spot
  const g = new THREE.Group(), gold = toon('#ffc93a', { emissive: '#5a3500' });
  const shape = new THREE.Shape();
  shape.moveTo(0, 0.75); shape.lineTo(0.55, 0.05); shape.lineTo(0.22, 0.05); shape.lineTo(0.22, -0.55); shape.lineTo(-0.22, -0.55); shape.lineTo(-0.22, 0.05); shape.lineTo(-0.55, 0.05); shape.closePath();
  const geo = new THREE.ExtrudeGeometry(shape, { depth: 0.16, bevelEnabled: true, bevelSize: 0.05, bevelThickness: 0.05, bevelSegments: 2 }).rotateX(-Math.PI / 2);
  const arrow = new THREE.Mesh(geo); registerMesh(arrow, toon('#ffc93a', { emissive: '#7a4a00' })); arrow.castShadow = false;
  // drawn on top of everything so trees, houses or the hero never hide it
  for (const m of Object.values(arrow.userData.mats || {})) if (m && m.isMaterial) { m.depthTest = false; m.transparent = true; }
  if (arrow.material) { arrow.material.depthTest = false; arrow.material.transparent = true; }
  arrow.renderOrder = 999; arrow.scale.setScalar(1.9);
  // a dark border drawn just underneath, so the arrow reads clearly on grass, snow and sand
  const rim = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: '#4a2a17', depthTest: false, transparent: true, fog: false }));
  rim.scale.set(1.22, 0.6, 1.22); rim.position.set(0, -0.05, 0.02); rim.renderOrder = 998; arrow.add(rim);
  const pivot = new THREE.Group(); arrow.position.z = -4.6; pivot.add(arrow); g.add(pivot); // tip faces outward, away from the hero
  // ...but never over the hero (or a boss) themselves: they mark the stencil, and the arrow skips those pixels
  for (const m of [...Object.values(arrow.userData.mats || {}), arrow.material, rim.material]) if (m && m.isMaterial) Object.assign(m, { stencilWrite: true, stencilRef: 1, stencilFunc: THREE.NotEqualStencilFunc, stencilFail: THREE.KeepStencilOp, stencilZFail: THREE.KeepStencilOp, stencilZPass: THREE.KeepStencilOp });
  const starShape = new THREE.Shape();
  for (let i = 0; i < 10; i++) { const r = i % 2 ? 0.28 : 0.62, a = Math.PI / 2 + i * Math.PI / 5; i ? starShape.lineTo(Math.cos(a) * r, Math.sin(a) * r) : starShape.moveTo(Math.cos(a) * r, Math.sin(a) * r); }
  const star = new THREE.Mesh(new THREE.ExtrudeGeometry(starShape, { depth: 0.2, bevelEnabled: true, bevelSize: 0.05, bevelThickness: 0.05 })); registerMesh(star, gold);
  addInk(star); scene.add(star);
  scene.add(g);
  // a little sign by the arrow says where it's taking you, so it's clear what it's for
  const label = document.createElement('div'); label.className = 'guidelabel'; label.hidden = true; document.body.appendChild(label);
  guide = { g, pivot, arrow, star, label };
}
function guideTick() {
  if (!player) return;
  if (!guide) buildGuide();
  // the load-time scene tidy-up can re-home loose objects into map regions; keep the arrow on the hero
  if (guide.pivot.parent !== guide.g) guide.g.add(guide.pivot);
  if (guide.g.parent !== scene) scene.add(guide.g);
  if (guide.star.parent !== scene) scene.add(guide.star);
  // it steps aside during a boss fight, so the floor warnings are the only things on the ground
  const id = trackedQuest(), show = S.guideOn !== false && id && !uiLock() && !talking && $('bossbar').hidden;
  let t = show && questTarget(id), via = '';
  const goalAt = t;
  if (t && t.inside !== where) {
    // the goal is in another place: lead to the door first
    if (LANDS[where]) { const C = LANDS[where].captain; t = { x: C.x, z: C.z, inside: where }; via = 'the ship'; }
    else if (LANDS[t.inside] && where === 'out') { t = { x: VALLEY_DOCK.x, z: VALLEY_DOCK.z, inside: 'out' }; via = 'the ship'; }
    else if (where !== 'out') { const d = INTERIORS[where].room.door; t = { x: d.x, z: d.z, inside: where }; via = 'the door'; }
    else { const I = INTERIORS[t.inside]; t = I && I.outside ? { x: I.outside.x, z: I.outside.z, inside: 'out' } : null; }
  }
  const P = player.pos;
  const d = t ? Math.hypot(t.x - P.x, t.z - P.z) : 0;
  guide.g.visible = !!t && d > 4.5;
  guide.star.visible = !!t && d < 45;
  const L = guide.label;
  if (!t || d <= 4.5 || creator.open) setShown(L, false);
  if (!t) { guide.g.visible = false; guide.star.visible = false; }
  if (!t) return;
  guide.g.position.set(P.x, 0.25 + P.y, P.z);
  const want = Math.atan2(t.x - P.x, t.z - P.z) + Math.PI;
  let diff = want - guide.pivot.rotation.y; diff = Math.atan2(Math.sin(diff), Math.cos(diff));
  guide.pivot.rotation.y += diff * 0.2;
  const upScreen = Math.max(0, -Math.cos(guide.pivot.rotation.y - Math.PI)); // 1 when the goal is straight up the screen
  guide.arrow.position.z = -(player.wolf ? 7.6 : 4.6) - upScreen * 2.6 - Math.sin(now * 5) * 0.35;
  guide.star.position.set(t.x, 5.2 + Math.sin(now * 3) * 0.3, t.z);
  guide.star.rotation.y = now * 2;
  if (d > 4.5 && !creator.open) {
    const q = QUESTS[id], st = S.quests[id];
    const goal = st.state !== 'active' || questReady(id) ? `Talk to ${npcName(q.giver)}` : q.name;
    const pl = goalAt && st.state === 'active' && !questReady(id) ? placeOf(goalAt) : '';
    const txt = `➤ ${via ? `To ${via} · ` : ''}${goal}${pl && !goal.includes(pl) ? ` · ${pl}` : ''} · ${Math.round(d)}m`;
    if (L.textContent !== txt) L.textContent = txt;
    const v = tmpV.copy(player.pos).setY(0).project(camera);
    setShown(L, v.z <= 1);
    pin(L, v);
  }
}
// The tracker line: what to do and where (from the quest's description), plus a counter when there is something to count.
function trackLine(id) {
  const q = QUESTS[id], goal = q.desc.replace(/,? then (return|bring|come back)[^.]*\./i, '.').replace(/\.$/, '');
  const objs = questNeeds(id).filter((o) => o.n > 1);
  return `<span class="trkgoal">${goal}</span>${objs.map((o) => `<span class="trkobj${o.have >= o.n ? ' ok' : ''}"><span>${o.label}</span><b>${o.have}/${o.n}</b><i style="--p:${(o.have / o.n * 100).toFixed(0)}%"></i></span>`).join('')}`;
}
function questProgress(id) {
  const q = QUESTS[id], st = S.quests[id];
  return Object.entries(q.need).map(([k, n]) => {
    const have = Math.min(n, needHave(k, st));
    return `${k === 'kills' ? (q.prefer === 'skel' ? 'Skeletons' : 'Monsters') : k === 'boss' ? (q.bossType === 'boss_twin_a' ? 'Avalanche Twins' : ENEMY_TYPES[q.bossType].name) : k === 'lanterns' ? 'Lanterns lit' : k === 'choice' ? 'Choice made' : k === 'riddles' ? 'Riddles answered' : k === 'crates' ? 'Crates found' : k === 'castle' ? 'Lookout reached' : ITEMS[k]} ${have}/${n}`;
  }).join(', ');
}

// ---------- UI ----------
let sheetMode = null, questSel = null;
// Little messages at the top. The same message again just bumps a "×2" on the one already showing,
// and no more than two stack up at once, so the screen never fills with notes.
function toast(text, icon, big = false) {
  const box = $('toasts'), life = Math.max(big ? 3000 : 1800, Math.min(4500, 1400 + text.length * 50));
  for (const t of box.children) {
    if (t.dataset.text !== text || t.classList.contains('big') !== big) continue;
    const n = (+t.dataset.n || 1) + 1; t.dataset.n = n;
    let c = t.querySelector('em'); if (!c) { c = document.createElement('em'); t.appendChild(c); }
    c.textContent = `×${n}`;
    clearTimeout(t._gone); t._gone = setTimeout(() => t.remove(), life);
    return;
  }
  const el = document.createElement('div');
  el.className = `toast${big ? ' big' : ''}`; el.dataset.text = text;
  el.innerHTML = `${icon ? `<img src="${icon}" alt="">` : ''}<span></span>`;
  el.querySelector('span').textContent = text;
  box.appendChild(el);
  while (box.children.length > 2) box.firstChild.remove();
  el._gone = setTimeout(() => el.remove(), life);
}
// Pop-up numbers and words. Ones that land on top of each other stack neatly instead of
// overlapping, and only a handful are on screen at once, so a busy fight stays readable.
const floats = [], _ftV = new THREE.Vector3();
function floatText(p, text, cls = '') {
  const v = _ftV.copy(p).project(camera);
  if (v.z > 1) return;
  const x = (v.x * 0.5 + 0.5) * innerWidth, ms = performance.now();
  let y = (-v.y * 0.5 + 0.5) * innerHeight;
  for (const f of floats) if (ms - f.ms < 450 && Math.abs(f.x - x) < 70 && Math.abs(f.y - y) < 26) y = f.y - 28;
  const el = document.createElement('div');
  el.className = `float ${cls}`; el.textContent = text;
  el.style.left = `${x}px`; el.style.top = `${y}px`;
  document.body.appendChild(el);
  const f = { el, x, y, ms }; floats.push(f);
  while (floats.length > 7) floats.shift().el.remove();
  setTimeout(() => { el.remove(); const i = floats.indexOf(f); if (i >= 0) floats.splice(i, 1); }, 1000);
}
const npcName = (id) => npcs.find((n) => n.id === id).name;
// how a monster's level compares to yours: grey = easy, white = fair, orange = tough, red = deadly
function lvClass(L) { const d = L - heroLvl(); return d <= -8 ? 'easy' : d <= 3 ? 'fair' : d <= 12 ? 'tough' : 'deadly'; }
function lvTagSet(el, L, elite) { const c = lvClass(L); setText(el, elite ? `★ ${typeof elite === 'string' ? `${elite} ` : ''}Champion · Lv ${lvShow(L)}` : `Lv ${lvShow(L)}`); if (!!elite !== !!el._e) { el._e = !!elite; el.classList.toggle('elite', !!elite); } if (el._c !== c) { if (el._c) el.classList.remove(el._c); el.classList.add(c); el._c = c; } }
function bossUi() {
  if (!player) return;
  const b = $('sheet').hidden ? enemies.find((e) => e.T.boss && e.inside === where && e.hp > 0 && (e.state === 'chase' || e.state === 'slam') && Math.hypot(e.pos.x - player.pos.x, e.pos.z - player.pos.z) < 32) : null;
  const bar = $('bossbar');
  setShown(bar, !!b);
  if (b) {
    const phased = !!PHASE_LINES[b.type];
    const left = b.fightAt ? ENRAGE_T - (now - b.fightAt) : ENRAGE_T;
    const rage = b.T.world ? '' : b.enraged ? ' · ENRAGED' : left < 60 ? ` · enrage in ${Math.ceil(left)}s` : '';
    setText($('bossname'), (phased ? `${b.T.name} · phase ${b.phase || 1} of 3` : b.T.name) + rage);
    if (bar.classList.contains('enraged') !== !!b.enraged) bar.classList.toggle('enraged', !!b.enraged);
    if (b.T.lv) lvTagSet($('bosslv'), b.T.lv);
    if (bar.classList.contains('phased') !== phased) bar.classList.toggle('phased', phased);
    setW($('bossfill'), (b.hp / b.T.hp) * 100);
  }
}
let zoneNow = null;
function zoneBanner() {
  if (!player || where !== 'out') return;
  const z = Object.values(ZONES).find((Z) => Math.hypot(player.pos.x - Z.x, player.pos.z - Z.z) < Z.r + 4);
  const tw = TOWNS.find((T) => Math.hypot(player.pos.x - T.x, player.pos.z - T.z) < T.r + 4);
  const name = tw ? `${tw.name} ${stars(tw.stars)}${townFree(tw.id) ? '' : ' · held by monsters'}` : z ? z.name : Math.hypot(player.pos.x - MINE.x, player.pos.z - MINE.z) < MINE.r + 3 ? 'Old Quarry · copper, iron, silver, gold' : Math.hypot(player.pos.x, player.pos.z) < 52 ? 'Jerry Village' : Math.hypot(player.pos.x - 4, player.pos.z + 64) < 28 ? 'Castle grounds' : null;
  if (name && name !== zoneNow) {
    const el = $('banner'); el.textContent = name; el.classList.remove('show'); void el.offsetWidth; el.classList.add('show');
  }
  zoneNow = name;
}
// ---------- bone piles ----------
// A beaten skeleton falls apart into a little heap of bones, and its skull bounces off the top.
// When it comes back, the heap rattles and the bones pull themselves together.
const boneMat = toon('#f1e8d4'), socketMat = toon('#3a2a2a');
const boneGeo = { shaft: new THREE.CylinderGeometry(0.07, 0.07, 0.7, 6), knob: new THREE.SphereGeometry(0.11, 8, 6),
  skull: new THREE.SphereGeometry(0.3, 14, 10), jaw: new THREE.BoxGeometry(0.34, 0.14, 0.26), eye: new THREE.SphereGeometry(0.075, 8, 6) };
const boneMesh = (geo, mat, x, y, z) => { const m = new THREE.Mesh(geo); m.position.set(x, y, z); m.castShadow = true; registerMesh(m, mat); return m; };
function makeBone() {
  const g = new THREE.Group();
  g.add(boneMesh(boneGeo.shaft, boneMat, 0, 0, 0));
  for (const y of [-0.35, 0.35]) for (const x of [-0.06, 0.06]) g.add(boneMesh(boneGeo.knob, boneMat, x, y, 0));
  return g;
}
function makeSkull() {
  const g = new THREE.Group();
  g.add(boneMesh(boneGeo.skull, boneMat, 0, 0.3, 0));
  g.add(boneMesh(boneGeo.jaw, boneMat, 0, 0.08, 0.1));
  for (const x of [-0.11, 0.11]) g.add(boneMesh(boneGeo.eye, socketMat, x, 0.34, 0.24));
  return g;
}
const piles = [];
function collapse(e) {
  const g = new THREE.Group(), s = e.T.boss ? 2.2 : 1.3;
  for (let i = 0; i < 6; i++) {
    const b = makeBone(); const a = (i / 6) * Math.PI * 2 + rng();
    b.position.set(Math.cos(a) * 0.35 * rng(), 0.08 + (i % 3) * 0.1, Math.sin(a) * 0.35 * rng());
    b.rotation.set(Math.PI / 2 + (rng() - 0.5) * 0.5, rng() * 6, (rng() - 0.5) * 0.4);
    b.userData.rest = b.position.clone();
    g.add(b);
  }
  const skull = makeSkull(); skull.position.set(0, 0.3, 0); g.add(skull);
  g.position.set(e.pos.x, 0, e.pos.z); g.scale.setScalar(s); g.rotation.y = rng() * 6;
  scene.add(g);
  e.root.visible = false;
  burst(e.pos.clone().setY(0.8), '#f1e8d4', 18, 4, 1.1);
  e.pile = { g, skull, vy: 6, sx: (rng() - 0.5) * 2.2, sz: (rng() - 0.5) * 2.2, rattle: 0 };
  piles.push(e.pile);
}
function reassemble(e) {
  const P = e.pile;
  if (!P) { e.root.position.set(e.home.x, 0, e.home.y); e.root.visible = true; return; }
  P.rattle = 0.9;
  e.root.position.set(P.g.position.x, 0, P.g.position.z);
  later(0.9, () => {
    scene.remove(P.g); piles.splice(piles.indexOf(P), 1); e.pile = null;
    e.root.visible = true;
  });
}
function pileTick(dt) {
  for (const P of piles) {
    const k = P.skull.position;
    if (P.vy !== null) {
      // the skull hops off the heap, bounces, and settles beside it
      P.vy -= 22 * dt; k.y += P.vy * dt; k.x += P.sx * dt; k.z += P.sz * dt; P.skull.rotation.x += P.sx * dt * 3;
      if (k.y < 0.02) { k.y = 0.02; if (Math.abs(P.vy) < 2) { P.vy = null; P.skull.rotation.x = 0; } else { P.vy = -P.vy * 0.45; P.sx *= 0.6; P.sz *= 0.6; } }
    }
    if (P.rattle > 0) {
      P.rattle -= dt;
      const t = 1 - Math.max(0, P.rattle) / 0.9;
      for (const b of P.g.children) {
        if (b === P.skull) { k.lerp(new THREE.Vector3(0, 0.3 + t * 1.2, 0), t); continue; }
        b.position.copy(b.userData.rest).add(new THREE.Vector3((rng() - 0.5) * 0.12, t * 0.9 + (rng() - 0.5) * 0.12, (rng() - 0.5) * 0.12));
      }
    }
  }
}
// ---------- loot ----------
const lootPops = [];
const iconTex = {};
// A little item picture pops out of a beaten monster and floats up, so you can see what dropped.
// Epic, Legendary and Mythic drops shoot up a pillar of light in their rarity colour, so you never miss them.
const beamGeo = new THREE.CylinderGeometry(0.22, 0.45, 9, 12, 1, true).translate(0, 4.5, 0);
function lootBeam(pos, rar) {
  const col = rar >= 5 ? '#ff3a4a' : RARITY[rar].col;
  const m = new THREE.Mesh(beamGeo, new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.42, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false }));
  m.position.set(pos.x, 0, pos.z); m.layers.set(1); scene.add(m);
  burst(pos.clone().setY(1.2), col, 30, 4, 1.4);
  if (rar >= 4) sfx('win');
  tween(3, (k) => { m.material.opacity = 0.42 * (k < 0.15 ? k / 0.15 : 1 - (k - 0.15) / 0.85); m.scale.set(1 + k * 0.5, 0.3 + Math.min(1, k * 4) * 0.7, 1 + k * 0.5); }, () => { scene.remove(m); m.material.dispose(); });
}
function popLoot(pos, item, delay = 0, rar = item === 'chest' ? 0 : itemRarIx(item)) {
  if (rar >= 3) later(delay, () => lootBeam(pos, rar));
  later(delay, () => {
    if (!iconTex[item]) { const t = new THREE.TextureLoader().load(ICONS[item]); t.colorSpace = THREE.SRGBColorSpace; iconTex[item] = t; }
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: iconTex[item], depthTest: false, fog: false, transparent: true }));
    sp.scale.setScalar(1.3); sp.layers.set(1); sp.renderOrder = 6;
    sp.position.copy(pos).add(new THREE.Vector3((rng() - 0.5) * 1.5, 1.6, (rng() - 0.5) * 1.5));
    scene.add(sp); lootPops.push({ sp, t: 0 });
  });
}
function rollLoot(e) {
  const at = e.pos.clone(), got = [];
  const give = (k, n = 1) => { addItem(k, n); got.push(n > 1 ? `${n} × ${ITEMS[k].toLowerCase()}` : ITEMS[k].toLowerCase()); popLoot(at, k, got.length * 0.15); };
  if (e.T.boss) {
    give('dark_essence', 3);
    if (rng() < 0.4) give('ruby');
    if (rng() < 0.2) give('treasure_map');
    if (rng() < 0.06) { give('dark_omen'); toast('A DARK OMEN! Take it to a freed town to call the monsters back.', ICONS.dark_omen, true); }
    if (rng() < 0.12) { give('golden_crown'); toast('A tiny golden crown! Marta will pay a fortune for that.', ICONS.golden_crown, true); }
    // mythic: about one in a hundred Chapter 4 boss kills, one in two hundred world bosses
    const myth = Object.keys(WEAPONS).filter((k) => WEAPONS[k].mythic && !WEAPONS[k].price && !S.owned.includes(k)); // shop mythics (Dark Blade) never drop
    const mChance = e.T.world ? 0.005 : e.inside === 'magma' ? 0.06 : e.inside === 'sands' ? 0.01 : 0;
    if (myth.length && rng() < mChance) { const mk = myth[Math.floor(rng() * myth.length)]; S.owned.push(mk); popLoot(at, 'chest', 0.8, 5); toast(`MYTHIC DROP!!! ${WEAPONS[mk].name}! Almost nobody has one of these.`, gearIcon(WEAPONS[mk]), true); burst(at.clone().setY(2), '#b0182a', 80, 9, 1.8); if (net.on) sendChat(`I just found a MYTHIC ${WEAPONS[mk].name}!`); }
    cosDrop(e, at, true);
    const wk = BOSS_WEAPON[e.type];
    if (wk && !S.owned.includes(wk) && rng() < 0.35) { S.owned.push(wk); popLoot(at, 'chest', 0.6); toast(`${gearRarity(WEAPONS[wk])[1].toUpperCase()} DROP: ${WEAPONS[wk].name} (${gearStats(WEAPONS[wk])})! Equip it from your bag.`, ICONS[WEAPONS[wk].type], true); }
  } else {
    // v65: drops from ordinary monsters are about half as common as before (Callum: "drops shouldnt be so common")
    if (rng() < 0.25) give('bone_dust');
    if (rng() < (e.type === 'skel_minion' ? 0.04 : 0.075)) give('dark_essence');
    if (rng() < 0.05) give(['bread', 'pie'][rng() < 0.7 ? 0 : 1]);
    // treasures: rare, and worth selling
    if (rng() < (e.type === 'skel_minion' ? 0.015 : 0.03)) give('silver_ring');
    if (rng() < (e.type === 'skel_minion' ? 0.003 : 0.0075)) { give('ruby'); toast('A ruby! That will sell for a lot.', ICONS.ruby, true); }
    cosDrop(e, at, false);
    // Champions always drop something worth having
    if (e.T.elite && rng() < 0.25) give('treasure_map');
    else if (!e.temp && rng() < 0.004) give('treasure_map');
    if (e.T.elite) { give('dark_essence', 2); give(rng() < 0.5 ? 'silver_ring' : 'ruby'); toast(`You beat a ${e.T.name}! Champions carry better loot.`, ICONS.star, true); }
    // v68: Magma Caverns treasures. Shards often, obsidian skulls now and then, and dragons carry their hearts
    if (e.inside === 'magma') {
      if (rng() < (e.T.dragon ? 1 : 0.45)) give('magma_shard', e.T.dragon ? 3 + Math.floor(rng() * 4) : 1);
      if (!e.T.dragon && rng() < 0.04) { give('obsidian_skull'); toast('An obsidian skull! Traders pay well for those.', ICONS.obsidian_skull, true); }
      if (e.T.dragon && rng() < (e.T.lv >= 80 ? 0.35 : 0.2)) { give('dragon_heart'); toast('A DRAGON HEART! It is still warm... and worth a fortune.', ICONS.dragon_heart, true); }
      const myth = Object.keys(WEAPONS).filter((k) => WEAPONS[k].mythic && !WEAPONS[k].price && !S.owned.includes(k));
      if (e.T.dragon && myth.length && rng() < (e.T.lv >= 80 ? 0.012 : 0.006)) { const mk = myth[Math.floor(rng() * myth.length)]; S.owned.push(mk); popLoot(at, 'chest', 0.8, 5); toast(`MYTHIC DROP!!! ${WEAPONS[mk].name}! Almost nobody has one of these.`, gearIcon(WEAPONS[mk]), true); burst(at.clone().setY(2), '#b0182a', 80, 9, 1.8); if (net.on) sendChat(`I just found a MYTHIC ${WEAPONS[mk].name}!`); }
    }
    // very rare: a shop weapon you don't own yet
    if (rng() < 0.012) {
      const pool = Object.keys(GEAR).filter((k) => !GEAR[k].unique && GEAR[k].price > 0 && GEAR[k].price <= 160 && !S.owned.includes(k));
      if (pool.length) { const wk = pool[Math.floor(rng() * pool.length)]; S.owned.push(wk); popLoot(at, 'chest', 0.4); toast(`Rare drop: ${GEAR[wk].name}! Equip it from your bag.`, gearIcon(GEAR[wk]), true); }
    }
  }
  if (got.length) floatText(at.clone().setY(3), got.join(', '), 'gain');
}
// ---------- treasure chests (open one and spin your luck!) ----------
const chests = [];
const CHEST_SPOTS = [[6 * VS, 26 * VS], [-30 * VS, 22 * VS], [36 * VS, -26 * VS], [-12 * VS, -38 * VS], [ZONES.glimmer.x + 16, ZONES.glimmer.z - 18], [ZONES.crags.x - 12, ZONES.crags.z + 20],
  [ZONES.meadow.x - 16, ZONES.meadow.z + 12], [ZONES.hollow.x - 26, ZONES.hollow.z - 14], [70, 60], [-64, 70], [-70, -60], [66, -66]];
function buildChests() {
  for (const [x, z] of CHEST_SPOTS) {
    const m = lib.chest_gold.clone(true); stylize(m); m.position.set(x, 0, z); m.scale.setScalar(1.3); m.rotation.y = rng() * 6; scene.add(m);
    const glow = new THREE.PointLight('#ffd86b', 6, 6, 1.6); glow.position.set(x, 1.6, z); scene.add(glow);
    chests.push({ x, z, m, glow, reach: 2.6, open: false, at: 0 });
    colliders.push({ x, z, r: 0.9 });
  }
}
const LUCK = [
  [40, 'coins', () => { const c = 15 + Math.floor(rng() * 50); S.coins += c; return [`${c} coins!`, ICONS.coins]; }],
  [22, 'food', () => { const k = ['bread', 'pie', 'stew'][Math.floor(rng() * 3)]; addItem(k, 2); return [`2 × ${ITEMS[k].toLowerCase()}!`, ICONS[k]]; }],
  [18, 'xp', () => { if (rng() < 0.5) { giveHeroXp(150); return ['150 hero XP!', ICONS.star]; } const sk = SKILLS[Math.floor(rng() * 3)][0]; giveXp(sk, 150); return [`150 ${SKILL_NAME[sk]} XP!`, ICONS[sk]]; }],
  [8, 'jackpot', () => { S.coins += 150; burst(player.pos.clone().setY(2), '#ffe07a', 90, 9, 1.6); return ['JACKPOT! 150 coins!', ICONS.coins]; }],
  [12, 'prank', () => { player.air = true; player.vy = 18; hurtPlayer(3); burst(player.pos.clone().setY(1), '#ff9af0', 60, 6, 1.2); return ['Boing! A spring-loaded prank!', ICONS.chest]; }],
];
// Opening a chest spins the treasure roulette: lights race round eight prize panels, you hit STOP,
// and it slows down onto your prize. The panels are the odds: 3 coins, 2 food, 1 XP, 1 jackpot, 1 prank.
const WHEEL = ['coins', 'food', 'xp', 'coins', 'jackpot', 'food', 'coins', 'prank'];
const WHEEL_LOOK = { coins: ['Coins', 'coins', '#ffd84a'], food: ['Snacks', 'pie', '#ff9f6b'], xp: ['XP', 'star', '#8fd0ff'], jackpot: ['JACKPOT', 'chest', '#ff6bd0'], prank: ['Prank!', 'chest', '#b48cff'] };
let roulette = null;
function openChest(c) {
  if (c.open || roulette) return;
  c.open = true; c.at = now + 180; c.m.visible = false; c.glow.visible = false;
  burst(new THREE.Vector3(c.x, 1.2, c.z), '#ffe07a', 40, 6, 1.4);
  spinWheel('Treasure Roulette!');
}
function spinWheel(title) {
  if (roulette) return;
  sfx('win');
  const el = $('roulette');
  el.innerHTML = `<div class="rl-wrap"><div class="rl-title">${title}</div><div class="rl-ring">${WHEEL.map((k, i) => {
    const a = (i / WHEEL.length) * Math.PI * 2 - Math.PI / 2, [nm, ic, col] = WHEEL_LOOK[k];
    return `<div class="rl-p" style="--x:${Math.cos(a) * 40}%;--y:${Math.sin(a) * 40}%;--c:${col}"><img src="${ICONS[ic]}" alt=""><b>${nm}</b></div>`;
  }).join('')}<button class="rl-stop" id="rl-stop">STOP!</button></div><div class="rl-hint">Press ${keyOf('interact')}, Space or tap STOP</div></div>`;
  el.hidden = false; document.body.classList.add('rouletting');
  const panels = [...el.querySelectorAll('.rl-p')];
  roulette = { el, panels, pos: 0, speed: 16, stopping: false, done: false, t0: performance.now(), last: performance.now(), lit: -1 };
  $('rl-stop').onclick = stopRoulette;
  requestAnimationFrame(rouletteFrame);
}
function stopRoulette() {
  const R = roulette;
  if (!R || R.stopping) { if (R && R.done) closeRoulette(); return; }
  R.stopping = true;
  // pick where it lands now, then ease the lights onto that panel
  const landOn = Math.floor(rng() * WHEEL.length);
  const cur = R.pos, base = Math.ceil(cur) + WHEEL.length * 2;
  R.target = base + ((landOn - (base % WHEEL.length)) + WHEEL.length) % WHEEL.length;
  R.from = cur; R.st = performance.now(); R.dur = 1700 + (R.target - cur) * 20;
  $('rl-stop').textContent = '...';
}
function rouletteFrame(t) {
  const R = roulette; if (!R) return;
  const dt = Math.min(0.1, (t - R.last) / 1000); R.last = t;
  if (!R.stopping) R.pos += R.speed * dt;
  else if (!R.done) {
    const k = Math.min(1, (t - R.st) / R.dur), e = 1 - Math.pow(1 - k, 3);
    R.pos = R.from + (R.target - R.from) * e;
    if (k >= 1) { R.done = true; R.pos = R.target; }
  }
  const lit = Math.floor(R.pos + 0.0001) % WHEEL.length;
  if (lit !== R.lit) { if (R.lit >= 0) R.panels[R.lit].classList.remove('lit'); R.panels[lit].classList.add('lit'); R.lit = lit; sfx('tick'); }
  if (R.done && !R.paid) { R.paid = true; landRoulette(); }
  if (!R.done || R.el.querySelector('.rl-result')) requestAnimationFrame(rouletteFrame);
}
function landRoulette() {
  const R = roulette, k = WHEEL[R.lit], pick = LUCK.find((l) => l[1] === k);
  R.panels[R.lit].classList.add('win');
  const [text, icon] = pick[2]();
  sfx(k === 'jackpot' ? 'jackpot' : k === 'prank' ? 'boing' : 'win');
  if (k !== 'prank') burst(player.pos.clone().setY(2), k === 'jackpot' ? '#ff9af0' : '#ffe07a', k === 'jackpot' ? 90 : 40, 7, 1.5);
  const res = document.createElement('div'); res.className = `rl-result ${k}`;
  res.innerHTML = `<img src="${icon}" alt=""><span>${text}</span><button class="primary" id="rl-ok">Yay!</button>`;
  R.el.querySelector('.rl-wrap').appendChild(res);
  $('rl-ok').onclick = closeRoulette;
  $('rl-stop').textContent = k === 'prank' ? 'Oops!' : 'WIN!';
  refreshUI(); save();
}
function closeRoulette() {
  if (!roulette) return;
  roulette.el.hidden = true; roulette.el.innerHTML = ''; roulette = null; document.body.classList.remove('rouletting');
}
// ---------- doors ----------
let where = 'out', fading = false;
function buildDoors() {
  const geo = new THREE.RingGeometry(0.9, 1.25, 32);
  const ring = (x, z) => {
    const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: '#ffe9a0', transparent: true, opacity: 0.8, depthWrite: false, fog: false }));
    m.rotation.x = -Math.PI / 2; m.position.set(x, 0.1, z); m.layers.set(1); scene.add(m); doorRings.push(m);
  };
  for (const I of Object.values(INTERIORS)) { ring(I.outside.x, I.outside.z); ring(I.room.door.x, I.room.door.z - 0.6); }
}
const doorRings = [];
function goThrough(to) {
  fading = true; held = false; mouseHeld = false; moveTarget = null; pending = null; marker.visible = false; cancelTask(); closeDialog();
  $('fade').classList.add('on'); sfx('door');
  setTimeout(() => {
    const pp = player.pos;
    if (to === 'out') {
      const I = INTERIORS[where];
      pp.set(I.exitTo.x, 0, I.exitTo.z); player.root.rotation.y = 0;
    } else {
      const I = INTERIORS[to];
      pp.set(I.room.door.x, 0, I.room.door.z - 3); player.root.rotation.y = Math.PI;
      toast(I.name, null);
    }
    where = to;
    camPos.copy(pp).setY(0).add(CAM_OFF.clone().multiplyScalar(zoom * (camera.aspect < 1 ? 1.3 : 1)));
    $('fade').classList.remove('on');
    setTimeout(() => { fading = false; }, 250);
  }, 320);
}
// ---------- ships between lands ----------
const chapter1Done = () => ['st_dragon', 'st_crags', 'st_glimmer', 'st_hollow'].every((k) => S.quests[k] && S.quests[k].state === 'done') && (S.quests.st_socket.state === 'done' || S.quests.st_frost1.state !== 'todo');
function openSail(npc) {
  talking = npc;
  const dests = ['out', ...Object.keys(LANDS)].filter((k) => k !== where);
 const marshOpen = S.quests.st_thaw && S.quests.st_thaw.state === 'done', sandsOpen = S.quests.st_choice && S.quests.st_choice.state === 'done';
  const text = where === 'out'
    ? (sandsOpen ? 'Ahoy! The whole map is yours now: the snowy north, the soggy marsh, and the hot, clanky Brassbolt Sands in the east. Bring a hat for the desert!' : marshOpen ? 'Ahoy! Where to, hero? North to the snow, or south to the soggy, froggy marsh? Both are far tougher than the valley.'
      : chapter1Done() ? 'Ahoy! The King says you are bound for Frostwhisker Peaks. Wrap up warm, it is snowing up there! I sail to Gobbler Marsh too, though it is VERY dangerous for now.'
        : "Ahoy! I sail to Frostwhisker Peaks in the north and Gobbler Marsh in the south. The monsters there are much tougher than the valley's. The King will send you in later chapters, but I can take you for a look now if you are brave.")
    : `Where to next? The sea is calm and the biscuits are fresh.`;
  const d = $('dialog');
  d.innerHTML = '<h3></h3><p></p><div class="row"></div>';
  d.querySelector('h3').textContent = npc.name; d.querySelector('p').textContent = text;
  const row = d.querySelector('.row');
  for (const to of dests) { const go = document.createElement('button'); go.className = 'primary'; go.textContent = to === 'out' ? 'Sail home' : LANDS[to].optional ? `Sail to ${LANDS[to].name} (Lv 28+ monsters!)` : `Sail to ${LANDS[to].name}`; go.onclick = () => { closeDialog(); sailTo(to); }; row.appendChild(go); }
  const no = document.createElement('button'); no.textContent = 'Not yet'; no.onclick = closeDialog; row.appendChild(no);
  showDialog(d, { talky: true });
  npc.actor.face(player.pos.x, player.pos.z);
}
function sailTo(to, at = null, label = null) {
  if (fading) return;
  fading = true; held = false; mouseHeld = false; moveTarget = null; pending = null; marker.visible = false; cancelTask();
  const name = to === 'out' ? 'Jerry Valley' : LANDS[to].name;
  $('fade').dataset.label = label || `Sailing to ${name}...`; $('fade').classList.add('on', 'sail'); sfx('door');
  setTimeout(() => {
    const pp = player.pos, A = at || (to === 'out' ? VALLEY_DOCK.arrive : LANDS[to].arrive);
    pp.set(A.x, 0, A.z); player.root.rotation.y = to === 'out' ? Math.PI / 2 : Math.PI;
    where = to;
    camPos.copy(pp).setY(0).add(CAM_OFF.clone().multiplyScalar(zoom * (camera.aspect < 1 ? 1.3 : 1)));
    setTimeout(() => {
      $('fade').classList.remove('on', 'sail');
      toast(to === 'out' ? 'Home sweet Jerry Valley!' : `Welcome to ${name}!`, null, true);
      pathArrive();
      setTimeout(() => { fading = false; }, 250);
      save(); refreshUI();
    }, 1100);
  }, 400);
}
// ---------- fast travel ----------
// From the big map you can jump straight to the village of any land you have unlocked, as long as
// nothing is fighting you. It saves a long walk back to the quest giver or the ship.
const inCombat = () => enemies.some((e) => e.hp > 0 && e.state !== 'idle' && e.state !== 'walk' && e.state !== 'return' && e.state !== 'dead' && e.inside === where && Math.hypot(e.pos.x - player.pos.x, e.pos.z - player.pos.z) < 26);
function travelSpots() {
  const out = [{ w: 'out', name: 'Jerry Valley (village well)', at: { x: 0, z: 6 } }];
  if (INTERIORS.castle && INTERIORS.castle.exitTo) out.push({ w: 'out', name: 'Castle gate (Jerry Valley)', at: INTERIORS.castle.exitTo });
  out.push({ w: 'out', name: 'Harbour (Jerry Valley)', at: VALLEY_DOCK.arrive });
  for (const [id, L] of Object.entries(LANDS)) if (landOpen(id)) out.push({ w: id, name: `${L.villageName || L.name} (${L.name})`, at: { x: L.village.x, z: L.village.z + 4 } });
  return out;
}
function fastTravel(i) {
  const T = travelSpots()[i]; if (!T || !player) return;
  if (player.dead || bossIntro || roulette) return;
  if (inCombat()) { toast('You can\'t fast travel in the middle of a fight!', ICONS.boot); return; }
  if (!LANDS[where] && where !== 'out') { toast('Step outside first, then fast travel.', ICONS.boot); return; }
  toggleBigMap(false); closeDialog(); closeSheet();
  sailTo(T.w, T.at, T.w === where ? `Travelling to ${T.name.split(' (')[0]}...` : `Sailing to ${T.name.split(' (')[0]}...`);
}
function checkDoors() {
  if (fading || !player || player.dead) return;
  const pp = player.pos;
  if (where === 'out') {
    for (const [id, I] of Object.entries(INTERIORS)) if (Math.hypot(pp.x - I.outside.x, pp.z - I.outside.z) < 1.3) { goThrough(id); return; }
  } else {
    if (!INTERIORS[where]) return;
    const d = INTERIORS[where].room.door;
    if (pp.z > d.z && Math.abs(pp.x - d.x) < 2.6) goThrough('out');
  }
}
// v65: a new hero's screen starts simple. Extra buttons appear as you level up (nothing is taken away for good):
//   level 3: the charged attack button (chat is open from the start); level 4: the Crew menu and the rest of the hotbar.
function hudUnlocks() { return [[3, 'gate-special', `New: your charged attack button! Hold ${keyOf('charge')} (or hold the star button), then let go.`], [4, 'gate-crew', 'New: the Crew menu. Team up with the valley adventurers.']]; }
function hudGate() {
  const L = heroLvl();
  for (const [lv, cls] of hudUnlocks()) document.body.classList.toggle(cls, L < lv);
}
function unlockNotes(before, after) {
  const msgs = hudUnlocks().filter(([lv]) => before < lv && after >= lv).map((u) => u[2]);
  if (msgs.length) setTimeout(() => toast(msgs.join(" "), ICONS.star, true), 1500);
}
// v93: just the health bar (healing while you rest used to redo the whole HUD, hotbar and quest list)
function hpUi() {
  const mh = maxHp();
  $('hpfill').style.width = `${Math.max(0, (S.hp / mh) * 100)}%`; setText($('hptext'), `${Math.max(0, Math.ceil(S.hp))} / ${mh}`);
}
function refreshUI() {
  if (!S.started) return;
  hudGate();
  $('status').classList.toggle('compact', !S.hudOpen); $('status').classList.toggle('pts', freePoints() > 0 || perksDue().length > 0);
  $('hudmore').setAttribute('aria-expanded', String(!!S.hudOpen)); $('hudmore').textContent = S.hudOpen ? '▴' : '▾';
  const mh = maxHp(); if (S.hp > mh) S.hp = mh;
  $('hpfill').style.width = `${Math.max(0, (S.hp / mh) * 100)}%`;
  $('hptext').textContent = `${Math.max(0, Math.ceil(S.hp))} / ${mh}`;
  { const L = heroShown(), lo = shownXp(L), hi = shownXp(L + 1), max = L >= LV_CAP;
    const k = max ? 1 : Math.max(0, Math.min(1, (S.hero.xp - lo) / (hi - lo)));
    $('xpfill').style.width = `${(k * 100).toFixed(1)}%`;
    $('xptext').textContent = max ? `Level ${L} · max level` : `Level ${L} · ${Math.floor(S.hero.xp - lo).toLocaleString()} / ${(hi - lo).toLocaleString()} XP`; }
  $('coinval').textContent = S.coins;
  renderChapter();
  const active = Object.keys(QUESTS).filter((k) => S.quests[k].state === 'active');
  renderHotbar();
  const tracked = trackedQuest();
  $('tracker').innerHTML = active.map((k) => `<button class="trk${k === tracked ? ' on' : ''}" data-track="${k}" title="Follow this quest"><b>${k === tracked ? '&#10148; ' : ''}${QUESTS[k].name}</b><br>${questReady(k) ? `Return to ${npcName(QUESTS[k].giver)}` : trackLine(k)}</button>`).join('') + (active.length > 1 ? `<small class="trkmore">+${active.length - 1} more quest${active.length > 2 ? 's' : ''} · open ▾</small>` : '');
  // nothing on yet: point at the next story quest to pick up
  if (!active.length) { const nx = Object.keys(QUESTS).find((k) => QUESTS[k].story && storyOpen(k) && S.quests[k].state === 'todo'); if (nx) $('tracker').innerHTML = `<button class="trk on" data-track="${nx}" title="Follow this quest"><b>&#10148; Next: ${QUESTS[nx].name}</b><br>Talk to ${npcName(QUESTS[nx].giver)}</button>`; }
  $('tracker').querySelectorAll('[data-track]').forEach((b) => { b.onclick = (e) => { e.stopPropagation(); S.track = b.dataset.track; refreshUI(); save(); }; });
  for (const n of npcs) {
    if (n.shop || n.bank) { n.marker.userData.draw('$'); continue; }
    if (n.king) { const st = storyStep().filter((k) => QUESTS[k].giver === 'king'); n.marker.userData.draw(st.some(questReady) ? '?' : st.some((q) => S.quests[q].state === 'todo') ? '!' : '♛'); continue; }
    if (n.id === 'cogsworth' && S.quests.st_sphinx && S.quests.st_sphinx.state === 'active' && !questReady('st_sphinx')) { n.marker.userData.draw('?'); continue; }
    if (n.lines && !sideQuestOf(n.id)) { n.marker.userData.draw(''); continue; }
    if (n.sail) { n.marker.userData.draw('⚓'); continue; }
    let qid = sideQuestOf(n.id);
    if (!qid) qid = Object.keys(QUESTS).find((k) => QUESTS[k].giver === n.id && storyOpen(k) && S.quests[k].state !== 'done');
    if (!qid) { n.marker.userData.draw(''); continue; }
    const st = S.quests[qid].state;
    n.marker.userData.draw(st === 'todo' ? '!' : questReady(qid) ? '?' : '');
  }
  if (!$('sheet').hidden && sheetMode !== 'opts' && sheetMode !== 'look') renderSheet();
}

function renderSheet() {
  const el = $('sheet');
  if (sheetMode === 'craft') { renderCraft(el); return; }
  if (sheetMode === 'crew') { renderCrew(el); return; }
  if (sheetMode === 'card') { renderCard(el); return; }
  if (sheetMode === 'skills') {
    const L = heroShown(), cur = shownXp(L), next = shownXp(Math.min(LV_CAP, L + 1)), free = freePoints();
    const pct = L >= LV_CAP ? 100 : ((S.hero.xp - cur) / (next - cur)) * 100;
    const effect = statEffect();
    const w = W();
    el.innerHTML = `<h3>Hero <small>Level ${L}</small></h3>
      <div class="herolvl"><div class="xp"><i style="width:${pct}%"></i></div><small>${L >= LV_CAP ? 'Max level' : `${Math.floor(S.hero.xp - cur)} / ${next - cur} XP to level ${L + 1}`}</small></div>
      <div class="stats">${Object.entries(STATS).map(([k, [nm, ic]]) => `<div class="stat"><img src="${ICONS[ic]}" alt=""><span class="nm">${nm}</span><span class="lv">${stat(k)}</span><small>${effect[k]}</small>${free > 0 ? plusBtns(k, nm, free) : ''}</div>`).join('')}</div>
      <p class="hint">${free > 0 ? `<b>${free} point${free > 1 ? 's' : ''} to spend.</b> ` : ''}You get ${FREE_PER_LEVEL * 2} more points each level (and +2 to every stat). Master Orrin in Jerry Village resets them for coins.</p>${perksHtml()}
      <h4 class="sub">Weapon</h4><div class="gearbtn now"><b><img src="${ICONS[w.type]}" alt="">${w.name}</b><span>${gearStats(w)}</span></div>
      <h4 class="sub">Gathering</h4><div class="skills">${SKILLS.filter(([k]) => k !== 'crafting').map(([k, nm]) => {
      const l = lvl(k), c0 = XPT[l], n0 = XPT[Math.min(99, l + 1)];
      const pc = l >= 99 ? 100 : ((S.xp[k] - c0) / (n0 - c0)) * 100;
      return `<div class="skill" title="${Math.floor(S.xp[k])} XP"><img src="${ICONS[k]}" alt=""><span class="nm">${nm}</span><span class="lv">${l}</span><div class="xp"><i style="width:${pc}%"></i></div></div>`;
    }).join('')}</div><p class="hint">Skills level up as you use them.</p>${worthHtml()}`;
    el.querySelectorAll('[data-stat]').forEach((b) => { b.onclick = () => spendPoint(b.dataset.stat, +b.dataset.n || 1); });
    el.querySelectorAll('[data-perkpick]').forEach((b) => { b.onclick = () => openPerkPick(); });
  } else if (sheetMode === 'bag') { renderBag(el); return;
  } else if (sheetMode === 'bagOld') {
    const items = Object.entries(S.inv);
    const slots = [];
    for (let i = 0; i < Math.max(16, Math.ceil(items.length / 4) * 4); i++) {
      const it = items[i];
      slots.push(!it ? '<div class="slot empty"></div>' : FOOD[it[0]]
        ? `<div class="slotwrap"><button class="slot food" data-eat="${it[0]}" title="Eat ${ITEMS[it[0]]} (heals ${FOOD[it[0]].heal})"><img src="${ICONS[it[0]]}" alt="${ITEMS[it[0]]}"><span>${it[1]}</span></button><button class="pin" data-pin="${it[0]}" title="Put on hotbar" aria-label="Put ${ITEMS[it[0]]} on the hotbar" aria-pressed="${(S.hotbar || []).includes(it[0])}">+</button></div>`
        : `<div class="slot" title="${ITEMS[it[0]]}"><img src="${ICONS[it[0]]}" alt="${ITEMS[it[0]]}"><span>${it[1]}</span></div>`);
    }
    const group = (slot, title) => {
      const mine = S.owned.filter((k) => GEAR[k] && GEAR[k].slot === slot);
      return `<h4 class="sub">${title}</h4><div class="gearlist">${mine.map((k) => `<div class="gearwrap"><button class="gearbtn" data-gear="${k}" aria-pressed="${S.equip[slot] === k}"><b><img src="${gearIcon(GEAR[k])}" alt="">${GEAR[k].name}</b><span>${gearStats(GEAR[k])}${GEAR[k].unique ? ' · boss drop' : ''}</span></button><button class="pin" data-pin="${k}" title="Put on hotbar" aria-label="Put ${GEAR[k].name} on the hotbar" aria-pressed="${(S.hotbar || []).includes(k)}">+</button></div>`).join('')}</div>`;
    };
    el.innerHTML = `<h3>Bag <small>${S.coins} coins${S.bank ? ` · ${S.bank} banked` : ''}</small></h3><div class="bag">${slots.join('')}</div>
      ${group('weapon', 'Weapons')}${group('shield', 'Shields')}${group('armour', 'Armour')}${S.owned.some((k) => GEAR[k] && GEAR[k].slot === 'gadget') ? group('gadget', 'Gadgets') : ''}
      <p class="hint">Press + to put something on your hotbar. Tap food (or press H) to eat and heal.</p>`;
    el.querySelectorAll('[data-eat]').forEach((b) => { b.onclick = () => eat(b.dataset.eat); });
    el.querySelectorAll('[data-pin]').forEach((b) => { b.onclick = () => { pinToHotbar(b.dataset.pin); renderSheet(); }; });
    el.querySelectorAll('[data-gear]').forEach((b) => { b.onclick = () => { const g = GEAR[b.dataset.gear]; S.equip[g.slot] = g.slot === 'gadget' && S.equip.gadget === b.dataset.gear ? null : b.dataset.gear; cancelTask(); equipGear(); buildGearBar(); updateTitle(); save(); renderSheet(); burst(player.pos.clone().setY(1.6), '#ffe07a', 20, 4); }; });
  } else if (sheetMode === 'quests') {
    // v92.2: a two-page quest journal. The list on the left (story, in progress, on offer, done),
    // the chosen quest on the right with who gave it, where, each objective with a bar, and the rewards.
    const st = (k) => S.quests[k].state, tracked = trackedQuest();
    const giverLand = (q) => { const n = npcs.find((m) => m.id === q.giver); const w = n && n.inside; return w && LANDS[w] ? w : 'out'; };
    // side quests in far lands only show up once you've got that far (the story has taken you there, or you're there now)
    const nearLand = (w) => w === 'out' || where === w || Object.keys(QUESTS).some((k) => QUESTS[k].story && QUESTS[k].land === w && st(k) !== 'todo');
    const all = Object.keys(QUESTS).filter((k) => QUESTS[k].story ? storyOpen(k) || st(k) !== 'todo' : st(k) !== 'todo' || nearLand(giverLand(QUESTS[k])));
    const story = all.filter((k) => QUESTS[k].story && st(k) !== 'done');
    const doing = all.filter((k) => !QUESTS[k].story && st(k) === 'active');
    const offered = all.filter((k) => !QUESTS[k].story && st(k) === 'todo' && sideQuestOf(QUESTS[k].giver) === k);
    const done = all.filter((k) => st(k) === 'done').reverse();
    if (!questSel || !all.includes(questSel)) questSel = tracked && all.includes(tracked) ? tracked : story[0] || doing[0] || offered[0] || done[0] || null;
    const status = (k) => st(k) === 'done' ? ['done', 'Done'] : questReady(k) ? ['ready', 'Hand in'] : st(k) === 'active' ? ['active', (() => { const o = questNeeds(k), h = o.reduce((a, x) => a + x.have, 0), n = o.reduce((a, x) => a + x.n, 0); return n > 1 ? `${h}/${n}` : 'Active'; })()] : ['todo', 'New'];
    const row = (k) => { const q = QUESTS[k], [c, t] = status(k); return `<button class="qrow ${c}${q.story ? ' story' : ''}${k === questSel ? ' sel' : ''}" data-q="${k}" aria-pressed="${k === questSel}">${k === tracked ? '<b class="qpin" title="Following">&#10148;</b>' : ''}<span class="qnm">${q.name}</span><span class="tag ${c}">${t}</span></button>`; };
    const group = (title, ks, open = true) => ks.length ? `<details class="qgroup"${open ? ' open' : ''}><summary>${title} <small>${ks.length}</small></summary>${ks.map(row).join('')}</details>` : '';
    let detail = '<p class="hint">No quests right now. Explore and talk to people with a <b>!</b> over their head.</p>';
    if (questSel) {
      const k = questSel, q = QUESTS[k], s0 = st(k), ready = questReady(k), on = tracked === k;
      const land = q.land && q.land !== 'out' ? q.land : giverLand(q);
      const objs = questNeeds(k).map((o) => { const ok = s0 === 'done' || o.have >= o.n; return `<div class="qobj${ok ? ' ok' : ''}"><span>${ok ? '&#10003; ' : ''}${o.label}</span><b>${s0 === 'done' ? o.n : o.have}/${o.n}</b><i style="--p:${s0 === 'done' ? 100 : (o.have / o.n * 100).toFixed(0)}%"></i></div>`; }).join('');
      const step = s0 === 'todo' ? `Talk to <b>${npcName(q.giver)}</b> to start this quest.` : ready ? `All done! Return to <b>${npcName(q.giver)}</b> for your reward.` : s0 === 'done' ? 'Completed.' : q.desc;
      const quote = s0 === 'done' ? q.done : s0 === 'todo' || !ready ? q.intro : q.ready;
      detail = `<div class="qpage${q.story ? ' story' : ''}">
        ${q.story ? `<small class="chapter">Main story · ${q.chapter}</small>` : '<small class="chapter side">Side quest</small>'}
        <h4>${q.name}</h4>
        <div class="qmeta"><span>&#128100; ${npcName(q.giver)}</span><span>&#128205; ${landName(land)}</span></div>
        <blockquote>${quote}</blockquote>
        <p class="qstep">${step}</p>
        ${objs ? `<div class="qneeds"><em>Objectives</em>${objs}</div>` : ''}
        <div class="qrew big"><em>Rewards</em>${rewardList(q).map(([ic, t]) => `<span><img src="${ic}" alt="">${t}</span>`).join('')}</div>
        ${s0 !== 'done' ? `<div class="row"><button class="trackbtn${on ? '' : ' primary'}" data-track="${k}" aria-pressed="${on}">${on ? '&#10148; Following' : 'Follow with the arrow'}</button></div>` : ''}
      </div>`;
    }
    el.innerHTML = `<h3>Quest journal <small>${done.length} done</small></h3>
      <div class="qjournal"><div class="qlist">
        ${group('&#9733; Main story', story)}${group('In progress', doing)}${group('On offer', offered)}${group('Completed', done, false)}
        ${!all.length ? '<p class="hint">Nothing yet!</p>' : ''}
      </div><div class="qdetail">${detail}</div></div>`;
    el.querySelectorAll('[data-q]').forEach((b) => { b.onclick = () => { questSel = b.dataset.q; renderSheet(); }; });
    el.querySelectorAll('[data-track]').forEach((b) => { b.onclick = () => { S.track = b.dataset.track; refreshUI(); save(); renderSheet(); }; });
  } else if (sheetMode === 'look') {
    const sw = (part, set = LOOK_COLOURS) => Object.entries(set).map(([k, [nm, c]]) => `<button class="swatch" data-part="${part}" data-col="${k}" title="${nm}" aria-label="${nm}" aria-pressed="${S.look[part] === k}" style="background:${c}"></button>`).join('');
    const pick = (part, set) => Object.entries(set).map(([k, nm]) => `<button class="hairbtn" data-opt="${part}" data-val="${k}" aria-pressed="${S.look[part] === k}">${nm}</button>`).join('');
    const styles = Object.entries(HAIR_STYLES).map(([k, nm]) => `<button class="hairbtn" data-hair="${k}" aria-pressed="${S.look.hair === k}">${nm}</button>`).join('');
    el.innerHTML = `<h3>Look</h3><div class="look">
      <h4>Outfit colour</h4><div class="swatches">${sw('outfit')}</div>
      <h4>Cape colour</h4><div class="swatches">${sw('trim')}</div>
      <h4>Skin tone</h4><div class="swatches">${sw('skin', SKIN_TONES)}</div>
      <h4>Eyes</h4><div class="toggles">${pick('eyeStyle', EYE_STYLES)}</div>
      <div class="swatches">${sw('eyes', EYE_COLOURS)}</div>
      <h4>Hair style</h4><div class="toggles">${styles}</div>
      <h4>Hair length</h4><div class="toggles">${pick('hairLen', HAIR_LENGTHS)}</div>
      <div class="swatches">${sw('hairCol', HAIR_COLOURS)}</div>
      <h4>Head</h4><div class="toggles">${pick('head', Object.fromEntries(Object.entries(HEAD_SIZES).map(([k, v]) => [k, v[0]])))}${pick('ears', { human: 'Round ears', elf: 'Elf ears' })}</div>
      <p class="hint">${S.look.hat ? 'Take off your helmet to show your face and hair.' : ''}</p>
      <h4>Show</h4><div class="toggles">
        <button id="l-hat" aria-pressed="${S.look.hat}">Helmet</button>
        <button id="l-cape" aria-pressed="${S.look.cape}">Cape</button></div>
      <p class="hint">Armour changes the colour of your arms and legs.</p></div>`;
    el.querySelectorAll('.swatch').forEach((b) => { b.onclick = () => { S.look[b.dataset.part] = b.dataset.col; if (['skin', 'eyes', 'hairCol'].includes(b.dataset.part)) S.look.hat = false; applyLook(); save(); renderSheet(); }; });
    el.querySelectorAll('[data-hair]').forEach((b) => { b.onclick = () => { S.look.hair = b.dataset.hair; if (S.look.hair !== 'none') S.look.hat = false; applyLook(); save(); renderSheet(); }; });
    el.querySelectorAll('[data-opt]').forEach((b) => { b.onclick = () => { S.look[b.dataset.opt] = b.dataset.val; S.look.hat = false; applyLook(); save(); renderSheet(); }; });
    $('l-hat').onclick = () => { S.look.hat = !S.look.hat; applyLook(); save(); renderSheet(); };
    $('l-cape').onclick = () => { S.look.cape = !S.look.cape; applyLook(); save(); renderSheet(); };
  } else if (sheetMode === 'opts') {
    el.innerHTML = `<h3>Options</h3><div class="opts">
      <button id="o-style" aria-pressed="${styled.on}">Storybook look: ${styled.on ? 'On' : 'Off'}</button>
      <button id="o-guide" aria-pressed="${S.guideOn !== false}">Quest arrow: ${S.guideOn !== false ? 'On' : 'Off'}</button>
      <h4>Graphics</h4>
      <div class="seg" id="o-gfx">${[['auto', 'Auto'], ['high', 'High'], ['medium', 'Medium'], ['low', 'Low']].map(([k, nm]) => `<button data-gfx="${k}" aria-pressed="${gfxMode === k}">${nm}</button>`).join('')}</div>
      <p class="hint">${gfxMode === 'auto' ? `Auto picks for your computer (now ${gfxLevel === 'high' ? 'High' : gfxLevel === 'medium' ? 'Medium' : 'Low'}).` : 'Low is smoothest on older computers and laptops.'}</p>
      <button id="o-full" aria-pressed="${isFull()}">Fullscreen: ${isFull() ? 'On' : 'Off'} <small>(${keyOf('full')})</small></button>
      <button id="o-fps" aria-pressed="${fpsShow}">Frame counter: ${fpsShow ? 'On' : 'Off'}</button>
      <h4>Time of day</h4>
      <div class="seg" id="o-tod">${[['cycle', 'Day and night'], ['day', 'Day'], ['golden', 'Golden hour'], ['night', 'Night']].map(([k, nm]) => `<button data-tod="${k}" aria-pressed="${(S.tod || 'cycle') === k}">${nm}</button>`).join('')}</div>
      <h4>Sound</h4>
      <label class="volrow">Music <input type="range" id="o-music" min="0" max="1" step="0.05" value="${(S.vol || {}).music ?? 0.55}"></label>
      <label class="volrow">Effects <input type="range" id="o-sfx" min="0" max="1" step="0.05" value="${(S.vol || {}).sfx ?? 0.8}"></label>
      <h4>Controls</h4>
      <p class="hint">Click a key box, then press the key you want. Backspace clears it, Esc cancels.</p>
      <div class="binds">${BIND_ACTIONS.map(([a, label]) => `<div class="bind"><span>${label}</span>${[0, 1].map((i) => `<button data-bind="${a}" data-slot="${i}" class="${bindCapture && bindCapture.act === a && bindCapture.slot === i ? 'waiting' : ''}">${bindCapture && bindCapture.act === a && bindCapture.slot === i ? 'Press a key…' : keyLabel(binds()[a][i])}</button>`).join('')}</div>`).join('')}</div>
      <button id="o-binds">Reset controls to default</button>
      <button id="o-reset" class="danger">Start over</button>
      ${net.on ? `<button id="o-slot">Switch hero</button><button id="o-out" class="primary">Log out (${net.user.name})</button>` : ''}
      <p class="hint">${net.on ? 'Your progress saves online, so it follows you to any computer.' : 'Progress saves in this browser.'}</p></div>`;
    $('o-style').onclick = () => { setStyled(!styled.on); renderSheet(); };
    $('o-guide').onclick = () => { S.guideOn = S.guideOn === false; save(); renderSheet(); };
    $('o-full').onclick = () => toggleFull();
    $('o-fps').onclick = () => { fpsShow = !fpsShow; try { localStorage.setItem('jq-fps', fpsShow ? '1' : ''); } catch (e) { /* private window */ } fpsMeter(0); renderSheet(); };
    el.querySelectorAll('[data-gfx]').forEach((b) => { b.onclick = () => { gfxSet(b.dataset.gfx); renderSheet(); }; });
    el.querySelectorAll('[data-bind]').forEach((b) => { b.onclick = () => { bindCapture = { act: b.dataset.bind, slot: +b.dataset.slot }; renderSheet(); }; });
    const vols = () => { S.vol = { music: +$('o-music').value, sfx: +$('o-sfx').value }; setVolumes(S.vol.music, S.vol.sfx); save(); };
    $('o-music').oninput = vols; $('o-sfx').oninput = () => { vols(); sfx('coin'); };
    if ($('o-slot')) $('o-slot').onclick = async () => { save(); resetting = true; await flushSave(); location.reload(); };
    if ($('o-out')) $('o-out').onclick = async () => { save(); resetting = true; await flushSave(); await signOut(); try { localStorage.removeItem(SAVE_KEY); } catch (e) { /* ignore */ } location.reload(); };
    $('o-binds').onclick = () => { delete S.binds; rebuildBinds(); save(); renderSheet(); };
    $('o-tod').querySelectorAll('button').forEach((b) => { b.onclick = () => { S.tod = b.dataset.tod; dayTick(0, true); save(); renderSheet(); }; });
    $('o-reset').onclick = () => {
      const b = $('o-reset');
      if (b.dataset.armed) { resetting = true; try { localStorage.removeItem(SAVE_KEY); } catch (e) { /* ignore */ } if (net.on) { slotBox.slots[slotBox.cur] = null; cloudSave(slotBox, { name: net.user.name, level: 1, worth: 0 }, true); setTimeout(() => location.reload(), 1500); } else location.reload(); }
      else { b.dataset.armed = '1'; b.textContent = 'Tap again to erase your progress'; }
    };
  }
}
let resetting = false;
function openSheet(mode) {
  if (mode === 'skills') mode = 'card'; // the hero sheet now lives on the hero card
  if (mode === 'craft') return; // crafting is switched off for now
  if (sheetMode === mode && !$('sheet').hidden) { closeSheet(); return; }
  sheetMode = mode; bagScrollTab = null; $('sheet').hidden = false; renderSheet(); document.body.classList.add('sheet-open'); document.body.classList.toggle('sheet-bag', mode === 'bag'); document.body.classList.toggle('sheet-quests', mode === 'quests');
  for (const m of ['skills', 'bag', 'quests', 'craft', 'crew', 'look', 'opts']) $(`b-${m}`).setAttribute('aria-pressed', String(m === mode || (m === 'skills' && mode === 'card')));
}
function closeSheet() { document.body.classList.remove('sheet-open', 'sheet-bag', 'sheet-quests'); $('sheet').hidden = true; sheetMode = null; for (const m of ['skills', 'bag', 'quests', 'craft', 'crew', 'look', 'opts']) $(`b-${m}`).setAttribute('aria-pressed', 'false'); }
for (const m of ['skills', 'bag', 'quests', 'craft', 'crew', 'look', 'opts']) $(`b-${m}`).addEventListener('click', () => { document.body.classList.remove('menu-open'); $('menutoggle').setAttribute('aria-expanded', 'false'); if (m === 'look') openCreator('edit'); else openSheet(m); });
$('menutoggle').addEventListener('click', () => { const open = document.body.classList.toggle('menu-open'); $('menutoggle').setAttribute('aria-expanded', String(open)); if (!open) closeSheet(); });

// dialogue
let talking = null;
// Pick how many to sell: a slider, - and + buttons, and quick picks.
function sellPicker(box, k, max, each, done, name = ITEMS[k], icon = ICONS[k]) {
  let n = Math.min(max, Math.max(1, Math.ceil(max / 2)));
  const draw = () => {
    box.innerHTML = `<div class="qtyhead"><img src="${icon}" alt=""><b>${name}</b><small>you have ${max} to sell · ${each} each</small></div>
      <div class="qtyrow"><button data-d="-1" aria-label="One less">−</button><input type="range" min="1" max="${max}" value="${n}" aria-label="How many"><button data-d="1" aria-label="One more">+</button><output>${n}</output></div>
      <div class="qtyrow quick">${[1, 5, 10].filter((q) => q < max).map((q) => `<button data-q="${q}">${q}</button>`).join('')}<button data-q="${Math.ceil(max / 2)}">Half</button><button data-q="${max}">All ${max}</button></div>
      <div class="row"><button class="primary" id="qtygo">Sell ${n} for ${n * each} coins</button><button id="qtyno">Cancel</button></div>`;
    const set = (v) => { n = Math.max(1, Math.min(max, v)); box.querySelector('input').value = n; box.querySelector('output').textContent = n; $('qtygo').textContent = `Sell ${n} for ${n * each} coins`; };
    box.querySelector('input').oninput = (e) => set(+e.target.value);
    box.querySelectorAll('[data-d]').forEach((b) => { b.onclick = () => set(n + +b.dataset.d); });
    box.querySelectorAll('[data-q]').forEach((b) => { b.onclick = () => set(+b.dataset.q); });
    $('qtygo').onclick = () => done(n);
    $('qtyno').onclick = () => { box.hidden = true; };
  };
  box.hidden = false; draw(); box.scrollIntoView({ block: 'nearest' });
}
// The status panel stays small (name, level, health) until you tap it.
$('status').addEventListener('click', (e) => { if (e.target.closest('#classes button, #tracker button')) return; S.hudOpen = !S.hudOpen; refreshUI(); save(); });
// ---------- spells ----------
// Buy them from the magic sellers (each land sells its own), or find one rarely when a boss falls.
// They live on the hotbar: press the slot's number to cast toward where you're facing.
// Damage spells scale with your Magic stat (v80), like staffs do.
const SPELLS = {
  azap: { name: 'Admin Zap', icon: 'zap', r: 5, cd: 0.12, price: 0, admin: true, col: '#b98aff', desc: 'Admin only. Huge violet lightning that chains to three foes, with no cooldown.', dmg: 60 },
  zap: { name: 'Zap', r: 0, cd: 2.5, price: 350, sold: 'magic', col: '#ffe14a', desc: 'A bolt of lightning strikes the ground ahead of you. Long range.', dmg: 10 },
  heal: { name: 'Heal', r: 0, cd: 22, price: 300, sold: 'magic', col: '#7dff8a', desc: 'Heals a quarter of your health.' },
  scorch: { name: 'Scorch', r: 1, cd: 8, price: 900, sold: 'magic', col: '#ff7a2a', desc: 'A short burst of fire in front of you. Burns foes for a few seconds.', dmg: 7 },
  agust: { name: 'Admin Gust', icon: 'gust', r: 5, cd: 0.12, price: 0, admin: true, col: '#c9b8ff', desc: 'Admin only. A huge whirlwind blast with spinning wind funnels that throws everything far away. No cooldown.' },
  gust: { name: 'Gust', r: 2, cd: 10, price: 4000, sold: 'frost', col: '#e8f6ff', desc: 'No damage, but blows monsters and other players away in the direction you face.' },
  bigheal: { name: 'Big Heal', r: 2, cd: 40, price: 6500, sold: 'frost', col: '#ffe9a0', desc: 'Heals most of your health in a column of golden light.' },
  breath: { name: 'Fire Breath', r: 3, cd: 12, price: 14000, sold: 'marsh', charge: true, col: '#ff5a1a', desc: 'Hold to take a deep breath (embers swirl in), then let go to pour out a long, roaring stream of fire that follows where you face. The longer you hold, the further and longer it burns. Burns.', dmg: 16 },
  tidal: { name: 'Tidal Wave', r: 3, cd: 20, price: 30000, sold: 'marsh', col: '#3ab0ff', desc: 'Summons a huge wave that rolls forward, smashing and knocking back everything in its path.', dmg: 22 },
  shadow: { name: 'Shadow Wave', r: 4, cd: 28, price: 150000, sold: 'sands', col: '#8a3aff', desc: 'Two rings of living shadow burst out around you, hurting and dazing every foe they touch.', dmg: 36 },
};
const SPELL_LAND = { out: ['zap', 'heal', 'scorch'], frost: ['gust', 'bigheal'], marsh: ['tidal', 'breath'], sands: ['shadow'], magma: ['breath', 'shadow', 'tidal'] };
const spellCd = {};
const spellCdK = () => 1 - Math.min(0.5, perkSum({ spellweaver: 0.2, archmage: 0.35 }));
const spellsOwned = () => (S.spells = S.spells || {});
const spellIcon = (k) => ICONS[`spell_${k}`] || (SPELLS[k] && ICONS[`spell_${SPELLS[k].icon}`]) || ICONS.star;
function learnSpell(k) {
  if (!SPELLS[k]) return;
  spellsOwned()[k] = 1;
  const hb = hotbar(), id = `spell:${k}`;
  if (!hb.includes(id)) { const at = hb.indexOf(null); if (at >= 0 && (at < 4 || heroLvl() >= 4)) hb[at] = id; } // slots 5-8 stay hidden until level 4
  renderHotbar(); save();
}
function spellPower(base) { return Math.max(1, Math.round(base * spellMult() * pathDmg() * (0.85 + rng() * 0.3))); }
function castSpell(k) {
  const sp = SPELLS[k];
  if (!sp || !player || player.dead || uiLock() || talking) return;
  if (!spellsOwned()[k]) { toast(`You don't know ${sp.name} yet.`, spellIcon(k)); return; }
  const left = (spellCd[k] || 0) - now;
  if (left > 0) { toast(`${sp.name} is ready in ${Math.ceil(left)}s.`, spellIcon(k)); return; }
  if (now - aim.at < 2.5) { player.face(aim.x, aim.z); aim.at = -99; }
  if (sp.charge) { breathStart(k); return; } // Fire Breath: hold to charge, let go to breathe
  spellCd[k] = now + sp.cd * spellCdK();
  const ry = player.root.rotation.y, x = player.pos.x, z = player.pos.z;
  player.play('Spellcast_Shoot', { once: true, fade: 0.08, speed: 1.4, onFinish: () => player.play('Idle') });
  player.busyUntil = Math.max(player.busyUntil, now + 0.35);
  SPELL_FX[k](x, z, ry, true);
  if (net.on) sendNet('spell', { k, x: +x.toFixed(2), z: +z.toFixed(2), ry: +ry.toFixed(3), w: where });
  renderHotbar();
}
const foesIn = (test) => enemies.filter((e) => e.hp > 0 && e.state !== 'dead' && e.state !== 'gone' && e.state !== 'rising' && e.inside === where && test(e.pos.x, e.pos.z));
const inCone = (x, z, ry, R, half) => (px, pz) => { const dx = px - x, dz = pz - z, d = Math.hypot(dx, dz); if (d > R) return false; if (d < 0.8) return true; let a = Math.atan2(dx, dz) - ry; a = Math.atan2(Math.sin(a), Math.cos(a)); return Math.abs(a) <= half; };
function spellHit(test, base, power = 1, extra = null) {
  for (const e of foesIn(test)) { const n = spellPower(base); hurtEnemy(e, n, player.pos, power); if (extra) extra(e, n); }
  for (const c of crew) if (isRival(c) && crewUp(c) && c.inside === where && test(c.pos.x, c.pos.z)) hurtCrew(c, spellPower(base), player);
  if (net.on) hitPeers(test, spellPower(base));
}
function fxMesh(geo, col, opts = {}) {
  const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: opts.opacity ?? 0.9, depthWrite: false, fog: false, side: THREE.DoubleSide, blending: opts.dark ? THREE.NormalBlending : THREE.AdditiveBlending }));
  m.layers.set(1); scene.add(m); return m;
}
function fade(m, dur, f, done) { tween(dur, (k) => { if (f) f(k); m.material.opacity = (m.userData.op ?? 0.9) * (1 - k); }, () => { scene.remove(m); m.geometry.dispose(); m.material.dispose(); if (done) done(); }); }
const SPELL_FX = {
  // common spells: simple, quick and readable
  zap(x, z, ry, mine, o = {}) {
    // real lightning from your hand: a jagged, forking bolt that crackles a few times, then fades
    const R = o.R || 13, fx = Math.sin(ry), fz = Math.cos(ry), from = new THREE.Vector3(x + fx * 0.7 + fz * 0.35, 1.55, z + fz * 0.7 - fx * 0.35);
    const near = o.tgt || foesIn(inCone(x, z, ry, R + 1, 0.3)).sort((a, b) => Math.hypot(a.pos.x - x, a.pos.z - z) - Math.hypot(b.pos.x - x, b.pos.z - z))[0];
    const to = near ? new THREE.Vector3(near.pos.x, 1.2, near.pos.z) : new THREE.Vector3(x + fx * R, 1.0, z + fz * R);
    const jag = (a, b, rough, depth, out) => { if (depth === 0) { out.push(b); return; } const m = a.clone().add(b).multiplyScalar(0.5); const len = a.distanceTo(b); m.x += (rng() - 0.5) * len * rough; m.y += (rng() - 0.5) * len * rough * 0.6; m.z += (rng() - 0.5) * len * rough; jag(a, m, rough, depth - 1, out); jag(m, b, rough, depth - 1, out); };
    const core = new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 1, fog: false, depthWrite: false });
    const glow = new THREE.MeshBasicMaterial({ color: o.glow || '#5ab0ff', transparent: true, opacity: 0.6, fog: false, depthWrite: false, blending: THREE.AdditiveBlending });
    const bolt = new THREE.Group(); bolt.layers.set(1); scene.add(bolt);
    const line = (pts, w) => { for (let i = 0; i < pts.length - 1; i++) { const a = pts[i], b = pts[i + 1], len = a.distanceTo(b); if (len < 0.01) continue; for (const [m, ww] of [[core, w], [glow, w * 3.2]]) { const seg = new THREE.Mesh(new THREE.BoxGeometry(ww, len, ww), m); seg.position.copy(a).add(b).multiplyScalar(0.5); seg.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize()); seg.layers.set(1); bolt.add(seg); } } };
    const draw = () => {
      for (const c of [...bolt.children]) { bolt.remove(c); c.geometry.dispose(); }
      const main = [from.clone()]; jag(from, to, 0.42, 4, main); line(main, o.w || 0.07);
      // two or three thin forks splitting off the main bolt
      for (let f = 0; f < 2 + (rng() < 0.5 ? 1 : 0); f++) { const at = main[2 + Math.floor(rng() * (main.length - 5))], end = at.clone().add(new THREE.Vector3((rng() - 0.5) * 3, (rng() - 0.6) * 1.5, (rng() - 0.5) * 3)); const br = [at.clone()]; jag(at, end, 0.5, 2, br); line(br, 0.04); }
    };
    draw(); later(0.07, draw); later(0.15, draw);
    tween(0.4, (k) => { const fl = k < 0.5 ? (rng() < 0.25 ? 0.35 : 1) : 1 - (k - 0.5) / 0.5; core.opacity = fl; glow.opacity = 0.55 * fl; }, () => { scene.remove(bolt); bolt.traverse((o) => o.geometry && o.geometry.dispose()); core.dispose(); glow.dispose(); });
    burst(from.clone(), '#dff4ff', 8, 3, 0.7); burst(to.clone(), '#bfe8ff', 18, 5); burst(to.clone().setY(0.3), '#ffffff', 8, 3); sfx('hit');
    if (o.big) { burst(to.clone(), '#c9a8ff', 30, 8, 1.4); const ring = fxMesh(new THREE.RingGeometry(0.8, 1, 40), '#bfe8ff'); ring.rotation.x = -Math.PI / 2; ring.position.set(to.x, 0.12, to.z); ring.userData.op = 0.9; fade(ring, 0.5, (k) => ring.scale.setScalar(0.5 + k * 3.5)); }
    if (mine) {
      // strikes the foe it reaches, or the first thing along its path
      const dx = to.x - from.x, dz = to.z - from.z, L2 = dx * dx + dz * dz || 1;
      spellHit((px, pz) => { const t = Math.max(0, Math.min(1, ((px - from.x) * dx + (pz - from.z) * dz) / L2)); return Math.hypot(px - (from.x + dx * t), pz - (from.z + dz * t)) < (t > 0.95 ? 1.8 : 1.0); }, o.dmg || SPELLS.zap.dmg, o.power || 0.8);
    }
  },
  // the admin-only zap: no cooldown, much longer reach, thick violet-white bolts that chain to up to three foes
  azap(x, z, ry, mine) {
    const pct = (S.azapPct ?? 100) / 100, o = { R: 22, w: 0.17, glow: '#9a6bff', dmg: Math.max(0.01, 60 * pct), power: 1.4 * Math.min(1, pct + 0.2), big: true };
    const foes = foesIn(inCone(x, z, ry, 23, 0.55)).sort((a, b) => Math.hypot(a.pos.x - x, a.pos.z - z) - Math.hypot(b.pos.x - x, b.pos.z - z)).slice(0, 3);
    if (!foes.length) { SPELL_FX.zap(x, z, ry, mine, o); return; }
    for (const e of foes) SPELL_FX.zap(x, z, ry, mine, { ...o, tgt: e });
  },
  heal(x, z, ry, mine) {
    // a soft green ring at your feet and little glowing crosses floating up
    const ring = fxMesh(new THREE.RingGeometry(0.85, 1, 40), '#7dff8a'); ring.rotation.x = -Math.PI / 2; ring.position.set(x, 0.1, z); ring.userData.op = 0.8;
    fade(ring, 0.8, (k) => ring.scale.setScalar(0.6 + k * 1.6));
    for (let i = 0; i < 7; i++) later(i * 0.06, () => {
      const c = new THREE.Group(), a = rng() * 6.28, r = 0.3 + rng() * 0.8, mat = new THREE.MeshBasicMaterial({ color: '#9cffa8', transparent: true, opacity: 0.95, fog: false, depthWrite: false, blending: THREE.AdditiveBlending });
      for (const [w, h] of [[0.36, 0.11], [0.11, 0.36]]) { const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat); m.layers.set(1); c.add(m); }
      c.position.set(x + Math.cos(a) * r, 0.6, z + Math.sin(a) * r); c.lookAt(camera.position); c.layers.set(1); scene.add(c);
      tween(0.9, (k) => { c.position.y = 0.6 + k * 2.6; mat.opacity = 0.95 * (1 - k); }, () => { scene.remove(c); c.children.forEach((m) => m.geometry.dispose()); mat.dispose(); });
    });
    sfx('eat');
    if (mine) { const h = Math.min(maxHp() - S.hp, Math.round(maxHp() * 0.25)); S.hp += h; floatText(player.pos.clone().setY(3.6), `+${h}`, 'gain'); refreshUI(); }
  },
  scorch(x, z, ry, mine) {
    // a short cone of flame puffs that roll forward and swell as they burn out
    const fx = Math.sin(ry), fz = Math.cos(ry);
    for (let i = 0; i < 14; i++) later(i * 0.025, () => {
      const a = ry + (rng() - 0.5) * 0.9, sp = 7 + rng() * 4, hot = i % 3 === 0, col = hot ? '#ffcf3a' : rng() < 0.5 ? '#ff6a1a' : '#e8361a';
      const f = fxMesh(new THREE.SphereGeometry(0.32, 10, 8), col, { dark: !hot, opacity: 0.9 }); f.userData.op = 0.9; f.position.set(x + fx * 0.8, 1.2, z + fz * 0.8);
      fade(f, 0.5, (k) => { const d = 0.8 + k * sp * 0.55; f.position.set(x + Math.sin(a) * d, 1.2 + k * 0.7, z + Math.cos(a) * d); f.scale.setScalar(0.6 + k * 2.4); });
    });
    later(0.25, () => burst(new THREE.Vector3(x + fx * 4, 1, z + fz * 4), '#3a2a22', 8, 2, 0.8));
    sfx('dash');
    if (mine) spellHit(inCone(x, z, ry, 5.2, 0.55), SPELLS.scorch.dmg, 0.6, (e, n) => { e.poison = { left: 3, at: now + 1, dmg: Math.max(1, Math.round(n * 0.25)) }; });
  },
  // Fire Breath: a long roaring jet of fire from the mouth that rolls forward; c is how full the breath was (0.2 to 1)
  breath(x, z, ry, mine, c = 1) {
    // v72.4 (Callum: "a lot further, long and continuous and bigger"): a long rolling jet of fire that keeps pouring out
    // for 1.4 to 2.6 seconds. Your own breath follows where you face, so you can sweep it across a crowd.
    c = Math.max(0.2, Math.min(1, +c || 1));
    const L = 16 + 18 * c, dur = 1.4 + 1.2 * c, step = 0.022, n = Math.round(dur / step), geo = new THREE.IcosahedronGeometry(0.42, 1);
    const aim = () => (mine && player && !player.dead ? { x: player.pos.x, z: player.pos.z, ry: player.root.rotation.y } : { x, z, ry });
    sfx('special'); sfx('dash');
    for (let t = 0.25; t < dur; t += 0.25) later(t, () => sfx('dash'));
    for (let i = 0; i < n; i++) later(i * step, () => {
      const A = aim(), fx = Math.sin(A.ry), fz = Math.cos(A.ry), mouth = new THREE.Vector3(A.x + fx * 0.75, 2.25, A.z + fz * 0.75);
      for (let j = 0; j < 2; j++) {
        // a white-hot core near the mouth that rolls out into big orange and red flame, with dark smoke at the far end
        const hot = j === 0 && i % 2 === 0, a = A.ry + (rng() - 0.5) * (hot ? 0.06 : 0.22), sp = L * (hot ? 0.45 + rng() * 0.2 : 0.85 + rng() * 0.2);
        const col = hot ? (rng() < 0.5 ? '#fff6c0' : '#ffd23a') : rng() < 0.5 ? '#ff7a1a' : rng() < 0.7 ? '#f0461a' : '#b8281a';
        const f = fxMesh(geo, col, { dark: !hot, opacity: hot ? 0.9 : 0.8 }); f.userData.op = hot ? 0.9 : 0.8; f.position.copy(mouth); f.rotation.set(rng() * 6, rng() * 6, 0);
        const life = 0.5 + rng() * 0.15, drop = 1.4 + rng() * 0.3, grow = hot ? 1.2 + 0.8 * c : 2.4 + 2.2 * c, wob = rng() * 6;
        fade(f, life, (k) => { const d = 0.2 + k * sp; f.position.set(mouth.x + Math.sin(a) * d - fx * 0.3, mouth.y - k * drop + Math.sin(k * 5 + wob) * 0.22 * k, mouth.z + Math.cos(a) * d - fz * 0.3); f.scale.setScalar(0.4 + k * grow); f.rotation.x += 0.15; });
        if (!hot && i % 5 === 0) later(life * 0.9, () => burst(new THREE.Vector3(mouth.x + Math.sin(a) * sp, 0.8, mouth.z + Math.cos(a) * sp), i % 10 ? '#ffb347' : '#4a3328', 4, 3, 0.9));
      }
    });
    // a hot glow along the ground under the flame, following the jet
    const glow = fxMesh(new THREE.CircleGeometry(1, 30, Math.PI / 2 - 0.2, 0.4), '#ff8a2a', { opacity: 0.45 }); glow.rotation.x = -Math.PI / 2; glow.position.set(x, 0.12, z); glow.userData.op = 0.45;
    fade(glow, dur + 0.4, (k) => { const A = aim(); glow.position.set(A.x, 0.12, A.z); glow.rotation.z = A.ry + Math.PI; glow.scale.setScalar(1 + Math.min(1, k * 4) * L * (k > 0.85 ? (1 - k) / 0.15 : 1)); });
    burst(new THREE.Vector3(x + Math.sin(ry) * 0.75, 2.25, z + Math.cos(ry) * 0.75), '#fff1a0', 18, 4, 1);
    if (mine) {
      // it keeps burning everything in the jet, a little every fifth of a second; anything caught keeps burning for a bit
      player.busyUntil = Math.max(player.busyUntil, now + dur);
      const hit = new Set(), ticks = Math.round(dur / 0.2);
      for (let s2 = 1; s2 <= ticks; s2++) later(s2 * 0.2, () => {
        const A = aim(), R = Math.min(L, L * s2 / 3);
        spellHit(inCone(A.x, A.z, A.ry, R, 0.26), SPELLS.breath.dmg * (0.45 + c) * 1.5 / ticks, 0.25,
          (e, dmg) => { if (!hit.has(e)) { hit.add(e); e.poison = { left: 4, at: now + 1, dmg: Math.max(1, Math.round(dmg * 1.5)) }; } });
      });
    }
  },
  // rarer spells: properly flashy
  gust(x, z, ry, mine, o = {}) {
    sfx('dash');
    if (o.big) {
      // three spinning wind funnels race forward along the blast
      for (let t = 0; t < 3; t++) {
        const side = (t - 1) * 0.35, tw = new THREE.Group(); tw.position.set(x, 0, z); scene.add(tw);
        for (let r = 0; r < 5; r++) { const ring = fxMesh(new THREE.TorusGeometry(0.5 + r * 0.32, 0.05, 6, 24), r % 2 ? '#c9b8ff' : '#f0fbff'); ring.rotation.x = Math.PI / 2; ring.position.y = 0.4 + r * 0.7; scene.remove(ring); tw.add(ring); }
        tween(0.9, (k) => { const d = k * (o.R || 18), a = ry + side; tw.position.set(x + Math.sin(a) * d, 0, z + Math.cos(a) * d); tw.rotation.y += 0.5; tw.children.forEach((c) => { c.material.opacity = 0.85 * (1 - k); }); if (rng() < 0.5) burst(tw.position.clone().setY(0.5), '#ffffff', 2, 3, 0.5); },
          () => { scene.remove(tw); tw.children.forEach((c) => { c.geometry.dispose(); c.material.dispose(); }); });
      }
    }
    for (let i = 0; i < (o.arcs || 4); i++) later(i * 0.08, () => {
      const arc = fxMesh(new THREE.RingGeometry(0.9, 1, 32, 1, Math.PI / 2 - 0.6, 1.2), o.big && i % 2 ? '#b9a8ff' : '#e8f6ff'); arc.userData.op = 0.8;
      arc.rotation.x = -Math.PI / 2; arc.rotation.z = ry + Math.PI; arc.position.set(x, 1 + i * 0.25, z); // (the arcs used to point backwards)
      fade(arc, 0.55, (k) => { const s = 1.2 + k * (o.R ? o.R - 1 : 9); arc.scale.set(s, s, s); });
    });
    for (let i = 0; i < (o.big ? 26 : 10); i++) { const a = ry + (rng() - 0.5) * 1.1, r = 1 + rng() * (o.big ? 13 : 6); burst(new THREE.Vector3(x + Math.sin(a) * r, 0.6 + rng(), z + Math.cos(a) * r), '#ffffff', 3, 4, 0.6); }
    // monsters: the caster blows away everything on their screen; a friend's screen also blows away the
    // monsters it runs, so they land in the same place for everyone
    const fx = Math.sin(ry), fz = Math.cos(ry), test = inCone(x, z, ry, o.R || 10, o.half || 0.75), F = o.force || 90;
    for (const e of foesIn(test)) { if (!mine && netDriven(e)) continue; const m = e.mass || 1; e.kb.set(fx * F / Math.sqrt(m), fz * F / Math.sqrt(m)); if (m < 3 || o.big) { e.vy = (o.big ? 12 : 7) / Math.min(m, 3); e.lift = Math.max(e.lift, 0.01); } e.staggerUntil = now + 0.6; }
    if (net.on) for (const [id, p] of net.peers) if (p.where === where && test(p.x, p.z)) sendNet('push', { to: id, x: +(fx * (o.big ? 55 : 30)).toFixed(2), z: +(fz * (o.big ? 55 : 30)).toFixed(2) });
  },
  // the admin-only gust: no cooldown, twice the reach, a far stronger blast and spinning wind funnels
  agust(x, z, ry, mine) { SPELL_FX.gust(x, z, ry, mine, { R: 18, half: 1.0, force: 150, arcs: 7, big: true }); },
  bigheal(x, z, ry, mine) {
    sfx('levelup');
    const col = fxMesh(new THREE.CylinderGeometry(1.2, 1.6, 8, 28, 1, true), '#ffe9a0'); col.userData.op = 0.55; col.position.set(x, 4, z);
    fade(col, 1.4, (k) => { col.scale.set(1 + k * 0.3, 1, 1 + k * 0.3); col.rotation.y = k * 3; });
    const ring = fxMesh(new THREE.RingGeometry(0.7, 1, 40), '#fff3c4'); ring.rotation.x = -Math.PI / 2; ring.position.set(x, 0.1, z);
    fade(ring, 1.2, (k) => ring.scale.setScalar(1 + k * 4));
    for (let i = 0; i < 4; i++) later(i * 0.25, () => burst(new THREE.Vector3(x, 0.5 + i, z), i % 2 ? '#ffe9a0' : '#9cff6b', 22, 3, 1.4));
    if (mine) { const h = Math.min(maxHp() - S.hp, Math.round(maxHp() * 0.7)); S.hp += h; floatText(player.pos.clone().setY(3.8), `+${h}`, 'gain'); refreshUI(); }
  },
  tidal(x, z, ry, mine) {
    sfx('splash'); later(0.3, () => sfx('splash'));
    const fx = Math.sin(ry), fz = Math.cos(ry), W = 9, L = 17;
    const wave = new THREE.Group(); wave.position.set(x + fx * 1.5, 0, z + fz * 1.5); wave.rotation.y = ry; scene.add(wave);
    const body = new THREE.Mesh(new THREE.CylinderGeometry(2.6, 2.6, W, 24, 1, true, 0, Math.PI), new THREE.MeshBasicMaterial({ color: '#2a8ae0', transparent: true, opacity: 0.85, depthWrite: false, fog: false, side: THREE.DoubleSide }));
    body.rotation.z = Math.PI / 2; wave.add(body);
    const crest = new THREE.Mesh(new THREE.CylinderGeometry(1.3, 1.3, W, 18, 1, true, 0, Math.PI), new THREE.MeshBasicMaterial({ color: '#7fd0ff', transparent: true, opacity: 0.9, depthWrite: false, fog: false, side: THREE.DoubleSide }));
    crest.rotation.z = Math.PI / 2; crest.position.set(0, 2.1, 1.0); wave.add(crest);
    const foam = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.45, W + 0.4, 12), new THREE.MeshBasicMaterial({ color: '#e8fbff', transparent: true, opacity: 0.95, fog: false }));
    foam.rotation.z = Math.PI / 2; foam.position.set(0, 3.3, 1.2); wave.add(foam);
    for (const o of [body, foam, crest]) o.layers.set(1);
    wave.scale.set(0.3, 0.2, 0.3);
    const hitSet = new Set();
    tween(1.1, (k) => {
      const d = k * L, grow = Math.min(1, k * 4), fall = k > 0.8 ? 1 - (k - 0.8) / 0.2 : 1;
      wave.position.set(x + fx * (1.5 + d), 0, z + fz * (1.5 + d)); wave.scale.set(grow, grow * fall * 1.2, grow);
      if (rng() < 0.7) burst(new THREE.Vector3(wave.position.x + (rng() - 0.5) * W * Math.cos(ry), 2.4 * fall, wave.position.z - (rng() - 0.5) * W * Math.sin(ry)), '#e8fbff', 4, 4, 0.7);
      if (!mine) return;
      const cx = wave.position.x, cz = wave.position.z;
      const test = (px, pz) => { const dx = px - cx, dz = pz - cz, along = dx * fx + dz * fz, side = Math.abs(dx * fz - dz * fx); return Math.abs(along) < 1.8 && side < W / 2; };
      for (const e of foesIn(test)) { if (hitSet.has(e)) continue; hitSet.add(e); hurtEnemy(e, spellPower(SPELLS.tidal.dmg), new THREE.Vector3(cx - fx * 3, 0, cz - fz * 3), 1.8); const m = e.mass || 1; e.kb.set(fx * 22 / Math.sqrt(m), fz * 22 / Math.sqrt(m)); }
      if (net.on && k > 0.3 && !hitSet.has('peers')) { if (hitPeers(test, spellPower(SPELLS.tidal.dmg))) hitSet.add('peers'); }
    }, () => { scene.remove(wave); body.geometry.dispose(); foam.geometry.dispose(); crest.geometry.dispose(); });
  },
  shadow(x, z, ry, mine) {
    // the legendary one: darkness gathers into your hands, then erupts as two black rings that tear through the
    // ground, throwing up jagged obsidian spikes and leaving thin violet cracks behind them
    sfx('special');
    const spikeGeo = new THREE.ConeGeometry(0.32, 1, 5), spikeMat = toon('#0e0a12'), tipMat = new THREE.MeshBasicMaterial({ color: '#7a2aff', transparent: true, opacity: 0.9, fog: false, depthWrite: false, blending: THREE.AdditiveBlending });
    // gather: dark motes pulled in towards you
    for (let i = 0; i < 18; i++) { const a = rng() * 6.28, r = 3 + rng() * 2; const m = fxMesh(new THREE.SphereGeometry(0.14, 6, 5), '#0c0612', { dark: true, opacity: 0.95 }); m.userData.op = 0.95; fade(m, 0.4, (k) => m.position.set(x + Math.cos(a) * r * (1 - k), 0.6 + k * 1, z + Math.sin(a) * r * (1 - k))); }
    const orb = fxMesh(new THREE.SphereGeometry(0.5, 16, 12), '#050208', { dark: true, opacity: 0.95 }); orb.userData.op = 0.95; orb.position.set(x, 1.6, z);
    fade(orb, 0.45, (k) => orb.scale.setScalar(0.3 + k * 1.6));
    const rune = fxMesh(new THREE.PlaneGeometry(1, 1), '#0a0410', { dark: true, opacity: 0.9 }); rune.material.map = runeTex; rune.userData.op = 0.9;
    rune.rotation.x = -Math.PI / 2; rune.position.set(x, 0.09, z);
    fade(rune, 2.0, (k) => { rune.scale.setScalar(3 + k * 12); rune.rotation.z = -k * 2.5; });
    const spikesAt = (R) => {
      const n = Math.max(8, Math.round(R * 2.2));
      for (let i = 0; i < n; i++) {
        const a = (i / n) * 6.28 + rng() * 0.2, rr = R + (rng() - 0.5) * 0.8, h = 1.2 + rng() * 1.6;
        const sp = new THREE.Mesh(spikeGeo, spikeMat.std); registerMesh(sp, spikeMat); sp.layers.set(1);
        const tip = new THREE.Mesh(spikeGeo, tipMat); tip.scale.setScalar(0.45); tip.position.y = 0.32; tip.layers.set(1); sp.add(tip);
        sp.position.set(x + Math.cos(a) * rr, -h, z + Math.sin(a) * rr); sp.rotation.set((rng() - 0.5) * 0.5, rng() * 6, (rng() - 0.5) * 0.5); sp.scale.set(1, h, 1); scene.add(sp);
        tween(0.75, (k) => { sp.position.y = k < 0.2 ? -h + (k / 0.2) * h * 1.05 : k < 0.6 ? h * 0.05 : h * 0.05 - ((k - 0.6) / 0.4) * h * 1.1; }, () => scene.remove(sp));
      }
      for (let c = 0; c < 3; c++) { const a = rng() * 6.28; burst(new THREE.Vector3(x + Math.cos(a) * R, 0.4, z + Math.sin(a) * R), '#1a0a24', 4, 3, 0.9); }
    };
    later(2.4, () => { spikeGeo.dispose(); tipMat.dispose(); });
    for (let w = 0; w < 2; w++) later(0.42 + w * 0.42, () => {
      if (w === 0) sfx('slam');
      const dark = fxMesh(new THREE.TorusGeometry(1, 0.45, 10, 56), '#06030a', { dark: true, opacity: 0.92 }); dark.userData.op = 0.92; dark.rotation.x = -Math.PI / 2; dark.position.set(x, 0.5, z);
      const edge = fxMesh(new THREE.RingGeometry(0.85, 1.15, 64), '#8a3aff'); edge.rotation.x = -Math.PI / 2; edge.position.set(x, 0.2, z);
      const hit = new Set(); let lastR = 0;
      fade(dark, 0.95, (k) => {
        const R = 1 + k * 12; dark.scale.set(R, R, 1 + k * 2.5); edge.geometry.dispose(); edge.geometry = new THREE.RingGeometry(R + 0.35, R + 0.6, 64); edge.material.opacity = 0.85 * (1 - k); // a thin violet rim that stays thin as it grows
        if (R - lastR > 2) { lastR = R; spikesAt(R); }
        if (!mine) return;
        const test = (px, pz) => Math.abs(Math.hypot(px - x, pz - z) - R) < 1.6;
        for (const e of foesIn(test)) { if (hit.has(e)) continue; hit.add(e); hurtEnemy(e, spellPower(SPELLS.shadow.dmg), new THREE.Vector3(x, 0, z), 1.5); if (e.hp > 0 && !e.T.boss) dizzy(e, 1.6); }
        if (net.on && !hit.has('peers') && hitPeers(test, spellPower(SPELLS.shadow.dmg))) hit.add('peers');
      }, () => { scene.remove(edge); edge.geometry.dispose(); edge.material.dispose(); });
    });
  },
};
// spells now and then fall from bosses: the land decides which
function spellDrop(e) {
  const land = ['frost', 'marsh', 'sands', 'magma'].includes(e.inside) ? e.inside : 'out';
  const pool = SPELL_LAND[land].filter((k) => !spellsOwned()[k]);
  if (!pool.length || rng() > 0.08) return;
  const k = pool[Math.floor(rng() * pool.length)];
  learnSpell(k);
  toast(`A spell book fell from ${e.T.name}! You learned ${SPELLS[k].name}. It's on your hotbar.`, spellIcon(k), true);
  burst(player.pos.clone().setY(2), SPELLS[k].col, 50, 6, 1.4);
}
// hotbar cooldown sweep
let spellUiAt = 0;
function spellTick() {
  if (now < spellUiAt) return; spellUiAt = now + 0.1;
  const el = $('hotbar'); if (!el) return;
  for (const b of el.querySelectorAll('[data-spell]')) {
    const k = b.dataset.spell, sp = SPELLS[k], left = Math.max(0, (spellCd[k] || 0) - now);
    // v93: only touch the page when something changed (a ready spell used to restyle 10 times a second)
    const cd = String(+(left / sp.cd).toFixed(3)); if (b._cd !== cd) { b._cd = cd; b.style.setProperty('--cd', cd); b.classList.toggle('cooling', left > 0); }
    const s = b.querySelector('span'); if (s) setText(s, left > 0 ? String(Math.ceil(left)) : '');
  }
}

// ---------- the shop screen ----------
// Every shopkeeper uses the same simple screen: their face and a speech box, big round buttons down the
// side (Buy, Spells, Sell, Upgrade, Leave), your gold up top, and a grid of clearly labelled goods.
// Tap a good to see exactly what it is, then buy or sell it.
const RAR_CHIP = (r) => `<i class="rchip" style="--rc:${RARITY[r].col}">${RARITY[r].name}</i>`;
let shopState = null;
function openShopScreen(npc, cfg) {
  talking = npc;
  const tab0 = (shopState && shopState.npc === npc && cfg.tabs.some((t) => t.id === shopState.tab)) ? shopState.tab : cfg.tabs[0].id;
  shopState = { npc, cfg, tab: tab0, pick: shopState && shopState.npc === npc ? shopState.pick : null, sel: new Set() };
  renderShopScreen();
  npc.actor.face(player.pos.x, player.pos.z);
}
function renderShopScreen() {
  const st = shopState; if (!st) return;
  const { npc, cfg } = st, d = $('dialog'), tab = cfg.tabs.find((t) => t.id === st.tab) || cfg.tabs[0];
  const goods = tab.goods ? tab.goods() : [];
  if (st.pick && !goods.some((g) => g.key === st.pick)) st.pick = null;
  if (!st.sel) st.sel = new Set(); for (const k of [...st.sel]) if (!goods.some((g) => g.key === k)) st.sel.delete(k);
  const sel = goods.find((g) => g.key === st.pick) || null;
  const face = npc.look ? `<img class="sh-face" src="${portrait(npc.look)}" alt="">` : `<div class="sh-face none"><img src="${ICONS[tab.icon] || ICONS.coins}" alt=""></div>`;
  d.innerHTML = `<div class="sh-top"><div class="sh-gold"><img src="${ICONS.coins}" alt=""><b>${fmt(S.coins)}</b><small>gold</small></div><button class="sh-x" id="sh-x" aria-label="Leave">✕</button></div>
    <div class="sh-wrap">
      <nav class="sh-tabs" aria-label="Shop">${cfg.tabs.map((t) => `<button class="sh-tab${t.id === tab.id ? ' on' : ''}" data-tab="${t.id}" aria-pressed="${t.id === tab.id}"><span class="sh-ico"><img src="${ICONS[t.icon] || ICONS.star}" alt=""></span><b>${t.label}</b></button>`).join('')}
        <button class="sh-tab leave" id="sh-leave"><span class="sh-ico"><img src="${ICONS.door || ICONS.star}" alt=""></span><b>Leave</b></button></nav>
      <div class="sh-main">
        <div class="sh-keeper">${face}<div class="sh-say"><b class="sh-name">${npc.name}</b><p class="sh-line"></p></div></div>
        ${tab.top ? `<div class="sh-topline">${tab.top()}</div>` : ''}
        ${goods.length ? `<div class="sh-grid">${goods.map((g) => `<button class="sh-card${g.key === st.pick ? ' on' : ''}${g.dim ? ' dim' : ''}${tab.multi && st.sel.has(g.key) ? ' picked' : ''}" data-good="${g.key}" style="--rc:${RARITY[g.r || 0].col}">${tab.multi ? `<i class="sh-tick">${st.sel.has(g.key) ? '✓' : ''}</i>` : ''}
            <span class="sh-cimg"><img src="${g.icon}" alt=""></span><b>${g.name}</b><small>${g.short || ''}</small><em class="${g.tagCls || ''}">${g.tag}</em></button>`).join('')}</div>`
        : `<p class="sh-empty">${tab.empty || 'Nothing here right now.'}</p>`}
        <div class="sh-detail" ${sel ? '' : 'hidden'}>${sel ? `<span class="sh-dimg" style="--rc:${RARITY[sel.r || 0].col}"><img src="${sel.icon}" alt=""></span>
          <div class="sh-dtext"><b>${sel.name}</b> ${RAR_CHIP(sel.r || 0)}<p>${sel.desc || ''}</p>${sel.stats ? `<div class="sh-stats">${sel.stats}</div>` : ''}</div>
          <div class="sh-dact">${sel.actions.map((a, i) => `<button class="${i === 0 ? 'primary' : ''}" data-act="${i}" ${a.off ? 'disabled' : ''}>${a.label}</button>`).join('')}</div>` : ''}</div>
        <div class="sellpick" hidden></div>
        ${tab.foot ? `<div class="sh-foot">${tab.foot(goods, st)}</div>` : ''}
      </div>
    </div>`;
  d.querySelector('.sh-line').textContent = sel && sel.say ? sel.say : tab.say || cfg.greet;
  d.querySelectorAll('[data-tab]').forEach((b) => { b.onclick = () => { sfx('click'); st.tab = b.dataset.tab; st.pick = null; st.sel.clear(); const t = cfg.tabs.find((x) => x.id === st.tab); if (t.go) { t.go(); return; } renderShopScreen(); }; });
  d.querySelectorAll('[data-good]').forEach((b) => { b.onclick = () => { sfx('click'); const gk = b.dataset.good; if (tab.multi) { if (st.sel.has(gk)) st.sel.delete(gk); else st.sel.add(gk); st.pick = st.sel.has(gk) ? gk : null; } else st.pick = st.pick === gk ? null : gk; renderShopScreen(); const det = d.querySelector('.sh-detail'); if (det && !det.hidden) det.scrollIntoView({ block: 'nearest' }); }; });
  if (sel) d.querySelectorAll('[data-act]').forEach((b) => { b.onclick = () => sel.actions[+b.dataset.act].run(b); });
  if (tab.wire) tab.wire(d, goods, st);
  $('sh-x').onclick = closeDialog; $('sh-leave').onclick = closeDialog;
  d.classList.add('shopmode');
  showDialog(d, { shop: true });
}
const shopRefresh = () => { refreshUI(); save(); renderShopScreen(); };
// what a merchant will buy from you: spare materials and treasures, and spare gear
function sellTab(npc) {
  const keepFor = () => { const keep = {}; for (const [q, st] of Object.entries(S.quests)) if (st.state === 'active') for (const [k, n] of Object.entries(QUESTS[q].need)) if (ITEMS[k]) keep[k] = (keep[k] || 0) + n; return keep; };
  const TREAS = ['silver_ring', 'ruby', 'golden_crown', 'lucky_sock', 'gloom_hat', 'rattle_tooth'];
  const lists = () => {
    const keep = keepFor(), spareOf = (k) => Math.max(0, (S.inv[k] || 0) - (keep[k] || 0));
    const mats = Object.keys(S.inv).filter((k) => SELL[k] && spareOf(k) > 0).map((k) => [k, spareOf(k)]);
    const bulk = mats.filter(([k]) => !FOOD[k] && !TREAS.includes(k));
    const gear = S.owned.filter((k) => GEAR[k] && !Object.values(S.equip).includes(k) && gearValue(GEAR[k]) > 0 && k !== 'k_sword');
    return { keep, spareOf, mats, bulk, gear, worth: bulk.reduce((a, [k, n]) => a + SELL[k] * n, 0) };
  };
  return {
    id: 'sell', label: 'Sell', icon: 'coins',
    say: 'Let\'s see what you\'ve got! I buy materials, treasures and spare gear. The rarer it is, the more I pay.',
    empty: 'You have nothing to sell yet. Bring logs, ore, fish, bones, treasures or spare gear.',
    goods: () => {
      const L = lists();
      return [
        ...L.mats.map(([k, n]) => ({ key: k, icon: ICONS[k], name: ITEMS[k], r: TREAS.includes(k) ? 2 : 0, value: SELL[k] * n, mat: !FOOD[k] && !TREAS.includes(k),
          sell: () => { const c = Math.min(n, (S.inv[k] || 0) - (L.keep[k] || 0)); if (c > 0) { takeItem(k, c); S.coins += SELL[k] * c; return SELL[k] * c; } return 0; }, short: `You have ${n}${L.keep[k] ? ` (+${L.keep[k]} kept)` : ''}`, tag: `${SELL[k]} each`, tagCls: 'sellp',
          desc: L.keep[k] ? `I'll leave you ${L.keep[k]} for your quest.` : 'Choose how many to sell.', stats: `<span>Price: <b>${SELL[k]} gold each</b></span><span>You can sell: <b>${n}</b></span>`,
          actions: [{ label: 'Choose how many…', run: () => sellPicker($('dialog').querySelector('.sellpick'), k, n, SELL[k], (c) => { takeItem(k, c); S.coins += SELL[k] * c; sfx('coin'); toast(`Sold ${c} × ${ITEMS[k].toLowerCase()} for ${fmt(SELL[k] * c)} gold.`, ICONS.coins); shopRefresh(); }) },
            { label: `Sell all ${n} (+${fmt(SELL[k] * n)})`, run: () => { takeItem(k, n); S.coins += SELL[k] * n; sfx('coin'); toast(`Sold ${n} × ${ITEMS[k].toLowerCase()} for ${fmt(SELL[k] * n)} gold.`, ICONS.coins); shopRefresh(); } }] })),
        ...L.gear.map((k) => { const g = GEAR[k], v = gearValue(g), ri = gearRarIx(g); return { key: k, icon: gearIcon(g), name: g.name, r: ri, short: gearStats(g), tag: `+${fmt(v)}`, tagCls: 'sellp', value: v,
          sell: () => { if (!S.owned.includes(k) || Object.values(S.equip).includes(k)) return 0; S.owned = S.owned.filter((x) => x !== k); S.hotbar = (S.hotbar || []).map((x) => (x === k ? null : x)); if (S.plus) delete S.plus[k]; S.coins += v; return v; },
          desc: 'Spare gear you are not wearing.', stats: gearStats(g),
          actions: [{ label: `Sell for ${fmt(v)} gold`, run: (b) => {
            if (ri >= 2 && b.dataset.sure !== '1') { b.dataset.sure = '1'; b.textContent = `Really sell it? (${fmt(v)})`; return; }
            if (!S.owned.includes(k) || Object.values(S.equip).includes(k)) return;
            S.owned = S.owned.filter((x) => x !== k); S.hotbar = (S.hotbar || []).map((x) => (x === k ? null : x)); if (S.plus) delete S.plus[k];
            S.coins += v; sfx('coin'); renderHotbar(); toast(`Sold ${g.name} for ${fmt(v)} gold.`, ICONS.coins, v >= 1000); shopRefresh(); } }] }; }),
      ];
    },
    multi: true,
    // tap cards to tick them, then sell the lot in one go. Epic and better asks once more before it goes.
    foot: (goods, st) => {
      const picked = goods.filter((g) => st.sel.has(g.key)), total = picked.reduce((a, g) => a + g.value, 0), big = picked.some((g) => (g.r || 0) >= 3);
      return `<div class="sh-multi"><button id="sh-selall">Select all</button><button id="sh-selmat">Select materials</button>${picked.length ? '<button id="sh-selnone">Clear</button>' : ''}</div>
        <button class="primary" id="sh-sellsel" ${picked.length ? '' : 'disabled'}><img src="${ICONS.coins}" alt="">${picked.length ? `Sell ${picked.length} selected (+${fmt(total)})` : 'Tap items to select them'}</button>${big ? '<small>Includes Epic or better gear. You\'ll be asked to confirm.</small>' : '<small>Equipped gear and quest items are never sold.</small>'}`;
    },
    wire: (d, goods, st) => {
      const on = (id, f) => { const b = d.querySelector(id); if (b) b.onclick = f; };
      on('#sh-selall', () => { sfx('click'); for (const g of goods) st.sel.add(g.key); renderShopScreen(); });
      on('#sh-selmat', () => { sfx('click'); st.sel.clear(); for (const g of goods) if (g.mat) st.sel.add(g.key); renderShopScreen(); });
      on('#sh-selnone', () => { sfx('click'); st.sel.clear(); renderShopScreen(); });
      on('#sh-sellsel', function () {
        const picked = goods.filter((g) => st.sel.has(g.key)); if (!picked.length) return;
        if (picked.some((g) => (g.r || 0) >= 3) && this.dataset.sure !== '1') { this.dataset.sure = '1'; this.innerHTML = `Really sell ${picked.length} things, Epic gear included? (+${fmt(picked.reduce((a, g) => a + g.value, 0))})`; return; }
        let got = 0; for (const g of picked) got += g.sell();
        st.sel.clear(); st.pick = null; sfx('coin'); renderHotbar();
        toast(`Sold ${picked.length} thing${picked.length > 1 ? 's' : ''} for ${fmt(got)} gold.`, ICONS.coins, got >= 1000); shopRefresh();
      });
    },
  };
}
function spellGood(k) {
  const sp = SPELLS[k], own = !!spellsOwned()[k], on = hotbar().includes(`spell:${k}`), poor = S.coins < sp.price;
  return { key: `spell:${k}`, icon: spellIcon(k), name: sp.name, r: sp.r, short: `Cooldown ${sp.cd}s`, tag: own ? (on ? 'Known' : 'Known') : `${fmt(sp.price)} gold`, tagCls: own ? 'owned' : poor ? 'poor' : '', dim: !own && poor,
    desc: sp.desc, stats: `<span>Cooldown: <b>${sp.cd} seconds</b></span>${sp.dmg ? `<span>Power: <b>${sp.dmg}</b> × your Attack</span>` : ''}<span>Cast it from your hotbar (number keys).</span>`,
    say: own ? `You already know ${sp.name}. Lovely, isn't it?` : `${sp.name}! ${sp.r >= 3 ? 'Oh, a rare one. Handle with care.' : 'A good one to start with.'}`,
    actions: own ? [{ label: on ? 'On your hotbar' : 'Put on hotbar', off: on, run: () => { learnSpell(k); toast(`${sp.name} is on your hotbar.`, spellIcon(k)); renderShopScreen(); } }]
      : [{ label: poor ? `Need ${fmt(sp.price - S.coins)} more gold` : `Learn for ${fmt(sp.price)} gold`, off: poor, run: () => { if (S.coins < sp.price) return; S.coins -= sp.price; learnSpell(k); sfx('special'); burst(player.pos.clone().setY(2), sp.col, 40, 5, 1.2); toast(`You learned ${sp.name}! It's on your hotbar.`, spellIcon(k), true); shopRefresh(); } }] };
}
function spellTab(type) {
  const land = type === 'magic' ? 'out' : type;
  const list = SPELL_LAND[land]; if (!list) return null;
  return { id: 'spells', label: 'Spells', icon: 'scroll', say: 'Spell books! Learn one and it goes straight onto your hotbar. Each one needs a little rest between casts.', goods: () => list.map(spellGood) };
}
function foodTab(npc) {
  return { id: 'buy', label: 'Buy', icon: 'bread', say: npc.id === 'tom' ? 'A hot meal mends any bruise! Eat it from your bag, or press H.' : 'Fresh food for the road. It heals you when you eat it.',
    goods: () => Object.entries(FOOD).filter(([, f]) => f.price).map(([k, f]) => ({ key: k, icon: ICONS[k], name: ITEMS[k], r: 0, short: `Heals ${f.heal}`, tag: `${f.price} gold`, tagCls: S.coins < f.price ? 'poor' : '', dim: S.coins < f.price,
      desc: `Heals ${f.heal} health. You have ${S.inv[k] || 0}.`, stats: `<span>Heals: <b>${f.heal}</b></span><span>Price: <b>${f.price} gold</b></span>`,
      actions: [1, 5].map((n) => ({ label: `Buy ${n} (${f.price * n} gold)`, off: S.coins < f.price * n, run: () => { if (S.coins < f.price * n) return; S.coins -= f.price * n; addItem(k, n); sfx('coin'); toast(`You buy ${n} × ${ITEMS[k].toLowerCase()}.`, ICONS[k]); shopRefresh(); } })) })) };
}
function openShop(npc) {
  const tavern = npc.id === 'tom', trader = npc.id.startsWith('trader');
  const greet = tavern ? 'Welcome to the Sleepy Boar! Pull up a stool.' : trader ? 'Travelling goods! Snacks for the road, and I buy anything you bring me.' : 'Fresh from the oven! And I buy anything you bring me, gear too.';
  openShopScreen(npc, { greet, tabs: [foodTab(npc), ...(tavern ? [] : [sellTab(npc)])] });
}
function openWeaponShop(npc) {
  const type = npc.shop;
  const lines = { melee: 'Finest steel this side of the mountains! A longer blade swings wider, a lighter one swings faster.', magic: 'Spells, darling! Zap, Heal and Scorch, the basics every hero needs. Learn one and it goes straight onto your hotbar. Wands and staves too.', ranged: 'Crossbows I made myself. Shoot from a safe distance. Lighter ones shoot faster.', frost: 'Frostsilver, forged cold and sharp! And a few spells from the north.', marsh: 'Bogwood and Mireiron! Everything I make drips with marsh poison. And one VERY wet spell.', sands: 'Sunsteel, hot from the forge! Gadgets, and the darkest spell I have ever sold.' };
  const sells = (g) => (type === 'frost' ? g.tier === 2 : type === 'marsh' ? g.tier === 3 && (!g.path || g.path === S.path) : type === 'sands' ? g.tier === 4 && (!g.path || g.path === S.path) : !g.tier && (g.slot === 'weapon' ? g.type === type : type === 'melee'));
  const buy = { id: 'buy', label: 'Buy', icon: type === 'magic' || type === 'ranged' ? type : 'melee', say: lines[type],
    goods: () => Object.entries(GEAR).filter(([, g]) => !g.unique && g.price > 0 && sells(g)).map(([k, g]) => {
      const own = S.owned.includes(k), eq = S.equip[g.slot] === k, poor = !own && S.coins < g.price, ri = gearRarIx(g);
      return { key: k, icon: gearIcon(g), name: g.name, r: ri, short: gearStats(g), tag: eq ? 'Equipped' : own ? 'Owned' : `${fmt(g.price)} gold`, tagCls: eq || own ? 'owned' : poor ? 'poor' : '', dim: poor,
        desc: g.slot === 'weapon' ? 'Weapon damage is the base: your Attack multiplies it.' : g.slot === 'shield' ? 'A shield blocks some of every hit.' : 'Armour adds Defence, which divides the damage you take.', stats: gearStats(g),
        say: eq ? 'Already in your hands! Fine choice.' : own ? 'You own that one. Want to wear it?' : `The ${g.name}? ${ri >= 2 ? 'One of my best.' : 'Good, honest work.'}`,
        actions: eq ? [{ label: 'Equipped', off: true, run: () => {} }] : [{ label: own ? 'Equip it' : poor ? `Need ${fmt(g.price - S.coins)} more gold` : `Buy and equip (${fmt(g.price)})`, off: poor, run: () => {
          if (!S.owned.includes(k)) { if (S.coins < g.price) return; S.coins -= g.price; S.owned.push(k); sfx('coin'); toast(`You buy the ${g.name}!`, gearIcon(g), true); }
          S.equip[g.slot] = k; cancelTask(); equipGear(); burst(player.pos.clone().setY(1.6), '#ffe07a', 24, 4); buildGearBar(); updateTitle(); shopRefresh(); } }] };
    }) };
  const tabs = [buy];
  // v79: the village magic shop is the spell seller, so her spell books come first
  const sp = spellTab(type); if (sp) { if (type === 'magic') tabs.unshift(sp); else tabs.push(sp); }
  tabs.push(sellTab(npc));
  if (type !== 'magic' && type !== 'ranged') tabs.push({ id: 'up', label: 'Upgrade', icon: 'hammer', go: () => openUpgrade(npc) });
  openShopScreen(npc, { greet: lines[type], tabs });
}

let eatAt = -9;
function eat(k) {
  if (!player || player.dead || !FOOD[k] || !S.inv[k] || now < eatAt) return false;
  if (S.hp >= maxHp()) { toast("You're already at full health.", ICONS[k]); return false; }
  eatAt = now + 1.2; sfx('eat');
  takeItem(k, 1);
  const heal = Math.min(FOOD[k].heal, maxHp() - S.hp);
  S.hp += heal;
  floatText(player.pos.clone().setY(3.6), `+${heal}`, 'gain');
  burst(player.pos.clone().setY(1.8), '#9cff6b', 18, 3, 1.2);
  if (!player.task && now > player.busyUntil) { const dur = player.play('Use_Item', { once: true, fade: 0.08, speed: 1.6, onFinish: () => player.play('Idle') }); player.busyUntil = now + Math.min(0.5, dur); }
  refreshUI(); save();
  return true;
}
function eatBest() {
  const missing = maxHp() - S.hp;
  const have = Object.keys(FOOD).filter((k) => S.inv[k]);
  if (!have.length) { toast('You have no food. Buy some from Marta at the market.', ICONS.bread); return; }
  // smallest food that covers what's missing, otherwise the biggest you have
  const fit = have.filter((k) => FOOD[k].heal >= missing).sort((a, b) => FOOD[a].heal - FOOD[b].heal)[0];
  eat(fit || have.sort((a, b) => FOOD[b].heal - FOOD[a].heal)[0]);
}
function openKing(npc) {
  talking = npc;
  const d = $('dialog');
  const steps = storyStep().filter((k) => QUESTS[k].giver === 'king');
  if (steps.length) {
    // pick: something to hand in first, then something new, then progress on an active one
    const k = steps.find((q) => questReady(q)) || steps.find((q) => S.quests[q].state === 'todo') || steps[0];
    const q = QUESTS[k], st = S.quests[k];
    let text, btn;
    if (questReady(k)) { text = q.ready; btn = [Object.keys(q.need).some((n) => ITEMS[n]) ? 'Hand it over' : 'Report back', () => { finishQuest(k, npc); openKing(npc); }]; }
    else if (st.state === 'todo') { text = q.intro; btn = ['I will do it', () => { st.state = 'active'; S.track = k; if (q.onStart) later(0.5, q.onStart); toast(`${q.chapter}: ${q.name}`, ICONS.scroll, true); refreshUI(); save(); closeDialog(); }]; }
    else { text = `${q.desc} So far: ${questProgress(k)}.`; btn = ['On my way', closeDialog]; }
    d.innerHTML = `<h3>${npc.name}</h3><div class="chapter">${q.chapter} · ${q.name}</div><p></p>${st.state === 'todo' ? `<div class="reward">Reward: ${q.reward.coins} coins and ${Object.values(q.reward.xp)[0]} XP</div>` : ''}
      <div class="row"><button class="primary" id="kq" data-e="1"></button><button id="kingbye">Farewell</button></div>`;
    d.querySelector('p').textContent = text; $('kq').textContent = btn[0]; $('kq').onclick = btn[1];
    $('kingbye').onclick = closeDialog;
    showDialog(d, { talky: true }); npc.actor.face(player.pos.x, player.pos.z);
    return;
  }
  // the story has moved on to another land: say exactly where to go next
  const nx = storyStep()[0], nq = nx && QUESTS[nx];
  const next = nq && nq.land ? `Your next task is with ${npcName(nq.giver)} in ${landName(nq.land)}. Talk to Captain Barnaby Gale at the lake pier and he will sail you there.` : `${DARK_KING}'s shadow still lingers, and I will call on you again soon.`;
  d.innerHTML = `<h3>${npc.name}</h3><p>You have done the kingdom proud. ${next} Until then, grow strong: the smiths in the village sell fine weapons, shields and armour.</p>
    <div class="row"><button id="kingbye">Farewell</button></div>`;
  $('kingbye').onclick = closeDialog;
  showDialog(d);
  npc.actor.face(player.pos.x, player.pos.z);
}
// The bank keeps coins safe. Coins you carry can be lost when you're knocked out.
function openBank(npc) {
  talking = npc;
  const d = $('dialog');
  const opts = (verb, have) => [10, 100, 1000].filter((n) => n <= have).map((n) => `<button data-${verb}="${n}">${verb === 'dep' ? 'Deposit' : 'Withdraw'} ${n}</button>`).join('') + (have ? `<button data-${verb}="${have}" class="primary">${verb === 'dep' ? 'Deposit' : 'Withdraw'} all (${fmt(have)})</button>` : '');
  d.innerHTML = `<h3>${npc.name}</h3><p>Coins in my vault are safe as houses. Coins in your pocket? Get knocked out and half of them spill on the ground!</p>
    <div class="bankrow"><div class="bankbox"><img src="${ICONS.coins}" alt=""><b>${fmt(S.coins)}</b><small>in your pocket</small></div><div class="bankbox vault"><img src="${ICONS.chest}" alt=""><b>${fmt(S.bank)}</b><small>in the bank</small></div></div>
    <div class="row wrap">${opts('dep', S.coins)}</div><div class="row wrap">${opts('wd', S.bank)}</div>
    <div class="row bankamt"><input id="bankn" type="text" inputmode="decimal" autocomplete="off" placeholder="Amount, like 90k or 1.5m" aria-label="Amount"><button id="bankdep">Deposit</button><button id="bankwd">Withdraw</button></div>
    <p class="hint" id="bankmsg" hidden></p>
    <div class="row"><button id="bankbye">Goodbye</button></div>`;
  const typed = (dep) => {
    const n = parseAmount($('bankn').value), have = dep ? S.coins : S.bank;
    if (!(n > 0)) { $('bankmsg').hidden = false; $('bankmsg').textContent = 'Type a number, like 500, 90k or 1.5m.'; return; }
    if (n > have) { $('bankmsg').hidden = false; $('bankmsg').textContent = `You only have ${fmt(have)} ${dep ? 'in your pocket' : 'in the bank'}.`; return; }
    if (dep) { S.coins -= n; S.bank += n; toast(`Deposited ${fmt(n)} coins. They're safe now.`, ICONS.coins); } else { S.bank -= n; S.coins += n; toast(`Withdrew ${fmt(n)} coins.`, ICONS.coins); }
    refreshUI(); save(); openBank(npc);
  };
  $('bankdep').onclick = () => typed(true); $('bankwd').onclick = () => typed(false);
  $('bankn').onkeydown = (e) => { e.stopPropagation(); if (e.key === 'Enter') typed(true); };
  d.querySelectorAll('[data-dep]').forEach((b) => { b.onclick = () => { const n = Math.min(+b.dataset.dep, S.coins); S.coins -= n; S.bank += n; toast(`Deposited ${n} coins. They're safe now.`, ICONS.coins); refreshUI(); save(); openBank(npc); }; });
  d.querySelectorAll('[data-wd]').forEach((b) => { b.onclick = () => { const n = Math.min(+b.dataset.wd, S.bank); S.bank -= n; S.coins += n; toast(`Withdrew ${n} coins.`, ICONS.coins); refreshUI(); save(); openBank(npc); }; });
  $('bankbye').onclick = closeDialog;
  showDialog(d);
  npc.actor.face(player.pos.x, player.pos.z);
}
// When you're knocked out, half your carried coins spill into a pouch where you fell. Grab it back if you can!
const pouches = [];
function dropPouch(n) {
  if (n <= 0) return;
  const m = lib.coin_stack_large.clone(true); stylize(m); m.scale.setScalar(1.4);
  m.position.set(player.pos.x, 0, player.pos.z); scene.add(m);
  const glow = new THREE.PointLight('#ffd86b', 5, 5, 1.6); glow.position.set(player.pos.x, 1.2, player.pos.z); lightSpots.push(glow);
  pouches.push({ m, glow, n, where, until: now + 240 });
}
function pouchTick() {
  if (!player || player.dead) return;
  for (let i = pouches.length - 1; i >= 0; i--) {
    const P = pouches[i];
    P.m.rotation.y += 0.03;
    const gone = now > P.until, near = P.where === where && Math.hypot(P.m.position.x - player.pos.x, P.m.position.z - player.pos.z) < 1.6;
    if (near) { S.coins += P.n; toast(`You got your ${P.n} coins back!`, ICONS.coins, true); burst(P.m.position.clone().setY(1), '#ffe07a', 30, 5); refreshUI(); save(); }
    if (near || gone) { scene.remove(P.m); const gi = lightSpots.indexOf(P.glow); if (gi >= 0) lightSpots.splice(gi, 1); pouches.splice(i, 1); }
  }
}
// v89: Gagron's hoard. Once a day the reformed dragon shares a little of his treasure with the hero who freed him.
function openGagron(npc) {
  talking = npc;
  const today = new Date().toDateString(), ready = S.gagronDay !== today, d = $('dialog');
  d.innerHTML = `<h3>${npc.name}</h3><p></p><div class="row">${ready ? '<button id="g-hoard" class="primary" type="button">Share your hoard?</button>' : ''}<button id="talkbye" type="button">Goodbye</button></div>`;
  d.querySelector('p').textContent = ready ? 'You again! Fine, FINE. For freeing me, you may have a little something from my hoard. A LITTLE.' : `${npc.lines[Math.floor(rng() * npc.lines.length)]} (Come back tomorrow for more of my hoard.)`;
  if (ready) $('g-hoard').onclick = () => {
    S.gagronDay = today;
    const coins = 150 + heroLvl() * 15; S.coins += coins;
    const roll = rng(), item = roll < 0.1 ? 'dragon_scale' : roll < 0.45 ? 'ruby' : 'magma_shard'; addItem(item);
    toast(`Gagron gave you ${fmt(coins)} coins and a ${ITEMS[item] || item}!`, ICONS.coins, true); sfx('coin');
    burst(npc.actor.root.position.clone().setY(2), '#ffb04a', 30, 5, 1.2); npc.actor.play('Cheer', { once: true, onFinish: () => npc.actor.play('Idle') });
    refreshUI(); save(); closeDialog();
  };
  $('talkbye').onclick = closeDialog;
  showDialog(d, { talky: true });
  npc.actor.face(player.pos.x, player.pos.z);
}
function openTalk(npc) {
  talking = npc;
  const d = $('dialog');
  d.innerHTML = '<h3></h3><p></p><div class="row"><button id="talkbye">Goodbye</button></div>';
  d.querySelector('h3').textContent = npc.name;
  d.querySelector('p').textContent = npc.lines[Math.floor(rng() * npc.lines.length)];
  $('talkbye').onclick = closeDialog;
  showDialog(d, { talky: true });
  npc.actor.face(player.pos.x, player.pos.z);
}
function finishQuest(id, npc) {
  const q = QUESTS[id], st = S.quests[id];
  for (const [k, n] of Object.entries(q.need)) if (!QUEST_COUNTERS.includes(k)) takeItem(k, n);
  st.state = 'done'; S.coins += q.reward.coins || 0; petKill(5); // v97.1: your pet learns from quests too
  for (const [k, v] of Object.entries(q.reward.xp || {})) { if (k === 'hero') giveHeroXp(v); else giveXp(k, v); }
  for (const [k, n] of Object.entries(q.reward.items || {})) { addItem(k, n); popLoot(player.pos.clone(), k, 0.2); }
  if (S.track === id) S.track = null;
  toast(`Quest complete: ${q.name}`, ICONS.coins, true);
  if (id === 'st_socket') queueLetter('st_socket');
  burst(npc.actor.pos.clone().setY(2), '#9cff6b', 50, 6, 1.4);
  npc.actor.play('Cheer', { once: true, onFinish: () => npcIdle(npc) });
  refreshUI(); save();
}
function openPathUndo(npc) {
  talking = npc;
  const P = PATHS[S.path], d = $('dialog');
  d.innerHTML = `<h3>${npc.name}</h3><p>Hmm. I can feel the ${P.name.toLowerCase()} in you from here. I can draw it out, if you like, and you can choose again at the Marsh Wardstone. It is fiddly magic, mind: ${fmt(PATH_UNDO)} coins.</p>
    <div class="row"><button id="pundo" class="primary" ${S.coins < PATH_UNDO ? 'disabled' : ''}>Undo my path (${fmt(PATH_UNDO)} coins)</button><button id="pother">Something else</button></div>`;
  $('pundo').onclick = () => {
    if (S.coins < PATH_UNDO) return;
    S.coins -= PATH_UNDO; S.path = null; closeDialog(); sfx('special');
    burst(player.pos.clone().setY(2), '#c8a8ff', 60, 7, 1.4);
    toast('Your path is undone. Talk to Mayor Croakley in Gobbler Marsh to choose again.', ICONS.star, true);
    if (S.quests.st_choice && S.quests.st_choice.state === 'done') { /* choose again by talking to the Mayor */ S.repick = true; }
    rebuildHero(); refreshUI(); save();
  };
  $('pother').onclick = () => openDialog(npc, true);
  showDialog(d, { talky: true });
}

function openDialog(npc, plain = false) {
  if (npc.crew) { openCrewTalk(npc); return; }
  if (npc.id === 'croakley' && !S.path && S.quests.st_choice && (S.quests.st_choice.state === 'active' || S.repick)) { openPathChoice(npc); return; }
  if (npc.id === 'fenwick' && S.path && !plain) { openPathUndo(npc); return; }
  if (npc.alloc) { openAlloc(npc); return; }
  if (npc.id === 'cogsworth') { openRiddle(npc); return; }
  if (npc.sail) { openSail(npc); return; }
  if (npc.clerk) { openMayor(npc); return; }
  if (npc.board) { openBoard(npc); return; }
  if (npc.id === 'gagron_pal') { openGagron(npc); return; }
  if (npc.lines && (plain === 'chat' || !sideQuestOf(npc.id))) { openTalk(npc); return; }
  if (npc.king) { openKing(npc); return; }
  if (npc.bank) { openBank(npc); return; }
  if (npc.shop && npc.shop !== 'food') { openWeaponShop(npc); return; }
  if (npc.shop) { openShop(npc); return; }
  talking = npc;
  let qid = sideQuestOf(npc.id) || [...Object.keys(QUESTS)].reverse().find((k) => QUESTS[k].giver === npc.id && !QUESTS[k].story);
  if (!qid) {
    // story givers outside the castle (like Elder Mittens) hand out their chapter's quests in order
    const ks = Object.keys(QUESTS).filter((k) => QUESTS[k].giver === npc.id);
    qid = ks.find((k) => storyOpen(k) && S.quests[k].state !== 'done') || [...ks].reverse().find((k) => S.quests[k].state === 'done');
    if (!qid) {
      const d = $('dialog'); d.innerHTML = '<h3></h3><p></p><div class="row"><button>Goodbye</button></div>';
      d.querySelector('h3').textContent = npc.name;
      d.querySelector('p').textContent = npc.id === 'tinkerwell' ? 'Mind the gears! I am Professor Tinkerwell. Brassbolt has clockwork trouble, but you look like you have marsh trouble first. Finish Chapter 3 in Gobbler Marsh and choose your path, then come and see me.' : npc.id === 'croakley' ? 'Ribbit! Welcome to Lilypad Landing, traveller. Our troubles are BIG ones. Sort out the frozen north first (finish Chapter 2 for Elder Mittens), then hop back and see me.' : 'Welcome to Snowdrop, traveller! Our troubles are big ones. Help your own kingdom first (finish Chapter 1 for King Jerrold), then come back and see me.';
      d.querySelector('button').onclick = closeDialog; showDialog(d, { talky: true }); return;
    }
  }
  const q = QUESTS[qid], st = S.quests[qid];
  let text, buttons;
  if (st.state === 'todo') {
    text = q.intro;
    buttons = [['Accept quest', 'primary', () => { st.state = 'active'; S.track = qid; if (q.onStart) later(0.5, q.onStart); toast(`Quest started: ${q.name}`); refreshUI(); save(); closeDialog(); }], ['Not now', '', closeDialog]];
  } else if (questReady(qid)) {
    text = q.ready;
    buttons = [[Object.keys(q.need).some((n) => ITEMS[n]) ? 'Hand it over' : 'Report back', 'primary', () => { finishQuest(qid, npc); closeDialog(); }]];
  } else if (st.state === 'active') { text = q.desc; buttons = [['On my way', '', closeDialog]]; }
  else { text = q.done; buttons = [['Goodbye', '', closeDialog]]; }
  // a quick shout to everyone online for quests that are better with friends
  if (net.on && st.state !== 'done' && !questReady(qid) && /friend/i.test(`${q.intro} ${q.desc}`)) buttons.push(['Call friends', '', () => {
    const r = sendChat(`I'm doing "${q.name}" in ${landName(q.land ? q.land : 'out')}. Come help! Type /p ${heroName()} to team up.`);
    if (r.error) toast(r.error, ICONS.star); else { chatLine(heroName(), r.text, 'me'); toast('Your friends have been called!', ICONS.star); }
  }]);
  const d = $('dialog');
  const rw = rewardList(q).map(([ic, t]) => `<span><img src="${ic}" alt="">${t}</span>`).join('');
  const need = st.state === 'active' && !questReady(qid) ? `<div class="qneeds">${questNeeds(qid).map((o) => `<div class="qobj${o.have >= o.n ? ' ok' : ''}"><span>${o.label}</span><b>${o.have}/${o.n}</b><i style="--p:${(o.have / o.n * 100).toFixed(0)}%"></i></div>`).join('')}</div>` : '';
  if (npc.lines && st.state !== 'done') buttons.push(['Just chat', '', () => openDialog(npc, 'chat')]);
  d.innerHTML = `<h3></h3><small class="qtitle">${q.story ? '&#9733; ' : ''}${q.name}</small><p></p>${need}${st.state === 'todo' || questReady(qid) ? `<div class="reward qrew"><em>Reward</em>${rw}</div>` : ''}<div class="row"></div>`;
  d.querySelector('h3').textContent = npc.name;
  d.querySelector('p').textContent = text;
  for (const [label, cls, fn] of buttons) {
    const b = document.createElement('button'); b.textContent = label; if (cls) { b.className = cls; b.dataset.e = '1'; } b.onclick = fn;
    d.querySelector('.row').appendChild(b);
  }
  showDialog(d, { talky: true });
  npc.actor.face(player.pos.x, player.pos.z);
}
let typing = null, dlg = null;
// Split long speech into pages that fit the box, breaking between sentences.
function pagesOf(text, max = 150) {
  const parts = text.match(/[^.!?]+[.!?]+["')]*\s*|[^.!?]+$/g) || [text], out = [];
  let cur = '';
  for (const t of parts) { if (cur && (cur + t).length > max) { out.push(cur.trim()); cur = ''; } cur += t; }
  if (cur.trim()) out.push(cur.trim());
  return out;
}
// Storybook speech: letters pop in one by one while the speaker chatters.
// Press interact (or tap the text) once to finish the line, again to turn the page.
function showDialog(d, opts = {}) {
  if (!opts.shop) { d.classList.remove('shopmode'); shopState = null; }
  const fresh = d.hidden || !dlg || dlg.npc !== talking;
  d.hidden = false;
  document.body.classList.add('talking');
  if (fresh) { d.classList.remove('pop'); void d.offsetWidth; d.classList.add('pop'); }
  d.classList.toggle('talky', !!opts.talky);
  if (opts.talky && !d.querySelector('.skiphint')) d.insertAdjacentHTML('beforeend', `<span class="skiphint">${keyOf('interact')} to skip</span>`);
  const p = d.querySelector('p');
  if (talking && talking.accent) d.style.setProperty('--accent', talking.accent);
  // a big portrait of whoever is talking, like a storybook
  const look = talking && talking.look;
  let por = d.querySelector('.portrait');
  if (look && opts.talky) { if (!por) { por = document.createElement('img'); por.className = 'portrait'; por.alt = ''; d.prepend(por); } por.src = portrait(look); d.classList.add('hasface'); }
  else { if (por) por.remove(); d.classList.remove('hasface'); }
  if (!p) { dlg = { d, npc: talking, done: true, pages: [''], i: 0, talky: false }; return; }
  const full = p.textContent;
  const same = !fresh && dlg && dlg.full === full;
  dlg = { d, p, npc: talking, full, pages: opts.talky ? pagesOf(full) : [full], i: 0, talky: !!opts.talky, done: false };
  if (same || matchMedia('(prefers-reduced-motion: reduce)').matches) { dlg.pages = [full]; typePage(true); return; }
  typePage(false);
  p.onclick = () => advanceDialog();
}
function typePage(instant) {
  const { p, d, pages, i } = dlg, text = pages[i];
  clearInterval(typing);
  dlg.done = false; d.classList.remove('ready');
  d.classList.toggle('more', i < pages.length - 1);
  // build every letter up front (hidden) so the box never jumps around while it types
  p.textContent = '';
  const letters = [];
  for (const [wi, word] of text.split(' ').entries()) {
    if (wi) p.appendChild(document.createTextNode(' '));
    const w = document.createElement('span'); w.className = 'w';
    for (const ch of word) { const l = document.createElement('span'); l.className = 'l'; l.textContent = ch; w.appendChild(l); letters.push(l); }
    p.appendChild(w);
  }
  const finish = () => { clearInterval(typing); for (const l of letters) l.classList.add('on'); dlg.done = true; d.classList.add('ready'); };
  dlg.finish = finish;
  if (instant) { finish(); return; }
  // time-based, so a slow frame never slows the words down
  let k = 0; const t0 = performance.now();
  typing = setInterval(() => {
    const upto = Math.min(letters.length, Math.floor((performance.now() - t0) / 1000 * 90));
    if (upto > k && (upto >> 2) !== (k >> 2)) sfx('talk');
    for (; k < upto; k++) letters[k].classList.add('on');
    if (dlg.npc && dlg.npc.actor) dlg.npc.actor.talkUntil = now + 0.12;
    if (k >= letters.length) finish();
  }, 24);
}
// Returns true when the press was used up by the dialogue.
function advanceDialog() {
  if (!dlg || $('dialog').hidden) return false;
  if (!dlg.done) { dlg.finish(); return true; }
  if (dlg.i < dlg.pages.length - 1) {
    dlg.i++; typePage(false);
    if (dlg.npc && dlg.npc.actor) dlg.npc.actor.hopUntil = now + 0.35;
    return true;
  }
  const btns = [...dlg.d.querySelectorAll('.row button')];
  if (dlg.talky && btns.length === 1) { btns[0].click(); return true; }
  // quest givers and letters: E presses the main button (accept, hand in, close the letter)
  const go = dlg.d.querySelector('.row button[data-e]'); if (go && !go.disabled) { go.click(); return true; }
  return false;
}
let dlgClosedAt = 0;
function closeDialog() { if (dlg) dlgClosedAt = performance.now(); $('dialog').hidden = true; $('dialog').classList.remove('shopmode'); shopState = null; talking = null; dlg = null; clearInterval(typing); document.body.classList.remove('talking'); }

// ---------- input ----------
// Keybinds: every action has two keys, and the player can change both from Options.
const BIND_ACTIONS = [
  ['up', 'Move up', ['KeyW', 'ArrowUp']], ['down', 'Move down', ['KeyS', 'ArrowDown']],
  ['left', 'Move left', ['KeyA', 'ArrowLeft']], ['right', 'Move right', ['KeyD', 'ArrowRight']],
  ['sprint', 'Sprint', ['ShiftLeft', 'ShiftRight']], ['attack', 'Attack', ['KeyJ', '']], ['charge', 'Charged attack (hold)', ['KeyK', '']],
  ['dash', 'Dash', ['KeyC', 'KeyZ']],
  ['jump', 'Jump', ['Space', '']], ['interact', 'Talk / use / skip', ['KeyE', 'KeyF']],
  ['eat', 'Eat best food', ['KeyH', '']], ['map', 'Map', ['KeyM', '']],
  ['hero', 'Hero sheet', ['KeyP', '']], ['card', 'Hero card (your worth and towns)', ['Tab', '']], ['bag', 'Bag', ['KeyI', 'KeyB']], ['quests', 'Quests', ['KeyQ', '']],
  ['emote', 'Emote wheel', ['KeyN', '']], ['friends', 'Friends', ['KeyL', '']], ['full', 'Fullscreen', ['KeyO', '']],
  ...[1, 2, 3, 4, 5, 6, 7, 8].map((i) => [`hot${i}`, `Hotbar slot ${i}`, [`Digit${i}`, '']]),
];
const MOVE_KEY = { up: 'u', down: 'd', left: 'l', right: 'r', sprint: 'sprint' };
let codeToAct = {};
function binds() {
  if (S.binds && S.binds.hero && S.binds.hero.includes('KeyK') && !S.binds.charge) S.binds.hero = ['KeyP', ''];
  const b = {};
  for (const [a, , def] of BIND_ACTIONS) b[a] = (S.binds && S.binds[a]) ? S.binds[a].slice() : def.slice();
  return b;
}
function rebuildBinds() { codeToAct = {}; const b = binds(); for (const a in b) for (const c of b[a]) if (c && !codeToAct[c]) codeToAct[c] = a; }
function keyLabel(c) {
  if (!c) return '—';
  const named = { Space: 'Space', ShiftLeft: 'Shift', ShiftRight: 'R-Shift', ControlLeft: 'Ctrl', ControlRight: 'R-Ctrl', AltLeft: 'Alt', AltRight: 'R-Alt', ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→', Enter: 'Enter', Tab: 'Tab', Backquote: '`', Minus: '-', Equal: '=', BracketLeft: '[', BracketRight: ']', Semicolon: ';', Quote: "'", Comma: ',', Period: '.', Slash: '/', Backslash: '\\', CapsLock: 'Caps' };
  return named[c] || c.replace(/^Key/, '').replace(/^Digit/, '').replace(/^Numpad/, 'Num ');
}
const keyOf = (a) => keyLabel(binds()[a][0] || binds()[a][1]);
let bindCapture = null; // { act, slot } while waiting for the player to press a key
const keys = new Set();
let lastTap = { l: -9, r: -9, u: -9, d: -9 };
addEventListener('keydown', (e) => {
  if (bindCapture) {
    e.preventDefault(); e.stopPropagation();
    const { act, slot } = bindCapture; bindCapture = null;
    const b = binds();
    if (e.code === 'Backspace' || e.code === 'Delete') b[act][slot] = '';
    else if (e.code !== 'Escape') {
      for (const a in b) b[a] = b[a].map((c) => (c === e.code ? '' : c)); // a key does one job
      b[act][slot] = e.code;
    }
    S.binds = b; rebuildBinds(); save(); renderSheet(); return;
  }
  if (creator.open && e.key === 'Escape' && creator.mode !== 'new') { closeCreator(false); return; }
  if (roulette) { if (!e.repeat && (codeToAct[e.code] === 'interact' || codeToAct[e.code] === 'attack' || e.code === 'Space' || e.code === 'Enter' || e.code === 'Escape')) { e.preventDefault(); stopRoulette(); } return; }
  if (e.code === 'Escape') { closeSheet(); closeDialog(); }
  // boss and Percival scenes: E (or attack / jump) skips to the next line. This has to come before
  // the UI lock below, which is on for the whole scene.
  if (bossIntro && !e.repeat && !(e.target && /INPUT|TEXTAREA|SELECT/.test(e.target.tagName))) {
    const a = codeToAct[e.code];
    if (a === 'interact' || a === 'attack' || a === 'jump' || e.code === 'Space' || e.code === 'Enter') { e.preventDefault(); bossSkip(); return; }
  }
  if (!player || uiLock()) return;
  if (e.target && /INPUT|TEXTAREA|SELECT/.test(e.target.tagName)) return;
  if (e.metaKey) return; // v93: Cmd shortcuts (Cmd+R, Cmd+C...) belong to the browser on a Mac, not to the game
  if ((e.code === 'Enter' || e.code === 'NumpadEnter') && !codeToAct[e.code] && !creator.open) { e.preventDefault(); openChat(); return; }
  if (e.key === '/' && !codeToAct[e.code] && !creator.open) { e.preventDefault(); openChat(); chatEl.inp.value = '/'; return; } // / opens chat ready for a command
  const act = codeToAct[e.code];
  if (!act) return;
  e.preventDefault();
  const mk = MOVE_KEY[act];
  if (mk) {
    // tap a direction twice quickly to dash that way
    if (mk !== 'sprint' && !e.repeat) { if (now - lastTap[mk] < 0.28) dash({ u: [0, -1], d: [0, 1], l: [-1, 0], r: [1, 0] }[mk]); lastTap[mk] = now; }
    keys.add(mk); if (mk !== 'sprint') { cancelTask(); moveTarget = null; }
    return;
  }
  // v97.1: number keys pick a choice in the talk box (1 for the first button, 2 for the next...)
  if (!$('dialog').hidden && !$('dialog').classList.contains('shopmode') && !e.repeat) {
    const m = /^(Digit|Numpad)([1-9])$/.exec(e.code);
    if (m) { const bs = [...$('dialog').querySelectorAll('.row button')].filter((x) => !x.disabled && x.offsetParent); const b = bs[+m[2] - 1]; if (b) { e.preventDefault(); if (dlg && !dlg.done) advanceDialog(); b.click(); return; } }
  }
  if (emoteWheelOpen() && !e.repeat) { const m = /^(Digit|Numpad)([1-9])$/.exec(e.code); if (m) { e.preventDefault(); doEmote(+m[2] - 1); return; } if (e.code === 'Escape') { toggleEmotes(false); return; } }
  if (e.repeat && act !== 'interact') return;
  if (act === 'attack') attackPress(true);
  else if (act === 'charge') chargeStart();
  else if (act === 'dash') dash();
  // spamming E through a conversation: the extra presses after it ends don't start it all over again
  else if (act === 'interact') { if (!e.repeat && (talking || performance.now() - dlgClosedAt > 700)) { held = true; const t = !talking && swingTarget(), rc = !talking && (!t || t.type === 'attack') && nearCrew(5); if (rc && !uiLock() && !player.dead) openCrewTalk(rc); else doAction(); } }
  else if (act === 'jump') jump();
  else if (act === 'eat') eatBest();
  else if (act === 'map') toggleBigMap();
  else if (act === 'hero') openSheet('skills');
  else if (act === 'card') { e.preventDefault(); openSheet('card'); }
  else if (act === 'bag') { if (sheetMode !== 'bag') bagTab = 'items'; openSheet('bag'); }
  else if (act === 'quests') openSheet('quests');
  else if (act === 'emote') toggleEmotes();
  else if (act === 'friends') toggleFriends();
  else if (act === 'full') toggleFull();
  else if (act.startsWith('hot') && typeof useHotbar === 'function') { if (e.repeat && breath) return; hotKeyCode = e.code; try { useHotbar(+act.slice(3) - 1); } finally { hotKeyCode = null; } }
});
addEventListener('keyup', (e) => {
  // v93: on a Mac, keys let go while Cmd is held never send a "key up", so the hero kept running on its own
  if (e.key === 'Meta') { keys.clear(); held = false; }
  const act = codeToAct[e.code];
  if (act && MOVE_KEY[act]) {
    // only let go if no other key for this direction is still held
    keys.delete(MOVE_KEY[act]);
  }
  if (act === 'interact') held = false;
  if (act === 'charge') chargeRelease();
});
addEventListener('blur', () => { keys.clear(); held = false; charge = null; });

let moveTarget = null, pending = null;
const ray = new THREE.Raycaster();
const groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
const marker = new THREE.Mesh(new THREE.RingGeometry(0.5, 0.8, 32), new THREE.MeshBasicMaterial({ color: '#fff3b0', transparent: true, opacity: 0.9, fog: false, depthWrite: false }));
marker.rotation.x = -Math.PI / 2; marker.layers.set(1); marker.visible = false; scene.add(marker);

function targetAt(x, z) {
  // Tapping only walks somewhere; it never locks on. People and fishing spots are the exceptions.
  let best = null, bd = 1e9;
  const consider = (t, tx, tz, r) => { const d = Math.hypot(tx - x, tz - z); if (d < r && d < bd) { bd = d; best = t; } };
  for (const n of npcs) consider({ type: 'npc', n }, n.x, n.z, 2);
  for (const c of crew) if (!isRival(c) && crewUp(c) && c.inside === where) consider({ type: 'npc', n: c }, c.x, c.z, 1.6);
  for (const c of chests) if (!c.open) consider({ type: 'chest', n: c }, c.x, c.z, 1.8);
  for (const n of nodes) if (n.alive && n.def.skill === 'fishing') consider({ type: 'node', n }, n.x, n.z, 2.2);
  return best;
}
const aim = { x: 0, z: 0, at: -99 };
const groundAt = (cx, cy) => {
  const v = new THREE.Vector2((cx / innerWidth) * 2 - 1, -(cy / innerHeight) * 2 + 1);
  ray.setFromCamera(v, camera);
  const p = new THREE.Vector3();
  return ray.ray.intersectPlane(groundPlane, p) ? p : null;
};
renderer.domElement.addEventListener('pointermove', (e) => {
  if (e.pointerType !== 'mouse') return;
  const p = groundAt(e.clientX, e.clientY);
  if (p) { aim.x = p.x; aim.z = p.z; aim.at = now; }
});
renderer.domElement.addEventListener('contextmenu', (e) => e.preventDefault());
let mouseHeld = false;
addEventListener('pointerup', (e) => { if (e.pointerType === 'mouse' && e.button === 0) mouseHeld = false; });
renderer.domElement.addEventListener('pointerdown', (e) => {
  if (!player || player.dead) return;
  const p = groundAt(e.clientX, e.clientY);
  if (!p) return;
  if (e.pointerType === 'mouse' && e.button === 0) {
    // left click: talk to someone you clicked on, otherwise attack towards the cursor
    const t = targetAt(p.x, p.z);
    if (t) { cancelTask(); startTask(t); return; }
    aim.x = p.x; aim.z = p.z; aim.at = now; mouseHeld = true;
    if (talking) closeDialog();
    attackPress(false); return;
  }
  cancelTask();
  const t = targetAt(p.x, p.z);
  pending = t;
  moveTarget = new THREE.Vector2(p.x, p.z);
  marker.position.set(p.x, 0.08, p.z); marker.visible = !t; marker.scale.setScalar(1.4);
});
let zoom = 1, zoomGoal = 1; // the wheel sets where to zoom to; the camera glides there
renderer.domElement.addEventListener('wheel', (e) => { zoomGoal = THREE.MathUtils.clamp(zoomGoal + e.deltaY * 0.001, 0.55, 1.9); e.preventDefault(); }, { passive: false });
let held = false;
$('action').addEventListener('pointerdown', (e) => {
  e.preventDefault();
  if (player && player.task && player.task.type === 'node') { cancelTask(); return; }
  held = true; doAction();
});
for (const ev of ['pointerup', 'pointerleave', 'pointercancel']) $('action').addEventListener(ev, () => { held = false; });

const targetPos = (t) => ({ x: t.n.x, z: t.n.z });
const reachOf = (t) => t.n.reach;

// ---------- free aim ----------
const fwdOf = (a) => new THREE.Vector3(Math.sin(a.root.rotation.y), 0, Math.cos(a.root.rotation.y));
// Is a round hitbox at (x, z) with radius r inside the swing in front of the player?
function inArc(x, z, r, reach, half = 0.95) {
  const p = player.pos, dx = x - p.x, dz = z - p.z, d = Math.hypot(dx, dz);
  if (d - r > reach) return -1;
  if (d < r + 0.3) return d;
  let diff = Math.atan2(dx, dz) - player.root.rotation.y; diff = Math.abs(Math.atan2(Math.sin(diff), Math.cos(diff)));
  return diff <= half + Math.atan2(r, d) ? d : -1;
}
const MELEE_REACH = 2.6, TOOL_REACH = 1.7;
function swingTarget() {
  if (!player) return null;
  const p = player.pos, w = W(), A = STYLES[w.type];
  for (const c of chests) if (!c.open && Math.hypot(c.x - p.x, c.z - p.z) < c.reach) return { type: 'chest', n: c };
  if (!mouseHeld && !forceAttack) for (const n of npcs) if ((n.inside || 'out') === where && Math.hypot(n.x - p.x, n.z - p.z) < n.reach + 0.6) return { type: 'npc', n };
  const brawl = enemies.some((e) => e.hp > 0 && (e.state === 'chase' || e.state === 'slam') && Math.hypot(e.pos.x - p.x, e.pos.z - p.z) < 10);
  if (!mouseHeld && !forceAttack && !brawl) for (const c of crew) if (!isRival(c) && crewUp(c) && c.inside === where && Math.hypot(c.x - p.x, c.z - p.z) < 3.8) return { type: 'npc', n: c };
  for (const n of nodes) if (n.alive && n.def.skill === 'fishing' && Math.hypot(n.x - p.x, n.z - p.z) < n.reach + 0.6) return { type: 'node', n };
  let foe = null, fd = 1e9;
  const reach = w.reach;
  for (const e of enemies) if (e.hp > 0 && e.state !== 'rising') { const d = inArc(e.pos.x, e.pos.z, 0.8, reach, A.proj ? 0.3 : 0.95); if (d >= 0 && d < fd) { fd = d; foe = e; } }
  let node = null, nd = 1e9;
  for (const n of nodes) if (n.alive && n.def.skill !== 'fishing') { const d = inArc(n.x, n.z, n.r, TOOL_REACH, 0.8); if (d >= 0 && d < nd) { nd = d; node = n; } }
  if (node && (!foe || fd > 5)) return { type: 'gather', n: node };
  return { type: 'attack', e: foe };
}
// the nearest crew member of any side (rivals too), so you can always talk things over
function nearCrew(r) {
  if (!player) return null; let best = null, bd = r;
  for (const c of crew) { if (!crewUp(c) || c.inside !== where) continue; const d = Math.hypot(c.x - player.pos.x, c.z - player.pos.z); if (d < bd) { bd = d; best = c; } }
  return best;
}
function describe(t) {
  const rv = (!t || t.type === 'attack') && !matchMedia('(pointer: coarse)').matches && nearCrew(6);
  if (rv && isRival(rv)) return { label: 'Attack', icon: ICONS[W().type], hint: `${rv.name} wants a duel! Press ${keyOf('interact')} to talk instead.`, ok: true };
  const hint = matchMedia('(pointer: coarse)').matches ? 'Tap here to swing at whatever is in front of you.' : `Click or press ${keyOf('attack')} to attack. ${keyOf('jump')} jumps, ${keyOf('sprint')} sprints, ${keyOf('dash')} dashes.`;
  if (!t) return { label: 'Attack', icon: ICONS[W().type], hint, ok: true };
  if (t.type === 'npc') return { label: 'Talk', icon: ICONS.magic, hint: t.n.name, ok: true };
  if (t.type === 'chest') return { label: 'Open', icon: ICONS.chest, hint: 'A treasure chest! What could be inside?', ok: true };
  if (t.type === 'attack') return { label: 'Attack', icon: ICONS[W().type], hint: t.e ? `${t.e.T.name} (${t.e.hp} health)` : hint, ok: true };
  const d = t.n.def, l = lvl(d.skill);
  return { label: d.verb, icon: ICONS[d.skill], hint: l >= d.req ? `${d.name} · ${SKILL_NAME[d.skill]} ${d.req}+` : `${d.name} needs ${SKILL_NAME[d.skill]} level ${d.req}`, ok: l >= d.req };
}
function doAction() {
  if (!player || player.dead || uiLock()) return;
  if (talking) { if (!advanceDialog() && !(dlg && dlg.d.querySelectorAll('.row button').length > 1)) closeDialog(); return; }
  if (now < player.nextHit) { attackQueued = now; return; }
  swing();
}
const GRAV = 50;
// Dash: a quick sidestep to the left or right of the screen. Brief dodge window, short cooldown.
let dashUntil = 0, dashReady = 0, dashDir = { x: 0, z: 0 }, dashLeft = 0;
const dodging = () => player.pos.y > 0.7 || now < dashUntil + 0.08 || dashLeft > 0;
// v70: dodge an attack (dash or jump through it) and your next hit within 1.5s is a guaranteed Counter crit.
let counterUntil = 0;
function dodgedFx() {
  floatText(player.pos.clone().setY(3.6), 'Dodged!', 'miss');
  if (now > counterUntil) { counterUntil = now + (perkOn('countermaster') ? 2.5 : 1.5); burst(player.pos.clone().setY(1.4), '#9fe8ff', 14, 3.5, 0.8); sfx('special'); if (!S.seenCounter) { S.seenCounter = true; toast('Nice dodge! Hit back quickly for a Counter: double damage.', ICONS.star, true); } }
}
// dir: [x, z] on screen. Left out, you dash the way you are moving, or the way you face when standing still.
function dash(dir) {
  if (!player || player.dead || uiLock() || now < dashReady || stamina < 12) return;
  if (talking) closeDialog();
  if (player.task) cancelTask();
  if (!dir) {
    let x = 0, z = 0;
    if (keys.has('u')) z -= 1; if (keys.has('d')) z += 1; if (keys.has('l')) x -= 1; if (keys.has('r')) x += 1;
    if (!x && !z && moveTarget) { x = moveTarget.x - player.pos.x; z = moveTarget.y - player.pos.z; }
    if (!x && !z) { const f = fwdOf(player); x = f.x; z = f.z; }
    dir = [x, z];
  }
  const L = Math.hypot(dir[0], dir[1]) || 1;
  sfx('dash');
  dashDir = { x: dir[0] / L, z: dir[1] / L }; dashUntil = now + 0.18; dashReady = now + 0.55 * (perkOn('longdash') ? 0.8 : 1); dashLeft = 4.2 * (1 + perkSum({ longdash: 0.5, unbound: 0.5 }));
  stamina = Math.max(0, stamina - 12); staminaAt = now + 1;
  burst(player.pos.clone().setY(0.4), '#f3e2bd', 12, 3);
}
function jump() {
  if (!player || player.dead || uiLock() || player.air) return;
  if (talking) closeDialog();
  if (player.task) cancelTask();
  player.air = true; player.vy = 13.5; sfx('jump');
  player.play(player.clips.Jump_Full_Short ? 'Jump_Full_Short' : 'Cheer', { once: true, fade: 0.05, speed: 1.65 });
  burst(player.pos.clone().setY(0.2), '#f3e2bd', 8, 2);
}
function showGear(which) {
  tool.visible = which === 'axe'; pick.visible = which === 'pick'; rod.visible = which === 'rod';
  player.weapons.forEach((w) => { w.visible = !which; });
}
// One swing: chop, mine, hit with a weapon, or shoot, in the direction you face.
// One press = one attack. A press during the current swing is remembered for a moment
// and fires the instant the swing allows, so fast tapping chains the combo in rhythm.
let attackQueued = -9, forceAttack = false, mouseAimed = false;
function attackPress(viaKey) {
  if (!player || player.dead || uiLock() || talking) return;
  if (gulped) { wriggle(); return; }
  if (now < player.nextHit) { attackQueued = now; return; }
  forceAttack = !!viaKey; swing(); forceAttack = false;
}
function swing() {
  if (!player || player.dead || now < player.nextHit) return;
  if (mouseHeld && now - aim.at < 0.1) { player.face(aim.x, aim.z); }
  if (player.task) cancelTask();
  if (now - aim.at < 2.5) { player.face(aim.x, aim.z); aim.at = -99; mouseAimed = true; }
  else {
    // no mouse? swing the way your arrow keys / WASD point, so the game plays fine on a keyboard alone
    const kx = (keys.has('r') ? 1 : 0) - (keys.has('l') ? 1 : 0), kz = (keys.has('d') ? 1 : 0) - (keys.has('u') ? 1 : 0);
    if (kx || kz) player.root.rotation.y = Math.atan2(kx, kz);
    mouseAimed = false;
  }
  const t = swingTarget();
  if (t.type === 'npc') { held = false; player.face(t.n.x, t.n.z); openDialog(t.n); return; }
  if (t.type === 'chest') { held = false; player.face(t.n.x, t.n.z); openChest(t.n); return; }
  if (t.type === 'node') { held = false; startTask(t); return; }
  moveTarget = null; pending = null; marker.visible = false;
  flashArc();
  if (t.type !== 'gather') sfx('swing');
  if (t.type === 'gather') {
    const n = t.n, def = n.def;
    player.face(n.x, n.z);
    player.nextHit = now + 0.95;
    showGear(def.skill === 'mining' ? 'pick' : 'axe');
    player.play('1H_Melee_Attack_Chop', { once: true, fade: 0.06, speed: 1.3 });
    player.busyUntil = now + 0.5;
    later(0.36, () => {
      if (player.dead) return;
      // re-check the hitbox at the moment of impact: step away and you miss
      if (n.alive && inArc(n.x, n.z, n.r, TOOL_REACH + 0.4, 1.0) >= 0) hitNode(n);
      else burst(player.pos.clone().setY(1).addScaledVector(fwdOf(player), 1.3), '#e8dcc0', 6, 2);
    });
    const stamp = player.nextHit;
    later(1.3, () => { if (player.nextHit === stamp && !player.task) showGear(null); });
    return;
  }
  const w = W(), A = STYLES[w.type];
  // lighter weapons swing faster, so the animation speeds up to match
  const sp = THREE.MathUtils.clamp(1.05 / w.cd, 0.95, 2.2);
  showGear(null);
  if (t.e && A.proj) player.face(t.e.pos.x, t.e.pos.z); // gentle aim help for ranged
  // Combo: keep attacking within a moment of the last swing to chain up to three different moves.
  // The third is a finisher: harder, wider and it sends enemies flying.
  if (now - lastSwingAt > w.cd + 0.55 || comboStep >= 3) comboStep = 0;
  comboStep++; lastSwingAt = now;
  const C = comboOf(w)[comboStep - 1], fin = comboStep === 3, spd = sp * C.speed * 1.55; // snappy: swings play fast so every press feels instant
  // the wind-up is skipped so the blow lands right on the keystroke
  player.nextHit = now + w.cd * (fin ? 0.6 : 0.34);
  const lead = 0.06 * spd, from = Math.max(0, C.hitAt - lead);
  const dur = player.play(C.anim, { once: true, fade: 0.04, speed: spd, from }) || player.play(C.alt || C.anim, { once: true, fade: 0.04, speed: spd, from });
  if (C.spin) { let n = 0; const sp = () => { n++; player.root.rotation.y += Math.PI / 4; if (n < 8) later(0.03, sp); }; later(Math.max(0, (C.hitAt - from) / spd - 0.12), sp); }
  player.busyUntil = now + Math.min(dur * 0.4, w.cd * 0.25);
  if (fin && !C.spin) { const fw = fwdOf(player); dashLunge = { x: fw.x, z: fw.z, left: A.proj ? 0 : 0.6 }; }
  later((C.hitAt - from) / spd, () => {
    if (player.dead) return;
    const fwd = fwdOf(player), dmg = () => Math.max(1, Math.round(heroDamage() * C.mult * 0.8)); // faster swings, slightly lighter hits
    if (A.proj) {
      // Bows: Long Shot, +30% damage on anything hit far away (keep your distance!). The finisher pierces.
      // Staffs: the orbs curve gently onto nearby monsters, and the finisher chains a spark onwards.
      const bow = A.proj === 'bolt', from0 = player.pos.clone();
      const hitFoe = (e) => {
        let n = dmg();
        if (bow && Math.hypot(e.pos.x - from0.x, e.pos.z - from0.z) > w.reach * 0.62) { n = Math.round(n * 1.3); if (!e.isCrew) floatText(e.pos.clone().setY(3.4), 'Long shot!', 'gain'); }
        if (e.isCrew) return hurtCrew(e, n, player);
        hurtEnemy(e, n, null, C.power);
        if (C.chain) chainSpark(e, n);
      };
      shoot(player.pos.clone().add(new THREE.Vector3(0, 1.8, 0)).addScaledVector(fwd, 0.8), fwd, A.proj, w.reach, 'player', hitFoe,
        C.pierce ? { pierce: new Set(), size: 0.45, pdmg: dmg() } : { pdmg: dmg(), seek: !bow });
      if (fin) burst(player.pos.clone().setY(1.8).addScaledVector(fwd, 1), A.proj === 'orb' ? '#bff6ff' : '#ffe9a8', 18, 4);
      return;
    }
    const reach = w.reach * C.reach;
    burst(player.pos.clone().setY(1.5).addScaledVector(fwd, reach * 0.55), fin ? '#ffd27a' : '#fff2a8', fin ? 26 : 14, fin ? 7 : 5);
    let hit = false;
    for (const e of enemies) if (e.hp > 0 && e.state !== 'rising' && e.state !== 'gone' && e.inside === where && inArc(e.pos.x, e.pos.z, 0.8, reach + 0.3, C.arc) >= 0) { hurtEnemy(e, dmg(), null, C.power); hit = true; }
    for (const c of crew) if (isRival(c) && crewUp(c) && c.inside === where && inArc(c.pos.x, c.pos.z, 0.7, reach + 0.3, C.arc) >= 0) { hurtCrew(c, dmg(), player); hit = true; }
    if (net.on && hitPeers((x, z) => inArc(x, z, 0.7, reach + 0.3, C.arc) >= 0, dmg())) hit = true;
    if (!hit) for (const n of nodes) if (n.alive && n.def.skill !== 'fishing' && inArc(n.x, n.z, n.r, w.reach) >= 0) { burst(new THREE.Vector3(n.x, 1.4, n.z), '#ffe9a8', 6, 3); break; }
  });
}
let comboStep = 0, lastSwingAt = -9, dashLunge = null;
// ---------- charged attack ----------
// J is the normal combo. Hold K: a ring fills round your feet, and letting go unleashes a big
// blow with up to almost three times the damage, and melee weapons send a slash wave flying ahead.
const CHARGE_MIN = 0.45;
// the charge fills faster as you level: about 2 seconds at level 1, 0.6 seconds by level 100
const chargeFull = () => (2.0 - 1.4 * (Math.min(100, Math.max(1, heroLvl())) - 1) / 99) * (perkOn('chargemaster') ? 0.65 : 1);
let charge = null, chargeRing = null;
function chargeStart() { if (!player || player.dead || uiLock() || talking) return; charge = { at: now, full: false }; }
function chargeTick() {
  if (!chargeRing) {
    chargeRing = new THREE.Mesh(new THREE.RingGeometry(0.82, 1, 48), new THREE.MeshBasicMaterial({ color: '#ffd23f', transparent: true, opacity: 0.85, depthWrite: false, fog: false, side: THREE.DoubleSide }));
    chargeRing.rotation.x = -Math.PI / 2; chargeRing.layers.set(1); chargeRing.visible = false; scene.add(chargeRing);
  }
  if (!charge || !player || player.dead || uiLock()) { chargeRing.visible = false; if (charge && (!player || player.dead || uiLock())) charge = null; return; }
  const t = now - charge.at;
  if (t < CHARGE_MIN * 0.6) { chargeRing.visible = false; return; }
  const k = Math.min(1, (t - CHARGE_MIN * 0.6) / (chargeFull() - CHARGE_MIN * 0.6));
  chargeRing.visible = true; chargeRing.position.set(player.pos.x, 0.18 + player.pos.y, player.pos.z);
  chargeRing.scale.setScalar(3.2 - 1.6 * k);
  chargeRing.material.color.set(k >= 1 ? (Math.sin(now * 20) > 0 ? '#ffffff' : '#ff8a3a') : '#ffd23f');
  if (k >= 1 && !charge.full) { charge.full = true; sfx('door'); burst(player.pos.clone().setY(1.4), '#ffd23f', 24, 4); floatText(player.pos.clone().setY(3.8), 'Charged!', 'gain'); }
}
function chargeRelease() {
  const c = charge; charge = null; if (chargeRing) chargeRing.visible = false;
  if (!c || !player || player.dead || uiLock() || talking) return;
  const t = now - c.at; if (t < CHARGE_MIN) { attackPress(true); return; } // a quick tap of K is just a normal swing
  chargedAttack(Math.min(1, (t - CHARGE_MIN) / (chargeFull() - CHARGE_MIN)));
}
function chargedAttack(k) {
  const w = W(), A = STYLES[w.type], kind = wKind(w);
  if (now - aim.at < 2.5) { player.face(aim.x, aim.z); aim.at = -99; }
  if (player.task) cancelTask();
  const mult = 1.7 + 1.1 * k, reachK = 1.45 + 0.45 * k;
  player.nextHit = now + Math.max(0.35, w.cd * 0.6); comboStep = 0;
  showGear(null); sfx('slam');
  player.busyUntil = now + 0.22;
  const fwd = fwdOf(player), pp = player.pos, dmg = () => Math.max(1, Math.round(heroDamage(true) * mult)); // v86: a full charge never whiffs
  floatText(pp.clone().setY(4.2), CHARGED[kind].name + '!', 'gain');
  if (kind === 'bow') {
    // Piercing Shot: a big heavy arrow that goes through everything in a long line. Fully drawn, three of them.
    player.play('1H_Ranged_Shoot', { once: true, fade: 0.04, speed: 1.6 });
    const struck = new Set(), angs = k >= 1 ? [-0.1, 0, 0.1] : [0];
    for (const a of angs) {
      const d = fwd.clone().applyAxisAngle(new THREE.Vector3(0, 1, 0), a), seen = new Set();
      shoot(pp.clone().add(new THREE.Vector3(0, 1.8, 0)).addScaledVector(d, 0.8), d, 'bolt', w.reach * 1.8, 'player',
        (e) => { const f = struck.has(e) ? 0.3 : 1; struck.add(e); const n = Math.max(1, Math.round(dmg() * f)); return e.isCrew ? hurtCrew(e, n, player) : hurtEnemy(e, n, null, 1.8); },
        { pierce: seen, size: 0.6, pdmg: dmg(), heavy: true });
    }
    burst(pp.clone().setY(1.8).addScaledVector(fwd, 1.2), '#ffe9a8', 30, 6);
    return;
  }
  if (kind === 'staff') {
    // Arcane Burst: a big, slow orb that bursts in a wide circle on the first monster it touches (or at the end)
    player.play('Spellcasting', { once: true, fade: 0.04, speed: 1.6 });
    const R = 3 + 2.2 * k;
    shoot(pp.clone().add(new THREE.Vector3(0, 1.8, 0)).addScaledVector(fwd, 0.9), fwd, 'orb', w.reach, 'player', () => {}, {
      orbSize: 2.4 + 1.2 * k, speed: 12,
      onEnd: (at) => {
        const ring = new THREE.Mesh(new THREE.RingGeometry(0.7, 1, 48), new THREE.MeshBasicMaterial({ color: '#9ff0ff', transparent: true, opacity: 0.85, depthWrite: false, fog: false, side: THREE.DoubleSide }));
        ring.rotation.x = -Math.PI / 2; ring.position.set(at.x, 0.2, at.z); ring.layers.set(1); scene.add(ring); fx.push({ m: ring, t: 0, dur: 0.45, R });
        burst(at.clone().setY(1), '#bff6ff', 60, 8, 1.4); burst(at.clone().setY(1), '#ffe07a', 20, 6); sfx('special');
        for (const e of enemies) if (e.hp > 0 && e.state !== 'rising' && e.state !== 'gone' && e.inside === where && Math.hypot(e.pos.x - at.x, e.pos.z - at.z) < R + (e.T.boss ? 1.2 : 0.5)) hurtEnemy(e, dmg(), { x: at.x, z: at.z }, 2);
        for (const c of crew) if (isRival(c) && crewUp(c) && c.inside === where && Math.hypot(c.pos.x - at.x, c.pos.z - at.z) < R) hurtCrew(c, dmg(), player);
        if (net.on) hitPeers((x, z) => Math.hypot(x - at.x, z - at.z) < R, dmg());
      } });
    burst(pp.clone().setY(1.8).addScaledVector(fwd, 1.2), '#bff6ff', 30, 6);
    return;
  }
  if (kind === 'axe') {
    // Whirling Cleave: spin right round and cut a full circle, flinging everything away from you
    const R = (w.reach + 1.2) * (1.25 + 0.4 * k);
    if (!player.play('2H_Melee_Attack_Spin', { once: true, fade: 0.04, speed: 1.7 })) player.play('2H_Melee_Attack_Slice', { once: true, fade: 0.04, speed: 1.7 });
    player.busyUntil = now + 0.4;
    let spin = 0; const spinT = () => { spin += 1; player.root.rotation.y += Math.PI / 4; if (spin < 8) later(0.035, spinT); }; spinT();
    later(0.12, () => {
      if (player.dead) return;
      // a golden circle slash sweeps round you, then a soft shockwave ring
      const arcM = new THREE.Mesh(new THREE.RingGeometry(0.72, 1, 64, 1, 0, Math.PI * 1.6), new THREE.MeshBasicMaterial({ color: '#ffd23f', transparent: true, opacity: 0.85, depthWrite: false, fog: false, side: THREE.DoubleSide }));
      arcM.rotation.x = -Math.PI / 2; arcM.position.set(pp.x, 0.9, pp.z); arcM.scale.setScalar(R); arcM.layers.set(1); scene.add(arcM);
      fx.push({ m: arcM, t: 0, dur: 0.4, spin: true, spinSp: 16 });
      const ring = new THREE.Mesh(new THREE.RingGeometry(0.85, 1, 64), new THREE.MeshBasicMaterial({ color: '#fff2a8', transparent: true, opacity: 0.8, depthWrite: false, fog: false, side: THREE.DoubleSide }));
      ring.rotation.x = -Math.PI / 2; ring.position.set(pp.x, 0.2, pp.z); ring.layers.set(1); scene.add(ring); fx.push({ m: ring, t: 0, dur: 0.45, R: R + 0.3 });
      burst(pp.clone().setY(1.2), '#ffd27a', 50, 9, 1.3);
      const inR = (x, z, pad) => Math.hypot(x - pp.x, z - pp.z) < R + pad;
      for (const e of enemies) if (e.hp > 0 && e.state !== 'rising' && e.state !== 'gone' && e.inside === where && inR(e.pos.x, e.pos.z, e.T.boss ? 1.2 : 0.5)) hurtEnemy(e, dmg(), { x: pp.x, z: pp.z }, 2.8);
      for (const c of crew) if (isRival(c) && crewUp(c) && c.inside === where && inR(c.pos.x, c.pos.z, 0.4)) hurtCrew(c, dmg(), player);
      if (net.on) hitPeers((x, z) => inR(x, z, 0.4), dmg());
    });
    return;
  }
  // swords (and fists): a big forward blow, then a crescent slash flies on ahead
  player.play(w.heavy ? '2H_Melee_Attack_Chop' : '1H_Melee_Attack_Chop', { once: true, fade: 0.04, speed: 1.9 });
  const reach = w.reach * reachK, arc = 1.35;
  dashLunge = { x: fwd.x, z: fwd.z, left: 0.5 };
  later(0.08, () => {
    if (player.dead) return;
    // a golden shockwave fan in front of you shows how far the blow reached
    // the Dark Blade's blow is steel-white and soft, not a big gold fan (Callum)
    const steel = !!w.custom, m = new THREE.Mesh(new THREE.CircleGeometry(1, 32, Math.PI / 2 - arc, arc * 2), new THREE.MeshBasicMaterial({ color: steel ? '#e6ecf4' : '#ffd23f', transparent: true, opacity: steel ? 0.22 : 0.55, depthWrite: false, fog: false, side: THREE.DoubleSide }));
    m.rotation.x = -Math.PI / 2; m.rotation.z = player.root.rotation.y + Math.PI; m.position.set(player.pos.x, 0.2, player.pos.z); m.layers.set(1); scene.add(m);
    fx.push({ m, t: 0, dur: 0.35, R: reach + 0.3 });
    burst(player.pos.clone().setY(1.2).addScaledVector(fwd, reach * 0.6), steel ? '#eef3fa' : '#ffd27a', 40, 8, 1.3);
    for (const e of enemies) if (e.hp > 0 && e.state !== 'rising' && e.state !== 'gone' && e.inside === where && inArc(e.pos.x, e.pos.z, 0.8, reach + 0.3, arc) >= 0) hurtEnemy(e, dmg(), null, 2.6);
    for (const c of crew) if (isRival(c) && crewUp(c) && c.inside === where && inArc(c.pos.x, c.pos.z, 0.7, reach + 0.3, arc) >= 0) hurtCrew(c, dmg(), player);
    if (net.on) hitPeers((x, z) => inArc(x, z, 0.7, reach + 0.3, arc) >= 0, dmg());
    const struck = new Set(enemies.filter((e) => e.hp > 0 && e.inside === where && inArc(e.pos.x, e.pos.z, 0.8, reach + 0.3, arc) >= 0));
    if (net.on) for (const [id, p] of net.peers) if (p.where === where && p.x !== undefined && inArc(p.x, p.z, 0.7, reach + 0.3, arc) >= 0) struck.add(id);
    const wave = Math.max(1, Math.round(dmg() * 0.75));
    shoot(player.pos.clone().setY(1.1).addScaledVector(fwd, 0.6), fwd, 'slash', 6 + 5 * k + w.reach, 'player',
      (e) => (e.isCrew ? hurtCrew(e, wave, player) : hurtEnemy(e, wave, null, 1.8)), { pierce: struck, size: (1 + 0.5 * k) * (steel ? 1.7 : 1), pdmg: wave, beam: steel ? 'steel' : undefined });
  });
}
// three moves per weapon kind: anim, when it lands, damage, knockback, reach and arc.
// Bows: the third shot pierces. Staffs: the third orb chains a spark to two more monsters.
// Axes: a heavy overhead chop, a wide sweep, then a spinning cleave that hits all the way round you.
function comboOf(w) {
  if (w.fist) return [
    { anim: '1H_Melee_Attack_Stab', hitAt: 0.4, mult: 1, power: 0.6, speed: 1.5, reach: 1, arc: 0.8 },
    { anim: '1H_Melee_Attack_Stab', hitAt: 0.4, mult: 1, power: 0.6, speed: 1.7, reach: 1, arc: 0.8 },
    { anim: 'Unarmed_Melee_Attack_Kick', hitAt: 0.35, mult: 1.4, power: 1.2, speed: 1.3, reach: 1.15, arc: 0.8 }];
  const kind = wKind(w);
  if (kind === 'staff') return [
    { anim: 'Spellcast_Shoot', hitAt: 0.35, mult: 1, power: 1, speed: 1 },
    { anim: 'Spellcast_Shoot', hitAt: 0.3, mult: 1, power: 1, speed: 1.15 },
    { anim: 'Spellcasting', hitAt: 0.3, mult: 1.4, power: 1.6, speed: 1.1, chain: true }];
  if (kind === 'bow') return [
    { anim: '1H_Ranged_Shoot', hitAt: 0.22, mult: 1, power: 1, speed: 1 },
    { anim: '1H_Ranged_Shoot', hitAt: 0.2, mult: 1, power: 1, speed: 1.15 },
    { anim: '1H_Ranged_Shoot', hitAt: 0.24, mult: 1.25, power: 1.8, speed: 0.95, pierce: true }];
  if (kind === 'axe') return [
    { anim: '2H_Melee_Attack_Chop', hitAt: 0.5, mult: 1.25, power: 1.6, speed: 1.15, reach: 1.05, arc: 0.6 },
    { anim: '2H_Melee_Attack_Slice', hitAt: 0.36, mult: 1, power: 1.3, speed: 1.1, reach: 1, arc: 1.5 },
    { anim: '2H_Melee_Attack_Spin', alt: '2H_Melee_Attack_Slice', hitAt: 0.35, mult: 1.5, power: 2.6, speed: 1.3, reach: 1.1, arc: Math.PI, spin: true }];
  if (w.heavy) return [
    { anim: '2H_Melee_Attack_Slice', hitAt: 0.36, mult: 1, power: 1.1, speed: 1.1, reach: 1, arc: 0.95 },
    { anim: '2H_Melee_Attack_Chop', hitAt: 0.5, mult: 1.1, power: 1.2, speed: 1.15, reach: 1, arc: 0.85 },
    { anim: '2H_Melee_Attack_Stab', hitAt: 0.5, mult: 1.6, power: 2.4, speed: 1.35, reach: 1.25, arc: 0.6 }];
  return [
    { anim: '1H_Melee_Attack_Slice_Diagonal', hitAt: 0.32, mult: 1, power: 1, speed: 1, reach: 1, arc: 0.95 },
    { anim: '1H_Melee_Attack_Slice_Horizontal', hitAt: 0.34, mult: 1, power: 1.1, speed: 1.1, reach: 1.05, arc: 1.15 },
    { anim: '1H_Melee_Attack_Stab', hitAt: 0.5, mult: 1.5, power: 2.3, speed: 1.4, reach: 1.25, arc: 0.6 }];
}
// Staff combo finisher: a spark leaps from the struck monster to up to two more close by
function chainSpark(from, dmg) {
  let last = from; const hit = new Set([from]);
  for (let j = 0; j < 2; j++) {
    let best = null, bd = 7;
    for (const e of enemies) if (!hit.has(e) && e.hp > 0 && e.state !== 'rising' && e.state !== 'gone' && e.inside === where) { const d = Math.hypot(e.pos.x - last.pos.x, e.pos.z - last.pos.z); if (d < bd) { bd = d; best = e; } }
    if (!best) break;
    const a = last.pos.clone().setY(1.4), b = best.pos.clone().setY(1.4), seg = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.12, a.distanceTo(b)), new THREE.MeshBasicMaterial({ color: '#bff6ff', fog: false }));
    seg.position.copy(a).add(b).multiplyScalar(0.5); seg.lookAt(b); seg.layers.set(1); scene.add(seg);
    later(0.14, () => { scene.remove(seg); seg.geometry.dispose(); seg.material.dispose(); });
    burst(b, '#bff6ff', 12, 4); hit.add(best);
    const target = best; later(0.05 * (j + 1), () => { if (target.hp > 0) hurtEnemy(target, Math.max(1, Math.round(dmg * 0.6)), null, 0.8); });
    last = best;
  }
}
const fx = [];
function fxTick(dt) {
  for (let i = fx.length - 1; i >= 0; i--) {
    const f = fx[i]; f.t += dt; const k = f.t / f.dur;
    if (f.R) f.m.scale.setScalar(f.R * (0.3 + 0.7 * k));
    if (f.spin) f.m.rotation.z += dt * (f.spinSp || 4);
    f.m.material.opacity = 0.85 * (1 - k);
    if (k >= 1) { scene.remove(f.m); f.m.geometry.dispose(); f.m.material.dispose(); fx.splice(i, 1); }
  }
  const el = $('specialbtn');
  if (el && player) {
    const lbl = CHARGED[wKind(W())].name, ch = charge ? Math.min(1, (now - charge.at) / chargeFull()) : 1;
    el.style.setProperty('--cd', String(1 - ch)); el.classList.toggle('cooling', !!charge && ch < 1);
    if (el.dataset.lbl !== lbl) { el.dataset.lbl = lbl; el.querySelector('span').textContent = lbl; }
  }
}
let gRhythm = { n: 0, at: -99 };
// a golden tree or rock: painted gold until it's harvested
function goldNode(n, on) {
  n.golden = on;
  n.full.traverse((o) => {
    if (!o.isMesh || !o.userData.mats || Array.isArray(o.userData.mats.std)) return;
    if (on) { if (!o.userData.goldOrig) o.userData.goldOrig = o.userData.mats; const m = { std: o.userData.goldOrig.std.clone(), toon: o.userData.goldOrig.toon.clone() }; m.toon.onBeforeCompile = o.userData.goldOrig.toon.onBeforeCompile; m.toon.customProgramCacheKey = o.userData.goldOrig.toon.customProgramCacheKey; for (const x of [m.std, m.toon]) { x.color.lerp(new THREE.Color('#ffd23f'), 0.9); if (x.emissive) x.emissive.set('#8a5a00'); } registerMesh(o, m); }
    else if (o.userData.goldOrig) registerMesh(o, o.userData.goldOrig);
  });
}
function hitNode(n) {
  if (!n.alive) return;
  const def = n.def, l = lvl(def.skill);
  const at = new THREE.Vector3(n.x, 1.6, n.z);
  burst(at, def.skill === 'mining' ? '#ffe2b0' : '#c9f59a', 10, 3.5);
  if (l < def.req) { floatText(at.clone().setY(3), 'Too tough!', 'miss'); toast(`You need ${SKILL_NAME[def.skill]} level ${def.req} for that.`, ICONS[def.skill]); return; }
  if (def.sun && env.preset === 'night') { floatText(at.clone().setY(3), 'Too dark!', 'miss'); toast('Sunstone only softens in daylight. Come back when the sun is up!', ICONS.sunstone_ore); return; }
  n.lastHit = now;
  const miss = THREE.MathUtils.clamp(0.12 - (l - def.req) * 0.03, 0, 0.12);
  if (rng() < miss) { floatText(at.clone().setY(3), 'Miss', 'miss'); return; }
  const dmg = 1 + Math.floor(rng() * (2 + l * 0.3));
  n.hp = Math.max(0, n.hp - dmg);
  floatText(at.clone().setY(3), String(dmg));
  giveXp(def.skill, Math.round(def.xp * 0.15 * dmg));
  sfx(def.skill === 'mining' ? 'mine' : 'chop');
  if (n.hp > 0) { n.full.rotation.z = 0.05; later(0.12, () => { n.full.rotation.z = 0; }); return; }
  // broken: tree falls / rock cracks, hand out the haul
  // gathering rhythm: keep chopping or mining without a long break and the hauls grow (up to x5)
  gRhythm = now - gRhythm.at < 45 ? { n: Math.min(5, gRhythm.n + 1), at: now } : { n: 1, at: now };
  let count = 2 + (rng() < 0.4 + l * 0.01 ? 1 : 0) + (rng() < gRhythm.n * 0.12 ? 1 : 0);
  if (n.golden) count *= 3;
  addItem(def.item, count);
  giveXp(def.skill, def.xp * count * (n.golden ? 2 : 1), player.pos.clone().setY(3.2));
  toast(`${n.golden ? 'Golden haul! ' : ''}You get ${count} ${ITEMS[def.item].toLowerCase()}.`, ICONS[def.item], !!n.golden);
  if (gRhythm.n >= 2) floatText(at.clone().setY(4.2), `Rhythm x${gRhythm.n}!`, 'gain');
  // rare finds: a golden acorn in trees, a gem in rocks
  if (rng() < 0.03 + l * 0.0006 + (n.golden ? 0.25 : 0)) {
    const find = def.skill === 'mining' ? (where === 'frost' ? 'frost_gem' : 'ruby') : 'golden_acorn';
    addItem(find); toast(`A rare find: ${ITEMS[find].toLowerCase()}!`, ICONS[find], true); sfx('win');
  }
  if (n.golden) { goldNode(n, false); S.goldenNodes = (S.goldenNodes || 0) + 1; }
  n.alive = false; n.respawnAt = now + def.respawn; n.bar.hidden = true;
  n.full.visible = false; if (n.cut) n.cut.visible = true;
  if (n.full.userData.collider) n.full.userData.collider.r = 0.6;
  burst(at, '#ffe9a8', 30, 6);
  refreshUI();
}
// a soft wedge on the ground showing where you are facing
const arcMat = new THREE.MeshBasicMaterial({ color: '#fff6d0', transparent: true, opacity: 0.16, depthWrite: false, fog: false });
const arcMesh = new THREE.Mesh(new THREE.CircleGeometry(MELEE_REACH + 0.6, 24, Math.PI / 2 - 0.95, 1.9), arcMat);
arcMesh.rotation.x = -Math.PI / 2; arcMesh.layers.set(1);
const arcHolder = new THREE.Group(); arcHolder.add(arcMesh); arcMesh.position.y = 0.07; arcMesh.rotation.z = Math.PI; scene.add(arcHolder);
let arcFlash = 0;
function flashArc() { arcFlash = 1; }

// ---------- tasks (fishing) ----------
function cancelTask() {
  if (player && player.task) {
    player.task = null;
    showGear(null);
    if (now > player.busyUntil && !player.dead) player.play('Idle');
  }
  pending = null;
}
function startTask(t) {
  const p = targetPos(t);
  const d = Math.hypot(p.x - player.pos.x, p.z - player.pos.z);
  if (d > reachOf(t) + 0.3) { pending = t; moveTarget = new THREE.Vector2(p.x, p.z); return; }
  pending = null; moveTarget = null; marker.visible = false;
  player.face(p.x, p.z);
  if (t.type === 'npc') { openDialog(t.n); return; }
  if (t.type === 'chest') { openChest(t.n); return; }
  const def = t.n.def;
  if (lvl(def.skill) < def.req) { toast(`You need ${SKILL_NAME[def.skill]} level ${def.req} for that.`, ICONS[def.skill]); return; }
  player.task = { ...t, next: now + 1.0 };
  showGear('rod'); player.play('1H_Ranged_Aiming');
}

function gatherTick(task) {
  const n = task.n, def = n.def;
  if (now < task.next) return;
  task.next = now + 1.6 + rng() * 0.8;
  const l = lvl(def.skill);
  const chance = THREE.MathUtils.clamp(0.42 + (l - def.req) * 0.04, 0.22, 0.85);
  burst(new THREE.Vector3(n.x, 1.5, n.z), '#bff4ff', 8, 3);
  if (rng() > chance) return;
  addItem(def.item);
  giveXp(def.skill, def.xp, player.pos.clone().setY(3.2));
  sfx('splash');
  toast(`You get some ${ITEMS[def.item].toLowerCase()}.`, ICONS[def.item]);
  refreshUI();
}

// ---------- combat ----------
const projectiles = [];
const orbGeo = new THREE.IcosahedronGeometry(0.4, 1);
// Projectiles fly in a straight line and hit whatever hitbox they pass through.
// A thin, wide crescent that tapers to sharp points at both tips, lying flat and bowed forward (+Z).
function crescentGeo(R, W, A, n = 40) {
  const pos = [], idx = [];
  for (let i = 0; i <= n; i++) {
    const u = i / n, t = -A + 2 * A * u, w = W * Math.pow(Math.sin(u * Math.PI), 0.9);
    const ri = R - w * 0.25, ro = R + w * 0.75; // the bulge sits on the leading edge
    pos.push(Math.sin(t) * ri, 0, Math.cos(t) * ri - R, Math.sin(t) * ro, 0, Math.cos(t) * ro - R);
    if (i < n) { const k = i * 2; idx.push(k, k + 1, k + 2, k + 1, k + 3, k + 2); }
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); return g;
}
const slashGeoA = crescentGeo(2.1, 0.32, 1.25), slashGeoB = crescentGeo(2.1, 0.13, 1.18);
function shoot(from, dir, kind, range, owner, onHit, opt = {}) {
  let mesh;
  if (kind === 'slash') {
    // a crisp, thin sword-beam crescent: glowing edge, white-hot core and a few fading after-images behind it
    mesh = new THREE.Group();
    const mat = (col, op, add) => new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: op, depthWrite: false, fog: false, side: THREE.DoubleSide, blending: add ? THREE.AdditiveBlending : THREE.NormalBlending });
    // the Dark Blade's wave is a big pale steel crescent with a white core and cool silver after-images
    const st = opt.beam === 'steel', parts = st ? [[slashGeoA, '#c8d2de', 0.9, true, 0], [slashGeoB, '#ffffff', 1, false, 0.01]]
      : [[slashGeoA, '#ffd86a', 0.95, true, 0], [slashGeoB, '#ffffff', 1, false, 0.01]];
    for (const [k, op] of [[1, 0.45], [2, 0.25], [3, 0.12]]) parts.push([slashGeoA, st ? '#dfe6ef' : '#ffe9a8', op, true, -0.01 * k, -0.55 * k, 1 - 0.08 * k]);
    for (const [g, col, op, add, y, z = 0, sc = 1] of parts) { const m = new THREE.Mesh(g, mat(col, op, add)); m.position.set(0, y, z); m.scale.set(sc, 1, sc); m.userData.op = op; m.layers.set(1); m.renderOrder = 5; mesh.add(m); }
    mesh.userData.size = opt.size || 1; mesh.scale.set(0.5 * mesh.userData.size, 1, 0.8 * mesh.userData.size);
  } else if (kind === 'bolt') {
    // the arrow model stands upright, so lay it along the flight line (lookAt aims +Z)
    const a = lib.arrow.clone(true); stylize(a); a.rotation.x = -Math.PI / 2; a.scale.setScalar(opt.heavy ? 4.2 : 2.6);
    mesh = new THREE.Group(); mesh.add(a);
    if (opt.pierce) { // a piercing arrow leaves a pale streak so you can see it cut through
      const tr = new THREE.Mesh(new THREE.PlaneGeometry(0.22, 2.4), new THREE.MeshBasicMaterial({ color: '#fff2c0', transparent: true, opacity: 0.6, depthWrite: false, fog: false, side: THREE.DoubleSide }));
      tr.rotation.x = -Math.PI / 2; tr.position.z = -1.2; tr.layers.set(1); mesh.add(tr);
    }
  } else {
    mesh = new THREE.Mesh(orbGeo, new THREE.MeshBasicMaterial({ color: kind === 'dark' ? '#c58bff' : '#8ff7ff', fog: false }));
    mesh.layers.set(1); if (opt.orbSize) mesh.scale.setScalar(opt.orbSize);
  }
  mesh.position.copy(from);
  mesh.lookAt(from.clone().add(dir));
  scene.add(mesh);
  const pr = { mesh, dir: dir.clone().setY(0).normalize(), kind, owner, onHit, speed: opt.speed || (kind === 'bolt' ? 26 : kind === 'slash' ? 20 : kind === 'dark' ? 11 : 17), left: range + 1 };
  if (opt.onEnd) pr.onEnd = opt.onEnd;
  if (opt.seek) pr.seek = true;
  if (opt.pierce) { pr.pierce = opt.pierce; pr.R = 1.9 * (opt.size || 1); pr.range = range + 1; }
  if (opt.beam) pr.clean = true;
  if (opt.pdmg) { pr.pdmg = opt.pdmg; pr.pseen = opt.pseen || null; } // damage to other heroes (PvP)
  projectiles.push(pr);
}
// a finished shot: take it out of the world and free its own materials (arrows share theirs, so they're kept)
function dropShot(pr) { scene.remove(pr.mesh); if (pr.kind !== 'bolt') pr.mesh.traverse((o) => { if (o.isMesh && o.material && o.material.dispose) o.material.dispose(); }); }
// Your damage: the weapon's base damage, multiplied by your Attack, with a little luck either way.
function heroDamage(noMiss = false) {
  if (!noMiss && rng() < 0.1) return 0;
  return Math.max(1, Math.round(W().dmg * dmgMult() * pathDmg() * (heroLvl() < 5 ? 1.35 : 1) * (0.8 + rng() * 0.4)));
}
let hitStopUntil = 0;
// Every hit shoves the enemy away from where the blow came from. Heavy weapons and specials shove harder,
// a finishing blow launches small enemies, and big bosses barely move. A tiny freeze sells the impact.
function impact(e, dmg, src, power, killed) {
  const from = src || player.pos, w = W();
  const dx = e.pos.x - from.x, dz = e.pos.z - from.z, d = Math.hypot(dx, dz) || 1;
  const force = (3.2 + Math.min(dmg, 30) * 0.2) * (w.heavy ? 1.3 : 1) * Math.min(power, 1.8) * (killed ? 1.3 : 1);
  const m = e.mass || 1;
  e.kb.set((dx / d) * force / m, (dz / d) * force / m);
  if (m < 3) { e.vy = (killed ? 6 : 2.5) * Math.min(1.4, power) / m; e.lift = Math.max(e.lift, 0.01); }
  e.staggerUntil = now + Math.min(0.45, 0.35 / Math.sqrt(m)) * (killed ? 0 : 1);
  e.flashT = now + 0.13;
  sfx(killed ? 'kill' : power > 1.4 || w.heavy ? 'bighit' : 'hit');
  // v67: a much lighter freeze (it used to slow everything, which felt like lag), and never for other heroes' hits
  if (!mobRemote && !bossRemote && !wbRemote && !poisonHit) hitStopUntil = now + (killed ? 0.06 : w.heavy || power > 1.4 ? 0.04 : 0.025) * (e.T.boss ? 0.7 : 1);
  const at = e.pos.clone().setY(e.T.boss ? 2.6 : 1.5);
  const col = w.type === 'magic' ? '#bff6ff' : w.type === 'ranged' ? '#ffe9a8' : '#fff4d0';
  burst(at, col, killed ? 34 : 20, killed ? 8 : 6, killed ? 1.3 : 1);
  burst(at, '#ffb347', 8, 4);
  const ring = new THREE.Mesh(new THREE.RingGeometry(0.6, 1, 32), new THREE.MeshBasicMaterial({ color: '#fff6d8', transparent: true, opacity: 0.85, depthWrite: false, fog: false, side: THREE.DoubleSide }));
  ring.position.copy(at); ring.lookAt(camera.position); ring.layers.set(1); scene.add(ring);
  fx.push({ m: ring, t: 0, dur: 0.22, R: (e.T.boss ? 2.2 : 1.2) * (killed ? 1.5 : 1) });
}
function knockTick(e, dt) {
  const ep = e.pos;
  if (Math.abs(e.kb.x) + Math.abs(e.kb.y) > 0.05) {
    ep.x += e.kb.x * dt; ep.z += e.kb.y * dt;
    e.kb.multiplyScalar(Math.exp(-10 * dt));
    if (e.inside === 'out' || LANDS[e.inside]) pushOut(ep, e.T.boss ? 1.2 : 0.6);
  }
  if (e.lift > 0) { e.vy -= 32 * dt; e.lift = Math.max(0, e.lift + e.vy * dt); if (!e.lift) e.vy = 0; ep.y = e.lift; }
  else if (e.T.fly) ep.y = e.state === 'dead' ? Math.max(0, ep.y - dt * 4) : e.T.fly + Math.sin(now * 3 + e.home.x) * 0.3;
  // white flash that fades over a few frames
  const f = Math.max(0, (e.flashT - now) / 0.13);
  const gk = f + (e.golden ? 10 : 0), g = e.golden ? 0.55 + Math.sin(now * 6) * 0.15 : 0;
  if (gk !== e.flashLast || e.golden) { e.flashLast = gk; for (const m of e.flashMats) if (m.emissive) { m.emissive.setRGB(f + g * 0.75, f * 0.95 + g * 0.5, f * 0.85); } }
}
let poisonHit = false;
// ---------- v71: Champion tricks, Rampage streaks and the party "Together" bonus ----------
const CHAMP_AFFIX = [
  { k: 'swift', name: 'Swift', how: 'Swift Champions run and strike much faster. Dodge, then punish.' },
  { k: 'warded', name: 'Warded', how: 'Warded Champions hide in a bubble that soaks up hits. Break it with quick hits, and keep the pressure on before it grows back.' },
  { k: 'thorned', name: 'Thorned', how: 'Thorned Champions prick you when you hit them up close. Fight them from range, or keep your health up.' },
  { k: 'volatile', name: 'Volatile', how: 'Volatile Champions explode when they fall. Step out of the circle!' },
  { k: 'mending', name: 'Mending', how: 'Mending Champions heal when you stop hitting them. Don\'t give them a breather.' },
];
const WARD_HITS = 4;
function affixFx(e) {
  if (e.T.affix === 'warded' && !e.bubble) {
    // a soft blue bubble that soaks up the first few hits, then pops (and grows back if you back off)
    const b = new THREE.Mesh(new THREE.SphereGeometry(1.25, 24, 16), new THREE.MeshBasicMaterial({ color: '#8fd0ff', transparent: true, opacity: 0.22, blending: THREE.AdditiveBlending, depthWrite: false, fog: false }));
    b.position.y = 1.1; b.layers.set(1); e.root.add(b); e.bubble = b; e.ward = WARD_HITS;
  }
}
function affixHit(e, dmg, head) {
  const A = e.T.affix;
  if (!(S.seenAffix || {})[A]) { S.seenAffix = { ...(S.seenAffix || {}), [A]: 1 }; const a = CHAMP_AFFIX.find((x) => x.k === A); if (a) toast(a.how, ICONS.star, true); }
  if (A === 'warded' && e.ward > 0) {
    e.ward--; e.wardAt = now; dmg = Math.max(1, Math.round(dmg * 0.2));
    const b = e.bubble; if (b) { b.material.opacity = 0.6; tween(0.25, (k) => { b.material.opacity = 0.6 - k * 0.38; }); }
    if (e.ward === 0) { if (b) b.visible = false; burst(e.pos.clone().setY(1.6), '#8fd0ff', 28, 5, 1.1); sfx('special'); floatText(head.clone().setY(head.y + 0.9), 'Ward broken!', 'crit'); }
    else burst(e.pos.clone().setY(1.6), '#bfe6ff', 6, 2.5, 0.6);
  }
  if (A === 'thorned' && W().type === 'melee' && now > (e.thornAt || 0) && !player.dead) {
    e.thornAt = now + 0.8; burst(player.pos.clone().setY(1.4), '#b8f06a', 8, 3, 0.6);
    const raw = Math.max(1, Math.ceil((e.T.maxHit || 4) * 0.4)); later(0.08, () => hurtPlayer(raw));
  }
  return dmg;
}
function affixTick(e, dt) {
  if (e.hp <= 0 || e.state === 'dead') return;
  if (e.T.affix === 'warded' && e.ward === 0 && now - (e.wardAt || 0) > 9) { e.ward = WARD_HITS; if (e.bubble) e.bubble.visible = true; burst(e.pos.clone().setY(1.6), '#8fd0ff', 14, 3, 0.8); }
  if (e.T.affix === 'mending' && e.hp < e.T.hp && now - (e.barAt || 0) > 3 && !netDriven(e)) {
    e.hp = Math.min(e.T.hp, e.hp + e.T.hp * 0.06 * dt);
    if (rng() < dt * 4) burst(e.pos.clone().setY(1 + rng() * 1.5), '#7dff9a', 2, 1.2, 0.7);
  }
}
let streak = 0, streakAt = -99;
const STREAK_T = 6, streakT = () => (perkOn('relentless') ? 9 : STREAK_T);
const streakBonus = () => (streak >= 3 ? Math.min(0.5, (streak - 2) * 0.1) : 0);
function streakKill() {
  streak = now - streakAt < streakT() ? streak + 1 : 1; streakAt = now;
  const at = player.pos.clone().setY(4.4);
  if (streak === 3) floatText(at, 'Rampage!', 'crit');
  else if (streak === 6) { floatText(at, 'Unstoppable!', 'crit'); sfx('special'); }
  else if (streak === 10) { floatText(at, 'LEGENDARY RAMPAGE!', 'crit'); sfx('win'); burst(player.pos.clone().setY(1.5), '#ffb347', 40, 6, 1.3); }
  if (streak === 3 && !S.seenStreak) { S.seenStreak = true; toast('Rampage! Keep beating monsters quickly, one after another, for up to +50% XP and coins.', ICONS.star, true); }
  return streakBonus();
}
let chipsEl = null, togetherWas = false, dailyDone = false;
// ---------- v72: helping a fallen party friend back up ----------
function partyPalNear() {
  if (!party || party.members.length < 2) return null;
  const h = heroesNear.find((x) => !x.dead && inParty(x.id) && Math.hypot(x.pos.x - player.pos.x, x.pos.z - player.pos.z) < 30);
  return h ? ((net.peers.get(h.id) || {}).name || 'Your friend') : null;
}
let reviving = null; // { id, t }
function reviveTick() {
  if (!party || player.dead || !net.on) { reviving = null; return null; }
  const h = heroesNear.find((x) => x.dead && inParty(x.id) && Math.hypot(x.pos.x - player.pos.x, x.pos.z - player.pos.z) < 2.6);
  if (!h) { reviving = null; return null; }
  if (!reviving || reviving.id !== h.id) reviving = { id: h.id, t: now };
  const name = (net.peers.get(h.id) || {}).name || 'your friend', k = Math.min(1, (now - reviving.t) / 3);
  if (k >= 1) {
    sendNet('rv', { to: h.id }); reviving = null;
    toast(`You helped ${name} back up!`, ICONS.heart || ICONS.star); burst(h.pos.clone().setY(1.5), '#fff2c0', 30, 4, 1.2); sfx('win');
    return null;
  }
  if (rng() < 0.2) burst(h.pos.clone().setY(1 + rng()), '#fff2c0', 2, 1.5, 0.7);
  return { name, k };
}
function helpedUp(who) {
  if (!player || !player.dead || (duelLoss && now < duelLoss.until) || koWaitUntil) return;
  koLife++; player.dead = false; S.hp = Math.max(1, Math.round(maxHp() * 0.4));
  player.play('Idle'); renderer.domElement.classList.remove('ko-grey'); if (koEl) koEl.className = '';
  burst(player.pos.clone().setY(1.5), '#fff2c0', 40, 5, 1.3); sfx('win');
  toast(`${who} helped you back up!`, ICONS.star, true); refreshUI(); save();
}
// ---------- v72: a gift for every day you play (come back on the next day to grow your streak) ----------
function dailyGift() {
  const today = new Date().toDateString(), D = S.daily || { last: '', streak: 0 };
  if (D.last === today) return;
  const yest = new Date(Date.now() - 864e5).toDateString();
  D.streak = D.last === yest ? (D.streak % 7) + 1 : 1; D.last = today; S.daily = D;
  const coins = (40 + heroLvl() * 8) * D.streak; S.coins += coins;
  // v75: the bank pays 1% interest once a day (up to a cap that grows with your level)
  const interest = S.bank > 0 ? Math.min(Math.round(S.bank * 0.01), 2000 + heroLvl() * 200) : 0;
  if (interest > 0) { S.bank += interest; later(3, () => toast(`The bank paid you ${fmt(interest)} coins of interest today.`, ICONS.coins)); }
  if (D.streak === 7) { addItem('dark_essence', 3); addItem('ruby'); }
  sfx('coin'); burst(player.pos.clone().setY(2), '#ffe07a', 40, 6, 1.2);
  toast(`Daily gift, day ${D.streak} of 7: +${fmt(coins)} coins${D.streak === 7 ? ', 3 dark essence and a ruby!' : '. Come back tomorrow for a bigger one!'}`, ICONS.coins, true);
  refreshUI(); save();
}
// ---------- v73: treasure maps ----------
// Champions (and now and then any monster or boss) drop treasure maps. A map unrolls by itself: a red X appears
// somewhere in the land you're in, on the ground (with a faint red beam) and on your maps. Walk onto it to dig up the loot.
let tmapFx = null;
const TM_ARROWS = ['↑', '↗', '→', '↘', '↓', '↙', '←', '↖'];
function tmapSpot() {
  const L = LANDS[where];
  for (let i = 0; i < 60; i++) {
    let x, z;
    if (L) { const a = rng() * 6.283, r = 12 + rng() * (L.r - 24); x = L.x + Math.cos(a) * r; z = L.z + Math.sin(a) * r; if (z - L.z > 48) continue; }
    else { const a = rng() * 6.283, r = 22 + rng() * (WORLD_R - 40); x = Math.cos(a) * r; z = Math.sin(a) * r; if (Math.hypot(x - LAKE.x, z - LAKE.z) < LAKE.r + 5) continue; }
    if (Math.hypot(x - player.pos.x, z - player.pos.z) < 25 || !isFree(x, z, 1.6)) continue;
    if (enemies.some((e) => e.T.boss && e.home && Math.hypot(e.home.x - x, e.home.y - z) < 30)) continue; // never inside a boss arena
    return { w: where, x: Math.round(x * 10) / 10, z: Math.round(z * 10) / 10 };
  }
  return null;
}
function tmapFxSet(on) {
  if (!on) { if (tmapFx) { scene.remove(tmapFx); tmapFx.traverse((o) => { if (o.material) o.material.dispose(); }); tmapFx = null; } return; }
  if (tmapFx) return;
  const g = new THREE.Group(), red = new THREE.MeshBasicMaterial({ color: '#e8302a', transparent: true, opacity: 0.9, depthWrite: false, fog: false });
  for (const r of [0.785, -0.785]) { const m = new THREE.Mesh(new THREE.PlaneGeometry(2.6, 0.5), red); m.rotation.x = -Math.PI / 2; m.rotation.z = r; m.position.y = 0.13; g.add(m); }
  const beam = new THREE.Mesh(beamGeo, new THREE.MeshBasicMaterial({ color: '#ff5a3a', transparent: true, opacity: 0.22, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false }));
  g.add(beam); g.traverse((o) => o.layers.set(1)); g.position.set(S.tmap.x, 0, S.tmap.z); scene.add(g); tmapFx = g;
}
function tmapTick() {
  if (!player || player.dead) return null;
  const outdoors = where === 'out' || !!LANDS[where];
  if (!S.tmap && outdoors && (S.inv.treasure_map || 0) > 0 && !uiLock()) {
    const spot = tmapSpot();
    if (spot) { takeItem('treasure_map', 1); S.tmap = spot; toast('You unrolled a treasure map! Find the red X: it\'s on your map too.', ICONS.treasure_map || ICONS.star, true); save(); }
  }
  if (!S.tmap) { tmapFxSet(false); return null; }
  const T = S.tmap;
  if (T.w !== where) { tmapFxSet(false); return `Treasure map: the X is in ${T.w === 'out' ? 'Jerry Valley' : (LANDS[T.w] && LANDS[T.w].name) || 'another land'}`; }
  tmapFxSet(true);
  if (tmapFx) tmapFx.children[2].material.opacity = 0.16 + Math.sin(now * 3) * 0.06;
  const dx = T.x - player.pos.x, dz = T.z - player.pos.z, d = Math.hypot(dx, dz);
  if (d < 1.8) { tmapDig(); return null; }
  // screen directions: up the screen is -z
  const ang = Math.atan2(dx, -dz), arrow = TM_ARROWS[((Math.round(ang / (Math.PI / 4)) % 8) + 8) % 8];
  return `Treasure ${arrow} ${Math.round(d)}m`;
}
function tmapDig() {
  const at = new THREE.Vector3(S.tmap.x, 0.5, S.tmap.z); S.tmap = null; tmapFxSet(false);
  player.play('Interact', { once: true, fade: 0.08, onFinish: () => player.play('Idle') }); player.busyUntil = now + 0.8;
  burst(at.clone().setY(0.6), '#b0844a', 30, 4, 1.1); sfx('coin');
  const coins = Math.round((150 + heroLvl() * 30) * (1 + rng())); S.coins += coins;
  const got = [`${fmt(coins)} coins`];
  const give = (k, n = 1) => { addItem(k, n); got.push(n > 1 ? `${n} × ${ITEMS[k].toLowerCase()}` : ITEMS[k].toLowerCase()); popLoot(at, k, got.length * 0.15); };
  give(rng() < 0.35 ? 'ruby' : 'silver_ring');
  if (rng() < 0.5) give('dark_essence', 2 + Math.floor(rng() * 3));
  if (rng() < 0.12) give('golden_crown');
  if (rng() < 0.1) give('treasure_map'); // a map that leads to another map!
  cosDrop({ inside: where, T: {}, temp: false }, at, true);
  lootBeam(at, 3);
  toast(`You dug up buried treasure: ${got.join(', ')}!`, ICONS.treasure_map || ICONS.coins, true);
  S.mapsDug = (S.mapsDug || 0) + 1; refreshUI(); save();
}
// ---------- v75: Lucky Hour ----------
// For the first 10 minutes of every hour (by the real clock, so it's the same moment for everyone online),
// monsters give +50% XP and coins. A gold badge counts down, and warns you a few minutes before it starts.
const luckyNow = () => new Date().getUTCMinutes() < 10;
let luckySaid = -1;
function luckyText() {
  const d = new Date(), m = d.getUTCMinutes(), sec = d.getUTCSeconds();
  if (m < 10) {
    const h = d.getUTCHours();
    if (luckySaid !== h && player && !uiLock()) { luckySaid = h; toast('LUCKY HOUR! For 10 minutes, every monster gives +50% XP and coins. Go hunting!', ICONS.star, true); sfx('win'); }
    const left = 600 - (m * 60 + sec);
    return `Lucky Hour · +50% · ${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`;
  }
  if (m >= 57) return `Lucky Hour in ${60 - m}m`;
  return null;
}
// ---------- v74: monster journal, pet levels, first boss win of the day ----------
const ROMAN = ['', 'I', 'II', 'III'];
let leechT = 0, leechAmt = 0; // Leech Lord: healing this second
function journalKill(e) {
  if (perkOn('lifesteal') && S.hp > 0 && S.hp < maxHp()) { S.hp = Math.min(maxHp(), S.hp + Math.max(1, Math.round(maxHp() * 0.03))); refreshUI(); }
  const t = e.type, was = journalTier(t);
  S.journal = { ...(S.journal || {}), [t]: ((S.journal || {})[t] || 0) + 1 };
  const tier = journalTier(t);
  if (tier > was) {
    const nm = (ENEMY_TYPES[t] || e.T).name, coins = 100 * tier * tier + heroLvl() * 20 * tier, xp = Math.round((e.T.xp || 20) * 10 * tier);
    S.coins += coins; giveHeroXp(xp);
    toast(`Monster journal: ${nm} Hunter ${ROMAN[tier]}! +${3 * tier}% damage against them, +${fmt(coins)} coins and ${fmt(xp)} XP.`, ICONS.star, true);
    floatText(player.pos.clone().setY(4.4), `${nm} Hunter ${ROMAN[tier]}!`, 'crit'); sfx('win');
  }
}
function petKill(n = 1) {
  const id = S.cos && S.cos.eq && S.cos.eq.pet; if (!id || !PETS[id]) return;
  const was = petLv(id);
  S.petXp = { ...(S.petXp || {}), [id]: ((S.petXp || {})[id] || 0) + n };
  const lv = petLv(id);
  if (lv > was) {
    toast(`${petName(id)} grew to level ${lv}! Its bonus is now ${Math.round(100 * (1 + 0.1 * lv))}% as strong.${lv === PET_FIGHT_LV ? ` It will help you fight now!` : ''}`, ICONS.star, true); petCheer();
    if (player.pet) { burst(player.pet.actor.root.position.clone().setY(1), '#ffe07a', 24, 3, 1); player.pet.actor.root.scale.setScalar(PETS[id].s * (1 + 0.03 * lv)); }
  }
}
function bossFirstWin(e, coins) {
  const today = new Date().toDateString();
  if (!S.bossDay || S.bossDay.d !== today) S.bossDay = { d: today, b: [] };
  if (S.bossDay.b.includes(e.type)) return;
  S.bossDay.b.push(e.type);
  S.coins += coins; addItem('treasure_map'); popLoot(e.pos.clone(), 'treasure_map', 0.9);
  later(1.2, () => toast(`First win against ${e.T.name} today: double coins and a treasure map!`, ICONS.treasure_map || ICONS.coins, true));
}
// ---------- v72: weapon mastery ----------
function masteryKill(t) {
  const was = masteryLv(t);
  S.mastery = { ...(S.mastery || {}), [t]: ((S.mastery || {})[t] || 0) + 1 };
  const lv = masteryLv(t);
  if (lv > was) { toast(`${MASTERY[t]} mastery ${lv}! +${(lv * 1.5).toFixed(1).replace(/\.0$/, '')}% damage with ${t === 'melee' ? 'swords' : t === 'axe' ? 'axes' : t === 'ranged' ? 'bows' : 'staffs and wands'}.`, mIcon(t) || ICONS.star, true); floatText(player.pos.clone().setY(4.4), `${MASTERY[t]} mastery ${lv}!`, 'crit'); }
}
function chipsTick() {
  if (!player) return;
  together = !player.dead && !!party && party.members.length > 1 && heroesNear.some((h) => !h.dead && inParty(h.id) && Math.hypot(h.pos.x - player.pos.x, h.pos.z - player.pos.z) < 14);
  if (together && !togetherWas && !S.seenTogether) { S.seenTogether = true; toast('Fighting beside your party: +10% damage and +10% XP from kills.', ICONS.star, true); }
  togetherWas = together;
  const left = streakT() - (now - streakAt), rampage = streak >= 3 && left > 0;
  if (!chipsEl) { chipsEl = document.createElement('div'); chipsEl.id = 'chips'; chipsEl.innerHTML = '<span class="chip rampage" hidden><b></b><i></i></span><span class="chip together" hidden><b>Together +10%</b></span><span class="chip rampage helping" hidden><b></b><i></i></span><span class="chip treasure" hidden><b></b></span><span class="chip lucky" hidden><b></b></span><span class="chip rested" hidden><b></b></span>'; document.body.appendChild(chipsEl); }
  const [r, t, hp, tr, lk, rs] = chipsEl.children;
  setShown(rs, S.rested > 0); if (S.rested > 0) setText(rs.firstChild, `Rested · double XP for ${fmt(S.rested)}`);
  const ll = luckyText(); setShown(lk, !!ll); if (ll) setText(lk.firstChild, ll);
  const tl = tmapTick(); setShown(tr, !!tl); if (tl) setText(tr.firstChild, tl);
  setShown(t, together);
  const h = reviveTick(); setShown(hp, !!h);
  if (h) { setText(hp.firstChild, `Helping ${h.name} up...`); hp.lastChild.style.transform = `scaleX(${h.k.toFixed(3)})`; }
  if (!dailyDone && S.started && S.seenIntro && !uiLock() && !document.body.classList.contains('titling')) { dailyDone = true; later(2, dailyGift); later(7, v80Note); }
  setShown(r, rampage);
  if (rampage) { setText(r.firstChild, `Rampage ×${streak} · +${Math.round(streakBonus() * 100)}%`); r.lastChild.style.transform = `scaleX(${Math.max(0, left / STREAK_T).toFixed(3)})`; }
}
function hurtEnemy(e, dmg, src = null, power = 1) {
  // never hurt something that is already down, fading out or still climbing out of the ground.
  // (Hitting a corpse used to run its death a second time, which queued a second respawn: that's
  // what made skeletons pop back up mid-fight and then keel over for no reason.)
  if (!e || e.hp <= 0 || e.state === 'dead' || e.state === 'gone' || e.state === 'rising') return;
  if (bossLocked(e)) { if (rng() < 0.3) floatText(e.pos.clone().setY(4), 'Sealed', 'miss'); return; }
  const head = e.pos.clone().setY(3.4);
  e.barAt = now; // its health bar shows for a little while after each hit
  if (e.state === 'idle' || e.state === 'walk') e.state = 'chase';
  if (e.under) { if (rng() < 0.5) floatText(head, 'It\'s underwater! Watch the bubbles', 'miss'); return; }
  if (dmg === 0) { floatText(head, 'Miss', 'miss'); return; }
  // v68: a monster's defense (from its level) takes a little off every hit you land (remote hits arrive already reduced)
  if (e.T.def && !bossRemote && !mobRemote && !wbRemote && !poisonHit) dmg = Math.max(1, Math.round(dmg * 100 / (100 + e.T.def)));
  // v80: level gap (monsters above you shrug off up to half), and perks that pick their targets
  if (!crewHitting && !bossRemote && !mobRemote && !wbRemote) {
    let k = gapOut(e);
    if (e.T.boss || e.T.elite) k *= 1 + perkSum({ giantslayer: 0.22 });
    if (e.hp < e.T.hp * 0.3) k *= 1 + perkSum({ executioner: 0.3 });
    if (k !== 1) dmg = Math.max(1, Math.round(dmg * k));
  }
  // v68.2: critical hits. About one hit in ten lands extra hard (your own hits only)
  let crit = false;
  let counter = false;
  if (!crewHitting && !poisonHit && !bossRemote && !mobRemote && !wbRemote && dmg > 0 && now < counterUntil) { counterUntil = 0; counter = true; dmg = Math.round(dmg * (perkOn('countermaster') ? 3 : 2)); crit = true; }
  else if (!crewHitting && !poisonHit && !bossRemote && !mobRemote && !wbRemote && dmg > 0 && rng() < CRIT_CHANCE) { dmg = Math.round(dmg * 1.75); crit = true; }
  if (!crewHitting && !poisonHit && !bossRemote && !mobRemote && !wbRemote) {
    const w = W();
    // marsh poison keeps hurting for a few seconds; the Fangblade drinks a little health back
    if (w.poison) e.poison = { left: 3, at: now + 1, dmg: Math.max(1, Math.round(dmg * 0.15)) };
    if (w.drain && S.hp < maxHp()) { S.hp = Math.min(maxHp(), S.hp + Math.max(1, Math.round(dmg * w.drain))); refreshUI(); }
    // v91 perk balance: healing from hits is small and capped (Lifesteal now heals on kills instead, see journalKill)
    const ls = perkSum({ bloodthirst: e.T.boss ? 0.01 : 0.02, leechlord: 0.04 });
    if (ls && S.hp > 0 && S.hp < maxHp()) {
      if (now - (leechT || 0) >= 1) { leechT = now; leechAmt = 0; }
      const cap = perkOn('leechlord') ? maxHp() * 0.03 : Infinity, heal = Math.min(Math.max(1, Math.round(dmg * ls)), Math.max(0, cap - leechAmt));
      if (heal > 0) { leechAmt += heal; S.hp = Math.min(maxHp(), S.hp + heal); refreshUI(); }
    }
  }
  if (e.T.affix && !crewHitting && !poisonHit && !bossRemote && !mobRemote && !wbRemote) dmg = affixHit(e, dmg, head);
  if (e.shield) { dmg = Math.max(1, Math.round(dmg * 0.25)); if (rng() < 0.4) floatText(head.clone().setY(4.6), 'Shielded! Break the glowing crystal', 'miss'); }
  else if (now < (e.dizzyUntil || 0)) dmg = Math.round(dmg * 1.5);
  if (!e.T.boss && !crewHitting && !poisonHit && !bossRemote && !mobRemote && !wbRemote && journalTier(e.type)) dmg = Math.round(dmg * (1 + 0.03 * journalTier(e.type)));
  if (e.coreOpen) { dmg = Math.round(dmg * 1.3); if (rng() < 0.15) floatText(head.clone().setY(5), 'Core hit!', 'gain'); }
  const hpWas = e.hp; e.hp = Math.max(0, e.hp - dmg);
  if (!bossRemote && !wbRemote && !mobRemote) { e.myDmg = (e.myDmg || 0) + dmg; mobShare(e, dmg); }
  wbShare(e, dmg); bossShare(e, dmg);
  // the Avalanche Twins share one strength: hurt one and the other feels it (and gets angry)
  if (e.T.twin) {
    const p = enemies.find((o) => o.type === e.T.twin);
    if (p && p.hp > 0 && p.state !== 'dead') {
      if (e.hp <= 0) { p.hp = 1; later(0.3, () => { if (p.hp > 0) hurtEnemy(p, 1); }); }
      else { p.hp = e.hp; phaseCheck(p); if (p.state === 'idle' || p.state === 'walk' || p.state === 'return') p.state = 'chase'; p.nextHit = Math.min(p.nextHit, now + 0.4); }
    }
  }
  phaseCheck(e);
  if (e.T.boss && !PHASE_LINES[e.type] && !e.lowSaid && e.hp > 0 && e.hp <= e.T.hp * 0.4) { e.lowSaid = true; bossShout(e); }
  if (counter) floatText(head.clone().setY(head.y + 0.9), 'Counter!', 'crit');
  floatText(head, crit ? `${dmg}!` : String(dmg), crit ? 'crit' : e.hp <= 0 ? 'kill' : dmg >= Math.max(8, W().dmg * 1.6) ? 'big' : '');
  if (crit) burst(head.clone().setY(2.4), '#ffe07a', 10, 4, 0.8);
  impact(e, dmg, src, power, e.hp <= 0);
  if (!crewHitting && !bossRemote && !mobRemote && !wbRemote) giveHeroXp(Math.min(dmg, hpWas) * HIT_HERO_XP); // only your own hits earn hit XP (overkill doesn't count)
  if (e.hp <= 0) {
    e.state = 'dead'; e.bar.hidden = true;
    if (e.bubble) e.bubble.visible = false;
    if (e.T.affix === 'volatile' && !bossRemote && !mobRemote && !wbRemote) {
      // a Volatile Champion bursts a moment after it falls: get clear of the circle
      hazard({ x: e.pos.x, z: e.pos.z, R: 3.8, dur: 1.2, dmg: bossDmg(e, 1.5), col: '#ff8a3a' });
      floatText(e.pos.clone().setY(4.2), 'It\'s going to blow!', 'miss');
    }
    if (e.T.boss && (!e.temp || e.T.world) && !bossRemote && !mobRemote && !wbRemote) bossAnnounce(e);
    const life = e.life = (e.life || 0) + 1; // each death gets its own id, so old timers can't touch a respawned monster
    e.play('Death_A', { once: true, clamp: true, fade: 0.1 });
    if (!e.T.noBones) later(0.75, () => { if (e.state === 'dead' && e.life === life) collapse(e); });
    if (e.T.poof) later(0.8, () => { if (e.state === 'dead') { burst(e.pos.clone().setY(0.8), e.T.tintAll || '#9fe07a', 24, 4); e.root.visible = false; } });
    // a shared boss beaten by other heroes: only those who hit it get loot and quest credit
    const unpaid = ((e.T.boss && (bossRemote || wbRemote)) || mobRemote) && !e.myDmg;
    if (unpaid) {
      if (e.T.boss) {
        bossCleanup(e); if (e.type === 'boss_colossus') sandsCleanup(e); $('bossbar').hidden = true;
        toast(`Other heroes beat ${e.T.name}. Hit it next time to share the loot!`, ICONS.star);
      }
    } else {
    const sb = (e.T.boss || e.temp ? 0 : streakKill()) + (luckyNow() ? 0.5 : 0); // v71: a Rampage (quick kills in a row) adds up to +50% XP and coins
    { let xp = Math.round(e.T.xp * (1 + sb + (together ? 0.1 : 0) + (e.T.boss ? 0 : petBonus('xp'))));
      if (S.rested > 0) { const r = Math.min(S.rested, e.T.xp); S.rested -= r; xp += r; if (S.rested <= 0) { S.rested = 0; toast('Your rested bonus is used up. Rest again by taking a break!', ICONS.star); } }
      giveHeroXp(xp, e.pos.clone().setY(4)); } partyShareXp(e.T.xp, e.pos);
    const coins = Math.round((e.T.coins ? e.T.coins[0] + Math.floor(rng() * (e.T.coins[1] - e.T.coins[0])) : 3 + Math.floor(rng() * 9)) * (1 + sb + (e.T.boss ? 0 : petBonus('coins')) + perkSum({ nose: 0.2, fortune: 0.35, lucky: 0.2, golden: 0.5 })));
    S.coins += coins; if (e.T.boss || rng() < 0.6) addItem('bones'); later(0.25, () => sfx('coin')); // v65: bones 60% from ordinary monsters (was every kill)
    rollLoot(e);
    if (e.T.boss) {
      bossCleanup(e); lastBossKill = now; queueLetter(e.type); S.beat = { ...(S.beat || {}), [e.type]: ((S.beat || {})[e.type] || 0) + 1 };
      if (e.type === 'boss_gagron' && !S.gagronFree) { S.gagronFree = true; later(4, makeGagronFriend); }
      if (e.type === 'boss_sogg' && !S.soggFree) { S.soggFree = true; later(4, makeSoggFriend); }
      if (e.type === 'boss_pomp' && !S.pompFree) { S.pompFree = true; later(4, makePompFriend); }
      if (e.type === 'boss_colossus') sandsCleanup(e);
      addItem(e.T.drop);
      toast(`You defeated ${e.T.name}! It dropped ${ITEMS[e.T.drop].toLowerCase()}!`, ICONS[e.T.drop], true);
      later(1.5, () => spellDrop(e));
      burst(e.pos.clone().setY(2), '#ffe07a', 80, 8, 1.6);
      for (const k of Object.keys(QUESTS)) if (S.quests[k].state === 'active' && QUESTS[k].bossType === e.type) S.quests[k].boss = 1;
      $('bossbar').hidden = true;
      if ((BOSS_LINES[e.type] || {}).defeat && S.beat[e.type] === 1) { const be = e; later(0.5, () => { if (!bossIntro && !player.dead) startBossScene(be, 'defeat'); }); }
      if (e.T.town) { const T = TOWNS.find((t) => t.id === e.T.town); later(1.5, () => liberateTown(T)); }
    }
    floatText(e.pos.clone().setY(2.4), `+${coins} coins`, 'gain');
    if (e.golden) goldenCaught(e);
    if (e.T.elite) { S.champKills = (S.champKills || 0) + 1; const bd = boardToday(); bd.champs = (bd.champs || 0) + 1; }
    if (!crewHitting && !W().fist && MASTERY[mKey(W())]) masteryKill(mKey(W()));
    if (!e.T.boss && !e.temp) journalKill(e);
    if (!e.temp) petKill(e.T.boss ? 20 : e.T.elite ? 5 : 1);
    if (e.T.boss && !e.temp) bossFirstWin(e, coins);
    if (streak > (S.bestStreak || 0)) S.bestStreak = streak;
    for (const k of Object.keys(QUESTS)) if (S.quests[k].state === 'active' && QUESTS[k].need.kills !== undefined && (!QUESTS[k].land || QUESTS[k].land === e.inside)) S.quests[k].kills++;
    if (!e.temp || e.boss) boardToday().kills++;
    }
    refreshUI();
    later(e.temp ? 5 : e.T.boss ? 90 : 16, () => {
      if (e.temp) { removeEnemy(e); return; } // ambush skeletons don't come back
      if (!enemies.includes(e) || e.life !== life || e.state !== 'dead') return;
      if (e.T.town && townFree(e.T.town)) return; // freed towns stay free
      e.hp = e.T.hp; e.state = 'rising'; e.myDmg = 0;
      if (e.bubble) { e.ward = WARD_HITS; e.bubble.visible = true; }
      reassemble(e);
      const ok = e.play('Spawn_Ground_Skeletons', { once: true, clamp: true, onFinish: () => { e.state = 'idle'; e.play('Idle'); } });
      if (!ok) { e.state = 'idle'; e.play('Idle'); }
      burst(e.pos.clone().setY(0.5), '#b9ff8a', 30, 4);
    });
  } else if (e.state !== 'slam' && (e.mass < 3 || !['1H_Melee_Attack_Chop', '2H_Melee_Attack_Chop', 'Spellcast_Shoot', 'Spellcasting'].includes(e.name))) {
    // small enemies flinch even mid-swing (it interrupts them); bosses only flinch when idle
    e.play('Hit_A', { once: true, fade: 0.04, speed: 1.3, onFinish: () => e.play('Idle_Combat') });
  }
}
let lastHurt = -10;
// v68.3: a soft red edge flashes when you're hit, and pulses gently while your health is low
const vig = document.createElement('div'); vig.id = 'vignette'; document.body.appendChild(vig);
function hurtFlash(dmg) { vig.classList.remove('hit'); void vig.offsetWidth; if (dmg >= maxHp() * 0.06) vig.classList.add('hit'); }
let vigLow = false;
function vigTick() { const low = !!player && !player.dead && S.hp > 0 && S.hp < maxHp() * 0.25; if (low !== vigLow) { vigLow = low; vig.classList.toggle('low', low); } }
// v80: magic hits (casters' bolts, magic bosses' spells) are blocked by your Magic instead of your Defense
const perkCd = {};
function hurtPlayer(dmg, from = null, magic = false) {
  if (aimPeer) { sendNet('ea', { w: where, t: aimPeer.id, i: 1, ...hitMsg(dmg, aimPeer.big) }); return; } // a boss move aimed at a friend: the hit is theirs
  if (player.dead || creator.open) return;
  const head = player.pos.clone().setY(3.6);
  if (dmg === 0) { floatText(head, 'Miss', 'miss'); return; }
  // Defense divides the hit; the leftover fraction rounds up or down by chance
  const d = dmg / (magic ? magDiv() : defDiv());
  dmg = Math.floor(d) + (rng() < d - Math.floor(d) ? 1 : 0);
  if (dmg === 0) { floatText(head, 'Blocked', 'miss'); burst(player.pos.clone().setY(1.5), '#bfe0ff', 8, 3); return; }
  S.hp -= dmg; lastHurt = now; player.hurtFace = now + 0.45; sfx('hurt');
  // v80 perks: Phoenix (full health, every 3 minutes) and Second Wind (30%, every 2 minutes) catch a knockout blow
  if (S.hp <= 0 && !from) {
    const pk = perkOn('phoenix') && now > (perkCd.phoenix || 0) ? ['phoenix', 180, 1, 'Phoenix! You rise again!', '#ffb347'] : perkOn('secondwind') && now > (perkCd.secondwind || 0) ? ['secondwind', 120, 0.3, 'Second Wind!', '#9fe8ff'] : null;
    if (pk) { perkCd[pk[0]] = now + pk[1]; S.hp = Math.max(1, Math.round(maxHp() * pk[2])); floatText(head.clone().setY(4.4), pk[3], 'crit'); burst(player.pos.clone().setY(1.5), pk[4], 40, 6, 1.3); sfx('special'); refreshUI(); return; }
  }
  hurtFlash(dmg);
  floatText(head, String(dmg), 'hurt');
  burst(player.pos.clone().setY(1.5), '#ff8a7a', 10, 4);
  if (S.hp <= 0) {
    S.hp = 0; player.dead = true; cancelTask(); moveTarget = null;
    player.play('Death_A', { once: true, clamp: true, fade: 0.1 });
    deathFx(player.pos.x, player.pos.z); sfx('hurt');
    const lost = Math.floor(S.coins / 2);
    const foe = from && net.peers.get(from);
    if (foe) {
      // beaten in a duel: you keep your coins on you, but the winner picks one prize from you,
      // and can make you sit out for up to a minute before you wake up
      duelLoss = { from, until: now + 60, offer: duelOffer() };
      sendNet('ko', { to: from, offer: duelLoss.offer });
      koShow(`${foe.name || 'Another hero'} knocked you out!`, `Waiting for ${foe.name || 'them'} to pick a prize...`);
      const life = koLife = (koLife || 0) + 1;
      later(20, () => { if (player.dead && koLife === life && !koWaitUntil) wakeUp(); }); // they took too long to choose
    } else {
      if (lost > 0) { S.coins -= lost; dropPouch(lost); }
      const pal = partyPalNear();
      if (pal) {
        // v72: a party friend is close by. Give them a few seconds to come and help you up where you fell
        koShow('Knocked out!', `${pal} can help you up: they just need to stand next to you for a moment. ${lost > 0 ? `You dropped ${fmt(lost)} coins.` : ''}`);
        const life = koLife;
        later(12, () => { if (player.dead && koLife === life) wakeUp(); });
      } else {
        koShow('Knocked out!', lost > 0 ? `You dropped ${fmt(lost)} coins where you fell. Bank your coins to keep them safe.` : 'You wake up in the nearest village.');
        later(2.6, wakeUp);
      }
    }
  } else if (!player.task && now > player.busyUntil) {
    player.play('Hit_A', { once: true, fade: 0.05, onFinish: () => player.play('Idle') });
  }
  refreshUI();
}

const timers = [];
const later = (t, f) => timers.push({ t, f });

// ---------- knocked out ----------
// The hero crumples, a dark red shock ring spreads, a pale wisp floats up, and the world drains of colour behind a
// "Knocked out" card. Then everything fades, and you wake up in the nearest village inside a soft pillar of light.
let koEl = null, koLife = 0, koWaitUntil = 0;
function deathFx(x, z) {
  burst(new THREE.Vector3(x, 1.4, z), '#8e1020', 34, 5, 1.3);
  const ring = new THREE.Mesh(new THREE.RingGeometry(0.8, 1, 48), new THREE.MeshBasicMaterial({ color: '#b0182a', transparent: true, opacity: 0.8, depthWrite: false, fog: false, side: THREE.DoubleSide }));
  ring.rotation.x = -Math.PI / 2; ring.position.set(x, 0.12, z); ring.layers.set(1); scene.add(ring);
  tween(0.9, (k) => { ring.scale.setScalar(0.6 + k * 4.5); ring.material.opacity = 0.8 * (1 - k); }, () => { scene.remove(ring); ring.geometry.dispose(); ring.material.dispose(); });
  // the wisp: a soft pale orb that drifts up and fades a moment after the fall
  later(0.5, () => {
    const w = new THREE.Mesh(new THREE.SphereGeometry(0.32, 12, 10), new THREE.MeshBasicMaterial({ color: '#f4ecff', transparent: true, opacity: 0.85, depthWrite: false, fog: false, blending: THREE.AdditiveBlending }));
    w.position.set(x, 1.1, z); w.layers.set(1); scene.add(w);
    tween(1.6, (k) => { w.position.set(x + Math.sin(k * 7) * 0.25, 1.1 + k * 4.2, z); w.material.opacity = 0.85 * (1 - k); w.scale.setScalar(1 - k * 0.5); if (rng() < 0.35) burst(w.position.clone(), '#e8dcff', 1, 0.6); }, () => { scene.remove(w); w.geometry.dispose(); w.material.dispose(); });
  });
}
function koShow(title, line) {
  if (!koEl) { koEl = document.createElement('div'); koEl.id = 'ko'; koEl.innerHTML = '<div class="ko-card"><h2></h2><p></p><b class="ko-count" hidden></b></div>'; document.body.appendChild(koEl); }
  koEl.querySelector('h2').textContent = title; koEl.querySelector('p').textContent = line; koEl.querySelector('.ko-count').hidden = true;
  koEl.className = 'show'; renderer.domElement.classList.add('ko-grey');
}
// the winner's choice arrived: sit out for that many seconds (with a countdown), then wake up
function koSitOut(secs, who) {
  secs = Math.max(0, Math.min(60, secs | 0));
  if (!player.dead) return;
  if (!secs) { later(1.2, wakeUp); return; }
  koWaitUntil = now + secs; const life = koLife;
  koShow(`${who} is making you sit out`, 'You can come back when the timer runs out.');
  const cnt = koEl.querySelector('.ko-count'); cnt.hidden = false;
  const step = () => { if (koLife !== life || !player.dead) return; const left = Math.ceil(koWaitUntil - now); if (left <= 0) { wakeUp(); return; } cnt.textContent = `${left}`; later(0.25, step); };
  step();
}
function wakeUp() {
  if (!player || !player.dead) return;
  koLife++; koWaitUntil = 0;
  if (koEl) koEl.className = 'fade';
  later(0.35, () => {
    // wake up in the nearest village: the one in the land you fell in, or just outside a cave or house
    const L = LANDS[where], I = !L && INTERIORS[where], at = L ? { x: L.village.x, z: L.village.z + 4 } : I && I.exitTo ? I.exitTo : { x: 0, z: 6 };
    where = L ? where : 'out'; player.root.position.set(at.x, 0, at.z); player.air = false;
    camPos.copy(player.pos).setY(0).add(CAM_OFF.clone().multiplyScalar(zoom * (camera.aspect < 1 ? 1.3 : 1)));
    S.hp = maxHp(); player.dead = false; player.play('Idle'); refreshUI(); save();
    renderer.domElement.classList.remove('ko-grey'); if (koEl) koEl.className = '';
    // a soft pillar of light where you wake
    const p = new THREE.Mesh(new THREE.CylinderGeometry(0.9, 0.9, 10, 20, 1, true), new THREE.MeshBasicMaterial({ color: '#fff2c0', transparent: true, opacity: 0.6, depthWrite: false, fog: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending }));
    p.position.set(at.x, 5, at.z); p.layers.set(1); scene.add(p);
    tween(0.9, (k) => { p.material.opacity = 0.6 * (1 - k); p.scale.set(1 - k * 0.6, 1, 1 - k * 0.6); }, () => { scene.remove(p); p.geometry.dispose(); p.material.dispose(); });
    burst(new THREE.Vector3(at.x, 1.2, at.z), '#fff2c0', 30, 4, 1.2);
  });
}

// ---------- Gagron's fire ----------
// Every fire attack paints a glowing warning on the floor first. Jump, dash or step out before it fills.
const hazards = [];
const hazardMat = () => new THREE.MeshBasicMaterial({ color: '#ff6a1f', transparent: true, opacity: 0.25, depthWrite: false, fog: false, side: THREE.DoubleSide });
function hazard({ x, z, R, dir = 0, half = Math.PI, dur = 1.1, dmg, fire = true, col = null, inner = 0, magic = isMagicFoe(foeNow) }) {
  hzShare({ x, z, R, dir, half, dur, dmg, fire, col, inner, magic });
  const geo = inner > 0 ? new THREE.RingGeometry(inner / R, 1, 48) : half >= Math.PI ? new THREE.CircleGeometry(1, 40) : new THREE.CircleGeometry(1, 30, Math.PI / 2 - half, half * 2);
  const m = new THREE.Mesh(geo, hazardMat()); if (col) m.material.color.set(col); m.rotation.x = -Math.PI / 2; m.rotation.z = dir; m.position.set(x, 0.14, z); m.layers.set(1); m.scale.setScalar(R * 0.1); scene.add(m);
  const edge = new THREE.Mesh(inner > 0 ? new THREE.RingGeometry(0.95, 1, 48) : half >= Math.PI ? new THREE.RingGeometry(0.95, 1, 48) : new THREE.RingGeometry(0.96, 1, 30, 1, Math.PI / 2 - half, half * 2), new THREE.MeshBasicMaterial({ color: '#ffd23f', transparent: true, opacity: 0.9, depthWrite: false, fog: false, side: THREE.DoubleSide }));
  edge.rotation.x = -Math.PI / 2; edge.rotation.z = dir; edge.position.set(x, 0.15, z); edge.layers.set(1); edge.scale.setScalar(R); scene.add(edge);
  if (inner > 0) { const e2 = new THREE.Mesh(new THREE.RingGeometry(0.94, 1, 48), edge.material); e2.rotation.x = -Math.PI / 2; e2.position.set(x, 0.15, z); e2.layers.set(1); e2.scale.setScalar(inner); scene.add(e2); m.userData.inEdge = e2; }
  hazards.push({ x, z, R, dir, half, dur, dmg, fire, col, inner, magic, m, edge, t: 0 });
}
function inHazard(h) {
  const dx = player.pos.x - h.x, dz = player.pos.z - h.z, d = Math.hypot(dx, dz);
  if (d > h.R || d < (h.inner || 0)) return false;
  if (h.half >= Math.PI) return true;
  // angle on the floor, measured the same way as the sector was drawn
  let a = Math.atan2(-dz, dx) - (Math.PI / 2 + h.dir); a = Math.atan2(Math.sin(a), Math.cos(a));
  return Math.abs(a) <= h.half;
}
function hazardTick(dt) {
  for (let i = hazards.length - 1; i >= 0; i--) {
    const h = hazards[i]; h.t += dt;
    const k = Math.min(1, h.t / h.dur);
    h.m.scale.setScalar(h.R * k); h.m.material.opacity = 0.2 + 0.35 * k;
    if (k >= 1) {
      // whoosh: flames along the area
      for (let j = 0; j < 7; j++) {
        const rr = h.inner ? h.inner + (h.R - h.inner) * rng() : h.R * Math.sqrt(rng()), aa = h.half >= Math.PI ? rng() * 6.28 : Math.PI / 2 + h.dir + (rng() * 2 - 1) * h.half;
        burst(new THREE.Vector3(h.x + Math.cos(aa) * rr, 0.6, h.z - Math.sin(aa) * rr), h.col ? (j % 2 ? '#ffffff' : h.col) : j % 2 ? '#ffb347' : '#ff5a1f', 14, 5, 1.2);
      }
      shake = Math.max(shake, 0.3);
      if (!player.dead && inHazard(h)) {
        if (dodging()) dodgedFx();
        else hurtPlayer(h.dmg, null, h.magic);
      }
      scene.remove(h.m, h.edge); if (h.m.userData.inEdge) scene.remove(h.m.userData.inEdge); h.m.material.dispose(); hazards.splice(i, 1);
    }
  }
}
// A stream of fire from the dragon's jaws along its breath cone, timed to the Fire_Breath animation.
const _fp = new THREE.Vector3(), _fq = new THREE.Vector3();
function dragonFlame(e, dir, len) {
  bfxShare('flame', e, { d: r2(dir) }); // friends see the fire too
  let jaw = null; e.root.traverse((o) => { if (!jaw && o.isBone && o.name === 'mouth_upper') jaw = o; });
  const cols = e.T.drake === 'elder' ? ['#7af0e0', '#c89aff'] : ['#ffd25a', '#ff7a2a'];
  for (let i = 0; i < 16; i++) later(0.4 + i * 0.045, () => {
    if (e.hp <= 0) return;
    if (jaw) jaw.getWorldPosition(_fp); else _fp.set(e.pos.x, 2, e.pos.z);
    for (let j = 0; j < 3; j++) {
      const k = 0.12 + ((i + j * 3) % 8) * 0.11, d = len * k, wob = (rng() - 0.5) * 0.7 * k;
      _fq.set(_fp.x + Math.sin(dir + wob) * d, Math.max(0.5, _fp.y * (1 - k * 0.8)), _fp.z + Math.cos(dir + wob) * d);
      burst(_fq, cols[(i + j) % 2], 10, 1.5 + k * 4, 0.6);
    }
  });
}
function dragonAttack(e, toP) {
  const ep = e.pos, n = ++e.swings;
  const toward = Math.atan2(player.pos.x - ep.x, player.pos.z - ep.z);
  if (n % 3 === 0) {
    // fireball rain: three warning circles around you, then fireballs fall
    e.play('Spellcasting', { once: true, fade: 0.1, onFinish: () => e.play('Idle_Combat') });
    for (let i = 0; i < 3; i++) {
      const a = rng() * 6.28, r = i === 0 ? 0 : 2 + rng() * 2.5;
      const x = player.pos.x + Math.cos(a) * r, z = player.pos.z + Math.sin(a) * r;
      later(i * 0.25, () => hazard({ x, z, R: 2.4, dur: 1.2, dmg: bossDmg(e, 1.3) }));
    }
  } else if (toP < 5 && n % 2 === 0) {
    e.face(player.pos.x, player.pos.z);
    e.play('1H_Melee_Attack_Chop', { once: true, fade: 0.08, onFinish: () => e.play('Idle_Combat') });
    later(0.55, () => {
      if (e.hp <= 0 || Math.hypot(player.pos.x - ep.x, player.pos.z - ep.z) > 5.5) return;
      if (dodging()) { dodgedFx(); return; }
      hurtPlayer(bossDmg(e, 0.7 + rng() * 0.5));
    });
  } else {
    // fire breath: a wide cone in front of him
    e.face(player.pos.x, player.pos.z); e.state = 'slam';
    e.play('Spellcast_Shoot', { once: true, fade: 0.1 });
    hazard({ x: ep.x, z: ep.z, R: 12, dir: toward + Math.PI, half: 0.42, dur: 1.15, dmg: bossDmg(e, 1.6) });
    if (e.T.drake) dragonFlame(e, toward, 12);
    later(1.2, () => { if (e.hp > 0) { e.state = 'chase'; e.play('Idle_Combat'); } });
  }
}


// ---------- boss phases ----------
// Every big boss changes how it fights at 60% and 30% health. Each new move is telegraphed on the
// ground first, and after its biggest moves the boss is left dizzy for a moment: hit it then for extra damage.
const PHASE_LINES = {
  boss_gagron: ['Enough! To the skies!', 'Not the face! Now I am REALLY cross!'],
  boss_crusher: ['Bonecrusher throw rocks now!', 'SPIN TIME! Mum hates spin time!'],
  boss_gloom: ['My crystals shield me, fool!', 'Which of us is real? Guess!'],
  boss_rattle: ['All hands on deck, ye scallywags!', 'Taste me anchor!'],
};
const bossPhaseOf = (e) => { const k = e.hp / e.T.hp; return k <= 0.3 ? 3 : k <= 0.6 ? 2 : 1; };
function bossSay(e, text) {
  if (!shoutEl) { shoutEl = document.createElement('div'); shoutEl.className = 'bossshout'; document.body.appendChild(shoutEl); }
  shoutEl.textContent = text; shoutEl.dataset.until = String(now + 2.6); shoutEl.e = e;
  shoutEl.classList.remove('pop'); void shoutEl.offsetWidth; shoutEl.classList.add('pop');
}
function phaseCheck(e) {
  if (!e.T.boss || e.hp <= 0 || !PHASE_LINES[e.type]) return;
  const ph = bossPhaseOf(e);
  if (ph <= (e.phase || 1)) return;
  e.phase = ph;
  bossSay(e, PHASE_LINES[e.type][ph - 2]);
  e.staggerUntil = now + 1.0; e.nextHit = now + 1.8; e.dizzyUntil = 0;
  burst(e.pos.clone().setY(2.5), '#ff6b5a', 50, 8, 1.3); sfx('slam');
  { const m = new THREE.Mesh(new THREE.RingGeometry(0.7, 1, 48), new THREE.MeshBasicMaterial({ color: '#ffb070', transparent: true, opacity: 0.85, depthWrite: false, fog: false, side: THREE.DoubleSide })); m.rotation.x = -Math.PI / 2; m.position.set(e.pos.x, 0.2, e.pos.z); m.layers.set(1); scene.add(m); fx.push({ m, t: 0, dur: 0.6, R: 7 }); }
  const el = $('banner'); el.textContent = `${e.T.name}: phase ${ph}!`; el.classList.remove('show'); void el.offsetWidth; el.classList.add('show');
  const setup = PHASE_SETUP[e.type]; if (setup) setup(e, ph);
}
// the fair opening: a dizzy boss can't attack and takes 50% more damage
function dizzy(e, t) {
  if (e.hp <= 0) return;
  e.dizzyUntil = now + t; e.state = 'chase';
  e.play(e.T.dragon ? 'Hit_A' : 'Hit_A', { once: true, fade: 0.1, speed: 0.6, clamp: true });
  floatText(e.pos.clone().setY((e.T.scale || 2) * 2), 'Dizzy! Hit it now!', 'gain');
  later(t, () => { if (e.hp > 0 && now >= e.dizzyUntil - 0.05) e.play('Idle_Combat'); });
}
function dizzyTick(e, dt) {
  if (rng() < dt * 8) {
    const a = now * 5 + rng(), h = (e.T.scale || 2) * 2.1 + (e.root.position.y || 0);
    burst(new THREE.Vector3(e.pos.x + Math.cos(a) * 1.2, h, e.pos.z + Math.sin(a) * 1.2), '#ffe45a', 3, 1.5, 0.6);
  }
}
// adds that a boss calls in: they vanish when the fight ends and never respawn
function bossAdd(boss, k, x, z) {
  bfxShare('add', boss, { t: k, x, z });
  const a = spawnEnemy(k, x, z);
  a.temp = true; a.inside = boss.inside; a.state = 'rising'; a.boss = boss;
  boss.adds = boss.adds || []; boss.adds.push(a);
  a.play('Spawn_Ground_Skeletons', { once: true, clamp: true, onFinish: () => { a.state = 'chase'; a.play('Idle_Combat'); } }) || (a.state = 'chase');
  burst(new THREE.Vector3(x, 0.5, z), '#b9ff8a', 24, 4);
  return a;
}
function bossCleanup(e, reset = false) {
  e.phase = 1; e.shield = false; e.dizzyUntil = 0; e.flyN = 0; e.root.position.y = 0; frostCleanup(e); sandsCleanup(e);
  for (const r of e.runes || []) { scene.remove(r.g); }
  e.runes = null;
  // a boss that just walked home keeps its helpers: they fight on and fade away once they lose
  // interest. They only fall apart when the boss itself is beaten, so nothing near you dies for no reason.
  if (reset) { for (const a of e.adds || []) if (a.hp > 0) a.boss = null; e.adds = []; }
  for (const a of e.adds || []) if (enemies.includes(a)) { if (a.hp > 0) { a.hp = 0; a.state = 'dead'; a.bar.hidden = true; a.play('Death_A', { once: true, clamp: true }); later(0.75, () => collapse(a)); } later(4, () => removeEnemy(a)); }
  e.adds = []; e.addWave = 0; e.enraged = false; e.nextSpecial = null;
}

// ---------- boss specials (every boss) ----------
// On top of each boss's own moves, every big boss now has a set of telegraphed specials:
// a charge, shockwave rings, a meteor rain and cross beams. At 66% and 33% health it calls
// in helpers, and below 30% it gets ENRAGED and uses specials much more often.
const ADD_FOR = { out: 'skel_minion', frost: 'frost_minion', marsh: 'bog_slime', sands: 'clock_soldier' };
function bossSpecial(e) {
  const ep = e.pos, k = e.hp / e.T.hp, land = e.inside && ADD_FOR[e.inside] ? e.inside : 'out';
  // helpers at 66% and 33%
  e.addWave = e.addWave || 0;
  if ((e.addWave === 0 && k <= 0.66) || (e.addWave === 1 && k <= 0.33)) {
    e.addWave++;
    bossSay(e, e.addWave === 1 ? 'Minions! To me!' : 'More! Bring me MORE!');
    const n = land === 'out' ? 3 : 2;
    for (let i = 0; i < n; i++) { const a = (i / n) * 6.28 + rng(); bossAdd(e, ADD_FOR[land], ep.x + Math.cos(a) * 5, ep.z + Math.sin(a) * 5); }
    e.nextSpecial = now + 4; return true;
  }
  if (!e.enraged && k <= 0.3) {
    e.enraged = true; bossSay(e, 'ENRAGED!');
    burst(ep.clone().setY(2.5), '#ff3b2f', 60, 9, 1.4); sfx('slam');
  }
  e.nextSpecial = now + ((e.enraged ? 3.6 : 6.5) + rng() * 1.5) / Math.sqrt(e.T.fast || 1);
  const pick = (e.specN = (e.specN || 0) + 1 + Math.floor(rng() * 2)) % 4;
  const toward = Math.atan2(player.pos.x - ep.x, player.pos.z - ep.z), dir = toward + Math.PI;
  e.face(player.pos.x, player.pos.z);
  if (pick === 0) {
    // CHARGE: a long lane toward you, then it rushes down it and is left dizzy
    e.state = 'slam'; e.play('Spellcasting', { once: true, fade: 0.1 });
    const sx = ep.x, sz = ep.z, dx = Math.sin(toward), dz = Math.cos(toward);
    // it never charges off its own stage (into another boss's, or out of the arena)
    const [tx, tz] = e.home ? nearHome(e, sx + dx * 15, sz + dz * 15, bossLeash(e)) : [sx + dx * 15, sz + dz * 15];
    const L = Math.max(5, Math.min(15, Math.hypot(tx - sx, tz - sz)));
    hazard({ x: sx, z: sz, R: L + 1, dir, half: 0.17, dur: 1.0, dmg: bossDmg(e, 1.5), col: '#ff4a3a' });
    for (let s = 1; s <= 8; s++) later(1.0 + s * 0.035, () => { if (e.hp > 0) { ep.x = sx + dx * L * s / 8; ep.z = sz + dz * L * s / 8; } });
    later(1.0, () => { if (e.hp > 0) e.play('Running_A', { fade: 0.05 }); });
    later(1.35, () => { if (e.hp > 0) { burst(ep.clone().setY(1), '#ffd23f', 30, 6); dizzy(e, 1.6); } });
  } else if (pick === 1) {
    // SHOCKWAVE: three rings rolling outward. Stand in the gaps or jump through.
    e.state = 'slam'; e.play('Spellcast_Shoot', { once: true, fade: 0.1 });
    const cx = ep.x, cz = ep.z;
    [[0, 4], [4.5, 8.5], [9, 13]].forEach(([a, b], i) => later(i * 0.55, () => { if (e.hp > 0) hazard({ x: cx, z: cz, R: b, inner: a, dur: 1.0, dmg: bossDmg(e, 1.2), col: '#c06bff' }); }));
    later(1.9, () => { if (e.hp > 0) { e.state = 'chase'; e.play('Idle_Combat'); } });
  } else if (pick === 2) {
    // METEOR RAIN: circles fall on and around you, one after another
    e.play('Spellcasting', { once: true, fade: 0.1, onFinish: () => e.play('Idle_Combat') });
    const n = e.enraged ? 7 : 5;
    for (let i = 0; i < n; i++) later(i * 0.3, () => {
      if (e.hp <= 0) return;
      const a = rng() * 6.28, r = i === 0 ? 0 : 1.5 + rng() * 4;
      hazard({ x: player.pos.x + Math.cos(a) * r, z: player.pos.z + Math.sin(a) * r, R: 2.6, dur: 1.15, dmg: bossDmg(e, 1.3) });
    });
  } else {
    // CROSS BEAMS: four thin beams, then four more turned halfway. Step between them.
    e.state = 'slam'; e.play('Spellcast_Shoot', { once: true, fade: 0.1 });
    const cx = ep.x, cz = ep.z;
    for (let j = 0; j < 4; j++) hazard({ x: cx, z: cz, R: 16, dir: dir + j * Math.PI / 2, half: 0.12, dur: 1.1, dmg: bossDmg(e, 1.4), col: '#4ad8ff' });
    later(1.0, () => { if (e.hp > 0) for (let j = 0; j < 4; j++) hazard({ x: cx, z: cz, R: 16, dir: dir + Math.PI / 4 + j * Math.PI / 2, half: 0.12, dur: 1.0, dmg: bossDmg(e, 1.4), col: '#4ad8ff' }); });
    later(2.1, () => { if (e.hp > 0) { e.state = 'chase'; e.play('Idle_Combat'); } });
  }
  return true;
}

// Boss stages: a boss follows you round a big ring, but never so far that it walks into another
// boss's stage, and a second boss won't join in while you're already fighting one.
const isPair = (a, b) => a.T.twin === b.type || b.T.twin === a.type;
function bossLeash(e) {
  if (e.leash) return e.leash;
  let near = 999;
  for (const o of enemies) if (o !== e && o.T.boss && !o.temp && o.inside === e.inside && !isPair(e, o)) near = Math.min(near, Math.hypot(o.home.x - e.home.x, o.home.y - e.home.y));
  return (e.leash = Math.max(22, Math.min(48, near * 0.55)));
}
const otherBossBusy = (e) => enemies.some((o) => o !== e && o.T.boss && o.hp > 0 && o.state !== 'idle' && o.state !== 'walk' && o.state !== 'dead' && o.state !== 'return' && o.inside === e.inside && !isPair(e, o));
// little per-frame helpers for boss moves
const bossFx = [];
const tween = (dur, f, done) => bossFx.push({ t: 0, dur, f, done });
function bossFxTick(dt) {
  for (let i = bossFx.length - 1; i >= 0; i--) {
    const fx = bossFx[i]; fx.t += dt;
    const k = Math.min(1, fx.t / fx.dur);
    fx.f(k, dt);
    if (k >= 1) { bossFx.splice(i, 1); if (fx.done) fx.done(); }
  }
  for (const e of enemies) if (e.runes && e.hp > 0) runeTick(e, dt);
}
const nearHome = (e, x, z, r = 24) => { const dx = x - e.home.x, dz = z - e.home.y, d = Math.hypot(dx, dz); return d <= r ? [x, z] : [e.home.x + (dx / d) * r, e.home.y + (dz / d) * r]; };

// Gagron: phase 2 takes to the sky and rains fire, then crashes down where you stood. Phase 3 adds lava rings.
function gagronFly(e) {
  e.state = 'slam'; e.play('Running_A', { fade: 0.2 });
  sfx('slam');
  tween(0.8, (k) => { e.root.position.y = 7 * Math.sin(k * Math.PI / 2); });
  for (let i = 0; i < 6; i++) later(0.6 + i * 0.4, () => {
    if (e.hp <= 0 || player.dead) return;
    const a = rng() * 6.28, r = i % 2 ? 0 : 1 + rng() * 2;
    hazard({ x: player.pos.x + Math.cos(a) * r, z: player.pos.z + Math.sin(a) * r, R: 2.5, dur: 1.0, dmg: bossDmg(e, 1.2) });
  });
  later(3.0, () => {
    if (e.hp <= 0) return;
    const [x, z] = nearHome(e, player.pos.x, player.pos.z);
    hazard({ x, z, R: 4.8, dur: 1.1, dmg: bossDmg(e, 1.7) });
    later(0.75, () => {
      if (e.hp <= 0) return;
      e.pos.x = x; e.pos.z = z;
      tween(0.35, (k) => { e.root.position.y = 7 * (1 - k); }, () => { burst(e.pos.clone().setY(0.5), '#ffb347', 60, 9, 1.4); dizzy(e, 3); });
    });
  });
}
function lavaRings(e) {
  e.state = 'slam'; e.play('Spellcasting', { once: true, fade: 0.1 });
  const x = e.pos.x, z = e.pos.z;
  for (let i = 0; i < 3; i++) later(i * 0.8, () => { if (e.hp > 0) hazard({ x, z, R: 5 + i * 4.5, inner: 3.4 + i * 4.5, dur: 1.0, dmg: bossDmg(e, 1.4) }); });
  later(2.8, () => { if (e.hp > 0 && e.state === 'slam') { e.state = 'chase'; e.play('Idle_Combat'); } });
}
// Bonecrusher: boulders from afar in phase 2, a whirling axe spin in phase 3
function boulder(e) {
  e.face(player.pos.x, player.pos.z);
  e.play('1H_Melee_Attack_Chop', { once: true, fade: 0.08, onFinish: () => e.play('Idle_Combat') });
  const x = player.pos.x, z = player.pos.z;
  const rock = new THREE.Mesh(new THREE.IcosahedronGeometry(0.9, 0), new THREE.MeshLambertMaterial({ color: '#a08a70', flatShading: true }));
  rock.position.copy(e.pos).setY(4); scene.add(rock);
  const from = rock.position.clone();
  hazard({ x, z, R: 2.8, dur: 1.2, dmg: bossDmg(e, 1.4), col: '#c89a6a' });
  tween(1.2, (k) => { rock.position.set(from.x + (x - from.x) * k, 4 + 8 * Math.sin(k * Math.PI) - 3.5 * k, from.z + (z - from.z) * k); rock.rotation.x += 0.2; }, () => { scene.remove(rock); burst(new THREE.Vector3(x, 0.6, z), '#b89a78', 30, 6); });
}
function axeSpin(e) {
  e.state = 'slam'; e.play('2H_Melee_Attack_Spin', { fade: 0.1 }) || e.play('Running_A');
  let hitAt = 0;
  bossSay(e, 'WHEEEE!');
  const tgt = aimTargetPos(); // it spins after whoever it picked, and hurts anyone it touches
  bfxShare('aura', e, { R: 3.6, dur: 3.2, tick: 0.5, ...hitMsg(bossDmg(e, 0.8), true) });
  tween(3.2, (k, dt) => {
    if (e.hp <= 0) return;
    e.root.rotation.y += dt * 14;
    const dx = tgt.x - e.pos.x, dz = tgt.z - e.pos.z, dt2 = Math.hypot(dx, dz);
    if (dt2 > 0.5) { e.pos.x += (dx / dt2) * 2.6 * dt; e.pos.z += (dz / dt2) * 2.6 * dt; }
    const d = Math.hypot(player.pos.x - e.pos.x, player.pos.z - e.pos.z);
    if (rng() < dt * 10) burst(e.pos.clone().setY(1.2), '#ffd08a', 4, 5, 0.5);
    if (d < 3.6 && now > hitAt && !player.dead) { hitAt = now + 0.5; if (dodging()) dodgedFx(); else hurtPlayer(bossDmg(e, 0.8)); }
  }, () => { if (e.hp > 0) { bossSay(e, 'So... dizzy...'); dizzy(e, 2.6); } });
}
// Harold the Grotesque: crystal runes shield him in phase 2. Stand on the glowing rune to shatter it.
function makeRunes(e) {
  e.runes = [];
  for (let i = 0; i < 3; i++) {
    // find open ground (not inside a tree) so every rune can be reached
    let x = e.home.x, z = e.home.y;
    for (let t = 0; t < 40; t++) { const a = i * 2.094 + 0.5 + (t % 8) * 0.25, r = 6 + Math.floor(t / 8) * 1.5; x = e.home.x + Math.cos(a) * r; z = e.home.y + Math.sin(a) * r; if (isFree(x, z, 1.6)) break; }
    const g = new THREE.Group(); g.position.set(x, 0, z);
    const disc = new THREE.Mesh(new THREE.CircleGeometry(1.8, 32), new THREE.MeshBasicMaterial({ color: '#b07aff', transparent: true, opacity: 0.25, depthWrite: false, fog: false }));
    disc.rotation.x = -Math.PI / 2; disc.position.y = 0.13; disc.layers.set(1);
    const crystal = new THREE.Mesh(new THREE.OctahedronGeometry(0.8, 0), new THREE.MeshLambertMaterial({ color: '#c8a8ff', emissive: '#5a2a9a', flatShading: true }));
    crystal.scale.set(0.8, 1.8, 0.8); crystal.position.y = 2.4;
    g.add(disc, crystal); scene.add(g);
    e.runes.push({ g, disc, crystal, x, z, broken: false, stand: 0 });
  }
  e.runeOn = 0; e.shield = true;
}
function runeTick(e, dt) {
  for (const [i, r] of e.runes.entries()) {
    if (r.broken) continue;
    const on = i === e.runeOn && e.shield;
    r.crystal.rotation.y += dt * (on ? 3 : 0.8); r.crystal.position.y = 2.4 + Math.sin(now * 2 + i) * 0.25;
    r.disc.material.opacity = on ? 0.35 + 0.25 * Math.sin(now * 6) : 0.12;
    r.crystal.material.emissive.set(on ? '#b06aff' : '#3a1a6a');
    if (!on || where !== e.inside || player.dead) { r.stand = 0; continue; }
    if (Math.hypot(player.pos.x - r.x, player.pos.z - r.z) < 1.9) {
      r.stand += dt;
      if (rng() < dt * 12) burst(new THREE.Vector3(r.x, 1, r.z), '#d8b8ff', 3, 2, 0.6);
      if (r.stand > 1.2) {
        r.broken = true; scene.remove(r.g); burst(new THREE.Vector3(r.x, 2.4, r.z), '#c8a8ff', 60, 8, 1.4); sfx('slam');
        e.shield = false; bossSay(e, 'My crystal! NO!'); dizzy(e, 4);
        const next = e.runes.findIndex((q) => !q.broken);
        if (next >= 0) later(9, () => { if (e.hp > 0 && e.runes) { e.runeOn = next; e.shield = true; bossSay(e, 'Shield, rise!'); } });
      }
    } else r.stand = Math.max(0, r.stand - dt);
  }
}
function gloomBlink(e) {
  const spots = (e.runes || []).filter((r) => !r.broken);
  const r = spots.length ? spots[Math.floor(rng() * spots.length)] : null;
  const a = rng() * 6.28, [x, z] = r ? [r.x + Math.cos(a) * 3, r.z + Math.sin(a) * 3] : nearHome(e, e.pos.x + Math.cos(a) * 6, e.pos.z + Math.sin(a) * 6, 14);
  burst(e.pos.clone().setY(2), '#8a3ad8', 40, 6, 1.2);
  e.pos.x = x; e.pos.z = z;
  burst(e.pos.clone().setY(2), '#c8a8ff', 40, 6, 1.2); sfx('whoosh');
}
// Captain Rattlebones: calls his crew in phase 2, swings his anchor in phase 3
function anchorSweep(e) {
  e.state = 'slam'; e.play('2H_Melee_Attack_Spin', { once: true, fade: 0.1 }) || e.play('1H_Melee_Attack_Chop', { once: true });
  hazard({ x: e.pos.x, z: e.pos.z, R: 7.5, inner: 2.4, dur: 1.2, dmg: bossDmg(e, 1.6), col: '#8fb8d8' });
  later(1.3, () => { if (e.hp > 0) dizzy(e, 2.4); });
}
function cannons(e) {
  for (let i = 0; i < 2; i++) later(i * 0.35, () => {
    if (e.hp <= 0 || player.dead) return;
    const a = rng() * 6.28, r = 1.5 + rng() * 3;
    hazard({ x: player.pos.x + Math.cos(a) * r, z: player.pos.z + Math.sin(a) * r, R: 2.2, dur: 1.2, dmg: bossDmg(e, 1.1), col: '#9aa8b8' });
  });
}
const PHASE_SETUP = {
  boss_gloom: (e, ph) => {
    if (ph === 2) makeRunes(e);
    if (ph === 3) for (let i = 0; i < 2; i++) { const a = i * 3.14 + rng(); bossAdd(e, 'gloom_shadow', e.pos.x + Math.cos(a) * 5, e.pos.z + Math.sin(a) * 5); }
  },
  boss_rattle: (e, ph) => {
    if (ph !== 2) return;
    const wave = () => { for (let i = 0; i < 3; i++) { const a = i * 2.1 + rng(); bossAdd(e, 'skel_minion', e.pos.x + Math.cos(a) * 5, e.pos.z + Math.sin(a) * 5); } };
    wave(); later(14, () => { if (e.hp > 0 && e.phase >= 2 && e.state !== 'idle') { bossSay(e, 'More crew! Faster, ye lubbers!'); wave(); } });
  },
};
// Returns true when the boss used one of its phase moves instead of a normal attack.
const BOSS_AI = {
  boss_gagron(e) {
    const ph = e.phase || 1; e.flyN = (e.flyN || 0) + 1;
    if (ph >= 2 && e.flyN % 4 === 0) { gagronFly(e); return true; }
    if (ph === 3 && e.flyN % 4 === 2) { lavaRings(e); return true; }
    return false;
  },
  boss_crusher(e, toP) {
    const ph = e.phase || 1; e.flyN = (e.flyN || 0) + 1;
    if (ph === 3 && e.flyN % 4 === 0) { axeSpin(e); return true; }
    if (ph >= 2 && (toP > 4.5 || e.flyN % 3 === 1)) { boulder(e); return true; }
    return false;
  },
  boss_gloom(e) {
    const ph = e.phase || 1; e.flyN = (e.flyN || 0) + 1;
    if (ph >= 2 && e.flyN % 3 === 0) { gloomBlink(e); return true; }
    return false;
  },
  boss_rattle(e) {
    const ph = e.phase || 1; e.flyN = (e.flyN || 0) + 1;
    if (ph === 3 && e.flyN % 3 === 0) { anchorSweep(e); return true; }
    if (ph === 3) cannons(e);
    return false;
  },
};

// ---------- Chapter 2 bosses ----------
// Grumblefrost rolls giant snowballs down a line you can see coming.
function snowball(e) {
  e.face(player.pos.x, player.pos.z); e.state = 'slam';
  e.play('2H_Melee_Attack_Chop', { once: true, fade: 0.1 }) || e.play('1H_Melee_Attack_Chop', { once: true });
  const toward = Math.atan2(player.pos.x - e.pos.x, player.pos.z - e.pos.z), len = 18;
  hazard({ x: e.pos.x, z: e.pos.z, R: len, dir: toward + Math.PI, half: 0.12, dur: 1.2, dmg: bossDmg(e, 1.6), col: '#e8f4ff' });
  const ball = new THREE.Mesh(new THREE.IcosahedronGeometry(1.4, 1), new THREE.MeshLambertMaterial({ color: '#f6fbff', flatShading: true }));
  const sx = e.pos.x, sz = e.pos.z; ball.position.set(sx, 1.4, sz); scene.add(ball);
  later(0.9, () => tween(0.7, (k) => { ball.position.set(sx + Math.sin(toward) * len * k, 1.4, sz + Math.cos(toward) * len * k); ball.rotation.x += 0.35; if (rng() < 0.5) burst(ball.position.clone().setY(0.4), '#ffffff', 3, 3, 0.5); },
    () => { scene.remove(ball); burst(ball.position.clone(), '#ffffff', 40, 7, 1.2); }));
  later(1.4, () => { if (e.hp > 0 && e.state === 'slam') { e.state = 'chase'; e.play('Idle_Combat'); } });
}
// Queen Frostwhisker: icicles rain in phase 2, then a blizzard in phase 3. Stand by a lit brazier to stay warm.
function icicles(e) {
  e.play('Spellcasting', { once: true, fade: 0.1, onFinish: () => e.play('Idle_Combat') });
  for (let i = 0; i < 5; i++) later(i * 0.3, () => {
    if (e.hp <= 0 || player.dead) return;
    const a = rng() * 6.28, r = i === 0 ? 0 : 1.5 + rng() * 3.5;
    hazard({ x: player.pos.x + Math.cos(a) * r, z: player.pos.z + Math.sin(a) * r, R: 2.2, dur: 1.0, dmg: bossDmg(e, 1.1), col: '#9fe6ff' });
  });
}
function makeBraziers(e) {
  e.braziers = [];
  for (let i = 0; i < 4; i++) {
    const a = i * Math.PI / 2 + Math.PI / 4, x = e.home.x + Math.cos(a) * 8, z = e.home.y + Math.sin(a) * 8;
    const g = new THREE.Group(); g.position.set(x, 0, z);
    const bowl = new THREE.Mesh(new THREE.CylinderGeometry(0.8, 0.45, 0.6, 10), new THREE.MeshLambertMaterial({ color: '#6a5a6a' })); bowl.position.y = 1.2;
    const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.25, 1.0, 6), new THREE.MeshLambertMaterial({ color: '#4a3a4a' })); leg.position.y = 0.5;
    const fire = new THREE.Mesh(new THREE.ConeGeometry(0.55, 1.2, 8), new THREE.MeshBasicMaterial({ color: '#ffb347' })); fire.position.y = 2;
    const glow = new THREE.Mesh(new THREE.CircleGeometry(3.4, 32), new THREE.MeshBasicMaterial({ color: '#ffb347', transparent: true, opacity: 0.18, depthWrite: false, fog: false }));
    glow.rotation.x = -Math.PI / 2; glow.position.y = 0.12; glow.layers.set(1);
    g.add(bowl, leg, fire, glow); scene.add(g);
    e.braziers.push({ g, fire, x, z });
  }
  e.blizzard = true;
}
let chillAt = 0;
function blizzardTick(dt) {
  const q = enemies.find((e) => e.blizzard && e.hp > 0);
  const on = !!q && where === q.inside && !player.dead && Math.hypot(player.pos.x - q.pos.x, player.pos.z - q.pos.z) < 32;
  document.body.classList.toggle('blizzard', on);
  if (!q) return;
  for (const b of q.braziers) { b.fire.scale.setScalar(0.85 + 0.2 * Math.sin(now * 9 + b.x)); if (rng() < dt * 6) burst(new THREE.Vector3(b.x, 2.4, b.z), '#ffb347', 2, 2, 0.5); }
  if (!on) return;
  const warm = q.braziers.some((b) => Math.hypot(player.pos.x - b.x, player.pos.z - b.z) < 3.4);
  if (!warm && now > chillAt) { chillAt = now + 1.5; hurtPlayer(Math.max(2, Math.round(maxHp() * 0.04 * defDiv()))); floatText(player.pos.clone().setY(4.2), 'Brrr! Find a brazier!', 'miss'); }
  if (warm && rng() < dt * 3) burst(player.pos.clone().setY(1.5), '#ffd08a', 2, 2, 0.6);
}
function frostCleanup(e) {
  for (const b of e.braziers || []) scene.remove(b.g);
  e.braziers = null; e.blizzard = false; document.body.classList.remove('blizzard');
}
Object.assign(PHASE_LINES, {
  boss_grumble: ['Grumblefrost ROLL BIGGER!', 'Grumblefrost very cross now!'],
  boss_frost: ['Icicles, my darlings! Fall!', 'Then let the blizzard take you!'],
  boss_twin_a: ['Sleet! They hurt me!', 'Together, sister! Now!'],
  boss_twin_b: ['Hail! Are you alright?!', 'Together, brother! Now!'],
});
Object.assign(PHASE_SETUP, {
  boss_frost: (e, ph) => {
    if (ph === 2) for (let i = 0; i < 2; i++) { const a = i * 3.14 + rng(); bossAdd(e, 'frost_minion', e.pos.x + Math.cos(a) * 5, e.pos.z + Math.sin(a) * 5); }
    if (ph === 3) makeBraziers(e);
  },
  boss_grumble: (e, ph) => { if (ph === 3) bossAdd(e, 'frost_warrior', e.pos.x + 4, e.pos.z); },
});
Object.assign(BOSS_AI, {
  boss_grumble(e, toP) {
    e.flyN = (e.flyN || 0) + 1; const ph = e.phase || 1;
    if (e.flyN % (ph >= 2 ? 2 : 3) === 0 || toP > 5) { snowball(e); if (ph === 3) later(1.6, () => { if (e.hp > 0) snowball(e); }); return true; }
    return false;
  },
  boss_frost(e) {
    e.flyN = (e.flyN || 0) + 1; const ph = e.phase || 1;
    if (ph >= 2 && e.flyN % 2 === 0) { icicles(e); return true; }
    return false;
  },
});
// the Thaw: Elder Mittens' last Chapter 2 job. Shadow wolves rush the cracked Wardstone at the palace.
function startThaw() {
  const P = LANDS.frost.zones.palace;
  toast('Defend the Wardstone! Shadow wolves are coming from every side.', ICONS.dark_omen, true);
  for (let w = 0; w < 3; w++) later(2 + w * 18, () => {
    if (S.quests.st_thaw.state !== 'active') return;
    toast(`Wave ${w + 1} of 3!`, ICONS.dark_omen);
    for (let i = 0; i < 4 + w; i++) {
      const a = (i / (4 + w)) * Math.PI * 2 + rng(), x = P.x + Math.cos(a) * 11, z = P.z + Math.sin(a) * 11;
      const m = spawnEnemy('thaw_shadow', x, z); m.temp = true; m.state = 'chase';
      burst(new THREE.Vector3(x, 1, z), '#5a3a8a', 30, 5, 1.2);
    }
  });
}

// ---------- Chapter 3 bosses ----------
// Mother Mire: poison puddles and slimes in phase 2, a rain of bubbling hexes in phase 3.
function mireHex(e) {
  e.play('Spellcasting', { once: true, fade: 0.1, onFinish: () => e.play('Idle_Combat') });
  for (let i = 0; i < 4; i++) later(i * 0.35, () => {
    if (e.hp <= 0 || player.dead) return;
    const a = rng() * 6.28, r = i === 0 ? 0 : 1.5 + rng() * 3;
    hazard({ x: player.pos.x + Math.cos(a) * r, z: player.pos.z + Math.sin(a) * r, R: 2.4, dur: 1.0, dmg: bossDmg(e, 1.1), col: '#8aff6a' });
  });
}
// Sir Soggington charges in a straight line you can see coming, then sloshes about with water rings.
function soggCharge(e) {
  e.face(player.pos.x, player.pos.z); e.state = 'slam';
  const dir = Math.atan2(player.pos.x - e.pos.x, player.pos.z - e.pos.z), len = 14, sx = e.pos.x, sz = e.pos.z;
  hazard({ x: sx, z: sz, R: len, dir: dir + Math.PI, half: 0.14, dur: 1.0, dmg: bossDmg(e, 1.5), col: '#7fd0ff' });
  e.play('Running_A', { fade: 0.1 });
  later(0.9, () => tween(0.45, (k) => { if (e.hp <= 0) return; const [x, z] = nearHome(e, sx + Math.sin(dir) * len * k, sz + Math.cos(dir) * len * k); e.pos.x = x; e.pos.z = z; if (rng() < 0.6) burst(e.pos.clone().setY(0.4), '#bfe9ff', 3, 3, 0.5); },
    () => { if (e.hp > 0) { bossSay(e, 'Huff... puff... these boots are FULL.'); dizzy(e, 2); } }));
}
function soggRings(e) {
  e.state = 'slam'; e.play('2H_Melee_Attack_Chop', { once: true, fade: 0.1 });
  const x = e.pos.x, z = e.pos.z;
  for (let i = 0; i < 3; i++) later(0.3 + i * 0.75, () => { if (e.hp > 0) hazard({ x, z, R: 5 + i * 4, inner: 3.2 + i * 4, dur: 0.9, dmg: bossDmg(e, 1.3), col: '#7fd0ff' }); });
  later(2.8, () => { if (e.hp > 0 && e.state === 'slam') { e.state = 'chase'; e.play('Idle_Combat'); } });
}
// The Gobbler: tongue lashes along a line; in phase 2 it dives and pops up under a lily pad;
// in phase 3 it tries to swallow you whole. Mash attack to wriggle out.
function tongueLash(e) {
  e.face(player.pos.x, player.pos.z); e.state = 'slam';
  e.play('1H_Melee_Attack_Chop', { once: true, fade: 0.1 });
  const dir = Math.atan2(player.pos.x - e.pos.x, player.pos.z - e.pos.z), len = 15;
  hazard({ x: e.pos.x, z: e.pos.z, R: len, dir: dir + Math.PI, half: 0.1, dur: 0.9, dmg: bossDmg(e, 1.5), col: '#ff7aa8' });
  const tongue = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 0.5, 1, 10), new THREE.MeshLambertMaterial({ color: '#ff7aa8' }));
  tongue.rotation.set(Math.PI / 2, 0, 0); const holder = new THREE.Group(); holder.add(tongue); holder.position.set(e.pos.x, 1.6, e.pos.z); holder.rotation.y = dir; scene.add(holder);
  tongue.scale.set(1, 0.01, 1);
  later(0.85, () => tween(0.35, (k) => { const L = len * Math.sin(k * Math.PI); tongue.scale.y = Math.max(0.01, L); tongue.position.z = L / 2; }, () => scene.remove(holder)));
  later(1.4, () => { if (e.hp > 0 && e.state === 'slam') { e.state = 'chase'; e.play('Idle_Combat'); } });
}
// Goonshoe the Bogdweller. A BIG sniff pulls you in (the ground shows where the sneeze will land),
// then he sneezes a wide cone. Phase 2 adds drips of bog-snot round you; phase 3 adds a belly flop.
// the sniff drags you a little towards him, so you have to really run
function sniffPull(e, sx, sz) { tween(1.3, () => { if (e.hp <= 0 || player.dead || where !== e.inside) return; const dx = sx - player.pos.x, dz = sz - player.pos.z, d = Math.hypot(dx, dz); if (d > 2.5 && d < 20) { player.pos.x += (dx / d) * 0.045; player.pos.z += (dz / d) * 0.045; } }); }
function goonSneeze(e) {
  e.face(player.pos.x, player.pos.z); e.state = 'slam';
  e.play('Spellcasting', { fade: 0.1 });
  bossSay(e, rng() < 0.5 ? '*SNIIIIIIFF*' : 'Hold od... *sniiiiff*... here it comes...'); sfx('bigsniff');
  const dir = Math.atan2(player.pos.x - e.pos.x, player.pos.z - e.pos.z), sx = e.pos.x, sz = e.pos.z;
  hazard({ x: sx, z: sz, R: 13, dir: dir + Math.PI, half: 0.55, dur: 1.5, dmg: bossDmg(e, 1.6), col: '#b8e07a' });
  // the sniff drags you a little towards him, so you have to really run
  bfxShare('pull', e, { x: r2(sx), z: r2(sz) }); sniffPull(e, sx, sz);
  later(1.45, () => {
    if (e.hp <= 0) return; sfx('sneeze'); e.play('2H_Melee_Attack_Chop', { once: true, fade: 0.05 });
    for (let i = 0; i < 4; i++) { const a = dir + (rng() - 0.5) * 1.0, r = 3 + rng() * 8; burst(new THREE.Vector3(sx + Math.sin(a) * r, 1, sz + Math.cos(a) * r), '#c8f08a', 10, 4); }
    bossSay(e, 'AAAH-CHOOO! ...sorry. Excuse me.');
  });
  later(2.3, () => { if (e.hp > 0 && e.state === 'slam') { e.state = 'chase'; e.play('Idle_Combat'); } });
}
function goonDrips(e) {
  e.play('Spellcast_Shoot', { once: true, fade: 0.1, onFinish: () => e.play('Idle_Combat') });
  sfx('sniff'); bossSay(e, '*snrrk* Dew drops! Dot sdot. DEW drops.');
  for (let i = 0; i < 5; i++) { const a = rng() * 6.28, r = i ? 2.5 + rng() * 4 : 0; hazard({ x: player.pos.x + Math.cos(a) * r, z: player.pos.z + Math.sin(a) * r, R: 2.3, dur: 1.15, dmg: bossDmg(e, 0.9), col: '#b8e07a' }); }
}
function goonFlop(e) {
  e.face(player.pos.x, player.pos.z); e.state = 'slam';
  const tx = player.pos.x, tz = player.pos.z, [fx, fz] = nearHome(e, tx, tz), sx = e.pos.x, sz = e.pos.z;
  bossSay(e, 'BELLY... FLOP!'); e.play('Jump_Full_Long', { once: true, fade: 0.1 });
  hazard({ x: fx, z: fz, R: 6.5, dur: 1.2, dmg: bossDmg(e, 1.8), col: '#f0a050' });
  later(0.4, () => tween(0.75, (k) => { if (e.hp <= 0) return; e.pos.x = sx + (fx - sx) * k; e.pos.z = sz + (fz - sz) * k; e.root.position.y = Math.sin(k * Math.PI) * 5; },
    () => { e.root.position.y = 0; sfx('slam'); burst(e.pos.clone().setY(0.4), '#8a7a52', 30, 6); if (e.hp > 0) { bossSay(e, 'Huff... huff... cad\'t... breathe... through... by... DOSE.'); dizzy(e, 2.4); } }));
}
// all through the fight he sniffles
function goonTick() {
  for (const e of enemies) {
    if (e.type !== 'boss_goon' || e.hp <= 0 || e.inside !== where || e.state === 'idle' || e.state === 'return') continue;
    if (now < (e.sniffAt || 0)) continue;
    e.sniffAt = now + 2.6 + rng() * 2.2;
    sfx('sniff'); floatText(e.pos.clone().setY(8.4), rng() < 0.75 ? '*sniff*' : '*snrrk*', 'miss');
    if (rng() < 0.22) bossSay(e, ['I can\'t breathe through by dose!', 'Doh, by sidus...', 'Has adyone got a hadkerchief?', 'Everyone says the bog smells. I wouldn\'t KDOW!', 'Breathe through your bouth, they said. Ruddy useless advice.'][Math.floor(rng() * 5)]);
  }
}
function mudSpit(e) {
  e.play('Spellcast_Shoot', { once: true, fade: 0.1, onFinish: () => e.play('Idle_Combat') });
  for (let i = 0; i < 3; i++) { const a = rng() * 6.28, r = i ? 2 + rng() * 2.5 : 0; hazard({ x: player.pos.x + Math.cos(a) * r, z: player.pos.z + Math.sin(a) * r, R: 2, dur: 1.1, dmg: bossDmg(e, 0.9), col: '#a8845a' }); }
}
function gobblerDive(e) {
  e.state = 'slam'; e.under = true; sfx('whoosh');
  bossSay(e, 'Bloop!');
  const base = e.T.scale;
  tween(0.6, (k) => { e.root.scale.setScalar(base * (1 - k * 0.95)); e.root.position.y = -k * 1.5; });
  const [x, z] = nearHome(e, player.pos.x + (rng() - 0.5) * 4, player.pos.z + (rng() - 0.5) * 4, 12);
  for (let i = 0; i < 8; i++) later(0.5 + i * 0.2, () => burst(new THREE.Vector3(x + (rng() - 0.5) * 2, 0.3, z + (rng() - 0.5) * 2), '#bfffd8', 6, 3, 0.7));
  later(0.7, () => hazard({ x, z, R: 3.8, dur: 1.3, dmg: bossDmg(e, 1.6), col: '#8adfc0' }));
  later(2.0, () => {
    if (e.hp <= 0) return;
    e.pos.x = x; e.pos.z = z; e.under = false;
    tween(0.3, (k) => { e.root.scale.setScalar(base * (0.05 + k * 0.95)); e.root.position.y = -1.5 * (1 - k); }, () => { burst(e.pos.clone().setY(0.6), '#8adfc0', 50, 8, 1.3); if (e.hp > 0) dizzy(e, 2.6); });
  });
}
let gulped = null;
function gobblerGulp(e) {
  e.face(player.pos.x, player.pos.z); e.state = 'slam';
  const dir = Math.atan2(player.pos.x - e.pos.x, player.pos.z - e.pos.z), x = e.pos.x + Math.sin(dir) * 3.5, z = e.pos.z + Math.cos(dir) * 3.5;
  bossSay(e, 'Open wiiide!');
  hazard({ x, z, R: 3.4, dur: 1.2, dmg: 0, col: '#ff7aa8' });
  e.play('Spellcasting', { once: true, fade: 0.1 });
  later(1.2, () => {
    if (e.hp <= 0 || player.dead || gulped) return;
    if (Math.hypot(player.pos.x - x, player.pos.z - z) > 3.4 || dodging()) { later(0.3, () => { if (e.hp > 0 && e.state === 'slam') { e.state = 'chase'; e.play('Idle_Combat'); } }); return; }
    // gulp!
    gulped = { e, taps: 0, until: now + 6, hurtAt: now + 0.8 };
    player.root.visible = false; moveTarget = null; cancelTask();
    sfx('slam'); toast('You got swallowed! Mash attack to wriggle out!', ICONS.star, true);
  });
}
function gulpTick() {
  if (!gulped) return;
  const g = gulped, e = g.e;
  player.pos.set(e.pos.x, 0, e.pos.z);
  if (rng() < 0.3) burst(e.pos.clone().setY(e.T.scale * 1.2), '#ff9ac0', 3, 3, 0.6);
  if (now > g.hurtAt) { g.hurtAt = now + 0.8; hurtPlayer(bossDmg(e, 0.35)); }
  if (player.dead || e.hp <= 0 || g.taps >= 8 || now > g.until) spitOut();
}
function wriggle() {
  if (!gulped) return false;
  gulped.taps++; floatText(gulped.e.pos.clone().setY(gulped.e.T.scale * 2), gulped.taps >= 8 ? 'Free!' : `Wriggle! ${gulped.taps}/8`, 'gain');
  if (gulped.e.hp > 0) hurtEnemy(gulped.e, Math.max(1, Math.round(heroDamage() * 0.6)));
  return true;
}
function spitOut() {
  const e = gulped.e; gulped = null;
  player.root.visible = true;
  const a = e.root.rotation.y; player.pos.set(e.pos.x + Math.sin(a) * 6, 0, e.pos.z + Math.cos(a) * 6); collide(player.pos);
  burst(player.pos.clone().setY(1), '#ff9ac0', 40, 7, 1.2);
  if (e.hp > 0) { bossSay(e, 'BLEUGH! You taste like armour!'); dizzy(e, 3.2); }
}
Object.assign(PHASE_LINES, {
  boss_mire: ['My pretties! Up from the mud!', 'Bubble, bubble, YOU\'RE in trouble!'],
  boss_sogg: ['A hundred years I waited! CHARGE!', 'The tide is coming IN!'],
  boss_gobbler: ['*gurgle* Hide-and-seek!', '*SLURP* Still hungry!'],
  boss_goon: ['*sniiiff* You are making by dose ruddy!', '*SNORT* I CAN\'T BREATHE AND I\'M FURIOUS!'],
});
Object.assign(PHASE_SETUP, {
  boss_mire: (e, ph) => { if (ph === 2) for (let i = 0; i < 2; i++) { const a = i * 3.14 + rng(); bossAdd(e, 'bog_slime', e.pos.x + Math.cos(a) * 5, e.pos.z + Math.sin(a) * 5); } },
  boss_gobbler: (e, ph) => { if (ph === 3) for (let i = 0; i < 2; i++) { const a = i * 3.14 + rng(); bossAdd(e, 'mud_gloop', e.pos.x + Math.cos(a) * 7, e.pos.z + Math.sin(a) * 7); } },
});
Object.assign(PHASE_SETUP, {
  boss_goon: (e, ph) => { if (ph === 3) for (let i = 0; i < 2; i++) { const a = i * 3.14 + rng(); bossAdd(e, 'bog_slime', e.pos.x + Math.cos(a) * 6, e.pos.z + Math.sin(a) * 6); } },
});
Object.assign(BOSS_AI, {
  boss_goon(e, toP) {
    e.flyN = (e.flyN || 0) + 1; const ph = e.phase || 1;
    if (ph >= 3 && e.flyN % 3 === 0) { goonFlop(e); return true; }
    if (e.flyN % 3 === 1 || toP > 7) { goonSneeze(e); return true; }
    if (ph >= 2 && e.flyN % 3 === 2) { goonDrips(e); return true; }
    return false;
  },
  boss_mire(e) { e.flyN = (e.flyN || 0) + 1; if ((e.phase || 1) >= 3 && e.flyN % 2 === 0) { mireHex(e); return true; } return false; },
  boss_sogg(e, toP) {
    e.flyN = (e.flyN || 0) + 1; const ph = e.phase || 1;
    if (ph >= 2 && (e.flyN % 3 === 1 || toP > 6)) { soggCharge(e); return true; }
    if (ph >= 3 && e.flyN % 3 === 2) { soggRings(e); return true; }
    return false;
  },
  boss_gobbler(e, toP) {
    e.flyN = (e.flyN || 0) + 1; const ph = e.phase || 1;
    if (ph >= 3 && e.flyN % 3 === 0) { gobblerGulp(e); return true; }
    if (ph >= 2 && e.flyN % 3 === 1) { gobblerDive(e); return true; }
    if (e.flyN % 2 === 0 || toP > 5) { tongueLash(e); return true; }
    if (rng() < 0.4) { mudSpit(e); return true; }
    return false;
  },
});

// ---------- Lantern Night ----------
// Five lantern posts stand dark around the marsh. Walk up to each to light it; every flame wakes mud gloops.
const lanterns = [];
function makeLanterns() {
  if (lanterns.length) return;
  const L = LANDS.marsh, Z = L.zones, V = L.village;
  const spots = [[V.x - 14, V.z - 14], [Z.mire.x + 18, Z.mire.z + 16], [Z.ruins.x - 18, Z.ruins.z + 16], [Z.gobbler.x - 12, Z.gobbler.z + 18], [L.pond.x - 4, L.pond.z + 12]];
  for (const [x0, z0] of spots) {
    let x = x0, z = z0;
    for (let t = 0; t < 20 && !isFree(x, z, 1.2); t++) { x = x0 + (rng() - 0.5) * 6; z = z0 + (rng() - 0.5) * 6; }
    const g = new THREE.Group(); g.position.set(x, 0, z);
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.16, 3, 8)); post.position.y = 1.5; registerMesh(post, toon('#5a3a22')); g.add(post);
    const arm = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.12, 0.12)); arm.position.set(0.4, 2.9, 0); registerMesh(arm, toon('#5a3a22')); g.add(arm);
    const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.38, 14, 10)); lamp.position.set(0.8, 2.45, 0); registerMesh(lamp, toon('#6a6a5a')); g.add(lamp);
    const glow = new THREE.Mesh(new THREE.CircleGeometry(3, 28), new THREE.MeshBasicMaterial({ color: '#ffcf6a', transparent: true, opacity: 0, depthWrite: false, fog: false }));
    glow.rotation.x = -Math.PI / 2; glow.position.y = 0.12; glow.layers.set(1); g.add(glow);
    addInk(g); scene.add(g); colliders.push({ x, z, r: 0.4 });
    lanterns.push({ g, lamp, glow, x, z, lit: false });
  }
}
function startLanternNight() {
  makeLanterns();
  for (const l of lanterns) setLantern(l, false);
  if (S.quests.st_lantern) { S.quests.st_lantern.lit = []; S.quests.st_lantern.lanterns = 0; }
  toast('Lantern Night! Light the five lantern posts around the marsh. Watch out for mud gloops!', ICONS.star, true);
}
function setLantern(l, on) {
  l.lit = on;
  l.lamp.userData.mats.toon.color.set(on ? '#ffd23f' : '#6a6a5a'); l.lamp.userData.mats.std.color.set(on ? '#ffd23f' : '#6a6a5a');
  for (const m of [l.lamp.userData.mats.toon, l.lamp.userData.mats.std]) if (m.emissive) m.emissive.set(on ? '#a86a00' : '#000000');
  l.glow.material.opacity = on ? 0.3 : 0;
}
function lanternTick(dt) {
  const st = S.quests.st_lantern;
  if (!st || where !== 'marsh' || !player || player.dead) { document.body.classList.remove('lanternnight'); return; }
  const active = st.state === 'active';
  document.body.classList.toggle('lanternnight', active && (st.lanterns || 0) < 5);
  if (!lanterns.length) { if (st.state === 'todo') return; makeLanterns(); lanterns.forEach((l, i) => setLantern(l, st.state === 'done' || (st.lanterns || 0) >= 5 || (st.lit || []).includes(i))); }
  for (const l of lanterns) {
    if (l.lit) { if (rng() < dt * 3) burst(new THREE.Vector3(l.x + 0.8, 2.6, l.z), '#ffcf6a', 2, 1.5, 0.6); continue; }
    if (!active) continue;
    if (Math.hypot(player.pos.x - l.x, player.pos.z - l.z) < 2.4) {
      setLantern(l, true); st.lanterns = (st.lanterns || 0) + 1; st.lit = [...(st.lit || []), lanterns.indexOf(l)]; sfx('win');
      burst(new THREE.Vector3(l.x + 0.8, 2.5, l.z), '#ffd23f', 40, 6, 1.2);
      toast(`Lantern lit! ${st.lanterns} of 5.`, ICONS.star);
      for (let i = 0; i < 2; i++) { const a = rng() * 6.28, m = spawnEnemy('mud_gloop', l.x + Math.cos(a) * 6, l.z + Math.sin(a) * 6); m.temp = true; m.state = 'chase'; burst(m.pos.clone().setY(0.5), '#9a7a52', 20, 4); }
      if (st.lanterns >= 5) toast('All five lanterns are lit! Go back to Mayor Croakley.', ICONS.star, true);
      refreshUI(); save();
    }
  }
}

// ---------- Light or Dark: the path choice ----------
const PATHS = {
  vampire: { name: 'Vampire', icon: 'fang', blurb: 'Take in the dark half. +12% damage, +6% speed, and you heal twice as fast. Little fangs, bat wings and a high dark collar (keep any eye colour you like).' },
  angel: { name: 'Angel', icon: 'halo', blurb: 'Take in the light half. +15% defense. A soft glowing halo and little feathered wings.' },
  human: { name: 'Human', icon: 'human', blurb: 'Touch neither. +15% max health. The villagers will call you "the stubborn one".' },
};
const PATH_UNDO = 5000;
// paths and gadgets both nudge your stats; Sunsteel burns 15% hotter in daylight
const sunBoost = () => (W().sun && env.preset !== 'night' && (where === 'out' || LANDS[where]) ? 1.15 : 1);
const pathDmg = () => (S.path === 'vampire' ? 1.12 : 1) * gadgetMult('dmg') * sunBoost();
const pathSpeed = () => (S.path === 'vampire' ? 1.06 : 1) * gadgetMult('speed') * (1 + perkSum({ swift: 0.08, unbound: 0.12 }));
const pathDef = () => (S.path === 'angel' ? 1.15 : 1) * gadgetMult('def');
const pathHp = () => (S.path === 'human' ? 1.15 : 1) * gadgetMult('hp');
function openPathChoice(npc) {
  const d = $('dialog'); talking = npc || null;
  d.innerHTML = `<h3>The Marsh Wardstone</h3><p>The two halves hum in your hands. One is black as a moonless bog, one is white as a lily. A whisper rises from the dark half: <i>"He chose dark too, once. Long ago, when he was only a man..."</i></p>
    <div class="paths">${Object.entries(PATHS).map(([k, P]) => `<button class="pathpick" data-path="${k}"><img src="${ICONS[P.icon]}" alt=""><b>${P.name}</b><span>${P.blurb}</span></button>`).join('')}</div>
    <p class="hint">Old Fenwick in Jerry Valley can undo your choice later for ${fmt(PATH_UNDO)} coins.</p><div class="row"><button id="pthink">Let me think</button></div>`;
  d.querySelectorAll('[data-path]').forEach((b) => { b.onclick = () => choosePath(b.dataset.path); });
  $('pthink').onclick = closeDialog;
  showDialog(d);
}
function choosePath(k) {
  S.path = k; S.repick = false; closeDialog();
  const st = S.quests.st_choice; if (st && st.state === 'active') st.choice = 1;
  const P = PATHS[k];
  burst(player.pos.clone().setY(2), k === 'vampire' ? '#c8243a' : k === 'angel' ? '#fff2a0' : '#9fd8ff', 90, 8, 1.6); sfx('win');
  const el = $('banner'); el.textContent = `You are now: ${P.name}!`; el.classList.remove('show'); void el.offsetWidth; el.classList.add('show');
  if (k === 'vampire') queueLetter('path_vampire');
  rebuildHero(); refreshUI(); save();
}
// fangs, red eyes and a halo: built on the hero (and on other players) from their path
// Vampires get a tall dark collar and a faint crimson mist.
function vampDecor(a) {
  let head = null, chest = null;
  a.root.traverse((o) => { if (o.isBone && o.name === 'head') head = o; if (o.isBone && o.name === 'chest') chest = o; });
  const outer = toon('#2a1830'), inner = toon('#8a1424', { emissive: '#2a0006' });
  for (const m of [outer, inner]) for (const k of ['std', 'toon']) m[k].side = THREE.DoubleSide;
  // v67.9 (Callum): no wings on vampires
  a.pathDecor.mist = true;
  if (head && a.headInfo) {
    // a high collar that flares up behind the jaw
    const H = a.headInfo, y = H.box.min.y + 0.02;
    const col = new THREE.Mesh(new THREE.CylinderGeometry(0.47, 0.3, 0.4, 20, 1, true, Math.PI * 0.42, Math.PI * 1.16)); registerMesh(col, outer);
    col.position.set(0, y + 0.08, -0.04); col.rotation.x = -0.12; head.add(col); a.pathDecor.push(col);
    const lin = new THREE.Mesh(new THREE.CylinderGeometry(0.44, 0.28, 0.38, 20, 1, true, Math.PI * 0.44, Math.PI * 1.12)); registerMesh(lin, inner);
    lin.position.copy(col.position); lin.rotation.copy(col.rotation); head.add(lin); a.pathDecor.push(lin);
  }
  for (const o of a.pathDecor) addInk(o);
}
function pathDecor(a, path) {
  if (a.pathDecor) { for (const o of a.pathDecor) o.removeFromParent(); }
  a.pathDecor = [];
  if (path === 'vampire') { vampDecor(a); return; }
  if (path !== 'angel') return;
  let head = null, chest = null;
  a.root.traverse((o) => { if (o.isBone && o.name === 'head') head = o; if (o.isBone && o.name === 'chest') chest = o; });
  const H = a.headInfo, hy = H ? H.box.max.y + 0.32 : 1.4;
  const gold = toon('#ffe27a', { emissive: '#8a6a10' });
  if (head) { const halo = new THREE.Mesh(new THREE.TorusGeometry(0.42, 0.07, 10, 32)); registerMesh(halo, gold); halo.rotation.x = Math.PI / 2; halo.position.y = hy; head.add(halo); a.pathDecor.push(halo); }
  for (const o of a.pathDecor) addInk(o);
}
const pathLook = (L, path) => (path === 'vampire' ? { ...L, mouth: 'fang' } : L); // vampires keep whatever eye colour they chose
function wingTick() {
  // vampires trail a faint crimson mist (no wings since v67.9)
  if (player && player.pathDecor && player.pathDecor.mist && rng() < 0.03) burst(player.pos.clone().setY(0.4 + rng()), '#b0203a', 1, 0.8);
}
// Sir Soggington dries out in Lilypad Landing once he's beaten, and drills the tadpoles.
let soggFriend = null;
function makeSoggFriend() {
  if (soggFriend || !S.soggFree) return;
  const V = LANDS.marsh.village;
  soggFriend = { id: 'sogg_pal', name: 'Sir Soggington (drying off)', model: 'knight', x: V.x + 3, z: V.z - 6, hide: [], tint: '#9ab0a0', inside: 'marsh',
    look: { skin: 'blue', eyes: 'grey', eyeStyle: 'sleepy', mouth: 'smile', hair: 'none', beard: 'full', hairCol: 'green', hat: true },
    lines: ['A hundred years under the bog! My socks will never be the same.', 'That witch woke me up and pointed me at you. I am terribly sorry. I was very damp and confused.', 'The Wardstone went down the Gobbler\'s gullet the night it cracked. I saw it with my own soggy eyes.', 'Keep your shield up and your boots dry, young hero. Mostly the boots.'] };
  soggFriend = makeNpc(soggFriend);
}

// ===================== Chapter 4: Brassbolt Sands =====================
// The Sphinx Engine asks three riddles. Wrong answers wake its clockwork guards.
const RIDDLES = [
  ['I have hands but cannot clap, a face but cannot smile. What am I?', ['A clock', 'A statue', 'A scarecrow'], 0],
  ['The more you take, the more you leave behind. What are they?', ['Coins', 'Footsteps', 'Biscuits'], 1],
  ['What has teeth but never bites?', ['A gear', 'A dragon', 'A goose'], 0],
  ['What gets wetter the more it dries?', ['The sea', 'A towel', 'A sandcastle'], 1],
  ['I am full of holes but I still hold water. What am I?', ['A bucket', 'A sponge', 'A cloud'], 1],
  ['What can run but never walks, has a mouth but never talks?', ['A river', 'A rumour', 'A clockwork dog'], 0],
  ['The poor have it, the rich need it, and if you eat it you die. What is it?', ['Gold', 'Nothing', 'Sand'], 1],
  ['What goes up but never comes down?', ['A kite', 'Your age', 'The Colossus'], 1],
];
const riddleGuards = [];
function openRiddle(npc) {
  for (let k = riddleGuards.length - 1; k >= 0; k--) if (!enemies.includes(riddleGuards[k]) || riddleGuards[k].state === 'dead') riddleGuards.splice(k, 1);
  talking = npc;
  const st = S.quests.st_sphinx, d = $('dialog');
  const say = (text, btns) => {
    d.innerHTML = '<h3></h3><p></p><div class="row"></div>';
    d.querySelector('h3').textContent = npc.name; d.querySelector('p').textContent = text;
    for (const [label, cls, fn] of btns) { const b = document.createElement('button'); b.textContent = label; if (cls) b.className = cls; b.onclick = fn; d.querySelector('.row').appendChild(b); }
    showDialog(d, { talky: true });
  };
  if (!st || st.state !== 'active') {
    say(st && st.state === 'done' ? 'Click, whirr. Riddler recognised. You may pass, clever one.' : 'Click, whirr. The Sphinx Engine is not taking questions today. Come back with Professor Tinkerwell\'s permission.', [['Goodbye', '', closeDialog]]);
    return;
  }
  if ((st.riddles || 0) >= 3) { say('Three riddles answered! The desert Wardstone was carried to the Colossus. It beats in its chest. Go and tell the Professor.', [['Goodbye', '', closeDialog]]); return; }
  if (riddleGuards.some((m) => m.state !== 'dead' && enemies.includes(m))) { say('Intruder alarm still on! Beat my guards first.', [['Goodbye', '', closeDialog]]); return; }
  const used = st.used || [], pool = RIDDLES.map((r, i) => i).filter((i) => !used.includes(i));
  if (st.cur == null || !pool.includes(st.cur)) st.cur = pool[Math.floor(rng() * pool.length)];
  const i = st.cur, [q, opts, right] = RIDDLES[i];
  say(`Riddle ${(st.riddles || 0) + 1} of 3. ${q}`, opts.map((o, k) => [o, 'primary', () => {
    st.used = [...used, i]; st.cur = null;
    if (k === right) {
      st.riddles = (st.riddles || 0) + 1; sfx('win'); burst(npc.actor.pos.clone().setY(3), '#7fe8ff', 40, 6, 1.2);
      toast(`Correct! ${st.riddles} of 3 riddles.`, ICONS.sphinx_coin);
      if (st.riddles >= 3) { addItem('sphinx_coin'); toast('The Sphinx Engine gives you a Sphinx coin!', ICONS.sphinx_coin, true); }
      save(); refreshUI(); openRiddle(npc);
    } else {
      sfx('slam'); closeDialog();
      toast('Wrong! Intruder alarm! (Beat the guards, then try another riddle.)', ICONS.dark_omen, true);
      for (let j = 0; j < 2; j++) { const a = rng() * 6.28, m = spawnEnemy(j ? 'clock_conjurer' : 'clock_soldier', npc.actor.pos.x + Math.cos(a) * 6, npc.actor.pos.z + 4 + Math.sin(a) * 4); m.temp = true; m.state = 'chase'; riddleGuards.push(m); burst(m.pos.clone().setY(1), '#ffd27a', 30, 5, 1.2); }
      if (st.used.length >= RIDDLES.length) st.used = [];
      save();
    }
  }]));
}

// The sandstorm: four caravan crates lie scattered in the dust. Dust bats swoop when you grab one.
const crates = [];
function makeCrates() {
  if (crates.length) return;
  const L = LANDS.sands, Z = L.zones, V = L.village;
  const spots = [[V.x - 22, V.z - 12], [Z.sphinx.x + 14, Z.sphinx.z + 16], [Z.workshop.x - 14, Z.workshop.z + 14], [V.x + 24, V.z - 20]];
  for (const [x0, z0] of spots) {
    let x = x0, z = z0;
    for (let t = 0; t < 20 && !isFree(x, z, 1.2); t++) { x = x0 + (rng() - 0.5) * 6; z = z0 + (rng() - 0.5) * 6; }
    const g = new THREE.Group(); g.position.set(x, 0, z);
    const box = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.9, 1.1)); box.position.y = 0.45; box.rotation.y = rng() * 3; registerMesh(box, toon('#c8884a')); g.add(box);
    const band = new THREE.Mesh(new THREE.BoxGeometry(1.14, 0.16, 1.14)); band.position.y = 0.45; band.rotation.y = box.rotation.y; registerMesh(band, toon('#6a3a1a')); g.add(band);
    const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.25, 0.25, 14, 10, 1, true), new THREE.MeshBasicMaterial({ color: '#ffe27a', transparent: true, opacity: 0.35, depthWrite: false, fog: false, side: THREE.DoubleSide }));
    beam.position.y = 7; beam.layers.set(1); g.add(beam);
    addInk(g); scene.add(g);
    crates.push({ g, x, z, got: false });
  }
}
function startSandstorm() {
  makeCrates();
  for (const c of crates) { c.got = false; c.g.visible = true; }
  if (S.quests.st_storm) { S.quests.st_storm.got = []; S.quests.st_storm.crates = 0; }
  toast('Sandstorm! Find the four lost caravan crates. Follow the golden beams!', ICONS.crate, true);
}
let storm = null;
function makeStorm() {
  const N = 300, geo = new THREE.BufferGeometry(), p = new Float32Array(N * 3);
  for (let i = 0; i < N; i++) { p[i * 3] = (Math.random() - 0.5) * 70; p[i * 3 + 1] = Math.random() * 12; p[i * 3 + 2] = (Math.random() - 0.5) * 70; }
  geo.setAttribute('position', new THREE.BufferAttribute(p, 3));
  const pts = new THREE.Points(geo, new THREE.PointsMaterial({ color: '#e8c890', size: 0.3, transparent: true, opacity: 0.8, depthWrite: false, fog: false }));
  pts.frustumCulled = false; pts.layers.set(1); scene.add(pts);
  return pts;
}
function stormTick(dt) {
  const st = S.quests.st_storm;
  const on = !!st && st.state === 'active' && where === 'sands' && (st.crates || 0) < 4 && !player.dead;
  document.body.classList.toggle('sandstorm', on);
  if (on && !storm) storm = makeStorm();
  if (storm) {
    storm.visible = on;
    if (on) {
      const a = storm.geometry.attributes.position;
      for (let i = 0; i < a.count; i++) { let x = a.getX(i) + dt * (14 + (i % 7)); if (x > 35) x -= 70; a.setX(i, x); a.setY(i, (a.getY(i) + Math.sin(now * 2 + i) * dt * 0.6 + 12) % 12); }
      a.needsUpdate = true; storm.position.set(player.pos.x, 0, player.pos.z);
    }
  }
  if (!st || where !== 'sands') return;
  if (!crates.length) { if (st.state !== 'active') return; makeCrates(); crates.forEach((c, i) => { c.got = (st.got || []).includes(i); }); }
  for (const c of crates) {
    c.g.visible = st.state === 'active' && !c.got && (st.crates || 0) < 4;
    if (!c.g.visible) continue;
    c.g.children[2].material.opacity = 0.25 + Math.sin(now * 3) * 0.1;
    if (Math.hypot(player.pos.x - c.x, player.pos.z - c.z) < 2.2) {
      c.got = true; st.crates = (st.crates || 0) + 1; st.got = [...(st.got || []), crates.indexOf(c)]; sfx('coin');
      burst(new THREE.Vector3(c.x, 1, c.z), '#ffe27a', 40, 6, 1.2);
      toast(`Crate found! ${st.crates} of 4.`, ICONS.crate);
      for (let i = 0; i < 2; i++) { const a = rng() * 6.28, m = spawnEnemy(i ? 'sand_gloop' : 'dust_bat', c.x + Math.cos(a) * 7, c.z + Math.sin(a) * 7); m.temp = true; m.state = 'chase'; }
      if (st.crates >= 4) toast('All four crates! Take them back to Professor Tinkerwell.', ICONS.crate, true);
      refreshUI(); save();
    }
  }
}

// After the Colossus falls, the Dark King's Floating Castle rises over the northern dunes.
function castleTick(dt) {
  const fc = SANDS_FX.castle; if (!fc) return;
  const col = S.quests.st_colossus, cq = S.quests.st_castle;
  const risen = !!col && (col.state === 'done' || (col.state === 'active' && questReady('st_colossus')));
  fc.visible = risen && where === 'sands';
  if (!fc.visible) return;
  fc.position.y = 15 + Math.sin(now * 0.6) * 1.2; fc.rotation.y += dt * 0.05;
  if (rng() < dt * 4) burst(fc.position.clone().add(new THREE.Vector3((rng() - 0.5) * 20, -6, (rng() - 0.5) * 20)), '#c85aff', 4, 3, 1);
  if (cq && cq.state === 'active' && !cq.castle) {
    const P = LANDS.sands.lookout;
    if (Math.hypot(player.pos.x - P.x, player.pos.z - P.z) < 6) {
      cq.castle = 1; sfx('bossintro'); save(); refreshUI();
      toast('The Floating Castle! Purple lights flicker in its towers...', ICONS.dark_omen, true);
      camMoment = { t: 0, dur: 4.5, target: fc.position };
      later(4.8, () => queueLetter('st_castle'));
    }
  }
}

// Sir Percival Pompington, in Professor Tinkerwell's stolen battle-suit.
ENEMY_TYPES.boss_pomp.look = { skin: 'porcelain', eyes: 'blue', eyeStyle: 'sleepy', mouth: 'grin', hair: 'swept', hairCol: 'blonde', head: 'big', beard: 'none' };
function rocketDash(e) {
  e.face(player.pos.x, player.pos.z); e.state = 'slam';
  const dir = Math.atan2(player.pos.x - e.pos.x, player.pos.z - e.pos.z), len = 16, sx = e.pos.x, sz = e.pos.z;
  bossSay(e, 'Rocket boots, ENGAGE!');
  hazard({ x: sx, z: sz, R: len, dir: dir + Math.PI, half: 0.15, dur: 0.9, dmg: bossDmg(e, 1.5), col: '#ffb347' });
  e.play('Running_A', { fade: 0.1 });
  later(0.9, () => tween(0.35, (k) => { if (e.hp <= 0) return; const [x, z] = nearHome(e, sx + Math.sin(dir) * len * k, sz + Math.cos(dir) * len * k); e.pos.x = x; e.pos.z = z; burst(e.pos.clone().setY(1), '#ff8a3a', 4, 3, 0.5); },
    () => { if (e.hp > 0) { if (rng() < 0.5) bossSay(e, 'Whoops! Who designed these brakes?!'); dizzy(e, 1.8); } }));
}
function missileVolley(e) {
  e.play('Spellcast_Shoot', { once: true, fade: 0.1, onFinish: () => e.play('Idle_Combat') });
  bossSay(e, rng() < 0.5 ? 'Behold! Pompington Patented Pop-Rockets!' : 'Fire ze fireworks!');
  const n = e.phase >= 3 ? 7 : 5;
  for (let i = 0; i < n; i++) later(0.15 + i * 0.22, () => {
    if (e.hp <= 0 || player.dead) return;
    const a = rng() * 6.28, r = i === 0 ? 0 : 2 + rng() * 4, x = player.pos.x + Math.cos(a) * r, z = player.pos.z + Math.sin(a) * r;
    burst(new THREE.Vector3(e.pos.x, 4, e.pos.z), '#ffcf6a', 6, 4, 0.6);
    hazard({ x, z, R: 2.1, dur: 1.0, dmg: bossDmg(e, 1.0), col: '#ff8a3a' });
  });
}
function gloryBeam(e) {
  e.state = 'slam'; e.play('Spellcasting', { once: true, fade: 0.1 });
  bossSay(e, 'Witness my GLORY BEAM!');
  const base = Math.atan2(player.pos.x - e.pos.x, player.pos.z - e.pos.z);
  for (let i = 0; i < 4; i++) later(i * 0.45, () => { if (e.hp > 0) hazard({ x: e.pos.x, z: e.pos.z, R: 14, dir: base + Math.PI + i * (Math.PI / 2), half: 0.32, dur: 1.0, dmg: bossDmg(e, 1.4), col: '#fff27a' }); });
  later(2.6, () => { if (e.hp > 0 && e.state === 'slam') { e.state = 'chase'; e.play('Idle_Combat'); } });
}

// The Brassbolt Colossus: fist slams leave its gear exposed, knee lasers sweep the plaza
// (jump them, or short it out on a glowing pressure plate), and in the end its core opens.
function colossusFist(e) {
  e.face(player.pos.x, player.pos.z); e.state = 'slam';
  e.play('2H_Melee_Attack_Chop', { once: true, fade: 0.1 });
  const x = player.pos.x, z = player.pos.z;
  hazard({ x, z, R: 3.8, dur: 1.3, dmg: bossDmg(e, 1.5), col: '#ffb347' });
  later(1.3, () => {
    if (e.hp <= 0) return;
    burst(new THREE.Vector3(x, 0.5, z), '#e8c890', 50, 8, 1.4); sfx('slam');
    // the fist sticks in the sand: the elbow gear pops loose
    bossSay(e, 'CLUNK. FIST. STUCK.');
    weakGear(e, true); dizzy(e, 3.2);
    later(3.2, () => weakGear(e, false));
  });
}
function weakGear(e, on) {
  if (!e.gearFx) {
    const g = new THREE.Mesh(new THREE.TorusGeometry(0.5, 0.18, 8, 12), new THREE.MeshBasicMaterial({ color: '#ffe27a', fog: false }));
    g.layers.set(1); scene.add(g); e.gearFx = g;
  }
  e.gearFx.visible = on;
}
function kneeLaser(e) {
  e.state = 'slam'; e.play('Spellcasting', { once: true, fade: 0.1 });
  bossSay(e, 'KNEE. LASER. CHARGING.');
  toast('Its knees are glowing! Jump the laser (Space) or stand on a glowing plate!', ICONS.star);
  const x = e.pos.x, z = e.pos.z, dmg = bossDmg(e, 1.4);
  bfxShare('ring', e, { x: r2(x), z: r2(z), ...hitMsg(dmg, true) });
  laserRing(e, x, z, dmg);
  later(3, () => { if (e.hp > 0 && e.state === 'slam') { e.state = 'chase'; e.play('Idle_Combat'); } });
}
// the expanding knee-laser ring: jump over it
function laserRing(e, x, z, dmg) {
  const ring = new THREE.Mesh(new THREE.RingGeometry(0.92, 1, 64), new THREE.MeshBasicMaterial({ color: '#ff3a5a', transparent: true, opacity: 0.9, depthWrite: false, fog: false, side: THREE.DoubleSide }));
  ring.rotation.x = -Math.PI / 2; ring.position.set(x, 0.6, z); ring.layers.set(1); ring.visible = false; scene.add(ring);
  let hit = false;
  later(1.1, () => tween(1.7, (k) => {
    if (e.hp <= 0) { ring.visible = false; return; }
    const r = 2 + k * 22; ring.visible = true; ring.scale.setScalar(r);
    const d = Math.hypot(player.pos.x - x, player.pos.z - z);
    if (!hit && Math.abs(d - r) < 0.9 && player.pos.y < 0.7 && !player.dead && where === e.inside) { hit = true; hurtPlayer(dmg); floatText(player.pos.clone().setY(4), 'Zapped! Jump next time!', 'miss'); }
  }, () => scene.remove(ring)));
}
function makePlates(e) {
  e.plates = [];
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2 + 0.5, x = e.home.x + Math.cos(a) * 9, z = e.home.y + Math.sin(a) * 9;
    const m = new THREE.Mesh(new THREE.CylinderGeometry(1.3, 1.4, 0.18, 20)); m.position.set(x, 0.09, z); registerMesh(m, toon('#7fe8ff', { emissive: '#2a8ab0' })); scene.add(m);
    e.plates.push({ m, x, z, readyAt: 0 });
  }
}
function colossusTick(dt) {
  const e = enemies.find((q) => q.type === 'boss_colossus' && q.hp > 0 && q.state !== 'idle');
  if (!e) return;
  if (e.gearFx && e.gearFx.visible) { e.gearFx.position.copy(e.pos).setY((e.T.scale || 5) * 1.5); e.gearFx.rotation.z += dt * 4; e.gearFx.lookAt(camera.position); }
  if (e.core) { e.core.position.copy(e.pos).setY((e.T.scale || 5) * 1.25); e.core.scale.setScalar(1 + Math.sin(now * 6) * 0.12); }
  for (const p of e.plates || []) {
    const ready = now >= p.readyAt;
    for (const m of [p.m.userData.mats.toon, p.m.userData.mats.std]) { m.color.set(ready ? '#7fe8ff' : '#6a5a4a'); if (m.emissive) m.emissive.set(ready ? '#2a8ab0' : '#000000'); }
    if (ready && !player.air && Math.hypot(player.pos.x - p.x, player.pos.z - p.z) < 1.5) {
      p.readyAt = now + 16; sfx('special');
      burst(new THREE.Vector3(p.x, 0.6, p.z), '#7fe8ff', 50, 7, 1.3);
      bossSay(e, 'BZZT. SHORT. CIRCUIT.'); weakGear(e, true); dizzy(e, 3.5); later(3.5, () => weakGear(e, false));
    }
  }
}
function sandsCleanup(e) {
  for (const p of e.plates || []) scene.remove(p.m);
  e.plates = null;
  if (e.core) { scene.remove(e.core); e.core = null; }
  e.coreOpen = false;
  if (e.gearFx) e.gearFx.visible = false;
}
Object.assign(PHASE_LINES, {
  boss_pomp: ['Overdrive! Let us see you handle THIS!', 'Maximum GLORY! Maximum SHINE!'],
  boss_colossus: ['PLATING. DAMAGED. ENGAGING. LASERS.', 'CORE. EXPOSED. THIS. IS. FINE.'],
});
Object.assign(PHASE_SETUP, {
  boss_pomp: (e, ph) => { if (ph === 2) for (let i = 0; i < 2; i++) { const a = i * 3.14 + rng(); bossAdd(e, 'clock_soldier', e.pos.x + Math.cos(a) * 5, e.pos.z + Math.sin(a) * 5); } },
  boss_colossus: (e, ph) => {
    if (ph === 2) makePlates(e);
    if (ph === 3) {
      e.coreOpen = true;
      const c = new THREE.Mesh(new THREE.SphereGeometry(0.9, 18, 14), new THREE.MeshBasicMaterial({ color: '#7fe8ff', fog: false })); c.layers.set(1); scene.add(c); e.core = c;
      for (let i = 0; i < 2; i++) { const a = i * 3.14 + rng(); bossAdd(e, i ? 'clock_conjurer' : 'clock_soldier', e.pos.x + Math.cos(a) * 7, e.pos.z + Math.sin(a) * 7); }
    }
  },
});
Object.assign(BOSS_AI, {
  boss_pomp(e, toP) {
    e.flyN = (e.flyN || 0) + 1; const ph = e.phase || 1;
    if (ph >= 3 && e.flyN % 3 === 0) { gloryBeam(e); return true; }
    if (ph >= 2 && e.flyN % 3 === 1) { missileVolley(e); return true; }
    if (toP > 7 || e.flyN % 4 === 2) { rocketDash(e); return true; }
    return false;
  },
  boss_colossus(e, toP) {
    e.flyN = (e.flyN || 0) + 1; const ph = e.phase || 1;
    if (ph >= 2 && e.flyN % 3 === 0) { kneeLaser(e); return true; }
    if (e.flyN % 2 === 1 || toP > 5) { colossusFist(e); return true; }
    return false;
  },
});
// Pompington, beaten and sorry, polishes pots at Oasis Rest.
let pompFriend = null;
function makePompFriend() {
  if (pompFriend || !S.pompFree) return;
  const V = LANDS.sands.village;
  pompFriend = makeNpc({ id: 'pomp_pal', name: 'Sir Percival Pompington (sorry)', model: 'knight', x: V.x + 4, z: V.z - 6, hide: ['Knight_Helmet'], tint: '#ffe28a', inside: 'sands',
    look: { ...ENEMY_TYPES.boss_pomp.look, mouth: 'calm', eyeStyle: 'sleepy' },
    lines: ['I am polishing these pots to say sorry. They have never been shinier. Neither have I, frankly.', 'The Dark King said I would be the most famous knight in history. Then he called me "the shiny one" and stopped writing back.', 'I may have taken credit for one or two of your victories. Or six. I have written you a very long apology. It is mostly about me.', 'If you see the Floating Castle, do mind the moat. It is made of clouds. Nobody can swim in clouds.'] });
}
// Your path changes how Brassbolt greets you
function pathArrive() {
  if (where !== 'sands' || !S.path || (S.pathGift || {})[S.path]) return;
  S.pathGift = { ...(S.pathGift || {}), [S.path]: 1 };
  if (S.path === 'vampire') queueLetter('path_vamp_recruit');
  if (S.path === 'angel') queueLetter('vision_angel');
  if (S.path === 'human') later(1.5, () => {
    if (!S.owned.includes('g_heart')) S.owned.push('g_heart');
    toast('Professor Tinkerwell gave you a Clockwork heart gadget! (Stubborn humans need all the help they can get.) Equip it from your bag.', ICONS.gadget, true);
    save();
  });
  save();
}

// The miniboss's big move: a red circle grows on the ground, then BOOM. Jump or get out!
const slamGeo = new THREE.CircleGeometry(1, 40);
function bossSlam(e) {
  const R = e.T.slam;
  bfxShare('slam', e);
  e.state = 'slam';
  const m = new THREE.Mesh(slamGeo, new THREE.MeshBasicMaterial({ color: '#ff3b2f', transparent: true, opacity: 0.35, depthWrite: false, fog: false }));
  m.rotation.x = -Math.PI / 2; m.position.set(e.pos.x, 0.12, e.pos.z); m.layers.set(1); m.scale.setScalar(0.1); scene.add(m);
  const edge = new THREE.Mesh(new THREE.RingGeometry(R - 0.25, R, 48), new THREE.MeshBasicMaterial({ color: '#ffdf6b', transparent: true, opacity: 0.9, depthWrite: false, fog: false }));
  edge.rotation.x = -Math.PI / 2; edge.position.set(e.pos.x, 0.13, e.pos.z); edge.layers.set(1); scene.add(edge);
  slams.push({ m, edge, t: 0, dur: 1.15, R, e });
  const anim = e.T.ranged ? 'Spellcasting' : e.clips['2H_Melee_Attack_Chop'] ? '2H_Melee_Attack_Chop' : '1H_Melee_Attack_Chop';
  e.play(anim, { once: true, fade: 0.1, speed: 0.8 });
}
const slams = [];
function slamTick(dt) {
  for (let i = slams.length - 1; i >= 0; i--) {
    const s2 = slams[i]; s2.t += dt;
    const k = Math.min(1, s2.t / s2.dur);
    s2.m.scale.setScalar(s2.R * k); s2.m.material.opacity = 0.25 + 0.3 * k;
    if (k >= 1) {
      const e = s2.e; sfx('slam');
      burst(e.pos.clone().setY(0.5), '#ffd08a', 60, 9, 1.4);
      shake = 0.5;
      if (e.hp > 0 && !player.dead && where === e.inside && Math.hypot(player.pos.x - e.pos.x, player.pos.z - e.pos.z) < s2.R) {
        if (dodging()) dodgedFx();
        else hurtPlayer(bossDmg(e, 1.6));
      }
      if (e.hp > 0) { e.state = 'chase'; e.play('Idle_Combat'); if (e.T.stuck) { bossSay(e, e.T.stuckLine || 'Stuck!'); dizzy(e, e.T.stuck); } }
      scene.remove(s2.m, s2.edge); slams.splice(i, 1);
    }
  }
}
let shake = 0;
// v68.2: signature moves for ordinary monsters. Each one is telegraphed on the floor so you can step out,
// jump or dash through it: warriors cleave, casters drop a burning circle under you, slimes belly-flop, bats dive.
const MOB_FX_COL = { frost: '#7fd8ff', marsh: '#8aff6a' };
function mobKind(e) { const m = e.T.model || e.type; return m === 'skel_warrior' || m === 'knight' || m === 'barbarian' ? 'cleave' : m === 'skel_mage' || m === 'mage' ? 'circle' : m === 'slime' ? 'flop' : m === 'bat' ? 'dive' : null; }
function mobSpecial(e) {
  const k = mobKind(e); if (!k) return false;
  const ep = e.pos, P = player.pos, toward = Math.atan2(P.x - ep.x, P.z - ep.z), col = MOB_FX_COL[e.inside] || null;
  const hold = (t, anim) => { e.state = 'slam'; later(t, () => { if (e.hp > 0 && e.state === 'slam') { e.state = 'chase'; if (anim) e.play(anim, { once: true, fade: 0.08, onFinish: () => e.play('Idle_Combat') }); } }); };
  e.face(P.x, P.z);
  if (k === 'cleave') {
    // a big overhead chop in a wide cone in front of it
    e.play('Idle_Combat');
    hazard({ x: ep.x, z: ep.z, R: 4.6 * (e.T.scale || 1.3) / 1.3, dir: toward + Math.PI, half: 0.75, dur: 0.85, dmg: bossDmg(e, 1.6), fire: false, col });
    later(0.55, () => { if (e.hp > 0) e.play('2H_Melee_Attack_Chop', { once: true, fade: 0.06, onFinish: () => e.play('Idle_Combat') }); });
    hold(1.1);
  } else if (k === 'circle') {
    // a burning circle right where you stand
    e.play('Spellcasting', { once: true, fade: 0.1, onFinish: () => e.play('Idle_Combat') });
    hazard({ x: P.x, z: P.z, R: 2.8, dur: 1.15, dmg: bossDmg(e, 1.4), col });
    hold(0.9);
  } else if (k === 'flop') {
    // it squashes down, springs up and lands with a splat all round it
    hazard({ x: ep.x, z: ep.z, R: 3.4 * (e.T.scale || 0.8) / 0.8, dur: 0.9, dmg: bossDmg(e, 1.5), fire: false, col: e.T.tintAll || '#9fe07a' });
    later(0.3, () => { if (e.hp > 0) e.vy = 7; });
    hold(1.0, '1H_Melee_Attack_Chop');
  } else if (k === 'dive') {
    // a fast swoop along a line, so step to the side
    const len = 7, tx = ep.x + Math.sin(toward) * len, tz = ep.z + Math.cos(toward) * len;
    hazard({ x: ep.x, z: ep.z, R: len + 0.6, dir: toward + Math.PI, half: 0.2, dur: 0.75, dmg: bossDmg(e, 1.4), fire: false, col: '#d0b8ff' });
    later(0.75, () => { if (e.hp > 0 && !colliders.some((c) => c.r > 1.5 && Math.hypot(c.x - tx, c.z - tz) < c.r)) { burst(ep.clone().setY(1.5), '#d0b8ff', 10, 3); ep.x = tx; ep.z = tz; } });
    hold(1.0, '1H_Melee_Attack_Chop');
  }
  return true;
}
// v85: boss enrage. A fight that drags on (about 3 minutes) makes the boss furious: it hits 50% harder and
// swings faster. A hero at the right level finishes well before; an under-levelled one has to race it.
const ENRAGE_T = 180, ENRAGE_WARN = 150;
function enrageTick(e) {
  if (e.state === 'chase' || e.state === 'slam' || now < (e.dizzyUntil || 0)) {
    if (!e.fightAt) e.fightAt = now;
    const t = now - e.fightAt;
    if (!e.enrageWarned && t > ENRAGE_WARN) { e.enrageWarned = true; if (e.inside === where && Math.hypot(e.pos.x - player.pos.x, e.pos.z - player.pos.z) < 40) toast(`${e.T.name} is losing patience! Finish it in 30 seconds or it will enrage.`, ICONS.star, true); }
    if (!e.enraged && t > ENRAGE_T) {
      e.enraged = true;
      if (e.inside === where && Math.hypot(e.pos.x - player.pos.x, e.pos.z - player.pos.z) < 40) {
        const el = $('banner'); el.textContent = `${e.T.name} is ENRAGED!`; el.classList.remove('show'); void el.offsetWidth; el.classList.add('show');
        bossSay(e, 'ENOUGH! You will NOT outlast me!'); sfx('slam');
      }
    }
  } else if ((e.state === 'idle' || e.state === 'return' || e.state === 'walk') && e.fightAt) { e.fightAt = 0; e.enraged = false; e.enrageWarned = false; }
}
const enrageMult = (e) => (e && e.enraged ? 1.5 : 1);
function enemyTick(e, dt) {
  const ep = e.pos;
  knockTick(e, dt);
  if (e.state === 'dead' || e.state === 'rising' || e.state === 'gone') return;
  if (e.T.boss && !e.T.world && player) enrageTick(e);
  if (e.poison && now > e.poison.at && e.hp > 0) {
    const P = e.poison; P.at = now + 1; poisonHit = true; hurtEnemy(e, P.dmg, e.pos, 0); poisonHit = false;
    burst(e.pos.clone().setY(1.6), '#8aff6a', 8, 2, 0.7); if (--P.left <= 0) e.poison = null;
  }
  if (e.T.affix) affixTick(e, dt);
  if (now < e.staggerUntil && e.state !== 'slam') return;
  if (now < (e.dizzyUntil || 0)) { dizzyTick(e, dt); return; }
  if (goldenRun(e, dt)) return;
  // a crew member who hit it gets its attention instead of you
  let foe = e.foe;
  if (foe && (e.T.boss || !crewUp(foe) || foe.inside !== e.inside || Math.hypot(foe.pos.x - ep.x, foe.pos.z - ep.z) > 12)) foe = e.foe = null;
  // with friends around, it goes after whichever hero suits it (see pickTarget)
  const tgtPeer = foe ? null : pickTarget(e), hp0 = tgtPeer ? tgtPeer.pos : player.pos;
  const tp = foe ? foe.pos : hp0;
  const toP = Math.hypot(tp.x - ep.x, tp.z - ep.z), toHero = Math.hypot(hp0.x - ep.x, hp0.z - ep.z);
  const heroOk = tgtPeer ? !tgtPeer.dead : !player.dead && !uiLock() && where === e.inside;
  const aim = (fn) => aimAt(tgtPeer, e, fn);
  const fromHome = Math.hypot(ep.x - e.home.x, ep.z - e.home.y);
  const big = e.T.boss, reach = e.T.ranged ? (big ? 10 : 8) : big ? 3.6 : 2.4;
  if (player.dead && (e.state === 'chase') && !foe && !tgtPeer) e.state = 'return';
  if (where !== e.inside && e.state === 'chase' && !foe && !tgtPeer) e.state = 'return';
  if ((e.state === 'idle' || e.state === 'walk') && foe) e.state = 'chase';
  if ((e.state === 'idle' || e.state === 'walk') && toHero < (big ? 11 : 6.5) && heroOk
    && (!big || (!otherBossBusy(e) && !bossLocked(e))) && (big || enemies.filter((o) => o.state === 'chase' && !o.T.boss).length < 3 + 2 * heroesNear.length)) e.state = 'chase';
  if (e.state === 'slam') return;
  if (e.state === 'chase') {
    if (fromHome > (big ? bossLeash(e) : 26)) { e.state = 'return'; return; }
    e.face(tp.x, tp.z);
    if (big && !foe && !e.T.world && toHero < 30 && now > (e.nextSpecial ??= now + 3) && now > (e.dizzyUntil || 0) && now > (e.staggerUntil || 0) && aim(() => bossSpecial(e))) return;
    if (toP > reach) {
      const dx = tp.x - ep.x, dz = tp.z - ep.z;
      const sp = 4.2 * (e.T.fast || 1); ep.x += (dx / toP) * sp * dt; ep.z += (dz / toP) * sp * dt;
      if (e.name !== '1H_Melee_Attack_Chop' && e.name !== 'Spellcast_Shoot' && e.name !== 'Hit_A') e.play('Running_A', { fade: 0.15 });
    } else if (now > e.nextHit) {
      e.nextHit = now + (big ? 1.2 / (e.T.fast || 1) / (e.enraged ? 1.3 : 1) : 1.9) + rng() * (big && e.T.fast ? 0.4 : 0.6);
      const dmg = big ? bossDmg(e, 0.65 + rng() * 0.45) : rng() < 0.3 ? 0 : Math.round((1 + Math.floor(rng() * e.T.maxHit)) * gapIn(e));
      if (BOSS_AI[e.type] && aim(() => BOSS_AI[e.type](e, toP))) return;
      if (e.T.dragon) { aim(() => dragonAttack(e, toP)); return; }
      if (big && ++e.swings % 3 === 0) { bossSlam(e); return; }
      // v68.2: most ordinary monsters have a signature move every third attack, shown on the floor first
      if (!big && !foe && ++e.swings % 3 === 0 && aim(() => mobSpecial(e))) return;
      if (tgtPeer) { attackPeer(e, tgtPeer, dmg); return; }
      if (e.T.ranged) {
        e.play('Spellcast_Shoot', { once: true, fade: 0.08, onFinish: () => e.play('Idle_Combat') });
        const tgt = foe;
        later(0.35, () => {
          if (e.hp <= 0 || (tgt ? !crewUp(tgt) : player.dead)) return;
          const tq = tgt ? tgt.pos : player.pos;
          const dir = new THREE.Vector3(tq.x - ep.x, 0, tq.z - ep.z);
          const spreads = e.T.spread ? [-0.3, 0, 0.3] : [0];
          for (const sp of spreads) {
            const d2 = dir.clone().applyAxisAngle(new THREE.Vector3(0, 1, 0), sp);
            shoot(ep.clone().setY(big ? 3 : 1.8).addScaledVector(d2.clone().normalize(), big ? 1.4 : 0.6), d2, 'dark', big ? 15 : 12, 'enemy', () => (tgt ? hurtCrew(tgt, dmg, e) : hurtPlayer(dmg, null, isMagicFoe(e))));
            if (tgt) projectiles[projectiles.length - 1].tgt = tgt;
          }
        });
      } else {
        e.play('1H_Melee_Attack_Chop', { once: true, fade: 0.08, onFinish: () => e.play('Idle_Combat') });
        const tgt = foe;
        later(0.4, () => {
          const tq = tgt ? tgt.pos : player.pos;
          if (e.hp <= 0 || Math.hypot(tq.x - ep.x, tq.z - ep.z) >= reach + 1) return;
          if (tgt) { hurtCrew(tgt, dmg, e); return; }
          if (dodging()) { dodgedFx(); return; }
          hurtPlayer(dmg);
        });
      }
    } else if (e.name === 'Running_A' || e.name === 'Idle' || e.name === 'Walking_A') e.play('Idle_Combat');
    pushOut(ep, big ? 1.3 : 0.6);
  } else if (e.state === 'return') {
    const dx = e.home.x - ep.x, dz = e.home.y - ep.z, d = Math.hypot(dx, dz);
    if (d < 0.5 && e.temp && !e.boss && !e.T.boss) { e.state = 'gone'; e.hp = 0; e.bar.hidden = true; burst(ep.clone().setY(1), '#d8d0ff', 16, 3); e.root.visible = false; later(1, () => removeEnemy(e)); return; }
    if (d < 0.5) { e.state = 'idle'; e.hp = e.T.hp; e.swings = 0; e.play('Idle'); if (e.T.boss) bossCleanup(e, true); }
    else { ep.x += (dx / d) * 4 * dt; ep.z += (dz / d) * 4 * dt; pushOut(ep, big ? 1.3 : 0.6); e.face(e.home.x, e.home.y); e.play('Walking_A'); }
    if (d >= 0.5 && now - (e.stuckAt || 0) > 6) { e.stuckAt = now; if (Math.hypot(ep.x - (e.lastX || 0), ep.z - (e.lastZ || 0)) < 1) { ep.x = e.home.x; ep.z = e.home.y; } e.lastX = ep.x; e.lastZ = ep.z; }
  } else {
    e.timer -= dt;
    if (e.timer < 0) {
      e.timer = 2 + rng() * 4;
      const a = rng() * 6.28, r = rng() * (big ? 6 : 11); // v78: more room to roam
      e.target.set(e.home.x + Math.cos(a) * r, e.home.y + Math.sin(a) * r);
      e.state = 'walk'; e.walkAt = now;
    }
    if (e.state === 'walk') {
      const tx = e.target.x - ep.x, tz = e.target.y - ep.z, d = Math.hypot(tx, tz);
      if (d > 0.3) { ep.x += (tx / d) * 1.6 * dt; ep.z += (tz / d) * 1.6 * dt; pushOut(ep, 0.6); if (now - (e.walkAt || 0) > 4) { e.walkAt = now; e.state = 'idle'; } e.root.rotation.y = Math.atan2(tx, tz); e.play(e.clips.Walking_D_Skeletons ? 'Walking_D_Skeletons' : 'Walking_A'); }
      else { e.state = 'idle'; e.play('Idle'); }
    }
  }
}

// Big hanging signs beside every shopkeeper and smith, easy to read from above (v67.3)
const SIGN_FOR = { food: ['SHOP', '$', '#ffd23f'], melee: ['BLACKSMITH', '⚒', '#ff9a5a'], frost: ['BLACKSMITH', '⚒', '#9fdcff'], marsh: ['BLACKSMITH', '⚒', '#a8e07a'], sands: ['BLACKSMITH', '⚒', '#ffcf7a'], magic: ['SPELLS', '✦', '#e0a8ff'], ranged: ['BOWS', '🏹', '#c8f08a'] };
function shopBoard(d) {
  const [label, icon, col] = SIGN_FOR[d.shop] || SIGN_FOR.food;
  if (dynamic.shop && Math.hypot(dynamic.shop.x - d.x, dynamic.shop.z - d.z) < 12) return; // the village shop already has one
  // stand it just beside them, on the camera's side, out of their way
  let x = d.x + 2.6, z = d.z + 1.6;
  for (const [ox, oz] of [[2.6, 1.6], [-2.6, 1.6], [2.6, -1.2], [-2.6, -1.2]]) { if (isFree(d.x + ox, d.z + oz, 0.6)) { x = d.x + ox; z = d.z + oz; break; } }
  const g = new THREE.Group(); g.position.set(x, 0, z);
  const wood = toon('#7a4a2a');
  const post = new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.22, 6.2, 8)); post.position.y = 3.1; post.castShadow = true; registerMesh(post, wood); g.add(post);
  const arm = new THREE.Mesh(new THREE.BoxGeometry(4.8, 0.2, 0.2)); arm.position.set(2.2, 6.0, 0); registerMesh(arm, wood); g.add(arm);
  const cv = document.createElement('canvas'); cv.width = 512; cv.height = 176; const c = cv.getContext('2d');
  c.fillStyle = '#4a2a17'; c.beginPath(); c.roundRect(0, 0, 512, 176, 28); c.fill();
  c.fillStyle = col; c.beginPath(); c.roundRect(10, 10, 492, 156, 22); c.fill();
  c.fillStyle = 'rgba(255,255,255,.35)'; c.beginPath(); c.arc(78, 88, 46, 0, 7); c.fill(); c.lineWidth = 6; c.strokeStyle = '#4a2a17'; c.stroke();
  c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillStyle = '#4a2a17';
  c.font = '900 58px system-ui, sans-serif'; c.fillText(icon, 78, 92);
  const fs = label.length > 8 ? 54 : 66;
  c.font = `900 ${fs}px system-ui, sans-serif`; c.lineWidth = 10; c.strokeStyle = '#4a2a17'; c.strokeText(label, 312, 90, 360); c.fillStyle = '#fff'; c.fillText(label, 312, 90, 360);
  const tex = new THREE.CanvasTexture(cv); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 4;
  const board = new THREE.Mesh(new THREE.PlaneGeometry(4.6, 1.58), new THREE.MeshBasicMaterial({ map: tex, side: THREE.DoubleSide }));
  board.position.set(2.3, 5.0, 0); board.rotation.x = -0.35; g.add(board); // tipped back a little to face the camera
  for (const sx of [0.4, 4.2]) { const ch = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.3, 4), new THREE.MeshBasicMaterial({ color: '#3a2010' })); ch.position.set(sx, 5.88, 0); g.add(ch); }
  scene.add(g); colliders.push({ x, z, r: 0.35 });
}
// ---------- minimap ----------
const MAP_R = WORLD_R + 15, MAP_PX = 1024;
const mapBg = document.createElement('canvas'); mapBg.width = mapBg.height = MAP_PX;
const PLACES = [['Village', 0, -4], ['Skeleton camp', CAMP.x, CAMP.z + 9], ['Old Quarry', MINE.x, MINE.z - MINE.r - 3], ['Shop', 7 * VS, 15.5 * VS - 7], ['Castle', 4, -54], ['Ship', VALLEY_DOCK.x + 8, VALLEY_DOCK.z - 9], ...Object.values(ZONES).map((Z) => [Z.name, Z.x, Z.z - Z.r * 0.55]), ...TOWNS.map((T) => [T.name, T.x, T.z - 9])];
// Photograph the world from straight above once, and use it as the map picture.
function bakeMap() {
  const cam = new THREE.OrthographicCamera(-MAP_R, MAP_R, MAP_R, -MAP_R, 1, 500);
  const oldSky = sky.visible; sky.visible = false;
  cam.position.set(0, 250, 0); cam.up.set(0, 0, -1); cam.lookAt(0, 0, 0);
  const rt = new THREE.WebGLRenderTarget(MAP_PX, MAP_PX);
  rt.texture.colorSpace = THREE.SRGBColorSpace;
  const fog = scene.fog; scene.fog = null;
  const hidden = [...clouds, ...enemies.map((e) => e.root), ...npcs.map((n) => n.actor.root)];
  // v68 fix: remember the game's own show/hide (_vis), not the far-away culling, or every monster in another
  // land came back from the map photo permanently invisible
  hidden.forEach((o) => { o.userData.wasVis = '_vis' in o ? o._vis : o.visible; o.visible = false; });
  renderer.setRenderTarget(rt); renderer.render(scene, cam); renderer.setRenderTarget(null);
  hidden.forEach((o) => { o.visible = o.userData.wasVis; });
  scene.fog = fog; sky.visible = oldSky;
  const px = new Uint8Array(MAP_PX * MAP_PX * 4);
  renderer.readRenderTargetPixels(rt, 0, 0, MAP_PX, MAP_PX, px);
  rt.dispose();
  const img = new ImageData(MAP_PX, MAP_PX), row = MAP_PX * 4;
  for (let y = 0; y < MAP_PX; y++) img.data.set(px.subarray((MAP_PX - 1 - y) * row, (MAP_PX - y) * row), y * row);
  const g = mapBg.getContext('2d');
  // Paint the map like a game board: flat land colours, fat cream roads, clumps of round trees.
  // The photo from above sits faintly underneath for the little details.
  const M2 = (v) => ((v + MAP_R) / (MAP_R * 2)) * MAP_PX, R2 = (r) => (r / (MAP_R * 2)) * MAP_PX;
  const ink = '#3a2010';
  g.fillStyle = '#8fd16a'; g.fillRect(0, 0, MAP_PX, MAP_PX);
  g.beginPath(); g.arc(M2(0), M2(0), R2(WORLD_R), 0, 7); g.fillStyle = '#7cc35a'; g.fill();
  for (const Z of Object.values(ZONES)) { g.beginPath(); g.arc(M2(Z.x), M2(Z.z), R2(Z.r + 4), 0, 7); g.fillStyle = Z.grass; g.fill(); g.lineWidth = 4; g.strokeStyle = 'rgba(58,32,16,.45)'; g.setLineDash([10, 8]); g.stroke(); g.setLineDash([]); }
  for (const T of TOWNS) { if (T.land) continue; g.beginPath(); g.arc(M2(T.x), M2(T.z), R2(T.r), 0, 7); g.fillStyle = '#b8d878'; g.fill(); }
  g.beginPath(); g.arc(M2(LAKE.x), M2(LAKE.z), R2(LAKE.r), 0, 7); g.fillStyle = '#4aa8f0'; g.fill(); g.lineWidth = 5; g.strokeStyle = '#f1d79c'; g.stroke();
  const road = (x1, z1, x2, z2, w) => { g.lineCap = 'round'; g.beginPath(); g.moveTo(M2(x1), M2(z1)); g.lineTo(M2(x2), M2(z2)); g.lineWidth = w + 5; g.strokeStyle = ink; g.stroke(); g.lineWidth = w; g.strokeStyle = '#f5dfa6'; g.stroke(); };
  for (const [tx, tz, fx, fz] of ROADS) road(fx, fz, tx, tz, 9);
  road(0, 0, 4, -50, 8); road(0, 0, 0, 52, 8); road(0, 0, -28 * VS, -4 * VS, 8); road(0, 0, 22 * VS, 10 * VS, 7); road(0, 0, -22 * VS, 26 * VS, 7);
  g.beginPath(); g.arc(M2(MINE.x), M2(MINE.z), R2(MINE.r + 1.5), 0, 7); g.fillStyle = '#c8a878'; g.fill(); g.lineWidth = 4; g.strokeStyle = 'rgba(58,32,16,.55)'; g.stroke();
  for (const A of VALLEY_ARENAS) { g.beginPath(); g.arc(M2(A.x), M2(A.z), R2(A.r), 0, 7); g.lineWidth = 5; g.strokeStyle = 'rgba(58,32,16,.5)'; g.stroke(); }
  for (const [x, z, r] of [[0, 0, 9], ...TOWNS.map((T) => [T.x, T.z, 7.5]), [ZONES.meadow.x, ZONES.meadow.z, 6]]) { g.beginPath(); g.arc(M2(x), M2(z), R2(r), 0, 7); g.fillStyle = '#f5dfa6'; g.fill(); g.lineWidth = 3; g.strokeStyle = ink; g.stroke(); }
  // the photo, faintly, for buildings and rocks
  const ph = document.createElement('canvas'); ph.width = ph.height = MAP_PX; ph.getContext('2d').putImageData(img, 0, 0);
  g.globalAlpha = 0.28; g.drawImage(ph, 0, 0); g.globalAlpha = 1;
  // trees as chunky round clumps
  for (const c of colliders) {
    if (c.r < 0.95 || c.r > 1.4 || Math.hypot(c.x, c.z) > WORLD_R) continue;
    if (Math.abs(Math.sin(c.x * 12.99 + c.z * 78.23) * 43758.5) % 1 < 0.75) continue; // v65: a quarter of the trees keeps the board readable
    const x = M2(c.x), y = M2(c.z), r = R2(c.r * 1.9);
    g.beginPath(); g.arc(x, y, r, 0, 7); g.fillStyle = '#2f8a3c'; g.fill(); g.lineWidth = 1.5; g.strokeStyle = 'rgba(30,50,20,.8)'; g.stroke();
    g.beginPath(); g.arc(x - r * 0.3, y - r * 0.3, r * 0.4, 0, 7); g.fillStyle = 'rgba(160,230,120,.45)'; g.fill();
  }
  g.beginPath(); g.arc(M2(0), M2(0), R2(WORLD_R), 0, 7); g.lineWidth = 8; g.strokeStyle = ink; g.stroke();
}
// Each faraway land gets its own board-style map, painted once from its layout.
const landMapR = (L) => L.r + 18, landMaps = {};
function landMap(L) {
  if (landMaps[L.id]) return landMaps[L.id];
  const cv = document.createElement('canvas'); cv.width = cv.height = MAP_PX; const g = cv.getContext('2d'), C = L.map;
  const LR = landMapR(L), CO = coastOf(L);
  const M2x = (v) => ((v - L.x + LR) / (LR * 2)) * MAP_PX, M2z = (v) => ((v - L.z + LR) / (LR * 2)) * MAP_PX, R2 = (r) => (r / (LR * 2)) * MAP_PX, ink = '#3a2010';
  g.fillStyle = C.bg; g.fillRect(0, 0, MAP_PX, MAP_PX);
  g.fillStyle = C.sea; g.fillRect(M2x(L.x - 34), M2z(L.z + CO + 12), R2(68), MAP_PX);
  g.beginPath(); g.arc(M2x(L.x), M2z(L.z), R2(L.r), 0, 7); g.fillStyle = C.ground; g.fill();
  for (const [k, Z] of Object.entries(L.zones)) { g.beginPath(); g.arc(M2x(Z.x), M2z(Z.z), R2(Z.r + 3), 0, 7); g.fillStyle = k === L.boss ? C.boss : C.zone; g.fill(); g.lineWidth = 4; g.strokeStyle = 'rgba(58,32,16,.4)'; g.setLineDash([10, 8]); g.stroke(); g.setLineDash([]); }
  for (const A of Object.values(L.arenas || {})) { g.beginPath(); g.arc(M2x(A.x), M2z(A.z), R2(A.r + 2), 0, 7); g.fillStyle = C.boss; g.fill(); g.lineWidth = 4; g.strokeStyle = 'rgba(58,32,16,.4)'; g.setLineDash([10, 8]); g.stroke(); g.setLineDash([]); }
  g.beginPath(); g.arc(M2x(L.pond.x), M2z(L.pond.z), R2(L.pond.r), 0, 7); g.fillStyle = C.pond; g.fill(); g.lineWidth = 4; g.strokeStyle = '#fff'; g.stroke();
  const road = (x1, z1, x2, z2) => { g.lineCap = 'round'; g.beginPath(); g.moveTo(M2x(x1), M2z(z1)); g.lineTo(M2x(x2), M2z(z2)); g.lineWidth = 13; g.strokeStyle = ink; g.stroke(); g.lineWidth = 8; g.strokeStyle = '#f5dfa6'; g.stroke(); };
  const V = L.village, Z = L.zones;
  for (const T of TOWNS) if (T.land === L.id) { g.beginPath(); g.arc(M2x(T.x), M2z(T.z), R2(T.r), 0, 7); g.fillStyle = C.town; g.fill(); }
  for (const r of landRoads(L)) road(...r);
  g.beginPath(); g.arc(M2x(V.x), M2z(V.z), R2(7), 0, 7); g.fillStyle = '#f5dfa6'; g.fill(); g.lineWidth = 3; g.strokeStyle = ink; g.stroke();
  for (const T of TOWNS) if (T.land === L.id) { g.beginPath(); g.arc(M2x(T.x), M2z(T.z), R2(7.5), 0, 7); g.fillStyle = '#f5dfa6'; g.fill(); g.lineWidth = 3; g.strokeStyle = ink; g.stroke(); }
  for (const c of colliders) {
    if (c.r < 0.9 || c.r > 1.9 || Math.hypot(c.x - L.x, c.z - L.z) > L.r + 6) continue;
    if (Math.abs(Math.sin(c.x * 12.99 + c.z * 78.23) * 43758.5) % 1 < 0.6) continue; // thin them out so the board stays readable
    g.beginPath(); g.arc(M2x(c.x), M2z(c.z), R2(c.r * 1.7), 0, 7); g.fillStyle = C.tree; g.fill(); g.lineWidth = 1.5; g.strokeStyle = 'rgba(20,40,40,.8)'; g.stroke();
    g.beginPath(); g.arc(M2x(c.x) - 2, M2z(c.z) - 3, R2(c.r * 0.7), 0, 7); g.fillStyle = C.treeHi; g.fill();
  }
  g.beginPath(); g.arc(M2x(L.x), M2z(L.z), R2(L.r), 0, 7); g.lineWidth = 8; g.strokeStyle = ink; g.stroke();
  // the ship in the harbour
  g.fillStyle = '#8a5230'; g.beginPath(); g.ellipse(M2x(L.x), M2z(L.z + CO + 22), R2(2), R2(4), 0, 0, 7); g.fill(); g.strokeStyle = ink; g.lineWidth = 2; g.stroke();
  L.places = [...TOWNS.filter((T) => T.land === L.id).map((T) => [T.name, T.x, T.z - 9]), [L.villageName, V.x, V.z - 9], ['Harbour', L.x, L.z + CO + 14], ...Object.values(Z).map((z2) => [z2.name, z2.x, z2.z - z2.r * 0.6]), ...Object.values(L.arenas || {}).filter((A) => A.name).map((A) => [A.name, A.x, A.z - A.r * 0.6]), [L.pond.name, L.pond.x, L.pond.z - L.pond.r - 2]];
  return (landMaps[L.id] = cv);
}
const mini = $('minimap'), bigMap = $('bigmap');
let lastMap = 0, mapBaked = 0;
function toggleBigMap(force) {
  const show = force ?? bigMap.hidden;
  bigMap.hidden = !show;
  if (show) {
    bigMap.querySelector('h3').textContent = LANDS[where] ? `Map of ${LANDS[where].name}` : 'Map of Jerry Valley'; drawMap(bigMap.querySelector('canvas'), true);
    const box = $('travel'); box.innerHTML = '<b>Fast travel:</b> ' + travelSpots().map((T, i) => `<button data-go="${i}">${T.name.split(' (')[0]}</button>`).join('');
    box.querySelectorAll('[data-go]').forEach((b) => { b.onclick = (ev) => { ev.stopPropagation(); fastTravel(+b.dataset.go); }; });
  }
}
mini.addEventListener('click', () => toggleBigMap(true));
$('jumpbtn').addEventListener('pointerdown', (e) => { e.preventDefault(); jump(); });
$('dashr').addEventListener('pointerdown', (e) => { e.preventDefault(); dash(); });
$('specialbtn').addEventListener('pointerdown', (e) => { e.preventDefault(); try { $('specialbtn').setPointerCapture(e.pointerId); } catch {} chargeStart(); });
for (const ev of ['pointerup', 'pointercancel']) $('specialbtn').addEventListener(ev, (e) => { e.preventDefault(); chargeRelease(); });
$('sprintbtn').addEventListener('pointerdown', (e) => { e.preventDefault(); sprintToggle = !sprintToggle; $('sprintbtn').setAttribute('aria-pressed', String(sprintToggle)); });
bigMap.addEventListener('click', () => toggleBigMap(false));
$('bosstalk').addEventListener('pointerdown', (e) => { e.preventDefault(); e.stopPropagation(); bossSkip(); });
function drawMap(cv, full) {
  if (!player) return;
  // reading a size from the page forces a re-layout, so only measure the map again after a resize
  if (!cv._css || cv._cssAt !== resizeCount) { cv._css = cv.clientWidth; cv._cssAt = cv._css ? resizeCount : -1; }
  const dpr = Math.min(devicePixelRatio || 1, 2), css = cv._css || 150;
  if (cv.width !== Math.round(css * dpr)) { cv.width = cv.height = Math.round(css * dpr); }
  const W = cv.width, g = cv.getContext('2d');
  const Lm = LANDS[where], MR = Lm ? landMapR(Lm) : MAP_R, ox = Lm ? Lm.x : 0, oz = Lm ? Lm.z : 0, bg = Lm ? landMap(Lm) : mapBg;
  const p = player.pos, half = full ? MR : 34;
  const cx = full ? ox : p.x, cz = full ? oz : p.z;
  const k = W / (half * 2);
  const toPx = (x, z) => [(x - cx + half) * k, (z - cz + half) * k];
  const srcX = (v) => ((v - ox + MR) / (MR * 2)) * MAP_PX, srcZ = (v) => ((v - oz + MR) / (MR * 2)) * MAP_PX;
  g.clearRect(0, 0, W, W);
  if (where !== 'out' && !Lm) {
    g.fillStyle = '#3a2618'; g.fillRect(0, 0, W, W);
    g.font = `700 ${(full ? 22 : 13) * dpr}px Fredoka, Trebuchet MS, sans-serif`; g.textAlign = 'center'; g.fillStyle = '#ffe9a0';
    const words = INTERIORS[where].name.split(' ');
    words.forEach((w2, i) => g.fillText(w2, W / 2, W / 2 + (i - (words.length - 1) / 2) * (full ? 26 : 15) * dpr));
    return;
  }
  g.save();
  if (!full) { g.beginPath(); g.arc(W / 2, W / 2, W / 2, 0, 7); g.clip(); }
  g.fillStyle = '#3f7a3a'; g.fillRect(0, 0, W, W);
  g.drawImage(bg, srcX(cx - half), srcZ(cz - half), srcX(cx + half) - srcX(cx - half), srcZ(cz + half) - srcZ(cz - half), 0, 0, W, W);
  const dot = (x, z, r, fill) => { const [u, v] = toPx(x, z); if (u < -12 || v < -12 || u > W + 12 || v > W + 12) return; g.beginPath(); g.arc(u, v, r * dpr, 0, 7); g.fillStyle = fill; g.fill(); g.lineWidth = 1.5 * dpr; g.strokeStyle = '#3a2010'; g.stroke(); };
  const S1 = (full ? 1 : 0.85) * dpr;
  const flag = (x, z, col) => { const [u, v] = toPx(x, z); g.lineWidth = 2.5 * S1; g.strokeStyle = '#3a2010'; g.beginPath(); g.moveTo(u, v + 8 * S1); g.lineTo(u, v - 12 * S1); g.stroke(); g.beginPath(); g.moveTo(u, v - 12 * S1); g.lineTo(u + 12 * S1, v - 8 * S1); g.lineTo(u, v - 3 * S1); g.closePath(); g.fillStyle = col; g.fill(); g.lineWidth = 1.5 * S1; g.stroke(); };
  const skull = (x, z, r) => { const [u, v] = toPx(x, z); g.beginPath(); g.arc(u, v, r * S1, 0, 7); g.fillStyle = '#ff3a5a'; g.fill(); g.lineWidth = 2 * S1; g.strokeStyle = '#3a2010'; g.stroke(); g.beginPath(); g.arc(u, v - r * 0.1 * S1, r * 0.55 * S1, 0, 7); g.fillStyle = '#fff'; g.fill(); g.fillStyle = '#3a2010'; for (const sx of [-1, 1]) { g.beginPath(); g.arc(u + sx * r * 0.22 * S1, v - r * 0.12 * S1, r * 0.14 * S1, 0, 7); g.fill(); } };
  const chestIcon = (x, z) => { const [u, v] = toPx(x, z), w = 7 * S1; g.fillStyle = '#ffd23f'; g.strokeStyle = '#3a2010'; g.lineWidth = 1.5 * S1; g.beginPath(); g.roundRect(u - w, v - w * 0.7, w * 2, w * 1.4, 2 * S1); g.fill(); g.stroke(); g.beginPath(); g.moveTo(u - w, v - w * 0.1); g.lineTo(u + w, v - w * 0.1); g.stroke(); };
  for (const c of chests) if (!c.open) chestIcon(c.x, c.z);
  // v65: the big map stays clean (places, bosses, quests); ordinary monsters only show on the little corner map
  for (const e of enemies) if (e.hp > 0 && e.state !== 'rising' && e.state !== 'gone' && e.inside === where) { if (e.T.boss) skull(e.pos.x, e.pos.z, 8); else if (e.T.elite) dot(e.pos.x, e.pos.z, full ? 5 : 5, '#ffd23f'); else if (!full) dot(e.pos.x, e.pos.z, 3.5, '#ff5a4a'); }
  if (S.tmap && S.tmap.w === where) { const [u, v] = toPx(S.tmap.x, S.tmap.z), q = (full ? 7 : 5) * dpr; g.lineWidth = 4 * dpr; g.strokeStyle = '#3a2010'; g.beginPath(); g.moveTo(u - q, v - q); g.lineTo(u + q, v + q); g.moveTo(u + q, v - q); g.lineTo(u - q, v + q); g.stroke(); g.lineWidth = 2.2 * dpr; g.strokeStyle = '#ff3a3a'; g.stroke(); }
  if (party) for (const m of party.members) { const p = net.peers.get(m.id); if (p && p.where === where && m.id !== myId()) { dot(p.x, p.z, full ? 6 : 5.5, '#4fc3ff'); if (full) { const [u, v] = toPx(p.x, p.z); g.font = `800 ${11 * dpr}px Fredoka, sans-serif`; g.textAlign = 'center'; g.lineWidth = 3 * dpr; g.strokeStyle = '#3a2010'; g.strokeText(m.name, u, v - 9 * dpr); g.fillStyle = '#bfe9ff'; g.fillText(m.name, u, v - 9 * dpr); } } }
  for (const c of crew) if (c.inside === where && !full) dot(c.x, c.z, full ? 3.5 : 4, crewCfg(c).mode === 'ally' ? '#5ad87a' : crewCfg(c).mode === 'rival' ? '#ff7a3a' : '#c8a8ff');
  for (const T of TOWNS) if ((T.land || null) === (Lm ? Lm.id : null)) flag(T.x - 5, T.z - 3, townFree(T.id) ? '#3a8fe8' : '#d8324a');
  for (const n of npcs) {
    if ((n.inside || 'out') !== where) continue;
    const qid = Object.keys(QUESTS).find((q) => QUESTS[q].giver === n.id && !QUESTS[q].story);
    const st = qid && S.quests[qid].state;
    const col = n.king ? '#c58bff' : n.shop ? '#ffe9a0' : st === 'todo' ? '#ffd23f' : qid && questReady(qid) ? '#ff6ad5' : '#f6efdc';
    if (full && col === '#f6efdc') continue; // v65: the big map only marks people you need (king, shops, quests)
    if (n.shop && SIGN_FOR[n.shop]) {
      // shops and smiths get a gold badge with their sign's symbol, on both maps
      const [u, v] = toPx(n.x, n.z), r = (full ? 8 : 6.5) * dpr; if (u < -12 || v < -12 || u > W + 12 || v > W + 12) continue;
      g.beginPath(); g.arc(u, v, r, 0, 7); g.fillStyle = SIGN_FOR[n.shop][2]; g.fill(); g.lineWidth = 1.8 * dpr; g.strokeStyle = '#3a2010'; g.stroke();
      g.fillStyle = '#3a2010'; g.font = `900 ${r * 1.25}px system-ui, sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(SIGN_FOR[n.shop][1], u, v + 0.5 * dpr); g.textBaseline = 'alphabetic';
      continue;
    }
    dot(n.x, n.z, full ? 4 : 4.5, col);
  }
  // event pickups: unlit lanterns and lost crates
  if (where === 'marsh' && S.quests.st_lantern && S.quests.st_lantern.state === 'active') for (const l of lanterns) if (!l.lit) dot(l.x, l.z, full ? 4.5 : 4, '#ffb43a');
  if (where === 'sands' && S.quests.st_storm && S.quests.st_storm.state === 'active') for (const c of crates) if (!c.got) dot(c.x, c.z, full ? 4.5 : 4, '#ffb43a');
  if (full) {
    const fs = Math.max(9, Math.min(13, W / dpr / 38)); // smaller ribbons on a phone so names don't pile up
    g.font = `700 ${fs * dpr}px Fredoka, Trebuchet MS, sans-serif`; g.textAlign = 'center'; g.lineJoin = 'round';
    // place names on little ribbons
    for (const [name, x, z] of (Lm ? Lm.places : PLACES)) {
      const [u, v] = toPx(x, z), w = g.measureText(name).width + fs * 1.05 * dpr, h = fs * 1.45 * dpr;
      g.fillStyle = '#7a4ac8'; g.strokeStyle = '#3a2010'; g.lineWidth = 2 * dpr;
      g.beginPath(); g.roundRect(u - w / 2, v - h * 0.72, w, h, 6 * dpr); g.fill(); g.stroke();
      g.fillStyle = '#fff3c4'; g.fillText(name, u, v + 1 * dpr);
    }
    // under each town: who is mayor, or that monsters hold it
    {
      g.font = `700 ${fs * 0.82 * dpr}px Fredoka, Trebuchet MS, sans-serif`;
      for (const T of TOWNS) {
        if ((T.land || null) !== (Lm ? Lm.id : null)) continue;
        if (!townFree(T.id)) continue; // v65: the red flag already says monsters hold it
        const [u, v] = toPx(T.x, T.z - 9), txt = `Mayor ${mayorName(T)}`;
        g.lineWidth = 3 * dpr; g.strokeStyle = '#3a2010'; g.strokeText(txt, u, v + fs * 1.45 * dpr); g.fillStyle = townFree(T.id) ? '#bfe6ff' : '#ffb0b8'; g.fillText(txt, u, v + fs * 1.45 * dpr);
      }
      g.font = `700 ${fs * dpr}px Fredoka, Trebuchet MS, sans-serif`;
    }
    // compass
    const cxp = W - 30 * dpr, cyp = 34 * dpr;
    g.beginPath(); g.arc(cxp, cyp, 18 * dpr, 0, 7); g.fillStyle = '#fff3c4'; g.fill(); g.lineWidth = 2.5 * dpr; g.strokeStyle = '#3a2010'; g.stroke();
    g.beginPath(); g.moveTo(cxp, cyp - 14 * dpr); g.lineTo(cxp + 6 * dpr, cyp); g.lineTo(cxp - 6 * dpr, cyp); g.closePath(); g.fillStyle = '#d8324a'; g.fill();
    g.beginPath(); g.moveTo(cxp, cyp + 14 * dpr); g.lineTo(cxp + 6 * dpr, cyp); g.lineTo(cxp - 6 * dpr, cyp); g.closePath(); g.fillStyle = '#8a7a6a'; g.fill();
    g.fillStyle = '#3a2010'; g.fillText('N', cxp, cyp - 20 * dpr);
  } else {
    g.font = `800 ${10 * dpr}px Fredoka, Trebuchet MS, sans-serif`; g.textAlign = 'center'; g.fillStyle = '#d8324a'; g.strokeStyle = '#fff'; g.lineWidth = 3 * dpr;
    g.strokeText('N', W / 2, 12 * dpr); g.fillText('N', W / 2, 12 * dpr);
  }
  // you: an arrow pointing the way you face
  const [u, v] = toPx(p.x, p.z), a = player.root.rotation.y, sz = (full ? 7 : 8) * dpr;
  g.translate(u, v); g.rotate(-a);
  g.beginPath(); g.moveTo(0, sz * 1.2); g.lineTo(sz * 0.8, -sz * 0.7); g.lineTo(0, -sz * 0.25); g.lineTo(-sz * 0.8, -sz * 0.7); g.closePath();
  g.fillStyle = '#ffffff'; g.fill(); g.lineWidth = 2 * dpr; g.strokeStyle = '#3a2010'; g.stroke();
  g.restore();
}

// ---------- main loop ----------
const camPos = new THREE.Vector3(0, 30, 40), camLook = new THREE.Vector3(), camOff = new THREE.Vector3(), camAim = new THREE.Vector3();
let camFollow = false;
const tmpV = new THREE.Vector3(), tmpF = new THREE.Vector3();
function pushOut(p, r) {
  for (const c of colliders) {
    const dx = p.x - c.x, dz = p.z - c.z, m = c.r + r;
    if (Math.abs(dx) > m || Math.abs(dz) > m) continue;
    const d = Math.hypot(dx, dz);
    if (d < m && d > 0.0001) { p.x = c.x + (dx / d) * m; p.z = c.z + (dz / d) * m; }
  }
}
function collide(p, r = 0.7) {
  for (const c of colliders) {
    const dx = p.x - c.x, dz = p.z - c.z, m = c.r + r;
    if (dx > m || dx < -m || dz > m || dz < -m) continue; // v93: quick square check first (most things are far away)
    const d = Math.hypot(dx, dz);
    if (d < m && d > 0.0001) { p.x = c.x + (dx / d) * m; p.z = c.z + (dz / d) * m; }
  }
  const Lw = LANDS[where];
  if (Lw) {
    // stay on the land: inside its ring, and on the shore side of the harbour
    let dx = p.x - Lw.x, dz = p.z - Lw.z; const d = Math.hypot(dx, dz);
    if (d > Lw.r) { dx *= Lw.r / d; dz *= Lw.r / d; }
    if (dz > 54) dz = 54;
    p.x = Lw.x + dx; p.z = Lw.z + dz; return;
  }
  if (where !== 'out') return;
  const d = Math.hypot(p.x, p.z);
  if (d > WORLD_R) { p.x *= WORLD_R / d; p.z *= WORLD_R / d; }
}
let stamina = 100, staminaAt = 0, sprintToggle = false;
let lastUi = 0, lastSave = 0, regenAt = 0, lastAct = '', stuck = 0, staminaTired = null;
// Day slides into golden hour, then a cosy blue night with fireflies, then dawn. A full
// day takes 24 minutes. Rooms indoors always use the daytime light.
const DAY_LEN = 24 * 60;
const DAY_KEYS = [[0, 'day'], [0.46, 'day'], [0.54, 'golden'], [0.6, 'golden'], [0.67, 'night'], [0.86, 'night'], [0.92, 'golden'], [0.96, 'golden'], [1, 'day']];
let dayLast = '', dayPhase = '';
function dayTick(dt, force) {
  const mode = S.tod || 'cycle';
  S.gameDays = (S.gameDays || 0) + dt / DAY_LEN;
  if (mode === 'cycle') S.dayT = ((S.dayT || 0) + dt / DAY_LEN) % 1;
  const indoors = where !== 'out' && !LANDS[where];
  let a = 'day', b = 'day', k = 0;
  if (indoors) { a = b = 'day'; }
  else if (where === 'magma') { a = b = 'magma'; } // the caverns are always lit by lava, never by the sun
  else if (mode !== 'cycle') { a = b = mode; }
  else {
    const t = S.dayT || 0;
    for (let i = 0; i < DAY_KEYS.length - 1; i++) {
      const [t0, p0] = DAY_KEYS[i], [t1, p1] = DAY_KEYS[i + 1];
      if (t >= t0 && t <= t1) { a = p0; b = p1; k = t1 > t0 ? (t - t0) / (t1 - t0) : 0; k = k * k * (3 - 2 * k); break; }
    }
  }
  const key = a + b + k.toFixed(3);
  if (!force && key === dayLast) return;
  dayLast = key; env.preset = k < 0.5 ? a : b;
  blendPresets(a, b, k);
  const phase = a + '>' + b;
  if (!force && phase !== dayPhase && !indoors) {
    if (phase === 'night>golden') toast(`The sun is coming up. Good morning! Day ${dayOfWeek()} of the week.`);
    if (phase === 'golden>night') toast('Night falls. The fireflies come out.');
  }
  dayPhase = phase;
}

// Every lamp, chest glow and lava pool used to be its own light, and each one made every
// material do more work. Now the lamps are just spots, and four real lights hop to the
// spots nearest the hero each frame. The count never changes, so shaders never rebuild.
// The valley, the frost land and the rooms are far apart, so only the one the hero is in
// gets drawn or updated at all. The others are skipped wholesale each frame.
const regions = {};
const regionOfX = (x) => (x > 3500 ? 'magma' : x > 2500 ? 'sands' : x > 1600 ? 'marsh' : x > 700 ? 'frost' : x > 230 ? 'rooms' : 'valley');
function groupRegions(objs) {
  const box = new THREE.Box3(), c = new THREE.Vector3();
  for (const k of ['valley', 'rooms', 'frost', 'marsh', 'sands', 'magma']) { regions[k] = new THREE.Group(); regions[k].name = 'region_' + k; scene.add(regions[k]); }
  for (const o of objs) {
    box.setFromObject(o); if (box.isEmpty()) c.copy(o.position); else box.getCenter(c);
    regions[regionOfX(c.x)].attach(o);
  }
}
// Hundreds of little fences, rocks, walls and barrels never move, but each was its own draw.
// Glue the ones that share a material into one mesh per patch of ground, so the GPU gets a
// few dozen big jobs instead of thousands of tiny ones. Anything that moves, fades or hides
// is left alone.
// Some models store their points squeezed into small whole numbers. Moving those into place
// would clip them, so copy everything out as plain floats first.
function floatGeo(src) {
  const g = new THREE.BufferGeometry();
  for (const [name, at] of Object.entries(src.attributes)) {
    const n = at.count, k = at.itemSize, out = new Float32Array(n * k);
    for (let i = 0; i < n; i++) { out[i * k] = at.getX(i); if (k > 1) out[i * k + 1] = at.getY(i); if (k > 2) out[i * k + 2] = at.getZ(i); if (k > 3) out[i * k + 3] = at.getW(i); }
    g.setAttribute(name, new THREE.BufferAttribute(out, k));
  }
  if (src.index) g.setIndex(Array.from(src.index.array));
  return g;
}
function mergeStatic() {
  const keep = new Set();
  const skip = (o) => { if (o && o.isObject3D) keep.add(o); };
  clouds.forEach(skip); lavaPools.forEach(skip);
  for (const k of ['flames', 'crystals']) (dynamic[k] || []).forEach(skip);
  for (const O of occluders) skip(O.o);
  for (const T of TOWNS) { skip(T.flagRed); skip(T.flagBlue); (T.junk || []).forEach(skip); (T.homely || []).forEach(skip); }
  const CELL = 36, bins = new Map(), m4 = new THREE.Matrix4();
  for (const k in regions) {
    const R = regions[k]; R.updateMatrixWorld(true);
    const take = [];
    const walk = (o) => {
      if (keep.has(o) || !o.visible || o.isLight || o.isPoints) return;
      if (o.isMesh && !o.isInstancedMesh && !o.isSkinnedMesh && o.userData.mats && !Array.isArray(o.material) && !o.userData.isInk
        && o.layers.mask === 1 && o.frustumCulled && !o.material.transparent && !o.geometry.morphAttributes.position) take.push(o);
      for (const c of o.children) walk(c);
    };
    walk(R);
    for (const o of take) {
      const g = o.geometry, names = Object.keys(g.attributes).sort().join(',');
      const c = new THREE.Vector3().setFromMatrixPosition(o.matrixWorld);
      const key = [k, o.userData.mats.std.uuid, o.userData.mats.toon.uuid, names, !!g.index, o.castShadow, o.receiveShadow, Math.floor(c.x / CELL), Math.floor(c.z / CELL)].join('|');
      if (!bins.has(key)) bins.set(key, { R, mats: o.userData.mats, cast: o.castShadow, recv: o.receiveShadow, list: [] });
      bins.get(key).list.push(o);
    }
  }
  let before = 0, after = 0;
  for (const b of bins.values()) {
    if (b.list.length < 2) continue;
    const geos = b.list.map((o) => { m4.copy(o.matrixWorld); return floatGeo(o.geometry).applyMatrix4(m4); });
    const merged = mergeGeometries(geos, false);
    geos.forEach((g) => g.dispose());
    if (!merged) continue;
    merged.computeBoundingSphere();
    const m = new THREE.Mesh(merged); m.castShadow = b.cast; m.receiveShadow = b.recv; m.matrixAutoUpdate = false;
    registerMesh(m, b.mats); b.R.add(m);
    for (const o of b.list) o.removeFromParent();
    before += b.list.length; after++;
  }
  // Big batches of trees and grass were one mesh spread over the whole map, so all of them
  // were drawn even when only a few were on screen. Cut each batch into patches of ground,
  // and the patches off screen get skipped.
  const inst = [];
  for (const k in regions) regions[k].traverse((o) => { if (o.isInstancedMesh && o.count > 12 && !keep.has(o)) inst.push([o, regions[k]]); });
  let split = 0;
  const im = new THREE.Matrix4(), p = new THREE.Vector3(), col = new THREE.Color();
  for (const [o, R] of inst) {
    o.updateMatrixWorld(true);
    const cells = new Map();
    for (let i = 0; i < o.count; i++) {
      o.getMatrixAt(i, im); im.premultiply(o.matrixWorld); p.setFromMatrixPosition(im);
      const key = Math.floor(p.x / CELL) + ',' + Math.floor(p.z / CELL);
      if (!cells.has(key)) cells.set(key, []);
      cells.get(key).push(i);
    }
    if (cells.size < 2) continue;
    for (const ids of cells.values()) {
      const n = new THREE.InstancedMesh(o.geometry, o.material, ids.length);
      ids.forEach((i, j) => { o.getMatrixAt(i, im); im.premultiply(o.matrixWorld); n.setMatrixAt(j, im); if (o.instanceColor) { o.getColorAt(i, col); n.setColorAt(j, col); } });
      n.castShadow = o.castShadow; n.receiveShadow = o.receiveShadow; n.layers.mask = o.layers.mask; n.renderOrder = o.renderOrder;
      n.matrixAutoUpdate = false; n.computeBoundingSphere();
      if (o.userData.mats) registerMesh(n, o.userData.mats); else n.material = o.material;
      R.add(n); // region groups sit at the origin, so world matrices go in as-is
    }
    o.removeFromParent(); split++;
  }
  console.log(`split ${split} instanced batches`);
  // tidy away the empty groups the meshes came from
  const prune = (o) => { for (const c of [...o.children]) prune(c); if (o.parent && !o.isMesh && !o.isLight && !o.children.length && !keep.has(o) && !o.name.startsWith('region_')) o.removeFromParent(); };
  for (const k in regions) prune(regions[k]);
  console.log(`merged ${before} meshes into ${after}`);
}

let regionNow = '';
function regionTick() {
  if (!player || !regions.valley) return;
  const r = regionOfX(player.pos.x);
  if (r === regionNow) return;
  regionNow = r;
  for (const k in regions) { const on = k === r; regions[k].visible = on; regions[k].matrixWorldAutoUpdate = on; }
}

const lightSpots = [], lightPool = [];
function poolLights() {
  scene.traverse((o) => { if (o.isPointLight && !lightSpots.includes(o)) lightSpots.push(o); });
  for (const l of lightSpots) if (l.parent) l.parent.remove(l);
  for (let i = 0; i < 4; i++) { const p = new THREE.PointLight('#ffffff', 0, 1, 1.5); scene.add(p); lightPool.push(p); }
}
const _lpick = [];
function lightTick() {
  if (!lightPool.length) return;
  const c = player ? player.pos : camera.position;
  _lpick.length = 0;
  for (const l of lightSpots) {
    if (!l.visible || l.intensity <= 0) continue;
    const d = Math.hypot(l.position.x - c.x, l.position.z - c.z) - l.distance * 0.6;
    if (d < 30) _lpick.push([d, l]);
  }
  _lpick.sort((a, b) => a[0] - b[0]);
  for (let i = 0; i < lightPool.length; i++) {
    const p = lightPool[i], s = _lpick[i] && _lpick[i][1];
    if (!s) { p.intensity = 0; continue; }
    p.position.copy(s.position); p.color.copy(s.color); p.distance = s.distance; p.decay = s.decay;
    // fade the light in as it comes into range, so lamps don't pop
    p.intensity = s.intensity * Math.min(1, Math.max(0, (30 - _lpick[i][0]) / 8));
  }
}

// ---------- graphics quality and smoothness (v67.3) ----------
// Options has Graphics: Auto, High, Medium or Low (saved on this computer). On Auto the game starts on High and
// watches the frame rate while you play: if it stays low, it steps down to Medium, then Low, and says so.
const GFX_KEY = 'jq-gfx';
const gfxGet = () => { try { return localStorage.getItem(GFX_KEY) || 'auto'; } catch (e) { return 'auto'; } };
let gfxMode = gfxGet(), gfxLevel = 'high', fpsT = 0, fpsN = 0, fpsSlow = 0;
function gfxApply(level) { gfxLevel = level; setQuality(level); }
function gfxSet(mode) {
  gfxMode = mode; try { localStorage.setItem(GFX_KEY, mode); } catch (e) { /* private window */ }
  if (mode !== 'auto') gfxApply(mode); else { try { gfxApply(localStorage.getItem(GFX_KEY + '-auto') || 'high'); } catch (e) { gfxApply('high'); } }
}
// v87: fullscreen (Options button or O). Safari still uses the older webkit names.
const isFull = () => !!(document.fullscreenElement || document.webkitFullscreenElement);
function toggleFull() {
  const d = document, el = d.documentElement;
  try {
    if (isFull()) { (d.exitFullscreen || d.webkitExitFullscreen).call(d); return; }
    const go = el.requestFullscreen || el.webkitRequestFullscreen;
    if (!go) { toast("This browser can't go fullscreen.", ICONS.star); return; }
    const r = go.call(el, { navigationUI: 'hide' }); if (r && r.catch) r.catch(() => toast("Fullscreen was blocked. Try the button in Options.", ICONS.star));
  } catch (e) { toast("Fullscreen was blocked. Try the button in Options.", ICONS.star); }
}
for (const ev of ['fullscreenchange', 'webkitfullscreenchange']) document.addEventListener(ev, () => { if (!$('sheet').hidden && sheetMode === 'opts') renderSheet(); });
// v87: an optional frame counter (Options), so you can see how smooth the game is running
let fpsShow = false; try { fpsShow = !!localStorage.getItem('jq-fps'); } catch (e) { /* private window */ }
let fpsMT = 0, fpsMN = 0;
function fpsMeter(rawDt) {
  let el = $('fpsc');
  if (!fpsShow) { if (el) el.hidden = true; return; }
  if (!el) { el = document.createElement('div'); el.id = 'fpsc'; document.body.appendChild(el); }
  el.hidden = false; fpsMT += rawDt; fpsMN++;
  if (fpsMT >= 0.5) { const f = Math.round(fpsMN / fpsMT); el.textContent = `${f} fps · ${gfxLevel === 'high' ? 'High' : gfxLevel === 'medium' ? 'Medium' : 'Low'}`; el.className = f >= 50 ? 'ok' : f >= 30 ? 'meh' : 'bad'; fpsMT = 0; fpsMN = 0; }
}
function gfxTick(rawDt) {
  fpsMeter(rawDt);
  if (gfxMode !== 'auto' || !player || creator.open || document.hidden || gfxLevel === 'low') return;
  fpsT += rawDt; fpsN++;
  if (fpsT < 4) return;
  const fps = fpsN / fpsT; fpsT = 0; fpsN = 0;
  // two slow checks in a row (8 seconds under 48 frames a second) steps the graphics down one level
  // (a really slow check, under 30, steps down straight away)
  if (fps < 48) fpsSlow += fps < 30 ? 2 : 1; else fpsSlow = 0;
  if (fpsSlow >= 2) {
    fpsSlow = 0; const next = gfxLevel === 'high' ? 'medium' : 'low'; gfxApply(next);
    try { localStorage.setItem(GFX_KEY + '-auto', next); } catch (e) { /* ignore */ }
    toast(`Graphics set to ${next === 'medium' ? 'Medium' : 'Low'} so the game runs smoother. Change it in Options.`, ICONS.star);
  }
}
// Characters far off screen (monsters, villagers, the crew, other heroes) are skipped entirely: not drawn,
// no shadows, and their bones aren't worked out. The game's own show/hide still works underneath.
function cullable(root) {
  if ('_vis' in root) return;
  root._vis = root.visible; root._culled = false;
  Object.defineProperty(root, 'visible', { get() { return this._vis && !this._culled; }, set(v) { this._vis = v; }, configurable: true });
}
let cullAt = 0;
function cullTick() {
  if (!player || now < cullAt) return; cullAt = now + 0.2;
  const R = 78 * Math.max(1, zoom), px = player.pos.x, pz = player.pos.z;
  const one = (root) => {
    if (!root) return; cullable(root);
    const far = Math.hypot(root.position.x - px, root.position.z - pz) > R;
    if (far !== root._culled) { root._culled = far; root.matrixWorldAutoUpdate = !far; }
  };
  for (const e of enemies) one(e.root);
  for (const n of npcs) one(n.actor && n.actor.root);
  for (const c of crew) one(c.actor && c.actor.root);
}
function tick() {
  now = clock.elapsedTime;
  const rawDt = clock.getDelta(), dt = Math.min(rawDt, 0.05) * (now < hitStopUntil ? 0.3 : 1);
  gfxTick(rawDt); cullTick();
  // v68.2: one broken delayed effect can never stop the frame (that froze the game after charged attacks)
  for (let i = timers.length - 1; i >= 0; i--) { timers[i].t -= dt; if (timers[i].t <= 0) { const f = timers[i].f; timers.splice(i, 1); try { f(); } catch (err) { console.error(err); } } }
  regionTick(); lightTick(); vigTick(); chipsTick();
  if (player) { goldenTick(); tinyTick(dt); pompTick(dt); }

  if (player) { breathTick(); if (wolfOn && !player.wolf) wolfSet(player, true); wolfTick(player, dt, player.name); if (humanOn && !player.human) humanSet(player, true); humanTick(player, dt); if (dogOn && !player.dog) dogSet(player, true); dogTick(player, dt); gulpTick(); lanternTick(dt); wingTick(); stormTick(dt); castleTick(dt); colossusTick(dt); cosTick(); wbTick(); bossSyncTick(); if (net.on) mobFlush(); weaponSparkle(); flairTick(player, dt, player.name === 'Running_A' || player.name === 'Walking_A' || (player.name || '').startsWith('Running')); }
  if (player && !player.dead && !uiLock() && !gulped) {
    const busy = now < player.busyUntil;
    let mx = 0, mz = 0;
    if (keys.has('u')) mz -= 1; if (keys.has('d')) mz += 1; if (keys.has('l')) mx -= 1; if (keys.has('r')) mx += 1;
    const pp = player.pos;
    if (!mx && !mz && moveTarget) {
      const tx = moveTarget.x - pp.x, tz = moveTarget.y - pp.z, d = Math.hypot(tx, tz);
      const stopAt = pending ? reachOf(pending) : 0.3;
      if (d > stopAt) { mx = tx / d; mz = tz / d; }
      else { moveTarget = null; marker.visible = false; if (pending) { const t = pending; pending = null; startTask(t); } }
    }
    if (dashLunge && dashLunge.left > 0) { const st = Math.min(dashLunge.left, 9 * dt); dashLunge.left -= st; pp.x += dashLunge.x * st; pp.z += dashLunge.z * st; collide(pp); }
    if (dashLeft > 0) { const st = Math.min(dashLeft, 25 * dt); dashLeft -= st; pp.x += dashDir.x * st; pp.z += dashDir.z * st; collide(pp); if (dashLeft <= 0) dashUntil = Math.min(dashUntil, now); player.root.rotation.z = -dashDir.x * 0.25; player.root.rotation.x = dashDir.z * 0.18; if (rng() < 0.6) burst(pp.clone().setY(0.9), '#ffffff', 2, 1.5, 0.6); }
    else if (player.root.rotation.z || player.root.rotation.x) { player.root.rotation.z = 0; player.root.rotation.x = 0; }
    // you can always move, even mid-swing; while a swing plays you keep facing where you aimed
    if (mx || mz) {
      if (talking) closeDialog();
      const len = Math.hypot(mx, mz); mx /= len; mz /= len;
      const sprinting = (keys.has('sprint') || sprintToggle) && stamina > 1 && !busy;
      // sprinting only tires you out in a fight: out of combat you can run as long as you like
      if (sprinting && inCombat()) { stamina = Math.max(0, stamina - dt * 15); staminaAt = now + 0.8; if (stamina <= 1) sprintToggle = false; }
      const speed = 8.4 * (1 + (lvl('speed') - 1) * 0.006) * (sprinting ? 1.55 : 1) * pathSpeed();
      const ox = pp.x, oz = pp.z;
      pp.x += mx * speed * dt; pp.z += mz * speed * dt;
      collide(pp); collide(pp);
      // blocked head-on? try veering a little left or right so you slide round trees and rocks
      const step = speed * dt;
      if (Math.hypot(pp.x - ox, pp.z - oz) < step * 0.5) {
        // find what we bumped into and walk round its edge, keeping to the side we picked last time
        let hit = null, hd = 1e9;
        for (const c of colliders) { const d = Math.hypot(ox - c.x, oz - c.z) - c.r - 0.7; if (d < 0.15 && d < hd) { hd = d; hit = c; } }
        if (hit) {
          const nx = ox - hit.x, nz = oz - hit.z, nl = Math.hypot(nx, nz) || 1;
          let tx = -nz / nl, tz = nx / nl;
          const along = tx * mx + tz * mz;
          if (Math.abs(along) < 0.15) { if (!player.steerSide || now - (player.steerAt || 0) > 1) player.steerSide = rng() < 0.5 ? 1 : -1; tx *= player.steerSide; tz *= player.steerSide; }
          else if (along < 0) { tx = -tx; tz = -tz; }
          player.steerAt = now;
          const t = { x: ox + tx * step, z: oz + tz * step }; collide(t); collide(t);
          pp.x = t.x; pp.z = t.z;
        }
      }
      const moved = Math.hypot(pp.x - ox, pp.z - oz);
      if (moved > 0.001) giveXp('speed', moved * (sprinting ? 0.9 : 0.5));
      // give up on a tap target we can't reach
      stuck = moved < speed * dt * 0.2 ? stuck + dt : 0;
      if (stuck > 1.2 && moveTarget) { moveTarget = null; marker.visible = false; if (pending) { const t = pending; pending = null; startTask(t); } stuck = 0; }
      if (!busy || (!mouseAimed && !moveTarget)) {
        const want = Math.atan2(mx, mz);
        let diff = want - player.root.rotation.y; diff = Math.atan2(Math.sin(diff), Math.cos(diff));
        player.root.rotation.y += diff * Math.min(1, dt * (busy ? 20 : 14));
        if (!player.air && !busy) player.play('Running_A', { fade: 0.08, speed: sprinting ? 1.55 : 1.2 });
        if (sprinting && rng() < 0.3) burst(pp.clone().setY(0.15), '#f3e2bd', 1, 1.5);
      }
    } else if (!busy && player.task) {
      gatherTick(player.task);
    } else if (!busy && (player.name === 'Running_A' || player.name === 'Idle_Combat')) {
      player.play('Idle', { fade: 0.15 }); player.idleAt = now;
    } else if (!busy && player.name === 'Idle' && now - (player.idleAt || 0) > 2.5 && now - aim.at > 2.5) {
      // stand still for a moment and your hero turns to smile at the camera
      let diff = 0 - player.root.rotation.y; diff = Math.atan2(Math.sin(diff), Math.cos(diff));
      player.root.rotation.y += diff * Math.min(1, dt * 3);
    }
    checkDoors();
    if (now > staminaAt && stamina < 100) stamina = Math.min(100, stamina + dt * 24);
    setW($('stamfill'), stamina); const tired = stamina < 99; if (tired !== staminaTired) { staminaTired = tired; $('status').classList.toggle('tired', tired); }
    if (player.air) {
      pp.y += player.vy * dt; player.vy -= GRAV * dt;
      if (pp.y <= 0) { pp.y = 0; player.air = false; player.vy = 0; sfx('land'); burst(pp.clone().setY(0.15), '#f3e2bd', 10, 2.5); if (now > player.busyUntil) player.play(mx || mz ? 'Running_A' : 'Idle', { fade: 0.1 }); }
    }
    if (now >= player.nextHit && !talking) { if (now - attackQueued < 0.4) { attackQueued = -9; forceAttack = true; swing(); forceAttack = false; } else if (held && swingTarget().type !== 'attack') swing(); }
    // v93: resting heals 1.2% of your health a tick (at least 1), so it takes the same couple of minutes at every
    // level; it used to be a flat 1, which was nothing at all once you had thousands of health
    if (now - lastHurt > 6 && now > regenAt && S.hp < maxHp()) { S.hp = Math.min(maxHp(), S.hp + Math.max(1, Math.round(maxHp() * 0.012))); regenAt = now + (S.path === 'vampire' ? 1.25 : 2.5); hpUi(); }
  }
  if (marker.visible) { marker.scale.setScalar(Math.max(1, marker.scale.x - dt * 2)); marker.material.opacity = 0.6 + 0.3 * Math.sin(now * 8); }

  if (player) { netHeroesTick(); if (net.on) esTick(); }
  for (const e of enemies) {
    const near = !player || Math.hypot(e.pos.x - player.pos.x, e.pos.z - player.pos.z) < 55;
    if (player && !bossIntro && netDriven(e) && e.hp > 0 && !['dead', 'gone', 'rising'].includes(e.state)) { knockTick(e, dt); netMobTick(e, dt); }
    else if (player && (near || e.state !== 'idle' || (netDrive && Math.hypot(e.pos.x - player.pos.x, e.pos.z - player.pos.z) < NET_R)) && !bossIntro) enemyTick(e, dt);
    if (near) animSeen(e, dt); // v93: (skips the animation while it is off screen, catching up when seen)
  }
  slamTick(dt);
  hazardTick(dt);
  bossFxTick(dt);
  if (player) blizzardTick(dt);
  fxTick(dt);
  pileTick(dt);
  pouchTick();
  bossUi();
  zoneBanner();
  for (const [i, c] of dynamic.crystals.entries()) { c.position.y = 2.4 + Math.sin(now * 1.6 + i) * 0.4; c.rotation.y = now * 0.8 + i; }
  sbDt = dt;
  if (player) { player.mixer.update(dt); headPose(player); faceTick(player); myPetTick(dt); }
  for (const n of npcs) npcLife(n, dt);
  crewTick(dt); crewTags(); heroTag(); peersTick(dt); partyTick(); emoteTick(); bossShoutTick(); townTick(); letterTick(); if (snowFx) { snowFx.visible = where === 'frost'; if (snowFx.visible && player) snowFx.userData.tick(dt, player.pos.x, player.pos.z); } if (emberFx) { emberFx.visible = where === 'magma'; if (emberFx.visible && player) { emberFx.userData.tick(dt, player.pos.x, player.pos.z); magmaTick(dt); } } if (now > 45 && !document.body.classList.contains('nohint')) document.body.classList.add('nohint'); occluderTick(dt);
  guideTick(); chargeTick(); musicTick();
  if (now > shimAt) { shimAt = now + 0.1; shimmerTick(player, cosState().eq); }

  for (let i = lootPops.length - 1; i >= 0; i--) {
    const L = lootPops[i]; L.t += dt;
    L.sp.position.y += dt * (2.2 - L.t * 1.6); L.sp.material.opacity = Math.min(1, 2.4 - L.t * 1.4);
    if (L.t > 1.7) { scene.remove(L.sp); L.sp.material.dispose(); lootPops.splice(i, 1); }
  }
  for (const c of chests) { if (c.open && now > c.at) { c.open = false; c.m.visible = true; c.glow.visible = true; } if (!c.open) c.glow.intensity = 5 + Math.sin(now * 3 + c.x) * 2; }
  for (const r of doorRings) { const ph = (now * 0.7) % 1; r.scale.setScalar(1 + ph * 0.35); r.material.opacity = 0.85 - ph * 0.6; }
  for (const n of nodes) {
    if (!n.alive && now > n.respawnAt) {
      n.alive = true; n.full.visible = true; if (n.cut) n.cut.visible = false; if (n.maxHp) n.hp = n.maxHp;
      // now and then a tree or rock grows back golden: triple haul
      if (n.def.skill !== 'fishing' && rng() < 0.06) goldNode(n, true);
      if (n.full.userData.collider) n.full.userData.collider.r = 1.2;
    }
    if (n.golden && n.alive && rng() < dt * 6) burst(new THREE.Vector3(n.x + (rng() - 0.5) * 2, 0.6 + rng() * 2.6, n.z + (rng() - 0.5) * 2), '#ffd84a', 3, 2, 0.9);
    if (n.ring) {
      const ph = (now * 0.8 + n.x) % 1;
      n.ring.scale.setScalar(1 + ph * 0.8); n.ring.material.opacity = 0.9 - ph * 0.8;
      if (rng() < 0.03) burst(new THREE.Vector3(n.x, 0.2, n.z), '#ffffff', 2, 1.5);
    }
  }

  for (let i = projectiles.length - 1; i >= 0; i--) {
    const pr = projectiles[i];
    const step = pr.speed * dt;
    pr.mesh.position.addScaledVector(pr.dir, step); pr.left -= step;
    const pp = pr.mesh.position;
    // distance from a point to the stretch this shot just flew, so a fast frame can't skip past a monster
    const segD = (x, z) => { const ax = pp.x - pr.dir.x * step, az = pp.z - pr.dir.z * step, t = Math.max(0, Math.min(step, (x - ax) * pr.dir.x + (z - az) * pr.dir.z)); return Math.hypot(x - ax - pr.dir.x * t, z - az - pr.dir.z * t); };
    let hitSomething = false;
    if (pr.pierce) {
      // the slash wave cuts through: each foe is struck once, and it fades as it flies
      for (const e of enemies) if (e.hp > 0 && !pr.pierce.has(e) && e.state !== 'rising' && e.state !== 'gone' && e.inside === where && segD(e.pos.x, e.pos.z) < pr.R + (e.T.boss ? 1.2 : 0.3)) { pr.pierce.add(e); pr.onHit(e); }
      for (const c of crew) if (!pr.pierce.has(c) && isRival(c) && crewUp(c) && c.inside === where && Math.hypot(c.pos.x - pp.x, c.pos.z - pp.z) < pr.R) { pr.pierce.add(c); pr.onHit(c); }
      if (pr.pdmg) shotHitsPeer(pp, pr.R, pr.pdmg, null, pr.pierce);
      // it snaps open wide right after launch, then thins and fades as it runs out
      if (pr.kind === 'slash') {
        const life = Math.max(0, pr.left / pr.range), age = 1 - life, sz = pr.mesh.userData.size || 1;
        const open = Math.min(1, age * 6), wide = 0.5 + 0.7 * (1 - Math.pow(1 - open, 3)) + age * 0.25;
        pr.mesh.scale.set(wide * sz, 1, (0.8 + 0.2 * open) * sz);
        pr.mesh.children.forEach((m) => { m.material.opacity = m.userData.op * Math.min(1, life * 2.5); });
        if (!pr.clean && rng() < 0.7) burst(pp.clone().addScaledVector(pr.dir, 0.4), '#ffe9a8', 1, 1.5);
      } else if (rng() < 0.5) burst(pp.clone(), '#fff2c0', 1, 1);
      if (pr.left <= 0) { dropShot(pr); projectiles.splice(i, 1); }
      continue;
    }
    if (pr.seek) {
      // staff orbs curve gently towards the closest monster ahead of them
      let best = null, bd = 7;
      for (const e of enemies) if (e.hp > 0 && e.state !== 'rising' && e.state !== 'gone' && e.inside === where) { const dx = e.pos.x - pp.x, dz = e.pos.z - pp.z, d = Math.hypot(dx, dz); if (d < bd && (dx * pr.dir.x + dz * pr.dir.z) / (d || 1) > 0.5) { bd = d; best = e; } }
      if (best) { const want = tmpV.set(best.pos.x - pp.x, 0, best.pos.z - pp.z).normalize(); pr.dir.lerp(want, Math.min(1, dt * 5)).normalize(); }
    }
    if (pr.owner === 'player' || pr.owner === 'ally') {
      for (const e of enemies) if (e.hp > 0 && e.state !== 'rising' && e.state !== 'gone' && e.inside === where && Math.hypot(e.pos.x - pp.x, e.pos.z - pp.z) < 0.95) { pr.onHit(e); hitSomething = true; break; }
      if (!hitSomething) for (const c of crew) if (isRival(c) && crewUp(c) && c.inside === where && Math.hypot(c.pos.x - pp.x, c.pos.z - pp.z) < 0.95) { pr.onHit(c); hitSomething = true; break; }
      if (!hitSomething && pr.pdmg && shotHitsPeer(pp, 1.0, pr.pdmg, pr.pseen)) hitSomething = true;
    } else if (pr.tgt) {
      if (crewUp(pr.tgt) && Math.hypot(pr.tgt.pos.x - pp.x, pr.tgt.pos.z - pp.z) < 0.9) { pr.onHit(); hitSomething = true; }
    } else if (player && !player.dead && Math.abs(player.pos.y + 1.6 - pp.y) < 1.4 && Math.hypot(player.pos.x - pp.x, player.pos.z - pp.z) < 0.8) { pr.onHit(); hitSomething = true; }
    if (!hitSomething) for (const c of colliders) if (c.r > 0.9 && Math.hypot(c.x - pp.x, c.z - pp.z) < c.r * 0.8) { hitSomething = true; break; }
    if (hitSomething || pr.left <= 0) {
      if (pr.onEnd) pr.onEnd(pp.clone());
      burst(pp, pr.kind === 'dark' ? '#d6a8ff' : pr.kind === 'bolt' ? '#fff2c0' : '#8ff7ff', hitSomething ? 20 : 8, hitSomething ? 5 : 2);
      dropShot(pr); projectiles.splice(i, 1); continue;
    }
    if (pr.kind !== 'bolt' && rng() < 0.6) burst(pp, pr.kind === 'dark' ? '#d6a8ff' : '#bffaff', 1, 1);
  }

  for (const n of nodes) {
    if (!n.bar) continue;
    if (n.alive && n.hp < n.maxHp && now - n.lastHit > 10) n.hp = n.maxHp;
    let show = n.alive && n.hp < n.maxHp, v = null;
    if (show) { v = tmpV.set(n.x, n.cut ? 4.2 : 2.6, n.z).project(camera); show = v.z <= 1; }
    setShown(n.bar, show);
    if (show) { pin(n.bar, v); setW(n.bar.firstChild, (n.hp / n.maxHp) * 100); }
  }
  if (player) {
    arcHolder.position.set(player.pos.x, 0, player.pos.z); arcHolder.rotation.y = player.root.rotation.y;
    arcHolder.visible = !player.dead && !uiLock();
    arcFlash = Math.max(0, arcFlash - dt * 4);
    // v85: the facing wedge only shows in a fight (a monster close by) or as a flash when you swing; otherwise it's clutter
    if (now > (player.arcNearAt || 0)) { player.arcNearAt = now + 0.3; player.arcNear = enemies.some((e) => e.hp > 0 && e.state !== 'dead' && e.inside === where && e.root.visible && Math.hypot(e.pos.x - player.pos.x, e.pos.z - player.pos.z) < 12); }
    player.arcK = (player.arcK || 0) + ((player.arcNear ? 1 : 0) - (player.arcK || 0)) * Math.min(1, dt * 4);
    arcMat.opacity = 0.1 * player.arcK + arcFlash * 0.3;
    arcHolder.visible = arcHolder.visible && arcMat.opacity > 0.01;
  }

  // a monster's health bar only shows once it is hurt and still in the thick of it
  // (hit in the last few seconds, or right next to you), so a big fight doesn't fill the screen with bars
  for (const e of enemies) {
    if (e.T.boss) continue; // bosses use the big bar at the top
    let show = e.hp > 0 && e.hp < e.T.hp && e.state !== 'rising' && e.inside === where && !!player, v = null;
    if (show) {
      const d = Math.hypot(e.pos.x - player.pos.x, e.pos.z - player.pos.z);
      show = d < 30 && (now - (e.barAt || 0) < 6 || d < 9);
    }
    if (show) { v = tmpV.copy(e.pos).setY(3.3).project(camera); show = v.z <= 1; }
    setShown(e.bar, show);
    if (show) { pin(e.bar, v); setW(e.bar.firstChild, (e.hp / e.T.hp) * 100); }
    // v68: the monster's level floats over it when you're close (or fighting it), coloured by how it compares to you
    if (e.lvTag) {
      let tag = show;
      if (!tag && e.hp > 0 && e.state !== 'rising' && e.state !== 'dead' && e.inside === where && player && Math.hypot(e.pos.x - player.pos.x, e.pos.z - player.pos.z) < 13) { v = tmpV.copy(e.pos).setY(3.3).project(camera); tag = v.z <= 1; }
      setShown(e.lvTag, tag);
      if (tag) { pin(e.lvTag, v); lvTagSet(e.lvTag, e.T.lv, e.T.elite && (e.T.affixName || true)); }
    }
  }

  if (player && now - lastUi > 0.15) {
    lastUi = now;
    const gathering = player.task && player.task.type === 'node';
    const info = gathering
      ? { label: 'Stop', icon: ICONS[player.task.n.def.skill], hint: `${player.task.n.def.doing}…`, ok: true }
      : describe(swingTarget());
    const key = info.label + info.hint + info.ok;
    if (key !== lastAct) {
      lastAct = key;
      $('actionlabel').textContent = info.label; $('actionicon').src = info.icon; $('actionhint').textContent = info.hint;
      $('action').disabled = !info.ok;
    }
  }
  // bake the map picture once textures have had time to arrive, then once more to be safe
  if ((mapBaked === 0 && now > 2) || (mapBaked === 1 && now > 8)) { mapBaked++; bakeMap(); }
  if (player && now - lastMap > 0.1) { lastMap = now; setShown(mini, $('sheet').hidden); if (!mini.hidden) drawMap(mini, false); if (!bigMap.hidden) drawMap(bigMap.querySelector('canvas'), true); }
  if (player && now - lastSave > 6) { lastSave = now; save(); }

  dayTick(dt);
  const P = env.cur;
  if (dynamic.waterMat) dynamic.waterMat.uniforms.time.value = now;
  const fl = 0.85 + 0.15 * Math.sin(now * 17) + 0.1 * Math.sin(now * 7.3);
  if (dynamic.fireLight) dynamic.fireLight.intensity = 30 * fl * P.fire;
  dynamic.flames.forEach((f, i) => { f.scale.set(1, fl * (i ? 1.1 : 1), 1); f.rotation.y = now * (i ? -2 : 2); });
  if (dynamic.lavas && player) for (const L of dynamic.lavas) {
    if (Math.abs(L.x - player.pos.x) > 50 || Math.abs(L.z - player.pos.z) > 50) continue;
    L.hot.scale.setScalar(1 + Math.sin(now * 2 + L.x) * 0.12);
    if (rng() < dt * 3) burst(new THREE.Vector3(L.x + (rng() - 0.5) * L.r, 0.3, L.z + (rng() - 0.5) * L.r), rng() < 0.5 ? '#ffb02a' : '#ff5a1f', 3, 2.5, 2.5);
  }
  for (const c of clouds) { c.position.x += dt * 0.8; if (c.position.x > 110) c.position.x = -110; }

  const focus = player ? tmpF.copy(player.pos).setY(0) : tmpF.set(0, 0, 4);
  updateParticles(dt, now, focus);
  zoom += (zoomGoal - zoom) * (1 - Math.pow(0.0005, dt));
  const off = camOff.copy(CAM_OFF).multiplyScalar(zoom * (camera.aspect < 1 ? 1.3 : 1));
  if (scene.fog) { const ex = Math.max(0, off.length() - CAM_OFF.length()); scene.fog.near = 95 + ex; scene.fog.far = 230 + ex; } // v83: zooming out doesn't bury the land in haze
  const following = !(creator.open && player) && !bossIntro && !(camMoment && player && camMoment.t < camMoment.dur) && !(player && dlg && dlg.talky && talking && talking.actor && !$('dialog').hidden) && !(!player && !$('pick').hidden);
  if (!following) camFollow = false;
  bossIntroTick(dt); bossGateTick(); goonTick(); spellTick();
  if (creator.open && player) creatorCam(dt);
  else if (bossIntro) introCam(dt);
  else if (camMoment && player && camMoment.t < camMoment.dur) momentCam(dt);
  else if (player && dlg && dlg.talky && talking && talking.actor && !$('dialog').hidden) talkCam(dt);
  else if (!player && !$('pick').hidden) titleCam();
  else {
    if (camera.view && camera.view.enabled) { camera.clearViewOffset(); camera.updateProjectionMatrix(); }
    if (talkCam.near0 && camera.near !== talkCam.near0) { camera.near = talkCam.near0; camera.updateProjectionMatrix(); }
    // the camera glides after the hero, and so does the point it looks at, so it never snaps or
    // twitches; coming back from a cut-scene it eases round from wherever it was looking
    camAim.set(focus.x, 1.7, focus.z - 1.5);
    if (!camFollow) { camFollow = true; camera.getWorldDirection(camLook); camLook.multiplyScalar(off.length()).add(camera.position); }
    camPos.lerp(tmpV.copy(focus).add(off), 1 - Math.pow(0.002, dt));
    camLook.lerp(camAim, 1 - Math.pow(0.0006, dt));
    if (camLook.distanceToSquared(camAim) > 100) camLook.copy(camAim); // after a teleport, just be there
    camera.position.copy(camPos);
    camera.lookAt(camLook);
  }
  sky.position.copy(camera.position);
  const sd = P.sunDir;
  sun.position.set(focus.x + sd[0], sd[1], focus.z + sd[2]);
  sun.target.position.set(focus.x, 0, focus.z);
  cullActors();
  hillLift(1);
  render();
  hillLift(-1);
  previewTick();
  for (const r of culled) r.visible = true;
  culled.length = 0;
}

// Characters are drawn with culling off (their poses move outside their boxes), so every one
// on the map was drawn every frame, even miles away. Hide the ones the camera can't see just
// for the draw, then put them straight back so nothing else notices.
const _frus = new THREE.Frustum(), _pm = new THREE.Matrix4(), _sph = new THREE.Sphere(), culled = [];
let frusReady = false;
// v93: villagers and crew just off the edge of the screen skip their animation and posing (the most costly part
// of a busy village). The time they skipped is played on in one go when they come back into view, so a wave or
// a cheer still finishes on time. Uses last frame's view, with a wide margin so nobody pops.
function animSeen(a, dt) {
  const r = a.root;
  if (frusReady) {
    _sph.center.set(r.position.x, r.position.y + 1.5, r.position.z); _sph.radius = 6 * r.scale.x;
    if (!_frus.intersectsSphere(_sph)) { a.skipDt = Math.min(5, (a.skipDt || 0) + dt); return false; }
  }
  a.mixer.update(dt + (a.skipDt || 0)); a.skipDt = 0;
  return true;
}
function cullActors() {
  camera.updateMatrixWorld();
  _pm.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse); _frus.setFromProjectionMatrix(_pm); frusReady = true;
  const test = (root) => {
    if (!root || !root.visible) return;
    _sph.center.set(root.position.x, root.position.y + 1.5, root.position.z); _sph.radius = 3.5 * root.scale.x;
    if (!_frus.intersectsSphere(_sph)) { root.visible = false; culled.push(root); }
  };
  for (const e of enemies) test(e.root);
  for (const n of npcs) test(n.actor.root);
  for (const c of crew) test(c.actor.root);
}
addEventListener('pagehide', () => { if (!resetting) save(); });
// sound starts on the first key or tap (browsers require that)
for (const ev of ['pointerdown', 'keydown']) addEventListener(ev, () => { unlockAudio(); if (S.vol) setVolumes(S.vol.music, S.vol.sfx); }, { capture: true });
addEventListener('click', (e) => { if (e.target.closest && e.target.closest('button')) sfx('click'); }, { capture: true });
// pick the tune for where you are
let musicAt = 0;
// ---------- boss intros ----------
// The first time a boss notices you (and again after a while), the action pauses: black bars slide in,
// the camera swoops to the boss, it roars, and its name slams onto the screen.
const BOSS_TITLES = { boss_pyrrhax: 'Lord of the Magma Caverns', boss_pomp: 'In a Stolen Battle-Suit', boss_colossus: 'Guardian of the Old Kingdom', boss_mire: 'Bog Witch of Mire Hollow', boss_sogg: 'The Sunken Knight', boss_gobbler: 'Terror of Gobbler Marsh', boss_goon: 'Giant of the Stuffy Bog', boss_frost: 'Ice Queen of Frostwhisker Peaks', boss_crusher: 'Brute of the Grumble Crags', boss_gloom: 'Giant of Glimmerwood', boss_rattle: 'Terror of Haunted Hollow', boss_gagron: 'Fire Dragon of the Ember Cave' };
let bossIntro = null;
// ---------- sealed final bosses ----------
// A chapter's last boss stays behind a shimmering seal until you've beaten the one before it.
const BOSS_GATES = {
  // Chapter 1: the three shard guardians wake only once Gagron is beaten
  boss_crusher: { quest: 'st_dragon', beat: 'boss_gagron', who: 'Gagron the Hideous', r: 28 },
  boss_gloom: { all: [['st_crags', 'boss_crusher'], ['st_hollow', 'boss_rattle']], who: 'Bonecrusher and Captain Rattlebones', r: 28 },
  boss_rattle: { quest: 'st_dragon', beat: 'boss_gagron', who: 'Gagron the Hideous', r: 26 },
  boss_colossus: { quest: 'st_pomp', beat: 'boss_pomp', who: 'Sir Percival Pompington' },
  boss_frost: { quest: 'st_twins', beat: 'boss_twin_a', who: 'the Avalanche Twins' },
  boss_gobbler: { quest: 'st_lantern', who: 'Lantern Night', finish: true },
  boss_goon: { quest: 'st_sogg', beat: 'boss_sogg', who: 'Sir Soggington', r: 26 },
};
// a friend already inside the seal (so they've unlocked it) lets you in to help them
const friendInside = (e, g) => { if (!net.on) return false; const R = (g.r || SEAL_R) + 2; for (const p of net.peers.values()) if (p.where === e.inside && p.x !== undefined && Math.hypot(p.x - e.home.x, p.z - e.home.y) < R) return true; return false; };
const bossLocked = (e) => { const g = e && BOSS_GATES[e.type]; if (!g) return false; if (friendInside(e, g)) return false; const B = S.beat || {}, Q = (q) => S.quests[q] && S.quests[q].state === 'done'; if (g.all) return !(B[e.type] || g.all.every(([q, b]) => Q(q) || B[b])); if ((S.beat || {})[e.type] || (S.quests[g.quest] && S.quests[g.quest].state === 'done') || (g.beat && (S.beat || {})[g.beat])) return false; return true; };
const SEAL_R = 27; // v78: boss stages are bigger
let sealSaid = 0;
function bossGateTick() {
  if (!player || player.dead) return;
  for (const e of enemies) {
    if (!BOSS_GATES[e.type] || e.inside !== where) { if (e.seal) e.seal.visible = false; continue; }
    const locked = bossLocked(e), hx = e.home.x, hz = e.home.y, SR = BOSS_GATES[e.type].r || SEAL_R;
    if (!e.seal) {
      // a faint wall of light round the stage
      const m = new THREE.Mesh(new THREE.CylinderGeometry(SR, SR, 7, 72, 1, true), new THREE.MeshBasicMaterial({ color: '#c9a8ff', transparent: true, opacity: 0.16, depthWrite: false, fog: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending }));
      m.position.set(hx, 3.5, hz); m.layers.set(1); scene.add(m); e.seal = m;
    }
    const d = Math.hypot(player.pos.x - hx, player.pos.z - hz);
    e.seal.visible = locked && d < SR + 30;
    if (!locked) continue;
    e.seal.material.opacity = 0.1 + 0.08 * Math.sin(now * 2) + (d < SR + 4 ? 0.12 : 0);
    if (d < SR + 0.8) {
      const k = (SR + 0.8) / (d || 1);
      player.pos.x = hx + (player.pos.x - hx) * k; player.pos.z = hz + (player.pos.z - hz) * k;
      if (performance.now() - sealSaid > 4000) { sealSaid = performance.now(); toast(`A magic seal blocks the way. ${BOSS_GATES[e.type].finish ? 'Finish' : 'Beat'} ${BOSS_GATES[e.type].who} first.`, ICONS.star); burst(player.pos.clone().setY(1.5), '#c9a8ff', 20, 4); }
    }
  }
}
function bossIntroTick(dt = 0) {
  if (bossIntro) {
    bossIntro.t += Math.min(dt, 0.1); // frame time, capped, so a hitch never skips the show
    // the bars and title card follow the same clock, so they stay in step with the camera
    const B = bossIntro, talky = B.lines.length > 0, start = B.kind === 'intro' ? 2.5 : 0.6;
    const at = talky ? Math.min(B.t, B.kind === 'intro' && B.t < start ? B.t : 1.5) : B.t;
    for (const el of $('bossintro').children) el.style.animationDelay = `-${at.toFixed(3)}s`;
    if (talky && B.t >= start) {
      if (B.li < 0 || B.t - B.lineAt > (B.lineLen || 4)) bossNextLine();
    }
    const over = talky ? B.li >= B.lines.length : B.t > 3.2;
    if (over || !player || player.dead || (B.kind === 'intro' && B.e.hp <= 0)) endBossIntro();
    return;
  }
  if (!player || creator.open || player.dead) return;
  for (const e of enemies) {
    // only a boss that has actually come for you (not one just wandering about its stage) starts its intro
    if (!e.T.boss || e.hp <= 0 || e.inside !== where || ['idle', 'walk', 'return', 'dead'].includes(e.state)) continue;
    if (e.T.world || (e.introAt && (now - e.introAt < 150 || e.hp < e.T.hp))) continue;
    if (beatenBoss(e)) { e.introAt = now; continue; } // seen it already: straight into the fight
    if (Math.hypot(e.pos.x - player.pos.x, e.pos.z - player.pos.z) > 26) continue;
    startBossIntro(e); return;
  }
}
// What each boss says: before the fight, when it gets low on health, and when it is beaten.
// ['h', text] lines are your hero talking back.
const POMP_BOSSES = ['boss_gagron', 'boss_crusher', 'boss_gloom', 'boss_rattle', 'boss_frost', 'boss_gobbler'];
const BOSS_LINES = {
  boss_pyrrhax: { intro: ['Mmm. Another little snack climbs all the way down into my Heart.', ['h', 'Are you... in charge of the dragons?'], 'I am Pyrrhax the Ashen. I was old when your king was an egg. Now hold still.'],
    low: 'You sting like an ember, little one. But embers go OUT.', defeat: ['*the great dragon sinks into the lava with a long, tired sigh*', ['h', 'I... actually did it.'], 'Hmph. Not bad. Not bad at all. Take my heart. I have a spare.'] },
  boss_pomp: { intro: ['Ah, the little helper! Admire my new suit. Rockets! Lasers! A cup holder!', ['h', 'That is Professor Tinkerwell\'s suit. And you work for the Dark King?!'], 'He promised me GLORY. Statues! Songs! My face on every coin! You would not understand.', 'Now hold still while I become a legend!'],
    low: 'Not the paint! Do you know how much this gold leaf costs?!', defeat: ['*sniff* The suit is ruined. My hair is ruined. EVERYTHING is ruined.', ['h', 'Why did you do it?'], 'Nobody ever cheered for me. Not once. The Dark King said they would...', 'He has a castle, you know. It FLIES. I was going to have the room with the balcony.'] },
  boss_colossus: { intro: ['*CLANK* *WHIRR* ...INTRUDER. DETECTED.', ['h', 'That is the biggest robot I have ever seen.'], 'I. AM. THE. BRASSBOLT. COLOSSUS. THE WARDSTONE. IS. MINE.'],
    low: 'WARNING. WARNING. SPRINGS. COMING. LOOSE.', defeat: ['*CLUNK* ...POWER. FAILING.', ['h', 'The Wardstone! It is in its chest!'], 'THANK. YOU. I. WAS. VERY. TIRED.', '*the ground rumbles... something enormous rises in the north*'] },
  boss_mire: { intro: ['Visitors! How lovely. Come closer, dearie, the cauldron is nice and warm.', ['h', 'What are you cooking?'], 'Oh, just a little something for a friend of mine. A BIG friend. A HUNGRY friend.'],
    low: 'My beautiful wrinkles! You scuffed them!', defeat: ['Fine! FINE! Yes, I fed the Gobbler. Boots, boats, bridges, all of it.', ['h', 'Why?!'], 'The Dark King promised to make me young again. Young! Do you know how creaky my knees are?', 'He never kept his word, of course. They never do...'] },
  boss_sogg: { intro: ['*glub* WHO DISTURBS SIR PERCIVAL SOGGINGTON?', ['h', 'Wait, another Sir Percival?'], 'There is only ONE Sir Percival! The other one is a fraud with shiny armour! CHARGE!'],
    low: 'My armour is filling with tadpoles!', defeat: ['Oh... oh dear. A hundred years asleep and I attack the first nice person I see.', 'That witch woke me with a spell. Listen, young hero: the Marsh Wardstone is not lost.', 'The Gobbler SWALLOWED it. The very night the Heartstone cracked.'] },
  boss_goon: { intro: ['*sniiiiiff* Who\'s there? Cub closer, I cad\'t see you. Or smell you. I cad\'t smell ADYTHIG.', ['h', 'Are you Goonshoe?'], 'Goonshoe the Bogdweller! The odly giant who cad live by the Gobbler\'s pool. You kdow why? *SNORT* By dose has beed blocked for TWELVE YEARS.', ['h', 'That sounds awful, actually.'], 'It IS awful! ...Dow go away before I sdeeze od you.'],
    low: '*sniff* Doh, I\'b goig to cry, ad thed it\'ll get WORSE!', defeat: ['*sniff*... Fide. Take the ladtern oil.', ['h', 'Have you tried steam? Hot tea?'], '...Steab? Dobody ever told be about steab.', 'Mother Mire said I would get a dew dose if I guarded the pool. A DEW DOSE! She lied.'] },
  boss_gobbler: { intro: ['*BURRRRP*', ['h', 'Excuse YOU.'], '*gurgle gurgle* ...HUNGRY.'],
    low: '*sad gurgle*', defeat: ['*HURK*', ['h', 'It coughed something up!'], ['h', 'The Wardstone! But it\'s... split in two?'], '*tiny burp* ...sorry.'] },
  boss_gagron: { intro: ['WHO dares walk into my beautiful cave?', ['h', 'Um, hello? Are you Gagron the Hideous?'], 'HIDEOUS?! Who keeps calling me that?! I will roast you for that, tiny hero!'],
    low: 'Not the face! Anything but the face!', defeat: ['Ugh... my chest... something is coming loose...', ['h', 'The shard! It was stuck inside you!'], 'Oh. OH. That feels SO much better. That nasty thing was whispering to me for weeks.', 'I think... I am shrinking? I am going to the village. I need a nap and a biscuit.', ['h', 'Wait, you were being controlled?'], 'Somebody threw that shard into my cave on purpose. Find them, little hero.'] },
  boss_crusher: { intro: ['BONECRUSHER SMASH!', 'Mum said I can keep the shiny rock if I smash everyone who comes!', ['h', 'Your mum said that?']],
    low: "Ow! I'm telling my mum!", defeat: ['MUUUUM! The hero was mean to me!', 'Big Harold gave me the shiny rock! Go bother HIM!'] },
  boss_gloom: { intro: ['Ah. More colour, walking right into my grey little forest.', ['h', 'You must be Harold.'], 'HAROLD THE GROTESQUE. Look at me! Pale as porridge, freckles like spilled pepper. Everyone LAUGHED.', ['h', 'So you stole all the colours?'], 'He promised me that if the whole world went grey, nobody would ever laugh at me again. Now hold STILL.'],
    low: 'Stop sparkling at me! It makes my freckles itch!', defeat: ["The colours... they're coming back. Ugh.", ['h', 'Who promised you all this, Harold?'], 'Someone close to your king. Shiny boots. Very shiny. That is all I know, I swear.', "...The colours are quite pretty, actually."] },
  boss_rattle: { intro: ['Yarr! Who goes there? Have ye seen me ship?', ['h', 'Your ship? This is a graveyard.'], 'No ship? Then ye be walkin\' the plank!'],
    low: 'Me bones! Me lovely bones!', defeat: ['Arr... I only wanted me ship back...', 'If ye ever find a boat, tell her old Rattlebones misses her.', 'And beware the giant in Glimmerwood. Harold. He be the one who handed out the shards.'] },
  boss_frost: { intro: ['Another warm little visitor. How dreadfully cosy.', ['h', 'Stop freezing everything, Your Majesty!'], 'Soon every land will be as quiet and lovely as mine. Frozen SOLID!'],
    defeat: ['Wait... stop! Look at the sky!', ['h', "It's... turning purple?"], 'You fool! My cold was the only thing slowing the dark magic down!', 'Without my snow, the Wardstone of the North will crack. Go to Elder Mittens. Hurry!'] },
  boss_grumble: { intro: ['WHO walks on Grumblefrost\'s path?!', ['h', 'Just passing through!'], 'Nobody passes! Grumblefrost guards the Queen. Grumblefrost ROLL you flat!'],
    defeat: ['Grumblefrost... sleepy now...', 'Wake Grumblefrost in spring. Or never. Never is good.'] },
  boss_twin_a: { intro: ['Two heroes against one? No, no...', 'TWO twins against one hero! Ha!', ['h', 'Can we talk about this?'], 'Hurt one of us and you hurt both. Try it!'],
    defeat: ['Sleet... we lost...', 'At least we lost TOGETHER.'] },
  thornbury_boss: { intro: ['Oi! Everything in Thornbury is MINE now!', ['h', 'Give it back!'], 'Ha! Including your pockets!'],
    low: 'Hands off my loot!', defeat: ['Alright, alright! Take your town back.', "I'm keeping the spoons, though."] },
  mossbrook_boss: { intro: ["Darling, you're just in time for my magic show!", 'For my next trick, I shall make YOU disappear!'],
    low: "You're ruining my big finale!", defeat: ['Nobody appreciates true art...'] },
  cinderholt_boss: { intro: ['KNEEL before the Lord of Cinderholt!', "It is very hot in this armour, so let's make this quick."],
    low: 'My armour is getting toasty!', defeat: ["I'm moving somewhere with... less lava."] },
};
// Once you have beaten a boss, its intro and defeat talk never play again for you.
const beatenBoss = (e) => [e.type, e.T.twin].some((k) => k && ((S.beat || {})[k] || Object.keys(QUESTS).some((q) => QUESTS[q].bossType === k && S.quests[q] && S.quests[q].state === 'done')));
function bossNextLine() {
  const B = bossIntro; B.li++; B.lineAt = B.t;
  const el = $('bosstalk');
  if (B.li >= B.lines.length) { el.hidden = true; return; }
  const ln = B.lines[B.li], hero = Array.isArray(ln), text = hero ? ln[1] : ln, e = B.e;
  B.lineLen = 5 + text.length * 0.09; // plenty of time to read; click or E moves on sooner
  const face = hero ? portrait(S.look) : e.T.look ? portrait({ ...NPC_BASE, ...e.T.look }) : null;
  el.className = hero ? 'hero' : 'boss';
  el.innerHTML = `<div class="bt-face">${face ? `<img src="${face}" alt="">` : `<span>${e.T.dragon ? '🐉' : '💀'}</span>`}</div><div class="bt-body"><b></b><p></p><small>Click or press E</small></div>`;
  el.querySelector('b').textContent = hero ? heroName() : e.T.name; el.querySelector('p').textContent = text;
  el.hidden = false; el.classList.remove('pop'); void el.offsetWidth; el.classList.add('pop');
  if (hero) player.talkUntil = now + 1.2; else { e.play(e.clips.Cheer ? 'Cheer' : 'Idle_Combat', { once: true, fade: 0.15 }); sfx('slam'); }
  $('bossintro').classList.add('talking');
}
// Every press of E (or click) moves on straight away, even during the opening, so spamming E skips a scene fast.
function bossSkip() {
  const B = bossIntro, ms = performance.now(); if (!B || !B.lines.length || ms - (B.skipAt || 0) < 120) return;
  B.skipAt = ms;
  if (B.li < 0) B.t = Math.max(B.t, B.kind === 'intro' ? 2.5 : 0.6);
  bossNextLine();
}
// A boss shouts when it gets low on health: it reels back for a moment and the line pops up over its head.
let shoutEl = null;
function bossShout(e) {
  const L = BOSS_LINES[e.type]; if (!L || !L.low) return;
  if (!shoutEl) { shoutEl = document.createElement('div'); shoutEl.className = 'bossshout'; document.body.appendChild(shoutEl); }
  shoutEl.textContent = L.low; shoutEl.dataset.until = String(now + 2.6); shoutEl.e = e;
  shoutEl.classList.remove('pop'); void shoutEl.offsetWidth; shoutEl.classList.add('pop');
  e.staggerUntil = now + 0.8; burst(e.pos.clone().setY(3), '#ff6b5a', 40, 6, 1.2); sfx('slam');
}
function bossShoutTick() {
  if (!shoutEl) return;
  const e = shoutEl.e, on = e && now < +shoutEl.dataset.until && e.hp > 0 && e.inside === where;
  setShown(shoutEl, on); if (!on) return;
  const v = tmpV.copy(e.pos).setY((e.T.scale || 2) * 2.4 + 1.5).project(camera);
  pin(shoutEl, v);
}
function startBossScene(e, kind, custom) {
  requeueLetter(); closeDialog(); closeSheet(); cancelTask(); keys.clear(); moveTarget = null;
  const lines = custom || (BOSS_LINES[e.type] || {})[kind] || [];
  bossIntro = { e, t: 0, kind, lines, li: -1, lineAt: 0 };
  const el = $('bossintro');
  el.innerHTML = '<div class="bi-bar top"></div><div class="bi-bar bot"></div>';
  el.hidden = false; el.classList.remove('go', 'talking'); void el.offsetWidth; el.classList.add('go');
}
function startBossIntro(e) {
  e.introAt = now; e.lowSaid = false; requeueLetter(); closeDialog(); closeSheet(); cancelTask(); keys.clear(); moveTarget = null;
  bossIntro = { e, t: 0, kind: 'intro', lines: (BOSS_LINES[e.type] || {}).intro || [], li: -1, lineAt: 0 };
  $('bossintro').classList.remove('talking');
  e.face(player.pos.x, player.pos.z);
  e.play(e.clips.Cheer ? 'Cheer' : e.T.dragon ? 'Spellcasting' : 'Idle_Combat', { once: true, fade: 0.15 });
  const el = $('bossintro');
  el.innerHTML = `<div class="bi-bar top"></div><div class="bi-bar bot"></div><div class="bi-card"><small>${BOSS_TITLES[e.type] || e.T.title || 'A fearsome foe'}</small><b>${e.T.name}</b></div>`;
  el.hidden = false; el.classList.remove('go'); void el.offsetWidth; el.classList.add('go');
  sfx('bossintro'); later(0.9, () => sfx('slam'));
  later(0.9, () => { if (bossIntro) burst(e.pos.clone().setY(2), '#ff6b5a', 60, 8, 1.6); });
}
function endBossIntro() {
  const e = bossIntro.e, kind = bossIntro.kind; bossIntro = null;
  if (e.type === 'pomp') { later(0.1, pompLeave); }
  // a big boss just lost: here comes Pompington to steal the glory
  else if (kind === 'defeat' && POMP_BOSSES.includes(e.type) && !(S.pompSeen || {})[e.type]) {
    S.pompSeen = { ...(S.pompSeen || {}), [e.type]: 1 }; const be = e;
    later(1.2, () => { if (!bossIntro && !player.dead && !roulette) pompArrive(be); });
  }
  $('bossintro').hidden = true; $('bosstalk').hidden = true;
  if (e.hp > 0) { e.state = 'chase'; e.play('Idle_Combat'); }
}
function introCam(dt) {
  const e = bossIntro.e, k = Math.min(1, bossIntro.t / 0.8);
  const p = player.pos, dx = e.pos.x - p.x, dz = e.pos.z - p.z, d = Math.hypot(dx, dz) || 1;
  const big = e.T.scale || 2;
  if (e.type === 'pomp') {
    // a side-on two-shot for a person-sized chat, so both faces show
    const mx = (p.x + e.pos.x) / 2, mz = (p.z + e.pos.z) / 2, nx = -dz / d, nz = dx / d;
    const sx = nz < 0 ? -1 : 1; // always film from the camera's usual (south) side
    const want = tmpV.set(mx + nx * sx * 19, 6.5, mz + nz * sx * 19);
    camPos.lerp(want, 1 - Math.pow(0.02, dt)); camera.position.copy(camPos); camera.lookAt(mx, 1.9, mz);
    return;
  }
  // stand in front of the boss, looking up at it
  const back = 9 + big * 3.4 - k * 1.5; // starts wide and creeps in
  // swing round to the side a little, so your hero never blocks the view of the boss
  const sw = 0.6, ux = (dx / d) * Math.cos(sw) - (dz / d) * Math.sin(sw), uz = (dx / d) * Math.sin(sw) + (dz / d) * Math.cos(sw);
  const want = tmpV.set(e.pos.x - ux * back, 2.5 + big * 1.5, e.pos.z - uz * back);
  camPos.lerp(want, 1 - Math.pow(0.02, dt) * (1 - k * 0.5));
  camera.position.copy(camPos);
  camera.lookAt(e.pos.x, 1.2 + big * 1.0, e.pos.z);
}
function musicTick() {
  if (now < musicAt) return; musicAt = now + 0.5;
  if (!S.started || creator.open) { playMusic('title'); return; }
  const boss = player && enemies.some((e) => e.T.boss && e.inside === where && e.hp > 0 && (e.state === 'chase' || e.state === 'slam') && Math.hypot(e.pos.x - player.pos.x, e.pos.z - player.pos.z) < 32);
  if (boss) playMusic('boss');
  else if (where === 'cave') playMusic('cave');
  else if (LANDS[where]) playMusic(where === 'magma' || where === 'marsh' || where === 'sands' ? where : 'frost');
  else if (where !== 'out' || (player && Math.hypot(player.pos.x, player.pos.z) < 50) || (player && Math.hypot(player.pos.x - 4, player.pos.z + 64) < 28)) playMusic('village');
  else playMusic('field');
}

// ---------- hero creator ----------
// A full-screen character screen: the hero turns on the left (drag to spin), choices on the right.
const NAME_IDEAS = ['Pip', 'Rowan', 'Elara', 'Bram', 'Juniper', 'Tamsin', 'Fen', 'Wren', 'Corin', 'Maeve', 'Odo', 'Lyra', 'Hollis', 'Briar', 'Cass', 'Nell', 'Alden', 'Isolde', 'Thorne', 'Mira', 'Toby', 'Saffron', 'Gideon', 'Posy'];
const creator = { open: false, mode: 'new', tab: 'body', yaw: 0, drag: null, close: false, before: null, light: null };
const uiLock = () => !$('pick').hidden || creator.open || !!roulette || !!bossIntro;
// Online, your name is your account's username: it is unique, so nobody can pretend to be someone else.
const heroName = () => (net.on && net.user ? net.user.name : (S.name || '').trim() || 'Hero');
function cleanName(v) { return v.replace(/[^\p{L}\p{N} '\-]/gu, '').replace(/\s+/g, ' ').slice(0, 16); }
function randomLook() {
  const pickKey = (o, skip = []) => { const k = Object.keys(o).filter((x) => !skip.includes(x)); return k[Math.floor(Math.random() * k.length)]; };
  const L = S.look;
  L.skin = pickKey(SKIN_TONES, Math.random() < 0.85 ? ['green', 'blue'] : []);
  L.hair = pickKey(HAIR_STYLES, ['none']); L.hairLen = L.sex === 'f' ? pickKey(HAIR_LENGTHS, ['short']) : pickKey(HAIR_LENGTHS);
  L.hairCol = pickKey(HAIR_COLOURS); L.eyes = pickKey(EYE_COLOURS); L.eyeStyle = pickKey(EYE_STYLES, ['classic']);
  L.mouth = pickKey(MOUTHS); L.mark = Math.random() < 0.5 ? 'none' : pickKey(MARKS);
  L.outfit = pickKey(LOOK_COLOURS); L.trim = pickKey(LOOK_COLOURS); L.ears = Math.random() < 0.25 ? 'elf' : 'human';
  L.head = pickKey(HEAD_SIZES); L.hat = false;
  L.beard = L.sex === 'm' && Math.random() < 0.3 ? pickKey(BEARDS, ['none']) : 'none';
}
// Swap the hero's body (male knight or female rogue) without losing where they stand.
function rebuildHero() {
  if (!player) return;
  const pos = player.root.position.clone(), rot = player.root.rotation.y;
  for (const [k, g] of hairCache) if (k.endsWith(`|${HERO_HAIR.uid}`)) g.removeFromParent();
  for (const t of [tool, rod, pick]) if (t) t.removeFromParent();
  sbSet(player, false);
  scene.remove(player.root);
  const hp = S.hp;
  startHero();
  S.hp = hp; player.root.position.copy(pos); player.root.rotation.y = rot;
}
// the Mythic Dark Skeleton look swaps your whole body for a skeleton's
const isSkel = (cos) => { const c = cos && cos.outfit && COS.outfit[cos.outfit]; return !!(c && c.skin === 'skeleton'); };
const heroSkel = () => isSkel(cosState().eq);
function heroModel() { return heroSkel() ? G.skel_minion : S.look.sex === 'f' ? G.heroine : G.knight; }
const SKEL_HIDE = ['Skeleton_Blade_1'];
// dark bones, a tattered violet cloak and glowing eyes (or the colours of the skeleton skin worn)
function skelPaint(a, c = {}) {
  a.root.traverse((o) => {
    if (!o.isMesh || !o.userData.mats || Array.isArray(o.userData.mats.toon) || !/^Skeleton_/.test(o.name)) return;
    if (!o.userData.ownMats) { o.userData.ownMats = { std: o.userData.mats.std.clone(), toon: o.userData.mats.toon.clone() }; o.userData.ownMats.toon.onBeforeCompile = o.userData.mats.toon.onBeforeCompile; o.userData.mats = o.userData.ownMats; o.material = styled.on ? o.userData.mats.toon : o.userData.mats.std; }
    const eyes = /_Eyes$/.test(o.name), cloak = /_Cloak$/.test(o.name);
    for (const m of [o.userData.mats.std, o.userData.mats.toon]) {
      if (eyes) { m.color.set(c.eye || '#d9a8ff'); if (m.emissive) m.emissive.set(c.eyeGlow || '#a050ff').multiplyScalar(1.2); continue; }
      colourise(m, cloak ? 0.9 : (c.boneMix ?? 0.55)); m.color.set(cloak ? (c.cloak || '#3a2458') : (c.bone || '#5a5470'));
      if (m.emissive) m.emissive.set(cloak ? (c.cloakGlow || '#1a0830') : (c.boneGlow || '#120c22'));
    }
  });
}
// The female body has no sword, shield or helmet of its own, so it borrows the knight's.
function borrowKnightGear() {
  if (heroModel() === G.knight) return;
  const src = {}; G.knight.scene.traverse((o) => { if (['1H_Sword', 'Badge_Shield', 'Knight_Helmet'].includes(o.name)) src[o.name] = o; });
  const bones = {}; player.root.traverse((o) => { if (o.isBone) bones[o.name] = o; });
  for (const [nm, o] of Object.entries(src)) {
    const parent = o.parent && bones[o.parent.name];
    if (!parent) continue;
    const m = o.clone(true); stylize(m); parent.add(m);
    if (nm === '1H_Sword') player.base.weapon = m;
    if (nm === 'Badge_Shield') player.base.shield = m;
  }
}
const swatchRow = (part, set) => `<div class="cc-swatches">${Object.entries(set).map(([k, [nm, c]]) => `<button class="cc-sw" data-part="${part}" data-val="${k}" title="${nm}" aria-label="${nm}" aria-pressed="${S.look[part] === k}" style="--c:${c}"></button>`).join('')}</div>`;
const chipRow = (part, set) => `<div class="cc-chips">${Object.entries(set).map(([k, nm]) => `<button class="cc-chip" data-part="${part}" data-val="${k}" aria-pressed="${S.look[part] === k}">${Array.isArray(nm) ? nm[0] : nm}</button>`).join('')}</div>`;
const picRow = (part, set, crop) => `<div class="cc-pics">${Object.entries(set).map(([k, nm]) => `<button class="cc-pic" data-part="${part}" data-val="${k}" aria-pressed="${S.look[part] === k}"><img alt="" src="${facePreview({ ...S.look, [part]: k }, crop)}"><span>${nm}</span></button>`).join('')}</div>`;
const shadeSlider = (k) => `<label class="cc-shade"><span>Darker</span><input type="range" min="-100" max="100" step="5" data-shade="${k}" value="${Math.round((S.look[k] || 0) * 100)}" aria-label="Lighter or darker"><span>Lighter</span></label>`;
const field = (label, body, note = '') => `<section class="cc-field"><h4>${label}${note ? `<small>${note}</small>` : ''}</h4>${body}</section>`;
function renderCreator() {
  const L = S.look, el = $('creator');
  const tabs = { body: 'Body', face: 'Face', hair: 'Hair', outfit: 'Outfit' };
  let body = '';
  if (creator.tab === 'body') {
    body = field('Body', `<div class="cc-sex">${Object.entries(SEXES).map(([k, nm]) => `<button class="cc-sexbtn" data-part="sex" data-val="${k}" aria-pressed="${L.sex === k}"><b>${k === 'm' ? '&#9794;' : '&#9792;'}</b>${nm}</button>`).join('')}</div>`)
      + field('Skin tone', swatchRow('skin', SKIN_TONES) + shadeSlider('skinShade'))
      + field('Head size', chipRow('head', HEAD_SIZES))
      + field('Height', `<label class="cc-shade"><span>Shorter</span><input type="range" min="-100" max="100" step="5" data-shade="height" value="${Math.round((L.height || 0) * 100)}" aria-label="Height"><span>Taller</span></label>`)
      + field('Ears', chipRow('ears', { human: 'Round', elf: 'Pointy elf' }));
  } else if (creator.tab === 'face') {
    body = field('Eyes', picRow('eyeStyle', EYE_STYLES, 'eyes'))
      + field('Eye colour', swatchRow('eyes', EYE_COLOURS) + shadeSlider('eyeShade'))
      + field('Mouth', picRow('mouth', MOUTHS, 'mouth'))
      + field('Face marks', picRow('mark', MARKS, 'mark'))
      + field('Facial hair', chipRow('beard', BEARDS), 'matches your hair colour');
  } else if (creator.tab === 'hair') {
    body = field('Hair style', chipRow('hair', HAIR_STYLES))
      + (L.hair === 'none' ? '' : field('Length', chipRow('hairLen', HAIR_LENGTHS), 'how far it falls down your back'))
      + field('Hair colour', swatchRow('hairCol', HAIR_COLOURS) + shadeSlider('hairShade'), 'eyebrows match');
  } else {
    body = field('Outfit colour', swatchRow('outfit', LOOK_COLOURS) + shadeSlider('outfitShade'))
      + field('Cape colour', swatchRow('trim', LOOK_COLOURS) + shadeSlider('trimShade'))
      + field('Wear', `<div class="cc-chips"><button class="cc-chip" id="cc-cape" aria-pressed="${L.cape}">Cape</button><button class="cc-chip" id="cc-hat" aria-pressed="${L.hat}">Helmet</button></div>`, 'a helmet hides your hair')
      + '<p class="cc-note">Armour you find changes the colour of your arms and legs.</p>';
  }
  const isNew = creator.mode === 'new';
  el.innerHTML = `<div class="cc-stage" id="cc-stage" aria-hidden="true"><div class="cc-zoom"><button id="cc-zface" aria-pressed="${creator.close}">Face</button><button id="cc-zbody" aria-pressed="${!creator.close}">Full body</button></div><p class="cc-spin">Drag to turn your hero</p></div>
    <div class="cc-panel panel">
      <h2 class="cc-title">${isNew ? 'Create your hero' : 'Change your look'}</h2>
      ${net.on ? `<label class="cc-name"><span>Name</span><input id="cc-name" value="${heroName().replace(/"/g, '&quot;')}" disabled></label><p class="cc-namehint" id="cc-namehint">Online, your hero uses your username.</p>` : `<label class="cc-name"><span>Name</span><input id="cc-name" maxlength="16" autocomplete="off" spellcheck="false" value="${(S.name || '').replace(/"/g, '&quot;')}" placeholder="Name your hero"><button id="cc-rname" title="Pick a name for me" aria-label="Pick a name for me">&#127922;</button></label>
      <p class="cc-namehint" id="cc-namehint">Up to 16 letters, numbers, spaces, ' or -</p>`}
      <div class="cc-tabs" role="tablist">${Object.entries(tabs).map(([k, nm]) => `<button role="tab" data-tab="${k}" aria-selected="${creator.tab === k}">${nm}</button>`).join('')}</div>
      <div class="cc-body">${body}</div>
      <div class="cc-foot"><button id="cc-random">&#127922; Surprise me</button>${isNew ? '' : '<button id="cc-cancel">Cancel</button>'}<button id="cc-done" class="primary">${isNew ? 'Begin adventure' : 'Done'}</button></div>
    </div>`;
  const scroll = creator.scroll || 0; el.querySelector('.cc-body').scrollTop = scroll;
  el.querySelector('.cc-body').addEventListener('scroll', (e) => { creator.scroll = e.target.scrollTop; });
  el.querySelectorAll('[data-tab]').forEach((b) => { b.onclick = () => { creator.tab = b.dataset.tab; creator.scroll = 0; creator.close = creator.tab === 'face' || creator.tab === 'hair'; renderCreator(); }; });
  el.querySelectorAll('[data-part]').forEach((b) => {
    b.onclick = () => {
      const part = b.dataset.part, val = b.dataset.val, was = L[part];
      L[part] = val;
      if (['hair', 'hairLen', 'hairCol', 'eyeStyle', 'eyes', 'mouth', 'mark', 'skin', 'ears'].includes(part)) L.hat = false;
      if (part === 'sex' && was !== val) {
        // swap the starter hair if it is still the other body's starter
        const D = { m: ['hero', 'short'], f: ['hime', 'long'] }, o = D[was], n = D[val];
        if (o && L.hair === o[0] && L.hairLen === o[1]) { L.hair = n[0]; L.hairLen = n[1]; }
        rebuildHero();
      }
      else applyLook();
      player.blinkAt = now + 1.5;
      renderCreator();
    };
  });
  let shadeAt = 0;
  el.querySelectorAll('[data-shade]').forEach((r) => {
    const upd = () => { L[r.dataset.shade] = +r.value / 100; const t = performance.now(); if (t - shadeAt > 60) { shadeAt = t; applyLook(); } };
    r.oninput = upd; r.onchange = () => { L[r.dataset.shade] = +r.value / 100; applyLook(); };
    r.ondblclick = () => { r.value = 0; r.onchange(); };
  });
  const nm = $('cc-name');
  nm.oninput = () => {
    const v = cleanName(nm.value), hint = $('cc-namehint');
    hint.textContent = v !== nm.value ? "Only letters, numbers, spaces, ' and - work in names" : `${v.length} / 16${v.trim() ? '' : ' · leave it empty and you will be called Hero'}`;
    hint.classList.toggle('warn', v !== nm.value);
    if (v !== nm.value) nm.value = v;
    S.name = v; updateTitle();
  };
  nm.onkeydown = (e) => { if (e.key === 'Enter') { nm.blur(); } e.stopPropagation(); };
  if ($('cc-rname')) $('cc-rname').onclick = () => { S.name = NAME_IDEAS[Math.floor(Math.random() * NAME_IDEAS.length)]; nm.value = S.name; updateTitle(); };
  $('cc-random').onclick = () => { const sex = S.look.sex; randomLook(); S.look.sex = sex; applyLook(); renderCreator(); };
  $('cc-done').onclick = () => closeCreator(true);
  if ($('cc-cancel')) $('cc-cancel').onclick = () => closeCreator(false);
  if ($('cc-cape')) $('cc-cape').onclick = () => { L.cape = !L.cape; applyLook(); renderCreator(); };
  if ($('cc-hat')) $('cc-hat').onclick = () => { L.hat = !L.hat; applyLook(); renderCreator(); };
  $('cc-zface').onclick = () => { creator.close = true; renderCreator(); };
  $('cc-zbody').onclick = () => { creator.close = false; renderCreator(); };
  const st = $('cc-stage');
  st.onpointerdown = (e) => { creator.drag = { x: e.clientX, yaw: creator.yaw }; st.setPointerCapture(e.pointerId); };
  st.onpointermove = (e) => { if (creator.drag) creator.yaw = creator.drag.yaw + (e.clientX - creator.drag.x) * 0.012; };
  st.onpointerup = st.onpointercancel = () => { creator.drag = null; creator.idleAt = now + 2.5; };
}
function openCreator(mode = 'edit') {
  if (!player) return;
  closeSheet(); if (talking) closeDialog(); cancelTask(); moveTarget = null; keys.clear();
  creator.open = true; creator.mode = mode; creator.yaw = 0.35; creator.idleAt = now + 1; creator.scroll = 0;
  creator.before = { look: { ...S.look }, name: S.name };
  if (mode === 'new' && !S.name) S.name = NAME_IDEAS[Math.floor(Math.random() * NAME_IDEAS.length)];
  creator.tab = 'body'; creator.close = false;
  creator.facing = player.root.rotation.y; if (!creator.near0) creator.near0 = camera.near;
  if (!creator.light) { creator.light = new THREE.PointLight('#fff1dc', 9, 12, 1.6); lightSpots.unshift(creator.light); }
  creator.light.visible = true;
  document.body.classList.add('creating');
  $('creator').hidden = false;
  player.play('Idle');
  renderCreator();
}
// the first time a hero steps out: a short story intro (click, E, Space or Enter to go on; Skip jumps to the end)
function showStoryIntro(then) {
  if ($('storyintro')) return;
  const pages = [
    ['Welcome, ' + heroName(), 'Long ago, a terrible darkness was sealed away deep beneath the realm.'],
    ['The seal has broken', `Darkness has plagued the realm, as ${DARK_KING.split(' ')[0]} has awoken from his slumber. Monsters roam the roads and towns have fallen under his shadow.`],
    ['Your quest', 'It is up to you, warrior, to restore peace to the realm.'],
    ['It begins here', 'Your journey starts in Jerry Village. King Jerrold is waiting for you.'],
  ];
  let i = 0;
  const el = document.createElement('div'); el.id = 'storyintro';
  el.innerHTML = `<div class="si-card"><small class="si-step"></small><h2></h2><p></p><span class="si-go">Click or press E to continue</span></div><button class="si-skip" type="button">Skip</button>`;
  document.body.appendChild(el);
  const draw = () => {
    const [h, t] = pages[i], card = el.querySelector('.si-card');
    card.classList.remove('in'); void card.offsetWidth; card.classList.add('in');
    el.querySelector('h2').textContent = h; el.querySelector('p').textContent = t;
    el.querySelector('.si-step').textContent = `${i + 1} / ${pages.length}`;
    el.querySelector('.si-go').textContent = i === pages.length - 1 ? 'Click or press E to begin' : 'Click or press E to continue';
  };
  const done = () => { removeEventListener('keydown', onKey, true); el.classList.add('out'); setTimeout(() => el.remove(), 500); S.seenIntro = true; save(); if (then) then(); };
  const next = () => { sfx('click'); if (++i >= pages.length) done(); else draw(); };
  const onKey = (e) => { if (['KeyE', 'Space', 'Enter', 'NumpadEnter', 'Escape'].includes(e.code)) { e.preventDefault(); e.stopPropagation(); if (e.code === 'Escape') done(); else next(); } };
  addEventListener('keydown', onKey, true);
  el.addEventListener('click', (e) => { if (e.target.closest('.si-skip')) done(); else next(); });
  draw();
}
// the first time a hero steps out, a small note shows the controls (attack J, charged attack K)
function showKeysNote() {
  if ($('keysnote') || S.seenKeys) return;
  const k = (a) => `<kbd>${keyOf(a)}</kbd>`;
  const row = (keysHtml, what) => `<li><span>${keysHtml}</span><b>${what}</b></li>`;
  const el = document.createElement('div'); el.id = 'keysnote'; el.className = 'overlay';
  el.innerHTML = `<div class="panel knote" role="dialog" aria-labelledby="kn-h">
    <h3 id="kn-h">How to play</h3>
    <div class="kbig"><div><kbd class="kk">${keyOf('attack')}</kbd><b>Attack</b><small>Tap to swing. Keep tapping for a combo.</small></div>
      <div><kbd class="kk">${keyOf('charge')}</kbd><b>Charged attack</b><small>Hold, then let go. Every kind of weapon has its own.</small></div></div>
    <ul class="klist">
      ${row(`${k('up')}${k('left')}${k('down')}${k('right')}`, 'Move')}
      ${row(k('sprint'), 'Sprint')}${row(k('jump'), 'Jump')}
      ${row(k('dash'), 'Dash')}
      ${row(k('interact'), 'Talk / use')}${row(k('bag'), 'Bag')}
      ${row(k('quests'), 'Quests')}${row(k('map'), 'Map')}
      ${row(k('card'), 'Your hero')}${row(k('eat'), 'Eat food')}
    </ul>
    <p class="hint">You can change any key in Options.</p>
    <button id="kn-ok" class="primary big" type="button">Let's go!</button>
  </div>`;
  document.body.appendChild(el);
  const close = () => { S.seenKeys = true; save(); el.remove(); };
  $('kn-ok').onclick = close;
  el.addEventListener('pointerdown', (ev) => { if (ev.target === el) close(); });
  setTimeout(() => $('kn-ok') && $('kn-ok').focus(), 50);
}
function closeCreator(keep) {
  if (!keep && creator.before) {
    const sexWas = S.look.sex;
    S.look = { ...creator.before.look }; S.name = creator.before.name;
    if (S.look.sex !== sexWas) rebuildHero(); else applyLook();
  }
  S.name = cleanName(S.name || '').trim();
  if (!S.name) S.name = 'Hero';
  creator.open = false; $('creator').hidden = true; document.body.classList.remove('creating');
  if (creator.light) creator.light.visible = false;
  camera.clearViewOffset(); camera.near = creator.near0 || 0.1; camera.updateProjectionMatrix();
  player.root.rotation.y = creator.facing;
  updateTitle(); save();
  if (creator.mode === 'new') {
    if (!S.welcomed) { S.welcomed = true; toast(`Welcome to Jerry Village, ${heroName()}! Look for villagers with a ! above their heads.`, null, true); }
    if (!S.seenIntro) setTimeout(() => showStoryIntro(() => { if (!S.seenKeys) setTimeout(showKeysNote, 300); }), 600);
    else if (!S.seenKeys) setTimeout(showKeysNote, 900);
    else toast(`Looking good, ${heroName()}!`, ICONS.star);
  }
}
// While the creator is open the camera frames the hero up close, shifted left of the panel.
// While someone talks, the camera swoops in on them so you can see their face.
const tmpT = new THREE.Vector3();
// Short story camera moments: swing round to look at something big, then hand back to the player.
let camMoment = null;
function momentCam(dt) {
  const m = camMoment, p = player.pos, t = m.target; m.t += dt;
  let dx = p.x - t.x, dz = p.z - t.z; const d = Math.hypot(dx, dz) || 1; dx /= d; dz /= d;
  camPos.lerp(tmpV.set(p.x + dx * 11 - dz * 7, p.y + 3, p.z + dz * 11 + dx * 7), 1 - Math.pow(0.02, dt));
  camera.position.copy(camPos);
  if (camera.view && camera.view.enabled) { camera.clearViewOffset(); camera.updateProjectionMatrix(); }
  if (talkCam.near0 && camera.near !== talkCam.near0) { camera.near = talkCam.near0; camera.updateProjectionMatrix(); }
  camera.lookAt(t.x, t.y + 2, t.z);
}
function talkCam(dt) {
  const n = talking.actor.pos, pp = player.pos, phone = camera.aspect < 1;
  let dx = pp.x - n.x, dz = pp.z - n.z; const d = Math.hypot(dx, dz) || 1; dx /= d; dz /= d;
  // stand off to one side of the pair so the speaker's face is in view and the hero isn't in the way
  const side = (a) => [dx * Math.cos(a) - dz * Math.sin(a), dx * Math.sin(a) + dz * Math.cos(a)];
  const A = side(1.5), B = side(-1.5), [cx, cz] = A[1] > B[1] ? A : B;
  const dist = phone ? 12 : 10;
  const mid = tmpT.set(n.x + (pp.x - n.x) * 0.25, 0, n.z + (pp.z - n.z) * 0.25);
  camPos.lerp(tmpV.set(mid.x + cx * dist, phone ? 5.6 : 4.4, mid.z + cz * dist), 1 - Math.pow(0.004, dt));
  camera.position.copy(camPos);
  camera.lookAt(mid.x, 2.5, mid.z);
  // slice away walls, rocks and bushes between the camera and the speaker
  if (!talkCam.near0) talkCam.near0 = camera.near;
  const near = Math.max(talkCam.near0, camPos.distanceTo(tmpV.set(mid.x, 2.5, mid.z)) - 3.2);
  if (Math.abs(camera.near - near) > 0.05) { camera.near = near; camera.updateProjectionMatrix(); }
  const w = innerWidth, h = innerHeight;
  camera.setViewOffset(w, h, 0, h * (phone ? 0.2 : 0.15), w, h);
}
const _ccHead = new THREE.Vector3();
function creatorCam(dt) {
  const p = player.pos, phone = innerWidth < 760;
  if (!creator.drag && now > creator.idleAt) creator.yaw += (Math.sin(now * 0.5) * 0.45 - creator.yaw) * Math.min(1, dt * 1.2);
  player.root.rotation.y = creator.yaw;
  const headY = 2.5 * (player.headScale || 1) ** 0.3;
  const hs = player.headScale || 1;
  // v84: aim at where the head really is (heroes are taller now, with smaller heads)
  let headW = headY; const hb = player.headInfo && player.headInfo.bone;
  if (hb) { hb.getWorldPosition(_ccHead); headW = _ccHead.y + 0.25 * hs; }
  const ty = creator.close ? headW - 0.1 * hs : headW * 0.55, dist = (creator.close ? 2.9 * hs : 7.6) * (phone ? (creator.close ? 1.9 : 2.4) : 1);
  const want = tmpV.set(p.x, ty + (creator.close ? 0.22 : 1.6), p.z + dist);
  // clip away anything standing between the camera and the hero (bushes, fences)
  const near = Math.max(0.1, dist - 2.2);
  if (camera.near !== near) { camera.near = near; camera.updateProjectionMatrix(); }
  camPos.lerp(want, 1 - Math.pow(0.0005, dt));
  camera.position.copy(camPos);
  camera.lookAt(p.x, ty, p.z);
  const w = innerWidth, h = innerHeight;
  // shift the picture so the hero sits in the open space: above the panel on phones, left of it on wider screens
  if (phone) camera.setViewOffset(w, h, 0, h * 0.33, w, h);
  else camera.setViewOffset(w, h, (Math.min(460, w * 0.42) + 24) / 2, 0, w, h);
  creator.light.position.set(p.x + 1.5, ty + 1.2, p.z + 3.5);
}

// ---------- crafting ----------
// Turn what you gather into food and gear. Cooking needs a fire, smithing needs Brom's forge,
// woodwork can be done anywhere. Crafting levels up as you make things and unlocks better recipes.
const CRAFTS = [
  { out: 'grilled_shrimp', n: 1, need: { shrimp: 1 }, lvl: 1, xp: 10, at: 'fire', cat: 'Cooking' },
  { out: 'grilled_trout', n: 1, need: { trout: 1 }, lvl: 5, xp: 22, at: 'fire', cat: 'Cooking' },
  { out: 'fish_pie', n: 1, need: { trout: 1, shrimp: 2, bread: 1 }, lvl: 10, xp: 45, at: 'fire', cat: 'Cooking' },
  { out: 'k_dagger', need: { copper_ore: 3, logs: 1 }, lvl: 1, xp: 30, at: 'forge', cat: 'Smithing' },
  { out: 'k_steel', need: { iron_ore: 4, logs: 1 }, lvl: 4, xp: 55, at: 'forge', cat: 'Smithing' },
  { out: 'sh_square', need: { iron_ore: 3, oak_logs: 2 }, lvl: 7, xp: 70, at: 'forge', cat: 'Smithing' },
  { out: 'ar_chain', need: { iron_ore: 8, bones: 4 }, lvl: 10, xp: 110, at: 'forge', cat: 'Smithing' },
  { out: 'k_axe', need: { iron_ore: 6, oak_logs: 3 }, lvl: 13, xp: 140, at: 'forge', cat: 'Smithing' },
  { out: 'sh_spike', need: { iron_ore: 6, bone_dust: 4 }, lvl: 16, xp: 170, at: 'forge', cat: 'Smithing' },
  { out: 'k_gold', need: { golden_crown: 1, iron_ore: 4 }, lvl: 20, xp: 260, at: 'forge', cat: 'Smithing' },
  { out: 'ar_gold', need: { golden_crown: 2, iron_ore: 6, ruby: 1 }, lvl: 25, xp: 380, at: 'forge', cat: 'Smithing' },
  { out: 'a_xbow', need: { logs: 4, copper_ore: 2 }, lvl: 2, xp: 35, at: 'any', cat: 'Woodwork' },
  { out: 'm_wand', need: { logs: 2, dark_essence: 1 }, lvl: 3, xp: 40, at: 'any', cat: 'Woodwork' },
  { out: 'm_staff', need: { oak_logs: 4 }, lvl: 6, xp: 60, at: 'any', cat: 'Woodwork' },
  { out: 'ar_leather', need: { logs: 2, bones: 6 }, lvl: 5, xp: 50, at: 'any', cat: 'Woodwork' },
  { out: 'a_heavy', need: { oak_logs: 5, iron_ore: 3 }, lvl: 12, xp: 130, at: 'any', cat: 'Woodwork' },
  { out: 'm_crystal', need: { oak_logs: 4, dark_essence: 3, ruby: 1 }, lvl: 18, xp: 220, at: 'any', cat: 'Woodwork' },
];
const STATION = { fire: 'a fire (the forge, the tavern or a campfire)', forge: "Brom's forge in the village", any: '' };
function nearStation(at) {
  if (at === 'any') return true;
  const p = player.pos, near = (x, z, r) => Math.hypot(p.x - x, p.z - z) < r;
  const brom = npcs.find((n) => n.id === 'brom');
  const forge = where === 'out' && brom && near(brom.actor.pos.x, brom.actor.pos.z, 7);
  if (at === 'forge') return forge;
  return forge || where === 'tavern' || (where === 'out' && near(CAMP.x, CAMP.z - 2, 6));
}
const craftName = (c) => (GEAR[c.out] ? GEAR[c.out].name : ITEMS[c.out]);
const craftIcon = (c) => (GEAR[c.out] ? gearIcon(GEAR[c.out]) : ICONS[c.out]);
function craftState(c) {
  const lack = Object.entries(c.need).filter(([k, n]) => (S.inv[k] || 0) < n);
  const times = Math.min(...Object.entries(c.need).map(([k, n]) => Math.floor((S.inv[k] || 0) / n)));
  if (GEAR[c.out] && S.owned.includes(c.out)) return { ok: false, why: 'You already have one', times: 0 };
  if (lvl('crafting') < c.lvl) return { ok: false, why: `Needs Crafting level ${c.lvl}`, times: 0 };
  if (lack.length) return { ok: false, why: 'Missing materials', times: 0 };
  if (!nearStation(c.at)) return { ok: false, why: `Go to ${STATION[c.at]}`, times };
  return { ok: true, times };
}
function craft(c, times = 1) {
  const st = craftState(c);
  if (!st.ok) { toast(st.why + '.', ICONS.hammer); return; }
  times = Math.max(1, Math.min(times, st.times, GEAR[c.out] ? 1 : 99));
  for (const [k, n] of Object.entries(c.need)) takeItem(k, n * times);
  if (GEAR[c.out]) { S.owned.push(c.out); toast(`You made a ${craftName(c)}! Equip it from your bag.`, craftIcon(c), true); }
  else { addItem(c.out, (c.n || 1) * times); toast(`You made ${times > 1 ? `${times} × ` : ''}${craftName(c).toLowerCase()}.`, craftIcon(c)); }
  player.play('Interact', { once: true, fade: 0.08, onFinish: () => player.play('Idle') }); player.busyUntil = now + 0.6;
  burst(player.pos.clone().setY(1.2), c.at === 'forge' ? '#ffb347' : c.at === 'fire' ? '#ff8a3a' : '#e8c890', 24, 4);
  giveXp('crafting', c.xp * times, player.pos.clone().setY(3.4));
  refreshUI(); save(); renderSheet();
}
function renderCraft(el) {
  const cats = [...new Set(CRAFTS.map((c) => c.cat))];
  el.innerHTML = `<h3>Crafting <small>level ${lvl('crafting')}</small></h3>
    <p class="hint">Cook fish at a fire, smith metal gear at Brom's forge, and carve wood anywhere. Making things levels up Crafting.</p>
    ${cats.map((cat) => `<h4 class="sub">${cat}${cat === 'Cooking' ? ' <small>at a fire</small>' : cat === 'Smithing' ? " <small>at Brom's forge</small>" : ' <small>anywhere</small>'}</h4><div class="crafts">${CRAFTS.filter((c) => c.cat === cat).map((c) => {
      const st = craftState(c), i = CRAFTS.indexOf(c), g = GEAR[c.out];
      const stats = g ? gearStats(g) : FOOD[c.out] ? `Heals ${FOOD[c.out].heal}` : '';
      return `<div class="craft${st.ok ? ' ready' : ''}${lvl('crafting') < c.lvl ? ' locked' : ''}">
        <img class="out" src="${craftIcon(c)}" alt="">
        <div class="cinfo"><b>${craftName(c)}</b><small>${stats}${stats ? ' · ' : ''}Lv ${c.lvl}</small>
          <div class="need">${Object.entries(c.need).map(([k, n]) => `<span class="${(S.inv[k] || 0) >= n ? 'have' : 'miss'}" title="${ITEMS[k]}"><img src="${ICONS[k]}" alt="">${S.inv[k] || 0}/${n}</span>`).join('')}</div>
          ${st.ok ? '' : `<em>${st.why}</em>`}</div>
        <div class="cbtns"><button data-craft="${i}" ${st.ok ? '' : 'disabled'}>Make</button>${!g && st.ok && st.times > 1 ? `<button data-craftall="${i}">All ${st.times}</button>` : ''}</div>
      </div>`;
    }).join('')}</div>`).join('')}`;
  el.querySelectorAll('[data-craft]').forEach((b) => { b.onclick = () => craft(CRAFTS[+b.dataset.craft], 1); });
  el.querySelectorAll('[data-craftall]').forEach((b) => { b.onclick = () => craft(CRAFTS[+b.dataset.craftall], 99); });
}



// ---------- see-through buildings ----------
// When a building stands between the camera and your hero, it fades so you can still see them.
const occluders = [];
const occRay = new THREE.Ray();
let occAt = 0;
function buildOccluders() {
  for (const o of [...scene.children, ...(regions.valley ? regions.valley.children : [])]) if (/^building_|^tent$/.test(o.name)) { o.updateMatrixWorld(true); occluders.push({ o, box: new THREE.Box3().setFromObject(o), f: 1, want: 1 }); }
}
function setFade(O, f) {
  O.f = f;
  O.o.traverse((m) => {
    if (!m.isMesh || !m.userData.mats || m.userData.isInk) return;
    if (!m.userData.ownMats) {
      const k = { std: m.userData.mats.std.clone(), toon: m.userData.mats.toon.clone() };
      k.toon.onBeforeCompile = m.userData.mats.toon.onBeforeCompile; registerMesh(m, k); m.userData.ownMats = true;
    }
    for (const mat of [m.userData.mats.std, m.userData.mats.toon]) { mat.transparent = f < 0.99; mat.opacity = f; mat.depthWrite = f > 0.99; }
    m.layers.set(f < 0.99 ? 1 : 0); m.castShadow = true;
  });
}
function occluderTick(dt) {
  if (!player) return;
  if (now > occAt) {
    occAt = now + 0.12;
    const to = tmpV.copy(player.pos).setY(1.6);
    occRay.origin.copy(camera.position); occRay.direction.copy(to).sub(camera.position);
    const far = occRay.direction.length(); occRay.direction.normalize();
    const hit = new THREE.Vector3();
    for (const O of occluders) {
      const p = where === 'out' && occRay.intersectBox(O.box, hit);
      O.want = p && hit.distanceTo(camera.position) < far - 1 ? 0.3 : 1;
    }
  }
  for (const O of occluders) if (Math.abs(O.f - O.want) > 0.01) setFade(O, O.f + Math.sign(O.want - O.f) * Math.min(Math.abs(O.want - O.f), dt * 4));
}

// ---------- monster towns ----------
// Monsters have taken over little towns in the woods. Each town has a star rating: the monsters there are
// tougher than out in the fields, and the more stars, the nastier they get. Beat the town's tyrant to free it,
// fly your flag, and the grateful townsfolk send coins to your bank every few minutes.
const TOWN_TIERS = {
  1: { hp: 1.6, hit: 2, xp: 1.8, tint: '#e8b070', tag: 'Tough' },
  2: { hp: 2.4, hit: 4, xp: 2.8, tint: '#e07a6a', tag: 'Fierce' },
  3: { hp: 3.4, hit: 6, xp: 4, tint: '#9a7ae8', tag: 'Dreadful' },
};
const TOWN_BOSS = {
  thornbury: { name: 'Gristle the Grabby', model: 'skel_minion', weapon: 'axe_1handed', drop: 'silver_ring' },
  mossbrook: { name: 'Madame Marrow', model: 'skel_mage', weapon: 'Skeleton_Staff', ranged: true, spread: true, drop: 'ruby' },
  cinderholt: { name: 'Lord Cinderbones', model: 'skel_warrior', weapon: 'axe_2handed', drop: 'golden_crown' },
  iciclehollow: { name: 'Sir Shiverbones', model: 'skel_minion', weapon: 'Skeleton_Blade', drop: 'frost_gem' },
  pinecrest: { name: 'Granny Frostbite', model: 'skel_mage', weapon: 'Skeleton_Staff', ranged: true, spread: true, drop: 'frost_gem' },
  glaciergate: { name: 'The Glacier Baron', model: 'skel_warrior', weapon: 'axe_2handed', drop: 'golden_crown' },
  bogbottom: { name: 'Lord Mudsworth', model: 'skel_warrior', weapon: 'axe_2handed', drop: 'ruby' },
  reedwhistle: { name: 'The Reed Hag', model: 'skel_mage', weapon: 'Skeleton_Staff', ranged: true, spread: true, drop: 'golden_crown' },
  dunecrest: { name: 'Baron Rivet', model: 'skel_warrior', weapon: 'axe_2handed', drop: 'ruby' },
  copperspring: { name: 'The Copper Countess', model: 'skel_mage', weapon: 'Skeleton_Staff', ranged: true, spread: true, drop: 'golden_crown' },
  // v76 outskirt towns
  fernhallow: { name: 'Bramble Jack', model: 'skel_warrior', weapon: 'axe_1handed', drop: 'ruby' },
  willowmere: { name: 'The Weeping Widow', model: 'skel_mage', weapon: 'Skeleton_Staff', ranged: true, spread: true, drop: 'silver_ring' },
  brackenford: { name: 'Sir Rotcastle', model: 'skel_warrior', weapon: 'axe_2handed', drop: 'golden_crown' },
  crowsnest: { name: 'Old Mother Crow', model: 'skel_mage', weapon: 'Skeleton_Staff', ranged: true, spread: true, drop: 'golden_crown' },
  frostmere: { name: 'Count Hoarfrost', model: 'skel_mage', weapon: 'Skeleton_Staff', ranged: true, spread: true, drop: 'frost_gem' },
  hailstone: { name: 'The Hail King', model: 'skel_warrior', weapon: 'axe_2handed', drop: 'golden_crown' },
  mudwallow: { name: 'Big Squelch', model: 'skel_warrior', weapon: 'axe_2handed', drop: 'ruby' },
  toadstool: { name: 'The Toadstool Witch', model: 'skel_mage', weapon: 'Skeleton_Staff', ranged: true, spread: true, drop: 'golden_crown' },
  rustwater: { name: 'Captain Corrode', model: 'skel_warrior', weapon: 'Skeleton_Blade', drop: 'ruby' },
  gearhaven: { name: 'The Gear Duke', model: 'skel_warrior', weapon: 'axe_2handed', drop: 'golden_crown' },
};
// which monsters guard each town: tougher towns have more of the nasty ones
const TOWN_MIX = {
  1: ['skel_minion', 'skel_minion', 'skel_warrior', 'skel_minion', 'skel_mage'],
  2: ['skel_warrior', 'skel_mage', 'skel_minion', 'skel_warrior', 'skel_mage', 'skel_minion'],
  3: ['skel_warrior', 'skel_warrior', 'skel_mage', 'skel_mage', 'skel_warrior', 'skel_minion', 'skel_mage'],
};
const TOWN_FOLK = {
  thornbury: [{ name: 'Tuppence', model: 'barbarian', look: { skin: 'tan', eyes: 'brown', eyeStyle: 'happy', mouth: 'grin', hair: 'none', beard: 'curly', hairCol: 'snow', head: 'chibi' }, tint: '#ffd9a8' },
    { name: 'Clover', model: 'heroine', look: { sex: 'f', skin: 'peach', eyes: 'green', eyeStyle: 'round', mouth: 'smile', hair: 'twin', hairLen: 'shoulder', hairCol: 'ginger', mark: 'freckles' }, tint: '#c8f0a0' }],
  mossbrook: [{ name: 'Elder Willow', model: 'mage', look: { sex: 'f', skin: 'porcelain', eyes: 'sky', eyeStyle: 'sleepy', mouth: 'calm', hair: 'bun', hairCol: 'snow', mark: 'rosy' }, tint: '#a8e0c8' },
    { name: 'Pebble', model: 'knight', look: { skin: 'bronze', eyes: 'gold', eyeStyle: 'round', mouth: 'grin', hair: 'spiky', hairCol: 'black' }, tint: '#ffe08a' }],
  cinderholt: [{ name: 'Baroness Ember', model: 'mage', look: { sex: 'f', skin: 'ebony', eyes: 'red', eyeStyle: 'sharp', mouth: 'cat', hair: 'hime', hairLen: 'long', hairCol: 'pink', mark: 'star' }, tint: '#ffb0a0' },
    { name: 'Old Flint', model: 'barbarian', look: { skin: 'honey', eyes: 'grey', eyeStyle: 'sleepy', mouth: 'calm', hair: 'none', beard: 'full', hairCol: 'chestnut' }, tint: '#d0c0a0' }],
  iciclehollow: [{ name: 'Mitzi Snowdrift', model: 'heroine', look: { sex: 'f', skin: 'porcelain', eyes: 'blue', eyeStyle: 'round', mouth: 'smile', hair: 'bob', hairCol: 'snow', mark: 'rosy' }, tint: '#cfe8ff' },
    { name: 'Bjorn Mittens', model: 'barbarian', look: { skin: 'peach', eyes: 'brown', eyeStyle: 'happy', mouth: 'grin', hair: 'none', beard: 'full', hairCol: 'ginger', head: 'chibi' }, tint: '#a8c8ff' }],
  pinecrest: [{ name: 'Old Needles', model: 'mage', look: { skin: 'tan', eyes: 'green', eyeStyle: 'sleepy', mouth: 'calm', hair: 'none', beard: 'long', hairCol: 'snow' }, tint: '#9fd8b0' },
    { name: 'Juniper', model: 'heroine', look: { sex: 'f', skin: 'bronze', eyes: 'gold', eyeStyle: 'sharp', mouth: 'grin', hair: 'pony', hairLen: 'long', hairCol: 'black' }, tint: '#c8f0d8' }],
  glaciergate: [{ name: 'Captain Floe', model: 'knight', look: { skin: 'ebony', eyes: 'sky', eyeStyle: 'round', mouth: 'smile', hair: 'short', hairCol: 'snow' }, tint: '#bfe6ff' },
    { name: 'Lady Hailstone', model: 'mage', look: { sex: 'f', skin: 'porcelain', eyes: 'violet', eyeStyle: 'sharp', mouth: 'cat', hair: 'hime', hairLen: 'long', hairCol: 'lilac', mark: 'star' }, tint: '#d8c8ff' }],
  bogbottom: [{ name: 'Granny Reedle', model: 'mage', look: { sex: 'f', skin: 'green', eyes: 'gold', eyeStyle: 'sleepy', mouth: 'smile', hair: 'bun', hairCol: 'snow', mark: 'rosy' }, tint: '#a8d890' },
    { name: 'Puddles', model: 'barbarian', look: { skin: 'tan', eyes: 'brown', eyeStyle: 'happy', mouth: 'grin', hair: 'shag', hairCol: 'chestnut', beard: 'stache', head: 'chibi' }, tint: '#c8b080' }],
  reedwhistle: [{ name: 'Piper Wren', model: 'heroine', look: { sex: 'f', skin: 'bronze', eyes: 'green', eyeStyle: 'round', mouth: 'smile', hair: 'twin', hairLen: 'shoulder', hairCol: 'ginger', mark: 'freckles' }, tint: '#b8e09a' },
    { name: 'Old Croaker', model: 'knight', look: { skin: 'green', eyes: 'gold', eyeStyle: 'sleepy', mouth: 'calm', hair: 'none', beard: 'full', hairCol: 'snow' }, tint: '#9ac08a' }],
  dunecrest: [{ name: 'Sandy Saffron', model: 'heroine', look: { sex: 'f', skin: 'bronze', eyes: 'gold', eyeStyle: 'round', mouth: 'smile', hair: 'braid', hairLen: 'long', hairCol: 'black', mark: 'freckles' }, tint: '#f0c070' },
    { name: 'Grandpa Gasket', model: 'barbarian', look: { skin: 'tan', eyes: 'grey', eyeStyle: 'sleepy', mouth: 'calm', hair: 'none', beard: 'long', hairCol: 'snow', head: 'chibi' }, tint: '#d8a850' }],
  copperspring: [{ name: 'Rosie Rivets', model: 'heroine', look: { sex: 'f', skin: 'peach', eyes: 'green', eyeStyle: 'sharp', mouth: 'grin', hair: 'twin', hairLen: 'shoulder', hairCol: 'ginger', mark: 'paint' }, tint: '#e0885a' },
    { name: 'Mr Sprocket', model: 'knight', look: { skin: 'ebony', eyes: 'sky', eyeStyle: 'round', mouth: 'smile', hair: 'short', hairCol: 'snow' }, tint: '#c8984a' }],
  fernhallow: [{ name: 'Hazel Thimble', model: 'heroine', look: { sex: 'f', skin: 'peach', eyes: 'green', eyeStyle: 'happy', mouth: 'smile', hair: 'braid', hairLen: 'long', hairCol: 'chestnut', mark: 'freckles' }, tint: '#b8e0a0' },
    { name: 'Farmer Oakes', model: 'barbarian', look: { skin: 'tan', eyes: 'brown', eyeStyle: 'sleepy', mouth: 'grin', hair: 'none', beard: 'full', hairCol: 'ginger', head: 'chibi' }, tint: '#e0c890' }],
  willowmere: [{ name: 'Lady Lilac', model: 'mage', look: { sex: 'f', skin: 'porcelain', eyes: 'violet', eyeStyle: 'round', mouth: 'calm', hair: 'hime', hairLen: 'long', hairCol: 'lilac', mark: 'rosy' }, tint: '#d8c8ff' },
    { name: 'Fisher Tam', model: 'knight', look: { skin: 'bronze', eyes: 'sky', eyeStyle: 'happy', mouth: 'smile', hair: 'short', hairCol: 'black' }, tint: '#a8d0f0' }],
  brackenford: [{ name: 'Old Gorse', model: 'barbarian', look: { skin: 'honey', eyes: 'grey', eyeStyle: 'sleepy', mouth: 'calm', hair: 'none', beard: 'long', hairCol: 'snow', head: 'chibi' }, tint: '#c8b080' },
    { name: 'Wren Bracken', model: 'heroine', look: { sex: 'f', skin: 'ebony', eyes: 'gold', eyeStyle: 'sharp', mouth: 'grin', hair: 'pony', hairLen: 'long', hairCol: 'black' }, tint: '#e0a870' }],
  crowsnest: [{ name: 'Magpie Molly', model: 'heroine', look: { sex: 'f', skin: 'tan', eyes: 'blue', eyeStyle: 'round', mouth: 'cat', hair: 'bob', hairCol: 'black', mark: 'star' }, tint: '#b0b8d8' },
    { name: 'Brother Rook', model: 'mage', look: { skin: 'peach', eyes: 'brown', eyeStyle: 'sleepy', mouth: 'calm', hair: 'none', beard: 'stache', hairCol: 'chestnut' }, tint: '#8a8aa8' }],
  frostmere: [{ name: 'Snowy Pip', model: 'heroine', look: { sex: 'f', skin: 'porcelain', eyes: 'sky', eyeStyle: 'happy', mouth: 'smile', hair: 'twin', hairLen: 'shoulder', hairCol: 'snow', mark: 'rosy' }, tint: '#d8f0ff' },
    { name: 'Grimble Frost', model: 'barbarian', look: { skin: 'peach', eyes: 'blue', eyeStyle: 'sleepy', mouth: 'calm', hair: 'none', beard: 'full', hairCol: 'snow', head: 'chibi' }, tint: '#b8d8f0' }],
  hailstone: [{ name: 'Captain Sleet', model: 'knight', look: { skin: 'bronze', eyes: 'grey', eyeStyle: 'sharp', mouth: 'calm', hair: 'short', hairCol: 'black' }, tint: '#c0d8f0' },
    { name: 'Nanny Flurry', model: 'mage', look: { sex: 'f', skin: 'tan', eyes: 'green', eyeStyle: 'round', mouth: 'smile', hair: 'bun', hairCol: 'snow' }, tint: '#e0f0ff' }],
  mudwallow: [{ name: 'Muddy Maud', model: 'heroine', look: { sex: 'f', skin: 'honey', eyes: 'brown', eyeStyle: 'happy', mouth: 'grin', hair: 'twin', hairLen: 'shoulder', hairCol: 'chestnut', mark: 'freckles' }, tint: '#c0a878' },
    { name: 'Gaffer Splodge', model: 'barbarian', look: { skin: 'green', eyes: 'gold', eyeStyle: 'sleepy', mouth: 'calm', hair: 'none', beard: 'curly', hairCol: 'snow', head: 'chibi' }, tint: '#98b878' }],
  toadstool: [{ name: 'Fungella', model: 'mage', look: { sex: 'f', skin: 'porcelain', eyes: 'red', eyeStyle: 'round', mouth: 'cat', hair: 'hime', hairLen: 'long', hairCol: 'pink', mark: 'star' }, tint: '#f0a0a0' },
    { name: 'Spore', model: 'knight', look: { skin: 'tan', eyes: 'green', eyeStyle: 'happy', mouth: 'smile', hair: 'spiky', hairCol: 'ginger' }, tint: '#d8c098' }],
  rustwater: [{ name: 'Tilly Tinpot', model: 'heroine', look: { sex: 'f', skin: 'bronze', eyes: 'sky', eyeStyle: 'sharp', mouth: 'grin', hair: 'bob', hairCol: 'ginger', mark: 'paint' }, tint: '#e0a060' },
    { name: 'Old Bolts', model: 'barbarian', look: { skin: 'tan', eyes: 'grey', eyeStyle: 'sleepy', mouth: 'calm', hair: 'none', beard: 'long', hairCol: 'snow', head: 'chibi' }, tint: '#c89850' }],
  gearhaven: [{ name: 'Duchess Cogsworth', model: 'mage', look: { sex: 'f', skin: 'ebony', eyes: 'gold', eyeStyle: 'round', mouth: 'smile', hair: 'braid', hairLen: 'long', hairCol: 'black' }, tint: '#e8b860' },
    { name: 'Tinker Ned', model: 'knight', look: { skin: 'peach', eyes: 'green', eyeStyle: 'happy', mouth: 'grin', hair: 'short', hairCol: 'chestnut' }, tint: '#d0a050' }],
};
// frost towns are a chapter harder: they use the frost monsters, and pay (and cost) more
const LAND_TOWN = { frost: { mobs: { skel_minion: 'frost_minion', skel_warrior: 'frost_warrior', skel_mage: 'frost_mage' }, mult: 2.5, hp: 1.8, hit: 1.7, xp: 3 },
  marsh: { mobs: { skel_minion: 'bog_knight', skel_warrior: 'bog_knight', skel_mage: 'bog_witchling' }, mult: 5, hp: 3.2, hit: 2.8, xp: 8 },
  sands: { mobs: { skel_minion: 'clock_soldier', skel_warrior: 'clock_soldier', skel_mage: 'clock_conjurer' }, mult: 9, hp: 4.8, hit: 4, xp: 14 } };
const townMult = (T) => (T.land ? LAND_TOWN[T.land].mult : 1);
for (const T of TOWNS) {
  const tier = TOWN_TIERS[T.stars];
  const m = townMult(T), inside = T.land || 'out';
  for (const k of ['skel_minion', 'skel_warrior', 'skel_mage']) {
    const b = ENEMY_TYPES[T.land ? LAND_TOWN[T.land].mobs[k] : k];
    ENEMY_TYPES[`${T.id}_${k}`] = { ...b, model: k, name: `${tier.tag} ${b.name}`, tint: tier.tint, town: T.id, inside, coins: [Math.round(5 * T.stars * m), Math.round(12 * T.stars * m)] };
    setLevel(ENEMY_TYPES[`${T.id}_${k}`], b.lv + 3 * T.stars + (T.outer ? 6 : 0), MOB_SHAPE[k]); // outskirt towns are 6 levels tougher // town guards are a few levels above the wild ones
  }
  ENEMY_TYPES[`${T.id}_boss`] = { ...TOWN_BOSS[T.id], title: `Tyrant of ${T.name}`, hp: Math.round((110 + 90 * T.stars) * (T.land ? LAND_TOWN[T.land].hp : 1)), maxHit: Math.round((5 + 2 * T.stars) * (T.land ? LAND_TOWN[T.land].hit : 1)), xp: Math.round((500 + 400 * T.stars) * (T.land ? LAND_TOWN[T.land].xp : 1)), boss: true,
    scale: 2 + 0.15 * T.stars, coins: [Math.round(80 * T.stars * m), Math.round(140 * T.stars * m)], slam: 4.5 + T.stars * 0.5, town: T.id, tint: tier.tint, inside };
  // town tyrants: Chapter 1 levels 11-15, then about a chapter higher in each land
  ENEMY_TYPES[`${T.id}_boss`].lv = ({ out: 14, frost: 38, marsh: 62, sands: 92 }[inside] || 14) + 3 * T.stars + (T.outer ? 6 : 0);
  ENEMY_TYPES[`${T.id}_boss`].shape = [0.8, 0.9];
  toughen(ENEMY_TYPES[`${T.id}_boss`]);
}
const stars = (n) => '★'.repeat(n) + '☆'.repeat(3 - n);
const townFree = (id) => !!((S.towns && S.towns[id]) || remoteMayor(id));
const townMine = (id) => !!(S.towns && S.towns[id]);
// online: a town another player runs
const remoteMayor = (id) => { const r = net.on && net.towns.get(id); return r && r.mayor_id && r.mayor_id !== net.user.id ? r : null; };
function buildTownMonsters() {
  for (const T of TOWNS) {
    const mix = TOWN_MIX[T.stars];
    mix.forEach((k, i) => { const a = (i / mix.length) * Math.PI * 2 + 0.3, r = 4.5 + (i % 2) * 2.5; spawnEnemy(`${T.id}_${k}`, T.x + Math.cos(a) * r, T.z + Math.sin(a) * r); });
    spawnEnemy(`${T.id}_boss`, T.x + 2.6, T.z + 1.2);
  }
}
// after loading a save: towns you already freed stay free
function applyTowns() {
  for (const T of TOWNS) if (!T.signTex) buildTownSign(T);
  for (const T of TOWNS) { if (townFree(T.id)) liberateTown(T, true); else applyTownLooks(T); }
}
function liberateTown(T, quiet = false, remote = false) {
  S.towns = S.towns || {};
  if (!remote && !S.towns[T.id]) {
    S.towns[T.id] = heroName();
    // online, the buildings stay with the town when it changes hands
    const r = net.on && net.towns.get(T.id);
    if (r && r.lvl) S.townLvl = { ...(S.townLvl || {}), [T.id]: r.lvl };
  }
  if (!remote && net.on) setTown(T.id, { mayor_id: net.user.id, mayor_name: heroName(), lvl: townLvl(T) });
  for (const n of T.folk || []) { n.inside = undefined; n.actor.root.visible = true; }
  T.flagRed.visible = false; T.flagBlue.visible = true;
  for (const o of T.junk) o.visible = false;
  for (const o of T.homely) o.visible = true;
  for (const e of enemies) {
    if (e.T.town !== T.id) continue;
    if (quiet) { e.hp = 0; e.state = 'gone'; e.root.visible = false; e.bar.hidden = true; continue; }
    if (e.hp > 0) {
      // the rest of the gang falls apart when their tyrant goes down
      e.hp = 0; e.state = 'dead'; e.bar.hidden = true;
      later(0.2 + rng() * 0.8, () => { e.play('Death_A', { once: true, clamp: true, fade: 0.1 }); later(0.75, () => collapse(e)); });
    }
    later(5, () => { e.state = 'gone'; if (e.pile) { scene.remove(e.pile.g); piles.splice(piles.indexOf(e.pile), 1); e.pile = null; } e.root.visible = false; });
  }
  if (!T.folk) {
    T.folk = (TOWN_FOLK[T.id] || []).map((f, i) => {
      const a = (i ? -0.9 : 0.9) + townFacing(T);
      return makeNpc({ id: `${T.id}_folk${i}`, name: f.name, model: f.model, x: T.x + Math.cos(a) * 4, z: T.z + Math.sin(a) * 4, hide: [], tint: f.tint, look: f.look,
        clerk: i === 0 ? T.id : undefined,
        lines: [`Thank you, Mayor! ${T.name} is ours again!`, `We pay our taxes into your bank every game week. Talk to the town clerk to spend them on the town!`, `The monsters left an awful mess. And they never once wiped their feet.`] });
    });
    T.folk[0].name = `${T.folk[0].name}, town clerk`;
  }
  applyTownLooks(T);
  if (quiet) return;
  const coins = 120 * T.stars, xp = 600 * T.stars;
  S.coins += coins; giveHeroXp(xp, new THREE.Vector3(T.x, 5, T.z));
  later(1.2, () => { sfx('win'); toast(`${T.name} is free, and you are its new Mayor! The citizens give you ${coins} coins and will pay taxes every game week. Talk to the town clerk to upgrade the town.`, ICONS.coins, true); });
  burst(new THREE.Vector3(T.x, 4, T.z), '#8fd0ff', 90, 9, 1.8);
  burst(new THREE.Vector3(T.x, 2, T.z), '#ffe07a', 60, 6, 1.4);
  floatText(new THREE.Vector3(T.x, 6, T.z), `${T.name} freed!`, 'gain');
  refreshUI(); save();
}
function townTick() { mayorTick(); }
function syncTowns() {
  { const lk = net.towns.get('_look'); ogApply(!!(lk && lk.lvl === 1)); }
  if (!player) return;
  for (const T of TOWNS) {
    const r = net.towns.get(T.id), mine = townMine(T.id);
    if (!r) { if (mine) setTown(T.id, { mayor_id: net.user.id, mayor_name: heroName(), lvl: townLvl(T) }); continue; }
    if (r.mayor_id === net.user.id) { if (!mine) { S.towns = S.towns || {}; S.towns[T.id] = heroName(); liberateTown(T, true, true); } continue; }
    const wasFree = T.flagBlue.visible;
    if (mine) {
      delete S.towns[T.id];
      toast(r.mayor_id ? `${r.mayor_name || 'Another player'} took ${T.name} from you!` : `Someone used a Dark Omen on ${T.name}! Monsters have taken it back.`, ICONS.dark_omen, true);
      save();
    }
    if (r.mayor_id && !wasFree) liberateTown(T, true, true);
    else if (!r.mayor_id && wasFree) darkOmen(T, true);
    else refreshSign(T);
  }
}

// ---------- crew ----------
// Adventurers who live around the valley. Talk to them (or open the Crew menu) to set each one as:
//   Ally    - follows you everywhere and fights by your side (you pick how: charge in, protect you, or just follow)
//   Neutral - lives their own life near home and only fights monsters that come too close
//   Rival   - hunts you down for a duel whenever you wander near. Beat them for coins and XP!
const CREW_DEFS = [
  { id: 'bramble', name: 'Sir Bramble', title: 'Knight of the Hedgerow', model: 'knight', hide: ['Knight_Helmet'], style: 'melee', anim: '1H_Melee_Attack_Slice_Diagonal', hp: 60, hit: [3, 6], cd: 1.0, reach: 2.4, tint: '#a8d8ff', home: [20, 41],
    look: { skin: 'peach', eyes: 'blue', eyeStyle: 'round', mouth: 'grin', hair: 'hero', hairCol: 'blonde' },
    say: { hi: 'Ho there, friend! Sir Bramble, knight of the hedgerow, at your service. Shall we ride together?', ally: ['Onward!', 'I have your back!', 'For glory!'], hit: ['Have at thee!', 'Hah!', 'Take that, rascal!'], hurt: ['Oof!', 'A mere scratch!'], ko: 'I shall... rest my eyes... briefly...', rival: ['En garde!', 'A duel! At last!'], lose: 'You fight well! I yield... for now.', win: 'Victory! Better luck next time, friend.', idle: ['Polishing my sword. Again.', 'Lovely day for a quest, is it not?', 'I once fought a goose. It won.'], talkAlly: 'Where to next, partner? Point me at a monster!', talkRival: 'Ha! Come to settle our duel, have you?' } },
  { id: 'saffy', name: 'Saffy Quickshot', title: 'Wandering Crossbow', model: 'heroine', weapon: 'crossbow_1handed', style: 'ranged', anim: '1H_Ranged_Shoot', hp: 45, hit: [2, 6], cd: 1.0, reach: 9, tint: '#c8f0a0', home: [5, 42],
    look: { sex: 'f', skin: 'tan', eyes: 'green', eyeStyle: 'sharp', mouth: 'fang', hair: 'long', hairLen: 'long', hairCol: 'ginger', mark: 'freckles' },
    say: { hi: 'Name is Saffy. Fastest crossbow in the valley. Need a sharp eye on your team?', ally: ['Got it in my sights!', 'Right behind you!', 'Let us go!'], hit: ['Bullseye!', 'Too easy!', 'Got one!'], hurt: ['Hey!', 'Ow, rude!'], ko: 'Ugh... somebody... bring snacks...', rival: ['Try and keep up!', 'Bet you cannot dodge this!'], lose: 'Fine, fine. You win this round!', win: 'Ha! Too slow!', idle: ['Just counting my bolts. Forty two. Again.', 'Saw a squirrel earlier. Very suspicious.'], talkAlly: 'I will cover you from back here. Lead the way!', talkRival: 'Back for another lesson?' } },
  { id: 'gus', name: 'Big Gus', title: 'Gentle Giant', model: 'barbarian', hide: ['Mug'], weapon: 'axe_2handed', style: 'melee', label: 'Big axe', heavy: true, anim: '2H_Melee_Attack_Chop', hp: 85, hit: [4, 9], cd: 1.6, reach: 2.8, tint: '#ffcf9a', home: [-9, 41],
    look: { skin: 'bronze', eyes: 'brown', eyeStyle: 'happy', mouth: 'grin', hair: 'mohawk', hairCol: 'black', beard: 'full', head: 'chibi' },
    say: { hi: 'Gus big. Gus strong. Gus also likes flowers. You want Gus to come smash things?', ally: ['Gus coming!', 'Smash time!', 'Gus help friend!'], hit: ['SMASH!', 'Bonk!', 'Gus hit good!'], hurt: ['Gus not like that.', 'Ouchie.'], ko: 'Gus... take... little nap...', rival: ['Gus fight you now. Sorry.', 'No hard feelings. SMASH!'], lose: 'You strong! Gus proud of you!', win: 'Gus win! You want hug?', idle: ['This flower called Daisy. Gus named her.', 'Gus hungry. Gus always hungry.'], talkAlly: 'Gus stay close. Gus protect friend!', talkRival: 'Gus ready for rematch!' } },
  { id: 'nyx', name: 'Nyx', title: 'Mischief Mage', model: 'mage', style: 'magic', anim: 'Spellcast_Shoot', hp: 40, hit: [3, 7], cd: 1.3, reach: 9, tint: '#e0b0ff', home: [-30, 3],
    look: { sex: 'f', skin: 'porcelain', eyes: 'violet', eyeStyle: 'sleepy', mouth: 'cat', hair: 'bob', hairCol: 'pink', mark: 'star', ears: 'elf', hat: true },
    say: { hi: 'Oh! A hero. How delightful. I am Nyx. I do magic, mostly on purpose. Want some on your side?', ally: ['Ooh, sparkly!', 'Magic time!', 'Leave it to me!'], hit: ['Kazam!', 'Fizz!', 'Oops, was that you?'], hurt: ['Rude!', 'My hat!'], ko: 'I meant to do that...', rival: ['Hee hee, let us play!', 'Prepare to be turned into a toad! Probably.'], lose: 'Hmph. Lucky shot. I let you win.', win: 'Toad time! Kidding. Mostly.', idle: ['I turned a frog into a slightly different frog today.', 'Do you smell burnt toast? That might be me.'], talkAlly: 'Lead on! I will make things go boom.', talkRival: 'Oh, you again! Shall we sparkle?' } },
];
const CREW_STYLE = { melee: 'Sword', ranged: 'Crossbow', magic: 'Magic' };
const CREW_MODES = { ally: ['Ally', 'Follows you and fights with you'], neutral: ['Neutral', 'Does their own thing'], rival: ['Rival', 'Hunts you for a duel'] };
const CREW_TACTICS = { charge: ['Charge in', 'Attacks any monster near you'], guard: ['Protect me', 'Only fights monsters that go for you'], follow: ['Just follow', 'Stays out of fights'] };
const crew = [];
const pickOne = (arr) => arr[Math.floor(rng() * arr.length)];
const crewCfg = (c) => { S.crew = S.crew || {}; return (S.crew[c.id] = S.crew[c.id] || { mode: 'neutral', tactic: 'charge' }); };
const isRival = (c) => crewCfg(c).mode === 'rival';
const crewMax = (c) => Math.round((c.def.hp + invMap(heroLvl()) * 5) * (isRival(c) ? 0.75 : 1)); // rivals are a fair duel, not a wall
const crewUp = (c) => c.hp > 0 && c.state !== 'ko';
const dist2d = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
const NPC_BASE = { skin: 'peach', eyes: 'brown', eyeStyle: 'round', mouth: 'smile', mark: 'none', hair: 'short', hairLen: 'short', hairCol: 'chestnut', ears: 'human', head: 'big', beard: 'none', hat: false, sex: 'm' };
function buildCrew() {
  for (const d of CREW_DEFS) {
    const L = { ...NPC_BASE, ...d.look };
    const hide = [...(d.hide || [])];
    if (!L.hat) hide.push('Barbarian_Hat', 'Mage_Hat', 'Knight_Helmet');
    const a = new Actor(G[d.model], { hide, scale: 1.3 });
    dressNpc(a, L);
    if (SB_MODELS.has(d.model) && a.headInfo) a.sbSpec = sbSpecNpc(d.model, d.tint, L);
    if (d.weapon && lib[d.weapon]) { const w = lib[d.weapon].clone(true); stylize(w); a.attach(w); addInk(w); }
    a.root.traverse((o) => {
      if (!o.isMesh || !o.userData.mats || !/_(Body)$/.test(o.name)) return;
      const m = { std: o.userData.mats.std.clone(), toon: o.userData.mats.toon.clone() };
      m.toon.onBeforeCompile = o.userData.mats.toon.onBeforeCompile;
      m.std.color.set(d.tint); m.toon.color.set(d.tint); registerMesh(o, m);
    });
    a.root.position.set(d.home[0], 0, d.home[1]); pushOut(a.root.position, 0.8);
    a.play('Idle');
    const tag = document.createElement('div'); tag.className = 'crewtag'; tag.hidden = true;
    tag.innerHTML = '<span class="cs" hidden></span><b></b><i><u></u></i>';
    tag.querySelector('b').textContent = d.name;
    document.body.appendChild(tag);
    const c = {
      crew: true, isCrew: true, def: d, id: d.id, name: d.name, actor: a, look: L, reach: 3, hp: null, inside: 'out', tag,
      home: new THREE.Vector2(a.pos.x, a.pos.z), state: 'idle', nextHit: 0, busyUntil: 0, wanderAt: 0, wander: null, koUntil: 0, calmUntil: 0, sayUntil: 0, hurtAt: -99,
      kb: new THREE.Vector2(), foe: null, stuckT: 0,
      get x() { return this.actor.pos.x; }, get z() { return this.actor.pos.z; }, get pos() { return this.actor.pos; },
      get accent() { const m = crewCfg(this).mode; return m === 'ally' ? '#3aa860' : m === 'rival' ? '#d8433a' : '#8f62d8'; },
    };
    crew.push(c);
  }
}
function say(c, text) {
  if (!text) return;
  c.sayUntil = now + 2.8;
  const s = c.tag.querySelector('.cs'); s.textContent = text; s.hidden = false;
  s.classList.remove('pop'); void s.offsetWidth; s.classList.add('pop');
}
// Walk towards a spot; returns how far is left. Slides round trees, and warps if properly stuck.
function crewMove(c, x, z, speed, dt, stopAt = 0.3) {
  const p = c.pos, dx = x - p.x, dz = z - p.z, d = Math.hypot(dx, dz);
  if (d <= stopAt) return d;
  const ox = p.x, oz = p.z, st = Math.min(d - stopAt, speed * dt);
  p.x += (dx / d) * st; p.z += (dz / d) * st;
  collide(p, 0.6);
  // bumped into something: try sliding along it
  if (Math.hypot(p.x - ox, p.z - oz) < st * 0.4) { const side = (c.id.length % 2 ? 1 : -1); p.x = ox + (-dz / d) * st * side; p.z = oz + (dx / d) * st * side; collide(p, 0.6); }
  c.stuckT = Math.hypot(p.x - ox, p.z - oz) < st * 0.2 ? c.stuckT + dt : 0;
  const want = Math.atan2(dx, dz); let diff = want - c.actor.root.rotation.y; diff = Math.atan2(Math.sin(diff), Math.cos(diff));
  c.actor.root.rotation.y += diff * Math.min(1, dt * 12);
  if (now > c.busyUntil) c.actor.play(speed > 5 ? 'Running_A' : 'Walking_A', { fade: 0.12, speed: speed > 9 ? 1.4 : 1.1 });
  return d;
}
function crewIdle(c, combat) { if (now > c.busyUntil && c.actor.name !== 'Lie_Idle') c.actor.play(combat ? '2H_Melee_Idle' : 'Idle', { fade: 0.2 }); }
function crewWarp(c, x, z) { burst(c.pos.clone().setY(1), '#ffffff', 14, 3); c.pos.set(x, 0, z); collide(c.pos, 0.6); burst(c.pos.clone().setY(1), '#ffffff', 14, 3); c.stuckT = 0; }
// v93: crew look around for a fight a few times a second, not every frame (each look checks every monster)
const crewLook = (c) => { if (now < (c.lookAt || 0)) return false; c.lookAt = now + 0.2; return true; };
// the nearest thing this crew member should hit: monsters (and rivals, for allies)
function crewFindFoe(c, center, radius, onlyAngry) {
  let best = null, bd = 1e9;
  for (const e of enemies) {
    if (e.hp <= 0 || e.state === 'dead' || e.state === 'rising' || e.state === 'gone' || e.inside !== c.inside) continue;
    if (onlyAngry && e.state !== 'chase' && e.state !== 'slam') continue;
    if (dist2d(e.pos, center) > radius) continue;
    const d = dist2d(e.pos, c.pos); if (d < bd) { bd = d; best = e; }
  }
  if (crewCfg(c).mode === 'ally') for (const o of crew) {
    if (o === c || !isRival(o) || !crewUp(o) || o.inside !== c.inside || dist2d(o.pos, center) > radius) continue;
    const d = dist2d(o.pos, c.pos); if (d < bd) { bd = d; best = o; }
  }
  return best;
}
const foeAlive = (f) => f && (f === player ? !player.dead : f.isCrew ? crewUp(f) && isRival(f) : f.hp > 0 && f.state !== 'dead' && f.state !== 'gone' && f.state !== 'rising');
const crewDmg = (c) => (rng() < 0.12 ? 0 : Math.round((c.def.hit[0] + rng() * (c.def.hit[1] - c.def.hit[0])) * (1 + (invMap(heroLvl()) - 1) * 0.07)));
let crewHitting = false;
// a crew member lands a blow on t (a monster, a rival, or you)
function crewStrike(c, t) {
  const dmg = crewDmg(c);
  if (t === player) { const d = Math.round(dmg * 0.6); if (dodging()) { dodgedFx(); return; } hurtPlayer(d); return; }
  if (t.isCrew) { hurtCrew(t, dmg, c); return; }
  const hs = hitStopUntil; crewHitting = true;
  hurtEnemy(t, dmg, c.pos, c.def.heavy ? 1.3 : 1);
  crewHitting = false; hitStopUntil = hs;
  if (!t.T.boss && t.hp > 0) t.foe = c;
  if (rng() < 0.18) say(c, pickOne(c.def.say.hit));
}
function crewFight(c, foe, dt) {
  const fp = foe.pos, d = dist2d(fp, c.pos), D = c.def, far = D.style !== 'melee';
  if (d > D.reach) { crewMove(c, fp.x, fp.z, 7.6, dt, D.reach * 0.85); return; }
  c.actor.face(fp.x, fp.z);
  if (now < c.nextHit) { crewIdle(c, true); return; }
  c.nextHit = now + D.cd + rng() * 0.5; c.busyUntil = now + 0.6;
  c.actor.play(D.anim, { once: true, fade: 0.08, speed: 1.2, onFinish: () => crewIdle(c, true) });
  later(far ? 0.3 : 0.32, () => {
    if (!crewUp(c) || !foeAlive(foe)) return;
    if (far) {
      const dir = new THREE.Vector3(fp.x - c.pos.x, 0, fp.z - c.pos.z).normalize();
      const owner = foe === player ? 'enemy' : 'ally';
      shoot(c.pos.clone().setY(1.7).addScaledVector(dir, 0.8), dir, D.style === 'ranged' ? 'bolt' : 'orb', D.reach + 3, owner, (t) => crewStrike(c, t || player));
      if (foe === player) projectiles[projectiles.length - 1].onHit = () => crewStrike(c, player);
    } else if (dist2d(fp, c.pos) < D.reach + 1) {
      burst(c.pos.clone().setY(1.4).addScaledVector(fwdOf(c.actor), 1.4), '#fff2a8', 10, 4);
      sfx('swing'); crewStrike(c, foe);
    }
  });
}
function hurtCrew(c, dmg, src) {
  if (!crewUp(c)) return;
  const head = c.pos.clone().setY(3.4);
  if (dmg === 0) { floatText(head, 'Miss', 'miss'); return; }
  c.hp = Math.max(0, c.hp - dmg); c.hurtAt = now; c.actor.hurtFace = now + 0.45;
  floatText(head, String(dmg), isRival(c) ? (c.hp <= 0 ? 'kill' : '') : 'hurt');
  const s = src ? (src.pos || src) : player.pos, dx = c.pos.x - s.x, dz = c.pos.z - s.z, d = Math.hypot(dx, dz) || 1;
  c.kb.set((dx / d) * 4, (dz / d) * 4);
  sfx('hit'); burst(head.setY(1.6), '#ff8a7a', 10, 4);
  if (c.hp <= 0) { crewKo(c, src); return; }
  if (now > c.busyUntil) c.actor.play('Hit_A', { once: true, fade: 0.05, speed: 1.3, onFinish: () => crewIdle(c) });
  if (rng() < 0.25) say(c, pickOne(c.def.say.hurt));
}
function crewKo(c, by) {
  c.state = 'ko'; c.foe = null;
  const rival = isRival(c);
  c.koUntil = now + (rival ? 25 : 12);
  c.actor.play('Death_A', { once: true, clamp: true, fade: 0.1, onFinish: () => { if (c.state === 'ko') c.actor.play('Lie_Idle', { fade: 0.3 }); } });
  if (rival && by === player) {
    const coins = 25 + heroLvl() * 6;
    S.coins += coins; giveHeroXp(80 + heroLvl() * 15, c.pos.clone().setY(4)); later(0.25, () => sfx('coin'));
    floatText(c.pos.clone().setY(2.4), `+${coins} coins`, 'gain');
    say(c, c.def.say.lose); c.calmUntil = now + 60;
    toast(`You won the duel against ${c.name}! +${coins} coins`, ICONS.coins, true);
    refreshUI();
  } else {
    say(c, c.def.say.ko);
    if (crewCfg(c).mode === 'ally') toast(`${c.name} is knocked out! They will be back on their feet soon.`, null);
  }
}
function crewGetUp(c) {
  c.state = 'idle'; c.hp = Math.round(crewMax(c) * (isRival(c) ? 1 : 0.6));
  c.actor.play('Cheer', { once: true, fade: 0.2, onFinish: () => crewIdle(c) }); c.busyUntil = now + 1;
  burst(c.pos.clone().setY(1), '#b9ff8a', 20, 4);
}
function setCrewMode(c, mode) {
  const cf = crewCfg(c); cf.mode = mode; c.foe = null; c.taunted = false;
  c.calmUntil = mode === 'rival' ? now + 2.5 : 0;
  if (crewUp(c)) { c.actor.hopUntil = now + 0.35; c.actor.play('Cheer', { once: true, fade: 0.15, speed: 1.3, onFinish: () => crewIdle(c) }); c.busyUntil = now + 0.8; }
  say(c, mode === 'ally' ? pickOne(c.def.say.ally) : mode === 'rival' ? pickOne(c.def.say.rival) : 'See you around!');
  toast(mode === 'ally' ? `${c.name} joined your crew!` : mode === 'rival' ? `${c.name} is now your rival. Watch out!` : `${c.name} is doing their own thing.`, null);
  save(); if (sheetMode === 'crew' && !$('sheet').hidden) renderSheet();
}
function openCrewTalk(c) {
  talking = c;
  const m = crewCfg(c).mode, S2 = c.def.say;
  const text = m === 'ally' ? S2.talkAlly : m === 'rival' ? S2.talkRival : S2.hi;
  const now0 = { ally: 'in your crew', neutral: 'doing their own thing', rival: 'your rival' }[m];
  const opts = [['ally', m === 'rival' ? "Let's be friends. Join my crew!" : 'Join my crew!'], ['neutral', m === 'ally' ? 'You can go your own way now' : m === 'rival' ? "Let's call a truce" : 'Do your own thing'], ['rival', m === 'ally' ? "I challenge you. Be my rival!" : 'Be my rival!']].filter(([k]) => k !== m);
  const d = $('dialog');
  d.innerHTML = '<h3></h3><p></p><p class="crewnow"></p><div class="row"></div>';
  d.querySelector('h3').textContent = c.name;
  d.querySelector('p').textContent = text;
  d.querySelector('.crewnow').textContent = `Right now ${c.name.split(' ').pop()} is ${now0}.`;
  const row = d.querySelector('.row');
  const add = (label, fn) => { const b = document.createElement('button'); b.textContent = label; b.onclick = fn; row.appendChild(b); };
  for (const [k, label] of opts) add(label, () => { closeDialog(); setCrewMode(c, k); });
  if (m === 'ally') for (const [k, [nm]] of Object.entries(CREW_TACTICS)) if (crewCfg(c).tactic !== k) add(nm, () => { crewCfg(c).tactic = k; c.foe = null; save(); closeDialog(); say(c, { charge: 'Charging in!', guard: "I've got your back!", follow: "I'll stay close." }[k]); });
  add('Bye', () => { closeDialog(); if (isRival(c)) c.calmUntil = now + 2; });
  showDialog(d, { talky: true });
  c.actor.face(player.pos.x, player.pos.z);
}
function crewTick(dt) {
  if (!player) return;
  let slot = 0;
  for (const c of crew) {
    const a = c.actor, p = a.pos, cf = crewCfg(c), m = cf.mode;
    if (c.hp === null) c.hp = crewMax(c);
    // allies follow you through doors; everyone else stays outside
    if (m === 'ally' && c.inside !== where) { c.inside = where; const b = player.root.rotation.y + Math.PI; p.set(player.pos.x + Math.sin(b) * 2, 0, player.pos.z + Math.cos(b) * 2); collide(p, 0.6); }
    if (m !== 'ally' && c.inside !== 'out') { c.inside = 'out'; p.set(c.home.x, 0, c.home.y); }
    const here = c.inside === where, near = here && dist2d(p, player.pos) < 70;
    a.root.visible = here;
    if (near && animSeen(a, dt)) {
      headPose(a);
      faceTick(a);
      const hop = Math.max(0, (a.hopUntil || 0) - now);
      p.y = hop > 0 ? Math.sin((1 - hop / 0.35) * Math.PI) * 0.45 : 0;
    }
    if (Math.abs(c.kb.x) + Math.abs(c.kb.y) > 0.05) { p.x += c.kb.x * dt; p.z += c.kb.y * dt; c.kb.multiplyScalar(Math.exp(-10 * dt)); collide(p, 0.6); }
    if (c.state === 'ko') { if (now > c.koUntil) crewGetUp(c); continue; }
    if (now - c.hurtAt > 6 && c.hp < crewMax(c)) c.hp = Math.min(crewMax(c), c.hp + dt * 2);
    // v93: crew who aren't with you (in another land, or far across the map) take a break: nobody can see them
    if (m !== 'ally' && (!here || dist2d(p, player.pos) > 90)) continue;
    if (talking === c || bossIntro || creator.open) { if (talking === c) a.face(player.pos.x, player.pos.z); crewIdle(c); continue; }
    // don't bunch up: nudge away from other crew and from you
    for (const o of crew) if (o !== c && o.inside === c.inside && crewUp(o)) { const dx = p.x - o.pos.x, dz = p.z - o.pos.z, d = Math.hypot(dx, dz); if (d < 1.3 && d > 0.001) { p.x += (dx / d) * (1.3 - d) * 0.5; p.z += (dz / d) * (1.3 - d) * 0.5; } }
    if (c.inside === where && !isRival(c)) { const dx = p.x - player.pos.x, dz = p.z - player.pos.z, d = Math.hypot(dx, dz); if (d < 1.1 && d > 0.001) { p.x += (dx / d) * (1.1 - d); p.z += (dz / d) * (1.1 - d); } }
    if (m === 'ally') crewAlly(c, dt, slot++);
    else if (m === 'rival') crewRival(c, dt);
    else crewNeutral(c, dt);
  }
}
function crewAlly(c, dt, slot) {
  const t = crewCfg(c).tactic, pp = player.pos;
  let foe = foeAlive(c.foe) && dist2d(c.foe.pos, pp) < 16 ? c.foe : null;
  if (!foe && t !== 'follow' && !player.dead && crewLook(c)) foe = crewFindFoe(c, pp, t === 'charge' ? 13 : 8, t === 'guard');
  c.foe = foe;
  if (foe && t !== 'follow') { crewFight(c, foe, dt); return; }
  // stand in a little fan behind the hero
  const b = player.root.rotation.y + Math.PI + (slot - 1) * 0.75, spot = { x: pp.x + Math.sin(b) * 2.8, z: pp.z + Math.cos(b) * 2.8 };
  const d = dist2d(spot, c.pos);
  if (d > 40 || c.stuckT > 1.5) { crewWarp(c, spot.x, spot.z); return; }
  if (d > 1) crewMove(c, spot.x, spot.z, d > 8 ? 11 : 8, dt, 0.6);
  else { crewIdle(c); let diff = player.root.rotation.y - c.actor.root.rotation.y; diff = Math.atan2(Math.sin(diff), Math.cos(diff)); c.actor.root.rotation.y += diff * Math.min(1, dt * 4); }
  if (rng() < dt * 0.01) say(c, pickOne(c.def.say.ally));
}
function crewRival(c, dt) {
  const toP = dist2d(c.pos, player.pos), fromHome = Math.hypot(c.pos.x - c.home.x, c.pos.z - c.home.y);
  if (player.dead && c.taunted) { say(c, c.def.say.win); c.taunted = false; c.calmUntil = now + 30; }
  const hunt = now > c.calmUntil && !player.dead && where === c.inside && !uiLock() && !talking && toP < 16 && fromHome < 45;
  if (!hunt) { if (toP > 24) c.taunted = false; crewNeutral(c, dt); return; }
  if (!c.taunted) { c.taunted = true; say(c, pickOne(c.def.say.rival)); }
  crewFight(c, player, dt);
}
function crewNeutral(c, dt) {
  // stand up for yourself if a monster comes close
  const foe = foeAlive(c.foe) && dist2d(c.foe.pos, c.pos) < 10 ? c.foe : crewLook(c) ? crewFindFoe(c, c.pos, 5.5, false) : null;
  c.foe = foe;
  if (foe) { crewFight(c, foe, dt); return; }
  const fromHome = Math.hypot(c.pos.x - c.home.x, c.pos.z - c.home.y);
  if (fromHome > 22) c.wander = { x: c.home.x, z: c.home.y };
  if (c.stuckT > 2) { crewWarp(c, c.home.x, c.home.y); c.wander = null; }
  if (c.wander) {
    if (crewMove(c, c.wander.x, c.wander.z, 2.2, dt, 0.4) <= 0.4) { c.wander = null; c.wanderAt = now + 3 + rng() * 4; crewIdle(c); }
    return;
  }
  if (now > c.wanderAt) {
    // wander, or do something characterful for a moment
    if (rng() < 0.4) {
      const act = pickOne(['Interact', 'Cheer', 'PickUp', 'Use_Item', 'Sit_Floor_Idle']);
      c.actor.play(act, { once: act !== 'Sit_Floor_Idle', fade: 0.2, onFinish: () => crewIdle(c) }); c.busyUntil = now + (act === 'Sit_Floor_Idle' ? 5 : 1.5);
      c.wanderAt = now + (act === 'Sit_Floor_Idle' ? 6 : 3);
    } else {
      const ang = rng() * 6.28, r = 2 + rng() * 6;
      c.wander = { x: c.home.x + Math.cos(ang) * r, z: c.home.y + Math.sin(ang) * r };
    }
  } else if (now > c.busyUntil) crewIdle(c);
  // say hello when you walk past
  const toP = dist2d(c.pos, player.pos);
  if (where === c.inside && toP < 6 && !c.greeted) { c.greeted = true; c.actor.face(player.pos.x, player.pos.z); say(c, pickOne(c.def.say.idle)); }
  else if (toP > 12) c.greeted = false;
}
// name tags with a health bar and speech bubbles, drawn over each crew member
// ---------- your name tag ----------
// Grey up to level 30, green past 30, blue from 50 and red from 100. When accounts go live it shows the account name.
const tagColour = (l) => (l >= 100 ? '#ff5a68' : l >= 50 ? '#6aaeff' : l > 30 ? '#6ee08a' : '#f2ece0'); // text colours (bright, read on a dark outline)
let heroTagEl = null;
function setTagTitle(tag, text, col) {
  let em = tag.querySelector('em');
  if (!em) { em = document.createElement('em'); tag.insertBefore(em, tag.firstChild); }
  em.textContent = text || ''; em.hidden = !text; em.style.setProperty('--ttc', col || '#e8a93a');
}
function heroTag() {
  if (!heroTagEl) { heroTagEl = document.createElement('div'); heroTagEl.className = 'herotag'; heroTagEl.innerHTML = '<b></b><s class="tagbar"><u></u></s>'; document.body.appendChild(heroTagEl); }
  const show = player && S.started && !player.dead && !creator.open && !bossIntro && S.nameTag !== false;
  if (!show) { setShown(heroTagEl, false); return; }
  const v = tmpV.set(player.pos.x, player.pos.y + (player.wolf ? 7.4 : player.dog ? 3.0 : player.human ? 6.4 : 0.6 + 3.8 * (player.shrinkK || 1)), player.pos.z).project(camera);
  if (v.z > 1) { setShown(heroTagEl, false); return; }
  setShown(heroTagEl, true);
  pin(heroTagEl, v);
  const l = heroLvl(), txt = `${heroName()} · Lv ${lvShow(l)}`, col = tagColour(l), t = heroTitle(), tt = t ? t.name : '';
  if (heroTagEl.dataset.t !== txt + col + tt) { heroTagEl.dataset.t = txt + col + tt; heroTagEl.querySelector('b').textContent = txt; heroTagEl.style.setProperty('--tc', col); setTagTitle(heroTagEl, tt, t ? t.col : ''); }
  const hs = `${Math.max(0, Math.round(S.hp))}/${maxHp()}`; if (heroTagEl.dataset.h !== hs) { heroTagEl.dataset.h = hs; tagHp(heroTagEl, hs); }
}
// a slim health bar under a name tag: green when healthy, amber when hurt, red when nearly down
function tagHp(tag, h) {
  const bar = tag.querySelector('.tagbar'); if (!bar) return;
  const [a, b] = String(h || '').split('/').map(Number);
  if (!b) { bar.hidden = true; return; }
  const k = Math.max(0, Math.min(1, a / b)); bar.hidden = false; bar.title = `${a} / ${b}`;
  let num = bar.querySelector('var'); if (!num) { num = document.createElement('var'); bar.appendChild(num); }
  num.textContent = `${fmt(a)} / ${fmt(b)}`;
  const u = bar.firstChild; u.style.width = `${(k * 100).toFixed(0)}%`; u.style.background = k > 0.5 ? '#5ad65a' : k > 0.25 ? '#f2b632' : '#e8453c';
}

// ---------- emotes ----------
// Press N for the wheel, then 1-9 or click. Your hero acts it out with a big face and a pop-up bubble.
// v91 (Callum: better emotes, more body language, funny dances, a better menu): full-body moves for the storybook
// body, built in code (emotes.js) plus the stock ones the human model has. Each emote is a clip called Emote_<key>:
// the human body plays our move, and the KayKit body (seen on /og) plays a similar stock move, timed to match.
const EMOTE_SAY = { 'em-bow': 'At your service!', 'em-salute': 'Sir, yes sir!', 'em-laugh': 'Ha ha ha!', 'em-shrug': 'Eh?', 'em-facepalm': 'Oh no...', 'em-angry': 'Hmph!', 'em-sad': 'Aww...', 'em-flex': 'Look at these!', 'em-jig': 'Hey ho!', 'em-noodle': 'Wiggle!', 'em-robot': 'Beep boop.', 'em-chicken': 'Bawk bawk!', 'em-disco': 'Oh yeah!', 'em-wave-dance': 'Woooo!', greeting: 'Hi!', victory: 'Woo!', 'sit-ground-idle': '', sleeping: 'Zzz', 'power-up': '' };
const EMOTE_FACE = { 'em-laugh': 'blink', 'em-facepalm': 'hurt', 'em-angry': 'hurt', 'em-sad': 'hurt', 'em-shrug': 'talk', 'em-salute': 'talk', 'em-bow': 'blink', greeting: 'talk', sleeping: 'blink' };
const EMOTE_KK = { 'em-bow': 'Interact', 'em-salute': 'Interact', 'em-laugh': 'Cheer', 'em-shrug': 'Interact', 'em-facepalm': 'Hit_A', 'em-angry': 'Unarmed_Melee_Attack_Kick', 'em-sad': 'Sit_Floor_Idle', 'em-flex': 'Cheer', 'em-jig': 'Cheer', 'em-noodle': 'Cheer', 'em-robot': 'Cheer', 'em-chicken': 'Cheer', 'em-disco': 'Cheer', 'em-wave-dance': 'Cheer' };
const EMOTE_GROUPS = ['Hello', 'Feelings', 'Dances', 'Chill'];
const EMOTES = [...EMOTE_STOCK.map((m) => ({ ...m, dur: 0 })), ...EMOTE_MOVES.map((m) => ({ key: m.key, name: m.name, icon: m.icon, group: m.group, loop: !!m.loop, dur: m.dur, kk: EMOTE_KK[m.key] || 'Cheer' }))]
  .map((m) => ({ ...m, anim: `Emote_${m.key}`, say: EMOTE_SAY[m.key] ?? '', face: EMOTE_FACE[m.key] || 'blink' }))
  .sort((a, b) => EMOTE_GROUPS.indexOf(a.group) - EMOTE_GROUPS.indexOf(b.group));
function setupEmotes() {
  try {
    for (const c of buildEmoteClips(THREE, SkeletonUtils, G.human)) G.human.animations.push(c);
  } catch (e) { console.error('emotes', e); }
  const hc = new Set(G.human.animations.map((c) => c.name));
  for (const m of EMOTES) {
    if (!hc.has(m.key)) continue;
    HUMAN_ALIAS[m.anim] = m.key; if (m.loop) HUMAN_LOOPS.add(m.key);
    const hd = G.human.animations.find((c) => c.name === m.key).duration;
    // every KayKit body gets a stock move under the emote's name, stretched to the same length
    for (const f of ['knight', 'heroine', 'mage', 'archer', 'barbarian', 'skel_warrior', 'skel_minion', 'skel_mage']) {
      const g = G[f]; if (!g || g.animations.some((c) => c.name === m.anim)) continue;
      const base = g.animations.find((c) => c.name === m.kk) || g.animations.find((c) => c.name === 'Cheer') || g.animations.find((c) => c.name === 'Idle');
      if (!base) continue;
      const c = base.clone(); c.name = m.anim;
      if (!m.loop && hd > 0 && c.duration > 0) { const k = hd / c.duration; for (const t of c.tracks) t.scale(k); c.duration = hd; }
      g.animations.push(c);
    }
  }
}
let emoteEl = null, emoteBubble = null;
const emoteWheelOpen = () => !!(emoteEl && !emoteEl.hidden);
function toggleEmotes(force) {
  if (!emoteEl) {
    emoteEl = document.createElement('div'); emoteEl.id = 'emotewheel'; emoteEl.hidden = true;
    emoteEl.innerHTML = `<div class="em-panel" role="dialog" aria-label="Emotes"><div class="em-head"><b>Emotes</b><small>Click one, or press 1-9. Moving stops a dance.</small></div>${EMOTE_GROUPS.map((g) => `<div class="em-group"><h4>${g}</h4><div class="em-grid">${EMOTES.map((m, i) => (m.group === g ? `<button type="button" data-i="${i}" title="${m.name}"><span>${m.icon}</span><small>${m.name}</small>${i < 9 ? `<i>${i + 1}</i>` : ''}${m.loop ? '<em>loop</em>' : ''}</button>` : '')).join('')}</div></div>`).join('')}</div>`;
    emoteEl.addEventListener('pointerdown', (e) => { const b = e.target.closest('button'); e.stopPropagation(); if (b) doEmote(+b.dataset.i); else if (!e.target.closest('.em-panel')) toggleEmotes(false); });
    document.body.appendChild(emoteEl);
  }
  const show = force ?? emoteEl.hidden;
  if (show && (!player || player.dead || uiLock())) return;
  emoteEl.hidden = !show;
}
function doEmote(i) {
  toggleEmotes(false);
  const m = EMOTES[i]; if (!m || !player || player.dead || player.air) return;
  cancelTask(); moveTarget = null;
  const anim = player.clips[m.anim] ? m.anim : m.kk;
  player.play(anim, m.loop ? { fade: 0.2 } : { once: true, fade: 0.15, onFinish: () => { if (player.name === anim) player.play('Idle', { fade: 0.2 }); } });
  const len = m.loop ? 2.6 : Math.max(1.6, (player.clips[anim] || {}).duration || 2);
  player.busyUntil = now + 0.2; player.emoteUntil = now + len; player.emoteFace = m.face;
  if (m.face === 'talk') player.talkUntil = now + 0.8;
  if (!emoteBubble) { emoteBubble = document.createElement('div'); emoteBubble.className = 'emotebubble'; document.body.appendChild(emoteBubble); }
  emoteBubble.innerHTML = `<span>${m.icon}</span>${m.say ? `<b>${m.say}</b>` : ''}`;
  emoteBubble.classList.remove('pop'); void emoteBubble.offsetWidth; emoteBubble.classList.add('pop');
  emoteBubble.dataset.until = String(now + 2.2);
  if (m.group === 'Dances') burst(player.pos.clone().setY(0.4), '#ffe07a', 10, 3);
}
function emoteTick() {
  if (!emoteBubble || !player) return;
  const on = now < +emoteBubble.dataset.until && !creator.open;
  setShown(emoteBubble, on); if (!on) return;
  const v = tmpV.set(player.pos.x, player.pos.y + 5.6, player.pos.z).project(camera);
  pin(emoteBubble, v);
}
function crewTags() {
  for (const c of crew) {
    // only adventurers close by (or on your side, or talking) wear a name tag, so the screen stays calm
    const d = c.inside === where && player ? dist2d(c.pos, player.pos) : 1e9;
    const show = d < (crewCfg(c).mode === 'ally' || now < c.sayUntil ? 34 : 20) && !creator.open && !bossIntro;
    if (!show) { setShown(c.tag, false); continue; }
    const v = tmpV.set(c.pos.x, c.pos.y + 4.3, c.pos.z).project(camera);
    if (v.z > 1) { setShown(c.tag, false); continue; }
    setShown(c.tag, true);
    pin(c.tag, v);
    const m = crewCfg(c).mode; if (c.tag.dataset.mode !== m) c.tag.dataset.mode = m;
    setW(c.tag.u || (c.tag.u = c.tag.querySelector('u')), (Math.max(0, c.hp || 0) / crewMax(c)) * 100);
    if (now > c.sayUntil) { const s = c.tag.querySelector('.cs'); if (!s.hidden) s.hidden = true; }
  }
}
const crewFaces = {};
function renderCrew(el) {
  el.innerHTML = `<h3>Crew <small>Pick a side for each adventurer</small></h3><div class="crewlist">${crew.map((c) => {
    const cf = crewCfg(c), D = c.def;
    if (!crewFaces[c.id]) crewFaces[c.id] = portrait(c.look);
    const status = c.state === 'ko' ? `Knocked out, back in ${Math.max(1, Math.ceil(c.koUntil - now))}s` : cf.mode === 'ally' ? (c.foe ? 'Fighting!' : 'Following you') : cf.mode === 'rival' ? (now < c.calmUntil ? 'Sulking after your last duel' : 'Looking for you...') : 'Hanging around near home';
    return `<div class="crewcard" style="--c:${D.tint}">
      <div class="ctop"><img class="cface" src="${crewFaces[c.id]}" alt=""><div class="cinfo"><b>${D.name}</b><small>${D.title} · ${D.label || CREW_STYLE[D.style]}</small><div class="chp"><i style="width:${(Math.max(0, c.hp || 0) / crewMax(c)) * 100}%"></i></div><small class="cstat">${status}</small></div></div>
      <div class="seg" role="group" aria-label="${D.name}'s side">${Object.entries(CREW_MODES).map(([k, [nm, tip]]) => `<button data-crew="${c.id}" data-mode="${k}" class="m-${k}" aria-pressed="${cf.mode === k}" title="${tip}">${nm}</button>`).join('')}</div>
      ${cf.mode === 'ally' ? `<div class="seg tac" role="group" aria-label="How ${D.name} fights">${Object.entries(CREW_TACTICS).map(([k, [nm, tip]]) => `<button data-crew="${c.id}" data-tactic="${k}" aria-pressed="${cf.tactic === k}" title="${tip}">${nm}</button>`).join('')}</div>` : ''}
    </div>`;
  }).join('')}</div>
  <p class="hint"><b>Ally</b>: follows you everywhere (even indoors) and fights by your side. <b>Neutral</b>: lives near home and only fights monsters that get too close. <b>Rival</b>: challenges you to a duel whenever you wander near. Beat a rival for coins and XP! You can also talk to them to change sides.</p>`;
  el.querySelectorAll('[data-mode]').forEach((b) => { b.onclick = () => { const c = crew.find((x) => x.id === b.dataset.crew); if (crewCfg(c).mode !== b.dataset.mode) setCrewMode(c, b.dataset.mode); }; });
  el.querySelectorAll('[data-tactic]').forEach((b) => { b.onclick = () => { const c = crew.find((x) => x.id === b.dataset.crew); crewCfg(c).tactic = b.dataset.tactic; c.foe = null; save(); renderSheet(); }; });
}

// ===================== v28: luck and mischief =====================
var tinyUntil = 0;
function setTiny(sec) {
  if (!sec) return;
  if (!player.baseScale) player.baseScale = heroScale(S.look);
  tinyUntil = now + sec; setHeroScale(player, player.baseScale * 0.55);
  burst(player.pos.clone().setY(1), '#ff9af0', 40, 5);
}
function tinyTick(dt) {
  if (player && player.spinUntil && now < player.spinUntil) player.root.rotation.y += dt * 16;
  if (tinyUntil && now > tinyUntil) { tinyUntil = 0; setHeroScale(player, player.baseScale); burst(player.pos.clone().setY(1), '#ffffff', 30, 4); toast('Pop! Back to full size.'); }
}
function removeEnemy(e) {
  scene.remove(e.root);
  if (e.pile) { scene.remove(e.pile.g); piles.splice(piles.indexOf(e.pile), 1); e.pile = null; }
  if (e.bar && e.bar.remove) e.bar.remove();
  if (e.lvTag) e.lvTag.remove();
  const i = enemies.indexOf(e); if (i >= 0) enemies.splice(i, 1);
}

// ---------- Golden monsters ----------
// Every so often a skeleton nearby turns gold. It runs from you, sparkling. Catch it before it
// vanishes for a big coin bag and a spin on the golden wheel.
let goldenAt = 60, goldenE = null;
function setGolden(e, on) {
  if (on) { e.golden = true; e.goldUntil = now + 45; e.goldCols = e.flashMats.map((m) => m.color.clone()); e.flashMats.forEach((m) => m.color.set('#ffe066')); }
  else { e.golden = false; if (e.goldCols) e.flashMats.forEach((m, i) => m.color.copy(e.goldCols[i])); if (goldenE === e) goldenE = null; }
}
const GOLDEN_ON = false; // golden monsters are switched off (Callum's call)
function goldenTick() {
  if (!GOLDEN_ON || !player || player.dead || where !== 'out') return;
  if (goldenE) {
    const e = goldenE;
    if (e.hp > 0 && rng() < 0.25) burst(e.pos.clone().setY(1 + rng() * 2), '#ffe07a', 2, 1.5);
    if (now > e.goldUntil && e.hp > 0) { burst(e.pos.clone().setY(1.2), '#ffe07a', 40, 5); setGolden(e, false); toast('The golden monster got away!'); }
    return;
  }
  if (now < goldenAt) return;
  goldenAt = now + 100 + rng() * 80;
  const pick = enemies.filter((e) => {
    if (e.T.boss || e.temp || e.inside !== 'out' || e.hp <= 0 || e.state !== 'idle') return false;
    const d = Math.hypot(e.pos.x - player.pos.x, e.pos.z - player.pos.z); return d > 14 && d < 45;
  });
  if (!pick.length || rng() < 0.35) return;
  const e = pick[Math.floor(rng() * pick.length)];
  setGolden(e, true); goldenE = e; burst(e.pos.clone().setY(1.5), '#ffe07a', 50, 6);
  toast(`A golden ${e.T.name} appeared nearby! Catch it before it runs off!`, ICONS.coins, true); sfx('win');
}
// Golden monsters run instead of fighting. Returns true when it handled the monster this frame.
function goldenRun(e, dt) {
  if (!e.golden || e.state === 'dead' || e.state === 'rising' || e.state === 'gone') return false;
  const ep = e.pos, dx = ep.x - player.pos.x, dz = ep.z - player.pos.z, d = Math.hypot(dx, dz) || 1;
  if (d < 11) {
    let vx = dx / d, vz = dz / d;
    const hx = e.home.x - ep.x, hz = e.home.y - ep.z, hd = Math.hypot(hx, hz);
    if (hd > 18) { vx += (hx / hd) * 0.8; vz += (hz / hd) * 0.8; const n = Math.hypot(vx, vz) || 1; vx /= n; vz /= n; }
    ep.x += vx * 5.4 * dt; ep.z += vz * 5.4 * dt; collide(ep, 0.5);
    e.face(ep.x + vx, ep.z + vz); e.play('Running_A', { fade: 0.15 });
  } else e.play('Idle', { fade: 0.25 });
  return true;
}
function goldenCaught(e) {
  setGolden(e, false); S.goldenN = (S.goldenN || 0) + 1;
  const c = 120 + heroLvl() * 10; S.coins += c; giveHeroXp(e.T.xp * 4, e.pos.clone().setY(4));
  burst(e.pos.clone().setY(2), '#ffe07a', 90, 8, 1.6); sfx('jackpot');
  floatText(e.pos.clone().setY(3), `+${c} coins`, 'gain');
  toast(`You caught the golden ${e.T.name}! ${c} coins!`, ICONS.coins, true);
  if (rng() < 0.2) { addItem('dark_omen'); later(0.6, () => toast('It dropped a DARK OMEN! Take it to a freed town to call the monsters back.', ICONS.dark_omen, true)); }
  later(1.2, () => { if (!roulette && !player.dead) spinWheel('Golden Roulette!'); });
}

// ===================== v36: renown ranks, glowing gear, auras, titles and cosmetics =====================
// The more you play, the more your hero shows it: a rank every few levels (with a small power bonus),
// glowing weapons by tier, a ground aura that grows with rank, flashier specials, titles, and cosmetics
// you earn only by playing (beating bosses, reaching ranks, catching golden monsters, freeing towns).
const RANKS = [
  { min: 1, name: 'Rookie', col: '#9a9aa8' },
  { min: 20, name: 'Adventurer', col: '#5fbf6a' },
  { min: 40, name: 'Veteran', col: '#4f9ae8' },
  { min: 80, name: 'Champion', col: '#b06ae8' },
  { min: 110, name: 'Legend', col: '#ffb02e' },
  { min: 140, name: 'Mythic', col: '#ff4a6a' },
];
function rankOf(l) { let r = 0; for (let i = 0; i < RANKS.length; i++) if (l >= RANKS[i].min) r = i; return r; }
// each rank: +5% damage and +5% max health
function renown() { return 1 + 0.05 * rankOf(heroLvl()); }
const COS = {
  hat: {
    beanie: { name: 'Cosy beanie', r: 0, how: 'drop' }, bandana: { name: 'Red bandana', r: 0, how: 'drop' },
    flowers: { name: 'Flower crown', r: 1, how: 'Free a monster town' }, chef: { name: 'Chef hat', r: 1, how: 'drop' }, mushroom: { name: 'Mushroom cap', r: 1, how: 'drop' }, catears: { name: 'Cat ears', r: 1, how: 'drop' },
    horns: { name: 'Viking horns', r: 2, how: 'Defeat Bonecrusher' }, tricorn: { name: 'Pirate tricorn', r: 2, how: 'Defeat Rattlebones' }, wizard: { name: 'Starry wizard hat', r: 2, how: 'Defeat Harold the Grotesque' },
    witch: { name: 'Witch hat', r: 2, how: 'drop' }, plume: { name: 'Knight plume', r: 2, how: 'drop' },
    tiara: { name: 'Ice tiara', r: 3, how: 'Defeat Queen Frostwhisker' }, frog: { name: 'Frog hat', r: 3, how: 'Defeat the Gobbler' }, tophat: { name: 'Dapper top hat', r: 3, how: 'Defeat Pompington' }, halo: { name: 'Golden halo', r: 3, how: 'drop' },
    goggles: { name: 'Brass goggles', r: 4, how: 'Defeat the Brassbolt Colossus' }, crown: { name: 'Royal crown', r: 4, how: 'Reach level 55 (Legend)' }, flame: { name: 'Crown of flames', r: 4, how: 'drop' },
    star: { name: 'Starfall diadem', r: 5, how: 'drop' },
  },
  outfit: {
    ranger: { name: 'Ranger greens', r: 0, pat: 'leaf', body: '#5f9a46', trim: '#3a5a2a', how: 'drop' }, sailor: { name: 'Sailor blues', r: 0, pat: 'wave', body: '#4a78d0', trim: '#ffffff', how: 'drop' },
    guard: { name: 'Royal guard', r: 1, pat: 'damask', body: '#2f4fb0', trim: '#ffcc33', how: 'drop' }, pirate: { name: 'Pirate captain', r: 1, body: '#c0343c', trim: '#2a2230', how: 'drop' }, bloom: { name: 'Bubblegum', r: 1, pat: 'petal', body: '#ff9ad0', trim: '#ffffff', how: 'drop' },
    shadow: { name: 'Shadow assassin', r: 2, pat: 'rune', body: '#2e2c3c', trim: '#8a4aff', how: 'drop' }, frostk: { name: 'Frost knight', r: 2, pat: 'frost', body: '#d8f2ff', trim: '#4aa0d8', how: 'drop' }, nomad: { name: 'Desert nomad', r: 2, body: '#e0bc7a', trim: '#a8501a', how: 'drop' },
    paladin: { name: 'Paladin white', r: 3, pat: 'damask', body: '#fbf8ef', trim: '#ffc22e', glow: 0.18, how: 'drop' }, bog: { name: 'Bog witch', r: 3, pat: 'leaf', body: '#5a8a4a', trim: '#b06ae8', glow: 0.12, how: 'drop' },
    dragon: { name: 'Dragonscale', r: 4, pat: 'scale', body: '#c8361a', trim: '#ffb02e', glow: 0.3, how: 'drop' },
    starlight: { name: 'Starlight regalia', r: 5, pat: 'stars', body: '#2a2a78', trim: '#ffe27a', glow: 0.35, shimmer: true, how: 'drop' },
    vnoble: { name: 'Crimson Noble', r: 3, pat: 'damask', body: '#6a1020', trim: '#1a0a12', style: 'vamp', how: 'drop' },
    vlord: { name: 'Vampire Lord', r: 4, pat: 'damask', body: '#2a1424', trim: '#b01830', glow: 0.15, style: 'vamp', how: 'drop' },
    dknight: { name: 'Dark Knight', r: 4, pat: 'rune', body: '#26262f', trim: '#7a5aff', style: 'knight', helm: '#45455a', how: 'drop' },
    abyss: { name: 'Abyssal Knight', r: 5, pat: 'rune', body: '#16121e', trim: '#ff3a5a', glow: 0.2, style: 'knight', helm: '#3a2c40', how: 'drop' },
    templar: { name: 'Sunlit Templar', r: 3, pat: 'damask', body: '#fff3da', trim: '#f2b632', glow: 0.1, style: 'holy', how: 'drop' },
    seraph: { name: 'Seraph Raiment', r: 5, pat: 'stars', body: '#ffffff', trim: '#8fd4ff', glow: 0.3, style: 'holy', shimmer: true, how: 'drop' },
    skeleton: { name: 'Dark Skeleton', r: 5, body: '#5a5470', trim: '#a050ff', skin: 'skeleton', how: 'drop' },
    // v85: robes (Callum: closer to a wizard-school storybook look)
    apprentice: { name: 'Apprentice robe', r: 0, body: '#3a5ab8', trim: '#ffd25a', style: 'robe', how: 'start' },
    hedge: { name: 'Hedge wizard', r: 0, pat: 'leaf', body: '#5a7a3a', trim: '#e8d8a0', style: 'robe', how: 'drop' },
    sorcerer: { name: 'Sorcerer violet', r: 1, pat: 'stars', body: '#5a3a9a', trim: '#d8d8f0', style: 'robe', how: 'drop' },
    emberrobe: { name: 'Ember robe', r: 2, pat: 'flame', body: '#b8382a', trim: '#ffb43a', style: 'robe', how: 'drop' },
    tiderobe: { name: 'Tidecaller robe', r: 2, pat: 'wave', body: '#1f7a8a', trim: '#bff4ff', style: 'robe', how: 'drop' },
    astral: { name: 'Astral robe', r: 4, pat: 'stars', body: '#1e2266', trim: '#ffe27a', glow: 0.2, style: 'robe', how: 'drop' },
    archmage: { name: 'Archmage raiment', r: 5, pat: 'stars', body: '#3a1a6a', trim: '#ffd84a', glow: 0.3, shimmer: true, style: 'robe', how: 'drop' },
    // v67.9: two more skeleton skins
    boneskel: { name: 'Skeleton', r: 3, body: '#e8e2d0', trim: '#7a6a52', skin: 'skeleton', bone: '#ece6d4', boneMix: 0.25, cloak: '#6a5a44', cloakGlow: '#1a140c', eye: '#bff6ff', eyeGlow: '#4ad8ff', how: 'drop' },
    // v67.9 (Callum: "more outfits, keep some simple but cool")
    woodland: { name: 'Woodland brown', r: 0, pat: 'leaf', body: '#7a5a3a', trim: '#d8b47a', how: 'drop' }, charcoal: { name: 'Charcoal', r: 0, body: '#3c3c46', trim: '#e0e0e8', how: 'drop' },
    tide: { name: 'Ocean tide', r: 1, pat: 'wave', body: '#2a8a9a', trim: '#eafaff', how: 'drop' }, autumn: { name: 'Autumn leaves', r: 1, pat: 'leaf', body: '#c86a2a', trim: '#5a2a1a', how: 'drop' }, mint: { name: 'Mint fresh', r: 1, body: '#8ee0c0', trim: '#2a6a5a', how: 'drop' },
    crimson: { name: 'Royal crimson', r: 2, pat: 'damask', body: '#8a1a2a', trim: '#ffcc33', how: 'drop' }, nightr: { name: 'Night ranger', r: 2, pat: 'stars', body: '#1e2a3a', trim: '#5ae0a0', how: 'drop' }, snow: { name: 'Snowfall', r: 2, pat: 'frost', body: '#f4f8ff', trim: '#7a9ac8', how: 'drop' },
    emberk: { name: 'Ember knight', r: 3, pat: 'flame', body: '#3a2420', trim: '#ff7a2a', glow: 0.12, style: 'knight', helm: '#5a3a30', how: 'drop' }, sakura: { name: 'Sakura', r: 3, pat: 'petal', body: '#ffc8dc', trim: '#d84a7a', glow: 0.08, how: 'drop' },
    thunder: { name: 'Thunderlord', r: 4, pat: 'bolt', body: '#24305a', trim: '#ffe23a', glow: 0.25, style: 'knight', helm: '#3a4670', how: 'drop' }, molten: { name: 'Molten', r: 4, pat: 'flame', body: '#2a1a1a', trim: '#ff5a1a', glow: 0.35, how: 'drop' },
    redskel: { name: 'Red Skeleton', r: 4, body: '#b02a2a', trim: '#ff6a3a', skin: 'skeleton', bone: '#c86a5a', boneMix: 0.3, boneGlow: '#2a0604', cloak: '#3a1014', cloakGlow: '#200406', eye: '#ffd08a', eyeGlow: '#ff6a1a', how: 'drop' },
  },
  cape: {
    crimson: { name: 'Crimson cape', r: 0, col: '#c8323a', trim: '#e8c45a', how: 'drop' }, sky: { name: 'Sky cape', r: 0, col: '#6ab4f0', trim: '#f4f0e0', how: 'drop' },
    royal: { name: 'Royal purple cape', r: 1, col: '#7a3ac8', trim: '#ffd25a', design: 'royal', how: 'Reach level 20 (Veteran)' }, sunset: { name: 'Sunset cape', r: 1, col: '#ff8a5a', trim: '#ffe08a', how: 'drop' }, lavender: { name: 'Lavender cape', r: 1, col: '#c8a4ff', trim: '#fff4d8', design: 'royal', how: 'drop' },
    wood: { name: "Woodcutter's cape", r: 2, col: '#3f9a3e', trim: '#8a5a2a', design: 'vine', how: 'Reach Woodcutting 50' }, mine: { name: "Miner's cape", r: 2, col: '#c8733a', trim: '#5a4a44', how: 'Reach Mining 50' }, fish: { name: "Angler's cape", r: 2, col: '#3a8ae0', trim: '#e8f4ff', how: 'Reach Fishing 50' },
    ember: { name: 'Ember cape', r: 2, col: '#a8281a', trim: '#ffb43a', design: 'flame', how: 'Defeat Gagron' }, obsidian: { name: 'Obsidian cape', r: 2, col: '#22202c', trim: '#8a7aa8', design: 'royal', how: 'drop' },
    midnight: { name: 'Midnight cape', r: 3, col: '#2a2a6a', trim: '#c8d4ff', glow: 0.15, design: 'stars', how: 'Defeat Sir Soggington' }, starry: { name: 'Starry night cape', r: 3, col: '#1e2a6a', trim: '#ffd25a', glow: 0.2, design: 'stars', how: 'drop' },
    constellation: { name: 'Constellation cape', r: 3, col: '#141c4a', trim: '#e8ecff', glow: 0.2, design: 'stars', how: 'drop' },
    zodiac: { name: 'Zodiac cape', r: 4, col: '#2a1452', trim: '#ffcf4a', glow: 0.25, design: 'zodiac', how: 'drop' },
    gold: { name: 'Cloth-of-gold cape', r: 4, col: '#e8b030', trim: '#fff0b0', glow: 0.15, design: 'royal', how: 'Reach level 55 (Legend)' }, phoenix: { name: 'Phoenix cape', r: 4, col: '#c8401a', trim: '#ffd84a', glow: 0.3, design: 'flame', how: 'drop' },
    prism: { name: 'Prism cape', r: 5, col: '#ff6ad5', trim: '#ffffff', glow: 0.3, design: 'prism', how: 'drop' },
    astral: { name: 'Astral cape', r: 5, col: '#0e0a2a', trim: '#ffe7a0', glow: 0.35, design: 'astral', how: 'drop' },
  },
  aura: {
    leaf: { name: 'Leafy aura', r: 0, col: '#8ad86a', how: 'drop' }, bubble: { name: 'Bubble aura', r: 1, col: '#9ae8ff', how: 'drop' },
    gold: { name: 'Golden harvest aura', r: 2, col: '#ffe08a', how: 'Gather from 10 golden trees or rocks' }, sakura: { name: 'Sakura aura', r: 2, col: '#ff9ac8', how: 'drop' }, jelly: { name: 'Royal jelly aura', r: 2, col: '#ffd84a', how: 'drop' },
    frost: { name: 'Frost aura', r: 3, col: '#7fe8ff', how: 'Defeat Queen Frostwhisker' }, royal: { name: 'Royal aura', r: 3, col: '#b06ae8', how: 'Reach level 40 (Champion)' }, storm: { name: 'Storm aura', r: 3, col: '#a8c8ff', how: 'drop' },
    rose: { name: 'Rose aura', r: 4, col: '#ff5a9a', how: 'Be worth 100,000 coins' }, sun: { name: 'Sunfire aura', r: 4, col: '#ffa02e', how: 'Defeat the Brassbolt Colossus' }, inferno: { name: 'Inferno aura', r: 4, col: '#ff5a1a', how: 'drop' },
    dark: { name: 'Dark aura', r: 4, col: '#8a3aff', dark: true, how: 'drop' },
    void: { name: 'Void aura', r: 5, col: '#7a3aff', how: 'Reach level 70 (Mythic)' }, prism: { name: 'Prism aura', r: 5, col: '#ff6ad5', shimmer: true, how: 'drop' },
  },
  trail: {
    leaves: { name: 'Leaf trail', r: 0, col: '#8ad86a', how: 'drop' }, sparkle: { name: 'Sparkle trail', r: 1, col: '#fff2a0', how: 'Reach level 10' }, petals: { name: 'Petal trail', r: 1, col: '#ffb0d8', how: 'drop' },
    ember: { name: 'Ember trail', r: 2, col: '#ff8a3a', how: 'Defeat Gagron' }, frost: { name: 'Snowflake trail', r: 2, col: '#dff6ff', how: 'Defeat Grumblefrost' }, bubbles: { name: 'Bubble trail', r: 2, col: '#b8ffd8', how: 'Defeat Mother Mire' },
    hearts: { name: 'Heart trail', r: 3, col: '#ff8ac8', how: 'drop' }, stars: { name: 'Star trail', r: 3, col: '#ffe27a', how: 'drop' },
    shadow: { name: 'Shadow trail', r: 4, col: '#6a3aa8', how: 'Reach level 70 (Mythic)' }, rainbow: { name: 'Rainbow trail', r: 5, col: '#ff6ad5', shimmer: true, how: 'drop' },
  },
};
// v71: pets. A little monster friend follows you around and gives one small bonus. Friends online see it too.
COS.pet = {
  slimy: { name: 'Jelly', r: 1, how: 'Reach level 3', model: 'slime', s: 0.42, tint: '#ff8ac8', col: '#ff8ac8', hp: 0.05, bonus: '+5% health' },
  honey: { name: 'Honeydrop', r: 1, how: 'drop', model: 'slime', s: 0.42, tint: '#ffc83a', col: '#ffc83a', coins: 0.06, bonus: '+6% coins from monsters' },
  flit: { name: 'Flit', r: 2, how: 'drop', model: 'bat', s: 0.42, tint: '#8a6ac8', col: '#8a6ac8', fly: 1.3, xp: 0.05, bonus: '+5% XP from monsters' },
  rattles: { name: 'Rattles', r: 2, how: 'Defeat 25 Champions', model: 'skel_minion', s: 0.65, col: '#e8e0d0', def: 0.05, bonus: '+5% defense' },
  snowdrop: { name: 'Snowdrop', r: 3, how: 'drop', model: 'slime', s: 0.44, tint: '#bfefff', col: '#bfefff', def: 0.08, bonus: '+8% defense' },
  gagjr: { name: 'Gagron Jr.', r: 3, how: 'Defeat Gagron', model: 'drake', drake: 'gagron', s: 0.58, col: '#6aa84a', dmg: 0.05, bonus: '+5% damage' },
  ember: { name: 'Ember', r: 4, how: 'drop', model: 'drake', drake: 'magma', s: 0.6, col: '#ff7a2a', dmg: 0.08, bonus: '+8% damage' },
  hatchling: { name: 'Little Pyrrhax', r: 5, how: 'drop', model: 'drake', drake: 'pyrrhax', s: 0.65, col: '#b0182a', dmg: 0.1, hp: 0.05, bonus: '+10% damage, +5% health' },
  // v97.1: puppies (the free dog model)
  biscuit: { name: 'Biscuit', r: 1, how: 'Reach level 15', model: 'dog', s: 0.42, col: '#d8a868', hp: 0.04, coins: 0.03, bonus: '+4% health, +3% coins' },
  frostpaw: { name: 'Frostpaw', r: 3, how: 'Defeat Queen Frostwhisker', model: 'dog', s: 0.44, tint: '#cfeeff', col: '#cfeeff', def: 0.06, xp: 0.03, bonus: '+6% defense, +3% XP' },
  midnight: { name: 'Midnight', r: 4, how: 'drop', model: 'dog', s: 0.46, tint: '#3a3450', col: '#5a4a8a', dmg: 0.07, xp: 0.04, bonus: '+7% damage, +4% XP' },
};
// v97.1: what each kind of pet does in a fight (pets join in from pet level 2)
const PET_MOVE = { dog: ['Bite', 'dashes in and bites'], drake: ['Fire puff', 'puffs a little fireball'], slime: ['Belly flop', 'bounces onto the foe'], bat: ['Swoop', 'swoops down and nips'], skel_minion: ['Bone bonk', 'bonks with a bone'] };
const PET_FIGHT_LV = 2;
const petXpFor = (lv) => 10 * lv * lv; // pet XP needed for a level (level 10 at 1,000)
const petName = (id) => ((S.petNames || {})[id]) || (COS.pet[id] && COS.pet[id].name) || 'Pet';
PETS = COS.pet;
function petSet(a, id) {
  if (!a || (a.pet && a.pet.id === id) || (!a.pet && !id)) return;
  if (a.pet) { scene.remove(a.pet.actor.root); a.pet = null; }
  const P = id && COS.pet[id]; if (!P) return;
  const GM = P.model === 'dog' ? dogG : G[P.model];
  if (!GM) { if (P.model === 'dog') loadDog(); return; }
  const pa = new Actor(GM, { scale: P.s * (1 + 0.03 * (a === player ? petLv(id) : 0)), hide: P.model === 'skel_minion' ? SKEL_HIDE : [] });
  if (P.model === 'drake') { pa.alias = DRAKE_ALIAS; drakeLook(pa, P.drake); }
  else if (P.model === 'slime') pa.alias = ENEMY_TYPES.bog_slime.alias;
  else if (P.model === 'bat') pa.alias = ENEMY_TYPES.mire_bat.alias;
  else if (P.model === 'dog') pa.alias = DOG_ALIAS;
  if (P.tint) pa.root.traverse((o) => { if (o.isMesh && !/Eye/i.test((o.userData.mats && o.userData.mats.std.name) || (o.material && o.material.name) || '')) tinted(o, P.tint); });
  const [ox, oz] = petSpot(a, 1);
  pa.root.position.set(a.root.position.x + ox, 0, a.root.position.z + oz);
  pa.play('Idle');
  a.pet = { id, P, actor: pa, moving: false };
}
let petOwner = null;
const petSpot = (a, side) => [side * 1.7, 0.5];
function petTick(a, dt) {
  const p = a.pet; if (!p) return;
  // it trots beside you on the side the camera can see, and swaps sides to trail behind when you walk left or right
  const fx = Math.sin(a.root.rotation.y);
  if (fx > 0.5) p.side = -1; else if (fx < -0.5) p.side = 1; else p.side ||= 1;
  const r = p.actor.root, home = a.root.position, [ox, oz] = petSpot(a, p.side);
  if (a === player) petBrain(p);
  const go = p.lunge && p.lunge.e.hp > 0 ? p.lunge : null;
  const tx = go ? go.e.pos.x - Math.sin(go.ang) * (1.1 + (go.e.T.boss ? 1.6 : 0)) : home.x + ox, tz = go ? go.e.pos.z - Math.cos(go.ang) * (1.1 + (go.e.T.boss ? 1.6 : 0)) : home.z + oz;
  const dx = tx - r.position.x, dz = tz - r.position.z, d = Math.hypot(dx, dz);
  r.visible = a.root.visible;
  if (go && (d < 0.5 || now - go.t0 > 0.9)) petStrike(p);
  else if (p.lunge && !go) p.lunge = null;
  if (go) { const sp = 13; if (d > 0.05) { r.position.x += (dx / d) * Math.min(d, sp * dt); r.position.z += (dz / d) * Math.min(d, sp * dt); r.rotation.y = Math.atan2(go.e.pos.x - r.position.x, go.e.pos.z - r.position.z); } if (!p.moving) { p.moving = true; p.actor.play('Running_A', { fade: 0.1 }); } }
  else if (d > 14) { r.position.x = tx; r.position.z = tz; }
  else if (d > 0.35) {
    const sp = Math.min(10, 1.5 + d * 3.2);
    r.position.x += (dx / d) * sp * dt; r.position.z += (dz / d) * sp * dt;
    r.rotation.y = Math.atan2(dx, dz);
    if (!p.moving) { p.moving = true; p.actor.play('Running_A', { fade: 0.15 }); }
  } else if (p.moving) { p.moving = false; p.actor.play('Idle', { fade: 0.25 }); }
  else r.rotation.y += Math.atan2(Math.sin(a.root.rotation.y - r.rotation.y), Math.cos(a.root.rotation.y - r.rotation.y)) * Math.min(1, dt * 3);
  const hop = p.hopT ? Math.max(0, Math.sin(Math.min(1, (now - p.hopT) / 0.45) * Math.PI)) * 0.9 : 0;
  if (p.hopT && now - p.hopT > 0.45) p.hopT = p.hops > 1 ? (p.hops--, now) : 0;
  if (p.spinT && now - p.spinT < 0.6) r.rotation.y += dt * 10.5;
  r.position.y = (p.P.fly ? p.P.fly + Math.sin(now * 3) * 0.2 : 0) + hop;
  p.actor.mixer.update(dt);
}
// v97.1: your pet's little brain. In a fight it joins in now and then; when you stand about it plays, and it
// cheers with you when you level up or beat a boss.
function petBrain(p) {
  const lv = petLv(p.id), moving = keys.size > 0 || !!moveTarget;
  if (moving || inCombat()) p.idleSince = now; else p.idleSince ||= now;
  if (!p.lunge && lv >= PET_FIGHT_LV && now > (p.fightAt || 0) && !player.dead && inCombat()) {
    let best = null, bd = 7.5;
    for (const e of enemies) {
      if (e.hp <= 0 || e.state === 'dead' || e.state === 'gone' || e.state === 'rising' || e.inside !== where || e.under || bossLocked(e)) continue;
      const dd = Math.hypot(e.pos.x - player.pos.x, e.pos.z - player.pos.z) - (e.T.boss ? 2 : 0);
      if (dd < bd && (e.state === 'chase' || e.state === 'attack' || now - (e.barAt || -9) < 4)) { bd = dd; best = e; }
    }
    if (best) {
      const r = p.actor.root;
      p.lunge = { e: best, t0: now, ang: Math.atan2(best.pos.x - r.position.x, best.pos.z - r.position.z) };
      p.fightAt = now + Math.max(3.5, 6 - lv * 0.25);
    } else p.fightAt = now + 0.5;
  }
  // bored: a little trick every so often (after 5 s of standing about)
  if (!p.lunge && now - (p.idleSince || now) > 5 && now > (p.trickAt || 0)) { p.trickAt = now + 7 + Math.random() * 6; petTrick(p); }
}
function petStrike(p) {
  const { e } = p.lunge; p.lunge = null;
  if (e.hp <= 0) return;
  const lv = petLv(p.id), dmg = Math.max(1, Math.round(heroDamage(true) * (0.2 + 0.02 * lv)));
  const r = p.actor.root, at = r.position.clone().setY(0.8 + (p.P.fly || 0));
  const m = p.P.model;
  if (m === 'drake') { burst(at.clone().lerp(e.pos.clone().setY(1), 0.5), '#ff8a3a', 14, 2.5, 0.6); burst(e.pos.clone().setY(1.2), '#ffcf5a', 10, 2, 0.5); }
  else if (m === 'slime') { p.hopT = now; p.hops = 1; burst(e.pos.clone().setY(0.4), p.P.col || '#9fe07a', 12, 3, 0.6); }
  else burst(e.pos.clone().setY(1), p.P.col || '#ffffff', 8, 2.2, 0.5);
  if (!p.actor.play(m === 'dog' ? 'Attack' : '1H_Melee_Attack_Chop', { once: true, fade: 0.08, onFinish: () => { p.moving = false; p.actor.play('Idle', { fade: 0.2 }); } })) { p.moving = false; p.actor.play('Idle'); }
  hurtEnemy(e, dmg, r.position.clone(), 0.6);
}
function petTrick(p) {
  const m = p.P.model, at = p.actor.root.position.clone().setY(1.4 + (p.P.fly || 0));
  if (m === 'dog' && Math.random() < 0.6) { p.actor.play(Math.random() < 0.5 ? 'Idle_2' : 'Eating', { once: true, fade: 0.2, onFinish: () => p.actor.play('Idle', { fade: 0.3 }) }); }
  else if (Math.random() < 0.5) { p.hopT = now; p.hops = 2; } else p.spinT = now;
  if (Math.random() < 0.5) petHeart(at);
}
function petHeart(at) { floatText(at, '♥', 'heart'); }
function petCheer() {
  const p = player && player.pet; if (!p) return;
  p.hopT = now; p.hops = 3; p.spinT = now + 0.9;
  petHeart(p.actor.root.position.clone().setY(1.6 + (p.P.fly || 0)));
}
function myPetTick(dt) {
  if (petOwner && petOwner !== player) petSet(petOwner, null);
  petOwner = player;
  const want = (S.cos && S.cos.eq && S.cos.eq.pet) || null;
  if (((player.pet && player.pet.id) || null) !== want) petSet(player, want);
  petTick(player, dt);
}
for (const [id, c] of Object.entries(COS.outfit)) c.id = id;
// how cosmetics drop: monsters rarely, bosses often. Better lands roll better rarities.
const COS_ODDS = { magma: [8, 20, 30, 27, 12, 3], out: [70, 24, 5, 1, 0, 0], frost: [50, 32, 13, 4.5, 0.5, 0], marsh: [35, 33, 20, 10, 1.8, 0.2], sands: [22, 30, 25, 17, 5.2, 0.8] };
function cosDrop(e, at, boss) {
  const land = ['frost', 'marsh', 'sands', 'magma'].includes(e.inside) ? e.inside : 'out';
  if (rng() > (boss ? 0.3 : e.temp ? 0.001 : e.T.elite ? 0.1 : land === 'magma' ? (e.T.dragon ? 0.12 : 0.02) : 0.006) * (perkOn('lucky') ? 2 : 1)) return;
  const odds = COS_ODDS[land].slice(); if (boss) { odds[0] *= 0.4; odds[3] *= 1.6; odds[4] *= 2; odds[5] *= 2; }
  let roll = rng() * odds.reduce((a, b) => a + b, 0), r = 0;
  while (r < 5 && roll > odds[r]) { roll -= odds[r]; r++; }
  const C = cosState();
  for (let rr = r; rr >= 0; rr--) {
    const pool = []; for (const [sl, list] of Object.entries(COS)) for (const [k, c] of Object.entries(list)) if (c.how === 'drop' && c.r === rr && !C.got[`${sl}:${k}`]) pool.push([sl, k]);
    if (!pool.length) continue;
    const [sl, k] = pool[Math.floor(rng() * pool.length)], c = COS[sl][k], R = RARITY[rr];
    C.got[`${sl}:${k}`] = 1; popLoot(at, 'chest', 0.5);
    toast(`${R.name.toUpperCase()} LOOK: ${c.name}! Wear it from your Bag.`, ICONS.star, rr >= 2);
    if (rr >= 3) burst(at.clone().setY(2), R.col, 30 + rr * 10, 6, 1.4);
    if (rr >= 4 && net.on) sendChat(`I found a ${R.name} look: ${c.name}!`);
    save(); return;
  }
}
const cosLabel = (c) => (c.how === 'drop' ? 'Drops from monsters (better lands, rarer looks)' : c.how === 'start' ? 'Every hero starts with this' : c.how);
const COS_SLOTS = { hat: 'Hat', outfit: 'Outfit', cape: 'Cape', aura: 'Aura', trail: 'Trail', pet: 'Pet' };
const COS_BOSS = { boss_pyrrhax: ['outfit:molten', 'aura:inferno'], boss_gagron: ['cape:ember', 'trail:ember'], boss_crusher: ['hat:horns'], boss_gloom: ['hat:wizard'], boss_rattle: ['hat:tricorn'], boss_frost: ['hat:tiara', 'aura:frost'], boss_grumble: ['trail:frost'], boss_mire: ['trail:bubbles'], boss_sogg: ['cape:midnight'], boss_gobbler: ['hat:frog'], boss_pomp: ['hat:tophat'], boss_colossus: ['hat:goggles', 'aura:sun'] };
const beaten = (t) => !!((S.beat || {})[t] || (S.letters || {})[t]);
function cosEarned() {
  const out = new Set(), l = heroLvl();
  for (const [t, ids] of Object.entries(COS_BOSS)) if (beaten(t)) ids.forEach((i) => out.add(i));
  if (l >= 6) out.add('pet:slimy');
  if (l >= 20) out.add('trail:sparkle');
  if ((S.champKills || 0) >= 25) out.add('pet:rattles');
  if (beaten('boss_gagron')) out.add('pet:gagjr');
  if (l >= 30) out.add('pet:biscuit');
  if (beaten('boss_frost')) out.add('pet:frostpaw');
  if (l >= 40) out.add('cape:royal');
  if (l >= 80) out.add('aura:royal');
  if (l >= 110) { out.add('hat:crown'); out.add('cape:gold'); }
  if (l >= 140) { out.add('aura:void'); out.add('trail:shadow'); }
  if ((S.goldenN || 0) > 0) out.add('trail:hearts');
  if (lvl('woodcutting') >= 50) out.add('cape:wood');
  if (lvl('mining') >= 50) out.add('cape:mine');
  if (lvl('fishing') >= 50) out.add('cape:fish');
  if ((S.wbKills || 0) > 0) out.add('aura:jelly');
  if ((S.goldenNodes || 0) >= 10) out.add('aura:gold');
  if (Object.keys(S.towns || {}).length) out.add('hat:flowers');
  if (S.started && netWorth() >= 100000) out.add('aura:rose');
  return out;
}
const cosState = () => { S.cos = S.cos || { got: {}, eq: {} }; if (!S.cos.got['outfit:apprentice']) S.cos.got['outfit:apprentice'] = 1; if (!S.cos.robed) { S.cos.robed = 1; S.cos.eq = S.cos.eq || {}; if (!S.cos.eq.outfit && !S.started) S.cos.eq.outfit = 'apprentice'; } return S.cos; }; // v88: new heroes start robed (take it off in the Bag, Style tab; existing heroes keep what they wear) // v85: everyone starts with an apprentice robe
let cosAt = 0;
function cosTick() {
  if (!player || now < cosAt) return;
  cosAt = now + 2;
  const C = cosState(), fresh = [];
  for (const id of cosEarned()) {
    if (C.got[id]) continue;
    C.got[id] = 1;
    const [slot, k] = id.split(':');
    fresh.push(COS[slot][k].name);
  }
  if (!fresh.length) return;
  toast(fresh.length === 1 ? `New look unlocked: ${fresh[0]}! Wear it from your Bag (Style tab).` : `${fresh.length} new looks unlocked: ${fresh.slice(0, 3).join(', ')}${fresh.length > 3 ? '...' : ''}! See your Bag (Style tab).`, ICONS.star, true);
  burst(player.pos.clone().setY(2), '#ffe07a', 40, 6, 1.2);
  save();
}
// titles shown over your name tag
function titleList() {
  const l = heroLvl(), T = [];
  RANKS.forEach((r, i) => T.push({ id: `rank${i}`, name: r.name, how: `Reach level ${lvShow(r.min)}`, ok: l >= r.min, col: r.col }));
  const extra = [
    ['dragon', 'Dragon Tamer', 'Defeat Gagron', beaten('boss_gagron')], ['frostbane', 'Frostbane', 'Defeat Queen Frostwhisker', beaten('boss_frost')],
    ['gulper', 'Gobbler Gulper', 'Defeat the Gobbler', beaten('boss_gobbler')], ['riddler', 'Riddle Master', 'Answer the Sphinx Engine', S.quests.st_sphinx && S.quests.st_sphinx.state === 'done'],
    ['nemesis', "Pompington's Nemesis", 'Defeat Pompington', beaten('boss_pomp')], ['breaker', 'Colossus Breaker', 'Defeat the Brassbolt Colossus', beaten('boss_colossus')],
    ['night', 'Child of the Night', 'Choose the Vampire path', S.path === 'vampire'], ['halo', 'Halo Bearer', 'Choose the Angel path', S.path === 'angel'], ['stubborn', 'The Stubborn One', 'Choose the Human path', S.path === 'human'],
    ['mayor', 'The Mayor', 'Free a monster town', Object.keys(S.towns || {}).length > 0], ['tycoon', 'Tycoon', 'Be worth 100,000 coins', S.started && netWorth() >= 100000],
    ['worldbreaker', 'Worldbreaker', 'Helped beat King Wobblegut (retired)', (S.wbKills || 0) > 0],
    ['slayer', 'Champion Slayer', 'Defeat 25 Champions', (S.champKills || 0) >= 25], ['rampage', 'Unstoppable', 'Reach a Rampage of 10 kills', (S.bestStreak || 0) >= 10],
    ['digger', 'Treasure Hunter', 'Dig up 10 treasure maps', (S.mapsDug || 0) >= 10],
    ['gatherer', 'Master Gatherer', 'Reach level 50 in any gathering skill', SKILLS.some(([k]) => lvl(k) >= 50)],
  ];
  for (const [id, name, how, ok] of extra) T.push({ id, name, how, ok: !!ok, col: '#e8a93a' });
  return T;
}
function heroTitle() {
  const T = titleList(), pick = S.title && T.find((t) => t.id === S.title && t.ok);
  return pick || T.filter((t) => t.id.startsWith('rank') && t.ok).pop();
}

// ---------- hats ----------
function makeHat(id) {
  const g = new THREE.Group(), M = (geo, col, opts) => { const m = new THREE.Mesh(geo); registerMesh(m, toon(col, opts)); m.castShadow = true; g.add(m); return m; };
  if (id === 'crown') return makeCrown();
  if (id === 'wizard') {
    // v94: a proper storybook wizard hat: wide brim, a gold band with a star buckle, and a tall crown whose tip flops back
    M(new THREE.CylinderGeometry(0.86, 0.9, 0.07, 28), '#4a2a9a').position.y = 1.0;
    const c = M(new THREE.CylinderGeometry(0.25, 0.5, 0.78, 18, 1, true), '#5a3ab8'); c.position.set(0, 1.42, -0.04); c.rotation.x = -0.1;
    const tp = M(new THREE.ConeGeometry(0.25, 0.62, 18), '#5a3ab8'); tp.rotation.x = -0.75; tp.position.set(0, 1.78 + Math.cos(0.75) * 0.31, -0.08 - Math.sin(0.75) * 0.31);
    M(new THREE.CylinderGeometry(0.49, 0.51, 0.13, 22, 1, true), '#ffd25a', { emissive: '#3a2600', side: THREE.DoubleSide }).position.y = 1.1;
    const st = M(new THREE.OctahedronGeometry(0.11), '#ffe27a', { emissive: '#a87a00' }); st.position.set(0, 1.1, 0.5); st.scale.set(1, 1.3, 0.5);
    for (const [x, y, z] of [[0.31, 1.38, 0.25], [-0.25, 1.56, 0.21], [0.1, 1.7, 0.24]]) { const s2 = M(new THREE.OctahedronGeometry(0.05), '#fff2b0', { emissive: '#8a6a00' }); s2.position.set(x, y, z); }
  } else if (id === 'horns') {
    M(new THREE.SphereGeometry(0.56, 18, 10, 0, Math.PI * 2, 0, Math.PI / 2), '#9aa4b0').position.y = 0.88;
    for (const s of [-1, 1]) { const h = M(new THREE.ConeGeometry(0.12, 0.6, 10), '#fff6e0'); h.position.set(s * 0.6, 1.2, 0); h.rotation.z = -s * 0.7; }
  } else if (id === 'tricorn') {
    const b = M(new THREE.CylinderGeometry(0.85, 0.85, 0.1, 3), '#2a2230'); b.position.y = 1.02; b.rotation.y = Math.PI / 6;
    M(new THREE.CylinderGeometry(0.42, 0.5, 0.42, 16), '#2a2230').position.y = 1.24;
    const sk = M(new THREE.SphereGeometry(0.09, 10, 8), '#fff6e0'); sk.position.set(0, 1.25, 0.47);
  } else if (id === 'tiara') {
    M(new THREE.TorusGeometry(0.5, 0.04, 8, 28), '#dff6ff', { emissive: '#3a7aa8' }).rotation.x = Math.PI / 2;
    g.children[0].position.y = 1.0;
    for (let i = 0; i < 5; i++) { const a = Math.PI / 2 + (i - 2) * 0.42, c = M(new THREE.OctahedronGeometry(i === 2 ? 0.16 : 0.1), '#9fe6ff', { emissive: '#2a8ab0' }); c.position.set(Math.cos(a) * 0.5, 1.12 + (i === 2 ? 0.08 : 0), Math.sin(a) * 0.5); c.scale.y = 1.6; }
  } else if (id === 'frog') {
    M(new THREE.SphereGeometry(0.6, 18, 12, 0, Math.PI * 2, 0, Math.PI / 2), '#6ac04a').position.y = 0.86;
    for (const s of [-1, 1]) { const e = M(new THREE.SphereGeometry(0.17, 12, 10), '#ffffff'); e.position.set(s * 0.26, 1.38, 0.24); const p = M(new THREE.SphereGeometry(0.08, 8, 6), '#1a1a1a'); p.position.set(s * 0.26, 1.4, 0.39); }
  } else if (id === 'tophat') {
    M(new THREE.CylinderGeometry(0.66, 0.66, 0.06, 24), '#1a1a22').position.y = 1.02;
    M(new THREE.CylinderGeometry(0.38, 0.38, 0.82, 20), '#1a1a22').position.y = 1.44;
    M(new THREE.CylinderGeometry(0.39, 0.39, 0.12, 20), '#d8324a').position.y = 1.13;
  } else if (id === 'goggles') {
    M(new THREE.TorusGeometry(0.55, 0.06, 8, 28), '#8a5a2a').rotation.x = Math.PI / 2;
    g.children[0].position.y = 1.0;
    for (const s of [-1, 1]) { const l = M(new THREE.CylinderGeometry(0.16, 0.16, 0.12, 16), '#d8a850'); l.rotation.x = Math.PI / 2; l.position.set(s * 0.2, 1.08, 0.5); const gl = M(new THREE.CircleGeometry(0.12, 16), '#7fe8ff', { emissive: '#2a8ab0' }); gl.position.set(s * 0.2, 1.08, 0.565); }
  } else if (id === 'beanie') {
    M(new THREE.SphereGeometry(0.58, 20, 12, 0, Math.PI * 2, 0, Math.PI / 2), '#e0574a').position.y = 0.9;
    M(new THREE.TorusGeometry(0.55, 0.09, 8, 28), '#f4e8d0').rotation.x = Math.PI / 2; g.children[1].position.y = 0.92;
    M(new THREE.SphereGeometry(0.16, 12, 10), '#f4e8d0').position.y = 1.5;
  } else if (id === 'bandana') {
    M(new THREE.SphereGeometry(0.565, 20, 12, 0, Math.PI * 2, 0, Math.PI / 2.4), '#d8323a').position.y = 0.88;
    const k1 = M(new THREE.ConeGeometry(0.12, 0.34, 8), '#d8323a'); k1.position.set(0.12, 1.0, -0.58); k1.rotation.x = 1.9;
    const k2 = M(new THREE.ConeGeometry(0.1, 0.3, 8), '#d8323a'); k2.position.set(-0.12, 0.96, -0.58); k2.rotation.set(2.1, 0, 0.4);
  } else if (id === 'chef') {
    M(new THREE.CylinderGeometry(0.5, 0.5, 0.3, 20), '#ffffff').position.y = 1.05;
    for (const [x, z] of [[0, 0], [0.22, 0.1], [-0.22, 0.1], [0, -0.2]]) M(new THREE.SphereGeometry(0.32, 14, 10), '#ffffff').position.set(x, 1.38, z);
  } else if (id === 'mushroom') {
    M(new THREE.SphereGeometry(0.78, 22, 12, 0, Math.PI * 2, 0, Math.PI / 2), '#e8324a').position.y = 0.95;
    for (let i = 0; i < 6; i++) { const a2 = (i / 6) * Math.PI * 2, sp = M(new THREE.SphereGeometry(0.1, 8, 6), '#ffffff'); sp.position.set(Math.cos(a2) * 0.5, 1.4, Math.sin(a2) * 0.5); sp.scale.y = 0.5; }
    M(new THREE.SphereGeometry(0.12, 8, 6), '#ffffff').position.y = 1.73;
  } else if (id === 'catears') {
    for (const sd of [-1, 1]) { const e = M(new THREE.ConeGeometry(0.2, 0.42, 4), '#3a3040'); e.position.set(sd * 0.34, 1.22, 0); e.rotation.z = -sd * 0.25; const inn = M(new THREE.ConeGeometry(0.11, 0.26, 4), '#ff9ac8'); inn.position.set(sd * 0.34, 1.2, 0.06); inn.rotation.z = -sd * 0.25; }
  } else if (id === 'witch') {
    M(new THREE.CylinderGeometry(0.95, 0.95, 0.06, 26), '#2a2240').position.y = 1.0;
    const c = M(new THREE.ConeGeometry(0.52, 1.4, 16), '#2a2240'); c.position.set(0, 1.68, -0.1); c.rotation.x = -0.3;
    M(new THREE.CylinderGeometry(0.53, 0.55, 0.12, 18), '#8a4aff').position.y = 1.08;
  } else if (id === 'plume') {
    M(new THREE.SphereGeometry(0.6, 20, 12, 0, Math.PI * 2, 0, Math.PI / 2), '#c3cedc', { emissive: '#1a2230' }).position.y = 0.86;
    for (let i = 0; i < 5; i++) { const f = M(new THREE.SphereGeometry(0.16, 10, 8), '#e0343c'); f.position.set(0, 1.45 + i * 0.05, 0.2 - i * 0.16); f.scale.set(0.7, 1.2, 1); }
  } else if (id === 'halo') {
    const h = M(new THREE.TorusGeometry(0.42, 0.06, 10, 32), '#ffe27a', { emissive: '#c89a00' }); h.rotation.x = Math.PI / 2; h.position.y = 1.55;
  } else if (id === 'flame') {
    M(new THREE.TorusGeometry(0.47, 0.05, 8, 28), '#ffb02e', { emissive: '#a84a00' }).rotation.x = Math.PI / 2; g.children[0].position.y = 1.02;
    for (let i = 0; i < 7; i++) { const a2 = (i / 7) * Math.PI * 2, h = 0.26 + (i % 2) * 0.1, f = M(new THREE.ConeGeometry(0.085, h, 8), i % 2 ? '#ffd23f' : '#ff5a1a', { emissive: i % 2 ? '#c89a00' : '#a82a00' }); f.position.set(Math.cos(a2) * 0.47, 1.04 + h / 2, Math.sin(a2) * 0.47); }
  } else if (id === 'star') {
    M(new THREE.TorusGeometry(0.5, 0.045, 8, 32), '#fff6d0', { emissive: '#ff6ab0' }).rotation.x = Math.PI / 2; g.children[0].position.y = 1.04;
    for (let i = 0; i < 5; i++) { const a2 = (i / 5) * Math.PI * 2, st = M(new THREE.OctahedronGeometry(0.13), '#ffe27a', { emissive: '#ff6ab0' }); st.position.set(Math.cos(a2) * 0.62, 1.42 + (i % 2) * 0.12, Math.sin(a2) * 0.62); st.scale.y = 1.5; }
  } else if (id === 'flowers') {
    M(new THREE.TorusGeometry(0.5, 0.05, 8, 28), '#5a9a3a').rotation.x = Math.PI / 2;
    g.children[0].position.y = 1.02;
    const cols = ['#ff8ac8', '#fff27a', '#ffffff', '#ffb0d8'];
    for (let i = 0; i < 9; i++) { const a = (i / 9) * Math.PI * 2, f = M(new THREE.SphereGeometry(0.1, 10, 8), cols[i % 4]); f.position.set(Math.cos(a) * 0.5, 1.06, Math.sin(a) * 0.5); }
  }
  return g;
}

// ---------- the flair kit on any hero (you or a friend): aura ring, hat, trail ----------
const auraGeo = new THREE.RingGeometry(0.78, 1, 48);
// Cosmetic auras: a glowing rune circle that turns under your feet, motes that spiral up around you,
// and for the rarest ones a soft pillar of light. Rarer auras get more of everything.
const runeTex = (() => {
  const c = document.createElement('canvas'); c.width = c.height = 256; const g = c.getContext('2d');
  g.translate(128, 128); g.strokeStyle = '#fff'; g.fillStyle = '#fff'; g.lineCap = 'round';
  const ring = (r, w, a = 1) => { g.globalAlpha = a; g.lineWidth = w; g.beginPath(); g.arc(0, 0, r, 0, Math.PI * 2); g.stroke(); };
  ring(120, 5); ring(104, 2, 0.8); ring(62, 3, 0.9); ring(52, 1.5, 0.6);
  g.globalAlpha = 0.95;
  for (let i = 0; i < 12; i++) { g.save(); g.rotate((i / 12) * Math.PI * 2); g.lineWidth = 3; g.beginPath(); g.moveTo(0, -100); g.lineTo(8, -86); g.lineTo(0, -72); g.lineTo(-8, -86); g.closePath(); g.stroke(); g.beginPath(); g.arc(0, -112, 3, 0, Math.PI * 2); g.fill(); g.restore(); }
  g.lineWidth = 2.5; g.globalAlpha = 0.7; g.beginPath(); for (let i = 0; i <= 6; i++) { const a = (i / 6) * Math.PI * 2 * 2 - Math.PI / 2; const x = Math.cos(a) * 62, y = Math.sin(a) * 62; i ? g.lineTo(x, y) : g.moveTo(x, y); } g.stroke();
  const grd = g.createRadialGradient(0, 0, 0, 0, 0, 128); grd.addColorStop(0, 'rgba(255,255,255,.35)'); grd.addColorStop(0.5, 'rgba(255,255,255,.08)'); grd.addColorStop(1, 'rgba(255,255,255,0)');
  g.globalAlpha = 1; g.fillStyle = grd; g.beginPath(); g.arc(0, 0, 128, 0, Math.PI * 2); g.fill();
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
})();
const pillarTex = (() => { const c = document.createElement('canvas'); c.width = 4; c.height = 128; const g = c.getContext('2d'); const grd = g.createLinearGradient(0, 128, 0, 0); grd.addColorStop(0, 'rgba(255,255,255,.9)'); grd.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = grd; g.fillRect(0, 0, 4, 128); return new THREE.CanvasTexture(c); })();
const moteGeo = new THREE.SphereGeometry(0.09, 8, 6);
function auraKit(a, c) {
  const F = a.flair;
  if (F.kit) { F.kit.removeFromParent(); F.kit.traverse((o) => { if (o.material) o.material.dispose(); if (o.geometry && o.geometry !== moteGeo) o.geometry.dispose(); }); F.kit = null; }
  if (!c) return;
  const r = c.r || 0, kit = new THREE.Group(), add = (m) => { m.layers.set(1); kit.add(m); return m; };
  const blend = { transparent: true, depthWrite: false, fog: false, blending: THREE.AdditiveBlending };
  // a dark aura can't be made of light: its rune, smoke and wisps are drawn as shadow, with a thin violet glow
  const shadow = { transparent: true, depthWrite: false, fog: false };
  const disc = add(new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ map: runeTex, color: c.dark ? '#14061f' : c.col, opacity: c.dark ? 0.6 : 0.3 + r * 0.03, side: THREE.DoubleSide, ...(c.dark ? shadow : blend) })));
  disc.rotation.x = -Math.PI / 2; disc.position.y = 0.07; disc.scale.setScalar(1.55 + r * 0.1); // v84: smaller, subtler auras
  const motes = [];
  for (let i = 0; i < 2 + r + (c.dark ? 2 : 0); i++) { const m = add(new THREE.Mesh(moteGeo, c.dark && i % 3 ? new THREE.MeshBasicMaterial({ color: i % 2 ? '#12051c' : '#2a0e40', opacity: 0.8, ...shadow }) : new THREE.MeshBasicMaterial({ color: c.dark ? '#b46aff' : i % 3 ? c.col : '#ffffff', opacity: 0.9, ...blend }))); m.userData.o = { ph: i / (4 + r * 3), sp: 0.35 + rng() * 0.25, rad: 0.8 + rng() * 0.5, s: 0.7 + rng() * 0.8 }; motes.push(m); }
  let pillar = null;
  if (r >= 5) { pillar = add(new THREE.Mesh(new THREE.CylinderGeometry(1.0, 1.15, 3.4, 24, 1, true), new THREE.MeshBasicMaterial({ map: pillarTex, color: c.col, opacity: 0.18 + (r - 3) * 0.08, side: THREE.DoubleSide, ...blend }))); pillar.position.y = 1.7; }
  if (c.dark) {
    if (pillar) { pillar.material.blending = THREE.NormalBlending; pillar.material.color.set('#1a0828'); pillar.material.needsUpdate = true; }
    const glow = add(new THREE.Mesh(new THREE.RingGeometry(0.86, 1, 48), new THREE.MeshBasicMaterial({ color: c.col, opacity: 0.75, side: THREE.DoubleSide, ...blend })));
    glow.rotation.x = -Math.PI / 2; glow.position.y = 0.08; glow.scale.setScalar(1.45); glow.userData.darkGlow = true;
    for (const m of motes) if (m.material.blending === THREE.NormalBlending) m.userData.o.s *= 1.8;
  }
  a.root.add(kit); F.kit = kit; F.kitParts = { disc, motes, pillar, r, shimmer: !!c.shimmer, dark: !!c.dark, col: new THREE.Color(c.col) };
}
function auraKitTick(F) {
  const P = F.kitParts; if (!P) return;
  P.disc.rotation.z = now * (0.4 + P.r * 0.08);
  P.disc.material.opacity = (0.26 + P.r * 0.03) * (0.85 + 0.15 * Math.sin(now * 3));
  if (P.shimmer) { _shim.setHSL((now * 0.15) % 1, 0.85, 0.62); P.disc.material.color.copy(_shim); if (P.pillar) P.pillar.material.color.copy(_shim); }
  for (const m of P.motes) {
    const o = m.userData.o, t = (now * o.sp + o.ph) % 1, ang = o.ph * 6.283 + now * (0.8 + o.sp);
    m.position.set(Math.cos(ang) * o.rad * 0.7 * (1 - t * 0.35), 0.15 + t * 1.5, Math.sin(ang) * o.rad * 0.7 * (1 - t * 0.35));
    m.scale.setScalar(0.7 * o.s * (t < 0.15 ? t / 0.15 : 1 - (t - 0.15) / 0.85));
    if (P.shimmer) m.material.color.setHSL((now * 0.15 + o.ph) % 1, 0.85, 0.65);
  }
  if (P.pillar) P.pillar.material.opacity = (P.dark ? 0.35 : 0.1 + (P.r - 3) * 0.04) * (0.8 + 0.2 * Math.sin(now * 2));
  if (P.dark) P.disc.material.opacity = 0.6 + 0.08 * Math.sin(now * 2.2);
}
function setFlair(a, { rank = 0, aura = null, trail = null, hat = null, helmet = false } = {}) {
  const F = a.flair || (a.flair = {});
  if (F.auraKey !== aura) { F.auraKey = aura; auraKit(a, aura && COS.aura[aura] ? COS.aura[aura] : null); }
  const col = aura && COS.aura[aura] ? COS.aura[aura].col : RANKS[rank].col;
  const show = rank >= 2 || !!aura;
  if (!F.ring) {
    F.ring = new THREE.Mesh(auraGeo, new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.4, depthWrite: false, fog: false, side: THREE.DoubleSide }));
    F.ring.rotation.x = -Math.PI / 2; F.ring.position.y = 0.06; F.ring.layers.set(1); a.root.add(F.ring);
    F.ring2 = F.ring.clone(); F.ring2.material = F.ring.material.clone(); a.root.add(F.ring2);
  }
  F.ring.visible = show && !F.kit; F.ring2.visible = false; // v84: one quiet ring, no second pulse
  F.ring.material.color.set(col); F.ring2.material.color.set(col);
  F.rank = rank; F.col = col; F.rainbow = rank >= 5 && !aura;
  F.trail = trail && COS.trail[trail] ? COS.trail[trail].col : null; F.trailShimmer = !!(trail && COS.trail[trail] && COS.trail[trail].shimmer); F.trailAt = 0; F.moteAt = 0;
  if (F.hatKey !== `${hat}|${helmet}` && (a.headInfo || !hat)) {
    if (F.hat) F.hat.removeFromParent();
    F.hat = null; F.hatKey = `${hat}|${helmet}`;
    if (hat && COS.hat[hat] && !helmet && a.headInfo) {
      // hats are modelled on a head of radius 0.5 whose top is at y = 1.12; fit them to this hero's head
      const box = a.headInfo.box, c = box.getCenter(new THREE.Vector3()), sz = box.getSize(new THREE.Vector3());
      const k = (sz.x * 0.5 * 1.03) / 0.5, top = c.y + sz.y * 0.37; // v95: sits down on the hair (the v93 head is narrower)
      F.hat = makeHat(hat); F.hat.scale.setScalar(k); F.hat.position.set(c.x, top - 1.12 * k, c.z - sz.z * 0.04);
      a.headInfo.bone.add(F.hat); addInk(F.hat);
    }
  }
}
const _fx = new THREE.Vector3();
function flairTick(a, dt, moving) {
  const F = a.flair; if (!F || !a.root.visible) return;
  if (F.kit) auraKitTick(F);
  if (F.ring.visible) {
    const k = 1 + Math.sin(now * 2.4) * 0.06;
    F.ring.scale.setScalar(0.95 * k); F.ring.material.opacity = 0.16 + 0.06 * F.rank / 5 + Math.sin(now * 3) * 0.04;
    if (F.ring2.visible) { F.ring2.scale.setScalar(1.9 - ((now * 0.6) % 1) * 0.7); F.ring2.material.opacity = 0.3 * ((now * 0.6) % 1); }
    if (F.rainbow) { const c = new THREE.Color().setHSL((now * 0.15) % 1, 0.8, 0.62); F.ring.material.color.copy(c); F.ring2.material.color.copy(c); F.col = `#${c.getHexString()}`; }
    if (false && F.rank >= 3 && now > F.moteAt) { // v84: no rank sparkles (clutter)
      F.moteAt = now + (F.rank >= 4 ? 0.12 : 0.25);
      const ang = rng() * 6.28; _fx.set(a.root.position.x + Math.cos(ang) * 1.1, 0.3, a.root.position.z + Math.sin(ang) * 1.1);
      burst(_fx, F.col, 1, 1.5, 0.9);
    }
  }
  if (F.trail && moving && now > F.trailAt) { F.trailAt = now + 0.14; burst(_fx.copy(a.root.position).setY(0.3), F.trailShimmer ? `#${_shim.setHSL((now * 0.4) % 1, 0.85, 0.65).getHexString()}` : F.trail, 2, 1.6, 0.7); }
}
function heroFlair() {
  if (!player) return;
  const C = cosState();
  setFlair(player, { rank: rankOf(heroLvl()), aura: C.eq.aura, trail: C.eq.trail, hat: C.eq.hat, helmet: S.look.hat });
}
// glowing weapons: brighter for higher tiers, boss uniques and smith upgrades
function gearGlow(g, k) {
  if (!g) return 0;
  return Math.min(0.75, (g.mythic ? 0.7 : g.unique ? 0.55 : g.tier === 4 ? 0.5 : g.tier === 3 ? 0.32 : g.tier === 2 ? 0.16 : 0) + plusOf(k) * 0.04);
}
function glowMesh(m, col, k) {
  if (k <= 0) return;
  m.traverse((o) => {
    if (!o.isMesh || !o.userData.mats || Array.isArray(o.userData.mats.toon)) return;
    const mm = { std: o.userData.mats.std.clone(), toon: o.userData.mats.toon.clone() }; mm.toon.onBeforeCompile = o.userData.mats.toon.onBeforeCompile;
    for (const x of [mm.std, mm.toon]) if (x.emissive) x.emissive.set(col).multiplyScalar(k);
    registerMesh(o, mm);
  });
}
let sparkAt = 0;
function weaponSparkle() {
  if (!player || !player.weapons || now < sparkAt) return;
  const k = gearGlow(W(), S.equip.weapon); if (k < 0.3) return;
  sparkAt = now + (k >= 0.5 ? 0.08 : 0.18);
  const m = player.weapons.find((w) => w.visible); if (!m) return;
  m.getWorldPosition(_fx); _fx.x += (rng() - 0.5) * 0.6; _fx.y += rng() * 0.8; _fx.z += (rng() - 0.5) * 0.6;
  burst(_fx, W().tint || '#ffe9a0', 1, 1.2, 0.5);
}
// flashier specials: a rank-coloured shockwave on top, bigger for higher ranks
function rankFlourish(x, z, ringFn) {
  const rk = rankOf(heroLvl()); if (rk < 2) return;
  const col = RANKS[rk].col;
  later(0.35, () => {
    ringFn(x, z, 3 + rk * 0.8, col);
    burst(new THREE.Vector3(x, 1, z), col, 16 * rk, 5 + rk, 1.3);
  });
}

// ---------- the inventory: a paper doll of what you wear, your bag, and your style ----------
const itemRarIx = (k) => { const v = SELL[k] || 0; return v >= 5000 ? 5 : v >= 800 ? 4 : v >= 250 ? 3 : v >= 40 ? 2 : v >= 10 ? 1 : 0; };
const itemRarity = (k) => { const r = RARITY[itemRarIx(k)]; return [r.id, r.name]; };
const gearRarity = (g) => { const r = RARITY[gearRarIx(g)]; return [r.id, r.name]; };
let bagTab = 'gear', dollSlot = 'weapon', bagPick = null, dollJustPicked = false, hotSel = -1; // hotSel: a hotbar slot you tapped in the bag window (to move or take off)
// ---------- live preview: your actual hero, drawn in the loadout window, wearing what you pick ----------
const prev = { cv: null, r: null, scene: null, cam: null, yaw: 0.5, drag: null, at: 0 };
function previewMount() {
  const slot = document.querySelector('#sheet .dprev'); if (!slot) return;
  if (!prev.cv) {
    prev.cv = document.createElement('canvas'); prev.cv.className = 'prevcv';
    try { prev.r = new THREE.WebGLRenderer({ canvas: prev.cv, alpha: true, antialias: true }); } catch (e) { prev.r = null; }
    if (prev.r) { prev.r.setPixelRatio(Math.min(devicePixelRatio || 1, 2)); prev.r.outputColorSpace = renderer.outputColorSpace; prev.r.toneMapping = renderer.toneMapping; prev.r.toneMappingExposure = renderer.toneMappingExposure; }
    prev.scene = new THREE.Scene();
    prev.scene.add(new THREE.HemisphereLight('#fff6e8', '#8a7a6a', 2.2));
    const sun = new THREE.DirectionalLight('#ffffff', 2.4); sun.position.set(3, 6, 5); prev.scene.add(sun);
    prev.cam = new THREE.PerspectiveCamera(30, 0.8, 0.1, 50); prev.cam.layers.enableAll();
    prev.cv.addEventListener('pointerdown', (e) => { prev.drag = e.clientX; prev.cv.setPointerCapture(e.pointerId); });
    prev.cv.addEventListener('pointermove', (e) => { if (prev.drag !== null) { prev.yaw += (e.clientX - prev.drag) * 0.012; prev.drag = e.clientX; } });
    prev.cv.addEventListener('pointerup', () => { prev.drag = null; });
  }
  // no second 3D view on this device: show the painted portrait instead
  if (!prev.r) { slot.innerHTML = `<img src="${portrait(S.look)}" alt="" style="width:100%;height:100%;object-fit:contain">`; return; }
  slot.appendChild(prev.cv);
}
function previewTick() {
  if (!prev.r || !player || !prev.cv || !prev.cv.isConnected || $('sheet').hidden || now < prev.at) return;
  prev.at = now + 1 / 30;
  const w = prev.cv.clientWidth, h = prev.cv.clientHeight; if (!w || !h) return;
  if (prev.cv.width !== Math.round(w * prev.r.getPixelRatio())) { prev.r.setSize(w, h, false); prev.cam.aspect = w / h; prev.cam.updateProjectionMatrix(); }
  if (prev.drag === null) prev.yaw += 0.006;
  // borrow the real hero for one quick draw, then put everything back exactly where it was
  const R = player.root, parent = R.parent, px = R.position.x, py = R.position.y, pz = R.position.z, ry = R.rotation.y, vis = R.visible;
  // the see-through silhouettes only make sense behind trees, so they stay out of the portrait
  const sils = prev.sils || (prev.sils = []); sils.length = 0;
  R.traverse((o) => { if (o.userData.isSil && o.visible) { sils.push(o); o.visible = false; } });
  // v88: the hero's visible body is a second model (see sbPose); it comes along, moved and turned the same way
  const B = player.sb && player.sb.root, bp = B && B.parent, bx = B && B.position.clone(), bry = B ? B.rotation.y : 0, bvis = B ? B.visible : false;
  prev.scene.add(R); R.position.set(0, 0, 0); R.rotation.y = prev.yaw; R.visible = true;
  if (B) { prev.scene.add(B); B.position.set(0, 0, 0); B.rotation.y = prev.yaw; B.visible = true; sbHead(player); }
  prev.cam.position.set(0, 2.5, 9.6); prev.cam.lookAt(0, 1.95, 0);
  try { prev.r.render(prev.scene, prev.cam); } finally {
    if (parent) parent.add(R); R.position.set(px, py, pz); R.rotation.y = ry; R.visible = vis; for (const o of sils) o.visible = true;
    if (B) { if (bp) bp.add(B); B.position.copy(bx); B.rotation.y = bry; B.visible = bvis; sbHead(player); }
  }
}
// v97.1: the pet page. A card for each pet: its level and how close the next one is, its bonus, what it does in
// a fight, how to find it, and a name you can choose.
let petRenaming = null;
function petCards(C) {
  const got = C.got, ids = Object.keys(COS.pet).sort((x, y) => (!!got[`pet:${y}`] - !!got[`pet:${x}`]) || (COS.pet[x].r - COS.pet[y].r));
  const card = (k) => {
    const c = COS.pet[k], have = got[`pet:${k}`], on = C.eq.pet === k, R = RARITY[c.r || 0];
    const xp = (S.petXp || {})[k] || 0, lv = petLv(k), lo = petXpFor(lv), hi = petXpFor(lv + 1), pc = lv >= 10 ? 100 : Math.round(((xp - lo) / (hi - lo)) * 100);
    const move = PET_MOVE[c.model] || ['Tackle', 'joins in'];
    const name = have ? esc(petName(k)) : c.name;
    const ren = petRenaming === k ? `<span class="petren"><input id="petnm" maxlength="16" value="${esc(petName(k))}" aria-label="Pet name"><button data-petsave="${k}" class="primary">Save</button></span>` : '';
    return `<div class="petcard ${R.id}${have ? '' : ' locked'}${on ? ' on' : ''}">
      <span class="petpic" style="--pc:${c.col || '#e8a93a'}">${PET_ICON[c.model] || '🐾'}</span>
      <div class="petinfo"><b>${name}${have && petName(k) !== c.name ? ` <small>(${c.name})</small>` : ''}</b> <i class="rar">${R.name}</i>
        ${have ? `<div class="petlv"><span>Level ${lv}${lv >= 10 ? ' (max)' : ''}</span><i style="--p:${pc}%"></i><small>${lv >= 10 ? 'Fully grown' : `${fmt(xp - lo)}/${fmt(hi - lo)} to level ${lv + 1}`}</small></div>` : ''}
        <small class="petbon">${c.bonus}${have ? ` · now ${Math.round(100 * (1 + 0.1 * lv) * (perkOn('petbond') ? 1.5 : 1))}% strength` : ''}</small>
        <small class="petmove">${move[0]}: ${lv >= PET_FIGHT_LV || !have ? `in a fight it ${move[1]}` : `learns this at level ${PET_FIGHT_LV}`}</small>
        ${have ? '' : `<small class="pethow">${cosLabel(c)}</small>`}${ren}</div>
      ${have ? `<div class="petbtns"><button data-cos="pet:${k}" aria-pressed="${on}" class="${on ? '' : 'primary'}">${on ? 'With you' : 'Bring along'}</button>${petRenaming === k ? '' : `<button data-petname="${k}">Rename</button>`}</div>` : ''}
    </div>`;
  };
  const n = ids.filter((k) => got[`pet:${k}`]).length;
  return `<h4 class="sub">Pets <small>${n} of ${ids.length} found</small></h4>
    <p class="hint">Pets grow by helping you: every monster you beat gives them 1 pet XP, Champions and quests 5, and bosses 20. Each level makes their bonus 10% stronger, and from level ${PET_FIGHT_LV} they join in your fights.</p>
    <div class="petlist">${C.eq.pet ? '<button class="cosrow" data-cos="pet:">Leave your pet at home</button>' : ''}${ids.map(card).join('')}</div>`;
}
const PET_ICON = { slime: '🟢', bat: '🦇', skel_minion: '💀', drake: '🐉', dog: '🐶' };
const SLOT_NAMES = { weapon: 'Weapon', shield: 'Shield', armour: 'Armour', gadget: 'Gadget' };
function gearDelta(g, cur) {
  if (g.slot === 'weapon') { const d = Math.round((g.dmg - (cur ? cur.dmg : 0)) * 10) / 10; return d ? `<em class="${d > 0 ? 'up' : 'down'}">${d > 0 ? '+' : ''}${d} dmg</em>` : ''; }
  if (g.slot === 'gadget') return '';
  const d = Math.round((g.def - (cur ? cur.def : 0)) * 10) / 10; return d ? `<em class="${d > 0 ? 'up' : 'down'}">${d > 0 ? '+' : ''}${d} def</em>` : '';
}
function dollList() {
  const C = cosState();
  if (dollSlot.startsWith('cos:')) {
    const sl = dollSlot.slice(4), got = C.got;
    if (sl === 'pet') return petCards(C);
    const rows = Object.entries(COS[sl]).sort((x, y) => (y[1].r || 0) - (x[1].r || 0)).map(([k, c]) => {
      const have = got[`${sl}:${k}`], on = C.eq[sl] === k, R = RARITY[c.r || 0];
      return `<button class="cosrow ${R.id} ${have ? '' : 'locked'}" data-cos="${sl}:${k}" aria-pressed="${on}" ${have ? '' : 'disabled'}><span class="swatch" style="--sw:${c.col || c.body || '#e8a93a'}${c.trim ? `;--sw2:${c.trim}` : ''}"></span><b>${c.name}</b><i class="rar">${R.name}</i><small>${c.bonus ? `${sl === 'pet' && have ? `Lv ${petLv(k)} · ` : ''}${c.bonus}${sl === 'pet' && petLv(k) ? ` (×${(1 + 0.1 * petLv(k)).toFixed(1)})` : ''} · ` : ''}${have ? (on ? (sl === 'pet' ? 'With you' : 'Wearing') : (sl === 'pet' ? 'Tap to bring along' : 'Tap to wear')) : `Locked: ${cosLabel(c)}`}</small></button>`;
    }).join('');
    return `<h4 class="sub">${COS_SLOTS[sl]}s <small>${Object.keys(COS[sl]).filter((k) => got[`${sl}:${k}`]).length} of ${Object.keys(COS[sl]).length} found</small></h4><div class="coslist">${C.eq[sl] ? `<button class="cosrow" data-cos="${sl}:">Take it off</button>` : ''}${rows}</div><p class="hint">${sl === 'pet' ? 'A pet follows you everywhere and gives one small bonus. Friends online can see it too. You find pets by playing: levelling up, beating bosses and Champions, and as rare drops.' : 'Looks never change your stats. You earn them only by playing: beating bosses, reaching new ranks and freeing towns.'}</p>`;
  }
  const cur = GEAR[S.equip[dollSlot]];
  const mine = S.owned.filter((k) => GEAR[k] && GEAR[k].slot === dollSlot);
  if (!mine.length) return `<h4 class="sub">${SLOT_NAMES[dollSlot]}</h4><p class="hint">${dollSlot === 'gadget' ? 'Gadgets are clockwork trinkets from Gizmo the Gearsmith in Brassbolt Sands. Each gives a small bonus.' : 'Nothing here yet. The smiths sell gear, and bosses sometimes drop their own.'}</p>`;
  return `<h4 class="sub">${SLOT_NAMES[dollSlot]}</h4><div class="gearlist">${mine.map((k) => { const g = GEAR[k], on = S.equip[dollSlot] === k, [rc, rn] = gearRarity(g);
    return `<div class="gearwrap"><button class="gearbtn ${rc}" data-gear="${k}" aria-pressed="${on}"><b><img src="${gearIcon(g)}" alt="">${plusOf(k) ? plusName(k) : g.name}</b><span>${gearStats(g)} · <i class="rar">${rn}</i>${on ? '' : ` ${gearDelta(g, cur)}`}</span></button><button class="pin" data-pin="${k}" title="Put on hotbar" aria-label="Put ${g.name} on the hotbar" aria-pressed="${(S.hotbar || []).includes(k)}">+</button></div>`; }).join('')}</div>${dollSlot === 'gadget' && S.equip.gadget ? '<p class="hint">Tap your gadget again to take it off.</p>' : ''}`;
}
// ---------- bag order and drag and drop ----------
// Your bag holds materials, food, treasures and spare gear (gear you own but aren't wearing).
// S.bagOrder remembers how you arranged it; new things go at the end.
function bagKeys() {
  const worn = Object.values(S.equip);
  const have = (k) => (GEAR[k] ? S.owned.includes(k) && !worn.includes(k) : (S.inv[k] || 0) > 0 && ITEMS[k]);
  const order = (Array.isArray(S.bagOrder) ? S.bagOrder : []).filter((k, i, a) => have(k) && a.indexOf(k) === i);
  for (const k of Object.keys(S.inv)) if (have(k) && !order.includes(k)) order.push(k);
  for (const k of S.owned) if (have(k) && !order.includes(k)) order.push(k);
  S.bagOrder = order;
  return order;
}
// v79: what kind of thing each bag item is, for the filter chips
const bagCat = (k) => (GEAR[k] ? 'gear' : FOOD[k] ? 'food' : (SELL[k] || 0) >= 50 ? 'treasure' : 'mat');
const BAG_CATS = { all: 'All', gear: 'Gear', food: 'Food', mat: 'Materials', treasure: 'Treasures', spells: 'Spells' };
const BAG_SORTS = { kind: 'Type', rar: 'Rarity', name: 'Name', value: 'Value', count: 'Amount' };
let bagCatOn = 'all';
function bagSort(how) {
  const keys = bagKeys(), rar = (k) => (GEAR[k] ? gearRarIx(GEAR[k]) : itemRarIx(k));
  const kind = (k) => ({ gear: 0, food: 1, treasure: 2, mat: 3 })[bagCat(k)];
  const name = (k) => (GEAR[k] ? GEAR[k].name : ITEMS[k] || k);
  const val = (k) => (GEAR[k] ? gearValue(GEAR[k]) : (SELL[k] || 0) * (S.inv[k] || 0)), cnt = (k) => (GEAR[k] ? 1 : S.inv[k] || 0);
  const by = { rar: (a, b) => rar(b) - rar(a) || kind(a) - kind(b), name: (a, b) => name(a).localeCompare(name(b)), value: (a, b) => val(b) - val(a), count: (a, b) => cnt(b) - cnt(a), kind: (a, b) => kind(a) - kind(b) || rar(b) - rar(a) }[how] || ((a, b) => kind(a) - kind(b));
  keys.sort((a, b) => by(a, b) || name(a).localeCompare(name(b)));
  S.bagOrder = keys; S.bagSortBy = how; save();
}
// v79: tidy the hotbar: weapons first, then spells, then food, then anything else, with no gaps
function hotSort() {
  const hb = hotbar(), rank = (k) => (!k ? 9 : k.startsWith('spell:') ? 1 : GEAR[k] ? 0 : FOOD[k] ? 2 : 3);
  const got = hb.filter(Boolean).sort((a, b) => rank(a) - rank(b));
  for (let i = 0; i < HOT_N; i++) hb[i] = got[i] || null;
  save(); renderHotbar();
}
function hotFill() {
  const hb = hotbar(), add = (k) => { if (!k || hb.includes(k)) return; const at = hb.indexOf(null); if (at >= 0) hb[at] = k; };
  add(S.equip.weapon); S.owned.filter((k) => GEAR[k] && GEAR[k].slot === 'weapon').sort((a, b) => GEAR[b].dmg - GEAR[a].dmg).slice(0, 2).forEach(add);
  Object.keys(spellsOwned()).filter((k) => SPELLS[k] && !SPELLS[k].admin).forEach((k) => add(`spell:${k}`));
  Object.keys(FOOD).filter((k) => S.inv[k]).sort((a, b) => FOOD[b].heal - FOOD[a].heal).slice(0, 2).forEach(add);
  hotSort();
}
// the hotbar, drawn inside the inventory so you can arrange it there (drag, or pick an item then tap a slot)
function sheetHotbar() {
  const hb = hotbar(), kb = binds();
  const cells = hb.map((k, i) => {
    const key = keyLabel(kb[`hot${i + 1}`][0] || kb[`hot${i + 1}`][1]);
    if (k && k.startsWith('spell:')) { const sp = SPELLS[k.slice(6)]; if (sp) return `<button class="shot spell${hotSel === i ? " picked" : ""}" data-hot="${i}" data-drag="${k}" data-hclear="${i}" style="--sc:${sp.col}" title="${esc(sp.name)}: drag or tap to move"><img src="${spellIcon(k.slice(6))}" alt=""><kbd>${key}</kbd><small>${esc(sp.name)}</small></button>`; }
    const g = k && GEAR[k], it = k && !g && ITEMS[k];
    if (!g && !it) return `<button class="shot empty" data-hot="${i}" data-hset="${i}" title="${bagPick ? 'Tap to put it here' : 'Empty: drag something here'}"><kbd>${key}</kbd><small>${bagPick ? 'Put here' : 'Empty'}</small></button>`;
    const [rc] = g ? gearRarity(g) : itemRarity(k);
    return `<button class="shot ${rc}${hotSel === i ? " picked" : ""}" data-hot="${i}" data-drag="${k}" data-hclear="${i}" title="${esc(g ? g.name : it)}: drag or tap to move"><img src="${g ? gearIcon(g) : ICONS[k]}" alt=""><kbd>${key}</kbd>${g ? '' : `<span>${S.inv[k] || 0}</span>`}<small>${esc(g ? g.name : it)}</small></button>`;
  }).join('');
  return `<div class="sheethot"><div class="shhead"><b>Hotbar</b><small>${hotSel >= 0 && hotbar()[hotSel] ? `Tap another slot to move it there, or <button data-hoff type="button">Take off</button> (it stays in your bag).` : 'Drag things here, or pick one in your bag and tap a slot. Tap a slot to move it.'}</small><button data-hsort>Sort</button><button data-hfill>Auto-fill</button><button data-hclearall>Clear</button></div><div class="shrow">${cells}</div></div>`;
}
// Pointer-based dragging, so it works with a mouse and on touch screens (hold, then drag).
let drag = null;
function dragStart(e) {
  const src = e.target.closest('[data-drag]'); if (!src || e.button > 0) return;
  const fromHot = src.dataset.hot != null;
  if (e.pointerType === 'mouse') e.preventDefault(); // stop the browser's own image drag, which cancels ours
  drag = { k: src.dataset.drag, from: fromHot ? +src.dataset.hot : -1, src, x: e.clientX, y: e.clientY, on: false, id: e.pointerId, touch: e.pointerType !== 'mouse', t0: performance.now() };
}
function dragMove(e) {
  if (!drag || e.pointerId !== drag.id) return;
  const far = Math.hypot(e.clientX - drag.x, e.clientY - drag.y);
  if (!drag.on) {
    // on touch, a quick swipe scrolls; holding still for a moment picks the item up
    if (drag.touch && performance.now() - drag.t0 < 220) { if (far > 10) drag = null; return; }
    if (far < 6) return;
    drag.on = true;
    const img = drag.src.querySelector('img');
    const gh = document.createElement('div'); gh.className = 'dragghost'; gh.innerHTML = img ? `<img src="${img.src}" alt="">` : ''; document.body.appendChild(gh);
    drag.ghost = gh; drag.src.classList.add('dragging'); document.body.classList.add('dragging-item');
  }
  e.preventDefault();
  drag.ghost.style.transform = `translate(${e.clientX - 24}px, ${e.clientY - 24}px)`;
  const over = document.elementFromPoint(e.clientX, e.clientY), tgt = over && over.closest('[data-hot], [data-bagdrop]');
  document.querySelectorAll('.dropover').forEach((x) => x !== tgt && x.classList.remove('dropover'));
  if (tgt && tgt !== drag.src) tgt.classList.add('dropover');
}
function dragEnd(e) {
  if (!drag || e.pointerId !== drag.id) return;
  const d = drag; drag = null;
  if (!d.on) return;
  d.ghost.remove(); d.src.classList.remove('dragging'); document.body.classList.remove('dragging-item');
  document.querySelectorAll('.dropover').forEach((x) => x.classList.remove('dropover'));
  dragJustEnded = performance.now();
  const over = document.elementFromPoint(e.clientX, e.clientY), hot = over && over.closest('#hotbar [data-hot], .sheethot [data-hot]'), bag = over && over.closest('[data-bagdrop]');
  const hb = hotbar();
  if (hot) {
    const to = +hot.dataset.hot;
    if (d.from >= 0) [hb[to], hb[d.from]] = [hb[d.from], hb[to]]; // swap two hotbar slots
    else { const was = hb.indexOf(d.k); if (was >= 0) hb[was] = hb[to]; hb[to] = d.k; }
    hotPick = -1; sfx('equip');
  } else if (bag && d.from < 0) {
    const keys = bagKeys(), a = keys.indexOf(d.k), b = +bag.dataset.bagdrop;
    if (a >= 0) { if (b < keys.length) [keys[a], keys[b]] = [keys[b], keys[a]]; else { keys.splice(a, 1); keys.push(d.k); } S.bagOrder = keys; }
  } else if (d.from >= 0 && !(over && over.closest('#hotbar, .sheethot'))) {
    hb[d.from] = null; // dragged off the bar: clear the slot
  }
  save(); renderHotbar(); if (sheetMode === 'bag') renderSheet();
}
let dragJustEnded = 0;
addEventListener('pointerdown', dragStart);
addEventListener('pointermove', dragMove, { passive: false });
addEventListener('pointerup', dragEnd);
addEventListener('pointercancel', (e) => { if (drag && drag.on) dragEnd(e); else drag = null; });
// a drag shouldn't also count as a click on what you dropped it on
addEventListener('click', (e) => { if (performance.now() - dragJustEnded < 250) { e.stopPropagation(); e.preventDefault(); } }, true);

let bagScrollTab = null;
function renderBag(el) {
  // v86.4: picking an item redraws the bag; keep the scroll where it was (it used to jump back to the top)
  const keepScroll = bagScrollTab === bagTab, oldBody = el.querySelector('.bagbody'), sTop = el.scrollTop, bTop = oldBody ? oldBody.scrollTop : 0;
  bagScrollTab = bagTab;
  const tabs = { gear: 'Gear', items: 'Bag', style: 'Looks & titles' };
  let body = '';
  if (bagTab === 'gear') {
    const rk = rankOf(heroLvl()), R = RANKS[rk], t = heroTitle(), C = cosState(), w = W();
    const slot = (sl) => { const k = S.equip[sl], g = GEAR[k]; return `<button class="dslot ${g ? gearRarity(g)[0] : 'empty'}" data-dslot="${sl}" aria-pressed="${dollSlot === sl}">${g ? `<img src="${gearIcon(g)}" alt="">` : '<i></i>'}<small>${g ? g.name : SLOT_NAMES[sl]}</small>${g && plusOf(k) ? `<b>+${plusOf(k)}</b>` : ''}</button>`; };
    const cslot = (sl) => { const id = C.eq[sl], c = id && COS[sl][id]; return `<button class="dslot cos ${c ? RARITY[c.r || 0].id : 'empty'}" data-dslot="cos:${sl}" aria-pressed="${dollSlot === `cos:${sl}`}">${c ? `<span class="swatch" style="--sw:${c.col || c.body || '#e8a93a'}"></span>` : '<i></i>'}<small>${c ? c.name : COS_SLOTS[sl]}</small></button>`; };
    body = `<div class="doll" style="--rank:${R.col}">
      <div class="dcol">${slot('weapon')}${slot('shield')}${slot('armour')}${slot('gadget')}${cslot('trail')}</div>
      <div class="dfig"><div class="dprev" title="Drag to turn your hero"></div><b>${esc(heroName())}</b><span class="drank">${R.name} · Lv ${heroShown()}</span>${t && !t.id.startsWith('rank') ? `<em>${esc(t.name)}</em>` : ''}</div>
      <div class="dcol">${cslot('hat')}${cslot('outfit')}${cslot('cape')}${cslot('aura')}${cslot('pet')}</div></div>
      <div class="dstats"><div><img src="${ICONS[w.type]}" alt=""><span>Hit</span><b>${Math.round(w.dmg * dmgMult() * pathDmg())}</b></div><div><img src="${ICONS.shield}" alt=""><span>Defense</span><b>${totalDef()}</b></div><div><img src="${ICONS.heart}" alt=""><span>Health</span><b>${maxHp()}</b></div><div><img src="${ICONS.star}" alt=""><span>Renown</span><b>+${Math.round((renown() - 1) * 100)}%</b></div></div>
      ${(() => { const oc = COS.outfit[C.eq.outfit || '']; return oc && oc.helm ? `<button id="helmtog" class="helmtog" aria-pressed="${!S.look.helmOff}">${S.look.helmOff ? 'Show helmet' : 'Hide helmet'}</button>` : ''; })()}
      ${outfitOn() ? '<p class="hint">Your outfit is a full look: armour and shield stats still count, they just stay hidden under it.</p>' : ''}`;
    // v79: the list for the slot you picked sits beside the hero (not hidden below), so pets and looks show at once
    // v90: the stats strip sits above the list on the right, so the whole loadout fits without scrolling
    { const cut = body.indexOf('<div class="dstats">'), doll = cut > 0 ? body.slice(0, cut) : body, side = cut > 0 ? body.slice(cut) : '';
      body = `<div class="gearsplit"><div class="gl">${doll}</div><div class="gr"><div class="gtop">${side}</div><div id="dlist">${dollList()}</div></div></div>`; }
  } else if (bagTab === 'items') {
    const keys = bagKeys(), slots = [], cat = bagCatOn;
    const counts = { all: keys.length, spells: Object.keys(spellsOwned()).filter((k) => SPELLS[k] && !SPELLS[k].admin).length };
    for (const k of keys) counts[bagCat(k)] = (counts[bagCat(k)] || 0) + 1;
    if (cat === 'spells') {
      for (const k of Object.keys(spellsOwned())) {
        const sp = SPELLS[k]; if (!sp || sp.admin) continue; const hk = `spell:${k}`;
        slots.push(`<button class="slot spellslot${bagPick === hk ? ' on' : ''}${(S.hotbar || []).includes(hk) ? ' pinned' : ''}" data-item="${hk}" data-drag="${hk}" style="--sc:${sp.col}" title="${esc(sp.name)}"><img src="${spellIcon(k)}" alt=""><small class="nm">${esc(sp.name)}</small></button>`);
      }
      if (!slots.length) slots.push('<p class="hint" style="grid-column:1/-1">No spells yet. Madame Wisteria, the spell seller in Jerry Village, sells the basic ones.</p>');
    } else {
      const shown = cat === 'all' ? keys : keys.filter((k) => bagCat(k) === cat);
      for (const k of shown) {
        const i = keys.indexOf(k), g = GEAR[k], [rc, rn] = g ? gearRarity(g) : itemRarity(k), nm = g ? g.name : ITEMS[k], tipT = `${nm}${g && plusOf(k) ? ` +${plusOf(k)}` : ''} · ${rn}${g ? ` · ${gearStats(g)}` : ` · ${S.inv[k]} in your bag`}${!g && SELL[k] ? ` · sells for ${fmt(SELL[k])}` : ''}${FOOD[k] ? ` · heals ${FOOD[k].heal}` : ''}`;
        slots.push(`<button class="slot ${rc}${bagPick === k ? ' on' : ''}${(S.hotbar || []).includes(k) ? ' pinned' : ''}" data-item="${k}" data-drag="${k}" data-bagdrop="${i}" title="${esc(tipT)}"><img src="${g ? gearIcon(g) : ICONS[k]}" alt="">${g ? (plusOf(k) ? `<span>+${plusOf(k)}</span>` : '') : `<span>${fmt(S.inv[k])}</span>`}<small class="nm">${esc(nm)}${g && plusOf(k) ? ` +${plusOf(k)}` : ''}</small></button>`);
      }
      if (cat === 'all') for (let i = shown.length; i < Math.max(15, Math.ceil((shown.length + 1) / 5) * 5); i++) slots.push(`<div class="slot empty" data-bagdrop="${i}"></div>`);
      if (!shown.length && cat !== 'all') slots.push(`<p class="hint" style="grid-column:1/-1">No ${BAG_CATS[cat].toLowerCase()} in your bag right now.</p>`);
    }
    let info = '<p class="hint">Tap anything to see what it is, what it\'s worth and what you can do with it. Drag things to move them, or onto the hotbar below.</p>';
    if (bagPick && bagPick.startsWith('spell:') && SPELLS[bagPick.slice(6)]) {
      const sp = SPELLS[bagPick.slice(6)];
      info = `<div class="iteminfo"><img src="${spellIcon(bagPick.slice(6))}" alt=""><div><b>${esc(sp.name)}</b><small>Spell · ${sp.cd}s cooldown</small></div><p class="idesc">${esc(sp.desc)}</p><div class="row"><button class="primary" data-pin="${bagPick}" aria-pressed="${(S.hotbar || []).includes(bagPick)}">${(S.hotbar || []).includes(bagPick) ? 'Take off hotbar' : 'Put on hotbar'}</button></div></div>`;
    }
    if (bagPick && GEAR[bagPick] && S.owned.includes(bagPick)) {
      const k = bagPick, g = GEAR[k], [rc, rn] = gearRarity(g);
      info = `<div class="iteminfo ${rc}"><img src="${gearIcon(g)}" alt=""><div><b>${g.name}${plusOf(k) ? ` +${plusOf(k)}` : ''}</b><small><i class="rar">${rn}</i> · ${SLOT_NAMES[g.slot]} · spare, not equipped</small></div>${gearCompare(k)}<div class="row"><button class="primary" data-equip="${k}">Equip</button><button data-pin="${k}" aria-pressed="${(S.hotbar || []).includes(k)}">Hotbar</button>${Object.values(STARTER).includes(k) || k === 'sh_badge' ? '' : delBtns(k, 1)}</div></div>`;
    } else if (bagPick && S.inv[bagPick]) {
      const k = bagPick, [rc, rn] = itemRarity(k), f = FOOD[k];
      info = `<div class="iteminfo ${rc}"><img src="${ICONS[k]}" alt=""><div><b>${ITEMS[k]}</b><small><i class="rar">${rn}</i> · ${S.inv[k]} in your bag${SELL[k] ? ` · sells for ${fmt(SELL[k])} each` : ''}${f ? ` · heals ${f.heal}` : ''}</small></div><div class="row">${f ? `<button class="primary" data-eat="${k}">Eat</button>` : ''}<button data-pin="${k}" aria-pressed="${(S.hotbar || []).includes(k)}">Hotbar</button>${delBtns(k, S.inv[k])}</div></div>`;
    }
    const chips = Object.entries(BAG_CATS).map(([c, n]) => `<button class="bchip" data-bcat="${c}" aria-pressed="${cat === c}">${n} <i>${counts[c] || 0}</i></button>`).join('');
    const sorts = cat === 'spells' ? '' : `<label class="bsort">Sort by <select data-bagsortsel>${Object.entries(BAG_SORTS).map(([k2, n]) => `<option value="${k2}"${(S.bagSortBy || 'kind') === k2 ? ' selected' : ''}>${n}</option>`).join('')}</select></label><button data-bagsort="${S.bagSortBy || 'kind'}">Sort now</button>`;
    body = `<div class="bagsplit"><div class="bl"><div class="bchips">${chips}</div><div class="bagbar"><span>${keys.length} things in your bag</span>${sorts}</div><div class="bag big">${slots.join('')}</div></div><div class="br">${info}</div></div>`;
  } else {
    const C = cosState(), T = titleList(), cur = heroTitle();
    const total = Object.values(COS).reduce((a, s) => a + Object.keys(s).length, 0), have = Object.keys(C.got).length;
    body = `<button id="b-appear" class="primary">Change appearance (face, hair, body)</button><h4 class="sub">Title <small>shown over your name</small></h4><div class="titles">${T.map((t) => `<button class="titlebtn${t.ok ? '' : ' locked'}" data-title="${t.id}" aria-pressed="${cur && cur.id === t.id}" ${t.ok ? '' : 'disabled'} style="--tc:${t.col}" title="${t.how}">${t.name}${t.ok ? '' : `<small>${t.how}</small>`}</button>`).join('')}</div>
      <h4 class="sub">Looks <small>${have} of ${total} found</small></h4><div class="cosgrid">${Object.entries(COS_SLOTS).map(([sl, nm]) => { const c = C.eq[sl] && COS[sl][C.eq[sl]]; return `<button class="dslot cos ${c ? RARITY[c.r || 0].id : 'empty'}" data-dslot="cos:${sl}"><span class="swatch" style="--sw:${c ? c.col || c.body || '#e8a93a' : '#d8c8a8'}"></span><small>${nm}</small></button>`; }).join('')}</div>
      <p class="hint">Ranks: ${RANKS.map((r) => `<b style="color:${r.col}">${r.name}</b> (${lvShow(r.min)})`).join(' · ')}. Every rank gives +5% damage and health, a bigger aura and flashier charged attacks.</p>`;
  }
  el.innerHTML = `<h3>Inventory <small>${fmt(S.coins)} coins${S.bank ? ` · ${fmt(S.bank)} banked` : ''}</small></h3><div class="bagtabs">${Object.entries(tabs).map(([k, n]) => `<button data-btab="${k}" aria-pressed="${bagTab === k}">${n}</button>`).join('')}</div><div class="bagbody">${body}</div>${sheetHotbar()}`;
  if (keepScroll) { el.scrollTop = sTop; const nb = el.querySelector('.bagbody'); if (nb) nb.scrollTop = bTop; }
  previewMount();
  el.querySelectorAll('[data-btab]').forEach((b) => { b.onclick = () => { bagTab = b.dataset.btab; renderSheet(); const sh = $('sheet'); if (sh) sh.scrollTop = 0; el.querySelectorAll('.bagbody, .bagsplit, #dlist').forEach((x) => { x.scrollTop = 0; }); }; });
  el.querySelectorAll('[data-dslot]').forEach((b) => { b.onclick = () => { dollSlot = b.dataset.dslot; bagTab = 'gear'; dollJustPicked = true; renderSheet(); }; });
  el.querySelectorAll('[data-item]').forEach((b) => { b.onclick = () => { bagPick = bagPick === b.dataset.item ? null : b.dataset.item; renderSheet(); }; });
  el.querySelectorAll('[data-eat]').forEach((b) => { b.onclick = () => { eat(b.dataset.eat); renderSheet(); }; });
  el.querySelectorAll('[data-equip]').forEach((b) => { b.onclick = () => { const k = b.dataset.equip, g = GEAR[k]; if (!g || !S.owned.includes(k)) return; S.equip[g.slot] = k; bagPick = null; cancelTask(); equipGear(); buildGearBar(); updateTitle(); save(); renderSheet(); renderHotbar(); sfx('equip'); toast(`Equipped ${g.name}.`, gearIcon(g)); }; });
  el.querySelectorAll('[data-del]').forEach((b) => { b.onclick = () => {
    const k = b.dataset.del, n = b.dataset.n;
    if (n === 'arm') { delArm = k; renderSheet(); return; }
    if (n === 'no') { delArm = null; renderSheet(); return; }
    const got = removeThing(k, n === 'all' ? 1e9 : 1); delArm = null;
    if (got) { toast(`Deleted ${got}.`, ICONS.star); if (!S.inv[k] && !S.owned.includes(k)) bagPick = null; renderHotbar(); save(); }
    renderSheet();
  }; });
  el.querySelectorAll('[data-bagsort]').forEach((b) => { b.onclick = () => { bagSort(b.dataset.bagsort); renderSheet(); }; });
  el.querySelectorAll('[data-bagsortsel]').forEach((b) => { b.onchange = () => { bagSort(b.value); renderSheet(); }; });
  el.querySelectorAll('[data-bcat]').forEach((b) => { b.onclick = () => { bagCatOn = b.dataset.bcat; bagPick = null; renderSheet(); }; });
  el.querySelectorAll('[data-hset]').forEach((b) => { b.onclick = () => {
    const hb = hotbar(), i = +b.dataset.hset;
    if (hotSel >= 0) { hb[i] = hb[hotSel]; hb[hotSel] = null; hotSel = -1; sfx('equip'); save(); renderHotbar(); renderSheet(); return; }
    if (!bagPick) return; const was = hb.indexOf(bagPick); if (was >= 0) hb[was] = null; hb[i] = bagPick; sfx('equip'); save(); renderHotbar(); renderSheet();
  }; });
  // v83.2: tapping a filled slot never empties it straight away (Callum thought items were deleted). It picks the slot:
  // tap another slot to swap, or press "Take off". Taking off only empties the slot; the item stays in your bag.
  el.querySelectorAll('[data-hclear]').forEach((b) => { b.onclick = () => {
    const hb = hotbar(), i = +b.dataset.hclear;
    if (bagPick && hb[i] !== bagPick) { const was = hb.indexOf(bagPick); if (was >= 0) hb[was] = null; hb[i] = bagPick; hotSel = -1; sfx('equip'); }
    else if (hotSel === i) hotSel = -1;
    else if (hotSel >= 0) { [hb[hotSel], hb[i]] = [hb[i], hb[hotSel]]; hotSel = -1; sfx('equip'); }
    else hotSel = i;
    save(); renderHotbar(); renderSheet();
  }; });
  const ho = el.querySelector('[data-hoff]'); if (ho) ho.onclick = () => { const hb = hotbar(); if (hotSel >= 0) hb[hotSel] = null; hotSel = -1; save(); renderHotbar(); renderSheet(); };
  const hs = el.querySelector('[data-hsort]'); if (hs) hs.onclick = () => { hotSort(); renderSheet(); };
  const hf = el.querySelector('[data-hfill]'); if (hf) hf.onclick = () => { hotFill(); renderSheet(); };
  const hc = el.querySelector('[data-hclearall]'); if (hc) hc.onclick = () => { const hb = hotbar(); for (let i = 0; i < HOT_N; i++) hb[i] = null; save(); renderHotbar(); renderSheet(); };
  // on a narrow screen the slot's list is below the hero: bring it into view when you pick a slot
  if (dollJustPicked) { dollJustPicked = false; const dl = el.querySelector('#dlist'); if (dl && matchMedia('(max-width: 900px)').matches) dl.scrollIntoView({ block: 'start', behavior: 'smooth' }); }
  el.querySelectorAll('[data-pin]').forEach((b) => { b.onclick = () => { pinToHotbar(b.dataset.pin); renderSheet(); }; });
  el.querySelectorAll('[data-gear]').forEach((b) => { b.onclick = () => { const g = GEAR[b.dataset.gear]; S.equip[g.slot] = g.slot === 'gadget' && S.equip.gadget === b.dataset.gear ? null : b.dataset.gear; cancelTask(); equipGear(); buildGearBar(); updateTitle(); save(); renderSheet(); burst(player.pos.clone().setY(1.6), '#ffe07a', 20, 4); sfx('equip'); }; });
  el.querySelectorAll('[data-cos]').forEach((b) => { b.onclick = () => { const [sl, k] = b.dataset.cos.split(':'); const C = cosState(); const wasSkel = heroSkel(); C.eq[sl] = k && C.eq[sl] !== k ? k : null; if (sl === 'outfit' && wasSkel !== heroSkel()) { rebuildHero(); if (net.on) profileKey = ''; } else if (sl === 'cape' || sl === 'outfit') { applyLook(); if (sl === 'outfit') equipGear(); } heroFlair(); save(); renderSheet(); burst(player.pos.clone().setY(1.6), '#ffe07a', 24, 4); }; });
  el.querySelectorAll('[data-petname]').forEach((b) => { b.onclick = () => { petRenaming = b.dataset.petname; renderSheet(); const i = $('petnm'); if (i) { i.focus(); i.select(); } }; });
  el.querySelectorAll('[data-petsave]').forEach((b) => {
    const done = () => { const k = b.dataset.petsave, v = ($('petnm').value || '').replace(/[<>]/g, '').trim().slice(0, 16); S.petNames = { ...(S.petNames || {}) }; if (v && v !== COS.pet[k].name) S.petNames[k] = v; else delete S.petNames[k]; petRenaming = null; save(); renderSheet(); };
    b.onclick = done; const i = $('petnm'); if (i) i.onkeydown = (ev) => { ev.stopPropagation(); if (ev.key === 'Enter') done(); if (ev.key === 'Escape') { petRenaming = null; renderSheet(); } };
  });
  el.querySelectorAll('[data-title]').forEach((b) => { b.onclick = () => { S.title = b.dataset.title; save(); renderSheet(); }; });
  if ($('helmtog')) $('helmtog').onclick = () => { S.look.helmOff = !S.look.helmOff; applyLook(); save(); renderSheet(); };
  if ($('b-appear')) $('b-appear').onclick = () => { closeSheet(); openCreator('edit'); };
}

// ---------- Sir Percival Pompington, the glory thief ----------
// After you beat a big boss, a smug shiny knight strolls up and claims he did it.
const POMP_LOOK = { ...NPC_BASE, skin: 'porcelain', eyes: 'blue', eyeStyle: 'sleepy', mouth: 'grin', hair: 'swept', hairCol: 'blonde', head: 'big', beard: 'none' };
const POMP_LINES = [
  (b) => [`Stand aside, peasant! I, Sir Percival Pompington, have vanquished ${b}!`, ['h', 'You literally just got here.'], 'Details! Everyone saw my magnificent chin do all the work.', 'Off I go to tell the King of MY victory! Toodle-oo!'],
  (b) => [`Ahem! Another triumph for Sir Percival Pompington! ${b} trembled at my name!`, ['h', 'You were hiding behind that tree.'], 'Strategic observation, my dear simpleton. Look it up.', 'Do try to keep up. Pompington, AWAY!'],
  (b) => [`Oh, splendid, you softened up ${b} for me. Jolly good, little helper!`, ['h', "I'm not your helper!"], 'Of course you are. Now hold my cape while I pose for the statue.', 'Hmph! Nobody appreciates true heroism! Farewell!'],
];
let pomp = null;
function pompArrive(boss) {
  if (pomp || player.dead || S.pompFree || (S.quests.st_storm && S.quests.st_storm.state === 'done')) return;
  if (roulette || bossIntro || talking) { later(1, () => pompArrive(boss)); return; }
  const a = new Actor(G.knight, { hide: ['Knight_Helmet'], scale: 1.3 });
  dressNpc(a, POMP_LOOK);
  a.root.traverse((o) => {
    if (!o.isMesh || !/_(Body|Cape)$/.test(o.name) || !o.userData.mats || Array.isArray(o.userData.mats.toon)) return;
    const m = { std: o.userData.mats.std.clone(), toon: o.userData.mats.toon.clone() };
    m.toon.onBeforeCompile = o.userData.mats.toon.onBeforeCompile; m.std.color.set('#ffe28a'); m.toon.color.set('#ffe28a'); registerMesh(o, m);
  });
  const side = player.root.rotation.y + Math.PI / 2;
  a.root.position.set(player.pos.x + Math.sin(side) * 3.2, 0, player.pos.z + Math.cos(side) * 3.2);
  collide(a.root.position, 0.6);
  a.face(player.pos.x, player.pos.z); a.play('Cheer', { once: true, onFinish: () => a.play('Idle') });
  burst(a.pos.clone().setY(1.2), '#fff3a0', 50, 6); sfx('door');
  a.T = { name: 'Sir Percival Pompington', look: POMP_LOOK, scale: 1.3 }; a.type = 'pomp'; a.hp = 0; a.inside = where;
  pomp = a;
  S.pompN = (S.pompN || 0) + 1;
  startBossScene(a, 'credit', POMP_LINES[(S.pompN - 1) % POMP_LINES.length](boss.T.name));
}
function pompLeave() {
  const a = pomp; if (!a) return;
  a.play('Cheer', { once: true });
  later(1.4, () => { burst(a.pos.clone().setY(1.2), '#fff3a0', 50, 6); scene.remove(a.root); if (pomp === a) pomp = null; toast('Sir Percival Pompington marched off to take the credit. Nobody believed him.'); });
}
function pompTick(dt) {
  if (!pomp) return;
  pomp.mixer.update(dt);
  headPose(pomp);
  faceTick(pomp);
}

// ===================== v29: mayors, taxes, net worth and the Dark Omen =====================
// Free a town and you become its mayor. Citizens pay taxes once every game week (7 in-game days,
// so about 2 hours 48 minutes of play), straight into your bank. Spend coins on upgrades to make
// the town grander and the taxes bigger. Upgrades take in-game time to build.
const WEEK_DAYS = 7;
const TOWN_LEVELS = [
  { name: 'Freed town' },
  { name: 'Market town', cost: 250, days: 0.5, what: 'a market with stalls and crates' },
  { name: 'Busy town', cost: 700, days: 1, what: 'a watchtower and a grain store' },
  { name: 'Grand town', cost: 1600, days: 2, what: 'a golden fountain with your statue' },
];
const townLvl = (T) => { const r = remoteMayor(T.id); return r ? r.lvl || 0 : (S.townLvl && S.townLvl[T.id]) || 0; };
const townBuild = (T) => !remoteMayor(T.id) && S.townBuild && S.townBuild[T.id];
const mayorName = (T) => { const r = remoteMayor(T.id); if (r) return r.mayor_name || 'a friend'; return typeof (S.towns || {})[T.id] === 'string' ? S.towns[T.id] : heroName(); };
const weeklyTax = (T) => Math.round(400 * T.stars * townMult(T) * (1 + 0.75 * townLvl(T)));
const upgradeCost = (T, l) => Math.round(TOWN_LEVELS[l].cost * T.stars * townMult(T));
// Tab: a hero card with your look, level, gold, net worth and the towns you run
function renderCard(el) {
  const nw = netWorth(), mine = TOWNS.filter((T) => townMine(T.id)), rk = rankOf(heroLvl()), R = RANKS[rk], t = heroTitle(), ch = chapterNow();
  const L = heroShown(), cur = shownXp(L), next = shownXp(Math.min(LV_CAP, L + 1)), pct = L >= LV_CAP ? 100 : ((S.hero.xp - cur) / (next - cur)) * 100;
  el.innerHTML = `<h3>${esc(heroName())} <small>${ch.tag}</small></h3>
    <div class="herocard" style="--rank:${R.col}">
      <div class="dfig"><div class="dprev" title="Drag to turn your hero"></div><span class="drank">${R.name}</span>${t && t.name !== R.name ? `<em>${esc(t.name)}</em>` : ''}</div>
      <div class="hcstats">
        <div class="hclvl"><b>Level ${L}</b><div class="hcbar"><i style="width:${pct.toFixed(1)}%"></i></div><small>${L >= LV_CAP ? 'Max level' : `${fmt(S.hero.xp - cur)} / ${fmt(next - cur)} XP`}</small></div>
        <div class="hcrow"><img src="${ICONS.coins}" alt=""><span>Gold</span><b>${fmt(nw.coins)}</b></div>
        ${nw.bank ? `<div class="hcrow"><img src="${ICONS.coins}" alt=""><span>In the bank</span><b>${fmt(nw.bank)}</b></div>` : ''}
        <div class="hcrow"><img src="${ICONS.star}" alt=""><span>Items</span><b>${fmt(nw.items)}</b></div>
        ${nw.towns ? `<div class="hcrow"><img src="${ICONS.star}" alt=""><span>Towns</span><b>${fmt(nw.towns)}</b></div>` : ''}
        <div class="hcrow total"><span>Net worth</span><b>${fmt(nw.total)}</b></div>
      </div>
    </div>
    ${heroStatsHtml()}
    ${mine.length ? `<h4 class="sub">Your towns <small>${mine.length} of ${TOWNS.length}</small></h4>` : ''}
    ${mine.length ? `<div class="hctowns">${mine.map((T) => `<div class="hctown"><b>${esc(T.name)}</b><span>${'★'.repeat(T.stars || 1)} · ${TOWN_LEVELS[townLvl(T)] ? TOWN_LEVELS[townLvl(T)].name : 'Town'}</span><small>${fmt(weeklyTax(T))} tax a week · worth ${fmt(townValue(T))}</small></div>`).join('')}</div>`
      : ''}
    <div class="row"><button id="cardclose">Close (Tab)</button></div>`;
  previewMount();
  el.querySelectorAll('[data-stat]').forEach((b) => { b.onclick = () => spendPoint(b.dataset.stat, +b.dataset.n || 1); });
    el.querySelectorAll('[data-perkpick]').forEach((b) => { b.onclick = () => openPerkPick(); });
  $('cardclose').onclick = closeSheet;
}
// stat points, weapon, gathering skills and the rich list (this used to be its own Hero sheet)
function heroStatsHtml() {
  const free = freePoints();
  const effect = statEffect();
  return `<h4 class="sub">Stats ${free > 0 ? `<small><b>${free} point${free > 1 ? 's' : ''} to spend</b></small>` : ''}</h4>
      <div class="stats">${Object.entries(STATS).map(([k, [nm, ic]]) => `<div class="stat"><img src="${ICONS[ic]}" alt=""><span class="nm">${nm}</span><span class="lv">${stat(k)}</span><small>${effect[k]}</small>${free > 0 ? plusBtns(k, nm, free) : ''}</div>`).join('')}</div>
      <p class="hint">You get ${FREE_PER_LEVEL * 2} more points each level (and +2 to every stat). Master Orrin in Jerry Village resets them for coins.</p>
      ${perksHtml()}
      <h4 class="sub">Weapon mastery</h4><div class="stats">${Object.entries(MASTERY).map(([t, nm]) => { const l = masteryLv(t), k = (S.mastery || {})[t] || 0, next = l < 10 ? 8 * (l + 1) ** 2 : 0; return `<div class="stat"><img src="${mIcon(t)}" alt=""><span class="nm">${nm}</span><span class="lv">${l}</span><small>${l ? `+${(l * 1.5).toFixed(1).replace(/\.0$/, '')}% damage · ` : ''}${next ? `${fmt(k)} / ${fmt(next)} monsters` : 'Mastered!'}</small></div>`; }).join('')}</div>
      <p class="hint">Beat monsters with a kind of weapon to master it, up to +15% damage.</p>
      <h4 class="sub">Monster journal <small>${Object.keys(S.journal || {}).length} kinds beaten</small></h4>${Object.keys(S.journal || {}).length ? `<div class="journal">${Object.entries(S.journal).sort((a, b) => b[1] - a[1]).map(([t, n]) => { const tr = journalTier(t), nx = JOURNAL_AT[tr]; return `<div class="jrow"><b>${esc((ENEMY_TYPES[t] || { name: t }).name)}</b><span class="jstars">${'★'.repeat(tr)}${'☆'.repeat(3 - tr)}</span><small>${fmt(n)}${nx ? ` / ${fmt(nx)}` : ''}</small></div>`; }).join('')}</div>` : ''}
      <p class="hint">Beat 25, 100 and 500 of a kind of monster to become its Hunter: +3% damage against it per star, plus a reward.</p>
      <h4 class="sub">Gathering</h4><div class="skills">${SKILLS.filter(([k]) => k !== 'crafting').map(([k, nm]) => {
      const l = lvl(k), c0 = XPT[l], n0 = XPT[Math.min(99, l + 1)];
      const pc = l >= 99 ? 100 : ((S.xp[k] - c0) / (n0 - c0)) * 100;
      return `<div class="skill" title="${Math.floor(S.xp[k])} XP"><img src="${ICONS[k]}" alt=""><span class="nm">${nm}</span><span class="lv">${l}</span><div class="xp"><i style="width:${pc}%"></i></div></div>`;
    }).join('')}</div>${worthHtml()}`;
}
function townValue(T) {
  let v = 1000 * T.stars + weeklyTax(T) * 2;
  for (let l = 1; l <= townLvl(T); l++) v += upgradeCost(T, l);
  return v;
}
const fmt = (n) => Math.round(n).toLocaleString('en-GB');
const gameDay = () => Math.floor(S.gameDays || 0) + 1;
const dayOfWeek = () => (Math.floor(S.gameDays || 0) % WEEK_DAYS) + 1;
function untilTax() { const d = WEEK_DAYS - ((S.gameDays || 0) % WEEK_DAYS); return d; }
function daysText(d) {
  const hrs = Math.max(1, Math.round(d * 24)), dd = Math.floor(hrs / 24), hh = hrs % 24;
  return [dd ? `${dd} day${dd === 1 ? '' : 's'}` : '', hh ? `${hh} hour${hh === 1 ? '' : 's'}` : ''].filter(Boolean).join(' ');
}

// the town sign: a painted board at the gate saying who runs the place and what it is worth
function signTexture(T) {
  const c = T.signCanvas || (T.signCanvas = document.createElement('canvas')); c.width = 512; c.height = 256;
  const g = c.getContext('2d');
  g.fillStyle = '#7a4a26'; g.fillRect(0, 0, 512, 256);
  g.fillStyle = '#f6e2b8'; g.fillRect(14, 14, 484, 228);
  g.strokeStyle = '#4a2a17'; g.lineWidth = 6; g.strokeRect(14, 14, 484, 228);
  g.textAlign = 'center'; g.fillStyle = '#4a2a17';
  g.font = '800 54px Fredoka, Trebuchet MS, sans-serif'; g.fillText(T.name, 256, 78);
  g.font = '700 30px Fredoka, Trebuchet MS, sans-serif'; g.fillStyle = '#c8901c'; g.fillText(stars(T.stars), 256, 116);
  g.fillStyle = '#4a2a17'; g.font = '700 34px Fredoka, Trebuchet MS, sans-serif';
  if (townFree(T.id)) { g.fillText(`Mayor: ${mayorName(T)}`, 256, 166); g.fillText(`Worth ${fmt(townValue(T))} coins`, 256, 212); }
  else { g.fillStyle = '#a8243a'; g.fillText('Held by monsters!', 256, 166); g.font = '600 26px Fredoka, Trebuchet MS, sans-serif'; g.fillText('Beat the tyrant to become mayor', 256, 208); }
  if (T.signTex) T.signTex.needsUpdate = true;
  return c;
}
function buildTownSign(T) {
  const a0 = townFacing(T), x = T.x + Math.cos(a0) * 9.5, z = T.z + Math.sin(a0) * 9.5;
  const g = new THREE.Group(); g.position.set(x, 0, z); g.rotation.y = Math.atan2(Math.cos(a0), Math.sin(a0));
  const wood = toon('#7a4a26');
  for (const sx of [-1.25, 1.25]) { const p = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.14, 2.6, 8)); p.position.set(sx, 1.3, 0); registerMesh(p, wood); p.castShadow = true; g.add(p); }
  T.signTex = new THREE.CanvasTexture(signTexture(T)); T.signTex.colorSpace = THREE.SRGBColorSpace; T.signTex.anisotropy = 4;
  const face = new THREE.MeshBasicMaterial({ map: T.signTex });
  // the back of the board shows the same words, so it reads from either side of the road
  // v93: a box's back face already reads the right way round, so the old flip made the back read in mirror writing
  const back = face;
  const board = new THREE.Mesh(new THREE.BoxGeometry(3.2, 1.6, 0.14));
  registerMesh(board, { std: [wood.std, wood.std, wood.std, wood.std, face, back], toon: [wood.toon, wood.toon, wood.toon, wood.toon, face, back] });
  board.position.y = 2.1; board.castShadow = true; g.add(board);
  scene.add(g); colliders.push({ x, z, r: 0.6 });
}
function refreshSign(T) { if (T.signTex) signTexture(T); }

// what each upgrade adds to the town, so you can see it from the road
function townExtras(T, lvl) {
  T.extras = T.extras || {};
  if (T.extras[lvl]) return;
  const a0 = townFacing(T), at = (a, r) => [T.x + Math.cos(a) * r, T.z + Math.sin(a) * r], objs = [];
  const put = (name, a, r, s, opt) => { const [x, z] = at(a, r); const o = place(name, x, z, s, Math.atan2(T.x - x, T.z - z), opt); if (o) objs.push(o); };
  if (lvl === 1) {
    for (const [da, col] of [[2.3, '#e8743a'], [-2.3, '#3a8fe8']]) { const [x, z] = at(a0 + da, 7.6); const t = tentAt(x, z, Math.atan2(T.x - x, T.z - z), col); if (t) objs.push(t); }
    put('crate_A_big', a0 + 2.75, 8.4, S_PROP); put('barrel', a0 - 2.75, 8.4, S_PROP); put('sack', a0 + 1.95, 8.6, S_PROP, { collide: false });
  } else if (lvl === 2) {
    put('building_tower_A_red', a0 + Math.PI, 17.5, S_BUILD * 0.9);
    put('building_grain', a0 + Math.PI + 0.75, 17.5, S_BUILD * 0.8);
    put('flag_blue', a0 + 0.55, 10.5, S_PROP * 1.6, { collide: false }); put('flag_blue', a0 - 0.55, 10.5, S_PROP * 1.6, { collide: false });
  } else if (lvl === 3) {
    const [x, z] = at(a0 + Math.PI, 6.2), g = new THREE.Group(); g.position.set(x, 0, z);
    const stone = toon('#d8d0c0'), gold = toon('#ffd23f', { emissive: '#7a5a00', emissiveIntensity: 0.25 });
    const basin = new THREE.Mesh(new THREE.CylinderGeometry(2.1, 2.3, 0.7, 24)); basin.position.y = 0.35; registerMesh(basin, stone); basin.castShadow = true; g.add(basin);
    const water = new THREE.Mesh(new THREE.CylinderGeometry(1.85, 1.85, 0.1, 24), new THREE.MeshBasicMaterial({ color: '#7fd0ff' })); water.position.y = 0.66; g.add(water);
    const ped = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.6, 1.4, 12)); ped.position.y = 1.3; registerMesh(ped, stone); g.add(ped);
    const body = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.5, 1.1, 12)); body.position.y = 2.55; registerMesh(body, gold); body.castShadow = true; g.add(body);
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.5, 16, 12)); head.position.y = 3.45; registerMesh(head, gold); head.castShadow = true; g.add(head);
    const sword = new THREE.Mesh(new THREE.BoxGeometry(0.12, 1.4, 0.12)); sword.position.set(0.55, 3.2, 0); sword.rotation.z = -0.3; registerMesh(sword, gold); g.add(sword);
    scene.add(g); objs.push(g); colliders.push({ x, z, r: 2.2 });
    T.fountain = { x, z };
  }
  T.extras[lvl] = objs;
}
function buildSite(T, on) {
  if (T.site) { T.site.forEach((o) => scene.remove(o)); T.site = null; }
  if (!on) return;
  const b = townBuild(T), a0 = townFacing(T), a = b.lvl === 1 ? a0 + 2.3 : b.lvl === 2 ? a0 + Math.PI : a0 + Math.PI;
  const r = b.lvl === 2 ? 15.5 : 7, x = T.x + Math.cos(a) * r, z = T.z + Math.sin(a) * r;
  T.site = [place('resource_lumber', x, z, S_PROP, 0.4, { collide: false }), place('resource_stone', x + 1.6, z + 0.8, S_PROP, 1.1, { collide: false }), place('wheelbarrow', x - 1.4, z + 1.1, S_PROP, 2.2, { collide: false })].filter(Boolean);
  T.siteAt = { x, z };
}
function applyTownLooks(T) {
  for (let l = 1; l <= townLvl(T); l++) townExtras(T, l);
  buildSite(T, !!townBuild(T));
  refreshSign(T);
}

// taxes and builds both run on in-game time, so they only move while you play
let mayorCheckAt = 0;
function mayorTick() {
  if (!player || now < mayorCheckAt) return;
  mayorCheckAt = now + 1;
  const week = Math.floor((S.gameDays || 0) / WEEK_DAYS);
  if (S.taxWeek === undefined) S.taxWeek = week;
  if (week > S.taxWeek) {
    const weeks = week - S.taxWeek; S.taxWeek = week;
    const mine = TOWNS.filter((T) => townMine(T.id));
    if (mine.length) {
      const amount = weeks * mine.reduce((a, T) => a + weeklyTax(T), 0);
      S.bank = (S.bank || 0) + amount; sfx('jackpot');
      toast(`Tax day! ${mine.map((T) => T.name).join(' and ')} paid ${fmt(amount)} coins into your bank.`, ICONS.coins, true);
      refreshUI(); save();
    }
  }
  for (const T of TOWNS) {
    const b = townBuild(T);
    if (b && S.gameDays >= b.done) {
      S.townLvl = { ...(S.townLvl || {}), [T.id]: b.lvl }; delete S.townBuild[T.id];
      buildSite(T, false); townExtras(T, b.lvl); refreshSign(T);
      if (net.on && townMine(T.id)) setTown(T.id, { mayor_id: net.user.id, mayor_name: heroName(), lvl: b.lvl });
      burst(new THREE.Vector3(T.x, 4, T.z), '#ffe07a', 70, 7, 1.6); sfx('win');
      toast(`${T.name} is now a ${TOWN_LEVELS[b.lvl].name}! Weekly taxes rise to ${fmt(weeklyTax(T))} coins.`, ICONS.coins, true);
      save();
    } else if (b && T.siteAt && where === 'out' && rng() < 0.5 && Math.hypot(player.pos.x - T.x, player.pos.z - T.z) < 40) burst(new THREE.Vector3(T.siteAt.x, 0.6, T.siteAt.z), '#e8d8b0', 8, 2.5);
  }
}

// The town clerk runs the Mayor's office: taxes, upgrades and the Dark Omen.
function openMayor(npc) {
  talking = npc;
  const T0 = TOWNS.find((t) => t.id === npc.clerk), r = remoteMayor(T0.id);
  if (r) {
    const dd = $('dialog'), omen0 = (S.inv.dark_omen || 0) > 0;
    dd.innerHTML = `<h3>${T0.name} town hall</h3><p>Welcome, traveller! Our town is run by Mayor ${r.mayor_name || 'a friend'}. Taxes go to them every game week.</p>
      <div class="mayorgrid"><div><small>Mayor</small><b>${r.mayor_name || '?'}</b></div><div><small>Town</small><b>${TOWN_LEVELS[r.lvl || 0].name}</b></div><div><small>Weekly taxes</small><b>${fmt(weeklyTax(T0))}</b></div><div><small>Town worth</small><b>${fmt(townValue(T0))}</b></div></div>
      <p class="mnote">${omen0 ? 'You carry a Dark Omen. Use it here and the monsters return. Beat their tyrant and the town is yours.' : 'Want this town? Find a Dark Omen (bosses drop them), bring it here, then beat the monsters it releases.'}</p>
      <div class="row wrap">${omen0 ? '<button id="m-omen" class="danger">Use a Dark Omen here</button>' : ''}<button id="m-bye">Goodbye</button></div>`;
    if ($('m-omen')) $('m-omen').onclick = () => {
      const btn = $('m-omen');
      if (!btn.dataset.sure) { btn.dataset.sure = '1'; btn.textContent = `Are you sure? ${r.mayor_name || 'They'} will lose the town. Tap again.`; return; }
      S.inv.dark_omen--; closeDialog(); darkOmen(T0);
    };
    $('m-bye').onclick = closeDialog;
    showDialog(dd); npc.actor.face(player.pos.x, player.pos.z);
    return;
  }
  const T = T0, d = $('dialog'), lvl = townLvl(T), b = townBuild(T), next = TOWN_LEVELS[lvl + 1];
  const omen = (S.inv.dark_omen || 0) > 0;
  let up = '';
  if (b) up = `<div class="mayorbuild"><b>Building: ${TOWN_LEVELS[b.lvl].name}</b><div class="bar"><i style="width:${Math.round(100 * (1 - (b.done - S.gameDays) / TOWN_LEVELS[b.lvl].days))}%"></i></div><small>Ready in ${daysText(Math.max(0, b.done - S.gameDays))} of game time</small></div>`;
  else if (next) up = `<button id="m-up" class="primary" ${S.coins + (S.bank || 0) < upgradeCost(T, lvl + 1) ? 'disabled' : ''}>Build ${next.what}: ${fmt(upgradeCost(T, lvl + 1))} coins</button><small class="mnote">Takes ${daysText(next.days)} of game time. Taxes go up to ${fmt(Math.round(400 * T.stars * (1 + 0.75 * (lvl + 1))))} a week. Paid from your pocket first, then your bank.</small>`;
  else up = '<p class="mnote">This is as grand as a town gets. Splendid work, Mayor!</p>';
  d.innerHTML = `<h3>${T.name} town hall</h3><p>Good day, Mayor ${mayorName(T)}! ${lvl ? `The citizens love the new ${TOWN_LEVELS[lvl].name.toLowerCase()}.` : 'The citizens are so happy to be free.'}</p>
    <div class="mayorgrid"><div><small>Town</small><b>${TOWN_LEVELS[lvl].name}</b></div><div><small>Weekly taxes</small><b>${fmt(weeklyTax(T))}</b></div><div><small>Town worth</small><b>${fmt(townValue(T))}</b></div><div><small>Next tax day</small><b>${daysText(untilTax())}</b></div></div>
    ${up}
    <div class="row wrap">${omen ? '<button id="m-omen" class="danger">Use a Dark Omen here</button>' : ''}<button id="m-bye">Goodbye</button></div>`;
  if ($('m-up')) $('m-up').onclick = () => {
    const cost = upgradeCost(T, lvl + 1); let left = cost;
    const fromPocket = Math.min(S.coins, left); S.coins -= fromPocket; left -= fromPocket; S.bank -= left;
    S.townBuild = { ...(S.townBuild || {}), [T.id]: { lvl: lvl + 1, done: (S.gameDays || 0) + TOWN_LEVELS[lvl + 1].days } };
    buildSite(T, true); sfx('coin'); toast(`The builders get to work on ${T.name}!`, ICONS.hammer); refreshUI(); save(); openMayor(npc);
  };
  if ($('m-omen')) $('m-omen').onclick = () => {
    const btn = $('m-omen');
    if (!btn.dataset.sure) { btn.dataset.sure = '1'; btn.textContent = 'Are you sure? Monsters will take the town back. Tap again.'; return; }
    S.inv.dark_omen--; closeDialog(); darkOmen(T);
  };
  $('m-bye').onclick = closeDialog;
  showDialog(d);
  npc.actor.face(player.pos.x, player.pos.z);
}
// A Dark Omen calls the monsters back. The town loses its mayor (the buildings stay), and whoever
// beats the tyrant again becomes the new mayor. With friends online, this is how you steal a town.
function darkOmen(T, remote = false) {
  if (S.towns) delete S.towns[T.id];
  if (S.townBuild) delete S.townBuild[T.id];
  if (!remote && net.on) setTown(T.id, { mayor_id: null, mayor_name: null, lvl: townLvl(T) });
  T.flagRed.visible = true; T.flagBlue.visible = false;
  for (const o of T.junk) o.visible = true;
  for (const o of T.homely) o.visible = false;
  for (const n of T.folk || []) { n.inside = 'gone'; n.actor.root.visible = false; }
  for (const e of enemies) {
    if (e.T.town !== T.id) continue;
    e.hp = e.T.hp; e.state = 'rising'; e.introAt = 0;
    reassemble(e);
    later(0.3, () => { const ok = e.play('Spawn_Ground_Skeletons', { once: true, clamp: true, onFinish: () => { e.state = 'idle'; e.play('Idle'); } }); if (!ok) { e.state = 'idle'; e.play('Idle'); } });
  }
  burst(new THREE.Vector3(T.x, 3, T.z), '#8a3ad8', 120, 9, 1.8);
  if (remote) { refreshSign(T); return; }
  sfx('slam');
  toast(`The Dark Omen cracks open! Monsters pour back into ${T.name}. Beat the tyrant to claim it.`, ICONS.dark_omen, true);
  refreshSign(T); refreshUI(); save();
}

// ---------- net worth ----------
function itemsValue() { let v = 0; for (const [k, n] of Object.entries(S.inv || {})) v += (SELL[k] || 0) * n; return v; }
function netWorth() {
  const towns = TOWNS.filter((T) => townMine(T.id)).reduce((a, T) => a + townValue(T), 0);
  return { coins: S.coins, bank: S.bank || 0, items: itemsValue(), towns, total: S.coins + (S.bank || 0) + itemsValue() + towns };
}
let richAsked = 0;
// Online, the list shows real players. Offline, you race the valley's other adventurers. They get richer as the days go by.
const RIVAL_WORTH = [['Sir Percival Pompington', 2400, 420], ['Big Gus', 900, 160], ['Saffy Quickshot', 650, 190], ['Sir Bramble', 800, 140], ['Nyx', 500, 230]];
function richList() {
  if (net.on) {
    if (!richAsked || performance.now() - richAsked > 30000) { richAsked = performance.now(); refreshBoard().then(() => { if (!$('sheet').hidden && sheetMode === 'card') renderSheet(); }); }
    const rows = (net.board || []).map((r) => ({ name: r.name, worth: Number(r.net_worth) }));
    if (!rows.some((r) => r.name === heroName())) rows.push({ name: heroName(), worth: netWorth().total });
    for (const r of rows) if (r.name === heroName()) { r.me = true; r.worth = netWorth().total; }
    return rows.sort((a, b) => b.worth - a.worth).slice(0, 20);
  }
  const d = S.gameDays || 0;
  const rows = RIVAL_WORTH.map(([n, base, per]) => ({ name: n, worth: Math.round(base + per * d) }));
  rows.push({ name: heroName(), worth: netWorth().total, me: true });
  return rows.sort((a, b) => b.worth - a.worth);
}
function worthHtml() {
  const w = netWorth(), list = richList();
  return `<h4>Net worth <small>${fmt(w.total)} coins</small></h4>
    <div class="worthgrid"><span>Pocket <b>${fmt(w.coins)}</b></span><span>Bank <b>${fmt(w.bank)}</b></span><span>Items <b>${fmt(w.items)}</b></span><span>Towns <b>${fmt(w.towns)}</b></span></div>
    <h4>Richest in the kingdom</h4><ol class="richlist">${list.map((r) => `<li class="${r.me ? 'me' : ''}"><span>${r.name}</span><b>${fmt(r.worth)}</b></li>`).join('')}</ol>
    <p class="hint">${net.on ? 'Every player in JerryQuest, richest first.' : 'Play online to race your friends on this list.'}</p>`;
}


// ---------- smith upgrades ----------
// Any smith can upgrade ANY weapon, shield or armour you own from +1 to +10, using iron ore and coins.
// Each step adds 8% to its stats (armour also gets +0.5 Defense a step, so even a cloth tunic improves).
// Costs rise each step and with the gear's chapter tier. It never fails, and you see the change first.
const PLUS_MAX = 10, PLUS_STEP = 0.08;
const plusOf = (k) => (S.plus && S.plus[k]) || 0;
const plusMult = (k) => 1 + PLUS_STEP * plusOf(k);
const plusName = (k) => `${GEAR[k].name}${plusOf(k) ? ` +${plusOf(k)}` : ''}`;
function upDmg(k, p) { return Math.round(WEAPONS[k].dmg * (1 + PLUS_STEP * p) * 10) / 10; }
function upDef(k, p) { return Math.round((ARMOUR[k].def * (1 + PLUS_STEP * p) + 0.5 * p) * 10) / 10; }
function gearUpCost(k) {
  const n = plusOf(k) + 1, g = GEAR[k], base = g.price || (g.unique ? 600 : 120), tier = g.tier || 1;
  return { coins: Math.round(base * 0.2 * n + 30 * n * n), ore: 'iron_ore', count: Math.round((2 + 2 * n) * (1 + (tier - 1) * 0.75)) };
}
function upStat(k, p) {
  return WEAPONS[k] ? ['Damage', upDmg(k, p)] : ['Defense', upDef(k, p)];
}
function openUpgrade(npc) {
  talking = npc;
  const d = $('dialog');
  const eq = ['weapon', 'shield', 'armour'].map((sl) => S.equip[sl]).filter((k) => GEAR[k]);
  const all = [...eq, ...S.owned.filter((k) => (WEAPONS[k] || (ARMOUR[k] && ARMOUR[k].slot !== 'gadget')) && !eq.includes(k))];
  const rows = all.map((k) => {
    const g = GEAR[k], p = plusOf(k), worn = eq.includes(k) ? ' <small class="worn">equipped</small>' : '';
    const [lab, now] = upStat(k, p);
    if (p >= PLUS_MAX) return `<div class="upg"><img src="${gearIcon(g)}" alt=""><b>${plusName(k)}${worn}</b><span>${lab} ${now}. Fully upgraded!</span><em>Max</em></div>`;
    const c = gearUpCost(k), have = S.inv[c.ore] || 0, ok = S.coins >= c.coins && have >= c.count, nxt = upStat(k, p + 1)[1];
    return `<button class="upg" data-up="${k}" ${ok ? '' : 'disabled'}><img src="${gearIcon(g)}" alt=""><b>${plusName(k)} → +${p + 1}${worn}</b><span>${lab} ${now} → <strong class="upnew">${nxt}</strong> · ${c.count} iron ore (have ${have}) · ${fmt(c.coins)} coins</span><em>${ok ? 'Upgrade' : have < c.count ? 'Need iron' : 'Need coins'}</em></button>`;
  }).join('');
  d.innerHTML = `<h3>${npc.name}</h3><p>Bring me iron ore and coin and I'll hammer any of your gear stronger, all the way to +10. My hammer never slips, I promise!</p>
    <div class="upgs">${rows}</div><p class="hint">Mine iron ore from iron rocks (Mining 6). Better gear and higher upgrades need more iron.</p>
    <div class="row"><button id="ubk">Back to the shop</button><button id="ubye">Goodbye</button></div>`;
  d.querySelectorAll('[data-up]').forEach((b) => { b.onclick = () => {
    const k = b.dataset.up, c = gearUpCost(k);
    if (S.coins < c.coins || (S.inv[c.ore] || 0) < c.count || plusOf(k) >= PLUS_MAX) return;
    S.coins -= c.coins; takeItem(c.ore, c.count);
    S.plus = { ...(S.plus || {}), [k]: plusOf(k) + 1 };
    sfx('slam'); later(0.25, () => sfx('win'));
    npc.actor.play('2H_Melee_Attack_Chop', { once: true, onFinish: () => npcIdle(npc) });
    burst(player.pos.clone().setY(1.6), '#ffd84a', 40, 5, 1.3);
    toast(`Clang! Your ${plusName(k)} is ready.`, gearIcon(GEAR[k]), true);
    equipGear(); buildGearBar(); refreshUI(); save(); openUpgrade(npc);
  }; });
  $('ubk').onclick = () => openWeaponShop(npc);
  $('ubye').onclick = closeDialog;
  showDialog(d);
}

// ---------- the request board ----------
// Pip pins up three orders every game day: gather, fish or hunt. Each pays coins and XP,
// and finishing all three in one day spins the prize wheel.
const ORDER_POOL = [
  { k: 'logs', n: 8, say: 'Firewood for the tavern', skill: 'woodcutting' },
  { k: 'oak_logs', n: 5, say: 'Oak planks for a new bridge', skill: 'woodcutting' },
  { k: 'copper_ore', n: 6, say: 'Copper for the smithy', skill: 'mining' },
  { k: 'iron_ore', n: 4, say: 'Iron for the castle gates', skill: 'mining' },
  { k: 'shrimp', n: 6, say: 'Shrimp for Marta\'s pies', skill: 'fishing' },
  { k: 'trout', n: 4, say: 'Trout for the royal supper', skill: 'fishing' },
  { k: 'kills', n: 10, say: 'Clear skeletons off the roads', skill: 'hero' },
  { k: 'bones', n: 8, say: 'Bones for Fenwick\'s potions', skill: 'hero' },
  { k: 'champs', n: 1, say: 'Hunt down a gold Champion', skill: 'hero', coins: 400, xp: 900 },
  { k: 'champs', n: 3, say: 'Champion bounty: three of them!', skill: 'hero', coins: 1500, xp: 3000 },
];
function boardToday() {
  const day = Math.floor(S.gameDays || 0);
  if (!S.board || S.board.day !== day) {
    let h = (day + 7) * 2654435761 >>> 0; const pick = [];
    const pool = [...ORDER_POOL.keys()];
    while (pick.length < 3) { h = (h * 1103515245 + 12345) >>> 0; const i = pool.splice(h % pool.length, 1)[0]; pick.push(i); }
    S.board = { day, orders: pick, done: [], kills: 0, bonus: false };
  }
  return S.board;
}
const orderReward = (o) => (o.coins ? { coins: o.coins, xp: o.xp } : { coins: 20 * o.n + 40, xp: o.skill === 'hero' ? 300 : 40 * o.n });
const orderHave = (o, b) => (o.k === 'kills' ? b.kills : o.k === 'champs' ? b.champs || 0 : S.inv[o.k] || 0);
function openBoard(npc) {
  talking = npc;
  const b = boardToday(), d = $('dialog');
  const rows = b.orders.map((i) => {
    const o = ORDER_POOL[i], r = orderReward(o), done = b.done.includes(i), have = Math.min(orderHave(o, b), o.n);
    const what = o.k === 'kills' ? `Defeat ${o.n} monsters` : o.k === 'champs' ? `Beat ${o.n} Champion${o.n > 1 ? 's' : ''} (gold dots on your map)` : `${o.n} ${ITEMS[o.k].toLowerCase()}`;
    return `<button class="order ${done ? 'done' : ''}" data-ord="${i}" ${done || have < o.n ? 'disabled' : ''}><b>${o.say}</b><span>${what} · ${done ? 'Done!' : `${have} / ${o.n}`}</span><em>${fmt(r.coins)} coins, ${r.xp} ${o.skill === 'hero' ? 'hero' : SKILL_NAME[o.skill]} XP</em></button>`;
  }).join('');
  d.innerHTML = `<h3>${npc.name}</h3><p>Fresh requests every game day! Finish all three for a spin of the prize wheel.</p>
    <div class="orders">${rows}</div><p class="hint">New requests in ${daysText(Math.ceil(S.gameDays || 0.0001) - (S.gameDays || 0) || 1)}. ${b.bonus ? 'You already won today\'s prize!' : `${b.done.length} of 3 done today.`}</p>
    <div class="row"><button id="bbye">Goodbye</button></div>`;
  d.querySelectorAll('[data-ord]').forEach((btn) => { btn.onclick = () => {
    const i = +btn.dataset.ord, o = ORDER_POOL[i], r = orderReward(o);
    if (b.done.includes(i) || orderHave(o, b) < o.n) return;
    if (o.k !== 'kills' && o.k !== 'champs') takeItem(o.k, o.n);
    b.done.push(i); S.coins += r.coins;
    if (o.skill === 'hero') giveHeroXp(r.xp); else giveXp(o.skill, r.xp);
    sfx('coin'); toast(`Request done: ${o.say}! +${fmt(r.coins)} coins`, ICONS.coins);
    refreshUI(); save();
    if (b.done.length === 3 && !b.bonus) { b.bonus = true; save(); closeDialog(); later(0.6, () => spinWheel('All three requests done!')); return; }
    openBoard(npc);
  }; });
  $('bbye').onclick = closeDialog;
  showDialog(d);
}

// ---------- letters from the Dark King ----------
// After each big boss, a nervous bat called Flapsworth flaps in with a letter.
const LETTERS = {
  boss_gagron: 'Dear Hero,\n\nYou have beaten my dragon. I was not fond of him anyway. He kept setting my curtains on fire.\n\nEnjoy your little shard. You will need a great many more.',
  boss_crusher: 'Dear Hero,\n\nBonecrusher\'s mother has written to me to complain. She says you were rude. I agree.\n\nStop collecting my shards at once.',
  boss_gloom: 'Dear Hero,\n\nHarold was my biggest helper. In every sense. He is now crying in a VERY large cupboard.\n\nThis is all your fault.',
  boss_rattle: 'Dear Hero,\n\nSo you have all four shards. How lovely for you.\n\nAsk your King what is missing from the middle of his precious Heartstone. Ask him who was in the throne room that night.',
  st_socket: 'Dear Hero,\n\nLooking for something? It is quite safe with me. Someone very close to your King was kind enough to hand it over.\n\nGo north if you like. It is cold there. I hope you did not pack a scarf.',
  boss_goon: 'Dear Hero,\n\nGoonshoe has written to complain that YOU cured his nose and now he can smell the bog. He says it is the worst day of his life.\n\nHa. Serves you both right.',
  boss_mire: 'Dear Hero,\n\nMother Mire tells me you were very rude to her. She also tells me I owe her one youth potion. I do not.\n\nPlease stop beating my helpers. Good help is so hard to find.',
  boss_gobbler: 'Dear Hero,\n\nYou made my Gobbler cough up its supper. Disgusting. Also, well done.\n\nThe stone has split, has it not? Touch the dark half. I did, long ago. It is ever so nice.',
  boss_pomp: 'Dear Hero,\n\nPompington was supposed to be my shiniest helper. Instead he is polishing POTS.\n\nI am giving his battle-suit to someone more competent. Possibly a goat.',
  boss_colossus: 'Dear Hero,\n\nYou broke my Colossus. It took nine hundred years to build and you broke it in an afternoon.\n\nNo matter. Look up.',
  st_castle: 'Dear Hero,\n\nDo you like my castle? It floats. Yours does not. I win.\n\nI was a hero once, you know. I chose the dark half, just like you might. Come up and visit. I will put the kettle on.',
  path_vamp_recruit: 'Dear Hero,\n\nWelcome to the desert, my dark little friend! Here is my offer: join me, and I will give you a castle of your very own. With a moat.\n\nThink about it. No rush. Actually, a little rush.',
  vision_angel: 'Your halo hums, and for a moment you see a vision: a young man in shining armour, long ago, standing before the Heartstone. He reaches for the dark half. His hand trembles.\n\nA voice like warm bells whispers: "He was not born wicked. Remember that, when you meet him."',
  path_vampire: 'Dear Hero,\n\nI felt you take the dark half. Welcome, welcome! We are going to get along SPLENDIDLY.\n\nWhen you reach the desert, think about whose side you would rather be on. I have biscuits.',
  boss_frost: 'Dear Hero,\n\nYou beat the Queen. Splendid! Without her silly snow in the way, my magic flows north like warm soup.\n\nThank you so much for your help.',
};
function queueLetter(id) {
  S.letters = S.letters || {};
  if (!LETTERS[id] || S.letters[id]) return;
  S.letters[id] = 1; S.letterQueue = [...(S.letterQueue || []), id]; save();
}
let letterAt = 0;
let letterOpen = null, lastBossKill = -99;
// a boss scene that starts while a letter is open puts the letter back in the queue to show afterwards
function requeueLetter() { if (letterOpen && !$('dialog').hidden) { S.letterQueue = [letterOpen, ...(S.letterQueue || [])]; letterAt = now + 3; } letterOpen = null; }
function letterTick() {
  if (!player || now < letterAt || !(S.letterQueue || []).length) return;
  letterAt = now + 1;
  if (uiLock() || !$('dialog').hidden || !$('sheet').hidden || pomp || player.dead || (camMoment && camMoment.t < camMoment.dur)) return;
  if (enemies.some((e) => e.T.boss && e.hp > 0 && (e.state === 'chase' || e.state === 'slam'))) return;
  if (bossIntro || now - lastBossKill < 6) return;
  const id = S.letterQueue.shift(); save();
  // Flapsworth swoops down beside you
  sfx('whoosh'); burst(player.pos.clone().setY(3), '#5a3a7a', 30, 5, 1);
  const d = $('dialog');
  const vision = id.startsWith('vision_');
  d.innerHTML = vision ? '<h3>A vision of light</h3><p class="via">Your halo glows warm and bright.</p><div class="letter"></div><div class="row"><button id="lbye" class="primary" data-e="1">Remember it</button></div>'
    : `<h3>A letter from ${DARK_KING}</h3><p class="via">Delivered by Flapsworth the bat, who is shaking a little.</p><div class="letter"></div><div class="row"><button id="lbye" class="primary" data-e="1">Fold it away</button></div>`;
  d.querySelector('.letter').textContent = vision ? LETTERS[id] : `${LETTERS[id]}\n\nYours menacingly,\n${DARK_KING}`;
  $('lbye').onclick = () => { letterOpen = null; closeDialog(); };
  letterOpen = id; showDialog(d);
}

// ---------- Gagron, reformed ----------
// When his shard pops out, the dark magic leaves with it. Gagron shrinks to a much nicer (still grumpy)
// little dragon and moves to the village, by the well.
let gagronFriend = null;
function makeGagronFriend() {
  if (gagronFriend || !S.gagronFree) return;
  const a = new Actor(G.dragon, { scale: 0.62 });
  a.alias = { Idle: 'Flying_Idle', Cheer: 'Yes', Interact: 'Yes' };
  // v89 (Callum: he cluttered the spawn): Gagron now guards his old cave mouth and shares his hoard once a day
  const x = CAVE.x + 5, z = CAVE.z + 7.5;
  a.root.position.set(x, 0, z); a.face(x - 3, z + 8); a.play('Idle');
  addInk(a.root);
  const m = markerSprite(); m.position.set(x, 3.4, z); scene.add(m);
  colliders.push({ x, z, r: 1.2 });
  gagronFriend = { id: 'gagron_pal', name: 'Gagron (much nicer now)', actor: a, marker: m, reach: 3.6, accent: '#e8743a',
    lines: ['Hmph. Yes, it is me. That shard made me grumpy. Well, grumpier.', 'Fenwick says I am "reformed". I still think I am handsome.', 'If you see the one who threw that shard into my cave, I would like a word. A fiery word.', 'Do not call me hideous. Call me Gagron the Mildly Toasty.'] };
  npcs.push(gagronFriend);
}

window.__jq = { ogChars, get ogLook() { return ogLook; }, toggleFriends, friendAdd, toggleEmotes, doEmote, EMOTES, darkBladeModel, sbSet, sbSpec, get sbG() { return sbG; }, openPerkPick, openAlloc, perksDue, defBlock, magBlock, magDiv, perkOn, statEffect, gapIn, gapOut, dogMe, dogSet, get dogOn() { return dogOn; }, journalTier, petLv, bossFirstWin, SPELL_FX, adminHuman, humanSet, get humanOn() { return humanOn; }, helpedUp, dailyGift, masteryLv, reviveTick, affixFx, partySet, get streak() { return streak; }, get together() { return together; }, dragonAttack, dodgedFx, popLoot, toast, wolfSet, get wolfOn() { return wolfOn; }, set wolfOn(v) { wolfOn = v; }, mobNet, netHeroesTick, esNet, enemyAttackNet, hzNet, bfxNet, pickTarget, heroesNear, get hazards() { return hazards; }, get netDrive() { return netDrive; }, shrinkMe, showStoryIntro, hurtPlayer, koSitOut, wakeUp, showLook, removeThing, giveThing, COS, ITEMS, GEAR, parseGive, chargedAttack, parseAmount, hitPeers, shotHitsPeer, showKeysNote, castSpell, learnSpell, spellCd, SPELLS, goonSneeze, goonDrips, goonFlop, setSlotBox, showSlots, get slotBox() { return slotBox; }, get guide() { return guide; }, bossNet, safeSpot, get PVP_LVL() { return PVP_LVL; }, goldNode, wbInfo, wbTick, get wb() { return wb; }, WB_SPOTS, tradeOpen, tradeNet, offerKey, get trade() { return trade; }, adv(s) { for (let t = 0; t < s; t += 0.05) { for (let i = timers.length - 1; i >= 0; i--) { timers[i].t -= 0.05; if (timers[i].t <= 0) { const f = timers[i].f; timers.splice(i, 1); f(); } } bossFxTick(0.05); } }, get party() { return party; }, BOSS_AI, PHASE_SETUP, get gulped() { return gulped; }, wriggle, toggleBigMap, spawnEnemy, openPathChoice, choosePath, startLanternNight, get lanterns() { return lanterns; }, duelOffer, duelPrize, onNet, chatCommand, canFight, openUpgrade, openBoard, boardToday, queueLetter, makeGagronFriend, net, peerActors, runeTick, bossFx, renderer, scene, openMayor, darkOmen, netWorth, liberateTown, setGolden, goldenCaught, pompArrive, get goldenE() { return goldenE; }, spinWheel, dayTick, get bossIntro() { return bossIntro; }, bossSkip, startBossScene, sailTo, regions, closeSheet, renderHotbar, crew, setCrewMode, TOWNS, liberateTown, chests, openChest, stopRoulette, enemies, startBossIntro, closeDialog, advanceDialog, dash, attackPress, craft, CRAFTS, openCreator, closeCreator, creator, rebuildHero, setZoom: (z) => { zoom = zoomGoal = z; }, hurtEnemy, goThrough, get where() { return where; }, INTERIORS, equipGear, spendPoint, giveHeroXp, heroLvl, stat, maxHp, defDiv, openWeaponShop, openKing, jump, eat, eatBest, openShop, swing, swingTarget, hitNode, projectiles, timers, get S() { return S; }, get player() { return player; }, enemies, nodes, npcs, startTask, doAction, giveXp, save, openSheet, openDialog };
window.addEventListener('error', (e) => { const m = $('loadmsg'); if (m) m.textContent = `Something went wrong: ${e.message}`; });
main().catch((err) => {
  console.error(err);
  const m = $('loadmsg'); if (m) m.textContent = `Something went wrong: ${err && err.message ? err.message : err}. Try reloading the page.`;
});
