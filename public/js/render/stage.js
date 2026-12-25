// The stage between what the rules did and what the eye sees (v2, moments lane). The rules answer at once; the show may
// take its time. Three things wait here, so that no task that acts also draws:
//   changes   view.sync() only notes the changed ids; the next frame reads them all once (a stroke's act and the server's
//             answer to the one before used to re-read the farm twice in a frame)
//   events    view.fx.play() only queues; the next frame plays them, whole acts at a time: an act's closing event ('swept',
//             'machineRun', …) comes last and says how its plots are shown
//   holds     a held object keeps the look it has until its moment: the tractor's plots change as it drives over them, and
//             in "Bring it all in" as the view flies past. The state is right from the first moment; only the picture waits
// Pure: no three.js, no DOM (tests: test/v2-moments.stage.test.js). Times are ms of the page's clock.

/** The events that close an act: what came before them (same farmer, same task) is theirs. */
export const CLOSERS = new Set(['swept', 'machineRun', 'wateredAll', 'farmhandDone']);
/** Events older than this when a frame comes at last (the page was hidden) are not played: their moment is over. */
export const STALE_MS = 2500;

/**
 * The queue as acts, in order: [{ head, meta, by, local, items: [[ev, meta]] }]. `head` is the closing event (null: the act
 * had none). Another farmer's event, or a prediction next to a confirmed one, starts a new act. Pure.
 */
export function actsOf(list) {
  const out = [];
  let cur = null;
  for (const [ev, meta] of list) {
    // what the farm itself adds to a farmer's act (the first act of a season: a page in the Memory Book) is part of it
    const by = (ev.by === 'sys' ? meta.by : null) ?? ev.by ?? meta.by ?? null;
    const local = meta.local === true;
    if (!cur || cur.local !== local || (by !== null && cur.by !== null && cur.by !== by)) out.push(cur = { head: null, meta, by, local, items: [] });
    if (cur.by === null) cur.by = by;
    if (CLOSERS.has(ev.e)) { cur.head = ev; cur.meta = meta; cur = null; } else cur.items.push([ev, meta]);
  }
  return out;
}

/** When each of `n` things of one act shows, ms after its start: `step` apart, the whole run never longer than `cap`. Pure. */
export const spread = (n, step = 30, cap = 900) => (n < 2 ? 0 : Math.min(step, cap / (n - 1)));

/** The light of a new level runs over the ground at this speed (m/s) out to `far` metres; what is further off follows it. */
export const WAVE = Object.freeze({ speed: 27, far: 40, star: 800 });
/** When the light reaches each of `list` ([{ id, x, z }] metres) from `from`: [[item, ms, near]] in that order. Pure. */
export function rollOut(list, from, { speed = WAVE.speed, far = WAVE.far } = {}) {
  let late = 0;
  return list.map((p) => [p, Math.hypot(p.x - from.x, p.z - from.z)]).sort((a, b) => a[1] - b[1])
    .map(([p, d]) => (d <= far ? [p, (d / speed) * 1000, true] : [p, (far / speed) * 1000 + 12 * ++late, false]));
}

export function createStage({ now = () => performance.now() } = {}) {
  let events = [];
  let ids = new Set();
  let topics = new Set();
  let noted = false;
  const holds = new Map();                      // id -> when it may show
  let line = [];                                // [{ at, fn }] sorted by at
  return {
    get waiting() { return noted || events.length > 0; },
    get holding() { return holds.size; },
    get running() { return line.length > 0 || holds.size > 0; },
    /** These ids and topics changed: read them with the next frame. */
    note(list, tops) {
      noted = true;
      for (const id of list ?? []) ids.add(id);
      for (const k of tops ?? []) topics.add(k);
    },
    /** What changed since the last frame ({ ids, topics }), or null. */
    changes() {
      if (!noted) return null;
      const c = { ids, topics };
      ids = new Set(); topics = new Set(); noted = false;
      return c;
    },
    push(ev, meta = {}) { events.push([ev, meta, now()]); },
    /** The acts queued since the last frame. */
    acts() {
      if (!events.length) return [];
      const t = now();
      const list = events.filter((x) => t - x[2] <= STALE_MS);
      events = [];
      return actsOf(list);
    },
    /** `id` keeps its look until `at`. A later hold never shortens an earlier one. */
    hold(id, at) { holds.set(id, Math.max(at, holds.get(id) ?? 0)); },
    held: (id) => holds.has(id),
    /** This one shows now (a finger is on it). True when it was held. */
    free: (id) => holds.delete(id),
    /** Run `fn` in the first frame at or after `at`. */
    at(at, fn) {
      let i = line.length;
      while (i > 0 && line[i - 1].at > at) i--;
      line.splice(i, 0, { at, fn });
    },
    /** The ids whose moment has come (they are free from now on), the first `max` of them: the rest are still held. */
    due(t = now(), max = Infinity) {
      if (!holds.size) return null;
      let out = null;
      for (const [id, at] of holds) if (at <= t && (out ??= []).push(id) >= max) break;
      if (out) for (const id of out) holds.delete(id);
      return out;
    },
    /** What the timeline has for `t`: run it, at most `max` steps a frame (a slow phone never pays for all of it at once). */
    step(t = now(), max = 24) {
      let n = 0;
      while (line.length && line[0].at <= t && n < max) {
        const { fn } = line.shift();
        n++;
        try { fn(); } catch (err) { console.error('stage step failed', err); }
      }
      return n;
    },
    /** The show is over (a tap skipped it, the farm was read anew): every hold is due, the timeline is dropped. */
    finish() {
      const out = [...holds.keys()];
      holds.clear();
      line = [];
      return out;
    },
    stats: () => ({ events: events.length, holds: holds.size, line: line.length }),
  };
}
