// The festival of the season, read side (version 2; gameplay audit M6, scope decision 11; content: festivals.js). A leaf
// like powerups.js: content and calendar imports only, so decor.js, avatar.js, state.js and the client can all read it.
// The actions that change it are in actions/event.js. Owned by the season lane.
//
// farm.event = { id, y, n, day, today, frac, got, snow, past, hats }
//   id     the festival that is running on this farm, or null
//   y      the year its window began (Winter Lights 2026 = 15 Dec 2026 to 31 Jan 2027)
//   n      snowflakes the farm has gathered (both farmers), never past the last step of the ladder
//   day    farm day of the newest flake; `today` = { pid: flakes that day } (a new day reads 0: eventView, flakesToday)
//   frac   { pid: farm XP that has not made a whole flake yet }
//   got    { [step]: pid | 'sys' } the steps handed over
//   snow   { n: balls of the snowman so far, at: { pid: farm day of their last ball }, by: [pid per ball] }
//   past   { [festival id]: the last year it closed here }: opens a window once, and puts its decor on sale
//   hats   { [hat id]: 1 } festival hats this farm has won (the wardrobe of both farmers)
//
// Everything is farm time (state.meta.tz): a festival opens at the first midnight of its window and closes at the
// midnight after its last day.
import { CONTENT, FESTIVAL_RULES, AVATAR_LOOKS, levelFromXp, levelRow, eHours } from '../content/index.js';
import { dayOf, localAt, civilOf, dayOfCivil, systemLive, hasPlayer, playerIds } from './coop.js';

const R = FESTIVAL_RULES;

/** The event state of a fresh farm (and, through the backfill, of a save from before version 2). */
export const initialEvent = () => ({ id: null, y: 0, n: 0, day: 0, today: {}, frac: {}, got: {},
  snow: { n: 0, at: {}, by: [] }, past: {}, hats: {} });

/** A festival's row when it plays in this build, else null. */
export function festivalOf(id) {
  const f = typeof id === 'string' ? CONTENT.festivals.get(id) : undefined;
  return f && f.enabled === true && systemLive(f) && systemLive(R) ? f : null;
}

/** The window of festival `f` that began in year `y`: { id, y, from, to } in farm days, both included. */
export function windowIn(f, y) {
  const over = f.last[0] < f.start[0] || (f.last[0] === f.start[0] && f.last[1] < f.start[1]);
  return { id: f.id, y, from: dayOfCivil(y, f.start[0], f.start[1]), to: dayOfCivil(over ? y + 1 : y, f.last[0], f.last[1]) };
}

/** The window of `f` that holds farm day `day`, or null. */
function windowOn(f, day) {
  const { y } = civilOf(day);
  for (const yy of [y, y - 1]) {
    const w = windowIn(f, yy);
    if (day >= w.from && day <= w.to) return w;
  }
  return null;
}

/** The first window of a festival that plays and begins after `day`, or null when none is switched on. */
function windowAfter(day) {
  let best = null;
  for (const f of CONTENT.festivals.values()) {
    if (!festivalOf(f.id)) continue;
    const { y } = civilOf(day);
    for (const yy of [y, y + 1]) {
      const w = windowIn(f, yy);
      if (w.from > day && (!best || w.from < best.from)) best = w;
    }
  }
  return best;
}

export const eventUnlocked = (state) => levelFromXp(state.farm.xp) >= R.unlock;

/** The window that should open now on this farm (its level reached, not held here before), or null. */
export function windowToOpen(state, now) {
  if (!state.farm.event || !eventUnlocked(state)) return null;
  const day = dayOf(state, now);
  const past = state.farm.event.past;
  for (const f of CONTENT.festivals.values()) {
    const w = festivalOf(f.id) ? windowOn(f, day) : null;
    if (w && !(Object.hasOwn(past, w.id) && past[w.id] >= w.y)) return w;
  }
  return null;
}

/** True when the festival the farm holds is over: its last day has passed, or it was switched off. */
export function eventOver(state, now) {
  const ev = state.farm.event;
  if (!ev || ev.id === null) return false;
  const f = festivalOf(ev.id);
  return !f || dayOf(state, now) > windowIn(f, ev.y).to;
}

/** The window running on this farm at `now`, or null (none open, or one waiting for `_event` to close it). */
export function eventOpen(state, now) {
  const ev = state.farm.event;
  if (!ev || ev.id === null) return null;
  const f = festivalOf(ev.id);
  if (!f) return null;
  const w = windowIn(f, ev.y);
  const day = dayOf(state, now);
  return day >= w.from && day <= w.to ? w : null;
}

/** True when `_event` has work: a festival to close, or one to open. */
export const eventDue = (state, now) => Boolean(state.farm.event)
  && (eventOver(state, now) || (state.farm.event.id === null && windowToOpen(state, now) !== null));

/** The next moment `_event` gets work by the clock: this festival's end, or the next one's first midnight. */
export function eventNextAt(state, now) {
  const ev = state.farm.event;
  if (!ev) return Infinity;
  const tz = state.meta.tz;
  if (ev.id !== null) {
    const f = festivalOf(ev.id);
    return f ? localAt(tz, windowIn(f, ev.y).to + 1, 0) : now;
  }
  if (!eventUnlocked(state)) return Infinity;            // a level-up asks again
  const w = windowAfter(dayOf(state, now));
  return w ? localAt(tz, w.from, 0) : Infinity;
}

/** Farm XP that makes one snowflake at the farm's level (E / 160: about 20 flakes in an hour of play). */
export const flakeXp = (state) => Math.max(1, Math.floor(levelRow(levelFromXp(state.farm.xp)).E / R.flakesPerE));

/** Flakes farmer `pid` has gathered on the farm day of `now`. */
export function flakesToday(state, pid, now) {
  const ev = state.farm.event;
  return ev && ev.id !== null && dayOf(state, now) <= ev.day && Object.hasOwn(ev.today, pid) ? ev.today[pid] : 0;
}

/** The flakes the whole ladder asks for: the farm stops counting there. */
export const ladderTop = (f) => f.ladder[f.ladder.length - 1].tickets;

/** Coins the flakes past the last reached step are worth now (paid when the festival closes). */
export function leftoverCoins(state) {
  const ev = state.farm.event;
  const f = ev && CONTENT.festivals.get(ev.id);
  if (!f) return 0;
  let at = 0;
  for (const s of f.ladder) if (s.tickets <= ev.n) at = s.tickets;
  return ev.n > at ? eHours(levelFromXp(state.farm.xp), R.leftoverHoursBp * (ev.n - at)) : 0;
}

/**
 * True when a festival decor piece may be bought for coins on this farm: its prize was handed over in the festival
 * that is running, or the festival has closed here once. The level and the price are buyPrice's.
 */
export function eventSale(state, def) {
  if (!def || def.tier !== 'event') return false;
  const ev = state.farm.event;
  if (!ev) return false;
  if (Object.hasOwn(ev.past, def.event)) return true;
  if (ev.id !== def.event) return false;
  return (CONTENT.festivals.get(ev.id)?.ladder ?? []).some((s) => s.give?.decor === def.id && Object.hasOwn(ev.got, String(s.step)));
}

/** True when farmers of this farm may wear hat `id`: an ordinary hat always, a festival hat once it is won. */
export function hatOpen(state, id) {
  const hat = AVATAR_LOOKS.hats.find((x) => x.id === id);
  return !hat?.event || Boolean(state.farm.event && Object.hasOwn(state.farm.event.hats, id));
}

/**
 * The festival for the UI, or null when none is switched on. `open` is false between festivals: then only `id`, `y`,
 * `unlocked`, `startsAt`, `endsAt` and `past` say something.
 *   { id, y, open, unlocked, startsAt, endsAt, daysLeft (today counts),
 *     n, top, perDay, flakeXp, today: { pid: flakes }, left: { pid: flakes still to gather today },
 *     steps: [{ n, at, prize, give, got: pid | 'sys' | null, reached, claimable }], next: { n, at, left } | null,
 *     claimable, done, leftoverCoins,
 *     snow: { n, parts, by, done, can: { pid: bool } }, past }
 */
export function eventView(state, now) {
  const ev = state.farm.event;
  if (!ev) return null;
  const tz = state.meta.tz;
  const day = dayOf(state, now);
  const w = eventOpen(state, now) ?? windowToOpen(state, now) ?? windowAfter(day);
  if (!w) return null;
  const f = festivalOf(w.id);
  const open = ev.id === w.id && ev.y === w.y && day >= w.from;
  const pids = playerIds(state);
  const per = (fn) => Object.fromEntries(pids.map((p) => [p, fn(p)]));
  const n = open ? ev.n : 0;
  const top = ladderTop(f);
  const steps = f.ladder.map((s) => {
    const got = open && Object.hasOwn(ev.got, String(s.step)) ? ev.got[s.step] : null;
    const reached = n >= s.tickets;
    return { n: s.step, at: s.tickets, prize: s.prize, give: { ...s.give }, got, reached, claimable: reached && got === null };
  });
  const next = steps.find((s) => !s.reached) ?? null;
  const parts = R.snowman.parts;
  const balls = open ? ev.snow.n : 0;
  return {
    id: w.id, y: w.y, open, unlocked: eventUnlocked(state), startsAt: localAt(tz, w.from, 0), endsAt: localAt(tz, w.to + 1, 0),
    daysLeft: Math.max(0, w.to - Math.max(day, w.from) + 1),
    n, top, perDay: R.perDay, flakeXp: flakeXp(state),
    today: per((p) => (open ? flakesToday(state, p, now) : 0)),
    left: per((p) => (open ? Math.min(R.perDay - flakesToday(state, p, now), top - n) : 0)),
    steps, next: next ? { n: next.n, at: next.at, left: next.at - n } : null,
    claimable: steps.filter((s) => s.claimable).length, done: n >= top,
    leftoverCoins: open ? leftoverCoins(state) : 0,
    snow: { n: balls, parts, by: open ? [...ev.snow.by] : [], done: balls >= parts,
      can: per((p) => open && snowCode(state, p, now) === null) },
    past: { ...ev.past },
  };
}

/** Why farmer `pid` cannot add a ball to the snowman now: null, 'CLOSED', 'DONE' (it stands) or 'TODAY' (one a day). */
export function snowCode(state, pid, now) {
  if (!eventOpen(state, now) || !hasPlayer(state, pid)) return 'CLOSED';
  const s = state.farm.event.snow;
  if (s.n >= R.snowman.parts) return 'DONE';
  return Object.hasOwn(s.at, pid) && s.at[pid] >= dayOf(state, now) ? 'TODAY' : null;
}

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isCount = (n) => Number.isSafeInteger(n) && n >= 0;
const KEYS = Object.keys(initialEvent());

/** validateState's check of farm.event (a save from before version 2 has none: the backfill adds it). */
export function eventOk(ev, isPid) {
  if (ev === undefined) return true;
  if (!isObj(ev) || Object.keys(ev).length !== KEYS.length || !KEYS.every((k) => Object.hasOwn(ev, k))) return false;
  const byPid = (o) => isObj(o) && Object.entries(o).every(([k, v]) => isPid(k) && isCount(v));
  const f = ev.id === null ? null : CONTENT.festivals.get(ev.id);
  if (ev.id !== null && !f?.ladder) return false;
  if (![ev.y, ev.n, ev.day].every(isCount) || !byPid(ev.today) || !byPid(ev.frac)) return false;
  if (!isObj(ev.got) || !Object.entries(ev.got).every(([k, v]) => (v === 'sys' || isPid(v))
    && Boolean(f?.ladder.some((s) => String(s.step) === k && s.tickets <= ev.n)))) return false;
  if (!isObj(ev.snow) || !isCount(ev.snow.n) || ev.snow.n > R.snowman.parts || !byPid(ev.snow.at)
    || !Array.isArray(ev.snow.by) || ev.snow.by.length !== ev.snow.n || !ev.snow.by.every(isPid)
    || Object.keys(ev.snow).length !== 3) return false;
  if (!isObj(ev.past) || !Object.entries(ev.past).every(([k, v]) => CONTENT.festivals.has(k) && isCount(v))) return false;
  return isObj(ev.hats) && Object.entries(ev.hats).every(([k, v]) => v === 1
    && AVATAR_LOOKS.hats.some((h) => h.id === k && h.event));
}
