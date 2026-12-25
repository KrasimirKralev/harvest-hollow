// The merchant's wagon, read side (version 2, mechanic M7; content WAGON; the action is in actions/wagon.js). A leaf like
// event-view.js: state.js and the client read it. Owned by the season lane.
//
// The deal of a farm day is a pure function of the farm's seed and the day: both screens, a restarted server and the
// next morning's boot agree, and nothing is stored but who bought.
//
// farm.wagon = { got: { [farm day]: { [pid]: true } } }   only the days still on the wagon
import { WAGON, isLive, eHours, levelFromXp } from '../content/index.js';
import { dayOf, playerIds } from './coop.js';
import { roll } from './rng.js';

const KINDS = WAGON.deals;

export const initialWagon = () => ({ got: {} });

export const wagonUnlocked = (state) => Boolean(state.farm.wagon) && isLive(WAGON)
  && levelFromXp(state.farm.xp) >= WAGON.unlock;

/** The deal of farm day `day`: { id, give } with one decor piece or coat picked. Pure. */
export function dealOf(state, day) {
  const seed = state.meta.farmSeed;
  const n = KINDS.length;
  const round = Math.floor(day / n);
  // the round's order of the kinds: a seeded shuffle, so four days bring all four
  const order = KINDS.map((k, i) => [roll(seed, 'wagon', round, i), k]).sort((a, b) => a[0] - b[0]);
  const kind = order[day - round * n][1];
  // one of a list goes by turns from a seeded start: a piece comes back only after all the others
  const turn = (list, key) => list[(Math.floor(roll(seed, 'wagon', key) * list.length) + round) % list.length];
  const g = kind.give;
  const give = g.decor ? { decor: turn(g.decor, 'decor') } : g.coat ? { coat: turn(g.coat, 'coat') } : g;
  return { id: kind.id, give };
}

/** What a deal of kind `id` costs at the farm's level now. */
const priceOf = (state, id) => eHours(levelFromXp(state.farm.xp), KINDS.find((k) => k.id === id).priceBp);

/**
 * The deals on the wagon now, today's first: [{ day, today, daysLeft (today counts), id, give, coins,
 * got: { [pid]: boolean } }]; [] below the level. Pure: the panel and the wagon's sign read it.
 */
export function wagonDeals(state, now) {
  if (!wagonUnlocked(state)) return [];
  const day = dayOf(state, now);
  const out = [];
  for (let k = 0; k < WAGON.days; k++) {
    const d = day - k;
    const deal = dealOf(state, d);
    const got = Object.hasOwn(state.farm.wagon.got, String(d)) ? state.farm.wagon.got[String(d)] : {};
    out.push({ day: d, today: k === 0, daysLeft: WAGON.days - k, ...deal, coins: priceOf(state, deal.id),
      got: Object.fromEntries(playerIds(state).map((pid) => [pid, got[pid] === true])) });
  }
  return out;
}

/** Is farm.wagon sound (validateState)? A save from before version 2 has none until the backfill. */
export function wagonOk(w, isPid) {
  if (w === undefined) return true;
  if (!w || typeof w !== 'object' || Object.keys(w).join() !== 'got' || !w.got || typeof w.got !== 'object') return false;
  const days = Object.entries(w.got);
  return days.length <= WAGON.days + 1 && days.every(([d, who]) => /^\d{1,6}$/.test(d) && who && typeof who === 'object'
    && Object.entries(who).every(([pid, v]) => isPid(pid) && v === true));
}
