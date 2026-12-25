// version 2, phase 2 (lane playui): the Machine Shed's own small choices. What a run does is the rules' business
// (test/v2-rules.machines.test.js); here: the arguments a card sends, and what it shows of a run.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runArgs, firstMode, runChips } from '../public/js/ui/panels/shed.js';
import { shedLine } from '../public/js/ui/panels/market.js';
import { machineView } from '../shared/rules/actions/machines.js';
import { makeCtx } from '../shared/rules/index.js';
import { storyFarm } from './helpers/ui-panels.js';

const NOW = 1_800_000_000_000;

test('a run is sent with what the card showed: the Feed Cart buys feed, the Tractor plants the pick', () => {
  assert.deepEqual(runArgs('feedcart', {}), { buy: true });
  assert.deepEqual(runArgs('foreman', { mode: 'crop', crop: 'wheat' }), {});
  assert.deepEqual(runArgs('tractor', { mode: 'same', crop: 'wheat' }), {});
  assert.deepEqual(runArgs('tractor', { mode: 'crop', crop: 'wheat' }), { crop: 'wheat' });
  assert.deepEqual(runArgs('tractor', { mode: 'layout', crop: 'wheat' }), { crop: 'layout' });
});

test('the Tractor opens on "One crop" only when no plot remembers anything', () => {
  assert.equal(firstMode({ code: 'EMPTY', idle: 60 }), 'crop');
  assert.equal(firstMode({ code: 'EMPTY', idle: 0 }), 'same');
  assert.equal(firstMode({ code: null, idle: 66 }), 'same');
  assert.equal(firstMode(null), 'same');
});

test('the chips add up to the rules\' own run, and a run that cannot start shows none', () => {
  const { state } = storyFarm({ now: NOW });
  state.farm.machines = { tractor: { tier: 3, by: 'p1', at: NOW } };
  const v = machineView(state, 'tractor', makeCtx(state, { now: NOW + 9e8, pid: 'p1', cid: 'zz', seq: 1, grace: 0 }));
  const c = runChips('tractor', v.run);
  const sum = (rows, k) => rows.reduce((n, r) => n + r[k], 0);
  assert.equal(sum(c.brings, 'n'), sum(v.run.harvest, 'units'));
  assert.equal(sum(c.starts, 'n'), sum(v.run.plant, 'plots'));
  assert.deepEqual(runChips('tractor', { ...v.run, code: 'NOT_READY' }), { brings: [], starts: [], goes: [] });
});

test('the Market\'s first tile says when the Tractor comes, what it costs, then how many machines stand', () => {
  const { state } = storyFarm({ now: NOW });
  state.farm.xp = 0;
  assert.match(shedLine(state), /Tractor.*level 10/);
  state.farm.xp = 10_000_000;
  assert.match(shedLine(state), /Tractor.*25,000/);
  state.farm.machines = { tractor: { tier: 1, by: 'p1', at: NOW } };
  assert.match(shedLine(state), /1 of 4/);
});
