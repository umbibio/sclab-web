// Dataset info (docs/contracts/dataset-info.md): the editor's words, the Dataset tab's form and the Samples tab's
// columns over sclab's field table (sclab.dataset_info.fields(): names, places, labels, ontology prefixes, allowed
// values; the designer's labels and sections are the layer on top), the checklist, the per-sample maps, Mixed, the
// DOI and ontology ID checks, TSV paste, and the History's burst merging. Pure: no Svelte, no backend
// (scripts/test-dataset-info.mjs).
//
// Strings: the designer's spec (verbatim) unless marked "invented".
import type { DatasetInfoData, HistoryEntry, InfoCheck, InfoField, InfoSamples, SampleValue } from './backend/protocol';

const int = (n: number) => n.toLocaleString('en-US');

/** The History entry's `step` of sclab's step Edit Dataset Info (`dataset_info`). */
export const INFO_STEP = 'dataset_info';
export const INFO_TITLE = 'Edit Dataset Info';
/** A burst of saves shows as one History row until another step runs, or after this much idle time. */
export const BURST_MS = 5 * 60_000;

export const INFO_TEXT = {
  section: 'Dataset info',
  edit: 'Edit…',
  crumb: (name: string) => `Datasets › ${name} › Info`,
  crumbInfo: 'Info',
  back: '← Datasets',
  tabDataset: 'Dataset',
  tabSamples: 'Samples',
  saved: 'Saved',
  // Dataset tab sections
  secDescription: 'Description',
  secOrganism: 'Organism and genome',
  secProcessing: 'Processing',
  secPublication: 'Publication',
  secLicense: 'License',
  secPeople: 'People',
  secDefaults: 'Defaults',
  title: 'Title',
  description: 'Description',
  organism: 'Organism',
  assembly: 'Genome assembly',
  annotation: 'Annotation release',
  suggest: 'Suggest',
  pipeline: 'Pipeline',
  version: 'Version',
  reference: 'Reference',
  referenceHint: 'Citation or URL', // invented (the field's placeholder; spec: "Reference (citation or URL)")
  doi: 'DOI',
  badDoi: "Doesn't look like a DOI",
  accessions: 'Accessions',
  accType: 'Type',
  accId: 'ID',
  addAccession: 'Add accession',
  license: 'License',
  licenseOther: 'Other…',
  licenseOtherLabel: 'License name', // invented (the Other… text field's accessible name)
  contributors: 'Contributors',
  name: 'Name',
  orcid: 'ORCID',
  orcidOptional: 'optional', // the ORCID field's placeholder (spec: "ORCID optional")
  role: 'Role',
  addContributor: 'Add contributor', // invented (as "Add accession")
  remove: 'Remove', // invented (a row's × button)
  contact: 'Contact email',
  batchColumns: 'Batch columns',
  defaultEmbedding: 'Default embedding',
  none: 'None', // invented (an empty select)
  // Samples tab
  rowPer: 'One row per:',
  columns: 'Columns',
  setAll: 'Set all…',
  copyFrom: 'Copy from column…',
  mixed: 'Mixed',
  cellTypeFrom: 'Cell type from:',
  /** "Set Tissue for all 2,140 cells in s1?" */
  setConfirm: (label: string, cells: number, samples: string[]) => `Set ${label} for all ${int(cells)} cells in ${samples.join(', ')}?`,
  /** invented: a save that clears the mixed values of other samples (a map names one value per sample) */
  clearConfirm: (label: string, samples: string[]) => `Clear ${label} in ${samples.join(', ')} (Mixed)?`,
  set: 'Set', // invented (the confirm's button)
  cancel: 'Cancel', // invented
  apply: 'Apply', // invented (Set all… / Copy from column… inline forms)
  noRows: 'No cell column to make rows of', // invented (no categorical column)
  sampleCells: (n: number) => int(n),
  // ontology IDs
  ontologyId: 'Ontology ID',
  ontologyPlaceholder: 'e.g. UBERON:0002048',
  badOntology: "Doesn't look like an ontology ID",
  dotTip: (label: string, id: string) => (label ? `${label} · ${id}` : id),
  // checklist
  ready: 'Ready to publish',
  readyCount: (done: number, total: number) => `Ready to publish · ${done} of ${total}`,
  missing: 'Missing',
  exportLine: (done: number, total: number) => `Dataset info · ${done} of ${total}`,
  review: 'Review',
  // History
  historyStep: 'Edit dataset info',
  sampleFields: (n: number) => `${n} sample ${n === 1 ? 'field' : 'fields'}`,
  // About (invented: the viewer's lines)
  genomeLine: (g: string) => g,
  accessionLine: (db: string, id: string) => `${db} ${id}`,
};

// ---------------------------------------------------------------- the field table

export const fieldOf = (fields: readonly InfoField[], name: string) => fields.find((f) => f.name === name) ?? null;
/** A term id field's label field, null if none. */
export const labelFieldOf = (fields: readonly InfoField[], term: string) => fields.find((f) => f.label_of === term) ?? null;

/** The Samples tab's columns: the label field (or the plain one), its term id field, the label shown. */
export interface SampleColumn {
  /** the field the column shows (a label field for an ontology term, else the field itself) */
  name: string;
  /** the term id field, for an ontology term */
  term: string | null;
  label: string;
  /** the only values allowed (Tissue type, Suspension type) */
  values: string[];
  /** human only (self_reported_ethnicity) */
  humanOnly: boolean;
}
/** The default columns (spec §3): Assay, Tissue, Disease, Sex, Donor, Condition. */
export const DEFAULT_SAMPLE_COLS = ['assay', 'tissue', 'disease', 'sex', 'donor_id', 'condition'];
/** The Columns menu's others, in the spec's order. */
export const MORE_SAMPLE_COLS = ['tissue_type', 'development_stage', 'self_reported_ethnicity', 'suspension_type', 'strain', 'timepoint', 'replicate'];
/** The designer's labels where they differ from sclab's field table. */
const LABELS: Record<string, string> = { donor_id: 'Donor' };

export function sampleColumn(fields: readonly InfoField[], name: string): SampleColumn | null {
  const f = fieldOf(fields, name);
  if (!f) return null;
  const term = f.label_of ? fieldOf(fields, f.label_of) : null;
  return {
    name,
    term: term?.name ?? null,
    label: LABELS[name] ?? f.label,
    values: (f.values.length ? f.values : []).map(String),
    humanOnly: name === 'self_reported_ethnicity',
  };
}

/** The obs columns the Samples table reads: each column's field and its term id. */
export const sampleReadColumns = (cols: readonly SampleColumn[]) => cols.flatMap((c) => (c.term ? [c.name, c.term] : [c.name]));

/** Human: NCBITaxon:9606 (the Columns menu offers self_reported_ethnicity then). */
export const isHuman = (info: Record<string, unknown>) => info.organism_ontology_term_id === 'NCBITaxon:9606' || /^homo sapiens$/i.test(String(info.organism ?? ''));

/** The Ontology ID field's example per field: the spec's for Tissue, sclab's help text's for the others where it has
 *  one, invented for the rest (development stage, ethnicity, organism, cell type). */
const ID_EXAMPLE: Record<string, string> = {
  tissue: 'UBERON:0002048',
  assay: 'EFO:0009922',
  disease: 'PATO:0000461',
  sex: 'PATO:0000383',
  development_stage: 'HsapDv:0000087',
  self_reported_ethnicity: 'HANCESTRO:0005',
  organism: 'NCBITaxon:9606',
  cell_type: 'CL:0000236',
};
/** "e.g. UBERON:0002048" */
export const idPlaceholder = (field: string) => (ID_EXAMPLE[field] ? `e.g. ${ID_EXAMPLE[field]}` : INFO_TEXT.ontologyPlaceholder);

// ---------------------------------------------------------------- the checks

/** "10.1126/science.abl4896" (also "doi:10…", "https://doi.org/10…"); empty is not malformed. */
export function isDoi(s: string): boolean {
  const t = s.trim().replace(/^(doi:\s*|https?:\/\/(dx\.)?doi\.org\/)/i, '');
  return /^10\.\d{4,9}\/\S+$/.test(t);
}
/** A DOI as its plain form ("10.…"). */
export const plainDoi = (s: string) => s.trim().replace(/^(doi:\s*|https?:\/\/(dx\.)?doi\.org\/)/i, '');

/** sclab's term check (dataset_info._term_ok): PREFIX:digits with an allowed prefix, a Cellosaurus CVCL_xxxx; the
 *  special values ("unknown", "na"); a multi-term field's terms joined by " || ". No prefixes: any PREFIX:digits. */
export function isOntologyId(s: string, f?: Pick<InfoField, 'ontology' | 'special' | 'multi'> | null): boolean {
  const v = s.trim();
  if (!v) return true;
  if (f?.special.includes(v)) return true;
  const terms = f?.multi ? v.split(' || ') : [v];
  const prefixes = f?.ontology ?? [];
  return terms.every((t) => {
    if ((!prefixes.length || prefixes.includes('CVCL')) && /^CVCL_[A-Z0-9]{4,}$/.test(t)) return true;
    const m = /^([A-Za-z]+):(\d+)$/.exec(t);
    return !!m && (!prefixes.length || prefixes.includes(m[1]));
  });
}
/** Multi-term values sorted and unique (" || "), as CELLxGENE wants them. */
export const joinTerms = (s: string, multi: boolean) => (multi ? [...new Set(s.split('||').map((t) => t.trim()).filter(Boolean))].sort().join(' || ') : s.trim());

// ---------------------------------------------------------------- the checklist (spec §5)

export interface CheckItem {
  key: string;
  label: string;
  done: boolean;
  /** where it jumps: the tab and the field */
  tab: 'dataset' | 'samples';
  field: string;
}

const isPresent = (checks: readonly InfoCheck[], name: string) => checks.some((c) => c.field === name && c.status === 'present');
const has = (v: unknown) => v != null && v !== '' && !(Array.isArray(v) && !v.length) && !(typeof v === 'object' && !Array.isArray(v) && !Object.keys(v as object).length);
/** The genomes of the record as a list. */
export const genomesOf = (info: Record<string, unknown>): { assembly?: string; annotation?: string | null; organism?: string | null; id?: string | null; accession?: string | null }[] => {
  const g = info.genome;
  if (Array.isArray(g)) return g.filter((x) => x && typeof x === 'object');
  return g && typeof g === 'object' ? [g as { assembly?: string }] : [];
};
/** A per-sample field is filled for every sample: each row has a value (one, or a mix without empty cells), in the
 *  label column or the term column. */
export function everySample(samples: InfoSamples | null, col: string, term: string | null): boolean | null {
  if (!samples || !samples.rows.length) return null;
  const filled = (v: SampleValue | undefined) => v != null && v !== '' && !(typeof v === 'object' && v.missing > 0);
  const a = samples.values[col];
  const b = term ? samples.values[term] : undefined;
  if (!a && !b) return false;
  return samples.rows.every((_, i) => filled(a?.[i]) || filled(b?.[i]));
}

/** The checklist's items (spec §5): the dataset's fields from check(), the per-sample ones filled for every sample
 *  (else check()'s "present"), and the cell type column. */
export function checklist(d: Pick<DatasetInfoData, 'info' | 'checklist'>, samples: InfoSamples | null): CheckItem[] {
  const c = d.checklist;
  const info = d.info;
  const genomes = genomesOf(info);
  const pipeline = info.pipeline as { name?: string } | undefined;
  const item = (key: string, label: string, done: boolean, tab: CheckItem['tab'] = 'dataset', field = key): CheckItem => ({ key, label, done, tab, field });
  const perSample = (key: string, label: string, term: string | null) => {
    const every = everySample(samples, key, term);
    return item(key, label, every ?? (isPresent(c, key) || (term != null && isPresent(c, term))), 'samples');
  };
  return [
    item('title', INFO_TEXT.title, isPresent(c, 'title')),
    item('description', INFO_TEXT.description, isPresent(c, 'description')),
    item('organism', INFO_TEXT.organism, isPresent(c, 'organism_ontology_term_id') || isPresent(c, 'organism')),
    item('assembly', INFO_TEXT.assembly, isPresent(c, 'genome') && genomes.length > 0 && genomes.every((g) => has(g.assembly))),
    item('annotation', INFO_TEXT.annotation, genomes.length > 0 && genomes.every((g) => has(g.annotation))),
    item('pipeline', INFO_TEXT.pipeline, isPresent(c, 'pipeline') && has(pipeline?.name)),
    item('license', INFO_TEXT.license, isPresent(c, 'license')),
    item('doi', 'DOI or an accession', isPresent(c, 'publication_doi') || isPresent(c, 'accessions')),
    item('contact', INFO_TEXT.contact, isPresent(c, 'contact')),
    perSample('assay', 'Assay', 'assay_ontology_term_id'),
    perSample('tissue', 'Tissue', 'tissue_ontology_term_id'),
    perSample('disease', 'Disease', 'disease_ontology_term_id'),
    perSample('sex', 'Sex', 'sex_ontology_term_id'),
    perSample('donor_id', 'Donor', null),
    item('cell_type', 'Cell type', isPresent(c, 'cell_type') || isPresent(c, 'cell_type_ontology_term_id'), 'samples', 'cell_type'),
  ];
}

/** sclab's hint under the checklist: check()'s message for batch_condition when it is not set (an obs column "batch" that
 *  looks like one), else null. */
export const batchHint = (checks: readonly InfoCheck[]): string | null =>
  checks.find((c) => c.field === 'batch_condition' && c.status !== 'present' && c.message)?.message ?? null;

export const doneCount = (items: readonly CheckItem[]) => items.filter((i) => i.done).length;
/** The chip: "Ready to publish · 6 of 15", or "Ready to publish" when complete. */
export const chipText = (items: readonly CheckItem[]) => countText(doneCount(items), items.length);
export const countText = (done: number, total: number) => (done === total ? INFO_TEXT.ready : INFO_TEXT.readyCount(done, total));

// ---------------------------------------------------------------- per-sample values and maps

export type Cell = string | number | boolean | null;
export const isMixed = (v: SampleValue | undefined): v is { mixed: number; missing: number } => v != null && typeof v === 'object';
/** A value as text ('' none; Mixed is not a value) */
export const cellText = (v: SampleValue | undefined) => (v == null || isMixed(v) ? '' : String(v));

/** Pending edits of one field: row key → value (null: clear). */
export type RowEdits = Record<string, Cell>;

/** `{"from": by, "map": {...}}`: each row's value now (Mixed and empty rows left out), the edits over them. Null: every
 *  value empty (the field is removed). */
export function sampleMap(samples: InfoSamples, field: string, edits: RowEdits): { from: string; map: Record<string, Cell> } | null {
  const now = samples.values[field] ?? [];
  const map: Record<string, Cell> = {};
  samples.rows.forEach((r, i) => {
    const v = r.key in edits ? edits[r.key] : now[i];
    if (v != null && v !== '' && !isMixed(v)) map[r.key] = v;
  });
  return Object.keys(map).length ? { from: samples.by, map } : null;
}

/** The rows whose Mixed values a save of `edits` to `field` overwrites (`set`: edited) or clears (`cleared`: not edited,
 *  a map names one value per row), with their cells. */
export function mixedHit(samples: InfoSamples, field: string, edits: RowEdits): { set: string[]; cleared: string[]; cells: number } {
  const now = samples.values[field] ?? [];
  const out = { set: [] as string[], cleared: [] as string[], cells: 0 };
  samples.rows.forEach((r, i) => {
    if (!isMixed(now[i])) return;
    if (r.key in edits) {
      out.set.push(r.key);
      out.cells += r.n;
    } else out.cleared.push(r.key);
  });
  return out;
}

/** "Copy from column…": the row column's values of `source`, one per row (null when a row has none or several). */
export interface CopySource {
  /** each row's value of the source column */
  values: SampleValue[];
}
/** The write that copies `source` into a field: `{"from": source}` when it is one value per row and different rows have
 *  different values (1:1: the column itself), else a map from the row column (several rows share a value); a source
 *  that varies within a row is copied as it is (`{"from": source}`). */
export function copySpec(samples: InfoSamples, source: string, values: readonly SampleValue[]): { from: string; map?: Record<string, Cell> } {
  if (values.some(isMixed)) return { from: source };
  const seen = new Set<string>();
  let oneToOne = true;
  for (const v of values) {
    if (v == null) continue;
    const k = String(v);
    if (seen.has(k)) oneToOne = false;
    seen.add(k);
  }
  if (oneToOne) return { from: source };
  const map: Record<string, Cell> = {};
  samples.rows.forEach((r, i) => {
    const v = values[i];
    if (v != null && !isMixed(v)) map[r.key] = v;
  });
  return { from: samples.by, map };
}

/** A pasted TSV block as rows of cells (trailing empty line dropped; "\r\n" too). */
export function parseTsv(text: string): string[][] {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  if (lines.length > 1 && lines[lines.length - 1] === '') lines.pop();
  return lines.map((l) => l.split('\t'));
}

// ---------------------------------------------------------------- History: one row per burst (spec §6)

/** The fields a dataset_info entry names, as the History row says them: a term id as its label field ("tissue"), the
 *  per-sample (obs / var) ones apart. */
export function entryFields(params: Record<string, unknown> | null | undefined): { dataset: string[]; samples: string[] } {
  const info = (params?.info ?? {}) as Record<string, unknown>;
  const dataset: string[] = [];
  const samples: string[] = [];
  for (const [k, v] of Object.entries(info)) {
    const name = k.replace(/_ontology_term_id$/, '');
    const perCell = (v != null && typeof v === 'object' && !Array.isArray(v) && 'from' in (v as object)) || SAMPLE_FIELDS.has(name);
    const list = perCell ? samples : dataset;
    if (!list.includes(name)) list.push(name);
  }
  return { dataset, samples };
}
/** The obs / var fields of sclab's table (a constant is per cell too). */
const SAMPLE_FIELDS = new Set(['assay', 'tissue', 'tissue_type', 'disease', 'development_stage', 'sex', 'self_reported_ethnicity', 'cell_type', 'donor_id', 'suspension_type', 'is_primary_data', 'sample_id', 'strain', 'condition', 'timepoint', 'replicate', 'feature_is_filtered', 'feature_name', 'feature_biotype', 'feature_reference']);

/** "title, license, 3 sample fields" (the fields of a burst, in order of first save). */
export function burstText(entries: readonly { params?: Record<string, unknown> | null }[]): string {
  const dataset: string[] = [];
  const samples = new Set<string>();
  for (const e of entries) {
    const f = entryFields(e.params);
    for (const d of f.dataset) if (!dataset.includes(d)) dataset.push(d);
    for (const s of f.samples) samples.add(s);
  }
  return [...dataset, ...(samples.size ? [INFO_TEXT.sampleFields(samples.size)] : [])].join(', ');
}

const isInfoEntry = (e: HistoryEntry) => (e.step === INFO_TITLE || e.step === INFO_STEP) && (!e.status || e.status === 'success');

/** History indices grouped by burst: consecutive successful dataset_info entries no more than BURST_MS apart are one
 *  group (in order); every other entry is a group of its own. The entries stay as they are (replay is exact). */
export function bursts(entries: readonly HistoryEntry[]): number[][] {
  const out: number[][] = [];
  entries.forEach((e, i) => {
    const last = out[out.length - 1];
    const prev = last ? entries[last[last.length - 1]] : null;
    if (prev && isInfoEntry(e) && isInfoEntry(prev)) {
      const a = Date.parse(prev.time ?? '');
      const b = Date.parse(e.time ?? '');
      if (Number.isNaN(a) || Number.isNaN(b) || b - a <= BURST_MS) {
        last.push(i);
        return;
      }
    }
    out.push([i]);
  });
  return out;
}

// ---------------------------------------------------------------- the Dataset tab's licenses

export const LICENSES: readonly { label: string; value: string }[] = [
  { label: 'CC BY 4.0', value: 'CC-BY-4.0' },
  { label: 'CC0 1.0', value: 'CC0-1.0' },
  { label: 'CC BY-NC 4.0', value: 'CC-BY-NC-4.0' },
];
/** The select's choice for a stored license: a preset's value, else "other". */
export const licenseChoice = (v: unknown) => (typeof v === 'string' && v ? (LICENSES.find((l) => l.value === v || l.label === v)?.value ?? 'other') : '');
/** A license as shown (a preset's label). */
export const licenseText = (v: unknown) => (typeof v === 'string' ? (LICENSES.find((l) => l.value === v)?.label ?? v) : '');

export const ACCESSION_DBS = ['GEO', 'SRA', 'ArrayExpress', 'Other'] as const;

// ---------------------------------------------------------------- the suggestion line

/** "GRCh38 · Ensembl 116 · from ENSG IDs" (guess_genomes's evidence "ENSG prefix" said as "ENSG IDs"). */
export function suggestText(g: { assembly?: string | null; annotation?: string | null; organism?: string | null; evidence?: string | null }): string {
  const ev = g.evidence ? `from ${g.evidence.replace(/ prefix$/, ' IDs')}` : '';
  return [g.assembly, g.annotation, !g.assembly ? g.organism : null, ev].filter(Boolean).join(' · ');
}

// ---------------------------------------------------------------- About this dataset (the viewer)

/** The lines About this dataset adds from the record: organism and genome, DOI, accessions, license. */
export function aboutLines(info: Record<string, unknown>): { organism: string; genome: string; doi: string; accessions: string[]; license: string } {
  const genomes = genomesOf(info)
    .map((g) => [g.assembly, g.annotation].filter(Boolean).join(' · '))
    .filter(Boolean);
  const acc = Array.isArray(info.accessions) ? (info.accessions as { db?: string; id?: string }[]).filter((a) => a?.id).map((a) => INFO_TEXT.accessionLine(a.db ?? '', a.id ?? '').trim()) : [];
  return {
    organism: typeof info.organism === 'string' ? info.organism : typeof info.organism_ontology_term_id === 'string' ? info.organism_ontology_term_id : '',
    genome: genomes.join(', '),
    doi: typeof info.publication_doi === 'string' ? plainDoi(info.publication_doi) : '',
    accessions: acc,
    license: licenseText(info.license),
  };
}
