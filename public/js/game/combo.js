// The run of a harvest (v2, moments lane): how many plots one pull has taken so far, and the marks where the hand feels it.
// One set of numbers for the picture (render/fx.js), the sound and the phone's tick (game/feedback.js). Pure.

/** A run is over when nothing was harvested for this long (seconds). */
export const RUN_GAP_S = 1.6;
/** The marks of a run: 95 is a field as big as a farm's first big one. After the last, every 50. */
export const MARKS = Object.freeze([10, 25, 50, 95]);

/** The highest mark that going from `from` to `to` plots passes (0: none). */
export function markPassed(from, to) {
  let best = 0;
  for (const m of MARKS) if (from < m && to >= m) best = m;
  const last = MARKS.at(-1);
  const step = Math.floor((to - last) / 50);
  if (step >= 1 && step > Math.floor((from - last) / 50)) best = last + step * 50;
  return best;
}

/** How grand a mark is: 1 (ten plots) .. 4 (a whole field). */
export const markLevel = (m) => (m >= MARKS[3] ? 4 : m >= MARKS[2] ? 3 : m >= MARKS[1] ? 2 : 1);

/** The combo ring's radius in metres for a run of `n` plots: it grows with the run and stops before it hides the field. */
export const comboRadius = (n) => 1.1 + Math.min(2.2, Math.max(0, n - 5) * 0.045);

// ---- a machine's run (render/machines-view.js draws it, game/feedback.js plays its notes): one clock for both ----------
/** Ms from the tap until the machine reaches its first plot, home, tree or workshop. */
export const MACHINE_LEAD_MS = 550;
/** Ms from the first target to the last: a few are a short errand, a whole farm takes about three and a half seconds. Pure. */
export const machineWorkMs = (id, n) => Math.round(n < 2 ? 0 : id === 'tractor' ? Math.min(3600, 700 + 60 * n) : Math.min(3600, 380 * (n - 1)));
