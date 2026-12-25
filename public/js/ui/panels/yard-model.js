// What the yard's panels draw (version 2, yard lane), DOM-free: the Today card and the badge of Winter Lights.
//
//   todayView(state, pid, now) -> { gift, tasks, wagon, event, ready, open }   a part that has not opened on this farm is
//        null (nothing locked is listed); ready = how many presents wait for this farmer right now
//   eventBadge(state, pid, now) -> '2' | null                                  prizes to take and a ball of snow to roll
import { eventView } from '../../../../shared/rules/event-view.js';
import { wagonDeals } from '../../../../shared/rules/wagon-view.js';
import { giftView, almanacView } from './goals-model.js';

/** What this farmer can do or look at today. A part that has not opened on this farm is null: nothing locked is listed. */
export function todayView(state, pid, now) {
  const g = giftView(state, now);
  const a = almanacView(state, pid);
  const ev = eventView(state, now);
  const deal = wagonDeals(state, now).find((d) => d.today) ?? null;
  const gift = g?.open ? { claimed: g.claimed, day: g.next, reward: g.reward } : null;
  const live = a.open ? a.tasks.find((t) => t.live) ?? null : null;
  const tasks = a.open && a.tasks.length ? { done: a.tasks.filter((t) => t.n >= t.qty).length, all: a.tasks.length, live, paid: a.paid, paidMax: a.paidMax } : null;
  const event = ev?.open ? { n: ev.n, today: ev.today[pid] ?? 0, perDay: ev.perDay, full: (ev.left[pid] ?? 0) <= 0, top: ev.top,
    prize: ev.steps.find((s) => s.claimable) ?? null, claimable: ev.claimable, snow: ev.snow.can[pid] === true, done: ev.done,
    nextStep: ev.steps.find((s) => !s.reached) ?? null, daysLeft: ev.daysLeft } : null;
  const wagon = deal ? { ...deal, mine: deal.got[pid] === true } : null;
  const ready = (gift && !gift.claimed ? 1 : 0) + (event ? event.claimable + (event.snow ? 1 : 0) : 0);
  return { gift, tasks, wagon, event, ready, open: Boolean(gift || tasks || wagon || event) };
}

/** The Winter Lights badge: how many prizes and balls of snow wait for this farmer, or null. Calm by design. */
export function eventBadge(state, pid, now) {
  const e = eventView(state, now);
  if (!e?.open) return null;
  const n = e.claimable + (e.snow.can[pid] ? 1 : 0);
  return n ? String(n) : null;
}
