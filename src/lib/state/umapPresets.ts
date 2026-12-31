// UMAP layout presets (HANDOFF "UMAP step: presets and Keep alt-preset UMAPs"): sclab's `preset` / `keep_alt_presets`
// (dev123). With the toggle off a run writes the main UMAP; with it on, Default writes the main UMAP and each other
// preset its own embedding (X_2Dumap_tight). Pure.

export type UmapPreset = 'tightest' | 'tight' | 'default' | 'loose' | 'loosest';
/** In the control's and the pickers' order. */
export const UMAP_PRESETS: UmapPreset[] = ['tightest', 'tight', 'default', 'loose', 'loosest'];
/** sclab's values (spread 1.0 for all). */
export const PRESET_VALUES: Record<UmapPreset, { min_dist: number; spread: number }> = {
  tightest: { min_dist: 0.05, spread: 1 },
  tight: { min_dist: 0.2, spread: 1 },
  default: { min_dist: 0.5, spread: 1 },
  loose: { min_dist: 0.8, spread: 1 },
  loosest: { min_dist: 1, spread: 1 },
};
export const PRESET_LABEL: Record<UmapPreset | 'custom', string> = { tightest: 'Tightest', tight: 'Tight', default: 'Default', loose: 'Loose', loosest: 'Loosest', custom: 'Custom' };

/** A value as the tooltips and History write it: "0.05", "0.2", "1.0". */
export const presetNumber = (v: number): string => (Number.isInteger(v) ? v.toFixed(1) : String(v));

export const UMAP_TEXT = {
  layout: 'Layout',
  values: (p: UmapPreset): string => `Min. distance ${presetNumber(PRESET_VALUES[p].min_dist)} · spread ${presetNumber(PRESET_VALUES[p].spread)}`,
  /** The neighbors hint around its link ("set in Neighbors"). */
  hint: (n: number): string => `Built on ${n} neighbors · fewer: finer local detail · more: broader layout · set in `,
  hintLink: 'Neighbors',
  keep: 'Keep alt-preset UMAPs',
  keepHelp: 'Default writes UMAP · other presets write their own (UMAP · tight) · a rerun replaces its own',
  locked: 'Set by the presets · turn off Keep alt-preset UMAPs to edit',
  choose: 'Choose a preset',
  run: (n: number): string => `Run ${n} presets`,
  more: 'More options',
  kept: 'Kept copies',
  drop: (name: string): string => `Drop ${name}`,
  /** Job card line while several presets run: "UMAP · tight · 2 of 3". */
  several: (n: number, names: string[]): string => `${n} presets · ${names.join(', ')}`,
};

const ALT = /^(X_[23]Dumap)_(tightest|tight|default|loose|loosest|custom)$/;

/** An alt-preset embedding's key taken apart: X_2Dumap_tight -> the main key it goes with and its preset. */
export function altUmap(key: string): { main: string; preset: string } | null {
  const m = ALT.exec(key);
  return m ? { main: m[1], preset: m[2] } : null;
}

/** The key preset `name` writes in `n` dimensions with the toggle `keep`. */
export const presetKey = (n: number, name: string, keep: boolean): string => `X_${n}Dumap${keep && name !== 'default' ? `_${name}` : ''}`;

/** `list` with the UMAPs that have alt-preset copies as one run: the 2D UMAP (X_2Dumap, else X_umap), its copies in the
 *  presets' order (custom last), the 3D UMAP, its copies. The run is where its first main UMAP was (without one, after
 *  the last UMAP, else at the end); a list without copies is left as it is. */
export function orderEmbeddings<T extends { key: string }>(list: T[]): T[] {
  const rest = list.filter((e) => !altUmap(e.key));
  if (rest.length === list.length) return list;
  const rank = (p: string) => (p === 'custom' ? UMAP_PRESETS.length : UMAP_PRESETS.indexOf(p as UmapPreset));
  const copies = (main: string) => list.filter((e) => altUmap(e.key)?.main === main).sort((a, b) => rank(altUmap(a.key)!.preset) - rank(altUmap(b.key)!.preset));
  const two = rest.find((e) => e.key === 'X_2Dumap') ?? rest.find((e) => e.key === 'X_umap');
  const three = rest.find((e) => e.key === 'X_3Dumap');
  const run = [two, ...copies('X_2Dumap'), three, ...copies('X_3Dumap')].filter((e): e is T => !!e);
  const out = rest.filter((e) => e !== two && e !== three);
  let at = rest.findIndex((e) => e === two || e === three); // what is before it in `rest` is in `out` too
  if (at < 0) at = out.findLastIndex((e) => /umap/i.test(e.key)) + 1 || out.length;
  out.splice(at, 0, ...run);
  return out;
}

/** The presets the panel's value names, in the control's order ('custom' last); unknown names drop out. */
export function normPresets(v: unknown): (UmapPreset | 'custom')[] {
  const names = Array.isArray(v) ? v : typeof v === 'string' && v ? [v] : [];
  return ([...UMAP_PRESETS, 'custom'] as const).filter((p) => names.includes(p));
}

/** Toggle off: whether the panel is Custom (named so, or values other than the preset's). */
export function isCustom(preset: (UmapPreset | 'custom')[], minDist: unknown, spread: unknown): boolean {
  const p = preset[0];
  if (p === 'custom') return true;
  const t = PRESET_VALUES[p ?? 'default'];
  const differs = (v: unknown, x: number) => v !== undefined && v !== null && v !== '' && Number(v) !== x;
  return differs(minDist, t.min_dist) || differs(spread, t.spread);
}

type Run = { name?: string; min_dist?: number; spread?: number; key?: string };

/** A UMAP History entry's params column (and, with several presets, one line per preset); null: shown as any step's
 *  (Default, Custom, or an entry from before the presets). */
export function umapHistory(params: Record<string, unknown> | null | undefined): { head: string; lines: string[] } | null {
  const preset = params?.preset;
  const tag = params?.n_components === 3 ? ' · 3D' : '';
  const line = (r: Run) => {
    const spread = r.spread !== undefined && r.spread !== 1 ? ` · spread ${presetNumber(r.spread)}` : '';
    return `${r.name} · min. distance ${presetNumber(Number(r.min_dist))}${spread}`;
  };
  const runs = (Array.isArray(params?.presets) ? params.presets : []) as Run[];
  const names = (Array.isArray(preset) ? preset : typeof preset === 'string' ? [preset] : []) as string[];
  if (names.length > 1) {
    // Default first (it writes the main UMAP), then as the control orders them
    const ordered = [...names].sort((a, b) => Number(b === 'default') - Number(a === 'default'));
    const lines = ordered.flatMap((n) => runs.filter((r) => r.name === n).map(line));
    return { head: UMAP_TEXT.several(names.length, ordered) + tag, lines };
  }
  const name = names[0];
  if (!name || name === 'default' || name === 'custom') return null;
  const r = runs[0] ?? { name, min_dist: Number(params?.min_dist ?? PRESET_VALUES[name as UmapPreset]?.min_dist), spread: Number(params?.spread ?? 1) };
  return { head: line(r) + tag, lines: [] };
}

/** A UMAP entry's params History doesn't list on its own: the preset's names and record. */
export const UMAP_HIDDEN = ['preset', 'presets', 'keep_alt_presets'];
