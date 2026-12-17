// The mock backend's Export cells table (sclab_web.cells_export: cells.export_info, cells.export_csv) on the mock's
// synthetic obs frame. A dataset is merged when its history starts with a merge entry (its label and keys); the cells
// fall to the samples in blocks, their merged names are "<barcode>-<sample>" (the frame's barcodes are the originals).
// Test hook `force`: a merge (label, samples with cells, kept) or null (not merged) in place of the history's.
import type { CellsExportInfo } from './protocol';
import type { MockFrameLike } from './mockColumns';

export interface MockMerge {
  label: string;
  samples: { value: string; n: number }[];
  /** the originals can be recovered (false: as if renamed since the merge) */
  kept: boolean;
}

const csvCell = (v: unknown) => (v == null ? '' : /[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));

export class MockCellsExport {
  /** test hook: a merge, or null (not merged); undefined: from the history */
  force: MockMerge | null | undefined = undefined;
  /** the last cells.export_csv params (tests) */
  last: { samples: string[] | null; columns: string[]; barcodes: string } | null = null;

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

  info(frame: MockFrameLike, history: { step: string; params?: Record<string, unknown> | null }[], name: string): CellsExportInfo {
    const m = this.merge(history, frame.index.length);
    const columns = frame.cols.map((c) => c.name);
    if (!m) return { merged: false, label: null, samples: [], original: false, columns, name };
    return {
      merged: true,
      label: m.label,
      samples: m.samples.filter((s) => s.n > 0),
      original: m.kept,
      columns: columns.includes(m.label) ? columns : [m.label, ...columns],
      name,
    };
  }

  csv(
    frame: MockFrameLike,
    history: { step: string; params?: Record<string, unknown> | null }[],
    p: { samples: string[] | null; columns: string[]; barcodes: 'original' | 'merged' },
  ): { text: string; rows: number } {
    this.last = { samples: p.samples ? [...p.samples] : null, columns: [...p.columns], barcodes: p.barcodes };
    const n = frame.index.length;
    const m = this.merge(history, n);
    if (p.barcodes === 'original' && (!m || !m.kept)) throw new Error("ValueError: Original barcodes weren't kept for this merge");
    const sample = m ? this.sampleOf(m, n) : null;
    const keep = (i: number) => !m || !p.samples || p.samples.includes(sample![i]);
    const rows = frame.index.map((_, i) => i).filter(keep);
    let cols = [...p.columns];
    const chosen = new Set(rows.map((i) => sample?.[i]));
    if (m && p.barcodes === 'original' && chosen.size > 1 && !cols.includes(m.label)) cols = [m.label, ...cols];
    const value = (c: string, i: number) => (m && c === m.label ? sample![i] : frame.cols.find((x) => x.name === c)?.values[i]);
    const name = (i: number) => (m && p.barcodes === 'merged' ? `${frame.index[i]}-${sample![i]}` : frame.index[i]);
    const lines = [['barcode', ...cols].map(csvCell).join(','), ...rows.map((i) => [name(i), ...cols.map((c) => value(c, i))].map(csvCell).join(','))];
    return { text: lines.join('\n') + '\n', rows: rows.length };
  }
}
