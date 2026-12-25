// The eager JavaScript budget (release-scope §8 "Static-graph JS", critique#26) as a gate, not a number in the notes.
// Every module the page preloads is fetched before main.js runs, so on a cold boot each KB of it sits on the critical
// path (11.8 ms at the Funnel's 85 KB/s, 1.8 ms at the host's 550 KB/s). The integrator records the ceiling and its
// reason in docs/agent-notes/rel-integration.md ("Eager JS"); past it this test fails and the call is made again with
// fresh numbers, so a recorded reason can no longer go stale while the graph grows (qa-r2 A2-02).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import zlib from 'node:zlib';
import { ROOT } from './helpers.js';
import { StaticFiles, fileOf } from '../server/static.js';

// HEAD fdafb9c, measured by this method (.scratch/rb-integrator/head): 276 eager modules
const HEAD = { gzipKB: 1863.7, codeKB: 1213.6 };
// the ceiling the integrator recorded (rel-integration.md, "Eager JS"); a change here needs a new line there.
// qa r1 recorded +97.0 / +51.9 and the graph passed it silently (5bbfbca: +126.2 / +65.1); qa r2 decided +175 / +90;
// qa r4's fixes (+10.6 KB gzip, the I4-01 lazy-import door among them) needed the ceiling re-decided at +186.5 / +96.0;
// the owner's sideways rows (2026-10-19: hud.js's lazy loader of ui/hscroll.js, two English labels) +0.17 gzip.
// the owner's crate power-ups (2026-10-19, features lane; rel-integration.md "Eager JS: crate power-ups"): the rules the
// client predicts with (shared/rules/powerups.js and its hooks), the English words, small hooks; the screen part is lazy
const POWERUPS = { gzipKB: 5.49, codeKB: 3.56 };
// the owner's "Show Harvey" (2026-10-19, ui-shell lane; rel-integration.md "Owner request 2026-10-19: phone icons off
// the centre"): ui/settings.js's showHarvey default and sanitize key (55 B / 67 B); the switch and the phone chip are lazy
const SHOW_HARVEY = { gzipKB: 0.06, codeKB: 0.07 };
// the tap-through fix (2026-10-19, ui-shell lane; same section): game/touch.js createQuiet and its controller wiring, so
// the second tap of a double tap on a sheet that closes never acts on the farm (470 B / 294 B)
const TAP_THROUGH = { gzipKB: 0.47, codeKB: 0.30 };
// the owner's "portraits cover the coins" (2026-10-20, lead; rel-integration.md "Owner request 2026-10-20"): hud.js
// fit()'s second step, 'stack' on the top-left row (118 B / 45 B)
const TOP_ROW_STACK = { gzipKB: 0.12, codeKB: 0.05 };
// version 2, life lane (2026-12-23; rel-integration.md "Eager JS: version 2"): render/herd.js (lying down, bodies that keep
// apart) and the animals view that uses it, the news on the Farm book, the offline chip: +11.1 / +6.9 KB
const V2_LIFE = { gzipKB: 11.3, codeKB: 7.0 };
// version 2, the builds lane (docs/agent-notes/v2-builds.md "Eager JS"): the snow blankets (snowcap.js, 15 KB of it), the
// string lights, the roof tiles and the crops' dress; eager because the first winter view shows them
const V2_BUILDS = { gzipKB: 25.8, codeKB: 19.3 };
// version 2, the world lane (docs/agent-notes/v2-world.md "Eager JS"): grass.js, look-ladder.js, snowfall.js and the winter of
// ground.js, daynight.js and world-uniforms.js; eager because the first view draws with them
const V2_WORLD = { gzipKB: 22.0, codeKB: 14.8 };
// version 2, the art lane (docs/agent-notes/v2-art.md): the icon packs' reader in render/icons.js, the Knitted hat and the
// machines' moving parts; it takes about 30 icon requests out of the same boot
const V2_ART = { gzipKB: 3.2, codeKB: 2.2 };
// version 2, the skin lane (docs/agent-notes/v2-skin.md "Eager JS"): the quest chip and its words, the coloured Farm book
// glyph, the farm map's name lines
const V2_SKIN = { gzipKB: 1.0, codeKB: 0.8 };
// version 2, the load lane (docs/agent-notes/v2-load.md "Eager JS"): the boot order, the arrival of the models and their turns.
// This graph is what a page of separate modules loads (npm run dev, or a stale public/dist/); a player's page starts from
// the chunks (tools/build-client.mjs), 982 KB in 26 files when that lane measured it
const V2_LOAD = { gzipKB: 8.0, codeKB: 5.0 };
// version 2, what the other four lanes added without a line of their own, measured once on the merged tree (2026-12-24;
// rel-integration.md "Eager JS: version 2, the merged tree"): rules 21.8 KB, season 19.6, uicore 17.5, input 16.4 minus what
// they share, and the seams between the ten. Rules and words the client predicts with, the HUD's beat, the finger
const V2_PLAY = { gzipKB: 74.3, codeKB: 44.8 };
// version 2, phase 2, the polish lane (docs/agent-notes/v2-polish.md "What it weighs"): snowfall, soil-look, night-field,
// prize-sign, need-spots, lawn-life, lids, shape-pick and their hooks (321 -> 328 modules; players load the chunks)
const V2_POLISH = { gzipKB: 19.2, codeKB: 13.0 };
// version 2, phase 2, the yard lane (docs/agent-notes/v2-yard.md "Eager JS"): render/yard-view.js and yard-layout.js (what
// stands along the road is in the first view), game/yard.js and the English words of its panels. Measured 2215.4 KB, 1417.5
// without comments. The panels themselves (ui/panels/yard*.js) are not in this graph: they come after the curtain.
const V2_YARD = { gzipKB: 13.4, codeKB: 10.1 };
// version 2, phase 2, the playui lane (docs/agent-notes/v2-playui.md "Eager JS"): the seed strip and the soil brush under the
// finger, and their English words; the Machine Shed and the sheets load on their first opening
const V2_PLAYUI = { gzipKB: 10.0, codeKB: 7.3 };
// version 2, phase 2, the moments lane (docs/agent-notes/v2-moments.md "Eager JS"): the sprite layer, the stage between rules and
// picture, the runs' marks, the HUD's flags. "Bring it all in", the machines and their routes are lazy
const V2_MOMENTS = { gzipKB: 24.0, codeKB: 16.0 };
// version 2, phase 2, the first lane (rel-integration.md "Eager JS: version 2, first lane"): the coach's short words, the
// arrow's plot, the first view and the ten-second wheat; the four pictures and the bare field's button load later
const V2_FIRST = { gzipKB: 10.9, codeKB: 6.0 };
// version 2, phase 2, joining the five lanes (rel-integration.md "Eager JS: version 2, phase 2 merged"): the view that glides to
// a machine's work, the lines that wait for a show, words that stay on the screen
const V2_JOIN = { gzipKB: 1.2, codeKB: 0.9 };
// the fixes of QA rounds 0 and 1 in the ui (rel-integration.md "Eager JS: version 2, the ui fixes"): one tap one deed, the lost
// files asked for again, the machines in the level's news, the notice lines on a phone's side. Measured +3.7 / +1.8 KB
const V2_FIX_UI = { gzipKB: 4.2, codeKB: 2.1 };
const V2 = [V2_LIFE, V2_BUILDS, V2_WORLD, V2_ART, V2_SKIN, V2_LOAD, V2_PLAY, V2_POLISH, V2_YARD, V2_PLAYUI, V2_MOMENTS, V2_FIRST, V2_JOIN];
// round 0's fixes in the world (docs/agent-notes/v2-fix-world.md "Eager JS"): the grown farm's first view, the level-up spread over
// frames, golden soil's hem. Measured +1.65 / +1.03 KB
V2.push({ gzipKB: 1.7, codeKB: 1.1 });
// round 1's in the world (same notes, "Eager JS, round 1"): fuller far crops with their fruit, white roofs from the first frame, the
// moved object's own ghost, the farmer on the porch. Measured +2.79 / +1.85 KB
V2.push({ gzipKB: 2.8, codeKB: 1.9 });
// round 2's in the world (same notes, "Eager JS, round 2"): who may choose the first view, the order of arrival. Measured +0.63 / +0.24 KB
V2.push({ gzipKB: 0.7, codeKB: 0.3 });
const sumV2 = (k) => V2.reduce((n, x) => n + x[k], 0);
// round 1's fixes in the rules (docs/agent-notes/v2-fix-rules.md "Eager JS"): the price that was tapped, the Tractor's pulls,
// what a ready order keeps, the rules a journal line was written under, the Hammer with nothing in it. Measured +2.23 / +1.11 KB
V2.push({ gzipKB: 2.3, codeKB: 1.2 });
// round 2's in the rules (same notes, "Eager JS, round 2"): what was free on the screen is asked about before it is bought, in the
// yard and in the room. Measured +1.54 / +0.83 KB
V2.push({ gzipKB: 1.6, codeKB: 0.9 });
// round 2's fixes in the ui (rel-integration.md "Eager JS: version 2, the ui fixes of round 2"): a line keeps its place, sums as the
// farm has them, the welcome card that comes back, the slider that stays in the hand. Measured +4.05 / +2.63 KB
V2.push({ gzipKB: 3.8, codeKB: 2.6 });
// round 3's fixes in the ui (rel-integration.md "Eager JS: version 2, the ui fixes of round 3"): one place that knows when the
// hands and the screen are free, one voice at a time on a phone, a ghost that starts in sight. Measured +6.00 / +3.61 KB
V2.push({ gzipKB: 6.1, codeKB: 3.7 });
// round 3's in the world (docs/agent-notes/v2-fix-world.md "Eager JS, round 3"): the farm at rest, no empty canvas. Measured +1.02 / +0.41 KB
V2.push({ gzipKB: 1.0, codeKB: 0.4 });
// 2.1 (rel-integration.md "Eager JS: 2.1, the first levels"): Grandma names the deed that brings the next level,
// her arrow steps aside for a chip, the farm guide's cards. Measured 2,308.9 / 1,477.6 KB
V2.push({ gzipKB: 4.1, codeKB: 2.8 });
const RECORD = {
  gzipKB: HEAD.gzipKB + 186.67 + POWERUPS.gzipKB + SHOW_HARVEY.gzipKB + TAP_THROUGH.gzipKB
    + TOP_ROW_STACK.gzipKB + sumV2('gzipKB') + V2_FIX_UI.gzipKB,
  codeKB: HEAD.codeKB + 96.0 + POWERUPS.codeKB + SHOW_HARVEY.codeKB + TAP_THROUGH.codeKB
    + TOP_ROW_STACK.codeKB + sumV2('codeKB') + V2_FIX_UI.codeKB,
  decided: 'owner 2026-10-19 sideways rows + crate power-ups + Show Harvey + tap-through; 2026-10-20 top row stack; version 2',
};

const quiet = { info() {}, warn() {}, error() {}, log() {} };
/** Whole-line `//` comments and `/** … *\/` blocks removed: the bytes a comment strip would leave (an estimate). */
const codeOnly = (src) => src.replace(/^\s*\/\*\*?[\s\S]*?\*\/\s*$/gm, '').split('\n').filter((l) => !/^\s*\/\//.test(l)).join('\n');
const gz = (s) => zlib.gzipSync(s, { level: 6 }).length; // the server's level (server/static.js gzips at the default)

let memo = null;
function eagerGraph() {
  if (memo) return memo;
  const page = new StaticFiles({ root: ROOT, log: quiet }).indexHtml();
  const urls = ['/js/main.js', ...[...String(page.body).matchAll(/<link rel="modulepreload" href="([^"?]+)/g)].map((m) => m[1])];
  let all = 0;
  let code = 0;
  for (const u of urls) {
    const f = fileOf(ROOT, u);
    assert.ok(f && fs.existsSync(f.abs), `a preloaded module is a file: ${u}`);
    const src = fs.readFileSync(f.abs, 'utf8');
    all += gz(src);
    code += gz(codeOnly(src));
  }
  memo = { urls, gzipKB: all / 1024, codeKB: code / 1024 };
  return memo;
}

test('A2-02: the eager module graph stays inside the ceiling the integrator recorded', () => {
  const g = eagerGraph();
  // a scan that finds no preloads would pass any budget: the page must still preload the game's graph
  assert.ok(g.urls.length >= 200, `the page preloads the eager graph (${g.urls.length} modules)`);
  const say = (k) => `${g[k].toFixed(1)} KB (HEAD ${HEAD[k]}, +${(g[k] - HEAD[k]).toFixed(1)}) > recorded ${RECORD[k].toFixed(1)} `
    + `(${RECORD.decided}): re-measure and record a new decision in rel-integration.md "Eager JS", or take a lever`;
  assert.ok(g.gzipKB <= RECORD.gzipKB, `eager JS gzip ${say('gzipKB')}`);
  assert.ok(g.codeKB <= RECORD.codeKB, `eager JS code-only gzip ${say('codeKB')}`);
});

test('A2-02: what the budget line says stays lazy is not in the eager graph (the gift panel, Bulgarian catalogs, the power-ups)', () => {
  const { urls } = eagerGraph();
  assert.deepEqual(urls.filter((u) => /\/ui\/panels\/gift\.js$|\/i18n\/bg\/|\/ui\/powerups\.js$|\/render\/powerups-view\.js$/.test(u)), []);
});
