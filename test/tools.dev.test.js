// Public issue #1: `npm run dev` on Windows, macOS and Linux (tools/dev.mjs): the dev routes on, the save in ./data-dev,
// values that are already set kept, one signal handed on once, the exit code handed back. `npm start` never gets HH_DEV.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { ROOT, tmpDataDir } from './helpers.js';
import { devEnv, run } from '../tools/dev.mjs';

const { scripts } = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));

test('dev turns the dev routes on and keeps its own save; what is already set wins', () => {
  assert.deepEqual(devEnv({ PATH: '/bin' }), { PATH: '/bin', HH_DEV: '1', HH_DATA_DIR: './data-dev' });
  assert.deepEqual(devEnv({ HH_DEV: '0', HH_DATA_DIR: './mine' }), { HH_DEV: '0', HH_DATA_DIR: './mine' });
  // the server reads an empty HH_DATA_DIR as ./data, the real farm: never that one with the time warp on
  assert.deepEqual(devEnv({ HH_DEV: '', HH_DATA_DIR: '' }), { HH_DEV: '1', HH_DATA_DIR: './data-dev' });
});

test('no script needs a POSIX shell, and npm start never turns the dev routes on', () => {
  assert.equal(scripts.dev, 'node tools/dev.mjs');
  assert.equal(scripts.start, 'node server/index.js');
  for (const [name, cmd] of Object.entries(scripts)) assert.doesNotMatch(cmd, /(^|[;&|]\s*)\w+=/, `${name}: cmd.exe has no NAME=value command`);
});

test('the exit code comes back; a child that a signal ended is never a success', async () => {
  const node = (code) => run({ command: [process.execPath, '-e', code], env: process.env });
  assert.equal(await node('process.exit(0)'), 0);
  assert.equal(await node('process.exit(78)'), 78);
  if (process.platform !== 'win32') assert.equal(await node('process.kill(process.pid, "SIGKILL")'), 137);
  await assert.rejects(run({ command: [path.join(ROOT, 'no-such-program')], env: process.env }), /ENOENT/);
});

/** `node tools/dev.mjs` on a free port with a throwaway save: { child, out(), exit, base }. */
async function dev() {
  const child = spawn(process.execPath, [path.join(ROOT, 'tools/dev.mjs')], {
    env: { ...process.env, PORT: '0', HH_HOST: '127.0.0.1', HH_DEV: '', HH_DATA_DIR: tmpDataDir('dev') }, stdio: ['ignore', 'pipe', 'pipe'],
  });
  let out = '';
  const exit = new Promise((r) => child.once('exit', (code) => r(code)));
  const port = await new Promise((resolve, reject) => {
    const see = (d) => { out += d; const m = /http:\/\/localhost:(\d+)[\s\S]*DEV MODE/.exec(out); if (m) resolve(m[1]); };
    child.stdout.on('data', see);
    child.stderr.on('data', see);
    exit.then((code) => reject(new Error(`dev ended with ${code}: ${out}`)));
  });
  return { child, out: () => out, exit, base: `http://127.0.0.1:${port}` };
}

test('the real thing: the dev routes answer, a stop saves once and takes the server along', { skip: process.platform === 'win32' && 'no signals to send there' }, async (t) => {
  for (const [signals, says] of [[['SIGTERM'], 'SIGTERM'], [['SIGINT', 'SIGINT'], 'SIGINT'], [['SIGHUP'], 'SIGTERM']]) {
    const s = await dev();
    t.after(() => s.child.kill('SIGTERM'));
    const r = await fetch(`${s.base}/api/dev/warp`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"ms":1000}' });
    assert.equal(r.status, 200, 'the time warp is a dev route');
    for (const sig of signals) s.child.kill(sig);     // twice: npm hands the terminal's Ctrl+C on once more
    assert.equal(await s.exit, 0, s.out());
    assert.match(s.out(), new RegExp(`${says}: saving and shutting down`));
    assert.doesNotMatch(s.out(), /forced exit/);
    await assert.rejects(fetch(`${s.base}/api/status`), 'the server is gone too');
  }
});
