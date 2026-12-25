// The helper's screens, loaded only where they are offered (Harness Hollow, lead 2026-10-13). The game boots without
// a byte of the helper's ui: after each welcome this asks the farm's server (GET <base>/state) and, only when it
// answers `enabled: true`, loads the stylesheet, the words (i18n area 'harness') and ui/harness/index.js, then hands the
// helper to ui/index.js. A server with the helper off (the hosted site until its owner turns it on) costs one small
// request per visit and nothing else. The answer goes on to the helper (v2: it asked the same thing again), and a device
// that had the helper at its last visit starts its files while it asks: the button is there with the farm, not after it.
//
//   bootHarness(S, onReady(helper)) -> stop()
import { sheetUrl, assetPath } from '../../net/asset-base.js';
import { farm, session as farmSession } from '../../net/farm.js';
import { lazyImport, importFailed } from '../../net/lazy.js';
import { onHarness, harnessAuth } from '../../harness/bus.js';
import { harnessBase } from '../../harness/api.js';
import { farmerKey } from './link.js';

/** The stylesheet, by the versioned URL the page knows it by (net/asset-base.js). */
function loadCss(doc) {
  // option 2 (option2#6, infra's patch): compared through assetPath, linked through sheetUrl (the host or this server)
  const href = '/css/harness.css'; // asset-ok: compared through assetPath, linked through sheetUrl
  if ([...doc.querySelectorAll('link')].some((l) => assetPath(l.getAttribute('href') || '').split('?')[0] === href)) return Promise.resolve();
  return new Promise((resolve) => {
    const link = doc.createElement('link');
    link.rel = 'stylesheet';
    link.href = sheetUrl(href);
    // a stylesheet that fails still lets the helper work (unstyled is better than missing)
    link.onload = () => resolve();
    link.onerror = () => resolve();
    doc.head.append(link);
  });
}

const SEEN_KEY = 'hh.helperSeen';
const seen = { get() { try { return globalThis.localStorage?.getItem(SEEN_KEY) === '1'; } catch { return false; } },
  set(on) { try { if (on) globalThis.localStorage?.setItem(SEEN_KEY, '1'); else globalThis.localStorage?.removeItem(SEEN_KEY); } catch { /* blocked */ } } };

export function bootHarness(S, onReady, { doc = globalThis.document, fetcher = (...a) => globalThis.fetch(...a) } = {}) {
  let state = 'idle';             // idle | asking | loading | ready | stopped
  let news = false;               // the bus spoke of a job since the question: its answer may be old
  let files = null;
  const load = () => files ??= Promise.all([lazyImport('harvey', () => import('./index.js')),
    lazyImport('harvey-words', () => import('../../i18n/harness.js')), loadCss(doc)])
    .catch((err) => { files = null; throw err; });
  async function probe() {
    if (state !== 'idle') return;
    const key = farmerKey({ bus: { harnessAuth }, scope: farm, session: farmSession, pid: S.store?.pid });
    if (!key) return;
    state = 'asking';
    news = false;
    if (seen.get()) load().catch(() => {});       // said below, if the server does offer it
    let on = false;
    let first = null;
    try {
      const r = await fetcher(`${harnessBase(farm)}/state`, { headers: { Authorization: `Bearer ${key}` }, cache: 'no-store' });
      if (r.ok) { first = { ok: true, status: r.status, data: await r.json() }; on = first.data?.enabled === true; seen.set(on); }
    } catch { on = false; }
    if (state === 'stopped') return;
    if (!on) { state = 'idle'; return; }            // asked again after the next welcome (a restart may turn it on)
    state = 'loading';
    try {
      const [m, i18n] = await load();
      await i18n.loaded();
      if (state === 'stopped') return;
      state = 'ready';
      onReady(m.createHarnessUi(S, { first: () => (news ? null : first) }));
    } catch (err) {
      if (!importFailed(err)) console.error('the helper did not start', err);
      state = 'idle';
    }
  }
  const offBus = onHarness((m) => { if (m.e === 'auth' && m.pid) probe(); else if (m.e !== 'auth' && m.e !== 'content') news = true; });
  const offWelcome = S.store?.on?.('welcome', () => probe());
  if (harnessAuth()) probe();
  return () => { state = 'stopped'; offBus(); offWelcome?.(); };
}
