// Public issue #4: a tool's or a test's throwaway folder goes with the process that made it, whatever way that ends, and
// so does the server it started (tools/scratch-dir.mjs). Each case is a real node process over its own temp directory.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { pathToFileURL } from 'node:url';
import { ROOT, tmpDataDir } from './helpers.js';

const HELPER = pathToFileURL(path.join(ROOT, 'tools/scratch-dir.mjs')).href;
const POSIX = { skip: process.platform === 'win32' && 'no signals to send there' };

/** Run `body` in its own process: { left: names in its temp directory, code, signal, out }. `sig` is sent once it says "ready". */
async function life(body, { sig = null, env = {} } = {}) {
  const tmp = tmpDataDir('scratch');
  const script = `import { scratchDir, endWithMe, dropAtExit } from ${JSON.stringify(HELPER)};
    import fs from 'node:fs'; import path from 'node:path'; import { spawn } from 'node:child_process';
    const dir = scratchDir('hh-t-'); fs.mkdirSync(path.join(dir, 'a/b'), { recursive: true }); fs.writeFileSync(path.join(dir, 'a/b/farm.json'), '{}');
    const ready = () => { console.log('ready'); setInterval(() => {}, 1000); };
    ${body}`;
  const child = spawn(process.execPath, ['--input-type=module', '-e', script],
    { env: { ...process.env, HH_KEEP_TMP: '', ...env, TMPDIR: tmp, TEMP: tmp, TMP: tmp }, stdio: ['ignore', 'pipe', 'ignore'] });
  let out = '';
  child.stdout.on('data', (d) => { out += d; if (sig && /ready/.test(out)) { child.kill(sig); sig = null; } });
  const [code, signal] = await once(child, 'close');
  return { left: fs.readdirSync(tmp), code, signal, out };
}

test('the folder is there while the process lives and gone when it ends, exits early or fails', async () => {
  const ok = await life('console.log(fs.existsSync(path.join(dir, "a/b/farm.json")))');
  assert.deepEqual([ok.out.trim(), ok.code, ok.left], ['true', 0, []]);
  const early = await life('process.exit(2)');
  assert.deepEqual([early.code, early.left], [2, []]);
  const failed = await life('throw new Error("a step failed")');
  assert.deepEqual([failed.code, failed.left], [1, []]);
});

test('an interrupted run leaves nothing, and says it was interrupted', POSIX, async () => {
  for (const [sig, code] of [['SIGINT', 130], ['SIGTERM', 143], ['SIGHUP', 129]]) {
    const r = await life('ready();', { sig });
    assert.deepEqual([r.code, r.left], [code, []], sig);
  }
});

test('somebody else who listens to the signal decides how the run stops (qa-playtest finishes its evening)', POSIX, async () => {
  const r = await life('process.on("SIGTERM", () => setTimeout(() => { console.log("finished", fs.existsSync(dir)); process.exit(0); }, 150)); ready();', { sig: 'SIGTERM' });
  assert.match(r.out, /finished true/);
  assert.deepEqual([r.code, r.left], [0, []]);
});

test('the tool\'s server goes first, so it cannot write its folder back', POSIX, async () => {
  const server = 'const fs = require("fs"); process.on("SIGTERM", () => {}); setInterval(() => { fs.mkdirSync(process.argv[1], { recursive: true }); fs.writeFileSync(process.argv[1] + "/" + Math.random(), "x"); }, 1)';
  const r = await life(`const c = endWithMe(spawn(process.execPath, ['-e', ${JSON.stringify(server)}, dir]));
    console.log('pid', c.pid); setTimeout(ready, 300);`, { sig: 'SIGINT' });
  assert.deepEqual([r.code, r.left], [130, []]);
  const pid = Number(/pid (\d+)/.exec(r.out)[1]);
  assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' });
});

test('HH_KEEP_TMP=1 keeps the folder, and only what this process made is ever removed', async () => {
  assert.equal((await life('', { env: { HH_KEEP_TMP: '1' } })).left.length, 1);
  assert.deepEqual((await life('fs.mkdirSync(path.join(path.dirname(dir), "hh-t-someone-elses"))')).left, ['hh-t-someone-elses']);
});

test('no tool makes a temp folder of its own that nobody removes', () => {
  for (const f of fs.readdirSync(path.join(ROOT, 'tools')).filter((n) => /\.(mjs|cjs|js)$/.test(n) && n !== 'scratch-dir.mjs')) {
    const lines = fs.readFileSync(path.join(ROOT, 'tools', f), 'utf8').split('\n');
    const own = lines.filter((l) => /mkdtemp\w*\(.*(tmpdir\(\)|TMPDIR)/.test(l) && !/args\.keep \?/.test(l));
    assert.deepEqual(own, [], `${f}: use scratchDir() of tools/scratch-dir.mjs`);
  }
});
