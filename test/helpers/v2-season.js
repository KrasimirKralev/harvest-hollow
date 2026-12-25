// Test helpers for version 2's season lane (Winter Lights, golden soil, the merchant's wagon): the player actions it
// added and the fuzzer's arguments for them (test/invariants.v2-season.test.js runs them mixed with the common chores).
import { sortedKeys } from '../../shared/rules/order.js';
import { dayOf, dayOfCivil, localAt } from '../../shared/rules/coop.js';

export const TZ = 'Europe/Sofia';
/** Farm-local `hour` of a civil date, in ms. */
export const at = (y, m, d, hour = 12, tz = TZ) => localAt(tz, dayOfCivil(y, m, d), hour);

export const SEASON_FUZZED = Object.freeze(['eventPrize', 'eventSnow', 'enrichSoil', 'wagonBuy']);

/** Random args for one of them on state `s` (rnd: a seeded generator). */
export function seasonArgs(type, rnd, s, now) {
  switch (type) {
    case 'eventPrize': return { n: 1 + Math.floor(rnd() * 9) };
    case 'eventSnow': return {};
    case 'wagonBuy': return { day: dayOf(s, now) - Math.floor(rnd() * 5) + 1, ...(rnd() < 0.7 ? { confirm: ['BIG_SPEND'] } : {}) };
    case 'enrichSoil': {
      const plots = sortedKeys(s.farm.objects).filter((id) => s.farm.objects[id].def === 'plot');
      const ids = plots.filter(() => rnd() < 0.15).slice(0, 12);
      return { ids: ids.length ? ids : [plots[0] ?? 'none.1.0'], ...(rnd() < 0.7 ? { confirm: ['BIG_SPEND'] } : {}) };
    }
    default: throw new Error(`no args for ${type}`);
  }
}
