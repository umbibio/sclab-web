// The mock backend's mirrors of sclab's reference and gene set functions (sclab 0.5.0.dev92; the real ones run in
// Python: sclab_web/genomes.py): `sclab.gene_sets` validate, parse_gene_list, match, read_obo + read_gaf +
// go_collections (the lab's defaults: column 2 ids, NOT and ND rows dropped, alt_id to primary, obsolete to its single
// replaced_by, is_a + part_of propagation, at least 3 genes, roots removed), and `sclab.genomes` gtf_gene_ids and
// assign_summary. Pure: the mock passes texts, its registry and its genes (scripts/test-references.mjs).
import { compilePattern, type IdPattern, type Registry } from '../genomes.ts';
import type { GeneSet, GeneSetCollection, GeneSetItem, SummaryRow } from '../references.ts';

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

// ---------------------------------------------------------------- validate

const SET_KEYS = ['id', 'name', 'kind', 'component', 'genes', 'source'];
const COLLECTION_KEYS = ['id', 'name', 'component', 'source', 'sets'];
const GAF_KEYS = ['kind', 'gaf', 'go_release', 'namespace', 'term'];
const text = (o: Record<string, unknown>, k: string, optional = false) => (optional && o[k] == null) || (typeof o[k] === 'string' && (optional || !!o[k]));
const unknownKey = (o: Record<string, unknown>, keys: string[]) => Object.keys(o).find((k) => !keys.includes(k)) ?? '';

export const GS_TEXT = {
  unknownKey: (k: string) => `Unknown key · ${k}`,
  missingKey: (k: string) => `Missing key · ${k}`,
  setIdTwice: (id: string) => `Set id used twice · ${id}`,
  notGeneSet: 'Not a gene set',
};

function sourceError(v: unknown, inSet: boolean): string {
  if (!isObj(v)) return GS_TEXT.notGeneSet;
  if (v.kind === 'custom') return Object.keys(v).length === 1 ? '' : GS_TEXT.unknownKey(unknownKey(v, ['kind']));
  if (v.kind !== 'gaf') return GS_TEXT.notGeneSet;
  const keys = inSet ? GAF_KEYS : GAF_KEYS.filter((k) => k !== 'term');
  const k = unknownKey(v, keys);
  if (k) return GS_TEXT.unknownKey(k);
  const miss = keys.find((x) => !(x in v));
  if (miss) return GS_TEXT.missingKey(miss);
  if (!text(v, 'gaf', true) || !text(v, 'go_release', true) || !['BP', 'MF', 'CC'].includes(v.namespace as string)) return GS_TEXT.notGeneSet;
  return inSet && !text(v, 'term') ? GS_TEXT.notGeneSet : '';
}

function setError(v: unknown): string {
  if (!isObj(v)) return GS_TEXT.notGeneSet;
  const miss = SET_KEYS.find((k) => !(k in v));
  if (miss) return GS_TEXT.missingKey(miss);
  const k = unknownKey(v, SET_KEYS);
  if (k) return GS_TEXT.unknownKey(k);
  if (!text(v, 'id') || !text(v, 'name') || !text(v, 'component', true) || (v.kind !== 'qc' && v.kind !== 'enrichment')) return GS_TEXT.notGeneSet;
  if (!Array.isArray(v.genes) || !v.genes.every((g) => typeof g === 'string')) return GS_TEXT.notGeneSet;
  return sourceError(v.source, true);
}

/** `sclab.gene_sets.validate`'s rules ('' fine): all six keys of a set (component null when none), a collection's
 *  component optional, unknown keys refused, a set id once per collection. */
export function validateGeneSet(v: unknown): string {
  if (!isObj(v) || !('sets' in v)) return setError(v);
  const miss = COLLECTION_KEYS.find((k) => k !== 'component' && !(k in v));
  if (miss) return GS_TEXT.missingKey(miss);
  const k = unknownKey(v, COLLECTION_KEYS);
  if (k) return GS_TEXT.unknownKey(k);
  if (!text(v, 'id') || !text(v, 'name') || !text(v, 'component', true) || !Array.isArray(v.sets)) return GS_TEXT.notGeneSet;
  const e = sourceError(v.source, false);
  if (e) return e;
  const seen = new Set<string>();
  for (const x of v.sets) {
    const ex = setError(x);
    if (ex) return ex;
    const id = (x as GeneSet).id;
    if (seen.has(id)) return GS_TEXT.setIdTwice(id);
    seen.add(id);
  }
  return '';
}

// ---------------------------------------------------------------- gene lists

/** `parse_gene_list`: split on whitespace, commas, semicolons or newlines, `#` starts a comment to the end of its line;
 *  repeats dropped, the first kept. */
export function parseGeneList(t: string): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const line of String(t ?? '').split(/\r\n|[\n\r\v\f\x1c-\x1e\x85\u2028\u2029]/)) {
    for (const w of line.split('#')[0].split(/[\s,;]+/)) {
      if (!w || seen.has(w)) continue;
      seen.add(w);
      out.push(w);
    }
  }
  return out;
}

/** A version suffix ("ENSG00000141510.17" → "ENSG00000141510"; GENCODE's "….15_PAR_Y" → "…_PAR_Y"), as sclab strips it. */
export const stripVersion = (id: string) => id.replace(/\.\d+(_PAR_Y)?$/, '$1');

/** `match`: the varNames entries a list names (their order), the list's genes naming none (its order). */
export function matchGenes(genes: readonly string[], varNames: readonly string[]): { matched: string[]; unmatched: string[] } {
  const g = new Set(genes.map((x) => stripVersion(String(x))));
  const n = new Set(varNames.map((x) => stripVersion(String(x))));
  return { matched: varNames.map(String).filter((x) => g.has(stripVersion(x))), unmatched: genes.map(String).filter((x) => !n.has(stripVersion(x))) };
}

// ---------------------------------------------------------------- genomes

/** `gtf_gene_ids`: a GTF's every row's gene_id, a GFF3's gene features' ID= (without gene: / gene-); once each, in order. */
export function gtfGeneIds(t: string): string[] {
  const out = new Set<string>();
  for (const l of t.split(/\r?\n/)) {
    if (l.startsWith('##FASTA')) break;
    if (!l || l.startsWith('#')) continue;
    const c = l.split('\t');
    if (c.length < 9) continue;
    if (c[8].split(';', 1)[0].includes('=')) {
      const m = /gene/i.test(c[2]) ? /(?:^|;)\s*ID=([^;]+)/.exec(c[8]) : null;
      if (m) out.add(decodeURIComponent(m[1].trim()).replace(/^gene[:-]/, ''));
      continue;
    }
    const gtf = /gene_id\s+"([^"]+)"/.exec(c[8]);
    if (gtf) out.add(gtf[1]);
  }
  return [...out];
}

/** `assign_summary`: a reference's components' genes among `names` (an extra's genes exactly; any other the first
 *  component whose ID patterns match; a genome without patterns uses its organism's organism-level ones), then the
 *  genes of none. Throws for an unknown reference. */
export function assignSummary(reg: Registry, reference: string, names: readonly string[]): SummaryRow[] {
  const ref = reg.references.find((r) => r.id === reference);
  if (!ref) throw new Error(`Unknown reference id '${reference}'`);
  const extraOf = new Map<string, string>();
  for (const x of ref.extras) for (const g of x.genes) extraOf.set(g, x.id);
  const patterns = (id: string): IdPattern[] => {
    const g = reg.genomes.find((x) => x.id === id);
    if (!g) return [];
    if (g.id_patterns.length) return g.id_patterns;
    return reg.genomes.filter((x) => x.organism_level && x.organism === g.organism).flatMap((x) => x.id_patterns);
  };
  const comps = ref.components.map((c) => ({ id: c.genome, res: patterns(c.genome).map(compilePattern).filter((r): r is RegExp => !!r) }));
  const counts = new Map<string | null, number>([...comps.map((c) => [c.id, 0] as [string, number]), ...ref.extras.map((x) => [x.id, 0] as [string, number]), [null, 0]]);
  for (const n of names) {
    const k = extraOf.get(n) ?? comps.find((c) => c.res.some((re) => re.test(n)))?.id ?? null;
    counts.set(k, (counts.get(k) ?? 0) + 1);
  }
  const genomes = new Set(comps.map((c) => c.id));
  return [...counts].map(([component, n]) => ({ component, kind: component == null ? null : genomes.has(component) ? 'genome' : 'extra', n_genes: n, fraction: names.length ? n / names.length : 0 }));
}

// ---------------------------------------------------------------- GO

interface Term {
  name: string;
  namespace: string;
  parents: string[];
  obsolete: boolean;
  replaced_by: string[];
}

const NS: Record<string, string> = { biological_process: 'BP', molecular_function: 'MF', cellular_component: 'CC' };
const NS_NAME: Record<string, string> = { BP: 'biological process', MF: 'molecular function', CC: 'cellular component' };
const ref = (v: string) => v.split('!')[0].split('{')[0].trim();

export interface Ontology {
  terms: Map<string, Term>;
  alt: Map<string, string>;
  data_version: string | null;
}

/** `read_obo`: [Term] id, name, namespace, alt_id, is_a, relationship part_of, is_obsolete, replaced_by; data-version. */
export function readObo(t: string): Ontology {
  const terms = new Map<string, Term>();
  const alt = new Map<string, string>();
  let version: string | null = null;
  let cur: (Partial<Term> & { id?: string; alts: string[] }) | null = null;
  let header = true;
  const flush = () => {
    if (cur?.id) {
      terms.set(cur.id, { name: cur.name ?? '', namespace: NS[cur.namespace ?? ''] ?? cur.namespace ?? '', parents: cur.parents ?? [], obsolete: !!cur.obsolete, replaced_by: cur.replaced_by ?? [] });
      for (const a of cur.alts) alt.set(a, cur.id);
    }
  };
  for (const raw of t.split(/\r?\n/)) {
    const line = raw.trim();
    if (line.startsWith('[')) {
      flush();
      header = false;
      cur = line === '[Term]' ? { parents: [], replaced_by: [], alts: [] } : null;
      continue;
    }
    const at = line.indexOf(':');
    if (at < 0) continue;
    const key = line.slice(0, at);
    const value = line.slice(at + 1).trim();
    if (header) {
      if (key === 'data-version') version = value;
      continue;
    }
    if (!cur) continue;
    if (key === 'id') cur.id = value;
    else if (key === 'name') cur.name = value;
    else if (key === 'namespace') cur.namespace = value;
    else if (key === 'alt_id') cur.alts.push(value);
    else if (key === 'is_a') cur.parents!.push(ref(value));
    else if (key === 'relationship' && value.startsWith('part_of ')) cur.parents!.push(ref(value.slice(8)));
    else if (key === 'is_obsolete') cur.obsolete = value === 'true';
    else if (key === 'replaced_by') cur.replaced_by!.push(ref(value));
  }
  flush();
  return { terms, alt, data_version: version };
}

function resolve(o: Ontology, term: string): string | null {
  const t = o.alt.get(term) ?? term;
  const e = o.terms.get(t);
  if (!e) return null;
  if (!e.obsolete) return t;
  const r = e.replaced_by.length === 1 ? e.replaced_by[0] : null;
  return r && o.terms.get(r) && !o.terms.get(r)!.obsolete ? r : null;
}

/** `read_gaf` with an ontology: gene (column 2) → GO ids; NOT and ND rows dropped, ids resolved, other namespaces out. */
export function readGaf(t: string, o: Ontology): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>();
  for (const line of t.split(/\r?\n/)) {
    if (line.startsWith('!')) continue;
    const c = line.split('\t');
    if (c.length < 7 || c[6].trim() === 'ND' || c[3].toLowerCase().split('|').includes('not')) continue;
    const term = resolve(o, c[4].trim());
    if (!term || !NS_NAME[o.terms.get(term)!.namespace]) continue;
    const g = c[1].trim();
    if (!out.has(g)) out.set(g, new Set());
    out.get(g)!.add(term);
  }
  return out;
}

/** `go_collections` with the defaults: one collection per namespace (BP, MF, CC). */
export function goCollections(ann: Map<string, Set<string>>, o: Ontology, component: string | null, gafName: string | null): GeneSetCollection[] {
  const ancestors = (t: string, seen = new Set<string>()): Set<string> => {
    for (const p of o.terms.get(t)?.parents ?? []) if (!seen.has(p)) seen.add(p), ancestors(p, seen);
    return seen;
  };
  const byTerm = new Map<string, Set<string>>();
  for (const [g, gos] of ann) {
    const ts = new Set<string>();
    for (const t of gos) {
      const r = resolve(o, t);
      if (r) for (const x of [r, ...ancestors(r)]) ts.add(x);
    }
    for (const t of ts) {
      if (!byTerm.has(t)) byTerm.set(t, new Set());
      byTerm.get(t)!.add(g);
    }
  }
  const roots = new Set([...o.terms].filter(([, e]) => !e.obsolete && !e.parents.length && NS_NAME[e.namespace]).map(([id]) => id));
  return ['BP', 'MF', 'CC'].map((ns) => {
    const source = { kind: 'gaf' as const, gaf: gafName, go_release: o.data_version, namespace: ns as 'BP' | 'MF' | 'CC' };
    const sets: GeneSet[] = [...byTerm]
      .filter(([t, gs]) => o.terms.get(t)?.namespace === ns && !roots.has(t) && gs.size >= 3)
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([t, gs]) => ({ id: t, name: o.terms.get(t)!.name, kind: 'enrichment', component, genes: [...gs].sort(), source: { ...source, term: t } }));
    return { id: gafName ? `go:${ns}:${gafName}` : `go:${ns}`, name: `GO ${NS_NAME[ns]}${gafName ? ` (${gafName})` : ''}`, component, source, sets };
  });
}

export type { GeneSetItem };
