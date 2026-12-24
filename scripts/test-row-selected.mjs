// --sc-row-selected: the selected-row background of every selectable table. Per theme the resolved token must keep a
// visible step from --sc-surface (contrast >= 1.15:1; themes whose accent 4 is too close to the surface override it with
// accent 5), and the selectable tables (Datasets, Files, Info > Samples) must use it. The Genomes library has no
// selected row (a row opens its reference).
//
//   node scripts/test-row-selected.mjs
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'vite';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'rowsel-'));
await build({
  configFile: false, root, logLevel: 'warn',
  build: { outDir: out, emptyOutDir: true, minify: false, lib: { entry: join(root, 'src/lib/theme/themes.ts'), formats: ['es'], fileName: 'themes' } },
});
const { THEMES, themeVars } = await import(pathToFileURL(join(out, 'themes.js')).href);

const MIN = 1.15;
const lin = (c) => ((c /= 255) <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const lum = (h) => 0.2126 * lin(parseInt(h.slice(1, 3), 16)) + 0.7152 * lin(parseInt(h.slice(3, 5), 16)) + 0.0722 * lin(parseInt(h.slice(5, 7), 16));
const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };

const fails = [];
const rows = [];
for (const t of THEMES) {
  const v = themeVars(t.id);
  const sel = v['row-selected'];
  if (!/^#[0-9A-F]{6}$/i.test(sel ?? '')) { fails.push(`${t.id}: --sc-row-selected is not a colour (${sel})`); continue; }
  const r = ratio(sel, v.surface);
  const which = sel.toUpperCase() === v['accent-5'].toUpperCase() ? 'accent-5' : sel.toUpperCase() === v['accent-4'].toUpperCase() ? 'accent-4' : 'other';
  rows.push(`${t.id.padEnd(18)} ${which.padEnd(9)} ${r.toFixed(3)}`);
  if (r < MIN) fails.push(`${t.id}: --sc-row-selected ${sel} on --sc-surface ${v.surface} is ${r.toFixed(3)}:1 (< ${MIN})`);
  // the default is accent 4; the only allowed override is accent 5, and only where accent 4 is too close to the surface
  const r4 = ratio(v['accent-4'], v.surface);
  if (which === 'accent-5' && r4 >= MIN) fails.push(`${t.id}: overrides with accent-5 but accent-4 already gives ${r4.toFixed(3)}:1`);
  if (which === 'accent-4' && r4 < MIN) fails.push(`${t.id}: accent-4 gives ${r4.toFixed(3)}:1, needs the accent-5 override`);
  if (which === 'other') fails.push(`${t.id}: --sc-row-selected is neither accent-4 nor accent-5 (${sel})`);
}

// tokens.css :root default
const css = readFileSync(join(root, 'src/styles/tokens.css'), 'utf8');
if (!/--sc-row-selected:var\(--sc-accent-4\)/.test(css)) fails.push('tokens.css: --sc-row-selected must default to var(--sc-accent-4)');

// the three tables use the token (selected background) and keep a 2 px inset left bar
const TABLES = ['src/lib/ui/datasets/DatasetsPage.svelte', 'src/lib/ui/files/FilesPage.svelte', 'src/lib/ui/datasets/InfoSamplesTab.svelte'];
for (const f of TABLES) {
  const src = readFileSync(join(root, f), 'utf8');
  if (!/var\(--sc-row-selected\)/.test(src)) fails.push(`${f}: does not use var(--sc-row-selected)`);
  if (!/inset 2px 0 0 var\(--sc-accent/.test(src)) fails.push(`${f}: no 2px inset left bar (inset 2px 0 0 var(--sc-accent...))`);
}

console.log(rows.join('\n'));
if (fails.length) { console.error(fails.join('\n')); process.exit(1); }
console.log(`row-selected checks passed: ${THEMES.length} themes >= ${MIN}:1, ${TABLES.length} tables use the token`);
