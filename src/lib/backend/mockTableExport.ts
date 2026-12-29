// The mock backend's Export table (sclab_web.cells_export: table.export_info, table.export_csv) on the mock's
// synthetic obs and var frames; the caller gives the row positions of the table's search and sort (mock.ts frameRows).
// Cells: A dataset is merged when its history starts with a merge entry (its label and keys); the cells
// fall to the samples in blocks, their merged names are "<barcode>-<sample>" (the frame's barcodes are the originals).
// Test hook `force`: a merge (label, samples with cells, kept) or null (not merged) in place of the history's.
import type { ParamsOf, TableExportInfo } from './protocol';
import type { MockFrameLike } from './mockColumns';
import { csvSafe } from '../csvSafe';

export interface MockMerge {
  label: string;
  samples: { value: string; n: number }[];
  /** the originals can be recovered (false: as if renamed since the merge) */
  kept: boolean;
}

const csvCell = (v: unknown) => {
  const s = v == null ? '' : String(csvSafe(v));
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export class MockTableExport {
  /** test hook: a merge, or null (not merged); undefined: from the history */
  force: MockMerge | null | undefined = undefined;
  /** the last table.export_csv params (tests) */
  last: ParamsOf<'table.export_csv'> | null = null;

  merge(history: { step: string; params?: Record<string, unknown> | null }[], n: number): MockMerge | null {
    if (this.force !== undefined) return this.force;
    const e = history[0];
    if (e?.step !== 'merge' || !e.params?.label) return null;
    const keys = ((e.params.keys as unknown[]) ?? []).map(String);
    if (!keys.length) return { label: String(e.params.label), samples: [], kept: false };
    const each = Math.floor(n / keys.length);
    return { label: String(e.params.label), samples: keys.map((value, k) => ({ value, n: k === keys.length - 1 ? n - each * k : each })), kept: true };
  }

  /** each cell's sample (blocks in the samples' order; past their total: the last) */
  private sampleOf(m: MockMerge, n: number): string[] {
    const out: string[] = [];
    for (const s of m.samples) for (let i = 0; i < s.n && out.length < n; i++) out.push(s.value);
    while (out.length < n) out.push(m.samples.at(-1)?.value ?? '');
    return out;
  }

  /** `hit`: the positions the table's search finds (null: no search, every row) */
  info(frame: MockFrameLike, history: { step: string; params?: Record<string, unknown> | null }[], name: string, table: 'obs' | 'var', hit: number[] | null): TableExportInfo {
    const n = frame.index.length;
    const columns = frame.cols.map((c) => c.name);
    const base = { rows: n, shown: hit ? hit.length : n };
    const m = table === 'obs' ? this.merge(history, n) : null;
    if (!m) return { merged: false, label: null, samples: [], original: false, columns, name, ...base };
    const sample = this.sampleOf(m, n);
    return {
      merged: true,
      label: m.label,
      samples: m.samples.filter((s) => s.n > 0).map((s) => ({ ...s, shown: (hit ?? sample.map((_, i) => i)).filter((i) => sample[i] === s.value).length })),
      original: m.kept,
      columns: columns.includes(m.label) ? columns : [m.label, ...columns],
      name,
      ...base,
    };
  }

  /** `pos`: the rows the table's search and sort give (for `rows` "shown"; "all": the sort only, so the caller sends
   *  the positions of that) */
  csv(frame: MockFrameLike, history: { step: string; params?: Record<string, unknown> | null }[], p: ParamsOf<'table.export_csv'>, pos: number[]): { text: string; rows: number } {
    this.last = { ...p, samples: p.samples ? [...p.samples] : null, columns: [...p.columns] };
    const n = frame.index.length;
    const m = p.table === 'obs' ? this.merge(history, n) : null;
    if (p.barcodes === 'original' && (!m || !m.kept)) throw new Error("ValueError: Original barcodes weren't kept for this merge");
    const sample = m ? this.sampleOf(m, n) : null;
    const rows = pos.filter((i) => !m || !p.samples || p.samples.includes(sample![i]));
    let cols = [...p.columns];
    const chosen = new Set(rows.map((i) => sample?.[i]));
    if (m && p.barcodes === 'original' && chosen.size > 1 && !cols.includes(m.label)) cols = [m.label, ...cols];
    const value = (c: string, i: number) => (m && c === m.label ? sample![i] : frame.cols.find((x) => x.name === c)?.values[i]);
    const name = (i: number) => (m && p.barcodes === 'merged' ? `${frame.index[i]}-${sample![i]}` : frame.index[i]);
    const head = p.table === 'obs' ? 'barcode' : 'gene';
    const lines = [[head, ...cols].map(csvCell).join(','), ...rows.map((i) => [name(i), ...cols.map((c) => value(c, i))].map(csvCell).join(','))];
    return { text: lines.join('\n') + '\n', rows: rows.length };
  }
}
