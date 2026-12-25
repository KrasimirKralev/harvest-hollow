# How it was built

Harness Hollow was built between October and December 2026 by [@KrasimirKralev](https://github.com/KrasimirKralev), directing
AI coding agents: mostly Claude Code, with OpenAI Codex for second opinions and screenshot reviews. The repository shows how.

- **Design first.** [`GDD.md`](GDD.md) is the design the build followed: every system and number, two design critiques
  ([`design/`](design)) answered point by point, and each later owner change with its date.
- **Parallel lanes.** [`research/tech-architecture.md`](research/tech-architecture.md) (§11) splits the work between four to
  six agents, each owning its own files.
- **The economy is simulated.** Prices, timers and rewards come from one model (`tools/economy-model.mjs`), and
  `node tools/econ-sim.mjs --checks` replays the pacing and balance checks after content changes.
- **Tests at every layer.** Unit and integration tests for the rules, the server and the client (`npm test`), and an
  end-to-end run that drives two headless browsers through a co-op session (`tools/e2e-coop.mjs`).
- **Human calls.** What to build next (the hosted mode with invite links, Bulgarian as a second language, the new content
  waves) are owner decisions, dated in the GDD. The illustrations were made with an AI image model and checked image by
  image.

## One set of rules, run twice

`shared/` holds the whole game in pure JavaScript: no clock, no random numbers, no DOM, no Node. The time and the random seed
come in from outside, so the same action on the same farm always ends the same way. The browser runs it to show your harvest
at once; the server runs it again and its answer counts. `test/purity.test.js` keeps the folder pure.

## Where things are

- `shared/`: content tables (every crop, recipe and price, generated from one economy model) and the rules engine.
- `server/`: Express + `ws`. One authoritative farm in memory, an append-only action journal, atomic JSON snapshots and
  rotating backups, presence at 15 Hz, rate limits, a scheduler for daily and weekly events.
- `public/`: the client. Three.js, instanced and batched rendering with quality tiers for laptops and phones, and an HTML/CSS
  interface. `public/dist/` is the same client as minified chunks.
- `tools/`: the economy model and simulators, the asset pipeline, and end-to-end tests that drive two headless browsers
  (`npm run test:e2e`) or a phone and a desktop together (`tools/e2e-mobile.mjs`).
- [`GDD.md`](GDD.md): the game design document. [`research/tech-architecture.md`](research/tech-architecture.md) explains the
  technical decisions.

## The client's build

There is no build step to play or to develop: `npm run dev` always serves the modules in `public/js/` and `shared/` as they
are. A server started with `npm start` serves `public/dist/` instead, about 30 minified chunks before the game runs instead of
about 340 files, and only when it is the build of exactly the sources beside it; otherwise it says so in the log and serves
the modules.

So edit the sources, never `public/dist/`. After your last change of `public/js` or `shared/` run `npm run build:client`
(esbuild, a dev dependency) and commit the result with it. `node tools/build-client.mjs --check` tells whether it is up to
date; `--maps <dir>` writes source maps for a stack trace.
