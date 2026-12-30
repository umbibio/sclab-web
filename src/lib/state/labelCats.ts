// Label… with a new key (HANDOFF "Select tab: label categories and Invert"): the category rows, Other cells and Apply to
// selection. Its texts, checks and the line of counts. Pure.
import { fmtCount } from '../nb.ts';

export const MAX_CATS = 50;

export const CAT_TEXT = {
  categories: 'Categories',
  add: 'Add category',
  remove: 'Remove',
  max: `${MAX_CATS} categories at most`,
  other: 'Other cells',
  na: 'Missing (NA)',
  applyTo: 'Apply to selection',
  /** the last row of an existing key's list, and the field's placeholder once chosen */
  newItem: 'New category…',
  newPlaceholder: 'New category',
  dup: 'Already in the list',
  empty: 'Name the category or remove the row',
  none: 'Add a category first',
  /** "New category…" chosen and nothing typed: under the field, and Apply's tooltip */
  nameNew: 'Name the category',
  same: 'Other cells and the selection get the same category',
} as const;

/** One category row. `id` grows with every row added; `blurred`: the field was left once (its error may show). */
export interface LabelCat {
  id: number;
  name: string;
  blurred: boolean;
}

export const firstCats = (): LabelCat[] => [{ id: 1, name: '', blurred: false }];

/** The rows with a new empty one after row `after` (the end without it); `id` 0: already 50. */
export function addCat(rows: readonly LabelCat[], after?: number): { rows: LabelCat[]; id: number } {
  if (rows.length >= MAX_CATS) return { rows: [...rows], id: 0 };
  const id = rows.reduce((a, r) => Math.max(a, r.id), 0) + 1;
  const at = rows.findIndex((r) => r.id === after);
  const out = [...rows];
  out.splice(at < 0 ? out.length : at + 1, 0, { id, name: '', blurred: false });
  return { rows: out, id };
}

/** Where focus goes when row `id` is removed: the next row, else the previous one (null: none left, Add category). */
export function focusAfterRemove(rows: readonly LabelCat[], id: number): number | null {
  const i = rows.findIndex((r) => r.id === id);
  return i < 0 ? null : (rows[i + 1]?.id ?? rows[i - 1]?.id ?? null);
}

export interface CatsCheck {
  /** the categories in row order, trimmed, repeats and empty rows left out */
  cats: { id: number; name: string }[];
  /** the row Apply to selection shows: the one chosen, else the last one added (null: no category) */
  applyId: number | null;
  /** the row Other cells shows (null: Missing) */
  otherId: number | null;
  apply: string | null;
  other: string | null;
  /** the error shown under each row */
  errs: Record<number, string>;
  /** "Add a category first" shows */
  noneShown: boolean;
  warn: string;
  /** nothing is wrong: the column can be written */
  ok: boolean;
}

/** Check the rows. `otherId` / `applyId`: the rows chosen (null: the default); `tried`: Apply was pressed. */
export function checkCats(rows: readonly LabelCat[], otherId: number | null, applyId: number | null, tried: boolean): CatsCheck {
  const cats: { id: number; name: string }[] = [];
  const seen = new Set<string>();
  const errs: Record<number, string> = {};
  let bad = false;
  for (const r of rows) {
    const name = r.name.trim();
    if (!name) {
      bad = true;
      continue;
    }
    if (seen.has(name.toLowerCase())) {
      bad = true;
      if (tried || r.blurred) errs[r.id] = CAT_TEXT.dup;
      continue;
    }
    seen.add(name.toLowerCase());
    cats.push({ id: r.id, name });
  }
  // an empty row is an error only once Apply was pressed, and only beside a named one (else: "Add a category first")
  if (tried && cats.length) for (const r of rows) if (!r.name.trim()) errs[r.id] = CAT_TEXT.empty;
  const last = cats.reduce<{ id: number; name: string } | null>((a, c) => (!a || c.id > a.id ? c : a), null);
  const apply = cats.find((c) => c.id === applyId) ?? last;
  const other = cats.find((c) => c.id === otherId) ?? null;
  return {
    cats,
    applyId: apply?.id ?? null,
    otherId: other?.id ?? null,
    apply: apply?.name ?? null,
    other: other?.name ?? null,
    errs,
    noneShown: !cats.length && (tried || !rows.length || rows.some((r) => r.blurred)),
    warn: apply && other && apply.id === other.id ? CAT_TEXT.same : '',
    ok: !bad && cats.length > 0,
  };
}

/** "12,034 cells get B · the other 6,484 get missing" (`n` selected of `total`; `other` null: Missing) */
export function countsLine(n: number, total: number, category: string, other: string | null): string {
  const rest = Math.max(0, total - n);
  return `${fmtCount(n, 'cell')} ${n === 1 ? 'gets' : 'get'} ${category} · the other ${rest.toLocaleString('en-US')} ${rest === 1 ? 'gets' : 'get'} ${other ?? 'missing'}`;
}
