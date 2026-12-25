// S10 (v2, input lane): the thing under a finger gives the moment it is touched, before anything is decided about the
// touch: 50 ms down, held while the finger stays, 240 ms back with a small overshoot. A quick tap still goes all the way
// down first. One per view (objects-view, animals-view); the facade's view.press(id | null) drives both.
export const PRESS = Object.freeze({ downS: 0.05, upS: 0.24, over: 1.4, deep: 0.1, metres: 0.36, wide: 0.45, plotIn: 0.07, cropDeep: 0.18 });

/** How far down (1 = all the way, 0 = at rest, a little below 0 = the overshoot) `t` seconds after letting go. Pure. */
export function pressUp(t, springy = true) {
  const x = Math.min(1, Math.max(0, t / PRESS.upS)) - 1;
  const s = springy ? PRESS.over : 0;
  return x >= 0 ? 0 : -(x * x * ((s + 1) * x + s));
}

export function createPressFeel() {
  const all = new Map();                         // id -> { held, k, full, up }
  let held = null;
  return {
    get size() { return all.size; },
    /** This id is under the finger now (null: none); the one before springs back. */
    press(id) {
      const next = id ?? null;
      if (next === held) return;
      const was = held !== null ? all.get(held) : null;
      if (was) was.held = false;
      held = next;
      if (next !== null) all.set(next, { held: true, k: Math.max(0, all.get(next)?.k ?? 0), full: false, up: 0 });
    },
    k(id) { return all.get(id)?.k ?? 0; },
    /** Advance by dt seconds: fn(id, k) for every one that moved, k = 0 exactly once at its end. Returns whether any did. */
    step(dt, fn, motion = 'full') {
      let any = false;
      for (const [id, p] of all) {
        if (!p.full) {
          p.k = motion === 'still' ? 0 : Math.min(1, p.k + dt / PRESS.downS);
          if (p.k >= 1 || motion === 'still') p.full = true;
        } else if (p.held) continue;
        else {
          p.up += dt;
          p.k = motion === 'still' ? 0 : pressUp(p.up, motion === 'full');
          if (p.k === 0 && (p.up >= PRESS.upS || motion === 'still')) all.delete(id);
        }
        fn(id, p.k);
        any = true;
      }
      return any;
    },
  };
}
