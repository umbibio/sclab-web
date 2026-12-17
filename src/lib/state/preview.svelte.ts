// Preview features (docs/VERSIONING.md "Preview features"; Settings › Preview features: ui/settings/PreviewSection;
// the tag: ui/common/PreviewTag). Work on the next feature set ships switched off; a feature registers here and its code
// asks `preview.enabled(id)`. The switches live in this browser's localStorage. A feature that needs a reload keeps the
// value it had when the page loaded until the next reload (its row offers "Reload to apply").

export interface PreviewFeature {
  /** stable id, what the code asks for and what storage keeps */
  id: string;
  /** the row's name */
  name: string;
  /** the row's muted one-line description */
  description: string;
  /** the change takes effect after a reload (read once at startup) */
  needsReload?: boolean;
}

/** The registry. A feature adds one entry here (and its minor release removes it with its switch). None yet. */
export const PREVIEW_FEATURES: PreviewFeature[] = [];

export const PREVIEW_KEY = 'sclab-web:preview';

/** The words (designer's spec, docs/contracts/url-args-viewer-ui.md §2). */
export const PREVIEW_TEXT = {
  section: 'Preview features',
  intro: 'Not released yet · they can change or go away, and work made with them may not open in later versions',
  reload: 'Reload to apply',
  tag: 'Preview',
  tip: 'Preview feature · can change',
  empty: 'No preview features in this version',
};

function storage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

function readStored(): Record<string, boolean> {
  try {
    const v = JSON.parse(storage()?.getItem(PREVIEW_KEY) ?? '{}') as unknown;
    if (!v || typeof v !== 'object' || Array.isArray(v)) return {};
    return Object.fromEntries(Object.entries(v as Record<string, unknown>).filter(([, on]) => on === true).map(([id]) => [id, true]));
  } catch {
    return {};
  }
}

class Preview {
  /** the registered features, in Settings' order */
  features = $state.raw<PreviewFeature[]>([...PREVIEW_FEATURES]);
  /** the switches as set now (true: on) */
  on = $state<Record<string, boolean>>(readStored());
  /** the switches when the page loaded: what a reload feature runs with */
  private atLoad: Record<string, boolean> = { ...this.on };

  feature(id: string): PreviewFeature | undefined {
    return this.features.find((f) => f.id === id);
  }

  /** The feature is on for the code: a registered one switched on (a reload feature: as it was when the page loaded). */
  enabled(id: string): boolean {
    const f = this.feature(id);
    if (!f) return false;
    return f.needsReload ? !!this.atLoad[id] : !!this.on[id];
  }

  /** The switch as shown. */
  isOn(id: string): boolean {
    return !!this.on[id];
  }

  set(id: string, value: boolean) {
    if (!this.feature(id)) return;
    const next = { ...this.on };
    if (value) next[id] = true;
    else delete next[id];
    this.on = next;
    try {
      storage()?.setItem(PREVIEW_KEY, JSON.stringify(next));
    } catch {
      /* storage blocked: kept for this page only */
    }
  }

  /** The switch changed since the page loaded and the feature needs a reload: its row shows "Reload to apply". */
  pendingReload(id: string): boolean {
    const f = this.feature(id);
    return !!f?.needsReload && !!this.on[id] !== !!this.atLoad[id];
  }

  /** Add a feature (tests; real ones go in PREVIEW_FEATURES). An id already there is replaced. */
  register(f: PreviewFeature) {
    this.features = [...this.features.filter((x) => x.id !== f.id), f];
  }

  /** Read the switches again, as a new page would (tests). */
  reset(features: PreviewFeature[] = [...PREVIEW_FEATURES]) {
    this.features = features;
    this.on = readStored();
    this.atLoad = { ...this.on };
  }

  reload() {
    if (typeof location !== 'undefined') location.reload();
  }
}

export const preview = new Preview();
