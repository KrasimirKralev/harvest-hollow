#!/usr/bin/env node
// Builds public/dist/: the game's client as minified chunks (v2 S6; docs/qa/v2/audit/slick.md). Run it on the developer's
// PC after the last change of public/js or shared, and commit the result with it (`npm run build:client`); the servers
// only check it (server/client-build.js) and serve the separate modules when it is stale or missing.
//
//   node tools/build-client.mjs            build
//   node tools/build-client.mjs --check    exit 1 when public/dist is not the build of the sources as they are
//   node tools/build-client.mjs --remove   delete public/dist (back to separate modules)
//   --root <dir>                           another tree (tests)
//
// The chunks: `three-<hash>.js` holds all of three.js, so a new game build leaves it in the browser's cache; the
// Bulgarian words are one chunk instead of 27; everything the game loads on demand stays a chunk of its own. Source maps
// never go to public/ (they would be served): `--maps <dir>` writes them elsewhere for a stack trace.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DIST, RECIPE, chunkHash, clientSourceHash, readClientBuild } from '../server/client-build.js';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BG = 'hh:bg';

/** three and its addons, resolved the way the page's import map does; `apart`: three is a file of its own. */
const threeOf = (root, apart) => ({
  name: 'three',
  setup(b) {
    const T = path.join(root, 'node_modules/three');
    b.onResolve({ filter: /^three$/ }, () => (apart ? { path: apart, external: true } : { path: path.join(T, 'build/three.module.js') }));
    b.onResolve({ filter: /^three\/addons\// }, (a) => ({ path: path.join(T, 'examples/jsm', a.path.slice('three/addons/'.length)) }));
  },
});

/** The Bulgarian catalogs of the page as one chunk ('harness', the helper's, loads with the helper). */
const bulgarian = (root) => ({
  name: 'bulgarian',
  setup(b) {
    const dir = path.join(root, 'public/js/i18n');
    const used = new Set();
    b.onLoad({ filter: /[\\/]i18n[\\/][\w-]+\.js$/ }, (a) => {
      if (path.dirname(a.path) !== dir) return null;
      const contents = fs.readFileSync(a.path, 'utf8').replace(/import\('\.\/bg\/([\w-]+)\.js'\)/g, (all, area) => {
        if (area === 'harness') return all;
        used.add(area);
        return `import('${BG}').then((m) => m[${JSON.stringify(area)}])`;
      });
      return { contents, loader: 'js' };
    });
    b.onResolve({ filter: /^hh:bg$/ }, () => ({ path: 'bg', namespace: 'hh' }));
    // read after the files that name it: every area of the directory, so the order of loading does not matter
    b.onLoad({ filter: /^bg$/, namespace: 'hh' }, () => ({
      contents: fs.readdirSync(path.join(dir, 'bg')).filter((f) => f.endsWith('.js') && f !== 'harness.js').sort()
        .map((f) => `export * as ${JSON.stringify(f.slice(0, -3))} from './bg/${f}';`).join('\n'),
      resolveDir: dir,
      loader: 'js',
    }));
  },
});

export async function buildClient({ root = REPO, maps = null } = {}) {
  const { build } = await import('esbuild');
  const sourceHash = clientSourceHash(root);
  const out = path.join(root, DIST);
  const common = {
    bundle: true, format: 'esm', minify: true, write: false, metafile: true, absWorkingDir: root, outdir: out,
    target: ['es2022', 'safari16'], charset: 'utf8', legalComments: 'eof', logLevel: 'error',
    sourcemap: maps ? 'external' : false,
  };
  const name = (f) => path.basename(f.path);
  const three = await build({ ...common, stdin: { contents: "export * from 'three';", resolveDir: root, sourcefile: 'three.js' },
    entryNames: 'three-[hash]', plugins: [threeOf(root, null)] });
  const threeName = name(three.outputFiles.find((f) => f.path.endsWith('.js')));
  const game = await build({ ...common, entryPoints: { main: path.join(root, 'public/js/main.js') }, splitting: true,
    entryNames: '[name]-[hash]', chunkNames: '[name]-[hash]', plugins: [threeOf(root, `./${threeName}`), bulgarian(root)] });
  const files = [...three.outputFiles, ...game.outputFiles];
  const chunks = {};
  const outputs = { ...three.metafile.outputs, ...game.metafile.outputs };
  let entry = null;
  for (const [rel, o] of Object.entries(outputs)) {
    if (!rel.endsWith('.js')) continue;
    const n = path.basename(rel);
    const kind = (k) => [...new Set(o.imports.filter((i) => i.kind === k).map((i) => path.basename(i.path)))].sort();
    chunks[n] = { hash: chunkHash(files.find((f) => name(f) === n).contents), imports: kind('import-statement'), dynamic: kind('dynamic-import') };
    if (o.entryPoint?.replaceAll('\\', '/').endsWith('public/js/main.js')) entry = n;
  }
  fs.rmSync(out, { recursive: true, force: true });
  fs.mkdirSync(out, { recursive: true });
  for (const f of files) {
    if (f.path.endsWith('.js')) fs.writeFileSync(path.join(out, name(f)), f.contents);
    else if (maps) { fs.mkdirSync(maps, { recursive: true }); fs.writeFileSync(path.join(maps, name(f)), f.contents); }
  }
  // the manifest last: a build stopped half-way is no build
  const sorted = Object.fromEntries(Object.entries(chunks).sort(([a], [b]) => (a < b ? -1 : 1)));
  fs.writeFileSync(path.join(out, 'manifest.json'), `${JSON.stringify({ recipe: RECIPE, sourceHash, entry, chunks: sorted }, null, 1)}\n`);
  return { entry, chunks: sorted, sourceHash };
}

/** The chunks a page needs before it runs: `entry` and everything it imports. */
export function staticChunks({ entry, chunks }) {
  const seen = new Set();
  for (const q = [entry]; q.length;) {
    const n = q.pop();
    if (seen.has(n)) continue;
    seen.add(n);
    q.push(...chunks[n].imports);
  }
  return seen;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const arg = (k) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : null; };
  const root = path.resolve(arg('--root') ?? REPO);
  if (process.argv.includes('--remove')) {
    fs.rmSync(path.join(root, DIST), { recursive: true, force: true });
    console.log(`${DIST} removed: the separate modules are served`);
  } else if (process.argv.includes('--check')) {
    const r = readClientBuild(root);
    console.log(r.ok ? `${DIST} is the build of these sources (${Object.keys(r.chunks).length} chunks)` : `${DIST}: ${r.why}. Run: npm run build:client`);
    process.exitCode = r.ok ? 0 : 1;
  } else {
    const t = Date.now();
    const r = await buildClient({ root, maps: arg('--maps') });
    const { gzipSync } = await import('node:zlib');
    const kb = (names) => Math.round([...names].reduce((s, n) => s + gzipSync(fs.readFileSync(path.join(root, DIST, n))).length, 0) / 1024);
    const st = staticChunks(r);
    console.log(`${DIST}: ${Object.keys(r.chunks).length} chunks in ${Date.now() - t} ms; before the game runs ${st.size} (${kb(st)} KB gzip), in all ${kb(Object.keys(r.chunks))} KB`);
  }
}
