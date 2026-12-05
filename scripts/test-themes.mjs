// Themes: runs themeVars for every theme (src/lib/theme/themes.ts, ported from LayoutB.dc.html "sc-themes") and checks
//   - the 19 themes, their ids and groups, and that each resolves completely ('@' references gone, same token set everywhere);
//   - the base :root block in src/styles/tokens.css equals Graphite (themeVars('graphite')): "Graphite = today's look";
//   - never-themed tokens stay untouched: --sc-cat-*, --sc-de-*, the status ladders (run, ok, warn, danger, view), gene and
//     numeric scales, plot chrome (the three pinned values are the same in every theme and equal their :root values);
//   - contrast: the text and mark pairs the designer lists (ThemeBoard.dc.html CHECKS; text >= 4.5, marks >= 3) in every theme;
//   - the state class: empty or unknown localStorage `sclab.theme` gives indigo-panels, a choice is saved and applied on the root.
// Vite bundles the state class (runes compile); no DOM.
//
//   node scripts/test-themes.mjs
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'themes-'));
await build({
  configFile: false,
  root,
  logLevel: 'warn',
  plugins: [svelte()],
  resolve: { conditions: ['browser'] },
  build: { outDir: out, emptyOutDir: true, minify: false, lib: { entry: join(root, 'scripts/theme-state.entry.ts'), formats: ['es'], fileName: 'themes' } },
});

// what the state class expects from a browser
const store = new Map();
let storageOff = false;
globalThis.window = {
  localStorage: {
    getItem: (k) => {
      if (storageOff) throw new Error('storage off');
      return store.get(k) ?? null;
    },
    setItem: (k, v) => {
      if (storageOff) throw new Error('storage off');
      store.set(k, String(v));
    },
  },
};
const rootEl = {
  style: {
    props: {},
    setProperty(k, v) {
      this.props[k] = v;
    },
  },
  dataset: {},
};
globalThis.document = { documentElement: rootEl };
const { THEMES, THEME_KEY, DEFAULT_THEME, themeVars, themeStyle, themeThumb, theme, applyTheme } = await import(pathToFileURL(join(out, 'themes.js')).href);

let n = 0;
const eq = (got, want, what) => {
  n++;
  const a = JSON.stringify(got);
  const b = JSON.stringify(want);
  if (a !== b) throw new Error(`FAILED: ${what}\n  got  ${a}\n  want ${b}`);
};
const ok = (cond, what) => eq(!!cond, true, what);

// ---------- the table ----------
const IDS = [
  'graphite', 'indigo', 'apricot', 'spruce', 'plum', 'light',
  'indigo-panels', 'spruce-panels', 'plum-panels', 'sand', 'sage',
  'indigo-cards', 'amber-inspector', 'slate-frame', 'spruce-sand', 'plum-bold', 'indigo-teal-sand', 'spruce-plum-cream', 'slate-apricot',
];
eq(THEMES.map((t) => t.id), IDS, "theme ids, in the designer's order");
eq(THEMES.length, 19, '19 themes');
eq(THEMES.filter((t) => !t.group).length, 6, '6 base themes');
eq(THEMES.filter((t) => t.group === 'panels').map((t) => t.id), ['indigo-panels', 'spruce-panels', 'plum-panels', 'sand', 'sage'], 'panels group');
eq(THEMES.filter((t) => t.group === 'patterns').length, 8, '8 patterns');
eq(new Set(THEMES.map((t) => t.id)).size, 19, 'ids are unique');
eq(DEFAULT_THEME, 'indigo-panels', 'default theme');
eq(THEME_KEY, 'sclab.theme', 'storage key');
for (const t of THEMES) {
  eq([t.gray.length, t.accent.length], [12, 12], `${t.id}: two 12-step ladders`);
  for (const h of [...t.gray, ...t.accent]) ok(/^#[0-9A-F]{6}$/i.test(h), `${t.id}: ladder value ${h} is a hex colour`);
}

// ---------- every theme resolves ----------
const keysOf = (id) => Object.keys(themeVars(id)).sort();
const baseKeys = keysOf('graphite');
for (const t of THEMES) {
  const v = themeVars(t.id);
  eq(keysOf(t.id), baseKeys, `${t.id}: the same token set as Graphite`);
  for (const [k, x] of Object.entries(v)) {
    ok(typeof x === 'string' && x.length > 0, `${t.id}: --sc-${k} has a value`);
    ok(!x.startsWith('@'), `${t.id}: --sc-${k} is resolved (${x})`);
    ok(x === 'transparent' || x === 'none' || /^#[0-9A-F]{6}$/i.test(x) || x.startsWith('inset '), `${t.id}: --sc-${k} is a colour or a shadow (${x})`);
  }
  eq(themeStyle(t.id).split(';').filter(Boolean).length, baseKeys.length, `${t.id}: themeStyle has every property`);
  eq(themeThumb(t.id).length, 12, `${t.id}: layout thumbnail has 12 blocks`);
}
eq(themeVars('no-such-theme'), themeVars('graphite'), "themeVars: an unknown id gives Graphite (the mock's THEMES[0])");

// ---------- tokens.css :root equals Graphite ----------
const css = readFileSync(join(root, 'src/styles/tokens.css'), 'utf8');
const rootBlock = css.slice(css.indexOf(':root{') + 6, css.indexOf('\n}\n'));
const decl = {};
for (const m of rootBlock.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/--sc-([a-z0-9-]+):([^;]+);/g)) decl[m[1]] = m[2].trim();
const resolveCss = (k, depth = 0) => {
  const x = decl[k];
  if (x === undefined || depth > 8) return undefined;
  const ref = x.match(/^var\(--sc-([a-z0-9-]+)\)$/);
  return ref ? resolveCss(ref[1], depth + 1) : x;
};
const graphite = themeVars('graphite');
let compared = 0;
for (const [k, x] of Object.entries(graphite)) {
  const base = resolveCss(k);
  if (base === undefined) continue;
  compared++;
  eq(base.toUpperCase(), x.toUpperCase(), `tokens.css :root --sc-${k} equals Graphite`);
}
ok(compared > 120, `tokens.css :root covers the themed tokens (${compared} compared)`);
// every token a theme sets exists in :root (so a component's fallback and the default are the same value)
const missing = baseKeys.filter((k) => decl[k] === undefined);
eq(missing, [], 'every themed token has a :root default in tokens.css');

// ---------- never themed ----------
const STATUS = /^(run|ok|warn|danger|view)(-\d+|-ink|-soft|-line|-hover|-press)?$/;
const PLOT = new Set(['plot-bg', 'plot-point', 'plot-na', 'overlay-halo', 'viridis']);
const PINNED = { 'plot-frame': '#E2E4E8', 'plot-axis': '#53575E', overlay: '#1B1E23' };
for (const t of THEMES) {
  const v = themeVars(t.id);
  for (const k of Object.keys(v)) {
    ok(!/^cat-\d+$/.test(k), `${t.id}: --sc-${k} (cluster colours) is not themed`);
    ok(!/^de-/.test(k), `${t.id}: --sc-${k} (DE) is not themed`);
    ok(!STATUS.test(k), `${t.id}: --sc-${k} (status ladder) is not themed`);
    ok(!PLOT.has(k), `${t.id}: --sc-${k} (plot, gene and numeric scales) is not themed`);
  }
  for (const [k, want] of Object.entries(PINNED)) eq(v[k], want, `${t.id}: pinned --sc-${k}`);
  eq(v['run-track'], v['gray-4'], `${t.id}: run-track follows gray 4, as the :root block derives it`);
}
for (const [k, want] of Object.entries(PINNED)) eq(resolveCss(k)?.toUpperCase(), want, `tokens.css :root --sc-${k} is the pinned value`);
// the :root block keeps the data colours the themes must not touch
ok(/--sc-cat-1:#2463C8/.test(rootBlock) && /--sc-de-up:#FD622D/.test(rootBlock) && /--sc-run-9:#007EAE/.test(rootBlock), 'tokens.css keeps cat, de and status values');

// ---------- contrast (ThemeBoard.dc.html CHECKS) ----------
const CHECKS = [
  ['Body text', 'ink', 'canvas', 4.5], ['Muted text', 'muted', 'surface', 4.5], ['Muted on sunk', 'muted', 'surface-sunk', 4.5], ['Link', 'link', 'surface', 4.5],
  ['Rail current', 'rail-active-ink', 'rail-active-bg', 4.5], ['Run label', 'on-primary', 'primary', 4.5], ['Done step', 'ink', 'step-done', 4.5],
  ['Current step line', 'step-current-line', 'step-current', 3], ['Focus ring', 'focus', 'canvas', 3], ['Bar text', 'top-ink', 'top-bg', 4.5],
  ['Bar secondary', 'top-ink-2', 'top-bg', 4.5], ['Bar link', 'top-link', 'top-bg', 4.5], ['Export label', 'top-on-primary', 'top-primary', 4.5],
  ['Export edge', 'top-primary', 'top-bg', 3], ['Job chip', 'top-run-ink', 'top-run-soft', 4.5], ['Running icon', 'top-run', 'top-bg', 3],
  ['Saved icon', 'top-ok', 'top-bg', 3], ['Memory warning', 'top-warn', 'top-bg', 4.5], ['Warning fill', 'top-warn', 'top-track', 3], ['Logo mark', 'top-mark', 'top-bg', 3],
  ['Step row text', 'steprow-ink', 'steprow-bg', 4.5], ['Chip label', 'chip-ink', 'chip-bg', 4.5], ['Chip number', 'chip-num', 'chip-bg', 4.5],
  ['Done chip', 'chip-done-ink', 'chip-done-bg', 4.5], ['Done icon', 'chip-ico-ok', 'chip-done-bg', 3], ['Chip icon', 'chip-ico', 'chip-bg', 3],
  ['Current chip ring', 'chip-current-line', 'chip-current-bg', 3], ['Step row focus', 'steprow-focus', 'steprow-bg', 3], ['All steps', 'steprow-btn-ink', 'steprow-btn-bg', 4.5],
  ['Inspector tab', 'insp-tab-ink', 'insp-tabs-bg', 4.5], ['Active tab', 'insp-tab-active-ink', 'insp-tab-active-bg', 4.5], ['Inspector text', 'muted', 'insp-bg', 4.5],
  ['Tab indicator', 'tab-indicator', 'insp-tab-active-bg', 3], ['Tab focus', 'focus', 'insp-tabs-bg', 3], ['Plot tab', 'plottab-ink', 'plottabs-bg', 4.5],
  ['Plot tab indicator', 'plottab-indicator', 'plottab-active-bg', 3],
  ['Workspace text', 'muted', 'work-bg', 4.5], ['Rail item', 'rail-ink', 'rail-bg', 4.5], ['Rail focus', 'focus', 'rail-bg', 3],
  ['Table text', 'ink', 'insp-data-bg', 4.5], ['Workspace focus', 'focus', 'work-bg', 3],
];
// transparent surfaces resolve to what shows through them; the tab indicator is the cap when the theme draws folder tabs, else the underline
function surfaceVars(v) {
  const o = { ...v };
  if (o['insp-tabs-bg'] === 'transparent') o['insp-tabs-bg'] = o['insp-bg'];
  if (o['insp-tab-active-bg'] === 'transparent') o['insp-tab-active-bg'] = o['insp-tabs-bg'];
  if (o['plottab-active-bg'] === 'transparent') o['plottab-active-bg'] = o['plottabs-bg'];
  o['tab-indicator'] = o['tab-shadow'] !== 'none' ? o['tab-cap'] : o['insp-tab-mark'];
  o['plottab-indicator'] = o['tab-shadow'] !== 'none' ? o['tab-cap'] : o['plottab-mark'];
  return o;
}
const rgbOf = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);
const linC = (c) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
const lumOf = (h) => {
  const c = rgbOf(h).map(linC);
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
};
const ratio = (a, b) => {
  const x = lumOf(a);
  const y = lumOf(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
};
const fails = [];
let minRatio = Infinity;
for (const t of THEMES) {
  const v = surfaceVars(themeVars(t.id));
  for (const [label, fg, bg, need] of CHECKS) {
    const r = ratio(v[fg], v[bg]);
    n++;
    minRatio = Math.min(minRatio, r / need);
    if (r < need) fails.push(`${t.id}: ${label} ${v[fg]} on ${v[bg]} = ${r.toFixed(2)} (needs ${need})`);
  }
}
if (fails.length) throw new Error(`FAILED: contrast\n  ${fails.join('\n  ')}`);

// ---------- the state class ----------
store.clear();
theme.init();
eq(theme.id, 'indigo-panels', 'state: empty storage gives indigo-panels');
eq(rootEl.style.props['--sc-top-bg'], themeVars('indigo-panels')['top-bg'], 'state: the default is applied on the root');
eq(rootEl.dataset.theme, 'indigo-panels', 'state: data-theme on the root');
store.set(THEME_KEY, 'no-such-theme');
theme.init();
eq(theme.id, 'indigo-panels', 'state: an unknown id gives indigo-panels');
store.set(THEME_KEY, 'sage');
theme.init();
eq(theme.id, 'sage', 'state: a saved id is restored');
theme.set('plum');
eq(store.get(THEME_KEY), 'plum', 'state: the choice is saved');
eq(rootEl.style.props['--sc-accent-9'], themeVars('plum')['accent-9'], 'state: the choice is applied');
eq(Object.keys(rootEl.style.props).length, baseKeys.length, 'state: every token is set on the root');
theme.set('no-such-theme');
eq(theme.id, 'plum', 'state: an unknown id is ignored');
theme.set('graphite');
eq(rootEl.style.props['--sc-primary'], themeVars('graphite').primary, 'state: switching changes tokens');
eq(Object.keys(rootEl.style.props).length, baseKeys.length, 'state: switching leaves the token set unchanged');
storageOff = true;
theme.init();
eq(theme.id, 'indigo-panels', 'state: storage off gives indigo-panels');
theme.set('spruce');
eq(theme.id, 'spruce', 'state: with storage off the choice lasts the session');
applyTheme('light', rootEl);
eq(rootEl.dataset.theme, 'light', 'applyTheme on a given root');

console.log(`theme checks passed (${n}): ${THEMES.length} themes, ${baseKeys.length} tokens each, ${CHECKS.length} contrast pairs each, tightest ratio ${minRatio.toFixed(3)} x target`);
