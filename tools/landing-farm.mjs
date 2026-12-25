// The farm in the public pictures (tools/landing-assets.mjs, tools/landing-video.mjs, the README's screenshots): a level
// 26 farm in the middle of Winter Lights, with invented names. Nobody's save: it starts from createFarm() and every
// piece is bought, placed, planted and fed by the game's own rules (runAction), so it is always a farm the game
// could have made, and validateState() has the last word. Used by the tools only, never by the game.
//
//   winterFarm({ now?, tz? }) -> { state, server, tokens, now }
//        server / tokens   the private sidecar of a save file and the two farmers' keys (random per call)
//        now               the farm's moment. Winter Lights runs from 15 December to 31 January; outside of it the
//                          farm's clock stands in the next 20 December (server.clock.devOffset, as a dev warp leaves it),
//                          so the pictures are the same in July
//   writeFarm(dir, farm)   the save as a data folder (farm.json)
//
//   hostFarm({ port, dataDir }) -> { id, tokens, now, log(), stop() }
//        a public host (HH_MODE=multi, dev routes on) with that farm on it: made through the API, its save replaced
//   CHROME                 how both tools start Chrome: the machine's own GPU (the page's winter light needs it)
//
//   node tools/landing-farm.mjs <data dir>      writes one (start it with HH_DATA_DIR=<data dir>)
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { runAction, makeCtx, SERVER_GRACE_MS } from '../shared/rules/index.js';
import { createFarm, validateState } from '../shared/rules/state.js';
import { canPlace } from '../shared/rules/grid.js';
import { resetGrid } from '../shared/rules/grid-cache.js';
import { dueSystemActions } from '../shared/rules/system.js';
import { CONTENT, defOf, xpForLevel } from '../shared/content/index.js';
import { chromePath } from './chrome-path.mjs';
import { endWithMe } from './scratch-dir.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const LEVEL = 26;
export const FARMERS = { p1: 'Leo', p2: 'Mia' };
export const FARM_NAME = 'Willow Creek';

/** Now, or the coming 20 December at this hour when Winter Lights is not on. */
export function winterNow(wall = Date.now()) {
  const d = new Date(wall);
  const md = (d.getMonth() + 1) * 100 + d.getDate();
  if (md >= 1217 || md <= 130) return wall;            // two days in: the festival has begun in every time zone
  return new Date(d.getFullYear(), 11, 20, d.getHours(), d.getMinutes()).getTime();
}

// ---- the plan: tiles are [x, z]; on the screen +x goes down to the right, +z down to the left ------------------------
const TREES = [['apple_tree', 17, 18], ['cherry_tree', 20, 18], ['orange_tree', 23, 18], ['apple_tree', 26, 18],
  ['pomegranate_tree', 29, 18], ['lemon_tree', 32, 18], ['peach_tree', 35, 18], ['cherry_tree', 38, 18], ['pear_tree', 41, 18],
  ['plum_tree', 44, 18], ['pine', 45, 21], ['pine', 16, 21]];
const BUILDINGS = [['bakery', 17, 41, 0], ['kitchen', 21, 41, 0], ['dairy', 25, 41, 0], ['weaver', 29, 41, 0], ['mill', 33, 41, 0],
  ['juice_press', 37, 41, 0], ['sawmill', 17, 45, 0], ['feed_mill', 21, 45, 0], ['preserves', 25, 45, 0], ['pie_oven', 29, 45, 0]];
const HOMES = [['coop', 41, 33, 0], ['cow_barn', 41, 24, 0], ['pasture', 41, 37, 0], ['hutch', 36, 45, 0], ['duck_pond', 40, 42, 0],
  ['goat_yard', 36, 31, 0], ['stable', 36, 36, 0]];
const FLOCK = { chicken: 9, cow: 6, sheep: 6, rabbit: 4, duck: 4, goat: 4, horse: 2 };
/** The field: rows along x from FIELD.x, one crop a row, all of it ripe. */
const FIELD = { x: 24, z: 31, w: 9 };
const ROWS = ['strawberry', 'sunflower', 'cabbage', 'rose', 'corn', 'lavender'];
const DECOR = [['sunset_bench', 25, 28, 0], ['scarecrow', 23, 31, 0], ['fountain', 27, 25, 0], ['dog_house', 23, 22, 0], ['rose_arch', 28, 39, 0],
  ['wheelbarrow', 34, 38, 0], ['bird_bath', 24, 26, 0], ['hay_bales', 36, 35, 0], ['hay_bales', 37, 35, 0], ['topiary', 21, 30, 0], ['topiary', 18, 30, 0],
  ['lantern', 23, 29, 0], ['lantern', 34, 30, 0], ['lantern', 34, 36, 0], ['lantern', 23, 37, 0]];
/** Winter Lights: the prizes of the ladder, taken with `eventPrize` and placed from the build tray. */
const WINTER = [['holiday_tree', 22, 27, 0], ['snowman_3', 22, 24, 0], ['sleigh', 18, 31, 0], ['light_string', 24, 39, 0], ['light_string', 30, 39, 0],
  ['lantern_post', 16, 30, 0], ['lantern_post', 22, 30, 0], ['ice_rink', 30, 22, 0]];

/** A farm of level 26 with both farmers, in the middle of Winter Lights. */
export function winterFarm({ now = winterNow(), tz = 'Europe/Sofia' } = {}) {
  const t0 = now - 3 * DAY;                             // three days ago everything was built
  const s = createFarm(7, t0, tz);
  let seq = 0;
  const run = (type, args, { pid = 'p1', at = t0, may = false } = {}) => {
    const v = s.meta.version + 1;
    const r = runAction(s, { type, args }, makeCtx(s, { now: at, pid, cid: pid === 'sys' ? 'sys' : 'landing', seq: pid === 'sys' ? v : ++seq, grace: SERVER_GRACE_MS }));
    if (r.ok) s.meta.version = v;
    else if (!may) throw new Error(`landing farm: ${type} ${JSON.stringify(args)}: ${r.code}`);
    return r;
  };
  const YES = ['BIG_SPEND', 'RESERVED', 'PRICE'];
  const due = (at) => {
    for (let pass = 0; pass < 8; pass++) {
      const list = dueSystemActions(s, at);
      if (!list.length) return;
      for (const a of list) run(a.type, a.args, { pid: 'sys', at, may: true });
    }
  };
  const ids = (def) => Object.keys(s.farm.objects).sort().filter((id) => s.farm.objects[id].def === def);
  const put = (def, x, z, rot = 0, o = {}) => {
    const why = canPlace(s, def, x, z, rot);
    if (why !== null) throw new Error(`landing farm: ${def} does not fit at ${x},${z}: ${why}`);
    return run('place', { def, x, z, rot, confirm: YES }, o).tx.events.find((e) => e.e === 'placed')?.id;
  };

  for (const [pid, name] of Object.entries(FARMERS)) run('_join', { pid, name }, { pid: 'sys' });
  s.farm.name = FARM_NAME;
  // the purse and the level a farm like this one has behind it
  s.farm.xp = xpForLevel(LEVEL) - 1;
  s.farm.wallet.coins = 60_000_000;
  s.farm.wallet.acorns = 64;
  s.farm.barn = [...CONTENT.barn].filter((b) => b.unlock <= LEVEL).length - 1;
  for (const e of CONTENT.expansions.values()) if (e.unlock <= 13 && !s.farm.expansions.includes(e.id)) s.farm.expansions.push(e.id);
  // the starter's debris, fence and field go: this farm has its own plan
  for (const [id, o] of Object.entries(s.farm.objects)) {
    if (['stump', 'weed', 'log', 'boulder', 'rock', 'picket_fence', 'dirt_path', 'plot'].includes(o.def)) delete s.farm.objects[id];
  }
  resetGrid(s);
  due(t0);

  for (const [def, x, z] of TREES) put(def, x, z);
  for (const [def, x, z, rot] of [...BUILDINGS, ...HOMES, ...DECOR]) put(def, x, z, rot);
  // paths: from the farmhouse round the field to the workshops and the pens
  const path = new Set();
  for (let x = 16; x <= 39; x++) path.add(`${x},40`);
  for (let z = 29; z <= 39; z++) { path.add(`22,${z}`); path.add(`35,${z}`); path.add(`40,${z}`); }
  for (let x = 23; x <= 39; x++) path.add(`${x},29`);
  // the farmhouse yard's fence
  const fence = [];
  for (let x = 16; x <= 21; x++) if (x !== 19) fence.push([x, 32]);
  for (const k of path) {
    const [x, z] = k.split(',').map(Number);
    if (canPlace(s, 'dirt_path', x, z, 0) === null) put('dirt_path', x, z);
  }
  for (const [x, z] of fence) if (canPlace(s, 'picket_fence', x, z, 0) === null) put('picket_fence', x, z);

  const plots = [];
  ROWS.forEach((crop, r) => {
    for (let i = 0; i < FIELD.w && plots.length < 53; i++) plots.push([put('plot', FIELD.x + i, FIELD.z + r), crop, r]);
  });
  for (const [def, n] of Object.entries(FLOCK)) {
    for (let i = 0; i < n; i++) run('buyAnimal', { def, adult: true, confirm: YES }, { pid: i % 2 ? 'p2' : 'p1' });
  }
  for (const id of ['tractor', 'feedcart', 'foreman', 'shaker']) run('buyMachine', { id, confirm: YES });

  // three days ago: the field is planted, then the farm reaches its level, and a level-up finishes everything that grows
  for (const [id, crop] of plots) run('plant', { id, crop }, { at: t0 + MIN });
  s.farm.xp = xpForLevel(LEVEL) - 1;
  run('harvest', { ids: [plots[0][0]] }, { at: t0 + 5 * HOUR });
  run('plant', { id: plots[0][0], crop: ROWS[0] }, { at: t0 + 5 * HOUR + MIN });
  due(now - DAY);

  // goods in the Barn, enough of each to look lived in
  for (const [item, n] of Object.entries({ wheat: 64, corn: 38, carrot: 22, strawberry: 31, potato: 18, tomato: 26, egg: 44, milk: 27, wool: 16, flour: 20,
    bread: 9, butter: 11, cream: 8, cheese: 6, planks: 24, wood: 30, wooden_crate: 7, chicken_feed: 60, livestock_feed: 48, fertilizer: 14, compost: 22,
    apple: 35, cherry: 19, sugar: 12, cornmeal: 10 })) if (CONTENT.items.has(item)) s.farm.inventory[item] = n;
  return finish({ s, run, due, put, plots, now, YES, ids });
}

function finish({ s, run, due, put, plots, now, YES, ids }) {
  due(now - 40 * MIN);
  const ev = s.farm.event;
  if (ev?.id) {
    ev.n = 187;                                         // seven of the eight prizes reached
    for (let n = 1; n <= 7; n++) run('eventPrize', { n }, { at: now - 39 * MIN, pid: n % 2 ? 'p1' : 'p2' });
    for (const [def, x, z, rot] of WINTER) put(def, x, z, rot, { at: now - 38 * MIN });
    run('eventSnow', {}, { at: now - 37 * MIN, may: true });
    run('eventSnow', {}, { at: now - 36 * MIN, pid: 'p2', may: true });
  }
  const soil = plots.filter(([, , r]) => r >= 3).map(([id]) => id);
  for (let tier = 0; tier < 3; tier++) run('enrichSoil', { ids: soil, confirm: YES }, { at: now - 35 * MIN, may: true });
  // everybody ate on the way in: goods are ready in some homes, others are at it
  const kinds = ['chicken', 'cow', 'sheep', 'rabbit', 'duck'];
  for (const def of kinds) ids(def).forEach((id, i) => { if (i % 3) run('feed', { id }, { at: now - 20 * MIN, may: true }); });
  for (const [def, recipe] of [['bakery', 'bread'], ['bakery', 'corn_bread'], ['kitchen', 'pancakes'], ['dairy', 'butter'], ['dairy', 'cheese'], ['mill', 'flour']]) {
    const id = ids(def)[0];
    if (id && CONTENT.recipes.has(recipe)) run('craft', { id, recipe }, { at: now - 6 * MIN, may: true });
  }
  s.farm.wallet.coins = 486_250;
  due(now - MIN);
  resetGrid(s);
  const problems = validateState(s);
  if (problems.length) throw new Error(`landing farm: ${problems.slice(0, 5).join('; ')}`);
  const tokens = Object.fromEntries(Object.keys(s.players).map((pid) => [pid, crypto.randomBytes(32).toString('hex')]));
  const auth = Object.fromEntries(Object.entries(tokens).map(([pid, t]) => [pid, { tokenHash: crypto.createHash('sha256').update(t).digest('hex') }]));
  const devOffset = Math.max(0, now - Date.now());
  return { state: s, tokens, now, server: { auth, clients: {}, clock: { lastNow: now, devOffset } } };
}

export function writeFarm(dir, farm) {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'farm.json'), JSON.stringify({ schema: farm.state.schema, savedAt: farm.now, version: farm.state.meta.version,
    state: farm.state, server: farm.server }));
}

export const CHROME = { get executablePath() { return chromePath(); }, headless: 'new',
  args: ['--no-sandbox', '--use-angle=gl', '--enable-gpu', '--ignore-gpu-blocklist', '--mute-audio', '--hide-scrollbars'] };

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/** One server process on `port` over `dataDir`, up. */
async function serve(port, dataDir) {
  const child = spawn(process.execPath, ['server/index.js'], { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, PORT: String(port), HH_MODE: 'multi', HH_DATA_DIR: dataDir, HH_DEV: '1', NODE_ENV: 'development', HH_TZ: 'Europe/Sofia', HH_FARM_IDLE_MS: '3600000' } });
  endWithMe(child);
  let log = '';
  child.stdout.on('data', (d) => { log += d; });
  child.stderr.on('data', (d) => { log += d; });
  for (let i = 0; i < 300 && !log.includes('running at') && child.exitCode === null; i++) await sleep(100);
  if (!log.includes('running at')) throw new Error(`server did not start: ${log.slice(-800)}`);
  const stop = async () => {
    if (child.exitCode !== null) return;
    child.kill('SIGTERM');
    await new Promise((r) => child.once('exit', r));
  };
  return { stop, log: () => log };
}

export async function hostFarm({ port, dataDir }) {
  const first = await serve(port, dataDir);
  let id;
  try {
    const res = await fetch(`http://localhost:${port}/api/farms`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
    ({ id } = await res.json());
  } finally { await first.stop(); }
  const dir = path.join(dataDir, 'farms', id);
  for (const f of fs.readdirSync(dir)) if (/journal|^backups?$/.test(f)) fs.rmSync(path.join(dir, f), { recursive: true, force: true });
  const farm = winterFarm();
  writeFarm(dir, farm);
  const metaFile = path.join(dir, 'farm-meta.json');
  fs.writeFileSync(metaFile, JSON.stringify({ ...JSON.parse(fs.readFileSync(metaFile, 'utf8')), members: 2, reserve: null, lastSeenAt: Date.now() }));
  return { id, tokens: farm.tokens, now: farm.now, ...await serve(port, dataDir) };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const dir = process.argv[2];
  if (!dir) { console.error('usage: node tools/landing-farm.mjs <data dir>'); process.exit(2); }
  const farm = winterFarm();
  writeFarm(path.resolve(dir), farm);
  console.log(JSON.stringify({ ok: true, level: LEVEL, objects: Object.keys(farm.state.farm.objects).length, at: new Date(farm.now).toISOString() }));
}
