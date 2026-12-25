// The yard's panels (version 2, yard lane): 'event' (Winter Lights), 'wagon' (the merchant), 'today' (the day on one
// card). This file is the small part that loads with the other panels: names, Winter Lights' dock entry, badges, and the Today card
// of the Farm book; the panels themselves (yard-panels.js) and their style sheet load when the farm is idle, or on the
// first open.
//
//   installYard(ui, { store }) -> uninstall()
//        and says hello once when Winter Lights begins for this farmer
//   ui.today = { card(close) -> button | null }     the Farm book's first line (ui/layout.js)
import { h, icon, svgIcon } from './kit.js';
import { ensureStylesheet, kv } from '../dom.js';
import { coachVisible } from '../tutorial.js';
import { assetUrl } from '../../net/asset-base.js';
import { lazyImport, importFailed } from '../../net/lazy.js';
import { startWeeklyBadges } from './fair.js';
import { eventView } from '../../../../shared/rules/event-view.js';
import { todayView, eventBadge } from './yard-model.js';
import { t, tn } from '../../i18n/index.js';

const HELLO_KEY = 'hh.winter.hello';
/** After the curtain: the morning's own cards come first. */
const HELLO_MS = 12_000;
const load = () => { ensureStylesheet(assetUrl('/css/panels-yard.css')); return lazyImport('yard', () => import('./yard-panels.js'), true); };

/** A panel whose code arrives on its first open: the shell stands at once, the content follows. */
function lazyPanel(spec, name) {
  return Object.defineProperties({
    mount(body, ctx) {
      let inst = null;
      let gone = false;
      const come = () => (gone ? null : load().then((m) => { if (!gone && body.isConnected) inst = m[name].mount(body, ctx) || {}; })
        .catch((err) => { if (importFailed(err)) addEventListener('hh:assets-back', come, { once: true }); else console.error(`panel ${name}`, err); }));
      come();
      return { update: (ch) => inst?.update?.(ch), destroy: () => { gone = true; inst?.destroy?.(); } };
    },
  }, Object.getOwnPropertyDescriptors(spec));
}

export function installYard(ui, { store } = {}) {
  const off = [];
  const st = () => store?.state ?? null;
  const eventOn = () => Boolean(st() && eventView(st(), store.now())?.open);
  off.push(ui.panels.register('event', lazyPanel({
    get title() { return t('v2-yard.event.title'); },
    size: 'side',
    topics: ['event', 'players', 'inventory'],
    get dock() { return eventOn() ? { get label() { return t('v2-yard.event.dock'); }, icon: 'snowflake', order: 5, mini: true, get hint() { return t('v2-yard.event.title'); } } : null; },
  }, 'eventPanel')));
  // no place of its own in the Farm book (14 tiles are its bar, QA round 0, 0-2): his deal and the way to the rest of the
  // wagon are in Today, the book's first line, and the wagon itself stands in the yard
  off.push(ui.panels.register('wagon', lazyPanel({
    get title() { return t('v2-yard.wagon.title'); },
    size: 'side',
    topics: ['wagon', 'wallet', 'players'],
  }, 'wagonPanel')));
  off.push(ui.panels.register('today', lazyPanel({
    get title() { return t('v2-yard.today.title'); },
    size: 'side',
    topics: ['event', 'wagon', 'wallet', 'players', 'daily', 'inventory'],
  }, 'todayPanel')));
  if (store) off.push(startWeeklyBadges(ui, store, { event: [eventBadge, () => 'calm'] }));

  // the Farm book's first line: what is ready today, one tap from the card
  ui.today = {
    card(close) {
      if (!st()) return null;
      const v = todayView(st(), store.pid, store.now());
      if (!v.open) return null;
      const pics = [v.gift && !v.gift.claimed ? 'gift_box' : null, v.event?.prize ? 'snowflake' : null, v.event?.snow ? 'snowman_1' : null,
        v.wagon && !v.wagon.mine ? 'wagon_merchant' : null].filter(Boolean).slice(0, 3);
      return h(`button.m-today${v.ready ? '.ready' : ''}`, { type: 'button', 'data-sfx': 'own', dataset: { open: 'today' }, on: { click: () => { close?.(); ui.panels.open('today'); } } },
        h('span.m-today-ics', ...(pics.length ? pics.map((p) => icon(p, { size: 40 })) : [svgIcon('sun', 36)])),
        h('span.m-today-txt', h('b', t('v2-yard.today.title')), h('span', v.ready ? tn('v2-yard.today.ready', v.ready) : t('v2-yard.today.allDone'))),
        h('span.m-today-go', { 'aria-hidden': 'true' }, '›'));
    },
  };
  off.push(() => { delete ui.today; });

  // Winter Lights says hello once a year on this device, when the farm is quiet; a prize that became ready says so once
  if (store) {
    let wait = 0;
    const stop = () => { clearInterval(wait); wait = 0; };
    const due = () => { const s0 = st(); const e = s0 ? eventView(s0, store.now()) : null; return e?.open && kv.get(HELLO_KEY) !== e.y ? e : null; };
    const hello = () => {
      if (!st()) return;
      const e = due();
      if (!e) { stop(); return; }
      if (!(performance.now() - (globalThis.__hh?.playableAt ?? Infinity) > HELLO_MS)) return;
      if (ui.panels.top() || ui.momentsHeld || coachVisible() || globalThis.document?.hidden) return;
      if (ui.quiet === false) return;                                                    // one voice at a time: "New in version 2" says it too
      if (globalThis.document?.body?.classList?.contains('tray-open')) return;           // seeds in hand: it lay over the plots
      stop();
      kv.set(HELLO_KEY, e.y);
      ui.toast(() => t('v2-yard.event.hello'), { own: 'yard.hello', icon: 'snowflake', ms: 10_000, action: { label: () => t('v2-yard.look'), fn: () => ui.panels.open('event') } });
    };
    // no festival for this farm: nothing ticks; its start (the server opens the event, level 5) wakes the wait again
    const wake = () => { if (!wait && due()) wait = setInterval(hello, 3000); };
    wait = setInterval(hello, 3000);
    off.push(stop);
    off.push(store.on('fx', ({ ev }) => { if (ev?.e === 'eventOpened') wake(); }));
    // confirmed only (progress.CELEBRATIONS): both farmers hear it, once
    off.push(store.on('celebrate', ({ ev }) => {
      if (ev?.e === 'levelUp') wake();
      if (ev?.e !== 'eventStep' || ui.panels.isOpen('event')) return;
      const say = () => ui.toast(() => t('v2-yard.event.stepReady'), { own: 'yard.step', kind: 'ok', icon: 'gift_box', ms: 8000, action: { label: () => t('v2-yard.event.take'), fn: () => ui.panels.open('event', { claim: ev.step }) } });
      if (ui.whenFree) ui.whenFree(say); else say();
    }));
    // both lead to the Winter Lights sheet: once it is open they lay on "Place it now" (QA r3 T3-4)
    off.push(ui.panels.on?.('open', (name) => { if (name === 'event') { ui.hush?.('yard.hello'); ui.hush?.('yard.step'); } }) ?? (() => {}));
  }

  // the first open is at once: fetch the panels when the farm has settled and nothing else wants the line
  const idle = globalThis.requestIdleCallback ?? ((fn) => setTimeout(fn, 1));
  const warm = setTimeout(() => idle(() => { load().catch(() => {}); }), 9000);
  off.push(() => clearTimeout(warm));
  return () => { for (const f of off.splice(0)) { try { f(); } catch { /* gone */ } } };
}
