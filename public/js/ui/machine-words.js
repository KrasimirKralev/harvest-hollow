// The words of version 2's rules (rules lane): the Machine Shed, "Same again", "Feed all, 934 coins", keep rules and
// Fertilizer on everything, as sentences in the language in effect. Pure: every function takes what the rules' own
// views return (shared/rules/actions/machines.js machineView / refillView, animals.js feedEverybody, farming.js
// spreadView, auto-sale.js autoView / tidyView, storage.js barnUpgradePlan), so a panel only draws.
import { machineOf } from '../../../shared/content/index.js';
import { ERR } from '../../../shared/net/protocol.js';
import { t, tn, list, name, ctext, fmtNum, Q } from '../i18n/index.js';

/** "Tractor" / "Трактор", and what it does in one line. */
export const machineName = (id) => name(id, { family: 'machines' });
export const machineAbout = (id) => ctext('machines', id, 'desc', machineOf(id)?.text ?? '');

/** What one run reaches: "24 plots a run", "Every plot". `reach` null = all. */
export const reachText = (id, reach) => {
  const works = machineOf(id).works;
  return reach === null ? t(`v2-rules.reach.${works}.all`) : tn(`v2-rules.reach.${works}`, reach);
};

export const tierText = (n) => t('v2-rules.tier', { n });

/** Why the next tier cannot be bought ("Opens at farm level 18", "Costs 380,000 coins"), or null (or at the top). */
export function nextWhy(next) {
  if (!next?.code) return null;
  return next.code === ERR.LOCKED ? t('v2-rules.next.level', { n: next.lvl }) : tn('v2-rules.next.coins', next.coins);
}

const cap = (s) => (s ? s[0].toLocaleUpperCase() + s.slice(1) : s);
const part = (key, n) => (n > 0 ? tn(`v2-rules.run.${key}`, n) : null);

/** What a run would do now: "Harvests 29 plots, plants 29 plots, and spends 4,360 coins on seeds", or '' (nothing). */
export function runText(id, run) {
  if (!run || run.code) return '';
  const sum = (rows, k) => (rows ?? []).reduce((a, r) => a + r[k], 0);
  const parts = {
    tractor: () => [part('harvest', sum(run.harvest, 'plots')), part('plant', sum(run.plant, 'plots')), part('seeds', run.coins)],
    feedcart: () => [part('collect', run.collect), part('feed', run.feed), part('feedCost', run.coins)],
    foreman: () => [part('trays', run.trays), part('queue', run.queue)],
    shaker: () => [part('shake', run.n)],
  }[id]();
  return cap(list(parts));
}

/** The empty plots "the same again" cannot plant (nothing grew there yet): "66 empty plots ...: pick a crop", or null. */
export const idleText = (run) => (run?.idle > 0 ? tn('v2-rules.run.idle', run.idle) : null);

/**
 * Why a button is grey, or null when it works. `what` = a machine id, 'refill' (one workshop) or 'spread'; `code` = the
 * view's code; `crop` = the Tractor's choice.
 */
export function whyText(what, code, { crop } = {}) {
  if (!code || code === ERR.BIG_SPEND || code === ERR.RESERVED) return null;          // a question, not a refusal
  if (code === ERR.STORAGE_FULL) return t('v2-rules.why.full');
  if (what === 'tractor' && crop === 'layout' && code === ERR.EMPTY) return t('v2-rules.why.tractor.layout');
  const key = `v2-rules.why.${what === 'refill' ? 'foreman' : what}.${code}`;
  const text = t(key);
  return text === key ? t(`err.${code}`) : text;
}

/** The "Feed all" button of feedEverybody(): "Feed all, 934 coins", "Collect and feed all", "Collect from all". */
export function feedAllText(p) {
  if (!p.feed) return t('v2-rules.btn.collectAll');
  const key = p.collect ? 'v2-rules.btn.tendAll' : 'v2-rules.btn.feedAll';
  return p.coins > 0 ? tn(`${key}.coins`, p.coins) : t(key);
}

export const refillText = () => t('v2-rules.btn.refill');
export const layoutText = () => t('v2-rules.btn.layout');
export const spreadText = (v) => t('v2-rules.btn.spread', { n: v.ids.length });
/** "Make 2": the missing crates of barnUpgradePlan(). */
export const makeText = (make) => t('v2-rules.btn.make', { n: make.runs });

/** "Keep 20, sell the rest". */
export const ruleText = (n) => t('v2-rules.auto.rule', { n });

/** What a rule sells next (an autoView or a tidyView row): "Sells 61 Wool for 18,361 coins the next time ...". */
export const ruleSells = (r) => (r.qty > 0 ? tn('v2-rules.auto.sells', r.coins, { q: Q(r.item, r.qty, 'items') }) : t('v2-rules.auto.idle'));

/** Who the units above the rule's own number wait for ("24 wait for: a pinned order, a neighbour"), or null. */
export function ruleWaits(r) {
  if (r.floor <= r.n) return null;
  const who = r.kept >= r.floor ? ['kept'] : r.claims.map((c) => c.k);
  return t('v2-rules.auto.waits', { n: fmtNum(r.floor), list: list(who.map((k) => t(`v2-rules.auto.for.${k}`))) });
}
