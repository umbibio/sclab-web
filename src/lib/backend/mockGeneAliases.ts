// The mock's gene aliases (specs gene-aliases.md; sclab 0.5.0.dev113's attach_gene_info with `aliases` and `genes`,
// sclab_web.gene_info's sniff / genomes / check): a file's role from its content, an alias table read (VEuPathDB's
// _GeneAliases.txt: a current id, then its past ids; the long form: alias, gene_id, kind, source), the ids resolved
// (same, renamed, ambiguous, unknown), the run limited to a boolean var column, its provenance. Small and synthetic.
import type { GeneInfoSniff, GenomeRule } from './protocol';
import { compilePattern, type IdPattern, type Registry } from '../genomes';
import { tableHas, type GeneTableWire } from './mockGeneSets';
import { stemParts } from '../state/geneInfoRecords';
import { parseAttributes } from './mockGeneInfo';

type IdStatus = 'same' | 'renamed' | 'ambiguous' | 'unknown';
const STATUSES: IdStatus[] = ['same', 'renamed', 'ambiguous', 'unknown'];

/** Bytes as text, gunzipped when they are gzip. */
export async function blobText(b: Blob): Promise<string> {
  const head = new Uint8Array(await b.slice(0, 2).arrayBuffer());
  if (head[0] === 0x1f && head[1] === 0x8b) return await new Response(b.stream().pipeThrough(new DecompressionStream('gzip'))).text();
  return await b.text();
}

const lines = (text: string) => text.replace(/^\ufeff/, '').split(/\r?\n/).filter((l) => l.trim());
const base = (p: string) => p.split('/').pop() ?? p;

const isGff = (text: string) => {
  for (const l of lines(text)) {
    if (l.startsWith('##gff-version')) return true;
    if (l.startsWith('#')) continue;
    const c = l.split('\t');
    return c.length >= 9 && (c[8].includes('=') || c[8].includes('"'));
  }
  return false;
};

/** "long", "veupathdb" or null (not an alias table) */
function aliasFormat(name: string, text: string): 'long' | 'veupathdb' | null {
  const first = lines(text)[0] ?? '';
  const cols = first.split('\t');
  if (cols.includes('alias') && cols.includes('gene_id')) return 'long';
  if (/_GeneAliases\.txt(\.gz)?$/i.test(name)) return 'veupathdb';
  return null;
}

/** An alias table: old id → current ids; `n` its rows; the old ids (kind old_id; VEuPathDB: every alias) */
export interface Aliases {
  map: Map<string, string[]>;
  n: number;
  old: Set<string>;
  release: string;
  genome: string;
}

export function readAliases(name: string, text: string): Aliases {
  // as sclab's read_gene_aliases (format auto): long with a header, else VEuPathDB's, whatever the name
  const fmt = aliasFormat(name, text) ?? 'veupathdb';
  const map = new Map<string, string[]>();
  const old = new Set<string>();
  let n = 0;
  const add = (alias: string, id: string) => {
    const got = map.get(alias) ?? [];
    if (!got.includes(id)) got.push(id);
    map.set(alias, got);
    n++;
  };
  const ls = lines(text);
  if (fmt === 'long') {
    const h = ls[0].split('\t');
    const [ai, gi, ki] = [h.indexOf('alias'), h.indexOf('gene_id'), h.indexOf('kind')];
    for (const l of ls.slice(1)) {
      const c = l.split('\t');
      if (!c[ai] || !c[gi]) continue;
      add(c[ai], c[gi]);
      if (ki < 0 || c[ki] === 'old_id') old.add(c[ai]);
    }
  } else {
    for (const l of ls) {
      const [id, ...rest] = l.split('\t').map((x) => x.trim());
      for (const a of rest) if (a) (add(a, id), old.add(a));
    }
  }
  const stem = stemParts(name);
  return { map, n, old, release: stem?.release ?? '', genome: stem?.genome ?? '' };
}

/** Gene info as a table: gene_id first. A GFF / GTF: its gene features (symbol, biotype, description); a table: its
 *  columns, the id column `idColumn` (else gene_id, ID, the first). */
export function readGeneInfo(name: string, text: string, idColumn: string | null = null): { idc: string; columns: string[]; rows: Map<string, Record<string, string>> } {
  const rows = new Map<string, Record<string, string>>();
  if (isGff(text) || /\.(gff3?|gtf)(\.gz)?$/i.test(name)) {
    for (const l of lines(text)) {
      if (l.startsWith('#')) continue;
      const c = l.split('\t');
      if (c.length < 9 || !/gene$/i.test(c[2])) continue;
      const gff3 = c[8].includes('=');
      const a = parseAttributes(c[8], gff3);
      const id = (a.ID ?? a.gene_id ?? '').replace(/^gene[:-]/, '');
      if (!id || rows.has(id)) continue;
      const dec = (s: string | undefined) => (s ? decodeURIComponent(s.replace(/\+/g, ' ')) : '');
      rows.set(id, { gene_id: id, symbol: dec(a.Name ?? a.gene_name), biotype: dec(a.biotype ?? a.gene_biotype ?? (c[2] === 'gene' ? '' : c[2].replace(/_gene$/, ''))), description: dec(a.description) });
    }
    if (!rows.size) throw new Error('No features · is it a GFF or GTF file?');
    return { idc: 'gene_id', columns: ['symbol', 'biotype', 'description'], rows };
  }
  const ls = lines(text);
  const sep = /\.csv(\.gz)?$/i.test(name) ? ',' : '\t';
  const h = (ls[0] ?? '').split(sep).map((x) => x.trim());
  // a gene table's id column, else (a table of other columns: its ID column is picked in the panel) the first
  const idc = idColumn && h.includes(idColumn) ? idColumn : (['gene_id', 'ID', 'id', 'Gene stable ID'].find((c) => h.includes(c)) ?? h[0]);
  if (!idc || h.length < 2 || ls.length < 2) throw new Error('not gene info');
  const j = h.indexOf(idc);
  for (const l of ls.slice(1)) {
    const c = l.split(sep).map((x) => x.trim());
    if (!c[j] || rows.has(c[j])) continue;
    rows.set(c[j], Object.fromEntries(h.map((k, i) => [k, c[i] ?? ''])));
  }
  return { idc, columns: h.filter((c) => c !== idc), rows };
}

/** gene_info.sniff */
export function sniff(name: string, text: string): GeneInfoSniff {
  const stem = stemParts(name);
  const out: GeneInfoSniff = { role: null, format: null, n: null, source: stem?.source ?? '', release: stem?.release ?? '', genome: stem?.genome ?? '', error: null };
  try {
    const fmt = aliasFormat(name, text);
    if (fmt) {
      const a = readAliases(name, text);
      if (!a.old.size && !a.map.size) throw new Error('no aliases');
      return { ...out, role: 'aliases', format: fmt, n: (a.old.size ? a.old : new Set(a.map.keys())).size };
    }
    const g = readGeneInfo(name, text);
    return { ...out, role: 'gene_info', format: isGff(text) || /\.(gff3?|gtf)(\.gz)?$/i.test(name) ? 'gff' : 'table', n: g.rows.size };
  } catch {
    return { ...out, error: 'not gene info' };
  }
}

/** Each id's current id and status (no aliases: none). Statuses as sclab's resolve_gene_ids. */
export function resolve(ids: readonly string[], current: Set<string>, a: Aliases): { current: (string | null)[]; status: IdStatus[]; targets: string[] } {
  const cur: (string | null)[] = [];
  const st: IdStatus[] = [];
  const targets: string[] = [];
  for (const id of ids) {
    if (current.has(id)) {
      cur.push(id), st.push('same'), targets.push(id);
      continue;
    }
    const to = (a.map.get(id) ?? []).filter((x) => current.has(x));
    if (to.length === 1) cur.push(to[0]), st.push('renamed'), targets.push(to[0]);
    else if (to.length > 1) cur.push(null), st.push('ambiguous'), targets.push(to.join(';'));
    else cur.push(null), st.push('unknown'), targets.push('');
  }
  return { current: cur, status: st, targets };
}

export interface VarFrame {
  index: string[];
  cols: { name: string; kind: string; dtype: string; values: (string | number | boolean | null)[] }[];
}

/** the genes of `genes` (a boolean var column; null: all) */
export function maskOf(v: VarFrame, genes: unknown): boolean[] {
  if (genes == null || genes === '') return v.index.map(() => true);
  if (Array.isArray(genes)) return genes.map((x) => x === true);
  const c = v.cols.find((x) => x.name === genes);
  if (!c) throw new Error(`genes: adata.var has no column '${String(genes)}'`);
  return c.values.map((x) => x === true || x === 'True' || x === 1);
}

/** attach_gene_info with aliases (inplace false: nothing written): matched, total, status_counts, the columns. */
export function attach(
  v: VarFrame,
  gene: { name: string; text: string },
  aliases: { name: string; text: string } | null,
  o: { genes?: unknown; columns?: string[]; id_column?: string | null; on_conflict?: string; alignment_release?: string | null; inplace: boolean },
) {
  const mask = maskOf(v, o.genes);
  const t = readGeneInfo(gene.name, gene.text, o.id_column ?? null);
  const a = aliases ? readAliases(aliases.name, aliases.text) : null;
  const ids = v.index.filter((_, i) => mask[i]);
  const strip = (s: string) => s.replace(/\.\d+$/, '');
  const has = new Set(t.rows.keys());
  const res = a ? resolve(ids, has, a) : null;
  const keyOf = (id: string, k: number) => (res ? res.current[k] : has.has(id) ? id : has.has(strip(id)) ? strip(id) : null);
  const keys = ids.map((id, k) => keyOf(id, k));
  const matched = keys.filter((x) => x != null).length;
  const counts = res ? (Object.fromEntries(STATUSES.map((s) => [s, res.status.filter((x) => x === s).length])) as Record<IdStatus, number>) : null;
  const columns = (o.columns ?? t.columns).filter((c) => t.columns.includes(c));
  const summary: Record<string, unknown> = { matched, total: ids.length, columns, added: [] as string[] };
  if (counts && a) {
    const gs = stemParts(gene.name);
    summary.status_counts = counts;
    summary.provenance = {
      genome: a.genome || gs?.genome || 'default',
      alignment_release: o.alignment_release || null,
      gene_info: { source: gene.name, release: gs?.release ?? null, n: t.rows.size, sha: 'mock' },
      aliases: { source: aliases!.name, release: a.release || null, n: a.n, sha: 'mock' },
      status_counts: counts,
    };
  }
  if (!o.inplace || !matched) return summary;
  const write = [...columns, ...(res ? ['gene_id_current', 'gene_id_status'] : [])];
  const taken = new Set(v.cols.map((c) => c.name));
  const added: string[] = [];
  for (const c of write) {
    let target = c;
    if (taken.has(c) && o.on_conflict === 'skip') continue;
    if (taken.has(c) && o.on_conflict === 'keep_both') {
      let n = 2;
      while (taken.has(`${c}_${n}`)) n++;
      target = `${c}_${n}`;
    }
    taken.add(target);
    const prev = v.cols.find((x) => x.name === target)?.values;
    let k = 0;
    const values = v.index.map((_, i) => {
      if (!mask[i]) return o.genes != null && prev ? (prev[i] ?? null) : null;
      const j = k++;
      if (c === 'gene_id_current') return res!.current[j];
      if (c === 'gene_id_status') return res!.status[j];
      const key = keys[j];
      const val = key ? (t.rows.get(key)?.[c] ?? null) || null : null;
      if (c === 'description' && res) {
        const s = res.status[j];
        if (s === 'renamed') return val ? `${val} · now ${res.current[j]}` : `now ${res.current[j]}`;
        if (s === 'ambiguous') return `now one of ${res.targets[j].replace(/;/g, ', ')}`;
      }
      return val;
    });
    v.cols = [...v.cols.filter((x) => x.name !== target), { name: target, kind: 'text', dtype: 'object', values }];
    added.push(target);
  }
  summary.added = added;
  return summary;
}

type Pat = { prefix?: string; regex?: string };
const plainPatterns = (ps: readonly IdPattern[] | undefined): Pat[] => (ps ?? []).flatMap((p): Pat[] => (p.prefix ? [{ prefix: p.prefix }] : p.regex ? [{ regex: p.regex }] : []));
const samePattern = (a: { prefix?: string; regex?: string }, b: { prefix?: string; regex?: string }) => a.prefix === b.prefix && a.regex === b.regex;

function matcher(ps: readonly { prefix?: string; regex?: string }[] | undefined): (n: string) => boolean {
  const res = (ps ?? []).map((p) => compilePattern(p as IdPattern)).filter((r): r is RegExp => !!r);
  return (n) => res.some((r) => r.test(n));
}

/** sclab_web.gene_info.rule_mask: a genome's genes by its recorded rule. */
export function ruleMask(names: readonly string[], rule: GenomeRule): boolean[] {
  const skip = new Set(rule.skip ?? []);
  let m: boolean[];
  if (rule.by === 'pattern') m = names.map(matcher(rule.patterns));
  else if (rule.by === 'table') {
    const have = new Set(rule.genes ?? []);
    m = names.map((n) => have.has(n));
  } else if (rule.by === 'all') {
    const other = matcher(rule.others);
    const own = matcher(rule.patterns);
    m = names.map((n) => !(other(n) && !own(n)));
  } else m = names.map(() => false);
  return m.map((x, i) => x && !skip.has(names[i]));
}

export const ruleColumn = (rule: GenomeRule) => rule.column || `genome_${(rule.genome.split(':').pop() ?? '').replace(/[^A-Za-z0-9_.-]+/g, '_')}`;

/** gene_info.genomes on the mock (sclab_web.gene_info.assign): the genes of each genome block by ID patterns, else
 *  the gene table; one genome: all but another library genome's; extras and genes of two genomes skipped. */
export function genomesOf(v: VarFrame, reg: Registry, reference: string | null, geneTables: Record<string, GeneTableWire | null> | null, genome: string | null) {
  const names = v.index;
  const n = names.length;
  const everything = { components: [{ component: null, n_genes: n, by: null, mask_column: null, rule: null }], none: 0, multi: { n: 0, ids: [] as string[] } };
  const ref = reference ? reg.references.find((r) => r.id === reference) : null;
  const comps = ref ? ref.components.map((c) => c.genome) : genome ? [genome] : [];
  if (!comps.length) return everything;
  const extras = new Set((ref?.extras ?? []).flatMap((x) => x.genes ?? []));
  const isExtra = names.map((g) => extras.has(g));
  const patternsOf = (id: string) => {
    const g = reg.genomes.find((x) => x.id === id);
    if (!g) return [];
    if (g.id_patterns?.length) return plainPatterns(g.id_patterns);
    return plainPatterns(reg.genomes.filter((x) => x.organism_level && x.organism === g.organism).flatMap((x) => x.id_patterns ?? []));
  };
  const rules: Record<string, GenomeRule> = {};
  const hits: Record<string, boolean[]> = {};
  if (comps.length === 1) {
    const g = comps[0];
    const own = patternsOf(g);
    const org = reg.genomes.find((x) => x.id === g)?.organism;
    const others: { prefix?: string; regex?: string }[] = [];
    for (const x of reg.genomes) if (x.id !== g && x.organism !== org) for (const p of plainPatterns(x.id_patterns)) if (!own.some((o) => samePattern(o, p)) && !others.some((o) => samePattern(o, p))) others.push(p);
    rules[g] = { genome: g, by: 'all', patterns: own, others, skip: [], column: '' };
    hits[g] = ruleMask(names, rules[g]);
  } else {
    const tables = geneTables ?? {};
    for (const g of comps) {
      const pats = patternsOf(g);
      if (pats.length) {
        rules[g] = { genome: g, by: 'pattern', patterns: pats, skip: [], column: '' };
        hits[g] = names.map(matcher(pats));
      } else if (tables[g]) {
        const has = tableHas(tables[g]!);
        hits[g] = names.map(has);
        rules[g] = { genome: g, by: 'table', genes: names.filter((_, i) => hits[g][i]), skip: [], column: '' };
      } else {
        rules[g] = { genome: g, by: null, skip: [], column: '' };
        hits[g] = names.map(() => false);
      }
    }
  }
  const multi = names.map((_, i) => !isExtra[i] && comps.filter((g) => hits[g][i]).length > 1);
  const bools = v.cols.filter((c) => c.dtype === 'bool');
  const covered = names.map(() => false);
  const components = comps.map((g) => {
    const r = rules[g];
    r.skip = names.filter((_, i) => hits[g][i] && (multi[i] || isExtra[i]));
    r.column = ruleColumn(r);
    const m = hits[g].map((x, i) => x && !multi[i] && !isExtra[i]);
    m.forEach((x, i) => x && (covered[i] = true));
    const col = bools.find((c) => c.name !== r.column && c.values.every((x, i) => (x === true) === m[i]));
    const whole = comps.length === 1 && m.every(Boolean);
    return { component: g, n_genes: m.filter(Boolean).length, by: col && !whole ? ('column' as const) : r.by, mask_column: col?.name ?? null, rule: whole ? null : r };
  });
  const ids = names.filter((_, i) => multi[i]);
  return { components, none: names.filter((_, i) => !covered[i] && !multi[i]).length, multi: { n: ids.length, ids: ids.slice(0, 10) } };
}

export const fileName = base;
