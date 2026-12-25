// The HUD's drawing beat (v2, S2). One act used to run about fifty store subscribers in its own frame: the tracker ranked
// goals, badges scanned the farm, the dock and the feed re-measured themselves, all before the player saw the plot
// change. Now the world, the coins and the XP draw in the act's frame and everything else waits for the beat: after that
// frame is on the screen, at most 4 times a second, in slices of a few milliseconds, never while a finger is on the farm.
//
//   beat.on({ topics, draw, priority = 2, every = 0, store }) -> off
//       draw(change)   change: { topics: Set, sources: Set, local, welcome }, the union of all changes since the last draw.
//                      A draw may be a generator: the beat may give the frame back at every `yield`.
//       priority 0     in the next frame, also while a finger is down (coins, XP); within a stroke, whose plots come one
//                      a frame, at most every BEAT.strokeMs (each is a new picture of the top bar for the compositor)
//                1     the beat's first slice (what the player looks at after a tap: the dock, the barn)
//                2+    after that, lowest first
//       every          this draw at most once per so many ms (the tracker's ranking: 500)
//       off()          unsubscribe; off.soon() asks for a draw without a store change (a timer, a panel that opened)
//   beat.hold(on, key = 'input')   a gesture runs: only priority 0 draws until every key let go
//   beat.held                      true while something holds
//   beat.flush()                   draw everything that waits, now (tests; the shell before it measures the HUD)
//   beat.watch(canvas)             hold while a pointer is down on the farm (its own safety net: a lost pointerup, a
//                                  blur or a hidden page lets go)
//   beat.attach(store)             the store subscriptions made without a `store` use
//
// A welcome (boot, a reconnect) draws priorities 0 and 1 at once: no old number is ever on the screen. Without
// requestAnimationFrame (node tests) every draw is synchronous, as the subscribers were before.
export const BEAT = Object.freeze({
  gapMs: 250,           // at most 4 beats a second
  sliceMs: 6,           // work per frame, after the paint
  strokeMs: 120,        // the top bar's numbers under a finger that is down
  stuckMs: 6000,        // a finger that has said nothing for this long is not there any more
});

export function createBeat({
  raf = globalThis.requestAnimationFrame?.bind(globalThis),
  timers = globalThis,
  now = () => performance.now(),
  gapMs = BEAT.gapMs,
  sliceMs = BEAT.sliceMs,
} = {}) {
  const subs = new Set();
  const holds = new Set();
  let store = null;
  let frame = false;            // a priority 0 frame is asked for
  let beating = false;          // a beat is on its way or running (between its slices too)
  let wait = null;              // the timer to the next beat
  let rest = null;              // the timer to the next priority 0 frame of a stroke
  let last = -Infinity;         // when the last beat started
  let queue = [];               // the running beat's draws

  const blank = () => ({ topics: new Set(), sources: new Set(), local: false, welcome: false });

  /** One draw (or one step of a generator draw); true when it has more to do. */
  function step(sub) {
    try {
      if (!sub.gen) {
        const change = sub.change ?? blank();
        sub.change = null;
        sub.dirty = false;
        sub.at = now();
        const r = sub.draw(change);
        if (!r || typeof r.next !== 'function') return false;
        sub.gen = r;
      }
      if (sub.gen.next().done) { sub.gen = null; return false; }
      return true;
    } catch (err) {
      sub.gen = null;
      console.error('a HUD draw failed', err);
      return false;
    }
  }
  const whole = (sub) => { while (step(sub)); };

  function drawNow() {
    frame = false;
    const t = now();
    let next = Infinity;
    for (const s of subs) {
      if (!s.dirty || s.priority !== 0) continue;
      const left = holds.size ? s.at + BEAT.strokeMs - t : 0;
      if (left > 0) next = Math.min(next, left); else whole(s);
    }
    if (next === Infinity || rest !== null) return;
    rest = timers.setTimeout(() => { rest = null; askFrame(); }, next);
    rest?.unref?.();
  }
  function askFrame() { if (!frame) { frame = true; raf(drawNow); } }

  function due(t) {
    return [...subs].filter((s) => s.dirty && s.priority > 0 && t - s.at >= s.every).sort((a, b) => a.priority - b.priority);
  }

  /** Ask for the next beat at the earliest time any waiting draw may run. */
  function plan() {
    if (beating || wait !== null || holds.size) return;
    const t = now();
    let at = Infinity;
    for (const s of subs) if (s.dirty && s.priority > 0) at = Math.min(at, Math.max(last + gapMs, s.at + s.every));
    if (at === Infinity) return;
    if (at <= t) { beating = true; afterPaint(begin); return; }
    wait = timers.setTimeout(() => { wait = null; if (!holds.size) { beating = true; afterPaint(begin); } }, at - t);
    wait?.unref?.();
  }
  /** The next frame first (the world shows the act), then this work: never between the act and its picture. */
  function afterPaint(fn) { raf(() => timers.setTimeout(fn, 0)); }

  function begin() {
    if (holds.size) { beating = false; return; }
    last = now();
    queue = due(last);
    slice();
  }
  function slice() {
    const t0 = now();
    while (queue.length) {
      // a finger came down between two slices: the rest waits, a half-done draw starts over (the farm will have changed)
      if (holds.size) {
        for (const s of queue) { s.dirty = true; s.gen = null; }
        queue = [];
        break;
      }
      const s = queue[0];
      if (!subs.has(s) || !step(s)) queue.shift();
      if (queue.length && now() - t0 >= sliceMs) { afterPaint(slice); return; }
    }
    beating = false;
    plan();
  }

  function mark(sub, ch) {
    if (!subs.has(sub)) return;
    const c = sub.change ?? (sub.change = blank());
    if (ch) {
      for (const t of ch.topics ?? []) c.topics.add(t);
      if (ch.source) c.sources.add(ch.source);
      if (ch.source === 'local') c.local = true;
      if (ch.source === 'welcome') c.welcome = true;
    }
    sub.dirty = true;
    if (typeof raf !== 'function' || (ch?.source === 'welcome' && sub.priority <= 1)) { whole(sub); return; }
    if (sub.priority === 0) { if (rest === null) askFrame(); return; }
    plan();
  }

  const wire = (sub, st) => {
    for (const t of sub.topics) {
      const off = t === '*' ? st.on?.('change', (ch) => mark(sub, ch)) : st.subscribe?.(t, (ch) => mark(sub, ch));
      if (typeof off === 'function') sub.offs.push(off);
    }
  };

  function on({ topics = [], draw, priority = 2, every = 0, store: own = null }) {
    const sub = { topics: [...topics], draw, priority, every, at: -Infinity, dirty: false, change: null, gen: null, offs: [], own: Boolean(own) };
    subs.add(sub);
    if (own ?? store) wire(sub, own ?? store);
    const off = () => { subs.delete(sub); for (const f of sub.offs.splice(0)) f(); };
    off.soon = () => mark(sub, null);
    return off;
  }

  function hold(yes, key = 'input') {
    const was = holds.size > 0;
    if (yes) holds.add(key); else holds.delete(key);
    // letting go is a quiet moment: what waited draws right after the lift's own frame
    if (was && !holds.size) {
      if (rest !== null) { timers.clearTimeout(rest); rest = null; askFrame(); }
      last = -Infinity;
      if (wait !== null) { timers.clearTimeout(wait); wait = null; }
      plan();
    }
  }

  function flush() {
    if (wait !== null) { timers.clearTimeout(wait); wait = null; }
    queue = [];
    for (const s of [...subs].sort((a, b) => a.priority - b.priority)) if (s.dirty || s.gen) whole(s);
  }

  /** Hold while a pointer is down on `canvas`. Input's own hold() may come on top: the two keys are counted apart. */
  function watch(canvas, win = globalThis) {
    const down = new Map();                       // pointerId -> when it last said something
    let guard = null;
    const say = () => {
      hold(down.size > 0, 'pointer');
      if (down.size && guard === null) guard = timers.setInterval(sweep, 1000);
      if (!down.size && guard !== null) { timers.clearInterval(guard); guard = null; }
    };
    const sweep = () => { for (const [id, at] of down) if (now() - at > BEAT.stuckMs) down.delete(id); say(); };
    const clear = () => { if (down.size) { down.clear(); say(); } };
    const lift = (e) => { if (down.delete(e.pointerId)) say(); };
    const opt = { capture: true, passive: true };
    win.addEventListener('pointerdown', (e) => {
      if (e.isPrimary) down.clear();              // the first finger of a new touch: no older one can still be down
      if (e.target === canvas) down.set(e.pointerId, now());
      say();
    }, opt);
    win.addEventListener('pointermove', (e) => {
      if (!down.has(e.pointerId)) return;
      if (e.pointerType === 'mouse' && e.buttons === 0) lift(e); else down.set(e.pointerId, now());
    }, opt);
    win.addEventListener('pointerup', lift, opt);
    win.addEventListener('pointercancel', lift, opt);
    win.addEventListener('blur', clear);
    win.document?.addEventListener?.('visibilitychange', clear);
  }

  return {
    on, hold, flush, watch,
    get held() { return holds.size > 0; },
    attach(st) { store = st; for (const s of subs) if (!s.own && !s.offs.length) wire(s, st); },
  };
}

/** The page's one beat (ui/index.js attaches the store and the farm's canvas). */
export const beat = createBeat();
