// Doublet Detection's "Combine calls" area (HANDOFF "Steps needing an extra package", StepPanel.dc.html `combine`):
// what it shows and enables, from sclab's panel_state of the hidden step combine_doublets. Pure: the state is in
// doublets.svelte.ts, the markup in ui/workspace/CombineCalls.svelte.
import type { PanelState } from '../backend';

export const COMBINE_STEP = 'combine_doublets';
/** the step whose panel shows the area (and that sclab combines after) */
export const DETECTION_STEP = 'doublet_detection';
/** the column the combine writes: Drop doublets removes the cells it calls "doublet" */
export const DOUBLET_LABEL = 'doublet_label';
export const COMBINE_TITLE = 'Combine calls';
export const NOT_RUN = 'Not run yet';
export const NO_DETECTION = 'Run a detection method first';
export const NO_DOUBLETS = 'No cells called doublet';
/** sclab's detection methods (DOUBLET_METHODS), for a panel that doesn't list them yet */
export const METHODS = ['doubletdetection', 'scDblFinder', 'scrublet'];
export const RULES = ['any', 'majority', 'all'];
/** muted hint under the Rule select */
export const RULE_HINTS: Record<string, string> = {
  any: 'called by at least one method',
  majority: 'called by more than half of the selected methods',
  all: 'called by every selected method',
};

const fmtInt = (n: number) => n.toLocaleString('en-US');

export interface CombineIn {
  /** a job runs, view only, Python not ready or the data not trustworthy (steps.canRunBasic false) */
  locked: boolean;
  /** Doublet Detection's status is ok */
  stepOk: boolean;
  /** panel_state of combine_doublets (null: not asked yet) */
  panel: PanelState | null;
  /** the form's values (rule, methods) */
  values: { rule?: unknown; methods?: unknown };
  /** every method, run or not */
  all: readonly string[];
  /** Drop doublets is offered (not while a Zarr is in view only) */
  dropShown: boolean;
}

export interface MethodChip {
  name: string;
  /** its calls are in obs */
  ran: boolean;
  /** checked: run and selected */
  on: boolean;
  off: boolean;
  tip: string;
}

export interface CombineView {
  /** the controls are disabled (locked, step not ok, or no calls yet) */
  off: boolean;
  rule: string;
  ruleOptions: { label: string; value: string }[];
  ruleHint: string;
  methods: MethodChip[];
  canCombine: boolean;
  combineTip: string;
  dropShown: boolean;
  canDrop: boolean;
  dropTip: string;
  nDoublets: number;
  /** the muted line under the buttons ('' none) */
  reason: string;
  /** "Combined: 312 doublets (any of 2 methods)" ('' before a combine) */
  okLine: string;
}

/** "Combined: 312 doublets (any of 2 methods)" */
export function okLineOf(n: number, c: { rule: string; methods: readonly string[] }): string {
  const k = c.methods.length;
  return `Combined: ${fmtInt(n)} ${n === 1 ? 'doublet' : 'doublets'} (${c.rule} of ${k} ${k === 1 ? 'method' : 'methods'})`;
}

/** Drop doublets' confirm line: "Called doublet by any of scrublet, scDblFinder · recorded in History" */
export function dropLine(c: { rule: string; methods: readonly string[] } | null | undefined): string {
  return `${c ? `Called doublet by ${c.rule} of ${c.methods.join(', ')}` : 'Called doublet'} · recorded in History`;
}

export function combineView(i: CombineIn): CombineView {
  const p = i.panel;
  const optionsOf = (name: string) => (p?.params[name]?.options ?? []).map(([, v]) => String(v));
  const ran = new Set(optionsOf('methods'));
  const picked = Array.isArray(i.values.methods) ? (i.values.methods as unknown[]).map(String) : ((p?.params.methods?.value as string[] | undefined) ?? []);
  const rule = String(i.values.rule ?? p?.params.rule?.value ?? 'any');
  const ruleOpts = optionsOf('rule');
  // the methods in the order the schema lists them; the ones run that it does not list (older sclab) after
  const names = [...i.all, ...[...ran].filter((m) => !i.all.includes(m))];

  const noCalls = !p || ran.size === 0;
  const waiting = noCalls || !i.stepOk;
  const off = i.locked || waiting;
  const n = p?.n_doublets ?? 0;
  const sclabReason = p?.reason ?? '';
  const reason = waiting ? NO_DETECTION : sclabReason;
  const canCombine = !off && !sclabReason;
  const canDrop = !off && i.dropShown && n > 0;
  return {
    off,
    rule,
    ruleOptions: (ruleOpts.length ? ruleOpts : RULES).map((r) => ({ label: r, value: r })),
    ruleHint: RULE_HINTS[rule] ?? '',
    methods: names.map((name) => {
      const has = ran.has(name);
      return { name, ran: has, on: has && picked.includes(name), off: off || !has, tip: has ? '' : NOT_RUN };
    }),
    canCombine,
    combineTip: waiting ? NO_DETECTION : '',
    dropShown: i.dropShown,
    canDrop,
    dropTip: waiting ? NO_DETECTION : n > 0 ? `Removes ${fmtInt(n)} cells called doublet` : NO_DOUBLETS,
    nDoublets: n,
    reason,
    okLine: !reason && p?.combined ? okLineOf(n, p.combined) : '',
  };
}
