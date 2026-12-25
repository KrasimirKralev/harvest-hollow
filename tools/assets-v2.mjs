// Version 2 models (the art lane, 2026-12): the four machines of the Machine Shed, the merchant's wagon and the prizes of
// Winter Lights. All self-made from three.js primitives with the helpers of tools/build-assets.mjs, which loads this file
// (loadV2()) and registers register()'s jobs like its own. Same rules: metres, origin at the footprint's centre on the
// ground, front (+Z) toward the player at rot 0, one primitive per key, <= 40 KB a file.
//
// KEYS (docs/agent-briefs/v2-scope.md section 5): the bare names of the contract, no family prefix.
//   machine_tractor 2x1, machine_feedcart 1x1, machine_foreman 2x1, machine_shaker 1x1, wagon_merchant 2x1,
//   lantern_post 1x1, snowman_1 / _2 / _3 1x1, light_string 2x1, holiday_tree 1x1, sleigh 2x1, ice_rink 3x3, hat_knitted
//
// MOVING PARTS. A key with parts lists them: info(key).parts = ['machine_tractor:wheel_rl', ...]. Each part is a key of
// its own, modelled about its pivot, with { part: true, of, name, pivot: [x, y, z], axis: 'x'|'y'|'z', radius? }.
// models.clone(key) gives a Group of the body and one Mesh per part, already standing at its pivot and named `name`
// ('wheel_rl'), so a view turns object.getObjectByName('wheel_rl').rotation.z. geometryFor(key) is the body alone.
// Vehicles drive toward +X (info.forward = 'x'): rolling d metres turns a wheel by rotation.z -= d / radius.
//
// ANCHORS (metres, model space): info.anchors = { seat, exhaust, smoke, counter, hitch, lamps: [[x, y, z]], bulbs: [[x, y, z]] }.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';

export function register(B) {
  const { job, item, box, cyl, cone, ball, torus, blob, lathe, leaf, xform, mergeAll, P, shade, sway, crease, tube, around, mottle, rng, alias } = B;
  const PI = Math.PI;
  // ---- palette: one bold hue a machine, so four of them in a row are told apart at a glance and from the red barn
  const RED = '#D8432F'; const RED_D = '#A9301F'; const CREAM = '#F7E9C8'; const TYRE = '#3B3735'; const TYRE_L = '#4D4845';
  const IRON = '#53555C'; const IRON_D = '#3A3B41'; const STEEL = '#AEB6BF'; const BRASS = '#E0A93A'; const GOLD = '#F0BE45';
  const WOOD = '#C98F52'; const WOOD_D = '#94602F'; const WOOD_L = '#E0B074'; const LEATHER = '#8A4F2B';
  const TEAL = '#2C8F8B'; const TEAL_D = '#1F6D6B'; const PLUM = '#8C3F63'; const BLUE = '#3F8FCB'; const BLUE_D = '#2C6A9C';
  const ORANGE = '#EE8A2C'; const ORANGE_D = '#C56A17'; const GREEN = '#4C9A3E'; const GREEN_D = '#2F7436'; const FIR = '#2F7D4A';
  const LAMP = '#FFE08A';                       // models.js LAMP_GLASS: this exact colour glows at night
  const GLASS = '#9FD3E8';                      // models.js GLASS: window panes, lit at night
  const SNOW = '#F4F8FF'; const ICE = '#ABDCF0'; const COAL = '#2E2C30'; const CARROT = '#F28A2A';

  // ---- small kit ----------------------------------------------------------------------------------------------------
  /** A box with rounded edges standing on y (108 triangles): the machines' sheet metal. */
  const rbox = (w, h, d, r, hex, o = {}) => xform(P(new RoundedBoxGeometry(w, h, d, 1, r), hex, { creaseDeg: 50 }), { ...o, y: h / 2 + (o.y || 0) });
  /** A small smooth bead: bulbs, baubles, berries, buttons (w x h segments: 6 x 4 = 36 triangles). */
  const bead = (r, hex, o = {}, w = 6, h = 4) => xform(P(new THREE.SphereGeometry(r, w, h), hex, { creaseDeg: 89 }), o);
  /** A flat outline in the X-Y plane extruded along Z about z = 0. pts: [[x, y], ...] or a THREE.Shape. */
  const plate = (pts, depth, hex, { bevel = 0, seg = 6, deg = 40 } = {}) => {
    const s = pts instanceof THREE.Shape ? pts : new THREE.Shape(pts.map(([x, y]) => new THREE.Vector2(x, y)));
    const g = new THREE.ExtrudeGeometry(s, { depth, bevelEnabled: bevel > 0, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 1, curveSegments: seg });
    g.translate(0, 0, -depth / 2);
    return P(g, hex, { creaseDeg: deg });
  };
  /** A sector of a ring (fenders, arches) in the X-Y plane from a0 to a1, extruded along Z. */
  const arc = (r0, r1, a0, a1, depth, hex, seg = 8) => {
    const s = new THREE.Shape();
    s.absarc(0, 0, r1, a0, a1, false);
    s.absarc(0, 0, r0, a1, a0, true);
    return plate(s, depth, hex, { seg });
  };
  /** Scale the top of a geometry (y above mid) in x / z: tapered bins, hoods. */
  const taper = (g, { x = 1, z = 1, y0, y1 } = {}) => {
    g.computeBoundingBox();
    const lo = y0 ?? g.boundingBox.min.y; const hi = y1 ?? g.boundingBox.max.y;
    const p = g.getAttribute('position');
    for (let i = 0; i < p.count; i++) {
      const t = Math.min(1, Math.max(0, (p.getY(i) - lo) / (hi - lo)));
      p.setX(i, p.getX(i) * (1 + (x - 1) * t)); p.setZ(i, p.getZ(i) * (1 + (z - 1) * t));
    }
    return crease(g, 50);
  };
  /** A rod from a to b. */
  const rod = (a, b, r, hex, seg = 6) => {
    const A = new THREE.Vector3(...a); const d = new THREE.Vector3(...b).sub(A); const len = d.length();
    const g = P(new THREE.CylinderGeometry(r, r, len, seg), hex, { creaseDeg: 50 });
    g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize()));
    g.translate(A.x + (b[0] - a[0]) / 2, A.y + (b[1] - a[1]) / 2, A.z + (b[2] - a[2]) / 2);
    return g;
  };
  /** A tractor tyre about the origin, axis Z: a dark tyre with lugs, a coloured dished rim, a hub with bolts. */
  const tyre = (R, W, { rim = CREAM, hub = RED, lugs = 16, seg = 16, bolts = 5 } = {}) => {
    const r = R * 0.62;
    const prof = [[r, -W / 2], [R * 0.9, -W / 2], [R * 0.97, -W * 0.3], [R * 0.97, W * 0.3], [R * 0.9, W / 2], [r, W / 2], [r, -W / 2]];
    const parts = [xform(P(new THREE.LatheGeometry(prof.map(([x, y]) => new THREE.Vector2(x, y)), seg), TYRE, { creaseDeg: 35 }), { rx: PI / 2 })];
    for (let i = 0; i < lugs; i++) {          // left, right, left: half the lugs of a real one reads the same
      const s = i % 2 ? 1 : -1; const a = (i / lugs) * PI * 2;
      parts.push(xform(box(R * 0.13, W * 0.62, R * 0.13, TYRE_L, { y: -W * 0.31 }), { rx: PI / 2, ry: s * 0.35 }).applyMatrix4(new THREE.Matrix4().makeTranslation(0, R * 0.965, s * W * 0.18)).applyMatrix4(new THREE.Matrix4().makeRotationZ(a)));
    }
    for (const s of [-1, 1]) {
      parts.push(xform(lathe([[0, 0.0], [r * 0.42, 0.0], [r * 0.8, -0.05], [r * 1.02, 0.025]], seg, rim, 30), { rx: s * (PI / 2), z: s * W * 0.4 }));
      parts.push(xform(cyl(r * 0.3, r * 0.36, 0.07, 8, hub, { y: -0.035 }), { rx: s * (PI / 2), z: s * (W * 0.4 + 0.03) }));
      for (let i = 0; i < bolts; i++) { const a = (i / 5) * PI * 2; parts.push(bead(r * 0.075, STEEL, { x: Math.cos(a) * r * 0.55, y: Math.sin(a) * r * 0.55, z: s * W * 0.38 }, 4, 2)); }
    }
    return mergeAll(parts);
  };
  /** A wooden cart wheel about the origin, axis Z. */
  const cartWheel = (R, W, { rim = WOOD_D, spoke = WOOD_L, tyreHex = IRON, n = 8, hub = BRASS } = {}) => {
    const parts = [arcRing(R, R * 0.93, W, tyreHex, 16), arcRing(R * 0.94, R * 0.78, W * 0.86, rim, 16)];
    for (let i = 0; i < n; i++) parts.push(box(R * 0.12, R * 0.74, W * 0.5, spoke, { y: R * 0.12 }).applyMatrix4(new THREE.Matrix4().makeRotationZ((i / n) * PI * 2)));
    parts.push(xform(cyl(R * 0.17, R * 0.17, W * 1.25, 10, rim, { y: -W * 0.625 }), { rx: PI / 2 }), xform(cyl(R * 0.1, R * 0.1, W * 1.6, 8, hub, { y: -W * 0.8 }), { rx: PI / 2 }));
    return mergeAll(parts);
  };
  /** A full ring in the X-Y plane, extruded along Z. */
  function arcRing(r1, r0, depth, hex, seg) {
    const prof = [[r0, -depth / 2], [r1, -depth / 2], [r1, depth / 2], [r0, depth / 2], [r0, -depth / 2]];
    return xform(P(new THREE.LatheGeometry(prof.map(([x, y]) => new THREE.Vector2(x, y)), seg), hex, { creaseDeg: 40 }), { rx: PI / 2 });
  }
  /** A lantern about its hanging point (y = 0 is the ring on top). */
  const lantern = (s = 1, { frame = IRON_D, cap = null } = {}) => mergeAll([
    xform(torus(0.035 * s, 0.01 * s, frame, {}, 4, 8), { y: -0.03 * s }), xform(cone(0.13 * s, 0.1 * s, 6, cap || frame), { y: -0.16 * s }),
    cyl(0.085 * s, 0.075 * s, 0.17 * s, 6, LAMP, { y: -0.33 * s }, 20), cyl(0.105 * s, 0.105 * s, 0.03 * s, 6, frame, { y: -0.36 * s }, 20),
    ...around(6, 0.088 * s, () => box(0.014 * s, 0.18 * s, 0.014 * s, frame, { y: -0.335 * s }))]);
  /** A snow heap: a flattened lump, bluish at its foot. */
  const heap = (r, { h = 0.35, seed = 1, sx = 1, sz = 1, detail = 1 } = {}) => shade(xform(blob(r, SNOW, { seed, amp: 0.16, detail, sy: h, sx, sz, flatBottom: 0.05 }), { y: 0.02 }), { bottom: 0.86, top: 1.0 });
  /** A snow cap along a beam: a rounded white bar w x d, lying on y. */
  const snowBar = (w, d, h = 0.07, o = {}) => rbox(w, h, d, Math.min(h, d) * 0.45, SNOW, o);
  /** A wrapped gift. */
  const gift = (w, h, d, hex, band = GOLD, o = {}) => xform(mergeAll([box(w, h, d, hex), box(w * 1.03, h * 1.02, d * 0.18, band), box(w * 0.18, h * 1.02, d * 1.03, band),
    ...[-1, 1].map((s) => xform(torus(w * 0.13, w * 0.045, band, {}, 4, 8), { y: h + w * 0.1, x: s * w * 0.12, rz: s * 0.5 }))]), o);
  /** A six-armed snowflake sign in the X-Y plane. */
  const snowflake = (r, hex = SNOW, t = 0.04) => mergeAll(Array.from({ length: 6 }, (_, i) => mergeAll([box(t, r, t, hex), ...[-1, 1].map((s) => xform(box(t * 0.85, r * 0.36, t * 0.9, hex), { rz: s * 0.8 }).translate(-s * r * 0.0, r * 0.52, 0))])
    .applyMatrix4(new THREE.Matrix4().makeRotationZ((i / 6) * PI * 2))));
  /** A five-pointed star with thickness, standing on y = 0. */
  const star = (r, hex = GOLD, depth = 0.08) => {
    const pts = Array.from({ length: 10 }, (_, i) => { const a = PI / 2 + (i / 10) * PI * 2; const q = i % 2 ? r * 0.46 : r; return [Math.cos(a) * q, Math.sin(a) * q]; });
    return plate(pts, depth * 0.4, hex, { bevel: depth * 0.3, deg: 20 }).translate(0, r * 0.81, 0);
  };
  const bow = (s, hex = RED) => mergeAll([...[-1, 1].map((k) => xform(ball(s, hex, { sx: 1.25, sy: 0.75, sz: 0.5 }, 1), { x: k * s * 1.1, rz: k * 0.35 })), ball(s * 0.45, RED_D, {}, 0),
    ...[-1, 1].map((k) => xform(box(s * 0.45, s * 1.9, s * 0.2, hex, { y: -s * 1.9 }), { rz: k * 0.35 }))]);
  const withAnchors = (g, anchors) => { g.anchors = anchors; return g; };
  const still = (g) => { const a = g.anchors; const out = sway(g, { rigid: true }); if (a) out.anchors = a; return out; };

  /** Register a model with its moving parts: parts = { name: { pivot, axis, build, radius? } }. */
  const model = (key, file, meta, build, parts = {}) => {
    const names = Object.keys(parts);
    const m = { def: key, ...meta, ...(names.length ? { parts: names.map((n) => `${key}:${n}`) } : {}) };
    job(key, file, m, async () => {
      const g = await build();
      if (g.anchors) m.anchors = g.anchors;
      return still(g);
    });
    for (const [name, p] of Object.entries(parts)) {
      job(`${key}:${name}`, file, { family: meta.family, part: true, of: key, name, nodeName: name, pivot: p.pivot, axis: p.axis || 'z', ...(p.radius ? { radius: p.radius } : {}) }, async () => still(p.build()));
    }
  };

  // ---- The tractor (2 x 1, drives toward +X): a round-nosed red classic with cream wheels, a brass exhaust stack, a
  //      leather seat and a yellow seed drill on its back, because it harvests AND plants
  const T = { rx: -0.62, R: 0.74, rw: 0.34, fx: 1.18, r: 0.42, fw: 0.22, rz: 0.7, fz: 0.6 };
  const tractorBody = () => {
    const p = [];
    // frame, axles, gearbox
    p.push(box(2.2, 0.22, 0.42, IRON, { x: 0.22, y: 0.5 }), xform(cyl(0.07, 0.07, 1.4, 8, IRON_D, { y: -0.7 }), { rx: PI / 2, x: T.rx, y: T.R }),
      xform(cyl(0.05, 0.05, 1.2, 8, IRON_D, { y: -0.6 }), { rx: PI / 2, x: T.fx, y: T.r }), box(0.16, 0.2, 0.3, IRON, { x: T.fx, y: 0.4 }));
    // the hood: narrow at the front, a cream stripe and louvres down each side, the engine showing under it
    const hood = rbox(1.5, 0.62, 0.74, 0.13, RED);
    { const q = hood.getAttribute('position'); for (let i = 0; i < q.count; i++) { const t = (q.getX(i) + 0.75) / 1.5; q.setZ(i, q.getZ(i) * (1.06 - 0.2 * t)); if (q.getY(i) > 0.3) q.setY(i, q.getY(i) * (1.05 - 0.09 * t)); } }
    p.push(xform(crease(hood, 50), { x: 0.72, y: 0.72 }));
    for (const s of [-1, 1]) {
      p.push(xform(box(1.18, 0.07, 0.03, CREAM), { x: 0.74, y: 1.14, z: s * 0.365, ry: s * 0.05 }));
      for (let i = 0; i < 3; i++) p.push(xform(box(0.06, 0.2, 0.03, RED_D), { x: 0.46 + i * 0.2, y: 0.88, z: s * (0.375 - i * 0.008), rz: -0.25 }));
      p.push(box(0.6, 0.16, 0.12, IRON, { x: 0.62, y: 0.6, z: s * 0.26 }));
      // headlamps on short stalks: lit at night
      p.push(xform(cyl(0.13, 0.09, 0.14, 9, CREAM, { y: -0.07 }), { rz: -PI / 2, x: 1.36, y: 1.12, z: s * 0.4 }), xform(cyl(0.105, 0.105, 0.03, 9, LAMP, { y: -0.015 }), { rz: -PI / 2, x: 1.445, y: 1.12, z: s * 0.4 }));
    }
    // the grille: a cream shield with dark slats, a brass badge
    p.push(box(0.07, 0.54, 0.5, CREAM, { x: 1.47, y: 0.76 }));
    for (let i = 0; i < 5; i++) p.push(box(0.03, 0.4, 0.045, IRON_D, { x: 1.505, y: 0.81, z: (i - 2) * 0.085 }));
    p.push(xform(cyl(0.05, 0.05, 0.03, 10, GOLD, { y: -0.015 }), { rz: PI / 2, x: 1.5, y: 1.27 }));
    // exhaust stack and air cleaner
    p.push(cyl(0.055, 0.055, 0.55, 8, IRON_D, { x: 0.95, y: 1.3, z: 0.12 }), cyl(0.075, 0.075, 0.26, 10, BRASS, { x: 0.95, y: 1.48, z: 0.12 }), xform(cyl(0.07, 0.055, 0.05, 8, IRON_D), { x: 0.97, y: 1.85, z: 0.12, rz: -0.5 }),
      cyl(0.05, 0.05, 0.2, 6, STEEL, { x: 0.5, y: 1.33, z: -0.14 }), cyl(0.1, 0.1, 0.1, 8, IRON_D, { x: 0.5, y: 1.5, z: -0.14 }));
    // the dashboard, the steering wheel, the floor, the leather seat
    p.push(box(0.16, 0.5, 0.62, RED_D, { x: -0.06, y: 0.9 }), rod([-0.06, 1.32, 0], [-0.3, 1.5, 0], 0.025, IRON_D), xform(torus(0.19, 0.028, IRON_D, {}, 4, 12), { rx: PI / 2, rz: 0.85, x: -0.31, y: 1.51 }),
      xform(cyl(0.05, 0.05, 0.03, 8, BRASS), { rz: 0.85, x: -0.31, y: 1.5 }), box(0.85, 0.06, 0.8, IRON, { x: -0.45, y: 0.86 }),
      cyl(0.05, 0.07, 0.2, 6, IRON_D, { x: -0.82, y: 0.92 }), rbox(0.42, 0.13, 0.5, 0.05, LEATHER, { x: -0.82, y: 1.1 }), xform(rbox(0.12, 0.42, 0.48, 0.05, LEATHER), { x: -1.02, y: 1.18, rz: 0.18 }));
    // fenders over the big wheels, tail lamps
    for (const s of [-1, 1]) {
      p.push(xform(arc(T.R + 0.06, T.R + 0.12, 0.25, 2.75, 0.4, RED, 8), { x: T.rx, y: T.R, z: s * T.rz }), xform(arc(T.R + 0.12, T.R + 0.135, 0.3, 2.7, 0.08, CREAM, 8), { x: T.rx, y: T.R, z: s * T.rz }),
        ball(0.05, LAMP, { x: T.rx - 0.62, y: T.R + 0.62, z: s * T.rz }, 0), xform(box(0.06, 0.4, 0.05, IRON), { x: T.rx + 0.35, y: 0.88, z: s * 0.46, rx: s * 0.2 }));
    }
    // the seed drill on the hitch: a yellow hopper with golden seed, tubes and little discs
    p.push(rod([-1.0, 0.62, 0.2], [-1.5, 0.72, 0.2], 0.03, IRON_D), rod([-1.0, 0.62, -0.2], [-1.5, 0.72, -0.2], 0.03, IRON_D), rod([-0.95, 0.95, 0], [-1.52, 0.95, 0], 0.025, IRON_D));
    p.push(taper(box(0.3, 0.34, 1.5, GOLD, { x: 0 }), { x: 1.5, z: 1.04 }).translate(-1.63, 0.62, 0), box(0.36, 0.05, 1.46, '#F6D77C', { x: -1.63, y: 0.93 }));
    p.push(xform(blob(0.16, '#D9A441', { seed: 5, sy: 0.4, sz: 4, detail: 1 }), { x: -1.63, y: 0.97 }), box(0.48, 0.04, 0.05, WOOD_D, { x: -1.63, y: 0.96, z: 0.74 }), box(0.48, 0.04, 0.05, WOOD_D, { x: -1.63, y: 0.96, z: -0.74 }));
    for (let i = 0; i < 4; i++) { const z = (i - 1.5) * 0.38; p.push(rod([-1.63, 0.64, z], [-1.68, 0.2, z], 0.032, IRON_D, 4), xform(cyl(0.17, 0.17, 0.03, 8, STEEL, { y: -0.015 }), { rx: PI / 2, ry: 0.25, x: -1.66, y: 0.17, z })); }
    return withAnchors(mergeAll(p), { seat: [-0.82, 1.24, 0], exhaust: [1.0, 1.92, 0.12], lamps: [[1.5, 1.12, 0.4], [1.5, 1.12, -0.4]], hitch: [-1.5, 0.72, 0] });
  };
  model('machine_tractor', 'machines/tractor.glb', { family: 'machine', footprint: [2, 1], forward: 'x', glow: true }, tractorBody, {
    wheel_rl: { pivot: [T.rx, T.R, T.rz], radius: T.R, build: () => tyre(T.R, T.rw) },
    wheel_rr: { pivot: [T.rx, T.R, -T.rz], radius: T.R, build: () => tyre(T.R, T.rw) },
    wheel_fl: { pivot: [T.fx, T.r, T.fz], radius: T.r, build: () => tyre(T.r, T.fw, { lugs: 0, seg: 14, bolts: 0 }) },
    wheel_fr: { pivot: [T.fx, T.r, -T.fz], radius: T.r, build: () => tyre(T.r, T.fw, { lugs: 0, seg: 14, bolts: 0 }) },
  });

  // ---- The feed cart (1 x 1, pushed toward +X): a blue tapered bin heaped with golden grain on two spoked wheels, a hay
  //      bale on the back, a milk churn and a bucket on hooks
  const F = { R: 0.4, x: -0.05, z: 0.66, r: 0.17, cx: 0.62 };
  const feedCart = () => {
    const p = [];
    const bin = taper(rbox(1.05, 0.5, 0.78, 0.05, BLUE), { x: 1.24, z: 1.28 });
    p.push(xform(bin, { x: 0.12, y: 0.42 }));
    for (const [w, d, x, z] of [[1.36, 0.08, 0.12, 0.5], [1.36, 0.08, 0.12, -0.5], [0.08, 1.0, 0.78, 0], [0.08, 1.0, -0.54, 0]]) p.push(rbox(w, 0.09, d, 0.03, CREAM, { x, y: 0.88, z }));
    p.push(xform(mottle(blob(0.6, '#E8B53E', { seed: 12, sy: 0.42, sz: 0.76, sx: 1.02, amp: 0.1, detail: 2 }), { freq: 9, lo: 0.86, hi: 1.12, seed: 3 }), { x: 0.14, y: 0.9 }));
    // a scoop standing in the grain
    p.push(xform(mergeAll([cyl(0.03, 0.03, 0.42, 6, WOOD_D, { y: 0.12 }), xform(lathe([[0, 0], [0.1, 0.02], [0.13, 0.16], [0.1, 0.16], [0.08, 0.05], [0, 0.04]], 10, STEEL), { y: -0.04 })]), { x: 0.36, y: 1.12, z: 0.16, rz: -0.5, rx: 0.3 }));
    // frame, axle, handles
    p.push(xform(cyl(0.035, 0.035, 1.34, 6, IRON_D, { y: -0.67 }), { rx: PI / 2, x: F.x, y: F.R }));
    for (const s of [-1, 1]) p.push(rod([0.6, 0.36, s * 0.3], [-0.5, 0.42, s * 0.4], 0.035, WOOD_D), rod([-0.5, 0.42, s * 0.4], [-0.86, 0.98, s * 0.4], 0.035, WOOD_D));
    p.push(rod([-0.86, 0.98, -0.46], [-0.86, 0.98, 0.46], 0.04, RED), rod([0.62, 0.36, 0], [F.cx, 0.16, 0], 0.04, IRON_D), box(0.1, 0.05, 0.62, WOOD_D, { x: 0.6, y: 0.34 }));
    // the hay bale strapped on the back edge
    p.push(xform(mergeAll([mottle(rbox(0.36, 0.34, 0.84, 0.05, '#E6C35C'), { freq: 14, lo: 0.86, hi: 1.14, seed: 8 }), box(0.375, 0.355, 0.035, RED_D, { y: -0.005, z: 0.2 }), box(0.375, 0.355, 0.035, RED_D, { y: -0.005, z: -0.2 })]), { x: -0.42, y: 0.97 }));
    // the churn and the bucket on the sides
    p.push(xform(lathe([[0, 0], [0.13, 0], [0.14, 0.24], [0.075, 0.33], [0.075, 0.38], [0.1, 0.4], [0.1, 0.43], [0, 0.44]], 12, STEEL), { x: 0.52, y: 0.46, z: 0.7 }), xform(lathe([[0, 0], [0.09, 0], [0.12, 0.2], [0.1, 0.2], [0.08, 0.03], [0, 0.03]], 10, ORANGE), { x: 0.52, y: 0.5, z: -0.68 }),
      xform(torus(0.11, 0.01, IRON_D, {}, 3, 10), { x: 0.52, y: 0.7, z: -0.68 }));
    return withAnchors(mergeAll(p), { hopper: [0.14, 1.15, 0], handle: [-0.86, 0.98, 0] });
  };
  model('machine_feedcart', 'machines/feedcart.glb', { family: 'machine', footprint: [1, 1], forward: 'x' }, feedCart, {
    wheel_l: { pivot: [F.x, F.R, F.z], radius: F.R, build: () => cartWheel(F.R, 0.1, { rim: CREAM, spoke: CREAM, hub: RED }) },
    wheel_r: { pivot: [F.x, F.R, -F.z], radius: F.R, build: () => cartWheel(F.R, 0.1, { rim: CREAM, spoke: CREAM, hub: RED }) },
    wheel_front: { pivot: [F.cx, F.r, 0], radius: F.r, build: () => tyre(F.r, 0.1, { rim: CREAM, hub: RED, lugs: 0, seg: 12, bolts: 0 }) },
  });

  // ---- The foreman's bench (2 x 1, front +Z): a stout workbench under a little plank roof, a slate with the day's list, two
  //      brass cogs that turn on the board, a vice, a lamp, a tool crate and the foreman's cap on its hook
  const cog = (r, n, hex, w = 0.07) => {
    const pts = [];
    for (let i = 0; i < n; i++) for (const [q, k] of [[0, 0.8], [0.18, 1], [0.5, 1], [0.68, 0.8]]) { const a = ((i + q) / n) * PI * 2; pts.push([Math.cos(a) * r * k, Math.sin(a) * r * k]); }
    return mergeAll([plate(pts, w, hex, { deg: 20 }), xform(cyl(r * 0.3, r * 0.3, w * 1.5, 10, IRON_D, { y: -w * 0.75 }), { rx: PI / 2 }),
      ...Array.from({ length: 5 }, (_, i) => xform(cyl(r * 0.11, r * 0.11, w * 1.2, 7, WOOD_D, { y: -w * 0.6 }), { rx: PI / 2 }).translate(Math.cos((i / 5) * PI * 2) * r * 0.53, Math.sin((i / 5) * PI * 2) * r * 0.53, 0))]);
  };
  const G = { ax: 0.98, ay: 1.52, bx: 0.62, by: 1.24, z: -0.5 };
  const foreman = () => {
    const p = [];
    // the bench: a thick top, four legs, a shelf with planks and a crate
    p.push(rbox(3.2, 0.13, 0.9, 0.04, WOOD_L, { y: 0.84, z: 0.16 }));
    for (const x of [-1.42, 1.42]) for (const z of [-0.16, 0.48]) p.push(box(0.16, 0.86, 0.16, WOOD_D, { x, z }));
    p.push(box(2.9, 0.07, 0.62, WOOD, { y: 0.24, z: 0.16 }), box(2.9, 0.16, 0.06, WOOD_D, { y: 0.68, z: 0.52 }));
    for (let i = 0; i < 3; i++) p.push(rbox(0.52, 0.2, 0.05, 0.02, BLUE, { x: -0.9 + i * 0.62, y: 0.6, z: 0.58 }), ball(0.035, BRASS, { x: -0.9 + i * 0.62, y: 0.7, z: 0.625 }, 0));
    for (let i = 0; i < 4; i++) p.push(box(1.1, 0.07, 0.15, i % 2 ? WOOD_L : WOOD, { x: 0.62, y: 0.31 + Math.floor(i / 2) * 0.075, z: 0.04 + (i % 2) * 0.17 }));
    p.push(xform(B.crate(0.4, WOOD), { x: -0.75, y: 0.31, z: 0.16 }));
    // the board behind it, and the little roof over the board only (the farm camera must see the bench)
    for (const x of [-1.46, 1.46]) p.push(box(0.13, 2.02, 0.13, WOOD_D, { x, z: -0.62 }));
    p.push(box(2.9, 1.05, 0.07, '#D8B27A', { y: 0.95, z: -0.62 }));
    for (let i = 1; i < 5; i++) p.push(box(2.9, 0.015, 0.075, WOOD_D, { y: 0.95 + i * 0.21, z: -0.62 }));
    p.push(xform(box(3.3, 0.07, 0.62, BLUE_D), { y: 2.02, z: -0.45, rx: 0.32 }), xform(box(3.34, 0.1, 0.07, CREAM), { y: 1.9, z: -0.15, rx: 0.32 }));
    for (let i = 0; i < 6; i++) p.push(xform(box(0.05, 0.02, 0.62, BLUE), { x: -1.4 + i * 0.56, y: 2.085, z: -0.45, rx: 0.32 }));
    // the slate: chalk lines with ticks
    p.push(rbox(0.86, 0.62, 0.05, 0.02, WOOD_D, { x: -0.9, y: 1.16, z: -0.55 }), box(0.76, 0.52, 0.03, '#2F4A42', { x: -0.9, y: 1.21, z: -0.525 }));
    for (let i = 0; i < 3; i++) p.push(box(0.36 - i * 0.05, 0.035, 0.02, '#F2F2EA', { x: -0.78 - i * 0.02, y: 1.58 - i * 0.14, z: -0.5 }), xform(box(0.09, 0.03, 0.02, '#8FDB6A'), { x: -1.13, y: 1.57 - i * 0.14, z: -0.5, rz: 0.8 }), xform(box(0.05, 0.03, 0.02, '#8FDB6A'), { x: -1.18, y: 1.56 - i * 0.14, z: -0.5, rz: -0.8 }));
    // tools on pegs: hammer, spanner, saw
    p.push(xform(mergeAll([box(0.04, 0.4, 0.04, WOOD_D), box(0.2, 0.1, 0.08, IRON, { y: 0.36 })]), { x: -0.22, y: 1.22, z: -0.53, rz: 0.08 }),
      xform(mergeAll([box(0.05, 0.36, 0.03, STEEL), xform(torus(0.06, 0.022, STEEL, {}, 4, 8), { y: 0.4 })]), { x: 0.02, y: 1.22, z: -0.54 }), xform(mergeAll([box(0.05, 0.42, 0.02, STEEL), rbox(0.12, 0.13, 0.05, 0.02, RED, { y: 0.4 })]), { x: 0.24, y: 1.2, z: -0.54, rz: 0.06 }));
    // on the bench: the vice, a rolled plan, a mug, the toolbox, the lamp
    p.push(xform(mergeAll([box(0.2, 0.12, 0.2, IRON), box(0.09, 0.14, 0.24, RED_D, { x: 0.12, y: 0.1 }), box(0.09, 0.14, 0.24, RED_D, { x: -0.04, y: 0.1 }), xform(cyl(0.022, 0.022, 0.34, 6, STEEL, { y: 0 }), { rz: -PI / 2, x: 0.16, y: 0.13 })]), { x: 1.24, y: 0.97, z: 0.36 }));
    p.push(box(0.62, 0.012, 0.44, '#6FA8D6', { x: 0.32, y: 0.97, z: 0.22 }), ...[0, 1, 2].map((i) => box(0.44, 0.006, 0.014, '#F4F8FF', { x: 0.32, y: 0.982, z: 0.1 + i * 0.11 })), ...[0, 1].map((i) => box(0.014, 0.006, 0.28, '#F4F8FF', { x: 0.18 + i * 0.26, y: 0.982, z: 0.22 })),
      xform(cyl(0.035, 0.035, 0.46, 8, '#CFE2F2', { y: -0.23 }), { rx: PI / 2, x: 0.64, y: 1.0, z: 0.22 }));
    p.push(xform(mergeAll([rbox(0.5, 0.2, 0.26, 0.04, RED), box(0.52, 0.03, 0.28, RED_D, { y: 0.19 }), ...[-1, 1].map((s) => box(0.03, 0.12, 0.03, IRON_D, { x: s * 0.13, y: 0.22 })), box(0.3, 0.035, 0.04, IRON_D, { y: 0.33 })]), { x: -0.42, y: 0.97, z: 0.26, ry: 0.2 }));
    p.push(lathe([[0, 0], [0.055, 0], [0.06, 0.13], [0.045, 0.13], [0.04, 0.02], [0, 0.02]], 9, CREAM).translate(-1.0, 0.97, 0.42));
    p.push(rod([-1.46, 1.9, -0.55], [-1.46, 1.84, 0.06], 0.02, IRON_D, 5), xform(lantern(1.15), { x: -1.46, y: 1.83, z: 0.08 }));
    // the foreman's flat cap on a peg
    p.push(xform(mergeAll([xform(blob(0.17, '#7A5A3A', { seed: 3, sy: 0.5, detail: 1, amp: 0.05 }), { y: 0.05 }), xform(cyl(0.15, 0.16, 0.025, 10, '#5E4329'), { x: 0.0, z: 0.1 })]), { x: 1.46, y: 1.72, z: -0.5, rx: 0.9 }));
    return withAnchors(mergeAll(p), { lamps: [[-1.46, 1.55, 0.08]], bench: [0, 0.97, 0.2] });
  };
  model('machine_foreman', 'machines/foreman.glb', { family: 'machine', footprint: [2, 1], glow: true }, foreman, {
    cog_a: { pivot: [G.ax, G.ay, G.z], build: () => cog(0.27, 12, BRASS) },
    cog_b: { pivot: [G.bx, G.by, G.z], build: () => cog(0.21, 9, STEEL) },
  });

  // ---- The tree shaker (1 x 1, rolls toward +X): an orange three-wheeler that carries a padded claw on a mast in the middle
  //      of an upside-down umbrella; the fruit it shook down lies in the cloth
  const S = { my: 0.55 };
  const shakerBody = () => {
    const p = [];
    p.push(rbox(1.15, 0.24, 0.62, 0.07, ORANGE, { x: 0, y: 0.32 }), rbox(0.4, 0.34, 0.5, 0.08, ORANGE_D, { x: -0.55, y: 0.36 }), box(0.03, 0.2, 0.34, IRON_D, { x: -0.76, y: 0.43 }));
    for (let i = 0; i < 3; i++) p.push(box(0.035, 0.03, 0.32, STEEL, { x: -0.765, y: 0.46 + i * 0.06 }));
    p.push(xform(cyl(0.035, 0.035, 0.26, 7, IRON_D), { x: -0.62, y: 0.68, z: 0.17, rz: 0.25 }));
    p.push(xform(cyl(0.03, 0.03, 1.16, 6, IRON_D, { y: -0.58 }), { rx: PI / 2, x: -0.3, y: 0.27 }), rod([0.5, 0.4, 0], [0.62, 0.2, 0], 0.04, IRON_D), box(0.4, 0.05, 0.1, CREAM, { x: 0.18, y: 0.43, z: 0.29 }), box(0.4, 0.05, 0.1, CREAM, { x: 0.18, y: 0.43, z: -0.29 }));
    // the umbrella: ten ribs and striped cloth, a soft rolled rim
    const n = 12; const r0 = 0.16; const r1 = 0.88; const y0 = 0.62; const y1 = 0.98;
    const cloth = []; const col = [];
    const cA = B.lin('#FFF6E0'); const cB = B.lin('#5BAA4A');
    const at = (i, t) => { const a = (i / n) * PI * 2; const r = r0 + (r1 - r0) * t; return [Math.cos(a) * r, y0 + (y1 - y0) * t * t, Math.sin(a) * r]; };
    for (let i = 0; i < n; i++) {
      const c = i % 2 ? cA : cB;
      for (let k = 0; k < 3; k++) {
        const [a, b, d, e] = [at(i, k / 3), at(i + 1, k / 3), at(i, (k + 1) / 3), at(i + 1, (k + 1) / 3)];
        // two skins (the cloth is seen from above and below)
        for (const tri of [[a, e, d], [a, b, e], [a, d, e], [a, e, b]]) for (const v of tri) { cloth.push(...v); col.push(c.r, c.g, c.b); }
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(cloth), 3)); g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(col), 3)); g.computeVertexNormals();
    p.push(g, xform(torus(r1, 0.035, ORANGE, {}, 4, 24), { rx: PI / 2, y: y1 }));
    for (let i = 0; i < 6; i++) { const a = (i / 6) * PI * 2; p.push(rod([Math.cos(a) * 0.12, 0.5, Math.sin(a) * 0.12], [Math.cos(a) * 0.62, 0.77, Math.sin(a) * 0.62], 0.018, IRON_D, 4)); }
    // fruit in the cloth
    const R = rng('shaker'); const cols = ['#E23B2E', '#E23B2E', '#F29A2E', '#C8D84A', '#D92F4A'];
    for (let i = 0; i < 13; i++) { const a = i * 2.4; const t = 0.35 + 0.42 * Math.sqrt(i / 13); const [x, y, z] = [Math.cos(a) * (r0 + (r1 - r0) * t), y0 + (y1 - y0) * t * t, Math.sin(a) * (r0 + (r1 - r0) * t)]; const s = 0.075 + R() * 0.02;
      p.push(bead(s, cols[i % cols.length], { x, y: y + s * 0.85, z }, 7, 5)); if (i % 3 === 0) p.push(xform(leaf(0.09, 0.05, GREEN, { seg: 1 }), { x, y: y + s * 1.7, z, ry: i })); }
    return withAnchors(mergeAll(p), { cloth: [0, 0.8, 0], exhaust: [-0.68, 0.95, 0.17] });
  };
  /** The mast with the claw, about its foot (it shakes; axis z). */
  const shakerArm = () => {
    const pad = (s) => mergeAll([xform(arc(0.17, 0.24, -1.25, 1.25, 0.12, ORANGE, 6), { rx: PI / 2, rz: 0 }).applyMatrix4(new THREE.Matrix4().makeRotationY(s > 0 ? -PI / 2 : PI / 2)),
      xform(arc(0.13, 0.18, -1.1, 1.1, 0.15, IRON_D, 6), { rx: PI / 2 }).applyMatrix4(new THREE.Matrix4().makeRotationY(s > 0 ? -PI / 2 : PI / 2))]);
    return mergeAll([cyl(0.075, 0.095, 0.62, 10, IRON), cyl(0.05, 0.05, 0.55, 10, STEEL, { y: 0.55 }), cyl(0.11, 0.11, 0.08, 10, ORANGE_D, { y: 0.56 }), rbox(0.2, 0.13, 0.26, 0.04, ORANGE_D, { y: 1.02 }),
      xform(pad(1), { y: 1.12, z: 0.06 }), xform(pad(-1), { y: 1.12, z: -0.06 }), rod([-0.08, 0.5, 0], [-0.3, 0.1, 0], 0.03, IRON_D, 5)]);
  };
  model('machine_shaker', 'machines/shaker.glb', { family: 'machine', footprint: [1, 1], forward: 'x' }, shakerBody, {
    arm: { pivot: [0, S.my, 0], build: shakerArm },
    wheel_l: { pivot: [-0.3, 0.27, 0.56], radius: 0.27, build: () => tyre(0.27, 0.15, { rim: CREAM, hub: ORANGE, lugs: 0, seg: 14, bolts: 0 }) },
    wheel_r: { pivot: [-0.3, 0.27, -0.56], radius: 0.27, build: () => tyre(0.27, 0.15, { rim: CREAM, hub: ORANGE, lugs: 0, seg: 14, bolts: 0 }) },
    wheel_front: { pivot: [0.64, 0.18, 0], radius: 0.18, build: () => tyre(0.18, 0.12, { rim: CREAM, hub: ORANGE, lugs: 0, seg: 12, bolts: 0 }) },
  });

  // ---- The merchant's wagon (2 x 1, shop side +Z, drives toward +X): a teal house on wheels with a plum barrel roof edged in
  //      gold, an open hatch full of jars, cloth and seed bags under a striped awning, two lanterns
  const W = { R: 0.42, z: 0.76, xs: [-1.0, 1.0], L: 1.6, D: 0.66, y0: 0.56, y1: 1.78 };
  const barrelRoof = (L, D, H, hex, t = 0.07) => {
    const s = new THREE.Shape(); const n = 8;
    for (let i = 0; i <= n; i++) { const a = PI - (i / n) * PI; const x = Math.cos(a) * D; const y = Math.sin(a) * H; if (i) s.lineTo(x, y); else s.moveTo(x, y); }
    for (let i = n; i >= 0; i--) { const a = PI - (i / n) * PI; s.lineTo(Math.cos(a) * (D - t), Math.sin(a) * (H - t)); }
    return xform(plate(s, L * 2, hex, { deg: 50 }), { ry: PI / 2 });
  };
  const wagon = () => {
    const p = [];
    // floor, axles, springs
    p.push(box(W.L * 2 + 0.1, 0.13, W.D * 2 + 0.06, WOOD_D, { y: W.y0 - 0.12 }));
    for (const x of W.xs) p.push(xform(cyl(0.05, 0.05, 1.42, 7, IRON_D, { y: -0.71 }), { rx: PI / 2, x, y: W.R }), box(0.42, 0.06, 1.0, IRON, { x, y: 0.42 }));
    // walls: planks with gold trim; the shop side is open in the middle
    const wall = (w, h, d, o) => box(w, h, d, TEAL, o);
    const H = W.y1 - W.y0;
    p.push(wall(W.L * 2, H, 0.07, { y: W.y0, z: -W.D }), wall(0.07, H, W.D * 2, { x: -W.L, y: W.y0 }), wall(0.07, H, W.D * 2, { x: W.L, y: W.y0 }),
      wall(W.L * 2, 0.46, 0.07, { y: W.y0, z: W.D }), wall(0.62, H, 0.07, { x: -W.L + 0.31, y: W.y0, z: W.D }), wall(0.42, H, 0.07, { x: W.L - 0.21, y: W.y0, z: W.D }), wall(W.L * 2, 0.14, 0.07, { y: W.y1 - 0.14, z: W.D }));
    for (let i = 0; i < 6; i++) p.push(box(0.022, H, 0.02, TEAL_D, { x: -W.L + 0.54 * i + 0.25, y: W.y0, z: -W.D - 0.04 }));
    for (let i = 0; i < 6; i++) p.push(box(0.018, 0.44, 0.02, TEAL_D, { x: -W.L + 0.55 * i + 0.22, y: W.y0, z: W.D + 0.04 }));
    for (const x of [-W.L, W.L]) for (const z of [-W.D, W.D]) p.push(box(0.11, H + 0.04, 0.11, GOLD, { x, y: W.y0, z }));
    for (const z of [-W.D, W.D]) p.push(box(W.L * 2 + 0.12, 0.07, 0.12, GOLD, { y: W.y1 - 0.02, z }), box(W.L * 2 + 0.12, 0.06, 0.11, CREAM, { y: W.y0 - 0.01, z }));
    // the roof: plum with gold hoops, a cream end board with a star, a little chimney
    p.push(xform(barrelRoof(W.L + 0.14, W.D + 0.12, 0.56, PLUM), { y: W.y1 + 0.03 }));
    for (const x of [-W.L - 0.1, -0.55, 0.55, W.L + 0.1]) p.push(xform(barrelRoof(0.035, W.D + 0.145, 0.585, GOLD, 0.05), { x, y: W.y1 + 0.03 }));
    for (const s of [-1, 1]) {
      const half = Array.from({ length: 9 }, (_, i) => [Math.cos(PI - (i / 8) * PI) * (W.D + 0.02), Math.sin((i / 8) * PI) * 0.47]);
      p.push(xform(plate(half, 0.05, CREAM), { ry: PI / 2, x: s * W.L, y: W.y1 + 0.03 }), xform(star(0.15, GOLD, 0.06), { ry: PI / 2, x: s * (W.L + 0.05), y: W.y1 + 0.1 }));
    }
    p.push(cyl(0.07, 0.08, 0.42, 8, IRON_D, { x: -1.05, y: W.y1 + 0.48, z: -0.2 }), xform(cone(0.13, 0.1, 8, IRON), { x: -1.05, y: W.y1 + 0.93, z: -0.2 }));
    // the shop inside the hatch: a dark back, two shelves of goods
    const hx = 0.1; const hw = 2.16;
    p.push(box(hw, H - 0.5, 0.05, '#4A2F2A', { x: hx, y: W.y0 + 0.44, z: W.D - 0.42 }), box(hw, 0.04, 0.4, WOOD, { x: hx, y: W.y0 + 0.84, z: W.D - 0.22 }));
    const jarCols = ['#E8543C', '#F2B22E', '#6FB6E0', '#B46FC0', '#7DBB4A'];
    for (let i = 0; i < 7; i++) { const x = hx - 0.86 + i * 0.29; p.push(cyl(0.075, 0.075, 0.15, 6, jarCols[i % 5], { x, y: W.y0 + 0.88, z: W.D - 0.2 }), box(0.09, 0.04, 0.09, CREAM, { x, y: W.y0 + 1.03, z: W.D - 0.2 })); }
    // the counter with sacks of golden seed, a rolled carpet, a crate of apples
    p.push(box(hw + 0.2, 0.07, 0.4, WOOD_L, { x: hx, y: W.y0 + 0.44, z: W.D + 0.13 }));
    for (const [x, c, f] of [[-0.72, '#E3CFA0', '#F0C24A'], [-0.42, '#D8BE8C', '#7DBB4A']]) p.push(xform(lathe([[0, 0], [0.13, 0], [0.16, 0.1], [0.14, 0.22], [0.16, 0.26], [0.12, 0.26], [0, 0.22]], 10, c), { x: hx + x, y: W.y0 + 0.51, z: W.D + 0.17 }), xform(blob(0.12, f, { seed: 4, sy: 0.4, detail: 1 }), { x: hx + x, y: W.y0 + 0.76, z: W.D + 0.17 }));
    for (let i = 0; i < 3; i++) p.push(xform(cyl(0.07, 0.07, 0.42, 8, ['#C8473A', '#3F8FCB', '#F2B22E'][i], { y: -0.21 }), { rz: PI / 2, x: hx + 0.18, y: W.y0 + 0.58 + (i === 2 ? 0.12 : 0), z: W.D + 0.12 + (i === 2 ? 0.07 : i * 0.14) }));
    p.push(xform(B.crate(0.34, WOOD), { x: hx + 0.78, y: W.y0 + 0.51, z: W.D + 0.15 }));
    for (let i = 0; i < 5; i++) p.push(bead(0.075, i % 2 ? '#E23B2E' : '#F2A02E', { x: hx + 0.68 + (i % 3) * 0.1, y: W.y0 + 0.86, z: W.D + 0.08 + Math.floor(i / 3) * 0.14 }));
    // the striped awning on two struts
    for (let i = 0; i < 8; i++) p.push(xform(box(0.285, 0.035, 0.3, i % 2 ? '#FFF8EC' : RED), { x: hx - 1.0 + i * 0.285, y: W.y1 - 0.12, z: W.D + 0.14, rx: 0.6 }), xform(box(0.285, 0.09, 0.03, i % 2 ? '#FFF8EC' : RED), { x: hx - 1.0 + i * 0.285, y: W.y1 - 0.275, z: W.D + 0.265 }));
    for (const s of [-1, 1]) p.push(rod([hx + s * 1.1, W.y0 + 0.85, W.D + 0.04], [hx + s * 1.1, W.y1 - 0.2, W.D + 0.25], 0.018, IRON_D, 4));
    // lanterns at the corners, a painted star on the front wall, the drawbar, the back steps
    for (const x of [-W.L - 0.02, W.L + 0.02]) p.push(rod([x, W.y1 - 0.02, W.D + 0.04], [x, W.y1 - 0.02, W.D + 0.2], 0.018, IRON_D, 4), xform(lantern(1.0, { cap: GOLD }), { x, y: W.y1 - 0.03, z: W.D + 0.2 }));
    p.push(xform(star(0.2, GOLD, 0.05), { x: W.L + 0.06, y: 1.0, ry: PI / 2 }), box(0.05, 0.86, 0.52, PLUM, { x: -W.L - 0.03, y: W.y0 + 0.06 }), box(0.03, 0.26, 0.3, GLASS, { x: -W.L - 0.055, y: W.y0 + 0.56 }), ball(0.035, GOLD, { x: -W.L - 0.07, y: W.y0 + 0.42, z: 0.18 }, 0));
    p.push(box(0.16, 0.05, 0.56, WOOD, { x: -W.L - 0.1, y: 0.42 }), box(0.18, 0.05, 0.6, WOOD, { x: -W.L - 0.17, y: 0.2 }), ...[-1, 1].map((s) => rod([-W.L - 0.02, 0.5, s * 0.26], [-W.L - 0.22, 0.02, s * 0.28], 0.022, WOOD_D, 4)));
    p.push(rod([W.L - 0.05, 0.46, 0], [W.L + 0.26, 0.3, 0], 0.035, WOOD_D), rod([W.L + 0.25, 0.32, -0.2], [W.L + 0.25, 0.32, 0.2], 0.03, WOOD_D));
    return withAnchors(mergeAll(p), { lamps: [[-W.L - 0.02, 1.5, W.D + 0.2], [W.L + 0.02, 1.5, W.D + 0.2]], counter: [hx, W.y0 + 0.51, W.D + 0.1], smoke: [-1.05, W.y1 + 1.05, -0.2] });
  };
  const wagonWheel = () => cartWheel(W.R, 0.09, { rim: RED, spoke: GOLD, hub: CREAM, n: 8 });
  model('wagon_merchant', 'machines/wagon.glb', { family: 'machine', footprint: [2, 1], forward: 'x', glow: true }, wagon, {
    wheel_fl: { pivot: [W.xs[1], W.R, W.z], radius: W.R, build: wagonWheel }, wheel_fr: { pivot: [W.xs[1], W.R, -W.z], radius: W.R, build: wagonWheel },
    wheel_rl: { pivot: [W.xs[0], W.R, W.z], radius: W.R, build: wagonWheel }, wheel_rr: { pivot: [W.xs[0], W.R, -W.z], radius: W.R, build: wagonWheel },
  });

  // ==== Winter Lights ==================================================================================================
  // ---- The lantern post (1 x 1): the event's landmark at the gate: a stone foot in a snow heap, a fir garland wound round
  //      the post, a big glowing lantern under a snowy cap with a star, two paper stars on the arms
  const lanternPost = () => {
    const p = [heap(0.66, { h: 0.26, seed: 21, detail: 2 }), lathe([[0, 0], [0.36, 0], [0.34, 0.2], [0.26, 0.26], [0.24, 0.42], [0, 0.42]], 8, '#A9A59C', 25), cyl(0.09, 0.115, 1.85, 8, WOOD_D, { y: 0.4 }), snowBar(0.42, 0.42, 0.08, { y: 0.39 })];
    // the garland: fir tufts and berries up a spiral, a red bow
    for (let i = 0; i < 20; i++) { const t = i / 19; const a = t * PI * 5; const y = 0.6 + t * 1.5; p.push(xform(blob(0.085, i % 2 ? FIR : GREEN_D, { seed: i + 2, amp: 0.35, detail: 0, sx: 1.4 }), { x: Math.cos(a) * 0.14, y, z: Math.sin(a) * 0.14, ry: -a })); if (i % 4 === 1) p.push(ball(0.045, RED, { x: Math.cos(a) * 0.23, y, z: Math.sin(a) * 0.23 }, 0)); }
    p.push(xform(bow(0.11), { y: 1.5, z: 0.22 }));
    // the arms with their star lanterns
    p.push(box(1.3, 0.09, 0.09, WOOD_D, { y: 2.1 }), snowBar(1.24, 0.11, 0.06, { y: 2.18 }));
    for (const s of [-1, 1]) p.push(rod([s * 0.56, 2.1, 0], [s * 0.56, 1.92, 0], 0.012, IRON_D, 4), xform(star(0.19, LAMP, 0.12), { x: s * 0.56, y: 1.57 }), rod([s * 0.1, 1.86, 0], [s * 0.4, 2.1, 0], 0.03, WOOD_D, 5));
    // the big lantern: gold frame, warm panes, a snowy roof, a star on top
    p.push(cyl(0.22, 0.13, 0.1, 6, GOLD, { y: 2.2 }, 20), cyl(0.235, 0.19, 0.42, 6, LAMP, { y: 2.3 }, 20), ...around(6, 0.215, () => xform(box(0.035, 0.44, 0.035, GOLD), { rx: 0.105 }), { y: 2.29, a0: PI / 6 }),
      cyl(0.27, 0.27, 0.05, 6, GOLD, { y: 2.72 }, 20), xform(cone(0.36, 0.28, 6, BLUE_D), { y: 2.76 }), xform(blob(0.29, SNOW, { seed: 9, sy: 0.42, amp: 0.12, detail: 1, flatBottom: 0.2 }), { y: 2.93 }), xform(star(0.15, GOLD, 0.07), { y: 3.02 }));
    return withAnchors(mergeAll(p), { lamps: [[0, 2.5, 0]], bulbs: [[-0.56, 1.72, 0], [0.56, 1.72, 0]] });
  };
  model('lantern_post', 'winter/lantern_post.glb', { family: 'prize', footprint: [1, 1], glow: true }, lanternPost);

  // ---- The snowman (1 x 1) in three days: a rolled ball beside its track; a belly with buttons and twig arms; the head with
  //      a carrot, a farmer's straw hat, a knitted scarf and a broom
  const snowball = (r, y, seed) => shade(xform(blob(r, SNOW, { seed, amp: 0.05, freq: 2.2, detail: 3, creaseDeg: 180 }), { y }), { bottom: 0.84, top: 1.0 });
  const snowman = (stage) => {
    const p = [heap(0.8, { h: 0.2, seed: 31, detail: 2 }), snowball(0.56, 0.54, 32)];
    const twig = (s) => [rod([s * 0.34, 1.2, 0.05], [s * 0.78, 1.46, 0.12], 0.026, WOOD_D, 5), rod([s * 0.64, 1.38, 0.1], [s * 0.7, 1.58, 0.14], 0.018, WOOD_D, 4), rod([s * 0.66, 1.39, 0.1], [s * 0.86, 1.4, 0.2], 0.016, WOOD_D, 4)];
    if (stage === 1) {
      p.push(xform(mergeAll([snowball(0.2, 0.18, 35), snowball(0.13, 0.12, 36).translate(0.28, 0, 0.12)]), { x: -0.58, z: 0.5 }), xform(cone(0.06, 0.34, 7, CARROT), { rz: -PI / 2 + 0.25, ry: -0.5, x: 0.34, y: 0.12, z: 0.62 }), rod([0.5, 0.27, 0.38], [0.86, 0.1, 0.02], 0.022, WOOD_D, 5), rod([0.62, 0.22, 0.26], [0.84, 0.22, 0.2], 0.016, WOOD_D, 4));
      return mergeAll(p);
    }
    p.push(snowball(0.41, 1.24, 33));
    for (let i = 0; i < 3; i++) p.push(bead(0.045, COAL, { y: 1.08 + i * 0.16, z: 0.39 + (i === 1 ? 0.025 : 0) }));
    p.push(...twig(1), ...twig(-1));
    if (stage === 2) { p.push(xform(snowball(0.24, 0.2, 37), { x: 0.6, z: 0.55 })); return mergeAll(p); }
    p.push(snowball(0.31, 1.82, 34), xform(cone(0.055, 0.34, 8, CARROT), { rx: PI / 2, y: 1.63, z: 0.44 }));
    for (const s of [-1, 1]) p.push(bead(0.042, COAL, { x: s * 0.11, y: 1.92, z: 0.275 }), xform(bead(0.05, '#F6A9A0', { sz: 0.3 }, 7, 4), { x: s * 0.19, y: 1.78, z: 0.25, ry: s * 0.6 }));
    for (let i = 0; i < 5; i++) { const a = (i - 2) * 0.32; p.push(bead(0.022, COAL, { x: Math.sin(a) * 0.16, y: 1.735 - Math.cos(a) * 0.035, z: 0.288 - Math.abs(a) * 0.04 }, 4, 2)); }
    // the scarf: a red ring with cream stripes and a hanging end
    for (let i = 0; i < 12; i++) { const a = (i / 12) * PI * 2; p.push(xform(rbox(0.17, 0.15, 0.13, 0.05, i % 3 ? RED : CREAM), { x: Math.sin(a) * 0.29, z: Math.cos(a) * 0.29, y: 1.5, ry: a })); }
    p.push(xform(mergeAll([rbox(0.15, 0.42, 0.06, 0.025, RED), box(0.155, 0.07, 0.065, CREAM, { y: 0.06 }), box(0.155, 0.05, 0.065, CREAM, { y: 0.17 })]), { x: 0.17, y: 1.13, z: 0.38, rx: -0.12, rz: 0.12 }));
    // the straw hat
    p.push(xform(mergeAll([lathe([[0, 0.03], [0.48, 0], [0.5, 0.03], [0.27, 0.065], [0.24, 0.26], [0.17, 0.32], [0, 0.33]], 18, '#EBC765', 30), cyl(0.262, 0.272, 0.075, 18, RED, { y: 0.06 })]), { y: 2.0, z: -0.03, rx: -0.12, rz: 0.08 }));
    // the broom in the crook of an arm
    p.push(rod([-0.74, 0.1, 0.3], [-0.68, 1.75, 0.16], 0.025, WOOD, 5), xform(mergeAll([cyl(0.05, 0.15, 0.34, 8, '#E2B857', {}, 20), cyl(0.055, 0.055, 0.06, 8, RED, { y: 0.3 })]), { x: -0.685, y: 1.66, z: 0.165 }));
    return mergeAll(p);
  };
  for (const s of [1, 2, 3]) model(`snowman_${s}`, `winter/snowman_${s}.glb`, { family: 'prize', footprint: [1, 1], stage: s }, () => snowman(s));

  // ---- String lights (2 x 1): two candy-striped posts with a snow cap and a star, two strands of big bulbs between them; the
  //      posts stand on the footprint's edge, so a row of them makes one long garland
  const bulbCols = [LAMP, '#FF5A4A', LAMP, '#5BC46A', LAMP, '#4FA8F0'];
  const strand = (a, b, n, sag, r, bulbs, k0 = 0, sockets = true) => {
    const at = (t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t - Math.sin(t * PI) * sag, a[2] + (b[2] - a[2]) * t];
    const parts = [tube(Array.from({ length: 7 }, (_, i) => at(i / 6)), 0.016, '#2F5A3A', { seg: 3, steps: 14 })];
    for (let i = 1; i <= n; i++) {
      const q = at(i / (n + 1)); const c = bulbCols[(i + k0) % bulbCols.length];
      if (sockets) parts.push(box(r * 0.75, r * 0.6, r * 0.75, '#2F5A3A', { x: q[0], y: q[1] - r * 0.6, z: q[2] }));
      parts.push(xform(bead(r, c, { sy: 1.25 }), { x: q[0], y: q[1] - r * (sockets ? 1.75 : 1.15), z: q[2] }));
      if (c === LAMP) bulbs.push([q[0], q[1] - r * (sockets ? 1.75 : 1.15), q[2]].map((v) => Math.round(v * 100) / 100));
    }
    return mergeAll(parts);
  };
  const candyPost = (h, turns = 5) => {
    const parts = [cyl(0.085, 0.1, h, 8, '#FFF6EA')];
    const pts = Array.from({ length: turns * 6 + 1 }, (_, i) => { const a = (i / 6) * PI * 2; return [Math.cos(a) * 0.082, 0.1 + (i / (turns * 6)) * (h - 0.2), Math.sin(a) * 0.082]; });
    parts.push(tube(pts, 0.036, RED, { seg: 3, steps: turns * 8 }));
    return mergeAll(parts);
  };
  const lightString = () => {
    const bulbs = []; const p = [];
    for (const s of [-1, 1]) p.push(xform(mergeAll([heap(0.27, { h: 0.42, seed: 41 + s }), candyPost(2.25), xform(blob(0.15, SNOW, { seed: 43 + s, sy: 0.55, detail: 1, amp: 0.1 }), { y: 2.27 }), xform(star(0.15, GOLD, 0.07), { y: 2.33 })]), { x: s * 1.78 }));
    p.push(strand([-1.78, 2.12, 0.03], [1.78, 2.12, 0.03], 8, 0.42, 0.11, bulbs), strand([-1.78, 1.62, -0.03], [1.78, 1.62, -0.03], 7, 0.36, 0.1, bulbs, 3));
    return withAnchors(mergeAll(p), { bulbs });
  };
  model('light_string', 'winter/light_string.glb', { family: 'prize', footprint: [2, 1], glow: true }, lightString);

  // ---- The holiday tree (1 x 1): a full fir in a wooden tub, snow on its tips, a garland of warm lights, baubles, a big star,
  //      three gifts at its foot
  const holidayTree = () => {
    const p = []; const bulbs = [];
    p.push(lathe([[0, 0], [0.3, 0], [0.37, 0.32], [0.33, 0.32], [0.3, 0.26], [0, 0.26]], 10, WOOD, 25), xform(torus(0.345, 0.022, GOLD, {}, 4, 14), { rx: PI / 2, y: 0.2 }), cyl(0.09, 0.11, 0.4, 7, '#6E4A2E', { y: 0.2 }));
    // five tiers: a jagged skirt each (points out and down), lighter to the top
    const tiers = [[0.88, 0.42, 0.72], [0.73, 0.88, 0.66], [0.58, 1.3, 0.6], [0.43, 1.7, 0.54], [0.28, 2.06, 0.5]];
    tiers.forEach(([r, y, h], ti) => {
      const n = 9; const pos = []; const col = []; const top = [0, y + h, 0];
      const cIn = B.lin(ti % 2 ? '#2E8248' : '#2A7842'); const cTip = B.lin('#4FA85E'); const cSnow = B.lin(SNOW);
      const ring = Array.from({ length: n * 2 }, (_, i) => { const a = (i / (n * 2)) * PI * 2 + ti * 0.35; const out = i % 2 === 0; const q = out ? r : r * 0.74; return [Math.cos(a) * q, y + (out ? -0.05 : 0.07), Math.sin(a) * q]; });
      const mid = ring.map(([x, yy, z], i) => { const out = i % 2 === 0; const k = out ? 0.66 : 0.6; return [x * k, y + h * (out ? 0.36 : 0.34) + (yy - y) * 0.3, z * k]; });
      const tri = (a, b, c, ca, cb, cc) => { for (const [v, q] of [[a, ca], [b, cb], [c, cc]]) { pos.push(...v); col.push(q.r, q.g, q.b); } };
      for (let i = 0; i < n * 2; i++) {
        const j = (i + 1) % (n * 2);
        const cr = (k) => (k % 2 === 0 ? cSnow : cTip);
        tri(ring[i], mid[i], ring[j], cr(i), cIn, cr(j)); tri(mid[i], mid[j], ring[j], cIn, cIn, cr(j)); tri(mid[i], top, mid[j], cIn, cTip, cIn);
        tri(ring[i], ring[j], [0, y + 0.12, 0], cIn, cIn, cIn);
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3)); g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(col), 3)); g.computeVertexNormals();
      p.push(g);
    });
    // the garland of lights winds down the tree, baubles hang from the points
    const radiusAt = (y) => { for (const [r, y0, h] of tiers.slice().reverse()) if (y >= y0 - 0.02 && y < y0 + h * 0.62) return r * (0.95 - 0.52 * ((y - y0) / (h * 0.62))); return 0.2; };
    for (let i = 0; i < 24; i++) { const t = i / 23; const a = t * PI * 7; const y = 0.52 + t * 1.75; const r = radiusAt(y) + 0.015; const q = [Math.cos(a) * r, y, Math.sin(a) * r]; p.push(ball(0.046, LAMP, { x: q[0], y: q[1], z: q[2] }, 0)); if (i % 2 === 0) bulbs.push(q.map((v) => Math.round(v * 100) / 100)); }
    const bc = [RED, '#4FA8F0', GOLD, '#C86FC0', RED];
    tiers.forEach(([r, y], ti) => { for (let i = 0; i < 6 - ti; i++) { const a = ((i + 0.5) / (6 - ti)) * PI * 2 + ti * 1.1; p.push(bead(0.085 - ti * 0.006, bc[(i + ti) % 5], { x: Math.cos(a) * r * 0.86, y: y - 0.03, z: Math.sin(a) * r * 0.86 })); } });
    p.push(xform(star(0.23, GOLD, 0.1), { y: 2.5 }), cyl(0.03, 0.05, 0.1, 6, GOLD, { y: 2.46 }));
    p.push(gift(0.34, 0.26, 0.3, RED, GOLD, { x: 0.58, z: 0.56, ry: 0.4 }), gift(0.26, 0.32, 0.26, BLUE, '#FFF6EA', { x: -0.6, z: 0.5, ry: -0.3 }), gift(0.24, 0.18, 0.3, '#5BAA4A', RED, { x: 0.1, z: 0.78, ry: 0.1 }));
    return withAnchors(mergeAll(p), { bulbs, lamps: [[0, 1.4, 0]] });
  };
  model('holiday_tree', 'winter/holiday_tree.glb', { family: 'prize', footprint: [1, 1], glow: true }, holidayTree);

  // ---- The sleigh (2 x 1, points toward +X): a red curled body with gold piping on gold runners, a green cushion, a sack and
  //      gifts behind the seat, a lantern on the prow
  const sleigh = () => {
    const p = [];
    const side = new THREE.Shape();
    side.moveTo(-1.25, 0.42); side.lineTo(0.95, 0.42); side.bezierCurveTo(1.35, 0.44, 1.5, 0.75, 1.42, 1.02); side.bezierCurveTo(1.36, 1.2, 1.14, 1.16, 1.16, 1.0);
    side.bezierCurveTo(1.0, 0.86, 0.6, 0.78, 0.2, 0.82); side.bezierCurveTo(-0.3, 0.86, -0.6, 1.0, -0.85, 1.35); side.bezierCurveTo(-1.0, 1.55, -1.35, 1.6, -1.46, 1.38); side.bezierCurveTo(-1.5, 1.1, -1.42, 0.7, -1.25, 0.42);
    for (const s of [-1, 1]) {
      p.push(plate(side, 0.09, RED, { bevel: 0.015, seg: 5 }).translate(0, 0, s * 0.52));
      // piping along the top edge
      const top = [[1.28, 1.1], [1.1, 0.95], [0.7, 0.82], [0.2, 0.83], [-0.35, 0.92], [-0.75, 1.23], [-1.1, 1.52], [-1.42, 1.42]].map(([x, y]) => [x, y + 0.015, s * 0.52]);
      p.push(tube(top, 0.045, GOLD, { seg: 5, steps: 16 }));
      p.push(xform(star(0.15, GOLD, 0.05), { x: -0.75, y: 0.66, z: s * 0.58 }));
      // the runner: long, curled at the front; three struts
      p.push(tube([[-1.55, 0.09, s * 0.44], [-1.0, 0.045, s * 0.44], [0.4, 0.045, s * 0.44], [1.15, 0.07, s * 0.44], [1.55, 0.28, s * 0.44], [1.6, 0.62, s * 0.44], [1.4, 0.72, s * 0.44]], 0.042, GOLD, { seg: 5, steps: 22 }));
      for (const x of [-0.95, 0, 0.85]) p.push(rod([x, 0.44, s * 0.46], [x, 0.05, s * 0.44], 0.03, BRASS, 5));
    }
    p.push(box(2.3, 0.08, 1.0, WOOD_D, { x: -0.15, y: 0.42 }), xform(rbox(0.07, 0.62, 1.0, 0.02, RED), { x: 1.28, y: 0.5, rz: -0.32 }), xform(box(0.08, 0.95, 1.0, RED), { x: -1.32, y: 0.48, rz: 0.12 }));
    // the seat: a green buttoned cushion and back, a cream blanket over one arm
    p.push(rbox(0.62, 0.26, 0.94, 0.08, FIR, { x: -0.42, y: 0.52 }), xform(rbox(0.18, 0.62, 0.94, 0.08, FIR), { x: -0.78, y: 0.66, rz: 0.2 }));
    for (let i = 0; i < 3; i++) p.push(ball(0.035, GOLD, { x: -0.68, y: 1.02, z: (i - 1) * 0.28 }, 0));
    p.push(rbox(0.5, 0.07, 0.36, 0.03, CREAM, { x: -0.36, y: 0.77, z: 0.24 }), box(0.5, 0.075, 0.05, RED, { x: -0.36, y: 0.772, z: 0.15 }));
    // the sack and the gifts
    p.push(xform(mottle(blob(0.34, '#B98A54', { seed: 51, amp: 0.1, detail: 2, sy: 1.05 }), { freq: 5, lo: 0.9, hi: 1.08 }), { x: -1.05, y: 0.96, z: -0.2 }), xform(lathe([[0.1, 0], [0.09, 0.05], [0.15, 0.14], [0, 0.12]], 9, '#C99A62'), { x: -1.05, y: 1.28, z: -0.2 }), xform(torus(0.1, 0.022, RED, {}, 4, 10), { rx: PI / 2, x: -1.05, y: 1.31, z: -0.2 }));
    p.push(gift(0.3, 0.26, 0.3, BLUE, '#FFF6EA', { x: -1.08, y: 0.86, z: 0.28, ry: 0.3 }), gift(0.34, 0.24, 0.3, '#5BAA4A', RED, { x: 0.55, y: 0.5, z: 0.22, ry: 0.2 }), gift(0.24, 0.2, 0.26, '#F2B22E', RED, { x: 0.5, y: 0.5, z: -0.2, ry: -0.3 }));
    p.push(rod([1.36, 1.1, 0], [1.5, 1.32, 0], 0.02, IRON_D, 4), xform(lantern(0.95, { cap: GOLD }), { x: 1.52, y: 1.33 }));
    return withAnchors(mergeAll(p), { seat: [-0.42, 0.78, 0], lamps: [[1.52, 1.06, 0]] });
  };
  model('sleigh', 'winter/sleigh.glb', { family: 'prize', footprint: [2, 1], forward: 'x', glow: true }, sleigh);

  // ---- The ice rink (3 x 3): a rounded sheet of pale ice with skate marks inside a snow bank, four candy posts with strings of
  //      lights, a bench with a pair of skates and a snow shovel; open toward +Z
  const iceRink = () => {
    const p = []; const bulbs = [];
    const rr = (hw, r) => { const s = new THREE.Shape(); s.moveTo(-hw + r, -hw); s.lineTo(hw - r, -hw); s.absarc(hw - r, -hw + r, r, -PI / 2, 0, false); s.lineTo(hw, hw - r); s.absarc(hw - r, hw - r, r, 0, PI / 2, false); s.lineTo(-hw + r, hw); s.absarc(-hw + r, hw - r, r, PI / 2, PI, false); s.lineTo(-hw, -hw + r); s.absarc(-hw + r, -hw + r, r, PI, PI * 1.5, false); return s; };
    const ice = xform(plate(rr(2.42, 1.0), 0.06, ICE, { seg: 5 }), { rx: -PI / 2, y: 0.03 });
    { const c = ice.getAttribute('color'); const q = ice.getAttribute('position'); for (let i = 0; i < q.count; i++) { const d = Math.max(Math.abs(q.getX(i)), Math.abs(q.getZ(i))) / 2.42; const k = 0.94 + 0.08 * d; c.setXYZ(i, c.getX(i) * k, c.getY(i) * k, c.getZ(i) * k); } }
    p.push(ice);
    // a deeper pool of colour in the middle and the marks: long arcs and two loops
    p.push(xform(P(new THREE.CircleGeometry(1.5, 18), '#8FCDE8'), { rx: -PI / 2, y: 0.066, sx: 1.12 }), xform(P(new THREE.CircleGeometry(0.85, 16), '#79BFE0'), { rx: -PI / 2, y: 0.07, sx: 1.15 }));
    const mark = (r, a0, len, x, z, w = 0.035) => xform(P(new THREE.RingGeometry(r, r + w, Math.max(4, Math.round(len * 3.2)), 1, a0, len), '#F6FCFF'), { rx: -PI / 2, x, z, y: 0.076 });
    for (const [r, a0, l, x, z] of [[1.7, 0.3, 1.7, 0.1, 0], [1.55, 2.6, 1.5, 0, 0.1], [0.55, 0, 6.28, -0.62, 0.3], [0.55, 0, 6.28, 0.55, 0.3], [2.0, 5.3, 0.8, -0.2, 0.2]]) p.push(mark(r, a0, l, x, z));
    // ice must not catch the season's snow: the winter cover (world-uniforms.js) goes by how level a face is, so everything
    // of the ice carries a normal that leans 44 degrees away from the camera's side; the light on it stays even
    for (const g of p) { const q = g.getAttribute('position'); const nn = g.getAttribute('normal'); for (let i = 0; i < nn.count; i++) if (nn.getY(i) > 0.9 && q.getY(i) > 0.05) nn.setXYZ(i, -0.49, 0.72, -0.49); }
    // the snow bank: one soft wall swept round the edge, higher and lower as it goes, open at the front
    {
      const n = 52; const gap = 0.3; const sec = [[0.5, 0], [0.4, 0.2], [0.14, 0.36], [-0.14, 0.34], [-0.36, 0.16], [-0.44, 0]];
      const pos = []; const idx = []; const m = sec.length;
      for (let i = 0; i <= n; i++) {
        const a = gap + (i / n) * (PI * 2 - gap * 2); const cx = Math.sin(a); const cz = Math.cos(a);
        const r = 2.52 / Math.pow(Math.abs(cx) ** 4 + Math.abs(cz) ** 4, 0.25);
        const end = Math.min(1, Math.min(i, n - i) / 2.5); const k = (0.86 + 0.3 * Math.sin(i * 1.7) * Math.sin(i * 0.61 + 1)) * Math.sqrt(end);
        const l = Math.hypot(cx ** 3, cz ** 3); const nx = cx ** 3 / l; const nz = cz ** 3 / l;      // outward from a squared circle
        for (const [o, h] of sec) pos.push(cx * r + nx * o * (0.55 + 0.45 * k), h * k * 1.15 - (h ? 0 : 0.02), cz * r + nz * o * (0.55 + 0.45 * k));
        if (i) for (let j = 0; j < m - 1; j++) { const q = (i - 1) * m + j; idx.push(q, q + m, q + 1, q + 1, q + m, q + m + 1); }
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3)); g.setIndex(idx);
      p.push(shade(P(g, SNOW, { creaseDeg: 100 }), { bottom: 0.84, top: 1.0 }));
    }
    // posts and lights
    const q = 2.5; const posts = [[-q, -q], [q, -q], [q, q], [-q, q]];
    for (const [x, z] of posts) p.push(xform(mergeAll([candyPost(2.0, 4), xform(blob(0.14, SNOW, { seed: 71, sy: 0.6, detail: 1, amp: 0.1 }), { y: 2.02 })]), { x, z }), heap(0.34, { h: 0.6, seed: 72 }).translate(x, 0, z));
    p.push(strand([-q, 1.92, -q], [q, 1.92, -q], 8, 0.38, 0.1, bulbs, 0, false), strand([-q, 1.92, -q], [-q, 1.92, q], 8, 0.38, 0.1, bulbs, 2, false), strand([q, 1.92, -q], [q, 1.92, q], 8, 0.38, 0.1, bulbs, 4, false));
    // the bench with skates, the shovel in the bank
    p.push(xform(mergeAll([box(1.2, 0.07, 0.36, WOOD_L, { y: 0.4 }), box(0.1, 0.4, 0.32, WOOD_D, { x: -0.48 }), box(0.1, 0.4, 0.32, WOOD_D, { x: 0.48 }), snowBar(0.5, 0.32, 0.06, { x: -0.3, y: 0.46 }),
      ...[0, 1].map((i) => xform(mergeAll([box(0.24, 0.1, 0.1, RED), box(0.11, 0.17, 0.1, RED, { x: -0.06, y: 0.06 }), box(0.28, 0.02, 0.02, STEEL, { y: -0.05 }), box(0.03, 0.05, 0.03, STEEL, { x: 0.07, y: -0.04 }), box(0.03, 0.05, 0.03, STEEL, { x: -0.07, y: -0.04 })]), { x: 0.3, y: 0.53, z: -0.05 + i * 0.15, ry: 0.3 }))]), { x: 1.72, z: 2.66, ry: 0 }));
    p.push(rod([-2.62, 0.3, 1.2], [-2.72, 1.35, 1.05], 0.028, WOOD_D, 5), xform(rbox(0.36, 0.42, 0.06, 0.02, BLUE), { x: -2.6, y: 0.1, z: 1.24, rx: -0.12, ry: 0.5 }));
    return withAnchors(mergeAll(p), { bulbs: bulbs.filter((_, i) => i % 2 === 0), ice: [0, 0.08, 0], iceHalf: 2.3 });
  };
  model('ice_rink', 'winter/ice_rink.glb', { family: 'prize', footprint: [3, 3], glow: true }, iceRink);

  // ---- The knitted hat, as a thing to look at (the prize card, a shelf): the farmers wear the one avatar-looks.js knits over
  //      the head (HATS 'hat_knitted'), same colours: a red Nordic hat with a cream band, ear flaps, plaits and a bobble
  const knittedHat = () => {
    const p = [];
    // the dome, knitted: rows of cells, each one colour, in a Nordic pattern (r red, c cream, b blue)
    const rows = [[0, 0.5, 'r'], [0.1, 0.53, 'cr'], [0.19, 0.535, 'b'], [0.28, 0.53, 'bcbr'], [0.37, 0.515, 'cbcb'], [0.46, 0.485, 'cr'], [0.55, 0.435, 'r'], [0.64, 0.355, 'rrc'], [0.72, 0.25, 'r'], [0.79, 0.1, 'r'], [0.8, 0.0, 'r']];
    const n = 24; const pos = []; const col = []; const pal = { r: B.lin(RED), c: B.lin(CREAM), b: B.lin(BLUE_D) };
    for (let k = 0; k < rows.length - 1; k++) for (let i = 0; i < n; i++) {
      const at = (j, q) => { const w = (j / n) * PI * 2; return [Math.sin(w) * rows[q][1], rows[q][0], Math.cos(w) * rows[q][1]]; };
      const [a, b, c, d] = [at(i, k), at(i + 1, k), at(i + 1, k + 1), at(i, k + 1)]; const h = pal[rows[k][2][i % rows[k][2].length]];
      for (const v of [a, b, c, ...(rows[k + 1][1] ? [a, c, d] : [])]) { pos.push(...v); col.push(h.r, h.g, h.b); }
    }
    const dome = new THREE.BufferGeometry();
    dome.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3)); dome.setAttribute('color', new THREE.BufferAttribute(new Float32Array(col), 3)); dome.computeVertexNormals();
    p.push(crease(dome, 60));
    for (let i = 0; i < 20; i++) { const a = (i / 20) * PI * 2; p.push(xform(xform(cyl(0.085, 0.085, 0.2, 5, i % 2 ? CREAM : '#EAD6AE', {}, 80), { sz: 0.6 }), { x: Math.sin(a) * 0.53, z: Math.cos(a) * 0.53, y: 0.0, ry: a })); }
    for (const s of [-1, 1]) {
      p.push(xform(blob(0.2, RED, { seed: 81, amp: 0.03, detail: 1, sx: 0.35, sy: 1.15 }), { x: s * 0.54, y: -0.12 }));
      for (let i = 0; i < 5; i++) p.push(bead(0.066 - i * 0.004, i % 2 ? CREAM : RED, { x: s * (0.56 + (i % 2) * 0.02), y: -0.33 - i * 0.075, z: 0.02 }));
      p.push(xform(cone(0.055, 0.12, 6, CREAM), { x: s * 0.57, y: -0.78 }));
    }
    p.push(mottle(xform(blob(0.2, CREAM, { seed: 82, amp: 0.28, freq: 5, detail: 2 }), { y: 0.93 }), { freq: 8, lo: 0.88, hi: 1.08, seed: 4 }));
    const g = mergeAll(p); g.computeBoundingBox(); g.translate(0, -g.boundingBox.min.y, 0);
    return g;
  };
  model('hat_knitted', 'winter/hat_knitted.glb', { family: 'prize', footprint: [1, 1], wear: 'hat_knitted' }, knittedHat);
  // the machines by their rules id (MACHINES), the wagon and the snowman by the short names
  for (const [name, key] of Object.entries({ tractor: 'machine_tractor', feedcart: 'machine_feedcart', foreman: 'machine_foreman', shaker: 'machine_shaker', merchant_wagon: 'wagon_merchant', snowman: 'snowman_3' })) alias(name, key);

  // ==== Icon-only items =================================================================================================
  /** Winter Lights' ticket: a chunky two-tone snowflake with a round heart. */
  item('snowflake', async () => mergeAll([snowflake(0.5, '#6FBDEB', 0.15), snowflake(0.47, '#F4FBFF', 0.09).translate(0, 0, 0.06), snowflake(0.47, '#F4FBFF', 0.09).translate(0, 0, -0.06),
    xform(cyl(0.12, 0.12, 0.26, 6, '#3F9BD8', { y: -0.13 }), { rx: PI / 2 })]), { yaw: 18, pitch: 8, kind: 'event' });
  /** Golden soil: a heap of dark earth veined with gold, a sprout and a four-pointed sparkle. */
  item('golden_soil', async () => {
    const p = [mottle(xform(blob(0.5, '#6B4226', { seed: 91, amp: 0.2, detail: 2, sy: 0.5, flatBottom: 0.05 }), {}), { freq: 6, lo: 0.8, hi: 1.15 })];
    for (let i = 0; i < 9; i++) { const a = i * 2.4; const r = 0.12 + 0.3 * Math.sqrt(i / 9); p.push(xform(blob(0.075 + (i % 3) * 0.018, i % 2 ? GOLD : '#FFD75E', { seed: 92 + i, amp: 0.2, detail: 1, creaseDeg: 10 }), { x: Math.cos(a) * r, y: 0.27 - r * r * 0.75, z: Math.sin(a) * r })); }
    p.push(rod([0, 0.2, 0], [0.02, 0.5, 0], 0.024, '#5FA83E', 5), xform(leaf(0.26, 0.15, '#6BB040', { seg: 2 }), { y: 0.47, rz: -0.7 }), xform(leaf(0.26, 0.15, '#7DC04A', { seg: 2 }), { y: 0.47, rz: 0.7, ry: PI }));
    const sp = plate([[0, 0.2], [0.045, 0.045], [0.2, 0], [0.045, -0.045], [0, -0.2], [-0.045, -0.045], [-0.2, 0], [-0.045, 0.045]], 0.03, '#FFF1B8', { deg: 20 });
    p.push(xform(sp, { x: 0.36, y: 0.52, z: 0.2, ry: 0.5 }));
    return mergeAll(p);
  }, { yaw: 25, pitch: 22, kind: 'event' });
}
