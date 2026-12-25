// v2 art lane: the shipped models carry no dead weight (slick audit S7), and what the lane adds keeps its budget.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { deadWeight, glbJson } from '../tools/glb-check.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const MODELS = path.join(ROOT, 'public', 'assets', 'models');
const manifest = JSON.parse(fs.readFileSync(path.join(MODELS, 'manifest.json'), 'utf8'));
const files = Object.keys(manifest.files);

test('no model carries accessors or meshes that nothing in it uses', () => {
  const bad = [];
  for (const f of files) {
    const d = deadWeight(glbJson(path.join(MODELS, f)));
    if (d.orphans.length || d.meshes.length) bad.push(`${f}: ${d.orphans.length} accessors, ${d.meshes.length} meshes`);
  }
  assert.deepEqual(bad, []);
});

test('the gate sees dead weight: a sampler no channel plays, a mesh no node draws', () => {
  const j = { nodes: [{ mesh: 0 }], meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1 }] }, { primitives: [{ attributes: { POSITION: 2 } }] }],
    animations: [{ channels: [{ sampler: 0 }], samplers: [{ input: 3, output: 4 }, { input: 5, output: 6 }] }], accessors: Array(8).fill({}) };
  assert.deepEqual(deadWeight(j), { accessors: 8, orphans: [2, 5, 6, 7], meshes: [1] });
});

test('people and animals: clips cost what they show (no finger channels, int16 rotations, <= 360 KB a file)', () => {
  const skinned = [...new Set(Object.values(manifest.keys).filter((e) => e.kind === 'skinned').map((e) => e.file))];
  assert.ok(skinned.length >= 14);
  for (const f of skinned) {
    const j = glbJson(path.join(MODELS, f));
    assert.ok(manifest.files[f].bytes <= 360 * 1024, `${f}: ${manifest.files[f].bytes} bytes`);
    for (const a of j.animations) {
      for (const c of a.channels) {
        const bone = j.nodes[c.target.node].name;
        assert.ok(!/^(Index|Middle|Ring|Pinky|Thumb)\d/.test(bone), `${f} ${a.name}: a channel for ${bone}`);
        if (c.target.path === 'rotation') assert.equal(j.accessors[a.samplers[c.sampler].output].componentType, 5122, `${f} ${a.name} ${bone}: int16 rotation`);
      }
    }
  }
});

// ---- the machines, the wagon and Winter Lights (tools/assets-v2.mjs) ------------------------------------------------------
const CONTRACT = { machine_tractor: [2, 1], machine_feedcart: [1, 1], machine_foreman: [2, 1], machine_shaker: [1, 1], wagon_merchant: [2, 1],
  lantern_post: [1, 1], snowman_1: [1, 1], snowman_2: [1, 1], snowman_3: [1, 1], light_string: [2, 1], holiday_tree: [1, 1], sleigh: [2, 1], ice_rink: [3, 3], hat_knitted: [1, 1] };

test('v2 models: every name of the contract has its model, its footprint, its icon and at most 40 KB', () => {
  const m = manifest;
  const icons = JSON.parse(fs.readFileSync(path.join(MODELS, '..', 'icons', 'manifest.json'), 'utf8'));
  for (const [key, size] of Object.entries(CONTRACT)) {
    const e = m.keys[key];
    assert.ok(e, `${key} is in the manifest`);
    assert.deepEqual(e.footprint, size, `${key}: footprint`);
    assert.deepEqual(m.defs[key]?.keys, [key], `${key}: a def of its own, so keyOf() finds it`);
    assert.ok(m.files[e.file].bytes <= 40 * 1024, `${key}: ${m.files[e.file].bytes} bytes`);
    assert.ok(e.min[1] > -0.1 && e.min[1] < 0.25, `${key} stands on the ground (${e.min[1]})`);
    for (const [i, half] of [[0, size[0]], [2, size[1]]]) assert.ok(e.min[i] >= -half - 0.15 && e.max[i] <= half + 0.15, `${key} stays on its tiles: ${e.min[i]}..${e.max[i]}`);
    assert.ok(icons.ids[key], `${key}: icon`);
  }
  for (const [name, key] of Object.entries({ tractor: 'machine_tractor', feedcart: 'machine_feedcart', foreman: 'machine_foreman', shaker: 'machine_shaker' })) assert.equal(m.aliases[name], key);
});

test('v2 models: wheels are nodes of their own named wheel_*, standing at their pivots, as big as they say', () => {
  const m = manifest;
  for (const key of ['machine_tractor', 'machine_feedcart', 'machine_shaker', 'wagon_merchant']) {
    const e = m.keys[key];
    const json = glbJson(path.join(MODELS, e.file));
    const names = json.nodes.map((n) => n.name);
    const wheels = e.parts.filter((k) => m.keys[k].name.startsWith('wheel_'));
    assert.ok(wheels.length >= 3, `${key}: ${wheels.length} wheels`);
    assert.equal(e.forward, 'x');
    for (const k of wheels) {
      const w = m.keys[k];
      assert.ok(names.includes(w.name), `${key}: node ${w.name}`);
      assert.equal(w.of, key);
      assert.equal(w.axis, 'z');
      assert.ok(Math.abs(w.max[1] - w.radius) < 0.03, `${k}: radius ${w.radius}, model ${w.max[1]}`);
      assert.ok(Math.abs(w.pivot[1] - w.radius) < 0.02, `${k} touches the ground`);
      assert.ok(Math.abs(w.min[0] + w.max[0]) < 0.03 && Math.abs(w.min[1] + w.max[1]) < 0.03, `${k} is modelled about its pivot`);
    }
  }
});

const diskFetch = async (url, opts) => {
  const f = path.join(ROOT, 'public', decodeURIComponent(url.split('?')[0]));
  if (!fs.existsSync(f)) return { ok: false, status: 404 };
  const b = fs.readFileSync(f);
  return { ok: true, status: 200, opts, json: async () => JSON.parse(b), arrayBuffer: async () => b.buffer.slice(b.byteOffset, b.byteOffset + b.length) };
};

test('models.clone gives a machine with its moving parts: a wheel by name turns about its own axle', async () => {
  const { setFetcher, setManifest, resetAssetCache } = await import('../public/js/render/assets.js');
  const { models } = await import('../public/js/render/models.js');
  resetAssetCache();
  setFetcher(diskFetch);
  setManifest(manifest);
  await models.ready(['machine_tractor', 'lantern_post']);
  assert.equal(models.keyOf('tractor'), 'machine_tractor');
  const { object } = models.clone('tractor') ?? models.clone(models.keyOf('tractor'));
  assert.equal(object.name, 'machine_tractor');
  assert.deepEqual(object.children.map((c) => c.name), ['wheel_rl', 'wheel_rr', 'wheel_fl', 'wheel_fr']);
  const w = object.getObjectByName('wheel_rl');
  const e = models.info('machine_tractor:wheel_rl');
  assert.deepEqual(w.position.toArray(), e.pivot);
  // a quarter turn leaves the wheel where it is: same box, within a lug
  const box = async () => { const THREE = await import('three'); object.updateMatrixWorld(true); return new THREE.Box3().setFromObject(w, true); };
  const a = await box();
  w.rotation.z -= Math.PI / 2;
  const b = await box();
  for (const k of ['x', 'y', 'z']) assert.ok(Math.abs(a.min[k] - b.min[k]) < 0.03 && Math.abs(a.max[k] - b.max[k]) < 0.03, `${k}: ${a.min[k]}..${a.max[k]} -> ${b.min[k]}..${b.max[k]}`);
  assert.equal(models.clone('machine_tractor').object.getObjectByName('wheel_rl').rotation.z, 0, 'the next clone starts with its wheels at rest');
  assert.equal(models.clone('lantern_post').object.children.length, 0);
});

test('icon packs: made of the icons that ship, a boot reads one file of at most 420 KB', async () => {
  const { checkPacks, coreIds } = await import('../tools/pack-icons.mjs');
  assert.deepEqual(checkPacks(), [], 'node tools/pack-icons.mjs rebuilds them');
  const { pack, ids } = JSON.parse(fs.readFileSync(path.join(ROOT, 'public/assets/icons/manifest.json'), 'utf8'));
  assert.ok(pack.core.bytes <= 420 * 1024, `core ${pack.core.bytes}`);
  assert.ok(pack.core.bytes + pack.rest.bytes <= 2 * 1024 * 1024);
  const core = pack.core.ids.split(' ').map((x) => x.split(':')[0]);
  assert.deepEqual(core, coreIds(new Set(Object.keys(ids))), 'the first screen first');
});

test('icon packs in the page: icons wait for the pack and come from memory; a lost pack leaves the PNGs', async () => {
  const load = async (tag, fetcher) => { const m = await import(`../public/js/render/icons.js?${tag}`); m.setIconFetcher(fetcher); return m; };
  const had = globalThis.document;
  globalThis.document = { querySelector: () => null };
  try {
    // streamed in three parts: the HUD's icon is shown before the end of the file
    let push; const gate = new Promise((r) => { push = r; });
    const streamed = async (url, o) => {
      const r = await diskFetch(url, o);
      if (!url.includes('core.pack')) return r;
      const b = new Uint8Array(await r.arrayBuffer());
      const parts = [b.subarray(0, 20_000), b.subarray(20_000)];
      return { ok: true, status: 200, body: { getReader: () => ({ read: async () => { if (parts.length === 1) await gate; return parts.length ? { done: false, value: parts.shift() } : { done: true }; } }) } };
    };
    const ic = await load('packs-a', streamed);
    const coins = {}; const late = {}; const other = {};
    const ready = ic.initIcons();
    ic.setIcon(coins, 'coins', 64); ic.setIcon(late, 'toy_horse', 64); ic.setIcon(other, 'statue_cow', 64);
    assert.equal(coins.src, undefined, 'waits');
    await ready;
    await new Promise((r) => setTimeout(r, 30));
    assert.match(coins.src, /^blob:/, 'the first part has it');
    assert.equal(late.src, undefined, 'still on its way');
    assert.match(other.src, /^\/assets\/icons\/64\/statue_cow\.png\?v=/, 'an icon of the other pack does not wait');
    push();
    await new Promise((r) => setTimeout(r, 30));
    assert.match(late.src, /^blob:/);
    assert.equal(ic.packsState().core, 'in');
    assert.equal(ic.iconUrl('coins'), coins.src, 'one address per icon');
    assert.equal(ic.iconUrl('tractor'), ic.iconUrl('machine_tractor'), 'a machine by its rules id');
    assert.ok(ic.hasIcon('shaker') && !/_fallback/.test(ic.iconUrl('shaker')));
    const bytes = new Uint8Array(await (await fetch(coins.src)).arrayBuffer());
    assert.equal(Buffer.from(bytes.subarray(8, 12)).toString('latin1'), 'WEBP');
    ic.setIconOverlay({ coins: '/mods/coins.png' });
    assert.equal(ic.iconUrl('coins'), '/mods/coins.png', "a farm's mod icon wins");

    const lost = await load('packs-b', async (url, o) => (url.includes('.pack') ? { ok: false, status: 404 } : diskFetch(url, o)));
    const img = {};
    const warn = console.warn; const said = []; console.warn = (...a) => said.push(a.join(' '));
    try {
      const p = lost.initIcons();
      lost.setIcon(img, 'coins', 128);
      await p;
      await new Promise((r) => setTimeout(r, 30));
    } finally { console.warn = warn; }
    assert.match(img.src, /^\/assets\/icons\/coins\.png\?v=/);
    assert.equal(lost.packsState().core, 'failed');
    assert.equal(said.length, 1);
  } finally { if (had === undefined) delete globalThis.document; else globalThis.document = had; }
});
