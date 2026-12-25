// Throwaway folders in the system temp directory that take themselves away (public issue #4). Tools and tests ask for
// theirs here, so nothing stays behind when a run ends, fails or is interrupted, and no server of theirs keeps running.
// Only what this process made is removed. HH_KEEP_TMP=1 keeps the folders, to look inside.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const made = new Set();
const children = new Set();
let armed = false;

function sweep() {
  // first the servers: one that still writes (its last snapshot) would bring its folder back
  for (const child of children) child.kill('SIGKILL');
  if (process.env.HH_KEEP_TMP) return;
  for (const p of made) {
    try { fs.rmSync(p, { recursive: true, force: true, maxRetries: 5, retryDelay: 40 }); } catch { /* read-only: left for a human */ }
  }
}

function arm() {
  if (armed) return;
  armed = true;
  process.on('exit', sweep);
  for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
    // Without a listener a signal ends node with no 'exit' event. When somebody else listens too (puppeteer closes its
    // browser and the run ends by itself, a tool finishes its evening first), how to stop is theirs to say.
    process.on(sig, () => { if (process.listenerCount(sig) === 1) process.exit(128 + os.constants.signals[sig]); });
  }
}

/** Remove this file or folder, which the caller made, when the process ends. Returns it. */
export function dropAtExit(p) {
  arm();
  made.add(p);
  return p;
}

/** A new empty folder `<temp directory>/<prefix>XXXXXX`, removed when the process ends. */
export function scratchDir(prefix) {
  return dropAtExit(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
}

/** A child process (a tool's own server) that never outlives this one. Returns it. */
export function endWithMe(child) {
  arm();
  children.add(child);
  child.once('exit', () => children.delete(child));
  return child;
}
