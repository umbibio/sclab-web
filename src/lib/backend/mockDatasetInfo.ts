// The mock backend's dataset info (docs/contracts/dataset-info.md): sclab.dataset_info's write / read / check on the
// mock's synthetic obs (constants and `{"from": column, "map": {...}}`, keys matched as text, None/""/[]/{} removes,
// bad input raises before anything is written), Session.dataset_info() and the app's dataset_info.get / .samples. The
// field table is sclab's (mockDatasetInfoFields.ts). var fields are kept as constants only.
import { BackendError, type DatasetInfoData, type InfoCheck, type InfoField, type InfoSamples, type SampleValue } from './protocol';
import { MOCK_INFO_FIELDS } from './mockDatasetInfoFields';
import { ACCESSION } from '../genomes';

type Cell = string | number | null;
export interface InfoFrame {
  index: string[];
  cols: { name: string; kind: string; dtype: string; values: Cell[] }[];
}
export interface InfoHost {
  frame(): InfoFrame;
  /** an obs column written (categorical text) or removed (null) */
  setObs(name: string, values: Cell[] | null): void;
  obsm(): string[];
}

const BY_NAME = new Map(MOCK_INFO_FIELDS.map((f) => [f.name, f]));
const AUTO_ROWS = ['sample_id', 'batch'];
const err = (message: string) => new BackendError({ type: 'ValueError', message });
const empty = (v: unknown) => v == null || ((typeof v === 'string' || Array.isArray(v)) && !v.length) || (typeof v === 'object' && !Array.isArray(v) && !Object.keys(v as object).length);
const blank = (v: Cell | undefined) => v == null || (typeof v === 'string' && !v.trim());

function typeOk(f: InfoField, v: unknown): boolean {
  switch (f.type) {
    case 'str':
      return typeof v === 'string';
    case 'bool':
      return typeof v === 'boolean';
    case 'list[str]':
      return Array.isArray(v) && v.every((x) => typeof x === 'string');
    case 'dict':
      return !!v && typeof v === 'object' && !Array.isArray(v);
    case 'list[dict]':
      return Array.isArray(v) && v.every((x) => x && typeof x === 'object');
    case 'dict|list[dict]':
      return (!!v && typeof v === 'object' && !Array.isArray(v)) || (Array.isArray(v) && v.every((x) => x && typeof x === 'object'));
    case 'list':
      return Array.isArray(v);
  }
  return false;
}

function termOk(t: string, prefixes: string[]) {
  if (prefixes.includes('CVCL') && /^CVCL_[A-Z0-9]{4,}$/.test(t)) return true;
  const m = /^([A-Za-z]+):(\d+)$/.exec(t);
  return !!m && prefixes.includes(m[1]);
}
function valueProblem(f: InfoField, v: unknown): string | null {
  if (f.type === 'bool') return typeof v === 'boolean' || v === 'True' || v === 'False' ? null : `${v} is not True / False`;
  const s = String(v);
  if (f.special.includes(s)) return null;
  if (f.ontology.length) {
    const terms = f.multi ? s.split(' || ') : [s];
    const bad = terms.find((t) => !termOk(t, f.ontology));
    if (bad) return `'${bad}' is not a ${f.ontology.join(' / ')} term id`;
  }
  if (f.values.length && !f.values.includes(s)) return `'${s}' is not one of ${JSON.stringify([...f.values, ...f.special])}`;
  return null;
}

export class MockDatasetInfo {
  /** top-level uns keys and sclab's record */
  private uns = new Map<string, unknown>();
  private record = new Map<string, unknown>();
  private varFields = new Map<string, unknown>();
  /** the obs fields written (dropped on the next open) */
  private written = new Set<string>();
  /** the next suggestion (tests) */
  suggest: DatasetInfoData['suggest'] = { genomes: [{ assembly: 'GRCh38', annotation: 'Ensembl 116', organism: 'Homo sapiens', accession: 'GCA_000001405.15', evidence: 'ENSG prefix' }], organism: { id: 'NCBITaxon:9606', label: 'Homo sapiens', evidence: 'ENSG prefix' } };

  constructor(private host: InfoHost) {}

  /** a new open: the file's info (none) */
  reset() {
    for (const c of this.written) this.host.setObs(c, null);
    this.written.clear();
    this.uns.clear();
    this.record.clear();
    this.varFields.clear();
  }

  private col(name: string) {
    return this.host.frame().cols.find((c) => c.name === name) ?? null;
  }

  /** sclab's _column: a constant, or a mapping from a column ("map" keys as text; no map: the column's values). */
  private column(f: InfoField, spec: unknown): Cell[] {
    const n = this.host.frame().index.length;
    if (spec && typeof spec === 'object' && !Array.isArray(spec)) {
      const s = spec as { from?: string; map?: Record<string, unknown> };
      if (Object.keys(s).some((k) => k !== 'from' && k !== 'map') || !('from' in s)) throw err(`${f.name}: a mapping is {"from": <column>, "map": {...}}`);
      const src = this.col(String(s.from));
      if (!src) throw err(`${f.name}: no column '${s.from}' to map from`);
      if (s.map != null && (typeof s.map !== 'object' || Array.isArray(s.map))) throw err(`${f.name}: "map" must be a dict`);
      return src.values.map((v) => {
        if (v == null) return null;
        const out = s.map ? s.map[String(v)] : v;
        return out == null ? null : typeof out === 'boolean' ? String(out === true ? 'True' : 'False') : (out as Cell);
      });
    }
    if (!typeOk(f, spec)) throw err(`${f.name}: must be ${f.type} or a mapping, got ${JSON.stringify(spec)}`);
    const v = typeof spec === 'boolean' ? (spec ? 'True' : 'False') : (spec as Cell);
    return Array.from({ length: n }, () => v);
  }

  /** sclab.dataset_info.write: every change prepared first (ValueError: nothing written), then applied. */
  write(info: Record<string, unknown>) {
    if (!info || typeof info !== 'object') throw err('info must be a dict of fields');
    const unknown = Object.keys(info).filter((k) => !BY_NAME.has(k));
    if (unknown.length) throw err(`Unknown dataset info fields ${JSON.stringify(unknown)}; see sclab.dataset_info.FIELDS`);
    const changes: [InfoField, unknown][] = [];
    for (const [k, v] of Object.entries(info)) {
      const f = BY_NAME.get(k)!;
      if (empty(v)) changes.push([f, null]);
      else if (f.location === 'obs') changes.push([f, this.column(f, v)]);
      else if (f.location === 'var') {
        if (typeof v === 'object' && !Array.isArray(v) && v) throw err(`${k}: the mock keeps var fields as constants`);
        changes.push([f, v]);
      } else if (!typeOk(f, v)) throw err(`${k}: must be ${f.type}, got ${JSON.stringify(v)}`);
      else changes.push([f, JSON.parse(JSON.stringify(v))]);
    }
    for (const [f, v] of changes) {
      if (f.location === 'obs') {
        this.host.setObs(f.name, v as Cell[] | null);
        if (v) this.written.add(f.name);
      } else {
        const m = f.location === 'uns' ? this.uns : f.location === 'var' ? this.varFields : this.record;
        if (v == null) m.delete(f.name);
        else m.set(f.name, v);
      }
    }
  }

  private series(f: InfoField): Cell[] | null {
    return f.location === 'obs' ? (this.col(f.name)?.values ?? null) : null;
  }

  read(): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    for (const f of MOCK_INFO_FIELDS) {
      const s = this.series(f);
      if (s) {
        const counts = new Map<string, number>();
        let missing = 0;
        for (const v of s) {
          if (blank(v)) missing++;
          else counts.set(String(v), (counts.get(String(v)) ?? 0) + 1);
        }
        out[f.name] = counts.size === 1 && !missing ? [...counts.keys()][0] : { values: Object.fromEntries([...counts].sort((a, b) => b[1] - a[1]).slice(0, 50)), n_values: counts.size, missing };
        continue;
      }
      const m = f.location === 'uns' ? this.uns : f.location === 'var' ? this.varFields : f.location === 'sclab' ? this.record : null;
      if (m?.has(f.name)) out[f.name] = m.get(f.name);
    }
    return out;
  }

  private checkField(f: InfoField): InfoCheck {
    const item = (status: InfoCheck['status'], message = ''): InfoCheck => ({ field: f.name, location: f.location, status, message });
    const s = this.series(f);
    if (s) {
      const miss = s.filter(blank).length;
      const values = [...new Set(s.filter((v) => !blank(v)))];
      const bad = values.map((v) => valueProblem(f, v)).find(Boolean);
      if (bad) return item('invalid', bad);
      if (miss === s.length) return item('missing', 'no cells have a value');
      if (miss) return item('partial', `${miss} of ${s.length} cells have no value`);
      return item('present');
    }
    const m = f.location === 'uns' ? this.uns : f.location === 'var' ? this.varFields : f.location === 'sclab' ? this.record : null;
    // sclab's hint: batch_condition unset (or empty) while obs has a "batch" column
    const batchHint = f.name === 'batch_condition' && this.col('batch') ? "the 'batch' column looks like one; add it to batch_condition" : '';
    if (!m?.has(f.name)) return item('missing', batchHint);
    const v = m.get(f.name);
    if (batchHint && Array.isArray(v) && !v.length) return item('missing', batchHint);
    if (f.name === 'batch_condition' && Array.isArray(v)) {
      const absent = v.filter((c) => !this.col(String(c)));
      if (absent.length) return item('invalid', `no obs columns ${JSON.stringify(absent)}`);
    } else if (f.name === 'default_embedding') {
      if (!this.host.obsm().includes(String(v))) return item('invalid', `no obsm key '${v}'`);
    } else if (f.name === 'genome') {
      const g = Array.isArray(v) ? v : [v];
      if (!g.every((x) => (x as { assembly?: string })?.assembly)) return item('invalid', 'each genome needs an "assembly"');
      const bad = (g as { accession?: unknown }[]).find((x) => x.accession != null && !ACCESSION.test(String(x.accession)));
      if (bad) return item('invalid', `accession '${bad.accession}' is not a versioned NCBI assembly accession (GCA_000001405.15)`);
    } else if (f.name === 'accessions') {
      if (!(v as { db?: string; id?: string }[]).every((a) => a?.db && a?.id)) return item('invalid', 'each accession needs a "db" and an "id"');
    } else if (f.ontology.length || f.values.length) {
      const p = valueProblem(f, v);
      if (p) return item('invalid', p);
    }
    return item('present');
  }

  check(): InfoCheck[] {
    return MOCK_INFO_FIELDS.map((f) => this.checkField(f));
  }

  rowColumns(): string[] {
    return this.host
      .frame()
      .cols.filter((c) => c.kind === 'text')
      .map((c) => c.name);
  }

  samples(by: string, columns: string[] = []): InfoSamples {
    const key = this.col(by);
    if (!key || !this.rowColumns().includes(by)) throw err(`No cell column '${by}' to make rows of`);
    const counts = new Map<string, number>();
    let missing = 0;
    for (const v of key.values) {
      if (v == null) missing++;
      else counts.set(String(v), (counts.get(String(v)) ?? 0) + 1);
    }
    const order = [...counts.keys()].sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
    const at = new Map(order.map((k, i) => [k, i]));
    const values: Record<string, SampleValue[]> = {};
    for (const c of columns) {
      const col = this.col(c);
      if (!col) continue;
      const seen = order.map(() => new Set<string>());
      const firsts: Cell[] = order.map(() => null);
      const miss = order.map(() => 0);
      col.values.forEach((v, i) => {
        const k = key.values[i];
        if (k == null) return;
        const g = at.get(String(k))!;
        if (blank(v)) miss[g]++;
        else {
          if (!seen[g].size) firsts[g] = v;
          seen[g].add(String(v));
        }
      });
      values[c] = order.map((_, g) => (seen[g].size === 0 ? null : seen[g].size === 1 && !miss[g] ? firsts[g] : { mixed: seen[g].size, missing: miss[g] }));
    }
    return { by, rows: order.map((k) => ({ key: k, n: counts.get(k)! })), missing, values };
  }

  get(by?: string | null, columns: string[] = []): DatasetInfoData {
    const rows = this.rowColumns();
    const pick = by && rows.includes(by) ? by : (AUTO_ROWS.find((c) => rows.includes(c)) ?? null);
    return {
      info: this.read(),
      checklist: this.check(),
      cellxgene: [],
      fields: MOCK_INFO_FIELDS,
      suggested: {},
      suggest: JSON.parse(JSON.stringify(this.suggest)),
      row_columns: rows,
      by: pick,
      samples: pick ? this.samples(pick, columns) : null,
    };
  }
}
