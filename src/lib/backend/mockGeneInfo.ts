// The mock's gene info (docs/contracts/gene-info.md), as sclab_web.gene_info does it: Make gene table's GFF3 / GTF
// reading (scan, preview, make; plain text only, no gzip) and the step Attach gene info (its panel extras and its run).
// Pure: the mock passes the file texts and its var frame.
import type { GeneInfoPanel, GeneTableDescription, GeneTableOptions, GeneTablePreview, GeneTableScan, HistoryEntry, PanelState, VarLabels } from './protocol';
import { idLike, stripIdPrefix } from '../geneIds.ts';
import { runOf, runRelease } from '../state/geneInfoRecords';

// ---------------------------------------------------------------- GFF3 / GTF

const GTF_ATTR = /\s*([^\s;]+)\s+(?:"([^"]*)"|([^;]*?))\s*(?:;|$)/g;
const unquote = (s: string) => {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
};

export function parseAttributes(text: string, gff3: boolean): Record<string, string> {
  const out: Record<string, string> = {};
  if (gff3) {
    for (const item of text.split(';')) {
      const at = item.indexOf('=');
      if (at <= 0) continue;
      const key = unquote(item.slice(0, at).trim());
      if (key) out[key] = unquote(item.slice(at + 1).trim());
    }
    return out;
  }
  for (const m of text.matchAll(GTF_ATTR)) {
    if (!m[1]) continue;
    const v = m[2] ?? m[3] ?? '';
    out[m[1]] = m[1] in out ? `${out[m[1]]},${v}` : v;
  }
  return out;
}

const isGff3 = (attrs: string) => attrs.split(';', 1)[0].includes('=');

interface Rec {
  type: string;
  seqid: string;
  start: string;
  end: string;
  strand: string;
  attrs: string;
}

function* records(text: string): Generator<Rec> {
  for (const line of text.split(/\r?\n/)) {
    if (!line || line[0] === '#') {
      if (line.startsWith('##FASTA')) return;
      continue;
    }
    const c = line.split('\t');
    if (c.length < 9) continue;
    yield { type: c[2], seqid: c[0], start: c[3], end: c[4], strand: c[6], attrs: c[8] };
  }
}

export const NO_FEATURES = 'No features · is it a GFF or GTF file?';
const ID_PREF = ['ID', 'gene_id', 'locus_tag', 'Name', 'gene_name', 'transcript_id'];
export const LOCATION = ['seqid', 'start', 'end', 'strand'];

/** The attributes the normalized Description is read from, in order (gene_info.DESCRIPTION_ATTRS). */
export const DESCRIPTION_ATTRS = ['description', 'gene_description'];

/** A child's product= that a row without description= takes (sclab dev99): the value and the child's feature type. */
export interface ChildProduct {
  value: string;
  type: string;
}

/** A row's Description and its source (gene_info._descriptions over sclab dev99's read_gene_annotation): its own
 *  description= ("description"); else, a GFF3 row, the product= of the first feature under it (`child`: childProducts;
 *  "product (mRNA)"); else a GTF's gene_description. */
export function rowDescription(a: Record<string, string>, child: ChildProduct | null = null): { value: string; source: string | null } {
  if (a.description) return { value: a.description, source: 'description' };
  if (child) return { value: child.value, source: `product (${child.type})` };
  for (const k of DESCRIPTION_ATTRS.slice(1)) if (a[k]) return { value: a[k], source: k };
  return { value: '', source: null };
}

/** sclab dev99's read_gene_annotation of a GFF3: a `feature` row without description= (an NCBI gene) takes the product=
 *  of the first later row of another type whose Parent= names its ID (ids compared without an id prefix; e.g. its
 *  mRNA). By the index of the row in `recs`; nothing for a GTF. */
function childProducts(recs: readonly Rec[], gff3: boolean, feature: string): Map<number, ChildProduct> {
  const out = new Map<number, ChildProduct>();
  if (!gff3) return out;
  const need = new Map<string, number>();
  recs.forEach((r, i) => {
    const a = parseAttributes(r.attrs, true);
    if (r.type === feature) {
      const id = a.ID ? stripIdPrefix(a.ID) : '';
      if (!a.description && id && !need.has(id)) need.set(id, i);
      return;
    }
    if (!need.size || !a.Parent || !a.product) return;
    for (const k of a.Parent.split(',').map(stripIdPrefix)) {
      const at = need.get(k);
      if (at === undefined) continue;
      out.set(at, { value: a.product, type: r.type });
      need.delete(k);
    }
  });
  return out;
}

/** The source the Columns row shows: the one most rows took (ties: the first seen); null without any. */
export function descriptionSource(sources: readonly (string | null)[]): string | null {
  const n = new Map<string, number>();
  for (const s of sources) if (s != null) n.set(s, (n.get(s) ?? 0) + 1);
  let best: string | null = null;
  for (const [s, k] of n) if (best === null || k > n.get(best)!) best = s;
  return best;
}

export function gffScan(name: string, text: string): GeneTableScan {
  if (/\.gz$/i.test(name)) throw new Error('gzip is not read by the mock');
  const counts = new Map<string, number>();
  const filled = new Map<string, Map<string, number>>();
  const sample = new Map<string, Map<string, string>>();
  const descs = new Map<string, { sources: (string | null)[]; sample: string }>();
  const recs = [...records(text)];
  const gff3 = recs.length ? isGff3(recs[0].attrs) : false;
  const products = new Map<string, Map<number, ChildProduct>>();
  recs.forEach((r, i) => {
    counts.set(r.type, (counts.get(r.type) ?? 0) + 1);
    if (!filled.has(r.type)) [filled.set(r.type, new Map()), sample.set(r.type, new Map()), descs.set(r.type, { sources: [], sample: '' })];
    const f = filled.get(r.type)!;
    const s = sample.get(r.type)!;
    const attrs = parseAttributes(r.attrs, gff3);
    for (const [k, v] of Object.entries(attrs)) {
      if (v === '') continue;
      f.set(k, (f.get(k) ?? 0) + 1);
      if (!s.has(k)) s.set(k, v);
    }
    if (!products.has(r.type)) products.set(r.type, childProducts(recs, gff3, r.type));
    const d = rowDescription(attrs, products.get(r.type)!.get(i));
    const ds = descs.get(r.type)!;
    ds.sources.push(d.source);
    if (!ds.sample) ds.sample = d.value;
  });
  if (!counts.size) throw new Error(NO_FEATURES);
  const features = [...counts].map(([type, count]) => ({ type, count })).sort((a, b) => b.count - a.count);
  const attributes: GeneTableScan['attributes'] = {};
  const id_default: GeneTableScan['id_default'] = {};
  const description: Record<string, GeneTableDescription | null> = {};
  for (const [t, n] of counts) {
    const ds = descs.get(t)!;
    const k = ds.sources.filter((x) => x !== null).length;
    description[t] = k ? { filled: k / n, sample: ds.sample, source: descriptionSource(ds.sources), keys: DESCRIPTION_ATTRS.filter((a) => filled.get(t)!.has(a)) } : null;
    attributes[t] = [...filled.get(t)!].map(([key, k]) => ({ key, filled: k / n, sample: sample.get(t)!.get(key) ?? '' }));
    const full = new Set(attributes[t].filter((a) => a.filled >= 0.99).map((a) => a.key));
    id_default[t] = ID_PREF.find((k) => full.has(k)) ?? [...attributes[t]].sort((a, b) => b.filled - a.filled)[0]?.key ?? null;
  }
  return { name, size: new TextEncoder().encode(text).length, format: gff3 ? 'gff3' : 'gtf', features, default_feature: counts.has('gene') ? 'gene' : features[0].type, attributes, id_default, description };
}

const clean = (v: unknown) => (v == null ? '' : String(v).replace(/[\t\r\n]/g, ' '));
/** Attributes named like read_gene_annotation's own columns: gene_info.py reads them as the id of another pass, so
 *  sclab strips an id prefix from those that hold ids (idLike: gene_id) as from an id-like ID from (dev99; description
 *  excepted: the normalized Description, rowDescription). */
const ID_PASS = new Set(['gene_id', 'gene_id_version', 'symbol', 'biotype', ...LOCATION]);

export function gffTable(text: string, o: Omit<GeneTableOptions, 'path'>): { header: string[]; rows: string[][]; repeats: number; no_id: number } {
  if (!o.id_from) throw new Error('Choose an ID column');
  const all = [...new Set(o.columns ?? [])].filter((c) => c !== o.id_from);
  const desc = all.includes('description'); // the normalized Description, last
  const cols = all.filter((c) => c !== 'description');
  const header = [o.id_from, ...cols, ...(o.location ? LOCATION : []), ...(desc ? ['description'] : [])];
  const rows: string[][] = [];
  const seen = new Set<string>();
  let repeats = 0;
  let noId = 0;
  const recs = [...records(text)];
  const gff3 = recs.length ? isGff3(recs[0].attrs) : false;
  const products = desc ? childProducts(recs, gff3, o.feature) : new Map<number, ChildProduct>();
  const strip = (attr: string, v: string) => (idLike(attr) ? stripIdPrefix(v) : v); // sclab dev99: id-like attributes only
  for (const [i, r] of recs.entries()) {
    if (r.type !== o.feature) continue;
    const a = parseAttributes(r.attrs, gff3);
    const id = a[o.id_from] ? strip(o.id_from, a[o.id_from]) : '';
    if (!id) {
      noId++;
      continue;
    }
    if (seen.has(id)) {
      repeats++;
      continue;
    }
    seen.add(id);
    rows.push([id, ...cols.map((c) => (ID_PASS.has(c) && a[c] ? strip(c, a[c]) : (a[c] ?? ''))), ...(o.location ? [r.seqid, r.start, r.end, r.strand] : []), ...(desc ? [rowDescription(a, products.get(i)).value] : [])].map(clean));
  }
  return { header, rows, repeats, no_id: noId };
}

export function gffPreview(text: string, o: Omit<GeneTableOptions, 'path'>): GeneTablePreview {
  const t = gffTable(text, o);
  return { header: t.header, rows: t.rows.slice(0, 5), n_rows: t.rows.length, repeats: t.repeats, no_id: t.no_id };
}

export const defaultTableName = (source: string) => `${source.replace(/\.gz$/i, '').replace(/\.(gff3?|gtf)$/i, '') || 'genes'}_genes.tsv`;

export function gffMake(name: string, text: string, o: Omit<GeneTableOptions, 'path'>) {
  const t = gffTable(text, o);
  return { text: [t.header.map(clean).join('\t'), ...t.rows.map((r) => r.join('\t'))].join('\n') + '\n', n_rows: t.rows.length, repeats: t.repeats, header: t.header, name: defaultTableName(name) };
}

// ---------------------------------------------------------------- Attach gene info

export const GENE_INFO_STEP = 'attach_gene_info';
/** sclab's description of the step (History's `step`); the label is "Attach gene info" */
export const GENE_INFO_TITLE = 'Attach Gene Info';
export const GENE_INFO_LABEL = 'Attach gene info';
/** the description of this app's earlier step (dev.50 and before) */
export const GENE_INFO_LEGACY = 'Attach gene info';
export const NO_MATCH = 'No genes matched · check the ID column';
export const NO_TABLE = 'Choose a table file';
export const NO_COLUMNS = 'Choose columns to attach';

/** A table's text as the mock reads it: header and rows (.csv by commas, .tsv/.txt by tabs). */
export function readGeneTable(path: string, text: string): { columns: string[]; rows: string[][] } {
  // a library file's text is read gunzipped (mock libTables); a plain upload's gzip is not
  const gz = /\.gz$/i.test(path);
  if (gz && /^\x1f\ufffd/.test(text)) throw new Error('gzip is not read by the mock');
  path = path.replace(/\.gz$/i, '');
  if (!/\.(csv|tsv|txt)$/i.test(path)) throw new Error(gz ? 'gzip is not read by the mock' : 'use a .csv, .tsv, .txt or .xlsx file');
  const sep = /\.csv$/i.test(path) ? ',' : '\t';
  const lines = text.split(/\r?\n/).filter((l) => l.trim());
  if (!lines.length) throw new Error('No columns to parse from file');
  const cells = (l: string) => l.split(sep).map((c) => c.trim().replace(/^"|"$/g, ''));
  return { columns: cells(lines[0]), rows: lines.slice(1).map(cells) };
}

const VERSION = /\.\d+(_PAR_Y)?$/;
/** the retry's form: versions and (sclab dev98) an id prefix stripped */
const strip = (s: string) => stripIdPrefix(s).replace(VERSION, '$1');

/** Positions in `ids` of each key (-1: none): as given, then versions and id prefixes (gene:, rna-, …) stripped when that
 *  matches more; a repeated ID takes its first row. */
export function matchIds(keys: readonly (string | null)[], ids: readonly (string | null | undefined)[]): { pos: number[]; strip: boolean } {
  let best = { pos: keys.map(() => -1), strip: false, hits: 0 };
  for (const s of [false, true]) {
    const at = new Map<string, number>();
    ids.forEach((v, i) => {
      if (v == null || v === '') return;
      const k = s ? strip(v) : v;
      if (!at.has(k)) at.set(k, i);
    });
    const pos = keys.map((k) => (k == null ? -1 : (at.get(s ? strip(k) : k) ?? -1)));
    const hits = pos.filter((p) => p >= 0).length;
    if (hits > best.hits) best = { pos, strip: s, hits };
  }
  return { pos: best.pos, strip: best.strip };
}

/** The var frame as the step reads and writes it. */
export interface GeneInfoVar {
  index: string[];
  cols: { name: string; kind: string; dtype: string; values: (string | number | null)[] }[];
}

const textCol = (c: GeneInfoVar['cols'][number]) => c.kind === 'text' && c.dtype !== 'bool';

/** "Match on": Gene IDs, then the var's names columns (text, mostly filled with values other than the id). */
export function matchOnOptions(v: GeneInfoVar): [string, unknown][] {
  const n = v.index.length || 1;
  const names = v.cols.filter((c) => {
    if (!textCol(c)) return false;
    const has = c.values.filter((x) => x != null && x !== '').length;
    const differs = c.values.filter((x, i) => x != null && x !== '' && String(x) !== v.index[i]).length;
    return has / n > 0.5 && differs / n > 0.5;
  });
  return [['Gene IDs', null], ...names.map((c): [string, unknown] => [c.name, c.name])];
}

const keysOf = (v: GeneInfoVar, on: unknown): (string | null)[] => {
  const c = typeof on === 'string' ? v.cols.find((x) => x.name === on) : undefined;
  return c ? c.values.map((x) => (x == null || x === '' ? null : String(x))) : [...v.index];
};

/** The panel as rpc leaves it (sclab_web.gene_info: options, defaults, reason, extras). `text`: the table's, undefined
 *  when the mock has none at that path. */
export function geneInfoPanel(panel: PanelState, values: Record<string, unknown>, text: string | undefined, v: GeneInfoVar): PanelState {
  const ps = panel.params;
  const path = typeof values.path === 'string' ? values.path : '';
  ps.key = { ...ps.key, options: matchOnOptions(v), value: typeof values.key === 'string' && v.cols.some((c) => c.name === values.key) ? values.key : null };
  ps.on_conflict = { ...ps.on_conflict, options: [['Replace', 'replace'], ['Keep both', 'keep_both'], ['Skip', 'skip']], value: ['replace', 'keep_both', 'skip'].includes(String(values.on_conflict)) ? values.on_conflict : 'replace' };
  const name = path.split('/').pop() ?? path;
  if (!path) {
    ps.id_column = { ...ps.id_column, options: [], value: null };
    ps.columns = { ...ps.columns, options: [], value: [] };
    return { ...panel, reason: NO_TABLE, gene_info: null, tool: '' };
  }
  let t: { columns: string[]; rows: string[][] };
  try {
    if (text === undefined) throw new Error('No such file or directory');
    t = readGeneTable(path, text);
  } catch (e) {
    const error = e instanceof Error ? e.message : String(e);
    ps.id_column = { ...ps.id_column, options: [], value: null };
    ps.columns = { ...ps.columns, options: [], value: [] };
    return { ...panel, reason: `Can't read ${name} · ${error}`, gene_info: { error, name }, tool: '' };
  }
  const keys = keysOf(v, ps.key.value);
  const counts = t.columns.map((c, j) => matchIds(keys, t.rows.map((r) => r[j])).pos.filter((p) => p >= 0).length);
  const best = counts.reduce((b, n, i) => (n > counts[b] ? i : b), 0);
  const idc = typeof values.id_column === 'string' && t.columns.includes(values.id_column) ? values.id_column : t.columns[best];
  ps.id_column = { ...ps.id_column, options: t.columns.map((c, j): [string, unknown] => [`${c} · ${counts[j].toLocaleString('en-US')} matched`, c]), value: idc };
  const others = t.columns.filter((c) => c !== idc);
  const chosen = Array.isArray(values.columns) ? others.filter((c) => (values.columns as unknown[]).includes(c)) : others;
  ps.columns = { ...ps.columns, options: others.map((c): [string, unknown] => [c, c]), value: chosen };
  const j = t.columns.indexOf(idc);
  const { pos } = matchIds(keys, t.rows.map((r) => r[j]));
  const matched = pos.filter((p) => p >= 0).length;
  const rows: string[][] = [];
  for (let i = 0; i < pos.length && rows.length < 5; i++) if (pos[i] >= 0) rows.push([v.index[i], ...chosen.map((c) => t.rows[pos[i]][t.columns.indexOf(c)] ?? '')]);
  const info: GeneInfoPanel = { name, n_rows: t.rows.length, n_columns: t.columns.length, total: v.index.length, matched, exists: others.filter((c) => v.cols.some((x) => x.name === c)), preview: { columns: [idc, ...chosen], rows } };
  const reason = !matched ? NO_MATCH : !chosen.length ? NO_COLUMNS : null;
  return { ...panel, reason, gene_info: info, tool: '' };
}

/** Run: the columns written into `v` (Replace / Keep both "_2" / Skip; unmatched genes null); the recorded params. */
export function geneInfoRun(values: Record<string, unknown>, text: string, v: GeneInfoVar): Record<string, unknown> {
  const path = String(values.path);
  const t = readGeneTable(path, text);
  const idc = String(values.id_column);
  const j = t.columns.indexOf(idc);
  const { pos, strip: stripped } = matchIds(keysOf(v, values.key), t.rows.map((r) => r[j]));
  const matched = pos.filter((p) => p >= 0).length;
  if (!matched) throw new Error(NO_MATCH);
  const added: string[] = [];
  const taken = new Set(v.cols.map((c) => c.name));
  for (const c of (values.columns as string[]) ?? []) {
    let target = c;
    if (taken.has(c)) {
      if (values.on_conflict === 'skip') continue;
      if (values.on_conflict === 'keep_both') {
        let n = 2;
        while (taken.has(`${c}_${n}`)) n++;
        target = `${c}_${n}`;
      }
    }
    taken.add(target);
    const k = t.columns.indexOf(c);
    const col = { name: target, kind: 'text', dtype: 'object', values: pos.map((p) => (p >= 0 ? (t.rows[p][k] || null) : null)) };
    v.cols = [...v.cols.filter((x) => x.name !== target), col];
    added.push(target);
  }
  return { ...values, columns: [...((values.columns as string[]) ?? [])], matched, total: v.index.length, added, strip_version: stripped };
}

/** The run's toast: "Attached 3 columns to 18,204 genes". */
export function geneInfoDone(p: Record<string, unknown>): string | null {
  const added = p.added;
  const matched = p.matched;
  if (!Array.isArray(added) || typeof matched !== 'number') return null;
  return `Attached ${added.length.toLocaleString('en-US')} column${added.length === 1 ? '' : 's'} to ${matched.toLocaleString('en-US')} gene${matched === 1 ? '' : 's'}`;
}

/** An entry of this app's earlier step as sclab's step records it (sclab_web.gene_info.legacy): `match_on` is `key`,
 *  `if_exists` is `on_conflict`; `source` and `added_from` are gone. */
export function legacyGeneInfo(p: Record<string, unknown>): Record<string, unknown> {
  const { match_on, if_exists, source: _source, added_from: _from, ...rest } = p;
  return { ...rest, key: rest.key ?? match_on ?? null, on_conflict: rest.on_conflict ?? if_exists ?? 'replace' };
}

// ---------------------------------------------------------------- gene id statuses (var.labels)

const ID_STATUS = new Set(['same', 'renamed', 'ambiguous', 'unknown']);

/** var.labels' id fields as sclab_web.rpc._id_labels gives them (specs gene-aliases.md §4): all null without a
 *  gene_id_status column; else per gene the status, a renamed gene's current id (gene_id_current), an ambiguous gene's
 *  candidates (gene_id_targets, ";"-joined; null without the column) and the release of the Attach gene info run (with
 *  status counts) that covered it: a genome run (params.genome) its genes in var gene_genome, an earlier run its
 *  `genes` (a true/false column; none: all genes). */
export function geneIdLabels(v: GeneInfoVar, history: readonly HistoryEntry[]): Pick<VarLabels, 'id_status' | 'id_current' | 'id_targets' | 'id_release'> {
  const st = v.cols.find((c) => c.name === 'gene_id_status');
  if (!st) return { id_status: null, id_current: null, id_targets: null, id_release: null };
  const n = v.index.length;
  const text = (x: unknown) => (x == null || x === '' ? null : String(x));
  type Status = NonNullable<NonNullable<VarLabels['id_status']>[number]>;
  const status = st.values.map((x): Status | null => (ID_STATUS.has(String(x)) ? (String(x) as Status) : null));
  const cur = v.cols.find((c) => c.name === 'gene_id_current');
  const tg = v.cols.find((c) => c.name === 'gene_id_targets');
  const targets = (i: number): string[] | null => {
    const t = (text(tg?.values[i]) ?? '').split(';').map((x) => x.trim()).filter(Boolean);
    return t.length ? t : null;
  };
  const tags = v.cols.find((c) => c.name === 'gene_genome');
  const values: string[] = [];
  const codes: number[] = new Array(n).fill(-1);
  history.forEach((e, k) => {
    const r = runOf(e, k);
    if (!r || !r.counts) return;
    const label = runRelease(r);
    if (label && !values.includes(label)) values.push(label);
    const g = r.genes ? v.cols.find((c) => c.name === r.genes) : undefined;
    const byGenome = r.only && tags ? r.only : null;
    for (let i = 0; i < n; i++) {
      if (g && g.values[i] !== 'True') continue;
      if (byGenome && tags!.values[i] !== byGenome) continue;
      codes[i] = label ? values.indexOf(label) : -1;
    }
  });
  return {
    id_status: status,
    id_current: status.map((s, i) => (s === 'renamed' ? text(cur?.values[i]) : null)),
    id_targets: status.map((s, i) => (s === 'ambiguous' ? targets(i) : null)),
    id_release: values.length ? { codes, values } : null,
  };
}
