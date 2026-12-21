// Doublet detection's Methods (docs/contracts/doublet-multi.md): which methods are checked, the options set per method, and
// sclab's panel for each method (step.panel_state with flavor = the method), so each section shows its own options and the
// panel knows which methods can run here. State only; the run is steps.run, the markup ui/workspace/DetectionMethods.svelte.
import type { InstallOffer, PanelState } from '../backend';
import { changedCount, defaultMethods, DET_METHODS, methodNote, normMethods, type DetMethod } from './doubletMulti';

/** How a panel is asked for: params for `flavor` (the item's step and slot are the caller's). */
export type AskPanel = (key: string, params: Record<string, unknown>) => Promise<PanelState>;

const MEMORY_KEY = 'sclab.detMethods';

/** The last choice per dataset: this browser's (localStorage), by dataset id. */
function readMemory(): Record<string, string[]> {
  try {
    const v = JSON.parse(globalThis.localStorage?.getItem(MEMORY_KEY) ?? '{}');
    return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
  } catch {
    return {};
  }
}

export interface MethodView {
  method: DetMethod;
  /** loaded, and no package or backend missing */
  available: boolean;
  /** muted one-line note ("fast, Python", "Python or R", or sclab's reason when it can't be had here) */
  note: string;
  /** the app can install it: its offer ("Install…") */
  install: InstallOffer | null;
}

class DetMethods {
  /** the checkboxes the user set, by item key */
  private picked = $state<Record<string, DetMethod[]>>({});
  /** the options the user set, by item key then method */
  opts = $state<Record<string, Record<string, Record<string, unknown>>>>({});
  /** sclab's panel per method with nothing set (the defaults, the availability), by item key */
  base = $state.raw<Record<string, Record<string, PanelState>>>({});
  /** and with the options the user set (the visible options, their choices) */
  cur = $state.raw<Record<string, Record<string, PanelState>>>({});
  /** the sections the user opened or closed, by item key then method (absent: open with one method checked, else closed) */
  open = $state<Record<string, Record<string, boolean>>>({});
  private memory = $state<Record<string, string[]>>(readMemory());
  private seq: Record<string, number> = {};
  private timers: Record<string, ReturnType<typeof setTimeout>> = {};

  /** Every method's panel is here. */
  loaded(key: string): boolean {
    const b = this.base[key];
    return !!b && DET_METHODS.every((m) => !!b[m]);
  }

  panel(key: string, m: string): PanelState | undefined {
    return this.cur[key]?.[m] ?? this.base[key]?.[m];
  }

  /** The method can run here: its panel has neither `unavailable` nor an install offer. Unknown before it loads. */
  available(key: string, m: string): boolean | null {
    const p = this.base[key]?.[m];
    return p ? !p.unavailable && !p.install : null;
  }

  /** scDblFinder's backend as the panel has it now: 'python' or 'r' when it can run, null when neither can. */
  private backend(key: string): 'python' | 'r' | null {
    const p = this.panel(key, 'scDblFinder');
    if (!p || p.unavailable || p.install) return null;
    const v = p.params.backend?.value;
    return v === 'r' ? 'r' : 'python';
  }

  /** What the panel shows for each method, in order. */
  views(key: string): MethodView[] {
    return DET_METHODS.map((method) => {
      const b = this.base[key]?.[method];
      const available = !!b && !b.unavailable && !b.install;
      // a method the app can't install (needs a kernel): sclab's reason ("doubletdetection · needs a Jupyter kernel")
      const why = b && !available && !b.install ? (b.unavailable ?? '') : '';
      const note = why.startsWith(`${method} · `) ? why : `${method} · ${methodNote(method, method === 'scDblFinder' ? this.backend(key) : null)}`;
      return { method, available, note, install: b?.install ?? null };
    });
  }

  /** The checked methods in run order: the user's, else the last choice for this dataset, else the default. Checked ones that
   *  can't run (not installed any more) drop out. */
  checked(key: string, memKey: string, slotFlavor?: unknown): DetMethod[] {
    const avail = (m: string) => this.available(key, m);
    const set = this.picked[key] ?? (memKey && this.memory[memKey] ? normMethods(this.memory[memKey]) : null);
    if (set) {
      const usable = set.filter((m) => avail(m) !== false);
      // a remembered choice that can't run here now starts over from the default
      if (usable.length || !set.length || this.picked[key]) return usable;
    }
    return defaultMethods(Object.fromEntries(DET_METHODS.map((m) => [m, avail(m) === true])), slotFlavor);
  }

  /** Checkboxes changed: the user's choice, remembered for the dataset. */
  set(key: string, memKey: string, v: unknown) {
    const list = normMethods(v);
    this.picked[key] = list;
    if (!memKey) return;
    this.memory[memKey] = list;
    try {
      globalThis.localStorage?.setItem(MEMORY_KEY, JSON.stringify(this.memory));
    } catch {
      // storage full or off: the choice lasts for this session
    }
  }

  /** Forget the dataset's remembered choice: the next panel starts from the default (a workflow's method, scrublet). */
  forget(memKey: string) {
    delete this.memory[memKey];
    try {
      globalThis.localStorage?.setItem(MEMORY_KEY, JSON.stringify(this.memory));
    } catch {
      // storage full or off
    }
  }

  /** The options the user changed for `m`. */
  options(key: string, m: string): Record<string, unknown> {
    return this.opts[key]?.[m] ?? {};
  }

  /** "· 2 changed" counts: options set that differ from the defaults. */
  changed(key: string, m: string): number {
    return changedCount(this.opts[key]?.[m], this.base[key]?.[m]?.params);
  }

  /** Any option set for any method (the panel's settings differ from its defaults). */
  hasOptions(key: string): boolean {
    return Object.values(this.opts[key] ?? {}).some((o) => Object.keys(o).length > 0);
  }

  /** The user chose methods or set options here (not the defaults). */
  touched(key: string): boolean {
    return this.picked[key] !== undefined || this.hasOptions(key);
  }

  isOpen(key: string, m: string, checkedCount: number): boolean {
    return this.open[key]?.[m] ?? checkedCount === 1;
  }

  toggle(key: string, m: string, checkedCount: number) {
    (this.open[key] ??= {})[m] = !this.isOpen(key, m, checkedCount);
  }

  /** An option of `m` changed: kept as the user's, the method's panel asked again once edits settle. */
  setOption(key: string, m: string, name: string, value: unknown, ask: AskPanel, debounceMs: number) {
    ((this.opts[key] ??= {})[m] ??= {})[name] = value;
    clearTimeout(this.timers[`${key}:${m}`]);
    this.timers[`${key}:${m}`] = setTimeout(() => void this.refreshMethod(key, m, ask), debounceMs);
  }

  /** The options the user set for `m` follow sclab's defaults again. */
  resetOptions(key: string, m: string, ask: AskPanel) {
    delete this.opts[key]?.[m];
    void this.refreshMethod(key, m, ask);
  }

  private async refreshMethod(key: string, m: string, ask: AskPanel) {
    const n = (this.seq[`${key}:${m}`] = (this.seq[`${key}:${m}`] ?? 0) + 1);
    try {
      const st = await ask(key, { flavor: m, ...this.options(key, m) });
      if (this.seq[`${key}:${m}`] !== n) return;
      this.cur = { ...this.cur, [key]: { ...this.cur[key], [m]: st } };
    } catch {
      // the panel keeps what it had
    }
  }

  /** Every method's panel for `key`, with nothing set and with what the user set. Failures leave a method without one (it
   *  shows as not available). */
  async load(key: string, ask: AskPanel) {
    const base: Record<string, PanelState> = {};
    const cur: Record<string, PanelState> = {};
    await Promise.all(
      DET_METHODS.map(async (m) => {
        try {
          base[m] = await ask(key, { flavor: m });
          const set = this.options(key, m);
          cur[m] = Object.keys(set).length ? await ask(key, { flavor: m, ...set }) : base[m];
        } catch {
          // not offered here
        }
      }),
    );
    this.base = { ...this.base, [key]: base };
    this.cur = { ...this.cur, [key]: cur };
  }

  /** Forget everything of the open dataset (its choices stay remembered). */
  reset() {
    for (const t of Object.values(this.timers)) clearTimeout(t);
    this.timers = {};
    this.picked = {};
    this.opts = {};
    this.base = {};
    this.cur = {};
    this.open = {};
    this.seq = {};
  }
}

export type { DetMethods };
export const detMethods = new DetMethods();
