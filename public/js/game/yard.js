// Is it Winter Lights by the calendar (version 2, yard lane)? A farm below the festival's level sees the lights all the
// same. Pure and small: the farm view (render/yard-view.js) and the panels (ui/panels/yard-model.js) both read it.
//
//   winterNow(state, now) -> { y, to, daysLeft } | null     `to` = the last farm day, today counts as one of daysLeft
import { CONTENT } from '../../../shared/content/index.js';
import { festivalOf, windowIn } from '../../../shared/rules/event-view.js';
import { dayOf, civilOf } from '../../../shared/rules/coop.js';

const WINTER = 'winter_lights';

/** The window of Winter Lights that runs today by the farm's calendar, or null. A farm below its level sees the lights. */
export function winterNow(state, now) {
  if (!festivalOf(WINTER)) return null;
  const f = CONTENT.festivals.get(WINTER);
  const day = dayOf(state, now);
  const { y } = civilOf(day);
  for (const yy of [y, y - 1]) {
    const w = windowIn(f, yy);
    if (day >= w.from && day <= w.to) return { y: yy, to: w.to, daysLeft: w.to - day + 1 };
  }
  return null;
}
