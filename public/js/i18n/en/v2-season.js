// English catalog, area 'v2season' (version 2, season lane): Winter Lights, golden soil, the merchant's wagon.
export default {
  // the ledger's words (ui/panels/goals-model.js)
  'v2season.ledger.event': 'Winter Lights snowflakes',
  'v2season.ledger.soil': 'Golden soil',
  'v2season.ledger.wagon': 'The merchant\'s wagon',
  // the partner's heads-up for a big spend (game/feedback.js)
  'v2season.spend.soil': { one: '{who} is putting golden soil on {n} plot — {price}', other: '{who} is putting golden soil on {n} plots — {price}' },
  'v2season.spend.wagon': '{who} bought from the merchant\'s wagon — {price}',
  // the Memory Book: a prized crop one farmer planted and the other harvested
  'v2season.mem.prizedYou': 'You harvested a prized crop {other} planted: {crop}',
  'v2season.mem.prizedTheirs': '{who} harvested a prized crop you planted: {crop}',
  // the activity feed and the recap (ui/feed.js, row kind 'event')
  'v2season.feed.open': 'Winter Lights have begun! Harvests bring snowflakes until {date}',
  'v2season.feed.prize': '{actor} took a Winter Lights prize: {prize}',
  'v2season.feed.snow': { one: '{actor} rolled the first ball of our snowman', other: '{actor} added ball {n} to our snowman' },
  'v2season.feed.snowman': '{actor} finished our snowman',
  'v2season.feed.end': { one: 'Winter Lights are over. We reached {n} prize', other: 'Winter Lights are over. We reached {n} prizes' },
  'v2season.feed.endCoins': { one: 'Winter Lights are over. We reached {n} prize, and the last snowflakes melted into {c} coins',
    other: 'Winter Lights are over. We reached {n} prizes, and the last snowflakes melted into {c} coins' },
  'v2season.feed.soil': { one: '{actor} put a layer of golden soil on a plot', other: '{actor} put {n} layers of golden soil on our plots' },
  'v2season.feed.wagon': '{actor} bought from the merchant\'s wagon: {deal}',
  // a deal of the merchant's wagon in words (ui/feed.js dealText; the feed, the deal's card)
  'v2season.deal.seeds': { one: '{n} Golden Seed', other: '{n} Golden Seeds' },
  'v2season.deal.coat': 'the {coat} coat for one animal',
  'v2season.deal.and': '{a} and {b}',
  // under a bought coat in the chest (panels/season-track.js)
  'v2season.wagon.coatNote': 'A coat from the merchant\'s wagon: put it on one of your animals. Only looks.',
  // a prize of the ladder in words
  'v2season.prize.one': '{d:a}',
  'v2season.prize.any': '{d}',
  'v2season.prize.hat': 'a Knitted hat for both of us',
  // floats over the farm (render/fx.js)
  'v2season.fx.golden': 'Golden soil: double!',
  'v2season.fx.flakes': '+{n} ❄',
  'v2season.fx.snowman': 'Our snowman is finished!',
};
