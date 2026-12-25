// The icon packs (version 2, S8): every icon as WebP in two files, so the boot asks for one file instead of a hundred
// PNGs and a panel opened later finds its icons in memory. Run by tools/make-icons.mjs after it renders; by hand:
//   node tools/pack-icons.mjs            public/assets/icons/{core,rest}.pack + `pack` in icons/manifest.json
//   node tools/pack-icons.mjs --check    exit 1 when the packs are not made from the PNGs that ship
//
// Format: a pack is its icons' WebP bytes one after the other, nothing else. icons/manifest.json lists them in that order:
//   aliases: { <other name>: <icon id> }, from the models' aliases
//   pack: { size: 128, of: <hash of the PNGs>, core: { v, bytes, ids: 'coins:2890 acorns:3021 ...' }, rest: { ... } }
// `v` is the hash of the pack's own bytes: a deploy that did not touch the icons leaves the phone's copy valid.
// core = what a farm shows while it starts, the first screen's icons first (they appear while the rest still streams in);
// rest = everything else, fetched when the farm is up and quiet. The PNGs stay: the server draws mod icons on them, and a
// page without its packs asks for them one by one as it always did (public/js/render/icons.js).
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { CONTENT } from '../shared/content/index.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ICONS = path.join(ROOT, 'public', 'assets', 'icons');
const WEBP = { quality: 82, alphaQuality: 90, smartSubsample: true, effort: 6 };

/** The first screen: the HUD, then what the badges, the order board and the first panels show on any farm. */
const FIRST = ['coins', 'acorns', 'xp', 'hearts', 'hand', 'seed_bag', 'sickle', 'watering_can', 'feed_scoop', 'basket', 'compost_scoop', 'axe', 'hammer',
  'barn', 'order_board', 'market_stand', 'farmhouse', 'plot', 'apple_tree', 'chicken', 'bakery', 'flower_bed', 'dog_house', 'snowflake'];
const CORE_KINDS = new Set(['crop', 'animal', 'fruit', 'feed', 'material', 'consumable']);
const CRAFT_LEVEL = 12;
/** Goods past CRAFT_LEVEL on the order board of a level 29 farm, its animals and its rosettes (the owners' boot, measured). */
const ORDERED = ['cream', 'butter', 'cheese', 'yarn', 'cotton_cloth', 'angora_yarn', 'quilt', 'lavender_dye', 'beeswax', 'planks', 'wooden_crate', 'sugar', 'plum_jam', 'peach_cobbler',
  'apple_pie', 'toy_horse', 'breakfast_hamper', 'watermelon_juice', 'watermelon_salad', 'veggie_soup', 'corn_bread', 'cookies', 'grand_sickle', 'big_watering_can', 'wide_sickle',
  'cow', 'pig', 'sheep', 'goat', 'horse', 'duck', 'blue_rosette', 'ribbon_rosette', 'rainbow_rosette'];

/** The ids of the core pack, in order (pure). */
export function coreIds(have) {
  const items = [...CONTENT.items.values()];
  const by = (f) => items.filter(f).sort((a, b) => (a.unlock ?? 0) - (b.unlock ?? 0)).map((i) => i.id);
  const list = [...FIRST, ...by((i) => CORE_KINDS.has(i.kind)), ...by((i) => i.kind === 'craft' && (i.unlock ?? 0) <= CRAFT_LEVEL), ...ORDERED, '_fallback'];
  return [...new Set(list)].filter((id) => have.has(id));
}

const readManifest = () => JSON.parse(fs.readFileSync(path.join(ICONS, 'manifest.json'), 'utf8'));
const pngIds = (man) => Object.keys(man.ids).filter((id) => fs.existsSync(path.join(ICONS, `${id}.png`)));
const sha = (b) => createHash('sha1').update(b).digest('hex').slice(0, 10);
export const parseIds = (s) => s.split(' ').map((x) => { const i = x.lastIndexOf(':'); return [x.slice(0, i), Number(x.slice(i + 1))]; });

export async function packIcons() {
  const tools = process.env.HH_ASSET_TOOLS || path.join(process.env.HOME || '', '.cache/hh-asset-tools/node_modules');
  const sharp = createRequire(path.join(tools, 'x.js'))('sharp');
  const man = readManifest();
  const all = pngIds(man);
  const core = coreIds(new Set(all));
  const inCore = new Set(core);
  const pack = { size: 128, of: man.hash };
  for (const [name, ids] of [['core', core], ['rest', all.filter((id) => !inCore.has(id)).sort()]]) {
    const parts = [];
    for (let i = 0; i < ids.length; i += 8) parts.push(...await Promise.all(ids.slice(i, i + 8).map((id) => sharp(path.join(ICONS, `${id}.png`)).webp(WEBP).toBuffer())));
    const body = Buffer.concat(parts);
    fs.writeFileSync(path.join(ICONS, `${name}.pack`), body);
    pack[name] = { v: sha(body), bytes: body.length, ids: ids.map((id, i) => `${id}:${parts[i].length}`).join(' ') };
  }
  // the other names of a version 2 model are its icon's too (`tractor` -> `machine_tractor`); not the older ones: `market`
  // and `house` are also names of the HUD's drawn glyphs
  const models = JSON.parse(fs.readFileSync(path.join(ICONS, '..', 'models', 'manifest.json'), 'utf8'));
  const aliases = Object.fromEntries(Object.entries(models.aliases).filter(([a, id]) => !man.ids[a] && man.ids[id]));
  fs.writeFileSync(path.join(ICONS, 'manifest.json'), `${JSON.stringify({ ...man, aliases, pack }, null, 1)}\n`);
  return { core: { n: core.length, bytes: pack.core.bytes }, rest: { n: all.length - core.length, bytes: pack.rest.bytes } };
}

/** What is wrong with the shipped packs: [] when they are in step with the icons. */
export function checkPacks() {
  const man = readManifest();
  const bad = [];
  if (!man.pack) return ['no pack in icons/manifest.json'];
  if (man.pack.of !== man.hash) bad.push(`packs are made of ${man.pack.of}, the icons are ${man.hash}`);
  const seen = new Set();
  for (const name of ['core', 'rest']) {
    const e = man.pack[name];
    const file = path.join(ICONS, `${name}.pack`);
    if (!fs.existsSync(file)) { bad.push(`${name}.pack is missing`); continue; }
    const body = fs.readFileSync(file);
    if (sha(body) !== e.v || body.length !== e.bytes) bad.push(`${name}.pack does not match its hash`);
    let at = 0;
    for (const [id, len] of parseIds(e.ids)) {
      if (body.toString('latin1', at, at + 4) !== 'RIFF' || body.toString('latin1', at + 8, at + 12) !== 'WEBP' || body.readUInt32LE(at + 4) + 8 !== len) bad.push(`${name}: ${id} is not where the list says`);
      at += len;
      seen.add(id);
    }
    if (at !== body.length) bad.push(`${name}.pack has ${body.length} bytes, its list ${at}`);
  }
  for (const id of pngIds(man)) if (!seen.has(id)) bad.push(`${id} is in no pack`);
  return bad;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  if (process.argv.includes('--check')) {
    const bad = checkPacks();
    console.log(JSON.stringify({ ok: !bad.length, bad: bad.slice(0, 20) }));
    process.exit(bad.length ? 1 : 0);
  }
  console.log(JSON.stringify({ ok: true, ...await packIcons() }));
}
