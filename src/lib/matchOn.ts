// The "Match on" param (`gene_key`, sclab dev121) of the steps that look genes up: its strings and the form's options
// (docs/contracts/enrichment.md, "Match on"). The app's first option, "Auto", is the step's default: the param is not
// sent, so sclab matches on the column most of the listed genes are in; the other options are the var_names (sent as
// null) and var's text columns. History records the column, never "Auto".
import type { MatchOn, ParamState } from './backend/protocol';

export const MATCH_PARAM = 'gene_key';
/** the steps with the param (sclab's three and the app's PCA enrichment) */
export const MATCH_STEPS = ['gene_set_scores', 'enrichment', 'sctype', 'pc_enrichment'];
/** the Auto option's value in the form; never sent (a column name is a string, the var_names are null) */
export const AUTO = Object.freeze({ auto: true });
export const isAuto = (v: unknown): boolean => !!v && typeof v === 'object' && (v as { auto?: unknown }).auto === true;

const n = (k: number) => k.toLocaleString('en-US');
const on = (key: unknown): string => (typeof key === 'string' && key ? ` · matched on ${key}` : '');

export const MATCH_TEXT = {
  label: 'Match on',
  help: 'The var names or the var column the listed genes are looked up in; default: the one most of them match',
  auto: 'Auto',
  varNames: 'var_names',
  option: (label: string, found: number, total: number) => `${label} · ${n(found)} of ${n(total)}`,
  /** the tail of a match line: nothing for the var_names (null) */
  on,
  /** a run that finds none of its genes. The advice, in order: "Match case" on (`caseFound`: what it would find with
   *  it off), none with no other column to choose (`onlyColumn`), else another column */
  none: (total: number, key: unknown, o: { matchCase?: boolean; caseFound?: number; onlyColumn?: boolean } = {}) =>
    `0 of ${n(total)} genes found${on(key)}` +
    (o.matchCase ? ` · try Match case off${o.caseFound ? ` · ${n(o.caseFound)} found with Match case off` : ''}` : o.onlyColumn ? '' : ' · try another Match on column'),
};

const countOf = (m: MatchOn, key: unknown): number | undefined => m.counts.find(([k]) => k === key)?.[1];

/** The select's options: Auto (with the column it resolves to and its count, once known), then sclab's. */
export function matchOptions(options: readonly [string, unknown][], m: MatchOn | null | undefined): [string, unknown][] {
  const known = !!m && m.total > 0;
  const found = known ? countOf(m, m.auto) : undefined;
  const auto = found === undefined ? MATCH_TEXT.auto : MATCH_TEXT.option(`${MATCH_TEXT.auto} · ${(m!.auto as string | null) ?? MATCH_TEXT.varNames}`, found, m!.total);
  return [
    [auto, AUTO],
    ...options.map(([label, v]): [string, unknown] => {
      const k = known ? countOf(m!, v) : undefined;
      return [k === undefined ? label : MATCH_TEXT.option(label, k, m!.total), v];
    }),
  ];
}

/** The panel state and value the select shows: Auto unless the step holds a column. */
export function matchField(ps: ParamState, value: unknown, m: MatchOn | null | undefined, held: boolean): { ps: ParamState; value: unknown } {
  const options = matchOptions((ps.options ?? []) as [string, unknown][], m);
  return { ps: { ...ps, options }, value: held ? value : AUTO };
}
