// v2, moments lane: the run of a harvest (game/combo.js), its tally (ui/toolbar.js strokeTally) and the juice atlas.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MARKS, comboRadius, markLevel, markPassed } from '../public/js/game/combo.js';
import { strokeTally, TALLY_FROM } from '../public/js/ui/toolbar.js';
import { glyphsOf, iconCell, FIRST_ICON } from '../public/js/render/juice.js';

test('a mark is passed once, also by a brush that jumps over it, and every 50 after the last', () => {
  assert.equal(markPassed(9, 10), 10);
  assert.equal(markPassed(10, 11), 0);
  assert.equal(markPassed(8, 27), 25);
  assert.equal(markPassed(94, 95), 95);
  assert.equal(markPassed(95, 144), 0);
  assert.equal(markPassed(144, 145), 145);
  assert.equal(markPassed(150, 200), 195);
  assert.deepEqual(MARKS.map(markLevel), [1, 2, 3, 4]);
});

test('the combo ring grows with the run and stops before it hides the field', () => {
  assert.ok(comboRadius(5) < comboRadius(25) && comboRadius(25) < comboRadius(50));
  assert.equal(comboRadius(400), comboRadius(4000));
  assert.ok(comboRadius(4000) < 3.5);
});

test('the tally: plots, prized, XP; nothing for a short pull, no "0 prized"', () => {
  assert.equal(strokeTally({ reaped: TALLY_FROM - 1, xp: 5 }), null);
  assert.deepEqual(strokeTally({ reaped: 95, prized: 4, xp: 2340 }), ['95 plots', '4 prized', '2,340 XP']);
  assert.deepEqual(strokeTally({ reaped: 12, prized: 0, xp: 30 }), ['12 plots', '30 XP']);
  assert.equal(strokeTally({ count: 30 }), null);           // a planting stroke brought nothing in
});

test('the digits have their cells and an unknown sign is left out; the icon used longest ago gives way', () => {
  assert.equal(glyphsOf('+40').length, 3);
  assert.equal(glyphsOf('+4€0').length, 3);
  const cells = new Map([['a', { cell: FIRST_ICON, used: 3 }], ['b', { cell: FIRST_ICON + 1, used: 1 }]]);
  assert.deepEqual(iconCell(cells, FIRST_ICON, FIRST_ICON + 3), { cell: FIRST_ICON + 2, drop: null });
  assert.deepEqual(iconCell(cells, FIRST_ICON, FIRST_ICON + 2), { cell: FIRST_ICON + 1, drop: 'b' });
});
