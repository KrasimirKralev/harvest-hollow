// v2 skin lane: the contrast of two colours as the stylesheets write them (a hex, or a token of style.css's :root),
// so a test can ask "is this text readable on that surface" and survive a colour change that keeps it readable.
import fs from 'node:fs';

const root = fs.readFileSync(new URL('../../public/css/style.css', import.meta.url), 'utf8');
const TOKENS = new Map([...root.matchAll(/(--[\w-]+):\s*([^;}]+);/g)].map((m) => [m[1], m[2].trim()]));

/** A hex colour behind any chain of var(--token), or null (gradients, rgba and none have no single colour). */
export function hexOf(value) {
  let v = String(value ?? '').trim();
  for (let i = 0; i < 6; i++) {
    const m = /^var\((--[\w-]+)(?:,\s*([^)]+))?\)$/.exec(v);
    if (!m) break;
    v = TOKENS.get(m[1]) ?? m[2] ?? '';
  }
  if (/^#[0-9a-f]{3}$/i.test(v)) v = `#${[...v.slice(1)].map((c) => c + c).join('')}`;
  return /^#[0-9a-f]{6}$/i.test(v) ? v : null;
}

const lum = (hex) => {
  const c = hex.slice(1).match(/../g).map((x) => parseInt(x, 16) / 255)
    .map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
};

/** WCAG contrast ratio of two colours; NaN when one of them is not a single colour. */
export function contrast(a, b) {
  const [x, y] = [hexOf(a), hexOf(b)];
  if (!x || !y) return NaN;
  const [hi, lo] = [lum(x), lum(y)].sort((p, q) => q - p);
  return (hi + 0.05) / (lo + 0.05);
}
