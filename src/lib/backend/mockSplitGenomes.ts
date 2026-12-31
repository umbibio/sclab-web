// The mock's Split genomes (docs/contracts/split-genomes.md): sclab dev120's detect_prefixes and its step split_genomes
// in their shapes (the detection's rules are simpler), and the URL's synthetic gene IDs with prefixes. Pure: the mock
// passes its var frame and the registry.
import { compilePattern, findGenome, type Registry, type ResolvedGenome } from '../genomes';
import { EXTRA, EXTRA_FLAG_COL, GENE_ID_COL, GENE_NAME_COL, GENOME_COL, resolveGenome, stripPrefix, type PrefixRow, type SplitParams, type SplitTarget } from '../splitGenomes';
import type { VarFrame } from './mockGeneAliases';
import type { MockPrefixes } from './mockGeneSwitch';

/** symbol stems that look like a prefix ("MT-CO1"): never one */
const STEMS = /^(MT|RPS|RPL|HLA|mt|MRPS|MRPL|TRAV|TRBV|IGHV|IGKV|IGLV)[-_]$/;
/** a common prefix no genome explains: at least this many genes and this share */
const COMMON_MIN = 20;
const COMMON_SHARE = 0.05;
/** sclab's NAME_COLUMNS: split_genomes writes no gene_name over one */
const NAME_COLUMNS = [GENE_NAME_COL, 'symbol', 'gene_symbols', 'Name', 'feature_name'];

interface Pattern {
  re: RegExp;
  genome: ResolvedGenome;
}

const patternsOf = (reg: Registry): Pattern[] => reg.genomes.flatMap((g) => (g.id_patterns ?? []).flatMap((p) => ((re) => (re ? [{ re, genome: g }] : []))(compilePattern(p))));

const patternAt = (patterns: readonly Pattern[], id: string, at: number) => patterns.find((p) => p.re.exec(id)?.index === at) ?? null;

const mode = (xs: (string | null)[]): string | null => {
  const k = new Map<string, number>();
  for (const x of xs) if (x) k.set(x, (k.get(x) ?? 0) + 1);
  return [...k].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
};

/** A gene's prefix by the genome column: its value plus the underscores (or the hyphen) after it; '' else. */
function columnPrefix(id: string, value: string | null | undefined): string {
  if (!value || !id.startsWith(value)) return '';
  const run = /^(_+|-)/.exec(id.slice(value.length))?.[1];
  return run ? value + run : '';
}

/** The prefix rows of `ids` (sclab.genomes.detect_prefixes): by gene count, then one for the genes without a prefix
 *  (the only row when there is nothing to split; [] for no genes). `column`: the file's `genome` column;
 *  `reference`: the dataset's reference's genome ids. */
export function detectPrefixes(ids: readonly string[], reg: Registry, column: readonly (string | null)[] | null = null, reference: readonly string[] = []): PrefixRow[] {
  const patterns = patternsOf(reg);
  const groups = new Map<string, number[]>();
  const add = (p: string, i: number) => {
    const g = groups.get(p);
    if (g) g.push(i);
    else groups.set(p, [i]);
  };
  ids.forEach((id, i) => add(column ? columnPrefix(id, column[i]) : patternAt(patterns, id, 0) ? '' : (/^([A-Za-z0-9]+(?:___|_|-))./.exec(id)?.[1] ?? ''), i));
  const item = (prefix: string, genome: string | null, at: readonly number[], how: PrefixRow['how']): PrefixRow => ({
    prefix,
    genome,
    n: at.length,
    examples: at.slice(0, 3).map((i) => ids[i]),
    how,
    needs_split: prefix !== '',
    column: how === 'genome column' ? 'genome' : null,
  });
  const rows: PrefixRow[] = [];
  const bare: number[] = [...(groups.get('') ?? [])];
  for (const [prefix, at] of groups) {
    if (!prefix) continue;
    if (column) {
      rows.push(item(prefix, findGenome(reg, column[at[0]]!)?.id ?? null, at, 'genome column'));
      continue;
    }
    const named = findGenome(reg, prefix.replace(/[-_]+$/, ''));
    const hit = at.map((i) => patternAt(patterns, ids[i], prefix.length)).find((x) => !!x) ?? null;
    if (STEMS.test(prefix) || (!hit && !named && (at.length < COMMON_MIN || at.length < ids.length * COMMON_SHARE))) {
      bare.push(...at);
      continue;
    }
    // the genome of the ID pattern (an Ensembl ID names only the species), else the reference's of that species
    const assembly = hit?.genome.organism_level ? reg.genomes.find((g) => g.organism === hit.genome.organism && reference.includes(g.id))?.id : undefined;
    rows.push(item(prefix, hit ? (assembly ?? hit.genome.id) : null, at, hit ? 'id pattern' : 'common prefix'));
  }
  rows.sort((a, b) => b.n - a.n);
  if (bare.length) rows.push(item('', null, bare.sort((a, b) => a - b), 'none'));
  return rows;
}

const colOf = (v: VarFrame, name: string) => v.cols.find((c) => c.name === name);
const text = (x: unknown) => (x == null ? null : String(x));

/** A gene's prefix among a run's prefixes: by the genome column, else the longest it starts with, else '' if listed. */
function prefixOf(id: string, i: number, prefixes: Record<string, unknown>, column: readonly unknown[] | undefined): string | null {
  const own = column ? columnPrefix(id, text(column[i])) : (Object.keys(prefixes).filter(Boolean).sort((a, b) => b.length - a.length).find((x) => id.startsWith(x)) ?? '');
  return own in prefixes ? own : null;
}

/** The genes the earlier split (`before`: its recorded params) made extra: a prefix it mapped to "extra" and no
 *  gene_extra_flag (which sclab-reads sets on the file's extras; a split never writes it). */
function splitExtras(v: VarFrame, before: Record<string, unknown> | null): boolean[] {
  const prefixes = (before?.prefixes ?? {}) as Record<string, unknown>;
  const column = before?.genome_column ? colOf(v, String(before.genome_column))?.values : undefined;
  const flag = colOf(v, EXTRA_FLAG_COL)?.values;
  return v.index.map((id, i) => {
    const key = prefixOf(id, i, prefixes, column);
    return key !== null && prefixes[key] === EXTRA && flag?.[i] == null;
  });
}

/** What the split does about a name column (sclab's summary `name_column`): "gene_name", it writes it; "kept existing
 *  <column>". A gene_name an earlier split wrote (`before`: its recorded params) is its own, not the file's. */
export function nameColumn(v: VarFrame, before: Record<string, unknown> | null = null): string {
  const mine = Array.isArray(before?.added) && before.added.includes(GENE_NAME_COL);
  const kept = NAME_COLUMNS.find((c) => !(mine && c === GENE_NAME_COL) && colOf(v, c));
  return kept ? `kept existing ${kept}` : GENE_NAME_COL;
}

/** The step (sclab split_genomes): var gene_id (the ID without its prefix, for a gene given a genome or "extra"; whole
 *  otherwise) and the categorical gene_genome. A file's extra gene keeps its tag and ID; one the earlier split
 *  (`before`) made follows the new mapping. The recorded params with what the run records: prefixes as {genome, code},
 *  rows, counts, n_unmapped, n_extra, duplicates. */
export function splitRun(v: VarFrame, p: SplitParams | (Omit<SplitParams, 'prefixes'> & { prefixes: Record<string, SplitTarget> }), reg: Registry, before: Record<string, unknown> | null = null): Record<string, unknown> {
  const tagsBefore = colOf(v, GENOME_COL)?.values;
  const idsBefore = colOf(v, GENE_ID_COL)?.values;
  if ((tagsBefore || idsBefore) && p.on_conflict !== 'replace') throw new Error(`adata.var already has '${tagsBefore ? GENOME_COL : GENE_ID_COL}': pass on_conflict='replace'`);
  const targets: Record<string, { genome: string | null; code: string } | typeof EXTRA | null> = Object.fromEntries(
    Object.entries((p.prefixes ?? {}) as Record<string, SplitTarget>).map(([k, t]) => {
      if (t === null || t === EXTRA) return [k, t];
      return [k, typeof t === 'string' ? { genome: resolveGenome(reg, t)?.id ?? null, code: t } : { genome: t.genome ?? null, code: t.code! }];
    }),
  );
  const order = Object.keys(targets).filter(Boolean).sort((a, b) => b.length - a.length);
  const column = p.genome_column ? colOf(v, p.genome_column)?.values : undefined;
  if (p.genome_column && !column) throw new Error(`genome_column: adata.var has no column '${p.genome_column}'`);
  const n: Record<string, number> = Object.fromEntries(Object.keys(targets).map((k) => [k, 0]));
  const ids: string[] = [];
  const tags: (string | null)[] = [];
  const replaced = splitExtras(v, before);
  v.index.forEach((id, i) => {
    const key = prefixOf(id, i, targets, column);
    const target = key === null ? null : targets[key];
    if (key !== null) n[key]++;
    const kept = tagsBefore?.[i] === EXTRA && !replaced[i];
    ids.push(kept && idsBefore ? String(idsBefore[i]) : target ? id.slice(key!.length) : id);
    tags.push(kept ? EXTRA : target === null ? null : target === EXTRA ? EXTRA : target.code);
  });
  const codes = [...new Set([...Object.values(targets).flatMap((t) => (t === null ? [] : [t === EXTRA ? EXTRA : t.code])), ...(tags.includes(EXTRA) ? [EXTRA] : [])])];
  const counts = Object.fromEntries(codes.map((c) => [c, tags.filter((t) => t === c).length]));
  // genes whose ID repeats
  const times = new Map<string, number>();
  for (const id of ids) times.set(id, (times.get(id) ?? 0) + 1);
  const repeated = ids.filter((id) => times.get(id)! > 1);
  // the prefix-free name column: each name without its mapped prefix (an extra too), not over a name column
  const names =
    p.name_column && nameColumn(v, before) === GENE_NAME_COL
      ? v.index.map((id, i) => {
          const key = prefixOf(id, i, targets, column);
          return key !== null && targets[key] ? stripPrefix(id, key) : id;
        })
      : null;
  v.cols = v.cols.filter((c) => c.name !== GENE_ID_COL && c.name !== GENOME_COL && !(names && c.name === GENE_NAME_COL));
  v.cols.push({ name: GENE_ID_COL, kind: 'text', dtype: 'object', values: ids });
  v.cols.push({ name: GENOME_COL, kind: 'categorical', dtype: 'category', values: tags });
  if (names) v.cols.push({ name: GENE_NAME_COL, kind: 'text', dtype: 'object', values: names });
  const { registry: _registry, ...kept } = p;
  return {
    ...kept,
    genome_column: p.genome_column ?? null,
    prefixes: targets,
    rows: Object.entries(targets).map(([prefix, target]) => ({ prefix, target, n: n[prefix] })),
    counts,
    n_unmapped: tags.filter((t) => t === null).length,
    n_extra: tags.filter((t) => t === EXTRA).length,
    duplicates: { n: repeated.length, examples: [...new Set(repeated)].slice(0, 5) },
    added: [GENE_ID_COL, GENOME_COL, ...(names ? [GENE_NAME_COL] : [])],
  };
}

// ---------------------------------------------------------------- the URL's synthetic genes (prefixes=…)

const ensg = (i: number) => `ENSG9${String(i).padStart(10, '0')}`;
const ensmusg = (i: number) => `ENSMUSG9${String(i).padStart(10, '0')}`;
const pf = (i: number) => `PF3D7_${String(100000 + i * 100).padStart(7, '0')}`;

export interface PrefixGenes {
  index: string[];
  /** var columns the file has */
  columns: { name: string; values: (string | null)[] }[];
}

/** Made-up genes of a layout (mockGeneSwitch.ts `prefixes=`), `n` of them. */
export function prefixGenes(kind: MockPrefixes, n: number): PrefixGenes {
  const half = Math.floor(n / 2);
  const tail = Math.floor(n / 11);
  const range = <T>(k: number, f: (i: number) => T) => Array.from({ length: Math.max(0, k) }, (_, i) => f(i));
  const host = n - tail - 2;
  const two = () => [...range(host, (i) => `GRCh38_${ensg(i)}`), ...range(tail, (i) => `Pf_${pf(i)}`), 'YFP', 'tdTomato'];
  switch (kind) {
    case 'two':
      return { index: two(), columns: [] };
    case 'barnyard':
      return {
        index: [...range(half, (i) => `hg99_${ensg(i)}`), ...range(n - half, (i) => `mmu_custom___${ensmusg(i)}`)],
        columns: [{ name: 'genome', values: [...range(half, () => 'hg99'), ...range(n - half, () => 'mmu_custom')] }],
      };
    case 'one':
      return { index: range(n, (i) => `Hs-${ensg(i)}`), columns: [] };
    case 'none':
      return { index: range(n, ensg), columns: [] };
    case 'unassigned':
      return { index: [...range(host, (i) => `GRCh38_${ensg(i)}`), ...range(tail, (i) => `zz1_GENE${i}`), 'YFP', 'tdTomato'], columns: [] };
    case 'same':
      return { index: [...range(n - half, (i) => `GRCh38_${ensg(i)}`), ...range(half, (i) => `hg38_${ensg(n - half + i)}`)], columns: [] };
    case 'repeat':
      // 106 IDs under both: 212 genes whose ID repeats
      return { index: [...range(n - 106, (i) => `GRCh38_${ensg(i)}`), ...range(106, (i) => `hg38_${ensg(i)}`)], columns: [] };
    case 'ownid':
      return { index: two(), columns: [{ name: GENE_ID_COL, values: range(n, (i) => `file-${i}`) }] };
    case 'reads': {
      const ids = [...range(host, ensg), ...range(tail, pf), 'YFP', 'tdTomato'];
      return {
        index: ids,
        columns: [
          { name: GENE_ID_COL, values: ids },
          { name: GENOME_COL, values: [...range(host, () => 'Homo_sapiens.GRCh38'), ...range(tail, () => 'Pfalciparum3D7'), EXTRA, EXTRA] },
          // sclab-reads flags its extra sequences
          { name: EXTRA_FLAG_COL, values: [...range(host + tail, () => null), 'marker', 'marker'] },
        ],
      };
    }
  }
}
