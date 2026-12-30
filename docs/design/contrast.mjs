// Contrast figures for tokens.css, both themes. Same pairs as the chassis tokens.test.ts plus this product's own.
// Run: node contrast.mjs   Exits 1 if a pair is under its limit.
import { readFileSync } from 'node:fs';
const css = readFileSync(new URL('./tokens.css', import.meta.url), 'utf8');
const token = (name, dark) => {
  const m = css.match(new RegExp(`--${name}: (?:light-dark\\((#\\w{6}), (#\\w{6})\\)|(#\\w{6}));`));
  if (!m) throw new Error(`--${name} is not a hex colour`);
  return m[3] ?? (dark ? m[2] : m[1]);
};
const lum = (h) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
const G = ['ground', 'surface'];
const text = [
  ['ink', [...G, 'surface-sunk', 'accent-soft', 'danger-soft', 'ok-soft', 'warn-soft']], ['ink-2', [...G, 'surface-sunk']], ['ink-3', [...G, 'surface-sunk']],
  ['accent', [...G, 'accent-soft']], ['ok', [...G, 'ok-soft']], ['warn', [...G, 'warn-soft']], ['danger', [...G, 'danger-soft']],
  ['accent-ink', ['accent', 'accent-hover']], ['ink-inverse', ['ink', 'ok']], ['ink-inverse-2', ['ink']],
  ['rail-ink', ['rail', 'rail-raised']], ['rail-ink-muted', ['rail', 'rail-raised']], ['plate-ink', ['plate']], ['demo-ink', ['demo']],
  ['recht-ink', ['recht']], ['ruhe-ink', ['ruhe']], ['ruhe-on-rail-ink', ['ruhe-on-rail']], ['ruhe-on-rail', ['rail']], ['focus-on-rail', ['rail']],
];
const edges = [['line-strong', G], ['focus', G], ['focus-on-rail', ['rail', 'rail-raised']], ['rail-ink', ['rail', 'rail-raised']], ['focus-on-inverse', ['ink']], ['recht', G], ['ruhe', G], ['ruhe-on-rail', ['rail']], ['warn', G]];
let bad = 0;
for (const [list, min, kind] of [[text, 4.5, 'text'], [edges, 3, 'edge']])
  for (const [fg, bgs] of list) {
    const row = [false, true].map((d) => bgs.map((bg) => { const r = ratio(token(fg, d), token(bg, d)); if (r < min) bad++; return `${bg} ${(Math.floor(r * 10) / 10).toFixed(1)}${r < min ? ' FAIL' : ''}`; }).join(', '));
    console.log(`${kind}  --${fg}\n  light  ${row[0]}\n  dark   ${row[1]}`);
  }
console.log(bad ? `${bad} pairs under the limit` : 'all pairs pass');
process.exit(bad ? 1 : 0);
