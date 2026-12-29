// Plugins loaded again in a running kernel (plugins.reload, and the reload a custom install ends with): the app's copy
// of what Python has follows the result. env.info's plugins and readers (the steps' plugin marks, the file types), the
// package list (Settings) and, with a dataset open, the steps and their panels.
import type { PluginReload } from '../backend';
import { setDatasetSuffixes, setTableSuffixes } from '../files';
import { dataset } from './dataset.svelte';
import { packages } from './packages.svelte';
import { datasetReaders } from './picker.svelte';
import { runtime } from './runtime.svelte';
import { steps } from './steps.svelte';

/** After a reload's result (plugins.reload, or a custom packages.install's `reload`). */
export async function applyPluginReload(r: PluginReload): Promise<void> {
  if (runtime.env) runtime.env = { ...runtime.env, plugins: r.plugins, readers: r.readers };
  datasetReaders.set(r.readers);
  setTableSuffixes(r.readers?.table);
  setDatasetSuffixes(r.readers?.adata);
  // steps.load reads the package list too
  if (dataset.summary) await steps.load(r.steps_changed.map((s) => s.name));
  else await packages.refresh();
}

/** Load the kernel's plugins again. Rejects with type 'Busy' while a step or an install runs. */
export async function reloadPlugins(): Promise<PluginReload> {
  const result = await runtime.backend.call('plugins.reload', {});
  await applyPluginReload(result);
  return result;
}
