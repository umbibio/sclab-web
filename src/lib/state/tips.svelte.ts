// First-visit hints (docs/contracts/feedback-2026-12-17-ui.md 1b): a registry of tips {id, target, text}, each a small
// card anchored to its target (ui/common/Hint.svelte, shown by ui/common/HintHost.svelte). The rules:
//   - at most one at a time, and one per page per visit (this tab's session, in memory);
//   - only after IDLE_MS without input (the host restarts its timer on every pointer, key and wheel event);
//   - never while Python starts, a dataset opens or a job runs (steps.busy), never in the published viewer or embed
//     (`suppressed`: the hook those modes set; there is no viewer mode yet);
//   - "Got it" (or Esc) hides that tip for good (browser storage `sclab.tips.seen`); "Hide all tips" turns them all off
//     (`sclab.tips.off`); Settings › General: "Show tips" switches them back on, "Reset tips" shows them all again.
// The registry is empty until Mockups writes the texts: the drafts and their targets are in docs/contracts/tips-draft.md.

import { dataset } from './dataset.svelte';
import { runtime } from './runtime.svelte';
import { steps } from './steps.svelte';
import { toasts } from './toasts.svelte';
import { ui } from './ui.svelte';

export interface TipDef {
  /** stable id, kept in browser storage once dismissed */
  id: string;
  /** a CSS selector for the element the card points at; the tip waits until one is in the page and visible */
  target: string;
  /** one line (two at most): what the thing is for */
  text: string;
  /** the page it belongs to (pageKey); default: wherever its target shows */
  page?: string;
}

export const TIP_TEXT = {
  gotIt: 'Got it',
  hideAll: 'Hide all tips',
  general: 'General',
  show: 'Show tips',
  reset: 'Reset tips',
  resetDone: 'Tips reset',
} as const;

/** The registry (Mockups writes the texts; drafts: docs/contracts/tips-draft.md). */
export const TIPS: TipDef[] = [];

export const IDLE_MS = 1000;
export const SEEN_KEY = 'sclab.tips.seen';
export const OFF_KEY = 'sclab.tips.off';

const store = (): Storage | null => {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
};

/** The page a tip shows on: the screen, and in the workspace its section ("picker", "workspace:analyze", ...). */
export const pageKey = (): string => (ui.screen === 'workspace' ? `workspace:${ui.section}` : ui.screen);

/** The next tip to show, or null: not dismissed, not on a page that had one this visit, its page (if it names one) the
 *  current page, its target present. In registry order. */
export function pickTip(
  registry: readonly TipDef[],
  o: { seen: readonly string[]; shownOn: ReadonlySet<string>; page: string; present: (target: string) => boolean },
): TipDef | null {
  if (o.shownOn.has(o.page)) return null;
  return registry.find((t) => !o.seen.includes(t.id) && (!t.page || t.page === o.page) && o.present(t.target)) ?? null;
}

class Tips {
  registry = $state<TipDef[]>([...TIPS]);
  /** the tip on screen (one at a time) */
  current = $state<TipDef | null>(null);
  /** dismissed for good ("Got it", Esc) */
  seen = $state<string[]>([]);
  /** "Hide all tips", or Settings › General's "Show tips" off */
  off = $state(false);
  /** the published viewer and embed set this: no tips there (feedback-2026-12-17 1b "Never in the viewer or embed") */
  suppressed = $state(false);
  /** pages that showed a tip this visit */
  private shownOn = new Set<string>();

  constructor() {
    this.loadStored();
  }

  /** Read the stored choices again (start, tests). */
  loadStored() {
    const s = store();
    try {
      const v = JSON.parse(s?.getItem(SEEN_KEY) ?? '[]');
      this.seen = Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
    } catch {
      this.seen = [];
    }
    this.off = s?.getItem(OFF_KEY) === '1';
  }

  /** Add tips to the registry (an id already there is replaced). */
  register(...defs: TipDef[]) {
    const ids = new Set(defs.map((d) => d.id));
    this.registry = [...this.registry.filter((t) => !ids.has(t.id)), ...defs];
  }

  /** Tips can show at all: on, not in the viewer or embed. */
  get enabled(): boolean {
    return !this.off && !this.suppressed;
  }

  /** Python starting, a dataset opening, a job running (a load, a step, an export) */
  get busy(): boolean {
    return runtime.status !== 'ready' || ui.screen === 'boot' || !!dataset.opening || steps.busy || ui.tableFetching;
  }

  /** After IDLE_MS idle (the host's timer): show the next tip, if one may show now. `present`: whether a target is in
   *  the page and visible (the host asks the document). Returns the tip shown. */
  idle(present: (target: string) => boolean): TipDef | null {
    if (!this.enabled || this.busy) return null;
    if (this.current) return this.current;
    const page = pageKey();
    const t = pickTip(this.registry, { seen: this.seen, shownOn: this.shownOn, page, present });
    if (!t) return null;
    this.shownOn.add(page);
    this.current = t;
    return t;
  }

  /** The current tip's target went away, a job started or tips turned off: hide it without dismissing it. */
  withdraw() {
    this.current = null;
  }

  /** "Got it" and Esc: this tip never shows again. */
  gotIt() {
    const t = this.current;
    this.current = null;
    if (!t || this.seen.includes(t.id)) return;
    this.seen = [...this.seen, t.id];
    store()?.setItem(SEEN_KEY, JSON.stringify(this.seen));
  }

  /** "Hide all tips" (the card's link), or Settings › General's "Show tips" switched off. */
  hideAll() {
    this.current = null;
    this.setShow(false);
  }

  /** Settings › General: "Show tips". */
  setShow(on: boolean) {
    this.off = !on;
    if (!on) this.current = null;
    const s = store();
    if (on) s?.removeItem(OFF_KEY);
    else s?.setItem(OFF_KEY, '1');
  }

  /** Settings › General: "Reset tips": every tip shows again (once per page per visit), toast "Tips reset". */
  reset() {
    this.seen = [];
    this.shownOn.clear();
    this.current = null;
    store()?.removeItem(SEEN_KEY);
    toasts.push('success', TIP_TEXT.resetDone);
  }
}

export const tips = new Tips();
