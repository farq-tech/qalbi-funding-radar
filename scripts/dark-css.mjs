// Builds src/dark.css: the radar's dark appearance, like the app's dark mode.
// It reads the light stylesheets and writes, for every rule that sets a colour, the same rule
// with that colour moved to the dark palette, all inside @media (prefers-color-scheme: dark).
// Run by `npm run build` (prebuild), so the dark look follows every change to the light styles.
import { readFileSync, writeFileSync } from 'node:fs';

const sources = ['src/styles.css', 'src/today.css', 'src/brand.css', 'src/qalbi-kit.css', 'src/focus.css'];
const out = 'src/dark.css';

// Brand tokens in dark, matching the app's dark mode: near-black teal paper, light ink.
const tokens = `:root{color-scheme:dark;--ink:#EAF2F0;--ink2:#C3D1CE;--muted:#93A6A2;--teal:#5CC2B6;--teal-mid:#2F9C92;--teal-dark:#0B3F3A;--mint:#16302D;--coral:#F2977D;--coral-soft:#F2977D;--coral-bg:#3A221C;--gold:#D9B26A;--sand:#1E2A27;--canvas:#0C1513;--line:#24332F;--white:#14201E;--red:#F08F78;--red-bg:#3A221C;--amber:#E5B35A;--amber-bg:#2E2614;--green:#6FCB9C;--green-bg:#15301F;--shadow:0 10px 30px rgba(0,0,0,.35);color:var(--ink);background:var(--canvas)}`;

// Rules whose colours are deliberate on both appearances: the teal hero, active nav, primary buttons, splash.
const keep = /\.focus-hero|\.focus-figures|\.month-line\.on-dark|\.section-tabs a\.active|\.pipe-step|\.pulse-hero|\.side-nav a\.active|\.button\.primary|\.loading-page|\.heart-|\.mobile-nav a\.active|\.logo-tile/;

function parseColor(v) {
  v = v.trim().toLowerCase();
  if (v === '#fff' || v === 'white') return [255, 255, 255, 1];
  let m = v.match(/^#([0-9a-f]{3})$/);
  if (m) return [...m[1]].map(c => parseInt(c + c, 16)).concat(1);
  m = v.match(/^#([0-9a-f]{6})$/);
  if (m) return [0, 2, 4].map(i => parseInt(m[1].slice(i, i + 2), 16)).concat(1);
  m = v.match(/^rgba?\(([^)]+)\)$/);
  if (m) { const p = m[1].split(',').map(Number); return [p[0], p[1], p[2], p.length > 3 ? p[3] : 1]; }
  return null;
}
function toHsl([r, g, b]) {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min, s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  const h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h * 60, s, l];
}
const hsl = (h, s, l, a = 1) => a < 1 ? `hsla(${h.toFixed(0)},${(s * 100).toFixed(0)}%,${(l * 100).toFixed(0)}%,${a})` : `hsl(${h.toFixed(0)},${(s * 100).toFixed(0)}%,${(l * 100).toFixed(0)}%)`;

// Surfaces: light paper becomes dark surface, keeping a hint of its hue (amber notices stay amber, mint stays mint).
function surface(c) {
  const [h, s, l] = toHsl(c);
  if (l < 0.55) return null;                       // already a strong colour (teal button, coral tag): keep
  // Near-white paper (white, warm paper, faint mint) all becomes the app's teal-black surface;
  // tinted fills (amber, red, green notices) keep their hue so their meaning survives.
  if (l > 0.93 || s < 0.08) return hsl(168, 0.2, 0.1 + (1 - l) * 0.8, c[3]);
  return hsl(h, Math.min(0.35, s * 0.45), 0.12 + (1 - l) * 0.6, c[3]);
}
// Text: dark ink becomes light ink; accent text is lifted so it stays readable on dark.
function ink(c) {
  const [h, s, l] = toHsl(c);
  if (l > 0.8) return null;                        // white text sits on strong colours: keep
  if (s > 0.25) return hsl(h, Math.min(0.6, s), Math.max(0.68, 1 - l * 0.45), c[3]);
  return hsl(168, Math.min(0.12, Math.max(0.06, s)), 0.93 - l * 0.55, c[3]);
}
function line(c) {
  const [h, s, l] = toHsl(c);
  if (l < 0.6) return null;
  return hsl(h, Math.min(0.2, s), 0.2 + (1 - l) * 0.4, c[3]);
}

const colorRe = /#[0-9a-fA-F]{6}\b|#[0-9a-fA-F]{3}\b|rgba?\([^)]*\)|(?<![-\w])white\b/g;
function mapValue(prop, value) {
  if (/url\(/.test(value)) return null;
  if (/gradient/.test(value) && !/^background(-image)?$/.test(prop)) return null;
  const kind = /^color$|^fill$|^stroke$|^caret-color$/.test(prop) ? ink
    : /^background(-color|-image)?$/.test(prop) ? surface
    : /^border|^outline/.test(prop) ? line : null;
  if (!kind) return null;
  let changed = false;
  const next = value.replace(colorRe, m => {
    const c = parseColor(m); if (!c) return m;
    const d = kind(c); if (!d) return m;
    changed = true; return d;
  });
  return changed ? next : null;
}

// A small CSS walker: enough for these hand-written, minified files (rules, @media, @font-face, @keyframes).
function walk(css, emit, media = []) {
  let i = 0;
  while (i < css.length) {
    const open = css.indexOf('{', i);
    if (open < 0) break;
    const prelude = css.slice(i, open).replace(/\/\*[\s\S]*?\*\//g, '').trim();
    let depth = 1, j = open + 1;
    while (j < css.length && depth) { if (css[j] === '{') depth++; else if (css[j] === '}') depth--; j++; }
    const body = css.slice(open + 1, j - 1);
    if (prelude.startsWith('@media') || prelude.startsWith('@supports')) walk(body, emit, [...media, prelude]);
    else if (!prelude.startsWith('@')) emit(prelude, body, media);
    i = j;
  }
}

const rules = [
  // Strong teal stays deep in dark, as in the app, so white text on it keeps its contrast.
  '.button.primary{background:linear-gradient(135deg,#1C8A81,#0B5D57);border-color:#0B5D57;color:#fff}',
  '.side-nav a.active{background:linear-gradient(135deg,#1C8A81,#0B3F3A);color:#fff}',
  '.logo-tile{background:#fff}',
  '.page-footer strong{color:var(--ink2)}',
];
for (const file of sources) {
  walk(readFileSync(file, 'utf8'), (selector, body, media) => {
    if (selector === ':root' || keep.test(selector)) return;
    const decls = [];
    for (const part of body.split(';')) {
      const k = part.indexOf(':'); if (k < 0) continue;
      const prop = part.slice(0, k).trim().toLowerCase(), value = part.slice(k + 1).trim();
      const mapped = mapValue(prop, value.replace(/!important/, '').trim());
      if (mapped) decls.push(`${prop}:${mapped}${/!important/.test(value) ? '!important' : ''}`);
    }
    if (decls.length) rules.push(media.reduceRight((inner, m) => `${m}{${inner}}`, `${selector}{${decls.join(';')}}`));
  });
}

// Funder card standing edges: brighter in dark so the frame stays readable.
rules.push(':root .dir-card.is-apply{border-inline-start-color:#3FB8AC}', ':root .dir-card.is-closed{border-inline-start-color:#8A9896}', ':root .dir-card.is-contact{border-inline-start-color:#D9B776}', ':root .dir-card.is-nosite{border-inline-start-color:#E07A62}');
writeFileSync(out, `/* Generated by scripts/dark-css.mjs from the light styles. Do not edit by hand. */\n@media (prefers-color-scheme: dark){\n${tokens}\n${rules.join('\n')}\n}\n`);
console.log(`dark.css: ${rules.length} rules`);
