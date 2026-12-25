// "Bring it all in" on the screen (v2, moments lane): the recap's honey button, the flight over the farm that any tap skips,
// the tally card and its one next step (replant and feed). game/bring-in.js asks the rules; this module only shows. It is
// loaded when a recap may offer it (ui/recap.js onWelcome), never at the start of a session.
//
//   createBringIn(S) -> { offer(awayMs) -> { n, waits } | null, left() -> { n, waits }, start() -> Promise, running }
import { ERR } from '../../../shared/net/protocol.js';
import { feedEverybody } from '../../../shared/rules/actions/animals.js';
import { h, icon, svgIcon, fmt, touchPlayer } from './dom.js';
import { t, tn, name as cname, list } from '../i18n/index.js';
import { beat } from './beat.js';
import { motionStill } from './levelup.js';
import { defOf } from '../../../shared/content/index.js';
import { createBringIn as createRun, offers, planReplant, readyNow } from '../game/bring-in.js';
import { answers } from '../game/answers.js';

const LETGO_MS = 280;                     // the recap's sheet is off the farm
/** The nearest the camera flies, metres: one patch of the farm fills the screen, a crop is still a crop. */
const FLY_DIST = 58;

export function createBringIn(S) {
  const { store, ui, view, controller } = S;
  let running = false;
  let tally = null;
  const ctx = () => store.ctx(store.now(), store.seq + 1);

  /** What the recap says ({ n: how many come in, 0: make room first, waits: ready with no room }), or null: nothing to offer. */
  function offer(awayMs) {
    if (running || !store.ready || !store.state) return null;
    const r = readyNow(store.state, ctx());
    // the threshold is for the offer: a card that made it goes on saying what is left (`left`)
    if (!offers({ ready: r.total, awayMs })) return null;
    const objects = store.state.farm.objects;
    view.fx?.preload?.([...new Set(r.items.map((it) => objects[it.id]?.crop?.def ?? defOf(objects[it.id]?.def)?.product).filter(Boolean))]);
    return sum(r);
  }
  // a flight for a handful because the Barn has no room is no moment: the Market comes first then
  const sum = (r) => ({ n: r.waits && r.items.length < 10 ? 0 : r.items.length, waits: r.waits });
  const left = () => sum(readyNow(store.state, ctx()));

  // ---- the flight ------------------------------------------------------------------------------------------------
  function start() {
    if (running || !store.ready) return Promise.resolve(null);
    const r = readyNow(store.state, ctx());
    if (!r.items.length) {
      // the other one was faster: the press says so (QA r2 D-3)
      ui.toast(t(r.waits ? 'v2-moments.bring.full' : 'v2-moments.tally.shared'), { kind: r.waits ? 'info' : 'love', icon: 'basket' });
      return Promise.resolve(null);
    }
    running = true;
    const cam = view.camera.get();
    const T = 2;                                             // metres a tile (shared/content/config.js TILE_M)
    const from = { x: cam.tx / T, z: cam.tz / T };
    const still = motionStill();
    const n = h('b.bring-n', '0');
    const words = h('span.bring-words', t('v2-moments.bring.now'));
    const veil = h('div.bring-veil', { role: 'button', tabindex: '0', 'aria-label': t('v2-moments.bring.skip.aria') },
      h('div.bring-pill', icon('basket', { size: 34, alt: '' }), h('span.bring-count', n, h('span.bring-of', ` / ${fmt(r.items.length)}`)), words),
      h('div.bring-skip', t(touchPlayer(controller) ? 'v2-moments.bring.skip.tap' : 'v2-moments.bring.skip.click')));
    document.body.append(veil);
    document.body.classList.add('bringing');
    beat.hold(true, 'bring');
    view.hurry?.(true);
    ui.holdMoments?.(true);
    veil.focus?.({ preventScroll: true });
    return new Promise((resolve) => {
      const run = createRun({ store, items: r.items, waits: r.waits, from,
        onEnd(sum) {
          tally = sum;
          running = false;
          cancelAnimationFrame(raf);
          run.dispose();
          beat.hold(false, 'bring');
          view.hurry?.(false);
          view.fx?.fieldWave?.();
          veil.classList.add('out');
          setTimeout(() => { veil.remove(); document.body.classList.remove('bringing'); }, 200);
          setTimeout(() => {
            // the card's close lets the cards and stars that waited come; no card: they come now
            if (!ui.panels.open('bring')) ui.holdMoments?.(false);
            showField(true);
            resolve(sum);
          }, run.hurried ? 260 : 620);
        } });
      const skip = (e) => { e?.preventDefault?.(); e?.stopPropagation?.(); if (!run.hurried) { run.skip(); veil.classList.add('hurry'); } };
      veil.addEventListener('pointerdown', skip);
      veil.addEventListener('keydown', (e) => { if (e.key !== 'Tab') skip(e); });
      let last = null;
      let raf = 0;
      let shown = 0;
      const step = (at) => {
        const dt = last === null ? 16 : at - last;
        last = at;
        const f = run.frame(dt);
        if (f.done !== shown) { shown = f.done; n.textContent = fmt(f.done); }
        veil.classList.toggle('waits', f.waiting);
        if (f.waiting !== Boolean(words.dataset.wait)) {
          words.dataset.wait = f.waiting ? '1' : '';
          words.textContent = t(f.waiting ? 'v2-moments.bring.wait' : 'v2-moments.bring.now');
        }
        const eye = still ? null : run.eye();
        if (eye) {
          const k = Math.min(1, f.t / 700);
          view.camera.ride?.(eye.x, eye.z, cam.dist + (Math.min(cam.dist, FLY_DIST) - cam.dist) * k * k * (3 - 2 * k));
        }
        view.invalidate?.();
        if (!run.ended) raf = requestAnimationFrame(step);
      };
      // the recap leaves first: the flight starts on a farm one can see
      setTimeout(() => { raf = requestAnimationFrame(step); }, LETGO_MS);
    });
  }

  /** The field in the middle of what the tally card leaves free (a phone's sheet covers the lower half), or of the screen. */
  function showField(aside) {
    const plots = Object.values(store.state.farm.objects).filter((o) => o.def === 'plot');
    if (!plots.length || motionStill()) return;
    const mid = (k) => (Math.min(...plots.map((o) => o[k])) + Math.max(...plots.map((o) => o[k])) + 1) / 2;
    let x = mid('x'); let z = mid('z');
    if (aside && globalThis.matchMedia?.('(orientation: portrait) and (max-width: 700px)').matches) {
      const a = view.pick?.({ x: 0, y: 0 });
      const b = view.pick?.({ x: 0, y: -0.52 });
      if (a && b && Number.isFinite(a.px) && Number.isFinite(b.px)) { x += b.px - a.px; z += b.pz - a.pz; }
    }
    view.camera.flyTo([{ x, z }], { ms: 520 });
  }

  // ---- the tally and the next step ---------------------------------------------------------------------------------
  /** What the one green button would do: the same crops again, food for everybody; both in one purse. */
  function next() {
    const st = store.state;
    const plant = planReplant(st, ctx());
    const purse = st.farm.wallet.coins - plant.coins;
    const feed = feedEverybody({ ...st, farm: { ...st.farm, wallet: { ...st.farm.wallet, coins: Math.max(0, purse) } } }, ctx());
    return { plant, feed: { n: feed.feed, homes: feed.homes, coins: feed.coins, short: Object.keys(feed.short).length > 0 } };
  }

  /** The planting wave and the feeding: small acts, one a frame, the field in view. */
  function carryOn(plan, want) {
    // the cards that waited for the tally wait for the planting too: three of them stood over it (QA r1 O-9)
    ui.holdMoments?.(true, 'replant');
    const over = () => setTimeout(() => ui.holdMoments?.(false, 'replant'), 900);
    const jobs = [];
    if (want.plant) for (const g of plan.plant.groups) for (let i = 0; i < g.ids.length; i += 8) jobs.push(['plant', { ids: g.ids.slice(i, i + 8), crop: g.crop }]);
    if (want.feed) for (let i = 0; i < plan.feed.homes.length; i += 3) jobs.push(['tend', { ids: plan.feed.homes.slice(i, i + 3), buy: true, confirm: [ERR.BIG_SPEND] }]);
    // the other one did it while the card was up, or a moment before each of these (QA r2 R-4)
    const none = () => ui.toast(t('v2-moments.next.none'), { kind: 'love', icon: 'basket' });
    if (!jobs.length) { none(); over(); return; }
    const acts = new Map();
    const heard = answers(store);
    let lost = false;
    let at = -Infinity;
    const step = (now) => {
      if (now - at >= 60) {
        at = now;
        const [type, args] = jobs.shift();
        const res = store.act(type, args);
        if (res.ok) acts.set(store.seq, res.tx.events);
        else if (res.code === ERR.OFFLINE || res.code === ERR.NOT_JOINED) { jobs.length = 0; lost = true; }
      }
      if (jobs.length) { requestAnimationFrame(step); return; }
      if (acts.size) view.fx?.fieldWave?.();
      heard.after(acts, (events) => {
        const n = (e) => events.filter((ev) => ev.e === e).length;
        const [planted, fed] = [n('planted'), n('fed')];
        const said = [planted ? tn('v2-moments.next.planted', planted) : null, fed ? tn('v2-moments.next.fed', fed) : null].filter(Boolean);
        if (said.length) ui.toast(list(said), { icon: planted ? plan.plant.groups[0].crop : 'livestock_feed' }); else if (!lost) none();
        over();
      });
    };
    requestAnimationFrame(step);
  }

  const ROWS = [['plots', 'basket'], ['trees', 'apple'], ['animals', 'egg'], ['trays', 'bread'], ['crates', 'loot_crate']];

  ui.panels.register('bring', {
    get title() { return t(tally?.left ? 'v2-moments.tally.title.some' : 'v2-moments.tally.title'); },
    size: 'card',
    modal: true,
    onClose: () => { ui.holdMoments?.(false); },
    topics: ['objects', 'inventory', 'wallet'],
    mount(body, panel) {
      const s = tally;
      if (!s) return {};
      let plan = next();
      const want = { plant: plan.plant.n > 0, feed: plan.feed.n > 0 && !plan.feed.short };
      const rows = ROWS.filter(([k]) => s[k] > 0).map(([k, ic], i) => h('li', { style: { '--i': String(i) } }, icon(ic, { size: 40, alt: '' }),
        h('b', fmt(s[k])), h('span', tn(`v2-moments.row.${k}`, s[k]))));
      const facts = [s.units ? tn('v2-moments.sum.units', s.units) : null, s.prized ? tn('v2-moments.tally.prized', s.prized) : null,
        s.xp ? t('v2-moments.tally.xp', { n: s.xp }) : null, s.coins ? tn('v2-moments.sum.coins', s.coins) : null].filter(Boolean);
      const say = (el, words) => { if (el.textContent !== words) el.textContent = words; };
      const verb = h('span');
      const coinsN = h('span');
      const price = h('span.bring-price', icon('coins', { size: 24, alt: t('v2-moments.coins') }), coinsN);
      const go = h('button.btn.bring-go', { type: 'button' }, verb, price);
      const picks = [];
      /** One line of "what next": `now()` says what it would do as the farm stands ({ n, off, text }). */
      const pick = (key, ic, label, now) => {
        const sub = h('span');
        const b = h('button.bring-pick', { type: 'button', role: 'checkbox' },
          h('span.bring-box', svgIcon('check', 18)), icon(ic, { size: 34, alt: '' }), h('span.bring-pick-t', h('b', label), sub));
        b.addEventListener('click', () => { want[key] = !want[key]; paint(); });
        picks.push({ b, draw() {
          const x = now();
          if (x.off) want[key] = false;
          b.disabled = x.off;
          b.setAttribute('aria-checked', String(want[key]));
          say(sub, x.text);
        } });
      };
      if (plan.plant.n) {
        pick('plant', plan.plant.groups[0].crop, t('v2-moments.next.plant.label'), () => {
          const g = plan.plant.groups;
          return { off: !plan.plant.n, text: plan.plant.n ? `${tn('v2-moments.tally.plots', plan.plant.n)} · ${g.slice(0, 3).map((x) => cname(x.crop)).join(', ')}${g.length > 3 ? ' …' : ''}` : t('v2-moments.next.none') };
        });
      }
      if (plan.feed.n || plan.feed.short) {
        pick('feed', 'livestock_feed', t('v2-moments.next.feed.label'), () => ({ off: plan.feed.short || !plan.feed.n,
          text: plan.feed.short ? t('v2-moments.next.feed.short') : plan.feed.n ? tn('v2-moments.next.animals', plan.feed.n) : t('v2-moments.next.none') }));
      }
      const paint = () => {
        for (const p of picks) p.draw();
        const coins = (want.plant ? plan.plant.coins : 0) + (want.feed ? plan.feed.coins : 0);
        go.disabled = !want.plant && !want.feed;
        say(verb, t(`v2-moments.next.${want.plant && want.feed ? 'both' : want.plant ? 'plant' : 'feed'}`));
        say(coinsN, fmt(coins));
        price.hidden = !coins;
      };
      go.addEventListener('click', () => { carryOn(next(), want); panel.close(); if (want.plant) showField(false); });
      // both came back at the same moment and the other one's hands were on everything first
      const shared = !rows.length && !s.left && !s.offline;
      const notes = [shared ? t('v2-moments.tally.shared') : s.offline ? t('v2-moments.left.offline') : s.left ? tn('v2-moments.left.barn', s.left) : null,
        s.level ? t('v2-moments.sum.level', { level: s.level }) : null].filter(Boolean);
      const sell = s.left && !s.offline ? h('button.btn.btn--paper.btn--small', { type: 'button', on: { click: () => { panel.close(); ui.panels.open('market', { tab: 'sell' }); } } }, t('v2-moments.left.sell')) : null;
      body.append(h('div.bring-card',
        rows.length ? h('ul.bring-rows', rows) : null,
        facts.length ? h('p.bring-facts', facts.map((x) => h('span', x))) : null,
        ...notes.map((x, i) => h('p.bring-note', h('span', x), i === 0 ? sell : null)),
        picks.length ? h('div.bring-picks', { role: 'group', 'aria-label': t('v2-moments.next.group') }, picks.map((p) => p.b)) : null,
        plan.plant.guessed && want.plant ? h('p.bring-small', tn('v2-moments.next.guessed', plan.plant.guessed)) : null,
        h('div.acts.bring-acts', h('button.btn.btn--paper', { type: 'button', on: { click: () => panel.close() } }, t(picks.length ? 'v2-moments.next.later' : 'moments.recap.farm')), picks.length ? go : null)));
      if (picks.length) paint();
      // the other one plants and feeds too while this card is read
      return { update() { if (picks.length) { plan = next(); paint(); } } };
    },
  });

  return { offer, left, start, get running() { return running; }, get tally() { return tally; } };
}
