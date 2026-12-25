// v2, load lane (slick.md S5, last paragraph): the fonts and the pictures of the shell carry a version, in the preloads,
// the markup and the stylesheets alike, so a second visit re-checks the page and nothing else.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import zlib from 'node:zlib';
import { ROOT } from './helpers.js';
import { StaticFiles, IMMUTABLE, REVALIDATE } from '../server/static.js';

const quiet = { info() {}, warn() {}, error() {}, log() {} };
const st = new StaticFiles({ root: ROOT, log: quiet });
/** One request through serveFiles. */
function get(s, url, { gzip = true, pinned = false, etag = null } = {}) {
  const u = new URL(url, 'http://x');
  return new Promise((resolve) => {
    const headers = {};
    const res = { locals: pinned ? { buildPinned: true } : {}, headersSent: false, statusCode: 200,
      setHeader(k, v) { headers[k.toLowerCase()] = String(v); }, type(t) { headers['content-type'] = t; return res; },
      status(c) { res.statusCode = c; return res; }, end(b) { resolve({ status: res.statusCode, headers, body: b }); } };
    const req = { method: 'GET', path: u.pathname, query: Object.fromEntries(u.searchParams), headers: gzip ? { 'accept-encoding': 'gzip' } : {},
      get fresh() { return Boolean(etag) && headers.etag === etag; } };
    s.serveFiles()(req, res, () => resolve({ next: true, headers, cc: res.locals.cacheControl }));
  });
}
const text = (r) => String(r.headers['content-encoding'] === 'gzip' ? zlib.gunzipSync(r.body) : r.body);
const urlsOf = (css) => [...css.matchAll(/url\(\s*(['"]?)\.\.(\/assets\/[^'")\s]+)\1\s*\)/g)].map((m) => m[2]);

for (const name of ['index.html', 'landing.html', 'privacy.html']) {
  test(`${name}: every font and picture the page and its stylesheets name is a versioned address, each file under one`, async () => {
    const html = String(st.indexHtml(name).body);
    const seen = new Map();                                           // path -> the addresses it is asked under
    const note = (u) => { const p = u.split('?')[0]; seen.set(p, (seen.get(p) ?? new Set()).add(u)); };
    for (const m of html.matchAll(/<link\b[^>]*\brel="preload"[^>]*\bhref="([^"]+)"/g)) note(m[1]);
    for (const m of html.matchAll(/\bsrcset="([^"]+)"/g)) for (const p of m[1].split(',')) note(p.trim().split(/\s/)[0]);
    for (const m of html.matchAll(/<img\b[^>]*\bsrc="([^"]+)"/g)) note(m[1]);
    for (const m of html.matchAll(/'(\/assets\/art\/welcome\.webp[^']*)'/g)) note(m[1]);
    const sheets = [...html.matchAll(/<link\b[^>]*\brel="stylesheet"[^>]*\bhref="([^"]+)"/g)].map((m) => m[1]);
    assert.ok(sheets.length, 'the page has stylesheets');
    for (const s of sheets) {
      const r = await get(st, s);
      assert.equal(r.status, 200, s);
      assert.equal(r.headers['cache-control'], IMMUTABLE, `${s} is kept for a year`);
      for (const u of urlsOf(text(r))) note(u);
    }
    assert.ok(seen.size >= 2, `${seen.size} files`);
    for (const [p, us] of seen) {
      assert.equal(us.size, 1, `${p} is asked for under one address only: ${[...us]}`);
      const [u] = us;
      if (!p.startsWith('/assets/icons/')) {                       // an icon has the icon manifest's version (below)
        const v = /\?v=([0-9a-f]{12})$/.exec(u)?.[1];
        assert.equal(v, st.info(path.join(ROOT, 'public', p)).hash, `${u} carries its content's version`);
      }
      assert.equal((await get(st, u)).cc ?? (await get(st, u)).headers['cache-control'], IMMUTABLE, u);
    }
  });
}

test('the host variant names the plain files of its build, and /b/ serves the stylesheet the integrity was made of', async () => {
  const base = 'https://farm.example/b/0123456789abcdef';
  const html = String(st.indexHtml('index.html', base).body);
  assert.match(html, new RegExp(`<link rel="preload" href="${base}/public/assets/fonts/fredoka-latin\\.woff2"`));
  assert.doesNotMatch(html, /id="hh-css"/, 'the host page has #hh-sri instead');
  const raw = fs.readFileSync(path.join(ROOT, 'public/css/style.css'), 'utf8');
  const r = await get(st, '/css/style.css', { pinned: true });
  assert.equal(text(r), raw);
});

test('a picture that changes gives its stylesheet a new address; the old one is asked again', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hh-v2-load-'));
  try {
    for (const d of ['public/css', 'public/assets/art', 'shared']) fs.mkdirSync(path.join(dir, d), { recursive: true });
    fs.writeFileSync(path.join(dir, 'public/css/a.css'), `body { background: url("../assets/art/p.webp") } i { background: url(../assets/art/none.webp), url(data:x) }`);
    fs.writeFileSync(path.join(dir, 'public/assets/art/p.webp'), 'one');
    fs.writeFileSync(path.join(dir, 'public/index.html'), '<!doctype html><html><head><meta charset="utf-8"><link rel="stylesheet" href="/css/a.css"></head><body></body></html>');
    const s = new StaticFiles({ root: dir, log: quiet });
    const href = () => /href="(\/css\/a\.css\?v=[0-9a-f]+)"/.exec(String(s.indexHtml().body))[1];
    const first = href();
    const one = await get(s, first, { gzip: false });
    assert.match(String(one.body), /url\("\.\.\/assets\/art\/p\.webp\?v=[0-9a-f]{12}"\)/);
    assert.match(String(one.body), /url\(\.\.\/assets\/art\/none\.webp\)/, 'a file that is not there keeps its plain name');
    assert.equal((await get(s, first, { gzip: false, etag: one.headers.etag })).status, 304);
    fs.writeFileSync(path.join(dir, 'public/assets/art/p.webp'), 'two, longer');
    const second = href();
    assert.notEqual(second, first, 'a new address');
    assert.equal((await get(s, second)).headers['cache-control'], IMMUTABLE);
    assert.equal((await get(s, first)).headers['cache-control'], REVALIDATE);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('a stylesheet linked later goes by the version the page carries', async () => {
  const html = String(st.indexHtml().body);
  const late = JSON.parse(/<script type="application\/json" id="hh-css">([^<]+)<\/script>/.exec(html)[1]);
  assert.ok(late['/css/harness.css'] && late['/css/farm.css'], 'the sheets the page does not link');
  assert.equal(late['/css/style.css'], undefined, 'a linked one is not repeated');
  for (const [u, v] of Object.entries(late)) assert.equal((await get(st, `${u}?v=${v}`)).headers['cache-control'], IMMUTABLE, u);
  const had = globalThis.document;
  globalThis.document = { querySelector: () => null, getElementById: (id) => (id === 'hh-css' ? { textContent: JSON.stringify(late) } : null) };
  try {
    const { sheetUrl } = await import('../public/js/net/asset-base.js');
    assert.equal(sheetUrl('/css/harness.css'), `/css/harness.css?v=${late['/css/harness.css']}`);
    assert.equal(sheetUrl('/css/unknown.css'), '/css/unknown.css');
  } finally { globalThis.document = had; }
});

test('the icons in the page have the address the game asks for, so they are not loaded twice', () => {
  const v = JSON.parse(fs.readFileSync(path.join(ROOT, 'public/assets/icons/manifest.json'), 'utf8')).hash;
  const html = String(st.indexHtml().body);
  const urls = [...html.matchAll(/\/assets\/icons\/[\w/-]+\.png(\?v=[0-9a-f]+)?/g)].map((m) => m[0]);
  assert.ok(urls.length >= 4, 'the top bar');
  for (const u of urls) assert.ok(u.endsWith(`?v=${v}`), u);
});
