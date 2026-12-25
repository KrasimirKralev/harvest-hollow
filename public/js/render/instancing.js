// Batches: one BatchedMesh per material family (GDD §8.6, App. F: BatchedMesh + vertex colours by default),
// keyed by models.js keys. Owned by the render-world lane.
//
//   createBatch({ name, material, instances, vertices, indices, castShadow, receiveShadow, colors }) -> batch
//     batch.mesh                    the THREE.BatchedMesh (add it to a layer)
//     batch.add(key, matrix, color?) -> handle      one instance of the model `key`
//     batch.setKey(handle, key)     swap the model (a crop stage change is one call, tech §10.3)
//     batch.setMatrix(handle, m) / batch.setColor(handle, color) / batch.setVisible(handle, bool)
//     batch.remove(handle)
//     batch.keyOf(handle) / batch.count / batch.stats()
//     batch.onSwap(fn(key, { arrives }))   a key's placeholder was replaced by the real model (bounds changed); arrives:
//                                   it was hidden (hidePlaceholders), so the object appears now
//     batch.missingWhere(vis)       keys still without their model among the instances vis(x, z, key) accepts (metres)
//     batch.define(key, geometry)   a procedural geometry under a key of our own ('hh:fence_rail' ...)
//     batch.onChange(fn)            any add / remove / setKey / setMatrix / setColor / setVisible (static batches:
//                                   index.js refreshes the shadow cache and the cull list on it)
//   Geometry comes from models.geometryFor(key) once it is prepared; until then a placeholder box of the
//   key's footprint stands in and is swapped in place when models.ready(key) resolves. Capacity grows by
//   doubling (BatchedMesh.setInstanceCount / setGeometrySize), never by rebuilding the batch.
//   The batch draws everything in one multi-draw call (plus one per shadow pass when it casts shadows).
//   QA r3 R3-01: a placeholder whose model failed to load is asked for again (every live batch, after retryDelay, on a
//   wake, on a late manifest): batch.retryPlaceholders(), batch.placeholderAt(h) -> bool, retryAllPlaceholders()
import * as THREE from 'three';
import { models, retryDelay, onWake } from './models.js';

// R3-01: one shared retry timer (a failure anywhere arms it; a success resets the backoff)
const liveBatches = new Set();
let retryN = 0;
let retryTimer = null;
export function retryAllPlaceholders() {
  if (retryTimer) { clearTimeout(retryTimer); retryTimer = null; }
  for (const b of [...liveBatches]) b.retryPlaceholders();
}
function scheduleRetry() {
  if (retryTimer) return;
  retryTimer = setTimeout(() => { retryTimer = null; retryAllPlaceholders(); }, retryDelay(retryN++));
  if (retryTimer && typeof retryTimer === 'object') retryTimer.unref?.();
}
// v2 S5.5 (load lane): while the boot's first models arrive, an object whose model is on its way draws nothing and grows
// in when it comes, instead of standing there as a tan box. Off everywhere else, and off again on a link so slow that
// the boxes are worth seeing (render/index.js decides).
let hideBoxes = false;
/** Boxes for models on their way: hidden (true) or shown (false: every box still missing its model comes up now). */
export function hidePlaceholders(on) {
  if (hideBoxes === Boolean(on)) return;
  hideBoxes = Boolean(on);
  if (!hideBoxes) for (const b of [...liveBatches]) b.showPlaceholders();
}
const NOTHING = (() => {
  const g = new THREE.BufferGeometry();
  for (const [name, size] of [['position', 3], ['normal', 3], ['color', 3], ['sway', 1]]) g.setAttribute(name, new THREE.BufferAttribute(new Float32Array(3 * size), size));
  g.setIndex(new THREE.BufferAttribute(new Uint16Array([0, 1, 2]), 1));
  g.boundingBox = new THREE.Box3(new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, 0, 0));
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0, 0), 0);
  return g;
})();

let retryWired = false;
function wireRetry() {
  if (retryWired) return;
  retryWired = true;
  // QA r4 R4-02: a wake starts the backoff over
  onWake(() => { retryN = 0; retryAllPlaceholders(); });
  models.onManifest(retryAllPlaceholders);
}

/**
 * Mirror every instance of `src` into `dst` under `mapKey(key)` (RD-13, QA wave 2: the static shadow map is drawn from
 * the twins in a pass of its own; release 1.0 QA r1 R-03: the objects view maps each key to itself, so a building casts
 * through the model it draws, never a far-band stand-in whose roof stripes the real one). add / setKey / setMatrix /
 * setVisible / remove / define on `src` are wrapped in place; `dst` keeps one twin per live `src` handle.
 * `src.setMatrixOwn(h, m)` moves only the source instance (animated parts: the twin's shadow stays static).
 */
export function mirrorBatch(src, dst, mapKey) {
  const twin = new Map();
  const { add, setKey, setMatrix, setVisible, remove, define } = src;
  src.define = (key, g) => { define(key, g); dst.define(key, g); };
  src.add = (key, m, c) => { const h = add(key, m, c); twin.set(h, dst.add(mapKey(key), m)); return h; };
  src.setKey = (h, key) => { setKey(h, key); const t = twin.get(h); if (t !== undefined) dst.setKey(t, mapKey(key)); };
  src.setMatrix = (h, m) => { setMatrix(h, m); const t = twin.get(h); if (t !== undefined) dst.setMatrix(t, m); };
  // a part that moves every frame (the windmill's sails) keeps its twin where it was: mirroring the spin re-drew the
  // whole static shadow map on every frame (mobile wave: 31 of 31 frames on the L20 farm)
  src.setMatrixOwn = (h, m) => setMatrix(h, m);
  src.setVisible = (h, v) => { setVisible(h, v); const t = twin.get(h); if (t !== undefined) dst.setVisible(t, v); };
  src.remove = (h) => { remove(h); const t = twin.get(h); if (t !== undefined) { dst.remove(t); twin.delete(h); } };
  return { twinOf: (h) => twin.get(h), get count() { return twin.size; } };
}

/** Next capacity for `need` slots starting from `cap` (doubling; exported for tests). */
/**
 * Level of detail for a batch (GDD §8.3 / §8.6): an instance draws under `mapKey(key)` (its far-band twin, a quarter
 * of the triangles) while the whole view is in the far band (`set(true)`), or while the instance itself stands `far`
 * metres or more from the eye (`setEye`, +-5 % hysteresis per instance: a busy L40 farm at 65 m, still the mid band,
 * was 311-367k triangles with every building and crop at full detail). `keyOf` keeps answering the logical key, so
 * callers that compare keys never notice; `add` / `setKey` / `setMatrix` / `remove` are wrapped in place.
 */
export function bandKeys(src, mapKey, { far = 60 } = {}) {
  const logical = new Map();                // handle -> logical key
  const pos = new Map();                    // handle -> [x, y, z] (world, from its matrix)
  const farH = new Set();                   // handles beyond `far` of the eye
  const { add, setKey, setMatrix, remove, keyOf } = src;
  let on = false;
  let eye = null;
  let scale = 1;
  const at = (m) => (m && m.elements ? [m.elements[12], m.elements[13], m.elements[14]] : null);
  const dist = (p) => Math.hypot(p[0] - eye.x, p[1] - eye.y, p[2] - eye.z) * scale;
  const rekey = (h) => { const k = logical.get(h); setKey(h, on || farH.has(h) ? mapKey(k) : k); };
  /** Re-judge one instance against the eye; true when its side changed. */
  const judge = (h) => {
    const p = pos.get(h);
    if (!eye || !p) return false;
    const was = farH.has(h);
    const now = dist(p) >= far * (was ? 0.95 : 1.05);
    if (now === was) return false;
    if (now) farH.add(h); else farH.delete(h);
    return true;
  };
  src.add = (key, m, c) => {
    const p = at(m);
    const beyond = Boolean(eye && p && dist(p) >= far * 1.05);
    const h = add(on || beyond ? mapKey(key) : key, m, c);
    logical.set(h, key);
    if (p) pos.set(h, p);
    if (beyond) farH.add(h);
    return h;
  };
  src.setKey = (h, key) => { logical.set(h, key); rekey(h); };
  src.setMatrix = (h, m) => {
    setMatrix(h, m);
    const p = at(m);
    if (!p || !logical.has(h)) return;
    pos.set(h, p);
    if (judge(h) && !on) rekey(h);
  };
  src.keyOf = (h) => (logical.has(h) ? logical.get(h) : keyOf(h));
  src.remove = (h) => { remove(h); logical.delete(h); pos.delete(h); farH.delete(h); };
  return {
    get on() { return on; },
    /** The far band: every instance draws its twin (false: each by its own distance again). */
    set(v) {
      if (Boolean(v) === on) return;
      on = Boolean(v);
      if (!on) for (const h of logical.keys()) judge(h);
      for (const h of logical.keys()) rekey(h);
    },
    /** The eye moved (`s` scales distances like the zoom band's lodDistance): returns how many instances swapped. */
    setEye(e, s = 1) {
      eye = { x: e.x, y: e.y, z: e.z };
      scale = s > 0 ? s : 1;
      if (on) return 0;
      let n = 0;
      for (const h of logical.keys()) if (judge(h)) { rekey(h); n++; }
      return n;
    },
    /** Is this instance drawing its twin now? */
    isFar(h) { return on || farH.has(h); },
  };
}

export function grownCapacity(cap, need) {
  let c = Math.max(1, cap);
  while (c < need) c *= 2;
  return c;
}

export function createBatch({ name, material, instances = 256, vertices = 1 << 16, indices = 1 << 17,
  castShadow = false, receiveShadow = true, colors = false, prepare = null, finish = null } = {}) {
  let mesh = new THREE.BatchedMesh(instances, vertices, indices, material);
  mesh.name = name;
  mesh.castShadow = castShadow;
  mesh.receiveShadow = receiveShadow;
  mesh.sortObjects = false;                 // opaque: sorting only costs (tech §10.12)
  mesh.perObjectFrustumCulled = true;
  mesh.frustumCulled = false;               // the batch spans the farm; per-object culling does the work
  // a batch whose instances get colours: its shader is the coloured one from the start. three makes the colour texture at
  // the first setColorAt, which is a new shader in the middle of a stroke (the first crop of a fresh farm, the first
  // building touched): 63 ms on a slow phone (v2 load lane)
  if (colors) mesh._initColorsTexture?.();
  let maxInstances = instances;
  let maxVertices = vertices;
  let maxIndices = indices;
  let usedVertices = 0;
  let usedIndices = 0;
  let live = 0;
  const geoIds = new Map();                 // key -> { id, real }
  const byKey = new Map();                  // key -> Set<handle>
  const keyOfHandle = new Map();            // handle -> key
  const swapFns = new Set();
  const changeFns = new Set();
  const changed = () => { for (const fn of changeFns) fn(); };
  const pendingReady = new Set();
  const at = new THREE.Matrix4();

  function reserve(geo) {
    const v = geo.getAttribute('position').count;
    const i = geo.getIndex() ? geo.getIndex().count : 0;
    if (usedVertices + v > maxVertices || usedIndices + i > maxIndices) {
      maxVertices = grownCapacity(maxVertices, usedVertices + v);
      maxIndices = grownCapacity(maxIndices, usedIndices + i);
      mesh.setGeometrySize(maxVertices, maxIndices);
    }
    usedVertices += v;
    usedIndices += i;
  }

  /** `finish(key, geo)` runs on every geometry that enters the batch, placeholders and our own shapes too (v2: an extra
   *  vertex attribute, roof-detail.js: a BatchedMesh wants the same attributes on all of them). */
  function addGeo(geo, key = '') {
    const g = finish ? finish(key, geo) : geo;
    reserve(g);
    return mesh.addGeometry(g);
  }

  /** `prepare(key, geo)` may hand back another geometry for a model as it is loaded (v2: crop-dress.js), never a changed one. */
  const dress = (key, geo) => (prepare ? prepare(key, geo) : geo);
  function swapToReal(key) {
    const g = geoIds.get(key);
    if (!g || g.real || !mesh) return;
    const geo = models.geometryFor(key);
    if (!geo) return;
    swapGeo(key, addGeo(dress(key, geo), key), true);
    for (const fn of swapFns) fn(key, { arrives: g.hidden === true });
  }

  function swapGeo(key, id, real) {
    const old = geoIds.get(key).id;
    geoIds.set(key, { id, real });
    for (const h of byKey.get(key) || []) mesh.setGeometryIdAt(h, id);
    try { mesh.deleteGeometry(old); } catch { /* still referenced: harmless */ }
  }

  // a failure keeps the placeholder (live instances use its id) and arms the retry; assets.js warns once per file
  function request(key) {
    if (pendingReady.has(key) || !models.has(key)) return;
    pendingReady.add(key);
    models.ready(key).then(() => { pendingReady.delete(key); retryN = 0; swapToReal(key); },
      () => { pendingReady.delete(key); if (mesh) scheduleRetry(); });
  }

  function geometryId(key) {
    let g = geoIds.get(key);
    if (g) return g.id;
    const real = models.geometryFor(key);
    if (real) {
      g = { id: addGeo(dress(key, real), key), real: true };
    } else {
      const hidden = hideBoxes && models.has(key);
      g = { id: addGeo(hidden ? NOTHING : models.placeholder(key)), real: false, hidden };
      request(key);               // without the manifest: asked again when it arrives
    }
    geoIds.set(key, g);
    return g.id;
  }

  function track(handle, key) {
    let set = byKey.get(key);
    if (!set) { set = new Set(); byKey.set(key, set); }
    set.add(handle);
    keyOfHandle.set(handle, key);
  }
  function untrack(handle) {
    const key = keyOfHandle.get(handle);
    if (key === undefined) return;
    byKey.get(key)?.delete(handle);
    keyOfHandle.delete(handle);
  }

  wireRetry();
  const batch = {
    get mesh() { return mesh; },
    get count() { return live; },
    retryPlaceholders() {
      if (!mesh) return;
      for (const [key, g] of geoIds) {
        if (g.real || pendingReady.has(key) || !models.has(key)) continue;
        if (models.geometryFor(key)) swapToReal(key); else request(key);
      }
    },
    /** Hidden boxes come up (hidePlaceholders(false)): their models are not in yet. */
    showPlaceholders() {
      if (!mesh) return;
      let n = 0;
      for (const [key, g] of [...geoIds]) if (g.hidden) { swapGeo(key, addGeo(models.placeholder(key)), false); n++; }
      if (n && changeFns.size) changed();
    },
    /** The keys whose model is not in, of the instances a predicate accepts (vis(x, z, key), x and z in metres). */
    missingWhere(vis) {
      const out = [];
      for (const [key, g] of geoIds) {
        if (g.real || !mesh || !models.has(key)) continue;
        for (const h of byKey.get(key) || []) {
          mesh.getMatrixAt(h, at);
          if (vis(at.elements[12], at.elements[14], key)) { out.push(key); break; }
        }
      }
      return out;
    },
    /** This instance draws a placeholder box now (its drawn key, a far twin included). */
    placeholderAt(h) {
      const k = keyOfHandle.get(h);
      const g = k === undefined ? null : geoIds.get(k);
      return Boolean(g && !g.real);
    },
    /** Register a procedural geometry under a key of our own (same attribute set as the models). */
    define(key, geometry) {
      if (geoIds.has(key)) return;
      geoIds.set(key, { id: addGeo(geometry, key), real: true });
    },
    add(key, matrix, color) {
      const gid = geometryId(key);
      if (live + 1 > maxInstances) {
        maxInstances = grownCapacity(maxInstances, live + 1);
        mesh.setInstanceCount(maxInstances);
      }
      const h = mesh.addInstance(gid);
      live++;
      if (matrix) mesh.setMatrixAt(h, matrix);
      if (color) mesh.setColorAt(h, color);
      track(h, key);
      if (changeFns.size) changed();
      return h;
    },
    setKey(h, key) {
      if (keyOfHandle.get(h) === key) return;
      mesh.setGeometryIdAt(h, geometryId(key));
      untrack(h);
      track(h, key);
      if (changeFns.size) changed();
    },
    keyOf(h) { return keyOfHandle.get(h); },
    setMatrix(h, m) { mesh.setMatrixAt(h, m); if (changeFns.size) changed(); },
    getMatrix(h, m) { return mesh.getMatrixAt(h, m); },
    setColor(h, c) { mesh.setColorAt(h, c); if (changeFns.size) changed(); },
    setVisible(h, v) { mesh.setVisibleAt(h, v); if (changeFns.size) changed(); },
    remove(h) {
      if (!keyOfHandle.has(h)) return;
      untrack(h);
      mesh.deleteInstance(h);
      live--;
      if (changeFns.size) changed();
    },
    onSwap(fn) { swapFns.add(fn); return () => swapFns.delete(fn); },
    onChange(fn) { changeFns.add(fn); return () => changeFns.delete(fn); },
    stats() { return { instances: live, maxInstances, geometries: geoIds.size, vertices: usedVertices, maxVertices }; },
    dispose() { liveBatches.delete(batch); mesh.dispose(); mesh = null; },
  };
  liveBatches.add(batch);
  return batch;
}
