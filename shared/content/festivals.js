// Festivals (GDD §5.10). Events on a yearly schedule; every festival returns every year. Only a row with
// `enabled: true` plays (rules: shared/rules/event-view.js, actions/event.js); switching one off in the middle of its
// window closes it and pays what was reached. The other rows are data (M3): the schedule, the theme and the prizes.
//
// Version 2: Winter Lights plays, 15 December to 31 January in the farm's time zone. Its tickets are snowflakes: every
// chore pays them by the farm XP it earned (FESTIVAL_RULES), never per harvest or order (GDD ruling R15).
//   ladder row  { step, tickets, prize, give }
//     tickets   snowflakes the farm has gathered (both farmers together) when the step is reached
//     give      what the step pays: { decor: id, n } copies into the build tray | { hat: id } a hat for the wardrobe of
//               both farmers | { acorns: n }. Rows of festivals that do not play have no `give` yet
//   A decor prize is a FESTIVAL_DECOR def, named after its model (docs/agent-briefs/v2-scope.md §5).

const TICKETS = [5, 12, 20, 30, 42, 56, 72, 90];
const ladder = (prizes) => prizes.map((prize, i) => ({ step: i + 1, tickets: TICKETS[i], prize }));

/** How a festival plays (version 2, owner request 2026-12-23: gameplay audit M6, scope decision 11). */
export const FESTIVAL_RULES = {
  m: 'M2',
  /** Farm level from which festivals play: the first evening's lessons are over by then. */
  unlock: 5,
  /** One snowflake per E(level) / `flakesPerE` farm XP a farmer earns: about 20 in an hour of play at any level. */
  flakesPerE: 160,
  /** Snowflakes a farmer can gather a farm day. Per farmer, so nobody plays against the partner's allowance. */
  perDay: 20,
  /** At the end every flake past the last reached step pays this share of an hour's income (basis points). */
  leftoverHoursBp: 50,
  /** The snowman the farm builds together: `parts` balls, each farmer adds one a day; the last one pays `hearts` to each. */
  snowman: { parts: 3, hearts: 3 },
  /** What a hat prize pays a farm that already has the hat (the festival's second year). */
  hatAgainAcorns: 3,
};

const festive = (id, name, size, cost, beauty, effect, text) => ({
  id, name, m: 'M2', kind: 'decor', layer: 'object', size, unlock: FESTIVAL_RULES.unlock, tier: 'event', shop: false,
  event: 'winter_lights', cost, acorns: 0, beauty10: beauty * 10, perTile: false, effect, text,
  source: 'event:winter_lights', model: `decor/${id}`,
});

/**
 * The prizes that stand on the farm. Tier 'event': not in the store's own list (`shop: false`), sold for
 * coins once the farm has claimed the prize or the festival has ended on it (event-view.js eventSale). The price is
 * well above a store piece of the same beauty: these are keepsakes, and a use for coins.
 */
export const FESTIVAL_DECOR = [
  festive('light_string', 'String Lights', [2, 1], 2400, 16, { cosmetic: 'glow' }, 'Warm bulbs between two posts.'),
  festive('snowman_3', 'Snowman', [1, 1], 3000, 14, {}, 'He never minds the cold.'),
  festive('sleigh', 'Sleigh', [2, 1], 12_000, 36, {}, 'Room for two and a blanket.'),
  festive('holiday_tree', 'Holiday Tree', [1, 1], 24_000, 45, { cosmetic: 'glow' }, 'Lit from the first star to the last.'),
  festive('lantern_post', 'Lantern Post', [1, 1], 4000, 16, { cosmetic: 'glow' }, 'Shows the way home in the snow.'),
  festive('ice_rink', 'Ice Rink', [3, 3], 90_000, 90, {}, 'A small rink, smooth again every morning.'),
];

export const FESTIVALS = [
  { id: 'sweethearts_fair', name: 'Sweethearts\' Fair', m: 'M3', enabled: false, start: [2, 7], days: 10,
    event: { crop: 'Heart Strawberry (1 h)', recipe: 'Sweetheart Cake counts double' },
    ladder: ladder(['50 Hearts', 'Heart bunting', 'Couple outfit (top)', 'Heart lantern', 'Couple outfit (bottom)',
      'Heart Arbor variant', 'Rose petal path', '10 Acorns']) },
  { id: 'spring_bloom', name: 'Spring Bloom', m: 'M3', enabled: false, start: [4, 10], days: 10,
    event: { crop: 'Tulips (2 h, flower, forage)', recipe: 'Flower Crown (Sewing, 1 h)' },
    ladder: ladder(['Tulip bed', 'Bunny topiary', 'Flower crown hat', 'Blossom swing', 'Tulip planter',
      'Pastel bunting', 'Bunny statue', '10 Acorns']) },
  { id: 'summer_fair', name: 'Summer Fair', m: 'M3', enabled: false, start: [7, 10], days: 10,
    event: { crop: 'Sweet Corn (20 min)', recipe: 'Corn on the Cob (Kitchen, 20 min)' },
    ladder: ladder(['Bunting', 'Ice-cream cart', 'Sun hat', 'Lemonade stand', 'Striped awning', 'Picnic set',
      'Carousel horse statue', '10 Acorns']) },
  { id: 'harvest_festival', name: 'Harvest Festival', m: 'M3', enabled: false, start: [10, 20], days: 10,
    event: { crop: 'Giant Pumpkin seeds (24 h, always giant-eligible)', recipe: 'Caramel Apples (Kitchen, 45 min)' },
    ladder: ladder(['Scarecrow family', 'Hay maze piece', 'Autumn scarf', 'Pumpkin pyramid', 'Autumn outfit',
      'Hay maze set', 'Harvest wagon', '10 Acorns']) },
  // `last` = the last day it runs (included). Crop and recipe stay ideas: version 2 adds no festival goods.
  // Prize 6 was a winter outfit; the wardrobe takes any colour already, so an outfit could not be won (v2-season notes)
  { id: 'winter_lights', name: 'Winter Lights', m: 'M2', enabled: true, start: [12, 15], last: [1, 31], days: 48,
    event: { crop: '', recipe: 'Gingerbread (Bakery, 1 h) and Mulled Juice (Juice Press, 30 min)' },
    ladder: [
      { step: 1, tickets: 12, prize: 'String lights', give: { decor: 'light_string', n: 2 } },
      { step: 2, tickets: 30, prize: 'Snowman', give: { decor: 'snowman_3', n: 1 } },
      { step: 3, tickets: 50, prize: 'Knitted hat', give: { hat: 'hat_knitted' } },
      { step: 4, tickets: 75, prize: 'Sleigh', give: { decor: 'sleigh', n: 1 } },
      { step: 5, tickets: 105, prize: 'Holiday tree', give: { decor: 'holiday_tree', n: 1 } },
      { step: 6, tickets: 140, prize: 'Lantern posts', give: { decor: 'lantern_post', n: 2 } },
      { step: 7, tickets: 180, prize: 'Ice rink', give: { decor: 'ice_rink', n: 1 } },
      { step: 8, tickets: 225, prize: '10 Acorns', give: { acorns: 10 } },
    ] },
  { id: 'farm_anniversary', name: 'Farm Anniversary', m: 'M3', enabled: false, start: null, days: 3,
    event: { crop: '', recipe: 'Anniversary Cake (duet)' },
    ladder: ladder(['Memory Book frame', 'Anniversary bunting', 'Grandma\'s letter', 'Photo booth',
      'Statue of the couple', 'Anniversary lanterns', 'Golden bench', '10 Acorns']) },
];
