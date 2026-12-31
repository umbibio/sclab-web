// Info › Sample › Species in sample (Mockups layouts/specs/organism-lookup.md): one row per species, each a lookup
// field over the Genomes library (the Add genome assistant's matcher, references.ts matchSpecies) with an explicit
// "Look up '…' in NCBI Taxonomy" row (taxonomy.ts; one request per choice, never as you type, never on a stray
// Enter), "Use '…' as a new species", the taxon ID tag ("NCBITaxon:5811"; a species of Mine: editable, else "Add taxon
// ID"), Strain and ×. A species picked from NCBI or typed as new is added to the library as Mine. Text that isn't
// picked is never saved. One field is in use at a time (`at`); the component (ui/datasets/InfoTab.svelte) renders
// `view(row)` and forwards its events here (scripts/test-dataset-info-ui.mjs drives this directly).
//
// What is stored: the dataset's `organisms` items `{organism: <species id>, strain?, taxon_id?}` (taxon_id: the bare
// NCBI number as text; sclab 0.5.0.dev114 keeps the key, and the pinned dev112 round-trips it too, tests/py
// test_dataset_info.py), through Edit Dataset Info for the open dataset, into the record otherwise; the library entry
// `{id, name, taxon_id?}` for a new species. The tag reads the item's taxon_id, else the library's (files written
// before the key).
import { GENOMES_TEXT, newId, type OrganismEntry, type ResolvedOrganism } from '../genomes';
import { COMMON_NAMES, matchSpecies, speciesLabel, type SpeciesMatch } from '../references';
import { LookupError, lookupSpecies, MAX_RESULTS, NCBI_HOST, TAXON_TEXT as X, type Lookup, type TaxonHit } from '../taxonomy';
import { dsInfo } from './datasetInfo.svelte';
import { datasetsPage as dp, type DsRow } from './datasetsPage.svelte';
import { genomeStore } from './genomes.svelte';
import { records } from './records.svelte';
import { library } from './references.svelte';

/** An item of `organisms` as the rows show it (taxon_id '' none). */
export interface SpItem {
  organism: string;
  strain: string;
  taxon_id: string;
}

/** A row of the list that can be highlighted and picked. */
export type SpOpt = { kind: 'lib'; group: 'lib' | 'ncbi'; m: SpeciesMatch } | { kind: 'ncbi'; hit: TaxonHit } | { kind: 'lookup' } | { kind: 'retry' } | { kind: 'new'; name: string };

type Ncbi = { q: string; state: 'running' } | { q: string; state: 'done'; res: Lookup } | { q: string; state: 'error'; why: string };

/** What the open list shows, top to bottom. `opts`: the rows ↓ ↑ move over (in order); `hi` an index into it. */
export interface SpView {
  lib: SpOpt[];
  noMatch: boolean;
  /** the Look up row: null none (under 3 characters, the browser can't call NCBI, results shown) */
  action: null | { state: 'ready' | 'offline' | 'running'; q: string };
  results: null | { rows: SpOpt[]; more: string };
  notFound: boolean;
  error: string;
  newRow: SpOpt | null;
  opts: SpOpt[];
  hi: number;
  /** the polite live region's text */
  live: string;
}

const lc = (s: string) => s.trim().toLowerCase();
const taken = () => [...genomeStore.reg.organisms.map((o) => o.id), ...Object.keys(genomeStore.user.deleted ?? {})];

class SpeciesField {
  /** the field in use: the dataset's id and the row (the empty row: the species' count) */
  at = $state<{ id: string; i: number } | null>(null);
  text = $state('');
  /** typed since focus (else the list is the no-text one; a stored name not in the library is searched) */
  typed = $state(false);
  open = $state(false);
  private hiAt = $state(-1);
  ncbi = $state.raw<Ncbi | null>(null);
  /** + Add species: the dataset whose empty row shows */
  adding = $state<string | null>(null);
  /** a field to focus once rendered (after a pick: the row's Strain) */
  focusTo = $state<{ id: string; i: number; part: 'species' | 'strain' | 'taxon' | 'tag' } | null>(null);
  /** the taxon ID field of a species of Mine */
  taxonEdit = $state<{ id: string; i: number; org: string; text: string; error: string } | null>(null);
  /** the browser can't call NCBI (the page's CSP refused its host): the Look up row is dropped, "Look up ↗" stays */
  blocked = $state(false);
  private onlineTick = $state(0);
  /** tests: a stub (else the browser's fetch) */
  fetch: typeof fetch | null = null;
  private ctl: AbortController | null = null;

  constructor() {
    const w = globalThis as unknown as { addEventListener?: (t: string, f: (e: Event) => void) => void };
    w.addEventListener?.('online', () => this.onlineTick++);
    w.addEventListener?.('offline', () => this.onlineTick++);
    w.addEventListener?.('securitypolicyviolation', (e) => {
      if (String((e as SecurityPolicyViolationEvent).blockedURI ?? '').includes(NCBI_HOST)) this.blocked = true;
    });
  }

  get online(): boolean {
    void this.onlineTick;
    return (globalThis.navigator as Navigator | undefined)?.onLine !== false;
  }

  // ---------------------------------------------------------------- reading

  /** the dataset's info: the open one's now, another's from its record */
  private infoOf(row: DsRow): Record<string, unknown> {
    return (row.current && dsInfo.data && dsInfo.forCurrent ? dsInfo.info : row.e.info) ?? {};
  }
  items(row: DsRow): SpItem[] {
    const o = this.infoOf(row).organisms;
    return Array.isArray(o)
      ? (o as Record<string, unknown>[]).map((x) => ({ organism: String(x?.organism ?? ''), strain: String(x?.strain ?? ''), taxon_id: x?.taxon_id != null && /^\d+$/.test(String(x.taxon_id)) ? String(x.taxon_id) : '' }))
      : [];
  }
  /** the rows shown: one per species, then the empty row (none yet, or + Add species) */
  count(row: DsRow): number {
    const n = this.items(row).length;
    return n === 0 || this.adding === row.id ? n + 1 : n;
  }
  /** a stored species' library entry (by id, else by name) */
  org(organism: string): ResolvedOrganism | undefined {
    const reg = genomeStore.reg;
    return reg.organisms.find((o) => o.id === organism) ?? reg.organisms.find((o) => lc(o.name) === lc(organism));
  }
  /** the species' name: the library's, else a readable name (never a raw registry id: that goes in a tooltip only) */
  nameOf(organism: string): string {
    return this.org(organism)?.name ?? speciesLabel(organism);
  }
  isMine(o: ResolvedOrganism | undefined): boolean {
    return !!o && o.source_kind !== 'preset';
  }
  /** the tag's taxon ID: the item's, else the library's ('' none) */
  taxonOf(it: SpItem): string {
    return it.taxon_id || String(this.org(it.organism)?.taxon_id ?? '');
  }
  /** the field's text at rest */
  stored(row: DsRow, i: number): string {
    const it = this.items(row)[i];
    return it ? this.nameOf(it.organism) : '';
  }
  /** the reference's species the rows don't list (ids, the reference's order) */
  refMissing(row: DsRow): string[] {
    const info = this.infoOf(row);
    const ref = typeof info.reference === 'string' ? library.get(info.reference) : null;
    if (!ref) return [];
    const listed = new Set(this.items(row).map((s) => this.org(s.organism)?.id ?? s.organism));
    const ids = ref.components.map((c) => genomeStore.reg.genomes.find((g) => g.id === c.genome)?.organism).filter((x): x is string => !!x && !listed.has(x));
    return [...new Set(ids)];
  }

  // ---------------------------------------------------------------- the list

  private isAt(row: DsRow) {
    return this.at?.id === row.id;
  }
  /** the search text: what was typed; untouched, a stored name the library lacks (one pick fixes it), else none */
  private query(row: DsRow): string {
    if (this.typed) return this.text;
    const it = this.at ? this.items(row)[this.at.i] : undefined;
    return it && !this.org(it.organism) ? speciesLabel(it.organism) : '';
  }

  view(row: DsRow): SpView {
    const i = this.at?.i ?? 0;
    const items = this.items(row);
    const exclude = items.filter((_, j) => j !== i).map((s) => this.org(s.organism)?.id ?? s.organism);
    const q = this.query(row).trim();
    const lib: SpOpt[] = matchSpecies(genomeStore.reg, q, { exclude, first: q ? [] : this.refMissing(row) }).map((m) => ({ kind: 'lib', group: 'lib', m }));
    let action: SpView['action'] = null;
    let results: SpView['results'] = null;
    let notFound = false;
    let error = '';
    let retry: SpOpt | null = null;
    if (q.length >= 3 && !this.blocked) {
      const n = this.ncbi?.q === q ? this.ncbi : null;
      if (!n) action = { state: this.online ? 'ready' : 'offline', q };
      else if (n.state === 'running') action = { state: 'running', q };
      else if (n.state === 'error') {
        error = X.cantReach(n.why);
        retry = { kind: 'retry' };
      } else {
        const shown = new Set(lib.map((o) => (o as { m: SpeciesMatch }).m.id));
        const rows: SpOpt[] = [];
        const push = (o: SpOpt, id: string) => {
          if (shown.has(id) || exclude.includes(id)) return;
          shown.add(id);
          rows.push(o);
        };
        const asLib = (o: ResolvedOrganism): SpOpt => ({ kind: 'lib', group: 'ncbi', m: { id: o.id, name: o.name, common: COMMON_NAMES[o.id] ?? '', taxon: String(o.taxon_id ?? '') } });
        for (const h of n.res.hits) {
          const o = genomeStore.reg.organisms.find((x) => String(x.taxon_id ?? '') === h.taxon) ?? genomeStore.reg.organisms.find((x) => lc(x.name) === lc(h.name));
          if (o) push(asLib(o), o.id);
          else push({ kind: 'ncbi', hit: h }, `ncbi:${h.taxon}`);
        }
        // a strain-level hit fills Species with its species: the library's species of that name (binomial)
        for (const s of n.res.strains) {
          const name = s.split(/\s+/).slice(0, 2).join(' ');
          const o = genomeStore.reg.organisms.find((x) => lc(x.name) === lc(name));
          if (o) push(asLib(o), o.id);
        }
        const shownN = Math.min(rows.length, MAX_RESULTS);
        if (rows.length) results = { rows: rows.slice(0, MAX_RESULTS), more: Math.max(n.res.total, rows.length) > shownN ? X.more(shownN, Math.max(n.res.total, rows.length)) : '' };
        else notFound = true;
      }
    }
    const newRow: SpOpt | null = q && !genomeStore.reg.organisms.some((o) => lc(o.name) === lc(q)) ? { kind: 'new', name: q } : null;
    const opts: SpOpt[] = [...lib, ...(action?.state === 'ready' ? [{ kind: 'lookup' } as SpOpt] : []), ...(results?.rows ?? []), ...(retry ? [retry] : []), ...(newRow ? [newRow] : [])];
    const live = error || (notFound ? X.notFound : results ? X.nResults(results.rows.length) : q && !lib.length ? X.noMatch : q ? X.nMatch(lib.length) : '');
    return { lib, noMatch: !!q && !lib.length, action, results, notFound, error, newRow, opts, hi: this.hiAt < opts.length ? this.hiAt : -1, live };
  }

  // ---------------------------------------------------------------- the field's events

  /** focus: the stored name (selected by the component); the list stays closed (not on Tab focus) */
  focus(row: DsRow, i: number) {
    if (this.at?.id === row.id && this.at.i === i) return;
    this.stop();
    this.at = { id: row.id, i };
    this.text = this.stored(row, i);
    this.typed = false;
    this.open = false;
    this.ncbi = null;
    this.hiAt = -1;
    this.taxonEdit = null;
  }
  /** a click or ↓: the list opens, the first library row highlighted */
  openList(row: DsRow, i: number) {
    this.focus(row, i);
    if (this.open) return;
    this.open = true;
    this.hiAt = this.view(row).lib.length ? 0 : -1;
  }
  type(row: DsRow, i: number, text: string) {
    this.focus(row, i);
    this.text = text;
    this.typed = true;
    this.open = true;
    if (this.ncbi && this.ncbi.q !== text.trim()) {
      this.stop();
      this.ncbi = null;
    }
    this.hiAt = this.view(row).lib.length ? 0 : -1;
  }
  /** a key in the field; true: handled (the component prevents the default) */
  key(row: DsRow, i: number, key: string): boolean {
    if (key === 'ArrowDown' || key === 'ArrowUp') {
      if (!this.open || !this.isAt(row)) {
        this.openList(row, i);
        return true;
      }
      const n = this.view(row).opts.length;
      if (!n) return true;
      const h = this.hiAt;
      this.hiAt = key === 'ArrowDown' ? (h < 0 || h >= n - 1 ? 0 : h + 1) : h <= 0 ? n - 1 : h - 1;
      return true;
    }
    if (key === 'Enter') {
      if (!this.open || !this.isAt(row)) return true;
      const v = this.view(row);
      const o = v.hi >= 0 ? v.opts[v.hi] : null;
      if (o) void this.choose(row, o);
      return true;
    }
    if (key === 'Escape') {
      this.putBack(row);
      return true;
    }
    if (key === 'Tab') this.leave(row);
    return false;
  }
  /** Escape: the list closes, the stored name back, a lookup stopped; focus stays */
  putBack(row: DsRow) {
    this.stop();
    this.ncbi = null;
    this.open = false;
    this.typed = false;
    this.hiAt = -1;
    if (this.isAt(row)) this.text = this.stored(row, this.at!.i);
  }
  /** Tab, a press outside, blur: nothing picked, the stored name back; an empty row added and left goes */
  leave(row: DsRow) {
    if (!this.isAt(row)) return;
    this.putBack(row);
    this.at = null;
    if (this.adding === row.id) this.adding = null;
  }
  private stop() {
    this.ctl?.abort();
    this.ctl = null;
  }

  /** a row of the list chosen (a click, or Enter on the highlight) */
  async choose(row: DsRow, o: SpOpt) {
    if (o.kind === 'lookup' || o.kind === 'retry') return this.lookup(row);
    if (o.kind === 'lib') return this.pick(row, o.m.id, o.m.taxon);
    const name = o.kind === 'new' ? o.name.trim() : o.hit.name;
    const taxon = o.kind === 'ncbi' ? o.hit.taxon : '';
    const same = genomeStore.reg.organisms.find((x) => lc(x.name) === lc(name));
    if (same) return this.pick(row, same.id, String(same.taxon_id ?? ''));
    const id = newId('organisms', name, taken());
    const e: OrganismEntry = { id, name };
    if (taxon) e.taxon_id = taxon;
    await genomeStore.put('organisms', e);
    return this.pick(row, id, taxon);
  }

  /** NCBI Taxonomy: one request for the field's text (the Look up row, or Retry) */
  async lookup(row: DsRow) {
    const q = this.query(row).trim();
    if (q.length < 3 || this.blocked || !this.online || (this.ncbi?.q === q && this.ncbi.state === 'running')) return;
    this.stop();
    const ctl = new AbortController();
    this.ctl = ctl;
    this.ncbi = { q, state: 'running' };
    this.hiAt = -1;
    try {
      const res = await lookupSpecies(q, { fetch: this.fetch ?? undefined, signal: ctl.signal });
      if (this.ctl !== ctl) return;
      this.ncbi = { q, state: 'done', res };
      const v = this.view(row);
      this.hiAt = v.results ? v.opts.indexOf(v.results.rows[0]) : -1;
    } catch (e) {
      if (this.ctl !== ctl || (ctl.signal.aborted && !(e instanceof LookupError))) return;
      this.ncbi = { q, state: 'error', why: e instanceof LookupError ? e.why : X.noAnswer };
      this.hiAt = -1;
    } finally {
      if (this.ctl === ctl) this.ctl = null;
    }
  }

  // ---------------------------------------------------------------- saving

  private async save(row: DsRow, list: SpItem[]) {
    const v = list.length ? list.map((s) => ({ organism: s.organism, ...(s.strain ? { strain: s.strain } : {}), ...(s.taxon_id ? { taxon_id: s.taxon_id } : {}) })) : null;
    if (row.current && dsInfo.data && dsInfo.forCurrent) await dsInfo.save({ organisms: v });
    else records.setInfo(row.id, { organisms: v }, true);
  }

  /** a species set on the field's row (the empty row: appended); another species there: its strain cleared, samples set
   *  by hand to the old one asked first */
  async pick(row: DsRow, id: string, taxon: string) {
    const i = this.at?.i ?? this.items(row).length;
    const items = this.items(row);
    const old = items[i];
    this.stop();
    this.ncbi = null;
    this.open = false;
    this.typed = false;
    this.at = null;
    this.adding = null;
    if (old && (this.org(old.organism)?.id ?? old.organism) === id) {
      this.focusTo = { id: row.id, i, part: 'strain' };
      return;
    }
    const it: SpItem = { organism: id, strain: '', taxon_id: taxon };
    const list = old ? items.map((x, j) => (j === i ? it : x)) : [...items, it];
    const go = async () => {
      await this.save(row, list);
      this.focusTo = { id: row.id, i, part: 'strain' };
    };
    if (old) dp.replaceSpecies(row, old.organism, this.nameOf(old.organism), go);
    else await go();
  }

  setStrain(row: DsRow, i: number, strain: string) {
    const items = this.items(row);
    if (!items[i] || items[i].strain === strain.trim()) return;
    return this.save(
      row,
      items.map((x, j) => (j === i ? { ...x, strain: strain.trim() } : x)),
    );
  }

  /** ×: the ask when samples use it, then the toast "Removed … · Undo"; focus to the row before, else the first */
  remove(row: DsRow, i: number) {
    const items = this.items(row);
    const s = items[i];
    if (!s) return;
    const was = items.map((x) => ({ ...x }));
    dp.removeSpecies(
      row,
      s.organism,
      this.nameOf(s.organism),
      async () => {
        await this.save(row, items.filter((_, j) => j !== i));
        this.focusTo = { id: row.id, i: Math.max(0, i - 1), part: 'species' };
      },
      () => this.save(row, was),
    );
  }

  /** + Add species: an empty row with the list open */
  addRow(row: DsRow) {
    this.adding = row.id;
    const i = this.items(row).length;
    this.openList(row, i);
    this.focusTo = { id: row.id, i, part: 'species' };
  }

  /** the reference line's Add: its species appended (no strain); focus to the first added */
  async addFromReference(row: DsRow) {
    const ids = this.refMissing(row);
    if (!ids.length) return;
    const items = this.items(row);
    this.adding = null;
    this.at = null;
    await this.save(row, [...items, ...ids.map((id) => ({ organism: id, strain: '', taxon_id: String(this.org(id)?.taxon_id ?? '') }))]);
    this.focusTo = { id: row.id, i: items.length, part: 'species' };
  }

  /** "Add to library" on a stored species the library lacks: added as Mine (its readable name, the item's taxon ID),
   *  as picking a new species does; the item points at it (a registry id of Mine keeps its id) */
  async addToLibrary(row: DsRow, i: number) {
    const items = this.items(row);
    const it = items[i];
    if (!it || this.org(it.organism)) return;
    const name = speciesLabel(it.organism);
    let id = genomeStore.reg.organisms.find((x) => lc(x.name) === lc(name))?.id;
    if (!id) {
      id = /^organism:/.test(it.organism) && !genomeStore.reg.organisms.some((x) => x.id === it.organism) ? it.organism : newId('organisms', name, taken());
      const e: OrganismEntry = { id, name };
      if (it.taxon_id) e.taxon_id = it.taxon_id;
      await genomeStore.put('organisms', e);
    }
    if (id !== it.organism) await this.save(row, items.map((x, j) => (j === i ? { ...x, organism: id! } : x)));
  }

  // ---------------------------------------------------------------- the taxon ID of a species of Mine

  editTaxon(row: DsRow, i: number) {
    const it = this.items(row)[i];
    const o = it ? this.org(it.organism) : undefined;
    if (!it || !this.isMine(o)) return;
    this.taxonEdit = { id: row.id, i, org: o!.id, text: this.taxonOf(it), error: '' };
    this.focusTo = { id: row.id, i, part: 'taxon' };
  }
  typeTaxon(text: string) {
    if (this.taxonEdit) this.taxonEdit = { ...this.taxonEdit, text, error: '' };
  }
  /** Escape: nothing saved, focus back to the tag (or "Add taxon ID") */
  cancelTaxon() {
    const t = this.taxonEdit;
    this.taxonEdit = null;
    if (t) this.focusTo = { id: t.id, i: t.i, part: 'tag' };
  }
  /** Enter or blur: digits saved into the library's species (every dataset listing it) and this dataset's item; emptied:
   *  removed; else "Use digits only", nothing saved. `refocus` (Enter): focus back to the tag (a blur leaves it where it
   *  went) */
  async commitTaxon(row: DsRow, refocus = false) {
    const t = this.taxonEdit;
    if (!t || t.id !== row.id) return;
    const v = t.text.trim();
    if (v && !/^\d+$/.test(v)) {
      this.taxonEdit = { ...t, error: GENOMES_TEXT.digitsOnly };
      return;
    }
    this.taxonEdit = null;
    if (refocus) this.focusTo = { id: t.id, i: t.i, part: 'tag' };
    const o = this.org(t.org);
    if (!o || !this.isMine(o)) return;
    if (String(o.taxon_id ?? '') !== v) {
      const mine = genomeStore.user.organisms.find((x) => x.id === o.id);
      const e: OrganismEntry = { id: o.id, name: mine?.name ?? o.name };
      if (v) e.taxon_id = v;
      await genomeStore.put('organisms', e);
    }
    const items = this.items(row);
    if (items.some((x) => (this.org(x.organism)?.id ?? x.organism) === o.id && x.taxon_id !== v))
      await this.save(
        row,
        items.map((x) => ((this.org(x.organism)?.id ?? x.organism) === o.id ? { ...x, taxon_id: v } : x)),
      );
  }

  /** tests */
  reset() {
    this.stop();
    this.at = null;
    this.text = '';
    this.typed = false;
    this.open = false;
    this.hiAt = -1;
    this.ncbi = null;
    this.adding = null;
    this.focusTo = null;
    this.taxonEdit = null;
    this.blocked = false;
  }
}

export const speciesField = new SpeciesField();
