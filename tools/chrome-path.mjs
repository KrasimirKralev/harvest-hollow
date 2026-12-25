// The browser every tool drives (public issue #2): CHROME=<path> when it is set, else the first Chrome or Chromium in
// its usual places on Linux, macOS and Windows. Call it at the launch, not at import: tools import each other, and a
// machine without a browser still runs `npm test`.
import fs from 'node:fs';
import path from 'node:path';

/** Where Chrome and Chromium live on `platform`, the best first. */
export function chromePlaces({ env = process.env, platform = process.platform } = {}) {
  if (platform === 'win32') {
    const roots = [env.PROGRAMFILES, env['PROGRAMFILES(X86)'], env.LOCALAPPDATA].filter(Boolean);
    return ['Google\\Chrome', 'Chromium'].flatMap((app) => roots.map((r) => path.win32.join(r, app, 'Application', 'chrome.exe')));
  }
  if (platform === 'darwin') {
    const apps = ['/Applications', ...(env.HOME ? [path.posix.join(env.HOME, 'Applications')] : [])];
    return ['Google Chrome', 'Chromium'].flatMap((app) => apps.map((a) => `${a}/${app}.app/Contents/MacOS/${app}`));
  }
  return ['/opt/google/chrome/chrome', '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium',
    '/usr/bin/chromium-browser', '/snap/bin/chromium'];
}

/** The browser to launch; throws one message that says what to set when there is none. */
export function chromePath({ env = process.env, platform = process.platform, exists = fs.existsSync } = {}) {
  if (env.CHROME) return env.CHROME;
  const places = chromePlaces({ env, platform });
  const found = places.find((p) => exists(p));
  if (found) return found;
  throw new Error(`No Chrome or Chromium found. Install one, or set CHROME=<path to the browser>${
    platform === 'win32' ? ' (PowerShell: $env:CHROME = \'C:\\...\\chrome.exe\')' : ''}. Looked in: ${places.join(', ')}`);
}
