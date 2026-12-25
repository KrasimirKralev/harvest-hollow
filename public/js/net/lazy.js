// One door for every lazy import() (QA r4 I4-01). A module whose fetch failed stays failed for the page (the browser
// keeps it in its module map), so only a reload brings it (main.js). lazyImport() rethrows; on a failed fetch, never on
// an error the module threw, it dispatches 'hh:assets-failed' { name, why }.
// What a sheet asks for at each opening (`again`) needs no reload when the browser fetches it anew (Chrome does), nor does
// a file asked for once in the background, when it says what to do with it on its late arrival (`again` a function). Once
// nothing is missing any more, on a later opening or as the line comes back (retryLost), it says 'hh:assets-back'.
export const IMPORT_FAILED = /Failed to fetch dynamically imported module|Importing a module script failed|error loading dynamically imported module/i;
export const importFailed = (err) => IMPORT_FAILED.test(String(err?.message ?? err ?? ''));

/** What did not arrive: name -> { load, use } when asking again is all it takes, else null (the page needs the reload). */
const lost = new Map();
const noted = new WeakSet();
export const filesLost = () => lost.size > 0;
function arrived(name) {
  if (lost.delete(name) && !lost.size) globalThis.dispatchEvent?.(new CustomEvent('hh:assets-back'));
}
/** The line is back: what can be asked for again is. */
export function retryLost() {
  for (const [name, it] of [...lost]) {
    // two tries can be on their way at once: the first to arrive is the one that counts
    if (it) Promise.resolve().then(it.load).then((m) => { if (lost.get(name) === it) { arrived(name); it.use?.(m); } })
      .catch((err) => { if (!importFailed(err)) console.error(`${name} did not start`, err); });
  }
}

export function noteImportFailure(name, err, again = null) {
  if (err && typeof err === 'object') { if (noted.has(err)) return; noted.add(err); }   // told already, then left uncaught
  lost.set(name, again);
  const why = String(err?.message ?? err ?? '').slice(0, 160);
  try { console.warn(`a game file did not load (${name}): ${why}`); } catch { /* no console */ }
  try { globalThis.dispatchEvent?.(new CustomEvent('hh:assets-failed', { detail: { name, why } })); } catch { /* no DOM */ }
}

/** 'reload' while the curtain is up and this tab reloaded fewer than `max` times in `windowMs` (no loop), else 'notice'. */
export function recoverPlan({ lifted, recent = [], now, max = 2, windowMs = 300_000 }) {
  const n = recent.filter((at) => at <= now && now - at < windowMs).length;
  return !lifted && n < max ? 'reload' : 'notice';
}

/** lazyImport('panels', () => import('./panels/index.js')): the import, a failed fetch reported, then rethrown.
 *  `again`: true when whoever asks will ask again (a sheet, at each opening); (module) => void for what is asked for once. */
export function lazyImport(name, load, again = false) {
  return Promise.resolve().then(load).then((m) => { arrived(name); return m; }, (err) => {
    if (importFailed(err)) noteImportFailure(name, err, again ? { load, use: typeof again === 'function' ? again : null } : null);
    throw err;
  });
}
