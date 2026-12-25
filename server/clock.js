// Authoritative server clock (tech-architecture §4.1). Epoch ms, monotonic: game time never runs backwards
// even if the wall clock does (NTP, manual change). `sidecar` is the persisted server.clock object
// ({ lastNow, devOffset }), so the guard and the offset survive a restart.
//
// Game time = wall + devOffset. devOffset is the sum of dev time warps and of absorbed backward wall steps.
// It is KEPT on a production boot (review-m0 M7): zeroing it under a save whose timestamps were written with it
// froze every timer and the partner's avatar for the warped duration. A production server refuses new warps.
//
// An absorbed step is paid back (v2). A box without a clock battery boots with an old wall clock: the step back was
// absorbed, then network time set the wall clock right again, and the whole gap stayed in the offset for good: the
// owners' farm ran 88 minutes early after four reboots (midnight at 22:32, the Fair closed at 18:32). Now a forward
// step gives the offset back at once, and what is left is paid back while nobody is on the farm (game time runs at
// half speed: it never stops and never goes back). Nobody sees it; a day later the farm's Sunday 20:00 is 20:00.

/** A backward wall step larger than this is absorbed into the offset instead of freezing game time. */
export const STEP_MS = 5000;

export class ServerClock {
  /**
   * @param {{ lastNow: number, devOffset?: number }} sidecar
   * @param {{ dev?: boolean, wall?: () => number, log?: Console }} [opts]
   */
  constructor(sidecar, { dev = false, wall = Date.now, mono = () => performance.now(), log = console } = {}) {
    this.c = sidecar;
    if (!Number.isFinite(this.c.lastNow)) this.c.lastNow = 0;
    if (!Number.isSafeInteger(this.c.devOffset)) this.c.devOffset = 0;
    this.dev = dev;
    this.wall = wall;
    this.mono = mono;
    this.log = log;
    /** true while no player is connected (server/app.js sets it): the offset is paid back only then */
    this.idle = () => false;
    this.read = null;            // the last wall and monotonic readings
    this.carry = 0;
    if (!dev && this.c.devOffset !== 0) {
      log.warn(`\x1b[33mgame time runs ${this.c.devOffset} ms ahead of the wall clock (a dev warp or a clock step `
        + 'saved in this data dir); kept so timers continue smoothly\x1b[0m');
    }
  }

  /** Current game time (integer epoch ms). */
  now() {
    const wall = Math.floor(this.wall());
    if (!this.dev) this.payBack(wall);
    const t = wall + this.c.devOffset;
    const last = this.c.lastNow;
    if (t < last) {
      // Small steps back (NTP slew, jitter) hold game time for their length. A real step (a manual change, an
      // RTC that resynced after resume) is absorbed, so game time continues from where it was (review-m0 M7).
      if (last - t > STEP_MS) {
        this.c.devOffset += last - t;
        this.log.warn(`wall clock went back ${last - t} ms; game time continues from where it was`);
      }
      return last;
    }
    this.c.lastNow = t;
    return t;
  }

  /** Bring an absorbed step back toward zero: at once when the wall clock steps forward, else slowly while idle. */
  payBack(wall) {
    const mono = this.mono();
    const last = this.read;
    this.read = { wall, mono };
    if (!last || this.c.devOffset <= 0) return;
    const ran = Math.max(0, mono - last.mono);
    const stepped = wall - last.wall - ran;
    let back = 0;
    if (stepped > STEP_MS) {
      back = Math.floor(stepped);
      this.log.warn(`wall clock went forward ${back} ms; it pays back the game clock's lead`);
    } else if (this.idle()) {
      this.carry += ran / 2;
      back = Math.floor(this.carry);
      this.carry -= back;
    }
    this.c.devOffset -= Math.min(this.c.devOffset, back);
  }

  /** Dev-only time warp (HH_DEV=1): jump game time forward by ms. */
  warp(ms) {
    if (!this.dev) throw new Error('warp is dev-only');
    if (!Number.isSafeInteger(ms) || ms <= 0) throw new Error('warp ms must be a positive integer');
    this.c.devOffset += ms;
    return this.now();
  }

  /** Raise the monotonic floor (journal replay restores it). */
  observe(t) { if (t > this.c.lastNow) this.c.lastNow = t; }
}
