// v2, load lane (slick.md S6): the client as chunks. The build is made here into a scratch tree, so these tests need no
// public/dist/ in the repo; the last one guards the committed one when there is one.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { ROOT } from './helpers.js';
import { StaticFiles, IMMUTABLE, accepts } from '../server/static.js';
import { DIST, clientSourceHash, readClientBuild } from '../server/client-build.js';
import { buildClient, staticChunks } from '../tools/build-client.mjs';
import { loadConfig } from '../server/config.js';

const quiet = { info() {}, warn() {}, error() {}, log() {} };
// a copy of the sources beside the real node_modules and pictures (links): the build never touches this tree
const TREE = path.join(ROOT, 'test', '.tmp-data', `v2-load-dist-${process.pid}`);
fs.rmSync(TREE, { recursive: true, force: true });
fs.mkdirSync(path.join(TREE, 'public'), { recursive: true });
fs.cpSync(path.join(ROOT, 'shared'), path.join(TREE, 'shared'), { recursive: true });
fs.cpSync(path.join(ROOT, 'public/js'), path.join(TREE, 'public/js'), { recursive: true });
fs.cpSync(path.join(ROOT, 'public/css'), path.join(TREE, 'public/css'), { recursive: true });
for (const f of fs.readdirSync(path.join(ROOT, 'public'))) if (f.endsWith('.html') || f.endsWith('.svg')) fs.copyFileSync(path.join(ROOT, 'public', f), path.join(TREE, 'public', f));
fs.symlinkSync(fs.realpathSync(path.join(ROOT, 'public/assets')), path.join(TREE, 'public/assets'));
fs.symlinkSync(fs.realpathSync(path.join(ROOT, 'node_modules')), path.join(TREE, 'node_modules'));
after(() => fs.rmSync(TREE, { recursive: true, force: true }));

const made = await buildClient({ root: TREE });
const src = (n) => fs.readFileSync(path.join(TREE, DIST, n), 'utf8');

test('S6: the chunks: one entry, three.js apart and whole, the Bulgarian words in one, no source map, no eager panel code', () => {
  const st = staticChunks(made);
  assert.ok(st.size >= 10 && st.size <= 40, `${st.size} files before the game runs (V1: ~290)`);
  const three = Object.keys(made.chunks).filter((n) => n.startsWith('three-'));
  assert.equal(three.length, 1);
  assert.ok(st.has(three[0]));
  assert.deepEqual(made.chunks[three[0]].imports, [], 'three.js stands alone: a game change leaves it cached');
  assert.equal(Object.keys(made.chunks).filter((n) => /WebGLRenderer:|isWebGLRenderer=/.test(src(n))).length, 1, 'one copy of three');
  const bg = Object.keys(made.chunks).filter((n) => n.startsWith('bg-'));
  assert.equal(bg.length, 1);
  assert.ok(!st.has(bg[0]), 'loaded for Bulgarian only');
  assert.ok(![...st].some((n) => /^(panels|gift|harness)-/.test(n)));
  for (const f of fs.readdirSync(path.join(TREE, DIST))) assert.match(f, /^(manifest\.json|[\w-]+-[0-9A-Z]{8}\.js)$/, f);
  for (const n of Object.keys(made.chunks)) assert.doesNotMatch(src(n).slice(-200), /sourceMappingURL/, n);
  const gz = [...st].reduce((s, n) => s + zlib.gzipSync(src(n), { level: 6 }).length, 0) / 1024;
  assert.ok(gz < 1100, `${gz.toFixed(0)} KB gzip before the game runs (V1: 2,059 in the eager graph)`);
});

test('S6: every import a chunk makes is a file of the build', () => {
  for (const [n, c] of Object.entries(made.chunks)) {
    const s = src(n);
    const named = new Set([...s.matchAll(/(?:from|import)\s*\(?["']\.\/([\w-]+\.js)["']/g)].map((m) => m[1]));
    for (const to of named) assert.ok(c.imports.includes(to) || c.dynamic.includes(to), `${n} -> ${to}`);
    assert.doesNotMatch(s, /(?:from|import)\s*\(?["'](?:three|\.\.\/|\/js\/|\/shared\/)/, `${n} asks for no separate module`);
  }
});

test('S6: the game page starts from the chunks: map, versions and preloads as for any module; the other pages keep theirs', () => {
  const s = new StaticFiles({ root: TREE, log: quiet, bundle: true });
  const html = String(s.indexHtml().body);
  assert.match(html, new RegExp(`<script type="module" src="/dist/${made.entry}\\?v=[0-9a-f]{12}">`));
  const pre = [...html.matchAll(/<link rel="modulepreload" href="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(pre.map((u) => u.split('?')[0]).sort(), [...staticChunks(made)].filter((n) => n !== made.entry).map((n) => `/dist/${n}`).sort());
  const map = JSON.parse(/<script type="importmap">([\s\S]*?)<\/script>/.exec(html)[1]).imports;
  for (const n of Object.keys(made.chunks)) assert.equal(map[`/dist/${n}`], `/dist/${n}?v=${made.chunks[n].hash}`);
  assert.equal(Object.keys(map).filter((k) => k.startsWith('/js/') || k.startsWith('/shared/')).length, 0, 'no separate module is named: none can load twice');
  assert.match(html, /<meta name="hh-helper" content="1">/);
  assert.match(String(s.indexHtml('landing.html').body), /src="\/js\/landing\.js\?v=/);
  assert.doesNotMatch(String(s.indexHtml('landing.html').body), /\/dist\//);
});

test('S6: option 2: the chunks from the public host with their integrity', () => {
  const s = new StaticFiles({ root: TREE, log: quiet, bundle: true });
  const base = `https://farm.example/b/${s.build}`;
  const html = String(s.indexHtml('index.html', base).body);
  const map = JSON.parse(/<script type="importmap">([\s\S]*?)<\/script>/.exec(html)[1]);
  for (const n of Object.keys(made.chunks)) {
    const u = `${base}/public/dist/${n}`;
    assert.equal(map.imports[`/dist/${n}`], u);
    assert.equal(map.integrity[u], s.info(path.join(TREE, DIST, n)).sri);
  }
  assert.match(html, new RegExp(`<script type="module" src="${base}/public/dist/${made.entry}" integrity="sha256-`));
  const res = { locals: {}, h: {}, code: 0, setHeader(k, v) { this.h[k] = v; }, status(c) { this.code = c; return this; }, set() { return this; }, type() { return this; }, send() { return this; } };
  const req = { method: 'GET', path: `/b/${s.build}/public/dist/${made.entry}`, url: `/b/${s.build}/public/dist/${made.entry}` };
  let went = false;
  s.serveBuild()(req, res, () => { went = true; });
  assert.ok(went && req.url === `/dist/${made.entry}` && res.locals.buildPinned, 'the host serves them under its build');
});

test('S6: never a mixed build: an edited source, a missing or changed file, or no build at all serve the separate modules', () => {
  const says = [];
  const page = () => String(new StaticFiles({ root: TREE, log: { ...quiet, warn: (m, d) => says.push(d?.why) }, bundle: true }).indexHtml().body);
  const at = (f) => path.join(TREE, f);
  const separate = (html) => /<script type="module" src="\/js\/main\.js\?v=/.test(html) && !html.includes('/dist/');
  assert.ok(!separate(page()));
  const file = at('public/js/net/lazy.js');
  const was = fs.readFileSync(file);
  fs.appendFileSync(file, '\n');
  assert.ok(separate(page()));
  fs.writeFileSync(file, was);
  assert.ok(!separate(page()), 'the same bytes again: the build holds');
  const chunk = at(`${DIST}/${made.entry}`);
  const code = fs.readFileSync(chunk);
  fs.appendFileSync(chunk, '\n');
  assert.ok(separate(page()));
  fs.rmSync(chunk);
  assert.ok(separate(page()));
  fs.writeFileSync(chunk, code);
  fs.renameSync(at(DIST), at('public/dist-away'));
  assert.ok(separate(page()));
  fs.renameSync(at('public/dist-away'), at(DIST));
  assert.deepEqual(says.map((w) => w.split(':')[0]), ['stale', 'a file is not the one built', 'a file is missing', 'missing']);
  assert.equal(readClientBuild(TREE).ok, true);
});

test('S6: the same sources make the same files', async () => {
  const again = await buildClient({ root: TREE });
  assert.deepEqual(again, made);
});

test('S6: npm run dev always uses the separate modules; HH_BUNDLE=off is the way back in production', () => {
  assert.equal(loadConfig({}).bundle, true);
  assert.equal(loadConfig({ HH_DEV: '1' }).bundle, false);
  assert.equal(loadConfig({ HH_BUNDLE: 'off' }).bundle, false);
  assert.equal(loadConfig({ HH_DEV: '1', HH_BUNDLE: 'on' }).bundle, true, 'the e2e tools can try the chunks with the dev routes');
});

test('S6: the helper is found by the page\'s word, not by a module it lists', async () => {
  const { helperInstalled } = await import('../public/js/ui/harness/link.js');
  const doc = (meta, map = null) => ({ querySelector: (q) => (q.includes('hh-helper') ? (meta ? { getAttribute: () => '1' } : null) : map ? { textContent: JSON.stringify(map) } : null) });
  assert.equal(helperInstalled('/js/harness/bus.js', doc(true)), true);
  assert.equal(helperInstalled('/js/harness/bus.js', doc(false)), false);
  assert.equal(helperInstalled('/js/harness/bus.js', doc(false, { imports: { '/js/harness/bus.js': '/js/harness/bus.js?v=1' } })), true, 'an older page');
});

const get = (s, url, enc) => new Promise((resolve) => {
  const u = new URL(url, 'http://x');
  const headers = {};
  const res = { locals: {}, setHeader(k, v) { headers[k.toLowerCase()] = String(v); }, type() { return res; }, status() { return res; }, end: (body) => resolve({ headers, body }) };
  const req = { method: 'GET', path: u.pathname, query: Object.fromEntries(u.searchParams), headers: { 'accept-encoding': enc } };
  s.serveFiles()(req, res, () => s.servePacks()(req, res, () => resolve(null)));
});
test('S6: brotli for a browser that takes it, once it is made; gzip until then and for everyone else', async () => {
  assert.equal(accepts({ headers: { 'accept-encoding': 'gzip, deflate, br' } }, 'br'), true);
  assert.equal(accepts({ headers: { 'accept-encoding': 'gzip, br;q=0' } }, 'br'), false);
  assert.equal(accepts({ headers: { 'accept-encoding': '*' } }, 'br'), false);
  const s = new StaticFiles({ root: TREE, log: quiet, bundle: true });
  for (const [url, raw] of [[`/dist/${made.entry}?v=${made.chunks[made.entry].hash}`, () => fs.readFileSync(path.join(TREE, DIST, made.entry))],
    ['/css/style.css', () => s.sheet(path.join(TREE, 'public/css/style.css'), s.info(path.join(TREE, 'public/css/style.css'))).body],
    ['/assets/packs/models-plots.bin', () => s.packBody('models-plots', null).body]]) {
    const first = await get(s, url, 'gzip, br');
    assert.equal(first.headers['content-encoding'], 'gzip', `${url}: nobody waits for brotli`);
    while (s.brBusy) await new Promise((r) => setTimeout(r, 20));
    const then = await get(s, url, 'gzip, br');
    assert.equal(then.headers['content-encoding'], 'br', url);
    assert.ok(then.body.length < first.body.length, `${url}: ${then.body.length} < ${first.body.length}`);
    assert.notEqual(then.headers.etag, first.headers.etag);
    assert.match(then.headers.vary, /Accept-Encoding/);
    assert.deepEqual(zlib.brotliDecompressSync(then.body), raw());
    assert.equal((await get(s, url, 'gzip')).headers['content-encoding'], 'gzip');
  }
  assert.equal((await get(s, `/dist/${made.entry}?v=${made.chunks[made.entry].hash}`, 'br, gzip')).headers['cache-control'], IMMUTABLE);
});

test('the committed public/dist/, when there is one, is the build of these sources (npm run build:client)', (t) => {
  if (!fs.existsSync(path.join(ROOT, DIST, 'manifest.json'))) { t.skip('no public/dist: the servers use the separate modules'); return; }
  const r = readClientBuild(ROOT);
  assert.ok(r.ok, `${DIST} is ${r.why}. Run: npm run build:client, and commit it with the sources`);
  assert.equal(JSON.parse(fs.readFileSync(path.join(ROOT, DIST, 'manifest.json'), 'utf8')).sourceHash, clientSourceHash(ROOT));
});
