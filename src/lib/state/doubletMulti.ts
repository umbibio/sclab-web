// Doublet detection: several methods in one run (docs/contracts/doublet-multi.md). The panel's Flavor select is a Methods
// group of checkboxes; each checked method is one ordinary single-method sclab run (`flavor` a string), one after the
// other in one job, each with its own History entry. Pure: the state is in detMethods.svelte.ts and steps.svelte.ts, the
// markup in ui/workspace/DetectionMethods.svelte.

/** sclab's step name. */
export const DET_STEP = 'doublet_detection';

/** The methods in the order the panel lists them (and runs them): scrublet first, the fastest. */
export const DET_METHODS = ['scrublet', 'doubletdetection', 'scDblFinder'] as const;
export type DetMethod = (typeof DET_METHODS)[number];

export const DET_TEXT = {
  label: 'Methods',
  /** Run's reason (and the chip's) with none checked */
  none: 'Choose at least one method',
  install: 'Install…',
  /** a section's title: "scrublet options" */
  options: (m: string) => `${m} options`,
  /** the header's tail while some options differ from the defaults: " · 2 changed" */
  changed: (n: number) => (n > 0 ? ` · ${n} changed` : ''),
  /** the job's part (the strip's "Running · scrublet · 1 of 2 · 0:42", the card's line) */
  part: (m: string, i: number, of: number) => `${m} · ${i + 1} of ${of}`,
  /** the chip's: "Doublet detection · 1 of 2" */
  chipPart: (i: number, of: number) => `${i + 1} of ${of}`,
  /** the strip's failed line after "Failed · ": "doubletdetection · ValueError: boom" */
  failed: (m: string, line: string) => `${m} · ${line}`,
  /** the success toast's tail: "" for one method, " · scrublet and doubletdetection", " · a, b and c" */
  done: (methods: string[]) => (methods.length < 2 ? '' : ` · ${methods.length === 2 ? methods.join(' and ') : `${methods.slice(0, -1).join(', ')} and ${methods[methods.length - 1]}`}`),
  /** a toast: some failed, the others ran: "Doublet detection · doubletdetection failed · scrublet done" */
  partial: (label: string, failed: string[], done: string[]) => `${label} · ${failed.join(', ')} failed · ${done.join(', ')} done`,
  /** a toast: stopped in a later method (`at`: "Doublet detection · doubletdetection"): "… stopped · scrublet done" */
  stopped: (at: string, done: string[]) => `${at} stopped · ${done.join(', ')} done`,
  /** a toast: the run failed in a later method: "Doublet detection · doubletdetection failed · scrublet done" */
  partialAt: (at: string, done: string[]) => `${at} failed · ${done.join(', ')} done`,
  /** History: one entry per method */
  row: (label: string, m: string) => `${label} · ${m}`,
  /** History's group label (a pair or trio) */
  group: (label: string, methods: string[]) => `${label} · ${methods.join(', ')}`,
} as const;

/** The one-line note under a method: scDblFinder's follows what runs here. `backend`: 'python', 'r', or null when neither
 *  is available (then it offers scDblFinder-py). */
export function methodNote(m: string, backend: 'python' | 'r' | null = null): string {
  if (m === 'scrublet') return 'fast, Python';
  if (m === 'doubletdetection') return 'slower, Python';
  return backend === 'python' ? 'Python' : backend === 'r' ? 'R' : 'Python or R';
}

/** The checked methods in run order whatever the order checked; unknown values drop out. */
export const normMethods = (v: unknown): DetMethod[] => DET_METHODS.filter((m) => Array.isArray(v) && v.includes(m));

/** What a panel starts with: the workflow slot's method when it names one that is available, else scrublet when it is,
 *  else the first available method; none when none is. */
export function defaultMethods(avail: Partial<Record<string, boolean>>, slotFlavor?: unknown): DetMethod[] {
  const slot = typeof slotFlavor === 'string' ? DET_METHODS.find((m) => m === slotFlavor) : undefined;
  if (slot && avail[slot]) return [slot];
  if (avail.scrublet) return ['scrublet'];
  const first = DET_METHODS.find((m) => avail[m]);
  return first ? [first] : [];
}

/** Deep equality for option values (arrays, null). */
export const sameValue = (a: unknown, b: unknown): boolean => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/** How many of the options the user set differ from the defaults (`base`: the panel's values with none set). */
export function changedCount(set: Record<string, unknown> | undefined, base: Record<string, { value: unknown }> | undefined): number {
  if (!set || !base) return 0;
  return Object.entries(set).filter(([k, v]) => k in base && !sameValue(v, base[k].value)).length;
}

type Entry = { step?: string; params?: Record<string, unknown> | null; status?: string; slot?: string } | undefined;
const key = (s: string | undefined) => (s ?? '').trim().toLowerCase().replace(/_/g, ' ');

/** History entry is a Doublet Detection run (sclab records its description "Doublet Detection"). */
export const isDetEntry = (e: Entry): boolean => !!e && key(e.step) === 'doublet detection';
/** sclab's auto-combine after each detection run */
const isCombine = (e: Entry): boolean => !!e && key(e.step) === 'combine doublet calls';
const ok = (e: NonNullable<Entry>) => !e.status || e.status === 'success';
const flavorOf = (e: Entry): string => (typeof e?.params?.flavor === 'string' ? e.params.flavor : '');

/** The detection run before entry `i`, past the Combine call sclab made after it; null when the entry before is
 *  another step. */
function previousDetection(h: readonly Entry[], i: number): number | null {
  let p = i - 1;
  if (isCombine(h[p])) p--;
  return p >= 0 && isDetEntry(h[p]) ? p : null;
}

/** History entry `i` is a later run of a job of several methods: the run before it (past its Combine call) is another
 *  method's, both succeeded, one slot. `marked`: the app made this entry as a job's later run (steps.pairs). */
export function isDetPair(h: readonly Entry[], i: number, marked: (i: number) => boolean): boolean {
  const cur = h[i];
  if (!marked(i) || !cur || !isDetEntry(cur) || !ok(cur)) return false;
  const p = previousDetection(h, i);
  if (p === null) return false;
  const prev = h[p]!;
  return ok(prev) && flavorOf(prev) !== flavorOf(cur) && !!flavorOf(prev) && (prev.slot ?? '') === (cur.slot ?? '');
}

/** The methods of the job entry `i` belongs to, in order (the group label's list); [] when it is no part of a group. */
export function detGroup(h: readonly Entry[], i: number, marked: (i: number) => boolean): string[] {
  if (!isDetEntry(h[i])) return [];
  let first = i;
  while (isDetPair(h, first, marked)) first = previousDetection(h, first)!;
  const out = [flavorOf(h[first])];
  let at = first;
  // forward: the next detection run (past its Combine call) is a pair of this one
  for (;;) {
    let n = at + 1;
    if (isCombine(h[n])) n++;
    if (!isDetPair(h, n, marked) || previousDetection(h, n) !== at) break;
    out.push(flavorOf(h[n]));
    at = n;
  }
  return out.length > 1 && out.includes(flavorOf(h[i])) ? out : [];
}

/** A History row's step text: "Doublet detection · scrublet" for a detection entry that names its method. */
export function rowStep(base: string, step: string, params: Record<string, unknown> | null | undefined): string {
  return isDetEntry({ step }) && typeof params?.flavor === 'string' && params.flavor ? DET_TEXT.row(base, params.flavor) : base;
}

/** The names a method's outputs carry, for another method: `scrublet_label` → `doubletdetection_label` (the queue's
 *  promises, from the panel's outputs for one method). */
export const swapMethod = (name: string, to: string): string => name.replace(new RegExp(`^(?:${DET_METHODS.join('|')})_(label|score|cluster)$`), `${to}_$1`);
