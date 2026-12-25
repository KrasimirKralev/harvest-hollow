// The festival of the season (version 2; gameplay audit M6, scope decision 11): Winter Lights, 15 December to 31 January
// in the farm's time zone, and every year again. State, window and view: shared/rules/event-view.js. Content:
// shared/content/festivals.js. Owned by the season lane.
//
// Snowflakes come from the farm XP a farmer earns with any chore (progress.creditXp -> flakesEarned), one per
// E / FESTIVAL_RULES.flakesPerE XP, at most `perDay` a farmer and farm day; the ladder of prizes is the farm's. XP past
// the day's allowance makes no flake, now or later, and the farm stops counting at the last step.
//
//   eventPrize { n }   take reached step `n` for the farm: LOCKED (below the level), ALREADY_DONE (handed over, or the
//                      festival is over: `_event` handed it over), NOT_READY (not enough flakes, no such step)
//   eventSnow {}       add my ball to the farm's snowman: one a day a farmer, three make it; the last one brings
//                      FESTIVAL_RULES.snowman.hearts Hearts to each farmer. ALREADY_DONE (it stands), COOLDOWN (mine for
//                      today is on it), LOCKED (no festival)
//   _event {}          system: close the festival that is over (reached prizes handed over, the flakes past the last one
//                      paid in coins) and open the one whose window has begun, in one action whatever the downtime. A
//                      window opens once a year; one that passed while the farm was closed never opened: nothing is owed
import { ERR } from '../../net/protocol.js';
import { V } from '../schema.js';
import { CONTENT, FESTIVAL_RULES } from '../../content/index.js';
import { dayOf, hasPlayer, playerIds } from '../coop.js';
import { giveHearts, giveObject } from '../progress.js';
import { grant } from '../economy.js';
import { feedAdd } from '../feed.js';
import {
  eventDue, eventOpen, eventOver, eventUnlocked, windowToOpen, initialEvent, flakeXp, flakesToday, ladderTop,
  leftoverCoins, snowCode,
} from '../event-view.js';

export { eventView, eventDue, eventNextAt, eventSale, hatOpen } from '../event-view.js';

const R = FESTIVAL_RULES;
const EV = ['farm', 'event'];

/** Hand step `s` over; returns what was given, resolved: { decor, n } | { hat } | { acorns }. */
function payStep(tx, ctx, s, by) {
  const g = s.give;
  let paid = {};
  if (g.decor) {
    giveObject(tx, ctx, g.decor, g.n);
    paid = { decor: g.decor, n: g.n };
  } else if (g.hat && !Object.hasOwn(tx.state.farm.event.hats, g.hat)) {
    tx.set([...EV, 'hats', g.hat], 1);
    paid = { hat: g.hat };
  } else {
    // a hat the farm already has (the next year's festival) becomes Acorns
    const acorns = g.acorns ?? R.hatAgainAcorns;
    tx.inc(['farm', 'wallet', 'acorns'], acorns);
    paid = { acorns };
  }
  tx.set([...EV, 'got', String(s.step)], by);
  return paid;
}

function close(tx, ctx) {
  const ev = tx.state.farm.event;
  const f = CONTENT.festivals.get(ev.id);
  const reached = f.ladder.filter((s) => s.tickets <= ev.n);
  const coins = leftoverCoins(tx.state);
  let auto = 0;
  for (const s of reached) {
    if (Object.hasOwn(tx.state.farm.event.got, String(s.step))) continue;
    payStep(tx, ctx, s, 'sys');
    auto++;
  }
  if (coins > 0) grant(tx, ctx, coins, 'event');
  if (ev.n > 0) {
    tx.emit({ e: 'eventClosed', id: ev.id, y: ev.y, steps: reached.length, auto, coins, by: ctx.pid });
    feedAdd(tx, { ...ctx, pid: 'sys' }, { k: 'event', what: 'end', id: ev.id, n: reached.length, q: auto, c: coins });
  }
  tx.set(EV, { ...initialEvent(), past: { ...ev.past, [ev.id]: ev.y }, hats: { ...tx.state.farm.event.hats } });
}

/** `_event {}`: a festival's window ended or began (or the farm reached the level inside one). */
export const _event = {
  schema: {},
  check(state, a, ctx) {
    return eventDue(state, ctx.now) ? null : ERR.ALREADY_DONE;
  },
  apply(tx, a, ctx) {
    if (eventOver(tx.state, ctx.now)) close(tx, ctx);
    const w = tx.state.farm.event.id === null ? windowToOpen(tx.state, ctx.now) : null;
    if (!w) return;
    const { past, hats } = tx.state.farm.event;
    tx.set(EV, { ...initialEvent(), id: w.id, y: w.y, past: { ...past }, hats: { ...hats } });
    tx.emit({ e: 'eventOpened', id: w.id, y: w.y, by: ctx.pid });
    feedAdd(tx, { ...ctx, pid: 'sys' }, { k: 'event', what: 'open', id: w.id });
  },
};

/**
 * Farm XP farmer `pid` earned in this action (progress.js, summed over the whole stroke: one write, however many plots):
 * snowflakes while a festival runs. The server runs `_event` before any player action, so the window is always settled.
 */
export function flakesEarned(tx, ctx, pid, xp) {
  if (!(xp > 0) || !hasPlayer(tx.state, pid) || !eventOpen(tx.state, ctx.now)) return;
  const ev = tx.state.farm.event;
  const f = CONTENT.festivals.get(ev.id);
  const had = flakesToday(tx.state, pid, ctx.now);
  const room = Math.min(R.perDay - had, ladderTop(f) - ev.n);
  if (room <= 0) return;
  const need = flakeXp(tx.state);
  const sum = (Object.hasOwn(ev.frac, pid) ? ev.frac[pid] : 0) + xp;
  const n = Math.min(room, Math.floor(sum / need));
  // the day's last flake takes what is left with it: XP past the allowance is not banked for tomorrow
  tx.set([...EV, 'frac', pid], n === room ? 0 : sum - n * need);
  if (n === 0) return;
  const day = dayOf(tx.state, ctx.now);
  if (day > ev.day) {
    tx.set([...EV, 'day'], day);
    tx.set([...EV, 'today'], { [pid]: n });
  } else tx.set([...EV, 'today', pid], had + n);
  const total = ev.n + n;
  tx.set([...EV, 'n'], total);
  tx.emit({ e: 'flakes', pid, n, total, today: had + n, by: pid });
  for (const s of f.ladder) {
    if (s.tickets > total - n && s.tickets <= total) tx.emit({ e: 'eventStep', id: ev.id, step: s.step, by: pid });
  }
}

export const eventPrize = {
  schema: { n: V.int(1, 99) },
  check(state, a, ctx) {
    if (!state.farm.event || !eventUnlocked(state)) return ERR.LOCKED;
    if (!eventOpen(state, ctx.now)) return ERR.ALREADY_DONE;
    const ev = state.farm.event;
    if (Object.hasOwn(ev.got, String(a.n))) return ERR.ALREADY_DONE;
    const s = CONTENT.festivals.get(ev.id).ladder.find((x) => x.step === a.n);
    return s && s.tickets <= ev.n ? null : ERR.NOT_READY;
  },
  apply(tx, a, ctx) {
    const id = tx.state.farm.event.id;
    const s = CONTENT.festivals.get(id).ladder.find((x) => x.step === a.n);
    const reward = payStep(tx, ctx, s, ctx.pid);
    tx.emit({ e: 'eventPrize', id, n: a.n, reward, by: ctx.pid });
    feedAdd(tx, ctx, { k: 'event', what: 'prize', id, n: a.n });
  },
};

export const eventSnow = {
  schema: {},
  check(state, a, ctx) {
    switch (snowCode(state, ctx.pid, ctx.now)) {
      case null: return null;
      case 'DONE': return ERR.ALREADY_DONE;
      case 'TODAY': return ERR.COOLDOWN;
      default: return ERR.LOCKED;
    }
  },
  apply(tx, a, ctx) {
    const { id, snow } = tx.state.farm.event;
    const n = snow.n + 1;
    const done = n >= R.snowman.parts;
    tx.set([...EV, 'snow'], { n, at: { ...snow.at, [ctx.pid]: dayOf(tx.state, ctx.now) }, by: [...snow.by, ctx.pid] });
    tx.emit({ e: 'snowBall', n, parts: R.snowman.parts, done, by: ctx.pid });
    if (done) for (const pid of playerIds(tx.state)) giveHearts(tx, ctx, pid, R.snowman.hearts, 'snowman');
    feedAdd(tx, ctx, { k: 'event', what: done ? 'snowman' : 'snow', id, n });
  },
};
