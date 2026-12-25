// v2, moments lane: what stands in the HUD is a class on #hud, never a `:has()` question (a digit restyled forty elements).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { HUD_FLAGS, hudFlags } from '../public/js/ui/hud-state.js';

const dir = new URL('../public/css/', import.meta.url);
const GAME = ['style', 'shell', 'panels', 'panels-weekly', 'panels-collect', 'panels-league', 'panels-home', 'panels-rel', 'panels-w4', 'mobile', 'mobile-panels', 'feel', 'farm', 'harness'];

test('no layout rule asks #hud, #pointers or a HUD column with :has()', () => {
  for (const f of GAME) {
    const css = fs.readFileSync(new URL(`${f}.css`, dir), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    const bad = css.match(/(?:#hud|#pointers|\.hud-[a-z]+|(?<!-)body|html)(?:[.:#][^\s,{}]*)?:has\([^{}]*/g) ?? [];
    assert.deepEqual(bad.map((s) => `${f}: ${s.slice(0, 80)}`), []);
  }
});

test('every flag the CSS uses is kept, every flag kept is used', () => {
  const all = GAME.map((f) => fs.readFileSync(new URL(`${f}.css`, dir), 'utf8')).join('\n')
    + fs.readFileSync(new URL('../js/game/mode-chip.js', dir), 'utf8');
  const used = new Set([...all.matchAll(/#hud(?:\.(has-[a-z-]+))+/g)].flatMap((m) => [...m[0].matchAll(/has-[a-z-]+/g)].map((x) => x[0])));
  assert.deepEqual([...used].sort(), Object.keys(HUD_FLAGS).sort());
});

test('a flag is the plain answer to its question', () => {
  const there = new Set([HUD_FLAGS['has-buffs']]);
  assert.deepEqual(hudFlags((s) => there.has(s)), { 'has-banner': false, 'has-buffs': true, 'has-duel': false, 'has-stroke': false, 'has-mode': false, 'has-undo': false, 'has-hint': false });
});
