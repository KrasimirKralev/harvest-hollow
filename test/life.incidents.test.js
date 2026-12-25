// v2, life lane: the incident reports are capped (the live farm had 149 files of one kind). One per kind and hour, the
// newest INCIDENTS_KEPT, and always the newest of every kind. What a human may need to get a farm back (quarantine folders,
// corrupt saves) is never removed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { Persist, INCIDENTS_KEPT } from '../server/persist.js';
import { tmpDataDir, quiet, testServer } from './helpers/server.js';

const HOUR = 3_600_000;
const list = (dir) => fs.readdirSync(path.join(dir, 'incidents')).sort();

test('one report per kind and hour; the newest fifty stay, and the newest of every kind', () => {
  const dir = tmpDataDir('life-inc');
  let wall = 1_798_000_000_000;
  const p = new Persist(dir, { log: quiet, now: () => wall });
  fs.mkdirSync(path.join(dir, 'incidents'), { recursive: true });
  p.incident('invariants.json', { problems: ['once, long ago'] });
  p.incident('system-stuck-_crate.json', { code: 'STILL_DUE', n: 0 });
  p.incident('system-stuck-_crate.json', { code: 'STILL_DUE', n: 1 });
  assert.equal(list(dir).length, 2, 'the second of the same kind within the hour is not written');
  fs.mkdirSync(path.join(dir, 'incidents/1790000000000-1-1-replay'));
  fs.writeFileSync(path.join(dir, 'incidents/farm.corrupt-1790000000001-1-2.json'), '{');
  for (let n = 2; n < 200; n++) {
    wall += HOUR + 1;
    p.incident('system-stuck-_crate.json', { code: 'STILL_DUE', n });
  }
  const left = list(dir);
  const crates = left.filter((f) => f.endsWith('-system-stuck-_crate.json'));
  assert.equal(crates.length, INCIDENTS_KEPT);
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'incidents', crates.at(-1)), 'utf8')).n, 199, 'the newest is there');
  assert.ok(left.some((f) => f.endsWith('-invariants.json')), 'the only one of its kind stays, however old');
  assert.ok(left.includes('1790000000000-1-1-replay') && left.includes('farm.corrupt-1790000000001-1-2.json'), 'quarantine is never touched');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('a farm that comes with hundreds of them is tidied when it opens', async () => {
  const dir = tmpDataDir('life-inc');
  fs.mkdirSync(path.join(dir, 'incidents'), { recursive: true });
  for (let i = 0; i < 149; i++) fs.writeFileSync(path.join(dir, `incidents/${1_790_000_000_000 + i * 600_000}-1-${i}-system-stuck-_crate.json`), '{}');
  const s = await testServer({ dataDir: dir, keep: true });
  assert.equal(list(dir).length, INCIDENTS_KEPT);
  assert.match(list(dir).at(-1), new RegExp(`^${1_790_000_000_000 + 148 * 600_000}-`));
  await s.close();
  fs.rmSync(dir, { recursive: true, force: true });
});
