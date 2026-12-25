// Version 2, found by the coop e2e after the merge: the first farmer online makes an overdue balloon due (M0), and that
// delta went out AHEAD of the welcome it is part of. A page that came back read it as a gap and asked for the farm twice.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { testServer } from './helpers.js';
import { writeSave, resume } from './helpers/server.js';

test('coming back: nothing the welcome already holds is sent ahead of it', async () => {
  const { dir, tokens } = writeSave({ now: Date.now() - 6 * 3_600_000, level: 12 });
  const s = await testServer({ dataDir: dir });
  try {
    const { c, w } = await resume(s.port, tokens.p1, 'p1back');
    assert.equal(w.t, 'welcome');
    assert.deepEqual(c.msgs.filter((m) => m.t === 'd').filter((m) => m.v <= w.v), [], 'no delta of the welcome\'s own past');
    const { c: d, w: w2 } = await resume(s.port, tokens.p2, 'p2back');
    assert.deepEqual(d.msgs.filter((m) => m.t === 'd' && m.v <= w2.v), []);
    c.close(); d.close();
  } finally { await s.close(); }
});
