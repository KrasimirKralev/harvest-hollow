// One press does one thing (version 2, QA r1 O-1, O-3, O-7, T-1). A sheet draws itself again under the finger that
// pressed it, so the second tap of a double tap met another button in the same place: Tidy up's next list, the next
// tier of a machine at five times the price, "Look" where "Roll it" had been.
//
//   createTwin({ ms }) -> { blocks(press), done(at) }      which press is such a twin. Pure.
//       press = { x, y, text, key, step, ts, now }          step: a button that pays for the next step of something
//   attachTwin(root = document) -> off()                    stops the click of a twin before any button hears it
//
// A press is a twin when the finger came down less than `ms` after the press before it was DONE (drawn), in the same place,
// and the button now says something else, or it is a step nobody buys twice in one breath (STEPS). Pressing "Make" five
// times in a row says the same word five times and is left alone. The press before it may be the farm's own (the dock's
// Market: the sheet that opens puts a "Buy" under the finger); what is held back always stands in a sheet or a question.
export const TWIN = Object.freeze({ ms: 700, px: 32, trustMs: 10_000 });

/** Payments that go one step further each time: the same words can stand on the next step ("Pay 10%"). */
export const STEPS = new Set(['buyMachine', 'upgradeBarn', 'upgradeHome', 'upgradeSlot', 'townFund', 'upgradeObject', 'masterwork', 'eventSnow']);

export function createTwin({ ms = TWIN.ms, px = TWIN.px } = {}) {
  let last = null;
  return {
    blocks({ x, y, text, key = null, step = false, ts, now, keys = false }) {
      // the event's own time says when the finger came down; one from another clock is not believed (game/touch.js)
      const at = ts <= now && now - ts < TWIN.trustMs ? ts : now;
      const near = last && (keys || last.keys ? key !== null && key === last.key : Math.hypot(x - last.x, y - last.y) <= px);
      const twinOf = Boolean(near && at < last.at + ms && (text !== last.text || (step && key === last.key)));
      if (!twinOf) last = { x, y, text, key, keys, at: now };
      return twinOf;
    },
    /** The press was handled and its sheet drawn at `at`: from here the player can read what the button says now. */
    done(at) { if (last) last.at = at; },
  };
}

const PRESSED = 'button, [role="button"], [role="switch"], [role="tab"], a[href]';
/** Only what stands in a sheet or a question is held back: the farm's own chips (hook the fish) answer every tap. */
const SHEET = '.hh-panel, [role="dialog"]';

export function attachTwin(root = globalThis.document, { now = () => performance.now(), later = (fn) => setTimeout(fn, 0) } = {}) {
  const twin = createTwin();
  const onClick = (e) => {
    const el = e.target?.closest?.(PRESSED);
    if (!el || e.isTrusted === false) return;             // a script's own click() is not a finger
    const press = { x: e.clientX ?? 0, y: e.clientY ?? 0, text: el.textContent ?? '', key: el.dataset?.key ?? null, step: STEPS.has(el.dataset?.does),
      ts: Number.isFinite(e.timeStamp) ? e.timeStamp : now(), now: now(), keys: e.detail === 0 };
    if (twin.blocks(press) && el.closest(SHEET)) { e.preventDefault(); e.stopPropagation(); return; }
    later(() => twin.done(now()));
  };
  root.addEventListener('click', onClick, true);
  return () => root.removeEventListener('click', onClick, true);
}
