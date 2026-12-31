// Gene sets, QC's gene set Filters and Enrichment: the panels' app-side state (docs/contracts/enrichment.md). The
// dataset's reference (Dataset info's `reference`, a reference of the library), its QC sets and collections, what Run
// sends beside the panel's values (QC's `qc_filters`; Enrichment's collections staged through gene_sets.stage), the
// Run reasons sclab doesn't give, and the gene set columns' labels ("% Mitochondrial"). Strings: src/lib/geneSetSteps.ts.
import type { GeneSetWire, GenomeSkip, QcFilterStat, ResultInfo } from '../backend';
import {
  collShort,
  enrichReason,
  fieldErrors,
  nonnegErr,
  num,
  pctLabel,
  permErr,
  probErr,
  seedErr,
  sizeErr,
  qcValue,
  sizeDefaults,
  writesOf,
  GS_TEXT,
  QC_TEXT,
  type EnrichFields,
  type WriteLine,
} from '../geneSetSteps';
import { defaultName, speciesName } from '../enrichmentNames';
import { genomeById } from '../genomes';
import { tagName } from '../timeGenes';
import { componentView, isCollection, withoutTables, type GeneSet, type GeneSetCollection, type Reference } from '../references';
import { dataset } from './dataset.svelte';
import { openEnrichment } from './enrichmentView.svelte';
import { dsInfo } from './datasetInfo.svelte';
import { genomeStore } from './genomes.svelte';
import { library } from './references.svelte';
import { results } from './results.svelte';
import { runtime } from './runtime.svelte';
import { SPLIT_OPTIONS, splitMark } from '../splitGenomes';
import { steps } from './steps.svelte';

export const GS_STEP = 'gene_set_scores';
export const EN_STEP = 'enrichment';
export const QC_STEP = 'qc';

// ---------------------------------------------------------------- the reference and its names

/** A genome's name in labels: its common name ("Human"), else the species shortened ("T. gondii"), else its id */
export const genomeName = (id: string): string => speciesName(genomeStore.reg, id);

export interface RefComp {
  genome: string;
  /** "Human · GRCh38" */
  head: string;
}

export interface RefContext {
  ref: Reference;
  comps: RefComp[];
}

/** The open dataset's reference (Dataset info's `reference`), with its components' group heads; null: none set, or
 *  not in the library. */
export function refContext(): RefContext | null {
  const id = dsInfo.info.reference;
  const ref = typeof id === 'string' && id ? library.get(id) : null;
  if (!ref) return null;
  const comps = ref.components.map((c) => ({ genome: c.genome, head: [genomeName(c.genome), componentView(genomeStore.reg, c).tag].filter(Boolean).join(' · ') }));
  return { ref, comps };
}

/** the library's sets (not collections) */
const plainSets = (): GeneSet[] => library.doc.gene_sets.filter((s): s is GeneSet => !isCollection(s));

/** Score each genome's columns: the components' genomes, then the extra sequences (sclab's assign_components order) */
export function genomeColumns(ref: Reference): { id: string; label: string }[] {
  return [...ref.components.map((c) => ({ id: c.genome, label: pctLabel(genomeName(c.genome)) })), ...ref.extras.map((x) => ({ id: x.id, label: pctLabel(x.name ?? x.id.replace(/^extra:/, '')) }))];
}

/** A gene set column's label from the id it scores: "% Mitochondrial", "% Human", "% GFP" */
export function scoreLabel(id: string): string {
  const s = library.doc.gene_sets.find((x) => x.id === id);
  if (s) return pctLabel(s.name);
  if (genomeById(genomeStore.reg, id)) return pctLabel(genomeName(id));
  for (const r of library.refs) {
    const x = r.extras.find((e) => e.id === id);
    if (x) return pctLabel(x.name ?? id.replace(/^extra:/, ''));
  }
  return pctLabel(id.replace(/^(gene_set|extra):/, ''));
}

/** Gene Set Scores' columns in obs: column → its label, in obs order */
export function scoreColumns(): { col: string; id: string; label: string }[] {
  const m = dataset.summary?.gene_set_columns ?? {};
  return Object.entries(m).map(([col, id]) => ({ col, id, label: scoreLabel(id) }));
}

/** A set's column (gets a QC card of its own), not a genome's or an extra sequence's (+ Add filter) */
const isSetColumn = (id: string) => !genomeById(genomeStore.reg, id) && !library.refs.some((r) => r.extras.some((x) => x.id === id));

// ---------------------------------------------------------------- Gene sets

class GeneSetsUi {
  /** per item key: set id → ticked (absent: ticked) */
  sel = $state<Record<string, Record<string, boolean>>>({});
  /** per item key: Score each genome (absent: on) */
  genome = $state<Record<string, boolean>>({});
  private sent: Record<string, string> = {};

  /** the reference's QC sets, by component */
  qcSets(ctx: RefContext | null): { comp: RefComp; sets: GeneSet[] }[] {
    if (!ctx) return [];
    const all = plainSets().filter((s) => s.kind === 'qc');
    return ctx.comps.map((comp) => ({ comp, sets: all.filter((s) => s.component === comp.genome) })).filter((g) => g.sets.length);
  }

  ticked(key: string, id: string) {
    return this.sel[key]?.[id] !== false;
  }
  genomeOn(key: string) {
    return this.genome[key] !== false;
  }

  writes(key: string, ctx: RefContext | null): WriteLine[] {
    if (!ctx) return [];
    const sets = this.qcSets(ctx)
      .flatMap((g) => g.sets)
      .filter((s) => this.ticked(key, s.id))
      .map((s) => ({ id: s.id, label: pctLabel(s.name) }));
    const existing = new Set((dataset.summary?.obs ?? []).map((o) => o.name));
    return writesOf(sets, this.genomeOn(key) ? genomeColumns(ctx.ref) : null, existing);
  }

  /** What a run would skip as empty (Score each genome) */
  skips(key: string): GenomeSkip[] {
    return this.genomeOn(key) ? (steps.panels[key]?.genome_skips ?? []) : [];
  }

  /** Their lines: a genome, one of its sets ("T. gondii · Apicoplast") or its "%" column. With no gene table at all
   *  (noTables) the "%" columns have one line of their own, under Writes. */
  skipLines(key: string): { id: string; text: string }[] {
    return this.skips(key)
      .filter((k) => k.sets.length || !this.noTables(key))
      .map((k) => {
        const id = `${k.genome} ${k.sets.join(' ')}`;
        if (k.partial && !k.sets.length) return { id, text: GS_TEXT.percentSkipped(genomeName(k.genome)) };
        const set = k.partial ? plainSets().find((s) => s.id === k.sets[0]) : null;
        const name = k.partial ? `${genomeName(k.genome)} · ${set?.name ?? k.sets[0]}` : genomeName(k.genome);
        return { id, text: GS_TEXT.skipped(name, k.total) };
      });
  }

  /** Score each genome can write no "%" column: no gene table and no gene in any genome */
  noTables(key: string): boolean {
    return this.genomeOn(key) && !!steps.panels[key]?.genome_no_tables;
  }

  /** Writes as shown: without the columns that would be skipped */
  written(key: string, ctx: RefContext | null): WriteLine[] {
    const off = new Set(this.skips(key).flatMap((s) => [...s.sets, ...(s.column ? [s.genome] : [])]));
    return this.writes(key, ctx).filter((w) => !off.has(w.id));
  }

  toggle(key: string, id: string) {
    this.sel[key] = { ...(this.sel[key] ?? {}), [id]: !this.ticked(key, id) };
    this.apply(key);
  }
  /** All / None of a group: one change */
  setMany(key: string, ids: string[], on: boolean) {
    this.sel[key] = { ...(this.sel[key] ?? {}), ...Object.fromEntries(ids.map((id) => [id, on])) };
    this.apply(key);
  }
  setGenome(key: string, on: boolean) {
    this.genome[key] = on;
    this.apply(key);
  }

  /** The panel's values: the sets ticked (sclab.gene_sets' JSON), and with Score each genome the reference, the
   *  registry (without the annotations' gene tables) and the components' gene tables the app has read (`gene_tables`:
   *  a component with one is scored by its genes, one without by its ID patterns) with the files a replay reads them
   *  from (`gene_table_sources`: each table's own file); sent when they differ from the last
   *  sent. */
  apply(key: string) {
    const ctx = refContext();
    const sets = this.qcSets(ctx)
      .flatMap((g) => g.sets)
      .filter((s) => this.ticked(key, s.id));
    const refId = ctx && this.genomeOn(key) ? ctx.ref.id : null;
    if (ctx && refId) library.loadRef(genomeStore.reg, ctx.ref);
    const tables = ctx && refId ? library.loadedTables(ctx.ref) : null;
    const sources = ctx && tables ? library.tableSources(ctx.ref) : null;
    const sig = JSON.stringify([sets.map((s) => s.id), refId, ctx?.ref.modified ?? null, Object.keys(tables ?? {}), sources]);
    if (this.sent[key] === sig && steps.values[key]) return;
    this.sent[key] = sig;
    steps.setValue(key, 'sets', sets.length ? (sets as unknown as GeneSetWire[]) : null);
    steps.setValue(key, 'reference', refId);
    steps.setValue(key, 'registry', refId ? withoutTables(genomeStore.forBackend) : null);
    steps.setValue(key, 'gene_tables', tables);
    steps.setValue(key, 'gene_table_sources', sources);
  }

  block(key: string): string | null {
    const ctx = refContext();
    if (!ctx) return GS_TEXT.needsRef;
    return this.writes(key, ctx).length ? null : GS_TEXT.chooseSet;
  }
}
export const geneSetsUi = new GeneSetsUi();

// ---------------------------------------------------------------- QC's Filters

class QcFilters {
  /** per item key: column → the ≤ field as typed */
  vals = $state<Record<string, Record<string, string>>>({});
  removed = $state<Record<string, Record<string, boolean>>>({});
  added = $state<Record<string, string[]>>({});
  stats = $state.raw<Record<string, QcFilterStat>>({});
  addOpen = $state(false);
  private asked = '';
  private timer: ReturnType<typeof setTimeout> | undefined;

  /** the cards: the sets' columns, then the ones added; × takes one away */
  cards(key: string): { col: string; id: string; label: string }[] {
    const all = scoreColumns();
    const rm = this.removed[key] ?? {};
    const add = this.added[key] ?? [];
    const shown = all.filter((c) => !rm[c.col] && (isSetColumn(c.id) || add.includes(c.col)));
    return [...shown.filter((c) => !add.includes(c.col)), ...add.map((a) => shown.find((c) => c.col === a)).filter((c): c is (typeof all)[number] => !!c)];
  }
  /** + Add filter's list: the gene set columns without a card */
  addable(key: string) {
    const have = new Set(this.cards(key).map((c) => c.col));
    return scoreColumns().filter((c) => !have.has(c.col));
  }

  value(key: string, col: string) {
    return this.vals[key]?.[col] ?? '';
  }
  set(key: string, col: string, v: string) {
    this.vals[key] = { ...(this.vals[key] ?? {}), [col]: v };
    this.fetch(key);
  }
  remove(key: string, col: string) {
    this.removed[key] = { ...(this.removed[key] ?? {}), [col]: true };
    this.added[key] = (this.added[key] ?? []).filter((c) => c !== col);
  }
  add(key: string, col: string) {
    const rm = { ...(this.removed[key] ?? {}) };
    delete rm[col];
    this.removed[key] = rm;
    this.added[key] = [...(this.added[key] ?? []).filter((c) => c !== col), col];
    this.addOpen = false;
    this.fetch(key);
  }

  /** column → the largest value kept, for the cards with a number */
  filters(key: string): Record<string, number> {
    const out: Record<string, number> = {};
    for (const c of this.cards(key)) {
      const v = qcValue(this.value(key, c.col));
      if (v.value != null) out[c.col] = v.value;
    }
    return out;
  }

  block(key: string): string | null {
    return this.cards(key).some((c) => !qcValue(this.value(key, c.col)).ok) ? QC_TEXT.check : null;
  }

  /** the cards' violins and "N cells over" (qc.filter_stats), after the fields settle */
  fetch(key: string, now = false) {
    clearTimeout(this.timer);
    const go = async () => {
      const cols = this.cards(key).map((c) => c.col);
      if (!cols.length || runtime.status !== 'ready' || !dataset.summary) return;
      const max: Record<string, number | null> = {};
      for (const c of cols) max[c] = qcValue(this.value(key, c)).value;
      const sig = JSON.stringify([cols, max, dataset.summary.n_obs, dataset.summary.history.length]);
      if (sig === this.asked) return;
      this.asked = sig;
      try {
        const r = await runtime.backend.call('qc.filter_stats', { columns: cols, max });
        this.stats = { ...this.stats, ...Object.fromEntries(r.columns.map((s) => [s.column, s])) };
      } catch {
        this.asked = '';
      }
    };
    if (now) void go();
    else this.timer = setTimeout(() => void go(), 200);
  }

  reset() {
    this.vals = {};
    this.removed = {};
    this.added = {};
    this.stats = {};
    this.asked = '';
  }
}
export const qcFilters = new QcFilters();

// ---------------------------------------------------------------- Enrichment

/** A collection offered: a library collection, or a custom set as a collection of one */
export interface CollOption {
  id: string;
  name: string;
  /** "12,410 terms", "24 genes" */
  size: number;
  terms: boolean;
  item: GeneSetCollection;
  /** gene_sets.stage key: the id and what tells its content apart */
  stage: string;
  bp: boolean;
}

const hash = (s: string) => {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (Math.imul(h, 31) + s.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
};

const NS_ORDER: Record<string, number> = { BP: 0, MF: 1, CC: 2 };
const TAG_PREFIX = 'tag:';

interface EnState {
  from: 'de' | 'lists';
  lists: Record<string, boolean>;
  /** the gene tags ticked (Lists › Tags), by var column, with their genes once read */
  tags: Record<string, string[] | null>;
  paste: string;
  pasted: string[];
  /** `key`: the var column they were matched on (null: the dataset's IDs) */
  found: { found: number; n: number; key: string | null } | null;
  /** null: the defaults (GO BP) */
  coll: Record<string, boolean> | null;
  /** contrasts unticked */
  off: Record<string, boolean>;
  raw: { padj: string; logfc: string; nperm: string; seed: string; min: string; max: string; alpha: string };
  more: boolean;
}

const RAW_KEYS: Record<keyof EnState['raw'], string> = { padj: 'padj', logfc: 'logfc', nperm: 'nperm', seed: 'seed', min: 'min_size', max: 'max_size', alpha: 'alpha' };

class EnrichUi {
  st = $state<Record<string, EnState>>({});
  private staged = new Set<string>();
  private pasteTimer: ReturnType<typeof setTimeout> | undefined;
  private matched: Record<string, string> = {};
  private sentColl: Record<string, string> = {};

  /** the panel's state, made from sclab's values the first time */
  of(key: string): EnState {
    const s = this.st[key];
    if (s) return s;
    const v = steps.panels[key]?.params ?? {};
    const str = (k: string, d: string) => {
      const x = v[k]?.value;
      return typeof x === 'number' ? String(x) : d;
    };
    const lfc = v.logfc?.value;
    const method = String(v.method?.value ?? 'ora');
    const size = sizeDefaults(method);
    const maxv = v.max_size?.value;
    const fresh: EnState = {
      from: 'de',
      lists: {},
      tags: {},
      paste: '',
      pasted: [],
      found: null,
      coll: null,
      off: {},
      raw: {
        padj: str('padj', '0.05'),
        logfc: typeof lfc === 'number' ? (Number.isInteger(lfc) ? lfc.toFixed(1) : String(lfc)) : '1.0',
        nperm: typeof v.nperm?.value === 'number' ? v.nperm.value.toLocaleString('en-US') : '10,000',
        seed: str('seed', '0'),
        min: str('min_size', size.min),
        max: typeof maxv === 'number' ? (maxv > 0 ? String(maxv) : '') : size.max,
        alpha: str('alpha', '0.05'),
      },
      more: false,
    };
    return fresh;
  }
  private put(key: string, p: Partial<EnState>) {
    this.st[key] = { ...this.of(key), ...p };
  }

  method(key: string): string {
    return String(steps.values[key]?.method ?? steps.panels[key]?.params.method?.value ?? 'ora');
  }
  fromDe(key: string): boolean {
    return this.method(key) === 'gsea' || this.of(key).from === 'de';
  }

  setMethod(key: string, m: string) {
    if (m === this.method(key)) return;
    const size = sizeDefaults(m);
    steps.setValue(key, 'method', m);
    this.put(key, { raw: { ...this.of(key).raw, min: size.min, max: size.max }, ...(m === 'gsea' ? { from: 'de' as const } : {}) });
    steps.setValue(key, 'min_size', Number(size.min));
    steps.setValue(key, 'max_size', size.max ? Number(size.max) : 0);
    this.applyLists(key);
  }
  setFrom(key: string, from: 'de' | 'lists') {
    if (from === 'lists' && this.method(key) === 'gsea') return;
    this.put(key, { from });
    this.applyLists(key);
  }
  /** a field as typed; sent to sclab once it reads right */
  setRaw(key: string, k: keyof EnState['raw'], v: string) {
    this.put(key, { raw: { ...this.of(key).raw, [k]: v } });
    const r = this.of(key).raw;
    if (k === 'min' || k === 'max') {
      if (!sizeErr(r.min, r.max)) {
        steps.setValue(key, 'min_size', num(r.min));
        steps.setValue(key, 'max_size', r.max.trim() ? num(r.max) : 0);
      }
      return;
    }
    const check = { padj: probErr, alpha: probErr, logfc: nonnegErr, nperm: permErr, seed: seedErr }[k];
    if (!check(v)) steps.setValue(key, RAW_KEYS[k], num(v));
  }
  toggleMore(key: string) {
    this.put(key, { more: !this.of(key).more });
  }

  fields(key: string): EnrichFields {
    const r = this.of(key).raw;
    return { method: this.method(key), fromDe: this.fromDe(key), padj: r.padj, logfc: r.logfc, nperm: r.nperm, seed: r.seed, min: r.min, max: r.max, alpha: r.alpha };
  }

  // ---- DE result and contrasts

  deResults(): ResultInfo[] {
    return results.list.filter((r) => r.kind === 'de');
  }
  setDe(key: string, v: string) {
    this.put(key, { off: {} });
    steps.setValue(key, 'de_key', v);
    steps.setValue(key, 'contrasts', []);
  }
  contrastOptions(key: string): string[] {
    return (steps.panels[key]?.params.contrasts?.options ?? []).map(([, v]) => String(v));
  }
  contrastsOn(key: string): string[] {
    const off = this.of(key).off;
    return this.contrastOptions(key).filter((c) => !off[c]);
  }
  toggleContrast(key: string, c: string) {
    this.setContrasts(key, [c], !!this.of(key).off[c]);
  }
  setContrasts(key: string, ids: string[], ticked: boolean) {
    const off = { ...this.of(key).off, ...Object.fromEntries(ids.map((c) => [c, !ticked])) };
    this.put(key, { off });
    const on = this.contrastsOn(key);
    // all: sclab's () (every contrast); none: Run's reason, sclab keeps the last
    if (on.length === this.contrastOptions(key).length) steps.setValue(key, 'contrasts', []);
    else if (on.length) steps.setValue(key, 'contrasts', on);
  }

  // ---- gene lists

  /** the reference's custom sets (Lists), by component */
  listSets(ctx: RefContext | null): { comp: RefComp; sets: GeneSet[] }[] {
    if (!ctx) return [];
    return ctx.comps.map((comp) => ({ comp, sets: plainSets().filter((s) => s.component === comp.genome && s.source.kind === 'custom') })).filter((g) => g.sets.length);
  }
  toggleList(key: string, id: string) {
    if (id.startsWith(TAG_PREFIX)) return void this.toggleTag(key, id.slice(TAG_PREFIX.length));
    this.put(key, { lists: { ...this.of(key).lists, [id]: !this.of(key).lists[id] } });
    this.applyLists(key);
  }
  /** All / None of one group: the gene tags go their own way (their genes are read) */
  setLists(key: string, ids: string[], on: boolean) {
    const sets = ids.filter((id) => !id.startsWith(TAG_PREFIX));
    for (const id of ids) if (id.startsWith(TAG_PREFIX) && id.slice(TAG_PREFIX.length) in this.of(key).tags !== on) void this.toggleTag(key, id.slice(TAG_PREFIX.length));
    this.put(key, { lists: { ...this.of(key).lists, ...Object.fromEntries(sets.map((id) => [id, on])) } });
    this.applyLists(key);
  }
  /** the dataset's gene tags as Lists rows: "Periodic genes" · "412 genes" */
  tagRows(key: string): { id: string; name: string; n: number; on: boolean }[] {
    const tags = this.of(key).tags;
    return (dataset.summary?.gene_tags ?? []).map((t) => ({ id: TAG_PREFIX + t.column, name: tagName(t.column), n: t.n, on: t.column in tags }));
  }
  private async toggleTag(key: string, column: string) {
    const tags = { ...this.of(key).tags };
    if (column in tags) delete tags[column];
    else tags[column] = null;
    this.put(key, { tags });
    this.applyLists(key);
    if (column in tags) await this.readTag(key, column);
  }
  private async readTag(key: string, column: string) {
    try {
      const { genes } = await runtime.backend.call('genes.tagged', { column, ...this.matchOn(key) });
      if (!(column in this.of(key).tags)) return;
      this.put(key, { tags: { ...this.of(key).tags, [column]: genes } });
      this.applyLists(key);
    } catch {
      /* the tick stays; the list counts once read */
    }
  }
  /** the ticked tags read again (a step wrote a tag anew); a tag the dataset no longer has is unticked */
  async refreshTags(key: string) {
    const have = new Set((dataset.summary?.gene_tags ?? []).map((t) => t.column));
    const tags = this.st[key]?.tags;
    if (!tags || !Object.keys(tags).length) return;
    const kept = Object.fromEntries(Object.entries(tags).filter(([c]) => have.has(c)));
    if (Object.keys(kept).length !== Object.keys(tags).length) {
      this.put(key, { tags: kept });
      this.applyLists(key);
    }
    await Promise.all(Object.keys(kept).map((c) => this.readTag(key, c)));
  }
  /** "Match on" as the panel resolved it, for the pasted genes' count and the tags' genes; {} before the panel has
   *  counted (the backend then takes the column they match most) */
  private matchOn(key: string): { key?: string | null } {
    const panel = steps.panels[key];
    return panel?.match_on?.total ? { key: (panel.params.gene_key?.value ?? null) as string | null } : {};
  }
  setPaste(key: string, text: string) {
    this.put(key, { paste: text });
    clearTimeout(this.pasteTimer);
    this.pasteTimer = setTimeout(() => void this.countPaste(key, text), 300);
  }
  /** the pasted genes, and how many the dataset has (on the column the step matches on) */
  private async countPaste(key: string, text: string) {
    try {
      const genes = text.trim() ? await library.parse(text) : [];
      let found: EnState['found'] = null;
      if (genes.length) {
        const r = await runtime.backend.call('gene_sets.match', { genes, ...(SPLIT_OPTIONS.setsByGeneId ? this.matchOn(key) : { by_gene_id: false }) });
        found = { found: genes.length - r.unmatched.length, n: genes.length, key: r.key ?? null };
      }
      if (this.of(key).paste !== text) return;
      this.put(key, { pasted: genes, found });
      this.applyLists(key);
    } catch {
      /* the field stays as typed */
    }
  }
  /** counted and read again once the dataset's genes are matched on another column (a split since): the pasted
   *  genes' count, and the ticked tags' genes (sent as the steps match them) */
  async rematch(key: string) {
    const mark = `${splitMark(dataset.summary?.history)}|${dataset.summary?.name ?? ''}|${JSON.stringify(this.matchOn(key))}`;
    const s = this.st[key];
    if (!s || this.matched[key] === mark) return this.refreshTags(key);
    this.matched[key] = mark;
    await Promise.all([s.paste ? this.countPaste(key, s.paste) : null, this.refreshTags(key)]);
  }
  /** how many lists Run tests: the contrasts ticked, or the lists ticked and the pasted genes */
  nLists(key: string): number {
    if (this.fromDe(key)) return this.contrastsOn(key).length;
    const s = this.of(key);
    const sets = this.listSets(refContext()).flatMap((g) => g.sets);
    const tagged = Object.values(s.tags).filter((g) => g?.length).length;
    return sets.filter((x) => s.lists[x.id]).length + tagged + (s.found && s.found.found > 0 ? 1 : 0);
  }
  /** gene_lists: {name: genes} under Gene lists, else none (the DE result's lists) */
  private applyLists(key: string) {
    if (this.fromDe(key)) {
      steps.setValue(key, 'gene_lists', null);
      return;
    }
    const s = this.of(key);
    const out: Record<string, string[]> = {};
    for (const x of this.listSets(refContext()).flatMap((g) => g.sets)) if (s.lists[x.id]) out[x.name] = [...x.genes];
    for (const [column, genes] of Object.entries(s.tags)) if (genes?.length) out[tagName(column)] = [...genes];
    if (s.pasted.length) out['Pasted genes'] = [...s.pasted];
    steps.setValue(key, 'gene_lists', out);
  }

  // ---- collections

  /** the reference's collections (GO BP, MF, CC, then custom enrichment sets as collections of one), by component */
  collections(ctx: RefContext | null): { comp: RefComp; items: CollOption[] }[] {
    if (!ctx) return [];
    return ctx.comps
      .map((comp) => {
        const colls = library.collections
          .filter((c) => c.component === comp.genome)
          .sort((a, b) => (NS_ORDER[a.source.kind === 'gaf' ? a.source.namespace : ''] ?? 9) - (NS_ORDER[b.source.kind === 'gaf' ? b.source.namespace : ''] ?? 9))
          .map(
            (c): CollOption => ({
              id: c.id,
              name: c.name,
              size: c.sets.length,
              terms: true,
              item: c,
              stage: `${c.id}#${c.sets.length}#${c.source.kind === 'gaf' ? (c.source.go_release ?? '') : ''}`,
              bp: c.source.kind === 'gaf' && c.source.namespace === 'BP',
            }),
          );
        const sets = plainSets()
          .filter((s) => !isCollection(s) && s.component === comp.genome && s.kind === 'enrichment')
          .map((s): CollOption => {
            const item: GeneSetCollection = { id: `collection:${s.id}`, name: s.name, component: s.component, source: s.source, sets: [s] };
            return { id: item.id, name: s.name, size: s.genes.length, terms: false, item, stage: `${item.id}#${hash(s.genes.join('\n'))}`, bp: false };
          });
        return { comp, items: [...colls, ...sets] };
      })
      .filter((g) => g.items.length);
  }
  collOn(key: string, c: CollOption): boolean {
    const sel = this.of(key).coll;
    return sel ? !!sel[c.id] : c.bp;
  }
  chosen(key: string): CollOption[] {
    return this.collections(refContext())
      .flatMap((g) => g.items)
      .filter((c) => this.collOn(key, c));
  }
  toggleColl(key: string, c: CollOption) {
    this.setColls(key, [c.id], !this.collOn(key, c));
  }
  setColls(key: string, ids: string[], on: boolean) {
    const all = this.collections(refContext()).flatMap((g) => g.items);
    const sel = Object.fromEntries(all.map((x) => [x.id, ids.includes(x.id) ? on : this.collOn(key, x)]));
    this.put(key, { coll: sel });
    void this.applyColl(key);
  }
  /** stage what isn't, then send the stubs ({"$staged": key}) when the choice changed */
  async applyColl(key: string, force = false) {
    const chosen = this.chosen(key);
    if (force) this.staged.clear();
    for (const c of chosen) {
      if (this.staged.has(c.stage)) continue;
      await runtime.backend.call('gene_sets.stage', { key: c.stage, item: c.item as unknown as GeneSetWire });
      this.staged.add(c.stage);
    }
    const sig = JSON.stringify(chosen.map((c) => c.stage));
    if (!force && this.sentColl[key] === sig && steps.values[key]?.collections !== undefined) return;
    this.sentColl[key] = sig;
    steps.setValue(key, 'collections', chosen.length ? chosen.map((c) => ({ $staged: c.stage })) : null);
  }
  /** Run: the Python side may have lost what was staged (a restart); stage the choice again */
  async beforeRun(key: string): Promise<Record<string, unknown>> {
    await this.applyColl(key, true);
    return {};
  }

  autoName(key: string): string {
    const ch = this.chosen(key);
    // as the result will be named (enrichmentNames): colliding collections with their species
    return ch.length ? defaultName(this.method(key), ch.map((c) => ({ id: c.id, short: collShort(c.item), component: c.item.component })), genomeName) : '';
  }

  block(key: string): string | null {
    const ctx = refContext();
    const fromDe = this.fromDe(key);
    // no DE result to test: sclab's reason ("Run Differential Expression first")
    if (fromDe && !this.contrastOptions(key).length) return null;
    const hasColl = this.collections(ctx).length > 0;
    const r = enrichReason({ fromDe, lists: this.nLists(key), hasColl, collOn: this.chosen(key).length, errors: fieldErrors(this.fields(key)) });
    return r || null;
  }

  reset() {
    this.st = {};
    this.matched = {};
    this.sentColl = {};
  }
}
export const enrichUi = new EnrichUi();

// ---------------------------------------------------------------- hooks into steps

steps.blockers[GS_STEP] = (key) => geneSetsUi.block(key);
steps.blockers[QC_STEP] = (key) => qcFilters.block(key);
steps.blockers[EN_STEP] = (key) => enrichUi.block(key);
steps.runExtras[QC_STEP] = async (key) => {
  const f = qcFilters.filters(key);
  return Object.keys(f).length ? { qc_filters: f } : {};
};
steps.runExtras[EN_STEP] = (key) => enrichUi.beforeRun(key);
// an Enrichment run opens its result in a plot tab (the newest enrichment result)
steps.ranHooks.push((key) => {
  if (steps.item(key)?.step.name !== EN_STEP) return;
  void results.reload().then(() => {
    const r = results.list.filter((x) => x.kind === 'enrichment').sort((a, b) => (b.history_id ?? -1) - (a.history_id ?? -1))[0];
    if (r) openEnrichment(r.key);
  });
});
steps.resetHooks.push(() => {
  qcFilters.reset();
  enrichUi.reset();
});
