// Version 2 (docs/agent-briefs/v2-scope.md, gameplay M3 and M4): the Machine Shed and the Barn's supplies shelf.
// Hand-authored; validated and hashed by index.js with the other rule data.
//
//   MACHINES   four machines bought with coins, three tiers each. A machine changes taps, never yields: a run gives
//              exactly the goods, coins and XP of the same chores by hand (shared/rules/actions/machines.js).
//   SUPPLIES   goods that are used up on the farm (beside every feed): they stand on their own shelf with no limit and
//              never count toward the Barn (shared/rules/economy.js isSupply)
//   AUTO_SALE  the "keep N, sell the rest" rule of an item (shared/rules/auto-sale.js)
// Integer data only. No imports.

/**
 * tiers[i] = { lvl (farm level it unlocks at), coins (paid for this tier; the tiers before it are bought first),
 * reach }. `reach` = how many plots / homes / workshops / trees one run works; null = every one on the farm. A run works
 * anywhere on the farm, the ones that wait longest first (scope decision 9: the sweep is for what the finger sees).
 * `works` names what a reach counts. `layoutTier` (tractor): from this tier it can plant a remembered layout.
 * `model` = the key of its model (the art lane's manifest).
 */
export const MACHINES = [
  { id: 'tractor', name: 'Tractor', m: 'M1a', works: 'plots', model: 'machine_tractor', layoutTier: 2,
    text: 'Harvests the ripe plots and plants them again',
    tiers: [{ lvl: 10, coins: 25_000, reach: 24 }, { lvl: 18, coins: 380_000, reach: 48 },
      { lvl: 26, coins: 1_800_000, reach: null }] },
  { id: 'feedcart', name: 'Feed Cart', m: 'M1a', works: 'homes', model: 'machine_feedcart',
    text: 'Collects from the animals and feeds them',
    tiers: [{ lvl: 12, coins: 40_000, reach: 3 }, { lvl: 20, coins: 480_000, reach: 6 },
      { lvl: 27, coins: 1_900_000, reach: null }] },
  { id: 'foreman', name: 'Foreman', m: 'M1a', works: 'workshops', model: 'machine_foreman',
    text: 'Empties the workshops and starts the same goods again',
    tiers: [{ lvl: 14, coins: 57_000, reach: 1 }, { lvl: 21, coins: 520_000, reach: 6 },
      { lvl: 28, coins: 2_000_000, reach: null }] },
  { id: 'shaker', name: 'Tree Shaker', m: 'M1a', works: 'trees', model: 'machine_shaker',
    text: 'Shakes the ripe fruit from the trees',
    tiers: [{ lvl: 16, coins: 76_000, reach: 5 }, { lvl: 22, coins: 560_000, reach: 12 },
      { lvl: 29, coins: 2_100_000, reach: null }] },
];

/** The supplies beside every feed (feeds are the items of kind 'feed', a mod's own included). */
export const SUPPLIES = ['compost', 'fertilizer', 'wood', 'planks', 'wooden_crate'];

/** `keep` = the N a "Tidy up" suggestion starts with; `rows` = how many goods it offers at once. */
export const AUTO_SALE = { keep: 20, rows: 5, m: 'M1a' };
