// Version 2, moments lane: deeds that used to be silent have a sound, and a mass deed sounds like one deed (game/feedback.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { coopHarness } from './helpers/client.js';
import { createFeedback, soundsOf } from '../public/js/game/feedback.js';
import { MACHINE_LEAD_MS, machineWorkMs } from '../public/js/game/combo.js';

function rig() {
  const h = coopHarness();
  const sounds = [];
  const audio = { play: (name, o = {}) => { sounds.push({ name, ...o }); return true; }, ladder: (step, o = {}) => sounds.push({ name: 'ladder', step, ...o }),
    coins: (n) => sounds.push({ name: 'coins', n }), duck() {}, setScene() {} };
  const view = { toScreen: () => ({ x: 400, y: 300, visible: true }), fx: { play() {} }, stats: () => ({ weather: 'sunny' }) };
  const fb = createFeedback({ store: h.b.store, controller: { on() { return () => {}; }, stroke: null }, view, audio, ui: { toast() {} } });
  const say = async (list) => { for (const ev of list) h.b.store.emit('fx', { ev, by: h.b.store.pid, local: true }); await null; };
  return { h, sounds, say, fb };
}

test('every deed the version brought has a sound of its own', () => {
  const state = { farm: { objects: {} } };
  for (const ev of [{ e: 'machineRun', id: 'tractor', n: 24 }, { e: 'machineBought', id: 'tractor', tier: 1, coins: 25000 }, { e: 'layoutRemembered', n: 12 },
    { e: 'autoSet', item: 'wheat', n: 20 }, { e: 'fertilizedAll', n: 9 }, { e: 'eventPrize', id: 'winter_lights', n: 1 }, { e: 'snowBall' }, { e: 'snowBall', done: true },
    { e: 'wagonBought', id: 'x', coins: 5 }, { e: 'eventStep' }]) {
    const list = soundsOf(ev, state);
    assert.ok(list.length > 0, `${ev.e} is silent`);
    for (const [name, o = {}] of list) { assert.equal(typeof name, 'string'); assert.ok((o.gain ?? 1) > 0 && (o.gain ?? 1) <= 1); }
  }
  assert.ok(soundsOf({ e: 'autoSet', item: 'wheat', n: null }, state).length < soundsOf({ e: 'autoSet', item: 'wheat', n: 20 }, state).length, 'switching a rule off is only a click');
});

test('goods a "keep N" rule sells ring the till once for all of them', async () => {
  const { sounds, say, fb } = rig();
  await say(['wheat', 'corn', 'egg', 'milk'].map((item, i) => ({ e: 'sold', item, qty: 5, coins: 10 * (i + 1), auto: true })));
  const once = sounds.length;
  assert.ok(once > 0);
  sounds.length = 0;
  await say([{ e: 'sold', item: 'wheat', qty: 5, coins: 100, auto: true }]);
  assert.equal(once, sounds.length, 'four sales sound like one');
  sounds.length = 0;
  await say(['wheat', 'corn', 'egg'].map((item) => ({ e: 'sold', item, qty: 5, coins: 100 })));
  const tidy = sounds.length;
  sounds.length = 0;
  await say([{ e: 'sold', item: 'wheat', qty: 15, coins: 300 }]);
  assert.equal(tidy, sounds.length, '"Tidy up" sells several goods in one tap: one ring');
  fb.dispose();
});

test('a machine is heard as it works: sixteen soft notes at most, inside its run, then the crate', async () => {
  const { sounds, say, fb } = rig();
  const n = 95;
  await say([...Array.from({ length: n }, (_, i) => ({ e: 'harvested', id: `none.${i}`, crop: 'wheat', qty: 2, xp: 1 })), { e: 'machineRun', id: 'tractor', n }]);
  const notes = sounds.filter((s) => s.name === 'ladder');
  assert.equal(notes.length, 16);
  const end = (MACHINE_LEAD_MS + machineWorkMs('tractor', n)) / 1000;
  assert.ok(notes.every((s, i) => s.step === i && s.at >= MACHINE_LEAD_MS / 1000 && s.at <= end + 1e-9));
  assert.ok(sounds.find((s) => s.name === 'crate').at >= end, 'the crate comes last');
  fb.dispose();
});
