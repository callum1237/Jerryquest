// JerryQuest online: accounts, cloud saves, seeing friends, shared towns and the global rich list.
// Everything here quietly does nothing when config.js has no Supabase keys (or the page can't reach them),
// so the game always works offline too.
import { ONLINE } from './config.js?v=1ed9d04299d1b80e34125557cae786f9a4cc866d';

export const net = {
  enabled: !!(ONLINE.url && ONLINE.key),
  configured: !!(ONLINE.url && ONLINE.key),
  on: false, // signed in and connected
  user: null, // { id, name }
  peers: new Map(), // id -> { name, lvl, look, where, x, z, ry, a, t, gx, gz }
  towns: new Map(), // id -> { mayor_id, mayor_name, lvl }
  board: null, // last rich list from the server
  onTowns: null, // called after each towns refresh
  onPeerGone: null,
  onChat: null,
  onNet: null, // called with (event, payload) for party, duel and other player-to-player messages // called with { id, name, text } for each chat message from another player
};
let sb = null, channel = null;
// never wait forever on the network while the loading screen is up
const within = (ms, p, what) => Promise.race([p, new Promise((_, no) => setTimeout(() => no(new Error(`${what} took too long`)), ms))]);

async function client() {
  if (sb) return sb;
  // v86.2: the Supabase library ships with the game (vendor/supabase.js, MIT) instead of coming from a CDN at start-up,
  // so a slow or blocked CDN (it hung in Safari) can never stop you reaching the server. The CDN is only a fallback.
  let createClient = null;
  try {
    if (!window.supabase) await new Promise((ok, no) => { const sc = document.createElement('script'); sc.src = './vendor/supabase.js?v=2.118.0'; sc.onload = ok; sc.onerror = () => no(new Error('local supabase failed')); document.head.appendChild(sc); });
    createClient = window.supabase && window.supabase.createClient;
  } catch (e) { console.warn('online:', e.message); }
  if (!createClient) ({ createClient } = await import('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.118.0/+esm'));
  // v86.1: no cross-tab navigator lock. Safari with many tabs (or a laptop waking from sleep) could leave that lock
  // held forever, so getSession() never answered and the game sat on 'building the world'.
  sb = createClient(ONLINE.url, ONLINE.key, { auth: { persistSession: true, autoRefreshToken: true, lock: (name, wait, fn) => fn() } });
  return sb;
}

const cleanName = (s) => String(s || '').trim().toLowerCase().replace(/[^a-z0-9_]/g, '');
const loginOf = (s) => `${cleanName(s)}@${ONLINE.domain}`;
const userOf = (u) => ({ id: u.id, name: (u.user_metadata && u.user_metadata.name) || u.email.split('@')[0] });

// Already signed in on this computer? Then skip the sign-in card.
export async function resume() {
  if (!net.enabled) return null;
  // can this page reach the server at all? (the Claude preview can't, so it just plays offline)
  try {
    const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 9000);
    await fetch(`${ONLINE.url}/auth/v1/health`, { mode: 'no-cors', signal: ctl.signal });
    clearTimeout(t);
  } catch (e) { console.warn('online: server unreachable, playing offline', e.message); net.enabled = false; return null; }
  try {
    const c = await within(15000, client(), 'loading the online code');
    let data = null;
    // a stuck sign-in check just means you sign in again, never an endless loading screen
    try { ({ data } = await within(10000, c.auth.getSession(), 'checking your sign-in')); } catch (e) { console.warn('online:', e.message); return null; }
    if (data && data.session) { net.user = userOf(data.session.user); return net.user; }
  } catch (e) { console.warn('online: could not reach the server', e); net.enabled = false; }
  return null;
}

// Returns { ok } or { error } with a friendly message.
export async function signIn(name, pass, create) {
  try {
    const c = await client();
    // Usernames are unique: the login behind each one can only be made once, whatever the capitals.
    const shown = String(name).trim().replace(/[^A-Za-z0-9_]/g, '').slice(0, 16), email = loginOf(shown);
    if (shown.length < 3) return { error: 'Usernames need 3 to 16 letters, numbers or _.' };
    if (String(pass).length < 6) return { error: 'Passwords need at least 6 characters.' };
    const res = create
      ? await c.auth.signUp({ email, password: pass, options: { data: { name: shown.slice(0, 16) } } })
      : await c.auth.signInWithPassword({ email, password: pass });
    if (res.error) {
      const m = res.error.message || '';
      if (/already registered|already exists|already been registered/i.test(m)) return { error: 'Sorry, that username is taken. Try another one.' };
      if (/invalid login/i.test(m)) return { error: 'Wrong username or password.' };
      if (/fetch|network|timed? ?out/i.test(m)) return { error: 'Could not reach the game server. Check your internet and try again.' };
      if (/confirm/i.test(m)) return { error: 'The game needs "Confirm email" switched off in Supabase first.' };
      return { error: m };
    }
    if (!res.data.session) return { error: 'The game needs "Confirm email" switched off in Supabase first.' };
    net.user = userOf(res.data.session.user);
    return { ok: true };
  } catch (e) { return { error: 'Could not reach the game server. Check your internet and try again.' }; }
}

export async function flushSave() { clearTimeout(saveTimer); await flush(); }
export async function signOut() { try { await (await client()).auth.signOut(); } catch (e) { /* ignore */ } }

// ---------- admin ----------
// Only accounts listed in the server's "admins" table get the admin commands. The table can only be
// read for your own row and can't be written from the game at all, so nobody can add themselves.
let adminCache = null;
export async function isAdmin() {
  if (!net.on || !net.user || !sb) return false;
  if (adminCache && adminCache.id === net.user.id) return adminCache.ok;
  let ok = false;
  try { const { data, error } = await sb.from('admins').select('user_id').eq('user_id', net.user.id).maybeSingle(); ok = !error && !!data; } catch (e) { ok = false; }
  adminCache = { id: net.user.id, ok };
  return ok;
}

// admin actions go through the server: only admins may write a row, and only its target may read it
export async function adminSend(targetId, action, data) {
  if (!net.on || !sb) return { error: 'not online' };
  const { error } = await sb.from('admin_actions').insert({ target_id: targetId, action, data });
  return error ? { error: /relation|does not exist/i.test(error.message) ? 'run admin-setup.sql (part 2) in Supabase first' : error.message } : {};
}
// an admin looking someone up by name (online or not): needs admin-setup-part3.sql, which lets admins read saves
export async function adminFindPlayer(name) {
  if (!net.on || !sb) return { error: 'not online' };
  const { data, error } = await sb.from('saves').select('user_id, name, level, net_worth, data, updated_at').ilike('name', String(name).replace(/[%_\\]/g, (c) => `\\${c}`)).limit(1);
  if (error) return { error: error.message };
  return data && data[0] ? { row: data[0] } : { none: true };
}
export async function adminInbox() {
  if (!net.on || !sb || !net.user) return [];
  try {
    const { data, error } = await sb.from('admin_actions').select('id, action, data').eq('target_id', net.user.id).eq('done', false).limit(20);
    if (error || !data || !data.length) return [];
    await sb.from('admin_actions').update({ done: true }).in('id', data.map((r) => r.id));
    return data;
  } catch (e) { return []; }
}

// ---------- cloud saves ----------
export async function loadCloud() {
  const { data, error } = await within(15000, sb.from('saves').select('data').eq('user_id', net.user.id).maybeSingle(), 'loading your heroes');
  if (error) throw error;
  return data ? data.data : null;
}
let saveTimer = 0, pending = null, lastSent = 0;
export function cloudSave(S, meta, now = false) {
  if (!net.on) return;
  pending = { S, meta };
  const wait = now ? 0 : Math.max(0, 15000 - (Date.now() - lastSent));
  clearTimeout(saveTimer);
  saveTimer = setTimeout(flush, wait);
}
async function flush() {
  if (!pending) return;
  const { S, meta } = pending; pending = null; lastSent = Date.now();
  const { error } = await sb.from('saves').upsert({ user_id: net.user.id, name: meta.name, level: meta.level, net_worth: Math.round(meta.worth), data: S, updated_at: new Date().toISOString() });
  if (error) console.warn('online: save failed', error.message);
}
addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden' && pending) { clearTimeout(saveTimer); flush(); } });

// ---------- rich list ----------
export async function refreshBoard() {
  if (!net.on) return null;
  const { data } = await sb.from('leaderboard').select('name, level, net_worth').limit(50);
  if (data) net.board = data;
  return net.board;
}

// v99: friends list. When did someone last play? Read from the public rich list (names, levels and save times only).
let seenCache = null, seenAt = 0;
export async function lastPlayed() {
  if (!net.on || !sb) return null;
  if (seenCache && Date.now() - seenAt < 60000) return seenCache;
  seenAt = Date.now();
  try {
    const { data, error } = await sb.from('leaderboard').select('name, level, updated_at').limit(100);
    if (!error && data) seenCache = new Map(data.map((r) => [String(r.name || '').trim().toLowerCase(), r]));
  } catch (e) { /* ignore */ }
  return seenCache;
}

// ---------- towns ----------
// Polled every 20 seconds: who is mayor of each town, and how built-up it is.
async function pollTowns() {
  const { data, error } = await sb.from('towns').select('id, mayor_id, mayor_name, lvl');
  if (error) return;
  net.towns = new Map(data.map((r) => [r.id, r]));
  if (net.onTowns) net.onTowns();
}
export async function setTown(id, row) {
  if (!net.on) return;
  const r = { id, updated_at: new Date().toISOString(), ...row };
  net.towns.set(id, { ...(net.towns.get(id) || {}), ...r });
  const { error } = await sb.from('towns').upsert(r);
  if (error) console.warn('online: town update failed', error.message);
}

// ---------- seeing friends ----------
let me = {}, lastPos = null, sendAt = 0;
export async function connect(profile) {
  net.on = true;
  me = profile;
  await pollTowns();
  setInterval(() => { if (!document.hidden) pollTowns(); }, 20000); // v93: no need to ask while the tab is hidden
  channel = sb.channel('world', { config: { presence: { key: net.user.id }, broadcast: { self: false } } });
  channel.on('broadcast', { event: 'p' }, ({ payload: p }) => {
    const peer = net.peers.get(p.id);
    if (!peer) return;
    // remember how fast they were moving, so their hero can glide smoothly between updates
    const t = performance.now(), dt = (t - (peer.t || 0)) / 1000;
    let vx = 0, vz = 0;
    if (peer.gx !== undefined && dt > 0.05 && dt < 0.6 && p.w === peer.where) { vx = (p.x - peer.gx) / dt; vz = (p.z - peer.gz) / dt; if (Math.hypot(vx, vz) > 20) vx = vz = 0; }
    Object.assign(peer, { where: p.w, gx: p.x, gz: p.z, vx, vz, ry: p.r, a: p.a, h: p.h, t });
    if (peer.x === undefined) { peer.x = p.x; peer.z = p.z; }
  });
  channel.on('broadcast', { event: 'c' }, ({ payload: m }) => {
    if (!m || typeof m.text !== 'string' || !net.onChat) return;
    const peer = net.peers.get(m.id);
    net.onChat({ id: m.id, name: (peer && peer.name) || String(m.name || 'Someone').slice(0, 16), text: cleanChat(m.text) });
  });
  for (const ev of NET_EVENTS) channel.on('broadcast', { event: ev }, ({ payload }) => { if (payload && net.onNet && (!payload.to || payload.to === net.user.id)) net.onNet(ev, payload); });
  channel.on('presence', { event: 'sync' }, () => {
    const st = channel.presenceState(), seen = new Set();
    for (const [id, metas] of Object.entries(st)) {
      if (id === net.user.id || !metas[0]) continue;
      seen.add(id);
      const m = metas[0], peer = net.peers.get(id) || { x: m.x, z: m.z, gx: m.x, gz: m.z, ry: 0, a: 'Idle', where: m.w };
      Object.assign(peer, { name: m.name, lvl: m.lvl, look: m.look, ver: m.ver, sm: m.sm, wf: m.wf, hm: m.hm, dg: m.dg });
      net.peers.set(id, peer);
    }
    for (const id of [...net.peers.keys()]) if (!seen.has(id)) { if (net.onPeerGone) net.onPeerGone(id); net.peers.delete(id); }
  });
  channel.subscribe((status) => { if (status === 'SUBSCRIBED') channel.track(me); });
}
// ---------- player-to-player messages ----------
// Parties (invite, accept, state, leave), duels (hit, knock-out, the winner's prize) and shared party XP.
const NET_EVENTS = ['pi', 'pa', 'ps', 'pl', 'hit', 'ko', 'loot', 'px', 'ti', 'ta', 'to', 'tx', 'wb', 'bh', 'bs', 'spell', 'push', 'adm', 'mh', 'es', 'ea', 'hz', 'bfx', 'ann', 'og', 'pm', 'fr'];
export function sendNet(ev, payload = {}) {
  if (!channel || !net.on || !NET_EVENTS.includes(ev)) return;
  channel.send({ type: 'broadcast', event: ev, payload: { ...payload, id: net.user.id } });
}
// ---------- chat ----------
// Short messages to everyone on the server. No more than 3 messages in 8 seconds from one player.
export const CHAT_MAX = 120;
export const cleanChat = (t) => String(t || '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, CHAT_MAX);
const chatTimes = [];
export function sendChat(text) {
  const t = cleanChat(text);
  if (!t) return { error: 'empty' };
  const nowMs = performance.now();
  while (chatTimes.length && nowMs - chatTimes[0] > 8000) chatTimes.shift();
  if (chatTimes.length >= 3) return { error: 'Slow down a little! Wait a few seconds.' };
  chatTimes.push(nowMs);
  if (channel && net.on) channel.send({ type: 'broadcast', event: 'c', payload: { id: net.user.id, name: net.user.name, text: t } });
  return { text: t };
}
// name, level or looks changed
export function updateProfile(profile) {
  me = { ...me, ...profile };
  if (channel) channel.track(me);
}
// Position updates: about 6 a second while moving, once a second while standing still.
export function sendPos(x, z, ry, a, w, h = '') {
  if (!channel || !net.on) return;
  const t = performance.now(), moved = !lastPos || Math.hypot(x - lastPos[0], z - lastPos[1]) > 0.05 || a !== lastPos[2] || w !== lastPos[3] || h !== lastPos[4];
  if (t < sendAt || (!moved && t < sendAt + 840)) return;
  sendAt = t + 160; lastPos = [x, z, a, w, h];
  me.x = x; me.z = z; me.w = w;
  channel.send({ type: 'broadcast', event: 'p', payload: { id: net.user.id, x: +x.toFixed(2), z: +z.toFixed(2), r: +ry.toFixed(2), a, w, h } });
}
