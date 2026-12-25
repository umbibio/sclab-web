// The dataset info editor (docs/contracts/dataset-info.md): the Datasets page's Info sub-page (tabs Dataset and Samples),
// the checklist chip, the Genome column's tags, the Export dialog's line. The record is sclab's (sclab.dataset_info,
// read by `dataset_info.get`); every edit is a run of sclab's step Edit Dataset Info (`dataset_info`, {info}) through
// steps.runBasic: one History entry per save (History & tables shows a burst of them as one row, historyRows), no
// restore point (runBasic never takes one; only the long steps of steps.svelte.ts RESTORE_POINT do). Saves queue: one
// runs at a time, the edits made meanwhile go in the next; while a step runs they wait for it.
// Pure rules (checklist, maps, Mixed, checks, TSV, bursts): src/lib/datasetInfo.ts.
import type { DatasetInfoData, DatasetSummary, InfoSamples, SampleValue } from '../backend';
import type { GenomesFileWire } from '../backend/protocol';
import {
  batchHint,
  checklist,
  chipText,
  copySpec,
  DEFAULT_SAMPLE_COLS,
  doneCount,
  fieldOf,
  genomesOf,
  INFO_STEP,
  INFO_TEXT,
  isDoi,
  isHuman,
  isMixed,
  isOntologyId,
  joinTerms,
  licenseChoice,
  LICENSES,
  mixedHit,
  MORE_SAMPLE_COLS,
  parseTsv,
  plainDoi,
  sampleColumn,
  sampleMap,
  sampleReadColumns,
  type CheckItem,
  type RowEdits,
  type SampleColumn,
} from '../datasetInfo';
import { findGenome, genomeById, tagId, type ResolvedGenome } from '../genomes';
import { genomeStore } from './genomes.svelte';
import { dataset } from './dataset.svelte';
import { datasets } from './datasets.svelte';
import { runtime } from './runtime.svelte';
import { steps } from './steps.svelte';
import { ui } from './ui.svelte';

type Info = Record<string, unknown>;
type Cell = string | number | boolean | null;
/** "Saved" shows this long after a save. */
export const SAVED_MS = 2000;

/** The popover of an ontology field (a Samples cell, or the Dataset tab's Organism): the label, the ontology ID. */
export interface OntologyPop {
  /** a Samples cell (row index, column) or a Dataset tab field */
  row: number | null;
  col: string;
  term: string | null;
  label: string;
  id: string;
}

/** A confirm before a save that overwrites Mixed values ("Set Tissue for all 2,140 cells in s1?"). */
export interface InfoAsk {
  text: string;
  run: () => Promise<void>;
}

/** A record's genome entry as a tag: its `id` when the registry has it, else a built-in's name as its id, else the
 *  assembly as written. */
export function genomeTag(g: { assembly?: string | null; id?: unknown } | undefined): string {
  if (!g) return '';
  if (typeof g.id === 'string' && genomeById(genomeStore.reg, g.id)) return g.id;
  return tagId(String(g.assembly ?? ''), genomeStore.reg);
}

/** A tag as a record's genome entry: a registry genome's current name, its `id` and its assembly `accession`; plain text
 *  as the assembly. */
export function genomeRecord(t: string): { assembly: string; id?: string; accession?: string } {
  const e = genomeById(genomeStore.reg, tagId(t, genomeStore.reg));
  return e ? { assembly: e.name, id: e.id, ...(e.accession ? { accession: e.accession } : {}) } : { assembly: t };
}

/** A registry genome's accession for an assembly as written: its own for the genome's name or an alias, not for another
 *  build name (GRCh38.p14 is a later version). */
function accessionFor(e: ResolvedGenome | null, text: string): string | null {
  const low = text.toLowerCase();
  return e && [e.name, ...e.aliases].some((n) => n.toLowerCase() === low) ? (e.accession ?? null) : null;
}

class DatasetInfoState {
  data = $state.raw<DatasetInfoData | null>(null);
  /** the summary `data` was read for (a new one: read again) */
  private forSummary: DatasetSummary | null = null;
  private forBy: string | null = null;
  private forId: string | null = null;
  /** the info read is the current dataset's (not one left since) */
  get forCurrent(): boolean {
    return this.forId === datasets.currentId;
  }
  private loading: Promise<void> | null = null;
  /** the Info sub-page is open (Datasets › name › Info) */
  page = $state(false);
  tab = $state<'dataset' | 'samples'>('dataset');
  /** the field to show (a checklist item's jump) */
  focus = $state<string | null>(null);
  /** the Samples tab's row column (null: the automatic one) */
  by = $state<string | null>(null);
  /** the Samples columns shown */
  shown = $state<string[]>([...DEFAULT_SAMPLE_COLS]);
  colsMenu = $state(false);
  /** the Dataset tab's fields being typed in (name → text), saved on blur */
  drafts = $state<Record<string, string>>({});
  /** accession and contributor rows being edited (saved on blur) */
  accRows = $state<{ db: string; id: string }[] | null>(null);
  people = $state<{ name: string; orcid: string; role: string }[] | null>(null);
  /** the License select on Other… with nothing typed yet */
  licenseOther = $state(false);
  /** the suggestion line is shown (the Suggest link) */
  suggesting = $state(false);
  /** Samples edits not read back yet (field → row key → value) */
  overlay = $state<Record<string, RowEdits>>({});
  /** the Samples cell in focus, and a block of rows in one column (Shift + arrows / click: fill down) */
  active = $state<{ row: number; col: number } | null>(null);
  selTo = $state<number | null>(null);
  pop = $state<OntologyPop | null>(null);
  ask = $state<InfoAsk | null>(null);
  /** a column header's menu, and its inline form (Set all… / Copy from column…) */
  headMenu = $state<string | null>(null);
  headForm = $state<{ col: string; kind: 'set' | 'copy'; value: string } | null>(null);
  /** the checklist popover */
  checkOpen = $state(false);
  /** when the last save landed ("Saved" shows for SAVED_MS) */
  savedAt = $state(0);
  saving = $state(false);
  error = $state('');
  private pending: Info = {};
  private flushing: Promise<void> | null = null;

  // ------------------------------------------------------------------ reading

  get info(): Info {
    return this.data?.info ?? {};
  }
  get fields() {
    return this.data?.fields ?? [];
  }
  /** the current dataset's record name */
  get name(): string {
    return datasets.current?.name ?? dataset.summary?.name ?? '';
  }

  /** Read the info again when the dataset changed (a step, an open, a switch). */
  ensure(): Promise<void> {
    if (!dataset.summary || runtime.status !== 'ready') return Promise.resolve();
    if (datasets.currentId !== this.forId) {
      // another dataset: its own row column, no edits of the last one's
      this.forId = datasets.currentId;
      this.by = null;
      this.overlay = {};
      this.drafts = {};
      this.accRows = null;
      this.people = null;
      this.licenseOther = false;
      this.suggesting = false;
      this.active = null;
      this.pop = null;
      this.ask = null;
    }
    if (this.data && this.forSummary === dataset.summary && this.forBy === this.by) return Promise.resolve();
    return this.load();
  }

  async load(): Promise<void> {
    if (this.loading) return this.loading;
    const s = dataset.summary;
    if (!s) return;
    this.loading = (async () => {
      try {
        const cols = this.readColumns(this.data?.fields);
        const d = await runtime.backend.call('dataset_info.get', { by: this.by, columns: cols, registry: genomeStore.forBackend });
        // the columns depend on the fields: the first read names them
        const want = this.readColumns(d.fields);
        const more = want.filter((c) => !cols.includes(c));
        if (more.length && d.by) d.samples = await runtime.backend.call('dataset_info.samples', { by: d.by, columns: want });
        this.data = d;
        this.forSummary = s;
        this.by ??= d.by;
        this.forBy = this.by;
        this.error = '';
        this.brief();
      } catch (e) {
        this.error = (e as Error).message ?? String(e);
      } finally {
        this.loading = null;
      }
    })();
    return this.loading;
  }

  /** the obs columns the Samples tab reads: every column it offers (shown or not), their term ids */
  private readColumns(fields = this.data?.fields): string[] {
    if (!fields) return sampleReadColumns([...DEFAULT_SAMPLE_COLS, ...MORE_SAMPLE_COLS].map((n) => ({ name: n, term: `${n}_ontology_term_id`, label: n, values: [], humanOnly: false })));
    const cols = [...DEFAULT_SAMPLE_COLS, ...MORE_SAMPLE_COLS].map((n) => sampleColumn(fields, n)).filter((c): c is SampleColumn => !!c);
    return [...sampleReadColumns(cols), 'cell_type'];
  }

  /** what the Datasets page shows of it while not current: its title, genomes and checklist */
  private brief() {
    const r = datasets.current;
    if (!r || !this.data) return;
    const items = this.items;
    r.infoBrief = { title: typeof this.info.title === 'string' ? this.info.title : '', genomes: this.genomeTags, done: doneCount(items), total: items.length };
  }

  // ------------------------------------------------------------------ the checklist

  get items(): CheckItem[] {
    return this.data ? checklist(this.data, this.data.samples) : [];
  }
  /** sclab's hint for Batch columns (check()'s message), when there is one */
  get batchHint(): string | null {
    return this.data ? batchHint(this.data.checklist) : null;
  }
  get chip(): string {
    return chipText(this.items);
  }
  get complete(): boolean {
    const it = this.items;
    return it.length > 0 && doneCount(it) === it.length;
  }

  /** A checklist item: the Info page on its tab, its field in view. */
  jump(it: CheckItem) {
    this.checkOpen = false;
    this.page = true;
    this.tab = it.tab;
    this.focus = it.field;
    ui.goto('datasets');
  }

  /** "Edit…" (the details panel), "Review" (Export): the Info page of the current dataset (another one becomes current
   *  first, as Open History does). */
  async openPage(id?: string) {
    if (id && id !== datasets.currentId) {
      const r = datasets.rec(id);
      if (!r) return;
      if (datasets.isLive(r)) await datasets.activate(id);
      else if (r.copy != null && !datasets.noStore) await datasets.switchTo(id, false);
      else {
        datasets.pick(id);
        return;
      }
      if (datasets.currentId !== id) return;
    }
    this.page = true;
    ui.goto('datasets');
    await this.ensure();
  }

  closePage() {
    this.page = false;
    this.pop = null;
    this.ask = null;
    this.headMenu = null;
    this.headForm = null;
  }

  // ------------------------------------------------------------------ saving

  /** Each save as asked (before it runs): the Datasets page keeps it in the dataset's record too, so a reload or a
   *  crash before the next browser copy keeps it. */
  onSave: (info: Info) => void = () => {};

  /** Set fields (sclab.dataset_info.write: the named ones only; null removes). Queued: one save runs at a time. */
  save(info: Info): Promise<void> {
    this.onSave(info);
    Object.assign(this.pending, info);
    return this.flush();
  }

  /** Run the saves waiting (after a step that held them, too). */
  flush(): Promise<void> {
    if (this.flushing) return this.flushing;
    if (!Object.keys(this.pending).length || !steps.canRunBasic) return Promise.resolve();
    this.flushing = (async () => {
      try {
        while (Object.keys(this.pending).length && steps.canRunBasic) {
          const info = this.migrate(this.pending);
          this.pending = {};
          this.saving = true;
          const ok = await steps.runBasic(INFO_STEP, { info }, INFO_TEXT.historyStep);
          this.saving = false;
          if (ok) {
            this.savedAt = Date.now();
            const r = datasets.current;
            if (r && 'genome' in info) r.genomes = null; // the session's tags now live in the record
            await this.load();
            for (const k of Object.keys(info)) delete this.overlay[k];
            this.overlay = { ...this.overlay };
          } else {
            this.error = 'not saved';
            for (const k of Object.keys(info)) delete this.overlay[k];
            this.overlay = { ...this.overlay };
            await this.load();
          }
        }
      } finally {
        this.saving = false;
        this.flushing = null;
      }
    })();
    return this.flushing;
  }

  /** The first save of a dataset whose genome tags were set for the session only (the Datasets page before dataset
   *  info): they go into the record (`genome`), unless it has one or the save sets one. */
  private migrate(info: Info): Info {
    const r = datasets.current;
    if (!r || !Array.isArray(r.genomes) || !r.genomes.length || 'genome' in info || genomesOf(this.info).length) return info;
    return { ...info, genome: r.genomes.map((t) => genomeRecord(t)) };
  }

  /** "Saved", muted, for a moment after a save */
  savedNow(now: number): boolean {
    return this.savedAt > 0 && now - this.savedAt < SAVED_MS;
  }

  // ------------------------------------------------------------------ the Dataset tab

  /** a text field's value as stored */
  stored(name: string): string {
    const v = this.info[name];
    if (name === 'assembly' || name === 'annotation') return String(genomesOf(this.info)[0]?.[name] ?? '');
    if (name === 'pipeline' || name === 'pipeline_version' || name === 'pipeline_reference') {
      const p = (this.info.pipeline ?? {}) as Record<string, unknown>;
      return String(p[name === 'pipeline' ? 'name' : name === 'pipeline_version' ? 'version' : 'reference'] ?? '');
    }
    if (name === 'license_other') return licenseChoice(this.info.license) === 'other' ? String(this.info.license) : '';
    return typeof v === 'string' ? v : '';
  }

  /** what a text field shows: the draft being typed, else the stored value */
  text(name: string): string {
    return this.drafts[name] ?? this.stored(name);
  }

  type(name: string, text: string) {
    this.drafts = { ...this.drafts, [name]: text };
  }

  /** Blur: save the field if it changed. */
  async commit(name: string): Promise<void> {
    const t = this.drafts[name];
    if (t === undefined) return;
    const { [name]: _, ...rest } = this.drafts;
    this.drafts = rest;
    const v = t.trim();
    if (v === this.stored(name)) return;
    if (name === 'assembly') {
      // a registry genome's name or alias: linked by its id; anything else: plain text, the link dropped
      const e = v ? findGenome(genomeStore.reg, v) : null;
      return this.save({ genome: this.genomeWith({ assembly: v || null, id: e ? e.id : null, accession: accessionFor(e, v) }) });
    }
    if (name === 'assembly' || name === 'annotation') return this.save({ genome: this.genomeWith({ [name]: v || null }) });
    if (name === 'pipeline' || name === 'pipeline_version' || name === 'pipeline_reference') {
      const key = name === 'pipeline' ? 'name' : name === 'pipeline_version' ? 'version' : 'reference';
      const p = { ...((this.info.pipeline ?? {}) as Record<string, unknown>), [key]: v };
      for (const k of Object.keys(p)) if (p[k] === '' || p[k] == null) delete p[k];
      return this.save({ pipeline: Object.keys(p).length ? p : null });
    }
    if (name === 'license_other') return this.save({ license: v || null });
    if (name === 'publication_doi') return this.save({ publication_doi: v ? plainDoi(v) : null });
    return this.save({ [name]: v || null });
  }

  /** the first genome changed (the others kept), as the record's list */
  private genomeWith(part: { assembly?: string | null; annotation?: string | null; id?: string | null; accession?: string | null }) {
    const list = genomesOf(this.info).map((g) => ({ ...g }));
    const first = { ...(list[0] ?? {}), ...part };
    for (const k of Object.keys(first) as (keyof typeof first)[]) if (first[k] == null || first[k] === '') delete first[k];
    const out = [first, ...list.slice(1)].filter((g) => Object.keys(g).length);
    return out.length ? out : null;
  }

  /** a DOI typed: malformed shows "Doesn't look like a DOI" */
  get doiBad(): boolean {
    const t = this.text('publication_doi').trim();
    return !!t && !isDoi(t);
  }

  // License
  get licenseSel(): string {
    return this.licenseOther ? 'other' : licenseChoice(this.info.license);
  }
  async setLicense(choice: string) {
    if (choice === 'other') {
      this.licenseOther = true;
      return;
    }
    this.licenseOther = false;
    await this.save({ license: LICENSES.find((l) => l.value === choice)?.value ?? null });
  }

  // Accessions: repeatable rows (Type, ID), saved on blur
  get accessions(): { db: string; id: string }[] {
    if (this.accRows) return this.accRows;
    const a = this.info.accessions;
    return Array.isArray(a) ? (a as { db?: string; id?: string }[]).map((x) => ({ db: x.db ?? 'GEO', id: x.id ?? '' })) : [];
  }
  addAccession() {
    this.accRows = [...this.accessions, { db: 'GEO', id: '' }];
  }
  setAccession(i: number, part: 'db' | 'id', value: string) {
    this.accRows = this.accessions.map((r, j) => (j === i ? { ...r, [part]: value } : r));
  }
  async removeAccession(i: number) {
    this.accRows = this.accessions.filter((_, j) => j !== i);
    await this.commitAccessions();
  }
  async commitAccessions() {
    const rows = (this.accRows ?? this.accessions).filter((r) => r.id.trim()).map((r) => ({ db: r.db, id: r.id.trim() }));
    const was = JSON.stringify(this.info.accessions ?? []);
    if (JSON.stringify(rows) !== was) await this.save({ accessions: rows.length ? rows : null });
    if (!this.pendingRows(this.accRows, (r) => !r.id.trim())) this.accRows = null;
  }

  // Contributors: repeatable rows (Name, ORCID optional, Role)
  get contributors(): { name: string; orcid: string; role: string }[] {
    if (this.people) return this.people;
    const c = this.info.contributors;
    return Array.isArray(c) ? c.map((x) => (typeof x === 'string' ? { name: x, orcid: '', role: '' } : { name: String(x?.name ?? ''), orcid: String(x?.orcid ?? ''), role: String(x?.role ?? '') })) : [];
  }
  addContributor() {
    this.people = [...this.contributors, { name: '', orcid: '', role: '' }];
  }
  setContributor(i: number, part: 'name' | 'orcid' | 'role', value: string) {
    this.people = this.contributors.map((r, j) => (j === i ? { ...r, [part]: value } : r));
  }
  async removeContributor(i: number) {
    this.people = this.contributors.filter((_, j) => j !== i);
    await this.commitContributors();
  }
  async commitContributors() {
    const rows = (this.people ?? this.contributors)
      .filter((r) => r.name.trim())
      .map((r) => Object.fromEntries(Object.entries({ name: r.name.trim(), orcid: r.orcid.trim(), role: r.role.trim() }).filter(([, v]) => v)));
    if (JSON.stringify(rows) !== JSON.stringify(this.info.contributors ?? [])) await this.save({ contributors: rows.length ? rows : null });
    if (!this.pendingRows(this.people, (r) => !r.name.trim())) this.people = null;
  }
  /** rows still being filled in (an empty one added) stay on screen */
  private pendingRows<T>(rows: T[] | null, isEmpty: (r: T) => boolean) {
    return !!rows && rows.some(isEmpty);
  }

  // Defaults: Batch columns (batch_condition), Default embedding
  get batchColumns(): string[] {
    const b = this.info.batch_condition;
    return Array.isArray(b) ? b.map(String) : [];
  }
  async toggleBatch(col: string) {
    const now = this.batchColumns;
    const next = now.includes(col) ? now.filter((c) => c !== col) : [...now, col];
    await this.save({ batch_condition: next.length ? next : null });
  }
  get embeddings(): string[] {
    return (dataset.summary?.obsm ?? []).map((o) => o.key).filter((k) => k.startsWith('X_'));
  }
  async setEmbedding(key: string) {
    await this.save({ default_embedding: key || null });
  }

  // Suggest: guess_genomes' genome (and organism), dashed until accepted
  get suggestion() {
    const s = this.data?.suggest;
    const g = s?.genomes[0] ?? null;
    if (g) return { assembly: g.assembly, annotation: g.annotation, organism: g.organism, evidence: g.evidence, organismId: s?.organism?.id ?? null, id: g.id ?? null, accession: g.accession ?? null };
    if (s?.organism) return { assembly: null, annotation: null, organism: s.organism.label, evidence: s.organism.evidence, organismId: s.organism.id, id: null, accession: null };
    return null;
  }
  showSuggest() {
    this.suggesting = true;
  }
  async acceptSuggest() {
    const s = this.suggestion;
    this.suggesting = false;
    if (!s) return;
    const out: Info = {};
    // sclab's suggestion names its registry genome: the persisted link
    if (s.assembly) out.genome = this.genomeWith({ assembly: s.assembly, ...(s.annotation ? { annotation: s.annotation } : {}), ...(s.id ? { id: s.id } : {}), accession: s.accession });
    if (s.organismId && !this.info.organism_ontology_term_id) out.organism_ontology_term_id = s.organismId;
    if (s.organism && !this.info.organism) out.organism = s.organism;
    if (Object.keys(out).length) await this.save(out);
  }

  // ------------------------------------------------------------------ the ontology popover

  /** The Dataset tab's Organism (label and NCBITaxon ID) */
  openOrganism() {
    this.pop = { row: null, col: 'organism', term: 'organism_ontology_term_id', label: this.stored('organism'), id: String(this.info.organism_ontology_term_id ?? '') };
  }
  /** a Samples cell: its label and ontology ID (a plain field: the value only) */
  openCell(row: number, colName: string) {
    const cols = this.cols;
    const j = cols.findIndex((c) => c.name === colName);
    const col = cols[j];
    if (!col || !this.samples) return;
    this.active = { row, col: j };
    this.selTo = null;
    this.pop = { row, col: col.name, term: col.term, label: this.cellText(row, col.name), id: col.term ? this.cellText(row, col.term) : '' };
  }
  setPop(part: 'label' | 'id', v: string) {
    if (this.pop) this.pop = { ...this.pop, [part]: v };
  }
  /** the popover's ID is malformed ("Doesn't look like an ontology ID") */
  get popBad(): boolean {
    const p = this.pop;
    if (!p?.term || !p.id.trim()) return false;
    return !isOntologyId(p.id, fieldOf(this.fields, p.term));
  }
  /** Commit the popover (Enter, Tab, blur): the Dataset tab's field, or the cell's row. */
  async commitPop(): Promise<void> {
    const p = this.pop;
    if (!p) return;
    this.pop = null;
    const term = p.term ? fieldOf(this.fields, p.term) : null;
    const id = joinTerms(p.id, !!term?.multi);
    if (p.row === null) {
      const out: Info = {};
      if (p.label.trim() !== this.stored(p.col)) out[p.col] = p.label.trim() || null;
      if (p.term && id !== String(this.info[p.term] ?? '')) out[p.term] = id || null;
      if (Object.keys(out).length) await this.save(out);
      return;
    }
    const key = this.samples?.rows[p.row]?.key;
    if (key == null) return;
    const edits: Record<string, RowEdits> = {};
    if (p.label.trim() !== this.cellText(p.row, p.col) || isMixed(this.cell(p.row, p.col))) edits[p.col] = { [key]: p.label.trim() || null };
    if (p.term && (id !== this.cellText(p.row, p.term) || isMixed(this.cell(p.row, p.term)))) edits[p.term] = { [key]: id || null };
    if (Object.keys(edits).length) await this.writeRows(edits);
  }
  cancelPop() {
    this.pop = null;
  }

  // ------------------------------------------------------------------ the Samples tab

  get rowColumns(): string[] {
    return this.data?.row_columns ?? [];
  }
  get samples(): InfoSamples | null {
    return this.data?.samples ?? null;
  }
  /** the columns the Columns menu offers (Self-reported ethnicity only for human data) */
  get offered(): SampleColumn[] {
    const human = isHuman(this.info);
    return [...DEFAULT_SAMPLE_COLS, ...MORE_SAMPLE_COLS]
      .map((n) => sampleColumn(this.fields, n))
      .filter((c): c is SampleColumn => !!c && (!c.humanOnly || human));
  }
  get cols(): SampleColumn[] {
    const off = this.offered;
    return this.shown.map((n) => off.find((c) => c.name === n)).filter((c): c is SampleColumn => !!c);
  }
  toggleCol(name: string) {
    this.shown = this.shown.includes(name) ? this.shown.filter((c) => c !== name) : [...DEFAULT_SAMPLE_COLS, ...MORE_SAMPLE_COLS].filter((c) => c === name || this.shown.includes(c));
  }
  async setBy(col: string) {
    this.by = col;
    this.active = null;
    this.overlay = {};
    await this.load();
  }

  /** a row's value of a field column: the edit not read back yet, else the read one */
  cell(row: number, field: string): SampleValue {
    const s = this.samples;
    if (!s) return null;
    const key = s.rows[row]?.key;
    const o = this.overlay[field];
    if (o && key != null && key in o) return o[key];
    return s.values[field]?.[row] ?? null;
  }
  cellText(row: number, field: string): string {
    const v = this.cell(row, field);
    return v == null || isMixed(v) ? '' : String(v);
  }
  /** the dot's tooltip "lung · UBERON:0002048" ('' no ID) */
  dotTip(row: number, col: SampleColumn): string {
    if (!col.term) return '';
    const id = this.cellText(row, col.term);
    return id ? INFO_TEXT.dotTip(this.cellText(row, col.name), id) : '';
  }

  /** Save per-sample edits (field → row key → value): one map per field from the row column. Overwriting Mixed values
   *  asks first ("Set Tissue for all 2,140 cells in s1?"); so does clearing those of rows not edited. */
  async writeRows(edits: Record<string, RowEdits>, confirmed = false): Promise<void> {
    const s = this.samples;
    if (!s) return;
    if (!confirmed) {
      const set = new Map<string, number>();
      const cleared = new Set<string>();
      let label = '';
      for (const [f, e] of Object.entries(edits)) {
        const hit = mixedHit(this.withOverlay(s, f), f, e);
        if (!hit.set.length && !hit.cleared.length) continue;
        label ||= this.colLabel(f);
        for (const k of hit.set) set.set(k, s.rows.find((r) => r.key === k)?.n ?? 0);
        for (const k of hit.cleared) cleared.add(k);
      }
      if (set.size || cleared.size) {
        const cells = [...set.values()].reduce((a, b) => a + b, 0);
        const text = set.size ? INFO_TEXT.setConfirm(label, cells, [...set.keys()]) : INFO_TEXT.clearConfirm(label, [...cleared]);
        this.ask = { text, run: () => this.writeRows(edits, true) };
        return;
      }
    }
    const info: Info = {};
    const merged: Record<string, RowEdits> = {};
    for (const [f, e] of Object.entries(edits)) {
      info[f] = sampleMap(this.withOverlay(s, f), f, e);
      merged[f] = { ...(this.overlay[f] ?? {}), ...e };
    }
    this.overlay = { ...this.overlay, ...merged };
    await this.save(info);
  }

  /** the samples with a field's values as shown: the edits not read back yet over the read ones */
  private withOverlay(s: InfoSamples, f: string): InfoSamples {
    const o = this.overlay[f];
    if (!o) return s;
    return { ...s, values: { ...s.values, [f]: s.rows.map((r, i) => (r.key in o ? o[r.key] : (s.values[f]?.[i] ?? null))) } };
  }

  private colLabel(field: string): string {
    const c = this.offered.find((x) => x.name === field || x.term === field);
    if (c) return c.label;
    if (field === 'cell_type') return 'Cell type';
    return fieldOf(this.fields, field)?.label ?? field;
  }

  async confirmAsk() {
    const a = this.ask;
    this.ask = null;
    if (a) await a.run();
  }
  cancelAsk() {
    this.ask = null;
  }

  /** A value typed or pasted into a column: an ontology column takes an ID into its term field, else the label. */
  private valueEdits(col: SampleColumn, key: string, raw: string, into: Record<string, RowEdits>) {
    const v = raw.trim();
    const term = col.term ? fieldOf(this.fields, col.term) : null;
    const asId = !!term && !!v && /[:_]/.test(v) && isOntologyId(v, term);
    const f = asId ? col.term! : col.name;
    (into[f] ??= {})[key] = (asId ? joinTerms(v, !!term?.multi) : v) || null;
  }

  // keyboard: Tab / Enter move (Shift back); arrows move; Shift+arrows grow the block; Ctrl/⌘+D fills down
  /** Move the active cell (the popover, if open, is committed first). */
  async move(dr: number, dc: number, extend = false) {
    if (this.pop) await this.commitPop();
    const s = this.samples;
    const a = this.active;
    if (!s || !a || !s.rows.length || !this.cols.length) return;
    if (extend) {
      const to = Math.max(0, Math.min(s.rows.length - 1, (this.selTo ?? a.row) + dr));
      this.selTo = to;
      return;
    }
    this.selTo = null;
    let row = a.row + dr;
    let col = a.col + dc;
    if (col >= this.cols.length) {
      col = 0;
      row++;
    } else if (col < 0) {
      col = this.cols.length - 1;
      row--;
    }
    this.active = { row: Math.max(0, Math.min(s.rows.length - 1, row)), col };
  }

  focusCell(row: number, col: number, extend = false) {
    if (extend && this.active && this.active.col === col) {
      this.selTo = row;
      return;
    }
    this.active = { row, col };
    this.selTo = null;
  }

  /** Whether the grid handles this key. Synchronous: the component decides from it, before any await, whether to
   *  preventDefault (a call after an await comes too late to cancel the browser's own action). */
  handles(k: string, o: { mod?: boolean } = {}): boolean {
    if (this.ask) return false;
    if (o.mod && (k === 'd' || k === 'D')) return true;
    switch (k) {
      case 'Tab':
      case 'Enter':
      case 'Escape':
        return true;
      case 'ArrowDown':
      case 'ArrowUp':
      case 'ArrowLeft':
      case 'ArrowRight':
        return !this.pop;
    }
    return false;
  }

  /** a key on the table (the component calls it after `handles`; tests too): true when handled */
  async key(k: string, o: { shift?: boolean; mod?: boolean } = {}): Promise<boolean> {
    if (!this.handles(k, o)) return false;
    if (o.mod && (k === 'd' || k === 'D')) {
      await this.fillDown();
      return true;
    }
    switch (k) {
      case 'Tab':
        await this.move(0, o.shift ? -1 : 1);
        break;
      case 'Enter':
        if (this.pop) await this.move(o.shift ? -1 : 1, 0);
        else if (this.active) this.openCell(this.active.row, this.cols[this.active.col].name);
        break;
      case 'Escape':
        if (this.pop) this.cancelPop();
        else this.selTo = null;
        break;
      case 'ArrowDown':
      case 'ArrowUp':
        await this.move(k === 'ArrowDown' ? 1 : -1, 0, !!o.shift);
        break;
      case 'ArrowLeft':
      case 'ArrowRight':
        await this.move(0, k === 'ArrowRight' ? 1 : -1);
        break;
    }
    return true;
  }

  /** Ctrl/⌘+D: the block's first row copied down it (one cell: the row above copied into it). */
  async fillDown() {
    const a = this.active;
    const s = this.samples;
    if (!a || !s) return;
    const col = this.cols[a.col];
    if (!col) return;
    const lo = this.selTo == null ? Math.max(0, a.row - 1) : Math.min(a.row, this.selTo);
    const hi = this.selTo == null ? a.row : Math.max(a.row, this.selTo);
    if (hi <= lo) return;
    const edits: Record<string, RowEdits> = {};
    for (const f of col.term ? [col.name, col.term] : [col.name]) {
      const src = this.cell(lo, f);
      if (isMixed(src)) continue;
      for (let r = lo + 1; r <= hi; r++) (edits[f] ??= {})[s.rows[r].key] = src as Cell;
    }
    if (Object.keys(edits).length) await this.writeRows(edits);
  }

  /** A TSV block pasted at the active cell: rows down, columns right (past the table's end: left out). */
  async paste(text: string) {
    const a = this.active;
    const s = this.samples;
    if (!a || !s) return;
    const block = parseTsv(text);
    const edits: Record<string, RowEdits> = {};
    block.forEach((line, i) => {
      const row = s.rows[a.row + i];
      if (!row) return;
      line.forEach((v, j) => {
        const col = this.cols[a.col + j];
        if (col) this.valueEdits(col, row.key, v, edits);
      });
    });
    if (Object.keys(edits).length) await this.writeRows(edits);
  }

  // column header menu: Set all…, Copy from column…
  toggleHead(col: string) {
    this.headMenu = this.headMenu === col ? null : col;
    this.headForm = null;
  }
  startHead(col: string, kind: 'set' | 'copy') {
    this.headMenu = null;
    this.headForm = { col, kind, value: '' };
  }
  setHeadValue(v: string) {
    if (this.headForm) this.headForm = { ...this.headForm, value: v };
  }
  async applyHead() {
    const f = this.headForm;
    this.headForm = null;
    if (!f) return;
    if (f.kind === 'set') await this.setAll(f.col, f.value);
    else if (f.value) await this.copyFrom(f.col, f.value);
  }

  /** "Set all…": every row of the column to one value (an ontology column: an ID goes to its term) */
  async setAll(colName: string, value: string) {
    const col = this.offered.find((c) => c.name === colName);
    const s = this.samples;
    if (!col || !s) return;
    const edits: Record<string, RowEdits> = {};
    for (const r of s.rows) this.valueEdits(col, r.key, value, edits);
    await this.writeRows(edits);
  }

  /** "Copy from column…": the column's values per row (dataset_info.samples) into the field: `{"from": column}` when
   *  1:1, else a map from the row column. Overwriting Mixed rows asks first. */
  async copyFrom(colName: string, source: string, confirmed = false) {
    const col = this.offered.find((c) => c.name === colName);
    const s = this.samples;
    if (!col || !s) return;
    const got = await runtime.backend.call('dataset_info.samples', { by: s.by, columns: [source] });
    const values = got.values[source] ?? [];
    if (!confirmed) {
      const mixed = s.rows.filter((_, i) => isMixed(this.cell(i, col.name)));
      if (mixed.length) {
        this.ask = { text: INFO_TEXT.setConfirm(col.label, mixed.reduce((a, r) => a + r.n, 0), mixed.map((r) => r.key)), run: () => this.copyFrom(colName, source, true) };
        return;
      }
    }
    await this.save({ [col.name]: copySpec(s, source, values) });
  }

  /** "Cell type from: leiden_named ▾": the column the cell_type labels come from ('' none) */
  get cellTypeFrom(): string {
    return (dataset.summary?.obs ?? []).some((c) => c.name === 'cell_type') ? 'cell_type' : '';
  }
  async setCellTypeFrom(col: string) {
    if (!col || col === 'cell_type') return;
    await this.save({ cell_type: { from: col } });
  }

  // ------------------------------------------------------------------ genome tags (the Datasets page)

  /** the record's genomes as tags: a registry genome's id (the entry's `id`, or a built-in's name), else the assembly as
   *  written (plain text) */
  get genomeTags(): string[] {
    return genomesOf(this.info)
      .map((g) => genomeTag(g))
      .filter(Boolean);
  }
  /** The Genomes… dialog on the current dataset: the record's genome list (each kept genome keeps its annotation; a
   *  registry genome is written with its current name and its `id`, the persisted link). */
  async setGenomeTags(tags: string[] | null) {
    const was = genomesOf(this.info);
    const list = (tags ?? []).map((t) => {
      const kept = was.find((g) => genomeTag(g) === tagId(t, genomeStore.reg));
      // a kept genome's own accession (maybe a patch version) stays
      return { ...(kept ?? {}), ...genomeRecord(t), ...(kept?.accession ? { accession: kept.accession } : {}) };
    });
    await this.save({ genome: list.length ? list : null });
  }

  /** Dataset info's genome field: the written assembly isn't a genome of the registry ("Not in Genomes · Add genome…") */
  get notInGenomes(): boolean {
    const g = genomesOf(this.info)[0];
    return !!String(g?.assembly ?? '') && !genomeById(genomeStore.reg, genomeTag(g));
  }

  /** "Add genome…" from the genome field: the new genome's name written, linked by its id */
  async linkGenome(id: string) {
    const e = genomeById(genomeStore.reg, id);
    if (!e) return;
    await this.save({ genome: this.genomeWith({ assembly: e.name, id: e.id, accession: e.accession ?? null }) });
  }

  /** tests: forget everything (a new dataset) */
  reset() {
    this.data = null;
    this.forSummary = null;
    this.forBy = null;
    this.by = null;
    this.overlay = {};
    this.drafts = {};
    this.accRows = null;
    this.people = null;
    this.pending = {};
    this.closePage();
  }
}

export const dsInfo = new DatasetInfoState();
