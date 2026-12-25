// Version 2 (R6, R7; scope decision 6): the look INSIDE the High tier. A phone boots High at 1.5 pixels with a 1024
// shadow map (renderer.js PROFILES) and steps up, first to a 2048 map, then to 2.0 pixels, once it has PROVED it can:
// a few seconds of real play with steady frames. When frames are missed for real it gives the pixels back first, then
// the shadow map, then the grass; only below that does the auto tier (renderer.js createAutoTier) leave High.
//
// It decides from frame pacing alone (iPhones have no GPU timer); where there is a timer, its numbers may only make it
// more careful. It never flaps: a step that failed is not tried again this session, and two sessions that failed it
// keep it from being tried for two weeks. Nothing changes under a moving finger: a change waits for the farm to rest
// (the caller applies it together with the resting shadow redraw), but for the pixels when frames were bad for seconds.
//
// What is NOT evidence: a 30 Hz display (an iPhone in Low Power Mode asks for frames only 30 times a second whatever we
// draw: `raf`), frames our own scripts made late (`cpu`: fewer pixels would not help), single hitches, and the first
// seconds after the curtain.
//
//   LADDERS[kind] -> { boot, steps: [{ pixelRatio?, shadowMap?, shadowRadius?, grass }] }    lowest look first
//   createLookLadder({ kind, memory?, forced? }) -> ladder          pure (tested)
//     ladder.frame({ ms, cpu, gpu }, t)   one interactive frame: the interval since the last one, our script time in it,
//                                         the newest GPU time (NaN without a timer)
//     ladder.raf(ms)                      one display interval with nothing drawn before it (the display's own rate)
//     ladder.take({ rest, t }) -> step index | null     the change to apply now, if any (then ladder.step is it)
//     ladder.spent -> bool                nothing left to give: the auto tier may act
//     ladder.settled(t)                   call now and then: remembers a step held long enough
//   ladder.display -> ms between the display's own frames, or null (not seen yet)
//   createPace() -> pace            pure (tested): how often to draw, from what a frame really costs (S9)
//     pace.feed({ gpu, cpu })            one drawn frame: GPU ms (NaN without a timer) and our script ms
//     pace.rates({ sinceInput, display, proved, eco }) -> { interactive, ambient, calm }   frames per second
//   loadLook() / saveLook(m)              localStorage 'hh.look.1': { up, upN, fail, failN, at }
export const LADDERS = Object.freeze({
  phone: Object.freeze({ boot: 1, steps: Object.freeze([
    Object.freeze({ grass: false }),
    Object.freeze({ grass: true }),
    Object.freeze({ grass: true, shadowMap: 2048, shadowRadius: 3 }),
    Object.freeze({ grass: true, shadowMap: 2048, shadowRadius: 3, pixelRatio: 2 }),
  ]) }),
  tablet: Object.freeze({ boot: 2, steps: Object.freeze([
    Object.freeze({ grass: false, pixelRatio: 1.5 }),
    Object.freeze({ grass: true, pixelRatio: 1.5 }),
    Object.freeze({ grass: true }),
    Object.freeze({ grass: true, shadowMap: 2048, shadowRadius: 3 }),
  ]) }),
  // a desktop's High is fixed by its own rules (renderer.js QUALITY); it only gives up the grass before the tier
  desktop: Object.freeze({ boot: 1, steps: Object.freeze([Object.freeze({ grass: false }), Object.freeze({ grass: true })]) }),
});

export const LOOK_RULES = Object.freeze({
  window: 60,            // interactive frames looked at together (a second)
  goodMean: 18, goodP95: 27,          // ms: a steady 60 (or a 90 Hz screen's 11 / 22 beat)
  badMean: 21,                        // ms: more than one frame in four missed
  climbS: 4, dropS: 1.5, forceS: 4,   // seconds of steady play to step up; of missed frames to step down; to do it mid-move
  warmS: 3,                           // s after the start with no verdict (textures and programs still arrive)
  cpuMs: 10,                          // ms of our own script per frame that explains a miss
  gpuClimb: 7, gpuTight: 12,          // ms GPU p90: too much to step up; enough to believe a miss is the GPU's
  slowDisplayMs: 28,                  // ms between display frames: a 30 Hz display
  probeS: 15,                         // s after a step up in which a miss counts against the step, whatever our scripts took
  proveS: 20,                         // s held steady: the step is remembered
  sessions: 2, forgetMs: 14 * 86_400_000,
});
const KEY = 'hh.look.1';

const mean = (l) => l.reduce((a, b) => a + b, 0) / l.length;
const quant = (l, p) => { const s = [...l].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor(s.length * p))]; };

export function loadLook(now = Date.now()) {
  try {
    const m = JSON.parse(localStorage.getItem(KEY) || 'null');
    if (!m || typeof m !== 'object') return null;
    const n = (v) => (Number.isInteger(v) && v >= 0 && v < 100 ? v : 0);
    const fresh = Number.isFinite(m.at) && now - m.at >= 0 && now - m.at < LOOK_RULES.forgetMs;
    return { up: n(m.up), upN: n(m.upN), fail: fresh ? n(m.fail) : 0, failN: fresh ? n(m.failN) : 0, at: Number.isFinite(m.at) ? m.at : now };
  } catch { return null; }
}
export function saveLook(m) { try { localStorage.setItem(KEY, JSON.stringify(m)); } catch { /* storage blocked: nothing remembered */ } }

export function createLookLadder({ kind = 'phone', memory = null, forced = null, save = () => {}, now = () => 0 } = {}) {
  const R = LOOK_RULES;
  const L = LADDERS[kind] || LADDERS.desktop;
  const top = L.steps.length - 1;
  const mem = { up: 0, upN: 0, fail: 0, failN: 0, at: 0, ...(memory || {}) };
  const clamp = (i) => Math.max(0, Math.min(top, i | 0));
  // a step two earlier sessions held is where this one starts; a step two sessions failed is out of reach
  let ceiling = mem.failN >= R.sessions && mem.fail > L.boot ? mem.fail - 1 : top;
  let step = forced !== null ? clamp(forced) : mem.upN >= R.sessions && mem.up > L.boot ? Math.min(clamp(mem.up), ceiling) : L.boot;
  const iv = [];
  const cpu = [];
  const gpu = [];
  const beat = [];                 // display intervals with nothing drawn before them
  let seen = 0;                    // s of interactive frames so far
  let good = 0; let bad = 0; let held = 0;
  let probe = 0;                   // s left of the trial of a step just climbed
  let want = null;                 // the step waiting for the farm to rest
  let noted = false; let failedOnce = false;
  let last = 'boot';
  const slowDisplay = () => beat.length >= 8 && quant(beat, 0.5) >= R.slowDisplayMs;
  const reset = () => { iv.length = 0; cpu.length = 0; gpu.length = 0; good = 0; bad = 0; held = 0; };
  const push = (l, v, n) => { l.push(v); if (l.length > n) l.shift(); };
  return {
    get step() { return step; },
    get knobs() { return L.steps[step]; },
    get top() { return top; },
    get spent() { return step === 0; },
    get pending() { return want; },
    get why() { return last; },
    get display() { return beat.length >= 8 ? quant(beat, 0.5) : null; },
    raf(ms) { if (ms > 4 && ms < 60) push(beat, ms, 24); },
    frame({ ms, cpu: c = NaN, gpu: g = NaN }) {
      if (forced !== null || !(ms > 0) || ms > 120) return;         // a gap is not a frame
      const s = ms / 1000;
      seen += s;
      if (seen < R.warmS) return;
      push(iv, ms, R.window);
      if (Number.isFinite(c)) push(cpu, c, R.window);
      if (Number.isFinite(g)) push(gpu, g, R.window);
      if (iv.length < R.window / 2) return;
      probe = Math.max(0, probe - s);
      const m = mean(iv);
      const p90 = gpu.length >= 8 ? quant(gpu, 0.9) : NaN;
      if (slowDisplay()) { good = 0; bad = 0; held = 0; want = null; last = 'slow-display'; return; }
      if (m > R.badMean) {
        good = 0; held = 0;
        if (want !== null && want > step) want = null;
        // our scripts are the slow part (but right after a step up it is the step: a browser may make the page wait for
        // the GPU inside our own calls)
        const ours = probe === 0 && cpu.length >= 8 && quant(cpu, 0.5) > R.cpuMs;
        const notGpu = Number.isFinite(p90) && p90 < R.gpuTight;                       // and here the GPU says so itself
        if (ours || notGpu) { bad = 0; last = ours ? 'busy-scripts' : 'not-gpu'; return; }
        bad += s;
        if (bad >= R.dropS && step > 0) { want = step - 1; last = 'missed-frames'; }
      } else if (m <= R.goodMean && quant(iv, 0.95) <= R.goodP95) {
        bad = 0;
        if (want !== null && want < step) want = null;               // it caught itself before anything was changed
        good += s; held += s;
        const room = !Number.isFinite(p90) || p90 < R.gpuClimb;
        if (good >= R.climbS && step < ceiling && room) { want = step + 1; last = 'steady'; }
      } else { good = Math.max(0, good - s); bad = Math.max(0, bad - s); }
    },
    take({ rest = true } = {}) {
      if (want === null || want === step) return null;
      // mid-move only the pixels may change: a new shadow map needs its redraw, which waits for the rest on phones
      const pixelsOnly = L.steps[want].shadowMap === L.steps[step].shadowMap && L.steps[want].grass === L.steps[step].grass;
      if (!rest && !(pixelsOnly && want < step && bad >= R.forceS)) return null;
      if (want < step) {
        ceiling = Math.min(ceiling, step - 1);                       // never again this session
        if (step > L.boot && !failedOnce) {
          failedOnce = true;
          const same = mem.fail === step;
          Object.assign(mem, { fail: step, failN: same ? mem.failN + 1 : 1, at: now() });
          if (mem.up >= step) { mem.up = 0; mem.upN = 0; }
          save({ ...mem });
        }
      }
      probe = want > step ? R.probeS : 0;
      step = want;
      want = null;
      reset();
      return step;
    },
    /** A step above the boot look held steady for proveS counts once per session; two sessions start there. */
    settled() {
      if (forced !== null || noted || failedOnce || step <= L.boot || held < R.proveS) return false;
      if (step < ceiling) return false;
      noted = true;
      const same = mem.up === step;
      Object.assign(mem, { up: step, upN: Math.min(9, same ? mem.upN + 1 : 1), at: mem.failN ? mem.at : now() });
      if (mem.fail <= step) { mem.fail = 0; mem.failN = 0; }
      save({ ...mem });
      return true;
    },
    /** The tier left High and came back (or a context was lost): the same step, a clean window. */
    restart() { reset(); seen = 0; want = null; },
    stats() { return { step, top, ceiling, want, why: last, good: +good.toFixed(1), bad: +bad.toFixed(1), held: +held.toFixed(1), mean: iv.length ? +mean(iv).toFixed(1) : null, display: beat.length ? +quant(beat, 0.5).toFixed(1) : null }; },
  };
}

// S9 (version 2): two seconds after the last touch the farm fell from 60 frames a second to 12, and eyes read that as "the
// game got slow". The cap is there for heat and battery, so the rate goes by what a frame costs. Cheap frames keep sway
// at 30 and a walking partner at 60 while somebody plays; frames that fit a 60 Hz beat with room to spare (or, without a
// GPU timer, a phone that proved the top look) keep 20 and 30; dear ones the old 12 and 20. All in steps a 60 Hz display
// shows evenly, back to the old rates 30 s after the last touch. A cheap frame also follows a 90 or 120 Hz display while
// a finger is down (60 on a 90 Hz screen alternates one and two display frames, which shows).
export const PACE = Object.freeze({ cheap: { gpu: 4, cpu: 5 }, fine: { gpu: 8, cpu: 9 }, stay: 1.4, fastDisplayMs: 14, ambient: 20, calm: 12 });
export function createPace() {
  let gpu = NaN; let cpu = NaN; let level = 0;                      // 0 dear, 1 fine, 2 cheap
  const ema = (a, b, k) => (Number.isFinite(a) ? a + (b - a) * k : b);
  // in under a line, out only well over it: a scene near the line never switches back and forth
  const under = (L, k) => gpu < L.gpu * k && !(cpu > L.cpu * k);
  return {
    feed({ gpu: g = NaN, cpu: c = NaN } = {}) {
      if (Number.isFinite(g)) gpu = ema(gpu, Math.min(g, 40), 0.06);
      if (Number.isFinite(c)) cpu = ema(cpu, Math.min(c, 40), 0.06);
      if (!Number.isFinite(gpu)) return;
      level = under(PACE.cheap, level === 2 ? PACE.stay : 1) ? 2 : under(PACE.fine, level >= 1 ? PACE.stay : 1) ? 1 : 0;
    },
    rates({ sinceInput = Infinity, display = null, proved = false, eco = false } = {}) {
      const s = sinceInput / 1000;
      const rest = { interactive: 60, ambient: PACE.ambient, calm: PACE.calm };
      const l = eco ? 0 : Number.isFinite(gpu) ? level : proved && cpu < PACE.fine.cpu ? 1 : 0;
      if (l === 0) return rest;
      if (l === 2 && display !== null && display < PACE.fastDisplayMs) rest.interactive = Math.min(120, Math.round(1000 / display));
      if (s >= 30) return rest;
      const [ambient, calm] = l === 2 ? (s < 12 ? [60, 30] : s < 21 ? [30, 20] : [20, 15]) : (s < 21 ? [30, 20] : [20, 15]);
      return { ...rest, ambient, calm };
    },
    stats() { return { level, gpu: Number.isFinite(gpu) ? +gpu.toFixed(2) : null, cpu: Number.isFinite(cpu) ? +cpu.toFixed(2) : null }; },
  };
}
