// Enrichment result names (docs/contracts/enrichment.md, "Results"), pure: no state imports, so the results store, the
// Enrichment step's state and the views all name a result alike. A run without a Name is called "Enrichment · ORA ·
// GO BP + Bradyzoite markers"; collections whose short names collide carry their species ("GO BP · Human + GO BP ·
// T. gondii"); a name that repeats gets " (2)", " (3)" in list order. A Name the user typed stays as typed.
import type { ResultInfo } from './backend';
import { genomeById, type Registry } from './genomes';
import { COMMON_NAMES, shortName } from './references';

const cap = (s: string) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);

/** A genome's name in labels: its common name ("Human"), else the species shortened ("T. gondii"), else its id. */
export function speciesName(reg: Registry, id: string): string {
  const g = genomeById(reg, id);
  if (!g) return id.replace(/^[a-z_]+:/, '');
  return cap(COMMON_NAMES[g.organism] ?? '') || shortName(g.organism_name) || g.name;
}

/** A collection as names see it: its short name ("GO BP", a custom collection's name) and its component (genome id). */
export interface NamedCollection {
  id: string;
  short: string;
  component?: string | null;
}

/** Labels by id: the short name, with " · <species>" only when another collection has the same short name. */
export function collectionLabels(colls: readonly NamedCollection[], genome: (id: string) => string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const c of colls) {
    const shared = colls.some((d) => d !== c && d.short === c.short);
    out[c.id] = shared && c.component ? `${c.short} · ${genome(c.component)}` : c.short;
  }
  return out;
}

/** A run's name without a Name: "Enrichment · ORA · GO BP · Human + GO BP · T. gondii" (labels once each, in order). */
export function defaultName(method: string, colls: readonly NamedCollection[], genome: (id: string) => string): string {
  const labels = collectionLabels(colls, genome);
  const parts = [...new Set(colls.map((c) => labels[c.id]))];
  return [`Enrichment · ${method === 'gsea' ? 'GSEA' : 'ORA'}`, parts.join(' + ')].filter(Boolean).join(' · ');
}

/** The results list with its Enrichment results named: those without a Name get defaultName, then a default name that
 *  is already taken (by an earlier result) gets " (2)", " (3)". Results with a Name, and other kinds, keep theirs. */
export function nameEnrichmentResults(list: readonly ResultInfo[], genome: (id: string) => string): ResultInfo[] {
  const seen = new Map<string, number>();
  return list.map((r) => {
    const e = r.enrichment;
    if (r.kind !== 'enrichment' || !e) return r;
    if (String(r.params?.name ?? '').trim()) {
      seen.set(r.name, (seen.get(r.name) ?? 0) + 1);
      return r;
    }
    let base = e.collections.length ? defaultName(e.method, e.collections, genome) : r.name.replace(/ \(\d+\)$/, '');
    // the PCA view's run (docs/contracts/pca-tools.md) keeps its own start: "PCA enrichment · GO BP"
    if (r.name.startsWith('PCA enrichment')) base = base.replace(/^Enrichment · (ORA|GSEA)/, 'PCA enrichment');
    const n = (seen.get(base) ?? 0) + 1;
    seen.set(base, n);
    const name = n > 1 ? `${base} (${n})` : base;
    return name === r.name ? r : { ...r, name };
  });
}

/** A counted title in parts: a narrow tab or heading cuts `name` alone. */
export interface ShortName {
  /** "Enrichment · " */
  lead: string;
  /** the first collection */
  name: string;
  /** " + 2 more", with a repeat's " (2)" */
  tail: string;
}

/** A run without a Name over three or more collections reads "Enrichment · GO BP + 2 more" on its tab and heading, its
 *  full name in their tooltip; null: the name as it is. */
export function shortTitle(r: ResultInfo, genome: (id: string) => string): ShortName | null {
  const colls = r.enrichment?.collections ?? [];
  const labels = collectionLabels(colls, genome);
  const parts = [...new Set(colls.map((c) => labels[c.id]))];
  if (parts.length < 3 || String(r.params?.name ?? '').trim()) return null;
  return { lead: 'Enrichment · ', name: parts[0], tail: ` + ${parts.length - 1} more${/ \(\d+\)$/.exec(r.name)?.[0] ?? ''}` };
}
