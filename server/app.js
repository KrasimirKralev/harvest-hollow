// Harness Hollow server: boot = config -> persist.load -> migrate/backfill -> replay -> catch-up of due system
// actions -> snapshot -> http + ws -> timers -> signals.
// `node server/index.js` (the entry) runs main(); tests import startServer() to run one in-process on a temp data dir.
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { loadConfig, ConfigError } from './config.js';
import { ServerClock } from './clock.js';
import { Persist } from './persist.js';
import { RULES_VERSION } from '../shared/rules/version.js';
import { Engine } from './engine.js';
import { Sessions } from './sessions.js';
import { Presence } from './presence.js';
import { Together } from './together.js';
import { Scheduler } from './scheduler.js';
import { handleMessage } from './router.js';
import { createApp, WS_DEFLATE } from './http.js';
import { StaticFiles } from './static.js';
import { createLogger } from './log.js';
import { Perf } from './perf.js';
import { banner, lanAddresses } from './banner.js';
import { migrate, backfill, backfillStarter, CURRENT } from './migrations.js';
import { createFarm, validateState, DEFAULT_TZ } from '../shared/rules/state.js';
import { spawnAt } from '../shared/rules/grid.js';
import { CONTENT_HASH } from '../shared/content/index.js';
import { LIMITS, CLOSE, parseClientMessage } from '../shared/net/protocol.js';

/** Exit status for "the data needs a human" (sysexits EX_CONFIG): the systemd unit does not restart on it. */
export const EXIT_REFUSED = 78;

/** The boot was refused on purpose (data a human must look at); the message says what to do. */
export class BootRefused extends Error {}

/**
 * v2: other people's farms depend on the way back. Before this build's rules touch a farm for the first time its files
 * are kept as they are (persist.keepPreRules: backups/pre-rules-v<R>/); a farm whose copy cannot be made is NOT opened,
 * so nothing of it changes, and it opens by itself once there is room again. The same in single mode (the boot is
 * refused, exit 78), for a farm of the multi-farm host (that farm is unavailable, the host and the others go on) and in
 * a modded farm's worker.
 */
export function keepBeforeRules(persist, log) {
  if (persist.preRules !== undefined) return persist.preRules;      // done, and said, by openFarm()
  let kept;
  try {
    kept = persist.keepPreRules(RULES_VERSION);
  } catch (err) {
    const why = `${err.code ? `${err.code}: ` : ''}${err.message}`;
    log.error(`THE FARM WAS NOT OPENED: no copy of it could be made before the move to rules ${RULES_VERSION} (${why}). `
      + 'Its files are unchanged. Free some disk space (or fix the disk), then start it again.', { dir: persist.dir });
    throw new BootRefused(`the farm in ${persist.dir} was not opened: keeping a copy of it before the move to rules `
      + `${RULES_VERSION} failed (${why}). Nothing was changed. Free some disk space, then start again.`);
  }
  if (kept && kept.made) {
    log.warn(`this farm moves from rules ${kept.from ?? '15 or older'} to ${RULES_VERSION}: its files as they were are kept for good in ${kept.dir}`);
  } else if (kept) {
    log.info(`the copy of this farm from before rules ${RULES_VERSION} is there already (${kept.dir})`);
  }
  return kept;
}

/**
 * Load (or create) the farm and replay the journal. Exported for the persistence tests.
 *
 * - A missing farm.json with backups present recovers from the newest backup plus the journal archive (exact).
 * - Journal lines without any snapshot or backup to replay them on cannot be trusted onto a fresh farm (its seed
 *   and start differ), so the boot is refused.
 * - A journal line that does not replay (a content or rules change between a crash and the restart, a gap from an
 *   older backup, a migration bug) never silently drops the acknowledged lines after it (review-m0 H2, #10): the
 *   snapshot and every journal file are copied to incidents/<ts>-replay/ first, and the boot is REFUSED unless
 *   `replayAnyway` (HH_REPLAY_ANYWAY=1), which keeps the state at the last good line and discards the journals
 *   (their copy stays in incidents/) so the dropped lines can never replay on top of newer actions later.
 * - Saves from an older schema are copied to backups/farm.pre-migrate-v<N>.json, migrated, then backfilled with
 *   fields newer rules added (server/migrations.js).
 * - The farm's calendar zone: a new farm takes `tz`. An existing save keeps its own `meta.tz` unless `tzExplicit`
 *   (HH_TZ is set): moving the zone can move the farm day, so a machine-zone change (a laptop moved, a container
 *   with UTC) must never do it silently (SV-04).
 * - `togetherPaidMin`: the together minutes the replayed lines handed out (Together restores the rest, SV-07).
 * - `wall`: the wall clock (v2, for tests that boot a save at its own date; default Date.now).
 */
export function loadFarm(persist, { dev = false, log = console, tz = DEFAULT_TZ, tzExplicit = true, replayAnyway = false,
  replay = null, wall = Date.now } = {}) {
  keepBeforeRules(persist, log);                 // before load(): it may already move a corrupt save aside
  const { snapshot, lines, warnings, source } = persist.load();
  for (const w of warnings) log.warn(`persist: ${w}`);
  if (!snapshot && lines.length) {
    const dest = persist.quarantine('no-snapshot', { error: 'journal lines without a snapshot or backup', lines: lines.length,
      firstV: lines[0].v, lastV: lines.at(-1).v });
    if (!replayAnyway) {
      throw new BootRefused(`the data dir has ${lines.length} journal line(s) (v${lines[0].v}..v${lines.at(-1).v}) but no farm.json `
        + `and no backup to replay them on; copied to ${dest}. Restore farm.json (or a backups/ file), or set HH_REPLAY_ANYWAY=1 to `
        + 'start a NEW farm.');
    }
    log.error(`persist: starting a new farm; the ${lines.length} orphan journal line(s) are kept in ${dest}`);
    persist.discardJournals();
    lines.length = 0;
  }
  let state;
  let server;
  const wallNow = wall();
  // A save from before the farm had a zone (schema 1) takes this machine's (or HH_TZ's) zone once, below.
  const savedTz = snapshot && snapshot.state && snapshot.state.meta && typeof snapshot.state.meta.tz === 'string' ? snapshot.state.meta.tz : null;
  if (snapshot) {
    if (Number.isSafeInteger(snapshot.state.schema) && snapshot.state.schema < CURRENT) {
      const f = persist.preMigrate(snapshot);
      log.warn(`migrating the save from schema ${snapshot.state.schema} to ${CURRENT} (copy kept in ${f})`);
    }
    try {
      state = migrate(snapshot.state, { log });
    } catch (err) {
      throw new BootRefused(`cannot load the save: ${err.message}`);
    }
    server = snapshot.server || {};
  } else {
    state = createFarm(crypto.randomInt(0, 2 ** 32), wallNow, tz);
    log.info('a new farm was created');
  }
  server = { clock: { lastNow: 0, devOffset: 0 }, clients: {}, auth: {}, ...server };
  const clock = new ServerClock(server.clock, { dev, log, wall });
  if (snapshot) {
    const filled = backfill(state, { now: clock.now(), tz });
    if (filled.length) log.warn(`backfilled ${filled.length} field(s) a newer build added: ${filled.join(', ')}`);
  }
  const engine = new Engine({ state, server, clock, dev, log });
  const foreign = lines.filter((l) => l.h !== undefined && l.h !== CONTENT_HASH).length;
  if (foreign) log.warn(`persist: ${foreign} journal line(s) were accepted under other content/rules (hash != ${CONTENT_HASH}); replaying them with the current code`);
  let replayed = 0;
  let togetherPaidMin = 0;
  for (const line of lines) {
    try {
      // a farm with a mod: each line replays under the overlay it was accepted with (its `mh`; none = the base game)
      if (replay) replay.before(line);
      engine.replay(line);
      replayed++;
      const min = line.ext && line.ext.togetherMin;
      if (Number.isSafeInteger(min) && min > 0) togetherPaidMin += min;
    } catch (err) {
      const remaining = lines.length - replayed;
      const dest = persist.quarantine('replay', { error: err.message, line, at: engine.v, replayed, remaining,
        contentHash: CONTENT_HASH, lineHash: line.h ?? null, source });
      log.error(`persist: replay stopped at v${engine.v}: ${err.message}; ${remaining} line(s) not applied; journals copied to ${dest}`);
      if (!replayAnyway) {
        throw new BootRefused(`journal replay stopped at v${engine.v} with ${remaining} acknowledged action(s) left; `
          + `the save and journals are copied to ${dest}. Start the previous build once (it replays and saves), `
          + 'or set HH_REPLAY_ANYWAY=1 to continue without the remaining lines.');
      }
      persist.discardJournals();
      break;
    }
  }
  if (replay) replay.after();
  if (replayed === lines.length) persist.adoptInherited();
  if (snapshot) {
    // an M0 save gets the wave-1 starter farm once (after the replay: the journal was accepted on the old layout)
    const added = backfillStarter(state, { now: clock.now() });
    if (added.length) log.warn(`added ${added.length} starter object(s) an older save lacked`);
  }
  // Boot-time only, before any client sees the state: the content hash follows this build; the zone follows HH_TZ
  // only when it is set (a save without a valid zone takes `tz`).
  state.meta.contentHash = CONTENT_HASH;
  if (state.meta.tz !== tz) {
    if (!snapshot || !savedTz) {
      state.meta.tz = tz;
    } else if (tzExplicit) {
      log.warn(`FARM TIME ZONE CHANGED: ${state.meta.tz} -> ${tz} (HH_TZ). The farm day follows the new zone from now `
        + 'on; a day that would move backwards waits until the new zone catches up.');
      state.meta.tz = tz;
    } else {
      log.info(`farm time zone ${state.meta.tz} (kept from the save; this machine is ${tz}; set HH_TZ to change it)`);
    }
  }
  const problems = validateState(state, { now: clock.now() });
  if (problems.length) {
    log.error(`loaded state has ${problems.length} problem(s):\n  ${problems.join('\n  ')}`);
    persist.incident('invalid-state.json', { problems });
  }
  return { state, server, clock, engine, replayed, source, togetherPaidMin };
}

/**
 * Open one farm in `dir`: load + replay, wire the engine, sessions, presence, together time and the scheduler, run
 * the catch-up of everything that came due while it was not running, and write a snapshot. A single-farm server
 * opens one at boot; the multi-farm host (server/farms.js) opens each farm on demand, so a farm that slept catches
 * up exactly like a restarted single-farm server.
 * @param {object} cfg  loadConfig() shape
 * `harnessDir` (Harness Hollow, additive): the farm's harness dir. Its active mod overlay is installed into the content
 * (this process holds one farm: single mode, or a modded farm's worker thread), every journal line replays under the
 * overlay it was accepted with (`mh`), and the welcome carries the mod (server/mods/hot.js).
 * @param {{ log: Console, dir?: string, perf?: Perf, staticFiles?: StaticFiles|null, persistOpts?: object,
 *   makeSessions?: (o: object) => Sessions, harnessDir?: string|null }} o
 * @returns {Promise<object>} the farm context `hh` the router and the http routes use
 */
export async function openFarm(cfg, { log, dir = cfg.dataDir, perf = null, staticFiles = null, persistOpts = {},
  makeSessions = (o) => new Sessions(o), harnessDir = null }) {
  const persist = new Persist(dir, { log, ...persistOpts });
  keepBeforeRules(persist, log);                 // first of all: the mod below may be rebuilt for this build's content
  persist.pruneIncidents();
  let modBoot = null;
  if (harnessDir) {
    const { ModStore } = await import('./mods/store.js');
    const { loadActive, replayHooks } = await import('./mods/hot.js');
    const { recompileFor } = await import('./mods/index.js');
    const store = new ModStore(harnessDir);
    const act = loadActive(store, { log, recompile: recompileFor(cfg.root) });
    const hooks = replayHooks(store);
    modBoot = { store, act, replay: { before: hooks.before, after: () => hooks.after(act.overlay) } };
    modBoot.replay.after();                        // migrations, backfills and the state check see the farm's content
  }
  const { engine, clock, replayed, server: sidecar, togetherPaidMin } = loadFarm(persist, { dev: cfg.dev, log, tz: cfg.tz,
    tzExplicit: cfg.tzExplicit !== false, replayAnyway: cfg.replayAnyway, replay: modBoot ? modBoot.replay : null, wall: cfg.wall ?? Date.now });
  engine.journal = persist;
  engine.incident = (name, data) => persist.incident(name, data);
  persist.openJournal();
  const hh = { cfg, log, persist, engine, clock, parse: parseClientMessage, startedAt: Date.now(), perf: perf ?? new Perf() };
  hh.static = staticFiles ?? new StaticFiles({ root: cfg.root, log, bundle: cfg.bundle === true });   // BUILD_HASH: the game files this server serves
  // a farmer appears on the farmhouse porch wherever the couple moved the farmhouse (owner rule 2026-10-04)
  hh.presence = new Presence(clock, (msg) => hh.sessions.presenceOut(msg), { spawnOf: (pid) => spawnAt(engine.state, pid) });
  // Together time not paid before the last snapshot, minus what the replayed lines paid since (SV-07).
  const saved = sidecar.live && sidecar.live.together;
  const savedAcc = saved && Number.isSafeInteger(saved.acc) ? saved.acc : 0;
  hh.together = new Together({ online: () => hh.sessions.onlinePids(), poses: () => hh.presence.p,
    acc: Math.max(0, savedAcc - togetherPaidMin * 60_000) });
  hh.sessions = makeSessions({ engine, clock, presence: hh.presence, together: hh.together, cfg, log, save: () => hh.scheduler.save(),
    build: hh.static.build, perf: hh.perf });
  hh.scheduler = new Scheduler({ engine, persist, clock, cfg, log, perf: hh.perf,
    live: () => ({ online: hh.sessions.onlinePids().sort(), together: hh.together.snapshot(clock.now()) }) });
  if (modBoot) {
    const { welcomeMod } = await import('./mods/hot.js');
    hh.harnessDir = harnessDir;
    hh.mod = welcomeMod(modBoot.act.overlay);
    engine.modHash = modBoot.act.overlay ? modBoot.act.overlay.hash : null;
    hh.sessions.modOf = () => hh.mod;
    if (modBoot.act.overlay) log.info(`the farm's mod is on (version ${modBoot.act.overlay.n}${modBoot.act.suspended ? ', paused' : ''})`);
  }
  engine.facts = hh.together;
  clock.idle = () => hh.sessions.onlinePids().length === 0;   // an absorbed clock step is paid back while nobody plays
  engine.onDelta = (d) => hh.sessions.broadcast(d);
  engine.onCommit = () => hh.scheduler.requestArm();
  if (replayed) log.info(`replayed ${replayed} journal line(s); farm at v${engine.v}`);
  // Nobody is connected yet: whoever the save still has seated or "here" (a crash) leaves first (SV-01).
  const away = hh.sessions.awayAtBoot();
  if (away) log.info(`${away} player(s) marked as away after the restart`);
  hh.scheduler.start();                          // catch-up: everything that came due while the server was off
  await hh.scheduler.save();                     // the journal starts empty after a replay
  return hh;
}

/**
 * Stop a farm's timers and close its sockets synchronously, so their `_seen` lines land before the final snapshot.
 * `code` (additive): the close code the sockets get (CLOSE.MOD_RELOAD when a multi-mode farm moves into its worker).
 */
export function stopFarm(hh, { code = CLOSE.SHUTDOWN, reason = 'server stopping' } = {}) {
  hh.scheduler.stop();
  hh.presence.stop();
  hh.sessions.stop();
  for (const c of [...hh.sessions.conns]) {
    hh.sessions.close(c);
    try { c.ws.close(code, reason); } catch { /* gone */ }
    c.ws.terminate();
  }
}

/** The final snapshot of a stopped farm, then its journal is flushed and closed. */
export async function finishFarm(hh) {
  await hh.scheduler.save();
  hh.persist.close();
}

/**
 * Start a full server. Resolves once listening. `cfg.mode === 'multi'` starts the multi-farm host instead
 * (server/multi.js); the default single-farm server is unchanged.
 * @param {ReturnType<typeof loadConfig>} [cfg]
 * @returns {Promise<{ port: number, hh: object, close: () => Promise<void>, banner: string }>}
 */
export async function startServer(cfg = loadConfig()) {
  if (cfg.mode === 'multi') {
    const { startMultiServer } = await import('./multi.js');
    return startMultiServer(cfg);
  }
  const log = cfg.log || createLogger({ quiet: cfg.quiet, json: cfg.logJson });
  const hh = await openFarm(cfg, { log, harnessDir: path.join(cfg.dataDir, 'harness') });
  const { persist } = hh;

  const { createSingleHarness } = await import('./harness/index.js');
  hh.harness = await createSingleHarness(hh);
  const app = createApp(hh);
  const server = http.createServer(app);
  const wss = new WebSocketServer({ server, path: '/ws', maxPayload: LIMITS.MAX_PAYLOAD, perMessageDeflate: WS_DEFLATE,
    // Same-origin only: a page from another origin must not drive the farm (tech §7 rule 8).
    verifyClient: ({ req }) => {
      const origin = req.headers.origin;
      if (!origin) return true;                  // non-browser clients (tests, tools)
      try { return new URL(origin).host === req.headers.host; } catch { return false; }
    } });
  // The ws server re-emits the http server's errors; a listen error (EADDRINUSE) is handled below, and must not
  // become an unhandled 'error' event that kills the process before the clean "failed to start" message.
  wss.on('error', () => {});
  wss.on('connection', (ws, req) => {
    const conn = hh.sessions.open(ws, req.socket.remoteAddress);
    if (!conn) return;
    ws.on('pong', () => { conn.missed = 0; });
    ws.on('message', (raw) => handleMessage(hh, conn, raw));
    ws.on('close', () => hh.sessions.close(conn));
    ws.on('error', () => {});
  });
  hh.presence.start();
  hh.sessions.startHeartbeat();
  try {
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(cfg.port, cfg.host, resolve);
    });
  } catch (err) {
    hh.scheduler.stop();
    hh.presence.stop();
    hh.sessions.stop();
    hh.perf.stop();
    persist.close();
    throw err;
  }
  const port = server.address().port;
  hh.harness?.listening(port);
  const stopWarm = cfg.bundle ? hh.static.warm() : null;      // production: the brotli bodies of the first visit
  let closing = null;
  const close = () => {
    closing ??= (async () => {
      stopWarm?.();
      stopFarm(hh);
      wss.close();
      server.closeAllConnections?.();
      await new Promise((r) => server.close(() => r()));
      await finishFarm(hh);
      await hh.harness?.stop();
      hh.assetOrigin?.stop();
      hh.perf.stop();
    })();
    return closing;
  };
  const text = banner({ port, dev: cfg.dev, color: Boolean(process.stdout.isTTY), addresses: lanAddresses(),
    dataDir: cfg.dataDir, tz: cfg.tz, version: cfg.version });
  return { port, hh, close, banner: text };
}

export async function main() {
  let cfg;
  let s;
  try {
    cfg = loadConfig();
    s = await startServer(cfg);
  } catch (err) {
    console.error(`\x1b[31mHarness Hollow failed to start: ${err.message}\x1b[0m`);
    process.exit(err instanceof BootRefused || err instanceof ConfigError ? EXIT_REFUSED : 1);
  }
  // A bug that escapes every handler: log it structured and exit non-zero, so systemd restarts a clean process
  // (the journal makes the restart lossless) instead of running on in an unknown state.
  process.on('uncaughtException', (err) => { s.hh.log.error('uncaught exception; exiting for a clean restart', err); process.exit(1); });
  process.on('unhandledRejection', (err) => { s.hh.log.error('unhandled rejection; exiting for a clean restart', err); process.exit(1); });
  let stopping = false;
  const stop = async (sig) => {
    if (stopping) { console.error('forced exit'); process.exit(1); }
    stopping = true;
    s.hh.log.info(`${sig}: saving and shutting down`);
    try { await s.close(); } catch (err) { s.hh.log.error('shutdown save failed', err); process.exit(1); }
    process.exit(0);
  };
  process.on('SIGINT', () => stop('SIGINT'));
  process.on('SIGTERM', () => stop('SIGTERM'));
  // the banner last: a stop right after it (a test waits for it) always finds the shutdown save installed (PT-06)
  console.log(`\n${s.banner}\n`);
}

/**
 * True when `self` (server/index.js passes its own path) is the process's entry script. Compared by real path: the
 * live service runs it through the ~/harvest-hollow-live symlink (tools/deploy-live.sh), and a plain string compare made `node <symlink>/server/index.js`
 * without --preserve-symlinks-main exit 0 without starting (a false success systemd does not restart).
 */
export function isEntry(argv1 = process.argv[1], self = fileURLToPath(import.meta.url)) {
  if (!argv1) return false;
  if (argv1 === self) return true;
  try {
    return fs.realpathSync(argv1) === fs.realpathSync(self);
  } catch {
    return false;
  }
}
