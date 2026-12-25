// Version 2 (`polish`): does a ray meet the thing itself, not only the box round it? A box is a friendly target for a
// finger, but the Barn's box covers eight plots beside its sloping roof that a player sees and taps: the Barn opened. The
// picker (picking.js) asks here when a plot lies under the finger.
//
//   rayGeometry(geo, o, d) -> t | null                     nearest hit on an indexed or plain geometry (both sides); pure
//   shapePicked(kind, size) -> bool                        only what is two tiles deep and no tree: a scarecrow's, a lamp's or a
//                                                          tree's box is the friendly target a finger needs, and stays it
//   toLocal(rec, o, d) -> { o, d }                         a world ray in the space of an instance { x, z, yaw, scale, stretch }
const E = 1e-9;

export const shapePicked = (kind, size) => kind !== 'tree' && Array.isArray(size) && Math.min(size[0], size[1]) >= 2;

export function toLocal({ x = 0, y = 0, z = 0, yaw = 0, scale = 1, stretch = null }, o, d) {
  const c = Math.cos(yaw); const s = Math.sin(yaw); const [sx, sz] = stretch || [1, 1]; const k = scale || 1;
  const turn = (px, pz) => [px * c - pz * s, px * s + pz * c];            // the inverse of a turn by yaw about y
  const [ox, oz] = turn(o.x - x, o.z - z); const [dx, dz] = turn(d.x, d.z);
  // (the direction is scaled with the space, so t stays in world metres)
  return { o: { x: ox / (k * sx), y: (o.y - y) / k, z: oz / (k * sz) }, d: { x: dx / (k * sx), y: d.y / k, z: dz / (k * sz) } };
}

export function rayGeometry(geo, o, d) {
  const P = geo.getAttribute('position').array; const st = geo.getAttribute('position').itemSize;
  const I = geo.getIndex()?.array; const n = I ? I.length : P.length / st;
  let best = Infinity;
  for (let i = 0; i < n; i += 3) {
    const a = (I ? I[i] : i) * st; const b = (I ? I[i + 1] : i + 1) * st; const c = (I ? I[i + 2] : i + 2) * st;
    const e1x = P[b] - P[a]; const e1y = P[b + 1] - P[a + 1]; const e1z = P[b + 2] - P[a + 2];
    const e2x = P[c] - P[a]; const e2y = P[c + 1] - P[a + 1]; const e2z = P[c + 2] - P[a + 2];
    const hx = d.y * e2z - d.z * e2y; const hy = d.z * e2x - d.x * e2z; const hz = d.x * e2y - d.y * e2x;
    const det = e1x * hx + e1y * hy + e1z * hz;
    if (det > -E && det < E) continue;
    const f = 1 / det; const sx = o.x - P[a]; const sy = o.y - P[a + 1]; const sz = o.z - P[a + 2];
    const u = f * (sx * hx + sy * hy + sz * hz);
    if (u < 0 || u > 1) continue;
    const qx = sy * e1z - sz * e1y; const qy = sz * e1x - sx * e1z; const qz = sx * e1y - sy * e1x;
    const v = f * (d.x * qx + d.y * qy + d.z * qz);
    if (v < 0 || u + v > 1) continue;
    const t = f * (e2x * qx + e2y * qy + e2z * qz);
    if (t > 1e-4 && t < best) best = t;
  }
  return best < Infinity ? best : null;
}
