// Version 2, L1-19: a farmer who has not walked yet was drawn at the first farm's starting spot, wherever the farmhouse stood
// (the client's own pose and the server's were on the porch: the first step made a jump). Run: node --test test/v2-porch.test.js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { installDom } from './ui-qa2-dom.js';
import { spawnAt } from '../shared/rules/grid.js';
import { START } from '../shared/content/config.js';

const document = installDom();
const realCreate = document.createElement.bind(document);
document.createElement = (tag) => {
  if (tag !== 'canvas') return realCreate(tag);
  const ctx = new Proxy({}, { get: (o, k) => (k in o ? o[k] : () => ({ addColorStop() {} })), set: (o, k, v) => { o[k] = v; return true; } });
  return { width: 0, height: 0, style: {}, getContext: () => ctx };
};
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
const { warn } = console;
console.warn = (...a) => { if (!/failed to load|manifest/.test(String(a[0]))) warn(...a); };
const { setFetcher } = await import('../public/js/render/assets.js');
setFetcher(async () => ({ ok: false, status: 404 }));
const { createAvatarsView } = await import('../public/js/render/avatars-view.js');

test('L1-19: a farmer starts out on the porch of the farmhouse as it stands now, and stays where it walked', () => {
  const state = { farm: { expansions: ['home'], objects: { h: { def: 'farmhouse', x: 22, z: 39, rot: 1 } } }, players: { p1: { name: 'Mia', color: '#FF7A6B', avatar: { body: 'farmer_a' } } } };
  const layers = { avatars: new THREE.Group(), ui3d: new THREE.Group(), fx: new THREE.Group() };
  const v = createAvatarsView(layers, realCreate('div'), () => ({ x: 100, y: 100, visible: true }));
  const spawn = (pid) => spawnAt(state, pid);
  v.setPlayers(state.players, 'p1', spawn);
  const at = v.poseOf('p1'); const porch = spawn('p1');
  assert.deepEqual([at.x, at.z], [porch.x, porch.z]);
  assert.notDeepEqual([at.x, at.z], [START.spawn.p1.x, START.spawn.p1.z], 'the house has moved');
  v.me({ x: 30, z: 30, f: 0, a: 0 });
  v.setPlayers(state.players, undefined, spawn);
  assert.deepEqual([v.poseOf('p1').x, v.poseOf('p1').z], [30, 30], 'a later message about the players moves nobody');
});
