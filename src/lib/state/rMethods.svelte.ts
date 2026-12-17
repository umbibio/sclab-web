// R methods (sclab dev76 `sclab.settings.use_r`, off by default; docs/contracts/sclab-dev76-ui.md §1). Only a Jupyter
// kernel whose machine has R can have them (`available`); the browser never. The choice is kept per server address in
// browser storage and applied when a kernel is ready (a connect, a restart). Off, R options aren't listed and a panel
// asking for R says why (rpc R_OFF / R_NONE: PanelState.r_off); a replay stops at an entry recorded with an R backend
// (error type 'UsesR'): `replayStopped` keeps where it stopped, and "Turn on R methods" (`enableAndContinue`) turns R on
// and goes on with the replay (`resume`, given by the replay that stopped).
import type { Backend, HistoryEntry } from '../backend';
import { checkEntryFiles } from './files.svelte';
import { log } from './log.svelte';
import { runtime, toErrorInfo } from './runtime.svelte';
import { toasts } from './toasts.svelte';

/** The strings (spec 2026-12-16; "invented" where the spec gave none). */
export const R_TEXT = {
  /** Settings › Backend's switch and its note */
  label: 'Use R methods',
  note: 'Adds methods that run in R, like scDblFinder and edgeR',
  /** the off-state reason (rpc R_OFF): "Settings › Backend" is the link */
  reason: 'Uses R · turn on R methods in Settings › Backend',
  reasonLink: 'Settings › Backend',
  /** where R can't be turned on (rpc R_NONE) */
  reasonNone: 'Uses R · needs a Jupyter kernel with R', // invented (the panel's form of the spec's replay line)
  replayStopped: (label: string) => `Replay stopped at ${label} · uses R`,
  replayNoR: (label: string) => `Replay stopped at ${label} · uses R · needs a Jupyter kernel with R`,
  turnOn: 'Turn on R methods',
  cancel: 'Cancel',
  cantTurnOn: (why: string) => `Can't turn on R methods · ${why}`, // invented
};

/** A replay error that is sclab's refusal of an R entry while R is off (rpc UsesR). */
export const isUsesR = (e: unknown) => toErrorInfo(e).type === 'UsesR';

/** Where a replay stopped for want of R, and how it goes on. */
export interface RReplayStop {
  /** the History label of the entry ("Doublet detection") */
  label: string;
  /** "Replay stopped at Doublet detection · uses R" (with R available), else "… · needs a Jupyter kernel with R" */
  text: string;
  /** R can be turned on here (a kernel with R): the stop offers "Turn on R methods" */
  canEnable: boolean;
  /** goes on with the replay from the entry that stopped (R on by then); null: nothing to continue */
  resume: (() => Promise<void>) | null;
}

const KEY = 'sclab.useR';

/** localStorage, or nothing (private mode, node). */
function store(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

/** The kept choices, by server address (the kernel profile's baseUrl). */
function kept(): Record<string, boolean> {
  try {
    const v = JSON.parse(store()?.getItem(KEY) ?? '{}');
    return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
  } catch {
    return {};
  }
}

/** The server address of the backend in use ('' in the browser). */
function address(b: Backend = runtime.backend): string {
  const base = (b as Backend & { baseUrl?: string }).baseUrl;
  return b.kind === 'kernel' && typeof base === 'string' ? base : '';
}

/** A replay of `entries` from where one stopped, one entry at a time, as the replays do (the files they name first):
 *  `map` an entry before it goes (a backend move's mask ids); `line` each "Replaying 2/3 · label". The last summary, or
 *  throws as the replay's call does (another UsesR, a file problem as an Error). */
export async function replayRest(
  b: Backend,
  entries: HistoryEntry[],
  o: { label: (e: HistoryEntry) => string; map?: (e: HistoryEntry) => Promise<HistoryEntry> | HistoryEntry; line?: (text: string) => void },
) {
  let summary = null;
  for (let i = 0; i < entries.length; i++) {
    const label = o.label(entries[i]);
    o.line?.(`Replaying ${i + 1}/${entries.length} · ${label}`);
    const fc = await checkEntryFiles(b, entries[i]);
    if (fc.problem) throw new Error(`Replay stopped at ${label} · ${fc.problem.name} ${fc.problem.status}`);
    summary = await b.call('session.replay', { entries: [o.map ? await o.map(fc.entry) : fc.entry] });
  }
  return summary;
}

class RMethods {
  /** sclab.settings.use_r in the backend's Python */
  useR = $state(false);
  /** this Python can have R (a kernel whose machine has R) */
  available = $state(false);
  /** the backend answered settings.r (false: before, or an sclab without it) */
  loaded = $state(false);
  /** a settings.r call is running */
  busy = $state(false);
  /** the last replay that stopped for want of R (null: none, or it went on) */
  stop = $state<RReplayStop | null>(null);
  private changed: (() => Promise<void> | void)[] = [];

  constructor() {
    runtime.onReady(() => void this.connected());
  }

  /** Called after R was turned on or off (the steps reload their lists and panels). */
  onChange(fn: () => Promise<void> | void) {
    this.changed.push(fn);
  }

  /** The choice kept for the backend in use (false when none). */
  get kept(): boolean {
    const a = address();
    return a ? kept()[a] === true : false;
  }

  /** A backend is ready: the browser has no R (nothing to ask); a kernel says whether it has R, then gets the choice kept
   *  for its address. */
  async connected() {
    this.stop = null;
    const b = runtime.backend;
    if (b.kind !== 'kernel') {
      this.useR = false;
      this.available = false;
      this.loaded = b.kind === 'mock'; // the mock answers settings.r (tests)
      if (b.kind === 'mock') await this.read();
      return;
    }
    await this.read();
    if (b !== runtime.backend || !this.available) return;
    const want = kept()[address(b)] === true;
    if (want !== this.useR) await this.apply(want, false);
  }

  /** settings.r as it is. Never throws (an older sclab-web in the kernel: not loaded). */
  async read() {
    try {
      const r = await runtime.backend.call('settings.r', {});
      this.useR = r.use_r;
      this.available = r.available;
      this.loaded = true;
    } catch {
      this.loaded = false;
    }
  }

  /** The switch: R methods on or off in the backend, kept for its address; the steps reload. False when the backend
   *  refused (a toast says why). */
  async set(on: boolean): Promise<boolean> {
    const a = address();
    if (a) {
      const k = kept();
      k[a] = on;
      try {
        store()?.setItem(KEY, JSON.stringify(k));
      } catch {
        // storage full or off: the choice holds for this connection
      }
    }
    return this.apply(on, true);
  }

  private async apply(on: boolean, tell: boolean): Promise<boolean> {
    this.busy = true;
    try {
      const r = await runtime.backend.call('settings.r', { use_r: on });
      this.useR = r.use_r;
      this.available = r.available;
      this.loaded = true;
      log.event(`R methods ${r.use_r ? 'on' : 'off'}`);
      for (const fn of this.changed) await fn();
      return true;
    } catch (e) {
      if (tell) toasts.push('error', R_TEXT.cantTurnOn(toErrorInfo(e).message.split('\n')[0]));
      return false;
    } finally {
      this.busy = false;
    }
  }

  /** A replay stopped at `label` for want of R (isUsesR): keeps the stop. Where R can be turned on, the stop's card
   *  (RStopCard, above the toasts) offers "Turn on R methods" next to Cancel; elsewhere a toast says why, no button.
   *  `resume` goes on from that entry. */
  replayStopped(label: string, resume: (() => Promise<void>) | null) {
    const canEnable = this.available && runtime.backend.kind === 'kernel';
    const text = canEnable ? R_TEXT.replayStopped(label) : R_TEXT.replayNoR(label);
    this.stop = { label, text, canEnable, resume: canEnable ? resume : null };
    if (canEnable) log.event(text, 'step', 'warning');
    else toasts.push('warning', text, null, 'replay:uses-r');
  }

  /** "Turn on R methods": R on (kept for this server), then the replay goes on. */
  async enableAndContinue(): Promise<boolean> {
    const stop = this.stop;
    if (!(await this.set(true))) return false;
    this.stop = null;
    if (!stop?.resume) return true;
    try {
      await stop.resume();
      return true;
    } catch (e) {
      const info = toErrorInfo(e);
      log.error(`Replay after turning on R · ${stop.label}`, info);
      toasts.push('error', `${stop.label} · ${info.message.split('\n')[0]}`);
      return false;
    }
  }

  /** Forget the stop (the user closed it, or another dataset opened). */
  dismiss() {
    this.stop = null;
  }
}

export const rMethods = new RMethods();
