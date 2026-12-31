// Gene labels (docs/contracts/gene-names.md): a gene's id (its var_name, the stable key), symbol, description and other
// id, and the rules on them: whether var_names are ids or symbols, which var columns give names and descriptions, the
// search ranking, and how a gene shows (short text, tooltip, History). Pure (no runes), so node tests can import it.

/** A gene as the app shows it. `id`: the var_name (what views, steps and History store). `symbol`: from a names column
 *  (var_names are ids). `altId`: another id column (var_names are symbols, e.g. 10x's gene_ids). After Attach gene info
 *  with an alias table (specs gene-aliases.md §4): `status` the id's status when it isn't Same, `current` a renamed
 *  gene's current id, `targets` an ambiguous gene's candidates (when recorded), `release` the release its gene info
 *  came from ("PlasmoDB 72", else the file name). */
export interface GeneLabel {
  id: string;
  symbol?: string;
  description?: string;
  altId?: string;
  status?: IdChange;
  current?: string;
  targets?: string[];
  release?: string;
}

/** An id status other than Same (the marks, the tooltip line, the Genes filter). */
export type IdChange = 'renamed' | 'ambiguous' | 'unknown';
export type IdStatusValue = 'same' | IdChange;
export const ID_CHANGES: readonly IdChange[] = ['renamed', 'ambiguous', 'unknown'];

/** The words of renamed, ambiguous and unknown gene ids (specs gene-aliases.md §10). */
export const GENE_ID_TEXT = {
  /** the mark's accessible name and the tooltip line's head */
  status: { renamed: 'Renamed ID', ambiguous: 'Ambiguous ID', unknown: 'Unknown ID' } as Record<IdChange, string>,
  /** the Genes filter's options (with " · <n>") */
  filter: { renamed: 'Renamed IDs', ambiguous: 'Ambiguous IDs', unknown: 'Unknown IDs' } as Record<IdChange, string>,
  /** a search row's accessible name part */
  word: { renamed: 'renamed', ambiguous: 'ambiguous', unknown: 'unknown' } as Record<IdChange, string>,
  from: (release: string) => `gene info from ${release}`,
  mapsTo: (ids: string) => `maps to ${ids}`,
  several: (release: string) => (release ? `maps to several genes in ${release}` : 'maps to several genes'),
  notIn: (release: string) => `not in ${release}`,
  now: (id: string) => `now ${id}`,
  /** result tables' column menu */
  currentCol: 'Current ID',
} as const;

/** sclab's record of an ambiguous gene's candidates, its whole description: "now one of A, B". */
const TARGETS_NOTE = /^now one of /;

// ---------------------------------------------------------------- are var_names ids?

export type GeneIdKind = 'ensembl' | 'id' | 'symbol' | 'mixed';

/** Gene id patterns, in the order they're tried. A stand-in for sclab's `gene_id_kind` (dev79), which decides when it
 *  comes with `var.label_info` (`id_kind`); this is the mock's and older sclab's fallback. Anything else is a symbol. */
export const ID_PATTERNS: [string, RegExp][] = [
  ['ensembl', /^ENS[A-Z]*[GTP]\d{6,}/],
  ['numeric', /^\d+$/],
  ['flybase', /^FBgn\d+/],
  ['wormbase', /^WBGene\d+/],
  ['agi', /^AT[1-5CM]G\d{5}/],
  ['yeast', /^Y[A-P][LR]\d{3}[CW]/],
  ['refseq', /^[NX][MR]_\d+/],
  ['locus', /^[A-Za-z][A-Za-z0-9]*_\d{3,}(\.\d+)?$/],
];

/** The pattern a name matches ('' : a symbol). */
export function idPattern(name: string): string {
  for (const [p, re] of ID_PATTERNS) if (re.test(name)) return p;
  return '';
}

/** Whether a sample of var_names are ids or symbols, by majority: `kind` ensembl when most are Ensembl ids, id when most
 *  match another id pattern (or a mix of them), symbol when most match none, mixed on a tie; `share` the majority's
 *  share; `pattern` the most common id pattern (null for symbols). */
export function geneIdKind(names: readonly string[]): { kind: GeneIdKind; share: number; pattern: string | null } {
  const n = names.length;
  if (!n) return { kind: 'symbol', share: 0, pattern: null };
  const by = new Map<string, number>();
  for (const x of names) {
    const p = idPattern(String(x));
    by.set(p, (by.get(p) ?? 0) + 1);
  }
  const sym = by.get('') ?? 0;
  const ids = n - sym;
  if (sym === ids) return { kind: 'mixed', share: 0.5, pattern: null };
  if (sym > ids) return { kind: 'symbol', share: sym / n, pattern: null };
  let pattern = '';
  let most = 0;
  for (const [p, k] of by) if (p && k > most) [pattern, most] = [p, k];
  return { kind: pattern === 'ensembl' && most * 2 > n ? 'ensembl' : 'id', share: ids / n, pattern };
}

// ---------------------------------------------------------------- which columns

/** Names (symbols) columns, descriptions columns and other-id columns, in the order auto-detection tries them. */
export const NAME_COLS = ['symbol', 'gene_symbols', 'gene_symbol', 'gene_name', 'feature_name', 'gene_names', 'Name', 'name', 'gene'];
export const DESC_COLS = ['description', 'gene_description', 'product'];
export const ID_COLS = ['gene_ids', 'gene_id', 'ensembl_id', 'ensembl', 'gene_ids-0', 'feature_id'];

/** A text var column's fill: `filled` the share of genes with a value, `differs` the share with a value other than the
 *  gene's id (var_name). */
export interface VarColStat {
  name: string;
  filled: number;
  differs: number;
}

/** A column counts for labels when most genes have a value that isn't their id. */
export const colCounts = (c: VarColStat | undefined) => !!c && c.filled > 0.5 && c.differs > 0.5;

/** The label columns in use: names (null: none, the ids show), descriptions, other id. */
export interface LabelCols {
  names: string | null;
  descs: string | null;
  alt: string | null;
}

/** The saved choice (uns): a column, null for "None (use IDs)", absent for auto-detect. */
export interface LabelChoice {
  names?: string | null;
  descs?: string | null;
}

/** The label columns: the saved choice where it names a column that's there (or None), else auto-detected. Names only
 *  when var_names aren't symbols (`kind`); the other id only when no names column is in use and var_names are symbols,
 *  except after Split genomes (`split`): the ID without its genome prefix (gene_id), so a search matches it.
 *  `preset`: the name column a split wrote (gene_name), the names unless one is saved, also when the prefixed
 *  var_names read as symbols; the symbols Attach gene info wrote come first. */
export function pickLabelCols(kind: GeneIdKind, cols: readonly VarColStat[], saved?: LabelChoice | null, split = false, preset: string | null = null): LabelCols {
  const byName = new Map(cols.map((c) => [c.name, c]));
  const auto = (list: string[]) => list.find((c) => colCounts(byName.get(c))) ?? null;
  const take = (v: string | null | undefined, list: string[], on: boolean) =>
    v === null ? null : v !== undefined && byName.has(v) ? v : on ? auto(list) : null;
  const written = preset && byName.has(preset) ? (colCounts(byName.get('symbol')) ? 'symbol' : preset) : null;
  const chosen = saved?.names === null || (saved?.names !== undefined && byName.has(saved.names));
  const names = written && !chosen ? written : take(saved?.names, NAME_COLS, kind !== 'symbol');
  const descs = take(saved?.descs, DESC_COLS, true);
  const alt = split && byName.has('gene_id') ? 'gene_id' : !names && kind === 'symbol' ? auto(ID_COLS) : null;
  return { names, descs, alt };
}

// ---------------------------------------------------------------- the index

/** The label columns' values from Python (`var.labels`), parallel to `ids`; descriptions factorized (code -1: none).
 *  `id_*`: the gene id statuses (null or absent: the dataset has none; protocol.ts VarLabels). */
export interface LabelValues {
  ids: string[];
  names: (string | null)[] | null;
  descriptions: { codes: number[]; values: string[] } | null;
  alt: (string | null)[] | null;
  id_status?: (IdStatusValue | null)[] | null;
  id_current?: (string | null)[] | null;
  id_targets?: (string[] | null)[] | null;
  id_release?: { codes: number[]; values: string[] } | null;
}

const clean = (v: string | null | undefined, id: string) => (v != null && v !== '' && v !== id ? v : undefined);

/** Every gene's label, by id, and the symbols' counts (uniqueness); upper-case copies for the search. */
export class LabelIndex {
  readonly n: number;
  private at = new Map<string, number>();
  private symCount = new Map<string, number>();
  private U: { id: string[]; sym: (string | null)[]; alt: (string | null)[]; cur: (string | null)[]; desc: string[] } = { id: [], sym: [], alt: [], cur: [], desc: [] };

  constructor(private v: LabelValues) {
    this.n = v.ids.length;
    v.ids.forEach((id, i) => this.at.set(id, i));
    for (const s of v.names ?? []) if (s) this.symCount.set(s, (this.symCount.get(s) ?? 0) + 1);
  }

  has(id: string) {
    return this.at.has(id);
  }

  label(id: string): GeneLabel {
    const i = this.at.get(id);
    if (i === undefined) return { id };
    return this.labelAt(i);
  }

  private labelAt(i: number): GeneLabel {
    const v = this.v;
    const id = v.ids[i];
    const out: GeneLabel = { id };
    const s = clean(v.names?.[i], id);
    if (s) out.symbol = s;
    const c = v.descriptions?.codes[i] ?? -1;
    const d = c >= 0 ? clean(v.descriptions!.values[c], id) : undefined;
    if (d) out.description = d;
    const a = clean(v.alt?.[i], id);
    if (a) out.altId = a;
    const st = v.id_status?.[i];
    if (st && st !== 'same') out.status = st;
    if (st === 'renamed') {
      const c = clean(v.id_current?.[i], id);
      if (c) out.current = c;
    }
    if (st === 'ambiguous') {
      const t = v.id_targets?.[i];
      if (t?.length) out.targets = [...t];
      if (out.description && TARGETS_NOTE.test(out.description)) delete out.description; // the candidates, not a description
    }
    const r = v.id_release?.codes[i] ?? -1;
    if (r >= 0 && v.id_release!.values[r]) out.release = v.id_release!.values[r];
    return out;
  }

  /** whether the dataset has gene id statuses (gene_id_status) */
  get hasStatus(): boolean {
    return !!this.v.id_status;
  }

  /** A gene's id status as written, Same included (CSV); null: none. */
  rawStatus(id: string): IdStatusValue | null {
    const i = this.at.get(id);
    return i === undefined ? null : (this.v.id_status?.[i] ?? null);
  }

  /** Genes per status other than Same (the Genes filter's counts). */
  statusCounts(): Record<IdChange, number> {
    if (!this.counts) {
      const c: Record<IdChange, number> = { renamed: 0, ambiguous: 0, unknown: 0 };
      for (const s of this.v.id_status ?? []) if (s && s !== 'same') c[s]++;
      this.counts = c;
    }
    return this.counts;
  }
  private counts: Record<IdChange, number> | null = null;

  /** The gene a typed name means: its id (any case), else the gene whose symbol, other id or current id it is (any
   *  case; the first one when a symbol repeats); null when none. */
  find(text: string): string | null {
    const t = text.trim();
    if (this.at.has(t)) return t;
    const u = t.toUpperCase();
    if (!this.upper) {
      this.upper = new Map();
      const v = this.v;
      for (let i = this.n - 1; i >= 0; i--) {
        const cur = v.id_status?.[i] === 'renamed' ? v.id_current?.[i] : null;
        for (const x of [cur, v.alt?.[i], v.names?.[i], v.ids[i]]) if (x) this.upper.set(x.toUpperCase(), v.ids[i]);
      }
    }
    return this.upper.get(u) ?? null;
  }
  private upper: Map<string, string> | null = null;

  /** a symbol another gene of the dataset has too */
  dup(symbol: string | undefined): boolean {
    return !!symbol && (this.symCount.get(symbol) ?? 0) > 1;
  }

  /** The best `max` matches for `q` over every gene (gsRankLabels' order). */
  search(q: string, max: number): GeneHit[] {
    const u = q.trim().toUpperCase();
    if (!u) return [];
    const v = this.v;
    if (this.U.id.length !== this.n) {
      this.U = {
        id: v.ids.map((x) => x.toUpperCase()),
        sym: v.names ? v.names.map((x) => (x ? x.toUpperCase() : null)) : [],
        alt: v.alt ? v.alt.map((x) => (x ? x.toUpperCase() : null)) : [],
        cur: v.id_current ? v.id_current.map((x, i) => (x && v.id_status?.[i] === 'renamed' ? x.toUpperCase() : null)) : [],
        desc: v.descriptions ? v.descriptions.values.map((x) => x.toUpperCase()) : [],
      };
    }
    const U = this.U;
    const codes = v.descriptions?.codes;
    // tiers: id prefix, id contains, symbol prefix, symbol contains, other id ..., current id ..., description ...
    const tiers: GeneHit[][] = Array.from({ length: 10 }, () => []);
    const put = (t: number, i: number, field: GeneHit['field'], at: number) => {
      if (tiers[t].length < max) tiers[t].push({ ...this.labelAt(i), field, at, len: u.length });
    };
    for (let i = 0; i < this.n; i++) {
      let k = U.id[i].indexOf(u);
      if (k >= 0) {
        put(k === 0 ? 0 : 1, i, 'id', k);
        if (k === 0 && tiers[0].length >= max) break;
        continue;
      }
      const s = U.sym[i];
      if (s && (k = s.indexOf(u)) >= 0) {
        put(k === 0 ? 2 : 3, i, 'symbol', k);
        continue;
      }
      const a = U.alt[i];
      if (a && (k = a.indexOf(u)) >= 0) {
        put(k === 0 ? 4 : 5, i, 'alt', k);
        continue;
      }
      const cu = U.cur[i];
      if (cu && (k = cu.indexOf(u)) >= 0) {
        put(k === 0 ? 6 : 7, i, 'current', k);
        continue;
      }
      const c = codes ? codes[i] : -1;
      if (c >= 0 && (k = U.desc[c].indexOf(u)) >= 0) put(k === 0 ? 8 : 9, i, 'desc', k);
    }
    return tiers.flat().slice(0, max);
  }
}

// ---------------------------------------------------------------- search

/** A search match: the gene's label, the field matched and where (bold in the dropdown). */
export interface GeneHit extends GeneLabel {
  field: 'id' | 'symbol' | 'alt' | 'current' | 'desc';
  at: number;
  len: number;
}

/** Rank `rows` for `q` (gene-names.md "Lookup"; specs gene-aliases.md §4): the id, then the symbol, then the other id,
 *  then the current id, then the description; a hit on a higher field always ranks above a lower one, and within a
 *  field a prefix before a contains. At most `max`. */
export function gsRankLabels(q: string, rows: readonly GeneLabel[], max: number): GeneHit[] {
  const u = q.trim().toUpperCase();
  if (!u) return [];
  const tiers: GeneHit[][] = Array.from({ length: 10 }, () => []);
  const fields: [GeneHit['field'], 'id' | 'symbol' | 'altId' | 'current' | 'description'][] = [
    ['id', 'id'],
    ['symbol', 'symbol'],
    ['alt', 'altId'],
    ['current', 'current'],
    ['desc', 'description'],
  ];
  for (const r of rows) {
    for (let f = 0; f < fields.length; f++) {
      const k = (r[fields[f][1]] ?? '').toUpperCase().indexOf(u);
      if (k < 0) continue;
      tiers[f * 2 + (k === 0 ? 0 : 1)].push({ ...r, field: fields[f][0], at: k, len: u.length });
      break;
    }
  }
  return tiers.flat().slice(0, max);
}

/** A text cut where a hit matched: [before, match, after] ('' match: the field didn't match). */
export function hitParts(text: string, hit: Pick<GeneHit, 'at' | 'len'> | null): [string, string, string] {
  if (!hit || hit.at < 0 || hit.at >= text.length) return [text, '', ''];
  return [text.slice(0, hit.at), text.slice(hit.at, hit.at + hit.len), text.slice(hit.at + hit.len)];
}

// ---------------------------------------------------------------- display

/** The short text (chips, titles, tables): the symbol; "SAG1 · TGME49_233460" when another gene has the same symbol; the
 *  id when there's none. */
export const geneShort = (l: GeneLabel, dup = false) => (l.symbol ? (dup ? `${l.symbol} · ${l.id}` : l.symbol) : l.id);

/** Whether the short text is the id (shown in monospace). */
export const geneMono = (l: GeneLabel) => !l.symbol;

/** "A, B, C and 2 more": at most 3 ids, then how many more. */
export function fewIds(ids: readonly string[], n = 3): string {
  return ids.length > n ? `${ids.slice(0, n).join(', ')} and ${ids.length - n} more` : ids.join(', ');
}

/** The tooltip's id line, muted, last (specs gene-aliases.md §4): "Renamed ID · gene info from PlasmoDB 72", "Ambiguous
 *  ID · maps to A, B" (candidates not recorded: "… · maps to several genes in PlasmoDB 72"), "Unknown ID · not in
 *  PlasmoDB 72"; without a release: the status alone ("Renamed ID", "Unknown ID"). '' for Same or none. */
export function idStatusLine(l: GeneLabel): string {
  const T = GENE_ID_TEXT;
  const r = l.release ?? '';
  if (l.status === 'renamed') return r ? `${T.status.renamed} · ${T.from(r)}` : T.status.renamed;
  if (l.status === 'ambiguous') return `${T.status.ambiguous} · ${l.targets?.length ? T.mapsTo(fewIds(l.targets)) : T.several(r)}`;
  if (l.status === 'unknown') return r ? `${T.status.unknown} · ${T.notIn(r)}` : T.status.unknown;
  return '';
}

/** The tooltip: "SAG1 · TGME49_233460" (the id with its other id, else the id), the description on a second line (a
 *  renamed gene without one: "now <current id>"), then the id status line (idStatusLine). */
export function geneTip(l: GeneLabel): string {
  const head = l.symbol ? `${l.symbol} · ${l.id}` : l.altId ? `${l.id} · ${l.altId}` : l.id;
  const desc = l.description ?? (l.status === 'renamed' && l.current ? GENE_ID_TEXT.now(l.current) : '');
  return [head, desc, idStatusLine(l)].filter(Boolean).join('\n');
}

/** The mark a gene's text carries (GeneIdMark): renamed, ambiguous; null for unknown, Same or none. */
export const geneMark = (l: Pick<GeneLabel, 'status'>): 'renamed' | 'ambiguous' | null =>
  l.status === 'renamed' || l.status === 'ambiguous' ? l.status : null;

/** A History param: "SAG1 (TGME49_233460)"; the id when there's no symbol. */
export const geneHistory = (l: GeneLabel) => (l.symbol ? `${l.symbol} (${l.id})` : l.id);

/** The dropdown's two lines: line 1 the symbol (ink) and the id (mono, muted), or the id (mono, ink) and its other id;
 *  line 2 the description ('' : one line). */
export function geneRows(l: GeneLabel): { main: string; mainMono: boolean; sub: string; desc: string } {
  return l.symbol ? { main: l.symbol, mainMono: false, sub: l.id, desc: l.description ?? '' } : { main: l.id, mainMono: true, sub: l.altId ?? '', desc: l.description ?? '' };
}

/** A search row's line 2 and where the query is bold in it (specs gene-aliases.md §4): the description, as written (a
 *  renamed gene's ends " · now <current id>"); a hit on the current id is bold inside "now <current id>", which is
 *  added when the description lacks it (Descriptions from None: line 2 reads "now <current id>" only then). */
export function hitLine2(h: GeneHit): { text: string; at: number; len: number } {
  const desc = h.description ?? '';
  if (h.field === 'desc') return { text: desc, at: h.at, len: h.len };
  if (h.field !== 'current' || !h.current) return { text: desc, at: -1, len: 0 };
  const now = GENE_ID_TEXT.now(h.current);
  const k = desc.lastIndexOf(now);
  const text = k >= 0 ? desc : desc ? `${desc} · ${now}` : now;
  const base = (k >= 0 ? k : text.length - now.length) + now.length - h.current.length;
  return { text, at: base + h.at, len: h.len };
}

/** A search row's accessible name when it carries a mark: "AMA1, PF3D7_0412300, renamed, now PF3D7_0412350"; null
 *  otherwise (the row's text names it). */
export function geneHitName(l: GeneLabel): string | null {
  const m = geneMark(l);
  if (!m) return null;
  const r = geneRows(l);
  return [r.main, r.sub, GENE_ID_TEXT.word[m], m === 'renamed' && l.current ? GENE_ID_TEXT.now(l.current) : ''].filter(Boolean).join(', ');
}

/** The CSV columns for genes: gene_id and symbol always, gene_id_current and gene_id_status after them while the
 *  dataset has id statuses (`hasStatus`), description when there is one (`hasDesc`: whether any gene of the dataset
 *  has a description). */
export function geneCsvCols(hasDesc: boolean, hasStatus = false): string[] {
  return ['gene_id', 'symbol', ...(hasStatus ? ['gene_id_current', 'gene_id_status'] : []), ...(hasDesc ? ['description'] : [])];
}

/** A gene's CSV values in geneCsvCols' order. `symbols`: var_names are symbols (gene_id: the other id when there is
 *  one); else gene_id is the var_name and symbol the names column's value ('' when none). `status`: the gene's id
 *  status as written (Same included; undefined: the dataset has none, no columns): gene_id_current is the current id
 *  of a renamed gene, gene_id for Same, '' otherwise. */
export function geneCsvVals(l: GeneLabel, hasDesc: boolean, symbols: boolean, status?: IdStatusValue | null): string[] {
  const base = symbols ? [l.altId ?? l.id, l.id] : [l.id, l.symbol ?? ''];
  const st = status === undefined ? [] : [status === 'renamed' ? (l.current ?? '') : status === 'same' ? base[0] : '', status ?? ''];
  return [...base, ...st, ...(hasDesc ? [l.description ?? ''] : [])];
}
