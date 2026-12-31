// The UMAP panel's preset controls over the step panel's values (state/steps; umapPresets.ts has the pure rules).
// Toggle off: picking a preset leaves min_dist and spread to sclab; editing either sends preset "custom" with both.
// Toggle on: several presets, min_dist and spread theirs.

import { basisName } from './plots.svelte';
import { steps } from './steps.svelte';
import { isCustom, normPresets, PRESET_VALUES, type UmapPreset } from './umapPresets';

class UmapPanel {
  /** Keep alt-preset UMAPs, as the panel shows it. */
  keep(name: string): boolean {
    return !!(steps.values[name]?.keep_alt_presets ?? steps.panels[name]?.params.keep_alt_presets?.value);
  }

  /** The chosen presets, in the control's order. */
  presets(name: string): (UmapPreset | 'custom')[] {
    return normPresets(steps.values[name]?.preset ?? steps.panels[name]?.params.preset?.value);
  }

  /** How many runs Run makes per dimension (1 without presets). */
  count(name: string): number {
    return this.keep(name) ? Math.max(1, this.presets(name).filter((p) => p !== 'custom').length) : 1;
  }

  /** min_dist and spread back to sclab's (the preset's), shown at once. */
  private follow(name: string, preset: UmapPreset) {
    for (const k of ['min_dist', 'spread'] as const) {
      steps.unsetValue(name, k);
      (steps.values[name] ??= {})[k] = PRESET_VALUES[preset][k];
    }
  }

  /** A segment pressed: the preset (toggle off), or one more / one less of them (toggle on). */
  pick(name: string, p: UmapPreset) {
    if (this.keep(name)) {
      const now = this.presets(name);
      const next = normPresets(now.includes(p) ? now.filter((x) => x !== p) : [...now, p]).filter((x) => x !== 'custom');
      this.follow(name, (next[0] as UmapPreset | undefined) ?? 'default');
      steps.setValue(name, 'preset', next);
      return;
    }
    this.follow(name, p);
    steps.setValue(name, 'preset', [p]);
  }

  /** Turning the toggle on keeps the preset (Custom: Default); off, Default if it was chosen, else the first one. */
  setKeep(name: string, on: boolean) {
    const chosen = this.presets(name);
    const value = (k: 'min_dist' | 'spread') => steps.values[name]?.[k] ?? steps.panels[name]?.params[k]?.value;
    const custom = on && isCustom(chosen, value('min_dist'), value('spread'));
    const now = chosen.filter((x): x is UmapPreset => x !== 'custom');
    const one: UmapPreset = custom || (!on && now.includes('default')) ? 'default' : (now[0] ?? 'default');
    this.follow(name, one);
    steps.setValue(name, 'preset', [one]);
    steps.setValue(name, 'keep_alt_presets', on);
  }

  /** Min. distance or Spread edited (toggle off): the layout is Custom, with both values sent. */
  setDistance(name: string, key: 'min_dist' | 'spread', value: unknown) {
    if (this.keep(name) || value === null || value === undefined) return;
    const other = key === 'min_dist' ? 'spread' : 'min_dist';
    const shown = steps.values[name]?.[other] ?? steps.panels[name]?.params[other]?.value;
    steps.setValue(name, 'preset', ['custom']);
    if (shown !== null && shown !== undefined) steps.setValue(name, other, shown);
    steps.setValue(name, key, value);
  }

  /** The Neighbors item the hint links to: the last one before this step in the row, else the first; '' without one. */
  neighborsItem(name: string): string {
    const row = steps.row;
    const at = row.findIndex((i) => i.key === name);
    const before = row.slice(0, at < 0 ? row.length : at).findLast((i) => i.step.name === 'neighbors');
    return (before ?? steps.items.find((i) => i.step.name === 'neighbors'))?.key ?? '';
  }

  /** A kept copy as plots name it: "UMAP · tight". */
  copyName(key: string): string {
    return basisName(key);
  }
}

export const umapPanel = new UmapPanel();
