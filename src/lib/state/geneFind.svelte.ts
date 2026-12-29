// Find genes in the gene set dialog (rules: src/lib/geneFind.ts): the section's open state (kept in this browser), and
// per dialog the query, the searched fields, the Regex chip, the results and the picks. The gene table is the one the
// Genes check already reads (library.loadIndex): nothing else is fetched.
import {
  appendEntries,
  inBox,
  newEntries,
  parseQuery,
  plainRanges,
  readBox,
  RegexSearch,
  regexError,
  searchPlain,
  type Box,
  type FindField,
  type FindFields,
  type FindTable,
  type Marks,
  type Query,
  type WorkerLike,
} from '../geneFind';
import { library } from './references.svelte';

const KEY = 'sclab.geneFind.open';

function readOpen(): boolean {
  try {
    return globalThis.localStorage?.getItem(KEY) === '1';
  } catch {
    return false;
  }
}

/** once opened, it stays open (this browser profile) */
class FindSection {
  open = $state(readOpen());

  set(open: boolean) {
    this.open = open;
    try {
      globalThis.localStorage?.setItem(KEY, open ? '1' : '0');
    } catch {
      /* private mode: this page only */
    }
  }
}

export const findSection = new FindSection();

export const findWorker = {
  /** tests: another worker */
  make: (): WorkerLike => new Worker(new URL('../geneFind.worker.ts', import.meta.url), { type: 'module' }) as unknown as WorkerLike,
};

export type FindResult =
  | { kind: 'empty' }
  /** `unmarked`: rows from here on have no highlights yet (a regex's, past the first 200) */
  | { kind: 'rows'; table: FindTable; rows: number[]; marks: (at: number) => Marks; unmarked?: { from: number; pattern: string; fields: FindFields } }
  | { kind: 'quote' }
  | { kind: 'invalid'; reason: string }
  | { kind: 'stopped' };

/** the dialog's Genes box and its component's gene table (SetDraft) */
export interface FindHost {
  readonly text: string;
  readonly tablePath: string;
  setText(t: string): void;
}

export class FindGenes {
  query = $state('');
  regex = $state(false);
  fields = $state.raw<FindFields>({ id: true, name: true, desc: true });
  result = $state.raw<FindResult>({ kind: 'empty' });
  /** a regex search is running: the rows shown are the last one's */
  busy = $state(false);
  /** rows unchecked by hand (every other match not in the set is checked) */
  unchecked = $state.raw<ReadonlySet<number>>(new Set());
  showAll = $state(false);
  /** "Added N genes", for 3 s */
  added = $state(0);
  private seq = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private addedTimer: ReturnType<typeof setTimeout> | null = null;
  private ran: FindTable | null = null;
  private search: RegexSearch | null = null;
  private box: { text: string; box: Box } | null = null;
  /** ms after typing stops */
  static delay = 200;

  constructor(private readonly host: FindHost) {}

  /** the component's gene table as read; null: none, not read yet or unreadable */
  get table(): FindTable | null {
    const p = this.host.tablePath;
    return p ? (library.indexes[p] ?? null) : null;
  }

  /** 'reading' while it is read (nothing to say yet) */
  get tableState(): 'ready' | 'reading' | 'missing' {
    if (this.table) return 'ready';
    const p = this.host.tablePath;
    return p && !(p in library.indexes) && !library.indexErrors[p] ? 'reading' : 'missing';
  }

  /** The table changed (or the section opened): read it if needed, and search it again. */
  sync() {
    const p = this.host.tablePath;
    if (p && !(p in library.indexes) && !library.indexErrors[p]) void library.loadIndex(p);
    const t = this.table;
    if (t !== this.ran) this.run();
  }

  setQuery(q: string) {
    this.query = q;
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => this.run(), FindGenes.delay);
  }

  /** the last one on stays on */
  toggleField(f: FindField) {
    const next = { ...this.fields, [f]: !this.fields[f] };
    if (!next.id && !next.name && !next.desc) return;
    this.fields = next;
    this.run();
  }

  toggleRegex() {
    this.regex = !this.regex;
    this.run();
  }

  /** Escape: the field's text goes first. false: nothing to clear (the dialog closes). */
  escape(): boolean {
    if (!findSection.open || !this.query) return false;
    this.query = '';
    this.run();
    return true;
  }

  private show(result: FindResult) {
    this.result = result;
    this.busy = false;
    this.unchecked = new Set();
    this.showAll = false;
  }

  run() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    const seq = ++this.seq;
    this.search?.cancel();
    const table = this.table;
    this.ran = table;
    if (!table || !this.query.trim()) return this.show({ kind: 'empty' });
    if (this.regex) return void this.runRegex(seq, table);
    const p = parseQuery(this.query);
    if (!p.ok) return this.show({ kind: 'quote' });
    if (p.empty) return this.show({ kind: 'empty' });
    const rows = searchPlain(table, p.query, this.fields);
    this.show({ kind: 'rows', table, rows, marks: this.plainMarks(table, rows, p.query) });
  }

  private plainMarks(t: FindTable, rows: number[], q: Query): (at: number) => Marks {
    const f = this.fields;
    return (at) => {
      const i = rows[at];
      return { id: f.id ? plainRanges(t.ids[i], q) : [], name: f.name ? plainRanges(t.names[i], q) : [], desc: f.desc ? plainRanges(t.descs?.[i] ?? '', q) : [] };
    };
  }

  private async runRegex(seq: number, table: FindTable) {
    const reason = regexError(this.query);
    if (reason) return this.show({ kind: 'invalid', reason });
    // the last rows stay (Add off) unless they are of another table
    if (this.result.kind === 'rows' && this.result.table !== table) this.show({ kind: 'empty' });
    this.busy = true;
    this.search ??= new RegexSearch(findWorker.make);
    const pattern = this.query;
    const fields = this.fields;
    const a = await this.search.run(table, pattern, fields);
    if (seq !== this.seq || a.kind === 'cancelled') return;
    if (a.kind === 'stopped') return this.show({ kind: 'stopped' });
    const unmarked = a.marks.length < a.rows.length ? { from: a.marks.length, pattern, fields } : undefined;
    this.show({ kind: 'rows', table, rows: a.rows, marks: (at) => a.marks[at] ?? {}, unmarked });
  }

  /** "Show all": every match listed; a regex's further highlights asked for (left out if that runs too long) */
  async listAll() {
    this.showAll = true;
    const r = this.result;
    if (r.kind !== 'rows' || !r.unmarked || this.busy) return;
    const seq = this.seq;
    const a = await this.search?.run(r.table, r.unmarked.pattern, r.unmarked.fields, Infinity);
    if (seq !== this.seq || a?.kind !== 'done') return;
    this.result = { kind: 'rows', table: r.table, rows: r.rows, marks: (at) => a.marks[at] ?? {} };
  }

  // ---------------------------------------------------------------- the picks

  private get entries(): Box {
    const text = this.host.text;
    if (this.box?.text !== text) this.box = { text, box: readBox(text) };
    return this.box.box;
  }

  /** the matched rows of the current table that are in the set */
  get inSet(): Set<number> {
    const r = this.result;
    if (r.kind !== 'rows') return new Set();
    const box = this.entries;
    return new Set(r.rows.filter((i) => inBox(r.table, i, box)));
  }

  /** the checked rows Add takes */
  get picked(): number[] {
    const r = this.result;
    if (r.kind !== 'rows') return [];
    const inSet = this.inSet;
    return r.rows.filter((i) => !inSet.has(i) && !this.unchecked.has(i));
  }

  toggle(i: number) {
    const next = new Set(this.unchecked);
    if (!next.delete(i)) next.add(i);
    this.unchecked = next;
  }

  /** All / None, over every match (those not listed yet too) */
  setAll(on: boolean) {
    const r = this.result;
    if (r.kind !== 'rows') return;
    this.unchecked = new Set(on ? [] : r.rows);
  }

  /** "Add N genes": the picked genes to the end of the Genes box, in the identifier it uses */
  add() {
    const r = this.result;
    if (r.kind !== 'rows' || this.busy) return;
    const picked = this.picked;
    if (!picked.length) return;
    const entries = newEntries(r.table, picked, this.entries);
    this.host.setText(appendEntries(this.host.text, entries));
    this.added = picked.length;
    if (this.addedTimer) clearTimeout(this.addedTimer);
    this.addedTimer = setTimeout(() => (this.added = 0), 3000);
  }

  /** the dialog closed */
  dispose() {
    this.seq++;
    if (this.timer) clearTimeout(this.timer);
    if (this.addedTimer) clearTimeout(this.addedTimer);
    this.timer = this.addedTimer = null;
    this.ran = null;
    this.busy = false;
    this.search?.dispose();
  }
}
