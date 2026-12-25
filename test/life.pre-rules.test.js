// v2, life lane: the kept copy of a farm from before this build's rules (server/persist.js keepPreRules, server/app.js
// keepBeforeRules). Other people's farms depend on it: it is byte for byte, made before the new build writes anything,
// never overwritten, never rotated away, and a farm whose copy cannot be made is not opened at all. Single mode, the
// multi-farm host and a modded farm's worker go through the same function; each is driven here through its real boot.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Persist, preRulesDir, BACKUP_EVERY_MS } from '../server/persist.js';
import { loadFarm, BootRefused, EXIT_REFUSED } from '../server/app.js';
import { RULES_VERSION } from '../shared/rules/version.js';
import { loadConfig, multiConfig } from '../server/config.js';
import { ROOT, tmpDataDir, recorder, quiet, writeSave, testServer, spawnServer, readJournal } from './helpers/server.js';

const COPY = preRulesDir(RULES_VERSION);
const OWNERS = path.join(ROOT, '.scratch/box-save-1223');
const isRoot = process.getuid?.() === 0;

const sha = (f) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
/** Every file of a farm (relative path -> sha256), without the backups and the incidents. */
function filesOf(dir, rel = '') {
  const out = {};
  for (const e of fs.readdirSync(path.join(dir, rel), { withFileTypes: true })) {
    const p = path.join(rel, e.name);
    if (e.isDirectory()) { if (!['backups', 'incidents'].includes(p)) Object.assign(out, filesOf(dir, p)); } else out[p] = sha(path.join(dir, p));
  }
  return out;
}
const copies = (dir) => fs.readdirSync(path.join(dir, 'backups')).filter((n) => n.startsWith('pre-rules-')).sort();
const read = (f) => JSON.parse(fs.readFileSync(f, 'utf8'));

after(() => { for (const d of made) fs.rmSync(d, { recursive: true, force: true }); });
const made = [];

/** A farm the old build left behind after a crash: a snapshot without `rules`, and journal lines newer than it. */
async function v1Farm({ lines = true } = {}) {
  const { dir } = writeSave({ now: Date.now() - 3_600_000, level: 12, coins: 5000 });
  made.push(dir);
  if (lines) {
    // real lines of a real farm: it catches up, journals, and dies before its first snapshot
    const persist = new Persist(dir, { log: quiet });
    const farm = loadFarm(persist, { log: quiet });
    farm.engine.journal = persist;
    persist.openJournal();
    farm.engine.runDue();
    farm.engine.system('_seen', { pid: 'p1' });
    persist.close();
    fs.copyFileSync(path.join(dir, 'farm.journal.jsonl'), path.join(dir, 'farm.journal.archive.jsonl'));  // (duplicates are skipped by version)
    fs.rmSync(path.join(dir, 'backups'), { recursive: true });
    fs.rmSync(path.join(dir, 'incidents'), { recursive: true, force: true });
  }
  assert.equal(read(path.join(dir, 'farm.json')).rules, undefined, 'a save from before v2 does not say its rules');
  return dir;
}

/** The disk is full once `after` bytes of a kept copy are written: the write stops in the middle, as a real one does. */
function fullDisk(t, after = 1000) {
  const real = fs.writeFileSync;
  const disk = { full: true, hits: 0 };
  t.mock.method(fs, 'writeFileSync', (target, data, ...rest) => {
    if (!disk.full || typeof target !== 'number') return real(target, data, ...rest);
    disk.hits++;
    real(target, Buffer.from(data).subarray(0, after), ...rest);
    throw Object.assign(new Error('ENOSPC: no space left on device, write'), { code: 'ENOSPC' });
  });
  return disk;
}

test('single mode: the first boot keeps the farm byte for byte, the farm goes on, later boots add nothing', async () => {
  const dir = await v1Farm();
  const was = filesOf(dir);
  const rec = recorder();
  let s = await testServer({ dataDir: dir, keep: true, log: rec.log });
  try {
    assert.deepEqual(copies(dir), [COPY]);
    const kept = path.join(dir, 'backups', COPY);
    for (const [f, h] of Object.entries(was)) assert.equal(sha(path.join(kept, f)), h, `${f} is kept as it was`);
    assert.ok(rec.lines.some((l) => l[0] === 'warn' && String(l[1]).includes('are kept for good in') && String(l[1]).includes(COPY)));
    assert.equal(rec.lines.filter((l) => String(l[1]).includes(COPY)).length, 1, 'said once');
    assert.match(fs.readFileSync(path.join(kept, 'READ-ME.txt'), 'utf8'), /To go back to it: stop the server/);
    assert.equal(read(path.join(dir, 'farm.json')).rules, RULES_VERSION, 'the farm is on these rules now');
  } finally { await s.close(); }
  const kept = filesOf(path.join(dir, 'backups', COPY));
  s = await testServer({ dataDir: dir, keep: true });
  await s.close();
  assert.deepEqual(copies(dir), [COPY], 'no second copy of a farm that is on these rules');
  assert.deepEqual(filesOf(path.join(dir, 'backups', COPY)), kept);

  // the copy alone brings the farm back: the same version, the same coins, every journal line
  const back = tmpDataDir('life-back');
  for (const f of ['farm.json', 'farm.journal.jsonl', 'farm.journal.archive.jsonl']) fs.copyFileSync(path.join(dir, 'backups', COPY, f), path.join(back, f));
  const persist = new Persist(back, { log: quiet });
  const farm = loadFarm(persist, { log: quiet });
  assert.equal(farm.engine.v, readJournal(back).at(-1).v, 'every line of the old journal replays');
  assert.equal(farm.state.farm.wallet.coins, 5000);
  persist.close();
  fs.rmSync(dir, { recursive: true, force: true });
  fs.rmSync(back, { recursive: true, force: true });
});

test('the copy is never rotated away and never overwritten, however long the farm runs', async () => {
  const dir = await v1Farm({ lines: false });
  let wall = Date.now();
  const persist = new Persist(dir, { log: quiet, now: () => wall, backupHours: 3, backupDays: 3 });
  const farm = loadFarm(persist, { log: quiet, wall: () => wall });
  const kept = filesOf(path.join(dir, 'backups', COPY));
  persist.openJournal();
  for (let i = 0; i < 40; i++) {                                // forty days of hourly-kept backups, one a day
    wall += 24 * BACKUP_EVERY_MS;
    farm.engine.system('_seen', { pid: 'p1' });
    await persist.snapshot(() => ({ state: farm.state, server: farm.server, version: farm.engine.v }));
  }
  persist.close();
  assert.ok(persist.backupNames().length <= 6, 'the ordinary backups rotate');
  assert.deepEqual(copies(dir), [COPY]);
  assert.deepEqual(filesOf(path.join(dir, 'backups', COPY)), kept);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('single mode, the disk is full: the farm is not opened, not one byte of it changes, a boot with room again works', async (t) => {
  const dir = await v1Farm();
  const was = filesOf(dir);
  const disk = fullDisk(t);
  const rec = recorder();
  await assert.rejects(testServer({ dataDir: dir, keep: true, log: rec.log }), (err) => err instanceof BootRefused && /ENOSPC/.test(err.message));
  assert.ok(disk.hits >= 1);
  const said = rec.lines.filter((l) => l[0] === 'error').map((l) => l[1]).join('\n');
  assert.match(said, /THE FARM WAS NOT OPENED: no copy of it could be made .*ENOSPC.*Free some disk space/s);
  assert.deepEqual(filesOf(dir), was, 'the save and its journals are untouched, no journal file was added');
  assert.deepEqual(copies(dir), [], 'the half-written copy is gone: it can never pass for a complete one');
  await assert.rejects(testServer({ dataDir: dir, keep: true, log: quiet }), BootRefused, 'and again while the disk is full');
  disk.full = false;
  const s = await testServer({ dataDir: dir, keep: true });
  await s.close();
  for (const [f, h] of Object.entries(was)) assert.equal(sha(path.join(dir, 'backups', COPY, f)), h);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('the real process ends with the "needs a human" status, so the service does not loop', { skip: isRoot && 'root may write anywhere' }, async () => {
  const dir = await v1Farm();
  const was = filesOf(dir);
  fs.mkdirSync(path.join(dir, 'backups'), { recursive: true });
  fs.chmodSync(path.join(dir, 'backups'), 0o555);
  const a = spawnServer(dir);
  assert.equal(await a.exit, EXIT_REFUSED);
  assert.match(a.log(), /THE FARM WAS NOT OPENED/);
  assert.deepEqual(filesOf(dir), was);
  fs.chmodSync(path.join(dir, 'backups'), 0o755);
  const b = spawnServer(dir);
  await b.port;
  b.child.kill('SIGTERM');
  assert.equal(await b.exit, 0);
  assert.deepEqual(copies(dir), [COPY]);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('the copy already exists: a boot that died before its first snapshot keeps the FIRST copy, journal included', async () => {
  const dir = await v1Farm();
  const first = new Persist(dir, { log: quiet });
  assert.equal(first.keepPreRules().made, true);
  const kept = filesOf(path.join(dir, 'backups', COPY));
  // the new build journaled a line and died; farm.json is still the old one
  const last = readJournal(dir).at(-1);
  fs.appendFileSync(path.join(dir, 'farm.journal.jsonl'), `${JSON.stringify({ ...last, v: last.v + 1, now: last.now + 5 })}\n`);
  const again = new Persist(dir, { log: quiet }).keepPreRules();
  assert.equal(again.made, false);
  assert.deepEqual(copies(dir), [COPY]);
  assert.deepEqual(filesOf(path.join(dir, 'backups', COPY)), kept, 'the copy without the new line');
  // a copy left half-way by a power cut (the .tmp folder) is not a copy
  fs.rmSync(path.join(dir, 'backups', COPY), { recursive: true });
  fs.mkdirSync(path.join(dir, 'backups', `${COPY}.tmp`));
  fs.writeFileSync(path.join(dir, 'backups', `${COPY}.tmp`, 'farm.json'), '{"half');
  assert.equal(new Persist(dir, { log: quiet }).keepPreRules().made, true);
  assert.deepEqual(copies(dir), [COPY]);
  assert.equal(sha(path.join(dir, 'backups', COPY, 'farm.json')), sha(path.join(dir, 'farm.json')));
  fs.rmSync(dir, { recursive: true, force: true });
});

test('the copy already exists, of another day: the old build ran in between, so a second copy stands beside the first', async () => {
  const dir = await v1Farm({ lines: false });
  assert.equal(new Persist(dir, { log: quiet }).keepPreRules().made, true);
  const one = filesOf(path.join(dir, 'backups', COPY));
  const s = read(path.join(dir, 'farm.json'));
  s.state.farm.wallet.coins += 777;                              // a week of play on the old build
  fs.writeFileSync(path.join(dir, 'farm.json'), JSON.stringify(s));
  const farm = await testServer({ dataDir: dir, keep: true });
  await farm.close();
  assert.deepEqual(copies(dir), [COPY, `${COPY}-2`]);
  assert.deepEqual(filesOf(path.join(dir, 'backups', COPY)), one, 'the first one is as it was');
  assert.equal(read(path.join(dir, 'backups', `${COPY}-2`, 'farm.json')).state.farm.wallet.coins, 5777);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('a new farm, an empty folder and a damaged farm.json: nothing, nothing, and the backup the farm goes on from', async () => {
  const fresh = await testServer({ keep: true });
  await fresh.close();
  assert.deepEqual(copies(fresh.dataDir), [], 'a farm born on these rules has nothing older to keep');
  const again = await testServer({ dataDir: fresh.dataDir, keep: true });
  await again.close();
  assert.deepEqual(copies(fresh.dataDir), [], 'and not on its second boot either');
  // the same farm, as the old build would have left it, with farm.json torn: load() goes on from the newest backup
  const dir = fresh.dataDir;
  const old = read(path.join(dir, 'farm.json'));
  delete old.rules;
  const { gzipSync } = await import('node:zlib');
  for (const f of fs.readdirSync(path.join(dir, 'backups'))) fs.rmSync(path.join(dir, 'backups', f), { recursive: true });
  fs.writeFileSync(path.join(dir, 'backups', 'farm-2026-10-20T10-00.json.gz'), gzipSync(JSON.stringify(old)));
  fs.writeFileSync(path.join(dir, 'farm.json'), '{"schema":2,"sta');
  const s = await testServer({ dataDir: dir, keep: true });
  await s.close();
  assert.deepEqual(copies(dir), [COPY]);
  assert.deepEqual(read(path.join(dir, 'backups', COPY, 'farm.json')), old);
  fs.rmSync(dir, { recursive: true, force: true });
});

// ---- the multi-farm host ----------------------------------------------------------------------------------------------

const multi = (dataDir, extra = {}) => testServer({ ...loadConfig({}), mode: 'multi', multi: multiConfig({}), port: 0, host: '127.0.0.1',
  quiet: true, dev: true, dataDir, keep: true, ...extra });

async function host(ids) {
  const dir = tmpDataDir('life-multi');
  for (const id of ids) {
    const from = await v1Farm();
    fs.cpSync(from, path.join(dir, 'farms', id), { recursive: true });
    fs.rmSync(from, { recursive: true, force: true });
  }
  return dir;
}

test('multi mode: every farm is kept when it is first opened, a farm nobody opens is not touched', async () => {
  const [a, b] = ['oldfarmaaa22', 'oldfarmbbb22'];
  const dir = await host([a, b]);
  const was = filesOf(path.join(dir, 'farms', a));
  const rec = recorder();
  const s = await multi(dir, { log: rec.log });
  const reg = s.hh.reg;
  await reg.acquire(a);
  assert.deepEqual(copies(path.join(dir, 'farms', a)), [COPY]);
  for (const [f, h] of Object.entries(was)) if (f !== 'farm-meta.json') assert.equal(sha(path.join(dir, 'farms', a, 'backups', COPY, f)), h, f);
  assert.ok(!fs.existsSync(path.join(dir, 'farms', b, 'backups')), 'the other farm sleeps on as it was');
  assert.ok(!JSON.stringify(rec.lines).includes(a), 'a farm id never reaches the log');
  const fresh = await reg.create();
  assert.deepEqual(copies(path.join(dir, 'farms', fresh.id)), []);
  // asleep and awake again: no second copy
  reg.rec(a).leaseUntil = 0;
  await reg.unload(reg.rec(a));
  await reg.acquire(a);
  assert.deepEqual(copies(path.join(dir, 'farms', a)), [COPY]);
  await s.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

test('multi mode, the disk is full: that farm stays closed and unchanged, the host and the farms already open go on', async (t) => {
  const [a, b] = ['oldfarmccc22', 'oldfarmddd22'];
  const dir = await host([a, b]);
  const was = filesOf(path.join(dir, 'farms', a));
  const rec = recorder();
  const s = await multi(dir, { log: rec.log });
  const reg = s.hh.reg;
  await reg.acquire(b);
  const disk = fullDisk(t);
  await assert.rejects(reg.acquire(a), /farm unavailable/);
  const now = filesOf(path.join(dir, 'farms', a));
  delete now['farm-meta.json'];
  assert.deepEqual(now, was);
  assert.deepEqual(copies(path.join(dir, 'farms', a)), []);
  assert.equal(reg.rec(a).host, null);
  const said = rec.lines.filter((l) => l[0] === 'error').map((l) => l.slice(1).map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(' ')).join('\n');
  assert.match(said, /THE FARM WAS NOT OPENED.*ENOSPC/);
  assert.match(said, /"farm":"[0-9a-f]{8}"/, 'the line names the farm by its tag');
  assert.ok(!said.includes(a), 'and never by its id');
  assert.equal((await fetch(`http://127.0.0.1:${s.port}/api/status`)).status, 200);
  assert.equal(reg.rec(b).host.status().degraded, false);
  assert.equal(reg.rec(b).hh.engine.system('_seen', { pid: 'p1' }).ok, true, 'the open farm still works');
  disk.full = false;
  await reg.acquire(a);
  assert.deepEqual(copies(path.join(dir, 'farms', a)), [COPY]);
  await s.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

test('multi mode, a farm with a mod (its own worker thread): kept too, its active version included, or not opened',
  { skip: isRoot && 'root may write anywhere' }, async () => {
    const id = 'modfarmeee22';
    const dir = await host([id]);
    const farm = path.join(dir, 'farms', id);
    fs.mkdirSync(path.join(farm, 'harness/mods'), { recursive: true });
    fs.writeFileSync(path.join(farm, 'harness/mods/active.json'), JSON.stringify({ n: 1, by: 'p1', at: 1 }));
    fs.mkdirSync(path.join(farm, 'backups'));
    fs.chmodSync(path.join(farm, 'backups'), 0o555);
    const was = filesOf(farm);
    const rec = recorder();
    const s = await multi(dir, { log: rec.log });
    const reg = s.hh.reg;
    assert.equal(reg.modded(reg.rec(id)), true);
    await assert.rejects(reg.acquire(id), /farm unavailable/);
    const now = filesOf(farm);
    delete now['farm-meta.json'];
    assert.deepEqual(now, was);
    assert.match(JSON.stringify(rec.lines), /THE FARM WAS NOT OPENED/, 'the worker\'s line reaches the host\'s log');
    fs.chmodSync(path.join(farm, 'backups'), 0o755);
    await reg.acquire(id);
    assert.equal(reg.rec(id).host.kind, 'worker');
    assert.deepEqual(copies(farm), [COPY]);
    assert.equal(sha(path.join(farm, 'backups', COPY, 'farm.json')), was['farm.json']);
    assert.deepEqual(read(path.join(farm, 'backups', COPY, 'mods-active.json')), { n: 1, by: 'p1', at: 1 });
    await s.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

test('the owners\' farm (a copy of the live save): kept with the same sha256, and it opens', { skip: !fs.existsSync(path.join(OWNERS, 'farm.json')) && 'no save copy here' }, async () => {
  const dir = tmpDataDir('life-owners');
  for (const f of ['farm.json', 'farm.journal.jsonl', 'farm.journal.archive.jsonl']) fs.copyFileSync(path.join(OWNERS, f), path.join(dir, f));
  const s = await testServer({ dataDir: dir, keep: true, dev: false });
  for (const f of ['farm.json', 'farm.journal.jsonl', 'farm.journal.archive.jsonl']) assert.equal(sha(path.join(dir, 'backups', COPY, f)), sha(path.join(OWNERS, f)), f);
  assert.equal(s.hh.engine.state.farm.wallet.coins >= 7_000_000, true);
  await s.close();
  fs.rmSync(dir, { recursive: true, force: true });
});
