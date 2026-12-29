// Cell columns the app writes for its own use: the drawn path (Order), a cell's distance from a fitted path, and Make
// counts' exactness flag. One list, for places that pick a column for the user. QC sums are not here.

const INTERNAL: readonly RegExp[] = [/^drawn_path$/, /_residue$/, /_exact$/];

export const isInternalColumn = (key: string): boolean => INTERNAL.some((r) => r.test(key));
