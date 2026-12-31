// The mock's gene aliases (specs gene-aliases.md; sclab 0.5.0.dev114's attach_gene_info with `aliases`, `genes` and
// `genome`, sclab_web.gene_info's sniff / members / check): a file's role from its content, an alias table read
// (VEuPathDB's _GeneAliases.txt: a current id, then its past ids; the long form: alias, gene_id, kind, source), the ids
// resolved (same, renamed, ambiguous, unknown), a run limited to a genome's genes (var gene_genome), its provenance.
import type { GeneInfoSniff } from './protocol';
import { EXTRA, GENE_ID_COL, GENOME_COL, SPLIT_OPTIONS } from '../splitGenomes';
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

/** Each id's current id and status, as sclab 0.5.0.dev114's resolve_gene_ids: the current ids are `current` (a gene
 *  table's) and the aliases' gene ids; an id is current as written, or across a version (`.1`) only one side has and
 *  only one current id has that base; then an alias of one current gene (renamed) or several (ambiguous). */
export function resolve(ids: readonly string[], current: Set<string>, a: Aliases): { current: (string | null)[]; status: IdStatus[]; targets: string[] } {
  const strip = (s: string) => s.replace(/\.\d+$/, '');
  const all = new Set(current);
  for (const to of a.map.values()) for (const x of to) all.add(x);
  const byBase = new Map<string, string[]>();
  for (const c of all) if (strip(c) !== c) byBase.set(strip(c), [...(byBase.get(strip(c)) ?? []), c]);
  const find = (id: string): string | null => {
    if (all.has(id)) return id;
    if (strip(id) !== id) return all.has(strip(id)) ? strip(id) : null;
    const v = byBase.get(id);
    return v?.length === 1 && !a.map.has(id) ? v[0] : null;
  };
  const cur: (string | null)[] = [];
  const st: IdStatus[] = [];
  const targets: string[] = [];
  for (const id of ids) {
    const same = find(id);
    if (same) {
      cur.push(same), st.push('same'), targets.push(same);
      continue;
    }
    const to = [...new Set((a.map.get(id) ?? []).filter((x) => all.has(x)))].sort();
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
  const c = v.cols.find((x) => x.name === genes);
  if (!c) throw new Error(`genes: adata.var has no column '${String(genes)}'`);
  return c.values.map((x) => x === true || x === 'True' || x === 1);
}

/** a gene info table as sclab dev114 reads it: a `name` column (and no `symbol`) becomes `symbol` */
function nameAsSymbol(t: ReturnType<typeof readGeneInfo>): ReturnType<typeof readGeneInfo> {
  if (!t.columns.includes('name') || t.columns.includes('symbol')) return t;
  const rows = new Map([...t.rows].map(([k, r]) => [k, Object.fromEntries(Object.entries(r).map(([c, x]) => [c === 'name' ? 'symbol' : c, x]))]));
  return { ...t, columns: t.columns.map((c) => (c === 'name' ? 'symbol' : c)), rows };
}

const NO_ALIASES: Aliases = { map: new Map(), old: new Set(), genome: '', release: '', n: 0 } as unknown as Aliases;

/** the IDs matched on: var_names, or var column `key` */
function namesOf(v: VarFrame, key: string | null | undefined): string[] {
  if (!key) return v.index;
  const c = v.cols.find((x) => x.name === key);
  if (!c) throw new Error(`key: adata.var has no column '${key}'`);
  return c.values.map((x) => (x == null ? '' : String(x)));
}

/** var gene_genome of a split or sclab-reads dataset matched on gene_id (gene_info.members: a block's genes are its
 *  genome's) */
const splitTags = (v: VarFrame, key: string | null | undefined) => (key === GENE_ID_COL ? (v.cols.find((c) => c.name === GENOME_COL)?.values ?? null) : null);

/** attach_gene_info (sclab 0.5.0.dev114) with aliases and / or `genome` (inplace false: nothing written): matched,
 *  total, status_counts, the columns; with `genome` only the genes its table or aliases have (var gene_genome; a gene
 *  another genome has is a conflict), n_tagged and n_conflict. `byTag` (sclab dev117: gene_genome is a split's or the
 *  file's): with `genome`, exactly the genes so tagged, found or not; n_selected, selected_by "tag"; no tags written.
 *  Genes tagged "extra" are skipped by every run (n_extra, with a gene_genome column). */
export function attach(
  v: VarFrame,
  gene: { name: string; text: string },
  aliases: { name: string; text: string } | null,
  o: { genes?: unknown; genome?: string | null; columns?: string[]; id_column?: string | null; key?: string | null; byTag?: boolean; on_conflict?: string; alignment_release?: string | null; inplace: boolean },
) {
  let mask = maskOf(v, o.genes);
  const t = nameAsSymbol(readGeneInfo(gene.name, gene.text, o.id_column ?? null));
  const a = aliases ? readAliases(aliases.name, aliases.text) : null;
  const genome = o.genome || null;
  const has = new Set(t.rows.keys());
  const strip = (s: string) => s.replace(/\.\d+$/, '');
  let nConflict = 0;
  const names = namesOf(v, o.key);
  const tags = v.cols.find((c) => c.name === GENOME_COL)?.values;
  const byTag = !!genome && !!tags && !!o.byTag;
  if (tags) mask = mask.map((x, i) => x && tags[i] !== EXTRA);
  if (byTag) mask = mask.map((x, i) => x && tags![i] === genome);
  else if (genome) {
    if (!a && t.idc !== 'gene_id' && !['ID', 'id', 'Gene stable ID'].includes(t.idc)) throw new Error('genome= needs a gene table with a gene_id column');
    const member = resolve(names, has, a ?? NO_ALIASES).status.map((x) => x !== 'unknown');
    const other = v.index.map((_, i) => tags?.[i] != null && tags[i] !== genome);
    nConflict = v.index.filter((_, i) => mask[i] && member[i] && other[i]).length;
    mask = mask.map((x, i) => x && member[i] && !other[i]);
  }
  const ids = names.filter((_, i) => mask[i]);
  const res = a ? resolve(ids, has, a) : null;
  const keyOf = (id: string, k: number) => (res ? res.current[k] : has.has(id) ? id : has.has(strip(id)) ? strip(id) : null);
  const keys = ids.map((id, k) => keyOf(id, k));
  const matched = keys.filter((x) => x != null && has.has(x)).length;
  const counts = res ? (Object.fromEntries(STATUSES.map((s) => [s, res.status.filter((x) => x === s).length])) as Record<IdStatus, number>) : null;
  const want = (o.columns ?? t.columns).map((c) => (c === 'name' && t.columns.includes('symbol') && !t.columns.includes('name') ? 'symbol' : c));
  const columns = [...new Set(want)].filter((c) => t.columns.includes(c));
  const summary: Record<string, unknown> = { matched, total: ids.length, columns, added: [] as string[] };
  const tagged: Record<string, unknown> = byTag ? { n_selected: ids.length, selected_by: 'tag' } : genome ? { n_tagged: matched ? ids.length : 0, n_conflict: nConflict } : {};
  if (tags) tagged.n_extra = tags.filter((x) => x === EXTRA).length;
  Object.assign(summary, tagged);
  if (a || genome) {
    const gs = stemParts(gene.name);
    if (counts) summary.status_counts = counts;
    summary.provenance = {
      genome: genome ?? (a?.genome || gs?.genome || 'default'),
      alignment_release: o.alignment_release || null,
      gene_info: { source: gene.name, release: gs?.release ?? null, n: t.rows.size, sha: 'mock' },
      aliases: a ? { source: aliases!.name, release: a.release || null, n: a.n, sha: 'mock' } : null,
      ...(counts ? { status_counts: counts } : {}),
      ...tagged,
    };
  }
  if (!o.inplace || !matched) return summary;
  const write = [...columns, ...(res ? ['gene_id_current', 'gene_id_status', 'gene_id_targets'] : [])];
  // with genome: a column empty for this run's genes is no conflict
  const taken = new Set(v.cols.filter((c) => !genome || c.values.some((x, i) => mask[i] && x != null)).map((c) => c.name));
  const added: string[] = [];
  const partial = o.genes != null || !!genome;
  for (const c of write) {
    let target = c;
    if (taken.has(c) && o.on_conflict === 'skip') continue;
    if (taken.has(c) && o.on_conflict === 'keep_both') {
      let n = 2;
      while (taken.has(`${c}_${n}`) || v.cols.some((x) => x.name === `${c}_${n}`)) n++;
      target = `${c}_${n}`;
    }
    taken.add(target);
    const prev = v.cols.find((x) => x.name === target)?.values;
    let k = 0;
    const values = v.index.map((_, i) => {
      if (!mask[i]) return partial && prev ? (prev[i] ?? null) : null;
      const j = k++;
      if (c === 'gene_id_current') return res!.current[j];
      // a gene its release lacks, after a split: "unknown" (SPLIT_OPTIONS.lackingGene), or left without a status
      if (c === 'gene_id_status') return byTag && SPLIT_OPTIONS.lackingGene === 'no_genome' && res!.status[j] === 'unknown' ? null : res!.status[j];
      if (c === 'gene_id_targets') return res!.status[j] === 'renamed' || res!.status[j] === 'ambiguous' ? res!.targets[j] : '';
      const key = keys[j];
      const val = key ? (t.rows.get(key)?.[c] ?? null) || null : null;
      if (c === 'description' && res) {
        const s = res.status[j];
        if (s === 'renamed') return val && val.trim() ? `${val} · now ${res.current[j]}` : `now ${res.current[j]}`;
        if (s === 'ambiguous') return `now one of ${res.targets[j].replace(/;/g, ', ')}`;
      }
      return val;
    });
    v.cols = [...v.cols.filter((x) => x.name !== target), { name: target, kind: 'text', dtype: 'object', values }];
    added.push(target);
  }
  if (genome && !byTag) {
    const prev = v.cols.find((x) => x.name === 'gene_genome')?.values;
    const values = v.index.map((_, i) => (mask[i] ? genome : (prev?.[i] ?? null)));
    v.cols = [...v.cols.filter((x) => x.name !== 'gene_genome'), { name: 'gene_genome', kind: 'categorical', dtype: 'category', values }];
    (summary.columns as string[]).push('gene_genome');
    added.push('gene_genome');
  }
  summary.added = added;
  return summary;
}

/** gene_info.members on the mock (sclab_web.gene_info.members): each block's genes by table membership (its gene ids
 *  or aliases), within `genes`; the first block keeps a gene, a later one or another genome's tag makes it a conflict. */
export function membersOf(v: VarFrame, blocks: { genome: string | null; gene?: { name: string; text: string } | null; aliases?: { name: string; text: string } | null; gene_ids?: string[] | null; alias_rows?: { alias: string[]; gene_id: string[] } | null; genes?: string | null; id_column?: string | null }[], key: string | null = null) {
  const n = v.index.length;
  const names = namesOf(v, key);
  const split = !!splitTags(v, key);
  const tags = v.cols.find((c) => c.name === 'gene_genome')?.values ?? new Array(n).fill(null);
  const claimed = new Array(n).fill(false);
  const conflict = new Array(n).fill(false);
  const out = blocks.map((b) => {
    try {
      const current = new Set(b.gene ? readGeneInfo(b.gene.name, b.gene.text, b.id_column ?? null).rows.keys() : (b.gene_ids ?? []));
      let al: Aliases = NO_ALIASES;
      if (b.aliases) al = readAliases(b.aliases.name, b.aliases.text);
      else if (b.alias_rows?.alias.length) al = readAliases('rows.tsv', ['alias\tgene_id', ...b.alias_rows.alias.map((x, i) => `${x}\t${b.alias_rows!.gene_id[i]}`)].join('\n') + '\n');
      const mask = maskOf(v, b.genes ?? null);
      const st = resolve(names, current as Set<string>, al).status;
      let mine = 0;
      let other = 0;
      st.forEach((s, i) => {
        if (s === 'unknown' || !mask[i]) return;
        if (split && tags[i] !== b.genome) return;
        if (claimed[i] || (tags[i] != null && tags[i] !== b.genome)) {
          conflict[i] = true;
          other++;
        } else {
          claimed[i] = true;
          mine++;
        }
      });
      return { genome: b.genome, n_genes: mine, n_conflict: other, error: null as string | null };
    } catch (e) {
      return { genome: b.genome, n_genes: null, n_conflict: 0, error: e instanceof Error ? e.message : String(e) };
    }
  });
  const list = (f: (i: number) => boolean) => {
    const ids = v.index.filter((_, i) => f(i));
    return { n: ids.length, ids: ids.slice(0, 10) };
  };
  return { blocks: out, none: list((i) => !claimed[i] && !conflict[i] && tags[i] == null), multi: list((i) => conflict[i]) };
}

export const fileName = base;
