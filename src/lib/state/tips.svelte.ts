// First-visit hints (docs/contracts/feedback-2026-12-17-ui.md 1b): a registry of tips {id, target, text}, each a small
// card anchored to its target (ui/common/Hint.svelte, shown by ui/common/HintHost.svelte). The rules:
//   - at most one at a time, and one per page per visit (this tab's session, in memory);
//   - only after IDLE_MS without input (the host restarts its timer on every pointer, key and wheel event);
//   - never while Python starts, a dataset opens or a job runs (steps.busy), never in the published viewer or embed
//     (`suppressed`: the hook those modes set, viewer/viewer.svelte.ts);
//   - "Got it" (or Esc) hides that tip for good (browser storage `sclab.tips.seen`); "Hide all tips" turns them all off
//     (`sclab.tips.off`); Settings › General: "Show tips" switches them back on, "Reset tips" shows them all again.
// The registry is Mockups' final list (docs/contracts/tips.md): id, target, text, page. "Ctrl" in a text shows as "⌘" on Mac.

import { isMac } from '../util/keys';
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
  /** registered, never shown: its target is not built yet */
  disabled?: boolean;
}

export const TIP_TEXT = {
  gotIt: 'Got it',
  hideAll: 'Hide all tips',
  general: 'General',
  show: 'Show tips',
  reset: 'Reset tips',
  resetDone: 'Tips reset',
} as const;

/** The registry: Mockups' final texts (docs/contracts/tips.md), in priority order within a page. A target is a stable
 *  selector where the UI has one, else a `data-tip` attribute on the element. */
export const TIPS: TipDef[] = [
  { id: 'new-workflow', page: 'workspace:workflows', target: '.gnew', text: 'Build your own workflow · pick the steps and their defaults' },
  { id: 'select-modifiers', page: 'workspace:analyze', target: '[role="toolbar"][aria-label="Plot tools"] [aria-label="Lasso select"]', text: 'Shift adds · Alt subtracts · Ctrl intersects' },
  { id: 'axis-range', page: 'workspace:analyze', target: '[data-tip="axis-margin"]', text: 'Drag along an axis to select a range' },
  { id: 'pin-view', page: 'workspace:analyze', target: 'button[aria-label="Pin view"]', text: 'Pin this plot to reopen it from Views' },
  { id: 'copy-link', page: 'workspace:analyze', target: '[data-copy-link="plot"]', text: 'Copy a link that reopens this view' },
  { id: 'gene-shortcuts', page: 'workspace:analyze', target: '[data-tip="gene-shortcuts"]', text: 'Open this gene as a violin or strip in one click · the arrow changes the columns' },
  { id: 'select-tab', page: 'workspace:analyze', target: '[data-tip="select-tab"]', text: 'Your selections appear here · edit or combine them' },
  { id: 'keep-drop', page: 'workspace:analyze', target: '[data-tip="keep-drop"]', text: 'Keep or drop these cells · History records it' },
  { id: 'step-catalog', page: 'workspace:analyze', target: '[data-tip="step-catalog"]', text: 'Run any step at any time · Ctrl K opens this list' },
  { id: 'next-step', page: 'workspace:analyze', target: '.nextbtn', text: 'Steps run in any order · this follows the workflow' },
  { id: 'view-only', page: 'workspace:analyze', target: '[aria-label="View only"]', text: 'Explore without changing the data' },
  { id: 'workflow-picker', page: 'workspace:analyze', target: '[data-wf-menu] button[aria-haspopup="menu"]', text: 'Switch workflows · values you changed are kept' },
  { id: 'history-replay', page: 'workspace:data', target: '[aria-label="Restore point"]', text: 'Go back to the data as it was before this step' },
  { id: 'columns-panel', page: 'workspace:data', target: '[data-tip="columns"]', text: 'Show, add or edit cell columns' },
  { id: 'export-cells', page: 'workspace:data', target: '[data-tip="export-cells"]', text: 'Save the cells table to a file' },
  { id: 'code-tab', page: 'workspace:data', target: '#sectab-code', text: 'The Python that reproduces this analysis' },
  { id: 'result-click', page: 'workspace:analyze', target: '[data-tip="volcano"]', text: 'Click a gene to color the plot by it' },
  { id: 'merge', page: 'workspace:analyze', target: '[data-tip="merge"]', text: 'Combine datasets · each cell keeps its sample label' },
  { id: 'files-library', page: 'workspace:analyze', target: '[data-rail] [data-nav="files"]', text: 'Files that steps can use · add once, reuse anywhere' },
];

/** A tip's text as shown: "Ctrl" reads "⌘" on Mac. */
export const tipText = (text: string, mac = isMac()): string => (mac ? text.replace(/\bCtrl\b/g, '⌘') : text);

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

/** The page a tip shows on: the screen, and in the workspace its section ("picker", "workspace:analyze", ...). The start
 *  page's other sections (its rail: Datasets, Files, ...) are those pages. */
export const pageKey = (): string => (ui.screen === 'workspace' || (ui.screen === 'picker' && ui.section !== 'analyze') ? `workspace:${ui.section}` : ui.screen);

/** The next tip to show, or null: not dismissed, not on a page that had one this visit, its page (if it names one) the
 *  current page, its target present. In registry order. */
export function pickTip(
  registry: readonly TipDef[],
  o: { seen: readonly string[]; shownOn: ReadonlySet<string>; page: string; present: (target: string) => boolean },
): TipDef | null {
  if (o.shownOn.has(o.page)) return null;
  return registry.find((t) => !o.seen.includes(t.id) && !t.disabled && (!t.page || t.page === o.page) && o.present(t.target)) ?? null;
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
  /** the page the current tip showed on */
  private at = '';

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
    if (this.offPage) this.withdraw();
    if (this.current) return this.current;
    const page = pageKey();
    const t = pickTip(this.registry, { seen: this.seen, shownOn: this.shownOn, page, present });
    if (!t) return null;
    this.shownOn.add(page);
    this.current = t;
    this.at = page;
    return t;
  }

  /** The current tip showed on another page (the page changed under it): the host withdraws it, since its target can
   *  stay in the document after the page changed. */
  get offPage(): boolean {
    return !!this.current && pageKey() !== this.at;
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
