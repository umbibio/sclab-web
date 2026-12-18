// Every enabled first-visit tip (state/tips.svelte.ts TIPS) has its target in the rendered UI, on the page the tip
// names (docs/contracts/tips.md). An SSR build over the mock backend: the workspace renders to HTML with the real
// stores, and each tip's selector is matched against it by a small matcher (tag, #id, .class, [attr], [attr=value],
// [attr^=value], descendant space). A disabled tip is skipped, and only the unbuilt ones are disabled.
//
//   node scripts/test-tips-targets.mjs
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'tips-targets-'));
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

const U = await import(pathToFileURL(join(out, 'ui.js')).href);
const { render, runtime, dataset, datasets, steps, ui, plots, results, openPending, TIPS, Workspace } = U;

let n = 0;
const ok = (c, what) => {
  n++;
  if (!c) throw new Error(`FAILED: ${what}`);
};
const until = async (cond, what, ms = 30000) => {
  for (let t = 0; t < ms; t += 20) {
    if (cond()) return;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error(`timed out: ${what}`);
};

// ---------------------------------------------------------------- a small HTML tree and selector matcher
const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr', 'path', 'circle', 'rect', 'line', 'polyline', 'polygon', 'ellipse', 'use']);
const unq = (v) => v.replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/&#39;/g, "'");
function parse(htmlText) {
  const root = { tag: '#root', attrs: {}, kids: [], parent: null };
  let cur = root;
  const re = /<!--[^]*?-->|<\/([a-zA-Z][\w:-]*)\s*>|<([a-zA-Z][\w:-]*)((?:\s+[^\s=>/]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))?)*)\s*(\/?)>/g;
  for (const m of htmlText.matchAll(re)) {
    if (m[0].startsWith('<!--')) continue;
    if (m[1]) {
      const t = m[1].toLowerCase();
      for (let p = cur; p; p = p.parent) if (p.tag === t) { cur = p.parent; break; }
      continue;
    }
    const attrs = {};
    for (const a of m[3].matchAll(/([^\s=>/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g)) attrs[a[1]] = unq(a[2] ?? a[3] ?? a[4] ?? '');
    const el = { tag: m[2].toLowerCase(), attrs, kids: [], parent: cur };
    cur.kids.push(el);
    if (!m[4] && !VOID.has(el.tag)) cur = el;
  }
  return root;
}
function* walk(el) {
  for (const k of el.kids) {
    yield k;
    yield* walk(k);
  }
}
function compound(sel) {
  const tests = [];
  let rest = sel;
  const tag = rest.match(/^[a-zA-Z][\w-]*/);
  if (tag) {
    tests.push((e) => e.tag === tag[0].toLowerCase());
    rest = rest.slice(tag[0].length);
  }
  while (rest) {
    let m;
    if ((m = rest.match(/^#([\w-]+)/))) tests.push((e) => e.attrs.id === m[1]);
    else if ((m = rest.match(/^\.([\w-]+)/))) tests.push((e) => (e.attrs.class ?? '').split(/\s+/).includes(m[1]));
    else if ((m = rest.match(/^\[([\w:-]+)(?:([\^$*]?=)"([^"]*)")?\]/))) {
      const [, a, op, v] = m;
      tests.push((e) => (!(a in e.attrs) ? false : !op ? true : op === '=' ? e.attrs[a] === v : op === '^=' ? e.attrs[a].startsWith(v) : op === '$=' ? e.attrs[a].endsWith(v) : e.attrs[a].includes(v)));
    } else throw new Error(`selector not supported by the test: ${sel}`);
    rest = rest.slice(m[0].length);
  }
  return (e) => tests.every((t) => t(e));
}
/** the elements of `tree` matching `selector` (descendant combinator only) */
function query(tree, selector) {
  const parts = selector.trim().split(/\s+(?![^\[]*\])/).map(compound);
  const last = parts[parts.length - 1];
  return [...walk(tree)].filter((e) => {
    if (!last(e)) return false;
    let p = e.parent;
    for (let i = parts.length - 2; i >= 0; i--) {
      while (p && !parts[i](p)) p = p.parent;
      if (!p) return false;
      p = p.parent;
    }
    return true;
  });
}

// the matcher itself
{
  const t = parse('<div class="a b"><span data-x="1" aria-label="Pin view">x</span><p><button data-sc="btn-primary">go</button></p></div><img src="x"><i id="k"></i>');
  ok(query(t, '.a [data-x="1"]').length === 1, 'matcher: class + descendant + attribute');
  ok(query(t, 'div button[data-sc="btn-primary"]').length === 1, 'matcher: tag, descendant');
  ok(query(t, '[aria-label^="Pin"]').length === 1 && query(t, '[aria-label^="Zoom"]').length === 0, 'matcher: prefix');
  ok(query(t, '#k').length === 1 && query(t, 'p span').length === 0, 'matcher: id, a non-descendant');
}

// ---------------------------------------------------------------- the pages
await runtime.boot();
await dataset.prepare({ kind: 'url', url: 'http://example.test/pbmc.h5ad' });
await openPending(null);
await until(() => !dataset.pending && !steps.busy && dataset.summary && steps.items.length, 'open');
ui.screen = 'workspace';
const page = () => parse(render(Workspace).body.replace(/<!--[^]*?-->/g, ''));

const keyOf = (name) => steps.items.find((i) => i.step.name === name)?.key;
// a step run (so History has a restore point) and a DE result (the Results tab's volcano)
for (const name of ['preprocess', 'pca', 'differential_expression']) ok(await steps.run(keyOf(name)), `${name} ran on the mock`);
await results.reload();
ok(results.has, 'a DE result');

/** tip id -> the pages its target was found on */
const found = new Map();
const seen = (pageKey, tree) => {
  for (const t of TIPS) if (!t.disabled && query(tree, t.target).length) found.set(t.id, [...(found.get(t.id) ?? []), pageKey]);
};

ui.section = 'workflows';
seen('workspace:workflows', page());
ui.section = 'settings';
seen('workspace:settings', page());
ui.section = 'data';
for (const tab of ['history', 'obs', 'code']) {
  ui.secTab = tab;
  seen('workspace:data', page());
}
ui.section = 'analyze';
for (const tab of ['step', 'plot', 'select', 'results']) {
  ui.itab = tab;
  seen('workspace:analyze', page());
}
// the dataset menu open (Merge datasets…), a gene coloring the plot (its shortcuts)
ui.itab = 'plot';
datasets.menu = true;
seen('workspace:analyze', page());
datasets.menu = false;
plots.pickGene('CD3E');
seen('workspace:analyze', page());

// ---------------------------------------------------------------- the tips
const enabled = TIPS.filter((t) => !t.disabled);
ok(enabled.length >= 18, `${enabled.length} enabled tips`);
// Targets inside the scatter exist only once the plot's data has loaded (effects, which the SSR render does not run):
// the element carrying them is checked in the component's source instead.
const IN_PLOT = { 'axis-range': ['src/lib/ui/plot/Scatter.svelte', 'data-tip="axis-margin"'] };
for (const t of enabled) {
  if (IN_PLOT[t.id]) {
    const [file, needle] = IN_PLOT[t.id];
    ok(readFileSync(join(root, file), 'utf8').includes(needle), `tip ${t.id}: ${needle} is in ${file}`);
    continue;
  }
  ok(found.has(t.id), `tip ${t.id}: its target ${t.target} is in the rendered UI`);
  ok(!t.page || found.get(t.id).includes(t.page), `tip ${t.id}: found on its page ${t.page} (found on ${found.get(t.id)})`);
}
for (const t of TIPS.filter((x) => x.disabled)) ok(!found.has(t.id), `disabled tip ${t.id}: its target is not built yet (${t.target})`);
console.log(`test-tips-targets: ${n} checks passed (${enabled.length} tips, ${TIPS.length - enabled.length} disabled)`);
process.exit(0);
