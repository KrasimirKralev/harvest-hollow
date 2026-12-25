// v2, load lane (slick.md S5): the boot's order. The farm says hello while the world is set up; what it says waits for
// the view; no frame is drawn under the painting but the ones that prepare the first one.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const read = (f) => fs.readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
const MAIN = read('public/js/main.js');
const boot = MAIN.slice(MAIN.indexOf('async function boot()'), MAIN.indexOf('let failedOpens'));

test('S5.1: the socket opens before the world is set up, and the inbox opens only after it', () => {
  const at = (s) => { const i = boot.indexOf(s); assert.ok(i > 0, s); return i; };
  assert.ok(at('socket.connect()') < at('view.init('), 'the hello travels while the view is made (V1: after it)');
  assert.ok(at("gate(isStandalone() ? 'HOME' : 'PRIVATE')") < at('socket.connect()'), 'a device with no way in never knocks');
  assert.ok(at('view.init(') < at('openInbox()'), 'the welcome is handled once the view can show it');
  assert.ok(at("store.on('resync'") < at('openInbox()'), 'every listener is wired before the first message');
  assert.match(boot, /words = i18nReady\(\)\.then\(sayStatus\)/, 'the connection line speaks once the words are in');
  assert.match(boot, /Promise\.all\(\[view\.init\([^;]*\), words, icons\]\)/, 'the HUD is drawn with versioned icons');
});

test('S5.1: the clock is seeded when the welcome arrives, not when it is handled', () => {
  const on = MAIN.slice(MAIN.indexOf('function onMessage(m)'), MAIN.indexOf('function onStatus(s)'));
  assert.match(on, /m\.t === MSG\.WELCOME\) clock\.seed\(m\.serverNow, performance\.now\(\)\)/);
  assert.match(on, /if \(held \|\| inboxQueued\) return;/);
  const w = MAIN.slice(MAIN.indexOf('function onWelcome(w)'), MAIN.indexOf('function welcomeFarm'));
  assert.doesNotMatch(w, /clock\.seed\(/, 'the wait would become clock error');
});

test('S5.1: a boot that fails leaves no farmer standing on the farm', () => {
  assert.match(MAIN, /boot\(\)\.catch\(\(err\) => \{[\s\S]{0,200}socket\?\.stop\(\)/);
});

test('S5: ~45 panels register with one word to the dock, not one each', () => {
  const ui = read('public/js/ui/index.js');
  assert.match(ui, /quietly\(\(\) => install\(ui, /);
  assert.match(ui, /if \(quietEvents && \(ev === 'register' \|\| ev === 'badge'\)\)/);
});

test('S5: the covered canvas: one step at the first state, uncovered when the models are in or the curtain goes', () => {
  const view = read('public/js/render/index.js');
  const set = view.slice(view.indexOf('  setState(state, { me } = {}) {'), view.indexOf('  _nearView(x, z) {'));
  assert.match(set, /if \(covered\) this\._tick\(1 \/ 60, performance\.now\(\)\);/, 'the camera has its pose before "in view" is asked');
  assert.ok(set.indexOf('this._tick(') < set.indexOf('this._nearView('));
  assert.match(set, /this\.uncover\(\)/);
  const ui = read('public/js/ui/index.js');
  assert.equal((ui.match(/view\?\.uncover\?\.\(\)/g) ?? []).length, 2, 'the lift, and a page without a curtain');
  assert.match(MAIN, /view\.uncover\(\);/, 'a farm that says no shows its card over a drawn world');
});
