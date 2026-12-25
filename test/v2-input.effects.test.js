// The effect index of rules/actions/farming.js (v2, S1): the decor whose radius reaches a plot is read from a small
// list instead of a scan of the 81 tiles round it. It must answer exactly what the scan answered, on farms that change.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { effectNear } from '../shared/rules/actions/farming.js';
import { idsAround, canPlace } from '../shared/rules/grid.js';
import { defOf, live, CONTENT, PLACEABLES, resetDerived } from '../shared/content/index.js';
import { makeFarm, mulberry32, run, T0 } from './helpers.js';
import { Tx, applyOps } from '../shared/rules/tx.js';

const RADII = live('decor').filter((d) => d.effect && Object.values(d.effect).some((e) => e && Number.isSafeInteger(e.radius)));
const MAX_R = Math.max(...RADII.flatMap((d) => Object.values(d.effect).map((e) => e?.radius ?? 0)));
const rectOf = (o, def) => { const [w, d] = o.rot % 2 ? [def.size[1], def.size[0]] : def.size; return { x: o.x, z: o.z, w, d }; };
const dist = (a, b) => Math.max(0, a.x - (b.x + b.w - 1), b.x - (a.x + a.w - 1), a.z - (b.z + b.d - 1), b.z - (a.z + a.d - 1));

/** The version-1 scan, kept here as the reference. */
function scanned(state, o, key, pick, used = null) {
  const me = rectOf(o, defOf(o.def));
  let best = null;
  let bestId = null;
  for (const id of idsAround(state, me.x, me.z, me.w, me.d, MAX_R)) {
    const other = state.farm.objects[id];
    const od = defOf(other.def);
    const eff = od && od.effect && od.effect[key];
    if (!eff) continue;
    const p = pick(eff);
    if (!p || dist(me, rectOf(other, od)) > p.radius) continue;
    if (best === null || p.value > best || (p.value === best && id < bestId)) { best = p.value; bestId = id; }
  }
  if (used && bestId !== null && best) used.add(bestId);
  return best;
}
const PICKS = {
  bonus: (e) => (e.target === 'crops' ? { radius: e.radius, value: e.bp } : null),
  water: (e) => ({ radius: e.radius, value: 1 }),
  grow: (e) => ({ radius: e.radius, value: e.bp }),
  inSeason: (e) => ({ radius: e.radius, value: 1 }),
};
function same(s, note) {
  for (const [id, o] of Object.entries(s.farm.objects)) {
    if (o.def !== 'plot') continue;
    for (const [key, pick] of Object.entries(PICKS)) {
      const a = new Set(); const b = new Set();
      assert.equal(effectNear(s, o, key, pick, a), scanned(s, o, key, pick, b), `${note}: ${key} at ${id}`);
      assert.deepEqual([...a], [...b], `${note}: ${key} receipt at ${id}`);
    }
  }
}

test('effectNear answers what the scan answered, while decor comes, moves, turns, goes and is undone', () => {
  assert.ok(RADII.length >= 5, 'the content still has radius effects');
  for (const seed of [1, 2, 3]) {
    const rnd = mulberry32(seed);
    const s = makeFarm({ seed });
    const plots = Object.values(s.farm.objects).filter((o) => o.def === 'plot');
    const placed = [];
    let n = 0;
    for (let i = 0; i < 80; i++) {
      const tx = new Tx(s);
      const near = plots[Math.floor(rnd() * plots.length)];
      const spot = () => [near.x + Math.floor(rnd() * 13) - 6, near.z + Math.floor(rnd() * 13) - 6];
      const roll = rnd();
      if (placed.length < 3 || roll < 0.5) {
        const def = RADII[Math.floor(rnd() * RADII.length)].id;
        const [x, z] = spot();
        const rot = Math.floor(rnd() * 4);
        if (canPlace(s, def, x, z, rot) !== null) continue;
        const id = `fx.${seed}.${n++}`;
        tx.set(['farm', 'objects', id], { def, x, z, rot, placedAt: T0, by: 'p1' });
        placed.push(id);
      } else if (roll < 0.75) {
        const id = placed[Math.floor(rnd() * placed.length)];
        const o = s.farm.objects[id];
        const [x, z] = spot();
        if (canPlace(s, o.def, x, z, o.rot, id) !== null) continue;
        tx.set(['farm', 'objects', id, 'x'], x);
        tx.set(['farm', 'objects', id, 'z'], z);
      } else tx.del(['farm', 'objects', placed.splice(Math.floor(rnd() * placed.length), 1)[0]]);
      same(s, `seed ${seed} step ${i}`);
      if (rnd() < 0.2) {                                   // a refused prediction: taken back
        applyOps(s, tx.inverse());
        same(s, `seed ${seed} step ${i} undone`);
        for (const id of placed.slice()) if (!s.farm.objects[id]) placed.splice(placed.indexOf(id), 1);
        for (const id of Object.keys(s.farm.objects)) if (id.startsWith('fx.') && !placed.includes(id)) placed.push(id);
      }
    }
    // planting and harvesting move no decor: the list stays right through them
    run(s, 'plant', { ids: Object.keys(s.farm.objects).filter((id) => id.startsWith('home.0.')), crop: 'wheat' });
    same(s, `seed ${seed} planted`);
  }
});

test('a mod that changes an effect (or gives a decor one) is seen at once', () => {
  const s = makeFarm();
  const plot = s.farm.objects['home.0.0'];
  const at = [];
  for (let dz = -3; dz <= 3; dz++) for (let dx = -3; dx <= 3; dx++) if (canPlace(s, 'garden_gnome', plot.x + dx, plot.z + dz, 0) === null) at.push([plot.x + dx, plot.z + dz]);
  const tx = new Tx(s);
  tx.set(['farm', 'objects', 'fx.gnome.0'], { def: 'garden_gnome', x: at[0][0], z: at[0][1], rot: 0, placedAt: T0, by: 'p1' });
  assert.equal(effectNear(s, plot, 'water', PICKS.water), null);
  const base = defOf('garden_gnome');
  const put = (d) => { Map.prototype.set.call(CONTENT.decor, d.id, d); Map.prototype.set.call(PLACEABLES, d.id, d); resetDerived(); };
  try {
    put({ ...base, effect: { water: { radius: 3 } } });
    assert.equal(effectNear(s, plot, 'water', PICKS.water), 1);
  } finally { put(base); }
  assert.equal(effectNear(s, plot, 'water', PICKS.water), null);
});
