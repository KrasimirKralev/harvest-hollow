// One spring for everything the hand lets go of (v2, S3): it starts at the finger's place and speed and can be caught.
//   spring({ from, to, velocity = 0, stiffness = 420, damping = 38, onFrame(x, v), onRest() }) -> { stop(), set(to), x, v }
// Units are the caller's (px, px per second). `set(to)` bends a running spring to a new end without a jump. A slow phone
// takes more small steps, never one big one. Without requestAnimationFrame (node) it lands at once.
const STEP = 1 / 240;            // seconds: small enough to stay stable at the stiffest use here
const REST = { x: 0.4, v: 12 };  // px, px/s: nearer and slower than an eye sees

export function spring({ from, to, velocity = 0, stiffness = 420, damping = 38, onFrame, onRest = null,
  raf = globalThis.requestAnimationFrame?.bind(globalThis), caf = globalThis.cancelAnimationFrame?.bind(globalThis) }) {
  let x = from;
  let v = velocity;
  let end = to;
  let id = 0;
  let last = null;
  let over = false;
  const rest = () => { over = true; x = end; v = 0; onFrame?.(x, 0); onRest?.(); };
  const frame = (t) => {
    if (over) return;
    // the first frame moves too (one frame's worth): the hand sees the answer at once
    const dt = last === null ? 1 / 60 : Math.min(0.064, Math.max(0, (t - last) / 1000));
    last = t;
    for (let left = dt; left > 1e-6; left -= STEP) {
      const h = Math.min(STEP, left);
      v += (stiffness * (end - x) - damping * v) * h;
      x += v * h;
    }
    if (Math.abs(end - x) < REST.x && Math.abs(v) < REST.v) { rest(); return; }
    id = raf(frame);
    onFrame?.(x, v);
  };
  if (typeof raf === 'function') id = raf(frame); else rest();
  return {
    stop() { over = true; caf?.(id); },
    set(next) { end = next; if (over) { over = false; last = null; if (typeof raf === 'function') id = raf(frame); else rest(); } },
    get x() { return x; },
    get v() { return v; },
  };
}
