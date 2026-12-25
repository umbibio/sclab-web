// Enrichment results (Enrichment.dc.html, layouts/enrichment-mock.md "Results view" and "Inspector · Results"): the
// pure parts of the view, shared by the plot tab, History & tables and the inspector's compact view. Numbers and
// texts as the board computes them (fmtQ, the dot sizes, the captions, the summary line).
import type { EnrichmentInfo, EnrichmentRow, ResultInfo } from '../backend';

const fmt = (n: number) => n.toLocaleString('en-US');
export const plural = (n: number, one: string, many: string) => `${fmt(n)} ${n === 1 ? one : many}`;

/** q as the board writes it: "2.0e-14" below 0.001, else two significant digits ("0.21"), "1.0" from 0.995; "—" NA. */
export function fmtQ(q: number | null | undefined): string {
  if (q === null || q === undefined || !Number.isFinite(q)) return '—';
  if (q >= 0.001) return q >= 0.995 ? '1.0' : String(Number(q.toPrecision(2)));
  let e = Math.floor(Math.log10(q));
  let m = q / 10 ** e;
  if (m >= 9.95) {
    m = 1;
    e += 1;
  }
  return `${m.toFixed(1)}e${e}`;
}

/** −log10 q (q 0 counts as 1e-300). */
export const lq = (q: number) => -Math.log10(Math.max(q, 1e-300));

/** A Dots plot dot's diameter in px for `k` genes (GSEA: leading edge) of the largest `kMax`. */
export const dotSize = (k: number, kMax: number) => Math.round(5 + 11 * Math.sqrt(k / Math.max(1, kMax)));

/** The legend's Genes found sizes: a quarter, half and all of `kMax`, distinct. */
export const sizeKeys = (kMax: number) => [Math.max(1, Math.round(kMax / 4)), Math.max(1, Math.round(kMax / 2)), kMax].filter((k, i, a) => a.indexOf(k) === i);

/** The plot's caption: "Top 20 terms by q" / "Top term by q" (Dots), "Top 8 terms per list" (Bars). */
export const figCaption = (fig: 'dots' | 'bars', nTerms: number) => (fig === 'bars' ? 'Top 8 terms per list' : nTerms === 1 ? 'Top term by q' : `Top ${nTerms} terms by q`);

/** "6 lists · 2,416 tests · 42 significant" */
export const enrichmentMeta = (e: EnrichmentInfo) => `${plural(e.lists.length, 'list', 'lists')} · ${plural(e.n_tests, 'test', 'tests')} · ${fmt(e.n_sig)} significant`;

/** A list as the view names it, in two parts: `base` "leiden 2" (the DE result's group column and the contrast's group,
 *  " vs <reference>" unless rest, "<identity> · " first per identity unless `noIdent`) and `dir` "up" / "down" (ORA's DE
 *  lists; else null); a gene list is its name. */
export function listParts(e: EnrichmentInfo, l: { list: string; direction: 'up' | 'down' | null }, noIdent = false): { base: string; dir: 'up' | 'down' | null } {
  if (!e.de) return { base: l.list, dir: null };
  const m = /^(.+?): (.+)$/.exec(l.list);
  const [ident, contrast] = m ? [m[1], m[2]] : [null, l.list];
  // "3_vs_rest" -> 3 and rest (resultKinds groupParts; not imported: resultKinds imports this file)
  const i = contrast.indexOf('_vs_');
  const g = i < 0 ? { cnd: contrast, ref: 'rest' } : { cnd: contrast.slice(0, i), ref: contrast.slice(i + 4) };
  let base = e.de.group_key ? `${e.de.group_key} ${g.cnd}` : g.cnd;
  if (g.ref !== 'rest') base += ` vs ${g.ref}`;
  if (ident && !noIdent) base = `${ident} · ${base}`;
  return { base, dir: l.direction };
}

/** A list's full label: "leiden 2 · up", "<identity> · leiden 2 · up"; a gene list its name. */
export function listLabel(e: EnrichmentInfo, l: { list: string; direction: 'up' | 'down' | null }): string {
  const { base, dir } = listParts(e, l);
  return dir ? `${base} · ${dir}` : base;
}

/** Labels of the lists by id. */
export const listLabels = (e: EnrichmentInfo): Record<string, string> => Object.fromEntries(e.lists.map((l) => [l.id, listLabel(e, l)]));

/** The identity every DE list shares ("<identity>: <contrast>"), else null: the short labels leave it out. */
function sharedIdent(e: EnrichmentInfo): string | null {
  if (!e.de || !e.lists.length) return null;
  const ids = e.lists.map((l) => /^(.+?): /.exec(l.list)?.[1] ?? null);
  return ids[0] !== null && ids.every((x) => x === ids[0]) ? ids[0] : null;
}

/** Short labels of the lists by id (the Dots column heads, the table's List column): parts as listParts, without the
 *  "<identity> · " every list shares. Full labels (listLabels) go in the tooltips. */
export function shortListParts(e: EnrichmentInfo): Record<string, { base: string; dir: 'up' | 'down' | null }> {
  const drop = sharedIdent(e) !== null;
  return Object.fromEntries(e.lists.map((l) => [l.id, listParts(e, l, drop)]));
}
export const shortListLabels = (e: EnrichmentInfo): Record<string, string> =>
  Object.fromEntries(Object.entries(shortListParts(e)).map(([id, p]) => [id, p.dir ? `${p.base} · ${p.dir}` : p.base]));

/** Labels of the collections by id: the short name ("GO BP", a custom collection's name), with " · <species>" when
 *  another collection has the same short name ("GO BP · Human", "GO BP · T. gondii"). `genome` names a component
 *  (state/geneSetSteps genomeName: the species' short name). */
export function collLabels(e: EnrichmentInfo, genome: (id: string) => string = (id) => id): Record<string, string> {
  const out: Record<string, string> = {};
  for (const c of e.collections) {
    const shared = e.collections.some((d) => d !== c && d.short === c.short);
    out[c.id] = shared && c.component ? `${c.short} · ${genome(c.component)}` : c.short;
  }
  return out;
}

/** A result's title (the view's header, its plot tab): an automatic name ("Enrichment · ORA · GO BP", the run without a
 *  Name) is made again from collLabels, so collections whose names collide carry their species ("Enrichment · ORA ·
 *  GO BP · Human + GO BP · T. gondii"), its " (2)" kept; a Name the user gave stays. */
export function resultTitle(info: ResultInfo, genome?: (id: string) => string): string {
  const e = info.enrichment;
  if (!e || String(info.params?.name ?? '').trim()) return info.name;
  const labels = [...new Set(e.collections.map((c) => collLabels(e, genome)[c.id]))];
  if (!labels.length) return info.name;
  const rep = / \(\d+\)$/.exec(info.name)?.[0] ?? '';
  return `Enrichment · ${e.method === 'gsea' ? 'GSEA' : 'ORA'} · ${labels.join(' + ')}${rep}`;
}

/** The muted id after a term: its GO id, else "custom set". */
export const termIdText = (setId: string) => (/^GO:/.test(setId) ? setId : 'custom set');

/** A row's identity in the view (the expanded row). */
export const rowId = (r: { list: string; collection: string; set_id: string }) => `${r.list}|${r.collection}|${r.set_id}`;

/** Genes column: "12 of 180" (ORA: found of the set size; GSEA: leading edge of the set size). */
export function genesText(r: EnrichmentRow, gsea: boolean): string {
  const [a, b] = gsea ? [r.n_le ?? r.leading_edge.length, r.size] : [r.k, r.K];
  return a === null || b === null ? '—' : `${fmt(a)} of ${fmt(b)}`;
}

/** Odds ratio "8.4" (ORA; "∞" infinite), NES "−1.68" with a true minus (GSEA); "—" NA. */
export function effText(r: EnrichmentRow, gsea: boolean): string {
  const v = gsea ? r.NES : r.odds_ratio;
  if (v === null || Number.isNaN(v)) return '—';
  if (!Number.isFinite(v)) return v > 0 ? '∞' : '−∞';
  return gsea ? `${v < 0 ? '−' : ''}${Math.abs(v).toFixed(2)}` : v.toFixed(1);
}

/** The number params as the summary writes them: 1 → "1.0", 0.05 → "0.05", 10000 → "10,000" (whole). */
const dec = (v: unknown) => (typeof v === 'number' ? (Number.isInteger(v) ? v.toFixed(1) : String(v)) : String(v));
const whole = (v: unknown) => (typeof v === 'number' ? fmt(v) : String(v));

const RANK_BY: Record<string, string> = { signed_p: 'signed p', logFC: 'log2 fold change', logfc: 'log2 fold change', score: 'score' };

/** The muted parameter line under the header (spec "Results view"): ORA "DE · leiden · 3 groups vs rest · both ·
 *  adjusted p below 0.05 · |log2 fold change| above 1.0 · one-sided · set size 3 or more · q below 0.05"; GSEA "… ·
 *  ranked by signed p · 10,000 permutations · seed 0 · set size 15–500 · q below 0.05"; gene lists start "Gene lists".
 *  `deName`: the DE result's name (else "DE"). Params as sclab's Enrichment step records them. */
export function enrichmentSummary(info: ResultInfo, deName: string | null): string {
  const e = info.enrichment;
  const p = info.params;
  const gsea = e?.method === 'gsea' || p.method === 'gsea';
  const fromDe = e ? !!e.de : !!p.de_key;
  const out: string[] = [];
  if (!fromDe) out.push('Gene lists');
  else {
    out.push(deName || 'DE');
    if (!gsea && p.direction) out.push(String(p.direction));
  }
  if (!gsea) {
    if (fromDe && p.padj != null) out.push(`adjusted p below ${dec(p.padj)}`);
    if (fromDe && p.logfc != null) out.push(`|log2 fold change| above ${dec(p.logfc)}`);
    out.push(p.alternative === 'two-sided' ? 'two-sided' : 'one-sided');
  } else {
    if (p.rank_by != null) out.push(`ranked by ${RANK_BY[String(p.rank_by)] ?? String(p.rank_by)}`);
    if (p.nperm != null) out.push(`${whole(p.nperm)} permutations`);
    if (p.seed != null) out.push(`seed ${p.seed}`);
  }
  const min = p.min_size ?? (gsea ? 15 : 3);
  const max = p.max_size;
  out.push(max === null || max === undefined || max === 0 || max === '' ? `set size ${min} or more` : `set size ${min}–${max}`);
  out.push(`q below ${e?.alpha ?? p.alpha ?? 0.05}`);
  return out.join(' · ');
}

/** Export TSV's file name: the result's name lowercased, every run of other characters "_" ("enrichment_ora_go_bp.tsv"). */
export const exportFileName = (name: string) => `${name.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || 'enrichment'}.tsv`;

/** The table as TSV: a header line, then the rows (NA empty; tabs and line breaks in a value become spaces). */
export function tsvText(columns: string[], rows: (string | number | boolean | null)[][]): string {
  const cell = (v: string | number | boolean | null) => (v === null || v === undefined ? '' : String(v).replace(/[\t\r\n]+/g, ' '));
  return [columns.map(cell).join('\t'), ...rows.map((r) => r.map(cell).join('\t'))].join('\n') + '\n';
}

/** The table's sort keys ("effect": odds ratio or NES) and the direction of a header's first click: counts and effects
 *  largest first, the rest ascending. */
export type SortKey = 'term' | 'list' | 'genes' | 'effect' | 'q' | 'q_global';
export const firstDesc = (k: SortKey) => k === 'genes' || k === 'effect';

/** The table's columns: sort key, label, header tooltip, numeric (right-aligned). */
export function tableColumns(gsea: boolean): { key: SortKey; label: string; tip: string; num: boolean }[] {
  return [
    { key: 'term', label: 'Term', tip: 'Term', num: false },
    { key: 'list', label: 'List', tip: 'List', num: false },
    gsea
      ? { key: 'genes', label: 'Leading edge', tip: 'Leading-edge genes of the set size', num: true }
      : { key: 'genes', label: 'Genes', tip: 'Genes found of the set size', num: true },
    { key: 'effect', label: gsea ? 'NES' : 'Odds ratio', tip: gsea ? 'NES' : 'Odds ratio', num: true },
    { key: 'q', label: 'q', tip: 'q within the list and collection', num: true },
    { key: 'q_global', label: 'q (all lists)', tip: 'q across every list and collection', num: true },
  ];
}

/** The table's empty line: Significant only hid every row: "No terms with q below 0.05 · Show all rows"; else "No terms
 *  match · Clear filters". `base`: rows after the filters but Significant only. */
export function emptyState(sigOnly: boolean, base: number, alpha: number): { text: string; label: string; act: 'all' | 'clear' } {
  return sigOnly && base > 0 ? { text: `No terms with q below ${alpha}`, label: 'Show all rows', act: 'all' } : { text: 'No terms match', label: 'Clear filters', act: 'clear' };
}

/** "50 of 2,416 shown" */
export const moreText = (shown: number, total: number) => `${fmt(shown)} of ${fmt(total)} shown`;

/** "42 of 2,416": the rows the filters keep of every test. */
export const countText = (total: number, nTests: number) => `${fmt(total)} of ${fmt(nTests)}`;

/** Rows a page shows, and Show more's step. */
export const ROWS_STEP = 50;
