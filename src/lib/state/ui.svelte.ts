// Screen, workspace section, inspector geometry and tabs, View only, step catalog, full screen.
// Behavior follows LayoutB.dc.html (inspector 340–560 px, 40 px strip with peek and pin, catalog on hover/click/Ctrl+K).
// Laptop (HANDOFF "Laptop inspector", Collapsed variant): below 1366 px the inspector starts as the strip.

import { results } from './results.svelte';
import { viewerMode } from '../viewer/mode';

export type Screen = 'picker' | 'boot' | 'workspace';
/** The pages (nav order: Analyze · History & tables · Workflows | Datasets · Files · Genomes · Settings). */
export type Section = 'analyze' | 'datasets' | 'files' | 'genomes' | 'data' | 'workflows' | 'settings';
/** Sections of the Settings page (LayoutB.dc.html SET_SECS). */
export type SetSection = 'general' | 'packages' | 'backend' | 'appearance' | 'keyboard' | 'storage' | 'memory' | 'troubleshoot' | 'preview' | 'about';
export const SET_SECS: [SetSection, string][] = [
  ['general', 'General'],
  ['packages', 'Packages'],
  ['backend', 'Backend'],
  ['appearance', 'Appearance'],
  ['keyboard', 'Keyboard'],
  ['storage', 'Storage'],
  ['memory', 'Memory'],
  ['troubleshoot', 'Troubleshoot'],
  ['preview', 'Preview features'],
  ['about', 'About'],
];
/** Tabs of History & tables (Secondary.dc.html). */
export type SecTab = 'history' | 'code' | 'obs' | 'genes' | 'results' | 'citations' | 'log';
/** `results` joins the tabs once the first result exists (LayoutB). */
/** `analyze`: the viewer tier's temporary analyses (sclab-web-mockups/embed-viewer/SPEC.md §3.3). */
export type ITab = 'step' | 'plot' | 'select' | 'views' | 'results' | 'analyze';

export const INSP_MIN = 340;
export const INSP_MAX = 560;
export const INSP_DEFAULT = 360;
export const INSP_KEY_STEP = 16;
/** Below this window width the inspector starts collapsed to the strip. */
export const LAPTOP_BELOW = 1366;

export type LogView = 'output' | 'events' | 'errors';

export const SEC_TABS: [SecTab, string][] = [
  ['history', 'History'],
  ['code', 'Code'],
  ['obs', 'Cells'],
  ['genes', 'Genes'],
  ['results', 'Results'],
  ['citations', 'Citations'],
  ['log', 'Log'],
];

export const ITABS: [ITab, string][] = [
  ['step', 'Step'],
  ['plot', 'Plot'],
  ['select', 'Select'],
  ['views', 'Views'],
];

/** The Results tab, last, shown only while there is a result. */
export const RESULTS_TAB: [ITab, string] = ['results', 'Results'];

/** The viewer tier's Analyze tab, last (SPEC §3.1: Plot, Select, Views, Results always, Analyze). */
export const ANALYZE_TAB: [ITab, string] = ['analyze', 'Analyze'];

const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));

class UI {
  screen = $state<Screen>('picker');
  /** A table field is taking a table in (download, preview, the panel's own read): the step's Run line stays blank
   *  meanwhile (its reason would read "Choose a table file") */
  tableFetching = $state(false);
  /** Where "Startup details" came from, so its "Choose data" button goes back there. */
  bootReturn = $state<Screen>('picker');
  section = $state<Section>('analyze');
  /** Settings: the section in view (Packages first). */
  setSec = $state<SetSection>('packages');
  /** History & tables: the tab in view, kept for the session (a rail click comes back to it). */
  secTab = $state<SecTab>('history');
  /** Log tab: the chip in view. */
  logView = $state<LogView>('output');

  /** Rail click: History & tables opens on the tab it showed last. */
  goto(section: Section) {
    if (viewerMode.on) return; // the viewer has Analyze only
    this.section = section;
  }

  /** Open Settings (the top bar's button, the step panel's "Packages" link) on a section. */
  openSettings(sec: SetSection = 'packages') {
    if (viewerMode.on) return;
    this.closeCatalog();
    this.closePeek();
    this.setSec = sec;
    this.section = 'settings';
  }

  /** History & tables on the Log tab (Events by default): the hook for the bell's "Open log" and error toasts. */
  openLog(view: LogView = 'events') {
    if (viewerMode.on) return;
    this.closeCatalog();
    this.closePeek();
    this.section = 'data';
    this.secTab = 'log';
    this.logView = view;
  }

  viewOnly = $state(false);
  private viewPrevTab: ITab | '' = '';

  itab = $state<ITab>('step');
  inspW = $state(INSP_DEFAULT);
  inspCollapsed = $state(false);
  /** Collapsed inspector: the tab floating over the plot ('' = none). */
  peek = $state<ITab | ''>('');
  /** While drawing a path: the top of the drawing pill (viewport px); the toast stack sits 8 px above it. */
  toastCeil = $state<number | null>(null);
  /** A hover-opened peek closes when the pointer leaves; a clicked one stays. */
  peekHovered = $state(false);

  catOpen = $state(false);
  catHovered = $state(false);
  catQuery = $state('');
  catIndex = $state(0);

  fullScreen = $state(false);

  /** Window narrower than LAPTOP_BELOW. */
  narrow = $state(false);
  /** Collapsed or docked at wide widths, restored when the window grows back. */
  private wideCollapsed = false;
  /** The user pinned (docked) the inspector while narrow: keep it docked when narrow again,
   *  until they collapse it. */
  private pinnedNarrow = false;

  /** Crossing LAPTOP_BELOW. Narrowing collapses to the strip (unless the user pinned it while
   *  narrow); widening restores the wide choice. */
  setNarrow(narrow: boolean) {
    if (narrow === this.narrow) return;
    this.narrow = narrow;
    if (narrow) {
      this.wideCollapsed = this.inspCollapsed;
      if (!this.inspCollapsed && !this.pinnedNarrow) this.collapse(false);
    } else if (this.inspCollapsed && !this.wideCollapsed) {
      this.dock(undefined, false);
    }
  }

  /** Tabs shown: View only hides Step; Results appears with the first result. */
  get tabs(): [ITab, string][] {
    const list = ITABS.filter(([t]) => !(this.viewOnly && t === 'step'));
    if (viewerMode.byAddress) return [...list, RESULTS_TAB, ANALYZE_TAB]; // the viewer tier: all from the first paint
    return results.has ? [...list, RESULTS_TAB] : list;
  }

  /** The tab in effect (View only never shows Step; Results needs a result). */
  get tab(): ITab {
    if (this.viewOnly && this.itab === 'step') return 'plot';
    if (viewerMode.byAddress) return this.itab;
    if (this.itab === 'analyze') return 'plot';
    if (this.itab === 'results' && !results.has) return 'plot';
    return this.itab;
  }

  setWidth(w: number) {
    this.inspW = clamp(Math.round(w), INSP_MIN, INSP_MAX);
  }

  /** Open a tab: docked, or as a click-open peek when the inspector is collapsed. Never auto-docks. */
  openTab(tab: ITab) {
    this.itab = tab;
    if (this.inspCollapsed) {
      this.peek = tab;
      this.peekHovered = false;
    }
  }

  collapse(byUser = true) {
    if (byUser) this.pinnedNarrow = false;
    this.inspCollapsed = true;
    this.peek = '';
    this.peekHovered = false;
  }

  dock(tab?: ITab, byUser = true) {
    if (byUser && this.narrow) this.pinnedNarrow = true;
    if (tab) this.itab = tab;
    this.inspCollapsed = false;
    this.peek = '';
    this.peekHovered = false;
  }

  openPeek(tab: ITab, sticky: boolean) {
    this.peek = tab;
    this.itab = tab;
    this.peekHovered = !sticky;
  }

  closePeek() {
    this.peek = '';
    this.peekHovered = false;
  }

  /** View mode on: catalog closes and a Step tab gives way to Plot (remembered). Off: a remembered Step tab comes back. */
  setViewOnly(on: boolean) {
    if (on === this.viewOnly || (!on && viewerMode.on)) return; // the viewer stays view only
    this.viewOnly = on;
    if (on) {
      this.closeCatalog();
      this.viewPrevTab = this.itab;
      if (this.itab === 'step') {
        this.itab = 'plot';
        if (this.peek) this.peek = 'plot';
      }
    } else {
      if (this.viewPrevTab === 'step') {
        this.itab = 'step';
        if (this.peek) this.peek = 'step';
      }
      this.viewPrevTab = '';
    }
  }

  openCatalog(hover: boolean) {
    this.catOpen = true;
    this.catHovered = hover;
    this.catQuery = '';
    this.catIndex = 0;
  }

  closeCatalog() {
    this.catOpen = false;
    this.catHovered = false;
    this.catQuery = '';
    this.catIndex = 0;
  }
}

export const ui = new UI();

if (typeof window !== 'undefined' && window.matchMedia) {
  const mq = window.matchMedia(`(max-width: ${LAPTOP_BELOW - 0.02}px)`);
  ui.setNarrow(mq.matches);
  mq.addEventListener('change', (e) => ui.setNarrow(e.matches));
}
