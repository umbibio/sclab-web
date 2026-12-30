// The Workflows page's "Use this workflow" (HANDOFF "Workflows page: use a workflow without data", 2026-12-30) in node
// on the mock backend: an SSR build, so the page renders to HTML with the same stores; no DOM. Checks:
//   the choice stored as JSON {key, name, plugin}; an earlier build's bare key read and rewritten as JSON;
//   the list: "In use" on the workflow in use (one row), no "Default" tag, no per-row button;
//   the header: "Use this workflow" (secondary) first, before Export .toml / Duplicate to edit / Save; the one in use:
//   a muted "In use" with a check, no button;
//   off, with the reason as the tooltip: "<plugin> isn't installed in this backend", "Fix 3 errors first",
//   "Save changes first", the lock text;
//   the toasts: "Using <workflow> · for the next dataset" (no data), "Using <workflow> · <dataset>" (data: a switch,
//   changed values kept);
//   a backend without the workflow: Standard sent and in use, the choice kept, the toast once:
//   "<workflow> needs <plugin> · using Standard", "<workflow> isn't installed here · using Standard" (no plugin stored),
//   the bare key when nothing else was stored.
//
//   node scripts/test-workflows-ui.mjs
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'workflows-ui-'));
await build({
  configFile: false,
  root,
  logLevel: 'warn',
  publicDir: false,
  plugins: [svelte()],
  define: { __APP_VERSION__: JSON.stringify('0.1.0-dev.0') },
  ssr: { noExternal: true },
  build: { outDir: out, emptyOutDir: true, minify: false, ssr: join(root, 'scripts/workflows-ui.entry.ts'), rollupOptions: { output: { format: 'es', entryFileNames: 'ui.js' } } },
});

// a page whose backend lacks the plugin's workflow (the mock's `wfgone` switch), and a choice an earlier build stored:
// the bare key
const REF = 'sclab-web.workflows.ref';
globalThis.location = { protocol: 'http:', search: '?backend=mock&wfgone=droplet_qc', origin: 'http://localhost:5173', href: 'http://localhost:5173/?backend=mock&wfgone=droplet_qc' };
const store = new Map([[REF, 'droplet_qc']]);
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k), key: () => null, length: 0 };
globalThis.document = { getElementById: () => null, createElement: () => ({ click() {}, remove() {} }), body: { appendChild() {} } };

const U = await import(pathToFileURL(join(out, 'ui.js')).href);
const { render, runtime, dataset, datasets, steps, toasts, ui, openPending, workflows, wfMissingText, WF_USE_TEXT, editor, WorkflowsPage, WorkflowPicker } = U;

let n = 0;
const eq = (got, want, what) => {
  n++;
  const a = JSON.stringify(got);
  const b = JSON.stringify(want);
  if (a !== b) throw new Error(`FAILED: ${what}\n  got  ${a}\n  want ${b}`);
};
const ok = (c, what) => eq(!!c, true, what);
const until = async (cond, what, ms = 30000) => {
  for (let t = 0; t < ms; t += 20) {
    if (cond()) return;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error(`timed out: ${what}`);
};
const html = (C, props) =>
  render(C, props ? { props } : undefined)
    .body.replace(/<!--[^>]*-->/g, '')
    .replace(/ class="svelte-[a-z0-9]+"/g, '')
    .replace(/ svelte-[a-z0-9]+/g, '');
const text = (h) => h.replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&#39;|&apos;/g, "'").replace(/\s+/g, ' ').trim();
const section = (s) => console.log(`ok ${s}`);
const stored = () => JSON.parse(store.get(REF));
const lastToast = () => toasts.msgs[toasts.msgs.length - 1];

/** The page's list rows: [name, tags] */
function listRows(h) {
  const nav = h.match(/<nav class="list"[\s\S]*?<\/nav>/)?.[0] ?? '';
  return [...nav.matchAll(/<button[^>]*class="wrow[^"]*"[^>]*>([\s\S]*?)<\/button>/g)].map((m) => {
    const name = m[1].match(/<span class="wname[^"]*">([^<]*)<\/span>/)?.[1] ?? '';
    const tags = [...m[1].matchAll(/<span class="tag">([^<]*)<\/span>/g)].map((t) => t[1]);
    return [name, tags];
  });
}
/** The open workflow's header actions, in order: [kind, text, disabled, title] */
function acts(h) {
  const a = h.match(/<div class="acts">([\s\S]*?)<\/div>\s*<\/header>/)?.[1] ?? '';
  return [...a.matchAll(/<(button|span)([^>]*)>([\s\S]*?)<\/\1>/g)].map((m) => [
    m[1] === 'button' ? (m[2].match(/data-sc="([^"]+)"/)?.[1] ?? 'button') : (m[2].match(/class="([^"]+)"/)?.[1] ?? 'span'),
    text(m[3]),
    / disabled/.test(m[2]),
    text(m[2].match(/title="([^"]*)"/)?.[1] ?? ''),
  ]);
}
const page = () => html(WorkflowsPage);
const open = async (id) => {
  await editor.pick(id);
  await until(() => !!editor.draft && editor.row?.id === id, `open ${id}`);
};
/** Open a dataset; what was sent as its workflow */
const openData = async (name = 'pbmc') => {
  const k = sent.length;
  await dataset.prepare({ kind: 'url', url: `http://example.test/${name}.h5ad` });
  await openPending(null);
  await until(() => !dataset.pending && !steps.busy && dataset.summary && workflows.active, `open ${name}`);
  ui.section = 'workflows';
  return [...new Set(sent.slice(k))];
};
/** A backend switch as the mock plays it: its list lacks `gone` (or nothing), runtime.gen read again */
const switchBackend = async (gone) => {
  mock.wfGone = gone;
  runtime.gen++;
  await editor.ensureOpen();
};
/** the step-row picker's workflow, as its label names it */
const stepRow = () => html(WorkflowPicker, { open: false }).match(/aria-label="Workflow: ([^"]*)"/)?.[1] ?? '';
// every "<workflow> needs …" / "… isn't installed here" toast pushed (one dedupe key per workflow: the list keeps the last)
const said = [];
const push0 = toasts.push.bind(toasts);
toasts.push = (kind, txt, ...rest) => (/needs|isn't installed here/.test(txt) && said.push([kind, txt]), push0(kind, txt, ...rest));
const missingToasts = () => said;
let mock;
const sent = [];

// ================================================================ the stored choice: an earlier build's bare key
{
  eq(stored(), { key: 'droplet_qc' }, 'a bare key in storage: rewritten as JSON as it is read');
  eq(workflows.choice, { ref: 'droplet_qc' }, 'the choice: the key, nothing else known');
  eq(WF_USE_TEXT.use, 'Use this workflow', 'the button');
  eq(WF_USE_TEXT.inUse, 'In use', 'in use');
  eq(wfMissingText('Cell cycle', 'sclab-plasmo'), 'Cell cycle needs sclab-plasmo · using Standard', 'needs <plugin>');
  eq(wfMissingText('Cell cycle', null), "Cell cycle isn't installed here · using Standard", 'no plugin stored');
  eq([WF_USE_TEXT.fixFirst(3), WF_USE_TEXT.fixFirst(1)], ['Fix 3 errors first', 'Fix 1 error first'], 'Fix <n> errors first');
  section('stored choice');
}

// ================================================================ no data: the list, the header, the choice
await runtime.boot();
mock = runtime.backend;
const call0 = mock.call.bind(mock);
mock.call = (m, p, o) => {
  if (p && typeof p === 'object' && 'workflow' in p && /^(dataset\.(open|view|activate|load)|snapshot\.restore)$/.test(m)) sent.push(p.workflow);
  return call0(m, p, o);
};
ui.section = 'workflows';
{
  // the bare key, lacking here: Standard sent, said with the key (nothing else was stored), the choice kept
  eq(await workflows.refFor(), 'standard', 'this backend lacks the stored key: Standard to send');
  eq(await openData(), ['standard'], 'opened with Standard');
  eq(missingToasts(), [['warning', "droplet_qc isn't installed here · using Standard"]], 'only the key stored: the key, "isn\'t installed here"');
  eq([workflows.choice.ref, workflows.active.key, stepRow()], ['droplet_qc', 'standard', 'Standard'], 'the choice kept; Standard in the step row');
  await datasets.toNone(true);
  section('bare key');
}
{
  eq(dataset.summary, null, 'no data open');
  await editor.ensureOpen();
  ok(workflows.builtin.length > 0, 'no data: the backend\'s workflows read (workflow.list)');
  eq(workflows.ref, 'standard', 'this backend lacks the choice: Standard would be sent');
  let h = page();
  eq(listRows(h).filter(([, t]) => t.length), [['Standard', ['In use']]], '"In use" on Standard only');
  ok(!/>Default</.test(h), 'no "Default" tag');
  ok(!/<nav class="list"[\s\S]*Use this workflow[\s\S]*<\/nav>/.test(h), 'no button per row');
  eq(listRows(h).some(([name]) => name === 'Droplet QC'), false, 'the plugin\'s workflow: not listed (no plugin known for the stored key)');
  eq(editor.row?.name, 'Standard', 'the page opens on the one in use');
  eq(acts(h)[0], ['inuse', 'In use', false, ''], 'in use: muted "In use", not a button');
  ok(/<span class="inuse"[^>]*><svg/.test(h), '…with a check');
  ok(!text(h).includes('Use this workflow'), 'no "Use this workflow" for the one in use');

  await open('b:transfer_metadata');
  h = page();
  const a = acts(h);
  eq(a[0], ['btn-secondary', 'Use this workflow', false, ''], '"Use this workflow" (secondary), on');
  eq(a.map((x) => x[1]), ['Use this workflow', 'Export .toml', 'Duplicate to edit'], 'placed first, before Export .toml / Duplicate to edit');

  await editor.use();
  eq(lastToast()?.text, 'Using Transfer metadata · for the next dataset', 'no data: the toast');
  eq(stored(), { key: 'transfer_metadata', name: 'Transfer metadata' }, 'the choice stored with its name (no plugin)');
  h = page();
  eq(acts(h)[0], ['inuse', 'In use', false, ''], 'the button gives way to "In use"');
  eq(listRows(h).filter(([, t]) => t.length), [['Transfer metadata', ['In use']]], 'the tag moved; Standard without a tag');

  // a custom workflow: Save first, errors, then usable
  await editor.newWorkflow();
  const id = editor.editId;
  await editor.add('qc');
  await editor.idle();
  ok(editor.dirty && !editor.errors, 'a draft with changes, no errors');
  eq(acts(page())[0].slice(1), ['Use this workflow', true, 'Save changes first'], 'unsaved changes: off, "Save changes first"');
  await editor.add('qc');
  await editor.add('qc');
  await editor.idle();
  for (const i of [0, 1, 2]) editor.setSlot(i, { label: 'Same' });
  await editor.idle();
  eq(editor.errors, 3, 'three slots with one label: 3 errors');
  eq(acts(page())[0].slice(1), ['Use this workflow', true, 'Fix 3 errors first'], 'errors: off, "Fix 3 errors first"');
  editor.discard();
  await editor.add('qc');
  await editor.idle();
  await editor.save();
  await until(() => !editor.dirty, 'saved');
  eq(acts(page())[0].slice(1), ['Use this workflow', false, ''], 'saved, no errors: on');
  // a step runs (or a switch): the page's lock text
  workflows.switching = true;
  eq(acts(page())[0].slice(1), ['Use this workflow', true, editor.lockText], 'locked: off, the lock text');
  eq(editor.lockText, 'Locked while switching workflow', '…which reads');
  workflows.switching = false;
  eq(editor.editId, id, 'still on the custom workflow');
  section('no data: list, header, off states, toast');
}

// ================================================================ data open: a switch, values kept, the toast
{
  await open('b:standard');
  await editor.use();
  eq(workflows.choice.ref, 'standard', 'Standard chosen again');
  eq(await openData(), ['standard'], 'opened with the choice');
  eq(missingToasts().length, 1, 'nothing missing: nothing more said');

  // a backend with the plugin: its workflow listed, used on the dataset in front (as the step-row picker does)
  await switchBackend(null);
  await open('b:droplet_qc');
  eq(acts(page())[0].slice(1), ['Use this workflow', false, ''], 'the plugin\'s workflow: on');
  const name = dataset.summary.name;
  let set = 0;
  const call1 = mock.call;
  mock.call = (m, p, o) => (m === 'workflow.set' && (set++, eq([p.key, p.keep], ['droplet_qc', undefined], 'workflow.set as the picker sends it')), call1(m, p, o));
  await editor.use();
  mock.call = call1;
  eq(set, 1, 'switched with workflow.set (changed values kept, as the picker)');
  eq(lastToast()?.text, `Using Droplet QC · ${name}`, 'data open: "Using <workflow> · <dataset>"');
  eq([workflows.active.key, stepRow()], ['droplet_qc', 'Droplet QC · scbamqc'], 'in the step row');
  eq({ ...stored(), toml: !!stored().toml }, { key: 'droplet_qc', name: 'Droplet QC', plugin: 'scbamqc', toml: true }, 'stored with its name and plugin');
  eq(listRows(page()).filter(([, t]) => t.length), [['Droplet QC', ['In use']]], 'the list: "In use" on it');

  // a backend without it: listed (from what the app knows), off with its tooltip; Standard sent and in use, said once
  await switchBackend('droplet_qc');
  eq(workflows.ref, 'standard', 'Standard to send here');
  const rows = listRows(page());
  ok(rows.some(([n]) => n === 'Droplet QC'), 'the plugin\'s workflow still listed');
  eq(editor.row?.missing, true, 'not installed here');
  eq(acts(page())[0].slice(1), ['Use this workflow', true, "scbamqc isn't installed in this backend"], 'off: "<plugin> isn\'t installed in this backend"');
  eq(await openData('bladder'), ['standard'], 'the next dataset: Standard sent');
  eq(missingToasts().slice(1), [['warning', 'Droplet QC needs scbamqc · using Standard']], 'the toast: "<workflow> needs <plugin> · using Standard"');
  eq([workflows.choice.ref, stored().key, workflows.active.key, stepRow()], ['droplet_qc', 'droplet_qc', 'standard', 'Standard'], 'the choice kept; Standard in the step row');
  eq(listRows(page()).filter(([, t]) => t.length), [['Standard', ['In use']]], 'the list: "In use" on Standard');
  eq(await openData('pbmc'), ['standard'], 'another dataset: Standard');
  eq(missingToasts().length, 2, 'said once per backend switch');

  // back where the plugin is: the choice applies again
  await switchBackend(null);
  eq(await openData('bladder'), ['droplet_qc'], 'the plugin back: its workflow sent');
  eq([workflows.active.key, missingToasts().length], ['droplet_qc', 2], 'in use again, nothing said');

  // a workflow chosen with no plugin, missing on a backend: its name, "isn't installed here"
  await open('b:transfer_metadata');
  await editor.use();
  await switchBackend('transfer_metadata');
  eq(await openData('pbmc'), ['standard'], 'Standard sent');
  eq(missingToasts().slice(2), [['warning', "Transfer metadata isn't installed here · using Standard"]], 'no plugin stored: "<workflow> isn\'t installed here"');
  ok(!/>Default</.test(page()), 'no "Default" tag');
  section('data open, backend switches');
}

console.log(`ok · ${n} checks on the Workflows page's Use this workflow (mock backend)`);
process.exit(0);
