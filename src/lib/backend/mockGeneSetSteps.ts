// The mock backend's Gene Set Scores and the rest of docs/contracts/enrichment.md that isn't the results (those are
// mockEnrichment.ts): staged gene sets (gene_sets.stage, {"$staged": key} in a list value), the score columns a run
// writes (sclab's score_columns: set ids, then the reference's genomes and extras), its toast, QC's gene set filters
// (qc.filter_stats, step.run `qc_filters`) and Enrichment's panel (sclab's set size defaults by method, the DE results as
// de_key, their contrasts). Synthetic values only.
import { scoreColumns } from '../geneSetSteps';

import { BackendError, type GenomeSkip, type PanelState, type QcFilterStat } from './protocol';

const fmt = (n: number) => n.toLocaleString('en-US');
const plural = (n: number, one: string, many = `${one}s`) => `${fmt(n)} ${n === 1 ? one : many}`;

// ---------------------------------------------------------------- staging

export class MockStaged {
  private items = new Map<string, unknown>();
  stage(key: string, item: unknown) {
    this.items.set(key, structuredClone(item));
    return { key };
  }
  /** params with every {"$staged": key} in a list value replaced by its item; unknown: KeyError as the rpc */
  resolve(params: Record<string, unknown> | undefined): Record<string, unknown> | undefined {
    if (!params) return params;
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(params)) {
      out[k] = Array.isArray(v)
        ? v.map((x) => {
            if (x && typeof x === 'object' && '$staged' in (x as object)) {
              const key = String((x as { $staged: unknown }).$staged);
              if (!this.items.has(key)) throw new BackendError({ type: 'KeyError', message: `Gene sets not staged · ${key}` });
              return this.items.get(key);
            }
            return x;
          })
        : v;
    }
    return out;
  }
}

// ---------------------------------------------------------------- Gene Set Scores

interface RegistryDoc {
  references?: { id: string; components?: { genome: string }[]; extras?: { id: string }[] }[];
}

/** The ids a run scores, in sclab's order: the sets, then the reference's component genomes and extra sequences */
export function scoredIds(params: Record<string, unknown>): string[] {
  const sets = Array.isArray(params.sets) ? (params.sets as { id: string }[]).map((s) => String(s.id)) : [];
  const ref = typeof params.reference === 'string' ? (params.registry as RegistryDoc | null)?.references?.find((r) => r.id === params.reference) : null;
  const comps = ref ? [...(ref.components ?? []).map((c) => c.genome), ...(ref.extras ?? []).map((x) => x.id)] : [];
  return [...sets, ...comps];
}

/** sclab's reasons for the panel (validate) */
export function gsReason(params: Record<string, unknown>): string | null {
  const sets = Array.isArray(params.sets) ? params.sets.length : 0;
  if (!sets && !params.reference) return 'Choose the gene sets to score';
  if (params.reference && !params.registry) return 'Choose a genome library';
  return null;
}

/** One column's per-cell % (0 to about 40, a few cells high), synthetic and stable for its name */
export function pctValues(n: number, name: string): number[] {
  let seed = 7;
  for (let i = 0; i < name.length; i++) seed = (seed * 31 + name.charCodeAt(i)) % 2147483647;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const scale = 4 + (seed % 12);
  return Array.from({ length: n }, () => Math.round(Math.min(100, scale * -Math.log(1 - rnd() * 0.999)) * 100) / 100);
}

/** The run's columns written ({column: id}; sclab dev126: none of the ids `skips` names), what History records as
 *  skipped and the columns skipped, and its toast; `existing` the obs columns before */
export function gsRun(params: Record<string, unknown>, existing: ReadonlySet<string>, skips: readonly GenomeSkip[] = []): { columns: Record<string, string>; skipped: { genome: string; set: string | null }[]; empty: string[]; done: string } {
  const ids = scoredIds(params);
  const cols = scoreColumns(ids);
  const off = new Set(skips.flatMap((s) => [...s.sets, ...(s.column ? [s.genome] : [])]));
  const columns = Object.fromEntries(cols.map((c, i) => [c, ids[i]]).filter(([, id]) => !off.has(id)));
  const written = Object.keys(columns);
  const skipped = [
    ...skips.flatMap((s) => s.sets.map((set) => ({ genome: s.genome, set: set as string | null }))),
    ...skips.filter((s) => s.column).map((s) => ({ genome: s.genome, set: null })),
  ];
  const rep = written.filter((c) => existing.has(c)).length;
  const added = written.length - rep;
  const genomes = skips.filter((s) => !s.partial).length;
  const sets = skips.filter((s) => s.partial).reduce((n, s) => n + s.sets.length, 0);
  const gone = [genomes ? plural(genomes, 'genome') : '', sets ? plural(sets, 'set') : ''].filter(Boolean).join(' · ');
  const parts = [added ? `${plural(added, 'column')} added` : '', rep ? (added ? `${fmt(rep)} replaced` : `${plural(rep, 'column')} replaced`) : '', gone ? `${gone} skipped` : ''].filter(Boolean);
  return { columns, skipped, empty: cols.filter((_, i) => off.has(ids[i])), done: `Gene sets · ${parts.join(' · ')}` };
}

// ---------------------------------------------------------------- QC filters

const TOPS = [1, 2, 5, 10, 20, 25, 30, 40, 50, 60, 70, 80, 90, 100];

/** qc.filter_stats for one column's values */
export function filterStat(column: string, values: (number | null)[] | null, max: number | null | undefined): QcFilterStat {
  if (!values) return { column, present: false, top: 1, bins: Array(40).fill(0), over: null };
  const fin = values.filter((v): v is number => v != null && Number.isFinite(v));
  const hi = fin.length ? Math.max(...fin) : 0;
  const top = hi <= 0 ? 1 : (TOPS.find((t) => t >= hi) ?? Math.ceil(hi / 10) * 10);
  const bins = Array(40).fill(0) as number[];
  for (const v of fin) bins[Math.min(39, Math.max(0, Math.floor((v / top) * 40)))]++;
  const over = typeof max === 'number' ? values.filter((v) => v == null || !Number.isFinite(v) || v > max).length : null;
  return { column, present: true, top, bins, over };
}

/** the cells QC's gene set filters keep (a value at or below every max) */
export function keptByFilters(n: number, cols: Record<string, (number | null)[]>, filters: Record<string, number>): boolean[] {
  return Array.from({ length: n }, (_, i) => Object.entries(filters).every(([c, m]) => {
    const v = cols[c]?.[i];
    return v != null && v <= m;
  }));
}

// ---------------------------------------------------------------- Enrichment's panel

/** sclab's: set sizes by method (ORA 3 and no max, GSEA 15–500) when not given; the DE results as de_key (the latest
 *  first chosen); their contrasts; validate's reasons */
export function adaptEnrichment(panel: PanelState, values: Record<string, unknown>, de: { key: string; groups: string[] }[]): PanelState {
  const ps = panel.params;
  const gsea = (values.method ?? ps.method?.value) === 'gsea';
  if (ps.min_size && values.min_size === undefined) ps.min_size = { ...ps.min_size, value: gsea ? 15 : 3 };
  if (ps.max_size && values.max_size === undefined) ps.max_size = { ...ps.max_size, value: gsea ? 500 : 0 };
  const lists = values.gene_lists != null;
  const key = typeof values.de_key === 'string' && de.some((d) => d.key === values.de_key) ? values.de_key : (de.at(-1)?.key ?? null);
  const groups = de.find((d) => d.key === key)?.groups ?? [];
  for (const k of ['de_key', 'contrasts']) if (ps[k]) delete ps[k].reason;
  if (ps.de_key) ps.de_key = { ...ps.de_key, options: de.map((d): [string, unknown] => [d.key, d.key]), value: key, visible: !lists };
  if (ps.contrasts) ps.contrasts = { ...ps.contrasts, options: groups.map((g): [string, unknown] => [g, g]), value: Array.isArray(values.contrasts) ? values.contrasts : [], visible: !lists };
  for (const k of ['direction', 'padj', 'logfc']) if (ps[k]) ps[k] = { ...ps[k], visible: !lists && !gsea };
  if (ps.alternative) ps.alternative = { ...ps.alternative, visible: !gsea };
  for (const k of ['rank_by', 'nperm', 'seed']) if (ps[k]) ps[k] = { ...ps[k], visible: gsea };
  const colls = Array.isArray(values.collections) ? values.collections.length : 0;
  panel.reason = !colls ? 'Choose the gene-set collections to test' : !lists && !de.length ? 'Run Differential Expression first' : null;
  const n = lists ? Object.keys(values.gene_lists as object).length : Math.max(1, (Array.isArray(values.contrasts) && values.contrasts.length) || groups.length);
  const perms = Number(values.nperm ?? 10000);
  panel.estimate = { memory_bytes: 50_000_000, seconds_hint: gsea ? 2.7 + 0.0018 * n * perms : 1, basis: gsea ? `GSEA, ${n} contrasts` : `ORA, ${n} lists` };
  return panel;
}
