// Spreadsheet formula injection (docs/contracts/csv-safety.md): every CSV / TSV export and table or gene-list copy
// passes its text cells through `csvSafe`, before any quoting. The same rule in Python: src/py/sclab_web/csv_safe.py
// (scripts/test-csv-safety.mjs keeps the two in step).

/** Only text longer than this (in characters) is touched. */
export const CSV_SAFE_OVER = 12;
const START = /^[=+\-@\t\r]/;
const NUMBER = /^[+-]?(?:(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?|inf(?:inity)?|nan)$/i;

/** `v` with a leading "'" when it is text a spreadsheet could run as a formula; anything else as it is. */
export function csvSafe<T>(v: T): T | string {
  if (typeof v !== 'string' || v.length <= CSV_SAFE_OVER || !START.test(v) || NUMBER.test(v)) return v;
  return [...v].length > CSV_SAFE_OVER ? `'${v}` : v; // characters, as Python counts them
}

/** One TSV (or one-per-line) cell: the rule, then tabs and line breaks become spaces (they would start new cells). */
export const tsvCell = (v: unknown) => (v === null || v === undefined ? '' : String(csvSafe(v)).replace(/[\t\r\n]+/g, ' '));

/** A list copied one value per line (Copy genes). */
export const lineList = (values: string[]) => values.map(tsvCell).join('\n');
