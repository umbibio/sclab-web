// The mock backend's mirror of sclab.lineage (sclab 0.5.0.dev95+; the real one runs in Python: sclab_web/lineage.py):
// the record read_adata makes for a raw file, refresh (a content change appended), save_as, merge_datasets' record and
// validate's main checks. The content signature is the mock's: its file's content key, the shape and the data steps run
// (a "#mock-content:<key>" first line of a picked file; scripts/test-datasets-page-ui.mjs), not sclab's cs1 bytes.
import type { HistoryEntry } from './protocol';
import { LINEAGE_SCHEMA, mintId, type LineageParent, type LineageRecord, type LineageSource } from '../lineage';
import { Sha256 } from '../storage/sha256';

const enc = new TextEncoder();
const hex = (t: string) => new Sha256().update(enc.encode(t)).hex();
const now = () => new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
const VERSION = '0.5.0.dev96';

export interface MockContent {
  key: string;
  n_obs: number;
  n_vars: number;
  history: HistoryEntry[];
}

const done = (h: HistoryEntry[]) => h.filter((x) => !x.status || x.status === 'success');

/** The mock's content signature: its content key, the shape and the data steps (not Edit Dataset Info). */
export function signature(c: MockContent): string {
  return `cs1:${hex(`${c.key}|${c.n_obs}|${c.n_vars}|${done(c.history).filter((h) => !['dataset_info', 'Edit Dataset Info'].includes(h.step)).map((h) => h.step).join(',')}`)}`;
}

/** sclab's history_hash: of the successful entries' step and params. */
export const historyHash = (h: HistoryEntry[]) => hex(JSON.stringify(done(h).map((x) => ({ step: x.step, params: x.params }))));

const change = (c: MockContent) => ({ content_signature: signature(c), history_hash: historyHash(c.history), step: c.history.length ? c.history.length - 1 : null });

function fresh(type: LineageRecord['activity']['type'], c: MockContent): LineageRecord {
  const ch = change(c);
  return { schema: LINEAGE_SCHEMA, id: mintId(), content_signature: ch.content_signature, signature_layer: 'counts', created: now(), sources: [], derived_from: [], content_history: [ch], activity: { type, sclab_version: VERSION } };
}

/** read_adata of a raw file: a new record, the file as its source (`sha`: its sha256, null when unhashable). */
export function onLoad(c: MockContent, file: { sha: string | null; name: string; size: number | null }): LineageRecord {
  const r = fresh('load', c);
  r.sources = [{ id: file.sha ? `urn:sha256:${file.sha}` : null, file_sha256: file.sha, file_name: file.name, size: file.size, content_signature: r.content_signature, role: 'raw' }];
  return r;
}

/** refresh: the signature again; a change is appended to content_history. */
export function refresh(rec: LineageRecord, c: MockContent): LineageRecord {
  const ch = change(c);
  if (ch.content_signature === rec.content_signature) return rec;
  return { ...rec, content_signature: ch.content_signature, signature_layer: 'counts', content_history: [...rec.content_history, ch] };
}

/** save_as: a new id, "processed" from the old one (refreshed first; steps none), the sources carried over. */
export function saveAs(rec: LineageRecord | null, c: MockContent, name: string | null): LineageRecord {
  const old = rec ? refresh(rec, c) : null;
  const r = fresh('save_as', c);
  r.sources = old ? old.sources.map((s) => ({ ...s })) : [];
  r.derived_from = old ? [{ id: old.id, content_signature: old.content_signature, name, relation: 'processed', steps: null, cells: null }] : [];
  return r;
}

/** merge_datasets' record: a merge_input per input (by its key, the label column's value), their sources' union. */
export function merged(inputs: { value: string; rec: LineageRecord | null; c: MockContent }[], label: string, c: MockContent): LineageRecord {
  const r = fresh('merge', c);
  const seen = new Set<string>();
  const sources: LineageSource[] = [];
  for (const i of inputs)
    for (const s of i.rec?.sources ?? []) {
      const k = s.id ?? `${s.file_name}|${s.size}`;
      if (!seen.has(k)) (seen.add(k), sources.push(s));
    }
  r.sources = sources;
  r.derived_from = inputs.map(
    (i): LineageParent => ({
      id: i.rec?.id ?? mintId(),
      content_signature: i.rec?.content_signature ?? signature(i.c),
      name: i.value,
      relation: 'merge_input',
      steps: null,
      cells: { label, value: i.value, barcode: { suffix: `-${i.value}` }, barcode_set: `sha256:${hex(`${i.value}|${i.c.n_obs}`)}` },
    }),
  );
  return r;
}

/** validate's main checks: the first problem, '' valid. */
export function validate(r: LineageRecord): string {
  if (r?.schema !== LINEAGE_SCHEMA) return `schema must be '${LINEAGE_SCHEMA}'`;
  if (!/^urn:uuid:[0-9a-f-]{36}$/.test(r.id)) return "id must be 'urn:uuid:<uuid>'";
  if (!Array.isArray(r.content_history) || r.content_history.some((e) => typeof e.history_hash !== 'string')) return 'content_history[0]: history_hash must be a string';
  if (r.derived_from.some((d) => d.id != null && !/^urn:uuid:/.test(d.id))) return "derived_from[0]: id must be 'urn:uuid:<uuid>'";
  return '';
}
