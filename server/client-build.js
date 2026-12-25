// The bundled client (v2 S6): public/dist/ holds the game's ~340 modules as ~30 minified chunks, made on the developer's
// PC by tools/build-client.mjs and committed, like the models. Neither host has esbuild: this file only answers "is
// public/dist/ the build of exactly these sources?". If it is, the game page starts from it; if it is stale, missing or
// incomplete the server says so once and serves the separate modules, as `npm run dev` (HH_DEV=1) and HH_BUNDLE=off
// always do. A mixed build can never run.
//
//   public/dist/manifest.json   { recipe, sourceHash, entry, chunks: { '<file>': { hash, imports, dynamic } } }
//                               hash: sha256 of the chunk (12 hex); imports: the chunks it needs, dynamic: those it may load
//   clientSourceHash(root) -> 64 hex    over public/js, shared (every file's path and bytes), three's version and RECIPE
//   readClientBuild(root) -> { ok: true, entry, chunks } | { ok: false, why }
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

/** Raised when tools/build-client.mjs makes other files from the same sources: every older dist/ is stale then. */
export const RECIPE = 1;
export const DIST = 'public/dist';
const SOURCES = ['public/js', 'shared'];

const digest = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
export const chunkHash = (buf) => digest(buf).slice(0, 12);

export function clientSourceHash(root) {
  const h = crypto.createHash('sha256');
  const walk = (rel) => {
    let entries;
    try { entries = fs.readdirSync(path.join(root, rel), { withFileTypes: true }); } catch { return; }
    entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const e of entries) {
      const r = `${rel}/${e.name}`;
      if (e.isDirectory()) walk(r);
      else if (e.isFile()) h.update(`${r}\0`).update(fs.readFileSync(path.join(root, r))).update('\0');
    }
  };
  for (const s of SOURCES) walk(s);
  let three = '?';
  try { three = JSON.parse(fs.readFileSync(path.join(root, 'node_modules/three/package.json'), 'utf8')).version; } catch { /* none */ }
  return h.update(`three@${three} recipe ${RECIPE}`).digest('hex');
}

export function readClientBuild(root) {
  const no = (why) => ({ ok: false, why });
  let m;
  try { m = JSON.parse(fs.readFileSync(path.join(root, DIST, 'manifest.json'), 'utf8')); } catch (err) {
    return no(err.code === 'ENOENT' ? 'missing' : `its manifest does not read: ${err.message}`);
  }
  if (m.recipe !== RECIPE || m.sourceHash !== clientSourceHash(root)) return no('stale: made from other sources');
  if (!m.chunks || !Object.hasOwn(m.chunks, m.entry)) return no('its manifest names no entry');
  for (const [name, c] of Object.entries(m.chunks)) {
    if (!/^[\w.-]+\.js$/.test(name) || !Array.isArray(c.imports) || !Array.isArray(c.dynamic)) return no(`a broken entry: ${name}`);
    for (const to of [...c.imports, ...c.dynamic]) if (!Object.hasOwn(m.chunks, to)) return no(`${name} needs ${to}, which is not listed`);
    let buf;
    try { buf = fs.readFileSync(path.join(root, DIST, name)); } catch { return no(`a file is missing: ${name}`); }
    if (chunkHash(buf) !== c.hash) return no(`a file is not the one built: ${name}`);
  }
  return { ok: true, entry: m.entry, chunks: m.chunks };
}
