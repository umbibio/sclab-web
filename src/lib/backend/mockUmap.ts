// The mock backend's UMAP presets and embeddings (sclab dev123): the panel's preset, keep_alt_presets and the values
// they set, the run's recorded params and obsm keys, what was built on an embedding, and synthetic coordinates for the
// copies. Mirrors sclab/examples/processor_steps/_umap.py and ProcessorCore.drop_embeddings / embedding_dependants.
import { altUmap, normPresets, presetKey, PRESET_VALUES, type UmapPreset } from '../state/umapPresets';
import type { HistoryEntry, PanelState } from './protocol';

export interface UmapRun {
  name: string;
  min_dist: number;
  spread: number;
  key: string;
}

/** The runs `values` ask for, as sclab's _runs: values off the preset's are "custom". */
function runsOf(values: Record<string, unknown>): UmapRun[] {
  const keep = !!values.keep_alt_presets;
  const n = Number(values.n_components) || 2;
  return normPresets(values.preset ?? 'default').map((p) => {
    const t = p === 'custom' ? null : PRESET_VALUES[p];
    const min_dist = Number(values.min_dist ?? t?.min_dist ?? 0.5);
    const spread = Number(values.spread ?? t?.spread ?? 1);
    const name = t && (keep || (t.min_dist === min_dist && t.spread === spread)) ? p : 'custom';
    const own = keep && t ? { min_dist: t.min_dist, spread: t.spread } : { min_dist, spread };
    return { name, ...own, key: presetKey(n, name, keep) };
  });
}

/** panel_state of UMAP: min_dist and spread follow the first named preset (editable only as Custom), the reasons, and
 *  the graph's neighbors. `values`: the ones the caller set. */
export function mockUmapPanel(panel: PanelState, values: Record<string, unknown>, obsp: string[], history: HistoryEntry[]): PanelState {
  const ps = panel.params;
  if (!ps.preset) return panel;
  const preset = normPresets(values.preset ?? ps.preset.value);
  const keep = !!ps.keep_alt_presets?.value;
  const named = preset.find((p): p is UmapPreset => p !== 'custom');
  ps.preset = { ...ps.preset, value: preset };
  const custom = preset.length === 1 && preset[0] === 'custom';
  for (const k of ['min_dist', 'spread'] as const) {
    ps[k] = { ...ps[k], enabled: custom, ...(!custom && named ? { value: PRESET_VALUES[named][k] } : {}) };
  }
  if (!preset.length) panel.reason = 'Choose a preset';
  else if (preset.length > 1 && !keep) panel.reason = 'Choose one preset, or turn on Keep alt-preset UMAPs';
  if (obsp.includes('connectivities')) {
    const nb = history.findLast((h) => h.step === 'Neighbors' && (!h.status || h.status === 'success'));
    panel.n_neighbors = Number((nb?.params as { n_neighbors?: number } | undefined)?.n_neighbors ?? 15);
  }
  return panel;
}

/** A run's recorded params (sclab's resolved_params) and the obsm keys it writes, in the order it runs them (the
 *  main one, Default's, last). */
export function mockUmapRecord(values: Record<string, unknown>): { params: Record<string, unknown>; runs: UmapRun[] } {
  const full: Record<string, unknown> = { n_components: 2, min_dist: undefined, spread: undefined, init: 'spectral', n_epochs: null, random_state: 0, ...values };
  const runs = runsOf(full);
  const names = runs.map((r) => r.name);
  const lead = runs[0] ?? { min_dist: 0.5, spread: 1 };
  const params: Record<string, unknown> = {
    ...full,
    zero_center: false,
    backend: 'python',
    min_dist: lead.min_dist,
    spread: lead.spread,
    keep_alt_presets: !!full.keep_alt_presets,
    preset: full.keep_alt_presets || names.length !== 1 ? names : names[0],
    ...(full.keep_alt_presets ? { presets: runs } : {}),
  };
  const ordered = [...runs].sort((a, b) => Number(a.name === 'default') - Number(b.name === 'default'));
  return { params, runs: ordered };
}

/** rpc's record on a new History entry (sclab_web.citations): the alt-preset UMAPs its params name, as they read now
 *  (`three`: the data had a 3D UMAP before the step). */
export function mockEntryNames(entry: HistoryEntry, three: boolean): void {
  const names: Record<string, string> = {};
  for (const m of JSON.stringify(entry.params ?? {}).matchAll(/X_([23])Dumap_(tightest|tight|default|loose|loosest|custom)(?![A-Za-z])/g))
    names[m[0]] = `UMAP${m[1] === '3' ? ' 3D' : three ? ' 2D' : ''} · ${m[2]}`;
  if (Object.keys(names).length) entry.names = names;
}

/** sclab's embedding_dependants: the titles of the steps built on obsm `key`, in run order. */
export function mockDependants(history: HistoryEntry[], key: string): string[] {
  const out: string[] = [];
  let graph = false;
  for (const h of history) {
    if (h.status && h.status !== 'success') continue;
    const p = (h.params ?? {}) as Record<string, unknown>;
    // a graph built on the embedding carries it on to what reads the graph
    const uses: boolean = h.step === 'Neighbors' ? (p.use_rep ?? 'X_pca') === key : [p.use_rep, p.order_rep, p.basis].includes(key) || (graph && (h.step === 'UMAP' || h.step === 'Cluster'));
    if (h.step === 'Neighbors') graph = uses;
    if (uses && !out.includes(h.step)) out.push(h.step);
  }
  return out;
}

/** Coordinates of a UMAP key the mock wrote, from its 2D UMAP (`umap`) and a third axis (`third`): a copy's clusters
 *  tighter or looser with its preset. Null for a key that is not a UMAP's. */
export function mockUmapCoords(key: string, umap: Float32Array[], third: Float32Array): Float32Array[] | null {
  const alt = altUmap(key);
  const main = alt?.main ?? key;
  const n = /^X_([23])Dumap$/.exec(main)?.[1];
  if (!n) return null;
  const preset = alt?.preset;
  const scale = preset && preset !== 'custom' ? 0.6 + 0.8 * PRESET_VALUES[preset as UmapPreset].min_dist : 1;
  const out = (n === '3' ? [...umap, third] : umap).map((c) => (scale === 1 ? c : Float32Array.from(c, (v, i) => v * scale + Math.sin(i) * (scale - 1))));
  return out;
}
