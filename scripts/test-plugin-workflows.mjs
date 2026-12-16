// Plugin workflows (sclab dev75 sclab.workflows.register; workflow.list gives each its `plugin`) in node against the
// mock backend, as the designer's spec 2026-12-16 has them: the picker's groups (Built-in, then "From plugins", then
// Custom), each plugin workflow with its plugin's name (the item's muted right-hand fact), the header's "Droplet QC ·
// scbamqc" (the plugin part muted), the Workflows page's groups, and a plugin workflow chosen by its key.
//
//   node scripts/test-plugin-workflows.mjs
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'plugin-workflows-'));
await build({
  configFile: false,
  root,
  logLevel: 'warn',
  plugins: [svelte()],
  resolve: { conditions: ['browser'] },
  build: { outDir: out, emptyOutDir: true, minify: false, lib: { entry: join(root, 'scripts/plugin-workflows.entry.ts'), formats: ['es'], fileName: 'state' } },
});

globalThis.location = { protocol: 'http:', search: '?backend=mock' };
const store = new Map();
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k), key: () => null, length: 0 };
globalThis.document = { createElement: () => ({ click() {}, remove() {} }), body: { appendChild() {} } };
const S = await import(pathToFileURL(join(out, 'state.js')).href);
const { WF_TEXT, workflowGroups, workflowTitle, workflows, editor, dataset, runtime, steps, openPending } = S;

let n = 0;
const eq = (got, want, what) => {
  n++;
  const a = JSON.stringify(got);
  const b = JSON.stringify(want);
  if (a !== b) throw new Error(`FAILED: ${what}\n  got  ${a}\n  want ${b}`);
};
const until = async (cond, what, ms = 30000) => {
  for (let t = 0; t < ms; t += 20) {
    if (cond()) return;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error(`timed out: ${what}`);
};

// ---------- pure ----------
const W = (name, plugin = null, key = name.toLowerCase()) => ({ key, plugin, name, description: '', n_steps: 2, toml: '' });
eq(WF_TEXT, { builtin: 'Built-in', plugins: 'From plugins', custom: 'Custom' }, 'the group headers');
const g = workflowGroups([W('Standard'), W('Droplet QC', 'scbamqc'), W('Transfer metadata')], [W('Mine', null, null)]);
eq(g.map((x) => [x.label, x.items.map((w) => w.name)]), [['Built-in', ['Standard', 'Transfer metadata']], ['From plugins', ['Droplet QC']], ['Custom', ['Mine']]], 'built-ins first, then the plugins\' group, then custom');
eq(workflowGroups([W('Standard')], []).map((x) => x.label), ['Built-in'], 'no plugin workflow: no group');
eq(workflowTitle(W('Droplet QC', 'scbamqc')), { name: 'Droplet QC', plugin: 'scbamqc', text: 'Droplet QC · scbamqc' }, 'the header: name · plugin');
eq(workflowTitle(W('Standard')), { name: 'Standard', plugin: '', text: 'Standard' }, 'sclab\'s own: the name');
eq(workflowTitle(null).text, '', 'none');

// ---------- the mock's workflow.list: a plugin workflow after sclab's ----------
await runtime.boot();
await dataset.prepare({ kind: 'url', url: 'http://example.test/pbmc.h5ad' });
await openPending(null);
await until(() => !dataset.pending && !steps.busy && dataset.summary && workflows.builtin.length, 'open');
eq(workflows.builtin.map((w) => [w.key, w.plugin ?? null]), [['standard', null], ['transfer_metadata', null], ['droplet_qc', 'scbamqc']], 'workflow.list: each with its plugin (null: sclab\'s)');
const groups = workflowGroups(workflows.builtin, workflows.custom);
eq(groups.find((x) => x.label === 'From plugins')?.items.map((w) => [w.name, w.plugin]), [['Droplet QC', 'scbamqc']], 'the picker\'s "From plugins" group');
// the Workflows page lists it too, under the same group (its rows: the editor's)
const rows = editor.rows;
eq(rows.filter((r) => r.builtin && r.info.plugin).map((r) => [r.name, r.info.plugin]), [['Droplet QC', 'scbamqc']], 'the Workflows page has it, a built-in (read-only) from a plugin');

// chosen by its key: the active workflow carries the plugin; its Keep / Drop slot is listed
await workflows.pick(workflows.builtin.find((w) => w.key === 'droplet_qc'));
await until(() => !workflows.switching && workflows.active?.key === 'droplet_qc', 'switched');
eq([workflows.active.plugin, workflowTitle(workflows.active).text], ['scbamqc', 'Droplet QC · scbamqc'], 'the header after the switch');
eq(steps.row.map((i) => [i.key, i.slot]).slice(0, 2), [['qc', 'qc'], ['filter_rows', 'keep_counts']], 'its steps in the row');
eq(workflows.isActive(workflows.builtin.find((w) => w.key === 'droplet_qc')), true, 'checked in the picker');

console.log(`ok · ${n} checks on plugin workflows (mock backend)`);
process.exit(0);
