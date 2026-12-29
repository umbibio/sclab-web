// The workflow editor's read-only text for a setting it has no control for (a File or Data param a workflow sets): a
// file's name, a selection as History words, component names, a path in Draw's words, gene sets by name.
import type { ParamSchema } from '../../backend';
import { geneSetHistoryParams } from '../../geneSetSteps';
import { fmtCount } from '../../nb';
import { ROLE_LABELS } from '../../state/expression';
import { genomeName } from '../../state/geneSetSteps.svelte';
import { isActive, selParamText } from '../../state/gpSelection';
import { basisName, componentName } from '../../state/plots.svelte';
import { parsePath } from '../../state/pseudotime.svelte';
import { listed } from '../../urlArgs';

const scalar = (v: unknown) => ['string', 'number', 'boolean'].includes(typeof v);

/** Names as a list, else how many there are; "none" when empty. */
function plain(v: unknown): string {
  if (v === null || v === undefined || v === '') return 'none';
  if (Array.isArray(v)) return !v.length ? 'none' : v.every(scalar) ? listed(v.map(String)) : fmtCount(v.length, 'item');
  if (typeof v !== 'object') return String(v);
  const e = Object.entries(v);
  if (!e.length) return 'none';
  return e.every(([, x]) => scalar(x)) ? listed(e.map(([k, x]) => `${k}: ${x}`)) : fmtCount(e.length, 'key');
}

/** Guided Pseudotime's `guide` ({path, basis, dims}): "Drawn · 24 points · UMAP 1 × UMAP 2", a legacy "Auto". */
function pathText(g: { path?: unknown; basis?: unknown; dims?: unknown }): string {
  if (g.path === 'auto') return 'Auto';
  if (typeof g.path !== 'string') return plain(g);
  const basis = typeof g.basis === 'string' ? g.basis : '';
  const axes = Array.isArray(g.dims) ? g.dims.map((d) => (basis && typeof d === 'number' ? componentName(basis, d) : String(d))).join(' × ') : '';
  return ['Drawn', fmtCount(parsePath(g.path).flat().length, 'point'), axes].filter(Boolean).join(' · ');
}

/** `value` of `step`'s param `p` as words; `values`: the slot's other settings (the components' embedding). */
export function valueText(step: string, p: ParamSchema, value: unknown, values: Record<string, unknown>): string {
  if (p.type === 'File' && typeof value === 'string' && value) return value.split('/').pop() || value;
  if ((p.name === 'cells_selection' || p.name === 'order_fit_selection') && isActive(value)) return selParamText(value, basisName);
  if (p.name === 'guide' && value && typeof value === 'object') return pathText(value);
  if (p.name === 'order_dims' && Array.isArray(value) && value.length) {
    // the embedding set with them, else the path's; neither: the columns' numbers, from 1
    const rep = values.order_rep ?? (values.guide as { basis?: unknown } | undefined)?.basis;
    return value.map((d) => (typeof rep === 'string' && rep ? componentName(rep, Number(d)) : String(Number(d) + 1))).join(', ');
  }
  if (p.name === 'roles' && value && typeof value === 'object') {
    return plain(Object.fromEntries(Object.entries(value).map(([k, r]) => [k, ROLE_LABELS[r as keyof typeof ROLE_LABELS] ?? r])));
  }
  const short = geneSetHistoryParams(step, { [p.name]: value }, genomeName);
  return plain(short && p.name in short ? short[p.name] : value);
}
