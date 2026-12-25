// The mock backend's mirror of sclab.lineage (sclab 0.5.0.dev97; the real one runs in Python: sclab_web/lineage.py):
// the record read_adata makes for a raw file (signed or not: `sign`), refresh (an unsigned record signed in place, a
// content change appended), save_as (its steps), merge_datasets' record (`lineage_ids`) and validate's main checks. The content signature is the mock's: its file's content key, the shape and the data steps run
// (a "#mock-content:<key>" first line of a picked file; scripts/test-datasets-page-ui.mjs), not sclab's cs1 bytes.
import type { HistoryEntry } from './protocol';
import { LINEAGE_SCHEMA, mintId, type LineageParent, type LineageRecord, type LineageSource } from '../lineage';
import { Sha256 } from '../storage/sha256';

const enc = new TextEncoder();
const hex = (t: string) => new Sha256().update(enc.encode(t)).hex();
const now = () => new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
const VERSION = '0.5.0.dev97';
/** a lazy open of a file this large is not signed (sclab_web.lineage.SIGN_MAX_BYTES) */
export const SIGN_MAX_BYTES = 2 ** 30;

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

/** read_adata of a raw file: a new record, the file as its source (`sha`: its sha256, null when unhashable). `sign`
 *  false (read_adata(sign=False)): no content signature and no file hash, until refresh. */
export function onLoad(c: MockContent, file: { sha: string | null; name: string; size: number | null }, sign = true): LineageRecord {
  const r = fresh('load', c);
  if (!sign) {
    r.content_signature = null;
    r.content_history = r.content_history.map((x) => ({ ...x, content_signature: null }));
  }
  const sha = sign ? file.sha : null;
  r.sources = [{ id: sha ? `urn:sha256:${sha}` : null, file_sha256: sha, file_name: file.name, size: sign ? file.size : null, content_signature: r.content_signature, role: 'raw' }];
  return r;
}

/** refresh: the signature again; a change is appended to content_history. An unsigned record is signed in place (its
 *  first content_history entry's and a load's source's too). */
export function refresh(rec: LineageRecord, c: MockContent): LineageRecord {
  const ch = change(c);
  if (!rec.content_signature) {
    const cs = ch.content_signature;
    const fill = <X extends { content_signature: string | null }>(x: X, k: number) => (k === 0 && !x.content_signature ? { ...x, content_signature: cs } : x);
    rec = {
      ...rec,
      content_signature: cs,
      signature_layer: 'counts',
      content_history: rec.content_history.map(fill),
      sources: rec.activity.type === 'load' ? rec.sources.map(fill) : rec.sources,
    };
  }
  if (ch.content_signature === rec.content_signature) return rec;
  return { ...rec, content_signature: ch.content_signature, signature_layer: 'counts', content_history: [...rec.content_history, ch] };
}

/** save_as: a new id, "processed" from the old one (refreshed first), the sources carried over. Its steps: the History
 *  entries run under the old id, from the one after its first content_history entry (0 if that was before any) to the
 *  last, with the History's hash; null when none ran. */
export function saveAs(rec: LineageRecord | null, c: MockContent, name: string | null): LineageRecord {
  const old = rec ? refresh(rec, c) : null;
  const r = fresh('save_as', c);
  r.sources = old ? old.sources.map((s) => ({ ...s })) : [];
  const madeAt = old?.content_history[0]?.step ?? null;
  const from = madeAt == null ? 0 : madeAt + 1;
  const to = c.history.length - 1;
  const steps = from <= to ? { from, to, history_hash: historyHash(c.history) } : null;
  r.derived_from = old ? [{ id: old.id, content_signature: old.content_signature, name, relation: 'processed', steps, cells: null }] : [];
  return r;
}

/** merge_datasets' lineage_ids: `{value: {id, content_signature?, name?}}`, checked as sclab checks them. */
export type LineageIds = Record<string, { id: string; content_signature?: string | null; name?: string | null }>;

/** merge_datasets' record: a merge_input per input (by its key, the label column's value), their sources' union;
 *  `ids` (lineage_ids) name an input's entry instead of its own record (refused: a name not merged, a malformed id or
 *  signature). */
export function merged(inputs: { value: string; rec: LineageRecord | null; c: MockContent }[], label: string, c: MockContent, ids: LineageIds | null = null): LineageRecord {
  for (const [k, g] of Object.entries(ids ?? {})) {
    if (!inputs.some((i) => i.value === k)) throw new Error(`lineage_ids: ['${k}'] are not datasets being merged`);
    if (!/^urn:uuid:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(g?.id ?? '')) throw new Error(`lineage_ids['${k}']: id must be 'urn:uuid:<uuid>', not '${g?.id}'`);
    if (g.content_signature != null && !/^cs1:[0-9a-f]{64}$/.test(g.content_signature)) throw new Error(`lineage_ids['${k}']: content_signature must be 'cs1:<64 hex>', not '${g.content_signature}'`);
  }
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
      id: ids?.[i.value]?.id ?? i.rec?.id ?? mintId(),
      content_signature: ids?.[i.value]?.content_signature || i.rec?.content_signature || signature(i.c),
      name: ids?.[i.value]?.name ?? i.value,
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
