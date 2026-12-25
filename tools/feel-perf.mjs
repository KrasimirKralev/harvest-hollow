// The feel gate (v2, input lane): does the farm keep up with a finger on a slow phone? One iPhone 13 page, the hardware
// GPU, the CPU held back (--rate 4), real CDP touches. What it checks, and the bar for each:
//   plant / harvest   one drag over a field (up to 6 x 7 plots) with the Seed Bag, then the Sickle: every plot it crossed
//                     is planted, then harvested; no task over 50 ms while the finger moves
//   sweep             the same drag with the Hand from a ripe plot: every plot harvested and planted again in one stroke
//   pan               a drag from bare soil or open ground moves the farm; no task over 50 ms; the ground stays under the finger
//   catch             a finger stops a flying view: it moves on by no more than 0.3 m
//   pinch             two fingers are 1:1: what the fingers ask for is there when they lift, nothing eases on after 200 ms
//   tap               the picture that shows a planted / harvested plot, from the lift
//   market            the first frame with the Market in it after the tap: <= 90 ms
// Two kinds of bars. What a gesture DOES (plots done, the farm panned, a flight caught, a pinch 1:1) must hold in every run
// and fails the gate. TIMES (tasks, taps, the Market) depend on what else the machine does: the best of --n runs counts, a
// miss prints SLOW, and only --strict makes it fail (a quiet machine). The main thread's own CPU time per plot is printed
// too: it hardly feels the neighbours, so it is the number to compare two trees with.
//
//   node tools/feel-perf.mjs --port 4772 [--save <save dir>] [--root <tree>] [--rate 4] [--n 3] [--parts stroke,sweep,pan,…]
//        [--strict] [--out <file.json>] [--shots <dir>] [--report]
// Without --save it plays a fresh farm (16 plots). --root runs another tree's server (a baseline). --report never fails.
// Exits 1 when a bar is missed (times: with --strict), 2 when the page did not run. Scratch files go to TMPDIR.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import puppeteer from 'puppeteer-core';
import * as H from './hud-audit.mjs';
import { chromePath } from './chrome-path.mjs';
import { scratchDir } from './scratch-dir.mjs';

const a = H.parseArgs(process.argv.slice(2));
const port = Number(a.port);
if (!(port > 0)) { console.error('usage: node tools/feel-perf.mjs --port <p> [--save <dir>] [--root <tree>]'); process.exit(2); }
const rate = Number(a.rate || 4);
const N = Math.max(1, Number(a.n || 3));
const parts = String(a.parts || 'stroke,sweep,pan,catch,pinch,tap,market').split(',');
const BAR = { task: 50, market: 90, catchM: 0.3, pinchSettle: 200, pinchOff: 0.03, driftPx: 24, tap: 150 };
const { sleep } = H;
const stat = (x) => { const s = x.filter(Number.isFinite).sort((p, q) => p - q); const at = (k) => (s.length ? +s[Math.min(s.length - 1, Math.floor(s.length * k))].toFixed(1) : null); return { n: s.length, p50: at(0.5), p95: at(0.95), max: at(1) }; };
const best = (x) => { const s = x.filter(Number.isFinite); return s.length ? +Math.min(...s).toFixed(1) : null; };
const load = () => os.loadavg().map((v) => +v.toFixed(1));

const tmp = scratchDir('hh-feel-');
const dir = H.farmDir(tmp, 'farm', { saveDir: a.save ? path.resolve(String(a.save)) : null });
if (a.save) {                                                // room in the Barn: a full one would end a harvest half-way
  const f = path.join(dir, 'farm.json');
  const d = JSON.parse(fs.readFileSync(f, 'utf8'));
  const inv = d.state.farm.inventory;
  for (const k of Object.keys(inv)) inv[k] = Math.min(8, inv[k]);
  d.state.farm.overflow = {};
  fs.writeFileSync(f, JSON.stringify(d));
}
const R = { port, rate, n: N, root: a.root ? path.resolve(String(a.root)) : H.ROOT, load: [load()], checks: [], errors: [] };
const check = (name, value, bar, ok, soft = false) => {
  R.checks.push({ name, value, bar, ok: Boolean(ok), soft });
  console.log(`${bar === null ? '    ' : ok ? 'ok  ' : soft ? 'SLOW' : 'MISS'} ${name}: ${JSON.stringify(value)}${bar === null ? '' : ` (bar ${bar})`}`);
};
const time = (name, v, bar) => check(name, v, bar, v !== null && v <= bar, true);
const tell = (name, v) => check(name, v, null, true);

const srv = H.startServer({ port, dataDir: dir, root: R.root });
let br = null;
let code = 0;
try {
  await srv.ready();
  const who = H.slotNames(dir).p1;
  const token = who ? await H.reclaim(port, 'p1', who) : null;
  br = await puppeteer.launch({ executablePath: chromePath(), headless: 'new', protocolTimeout: 240_000,
    args: ['--no-sandbox', '--use-angle=gl', '--enable-gpu', '--ignore-gpu-blocklist', '--mute-audio', '--autoplay-policy=no-user-gesture-required'] });
  const pg = await H.openPage(br, { screen: 'iPhone 13', token, slot: 'p1', errors: R.errors });
  const cdp = await pg.createCDPSession();
  await cdp.send('Performance.enable', { timeDomain: 'threadTicks' });
  await pg.evaluateOnNewDocument(() => {
    window.__P = { lt: [], frames: [], down: 0, up: 0, watch: null, seen: null };
    try { new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__P.lt.push([e.startTime, e.duration]); }).observe({ type: 'longtask' }); } catch { /* none */ }
    for (const t of ['pointerdown', 'pointerup']) addEventListener(t, (e) => { window.__P[t === 'pointerup' ? 'up' : 'down'] = e.timeStamp; }, { capture: true, passive: true });
  });
  await pg.goto(`http://localhost:${port}/?slot=p1${token ? '' : '&name=Mia'}`, { waitUntil: 'domcontentloaded' });
  await pg.waitForFunction(() => window.__hh?.playableAt, { timeout: 120_000, polling: 200 });
  await sleep(4000);
  await H.settle(pg);
  await pg.evaluate(() => {
    const P = window.__P;
    window.__hh.view.onFrame(() => { const t = performance.now(); P.frames.push(t); if (P.each) P.each(t); if (P.watch && P.seen === null && P.watch()) P.seen = t; });
  });
  R.gpu = await pg.evaluate(() => { const c = document.createElement('canvas').getContext('webgl2'); const x = c.getExtension('WEBGL_debug_renderer_info'); return c.getParameter(x ? x.UNMASKED_RENDERER_WEBGL : c.RENDERER); });

  const cpu = (r) => cdp.send('Emulation.setCPUThrottlingRate', { rate: r });
  const touch = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map((p, i) => ({ x: p.x, y: p.y, id: i, radiusX: 7, radiusY: 7, force: 1 })) });
  const tap = async (p) => { const d = touch('touchStart', [p]); await sleep(60); await Promise.all([d, touch('touchEnd', [])]); };
  const now = () => pg.evaluate(() => performance.now());
  const reset = () => pg.evaluate(() => { const P = window.__P; P.lt = []; P.frames = []; P.watch = null; P.seen = null; P.each = null; });
  /** The main thread's own CPU milliseconds so far (script; everything). */
  const cpuMs = async () => { const m = Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map((x) => [x.name, x.value])); return { script: m.ScriptDuration * 1000, all: m.TaskDuration * 1000 }; };
  const spent = async (from) => { const m = await cpuMs(); return { cpu: Math.round(m.all - from.all), script: Math.round(m.script - from.script) }; };
  const each = (r, done) => `${r.fps}; ${done ? (r.cpu / done).toFixed(1) : '-'} (${done ? (r.script / done).toFixed(1) : '-'})`;
  const during = (t0, t1) => pg.evaluate(([f, t]) => { const P = window.__P; const fr = P.frames.filter((x) => x >= f && x <= t); return { fps: +(fr.length / ((t - f) / 1000)).toFixed(1), tasks: P.lt.filter((l) => l[0] >= f - 20 && l[0] <= t).map((l) => Math.round(l[1])) }; }, [t0, t1]);
  const tool = (id, o) => pg.evaluate(([i, x]) => window.__hh.controller.setTool(i, x || {}), [id, o]);
  const cam = () => pg.evaluate(() => { const c = window.__hh.view.camera.get(); return { x: c.tx, z: c.tz, d: c.dist }; });
  const shot = async (n) => { if (a.shots) { fs.mkdirSync(String(a.shots), { recursive: true }); await pg.screenshot({ path: path.join(String(a.shots), `${n}.png`) }); } };
  /** One drag through `pts` (3 moves between two points, one every 16 ms, as fast as a phone sends them). */
  const drag = async (pts, per = 3) => {
    const t0 = await now();
    await touch('touchStart', [pts[0]]);
    const all = [];
    for (let i = 1; i < pts.length; i++) {
      for (let s = 1; s <= per; s++) {
        const [p, q] = [pts[i - 1], pts[i]];
        all.push(touch('touchMove', [{ x: p.x + ((q.x - p.x) * s) / per, y: p.y + ((q.y - p.y) * s) / per }]));
        await sleep(16);
      }
    }
    await Promise.all(all);
    const t1 = await now();
    await touch('touchEnd', []);
    return [t0, t1];
  };

  // the field: the 6 x 7 window with the most plots, its middle on the screen, from as far as V1 stood (all of it in view)
  const field = await pg.evaluate(() => {
    const ps = Object.entries(window.__hh.state.farm.objects).filter(([, o]) => o.def === 'plot' && o.gh === undefined).map(([id, o]) => ({ id, x: o.x, z: o.z }));
    let top = [];
    for (const p of ps) for (let dx = -5; dx <= 0; dx++) for (let dz = -6; dz <= 0; dz++) {
      const w = ps.filter((q) => q.x >= p.x + dx && q.x < p.x + dx + 6 && q.z >= p.z + dz && q.z < p.z + dz + 7);
      if (w.length > top.length) top = w;
    }
    const xs = top.map((p) => p.x); const zs = top.map((p) => p.z);
    return { plots: top, cx: (Math.min(...xs) + Math.max(...xs) + 1) / 2, cz: (Math.min(...zs) + Math.max(...zs) + 1) / 2 };
  });
  const look = async () => {
    await pg.evaluate(([x, z]) => { const v = window.__hh.view; window.__hh.ui.panels.closeAll?.(); v.focus(x, z); }, [field.cx, field.cz]);
    await sleep(1100);
    await pg.evaluate(() => { const v = window.__hh.view; v.camera.zoom(78.75 / v.camera.get().dist); });
    await sleep(900);
    await pg.evaluate(([x, z]) => window.__hh.view.focus(x, z), [field.cx, field.cz]);
    await sleep(900);
  };
  await look();
  const snake = async () => {
    const pts = [];
    const rows = [...new Set(field.plots.map((p) => p.z))].sort((p, q) => p - q);
    for (const [j, z] of rows.entries()) {
      const r = field.plots.filter((p) => p.z === z).sort((p, q) => (j % 2 ? q.x - p.x : p.x - q.x));
      for (const p of r) {
        const at = await pg.evaluate(([x, zz]) => { const s = window.__hh.view.toScreen(x + 0.5, zz + 0.5, 0.1); return document.elementFromPoint(s.x, s.y)?.id === 'world' ? { x: s.x, y: s.y } : null; }, [p.x, p.z]);
        if (at) pts.push({ ...at, id: p.id });
      }
    }
    return pts;
  };
  const crops = (ids) => pg.evaluate((list) => { const o = window.__hh.state.farm.objects; const t = window.__hh.store.now(); return list.map((id) => (!o[id].crop ? 'empty' : o[id].crop.readyAt <= t ? 'ripe' : 'growing')); }, ids);
  /** When each plot was planted (0: empty). A level-up inside a sweep ripens what it has just planted: only this tells. */
  const planted = (ids) => pg.evaluate((list) => list.map((id) => window.__hh.state.farm.objects[id].crop?.plantedAt ?? 0), ids);
  const count = (xs, k) => xs.filter((x) => x === k).length;
  /** Every plot of the farm empty / ripe (unthrottled, off the clock). */
  const make = async (what) => {
    await cpu(1);
    await tool('hand');
    const step = (type, crop) => pg.evaluate(async ([t, c]) => {
      const h = window.__hh;
      const ids = Object.entries(h.state.farm.objects).filter(([, o]) => o.def === 'plot' && Boolean(o.crop) === (t === 'harvest')).map(([id]) => id);
      for (let i = 0; i < ids.length; i += 20) { h.act(t, { ids: ids.slice(i, i + 20), ...(c ? { crop: c } : {}) }); await new Promise((r) => setTimeout(r, 120)); }
    }, [type, crop]);
    await pg.evaluate(() => window.__hh.dev.warp(6 * 3600e3));
    await sleep(1500);
    // room for the next rounds: 95 plots a round fill any barn after a few, and a full one rightly refuses the harvest
    await pg.evaluate(() => { const n = window.__hh.state.farm.inventory.wheat ?? 0; if (n > 0) window.__hh.act('sell', { item: 'wheat', qty: n }); });
    await sleep(300);
    await step('harvest');
    if (what === 'ripe') { await sleep(500); await step('plant', 'wheat'); await sleep(500); await pg.evaluate(() => window.__hh.dev.warp(6 * 3600e3)); }
    await sleep(2500);
    await look();
    await cpu(rate);
    await sleep(900);
  };

  if (parts.includes('stroke')) {
    const S = { plant: [], harvest: [] };
    for (let i = 0; i < N; i++) {
      await make('empty');
      for (const k of ['plant', 'harvest']) {
        if (k === 'harvest') { await cpu(1); await pg.evaluate(() => window.__hh.dev.warp(6 * 3600e3)); await sleep(2500); await cpu(rate); await sleep(600); }
        await tool(k === 'plant' ? 'seed_bag' : 'sickle', k === 'plant' ? { crop: 'wheat' } : {});
        const pts = await snake();
        await reset();
        const m0 = await cpuMs();
        const [t0, t1] = await drag(pts);
        const g = { ...(await spent(m0)), ...(await during(t0, t1)) };
        await sleep(1500);
        await shot(`${k}-${i}`);
        const cs = await crops(pts.map((p) => p.id));
        S[k].push({ done: pts.length - count(cs, k === 'plant' ? 'empty' : 'ripe'), of: pts.length, ...g });
      }
    }
    R.stroke = S;
    for (const k of ['plant', 'harvest']) {
      check(`${k}: plots done of plots crossed`, S[k].map((r) => `${r.done}/${r.of}`), 'all', S[k].every((r) => r.of >= 12 && r.done === r.of));
      time(`${k}: longest task in the drag, ms`, best(S[k].map((r) => Math.max(0, ...r.tasks))), BAR.task);
      tell(`${k}: frames a second; main thread CPU ms a plot done (script)`, S[k].map((r) => each(r, r.done)));
    }
  }
  if (parts.includes('sweep')) {
    const S = [];
    for (let i = 0; i < N; i++) {
      await make('ripe');
      const pts = await snake();
      const was = await planted(pts.map((p) => p.id));
      const c0 = await cam();
      await reset();
      const m0 = await cpuMs();
      const [t0, t1] = await drag(pts);
      const g = { ...(await spent(m0)), ...(await during(t0, t1)) };
      const c1 = await cam();
      await sleep(1500);
      await shot(`sweep-${i}`);
      const is = await planted(pts.map((p) => p.id));
      S.push({ harvested: is.filter((t, k) => t !== was[k]).length, replanted: is.filter((t, k) => t && t !== was[k]).length, of: pts.length, movedM: +Math.hypot(c1.x - c0.x, c1.z - c0.z).toFixed(1), ...g });
    }
    R.sweep = S;
    check('sweep: harvested and planted again of plots crossed', S.map((r) => `${r.harvested}+${r.replanted}/${r.of}`), 'all', S.every((r) => r.harvested === r.of && r.replanted === r.of));
    time('sweep: longest task in the drag, ms', best(S.map((r) => Math.max(0, ...r.tasks))), BAR.task);
    tell('sweep: frames a second; main thread CPU ms a plot done (script)', S.map((r) => each(r, r.harvested)));
  }
  if (parts.includes('pan')) {
    await make('empty');
    await tool('hand');
    const S = [];
    for (let i = 0; i < N; i++) {
      await look();
      const pts = await snake();
      const from = pts[Math.floor(pts.length / 2)];
      const c0 = await cam();
      await reset();
      await pg.evaluate((s) => {
        const P = window.__P; const r = document.getElementById('world').getBoundingClientRect();
        const k = window.__hh.view.pick({ x: ((s.x - r.left) / r.width) * 2 - 1, y: -(((s.y - r.top) / r.height) * 2 - 1) });
        P.off = []; P.at = null;
        if (!P.follow) { P.follow = true; addEventListener('pointermove', (e) => { P.at = { x: e.clientX, y: e.clientY }; }, { capture: true, passive: true }); }
        P.each = () => { if (P.at) { const q = window.__hh.view.toScreen(k.px, k.pz, 0); P.off.push(Math.hypot(q.x - P.at.x, q.y - P.at.y)); } };
      }, from);
      const [t0, t1] = await drag([from, { x: from.x - 70, y: from.y - 150 }], 40);
      const off = await pg.evaluate(() => { window.__P.each = null; return window.__P.off.slice(8); });
      const g = await during(t0, t1);
      const c1 = await cam();
      const picker = await pg.evaluate(() => Boolean([...document.querySelectorAll('.hh-panel:not([hidden]), .hh-tray:not([hidden])')].some((e) => e.offsetParent && /seed/i.test(e.id))));
      S.push({ m: +Math.hypot(c1.x - c0.x, c1.z - c0.z).toFixed(1), driftPx: stat(off), picker, ...g });
      await sleep(900);
    }
    R.pan = S;
    check('pan: from bare soil, metres', S.map((r) => r.m), '>= 5, no seed picker', S.every((r) => r.m >= 5 && !r.picker));
    time('pan: longest task in the drag, ms', best(S.map((r) => Math.max(0, ...r.tasks))), BAR.task);
    time('pan: ground under the finger, px off (p95)', best(S.map((r) => r.driftPx.p95)), BAR.driftPx);
    tell('pan: frames a second', S.map((r) => r.fps));
  }
  if (parts.includes('catch')) {
    const S = [];
    for (let i = 0; i < N; i++) {
      await look();
      const c = await pg.evaluate(() => { const v = document.getElementById('world').getBoundingClientRect(); return { x: v.left + v.width / 2, y: v.top + v.height / 2 }; });
      await pg.evaluate(([x, z]) => window.__hh.view.focus(x, z), [field.cx - 9, field.cz + 9]);
      await sleep(150);
      await touch('touchStart', [c]);
      const c0 = await cam();
      await sleep(400);
      const c1 = await cam();
      await touch('touchEnd', []);
      S.push(+Math.hypot(c1.x - c0.x, c1.z - c0.z).toFixed(2));
      await sleep(300);
    }
    R.catch = S;
    check('catch: metres a flight goes on under a finger', S, BAR.catchM, S.every((m) => m <= BAR.catchM));
  }
  if (parts.includes('pinch')) {
    const S = [];
    for (let i = 0; i < Math.max(2, N); i++) {
      const out = i % 2 === 1;                                // in, out, in …
      await look();
      const c = { x: 170, y: 430 };
      const [s0, s1] = out ? [95, 80] : [70, 100];
      const d0 = (await cam()).d;
      await reset();
      await pg.evaluate(() => { const P = window.__P; P.ds = []; P.each = (t) => P.ds.push([t, window.__hh.view.camera.get().dist]); });
      await touch('touchStart', [{ x: c.x - s0, y: c.y }, { x: c.x + s0, y: c.y }]);
      const all = [];
      for (let k = 1; k <= 30; k++) { const s = s0 + ((s1 - s0) * k) / 30; all.push(touch('touchMove', [{ x: c.x - s, y: c.y }, { x: c.x + s, y: c.y }])); await sleep(16); }
      await Promise.all(all);
      await sleep(300);                                        // the fingers rest: a pinch let go at rest has nothing to run out
      const lift = await now();
      const dl = (await cam()).d;
      await touch('touchEnd', []);
      await sleep(900);
      const ds = await pg.evaluate(() => { window.__P.each = null; return window.__P.ds; });
      const end = ds.at(-1)?.[1] ?? dl;
      const last = ds.filter(([t, d]) => t > lift && Math.abs(d - end) > 0.05).at(-1);
      S.push({ asked: +((d0 * s0) / s1).toFixed(1), atLift: +dl.toFixed(1), after: +end.toFixed(1), settleMs: last ? Math.round(last[0] - lift) : 0 });
    }
    R.pinch = S;
    check('pinch: the distance the fingers ask for, at the lift', S.map((r) => `${r.atLift} of ${r.asked}`), `${BAR.pinchOff * 100} %`, S.every((r) => Math.abs(r.atLift / r.asked - 1) <= BAR.pinchOff));
    time('pinch: still moving after the lift, ms', Math.max(...S.map((r) => r.settleMs)), BAR.pinchSettle);
  }
  if (parts.includes('tap')) {
    const S = { plant: [], harvest: [] };
    for (const k of ['plant', 'harvest']) {
      await make(k === 'plant' ? 'empty' : 'ripe');
      await tool(k === 'plant' ? 'seed_bag' : 'sickle', k === 'plant' ? { crop: 'wheat' } : {});
      const pts = await snake();
      for (const p of pts.slice(0, Math.max(6, N * 2))) {
        await sleep(700);
        await reset();
        await pg.evaluate(([id, plant]) => { window.__P.watch = () => Boolean(window.__hh.state.farm.objects[id].crop) === plant; }, [p.id, k === 'plant']);
        await tap(p);
        await sleep(500);
        S[k].push(await pg.evaluate(() => (window.__P.seen === null ? NaN : window.__P.seen - window.__P.up)));
      }
      check(`tap: ${k}, shown`, `${S[k].filter(Number.isFinite).length}/${S[k].length}`, 'all', S[k].every(Number.isFinite));
      time(`tap: ${k}, lift to the picture that shows it, ms (median)`, stat(S[k]).p50, BAR.tap);
    }
    R.tap = { plant: stat(S.plant), harvest: stat(S.harvest) };
  }
  if (parts.includes('market')) {
    await tool('hand');
    const S = [];
    for (let i = 0; i < N; i++) {
      const p = await pg.evaluate(() => { const e = document.querySelector('[data-dock="market"]').getBoundingClientRect(); return { x: e.left + e.width / 2, y: e.top + e.height / 2 }; });
      await pg.evaluate(() => {
        const P = window.__P; P.open = null;
        const go = () => { const e = document.getElementById('panel-market'); if (e && !e.hidden) requestAnimationFrame(() => { P.open = performance.now(); }); else requestAnimationFrame(go); };
        requestAnimationFrame(go);
      });
      await tap(p);
      await sleep(1500);
      S.push(await pg.evaluate(() => window.__P.open - window.__P.up));
      await pg.evaluate(() => window.__hh.ui.panels.closeAll());
      await sleep(600);
    }
    R.market = S.map((x) => Math.round(x));
    tell('market: first open, ms', R.market[0]);
    time('market: tap to its first frame, ms (best)', best(S), BAR.market);
  }
  await cpu(1);
  check('page errors', R.errors.slice(0, 5), 'none', R.errors.length === 0);
  if (R.checks.some((c) => !c.ok && (a.strict || !c.soft)) && !a.report) code = 1;
} catch (e) {
  console.error('ERR', e.stack);
  R.failed = String(e.message);
  code = 2;
} finally {
  R.load.push(load());
  console.log(`load before ${R.load[0].join(' ')}, after ${R.load.at(-1).join(' ')}; CPU x${rate}; ${R.gpu || 'no page'}`);
  if (a.out) { fs.mkdirSync(path.dirname(path.resolve(String(a.out))), { recursive: true }); fs.writeFileSync(String(a.out), `${JSON.stringify(R, null, 1)}\n`); }
  if (br) await br.close().catch(() => {});
  await srv.stop();
  process.exit(code);
}
