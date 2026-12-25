// v2, life lane, glitch 10: losing the network is said at once. The browser's `offline` event asks the server one ping;
// half a second without an answer puts the "Reconnecting... your moves are kept" chip up (it took up to 22 s), the first
// frame takes it down, and a game served by this very computer, which answers, shows nothing. Moves made meanwhile are
// kept and land. `online` does not wait for the back-off.
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { MSG } from '../shared/net/protocol.js';
import { coopHarness } from './helpers.js';
import { SyncStore } from '../public/js/net/sync.js';

const listeners = { doc: new Map(), win: new Map() };
const on = (map) => (type, fn) => map.set(type, [...(map.get(type) || []), fn]);
globalThis.document ??= { visibilityState: 'visible', addEventListener: on(listeners.doc) };
globalThis.addEventListener ??= on(listeners.win);
const fire = (map, type) => { for (const fn of map.get(type) || []) fn(); };

/** A WebSocket stand-in wired to the harness's Engine: it answers hello, acts and pings until `silent`. */
function fakeSocketClass(h, c, sockets) {
  return class FakeWS {
    static CONNECTING = 0;
    static OPEN = 1;
    static CLOSING = 2;
    static CLOSED = 3;
    constructor(url) {
      this.url = url;
      this.readyState = 0;
      this.silent = false;
      this.sent = [];
      this.closedByClient = false;
      sockets.push(this);
    }
    open() { this.readyState = 1; this.onopen?.(); }
    deliver(m) { if (!this.silent && this.readyState === 1) this.onmessage?.({ data: JSON.stringify(m) }); }
    send(raw) {
      const m = JSON.parse(raw);
      this.sent.push(m);
      if (this.silent) return;                       // the link is dead: the frame goes nowhere
      if (m.t === MSG.HELLO) { if (!this.holdHello) this.deliver(h.welcome(c)); }   // holdHello: a late welcome
      else if (m.t === MSG.PING) this.deliver({ t: MSG.PONG, c: m.c, s: h.clock.now() });
      else if (m.t === MSG.ACT || m.t === MSG.ACTS) {
        for (const a of m.t === MSG.ACTS ? m.list : [m]) {
          const reply = h.engine.act({ pid: c.pid, cid: c.cid }, { t: MSG.ACT, ...a });
          if (reply) this.deliver(reply);
          // the engine broadcasts its deltas (coopHarness collects them per client)
          for (const d of c.toClient.splice(0)) this.deliver(d);
          h.b.toClient.length = 0;
        }
      }
    }
    close() { this.closedByClient = true; this.readyState = 3; }
  };
}

async function setup() {
  const { Socket } = await import('../public/js/net/socket.js');
  const h = coopHarness();
  const c = h.a;
  const sockets = [];
  globalThis.WebSocket = fakeSocketClass(h, c, sockets);
  let now = 0;
  mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  const statuses = [];
  const store = new SyncStore({ cid: c.cid, now: () => h.clock.now(), send: (m) => socket.send(m) });
  const clock = { reset() {}, add() {} };
  const socket = new Socket({ url: 'ws://farm/ws', clock, now: () => now, onStatus: (s) => statuses.push([s, now]),
    onOpen: () => socket.raw({ t: MSG.HELLO, cid: c.cid }),
    onMessage: (m) => { if (m.t === MSG.WELCOME) store.reset(m); else if ([MSG.DELTA, MSG.REJ, MSG.ACK].includes(m.t)) store.onServer(m); } });
  const advance = async (ms) => {
    for (let t = 0; t < ms; t += 100) { now += 100; mock.timers.tick(100); await Promise.resolve(); }
  };
  return { h, c, sockets, socket, store, statuses, advance, now: () => now };
}

const wire = async (t) => {
  const s = await setup();
  const said = [];
  s.socket.onLink = (down) => said.push([down, s.now()]);
  t.after(() => { s.socket.stop(); mock.timers.reset(); listeners.win.clear(); });
  s.socket.connect();
  s.sockets[0].open();
  await s.advance(3000);
  assert.equal(s.socket.status, 'open');
  return { ...s, said };
};

test('offline with a dead link: the chip after half a second, the move kept, and all well when the link answers again', async (t) => {
  const s = await wire(t);
  s.sockets[0].silent = true;
  const at = s.now();
  fire(listeners.win, 'offline');
  assert.equal(s.store.act('plant', { id: 'home.0.0', crop: 'wheat' }).ok, true, 'the farmer goes on');
  await s.advance(600);
  assert.equal(s.said.length, 1);
  assert.equal(s.said[0][0], true);
  assert.ok(s.said[0][1] - at <= 600, `said after ${s.said[0][1] - at} ms`);
  assert.equal(s.socket.status, 'open', 'only words: the socket is not touched');
  assert.equal(s.store.pending.length, 1);
  await s.advance(1500);
  s.sockets[0].silent = false;                               // out of the tunnel: the same socket goes on
  fire(listeners.win, 'online');
  await s.advance(200);
  assert.deepEqual(s.said.map(([d]) => d), [true, false], 'the chip goes with the first frame');
  assert.equal(s.sockets.length, 1);
});

test('offline for longer: the dead socket is replaced, `online` reconnects at once, the move lands', async (t) => {
  const s = await wire(t);
  s.sockets[0].silent = true;
  fire(listeners.win, 'offline');
  s.store.act('plant', { id: 'home.0.0', crop: 'wheat' });
  await s.advance(6000);
  assert.equal(s.socket.status, 'reconnecting', 'no answer in 5 s: the normal way from here');
  // offline, every new socket fails at once: the back-off grows to its longest step
  for (let i = 0; i < 40 && s.sockets.length < 9; i++) {
    const ws = s.sockets.at(-1);
    if (ws.readyState === 0) { ws.readyState = 3; ws.onclose?.({ code: 1006 }); }
    await s.advance(1000);
  }
  const ws = s.sockets.at(-1);
  if (ws.readyState === 0) { ws.readyState = 3; ws.onclose?.({ code: 1006 }); }
  const n = s.sockets.length;
  fire(listeners.win, 'online');
  assert.equal(s.sockets.length, n + 1, 'a new socket the moment the network is back');
  s.sockets.at(-1).open();
  await s.advance(500);
  assert.equal(s.socket.status, 'open');
  assert.equal(s.store.pending.length, 0);
  assert.equal(s.h.state.farm.objects['home.0.0'].crop?.def, 'wheat', 'the move made in the tunnel is on the farm');
});

test('offline, but the server answers (the farm runs on this computer): not a word', async (t) => {
  const s = await wire(t);
  fire(listeners.win, 'offline');
  await s.advance(8000);
  assert.deepEqual(s.said, []);
  assert.equal(s.sockets.length, 1);
  assert.equal(s.socket.status, 'open');
});
