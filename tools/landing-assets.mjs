// The landing page's pictures (public/landing.html: the "Screenshots" viewer, the wide logo) and the README's, made from
// the game itself: a multi-mode host on --port (default 4103) with the staged winter farm of tools/landing-farm.mjs
// (level 26, Winter Lights, invented names; nobody's save), both farmers connected (a desktop and an iPhone 13), one
// headless Chrome on the machine's own GPU. Writes WebP into public/assets/landing/:
//   shot-<n>-<name>.webp (1600 x 1000), shot-<n>-<name>_960.webp      the five screenshots
//   logo-wide_560.webp, logo-wide_880.webp, logo-wide_1120.webp        the wide logo (srcset), from assets/art/logo-wide.png
// Encoding is Chrome's own (canvas.toDataURL('image/webp')): no image dependency. The orbiting farm in the page's globe
// comes from tools/landing-video.mjs.
//
//   node tools/landing-assets.mjs [--port 4103] [--only logo|shots] [--keep <dir>] [--hero <dir>]
//        --keep: also every scene as PNG (the five, and the ones only the README shows)
//        --hero: the README's moving picture: one swipe of the Hand over the field, frame by frame (f<nnn>.png and
//                frames.json with each frame's milliseconds)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import puppeteer, { KnownDevices } from 'puppeteer-core';
import { CHROME, hostFarm } from './landing-farm.mjs';
import { scratchDir } from './scratch-dir.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = Object.fromEntries(process.argv.slice(2).reduce((acc, a, i, all) => {
  if (a.startsWith('--')) acc.push([a.slice(2), all[i + 1] && !all[i + 1].startsWith('--') ? all[i + 1] : true]);
  return acc;
}, []));
const port = Number(args.port || 4103);
if (port === 3000 || port === 3300) throw new Error('ports 3000 and 3300 are reserved for the real services');
const OUT = path.join(ROOT, 'public', 'assets', 'landing');
const KEEP = typeof args.keep === 'string' ? path.resolve(args.keep) : null;
const HERO = typeof args.hero === 'string' ? path.resolve(args.hero) : null;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
fs.mkdirSync(OUT, { recursive: true });
for (const d of [KEEP, HERO]) if (d) fs.mkdirSync(d, { recursive: true });
const written = [];

const W = 1280;
const H = 800;
const DSF = 1.25;          // 1600 x 1000 masters
/** The five on the page, in this order: js/landing.js SHOTS names the same files. */
const SHOTS = ['farm', 'together', 'night', 'machines', 'phone'];

/** PNG bytes -> WebP bytes at `width` (the height follows), encoded by the page's canvas. */
async function webp(page, png, width, quality = 0.8) {
  const b64 = await page.evaluate(async (src, w, q) => {
    const img = new Image();
    img.src = src;
    await img.decode();
    const h = Math.round(img.naturalHeight * (w / img.naturalWidth));
    // halve in steps: one big jump down aliases the HUD's thin outlines
    let cur = img;
    let cw = img.naturalWidth;
    let ch = img.naturalHeight;
    while (cw / 2 >= w) {
      const c = new OffscreenCanvas(Math.round(cw / 2), Math.round(ch / 2));
      const g = c.getContext('2d');
      g.imageSmoothingQuality = 'high';
      g.drawImage(cur, 0, 0, c.width, c.height);
      cur = c; cw = c.width; ch = c.height;
    }
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    const g = c.getContext('2d');
    g.imageSmoothingQuality = 'high';
    g.drawImage(cur, 0, 0, w, h);
    return c.toDataURL('image/webp', q).split(',')[1];
  }, `data:image/png;base64,${png.toString('base64')}`, width, quality);
  return Buffer.from(b64, 'base64');
}

function save(name, buf) {
  const file = path.join(OUT, name);
  fs.writeFileSync(file, buf);
  written.push({ file: path.relative(ROOT, file), kb: +(buf.length / 1024).toFixed(1) });
}

async function logos(browser) {
  const page = await browser.newPage();
  await page.goto('about:blank');
  const src = fs.readFileSync(path.join(ROOT, 'public/assets/art/logo-wide.png'));
  for (const [w, q] of [[560, 0.84], [880, 0.8], [1120, 0.78]]) save(`logo-wide_${w}.webp`, await webp(page, src, w, q));
  await page.close();
}

// ---- the farm, two farmers, the scenes ------------------------------------------------------------------------------
let host = null;
async function farmer(browser, farm, pid, device) {
  const ctx = await browser.createBrowserContext();
  const page = await ctx.newPage();
  if (device) await page.emulate(device); else await page.setViewport({ width: W, height: H, deviceScaleFactor: DSF });
  page.on('pageerror', (e) => console.error(`${pid} pageerror: ${e.message}`));
  await page.evaluateOnNewDocument((id, p, t) => {
    try { localStorage.setItem(`hh.f.${id}.tokens`, JSON.stringify({ [p]: t })); localStorage.setItem('hh.settings', JSON.stringify({ muted: true }));
      localStorage.setItem(`hh.f.${id}.keySave`, JSON.stringify({ saved: true })); } catch { /* none */ }
  }, farm.id, pid, farm.tokens[pid]);
  await page.goto(`http://localhost:${port}/f/${farm.id}?quality=high`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => Boolean(window.__hh?.pid && window.__hh.controller && window.__hh.state), { timeout: 120_000 });
  return page;
}

/** No panel, card or ribbon over the farm (the drip-fed tip cards come back, so this runs before every shot). */
const clean = (page) => page.evaluate(() => {
  window.__hh.ui.panels.closeAll();
  document.querySelectorAll('.unlock-banner, .rosette, .bloom-banner, .banner-more, .toast').forEach((e) => e.remove());
});

/** The light of phase `phase` ('day' | 'dusk' | 'night'), `k` 0..1 into it, winter and clear, whatever the hour is now. */
const light = (page, phase, k) => page.evaluate(async (want, at) => {
  const { phaseAt } = await import('/js/render/daynight.js');
  const h = window.__hh;
  const now = h.serverNow();
  let best = now;
  let off = Infinity;
  for (let t = now; t < now + 40 * 60_000; t += 5000) {
    const p = phaseAt(t);                               // setClock is the sky's own clock (view.setClock)
    if (p.phase === want && Math.abs(p.k - at) < off) { off = Math.abs(p.k - at); best = t; }
  }
  h.view.setSeason('winter');
  h.view.setWeather('sunny');
  h.view.setClock(best);
}, phase, k);

/** The camera over tile (x, z), `dist` away. */
const look = async (page, x, z, dist) => {
  await page.evaluate((tx, tz, d) => {
    const v = window.__hh.view;
    v.focus(tx, tz);
    v.camera.zoom(d / v.camera.get().dist);
  }, x, z, dist);
  await sleep(2600);
};

async function shots(browser) {
  const dataDir = scratchDir('hh-landing-assets-');
  try {
    host = await hostFarm({ port, dataDir });
    const A = await farmer(browser, host, 'p1', null);
    const B = await farmer(browser, host, 'p2', KnownDevices['iPhone 13']);
    await sleep(5000);
    for (const p of [A, B]) {
      await p.addStyleTag({ content: '#banners, .notice, .toast, .tip { visibility: hidden !important; }' });
      await clean(p);
      await light(p, 'day', 0.35);
    }
    const masters = {};
    const shot = async (name, page = A, keepOpen = false, settle = 900) => {
      if (!keepOpen) await clean(page);
      await sleep(settle);
      masters[name] = Buffer.from(await page.screenshot({ type: 'png' }));
      if (KEEP) fs.writeFileSync(path.join(KEEP, `${name}.png`), masters[name]);
      console.error(`shot ${name}`);
    };
    const stand = async (page, x, z) => { await page.evaluate((px, pz) => { window.__hh.avatar.place(px, pz); window.__hh.avatar.flush?.(); }, x, z); };
    const panel = async (page, name, a = {}) => {
      await clean(page);
      await page.evaluate((n, q) => window.__hh.ui.panels.open(n, q), name, a);
      await sleep(2200);
    };

    // 1. the whole farm on a clear winter day
    await stand(A, 24.4, 29.4);
    await stand(B, 26.2, 29.4);
    await look(A, 31, 33.5, 122);
    await sleep(15_000);                               // roofs outside the first view get their snow one after another
    await shot('farm');

    // 2. together, by the Holiday Tree and the snowman: a wave and a heart
    await stand(A, 23.3, 25.4);
    await stand(B, 24.3, 25.4);
    await look(A, 23.9, 26.4, 34);
    await clean(A);
    await B.evaluate(() => window.__hh.controller.emote?.('heart'));
    await A.evaluate(() => window.__hh.controller.emote?.('wave'));
    await shot('together');

    // 3. the Machine Shed; the festival's ladder (README)
    await look(A, 24, 27, 60);
    await panel(A, 'shed');
    await shot('machines', A, true);
    await panel(A, 'event');
    await shot('lights', A, true);

    // 4. the phone: the farm, and Today (README)
    await stand(B, 24.6, 29.5);
    await look(B, 27.4, 32.6, 62);
    await shot('phone-farm', B);
    await panel(B, 'today');
    await shot('phone-today', B, true);

    // 5. after sunset: bulbs, lamps and windows
    await light(A, 'dusk', 0.72);
    await stand(A, 25.2, 27.4);
    await stand(B, 26.1, 27.4);
    await look(A, 26.5, 29.5, 74);
    await shot('dusk');
    await light(A, 'night', 0.4);
    await look(A, 27.5, 31.5, 96);
    await shot('night');
    await light(A, 'day', 0.35);

    // 6. last, for it empties the field: one swipe of the Hand cuts and sows it again behind the finger (the picture
    //    is taken halfway)
    const row = (z) => A.evaluate((rz) => {
      const h = window.__hh;
      return Object.values(h.state.farm.objects).filter((o) => o.def === 'plot' && o.z === rz).sort((a, b) => a.x - b.x)
        .map((o) => { const p = h.view.toScreen(o.x + 0.5, o.z + 0.5, 0.05); return [p.x, p.y]; });
    }, z);
    await stand(A, 23.4, 29.5);
    await stand(B, 33.4, 34.5);
    await look(A, 28.6, 33.6, 52);
    await clean(A);
    const zs = await A.evaluate(() => [...new Set(Object.values(window.__hh.state.farm.objects).filter((o) => o.def === 'plot').map((o) => o.z))].sort((a, b) => a - b));
    const route = [];
    for (const [i, z] of zs.slice(0, 4).entries()) { const r = await row(z); route.push(...(i % 2 ? r.reverse() : r)); }
    const frames = [];
    const t0 = Date.now();
    const frame = async () => {
      if (!HERO) return;
      const at = Date.now() - t0;
      const f = `f${String(frames.length).padStart(3, '0')}.png`;
      fs.writeFileSync(path.join(HERO, f), await A.screenshot({ type: 'png' }));
      frames.push({ f, at });
    };
    await frame();
    await A.mouse.move(...route[0]);
    await A.mouse.down();
    for (let i = 1; i < route.length; i++) {
      const [ax, ay] = route[i - 1];
      const [bx, by] = route[i];
      for (const k of [0.5, 1]) { await A.mouse.move(ax + (bx - ax) * k, ay + (by - ay) * k); await sleep(HERO ? 10 : 45); await frame(); }
      if (i === Math.floor(route.length * 0.62)) await shot('sweep', A, true, 0);              // at once: a finger that rests opens the plot's card
    }
    await A.mouse.up();
    for (let i = 0; i < 16; i++) { await sleep(60); await frame(); }
    if (HERO) fs.writeFileSync(path.join(HERO, 'frames.json'), JSON.stringify(frames));

    // the phone's own picture, framed on the day view
    const frameTab = await browser.newPage();
    await frameTab.setViewport({ width: W, height: H, deviceScaleFactor: DSF });
    await frameTab.setContent(`<!doctype html><html><body style="margin:0;width:${W}px;height:${H}px;overflow:hidden;position:relative;
      background:url(data:image/png;base64,${masters.farm.toString('base64')}) center/cover">
      <div style="position:absolute;inset:0;backdrop-filter:blur(7px);background:rgba(214,230,241,.42)"></div>
      <div style="position:absolute;left:50%;top:50%;width:336px;height:728px;transform:translate(-50%,-50%) rotate(-4deg);border-radius:54px;
        background:#2B2118;padding:12px;box-shadow:0 30px 60px -10px rgba(45,78,108,.6)">
        <img src="data:image/png;base64,${masters['phone-farm'].toString('base64')}" style="display:block;width:100%;height:100%;object-fit:cover;border-radius:43px">
      </div></body></html>`, { waitUntil: 'load' });
    await sleep(300);
    masters.phone = Buffer.from(await frameTab.screenshot({ type: 'png' }));
    if (KEEP) fs.writeFileSync(path.join(KEEP, 'phone.png'), masters.phone);
    for (const f of fs.readdirSync(OUT)) if (/^shot-\d/.test(f)) fs.rmSync(path.join(OUT, f));
    for (const [i, name] of SHOTS.entries()) {
      save(`shot-${i + 1}-${name}.webp`, await webp(frameTab, masters[name], W * DSF, 0.76));
      save(`shot-${i + 1}-${name}_960.webp`, await webp(frameTab, masters[name], 960, 0.74));
    }
    await frameTab.close();
  } finally {
    await host?.stop();
  }
}

let browser;
try {
  browser = await puppeteer.launch(CHROME);
  if (args.only !== 'shots') await logos(browser);
  if (args.only !== 'logo') await shots(browser);
  console.log(JSON.stringify({ ok: true, written }));
} catch (err) {
  console.log(JSON.stringify({ ok: false, error: String(err && err.stack || err), written, server: host?.log().slice(-1200) ?? '' }));
  process.exitCode = 1;
} finally {
  if (browser) await browser.close().catch(() => {});
  await host?.stop();
}
