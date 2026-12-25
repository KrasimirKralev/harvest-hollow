// Whose turn it is to unpack a model (v2 S5.5, S5.6; load lane). Unpacking a file (glTF parse, meshopt, the canonical
// geometry) takes a few milliseconds on a desktop and tens on a phone; a farm needs ~60 of them, and all at once they held
// the boot's painting up and then swallowed the first taps. While the boot is paced:
//   - the files the first view cannot do without (firstTurns) are unpacked the moment they arrive;
//   - every other file waits for an idle slice, one file per slice, in the order given (nearest the farmer first);
//     what the player's own doing asks for once the painting is gone goes ahead of that backlog.
// Nothing is paced before paceTurns(true) (tests, tools, other pages) or once the backlog is done: a turn comes at once.
// Owned by the load lane.
//
//   paceTurns(on)            start pacing (the boot, under its painting) or stop (whoever waits goes at once)
//   firstTurns(files, rest?) these files wait for nothing; `rest`: the order of the others
//   lifted()                 the painting is gone: a slice is given within SLICE_MS even when the page is busy
//   turnFor(file) -> turn    asked when the file is; turn() -> Promise, resolves when it may be unpacked
//   turnsWaiting() -> number
/** After the lift, the longest a waiting file is held back by a busy page before it gets its slice anyway. */
export const SLICE_MS = 60;

let paced = false;
let up = false;                  // the painting is gone
let first = new Set();
let order = new Map();           // file -> its place among the rest
const waiting = [];              // [{ file, late, go }]
let booked = false;

const idle = (fn) => {
  if (typeof requestIdleCallback === 'function') requestIdleCallback(fn, up ? { timeout: SLICE_MS } : undefined);
  else setTimeout(fn, 24);       // Safari: a frame and a half apart
};

const rank = (w) => (w.late ? -1 : order.get(w.file) ?? 1e9);
function next() {
  booked = false;
  if (!waiting.length) return;
  waiting.sort((a, b) => rank(a) - rank(b));
  waiting.shift().go();
  book();
}
function book() {
  if (booked || !waiting.length) return;
  booked = true;
  idle(next);
}

export function paceTurns(on) {
  paced = Boolean(on);
  if (!paced) for (const w of waiting.splice(0)) w.go();
}

export function firstTurns(files, rest = []) {
  first = new Set(files);
  order = new Map(rest.map((f, i) => [f, i]));
  for (let i = waiting.length - 1; i >= 0; i--) if (first.has(waiting[i].file)) waiting.splice(i, 1)[0].go();
}

export function lifted() {
  up = true;
  booked = false;                // the slice booked under the painting may be a long way off: a new one, with its limit
  book();
}

export function turnFor(file) {
  const late = up;
  return () => {
    if (!paced || first.has(file)) return Promise.resolve();
    return new Promise((go) => { waiting.push({ file, late, go }); book(); });
  };
}

export const turnsWaiting = () => waiting.length;
