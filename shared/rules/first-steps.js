// A farm's first wheat and first feed batch are ready in seconds (version 2, gameplay audit G5: a new farmer's first
// wait began after five seconds and lasted almost a minute; the coach then stood five minutes at "Make Chicken Feed").
// Owned by the `first` lane.
//
//   firstStepMs(state, id, rules) -> ms | null     the time crop or feed `id` takes on this farm now, or null: its usual time
//
// `rules` = ctx.rules: a line an older build journaled (rules 15 and before) keeps its usual time. Else a new farm that
// dug its first wheat up again after ten seconds, and then lost its power, did not open under version 2 (QA v2 r1 T-4).
//
// Read from replicated state only (the farm's own counters, plots and queues), so a page predicts what the server writes.
// It ends by itself: the wheat at the farm's first harvest (whatever it was), the feed with the first batch that was
// started; and for a farm past the coach's levels it never applies, whatever an old save counted. Numbers:
// TUTORIAL.first (shared/content/tutorial.js). Yields, prices and XP are the usual ones.
import { TUTORIAL, levelFromXp } from '../content/index.js';

const some = (state, test) => Object.values(state.farm.objects).some(test);
/** The first of its kind is over. A counter moves when an action ends; `last` and the queue say it inside one too: the
 *  Hand's sweep harvests and plants again in one action, and must do exactly what a harvest and then a planting do. */
const OVER = {
  wheat: (state) => state.farm.stats.cropsHarvested > 0 || some(state, (o) => o.def === 'plot' && o.last !== undefined),
  chicken_feed: (state) => state.farm.stats.feedMade > 0
    || some(state, (o) => Array.isArray(o.queue) && o.queue.some((q) => q.r === 'chicken_feed')),
};

const SINCE = 16;

export function firstStepMs(state, id, rules = SINCE) {
  if (rules < SINCE || !Object.hasOwn(OVER, id) || levelFromXp(state.farm.xp) >= TUTORIAL.retire.level || OVER[id](state)) return null;
  return TUTORIAL.first.ms;
}
