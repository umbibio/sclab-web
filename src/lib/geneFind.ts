// "Find genes" in the gene set dialog (HANDOFF "Find genes in the gene set dialog"): the query language, the search over
// a component's gene table (ID, name, description), the highlights, and what "Add N genes" appends to the Genes box.
// Pure: no Svelte, no backend (scripts/test-gene-find.mjs).
//
// The query (case ignored): words, all must match (each in any searched field); "exact phrase"; OR between two terms
// (it binds them before the AND: `surface SAG OR SRS` is surface and (SAG or SRS)); -word excludes; * is any characters
// inside one field. No regex is built from a plain query, so none of it can backtrack. Regex mode is one pattern over
// each field, run in a worker the page ends after REGEX_LIMIT_MS (geneFind.worker.ts).
import { parseGeneList, stripVersion } from './backend/mockGeneSets.ts';

/** a gene table's searched columns (references.ts GeneIndex) */
export interface FindTable {
  ids: string[];
  names: string[];
  descs?: string[];
}
export type FindField = 'id' | 'name' | 'desc';
export const FIND_FIELDS: readonly FindField[] = ['id', 'name', 'desc'];
export type FindFields = Record<FindField, boolean>;

/** Over this many matches the count line turns amber. */
export const BROAD_OVER = 2000;
/** Rows listed before "Show all". */
export const SHOWN = 200;
export const REGEX_LIMIT_MS = 2000;

// ---------------------------------------------------------------- the query

/** A word or phrase: lowercased literals to be found in this order (a word's `*` splits it). */
export interface Term {
  parts: string[];
}
/** every group must match (one of its terms), no excluded term may */
export interface Query {
  all: Term[][];
  not: Term[];
}
export type Parsed = { ok: true; query: Query; empty: boolean } | { ok: false; error: 'quote' };

export function parseQuery(text: string): Parsed {
  const all: Term[][] = [];
  const not: Term[] = [];
  let or = false;
  const re = /\s*(-?)(?:"([^"]*)("?)|(\S+))/y;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    const [, minus, phrase, closed, word] = m;
    if (word === undefined && !closed) return { ok: false, error: 'quote' };
    if (!minus && word !== undefined && word.toLowerCase() === 'or') {
      or = all.length > 0;
      continue;
    }
    // a lone "-" (the pattern reads it as a word) names nothing
    if (!minus && word === '-') continue;
    const parts = (word === undefined ? [phrase] : word.split('*')).filter(Boolean).map((p) => p.toLowerCase());
    if (!parts.length) continue;
    if (minus) not.push({ parts });
    else if (or) all[all.length - 1].push({ parts });
    else all.push([{ parts }]);
    or = false;
  }
  return { ok: true, query: { all, not }, empty: !all.length && !not.length };
}

/** where the term ends when found in `hay` (lowercased) from `from`: [start, end], or null */
function find(hay: string, t: Term, from = 0): [number, number] | null {
  let start = -1;
  let at = from;
  for (const p of t.parts) {
    const i = hay.indexOf(p, at);
    if (i < 0) return null;
    if (start < 0) start = i;
    at = i + p.length;
  }
  return [start, at];
}

// ---------------------------------------------------------------- the search

const column = (t: FindTable, f: FindField): readonly string[] => (f === 'id' ? t.ids : f === 'name' ? t.names : (t.descs ?? []));

const lowered = new WeakMap<FindTable, Partial<Record<FindField, string[]>>>();
function lower(t: FindTable, f: FindField): string[] {
  let c = lowered.get(t);
  if (!c) lowered.set(t, (c = {}));
  return (c[f] ??= column(t, f).map((s) => s.toLowerCase()));
}

const loweredExtra = new WeakMap<readonly string[], string[]>();

/** The table's rows (their order) a plain query matches. `extra`: more columns searched, parallel to the rows (the
 *  Genomes genes view's current IDs). */
export function searchPlain(t: FindTable, q: Query, fields: FindFields, extra: readonly (readonly string[])[] = []): number[] {
  const more = extra.map((c) => {
    let l = loweredExtra.get(c);
    if (!l) loweredExtra.set(c, (l = c.map((s) => s.toLowerCase())));
    return l;
  });
  const cols = [...FIND_FIELDS.filter((f) => fields[f]).map((f) => lower(t, f)), ...more];
  const has = (i: number, term: Term) => {
    for (const c of cols) if (c[i] && find(c[i], term)) return true;
    return false;
  };
  const out: number[] = [];
  rows: for (let i = 0; i < t.ids.length; i++) {
    for (const g of q.all) {
      let any = false;
      for (const term of g)
        if (has(i, term)) {
          any = true;
          break;
        }
      if (!any) continue rows;
    }
    for (const term of q.not) if (has(i, term)) continue rows;
    out.push(i);
  }
  return out;
}

/** [start, end) pairs, flat and ascending: what to highlight in one text */
export type Ranges = number[];
export type Marks = Partial<Record<FindField, Ranges>>;

/** The query's terms in `text`, overlaps joined. */
export function plainRanges(text: string, q: Query): Ranges {
  const hay = text.toLowerCase();
  // a lowercase form of another length (İ): positions don't carry over
  if (hay.length !== text.length) return [];
  const found: [number, number][] = [];
  for (const g of q.all)
    for (const term of g)
      for (let r = find(hay, term); r; r = find(hay, term, r[1])) found.push(r);
  found.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const out: Ranges = [];
  for (const [s, e] of found) {
    if (out.length && s <= out[out.length - 1]) out[out.length - 1] = Math.max(out[out.length - 1], e);
    else out.push(s, e);
  }
  return out;
}

/** `text` cut at the ranges: [plain, marked, plain, marked, …, plain] */
export function markParts(text: string, ranges: Ranges = []): string[] {
  const out: string[] = [];
  let at = 0;
  for (let i = 0; i < ranges.length; i += 2) {
    out.push(text.slice(at, ranges[i]), text.slice(ranges[i], ranges[i + 1]));
    at = ranges[i + 1];
  }
  out.push(text.slice(at));
  return out;
}

// ---------------------------------------------------------------- regex

/** '' a pattern that compiles, else the browser's reason without its preamble ("Unterminated group") */
export function regexError(pattern: string): string {
  try {
    new RegExp(pattern, 'i');
    return '';
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return msg.replace(/^Invalid regular expression:\s*/i, '').replace(/^\/[\s\S]*\/[a-z]*:\s*/, '');
  }
}

/** highlights kept per text */
const MAX_MARKS = 100;

/** Regex mode: the rows where a searched field matches, and the highlights of the first `marked` of them (finding every
 *  one of them takes far longer than the search: only those listed). It may backtrack for ever: call it in the worker. */
export function searchRegex(t: FindTable, pattern: string, fields: FindFields, marked = SHOWN): { rows: number[]; marks: Marks[] } {
  const test = new RegExp(pattern, 'i');
  const re = new RegExp(pattern, 'gi');
  const cols = FIND_FIELDS.filter((f) => fields[f]).map((f) => [f, column(t, f)] as const);
  const rows: number[] = [];
  const marks: Marks[] = [];
  for (let i = 0; i < t.ids.length; i++) {
    if (rows.length >= marked) {
      for (const [, c] of cols)
        if (c[i] && test.test(c[i])) {
          rows.push(i);
          break;
        }
      continue;
    }
    let hit = false;
    const m: Marks = {};
    for (const [f, c] of cols) {
      const s = c[i];
      if (!s) continue;
      re.lastIndex = 0;
      const r: Ranges = [];
      for (let x = re.exec(s); x; x = re.exec(s)) {
        hit = true;
        if (x[0].length) r.push(x.index, x.index + x[0].length);
        else re.lastIndex++;
        if (r.length >= 2 * MAX_MARKS) break;
      }
      if (r.length) m[f] = r;
    }
    if (hit) rows.push(i), marks.push(m);
  }
  return { rows, marks };
}

/** to the worker: the table once, then searches; from it: `start` as a search begins (the limit's clock), then `done` */
export type ToWorker = { type: 'table'; table: FindTable } | { type: 'search'; id: number; pattern: string; fields: FindFields; marked: number };
export type FromWorker = { type: 'start'; id: number } | { type: 'done'; id: number; rows: number[]; marks: Marks[] };

export interface WorkerLike {
  postMessage(m: ToWorker): void;
  terminate(): void;
  onmessage: ((e: { data: FromWorker }) => void) | null;
  onerror: ((e: unknown) => void) | null;
}

export type RegexAnswer = { kind: 'done'; rows: number[]; marks: Marks[] } | { kind: 'stopped' } | { kind: 'cancelled' };

/** a worker that doesn't begin (its script never loads) */
const LOAD_LIMIT_MS = 15000;

/** Regex searches in one worker, ended when a search runs over `limit` ms, or a newer one replaces it while it runs. */
export class RegexSearch {
  private worker: WorkerLike | null = null;
  private sent: FindTable | null = null;
  private seq = 0;
  private pending: { id: number; end: (a: RegexAnswer) => void } | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;

  private readonly make: () => WorkerLike;
  private readonly limit: number;

  constructor(make: () => WorkerLike, limit = REGEX_LIMIT_MS) {
    this.make = make;
    this.limit = limit;
  }

  run(table: FindTable, pattern: string, fields: FindFields, marked = SHOWN): Promise<RegexAnswer> {
    this.cancel();
    return new Promise((resolve) => {
      const id = ++this.seq;
      this.pending = { id, end: resolve };
      try {
        const w = (this.worker ??= this.start());
        // only the three columns: a plain copy, not the store's object
        if (this.sent !== table) w.postMessage({ type: 'table', table: { ids: table.ids, names: table.names, descs: table.descs } });
        this.sent = table;
        this.clock(LOAD_LIMIT_MS);
        w.postMessage({ type: 'search', id, pattern, fields: { ...fields }, marked });
      } catch {
        this.finish({ kind: 'stopped' }, true);
      }
    });
  }

  /** a running search is dropped (and its worker, which may never come back) */
  cancel() {
    if (this.pending) this.finish({ kind: 'cancelled' }, true);
  }

  dispose() {
    this.cancel();
    this.kill();
  }

  private start(): WorkerLike {
    const w = this.make();
    w.onmessage = ({ data }) => {
      if (data.id !== this.pending?.id) return;
      if (data.type === 'start') this.clock(this.limit);
      else this.finish({ kind: 'done', rows: data.rows, marks: data.marks }, false);
    };
    w.onerror = () => this.finish({ kind: 'stopped' }, true);
    return w;
  }

  private clock(ms: number) {
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => this.finish({ kind: 'stopped' }, true), ms);
  }

  private finish(a: RegexAnswer, kill: boolean) {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    const p = this.pending;
    this.pending = null;
    if (kill) this.kill();
    p?.end(a);
  }

  private kill() {
    this.worker?.terminate();
    this.worker = null;
    this.sent = null;
  }
}

// ---------------------------------------------------------------- the Genes box

/** the box as sclab reads it: its entries (versions stripped) and the app's "X*" prefix rules */
export interface Box {
  plain: Set<string>;
  rules: string[];
}

export function readBox(text: string): Box {
  const entries = parseGeneList(text);
  const rule = (t: string) => t.length > 1 && t.endsWith('*');
  return { plain: new Set(entries.filter((t) => !rule(t)).map(stripVersion)), rules: entries.filter(rule).map((t) => t.slice(0, -1)) };
}

/** the row's gene is in the set: its ID or name is an entry, or a prefix rule takes it */
export function inBox(t: FindTable, i: number, box: Box): boolean {
  const id = t.ids[i];
  const name = t.names[i];
  if ((!!id && box.plain.has(stripVersion(id))) || (!!name && box.plain.has(stripVersion(name)))) return true;
  return box.rules.some((p) => id.startsWith(p) || (!!name && name.startsWith(p)));
}

const keys = new WeakMap<FindTable, { ids: Set<string>; names: Set<string>; repeated: Set<string> }>();
function tableKeys(t: FindTable) {
  let k = keys.get(t);
  if (!k) {
    const names = new Set<string>();
    const repeated = new Set<string>();
    for (const n of t.names) {
      if (!n) continue;
      const s = stripVersion(n);
      if (names.has(s)) repeated.add(s);
      else names.add(s);
    }
    keys.set(t, (k = { ids: new Set(t.ids.map(stripVersion)), names, repeated }));
  }
  return k;
}

/** Which identifier the box already uses: names when more of its entries name genes by name than by ID; else IDs (an
 *  empty box too: the ID is the stable key, gene-names.md). */
export function boxStyle(t: FindTable, box: Box): 'id' | 'name' {
  const k = tableKeys(t);
  let ids = 0;
  let names = 0;
  for (const e of box.plain) {
    if (k.ids.has(e)) ids++;
    else if (k.names.has(e)) names++;
  }
  for (const p of box.rules) {
    if (t.names.some((n) => n && n.startsWith(p))) names++;
    else if (t.ids.some((n) => n.startsWith(p))) ids++;
  }
  return names > ids ? 'name' : 'id';
}

/** a text the box reads back as itself: no separator, comment mark or prefix rule */
const writable = (s: string) => !!s && !/[\s,;#]/.test(s) && !(s.length > 1 && s.endsWith('*'));

/** The entry a row adds: its name (in a box of names, when only this gene has it), else its ID. */
export function geneEntry(t: FindTable, i: number, style: 'id' | 'name'): string {
  const id = t.ids[i];
  const name = t.names[i];
  const own = writable(name) && !tableKeys(t).repeated.has(stripVersion(name));
  if (style === 'name' && own) return name;
  return writable(id) ? id : writable(name) ? name : '';
}

/** the entries `rows` add to the box: those already there skipped, each once */
export function newEntries(t: FindTable, rows: readonly number[], box: Box): string[] {
  const style = boxStyle(t, box);
  const out = new Set<string>();
  for (const i of rows) {
    if (inBox(t, i, box)) continue;
    const e = geneEntry(t, i, style);
    if (e) out.add(e);
  }
  return [...out];
}

/** the box's text with the entries at its end, one per line */
export function appendEntries(text: string, entries: readonly string[]): string {
  if (!entries.length) return text;
  const head = text.replace(/\s+$/, '');
  return `${head}${head ? '\n' : ''}${entries.join('\n')}`;
}

// ---------------------------------------------------------------- the list

/** a proportional font's widths, roughly: for when no font can be measured (a render without a page) */
function roughWidth(s: string): number {
  let w = 0;
  for (const ch of s) w += 'MWmw@%'.includes(ch) ? 1.6 : /[A-Z0-9]/.test(ch) ? 1.15 : 'fijlrtI1.,:;!|\'()[] -'.includes(ch) ? 0.55 : 1;
  return w;
}

/** Of the listed rows' texts, the `k` widest by `width`: the list's columns are sized by them, so they keep one width
 *  whichever rows are drawn. */
export function widest(texts: readonly string[], rows: readonly number[], k = 12, width: (s: string) => number = roughWidth): string[] {
  const best: { text: string; w: number }[] = [];
  for (const i of rows) {
    const text = texts[i] ?? '';
    const w = width(text);
    if (best.length === k && w <= best[k - 1].w) continue;
    let at = best.length;
    while (at > 0 && best[at - 1].w < w) at--;
    best.splice(at, 0, { text, w });
    if (best.length > k) best.pop();
  }
  return best.map((b) => b.text);
}

/** The rows a windowed list draws, of `total`: those in [start, end) and `keep` (the tab stop, which may be out of
 *  view), in order, each with the count of rows left out before it; `tail`: left out after the last. */
export function drawnRows(total: number, win: { start: number; end: number }, keep: number): { rows: { at: number; gap: number }[]; tail: number } {
  const ats: number[] = [];
  const kept = keep >= 0 && keep < total;
  if (kept && keep < win.start) ats.push(keep);
  for (let at = win.start; at < Math.min(win.end, total); at++) ats.push(at);
  if (kept && keep >= win.end) ats.push(keep);
  let last = -1;
  const rows = ats.map((at) => {
    const gap = at - last - 1;
    last = at;
    return { at, gap };
  });
  return { rows, tail: total - last - 1 };
}
