// The left panel (spec 2026-12-17, "Files in the left panel"): expanded (about 260 px: the section links, Datasets,
// Files, Settings at the bottom) or collapsed to the rail (icons; its Files icon opens the panel with Files expanded).
// Datasets and Files collapse on their headers. All three choices are remembered per browser.
import { LAPTOP_BELOW } from './ui.svelte';

export type PanelSection = 'datasets' | 'files';

const KEY = 'sclab.leftPanel';

interface Saved {
  open: boolean;
  datasets: boolean;
  files: boolean;
}

function read(): Saved {
  // a narrow window starts with the rail (the plot keeps its room), a wide one with the panel
  const wide = typeof window === 'undefined' || typeof window.innerWidth !== 'number' || window.innerWidth >= LAPTOP_BELOW;
  const base: Saved = { open: wide, datasets: false, files: false };
  try {
    const v = JSON.parse(globalThis.localStorage?.getItem(KEY) ?? 'null');
    if (v && typeof v === 'object') return { open: typeof v.open === 'boolean' ? v.open : base.open, datasets: !!v.datasets, files: !!v.files };
  } catch {
    /* not kept */
  }
  return base;
}

class LeftPanel {
  /** expanded (else the rail) */
  open = $state(true);
  /** collapsed sections */
  collapsed = $state<Record<PanelSection, boolean>>({ datasets: false, files: false });

  constructor() {
    this.reload();
  }

  /** read the remembered state again (tests) */
  reload() {
    const s = read();
    this.open = s.open;
    this.collapsed = { datasets: s.datasets, files: s.files };
  }

  private save() {
    try {
      globalThis.localStorage?.setItem(KEY, JSON.stringify({ open: this.open, ...this.collapsed }));
    } catch {
      /* for this page only */
    }
  }

  setOpen(open: boolean) {
    this.open = open;
    this.save();
  }

  toggle(sec: PanelSection) {
    this.collapsed = { ...this.collapsed, [sec]: !this.collapsed[sec] };
    this.save();
  }

  expand(sec: PanelSection) {
    if (!this.collapsed[sec]) return;
    this.collapsed = { ...this.collapsed, [sec]: false };
    this.save();
  }

  /** The rail's Files icon, Show in Files: the panel open with Files expanded. */
  openFiles() {
    this.open = true;
    this.collapsed = { ...this.collapsed, files: false };
    this.save();
  }
}

export const leftPanel = new LeftPanel();
