// The plot row above the plot (ui/workspace/PlotArea.svelte .selrow), SSR over the mock backend with a gene coloring
// the plot: the order (selection chip, plot state text, gene shortcuts, gene search at the far right), the search's
// 200 px, its 320 px dropdown aligned to the field's right edge, the state text's tooltip, the shortcuts' lead-in
// ("CD3E by"), the tooltips (body, chevron, "+") and the `gene-shortcuts` tip's target (the first body). The folding
// order at several widths is tested on the pure rule (plotRowFit) in test-gene-shortcuts.mjs.
//
//   node scripts/test-plot-row.mjs
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'plot-row-'));
await build({
  configFile: false,
  root,
  logLevel: 'warn',
  publicDir: false,
  plugins: [svelte()],
  define: { __APP_VERSION__: JSON.stringify('0.1.0-dev.0') },
  ssr: { noExternal: true },
  build: { outDir: out, emptyOutDir: true, minify: false, ssr: join(root, 'scripts/tips-targets.entry.ts'), rollupOptions: { output: { format: 'es', entryFileNames: 'ui.js' } } },
});

globalThis.location = { protocol: 'http:', search: '?backend=mock', origin: 'http://localhost:5173', href: 'http://localhost:5173/?backend=mock' };
const store = new Map();
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
globalThis.document = { getElementById: () => null, createElement: () => ({ click() {}, remove() {}, getContext: () => null }), body: { appendChild() {} } };

const { render, runtime, dataset, steps, ui, plots, openPending, TIPS, Workspace } = await import(pathToFileURL(join(out, 'ui.js')).href);

let n = 0;
const ok = (c, what) => {
  n++;
  if (!c) throw new Error(`FAILED: ${what}`);
  console.log(`ok ${what}`);
};
const until = async (cond, what, ms = 30000) => {
  for (let t = 0; t < ms; t += 20) {
    if (cond()) return;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error(`timed out: ${what}`);
};

await runtime.boot();
await dataset.prepare({ kind: 'url', url: 'http://example.test/pbmc.h5ad' });
await openPending(null);
await until(() => !dataset.pending && !steps.busy && dataset.summary && steps.items.length, 'open');
ui.screen = 'workspace';
ui.section = 'analyze';
ui.itab = 'plot';
plots.pickGene('CD3E');
const html = render(Workspace).body.replace(/<!--[^]*?-->/g, '');
const at = (s) => html.indexOf(s);
const row = html.slice(at('class="selrow'), at('class="frame'));
ok(row.length > 100, 'the plot row is rendered');
const attr = (s, a) => s.match(new RegExp(`${a}="([^"]*)"`))?.[1];
const un = (v) => (v ?? '').replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/&#39;/g, "'");

// ---------------------------------------------------------------- order
const pos = {
  chip: row.indexOf('aria-label="No selection"'),
  state: row.indexOf('aria-label="Plot state"'),
  lead: row.indexOf('data-gss-lead'),
  group: row.indexOf('aria-label="Shortcuts"'),
  body: row.indexOf('data-gss-body'),
  add: row.indexOf('data-gss-add'),
  search: row.indexOf('aria-label="Search genes"'),
};
ok(Object.values(pos).every((p) => p >= 0), 'every part of the row is there');
ok(pos.chip < pos.state && pos.state < pos.group && pos.group < pos.lead && pos.lead < pos.body && pos.body < pos.add && pos.add < pos.search, 'order: chip, state text, shortcuts (lead-in, bodies, +), search');
ok(!/class="[^"]*\b(divider|sep)\b/.test(row.slice(pos.group, pos.search)), 'no divider between the shortcuts and the search');

// ---------------------------------------------------------------- widths
ok(/<div class="gs[^"]*" style="width:200px/.test(row), 'the gene search is 200 px');
const search = readFileSync(join(root, 'src/lib/ui/plot/GeneSearch.svelte'), 'utf8');
const menuCss = search.match(/\.menu \{[^}]*\}/)?.[0] ?? '';
ok(/width: 320px/.test(menuCss) && /right: 0/.test(menuCss) && !/left:/.test(menuCss), 'its dropdown is 320 px wide, aligned to the field\'s right edge');
ok(/\.field:focus-within \{[^}]*outline: 2px solid[^}]*outline-offset: 2px/.test(search) && /\.q:focus-visible \{\s*outline: none !important/.test(search) && !/\.field\.open/.test(search), 'the gene search shows one focus ring, on its box (not the input\'s own, no second box)');
const area = readFileSync(join(root, 'src/lib/ui/workspace/PlotArea.svelte'), 'utf8');
ok(/\.selrow > :global\(\.gss\) \{\s*margin-right: calc\(var\(--sc-s-2\) - var\(--sc-s-3\)\)/.test(area), 'the shortcuts sit 8 px before the search (the row gap is 12)');
const stateCss = area.match(/\.pstate \{[^}]*\}/)?.[0] ?? '';
ok(/flex: 1 1 0/.test(stateCss) && /text-overflow: ellipsis/.test(stateCss), 'the state text takes the rest and ellipsizes');
const stateTip = un(attr(row.slice(pos.state - 40, pos.state + 400), 'title'));
ok(/^Data .* · Dimensions .* · Color CD3E · /.test(stateTip), `the state text's tooltip is the whole text (${stateTip})`);

// ---------------------------------------------------------------- the lead-in
const lead = row.slice(pos.lead, row.indexOf('</span> by', pos.lead) + 12);
ok(/<span [^>]*class="[^"]*\bmono\b[^"]*"[^>]*>CD3E<\/span> by/.test(lead), 'lead-in: the gene in monospace, then " by"');
ok(/\.lead \{[^}]*color: var\(--sc-muted\)/.test(readFileSync(join(root, 'src/lib/ui/plot/GeneShortcuts.svelte'), 'utf8')), 'the lead-in is muted');

// ---------------------------------------------------------------- tooltips
const bodies = [...row.matchAll(/<button[^>]*data-gss-body[^>]*>/g)].map((m) => m[0]);
ok(bodies.length >= 2, `${bodies.length} shortcut bodies`);
const mod = '(?:Ctrl|⌘)';
ok(new RegExp(`^Violin of CD3E by leiden · ${mod}\\+click opens a new tab$`).test(un(attr(bodies[0], 'title'))), `body tooltip: ${un(attr(bodies[0], 'title'))}`);
ok(un(attr(bodies[1], 'title')) === "No column 'pseudotime' in this dataset", `a missing column keeps its own tooltip: ${un(attr(bodies[1], 'title'))}`);
ok(/>[^<]*<\/button>/.test(row) && !/Violin of|Strip of|Trend of/.test(row.replace(/title="[^"]*"/g, '')), 'the buttons keep the icon and the columns (the kind is not spelled out)');
const edits = [...row.matchAll(/<button[^>]*data-gss-edit[^>]*>/g)].map((m) => m[0]);
ok(edits.length === bodies.length && edits.every((e) => attr(e, 'title') === 'Change this shortcut'), 'chevron tooltip: "Change this shortcut"');
ok(attr(row.match(/<button[^>]*data-gss-add[^>]*>/)[0], 'title') === 'Add a shortcut', 'plus tooltip: "Add a shortcut"');

// ---------------------------------------------------------------- the edit menu plots
const gss = readFileSync(join(root, 'src/lib/ui/plot/GeneShortcuts.svelte'), 'utf8');
ok(/geneShortcuts\.edit\(menu\.target, kind, field, col, kind === 'trend'\)/.test(gss) && !/geneShortcuts\.pick\(/.test(gss), "a choice in the edit menu plots (edit = pick + the body's action); a Trend's apply plots at once");
const rm = gss.match(/function remove\(\) \{[^]*?\n  \}/)?.[0] ?? '';
ok(rm.includes('geneShortcuts.remove(') && !/\.edit\(|\.go\(/.test(rm), 'Remove shortcut does not plot');
const chooseFn = gss.match(/function choose\([^]*?\n  \}/)?.[0] ?? '';
ok(/if \(kind === 'trend'\) return close\(true\)/.test(chooseFn) && /menu = \{ \.\.\.menu, target: id, how: 'click' \}/.test(chooseFn), 'Violin / Strip stay open after a choice; Trend closes');
ok(/Every choice also plots/.test(gss), 'the header comment says so');

// ---------------------------------------------------------------- the tip
const tip = TIPS.find((t) => t.id === 'gene-shortcuts');
ok(tip.target === '[data-tip="gene-shortcuts"]' && tip.page === 'workspace:analyze' && !tip.disabled, 'tip gene-shortcuts: target, page, enabled');
ok(tip.text === 'Open this gene as a violin or strip in one click · the arrow changes the columns', 'tip gene-shortcuts: the text');
ok([...row.matchAll(/data-tip="gene-shortcuts"/g)].length === 1 && /data-tip="gene-shortcuts"/.test(bodies[0]) && !/data-tip/.test(bodies[1]), 'the tip targets the first shortcut body only');
console.log(`test-plot-row: ${n} checks passed`);
process.exit(0);
