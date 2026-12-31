// The Genomes genes view (specs genomes-gene-table.md): a gene set's, a GO term's or a component's genes as a read-only
// table, and a GO collection's terms. Rows, columns, the three-state sort, the search (Find genes' plain rules), what
// Copy and Download CSV take, and the file names. Pure: no Svelte, no backend (scripts/test-genomes-gene-table-ui.mjs).
import { stripVersion } from './backend/mockGeneSets.ts';
import { searchPlain, type FindTable, type Query } from './geneFind.ts';
import type { GeneIndex } from './references.ts';

// ---------------------------------------------------------------- rows

/** '' a gene of the table (Same); the others as gene-aliases.md names them */
export type GeneStatus = '' | 'unknown' | 'renamed' | 'ambiguous';

export interface GeneRow {
  /** the gene table's ID; an entry not in the table as written */
  id: string;
  name: string;
  desc: string;
  status: GeneStatus;
  /** a renamed entry's current ID ('' otherwise) */
  current: string;
  /** an ambiguous entry's candidates ([] when not recorded) */
  targets: string[];
}

/** A release's alias table (gene-aliases.md; read from Files by the gene-aliases work, not built yet): old ID (versions
 *  stripped) to its current IDs (one: renamed; several: ambiguous). `release` names it in the tooltips. */
export interface AliasTable {
  release: string;
  map: ReadonlyMap<string, readonly string[]>;
}

/** A description without a dataset's " · now <id>" tail (gene-info.md: the table's own text). */
const ownDesc = (s: string) => s.replace(/(?:^| · )now \S+$/, '');

const row = (ix: GeneIndex, i: number): GeneRow => ({ id: ix.ids[i], name: ix.names[i] ?? '', desc: ownDesc(ix.descs?.[i] ?? ''), status: '', current: '', targets: [] });

/** Every row of a gene table, in file order (a component's Genes). */
export function tableRows(ix: GeneIndex): GeneRow[] {
  return ix.ids.map((_, i) => row(ix, i));
}

const lookups = new WeakMap<GeneIndex, { ids: Map<string, number>; names: Map<string, number[]> }>();
function lookup(ix: GeneIndex) {
  let k = lookups.get(ix);
  if (!k) {
    const ids = new Map<string, number>();
    const names = new Map<string, number[]>();
    ix.ids.forEach((id, i) => {
      const s = stripVersion(id);
      if (!ids.has(s)) ids.set(s, i);
    });
    ix.names.forEach((n, i) => {
      if (!n) return;
      const s = stripVersion(n);
      const at = names.get(s);
      if (at) at.push(i);
      else names.set(s, [i]);
    });
    lookups.set(ix, (k = { ids, names }));
  }
  return k;
}

/** A set's entries as rows (the gene set dialog's check: by ID, then by name, versions stripped). An entry naming
 *  several genes (a repeated name) gives one row per gene. Not in the table: renamed or ambiguous by the alias table,
 *  else unknown, as written. No table: every entry as written, no status (nothing to compare with). */
export function resolveRows(entries: readonly string[], ix: GeneIndex | null, aliases: AliasTable | null = null): GeneRow[] {
  if (!ix) return entries.map((id) => ({ id, name: '', desc: '', status: '', current: '', targets: [] }));
  const k = lookup(ix);
  const out: GeneRow[] = [];
  for (const e of entries) {
    const s = stripVersion(e);
    const i = k.ids.get(s);
    if (i !== undefined) {
      out.push(row(ix, i));
      continue;
    }
    const byName = k.names.get(s);
    if (byName) {
      for (const j of byName) out.push(row(ix, j));
      continue;
    }
    const to = aliases?.map.get(s);
    if (to && to.length === 1) {
      const j = k.ids.get(stripVersion(to[0]));
      const cur = j !== undefined ? row(ix, j) : null;
      out.push({ id: e, name: cur?.name ?? '', desc: cur?.desc ?? '', status: 'renamed', current: to[0], targets: [] });
    } else if (to && to.length > 1) out.push({ id: e, name: '', desc: '', status: 'ambiguous', current: '', targets: [...to] });
    else out.push({ id: e, name: '', desc: '', status: 'unknown', current: '', targets: [] });
  }
  return out;
}

/** Which optional columns show: Name and Description when the gene table has them, Status when a row isn't blank,
 *  Current ID with an alias table when a row is renamed. */
export interface GeneCols {
  name: boolean;
  desc: boolean;
  status: boolean;
  current: boolean;
}

export function geneCols(rows: readonly GeneRow[], ix: GeneIndex | null, aliases: AliasTable | null): GeneCols {
  return {
    name: !!ix && ix.names.some(Boolean),
    desc: !!ix?.descs && ix.descs.some(Boolean),
    status: rows.some((r) => r.status),
    current: !!aliases && rows.some((r) => r.status === 'renamed'),
  };
}

/** The count line's tail: renamed, ambiguous, unknown over the whole set (zero parts left out). */
export function statusCounts(rows: readonly GeneRow[]): { renamed: number; ambiguous: number; unknown: number } {
  const c = { renamed: 0, ambiguous: 0, unknown: 0 };
  for (const r of rows) if (r.status) c[r.status]++;
  return c;
}

// ---------------------------------------------------------------- sort

const coll = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });
/** Status ascending: the problem rows first */
const STATUS_RANK: Record<GeneStatus, number> = { unknown: 0, ambiguous: 1, renamed: 2, '': 3 };

export type SortState = { column: string; desc: boolean } | null;

/** The three states: ascending (`firstDesc`: descending) first, then the other way, then none (the set's order). */
export function nextSort(cur: SortState, column: string, firstDesc = false): SortState {
  if (cur?.column !== column) return { column, desc: firstDesc };
  if (cur.desc === firstDesc) return { column, desc: !firstDesc };
  return null;
}

/** `n` positions ordered by `key` (text: case ignored, digits read as numbers; blanks last both ways), ties in their
 *  own order. A number key sorts as numbers. */
export function sortBy(n: number, key: (i: number) => string | number, desc: boolean): number[] {
  const at = Array.from({ length: n }, (_, i) => i);
  const k = at.map(key);
  return at.sort((a, b) => {
    const x = k[a];
    const y = k[b];
    const bx = x === '';
    const by = y === '';
    if (bx || by) return bx === by ? a - b : bx ? 1 : -1;
    const c = typeof x === 'number' && typeof y === 'number' ? x - y : coll.compare(String(x), String(y));
    return (desc ? -c : c) || a - b;
  });
}

/** A genes table's order: the set's order without a sort. */
export function geneOrder(rows: readonly GeneRow[], sort: SortState): number[] {
  if (!sort) return rows.map((_, i) => i);
  const key: Record<string, (r: GeneRow) => string | number> = {
    id: (r) => r.id,
    name: (r) => r.name,
    desc: (r) => r.desc,
    status: (r) => (r.status ? STATUS_RANK[r.status] : ''),
    current: (r) => r.current,
  };
  const f = key[sort.column] ?? key.id;
  return sortBy(rows.length, (i) => f(rows[i]), sort.desc);
}

// ---------------------------------------------------------------- search

/** The searched columns of the rows: ID, name, description (Find genes' table), current ID */
export function findOf(rows: readonly GeneRow[]): { table: FindTable; current: string[] } {
  return { table: { ids: rows.map((r) => r.id), names: rows.map((r) => r.name), descs: rows.map((r) => r.desc) }, current: rows.map((r) => r.current) };
}

const ALL = { id: true, name: true, desc: true };

/** The rows a parsed query leaves (null: no query, all) */
export function searchRows(find: { table: FindTable; current: string[] }, q: Query | null): Set<number> | null {
  return q ? new Set(searchPlain(find.table, q, ALL, [find.current])) : null;
}

// ---------------------------------------------------------------- copy and download

/** Copy's and Download's rows: the selected ones (of those shown) when any, else every row shown; in table order. */
export function scopeOf(shown: readonly number[], selected: ReadonlySet<number>): { rows: number[]; kind: 'all' | 'shown' | 'selected' } {
  const sel = shown.filter((i) => selected.has(i));
  return sel.length ? { rows: sel, kind: 'selected' } : { rows: [...shown], kind: 'shown' };
}

/** Copy names: the names (rows without one left out), how many had none */
export function namesOf(rows: readonly GeneRow[]): { values: string[]; none: number } {
  const values = rows.map((r) => r.name).filter(Boolean);
  return { values, none: rows.length - values.length };
}

/** Copy current IDs: a renamed row's current ID, a row of the table its ID; ambiguous and unknown left out */
export function currentOf(rows: readonly GeneRow[]): { values: string[]; none: number } {
  const values: string[] = [];
  for (const r of rows) {
    if (r.status === 'renamed') values.push(r.current);
    else if (!r.status) values.push(r.id);
  }
  return { values, none: rows.length - values.length };
}

const STATUS_CELL: Record<GeneStatus, string> = { '': 'Same', renamed: 'Renamed', ambiguous: 'Ambiguous', unknown: 'Unknown' };

/** Copy table's and Download CSV's columns (geneCsvCols' names, sclab's read_gene_table reads it back) and rows: the
 *  shown columns only, the status word in every row. */
export function geneTable(rows: readonly GeneRow[], cols: GeneCols): { columns: string[]; rows: string[][] } {
  const columns = ['gene_id'];
  if (cols.name) columns.push('symbol');
  if (cols.current) columns.push('gene_id_current');
  if (cols.status) columns.push('gene_id_status');
  if (cols.desc) columns.push('description');
  return {
    columns,
    rows: rows.map((r) => {
      const out = [r.id];
      if (cols.name) out.push(r.name);
      if (cols.current) out.push(r.current);
      if (cols.status) out.push(STATUS_CELL[r.status]);
      if (cols.desc) out.push(r.desc);
      return out;
    }),
  };
}

/** A file name part: letters, digits and "-" (anything else, spaces and ":" too, becomes "-"). */
export const nameSlug = (s: string): string =>
  s
    .normalize('NFC')
    .replace(/[^\p{L}\p{N}-]+/gu, '-')
    .replace(/-{2,}/g, '-')
    .replace(/^-|-$/g, '');

/** "<reference>_<set>_genes.csv" (a component: its tag; a GO term: its ID) */
export const genesFile = (reference: string, part: string) => `${[nameSlug(reference), nameSlug(part)].filter(Boolean).join('_')}_genes.csv`;
/** a GO collection's terms (invented: the spec names the gene files only) */
export const termsFile = (reference: string, collection: string) => `${[nameSlug(reference), nameSlug(collection)].filter(Boolean).join('_')}_terms.csv`;
export const pairsFile = (reference: string, collection: string) => `${[nameSlug(reference), nameSlug(collection)].filter(Boolean).join('_')}_term_genes.csv`;

// ---------------------------------------------------------------- GO terms

export interface TermRow {
  id: string;
  name: string;
  genes: readonly string[];
}

/** Terms: A to Z by name without a sort; Genes high to low first. */
export function termOrder(terms: readonly TermRow[], sort: SortState): number[] {
  const s = sort ?? { column: 'term', desc: false };
  const key: Record<string, (t: TermRow) => string | number> = { term: (t) => t.name, id: (t) => t.id, genes: (t) => t.genes.length };
  const f = key[s.column] ?? key.term;
  return sortBy(terms.length, (i) => f(terms[i]), s.desc);
}

export function termFind(terms: readonly TermRow[]): { table: FindTable; current: string[] } {
  return { table: { ids: terms.map((t) => t.id), names: terms.map((t) => t.name) }, current: [] };
}

/** Copy table / Download CSV of terms */
export function termTable(terms: readonly TermRow[]): { columns: string[]; rows: (string | number)[][] } {
  return { columns: ['term_id', 'term', 'n_genes'], rows: terms.map((t) => [t.id, t.name, t.genes.length]) };
}

/** Download term × gene: one row per pair, each term's genes resolved as its genes view resolves them */
export function pairTable(terms: readonly TermRow[], ix: GeneIndex | null): { columns: string[]; rows: string[][] } {
  const rows: string[][] = [];
  for (const t of terms) for (const g of resolveRows(t.genes, ix)) rows.push([t.id, t.name, g.id, g.name]);
  return { columns: ['term_id', 'term', 'gene_id', 'symbol'], rows };
}
