// The merchant's wagon (version 2, mechanic M7; content WAGON): the purchase. The deals, their prices and the state's
// shape are in shared/rules/wagon-view.js. Owned by the season lane.
//
//   wagonBuy { day, confirm? }   each farmer once per deal, while it is one of the last WAGON.days. LOCKED (below
//                      WAGON.unlock), NOT_FOUND (no deal of that day on the wagon), ALREADY_DONE (I have it), NO_COINS,
//                      BIG_SPEND (asks first). Goods past the Barn's room land in the overflow, like any reward
import { ERR } from '../../net/protocol.js';
import { V } from '../schema.js';
import { WAGON } from '../../content/index.js';
import { dayOf } from '../coop.js';
import { intake } from '../economy.js';
import { giveObject } from '../progress.js';
import { feedAdd } from '../feed.js';
import { wagonDeals, wagonUnlocked } from '../wagon-view.js';
import { payCode, pay } from './decor.js';

export { wagonDeals, wagonUnlocked } from '../wagon-view.js';

const dealAt = (state, now, day) => wagonDeals(state, now).find((d) => d.day === day) ?? null;

export const wagonBuy = {
  schema: { day: V.int(0, 999_999) },
  check(state, a, ctx) {
    if (!wagonUnlocked(state)) return ERR.LOCKED;
    const deal = dealAt(state, ctx.now, a.day);
    if (!deal) return ERR.NOT_FOUND;
    if (deal.got[ctx.pid]) return ERR.ALREADY_DONE;
    return payCode(state, a, ctx, { coins: deal.coins, acorns: 0 });
  },
  apply(tx, a, ctx) {
    const { id, give, coins } = dealAt(tx.state, ctx.now, a.day);
    pay(tx, ctx, { coins, acorns: 0 }, 'wagon', 'wagon');
    if (give.goldenSeeds) tx.inc(['farm', 'golden'], give.goldenSeeds);
    for (const item of Object.keys(give.items ?? {}).sort()) intake(tx, item, give.items[item]);
    if (give.decor) giveObject(tx, ctx, give.decor, 1);
    if (give.coat) tx.set(['farm', 'track', 'coats'], [...tx.state.farm.track.coats, give.coat].sort());
    const oldest = dayOf(tx.state, ctx.now) - WAGON.days + 1;
    const got = {};
    for (const [d, who] of Object.entries(tx.state.farm.wagon.got)) if (Number(d) >= oldest) got[d] = { ...who };
    got[a.day] = { ...(got[a.day] ?? {}), [ctx.pid]: true };
    tx.set(['farm', 'wagon', 'got'], got);
    tx.emit({ e: 'wagonBought', day: a.day, id, give, coins, by: ctx.pid });
    const def = give.decor ?? give.coat;
    feedAdd(tx, ctx, { k: 'wagon', what: id, ...(def ? { def } : {}), c: coins });
  },
};
