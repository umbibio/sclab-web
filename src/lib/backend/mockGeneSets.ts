// The mock backend's mirrors of sclab's reference and gene set functions (sclab 0.5.0.dev99; the real ones run in
// Python: sclab_web/genomes.py): `sclab.gene_sets` validate, parse_gene_list, match, read_obo + read_gaf +
// go_collections (the lab's defaults: column 2 ids, NOT and ND rows dropped, alt_id to primary, obsolete to its single
// replaced_by, is_a + part_of propagation, at least 3 genes, roots removed), `sclab.genomes` gtf_gene_ids,
// assign_summary and gene_table_sha, and Gene Set Scores' gene tables recorded by reference ({source, n, sha}) and the
// replay's refusal of one without a source; gene ids compared and hashed without an id prefix (gene:, rna-, …: geneIds.ts),
// as sclab dev98, a table's columns picked as dev99 does (pickColumn). Pure: the mock passes texts, its registry and its
// genes (scripts/test-references.mjs).
import { compilePattern, type IdPattern, type Registry } from '../genomes.ts';
import { pickColumn, stripIdPrefix, TABLE_ID_COLUMNS, TABLE_NAME_COLUMNS } from '../geneIds.ts';
import type { GeneSet, GeneSetCollection, GeneSetItem, SummaryRow } from '../references.ts';
import { Sha256 } from '../storage/sha256.ts';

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

/** `gtf_gene_ids`: a GTF's every row's gene_id, a GFF3's gene-level features' ID= (gene, pseudogene, *_gene), else any
 *  feature's gene_id=; once each, in order, without an id prefix (gene:, gene-, transcript:, rna-, …; sclab dev98). */
export function gtfGeneIds(t: string): string[] {
  const out = new Set<string>();
  const isGene = (type: string) => type === 'gene' || type === 'pseudogene' || type.endsWith('_gene');
  const attr = (attrs: string, key: string) => {
    for (const item of attrs.split(';')) {
      const at = item.indexOf('=');
      if (at > 0 && item.slice(0, at).trim() === key) return item.slice(at + 1).trim();
    }
    return '';
  };
  const decode = (v: string) => {
    try {
      return decodeURIComponent(v);
    } catch {
      return v;
    }
  };
  for (const l of t.split(/\r?\n/)) {
    if (l.startsWith('##FASTA')) break;
    if (!l || l.startsWith('#')) continue;
    const c = l.split('\t');
    if (c.length < 9) continue;
    if (c[8].split(';', 1)[0].includes('=')) {
      const id = (isGene(c[2]) && attr(c[8], 'ID')) || attr(c[8], 'gene_id');
      if (id) out.add(stripIdPrefix(decode(id)));
      continue;
    }
    const gtf = /gene_id\s+"([^"]+)"/.exec(c[8]);
    if (gtf) out.add(stripIdPrefix(gtf[1]));
  }
  return [...out];
}

/** `assign_summary`: a reference's components' genes among `names` (an extra's genes exactly; any other the first
 *  component whose ID patterns match; a genome without patterns uses its organism's organism-level ones), then the
 *  genes of none. Throws for an unknown reference. */
/** A component's gene table as assign_components takes it: gene ids (or names), or `{column: values}` with an id column
 *  (gene_id, id, ID, Gene stable ID: the first found) and / or a name column (gene_name, name, symbol, Name, gene_symbol,
 *  Gene name), headers compared as sclab dev99 does (pickColumn: as written, else ignoring case, spaces and underscores). */
export type GeneTableWire = readonly string[] | Record<string, readonly (string | null)[]>;

const unversioned = (id: string) => id.replace(/\.\d+(_PAR_Y)?$/, '$1');

const noColumns = (cols: readonly string[]) =>
  `A gene table needs a gene id column (one of ${JSON.stringify(TABLE_ID_COLUMNS)}) or a name column (one of ${JSON.stringify(TABLE_NAME_COLUMNS)}; case, spaces and underscores ignored); got ${JSON.stringify(cols)}`;

/** A gene table's keys (ids without an id prefix, and names; versions stripped) and its size (rows, or entries). */
function tableKeys(t: GeneTableWire): { keys: Set<string>; size: number } {
  if (Array.isArray(t)) {
    const v = (t as readonly string[]).filter((x) => x != null).map(String);
    return { keys: new Set(v.map((x) => unversioned(stripIdPrefix(x)))), size: v.length };
  }
  const cols = Object.keys(t);
  const [idCol, nameCol] = [TABLE_ID_COLUMNS, TABLE_NAME_COLUMNS].map((names) => pickColumn(cols, names));
  if (!idCol && !nameCol) throw new Error(noColumns(cols));
  const rec = t as Record<string, readonly (string | null)[]>;
  const keys = new Set<string>();
  if (idCol) for (const x of rec[idCol]) if (x != null) keys.add(unversioned(stripIdPrefix(String(x))));
  if (nameCol) for (const x of rec[nameCol]) if (x != null) keys.add(unversioned(String(x)));
  return { keys, size: rec[(idCol ?? nameCol)!].length };
}

/** sclab's gene_table_sha: "sha256:<hex>" of a table's id and name columns (the first found of each; a list: its ids),
 *  each row its values tab-joined (null as "", ids without an id prefix: sclab dev98), the rows sorted (by code point,
 *  as Python sorts str) and newline-joined. */
export function geneTableSha(t: GeneTableWire): string {
  let cols: (readonly (string | null)[])[];
  let ids = true;
  if (Array.isArray(t)) cols = [t as readonly string[]];
  else {
    const rec = t as Record<string, readonly (string | null)[]>;
    const names = Object.keys(rec);
    const picked = [TABLE_ID_COLUMNS, TABLE_NAME_COLUMNS].map((ns) => pickColumn(names, ns)).filter((c): c is string => !!c);
    if (!picked.length) throw new Error(noColumns(names));
    ids = pickColumn(names, TABLE_ID_COLUMNS) === picked[0];
    cols = picked.map((c) => rec[c]);
  }
  const cell = (v: string | null | undefined, j: number) => (v == null ? '' : j === 0 && ids ? stripIdPrefix(String(v)) : String(v));
  const rows = cols[0].map((_, i) => cols.map((c, j) => cell(c[i], j)).join('\t'));
  const cp = (x: string) => Array.from(x, (ch) => ch.codePointAt(0)!);
  rows.sort((a, b) => {
    const x = cp(a);
    const y = cp(b);
    for (let i = 0; i < Math.min(x.length, y.length); i++) if (x[i] !== y[i]) return x[i] - y[i];
    return x.length - y.length;
  });
  return `sha256:${new Sha256().update(new TextEncoder().encode(rows.join('\n'))).hex()}`;
}

/** A gene table as Gene Set Scores records it (sclab dev97+): {source, n, sha}. */
export interface GeneTableRef {
  source: string | null;
  n: number;
  sha: string;
}
const isRef = (t: unknown): t is GeneTableRef => isObj(t) && Object.keys(t).sort().join(',') === 'n,sha,source';

/** Gene Set Scores' recorded `gene_tables` (sclab dev97+): each table by reference, its source `sources[component]`
 *  (gene_table_sources), else the table of the component's annotation in `registry`, else null; a reference as it is.
 *  `gene_table_sources` itself is not recorded, nor dev99's `gene_table_source_mismatch`. The mock reads no file: a
 *  source is taken to hold the table (sclab dev98+ reads it first and refuses the run when it doesn't; the app's backend
 *  sends only those that do: genomes.table_sources, sclab's source_holds). */
export function recordTables(params: Record<string, unknown>): Record<string, unknown> {
  const { gene_table_sources: given, gene_table_source_mismatch: _mismatch, ...out } = params;
  void _mismatch;
  const tables = params.gene_tables;
  if (!isObj(tables)) return out;
  const sources = isObj(given) ? (given as Record<string, unknown>) : {};
  const reg = isObj(params.registry) ? (params.registry as { annotations?: Record<string, unknown>[]; references?: Record<string, unknown>[] }) : null;
  const ref = reg?.references?.find((r) => r.id === params.reference) as { components?: { genome: string; annotation: string | null }[] } | undefined;
  const known = (g: string) => {
    const ann = ref?.components?.find((c) => c.genome === g)?.annotation;
    const t = ann ? reg?.annotations?.find((a) => a.id === ann)?.table : null;
    return typeof t === 'string' && t ? t : null;
  };
  out.gene_tables = Object.fromEntries(
    Object.entries(tables).map(([g, t]) => {
      if (t == null || typeof t === 'string' || isRef(t)) return [g, t];
      const w = t as GeneTableWire;
      const n = Array.isArray(w) ? w.length : (Object.values(w)[0]?.length ?? 0);
      const src = typeof sources[g] === 'string' && sources[g] ? (sources[g] as string) : known(g);
      return [g, { source: src, n, sha: geneTableSha(w) } satisfies GeneTableRef];
    }),
  );
  return out;
}

/** A replay's check of a Gene Set Scores entry (sclab dev97 file_problem): a table recorded without its source can't be
 *  read again (sclab's reason); '' fine. The mock reads no file: a source is taken as readable. */
export function tableProblem(params: Record<string, unknown> | null | undefined): string {
  const tables = params?.gene_tables;
  if (!isObj(tables)) return '';
  for (const [g, t] of Object.entries(tables)) {
    if (isRef(t) && !t.source)
      return `The gene table of '${g}' (${t.n} rows, ${t.sha}) was recorded without its source: run the step again with the table in 'gene_tables' (and its file in 'gene_table_sources' to record it)`;
  }
  return '';
}

/** sclab's assign_summary (dev96; dev98 ids without an id prefix): an extra's genes exactly; else the first component
 *  (reference order) that has the gene: by its gene table (`gene_tables`: ids or names, versions stripped on both sides,
 *  a gene also without its id prefix, the table's ids always) when given, else by its ID
 *  patterns (searched, no stripping; a named assembly uses its organism-level genomes' patterns). Rows carry `method`
 *  ("table" | "pattern" | "list"; null for the genes of none), `n_table` and `ambiguous` (a component's genes another
 *  component's table also has). */
export function assignSummary(reg: Registry, reference: string, names: readonly string[], geneTables: Record<string, GeneTableWire | null> | null = null): SummaryRow[] {
  const ref = reg.references.find((r) => r.id === reference);
  if (!ref) throw new Error(`Unknown reference id '${reference}'`);
  const genomeIds = ref.components.map((c) => c.genome);
  const tables = Object.fromEntries(Object.entries(geneTables ?? {}).filter(([, v]) => v != null)) as Record<string, GeneTableWire>;
  const unknown = Object.keys(tables).filter((g) => !genomeIds.includes(g)).sort();
  if (unknown.length) throw new Error(`gene_tables: ${JSON.stringify(unknown)} are not component genomes of reference '${reference}'`);
  const extraOf = new Map<string, string>();
  for (const x of ref.extras) for (const g of x.genes) extraOf.set(g, x.id);
  const patterns = (id: string): IdPattern[] => {
    const g = reg.genomes.find((x) => x.id === id);
    if (!g) return [];
    if (g.id_patterns.length) return g.id_patterns;
    return reg.genomes.filter((x) => x.organism_level && x.organism === g.organism).flatMap((x) => x.id_patterns);
  };
  const res = genomeIds.filter((g) => !(g in tables)).flatMap((g) => patterns(g).map((p) => ({ g, re: compilePattern(p) })).filter((x): x is { g: string; re: RegExp } => !!x.re));
  const keys = Object.fromEntries(Object.entries(tables).map(([g, t]) => [g, tableKeys(t)]));
  const counts = new Map<string | null, number>([...genomeIds.map((g) => [g, 0] as [string, number]), ...ref.extras.map((x) => [x.id, 0] as [string, number]), [null, 0]]);
  const ambiguous = new Map<string, number>();
  for (const n of names) {
    let k: string | null = extraOf.get(n) ?? null;
    if (k == null) {
      const winner = res.find((x) => x.re.test(n))?.g ?? null;
      const g = unversioned(n);
      const bare = stripIdPrefix(g); // gene:ENSG… is in a table of ENSG…
      const hits = genomeIds.filter((id) => (id in tables ? keys[id].keys.has(g) || keys[id].keys.has(bare) : id === winner));
      k = hits[0] ?? null;
      if (k != null && hits.filter((id) => id in tables).length > 1) ambiguous.set(k, (ambiguous.get(k) ?? 0) + 1);
    }
    counts.set(k, (counts.get(k) ?? 0) + 1);
  }
  const genomes = new Set(genomeIds);
  return [...counts].map(([component, n]) => {
    const kind = component == null ? null : genomes.has(component) ? ('genome' as const) : ('extra' as const);
    const method = component == null ? null : kind === 'extra' ? ('list' as const) : component in tables ? ('table' as const) : ('pattern' as const);
    return { component, kind, n_genes: n, fraction: names.length ? n / names.length : 0, method, n_table: component != null && component in tables ? keys[component].size : null, ambiguous: component == null ? 0 : (ambiguous.get(component) ?? 0) };
  });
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

/** Whether a gene table has a gene (its id or name; versions and id prefixes stripped, as sclab's assign_components). */
export function tableHas(t: GeneTableWire): (name: string) => boolean {
  const { keys } = tableKeys(t);
  return (n) => keys.has(unversioned(stripIdPrefix(n))) || keys.has(unversioned(n));
}
