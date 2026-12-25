// The dataset lineage record, schema "sclab.lineage/1", as sclab keeps it in uns["sclab"]["lineage"] (sclab.lineage,
// sclab 0.5.0.dev97+). sclab makes and updates it (read_adata of a raw file, steps, refresh, save_as, merge_datasets);
// the app reads it through the rpc (lineage.read / write / save_as) and keeps a copy in each dataset's entry of the
// records store (state/records.svelte.ts), for the Datasets page's lists while the data is not open.
//
// Built here, without Python, only what no open dataset can give: a placeholder for an entry whose data hasn't been
// read yet (a browser copy of an older app found in storage, a session dataset not linked yet), replaced by the data's
// own record on its next load; and Duplicate's record (the copy is made in browser storage, or beside the open dataset
// in a kernel, and is not the open dataset), written into the copy's data on its next load.
//
// The id follows the list entry: a new one only on a load from a raw file, Save as (a new name), a merge or a split. A
// step in the same entry keeps the id; only the content signature changes (appended to content_history).

export const LINEAGE_SCHEMA = 'sclab.lineage/1';

/** A raw file the dataset was read from. `id`: urn:sha256:<file_sha256>; null (and file_sha256 null) when unhashable. */
export interface LineageSource {
  id: string | null;
  file_sha256: string | null;
  file_name: string | null;
  size: number | null;
  content_signature: string | null;
  role: 'raw';
}

/** The cells a merge input or a split took: its label column and value, the barcode suffix the merge added, the set of
 *  its barcodes ("sha256:<hex>" of the sorted barcodes). */
export interface LineageCells {
  label: string;
  value: string;
  barcode?: { suffix: string };
  barcode_set?: string;
}

export interface LineageParent {
  id: string;
  content_signature: string | null;
  name: string | null;
  relation: 'processed' | 'merge_input' | 'split_of';
  /** processed: the History entries run under the parent's id (indexes, both included; sclab's save_as) and the History
   *  hash at `to`; null when none ran */
  steps: { from: number; to: number; history_hash: string | null } | null;
  cells: LineageCells | null;
}

export interface ContentChange {
  content_signature: string | null;
  history_hash: string | null;
  /** the index of the History entry after which it was taken (null: before any) */
  step: number | null;
}

export interface LineageRecord {
  schema: typeof LINEAGE_SCHEMA;
  id: string;
  /** null until signed: a large file read in view only (sclab's read_adata(sign=False)), signed by refresh once loaded */
  content_signature: string | null;
  /** "counts" when that layer exists, else "X" (the layer name is not hashed) */
  signature_layer: string | null;
  created: string;
  sources: LineageSource[];
  derived_from: LineageParent[];
  content_history: ContentChange[];
  activity: { type: 'load' | 'save_as' | 'merge' | 'split'; sclab_version: string | null };
}

/** An id sclab takes for a dataset (merge_datasets' lineage_ids, validate): urn:uuid:<uuid>. */
export const isUuid = (id: string | null | undefined) => !!id && /^urn:uuid:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);

/** A new entry id: urn:uuid:<uuid4>. */
export function mintId(): string {
  const c = globalThis.crypto as Crypto | undefined;
  if (c?.randomUUID) return `urn:uuid:${c.randomUUID()}`;
  const b = new Uint8Array(16).map(() => Math.floor(Math.random() * 256));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
  return `urn:uuid:${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

const now = () => new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');

/** An entry's record before its data was read (no Python): a new id, activity load, the source's name if known, no
 *  signature. The data's own record replaces it on the next load (state/records.svelte.ts, `sync`). */
export function placeholder(fileName: string | null = null): LineageRecord {
  return {
    schema: LINEAGE_SCHEMA,
    id: mintId(),
    content_signature: null,
    signature_layer: null,
    created: now(),
    sources: fileName ? [{ id: null, file_sha256: null, file_name: fileName, size: null, content_signature: null, role: 'raw' }] : [],
    derived_from: [],
    content_history: [],
    activity: { type: 'load', sclab_version: null },
  };
}

/** A placeholder: nothing known of the data yet (no signature, no parent). */
export const isPlaceholder = (rec: LineageRecord) => !rec.content_signature && !rec.derived_from.length && !rec.content_history.some((c) => c.content_signature);

/** Duplicate of `rec` (named `name`): a new id, "processed" from it with no steps (null: none ran under its id since),
 *  its content and sources, as sclab's save_as makes it (the copy is not the open dataset; written into its data on its
 *  next load). */
export function duplicateOf(rec: LineageRecord, name: string): LineageRecord {
  const last = rec.content_history.at(-1);
  return {
    schema: LINEAGE_SCHEMA,
    id: mintId(),
    content_signature: rec.content_signature,
    signature_layer: rec.signature_layer,
    created: now(),
    sources: rec.sources.map((s) => ({ ...s })),
    derived_from: [{ id: rec.id, content_signature: rec.content_signature, name, relation: 'processed', steps: null, cells: null }],
    content_history: last ? [{ ...last }] : [],
    activity: { type: 'save_as', sclab_version: rec.activity.sclab_version },
  };
}

/** The record as sclab's validate takes it (lineage.write): content changes without a History hash (a placeholder's)
 *  left out, parent ids that aren't urn:uuid ids null. */
export function forSclab(rec: LineageRecord): LineageRecord {
  const uuid = (id: string | null) => (id && /^urn:uuid:/.test(id) ? id : null);
  return {
    ...rec,
    content_history: rec.content_history.filter((c) => typeof c.history_hash === 'string'),
    derived_from: rec.derived_from.map((p) => ({ ...p, id: uuid(p.id) as string, steps: p.steps && typeof p.steps.history_hash === 'string' ? p.steps : null })),
  };
}

/** The record's raw file hashes (its sources'). */
export const fileHashes = (rec: LineageRecord) => rec.sources.map((s) => s.file_sha256).filter((x): x is string => !!x);

/** The data is its raw source's content (unchanged since that file was read): the signature of its first source. */
export const rawContent = (rec: LineageRecord) => !!rec.content_signature && rec.sources[0]?.content_signature === rec.content_signature;

/** The signatures a raw file was known by: the source's own, and the record's first content (before any step). */
export function rawSignatures(rec: LineageRecord): string[] {
  const out = rec.sources.map((s) => s.content_signature).filter((x): x is string => !!x);
  if (rec.activity.type === 'load' && rec.content_history.length <= 1 && rec.content_signature) out.push(rec.content_signature);
  return [...new Set(out)];
}

/** A plain copy that parses back (sclab's record through the rpc; records export / import). null: not a lineage record
 *  this version reads. */
export function parseLineage(x: unknown): LineageRecord | null {
  const r = x as LineageRecord;
  if (!r || r.schema !== LINEAGE_SCHEMA || typeof r.id !== 'string' || !Array.isArray(r.sources) || !Array.isArray(r.derived_from)) return null;
  return { ...r, content_history: Array.isArray(r.content_history) ? r.content_history : [], signature_layer: r.signature_layer ?? null };
}
