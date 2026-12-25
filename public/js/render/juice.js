// The juice layer (v2, moments lane): everything a harvest throws in the air, in ONE instanced draw. The vertex shader does
// all the motion; an event only writes a few numbers into a ring buffer (no DOM element, no layout, no object kept). Before,
// each plot of a stroke cost two DOM floaters and a DOM flight, and the browser restyled and repainted them every frame:
// a fifth of a slow phone's frame.
//
//   createJuice(layer, { renderer, icon, target }) -> juice
//     harvest(pos, { item, qty, by, local, delay, big })   the produce pops out of the plot, hangs, and flies to its counter;
//                                              three leaves and a glint stay behind
//     produce(item, pos, { delay, qty, … })    the flight alone (trees, animals, workshops)
//     coins(from, { n, qty, … })               coins burst out, hang for 90 ms, then stream into the counter, one by one
//     ring(pos, { color, radius, life, delay, width })     a ring of light that runs out over the ground
//     glint(pos, { color, size, rise, delay }) / number(pos, n, { size, color, delay })
//     putIcon(id, image)                       draws an item's icon into the atlas (once; the 40 seen last stay)
//     update(dt) -> live?                      advances the clock and lands what arrives: window 'hh:fly-arrive'
//     setMotion / setQuality / warmup / stats
// `target(kind, meta)` -> { x, y } (CSS px) says where a flight ends. Under reduced motion nothing flies: an arrival is told
// at once, so the counters still count.
import * as THREE from 'three';

export const KIND = Object.freeze({ FLY: 0, LEAF: 1, RING: 2, GLINT: 3, GLYPH: 4, COIN: 5, PUFF: 6 });
/** Seconds: the pop out of the ground, the hang, the way to the counter; a coin's burst and its hang (S11). */
export const T = Object.freeze({ pop: 0.3, hang: 0.07, fly: 0.36, burst: 0.17, wait: 0.09, stream: 0.3, coinStep: 0.045, leaf: 0.62, glint: 0.5, ring: 0.5, glyph: 0.95 });
export const CAPS = Object.freeze({ high: 1024, medium: 640, low: 384 });
const N = 8;                                   // the atlas: 8 x 8 cells of 128 px; the first three rows are ours, the rest icons
const CELL = 128;
export const FIRST_ICON = 24;
const LEAF = [0, 1, 2]; const STAR = 3; const SOFT = 4;
const GLYPHS = '0123456789+×-k.M';             // cells 8..23
const LEAF_COLORS = ['#5BB040', '#3F8F36', '#8FD05A'];

/** The glyph cells of a short number text ("+40"); a character the atlas lacks is left out. Pure. */
export const glyphsOf = (text) => [...String(text)].map((c) => GLYPHS.indexOf(c)).filter((i) => i >= 0).map((i) => 8 + i);
/** The next cell for an icon: a free one, else the one used longest ago. `cells`: Map id -> { cell, used }. Pure. */
export function iconCell(cells, first = FIRST_ICON, count = N * N) {
  if (first + cells.size < count) return { cell: first + cells.size, drop: null };
  let drop = null;
  for (const [id, c] of cells) if (!drop || c.used < cells.get(drop).used) drop = id;
  return { cell: cells.get(drop).cell, drop };
}

const VS = /* glsl */`
uniform float uT; uniform vec2 uView;           // seconds; the canvas in CSS px
attribute vec4 aFrom; attribute vec4 aTo;       // xyz metres + start; target or velocity + life
attribute vec4 aLook; attribute vec4 aTint;     // atlas cell, size, arg, kind; rgb + seed
varying vec2 vUv; varying vec4 vCol; varying vec3 vQ;   // vQ: quad position, ring width (0: a sprite)
float back( float x ) { x = clamp( x, 0.0, 1.0 ) - 1.0; return 1.0 + 2.9 * x * x * x + 1.9 * x * x; }
void main() {
  float t = uT - aFrom.w; float k = t / aTo.w; float kind = aLook.w; float seed = aTint.w;
  vUv = vec2( 0.0 ); vCol = vec4( 0.0 ); vQ = vec3( position.xy, 0.0 );
  if ( t < 0.0 || k >= 1.0 ) { gl_Position = vec4( 2.0, 2.0, 2.0, 1.0 ); return; }
  vec2 cell = vec2( mod( aLook.x, 8.0 ), floor( aLook.x / 8.0 ) );
  vUv = ( cell + vec2( position.x, -position.y ) * 0.97 + 0.5 ) / 8.0;
  vec3 p = aFrom.xyz; vec2 q = position.xy; float a = 1.0; float glow = 0.0;
  float pxM = projectionMatrix[ 1 ][ 1 ] * uView.y * 0.5;     // CSS px of a metre, one metre away
  if ( kind > 1.5 && kind < 2.5 ) {                           // a ring, flat on the ground
    float e = aTo.x > 0.5 ? k : 1.0 - pow( 1.0 - k, 3.0 );   // aTo.x: a front that runs at one speed
    p += vec3( position.x, 0.0, -position.y ) * 2.0 * aLook.y * max( 0.05, e ); p.y += 0.09;
    gl_Position = projectionMatrix * modelViewMatrix * vec4( p, 1.0 );
    vQ.z = aLook.z; vCol = vec4( aTint.rgb, pow( 1.0 - k, 1.4 ) );
    return;
  }
  if ( kind > 0.5 && kind < 1.5 ) {                           // a leaf: thrown, tumbling, falling
    p += aTo.xyz * ( 1.0 - exp( -2.2 * t ) ) / 2.2 + vec3( 0.0, -2.6 * t * t, 0.0 ); p.y = max( p.y, 0.08 );
    float w = seed * 6.283 + t * ( seed - 0.5 ) * 16.0; q *= vec2( cos( t * 11.0 + seed * 9.0 ), 1.0 );
    q = mat2( cos( w ), -sin( w ), sin( w ), cos( w ) ) * q; a = 1.0 - smoothstep( 0.7, 1.0, k );
  } else if ( kind > 2.5 && kind < 3.5 ) {                    // a glint: opens, turns, closes, rising
    p.y += aLook.z * k; float w = seed * 3.14 + t * 1.6; float s = sin( 3.1416 * k );
    q = mat2( cos( w ), -sin( w ), sin( w ), cos( w ) ) * q * s; glow = 0.85;
  } else if ( kind > 5.5 ) {                                  // a soft puff
    p += aTo.xyz * ( 1.0 - exp( -3.0 * t ) ) / 3.0; q *= 0.5 + 0.8 * k; a = ( 1.0 - k ) * 0.6;
  }
  bool fly = kind < 0.5; bool coin = kind > 4.5 && kind < 5.5;
  float hop = fly ? 1.25 * back( t / ${T.pop.toFixed(2)} ) : 0.0;
  vec4 c = projectionMatrix * modelViewMatrix * vec4( p + vec3( 0.0, hop, 0.0 ), 1.0 );
  float px = aLook.y * pxM / c.w; vec2 at = c.xy / c.w; float z = c.z / c.w;
  if ( kind > 3.5 && kind < 4.5 ) {                           // a digit: size and offset in px, rises over its spot
    px = aLook.y * back( t / 0.2 ); at += vec2( aTo.x * px, 26.0 * back( k * 1.6 ) + 14.0 ) * 2.0 / uView;
    a = 1.0 - smoothstep( 0.75, 1.0, k ); z = -0.98;
  } else if ( fly ) {
    px = max( px, 24.0 ) * back( t / 0.17 );
    float sq = exp( -9.0 * t ) * cos( 26.0 * t ) * 0.35; q *= vec2( 1.0 + sq, 1.0 - sq );
    if ( aTo.z > 0.5 ) {                                      // on to its counter, in a small arc
      float f = clamp( ( t - ${(T.pop + T.hang).toFixed(2)} ) / ${T.fly.toFixed(2)}, 0.0, 1.0 ); float e = f * f * ( 1.6 - 0.6 * f );
      vec2 way = aTo.xy - at; at += way * e + vec2( -way.y, way.x ) * sin( 3.1416 * e ) * ( seed - 0.5 ) * 0.35;
      px = mix( px, 20.0, e ); z = mix( z, -0.98, step( 0.001, f ) );
    } else a = 1.0 - smoothstep( 0.6, 1.0, k );
  } else if ( coin ) {                                        // out, hang, and stream home
    float w = seed * 6.283; float o = 1.0 - pow( 1.0 - clamp( t / ${T.burst.toFixed(2)}, 0.0, 1.0 ), 3.0 );
    at += vec2( cos( w ), sin( w ) * 0.8 + 0.35 ) * ( 26.0 + 26.0 * fract( seed * 7.7 ) ) * o * 2.0 / uView;
    float f = clamp( ( t - ${(T.burst + T.wait).toFixed(2)} ) / ${T.stream.toFixed(2)}, 0.0, 1.0 ); float e = f * f * ( 1.7 - 0.7 * f );
    vec2 way = aTo.xy - at; at += way * e + vec2( -way.y, way.x ) * sin( 3.1416 * e ) * 0.1;
    px = mix( aLook.y, aLook.y * 0.62, e ) * back( t / 0.12 ); q.x *= 0.35 + 0.65 * abs( cos( t * 12.0 + w ) ); z = -0.98;
  } else px = max( px, kind < 1.5 ? 6.0 : 9.0 );
  gl_Position = vec4( at + q * px * 2.0 / uView, z, 1.0 );
  vCol = vec4( aTint.rgb, a ); vQ.z = -glow;
}`;
const FS = /* glsl */`
uniform sampler2D uAtlas; varying vec2 vUv; varying vec4 vCol; varying vec3 vQ;
void main() {
  vec3 rgb = vCol.rgb; float a = vCol.a; float glow = 0.0;
  if ( vQ.z > 0.0 ) {
    float d = length( vQ.xy ) * 2.0;
    a *= smoothstep( 1.0 - vQ.z, 1.0 - vQ.z * 0.35, d ) * ( 1.0 - smoothstep( 0.95, 1.0, d ) ); glow = 0.45;
  } else { vec4 s = texture2D( uAtlas, vUv ); rgb *= s.rgb; a *= s.a; glow = -vQ.z; }
  if ( a < 0.01 ) discard;
  gl_FragColor = vec4( rgb, a );
  #include <colorspace_fragment>
  gl_FragColor = vec4( gl_FragColor.rgb * a, a * ( 1.0 - glow ) );
}`;
export const shaders = Object.freeze({ VS, FS });

function drawAtlas() {
  const c = document.createElement('canvas');
  c.width = c.height = N * CELL;
  const g = c.getContext('2d');
  const cell = (i, fn) => { g.save(); g.translate((i % N) * CELL + CELL / 2, Math.floor(i / N) * CELL + CELL / 2); fn(); g.restore(); };
  g.fillStyle = '#fff';
  // three leaves of different cuts, a light vein: tinted green per leaf
  [[34, 50], [24, 54], [40, 42]].forEach(([w, h], i) => cell(LEAF[i], () => {
    g.beginPath(); g.moveTo(0, -h); g.quadraticCurveTo(w, -h * 0.2, 0, h); g.quadraticCurveTo(-w, -h * 0.2, 0, -h); g.fill();
    g.strokeStyle = 'rgba(40,80,20,.35)'; g.lineWidth = 5; g.beginPath(); g.moveTo(0, -h * 0.7); g.lineTo(0, h * 0.85); g.stroke();
  }));
  cell(STAR, () => {
    const r = g.createRadialGradient(0, 0, 0, 0, 0, 34); r.addColorStop(0, 'rgba(255,255,255,.9)'); r.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = r; g.beginPath(); g.arc(0, 0, 34, 0, 7); g.fill(); g.fillStyle = '#fff';
    for (let k = 0; k < 4; k++) { g.rotate(Math.PI / 2); g.beginPath(); g.moveTo(0, -58); g.quadraticCurveTo(6, -6, 0, 0); g.quadraticCurveTo(-6, -6, 0, -58); g.fill(); }
  });
  cell(SOFT, () => { const r = g.createRadialGradient(0, 0, 4, 0, 0, 56); r.addColorStop(0, 'rgba(255,255,255,.95)'); r.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = r; g.beginPath(); g.arc(0, 0, 56, 0, 7); g.fill(); });
  return { canvas: c, g, cell, glyphs(font) {
    [...GLYPHS].forEach((ch, i) => {
      g.clearRect(((8 + i) % N) * CELL, Math.floor((8 + i) / N) * CELL, CELL, CELL);
      cell(8 + i, () => {
        g.font = `700 96px ${font}`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.lineJoin = 'round';
        g.strokeStyle = '#5A3418'; g.lineWidth = 20; g.strokeText(ch, 0, 6); g.fillStyle = '#fff'; g.fillText(ch, 0, 6);
      });
    });
  } };
}

const colors = new Map();
const col = (hex) => { let c = colors.get(hex); if (!c) colors.set(hex, c = new THREE.Color(hex)); return c; };

export function createJuice(layer, { renderer = null, icon = () => null, target = () => null, view = () => ({ w: innerWidth, h: innerHeight }) } = {}) {
  const art = drawAtlas();
  art.glyphs('Fredoka, system-ui, sans-serif');
  const atlas = new THREE.CanvasTexture(art.canvas);
  Object.assign(atlas, { colorSpace: THREE.SRGBColorSpace, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, flipY: false });
  // the page's own font is a file of its own: the digits are drawn again once it is in
  globalThis.document?.fonts?.load?.('700 96px Fredoka').then((f) => { if (f.length) { art.glyphs('Fredoka, system-ui, sans-serif'); atlas.needsUpdate = true; } }, () => {});

  const small = document.createElement('canvas');
  small.width = small.height = CELL;
  const patchG = small.getContext('2d');
  const patch = Object.assign(new THREE.CanvasTexture(small), { colorSpace: THREE.SRGBColorSpace, generateMipmaps: false, flipY: false });
  const spot = new THREE.Vector2();
  let sent = false;                              // the atlas is on the card

  const cap = CAPS.high;
  const quad = new THREE.PlaneGeometry(1, 1);
  const geo = new THREE.InstancedBufferGeometry();
  geo.index = quad.index;
  geo.setAttribute('position', quad.getAttribute('position'));
  const attrs = Object.fromEntries(['aFrom', 'aTo', 'aLook', 'aTint'].map((k) => {
    const a = new THREE.InstancedBufferAttribute(new Float32Array(cap * 4), 4);
    a.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute(k, a);
    return [k, a];
  }));
  geo.instanceCount = 0;
  const uT = { value: 0 }; const uView = { value: new THREE.Vector2(1, 1) };
  const mat = new THREE.ShaderMaterial({ name: 'hh-juice', uniforms: { uT, uView, uAtlas: { value: atlas } }, vertexShader: VS, fragmentShader: FS,
    transparent: true, depthWrite: false, side: THREE.DoubleSide,
    blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor });
  mat.customProgramCacheKey = () => 'hh-juice-1';
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'juice';
  mesh.frustumCulled = false;
  mesh.renderOrder = 15;
  mesh.visible = false;
  layer.add(mesh);

  let limit = cap;
  let next = 0; let high = 0; let lo = Infinity; let hi = -1;
  let until = 0;                                 // when the last one ends
  let motion = 'full';
  let landings = [];                             // [{ at, detail }] sorted by at
  const cells = new Map();                       // item id -> { cell, used }
  const rand = Math.random;

  function put(kind, x, y, z, delay, life, to, cell, size, arg, color, seed = rand()) {
    const i = next; next = (next + 1) % limit;
    const o = i * 4; const t0 = uT.value + delay;
    const f = attrs.aFrom.array; f[o] = x; f[o + 1] = y; f[o + 2] = z; f[o + 3] = t0;
    const g = attrs.aTo.array; g[o] = to[0]; g[o + 1] = to[1]; g[o + 2] = to[2]; g[o + 3] = life;
    const l = attrs.aLook.array; l[o] = cell; l[o + 1] = size; l[o + 2] = arg; l[o + 3] = kind;
    const c = col(color); const n = attrs.aTint.array; n[o] = c.r; n[o + 1] = c.g; n[o + 2] = c.b; n[o + 3] = seed;
    if (i < lo) lo = i;
    if (i > hi) hi = i;
    if (i >= high) high = i + 1;
    until = Math.max(until, t0 + life);
  }

  function putIcon(id, image) {
    if (!id || !image || !(image.width > 0)) return false;
    const had = cells.get(id);
    if (had && !had.empty) return true;
    const cell = had ? had.cell : reserve(id);
    cells.get(id).empty = false;
    paint(cell, image);
    return true;
  }
  /** A cell for an icon that is on its way: nothing is drawn for it until the picture is there (it used to be a white dot). */
  function reserve(id) {
    const { cell, drop } = iconCell(cells);
    if (drop) cells.delete(drop);
    cells.set(id, { cell, used: uT.value, empty: true });
    return cell;
  }
  function paint(cell, image) {
    const x = (cell % N) * CELL; const y = Math.floor(cell / N) * CELL;
    art.g.clearRect(x, y, CELL, CELL);
    if (image) art.g.drawImage(image, x + 5, y + 5, CELL - 10, CELL - 10);
    // only this cell goes to the card (the whole atlas again would be 4 MB in the middle of a stroke)
    if (sent && renderer?.copyTextureToTexture) {
      patchG.clearRect(0, 0, CELL, CELL);
      if (image) patchG.drawImage(image, 5, 5, CELL - 10, CELL - 10);
      renderer.copyTextureToTexture(patch, atlas, null, spot.set(x, y));
    } else atlas.needsUpdate = true;
  }
  /** The atlas cell of an item's icon; empty until the picture is there. */
  function cellOf(id) {
    const c = cells.get(id);
    if (c) { c.used = uT.value; return c.cell; }
    const im = icon(id);
    if (im && putIcon(id, im)) return cells.get(id).cell;
    const cell = reserve(id);
    paint(cell, null);
    return cell;
  }

  const ndc = (p) => { const v = view(); return [(p.x / v.w) * 2 - 1, 1 - (p.y / v.h) * 2]; };
  function land(at, detail) {
    let i = landings.length;
    while (i > 0 && landings[i - 1].at > at) i--;
    landings.splice(i, 0, { at, detail });
  }
  const tell = (detail) => { try { dispatchEvent(new CustomEvent('hh:fly-arrive', { detail })); } catch { /* no window in tests */ } };

  /** One item out of `pos`, up, and on to its counter. */
  function produce(item, pos, { delay = 0, qty = 1, by = null, local = true, size = 0.72, kind = 'barn', land: tells = true } = {}) {
    const goal = target(kind, { by, local });
    if (motion !== 'full') { if (goal?.hud && tells) tell({ kind, item, qty, by, local }); return; }
    const cell = cellOf(item); const to = goal ? ndc(goal) : [0, 0];
    const life = goal ? T.pop + T.hang + T.fly : T.pop + 0.45;
    put(KIND.FLY, pos.x, (pos.y || 0) + 0.25, pos.z, delay, life, [to[0], to[1], goal ? 1 : 0], cell, size, 0, '#ffffff');
    if (goal?.hud && tells) land(uT.value + delay + life, { kind, item, qty, by, local });
  }
  function leaves(pos, n, delay = 0, palette = LEAF_COLORS) {
    for (let k = 0; k < n; k++) {
      const a = rand() * 6.283; const s = 0.9 + rand() * 1.1;
      put(KIND.LEAF, pos.x + Math.cos(a) * 0.2, (pos.y || 0) + 0.35, pos.z + Math.sin(a) * 0.2, delay, T.leaf * (0.85 + rand() * 0.4),
        [Math.cos(a) * s, 2.6 + rand() * 1.4, Math.sin(a) * s], LEAF[k % 3], 0.24 + rand() * 0.1, 0, palette[Math.floor(rand() * palette.length)]);
    }
  }
  function glint(pos, { color = '#FFE9A8', size = 0.7, rise = 0.5, delay = 0, life = T.glint, dy = 0.4 } = {}) {
    if (motion !== 'full') return;
    put(KIND.GLINT, pos.x, (pos.y || 0) + dy, pos.z, delay, life, [0, 0, 0], STAR, size, rise, color);
  }
  function ring(pos, { color = '#FFD45A', radius = 1.6, delay = 0, life = T.ring, width = 0.22, even = false } = {}) {
    if (motion !== 'full') return;
    put(KIND.RING, pos.x, pos.y || 0, pos.z, delay, life, [even ? 1 : 0, 0, 0], 0, radius, width, color);
  }
  function number(pos, n, { size = 30, color = '#ffffff', delay = 0, sign = '+', life = T.glyph } = {}) {
    if (motion !== 'full') return;
    const text = `${sign}${n > 99_999 ? `${Math.floor(n / 1000)}k` : n}`;
    const list = glyphsOf(text);
    list.forEach((cell, i) => put(KIND.GLYPH, pos.x, (pos.y || 0) + 1, pos.z, delay, life, [(i - (list.length - 1) / 2) * 0.52, 0, 0], cell, size, 0, color, 0.5));
  }

  return {
    mesh,
    produce, leaves, glint, ring, number, putIcon,
    has: (id) => cells.has(id) && !cells.get(id).empty,
    harvest(pos, { item, qty = 1, by = null, local = true, delay = 0, leaf = 3, tells = true } = {}) {
      produce(item, pos, { delay, qty, by, local, land: tells });
      if (motion !== 'full') return;
      leaves(pos, leaf, delay);
      glint(pos, { delay: delay + 0.04 });
    },
    /** A soft puff of earth (a plot planted). */
    puff(pos, { color = '#8A5A34', delay = 0, n = 2, size = 0.5 } = {}) {
      if (motion !== 'full') return;
      for (let k = 0; k < n; k++) {
        const a = rand() * 6.283;
        put(KIND.PUFF, pos.x + Math.cos(a) * 0.35, (pos.y || 0) + 0.2, pos.z + Math.sin(a) * 0.35, delay, 0.5, [Math.cos(a) * 0.9, 0.7, Math.sin(a) * 0.9], SOFT, size, 0, color);
      }
    },
    /** Coins from a spot on the farm into the purse; each landing ticks the counter ({ i, of }). At most twelve. */
    coins(pos, { n = 6, qty = 0, by = null, local = true, delay = 0, size = 26, item = 'coins', kind = 'coins' } = {}) {
      const goal = target(kind, { by, local });
      if (motion !== 'full' || !goal) { if (goal?.hud) tell({ kind, item, qty, by, local }); return; }
      const of = Math.min(12, Math.max(1, n)); const to = ndc(goal); const cell = cellOf(item);
      for (let i = 0; i < of; i++) {
        const life = T.burst + T.wait + T.stream; const d = delay + i * T.coinStep;
        put(KIND.COIN, pos.x, (pos.y || 0) + 0.8, pos.z, d, life, [to[0], to[1], 1], cell, size, 0, '#ffffff');
        if (goal.hud) land(uT.value + d + life, { kind, item, qty: i === 0 ? qty : 0, by, local, i: i + 1, of });
      }
    },
    update(dt) {
      uT.value += Math.max(0, dt || 0);
      while (landings.length && landings[0].at <= uT.value) tell(landings.shift().detail);
      const live = uT.value < until;
      mesh.visible = live;
      if (!live) { if (uT.value > 600 && !landings.length) { uT.value = 0; until = 0; } next = 0; high = 0; lo = Infinity; hi = -1; geo.instanceCount = 0; return false; }
      const v = view(); uView.value.set(v.w, v.h);
      geo.instanceCount = high;
      if (hi >= 0) {
        for (const a of Object.values(attrs)) { a.clearUpdateRanges(); a.addUpdateRange(lo * 4, (hi - lo + 1) * 4); a.needsUpdate = true; }
        lo = Infinity; hi = -1;
      }
      return true;
    },
    /** A tap skipped the show: what is still to come lands now. */
    finish() { for (const l of landings) tell(l.detail); landings = []; until = Math.min(until, uT.value + 0.25); },
    setMotion(m) { motion = m; if (m !== 'full') { until = 0; for (const l of landings) tell(l.detail); landings = []; } },
    setQuality(q) { limit = CAPS[q] ?? CAPS.high; next = Math.min(next, limit - 1); },
    /** Boot: compiled and its texture on the card before the first harvest needs it. */
    warmup(on) { mesh.visible = on === true; geo.instanceCount = on ? 1 : 0; if (on && renderer?.initTexture) { renderer.initTexture(atlas); sent = true; } },
    stats: () => ({ live: uT.value < until, drawn: geo.instanceCount, landings: landings.length, icons: cells.size }),
    dispose() { layer.remove(mesh); geo.dispose(); mat.dispose(); atlas.dispose(); },
  };
}
