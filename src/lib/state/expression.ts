// Layer roles (designer's spec 2026-12-15): the role of each matrix of a file not saved by sclab (Raw counts,
// Log-normalized, Scaled, Ignore) and the matrix to analyze, set by the user (the confident roles inferred from names
// and content are prefilled, "Suggested"; the others unset, "Choose a role"). The size check's
// "Layer roles" section and the step of the same name (the table, Analyze with, what Open sends), the steps' History
// text, the reasons that link to the steps, view only until the roles are set. Every string in one place. Pure: no
// stores, testable in node.
import type { ExpressionChoice, ExpressionInfo, ExpressionNote, LayerKind, LayerRole, LayerRoles, MatrixKind } from '../backend/protocol';

/** The steps (rpc expression.py): their names and History keys. */
export const ROLES_STEP = 'set_layer_roles';
export const TRANSFORM_STEP = 'transform_layer';

const fmt = (n: number) => n.toLocaleString('en-US');

// ---------- the words ----------
export const ROLE_LABELS: Record<LayerRole, string> = { counts: 'Raw counts', lognorm: 'Log-normalized', scaled: 'Scaled', ignore: 'Ignore' };
export const ROLES: LayerRole[] = ['counts', 'lognorm', 'scaled', 'ignore'];
export const SECTION_TITLE = 'Layer roles';
export const INTRO = 'Not saved by sclab · check what each matrix holds';
export const COL_MATRIX = 'Matrix';
export const COL_DETECTED = 'Detected';
export const COL_ROLE = 'Role';
export const ANALYZE_LABEL = 'Analyze with';
export const DECIDE_LATER = 'Decide later';
export const NOT_WHOLE = 'Not whole numbers';
export const OPEN_VIEW_ONLY = 'Open view-only';
export const VIEW_ONLY_TAG = 'View only';
export const BANNER = 'View only · layer roles not set';
export const BANNER_BUTTON = 'Set layer roles';
export const TRANSFORM_LINK = 'Transform layer';
/** an inferred row's tag, after its select, until the user changes or confirms it (designer's spec) */
export const SUGGESTED = 'Suggested';
export const SUGGESTED_NAME_TIP = 'Name and content agree';
/** X alone, inferred from its content: the tag's tooltip */
export const suggestedContentTip = (role: LayerRole | undefined): string =>
  role === 'counts' ? 'Content looks like raw counts' : 'Content looks log-normalized';
/** the tooltip of a row's "Suggested" tag */
export const suggestedTip = (hint: 'name' | 'content', role: LayerRole | undefined): string =>
  hint === 'name' ? SUGGESTED_NAME_TIP : suggestedContentTip(role);
/** an unset row's select */
export const CHOOSE_ROLE = 'Choose a role';
/** under the table while a row is unset */
export const UNSET_NOTE = 'Matrices without a role are ignored';
/** adata.raw with other genes: the muted row */
export const RAW_NOT_USABLE = 'Not usable';
export const RAW_OTHER_TIP = 'adata.raw has a different gene set';
export const rawOtherLabel = (nVars: number) => `${fmt(nVars)} genes · differs from X`;
/** "Raw counts · counts has it": the Raw counts option of the other rows, disabled */
export const rawTaken = (name: string) => `${ROLE_LABELS.counts} · ${name} has it`;
/** the muted note under Analyze with, for a layer other than X */
export const analyzeNote = (name: string) => `Steps read ${name} · nothing is copied`;

/** The reasons the backend gives (rpc expression.py) and their links. */
export const SET_ROLES_FIRST = 'Set layer roles first';
export const NEEDS_COUNTS = 'Needs raw counts · see Layer roles';
export const NEEDS_LOGNORM = 'Needs log-normalized data · see Layer roles';
/** The earlier-step mark's tooltip after the Layer roles step (or a Transform layer that changed them) ran. */
export const ROLES_TIP = 'Ran before layer roles changed · rerun to update';

/** A select's option; `disabled` with its label saying why. */
export interface Option {
  value: string;
  label: string;
  disabled?: boolean;
}

/** One row's Role options: Raw counts disabled ("Raw counts · <name> has it") when another row has it. */
export function roleOptions(roles: LayerRoles, name: string): Option[] {
  const holder = Object.keys(roles).find((k) => k !== name && roles[k] === 'counts');
  return ROLES.map((r) => (r === 'counts' && holder ? { value: r, label: rawTaken(holder), disabled: true } : { value: r, label: ROLE_LABELS[r] }));
}

/** A row set to Raw counts whose values aren't whole numbers: the amber note (the choice stands). */
export const notWhole = (kind: MatrixKind | undefined, role: LayerRole | undefined): boolean => role === 'counts' && kind !== undefined && kind !== 'counts';

const ANALYZABLE: LayerRole[] = ['counts', 'lognorm'];
/** The Analyze with select's key for Decide later (null). */
export const LATER = '';

/** Analyze with: X (when there is one), the layers whose role is Raw counts or Log-normalized, then Decide later (the step
 *  offers it only while nothing qualifies). */
export function analyzeOptions(names: string[], roles: LayerRoles, hasX: boolean, later = true): Option[] {
  const out: Option[] = hasX ? [{ value: 'X', label: 'X' }] : [];
  for (const n of names) if (n !== 'X' && ANALYZABLE.includes(roles[n])) out.push({ value: n, label: n });
  if (later || !out.length) out.push({ value: LATER, label: DECIDE_LATER });
  return out;
}

/** Analyze with by default: a Log-normalized matrix (X first), else the Raw counts one (X first), else Decide later
 *  (null). (rpc default_analyze) */
export function defaultAnalyze(names: string[], roles: LayerRoles, hasX: boolean): string | null {
  const layers = names.filter((n) => n !== 'X');
  for (const role of ['lognorm', 'counts'] as LayerRole[]) {
    if (hasX && roles.X === role) return 'X';
    const k = layers.find((n) => roles[n] === role);
    if (k !== undefined) return k;
  }
  return null;
}

/** Some row has no role: the muted note under the table. */
export const anyUnset = (names: string[], roles: LayerRoles): boolean => names.some((n) => roles[n] === undefined);

/** Analyze with kept when its option is still offered after a role change, else the default. */
export function keepAnalyze(names: string[], roles: LayerRoles, hasX: boolean, analyze: string | null): string | null {
  if (analyze !== null && analyzeOptions(names, roles, hasX, false).some((o) => o.value === analyze)) return analyze;
  return defaultAnalyze(names, roles, hasX);
}

/** The section's state: each matrix's role and Analyze with (null: Decide later). */
export interface RolesForm {
  roles: LayerRoles;
  analyze: string | null;
}

/** The inferred roles (the backend's: the confident ones; the others unset), as the form. */
export function defaultForm(info: ExpressionInfo): RolesForm {
  return { roles: { ...info.roles }, analyze: info.analyze };
}

/** A row's role changed: the roles, and Analyze with kept or back to its default. */
export function setRole(info: { layers: { name: string }[]; has_x: boolean }, form: RolesForm, name: string, role: LayerRole): RolesForm {
  const roles = { ...form.roles, [name]: role };
  const names = info.layers.map((l) => l.name);
  return { roles, analyze: keepAnalyze(names, roles, info.has_x, form.analyze) };
}

/** What Open sends: the section's choice (shown), or a link's roles that all fit a file without the section (X alone as
 *  raw counts: urlArgs sets the form); else nothing (the backend: the recorded roles, else none). */
export function choiceOf(info: ExpressionInfo | undefined, form: RolesForm | null): ExpressionChoice {
  if (!info || !form || (!info.show && info.from_sclab)) return {};
  return { roles: { ...form.roles }, analyze: form.analyze };
}

/** The dialog's primary button: "Open view-only" when Decide later is chosen, else its usual label. */
export const openLabel = (form: RolesForm | null | undefined, usual: string): string => (form && form.analyze === null ? OPEN_VIEW_ONLY : usual);

/** What a reopen of the source sends: the choice made at open (`summary.expression.open`), else nothing. */
export function reopenChoice(note: ExpressionNote | null | undefined): ExpressionChoice {
  const o = note?.open;
  return o ? { roles: { ...o.roles }, analyze: o.analyze } : {};
}

/** Only the keys a choice sets (none undefined), for a backend call's params. */
export function choiceParams(c: ExpressionChoice): ExpressionChoice {
  const out: ExpressionChoice = {};
  if (c.roles !== undefined) out.roles = c.roles;
  if (c.analyze !== undefined) out.analyze = c.analyze;
  return out;
}

/** "analyze with logcounts · raw counts: counts" (History; rpc roles_text says the same). */
export function rolesText(analyze: string | null | undefined, counts: string | null | undefined): string {
  if (analyze == null) return 'layer roles not set';
  return `analyze with ${analyze} · ${counts ? `raw counts: ${counts}` : 'no raw counts'}`;
}

const OP_FN: Record<string, string> = { rebuild: 'rebuild', normalize: 'normalize_log1p', scale: 'scale', copy: 'copy' };

/** "counts ← rebuild(logcounts) · 6,558 exact" (History). */
export function transformText(p: Record<string, unknown>): string {
  let t = `${String(p.new_name)} ← ${OP_FN[String(p.operation)] ?? '?'}(${String(p.source)})`;
  if (p.operation === 'rebuild' && typeof p.n_exact === 'number') t += ` · ${fmt(p.n_exact)} exact`;
  if (p.analyze === true) t += ' · analyze with this layer';
  return t;
}

/** A Layer roles or Transform layer History entry's params as text, else null (another step). */
export function entryText(step: string, p: Record<string, unknown> | null | undefined): string | null {
  if (!p) return null;
  if (step === ROLES_STEP) return rolesText(typeof p.analyze === 'string' ? p.analyze : null, typeof p.raw_counts === 'string' ? p.raw_counts : null);
  if (step === TRANSFORM_STEP) return transformText(p);
  return null;
}

/** The backend's words for Transform layer (rpc expression.py), for the mock. */
export const NAME_REQUIRED = 'Name required';
export const NAME_USED = 'Name already used';
export const NAME_CHARS = 'Use letters, numbers, _ or -';
export const NEEDS_REVERSIBLE = 'Needs a reversible log-normalized layer';
export const SOURCE_NOT_COUNTS = "Source isn't raw counts";

/** "6,558 of 8,057 cells exact · the rest rounded", "All 8,057 cells exact" (rpc exact_note says the same). */
export function exactNote(nExact: number, nCells: number): string {
  return nExact < nCells ? `${fmt(nExact)} of ${fmt(nCells)} cells exact · the rest rounded` : `All ${fmt(nCells)} cells exact`;
}

// ---------- a link's roles (`?open=…&roles=X:lognorm,raw:counts`, docs/contracts/url-args.md) ----------

/** Why a matrix's content doesn't fit a role (rpc expression.py CONFLICTS, the same words). */
const MISFIT = { not_whole: 'not whole numbers', whole: 'whole numbers', negative: 'negative values', not_log: 'not log-normalized', no_negative: 'no negative values' };

/** The content fits the role, else why not (rpc expression.py `_fits`: Raw counts non-negative integers; Log-normalized
 *  one of the log-normalized kinds; Scaled negative values seen; Ignore anything). */
export function misfit(m: Pick<LayerKind, 'kind' | 'negative'>, role: LayerRole): string | null {
  if (role === 'counts') return m.kind === 'counts' ? null : m.negative ? MISFIT.negative : MISFIT.not_whole;
  if (role === 'lognorm') return m.kind === 'lognorm' || m.kind === 'lognorm_reversible' ? null : m.kind === 'counts' ? MISFIT.whole : m.negative ? MISFIT.negative : MISFIT.not_log;
  if (role === 'scaled') return m.negative ? null : MISFIT.no_negative;
  return null;
}

/** A link's roles checked against the file's matrices: `form` the Layer roles form to prefill (the inferred roles of the
 *  rows the link doesn't name, the accepted ones of those it does; a refused row unset; Analyze with its default),
 *  `refused` each refused row's note ("counts doesn't fit X · not whole numbers"), `missing` the names the file
 *  lacks (adata.raw with other genes included: not usable), `accepted` every role of the link accepted and Analyze
 *  with chosen by the rules (nothing else to choose). */
export interface LinkRolesCheck {
  form: RolesForm;
  refused: Record<string, string>;
  missing: string[];
  accepted: boolean;
}

export function checkLinkRoles(info: ExpressionInfo, link: [string, LayerRole][], refusedText: (role: string, layer: string, reason: string) => string): LinkRolesCheck {
  const names = info.layers.map((l) => l.name);
  const roles: LayerRoles = { ...info.roles };
  const refused: Record<string, string> = {};
  const missing: string[] = [];
  for (const [name, role] of link) {
    const m = info.layers.find((l) => l.name === name);
    if (!m) {
      missing.push(name);
      continue;
    }
    const why = misfit(m, role);
    if (why) {
      refused[name] = refusedText(role, name, why);
      delete roles[name];
      continue;
    }
    if (role === 'counts') for (const k of Object.keys(roles)) if (k !== name && roles[k] === 'counts') delete roles[k]; // one Raw counts: the link's
    roles[name] = role;
  }
  const analyze = defaultAnalyze(names, roles, info.has_x);
  return { form: { roles, analyze }, refused, missing, accepted: !Object.keys(refused).length && !missing.length && analyze !== null };
}
