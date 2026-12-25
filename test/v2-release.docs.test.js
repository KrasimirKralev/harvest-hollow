// Version 2, the release pack: what docs/game-mechanics.md and docs/game-features.md say about version 2 is what the
// content says (they are Harvey's sheets: a wrong number there becomes a wrong answer to a player), and the version a
// server reports is the one of package.json and of the lock file.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from './helpers.js';
import { MACHINES, SUPPLIES } from '../shared/content/machines.js';
import { FESTIVALS, FESTIVAL_RULES } from '../shared/content/festivals.js';
import { GROWTH } from '../shared/content/boosts.js';
import { WAGON } from '../shared/content/wagon.js';
import { CRATES } from '../shared/content/wishes4b.js';
import { itemOf } from '../shared/content/index.js';
import { loadConfig } from '../server/config.js';

const flat = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8').replace(/\s+/g, ' ');
const coins = (n) => n.toLocaleString('en-US');

test('docs/game-mechanics.md: the numbers of version 2 are the content\'s', () => {
  const doc = flat('docs/game-mechanics.md');
  const tractor = MACHINES.find((m) => m.id === 'tractor').tiers.map((t) => t.reach);
  assert.deepEqual(tractor.slice(2), [null], 'the last tier reaches every plot');
  assert.ok(doc.includes(`Tractor ${tractor[0]}, ${tractor[1]}, then every plot`));
  const soil = GROWTH.soil.tiers;
  assert.ok(doc.includes(`${soil[0].ribbonBp / 100}, ${soil[1].ribbonBp / 100} or ${soil[2].ribbonBp / 100} %`));
  assert.ok(doc.includes(`${coins(soil[0].coins)}, ${coins(soil[1].coins)} and ${coins(soil[2].coins)} coins`));
  assert.equal(GROWTH.soil.yieldMul, 1, 'once more');
  for (const id of SUPPLIES) assert.ok(doc.toLowerCase().includes(itemOf(id).name.toLowerCase()), id);
  const lights = FESTIVALS.find((f) => f.id === 'winter_lights');
  assert.ok(doc.includes(`at most ${FESTIVAL_RULES.perDay} snowflakes a farmer a day; ${lights.ladder.at(-1).tickets} for all ${lights.ladder.length} prizes`));
  assert.ok(doc.includes(`within the last ${CRATES.keepMs / 3_600_000} hours`));
});

test('docs/game-features.md: the levels and the dates of version 2 are the content\'s', () => {
  const doc = flat('docs/game-features.md');
  const lvl = Object.fromEntries(MACHINES.map((m) => [m.id, m.tiers[0].lvl]));
  assert.match(doc, new RegExp(`Tractor \\[[^\\]]+\\] from level ${lvl.tractor}, Feed Cart \\[[^\\]]+\\] ${lvl.feedcart}, Foreman \\[[^\\]]+\\] ${lvl.foreman}, Tree Shaker \\[[^\\]]+\\] ${lvl.shaker}\\.`));
  assert.ok(doc.includes(`in the Machine Shed, from level ${GROWTH.soil.tiers[0].unlock}.`));
  assert.deepEqual([FESTIVALS.find((f) => f.id === 'winter_lights')].map((f) => [f.enabled, f.start, f.last]), [[true, [12, 15], [1, 31]]]);
  assert.ok(doc.includes(`15 December to 31 January, from level ${FESTIVAL_RULES.unlock}.`));
  assert.ok(doc.includes(`stands by the road from level ${WAGON.unlock}`));
});

test('the version: package.json, the lock file and the server say the same', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  const lock = JSON.parse(fs.readFileSync(path.join(ROOT, 'package-lock.json'), 'utf8'));
  assert.match(pkg.version, /^2\.\d+\.\d+$/);
  assert.deepEqual([lock.version, lock.packages[''].version], [pkg.version, pkg.version]);
  assert.equal(loadConfig({ env: {} }).version, pkg.version);
});
