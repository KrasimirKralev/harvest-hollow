// The blue ribbon of a crop (GDD §3.1 rule 5; version 2, mechanic M5: golden soil): ONE roll, read by the harvest
// (farming.harvestOf), by a felled Giant (giant.giantYield) and by the client, which shows a ripe prized crop on the
// field before it is cut. A leaf: content, economy and relics only. Owned by the season lane.
//
// The roll is keyed by (farm seed, plot, the plot's cycle), so it is fixed from the planting on, the same on both
// screens and after a restart. It falls into one of these parts, from 0 up:
//   [ Compost chance (10 % + mastery, at most 24 %) + Lucky Clover ][ golden soil 4 / 8 / 12 % ][ Grower perk: +3 % ]
//          'ribbon': one more unit                                    'soil': the base yield     'ribbon', the harvester's
//                                                                      once more                  own
// The perk's part (inside the 24 % cap) sits last: what the field shows without naming a farmer holds for both, and a
// perk never turns a doubled crop into a single extra unit. Without soil the parts add up to version 1's one chance.
import { GROWTH } from '../content/index.js';
import { roll } from './rng.js';
import { masteryEffects, playerPerk, starsOf } from './economy.js';
import { relicLuckBp } from './relics.js';

const C = GROWTH.compost;
const SOIL = GROWTH.soil;

/** The blue-ribbon points of a plot's golden soil, 0 for plain soil. */
export const soilBp = (plot) => (plot.soil > 0 ? SOIL.tiers[plot.soil - 1].ribbonBp : 0);

/**
 * The ribbon the crop on plot `id` carries as things stand: 'soil' (the golden soil's: the base yield once more),
 * 'ribbon' (one more unit) or null. `pid` adds that farmer's Grower perk; `giant` reads the plot as part of a Giant
 * (always composted, neither relic nor perk). A Golden Seed always has its ribbon, and golden soil may better it.
 */
export function ribbonOf(state, id, { pid = null, giant = false } = {}) {
  const plot = Object.hasOwn(state.farm.objects, id) ? state.farm.objects[id] : null;
  const crop = plot?.crop;
  if (!crop) return null;
  const composted = giant || plot.compost === true;
  const stars = starsOf(state, crop.def);
  // Gold's +5 points is the crops mastery effect ribbonBp (MASTERY.effects.crops[3])
  const chance = (perk) => (composted ? Math.min(C.maxBp, C.ribbonBp + C.perStarBp * Math.min(stars, 3)
    + masteryEffects('crops', stars).ribbonBp + perk) : 0);
  const both = chance(0) + (giant ? 0 : relicLuckBp(state));
  const soil = soilBp(plot);
  const mine = pid && !giant ? chance(playerPerk(state, pid, 'grower', 'ribbonBp')) - chance(0) : 0;
  const all = both + soil + mine;
  const r = all > 0 ? Math.floor(roll(state.meta.farmSeed, 'ribbon', id, plot.cycle) * 10_000) : 10_000;
  if (r >= both && r < both + soil) return 'soil';
  return crop.golden === true || r < all ? 'ribbon' : null;
}

/**
 * Is the crop on plot `id` prized: null, 'ribbon' (one more unit) or 'soil' (its base yield once more)? The view's
 * question (version 2 contract): without `pid` the answer holds for both farmers, whoever cuts it. Ask it for RIPE
 * crops only: showing a growing crop's roll would let a farmer uproot it for a dearer seed.
 */
export const prizedAt = (state, id, pid = null) => ribbonOf(state, id, { pid,
  giant: state.farm.objects[id]?.crop?.giant !== undefined });

/** The extra units of a ribbon ('soil' | 'ribbon' | null) on a crop of `yields` units. */
export const ribbonUnits = (kind, yields) => (kind === 'soil' ? yields * SOIL.yieldMul : kind ? C.ribbonUnits : 0);
