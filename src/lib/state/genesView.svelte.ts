// The Genomes genes view (specs genomes-gene-table.md): a page level inside a reference. A gene set's genes, a GO
// term's, or a component's (its gene table) as a read-only table with search, sort, selection, Copy and Download CSV;
// a GO collection's terms as a table whose rows open a term. Rules: src/lib/genesView.ts; the page and its navigation:
// state/genomesPage.svelte.ts; the view: ui/genomes/GenesView.svelte.
import { libRef } from '../files';
import { parseQuery, plainRanges, type Query, type Ranges } from '../geneFind';
import { componentView, isCollection, REF_TEXT as T, collectionRule, groupTitle, setRule, type ComponentView, type GeneIndex, type GeneSet, type GeneSetCollection } from '../references';
import {
  currentOf,
  findOf,
  geneCols,
  geneOrder,
  genesFile,
  geneTable,
  namesOf,
  nextSort,
  pairsFile,
  pairTable,
  resolveRows,
  scopeOf,
  searchRows,
  statusCounts,
  tableRows,
  termFind,
  termOrder,
  termsFile,
  termTable,
  type AliasTable,
  type GeneCols,
  type GeneRow,
  type SortState,
  type TermRow,
} from '../genesView';
import { lineList, tsvCell } from '../csvSafe';
import { saveText } from '../download';
import { genomeStore } from './genomes.svelte';
import { library } from './references.svelte';
import { tableCsv } from './resultViews.svelte';
import { toErrorInfo } from './runtime.svelte';
import { toasts } from './toasts.svelte';

/** The alias table of a component's release, once the gene-aliases work reads them from Files (null: none; the Status
 *  column then has Unknown only, and there is no Current ID). Mock switches and tests set it. The same object while it
 *  is unchanged (the rows are kept until it changes). */
export const geneAliases = {
  of: (_genome: string): AliasTable | null => null,
};

/** One memo: `fn` again only when one of `keys` changed (identity). */
class Memo<V> {
  private keys: unknown[] | null = null;
  private v!: V;
  get(keys: unknown[], fn: () => V): V {
    if (!this.keys || keys.length !== this.keys.length || keys.some((k, i) => k !== this.keys![i])) {
      this.v = fn();
      this.keys = keys;
    }
    return this.v;
  }
}

const firstLine = (e: unknown) => toErrorInfo(e).message.split('\n')[0];
const tsv = (columns: string[], rows: readonly (readonly (string | number)[])[]) => [columns, ...rows].map((r) => r.map(tsvCell).join('\t')).join('\n');
const csv = (columns: string[], rows: unknown[][]) => tableCsv({ type: 'table', title: null, columns, rows, total_rows: rows.length, download_name: null });

async function copy(text: string, done: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    toasts.push('success', done);
    return true;
  } catch {
    toasts.push('error', T.copyBlocked);
    return false;
  }
}

function download(file: string, text: () => string): boolean {
  try {
    saveText(file, text(), 'text/csv');
    toasts.push('success', T.downloaded(file));
    return true;
  } catch (e) {
    toasts.push('error', T.cantDownload(file, firstLine(e)));
    return false;
  }
}

/** The search field: its text, and the query searched 200 ms after typing stops. */
class Search {
  text = $state('');
  applied = $state('');
  private timer: ReturnType<typeof setTimeout> | null = null;
  /** ms after typing stops */
  static delay = 200;

  set(t: string) {
    this.text = t;
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => this.run(), Search.delay);
  }

  run() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.applied = this.text;
  }

  /** Escape: the text goes; false when there was none */
  clear(): boolean {
    if (!this.text) return false;
    this.text = '';
    this.run();
    return true;
  }

  /** the query (null: none); 'quote' an unclosed quote */
  get query(): Query | null | 'quote' {
    const p = parseQuery(this.applied);
    if (!p.ok) return 'quote';
    return p.empty ? null : p.query;
  }
}

export type GenesSource = { kind: 'set'; set: string } | { kind: 'term'; coll: string; term: string } | { kind: 'component'; genome: string };

/** A genes table: a set's, a term's or a component's genes. */
export class GenesView {
  readonly kind = 'genes';
  readonly search = new Search();
  sort = $state.raw<SortState>(null);
  /** row indexes ticked (by hand); the shown ones count */
  selected = $state.raw<ReadonlySet<number>>(new Set());
  menu = $state(false);
  /** bumped to put the focus on ⋯ (Escape closed the menu) */
  focusMore = $state(0);
  /** the last toggled row (Shift+click's anchor), -1 none */
  anchor = -1;
  /** the list's tab stop (a position in `shown`) */
  cur = $state(0);
  /** bumped to put the focus on the view's title (after Save from Edit) */
  focusTitle = $state(0);
  private mRows = new Memo<GeneRow[]>();
  private mFind = new Memo<ReturnType<typeof findOf>>();
  private mHits = new Memo<Set<number> | null>();
  private mOrder = new Memo<number[]>();
  private mShown = new Memo<number[]>();

  constructor(
    readonly src: GenesSource,
    readonly refId: string,
  ) {}

  get key(): string {
    const s = this.src;
    return s.kind === 'set' ? `set:${s.set}` : s.kind === 'term' ? `term:${s.coll}:${s.term}` : `component:${s.genome}`;
  }

  get ref() {
    return library.get(this.refId);
  }

  /** the set, the term (with its collection), or null */
  get set(): GeneSet | null {
    const s = this.src;
    if (s.kind === 'set') {
      const x = library.sets.find((v) => v.id === s.set);
      return x && !isCollection(x) ? x : null;
    }
    if (s.kind === 'term') return this.coll?.sets.find((v) => v.id === s.term) ?? null;
    return null;
  }

  get coll(): GeneSetCollection | null {
    const s = this.src;
    if (s.kind !== 'term') return null;
    const c = library.collections.find((v) => v.id === s.coll);
    return c ?? null;
  }

  /** the component whose gene table the rows are read against */
  get genome(): string {
    const s = this.src;
    if (s.kind === 'component') return s.genome;
    return (s.kind === 'term' ? this.coll?.component : this.set?.component) ?? '';
  }

  get view(): ComponentView | null {
    const c = this.ref?.components.find((x) => x.genome === this.genome);
    return c ? componentView(genomeStore.reg, c) : null;
  }

  /** the set (term, component) is still there: else the page goes back to the reference */
  get alive(): boolean {
    if (!this.ref) return false;
    if (this.src.kind === 'component') return !!this.view;
    return !!this.set;
  }

  /** a custom set: Edit */
  get editable(): boolean {
    const s = this.set;
    return this.src.kind === 'set' && !!s && s.source.kind === 'custom';
  }

  get title(): string {
    return this.src.kind === 'component' ? T.genesLabel : (this.set?.name ?? '');
  }

  get back(): string {
    return this.src.kind === 'term' ? T.backTo(this.coll?.name ?? '') : T.backTo(this.ref?.name ?? '');
  }

  /** "Enrichment · Toxoplasma gondii · ME49 · List"; a term "GO:0006412 · GO · biological process · Toxoplasma gondii ·
   *  ME49"; a component "Toxoplasma gondii · ME49 · ToxoDB 68" */
  get line(): string {
    const v = this.view;
    const grp = v ? groupTitle(v) : '';
    if (this.src.kind === 'component') return [v?.species, v?.tag, v?.release].filter(Boolean).join(' · ');
    const s = this.set;
    if (!s) return '';
    if (this.src.kind === 'term') return [s.id, this.coll?.name, grp].filter(Boolean).join(' · ');
    return [T.tabs[s.kind], grp, setRule(s.source.kind === 'custom' ? library.rule(s.id) : s.genes)].filter(Boolean).join(' · ');
  }

  get tablePath(): string {
    return this.view?.table ?? '';
  }

  /** the component's gene table read (null: none, being read, unreadable) */
  get index(): GeneIndex | null {
    const p = this.tablePath;
    return p ? (library.indexes[p] ?? null) : null;
  }

  /** 'missing': no gene table (or not a library file) */
  get tableState(): 'ready' | 'reading' | 'missing' | 'error' {
    const p = this.tablePath;
    if (!p) return 'missing';
    if (library.indexes[p]) return 'ready';
    if (library.indexErrors[p]) return 'error';
    return p in library.indexes ? 'missing' : 'reading';
  }

  /** "Can't read ME49_genes.tsv · …" */
  get tableError(): string {
    const p = this.tablePath;
    const e = p ? library.indexErrors[p] : '';
    return e ? T.cantRead(libRef(p)?.name ?? p, e) : '';
  }

  /** the component has an annotation release to hold a gene table (Load gene table) */
  get canLoadTable(): boolean {
    const v = this.view;
    return !!v?.annotation && genomeStore.reg.annotations.some((a) => a.id === v.annotation);
  }

  get componentName(): string {
    return this.view?.tag ?? '';
  }

  /** the release the tooltips name ("ToxoDB 68"; a table without one: its file name) */
  get release(): string {
    return this.view?.release || (libRef(this.tablePath)?.name ?? '');
  }

  get aliases(): AliasTable | null {
    return this.index ? geneAliases.of(this.genome) : null;
  }

  /** the gene table read (again after a failure: on every opening) */
  open() {
    const p = this.tablePath;
    if (p && !(p in library.indexes)) void library.loadIndex(p);
  }

  // ------------------------------------------------------------ rows

  get rows(): GeneRow[] {
    const ix = this.index;
    const al = this.aliases;
    if (this.src.kind === 'component') return this.mRows.get([ix], () => (ix ? tableRows(ix) : []));
    const genes = this.set?.genes ?? [];
    return this.mRows.get([genes, ix, al], () => resolveRows(genes, ix, al));
  }

  get cols(): GeneCols {
    return geneCols(this.rows, this.index, this.aliases);
  }

  get counts() {
    return statusCounts(this.rows);
  }

  /** the search's query (null none, 'quote' unclosed) */
  get query(): Query | null | 'quote' {
    return this.search.query;
  }

  /** the rows shown, in table order (indexes into rows) */
  get shown(): number[] {
    const rows = this.rows;
    const find = this.mFind.get([rows], () => findOf(rows));
    const q = this.query;
    const hits = this.mHits.get([find, this.search.applied], () => searchRows(find, q === 'quote' ? null : q));
    const order = this.mOrder.get([rows, this.sort], () => geneOrder(rows, this.sort));
    return this.mShown.get([order, hits], () => (hits ? order.filter((i) => hits.has(i)) : order));
  }

  /** the highlights of one text */
  marks(text: string): Ranges {
    const q = this.query;
    return q && q !== 'quote' ? plainRanges(text, q) : [];
  }

  sortBy(column: string) {
    this.sort = nextSort(this.sort, column);
  }

  // ------------------------------------------------------------ selection

  /** the shown rows ticked */
  get picked(): number[] {
    return this.shown.filter((i) => this.selected.has(i));
  }

  /** A row's box: Shift extends from the last toggled row (over the shown rows) to this one, to its new state. */
  toggle(i: number, shift = false) {
    const next = new Set(this.selected);
    const on = !next.has(i);
    const shown = this.shown;
    const a = shift && this.anchor >= 0 ? shown.indexOf(this.anchor) : -1;
    const b = shown.indexOf(i);
    if (a >= 0 && b >= 0) {
      for (let k = Math.min(a, b); k <= Math.max(a, b); k++) {
        if (on) next.add(shown[k]);
        else next.delete(shown[k]);
      }
    } else if (on) next.add(i);
    else next.delete(i);
    this.selected = next;
    this.anchor = i;
  }

  /** All / None: every shown row */
  setAll(on: boolean) {
    const next = new Set(this.selected);
    for (const i of this.shown) {
      if (on) next.add(i);
      else next.delete(i);
    }
    this.selected = next;
  }

  clearSelection() {
    this.selected = new Set();
    this.anchor = -1;
  }

  // ------------------------------------------------------------ copy, download

  /** what Copy and Download take */
  get scope() {
    const s = scopeOf(this.shown, this.selected);
    const kind = s.kind === 'shown' && this.shown.length === this.rows.length && !this.search.applied.trim() ? 'all' : s.kind;
    return { rows: s.rows.map((i) => this.rows[i]), kind };
  }

  /** copy is off: no rows, or the table still being read */
  get copyOff(): boolean {
    return !this.scope.rows.length || this.tableState === 'reading';
  }

  get file(): string {
    const r = this.ref?.name ?? '';
    const s = this.src;
    return genesFile(r, s.kind === 'component' ? this.componentName : s.kind === 'term' ? s.term : (this.set?.name ?? ''));
  }

  async copyIds() {
    this.menu = false;
    const rows = this.scope.rows;
    if (!rows.length || this.copyOff) return;
    await copy(lineList(rows.map((r) => r.id)), T.copiedIds(rows.length));
  }

  async copyNames() {
    this.menu = false;
    if (this.copyOff) return;
    const n = namesOf(this.scope.rows);
    await copy(lineList(n.values), T.copiedNames(n.values.length, n.none));
  }

  async copyCurrent() {
    this.menu = false;
    if (this.copyOff) return;
    const n = currentOf(this.scope.rows);
    await copy(lineList(n.values), T.copiedCurrent(n.values.length, n.none));
  }

  async copyTable() {
    this.menu = false;
    if (this.copyOff) return;
    const t = geneTable(this.scope.rows, this.cols);
    await copy(tsv(t.columns, t.rows), T.copiedRows(t.rows.length));
  }

  download() {
    this.menu = false;
    if (this.copyOff) return false;
    const t = geneTable(this.scope.rows, this.cols);
    return download(this.file, () => csv(t.columns, t.rows));
  }

  /** leaving the view: the selection and the menu go (search and sort stay while the reference is open) */
  leave() {
    this.clearSelection();
    this.menu = false;
    this.cur = 0;
  }
}

/** A GO collection's terms: a row opens the term's genes. */
export class TermsView {
  readonly kind = 'terms';
  readonly search = new Search();
  sort = $state.raw<SortState>(null);
  menu = $state(false);
  /** bumped to put the focus on ⋯ (Escape closed the menu) */
  focusMore = $state(0);
  /** kept when a term opens, restored on the way back */
  scrollTop = 0;
  /** the term that was opened (the focus comes back to its row) */
  lastTerm = '';
  private mTerms = new Memo<TermRow[]>();
  private mFind = new Memo<ReturnType<typeof termFind>>();
  private mHits = new Memo<Set<number> | null>();
  private mOrder = new Memo<number[]>();
  private mShown = new Memo<number[]>();

  constructor(
    readonly coll: string,
    readonly refId: string,
  ) {}

  get key(): string {
    return `terms:${this.coll}`;
  }

  get ref() {
    return library.get(this.refId);
  }

  get collection(): GeneSetCollection | null {
    return library.collections.find((c) => c.id === this.coll) ?? null;
  }

  get alive(): boolean {
    return !!this.ref && !!this.collection;
  }

  get title(): string {
    return this.collection?.name ?? '';
  }

  get back(): string {
    return T.backTo(this.ref?.name ?? '');
  }

  get view(): ComponentView | null {
    const g = this.collection?.component;
    const c = this.ref?.components.find((x) => x.genome === g);
    return c ? componentView(genomeStore.reg, c) : null;
  }

  /** "Toxoplasma gondii · ME49 · GAF · ToxoDB 68 · terms from 2026-11-01" */
  get line(): string {
    const c = this.collection;
    const v = this.view;
    return [v ? groupTitle(v) : '', c ? collectionRule(c) : ''].filter(Boolean).join(' · ');
  }

  get terms(): TermRow[] {
    const sets = this.collection?.sets ?? [];
    return this.mTerms.get([sets], () => sets.map((s) => ({ id: s.id, name: s.name, genes: s.genes })));
  }

  get query(): Query | null | 'quote' {
    return this.search.query;
  }

  get shown(): number[] {
    const terms = this.terms;
    const find = this.mFind.get([terms], () => termFind(terms));
    const q = this.query;
    const hits = this.mHits.get([find, this.search.applied], () => searchRows(find, q === 'quote' ? null : q));
    const order = this.mOrder.get([terms, this.sort], () => termOrder(terms, this.sort));
    return this.mShown.get([order, hits], () => (hits ? order.filter((i) => hits.has(i)) : order));
  }

  marks(text: string): Ranges {
    const q = this.query;
    return q && q !== 'quote' ? plainRanges(text, q) : [];
  }

  /** Genes sorts high to low first; no sort is Term A to Z (a Term click goes Z to A next) */
  sortBy(column: string) {
    const next = nextSort(this.sort ?? { column: 'term', desc: false }, column, column === 'genes');
    this.sort = next?.column === 'term' && !next.desc ? null : next;
  }

  get scope() {
    const rows = this.shown.map((i) => this.terms[i]);
    return { rows, kind: rows.length === this.terms.length && !this.search.applied.trim() ? ('all' as const) : ('shown' as const) };
  }

  get copyOff(): boolean {
    return !this.scope.rows.length;
  }

  /** the gene table the term × gene download resolves genes with */
  get index(): GeneIndex | null {
    const p = this.view?.table ?? '';
    return p ? (library.indexes[p] ?? null) : null;
  }

  async copyIds() {
    this.menu = false;
    const rows = this.scope.rows;
    if (!rows.length) return;
    await copy(lineList(rows.map((r) => r.id)), T.copiedTermIds(rows.length));
  }

  async copyNames() {
    this.menu = false;
    const rows = this.scope.rows;
    if (!rows.length) return;
    await copy(lineList(rows.map((r) => r.name)), T.copiedNames(rows.length));
  }

  async copyTable() {
    this.menu = false;
    const rows = this.scope.rows;
    if (!rows.length) return;
    const t = termTable(rows);
    await copy(tsv(t.columns, t.rows), T.copiedRows(rows.length));
  }

  get termsFile(): string {
    return termsFile(this.ref?.name ?? '', this.title);
  }

  get pairsFile(): string {
    return pairsFile(this.ref?.name ?? '', this.title);
  }

  download() {
    this.menu = false;
    const rows = this.scope.rows;
    if (!rows.length) return false;
    const t = termTable(rows);
    return download(this.termsFile, () => csv(t.columns, t.rows));
  }

  downloadPairs() {
    this.menu = false;
    const rows = this.scope.rows;
    if (!rows.length) return false;
    const ix = this.index;
    return download(this.pairsFile, () => {
      const t = pairTable(rows, ix);
      return csv(t.columns, t.rows);
    });
  }

  open() {
    const p = this.view?.table ?? '';
    if (p && !(p in library.indexes)) void library.loadIndex(p);
  }

  leave() {
    this.menu = false;
  }
}

export type LevelView = GenesView | TermsView;
