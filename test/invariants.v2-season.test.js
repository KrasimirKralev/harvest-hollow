// The economy invariants fuzz (test/invariants.test.js) in December with version 2's season actions in the mix: Winter
// Lights prizes, the snowman, golden soil and the merchant's wagon. Same checks: key-reversed twin, classified events, round trips, validity,
// ledger, Barn, plot cap; and the two-client convergence.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fuzz, converge, startFarm } from './helpers/econ-fuzz.js';
import { at, SEASON_FUZZED, seasonArgs } from './helpers/v2-season.js';
import { eventDue } from '../shared/rules/event-view.js';

const DEC20 = at(2026, 12, 20);
const moreDue = (s, now) => (eventDue(s, now) ? [{ type: '_event', args: {} }] : []);
const goals = { goalsAction(rnd, s, now) {
  const type = SEASON_FUZZED[Math.floor(rnd() * SEASON_FUZZED.length)];
  return [type, seasonArgs(type, rnd, s, now)];
} };
/** A rich L25 farm near the end of the ladder: prizes of every kind and all three soils are within reach. */
function start(seed) {
  const s = startFarm(seed, { level: 25 });
  s.farm.wallet.coins += 3_000_000;
  s.farm.event = { ...s.farm.event, id: 'winter_lights', y: 2026, n: 190, day: 0 };
  return s;
}

test('season fuzz: key order, classified events, round trips, validity and the economy invariants', () => {
  const accepted = fuzz({ seeds: [3, 5, 9], steps: 180, start, goals, moreDue, t0: DEC20, roundTripEvery: 6 });
  const never = SEASON_FUZZED.filter((t) => !accepted.has(t));
  assert.deepEqual(never, [], `season actions never accepted: ${never.join(', ')}`);
});

test('season fuzz across the end of the window: `_event` closes it, hands over and the farm stays valid', () => {
  const accepted = fuzz({ seeds: [4, 6], steps: 160, start, goals, moreDue, t0: at(2027, 1, 31, 20), roundTripEvery: 6 });
  assert.ok(accepted.has('_event'));
});

test('season prediction == server: random interleavings of two clients through the engine converge', () => {
  converge({ seeds: [3, 5, 9], steps: 90, start, goals, t0: DEC20 });
});
