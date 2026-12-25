// The merchant's wagon (version 2, mechanic M7): one deal a day at the farm's gate, for coins. Hand-authored; rules:
// shared/rules/actions/wagon.js. Every four days bring each kind of deal once, in an order the farm's seed shuffles.
//   priceBp   basis points of an hour's income at the farm's level (eHours): 0.25 to 1.5 hours
//   give      { goldenSeeds: n } | { items: { id: n } } | { decor: [ids] } one of them | { coat: [ids] } one of them, by turns
// Decor: pieces a farm otherwise gets once, from a challenge or the calendar (tier 'reward', nothing in the shop).
// Coats: the wagon's own (a season coat stays what only its season's Ribbon Track had); they wait in the same chest and
// are put on an animal there (coatWear).
// Never Acorns for coins: a full purse would empty the Acorn shop.
export const WAGON = {
  m: 'M2',
  /** One level after the Seasonal Ribbon Track, whose panel dresses the animals: every deal can be used on the day it
   * is bought, and a level-up never changes one. */
  unlock: 17,
  /** Today's deal and those of the two days before stay on the wagon: a missed day costs nothing. */
  days: 3,
  /** Its coats: the hide or fleece and the dapples on it (render/animals-view.js). A cow's dapples cover
   * most of its back, so both colours belong to the coat. */
  coats: [{ id: 'silver', hue: '#8496AB', spot: '#D3DEE9' }, { id: 'cocoa', hue: '#5E3D2E', spot: '#B98A66' },
    { id: 'mint', hue: '#7CC9A4', spot: '#BFEBD3' }, { id: 'midnight', hue: '#363D5C', spot: '#8C9BD0' }],
  deals: [
    { id: 'seeds', priceBp: 5000, give: { goldenSeeds: 3 } },
    { id: 'crates', priceBp: 2500, give: { items: { wooden_crate: 4, planks: 12 } } },
    { id: 'decor', priceBp: 10_000, give: { decor: ['garden_gnome', 'flower_cart', 'bird_feeder', 'snow_lantern',
      'picnic_table', 'milk_churn', 'tulip_planter', 'bunting', 'sunflower_planter', 'lucky_horseshoe',
      'pumpkin_lanterns'] } },
    { id: 'coat', priceBp: 15_000, give: { coat: ['silver', 'cocoa', 'mint', 'midnight'] } },
  ],
};
