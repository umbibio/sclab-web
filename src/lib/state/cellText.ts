// A result table's cell text (resultKinds.ts re-exports these): pure, no app state, so the embed's dot plot can use
// them without the app.
export type CellFormat = 'text' | 'num' | 'int' | 'p' | 'pct' | 'time';

/** Compact numbers: 2 decimals, whole above 1,000, scientific below 0.01. */
export function fmtNum(v: number): string {
  if (v === 0) return '0';
  const a = Math.abs(v);
  if (a < 0.01) return v.toExponential(1);
  if (a >= 1000) return Math.round(v).toLocaleString('en-US');
  return v.toFixed(2);
}

/** `units`: a 'time' column's (real time's "h"), null for a pseudotime. */
export function fmtCell(v: string | number | null, format: CellFormat, units?: string | null): string {
  if (v === null) return '–';
  if (typeof v === 'string') return v;
  if (format === 'time') return units ? `${v.toFixed(1)} ${units}` : v.toFixed(2);
  if (format === 'p') return v === 0 ? '0' : v.toExponential(1);
  if (format === 'pct') return `${Math.round(v * 100)}%`;
  if (format === 'int') return Math.round(v).toLocaleString('en-US');
  return fmtNum(v);
}
