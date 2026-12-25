// The landing page's living farm (public/landing.html, the orb): a short silent loop of the real 3D farm, slowly
// orbiting, recorded from the game itself. A multi-mode host on --port (default 4133) with the staged winter farm of
// tools/landing-farm.mjs (invented names, nobody's save), one headless Chrome on the machine's own GPU:
//   1. the farm page, every HUD layer hidden, a fixed winter sky (--phase, --k), the camera on the farm's heart;
//   2. a virtual clock drives the game's animation loop: each captured frame is exactly 1/fps of game time later and the
//      camera has turned 360/frames degrees, however slowly the machine renders (so the loop is seamless and smooth);
//   3. the frames are played into a canvas at the real frame rate and recorded by Chrome's own MediaRecorder: WebM (VP9)
//      for Chrome, Firefox and Android, MP4 (H.264) for Safari; outside the orb's circle each frame is one flat colour,
//      which costs the encoder nothing. No ffmpeg, no image dependency.
// Writes public/assets/landing/farm-orbit.webm, farm-orbit.mp4 and the poster farm-orbit.webp (the first frame).
//
//   node tools/landing-video.mjs [--port 4133] [--frames 360] [--fps 24] [--size 480] [--phase night] [--k 0.25]
//        [--dist 64] [--tilt -6] [--kbps 420] [--kbps-mp4 800] [--preview ['phase,k,d,t;phase,k,d,t']]
//        [--reuse]
//        --preview: a few stills (phase, how far into it, distance, tilt) to .scratch/landing-video/, no video
//        --reuse: encode the frames of the last run again (.scratch/landing-video/frames), e.g. at another --kbps
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';
import { CHROME, hostFarm } from './landing-farm.mjs';
import { scratchDir } from './scratch-dir.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = Object.fromEntries(process.argv.slice(2).reduce((acc, a, i, all) => {
  if (a.startsWith('--')) acc.push([a.slice(2), all[i + 1] && !all[i + 1].startsWith('--') ? all[i + 1] : true]);
  return acc;
}, []));
const port = Number(args.port || 4133);
if (port === 3000 || port === 3300) throw new Error('ports 3000 and 3300 are reserved for the real services');
const FRAMES = Number(args.frames || 360);
const FPS = Number(args.fps || 24);
const SIZE = Number(args.size || 480);             // the video's side (px); the game renders at 1.75x and is scaled down
const RENDER = Math.round(SIZE * 1.75);
const PHASE = String(args.phase || 'night');        // the game's light: 'day' | 'dusk' | 'night' ...
const K = Number(args.k ?? 0.25);                   // ... and how far into it, 0..1
const DIST = Number(args.dist || 64);              // the camera's distance
const TILT = Number(args.tilt ?? -6);              // extra tilt, degrees
// MediaRecorder's VP9 lands a little under its target; Chrome's software H.264 lands far under (and looks blocky at the
// same number), so each codec has its own
const KBPS = { webm: Number(args.kbps || 420), mp4: Number(args['kbps-mp4'] || 800) };
const OUT = path.join(ROOT, 'public', 'assets', 'landing');
const SCRATCH = path.join(ROOT, '.scratch', 'landing-video');
const FILL = '#54719A';                            // outside the circle (never seen: the globe clips it)
const GRADE = 'saturate(1.08) contrast(1.03)';     // a touch more colour at this size
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
fs.mkdirSync(SCRATCH, { recursive: true });

let host = null;

/**
 * A virtual clock for the page, off until __vt.start(): performance.now() and requestAnimationFrame then answer to
 * __vt.step(ms) only, so every rendered frame is exactly `ms` of game time after the last one.
 */
function virtualClock() {
  const realRaf = window.requestAnimationFrame.bind(window);
  const realCancel = window.cancelAnimationFrame.bind(window);
  const realNow = performance.now.bind(performance);
  let on = false;
  let now = 0;
  let queue = [];
  let next = 1e9;
  performance.now = () => (on ? now : realNow());
  window.requestAnimationFrame = (cb) => {
    if (!on) return realRaf(cb);
    const id = next++;
    queue.push([id, cb]);
    return id;
  };
  window.cancelAnimationFrame = (id) => { if (id >= 1e9) queue = queue.filter(([i]) => i !== id); else realCancel(id); };
  window.__vt = {
    start() { now = realNow(); on = true; },
    step(ms) {
      now += ms;
      const q = queue;
      queue = [];
      for (const [, cb] of q) cb(now);
      return q.length;
    },
  };
}

async function farmPage(browser, farm) {
  const ctx = await browser.createBrowserContext();
  const page = await ctx.newPage();
  await page.setViewport({ width: RENDER, height: RENDER, deviceScaleFactor: 1 });
  page.on('pageerror', (e) => console.error(`pageerror: ${e.message}`));
  await page.evaluateOnNewDocument((id, t) => {
    try {
      localStorage.setItem(`hh.f.${id}.tokens`, JSON.stringify({ p1: t }));
      localStorage.setItem('hh.settings', JSON.stringify({ muted: true }));
    } catch { /* none */ }
  }, farm.id, farm.tokens.p1);
  await page.evaluateOnNewDocument(virtualClock);
  await page.goto(`http://localhost:${port}/f/${farm.id}?quality=high`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => Boolean(window.__hh?.pid && window.__hh.controller && window.__hh.state), { timeout: 120_000 });
  // nothing but the world: no HUD, panels or cards (the farmer's own small tag is part of the world and stays)
  await page.addStyleTag({ content: 'body > :not(#world) { visibility: hidden !important; }' });
  return page;
}

/** The camera on the farm's heart (the field, the farmhouse, the workshops, the pens), in a clear winter light. */
async function stage(page, { phase, k, dist, tilt }) {
  await page.evaluate(async (want, at, d, tl) => {
    const { phaseAt } = await import('/js/render/daynight.js');
    const h = window.__hh;
    const v = h.view;
    h.ui.panels.closeAll();
    const now = h.serverNow();
    let best = now;
    let off = Infinity;
    for (let t = now; t < now + 40 * 60_000; t += 5000) {
      const p = phaseAt(t);
      if (p.phase === want && Math.abs(p.k - at) < off) { off = Math.abs(p.k - at); best = t; }
    }
    v.setSeason('winter');
    v.setWeather('sunny');
    v.setClock(best);
    v.camera.resetOrbit?.();
    v.focus(29.5, 33.5);
    v.camera.zoom(d / v.camera.get().dist);
    if (tl) v.camera.orbit(0, (tl * Math.PI) / 180);
  }, phase, k, dist, tilt);
  await sleep(3500);
}

const frameShot = (page) => page.screenshot({ type: 'jpeg', quality: 92, clip: { x: 0, y: 0, width: RENDER, height: RENDER } });
const twoFrames = (page) => page.evaluate(() => new Promise((r) => {
  // the real compositor (the page's own rAF is virtual now): two macrotask turns let the drawn frame be presented
  setTimeout(() => setTimeout(r, 16), 16);
}));

async function preview(page) {
  const out = [];
  await stage(page, { phase: PHASE, k: K, dist: DIST, tilt: TILT });
  await sleep(15_000);
  const set = typeof args.preview === 'string' ? args.preview.split(';').map((s) => s.split(','))
    : [[PHASE, K, DIST, TILT], ['dusk', 0.6, DIST, TILT], ['day', 0.35, DIST, TILT], [PHASE, K, DIST * 0.8, TILT], [PHASE, K, DIST * 1.25, TILT], [PHASE, K, DIST, TILT + 8]];
  for (const [phase, k, dist, tilt] of set.map(([p, ...n]) => [p, ...n.map(Number)])) {
    await stage(page, { phase, k, dist, tilt });
    const f = path.join(SCRATCH, `preview-${phase}-${k}-d${dist}-t${tilt}.jpg`);
    fs.writeFileSync(f, await frameShot(page));
    out.push(path.relative(ROOT, f));
  }
  return out;
}

async function record(page, dir) {
  await stage(page, { phase: PHASE, k: K, dist: DIST, tilt: TILT });
  await sleep(15_000);                                   // roofs outside the first view get their snow one after another
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  await page.evaluate(() => window.__vt.start());
  // a few game frames first: the loop settles on the virtual clock
  for (let i = 0; i < 6; i++) { await page.evaluate((ms) => window.__vt.step(ms), 1000 / FPS); await twoFrames(page); }
  const turn = (2 * Math.PI) / FRAMES;
  for (let i = 0; i < FRAMES; i++) {
    await page.evaluate((a, ms) => { window.__hh.view.camera.orbit(a, 0); window.__vt.step(ms); }, i === 0 ? 0 : turn, 1000 / FPS);
    await twoFrames(page);
    fs.writeFileSync(path.join(dir, `f${String(i).padStart(4, '0')}.jpg`), await frameShot(page));
    if (i % 60 === 0) console.error(`frame ${i}/${FRAMES}`);
  }
}

/** The frames in `dir` -> WebM, MP4 and the poster (see the header). */
async function encode(browser, dir) {
  // the encoder: a blank HTML page, the frames as JPEG blobs, played at the real frame rate
  const enc = await (await browser.createBrowserContext()).newPage();
  await enc.goto('about:blank');
  await enc.evaluate(() => { window.__frames = []; });
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.jpg')).sort();
  for (let i = 0; i < files.length; i += 20) {
    const chunk = files.slice(i, i + 20).map((f) => fs.readFileSync(path.join(dir, f)).toString('base64'));
    await enc.evaluate((list) => { for (const b64 of list) window.__frames.push(new Blob([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], { type: 'image/jpeg' })); }, chunk);
  }
  const out = {};
  for (const [ext, mime] of [['webm', 'video/webm;codecs=vp9'], ['mp4', 'video/mp4;codecs=avc1.4D401F']]) {
    const b64 = await enc.evaluate(async (m, size, fps, kbps, fill, grade) => {
      const c = document.createElement('canvas');
      c.width = size;
      c.height = size;
      const g = c.getContext('2d');
      g.imageSmoothingQuality = 'high';
      const GRADE = grade;
      const paint = (bmp) => {
        g.fillStyle = fill;
        g.fillRect(0, 0, size, size);
        g.save();
        g.beginPath();
        g.arc(size / 2, size / 2, size / 2 + 2, 0, Math.PI * 2);
        g.clip();
        g.filter = GRADE;
        g.drawImage(bmp, 0, 0, size, size);
        g.restore();
      };
      const stream = c.captureStream(0);
      const track = stream.getVideoTracks()[0];
      const rec = new MediaRecorder(stream, { mimeType: m, videoBitsPerSecond: kbps * 1000 });
      const parts = [];
      rec.ondataavailable = (e) => { if (e.data.size) parts.push(e.data); };
      const done = new Promise((r) => { rec.onstop = r; });
      let bmp = await createImageBitmap(window.__frames[0]);
      paint(bmp);
      rec.start();
      const t0 = performance.now();
      for (let i = 0; i < window.__frames.length; i++) {
        paint(bmp);
        track.requestFrame();
        const nextBmp = i + 1 < window.__frames.length ? createImageBitmap(window.__frames[i + 1]) : null;
        const wait = t0 + ((i + 1) * 1000) / fps - performance.now();
        await new Promise((r) => setTimeout(r, Math.max(0, wait)));
        if (nextBmp) bmp = await nextBmp;
      }
      rec.stop();
      await done;
      const blob = new Blob(parts, { type: m });
      const buf = new Uint8Array(await blob.arrayBuffer());
      let s = '';
      for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode(...buf.subarray(i, i + 0x8000));
      return btoa(s);
    }, mime, SIZE, FPS, KBPS[ext], FILL, GRADE);
    const buf = Buffer.from(b64, 'base64');
    fs.writeFileSync(path.join(OUT, `farm-orbit.${ext}`), buf);
    out[ext] = +(buf.length / 1024).toFixed(1);
  }
  // the poster: the first frame, WebP, painted the same way
  const poster = await enc.evaluate(async (size, fill, grade) => {
    const c = document.createElement('canvas');
    c.width = size;
    c.height = size;
    const g = c.getContext('2d');
    g.imageSmoothingQuality = 'high';
    g.fillStyle = fill;
    g.fillRect(0, 0, size, size);
    g.beginPath();
    g.arc(size / 2, size / 2, size / 2 + 2, 0, Math.PI * 2);
    g.clip();
    g.filter = grade;
    g.drawImage(await createImageBitmap(window.__frames[0]), 0, 0, size, size);
    return c.toDataURL('image/webp', 0.72).split(',')[1];
  }, SIZE, FILL, GRADE);
  const pbuf = Buffer.from(poster, 'base64');
  fs.writeFileSync(path.join(OUT, 'farm-orbit.webp'), pbuf);
  out.poster = +(pbuf.length / 1024).toFixed(1);
  return out;
}

let browser;
const dataDir = scratchDir('hh-landing-video-');
try {
  browser = await puppeteer.launch(CHROME);
  const dir = path.join(SCRATCH, 'frames');
  let result;
  if (args.reuse) result = { kb: await encode(browser, dir) };
  else {
    host = await hostFarm({ port, dataDir });
    const page = await farmPage(browser, host);
    await sleep(4000);
    if (args.preview) result = { preview: await preview(page) };
    else {
      await record(page, dir);
      await page.browserContext().close();
      result = { kb: await encode(browser, dir) };
    }
  }
  console.log(JSON.stringify({ ok: true, ...result }));
} catch (err) {
  console.log(JSON.stringify({ ok: false, error: String(err && err.stack || err), server: host?.log().slice(-1200) ?? '' }));
  process.exitCode = 1;
} finally {
  if (browser) await browser.close().catch(() => {});
  await host?.stop();
}
