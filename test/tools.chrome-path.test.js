// Public issue #2: every tool that drives a browser finds it the same way (tools/chrome-path.mjs): CHROME first, then the
// usual places of the system, then one message that says what to set. The file system and the environment are fakes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from './helpers.js';
import { chromePath, chromePlaces } from '../tools/chrome-path.mjs';

const only = (...files) => (p) => files.includes(p);
const MAC = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const WIN = { PROGRAMFILES: 'C:\\Program Files', 'PROGRAMFILES(X86)': 'C:\\Program Files (x86)', LOCALAPPDATA: 'C:\\Users\\Ana\\AppData\\Local' };

test('CHROME wins on every system, even over an installed Chrome; an empty one counts as not set', () => {
  for (const platform of ['linux', 'darwin', 'win32']) {
    assert.equal(chromePath({ env: { ...WIN, CHROME: '/my/browser' }, platform, exists: () => true }), '/my/browser');
  }
  assert.equal(chromePath({ env: { CHROME: '' }, platform: 'linux', exists: only('/usr/bin/chromium') }), '/usr/bin/chromium');
});

test('Linux: Chrome where its package puts it, then the usual commands, then Chromium', () => {
  const at = (...files) => chromePath({ env: {}, platform: 'linux', exists: only(...files) });
  assert.equal(at('/opt/google/chrome/chrome', '/usr/bin/google-chrome', '/usr/bin/chromium'), '/opt/google/chrome/chrome');
  assert.equal(at('/usr/bin/google-chrome', '/usr/bin/chromium'), '/usr/bin/google-chrome');
  assert.equal(at('/usr/bin/chromium'), '/usr/bin/chromium');
  assert.equal(at('/usr/bin/chromium-browser'), '/usr/bin/chromium-browser');
});

test('macOS: Applications, then the user\'s own Applications, then Chromium', () => {
  const env = { HOME: '/Users/ana' };
  const at = (...files) => chromePath({ env, platform: 'darwin', exists: only(...files) });
  assert.equal(at(MAC, `/Users/ana${MAC}`), MAC);
  assert.equal(at(`/Users/ana${MAC}`), `/Users/ana${MAC}`);
  assert.equal(at('/Applications/Chromium.app/Contents/MacOS/Chromium'), '/Applications/Chromium.app/Contents/MacOS/Chromium');
  assert.ok(chromePlaces({ env: {}, platform: 'darwin' }).every((p) => p.startsWith('/Applications/')), 'no HOME: no made-up path');
});

test('Windows: Program Files, its (x86) twin, then the user\'s own install; a folder that is not set is skipped', () => {
  const at = (env, ...files) => chromePath({ env, platform: 'win32', exists: only(...files) });
  const exe = (root) => `${root}\\Google\\Chrome\\Application\\chrome.exe`;
  assert.equal(at(WIN, exe(WIN.PROGRAMFILES), exe(WIN.LOCALAPPDATA)), exe('C:\\Program Files'));
  assert.equal(at(WIN, exe(WIN['PROGRAMFILES(X86)'])), exe('C:\\Program Files (x86)'));
  assert.equal(at(WIN, exe(WIN.LOCALAPPDATA)), exe('C:\\Users\\Ana\\AppData\\Local'));
  assert.deepEqual(chromePlaces({ env: { LOCALAPPDATA: 'D:\\L' }, platform: 'win32' }), [exe('D:\\L'), 'D:\\L\\Chromium\\Application\\chrome.exe']);
});

test('no browser: one message with what to set and where it looked', () => {
  for (const platform of ['linux', 'darwin', 'win32']) {
    assert.throws(() => chromePath({ env: WIN, platform, exists: () => false }), (err) => {
      assert.match(err.message, /^No Chrome or Chromium found\. .*set CHROME=<path to the browser>/);
      for (const p of chromePlaces({ env: WIN, platform })) assert.ok(err.message.includes(p), p);
      assert.equal(/PowerShell/.test(err.message), platform === 'win32');
      return true;
    });
  }
});

test('every tool that launches a browser asks the finder, at the launch', () => {
  let asked = 0;
  for (const f of fs.readdirSync(path.join(ROOT, 'tools')).filter((n) => /\.(mjs|cjs|js)$/.test(n) && n !== 'chrome-path.mjs')) {
    const src = fs.readFileSync(path.join(ROOT, 'tools', f), 'utf8');
    assert.doesNotMatch(src, /\/opt\/google\/chrome|process\.env\.CHROME\b/, `${f} has its own idea of where Chrome is`);
    // in a launch's options, or as a getter of options that several tools share (never read at import)
    assert.doesNotMatch(src, /executablePath(?!: chromePath\(\)|\(\) \{ return chromePath\(\); \})/, `${f}: a launch without chromePath()`);
    asked += src.match(/executablePath/g)?.length ?? 0;
  }
  assert.ok(asked >= 20, `${asked} launches seen`);
});
