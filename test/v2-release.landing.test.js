// Version 2, the front door: the farm in its pictures is a farm the rules made (tools/landing-farm.mjs), the pictures the
// page asks for are the ones the tool writes, and the page keeps its promises: light files, no blur, ink that reads.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from './helpers.js';
import { winterFarm, winterNow, FARMERS, FARM_NAME } from '../tools/landing-farm.mjs';
import { validateState } from '../shared/rules/state.js';
import { eventOpen } from '../shared/rules/event-view.js';

const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const HOUR = 3_600_000;

test('the staged farm: made by the rules, valid, in the middle of Winter Lights, with invented names', () => {
  const { state, server, tokens, now } = winterFarm();
  assert.deepEqual(validateState(state), []);
  assert.deepEqual(Object.fromEntries(Object.entries(state.players).map(([pid, p]) => [pid, p.name])), FARMERS);
  assert.equal(state.farm.name, FARM_NAME);
  assert.ok(eventOpen(state, now), 'Winter Lights is on');
  const plots = Object.values(state.farm.objects).filter((o) => o.def === 'plot');
  assert.ok(plots.length >= 50 && plots.every((o) => o.crop && o.crop.readyAt <= now), 'a whole field, all of it ripe');
  assert.deepEqual(Object.keys(state.farm.machines).filter((id) => ['tractor', 'feedcart', 'foreman', 'shaker'].includes(id)).length, 4);
  // the save carries only hashes; the farmers' keys stay with the caller
  assert.ok(!JSON.stringify({ state, server }).includes(tokens.p1));
  assert.notEqual(winterFarm().tokens.p1, tokens.p1, 'new keys every time');
});

test('the staged farm is the same in July: its clock stands in the coming December', () => {
  const july = new Date(2027, 6, 15, 12, 30).getTime();
  const at = winterNow(july);
  assert.ok(at > july && new Date(at).getMonth() === 11, 'the coming December');
  const { state } = winterFarm({ now: at });
  assert.deepEqual(validateState(state), []);
  assert.ok(eventOpen(state, at));
  const jan = new Date(2027, 0, 10, 9).getTime();
  assert.equal(winterNow(jan), jan, 'while Winter Lights is on, the farm lives in the present');
  assert.ok(winterNow(new Date(2026, 11, 15, 1).getTime()) > new Date(2026, 11, 15, 1).getTime() + 24 * HOUR, 'its first hours are not a season yet everywhere');
});

test('the page\'s screenshots are the ones the tool writes, in the same order, each in two sizes', () => {
  const page = [...read('public/js/landing.js').match(/const SHOTS = \[([\s\S]*?)\];/)[1].matchAll(/'(\d)-([a-z]+)', 'front\.shot\.([a-z]+)'/g)];
  const tool = [...read('tools/landing-assets.mjs').match(/const SHOTS = \[([^\]]*)\]/)[1].matchAll(/'([a-z]+)'/g)].map((m) => m[1]);
  assert.deepEqual(page.map((m) => m[2]), tool);
  assert.deepEqual(page.map((m) => Number(m[1])), tool.map((_, i) => i + 1));
  for (const m of page) assert.equal(m[3], m[2], 'the caption is the picture\'s');
  const files = fs.readdirSync(path.join(ROOT, 'public/assets/landing')).filter((f) => /^shot-/.test(f)).sort();
  assert.deepEqual(files, tool.flatMap((n, i) => [`shot-${i + 1}-${n}.webp`, `shot-${i + 1}-${n}_960.webp`]).sort(), 'no picture left behind');
  for (const f of files) {
    const kb = fs.statSync(path.join(ROOT, 'public/assets/landing', f)).size / 1024;
    assert.ok(kb <= (f.includes('_960') ? 130 : 280), `${f}: ${kb.toFixed(0)} KB`);
  }
});

const lum = (hex) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };

test('landing.css: the version 2 paper, no blur, nothing under 13 px, small words that read, still when asked', () => {
  const css = read('public/css/landing.css').replace(/\/\*[\s\S]*?\*\//g, '');
  const of = (name) => css.match(new RegExp(`--${name}: (#[0-9A-Fa-f]{6})`))[1];
  const game = read('public/css/style.css');
  for (const [mine, theirs] of [['paper', 'paper'], ['ink', 'ink'], ['ink-2', 'ink-2'], ['honey', 'honey'], ['honey-2', 'honey-2'], ['honey-line', 'honey-line']]) {
    assert.equal(of(mine).toLowerCase(), game.match(new RegExp(`--v2-${theirs}: (#[0-9A-Fa-f]{6})`))[1].toLowerCase(), `--${mine} is the game's --v2-${theirs}`);
  }
  assert.ok(!/blur\(|backdrop-filter/.test(css), 'no blur');
  for (const [ink, on] of [['ink', 'paper'], ['ink', 'honey-2'], ['ink-2', 'paper'], ['ink-2', 'sink'], ['ink', 'sky-top']]) {
    assert.ok(contrast(of(ink), of(on)) >= 4.5, `${ink} on ${on}: ${contrast(of(ink), of(on)).toFixed(2)}`);
  }
  const small = [...css.matchAll(/font(?:-size)?:[^;]*?(\d*\.\d+)rem/g)].map((m) => Number(m[1])).filter((n) => n < 0.8125);
  assert.deepEqual(small, [], 'every size is at least 13 px');
  assert.match(css, /@media \(prefers-reduced-motion: reduce\) \{[\s\S]*\.ld-flakes i \{ animation: none/);
  for (const [, body] of css.matchAll(/@keyframes [\w-]+ \{((?:[^{}]*\{[^{}]*\})*)\s*\}/g)) {
    for (const [, props] of body.matchAll(/\{([^{}]*)\}/g)) for (const p of props.split(';').map((x) => x.split(':')[0].trim()).filter(Boolean)) assert.ok(['transform', 'opacity'].includes(p), `a keyframe moves ${p}`);
  }
  assert.equal(read('public/landing.html').match(/theme-color" content="(#[0-9A-F]{6})"/i)[1].toLowerCase(), of('sky-top').toLowerCase(), 'the browser\'s bar continues the sky');
});

const readme = read('README.md');
test('README.md: the machines table is the content\'s', { skip: !readme.includes('| machine | does |') && 'this README has no machines table' }, async () => {
  const { MACHINES } = await import('../shared/content/machines.js');
  for (const m of MACHINES) {
    const row = readme.split('\n').find((l) => l.includes(`| ${m.name} |`));
    assert.ok(row, m.name);
    for (const t of m.tiers) {
      assert.ok(row.includes(`L${t.lvl}, ${t.coins.toLocaleString('en-US')}`), `${m.name} L${t.lvl}`);
      if (t.reach) assert.match(row, new RegExp(`${t.coins.toLocaleString('en-US')}(?: coins)?, ${t.reach} (plots|homes|workshops?|trees)`));
    }
  }
});
