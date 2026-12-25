// The whole test suite on other days of the year: one day per season, New Year's Eve, and the two nights the clocks change.
// Run it before a release (about as long as `npm test`, once per date):
//
//   node tools/date-matrix.mjs                     every date below
//   node tools/date-matrix.mjs 2027-04-15T10:00    only these (local time)
//   node tools/date-matrix.mjs --files "test/life.*.test.js"   only these test files
//
// Each run gets a `Date` that starts at the pretended moment and runs on from there (this file, imported first by every
// node process the suite starts). Timers and file times stay real. Exit code 1 when any date has a failure.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SELF = fileURLToPath(import.meta.url);
const ROOT = path.join(path.dirname(SELF), '..');
const DATES = ['2027-01-20T12:00', '2027-04-15T10:00', '2027-07-18T20:05', '2027-10-15T12:00', '2026-12-31T23:58', '2027-03-28T02:55', '2027-10-31T03:55'];

const to = process.env.HH_SHIFT_TO;
if (to) {
  const Real = Date;
  const off = new Real(to).getTime() - Real.now();
  if (!Number.isFinite(off)) throw new Error(`HH_SHIFT_TO: not a date: ${to}`);
  globalThis.Date = class Date extends Real {
    constructor(...a) { if (a.length) super(...a); else super(Real.now() + off); }

    static now() { return Real.now() + off; }
  };
}

async function main() {
  const args = process.argv.slice(2);
  const at = args.indexOf('--files');
  const files = at >= 0 ? args.splice(at, 2)[1] : 'test/**/*.test.js';
  const dates = args.length ? args : DATES;
  const out = path.join(ROOT, '.scratch/date-matrix');
  fs.mkdirSync(out, { recursive: true });
  let bad = 0;
  for (const d of dates) {
    const log = path.join(out, `${d.replace(/[^\d-]/g, '_')}.log`);
    const fd = fs.openSync(log, 'w');
    const child = spawn(process.execPath, ['--test', '--test-concurrency=3', files], { cwd: ROOT, stdio: ['ignore', fd, fd],
      env: { ...process.env, HH_SHIFT_TO: d, NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ''} --import=${SELF}`.trim() } });
    const code = await new Promise((r) => child.on('exit', (c) => r(c ?? 1)));
    fs.closeSync(fd);
    const text = fs.readFileSync(log, 'utf8');
    const n = (k) => Number(new RegExp(`^(?:ℹ|#) ${k} (\\d+)`, 'm').exec(text)?.[1] ?? NaN);
    if (code !== 0) bad++;
    console.log(`${d}  pass ${n('pass')}  fail ${n('fail')}${code === 0 ? '' : `  -> ${path.relative(ROOT, log)}`}`);
    for (const m of text.matchAll(/^✖ (.+?) \([\d.]+ms\)$/gm)) if (code !== 0) console.log(`    ${m[1]}`);
  }
  process.exitCode = bad ? 1 : 0;
}

if (!to && process.argv[1] && path.resolve(process.argv[1]) === SELF) await main();
