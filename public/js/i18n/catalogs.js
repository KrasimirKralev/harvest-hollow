// Every catalog area of the game, one English module (the source, loaded with the page) and one Bulgarian module
// (loaded only when Bulgarian is chosen) per area. One area = one lane's files, so two lanes never edit the same catalog
// (docs/agent-notes/i18n-core.md "Areas"). Lane A owns this list; every lane's areas are already in it: a lane fills
// its own en/<area>.js and bg/<area>.js and never needs to touch this file. Literal import() lines on purpose: the
// server versions every module it can find (server/static.js), and finds only literal specifiers.
import core from './en/core.js';
import shell from './en/shell.js';
import hud from './en/hud.js';
import toolbar from './en/toolbar.js';
import toasts from './en/toasts.js';
import moments from './en/moments.js';
import settings from './en/settings.js';
import social from './en/social.js';
import game from './en/game.js';
import multi from './en/multi.js';
import league from './en/league.js';
import weekly from './en/weekly.js';
import feed from './en/feed.js';
import goals from './en/goals.js';
import market from './en/market.js';
import farm from './en/farm.js';
import collect from './en/collect.js';
import home from './en/home.js';
import keep from './en/keep.js';
import privacy from './en/privacy.js';
import front from './en/front.js';
import dock from './en/dock.js';
import cheer from './en/cheer.js';
import feat from './en/feat.js';
import boot from './en/boot.js';
import v2Life from './en/v2-life.js';
import v2rules from './en/v2-rules.js';
import v2season from './en/v2-season.js';
import v2Input from './en/v2-input.js';
import v2Uicore from './en/v2-uicore.js';
import v2Skin from './en/v2-skin.js';
import v2Yard from './en/v2-yard.js';
import v2Playui from './en/v2-playui.js';
import v2Moments from './en/v2-moments.js';
import v2First from './en/v2-first.js';

/** [area, English catalog, Bulgarian loader] in load order. */
export const AREAS = [
  // lane A: core and shell
  ['core', core, () => import('./bg/core.js')],
  ['shell', shell, () => import('./bg/shell.js')],
  ['hud', hud, () => import('./bg/hud.js')],
  ['toolbar', toolbar, () => import('./bg/toolbar.js')],
  ['toasts', toasts, () => import('./bg/toasts.js')],
  ['moments', moments, () => import('./bg/moments.js')],
  ['settings', settings, () => import('./bg/settings.js')],
  ['social', social, () => import('./bg/social.js')],
  ['game', game, () => import('./bg/game.js')],
  ['multi', multi, () => import('./bg/multi.js')],
  // lane B: league and weekly panels (the content names table is i18n/bg/names.js)
  ['league', league, () => import('./bg/league.js')],
  ['weekly', weekly, () => import('./bg/weekly.js')],
  // lane C: feed, Journal, goals and quests
  ['feed', feed, () => import('./bg/feed.js')],
  ['goals', goals, () => import('./bg/goals.js')],
  // lane D: economy, collect and home panels
  ['market', market, () => import('./bg/market.js')],
  ['farm', farm, () => import('./bg/farm.js')],
  ['collect', collect, () => import('./bg/collect.js')],
  ['home', home, () => import('./bg/home.js')],
  // multi-farm hosting: the keys (a lost device's way back), privacy, and the landing page's words (also the game's
  // ideas card and star card). 'keep' and 'front' are also registered on their own (i18n/keep.js, i18n/front.js) by
  // the modules the landing page shares: register() keeps the first.
  ['keep', keep, () => import('./bg/keep.js')],
  ['privacy', privacy, () => import('./bg/privacy.js')],
  ['front', front, () => import('./bg/front.js')],
  // release 1.0 (docs/agent-briefs/release-scope.md §3 step 0): one new area per lane, so no two lanes share a
  // catalog. dock: ui-shell; cheer: life-feel; feat: features; boot: infra (harvey keeps 'harness', infra 'front').
  ['dock', dock, () => import('./bg/dock.js')],
  ['cheer', cheer, () => import('./bg/cheer.js')],
  ['feat', feat, () => import('./bg/feat.js')],
  ['boot', boot, () => import('./bg/boot.js')],
  // version 2: one new area per lane (docs/agent-briefs/v2-scope.md section 3)
  ['v2-life', v2Life, () => import('./bg/v2-life.js')],
  ['v2-rules', v2rules, () => import('./bg/v2-rules.js')],
  ['v2season', v2season, () => import('./bg/v2-season.js')],
  ['v2-input', v2Input, () => import('./bg/v2-input.js')],
  ['v2-uicore', v2Uicore, () => import('./bg/v2-uicore.js')],
  ['v2-skin', v2Skin, () => import('./bg/v2-skin.js')],
  // version 2, phase 2: Winter Lights, the merchant's wagon and Today (yard lane)
  ['v2-yard', v2Yard, () => import('./bg/v2-yard.js')],
  ['v2-playui', v2Playui, () => import('./bg/v2-playui.js')],
  ['v2-moments', v2Moments, () => import('./bg/v2-moments.js')],
  ['first', v2First, () => import('./bg/v2-first.js')],
];

/**
 * Areas registered on demand by their own entry, not with the page (the tests check them like the others):
 * [area, () => import(en), () => import(bg)]. 'harness': the in-game helper (i18n/harness.js, loaded by
 * ui/harness/boot.js only when the farm's server offers the helper).
 */
export const LAZY_AREAS = [
  ['harness', () => import('./en/harness.js'), () => import('./bg/harness.js')],
];

/** Every area with its English catalog loaded: [area, en, () => import(bg)] (tests and tools). */
export const allAreas = async () => [...AREAS, ...await Promise.all(LAZY_AREAS.map(async ([a, en, bg]) => [a, (await en()).default, bg]))];
