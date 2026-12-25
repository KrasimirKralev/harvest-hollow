// `npm run dev` on every system (public issue #1): npm runs a script through cmd.exe on Windows, where
// `HH_DEV=1 node ...` is an error. Starts `node --watch server/index.js` with the dev routes on and the save in
// ./data-dev; a value that is already set wins. HH_DEV is set here and nowhere else: `npm start` must never have it
// (it opens the time-warp routes).
import { spawn } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
/** The same signal again within this time is one Ctrl+C told twice (the terminal, then npm), not a second press. */
const REPEAT_MS = 500;

/** The dev server's environment. Empty counts as not set: the server reads an empty HH_DATA_DIR as ./data, the real farm. */
export function devEnv(env = process.env) {
  return { ...env, HH_DEV: env.HH_DEV || '1', HH_DATA_DIR: env.HH_DATA_DIR || './data-dev' };
}

/** Run `command` until it ends: resolves its exit code (128 + n when a signal ended it, as a shell reports it). */
export function run({ command = [process.execPath, '--watch', 'server/index.js'], env = devEnv(), cwd = ROOT } = {}) {
  const windows = process.platform === 'win32';
  // Linux and macOS: a process group of its own, so Ctrl+C reaches this file alone and is passed on once. In one group
  // the terminal and `node --watch` both tell the server, which reads the second as "forced exit" and skips its save.
  const child = spawn(command[0], command.slice(1), { cwd, env, stdio: 'inherit', detached: !windows });
  let last = -Infinity;
  const pass = (sig) => {
    // Windows tells every process of the console itself, and kill() there ends the server without its final save
    if (windows || performance.now() - last < REPEAT_MS) return;
    last = performance.now();
    child.kill(sig === 'SIGINT' ? 'SIGINT' : 'SIGTERM');   // the two that `node --watch` hands on to the server
  };
  const signals = windows ? ['SIGINT', 'SIGBREAK', 'SIGHUP'] : ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGQUIT'];
  for (const sig of signals) process.on(sig, pass);
  return new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('exit', (code, sig) => resolve(code ?? 128 + os.constants.signals[sig]));
  }).finally(() => { for (const sig of signals) process.off(sig, pass); });
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  run().then((code) => { process.exitCode = code; }, (err) => {
    console.error(`npm run dev could not start the server: ${err.message}`);
    process.exitCode = 1;
  });
}
