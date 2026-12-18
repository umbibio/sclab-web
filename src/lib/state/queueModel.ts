// The step queue's model, pure (state/queue.svelte.ts runs it): the running step first, then the queued ones in order.
// Each step promises what its declared outputs name (sclab's Step.outputs on its params, step.panel_state `outputs`) and
// needs what its declared inputs name (Step.inputs, `inputs`: "X", obsm "X_pca", obsp / uns of the graph), what its
// params choose (a data name by slot, "obsm" → "X_pca"; for the inputs a step declares none of) and the step its blocked
// reason names ("Run the Neighbors step first"). A need is met by the nearest step ahead that promises it: that one is
// what it needs first. Promises: nothing for a step that declares no outputs (a plugin's); needs: nothing declared for
// one with unknown inputs ([]).

export interface StepOutput {
  /** a result's kind; none: other data the step writes (any location counts as written) */
  kind?: string;
  /** slot → name or names ({obsm: "X_pca", varm: "PCs"}, {obsp: ["connectivities", "distances"]}) */
  location: Record<string, string | string[]>;
  title?: string;
}

/** A data name a param chooses: where it lives and its name. */
export interface DataRef {
  slot: string;
  name: string;
}

export interface QStep {
  key: string;
  label: string;
  /** names a blocked reason may call it by (label, short label, sclab's description) */
  names: string[];
  outputs: StepOutput[];
  refs: DataRef[];
  /** what it reads (sclab's Step.inputs); [] unknown */
  inputs: StepOutput[];
  /** why it can't run with the data now ("Run the Neighbors step first"), null if it can */
  reason: string | null;
}

/** Every (slot, name) an output list writes. */
export function outputNames(outputs: StepOutput[]): DataRef[] {
  const out: DataRef[] = [];
  for (const o of outputs) {
    for (const [slot, v] of Object.entries(o.location ?? {})) {
      for (const name of Array.isArray(v) ? v : [v]) if (name) out.push({ slot, name });
    }
  }
  return out;
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const named = (text: string, names: string[]) =>
  names.some((n) => !!n && new RegExp(`(^|[^\\w])${escape(n)}([^\\w]|$)`).test(text));

const promisesRef = (s: QStep, r: DataRef) => outputNames(s.outputs).some((o) => o.slot === r.slot && o.name === r.name);

/** Indices of the steps `steps[i]` needs first: for each of its needs, the nearest step ahead that meets it. */
export function needsOf(steps: QStep[], i: number): number[] {
  const s = steps[i];
  if (!s) return [];
  const found = new Set<number>();
  const nearest = (meets: (t: QStep) => boolean) => {
    for (let j = i - 1; j >= 0; j--) {
      if (meets(steps[j])) {
        found.add(j);
        return;
      }
    }
  };
  for (const r of s.refs) nearest((t) => promisesRef(t, r));
  for (const r of outputNames(s.inputs)) nearest((t) => promisesRef(t, r));
  if (s.reason) {
    const why = s.reason;
    nearest((t) => named(why, t.names));
  }
  return [...found].sort((a, b) => a - b);
}

/** Indices after `i` that need it, directly or through another: they can't run if it doesn't. */
export function dependents(steps: QStep[], i: number): number[] {
  const out = new Set<number>([i]);
  for (let j = i + 1; j < steps.length; j++) if (needsOf(steps, j).some((n) => out.has(n))) out.add(j);
  out.delete(i);
  return [...out].sort((a, b) => a - b);
}

/** `xs` with the item at `from` moved to `to`. */
export function moved<T>(xs: T[], from: number, to: number): T[] {
  const out = [...xs];
  const [x] = out.splice(from, 1);
  out.splice(Math.max(0, Math.min(to, out.length)), 0, x);
  return out;
}

/** Why moving `steps[from]` to `to` is refused ("UMAP needs Neighbors first"), null when every step stays after what it
 *  needs. */
export function moveRefusal(steps: QStep[], from: number, to: number): string | null {
  if (from === to) return null;
  const edges: [string, string][] = []; // [needs, needed]
  steps.forEach((s, i) => needsOf(steps, i).forEach((j) => edges.push([s.key, steps[j].key])));
  const after = moved(steps, from, to);
  const at = new Map(after.map((s, i) => [s.key, i]));
  const label = new Map(steps.map((s) => [s.key, s.label]));
  const key = steps[from].key;
  // the moved step's own needs first, then the steps that need it
  const bad =
    edges.find(([a, b]) => a === key && at.get(b)! > at.get(a)!) ??
    edges.find(([a, b]) => b === key && at.get(b)! > at.get(a)!) ??
    edges.find(([a, b]) => at.get(b)! > at.get(a)!);
  return bad ? `${label.get(bad[0])} needs ${label.get(bad[1])} first` : null;
}

/** The names promised to a step at `before` (every step ahead of it; `steps.length`: a step not queued yet), by slot,
 *  each with the label of the nearest step ahead that writes it ("X_pca" → "PCA"). */
export function promised(steps: QStep[], before = steps.length): Map<string, Map<string, string>> {
  const out = new Map<string, Map<string, string>>();
  for (const s of steps.slice(0, Math.max(0, before))) {
    for (const r of outputNames(s.outputs)) {
      if (!out.has(r.slot)) out.set(r.slot, new Map());
      out.get(r.slot)!.set(r.name, s.label); // a later writer wins
    }
  }
  return out;
}

/** Whether anything is promised to a step at `before` (a blocked step may then wait in the queue: its re-check at start
 *  decides). */
export function anyPromise(steps: QStep[], before = steps.length): boolean {
  return steps.slice(0, Math.max(0, before)).some((s) => s.outputs.length > 0);
}

/** "1st", "2nd", "3rd", "4th", "11th", "22nd". */
export function ordinal(n: number): string {
  const t = n % 100;
  if (t >= 11 && t <= 13) return `${n}th`;
  return `${n}${['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'}`;
}

/** The data slot a Choice's options come from (sclab schema Sources: "ObsmKeys(prefer=None)" → "obsm"), '' for others. */
export function sourceSlot(options: unknown): string {
  const src = options && typeof options === 'object' && !Array.isArray(options) ? (options as { source?: unknown }).source : null;
  if (typeof src !== 'string') return '';
  if (src.startsWith('ObsmKeys')) return 'obsm';
  if (src.startsWith('Layers')) return 'layers';
  if (src.startsWith('ObsColumns')) return 'obs';
  if (src.startsWith('VarColumns')) return 'var';
  return '';
}

/** The param an IntRange's max follows ("ObsmWidth('use_rep')" → "use_rep"), '' for others. */
export function widthParam(max: unknown): string {
  const src = max && typeof max === 'object' && !Array.isArray(max) ? (max as { source?: unknown }).source : null;
  const m = typeof src === 'string' ? /^ObsmWidth\(['"]([^'"]+)['"]/.exec(src) : null;
  return m ? m[1] : '';
}

/** The queue's wording (StepPanel, the job tray, the step row; designer spec 2026-12-17). */
export const QUEUE_TEXT = {
  queue: 'Queue',
  queued: 'Queued',
  runsAfter: (label: string) => `Runs after ${label}`,
  status: (pos: number, after: string) => `Queued · ${ordinal(pos)}${after ? ` · after ${after}` : ''}`,
  chipTip: (pos: number) => `Queued · ${ordinal(pos)}`,
  remove: 'Remove from queue',
  applies: 'Changes apply when it starts',
  trayBusy: (running: string, n: number) => `${running} · ${n} queued`,
  card: (pos: number, label: string) => `${pos} · ${label}`,
  after: (label: string) => `after ${label}`,
  removeLater: 'Remove this and later steps',
  clear: 'Clear queue',
  runAgain: 'Run again',
  promised: (label: string) => `· after ${label}`,
  removed: (label: string, n: number) => `Removed ${label} · ${n === 1 ? '1 queued step uses' : `${n} queued steps use`} its output`,
  removeToo: 'Remove them too',
  notRun: (why: string) => `Not run · ${why}`,
  failed: (label: string) => `${label} failed`,
  stopped: (label: string) => `${label} was stopped`,
  canceled: (label: string) => `${label} was canceled`,
  missing: (name: string) => `${name} missing`,
  tooWide: (key: string, have: number, asked: number) => `${key} has ${have} ${/pca/i.test(key) ? 'PCs' : 'columns'} · ${asked} asked`,
  dropped: (n: number, kept: boolean) => `${n === 1 ? '1 queued step was' : `${n} queued steps were`} dropped${kept ? ' · their settings are kept' : ''}`,
  notRunTray: (n: number) => `${n} not run`,
  waitQueue: 'Wait for the queue',
} as const;
