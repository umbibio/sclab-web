// STAND-IN (sclab lineage): the dataset lineage record, schema "sclab.lineage/1", as sclab keeps it in
// uns["sclab"]["lineage"] since sclab 0.5.0.dev95 (sclab.lineage; the same shapes and cs1 bytes). Until sclab has it, the app builds the record here and keeps
// it app-side, in the dataset's entry of the records store (state/records.svelte.ts); nothing is written into uns.
// Swap: sclab's load / save_as / merge / split return this record (and sclab.io.peek_sclab reads it from a file); the
// functions below then read it instead of building it, and the rpc's lineage.signature (src/py/sclab_web/lineage.py)
// goes. Every place that builds a record is in this module.
//
// The id follows the list entry: a new one only on a load from a raw file, Save as (a new name), a merge or a split. A
// step in the same entry keeps the id; only the content signature changes (appended to content_history).
import { Sha256 } from './storage/sha256';

export const LINEAGE_SCHEMA = 'sclab.lineage/1';

/** A raw file the dataset was read from. `id`: urn:sha256:<file_sha256>; null (and file_sha256 null) when unhashable. */
export interface LineageSource {
  id: string | null;
  file_sha256: string | null;
  file_name: string;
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
  /** processed: the History entries of the parent that made this one (indexes) and the History hash at `to` */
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
  content_signature: string | null;
  /** "counts" when that layer exists, else "X" (the layer name is not hashed) */
  signature_layer: 'counts' | 'X' | null;
  created: string;
  sources: LineageSource[];
  derived_from: LineageParent[];
  content_history: ContentChange[];
  activity: { type: 'load' | 'save_as' | 'merge' | 'split'; sclab_version: string | null };
}

/** What lineage.signature answers (the rpc's stand-in; sclab later). */
export interface Signature {
  content_signature: string;
  signature_layer: 'counts' | 'X';
  history_hash: string;
  n_obs: number;
  n_vars: number;
  /** the index of the last History entry (null: none) */
  step?: number | null;
}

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

function base(type: LineageRecord['activity']['type'], sig: Signature | null, version: string | null): LineageRecord {
  return {
    schema: LINEAGE_SCHEMA,
    id: mintId(),
    content_signature: sig?.content_signature ?? null,
    signature_layer: sig?.signature_layer ?? null,
    created: now(),
    sources: [],
    derived_from: [],
    // starts with the signature the record was created with
    content_history: [{ content_signature: sig?.content_signature ?? null, history_hash: sig?.history_hash ?? null, step: sig?.step ?? null }],
    activity: { type, sclab_version: version },
  };
}

/** A load. `file`: the raw file's hash and name (the app passes them; null for a source that is not one file). */
export function onLoad(file: { file_sha256: string | null; file_name: string; size: number | null } | null, sig: Signature | null, version: string | null = null): LineageRecord {
  const r = base('load', sig, version);
  if (file) r.sources = [{ id: file.file_sha256 ? `urn:sha256:${file.file_sha256}` : null, ...file, content_signature: sig?.content_signature ?? null, role: 'raw' }];
  return r;
}

/** The content changed within the same entry (a step): the id stays, the change is appended. Same content: unchanged. */
export function contentChanged(rec: LineageRecord, sig: Signature): LineageRecord {
  if (rec.content_signature === sig.content_signature) return rec;
  return {
    ...rec,
    content_signature: sig.content_signature,
    signature_layer: sig.signature_layer,
    content_history: [...rec.content_history, { content_signature: sig.content_signature, history_hash: sig.history_hash, step: sig.step ?? null }],
  };
}

/** Save as `name`: a new id, derived from the old one ("processed", the History entries `from`..`to`). */
export function saveAs(rec: LineageRecord, oldName: string, sig: Signature | null, steps: { from: number; to: number }): LineageRecord {
  const r = base('save_as', sig ?? null, rec.activity.sclab_version);
  r.content_signature = sig?.content_signature ?? rec.content_signature;
  r.signature_layer = sig?.signature_layer ?? rec.signature_layer;
  r.sources = rec.sources.map((s) => ({ ...s }));
  r.derived_from = [{ id: rec.id, content_signature: rec.content_signature, name: oldName, relation: 'processed', steps: { ...steps, history_hash: sig?.history_hash ?? null }, cells: null }];
  return r;
}

/** A merge of `inputs` (each with the label column's value and the barcode suffix it got). */
export function merged(inputs: { rec: LineageRecord | null; name: string; cells: LineageCells }[], sig: Signature | null): LineageRecord {
  const r = base('merge', sig, null);
  const key = (x: LineageSource) => x.id ?? `${x.file_name}|${x.size}`;
  r.sources = inputs.flatMap((i) => i.rec?.sources ?? []).filter((s, k, all) => all.findIndex((x) => key(x) === key(s)) === k);
  r.derived_from = inputs.map((i) => ({ id: i.rec?.id ?? '', content_signature: i.rec?.content_signature ?? null, name: i.name, relation: 'merge_input' as const, steps: null, cells: { ...i.cells } }));
  return r;
}

/** One output of a split by input: the cells of `cells.value` in label column `cells.label` of `parent`. */
export function splitOf(parent: LineageRecord, parentName: string, cells: LineageCells, sig: Signature | null): LineageRecord {
  const r = base('split', sig, parent.activity.sclab_version);
  // a split part has no sources: its derived_from leads to them
  r.derived_from = [{ id: parent.id, content_signature: parent.content_signature, name: parentName, relation: 'split_of', steps: null, cells: { ...cells } }];
  return r;
}

/** "sha256:<hex>" of a set of barcodes (sorted, one per line). */
export function barcodeSet(barcodes: string[]): string {
  const h = new Sha256();
  const enc = new TextEncoder();
  for (const b of [...barcodes].sort()) h.update(enc.encode(`${b}\n`));
  return `sha256:${h.hex()}`;
}

/** The record's raw file hashes (its sources'). */
export const fileHashes = (rec: LineageRecord) => rec.sources.map((s) => s.file_sha256).filter((x): x is string => !!x);

/** The signatures a raw file was known by: the source's own, and the record's first content (before any step). */
export function rawSignatures(rec: LineageRecord): string[] {
  const out = rec.sources.map((s) => s.content_signature).filter((x): x is string => !!x);
  if (rec.activity.type === 'load' && rec.content_history.length <= 1 && rec.content_signature) out.push(rec.content_signature);
  return [...new Set(out)];
}

/** A plain copy that parses back (records export / import). null: not a lineage record this version reads. */
export function parseLineage(x: unknown): LineageRecord | null {
  const r = x as LineageRecord;
  if (!r || r.schema !== LINEAGE_SCHEMA || typeof r.id !== 'string' || !Array.isArray(r.sources) || !Array.isArray(r.derived_from)) return null;
  return { ...r, content_history: Array.isArray(r.content_history) ? r.content_history : [], signature_layer: r.signature_layer ?? null };
}
