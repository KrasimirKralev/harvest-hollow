// v2 skin lane: the paper skin's words stay readable. Every pair the stylesheets put together most often (ink on paper,
// the honey accent's own ink) and the two spots a rule further down once painted over (the a11y audit, 23 Dec).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { contrast } from './helpers/v2-skin.js';

const css = (name) => fs.readFileSync(new URL(`../public/css/${name}.css`, import.meta.url), 'utf8');
/** The value of `prop` that wins for `selector`, by order, among rules whose selector list ends in it. */
const last = (sheet, selector, prop) => [...sheet.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
  .filter((m) => m[1].split(',').some((s) => s.trim().endsWith(selector)))
  .map((m) => [...m[2].matchAll(new RegExp(`(?:^|[;\\s])${prop}:\\s*([^;}]+)`, 'g'))].at(-1)?.[1].trim())
  .filter(Boolean).at(-1);

test('v2 skin: ink on the paper surfaces keeps 4.5:1', () => {
  for (const [ink, ground] of [['--v2-ink', '--v2-paper'], ['--v2-ink-2', '--v2-paper'], ['--v2-ink-2', '--v2-sink'], ['--ink-500', '--v2-card'],
    ['--ink-500', '--v2-sink'], ['--v2-honey-ink', '--v2-honey'], ['--sky-900', '--v2-sky-soft'], ['--go-900', '--v2-leaf-soft']]) {
    const c = contrast(`var(${ink})`, `var(${ground})`);
    assert.ok(c >= 4.5, `${ink} on ${ground}: ${c.toFixed(2)}`);
  }
});

test('v2 skin: the streak number is read on its honey coin, not white on yellow', () => {
  const sheet = css('panels');
  const c = contrast(last(sheet, '.pn-streak-n', 'color'), last(sheet, '.pn-streak-n', 'background'));
  assert.ok(c >= 4.5, `streak number: ${c.toFixed(2)}`);
});

test('v2 skin: every small tag on a card is readable without an outline', () => {
  const sheet = css('panels');
  for (const sel of ['.pn-ribbon.pn-season', '.pn-ribbon.pn-demand', '.pn-ribbon.pn-try']) {
    const c = contrast(last(sheet, sel, 'color'), last(sheet, sel, 'background'));
    assert.ok(c >= 4.5, `${sel}: ${c.toFixed(2)}`);
  }
});

test('v2 skin: locked league rows and dim medals fade their art, never their words', () => {
  for (const sel of ['.lg-step.locked', '.lg-kind.locked']) assert.equal(last(css('panels-league'), sel, 'opacity'), undefined, sel);
  assert.equal(last(css('panels-weekly'), '.wk-medal.dim', 'opacity'), undefined);
});
