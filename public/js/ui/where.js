// Where a goal's things stand (v2): "Harvest 29 crops" was right and the field in view was bare; they lay in three places.
//
//   placesOf(spots) -> [{ n, x, z, gh, key }]     spots ({ x, z, gh? }) lying together, biggest group first; x, z: the
//                                                 spot nearest the group's middle (a tile to look at). Pure.
//   goalSpots(state, card, now) -> spots | null   the things a collect or plant card counts. Pure.
//   landmarkBy(state, place) -> def id | null     the building or home a player would name it by. Pure.
//   whereText(state, places, i) -> string         "11 by the Coop, place 1 of 3"
import { defOf, CONTENT } from '../../../shared/content/index.js';
import { t, N } from '../i18n/index.js';

export const WHERE = Object.freeze({ gap: 5, near: 9 });       // tiles: two things this far apart are two places; a landmark names a place this near

export function placesOf(spots, { gap = WHERE.gap } = {}) {
  const left = new Set([...spots].sort((a, b) => a.x - b.x || a.z - b.z));
  const out = [];
  while (left.size) {
    const [first] = left;
    left.delete(first);
    const group = [first];
    for (const a of group) {
      for (const b of left) if (Boolean(a.gh) === Boolean(b.gh) && Math.max(Math.abs(a.x - b.x), Math.abs(a.z - b.z)) <= gap) { left.delete(b); group.push(b); }
    }
    const mx = group.reduce((s, p) => s + p.x, 0) / group.length;
    const mz = group.reduce((s, p) => s + p.z, 0) / group.length;
    const mid = group.reduce((a, b) => (Math.hypot(b.x - mx, b.z - mz) < Math.hypot(a.x - mx, a.z - mz) ? b : a));
    out.push({ n: group.reduce((s, p) => s + (p.n ?? 1), 0), x: mid.x, z: mid.z, gh: Boolean(first.gh), key: `${mid.gh ? 'g' : ''}${Math.round(mx / 4)},${Math.round(mz / 4)}` });
  }
  return out.sort((a, b) => b.n - a.n || a.x - b.x || a.z - b.z);
}

export function goalSpots(state, card, now) {
  const dom = card?.kind === 'plant' ? 'empty' : card?.kind === 'collect' ? card.domain : null;
  if (!dom) return null;
  const objs = state.farm.objects;
  const out = [];
  const add = (o) => { if (o && Number.isFinite(o.x)) out.push({ x: o.x, z: o.z, gh: o.gh !== undefined }); };
  for (const id of Object.keys(objs).sort()) {
    const o = objs[id];
    if (o.def === 'plot') {
      if (dom === 'empty' ? !o.crop : dom === 'fields' && o.crop && o.crop.giant === undefined && o.crop.readyAt <= now) add(o);
    } else if (dom !== 'empty' && dom !== 'fields' && Number.isSafeInteger(o.readyAt) && o.readyAt <= now) {
      if (typeof o.home === 'string') { if (dom === 'barnyard') add(objs[o.home]); }
      else if (dom === (CONTENT.trees.has(o.def) ? 'orchard' : 'workshop')) add(o);
    }
  }
  return out;
}

export function landmarkBy(state, place) {
  if (place.gh) return 'greenhouse';
  let best = null;
  let bestD = WHERE.near;
  for (const id of Object.keys(state.farm.objects).sort()) {
    const o = state.farm.objects[id];
    const d = defOf(o.def);
    if (!d || !Number.isFinite(o.x) || !['landmark', 'home', 'building'].includes(d.kind)) continue;
    const [w, h] = d.size ?? [1, 1];
    // to its nearest edge, not its corner: a barn four tiles wide is beside all of the plots along it
    const dx = Math.max(o.x - place.x, 0, place.x - (o.x + w - 1));
    const dz = Math.max(o.z - place.z, 0, place.z - (o.z + h - 1));
    const dist = Math.hypot(dx, dz) + (w * h < 4 ? 2 : 0);       // a mailbox names nothing while a house stands near
    if (dist < bestD) { best = o.def; bestD = dist; }
  }
  return best;
}

export function whereText(state, places, i) {
  const p = places[i];
  const at = landmarkBy(state, p);
  const params = { n: p.n, at: at ? N(at) : null, i: i + 1, of: places.length };
  return t(at === 'greenhouse' ? 'v2-uicore.where.in' : at === 'order_board' ? 'v2-uicore.where.byName' : at ? 'v2-uicore.where.by' : 'v2-uicore.where.out', params);
}
