// Fixes from the browser check of 0.1.0-dev.42, in node on the mock backend (SSR build: the components render to HTML
// with the stores; no DOM, no Python). Synthetic data only. Checks:
//   1. Split by over 8 values: a saved 1D violins split (or one picked before the column grew) is kept and the plot
//      area says "<n> values · 8 at most" (it was dropped without a word while the select still showed it); the
//      option stays off with that tooltip and shows as chosen; the limits on the values as read (splitLimit); the
//      Genes tab says the same for its Split by.
//   2. "Set up a local server" fits short viewports: the dialog at most the viewport less 48 px, the header and the
//      Connect row fixed, the options and the commands scroll between them; still one column below 720 px.
//   3. DE results: the volcano's x range is the data's (finite values; the logFCs that stand for infinite ones, a mean
//      of 0 in one group, left out) with padding, not ±25 for data within ±5; its y title clear of the tick labels; the
//      table's p and adj. p cells wide enough for "4.8e-186", apart from logFC.
//   4. History's Time of a step that records an auto-combine (Doublet detection, then Combine Doublet Calls): the
//      run's time is on the step the user ran, "—" on the combine (it was the other way round).
//
//   node scripts/test-dev42-fixes.mjs
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'dev42-fixes-'));
await build({
  configFile: false,
  root,
  logLevel: 'warn',
  publicDir: false,
  plugins: [svelte()],
  define: { __APP_VERSION__: JSON.stringify('0.1.0-dev.0') },
  ssr: { noExternal: true },
  build: { outDir: out, emptyOutDir: true, minify: false, ssr: join(root, 'scripts/dev42-fixes.entry.ts'), rollupOptions: { output: { format: 'es', entryFileNames: 'ui.js' } } },
});

globalThis.location = { protocol: 'http:', search: '?backend=mock', origin: 'http://localhost:5173', href: 'http://localhost:5173/?backend=mock' };
const store = new Map();
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
globalThis.document = { getElementById: () => null, createElement: () => ({ click() {}, remove() {} }), body: { appendChild() {} }, documentElement: {} };

const U = await import(pathToFileURL(join(out, 'ui.js')).href);
const { render, dataset, runtime, steps, openPending } = U;

let n = 0;
const eq = (got, want, what) => {
  n++;
  const a = JSON.stringify(got);
  const b = JSON.stringify(want);
  if (a !== b) throw new Error(`FAILED: ${what}\n  got  ${a}\n  want ${b}`);
};
const ok = (cond, what) => eq(!!cond, true, what);
const section = (s) => console.log(`ok ${s}`);

await runtime.boot();
await dataset.prepare({ kind: 'url', url: 'http://example.test/pbmc.h5ad' });
await openPending(null);
for (let t = 0; !(dataset.summary && !dataset.pending && !steps.busy); t += 20) {
  if (t > 60000) throw new Error('timed out: open');
  await new Promise((r) => setTimeout(r, 20));
}

// ================================================================ 1. Split by over 8 values
{
  const { plots, MAIN, freshControls, distOf, distRequest, splitLimit, PlotControls, GenesPlot } = U;
  const nLeiden = dataset.summary.obs.find((o) => o.name === 'leiden').n_categories;
  ok(nLeiden > 8, 'the mock has a categorical column over 8 values (leiden)');
  const d0 = { v: 'obs:total_counts', layer: null, hist: 'hist', bins: 'auto', group: 'is_doublet', gkind: 'violin', scale: null };
  const c1 = (d) => ({ ...freshControls('metadata', ['total_counts', 'n_genes']), n_dimensions: '1D', dist: { ...d0, ...d } });
  const msg = `${nLeiden} values · 8 at most`;

  // a saved view (or a pick made while the column had fewer values) carrying Split by leiden
  const c = c1({ split: 'leiden' });
  eq(distOf(c).split, 'leiden', 'an over-limit Split by is kept, not dropped');
  eq(distRequest(c), { missing: msg }, 'the plot area says why it is not split');
  eq(distRequest(c1({ split: 'stage', group: 'is_doublet' })), { missing: '9 values · 8 at most' }, '9 values: the message');
  eq(distRequest(c1({ split: 'gone' })).split, null, 'a missing column: None, as before');
  eq(distRequest(c1({ split: 'leiden', gkind: 'strip' })).split, null, 'strips: no Split by, no message');

  plots.main = c;
  plots.current = MAIN;
  const h = render(PlotControls, { props: {} }).body;
  const sel = h.slice(h.indexOf('name="plot-dist-split"'), h.indexOf('</select>', h.indexOf('name="plot-dist-split"')));
  const opt = (sel.match(/<option value="leiden"[^>]*>/) ?? [''])[0];
  ok(/disabled/.test(opt) && opt.includes(`title="${msg}"`), 'the option stays off with "<n> values · 8 at most"');
  ok(/selected/.test(opt) && !/<option value=""[^>]*selected/.test(sel), 'the select shows the split the plot area explains');

  // the counts as read (a text column has none in the summary; a column may have grown since)
  eq([splitLimit(3, 10), splitLimit(10, 7), splitLimit(10, 6), splitLimit(null, 9), splitLimit(4, null)], ['10 values · 8 at most', '70 groups · 60 at most', '', '9 values · 8 at most', ''], 'splitLimit: values first, then groups × values');

  // the Genes tab: a tab carrying the same Split by says the same (it drew the 28 levels before: 2 × 28 is under 60)
  const id = plots.openGenes({ gene: 'CD3E', x: 'is_doublet', split: 'leiden' });
  const tab = plots.tabs.find((t) => t.id === id);
  const g = render(GenesPlot, { props: { tab } }).body;
  ok(g.includes(msg) && g.includes('Split by None or another column'), 'Genes: "<n> values · 8 at most" in the plot area');
  ok(/<option value="leiden"[^>]*disabled[^>]*>/.test(g), 'Genes: the option is off');
  section('1. Split by over 8 values');
}

// ================================================================ 2. the server setup dialog in short viewports
{
  const { readFileSync } = await import('node:fs');
  const src = readFileSync(join(root, 'src/lib/ui/settings/ServerSetupDialog.svelte'), 'utf8');
  const css = (sel) => {
    const i = src.indexOf(`\n  ${sel} {`);
    return i < 0 ? '' : src.slice(i, src.indexOf('}', i));
  };
  const markup = src.slice(src.indexOf('<div class="dlg"'), src.indexOf('<style>'));
  ok(markup.indexOf('class="head"') < markup.indexOf('class="cols"') && markup.indexOf('class="cols"') < markup.indexOf('class="connect"'), 'header, then options and commands, then Connect');
  ok(/max-height: calc\(100vh - 48px\)/.test(css('.dlg')) && /flex-direction: column/.test(css('.dlg')), 'the dialog: at most the viewport less 48 px, a column');
  const pad = /padding: (\d+)px 0;/.exec(css('.scrim'));
  ok(pad && Number(pad[1]) * 2 <= 48, 'the scrim leaves room for it (24 px above and below)');
  ok(/flex: 1 1 auto/.test(css('.cols')) && /min-height: 0/.test(css('.cols')) && /overflow-y: auto/.test(css('.cols')), 'the middle scrolls');
  ok(/flex: 0 0 auto/.test(css('.head')) && /flex: 0 0 auto/.test(css('.connect')), 'the header and the Connect row stay');
  const narrow = src.slice(src.indexOf('@media (max-width: 720px)'), src.indexOf('}', src.indexOf('}', src.indexOf('@media (max-width: 720px)')) + 1));
  ok(/\.cols\s*{\s*grid-template-columns: minmax\(0, 1fr\)/.test(narrow), 'below 720 px: one column');
  section('2. server setup dialog in short viewports');
}

// ================================================================ 3. DE results: volcano range and axis, table widths
{
  const { drawVolcano, volcanoLeft, volcanoRange, KINDS, fmtCell } = U;
  // the bulk within ±5, three genes with a mean of 0 in the group (logFC about −25 to −33), and values that aren't finite
  const logfc = [-4.6, -2, -0.5, 0, 0.3, 1.2, 3.8, 4.9, -25.1, -30.4, -32.9, NaN, Infinity];
  const y = [3, 1, 0.2, 0, 0.1, 2, 40, 185, 30, 18, 52, 4, 9];
  const r = volcanoRange({ logfc, neglog10_padj: y, y_kind: 'padj', off: [8, 9, 10] });
  eq(r.xmax, 6, 'x: ±6 for data within ±4.9 (5 % padding), not ±33');
  ok(r.ymax >= 185 && r.ymax <= 195 && r.ymin === 0, `y: 0 to the top value, padded (${r.ymax})`);
  eq(volcanoRange({ logfc: [1, NaN, -Infinity], neglog10_padj: [NaN, 2, 3], y_kind: 'padj' }), { xmax: 2, ymin: 0, ymax: 4 }, 'non-finite values left out');
  eq(volcanoRange({ logfc: [-3, 7.5], neglog10_padj: [1, 2], y_kind: 'padj' }).xmax, 8, 'without off: the largest |logFC|');

  // the y title against the tick labels, drawn on a recording canvas (labels 7.5 px a character at 12 px)
  for (const mini of [true, false]) {
    const ops = [];
    let align = 'left';
    let tx = 0;
    const ctx = new Proxy(
      {},
      {
        get: (_, k) =>
          k === 'measureText' ? (t) => ({ width: String(t).length * 7.5 }) : k === 'translate' ? (x) => (tx = x) : k === 'restore' ? () => (tx = 0) : k === 'fillText' ? (t, x) => ops.push({ t: String(t), x: x + tx, align }) : () => {},
        set: (_, k, v) => {
          if (k === 'textAlign') align = v;
          return true;
        },
      },
    );
    const M = { l: volcanoLeft(r, mini, mini ? 40 : 56), r: 8, t: 6, b: 32 };
    drawVolcano(ctx, 1, { w: mini ? 320 : 800, h: mini ? 160 : 500, mini, M, d: null, range: r, px: new Float32Array(), py: new Float32Array(), cls: new Int8Array(), byScore: false, padj: 0.05, pCut: 1.3, brush: null, drag: null, hover: -1, selIndex: -1, theme: { frame: '', axis: '', na: '', up: '', down: '', ink: '', halo: '', bg: '', font: 'sans', mono: 'mono' } });
    const title = ops.find((o) => o.t.includes('log10'));
    const ticks = ops.filter((o) => o.align === 'right');
    const left = Math.min(...ticks.map((o) => o.x - o.t.length * 7.5));
    ok(ticks.length >= 2 && title && title.x + 7 + 2 <= left, `${mini ? 'mini' : 'full'}: the y title (to ${title?.x + 7}) clear of the tick labels (from ${left})`);
  }

  // the table: p and adj. p hold "4.8e-186" (14 px, about 0.6 em a character) with room from logFC
  const cols = KINDS.de.columns;
  const w = (name) => parseInt(cols.find((c) => c.name === name).w, 10);
  const text = fmtCell(4.797354644112888e-186, 'p');
  eq(text, '4.8e-186', 'adj. p as shown');
  ok(text.length * 8.4 + 4 <= Math.min(w('pval'), w('padj')), `compact p and adj. p hold it (${w('pval')} px, ${w('padj')} px)`);
  const { readFileSync } = await import('node:fs');
  const rt = readFileSync(join(root, 'src/lib/ui/results/ResultTable.svelte'), 'utf8');
  ok(/:global\(\.row \.cell\.r\) \{\s*padding-left: var\(--sc-s-1\);\s*font-variant-numeric: tabular-nums;/.test(rt), 'numbers: padding from the column before, tabular figures');
  section('3. DE results: volcano and table');
}

// ================================================================ 4. History: the time of a step with an auto-combine
{
  const { HistoryTab } = U;
  await runtime.backend.call('packages.install', { feature: 'scrublet' });
  await steps.load();
  const key = steps.items.find((i) => i.step.name === 'doublet_detection').key;
  steps.setValue(key, 'flavor', 'scrublet');
  const before = dataset.summary.history.length;
  await steps.run(key);
  for (let t = 0; steps.busy; t += 20) {
    if (t > 60000) throw new Error('timed out: doublet detection');
    await new Promise((r) => setTimeout(r, 20));
  }
  const hist = dataset.summary.history;
  eq(hist.slice(before).map((h) => h.step), ['Doublet Detection', 'Combine Doublet Calls'], 'the run records the step, then the auto-combine');
  ok(typeof steps.duration(before) === 'number', 'the time is on Doublet Detection');
  eq(steps.duration(before + 1), undefined, 'none on Combine Doublet Calls');
  const h = render(HistoryTab).body.replace(/<!--[^>]*-->/g, '');
  const cells = (i) => [...(h.match(new RegExp(`<tr id="hist-e${i}"[\\s\\S]*?</tr>`)) ?? [''])[0].matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map((m) => m[1].replace(/<[^>]+>/g, '').trim());
  const dd = cells(before);
  const cb = cells(before + 1);
  ok(dd[1]?.startsWith('Doublet detection') && /^\d+(\.\d+)?\s?(ms|s)$/.test(dd[4] ?? ''), `History: Doublet detection's Time (${dd[4]})`);
  ok(/Combine/i.test(cb[1] ?? '') && cb[4] === '—', `History: "—" on the combine (${cb[4]})`);
  section('4. History: the time on the step that ran');
}

console.log(`${n} checks passed`);
process.exit(0);
