// Item and def icons: transparent PNGs rendered from the 3D models by tools/make-icons.mjs (same 3/4 camera
// and soft light for all), so the HUD, panels and the 3D badges share one look. Owned by the render-life
// lane; ui and render-world consume it.
//
// Files: public/assets/icons/<id>.png (128 px) and public/assets/icons/64/<id>.png (64 px), and the packs below, listed in
// public/assets/icons/manifest.json { version, hash, size: [128, 64], ids: { <id>: { kind, name? } } }.
// Ids are content ids: every item id (wheat, egg, flour, golden_egg ...), every placeable def id that is not
// an item (apple_tree, bakery, coop, chicken, flower_bed, plot ...), tool ids (hand, seed_bag, sickle,
// watering_can, feed_scoop, basket, compost_scoop, axe, hammer, big_watering_can, wide_sickle ...) and the
// currencies coins, acorns, xp, hearts.
//
// API (stable):
//   initIcons() -> Promise<void>      loads the icon manifest once (optional: iconUrl works before it)
//   iconUrl(id, size = 128) -> string URL of the icon; an id the manifest does not know (after init) gets
//                                     the fallback icon (a plain crate), never a broken image
//   hasIcon(id) -> boolean            known to the manifest (false before init)
//   iconIds() -> string[]             every id with an icon (empty before init)
//   FALLBACK_ICON                     '_fallback'
//   setIconOverlay({ [id]: url128 }, { [id]: url64 })   (additive, Harness Hollow mods lane; harness contract §2.6) a
//                                     farm's mod things: iconUrl() answers their server-made icons (immutable URLs by
//                                     overlay hash), hasIcon() is true for them, iconIds() lists them; replaces the map
//   setIcon(img, id, size = 128)      put an icon in an <img>, now, or in a moment while the boot's pack brings it: use
//                                     this instead of `img.src = iconUrl(..)` for anything drawn while the farm starts
//   packsState() -> { core, rest }    'none' | 'loading' | 'in' | 'failed' (tests, tools)
//
// Packs (version 2, S8; tools/pack-icons.mjs): the icons also ship as WebP in two files. icons/core.pack holds what a farm
// shows while it starts (one file instead of ~100 PNGs) and is read as it streams in, so the HUD's icons, first in it, do
// not wait for its end; icons/rest.pack holds the others and comes when the farm is up and quiet. An icon that is in answers
// as a blob: URL from memory (no request, so a panel opens with its icons), at 128 px for every size: the browser scales
// it down. Any other (packs lost, not here yet, a page without them) answers with its PNG's URL, exactly as before.
import { ASSET_ROOT, pageBuild } from './assets.js';
import { fetchAsset } from '../net/asset-base.js';

export const FALLBACK_ICON = '_fallback';
const BASE = `${ASSET_ROOT}icons/`;
let manifest = null;
let promise = null;
let iconWarned = false;
let modBig = {};
let modSmall = {};
let fetcher = (url, opts) => fetch(url, opts);

/** Test seam (Node has no fetch for local files). */
export function setIconFetcher(fn) { fetcher = fn; }

// ---- the packs
const STALL_MS = 6000;                 // a pack that brings nothing for this long: the icons waiting for it take their PNGs
const REST_AFTER_MS = 12_000;          // the farm's own models come first
const packs = { core: null, rest: null };     // { state, buf, got }
const where = new Map();                      // id -> { pack, at, len }
const urls = new Map();                       // id -> its blob: URL, made when first asked for
const waiting = new Map();                    // img -> { id, size }

export function packsState() { return { core: packs.core?.state ?? 'none', rest: packs.rest?.state ?? 'none' }; }

function packed(id) {
  let u = urls.get(id);
  if (u) return u;
  const w = where.get(id);
  const p = w && packs[w.pack];
  if (!p || !p.buf || p.got < w.at + w.len) return null;
  u = URL.createObjectURL(new Blob([p.buf.subarray(w.at, w.at + w.len)], { type: 'image/webp' }));
  urls.set(id, u);
  return u;
}

/** Will the core pack still bring it? (Before the manifest is in, every icon may be in it.) */
const coming = (id) => packs.core?.state === 'loading' && !packs.core.stalled && (!manifest || where.get(real(id))?.pack === 'core') && !Object.hasOwn(modBig, id);

export function setIcon(img, id, size = 128) {
  if (coming(id) && !packed(real(id))) { waiting.set(img, { id, size }); return; }
  waiting.delete(img);
  img.src = iconUrl(id, size);
}

/**
 * Deep copies of `nodes` (a phone's one tool slot shows a copy of the tool's own button). An icon still on its way has no
 * src to copy, so its copy waits for the pack with it: the slot stood as an empty square until a tap (version 2, a first visit).
 */
export function cloneWithIcons(nodes) {
  const imgs = (n) => (n.tagName === 'IMG' ? [n] : [...(n.querySelectorAll?.('img') ?? [])]);
  return [...nodes].map((n) => {
    const c = n.cloneNode(true);
    const to = imgs(c);
    imgs(n).forEach((img, i) => { const w = waiting.get(img); if (w && to[i]) waiting.set(to[i], w); });
    return c;
  });
}

/** The icons that can be shown now are; all of them (their PNGs) once their pack is lost or stalls. */
function serve() {
  for (const [img, w] of waiting) if (packed(real(w.id)) || !coming(w.id)) { waiting.delete(img); img.src = iconUrl(w.id, w.size); }
}

/** Load one pack by the manifest's word; resolves when it is in or lost. (Exported for tests.) */
export async function loadPack(name) {
  const e = manifest?.pack?.[name];
  const p = packs[name] ??= { state: 'loading' };
  if (!e || p.buf) { if (!e) { p.state = 'none'; serve(); } return; }
  p.buf = new Uint8Array(e.bytes);
  p.got = 0;
  let at = 0;
  for (const x of e.ids.split(' ')) { const i = x.lastIndexOf(':'); const len = Number(x.slice(i + 1)); where.set(x.slice(0, i), { pack: name, at, len }); at += len; }
  serve();                              // what this pack does not hold waits no longer
  let timer = null;
  const alive = () => { clearTimeout(timer); p.stalled = false; timer = setTimeout(() => { p.stalled = true; serve(); }, STALL_MS); };
  try {
    alive();
    const res = await fetchAsset(`${BASE}${name}.pack?v=${e.v}`, name === 'rest' ? { priority: 'low' } : {}, fetcher);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const add = (part) => {
      if (p.got + part.length > e.bytes) throw new Error('longer than its list');
      p.buf.set(part, p.got); p.got += part.length; alive(); serve();
    };
    if (res.body?.getReader) {
      const r = res.body.getReader();
      for (let c = await r.read(); !c.done; c = await r.read()) add(c.value);
    } else add(new Uint8Array(await res.arrayBuffer()));
    if (p.got !== e.bytes) throw new Error(`${p.got} of ${e.bytes} bytes`);
    p.state = 'in';
  } catch (err) {
    // what came before the break is good; the rest goes by PNG as before
    p.state = 'failed';
    console.warn(`icon pack ${name} did not load; its icons come one by one`, err?.message || err);
  } finally { clearTimeout(timer); serve(); }
}

/** In a page: the core pack at once, the other when the farm is up and quiet (not on a metered link). */
function startPacks() {
  loadPack('core').then(() => {
    if (globalThis.navigator?.connection?.saveData) return;
    setTimeout(() => (globalThis.requestIdleCallback ?? setTimeout)(() => { loadPack('rest'); }), REST_AFTER_MS);
  });
}

export function initIcons() {
  if (!promise) {
    const page = typeof document !== 'undefined' && typeof Blob === 'function';
    if (page) packs.core ??= { state: 'loading' };
    promise = (async () => {
      // versioned by the page's build hash (immutable, SV-05); without one, revalidated
      const build = pageBuild();
      // on a host page from the public host, from this server when that fails (option 2's data fallback)
      const res = await fetchAsset(`${BASE}manifest.json${build ? `?v=${build}` : ''}`, build ? {} : { cache: 'no-cache' }, fetcher);
      if (!res.ok) throw new Error(`icon manifest: HTTP ${res.status}`);
      manifest = await res.json();
    })();
    promise.then(() => { iconWarned = false; if (page) startPacks(); }, (err) => {
      promise = null;
      if (!packs.core?.buf) { packs.core = null; serve(); }
      const link = err instanceof TypeError || /HTTP \d+/.test(String(err?.message));   // QA r3 R3-01: a warning, once
      if (!link) console.error('icon manifest failed to load; icons are requested by id without a check', err);
      else if (!iconWarned) console.warn('icon manifest failed to load; icons are requested by id without a check', err?.message || err);
      iconWarned ||= link;
    });
  }
  return promise;
}

export function setIconOverlay(big = {}, small = {}) {
  modBig = { ...big };
  modSmall = { ...small };
}

/** Other names of an icon (`tractor` -> `machine_tractor`), from the models' aliases. */
const real = (id) => (manifest?.aliases && typeof id === 'string' && Object.hasOwn(manifest.aliases, id) ? manifest.aliases[id] : id);

export function hasIcon(id) { return Object.hasOwn(modBig, id) || !!(manifest && Object.hasOwn(manifest.ids, real(id))); }

export function iconIds() { return [...(manifest ? Object.keys(manifest.ids) : []), ...Object.keys(modBig)]; }

export function iconUrl(id, size = 128) {
  if (typeof id === 'string' && Object.hasOwn(modBig, id)) return size <= 64 ? modSmall[id] ?? modBig[id] : modBig[id];
  id = real(id);
  const known = !manifest || Object.hasOwn(manifest.ids, id);
  const name = known && typeof id === 'string' && /^[a-z0-9_]{1,40}$/.test(id) ? id : FALLBACK_ICON;
  const own = packed(name);
  if (own) return own;
  const v = manifest && manifest.hash ? `?v=${manifest.hash}` : '';
  return size <= 64 ? `${BASE}64/${name}.png${v}` : `${BASE}${name}.png${v}`;
}
