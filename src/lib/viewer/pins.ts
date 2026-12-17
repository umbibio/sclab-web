// Pin to Views in the viewer: this browser only. The pinned views of a dataset are kept in localStorage under
// `sclab.viewer.views.<dataset id>` (sclab's view specs, as the full app writes them into the file); never sent anywhere,
// never written to the data. Storage off: they last the page.
import type { ViewSpec } from '../backend';
import { viewerMode } from './mode';

export const PINS_KEY = 'sclab.viewer.views.';

const store = (): Storage | null => {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
};

export const viewerPins = {
  key(id = viewerMode.dataset?.id ?? ''): string {
    return `${PINS_KEY}${id}`;
  },
  /** The dataset's pinned views in this browser ([] when none or unreadable). */
  read(): ViewSpec[] {
    if (!viewerMode.dataset) return [];
    try {
      const list: unknown = JSON.parse(store()?.getItem(this.key()) ?? '[]');
      return Array.isArray(list) ? (list.filter((v) => v && typeof v === 'object' && typeof (v as ViewSpec).name === 'string') as ViewSpec[]) : [];
    } catch {
      return [];
    }
  },
  /** Keep them; false when storage refused (full, off). */
  write(specs: ViewSpec[]): boolean {
    const s = store();
    if (!viewerMode.dataset || !s) return false;
    try {
      if (specs.length) s.setItem(this.key(), JSON.stringify(specs));
      else s.removeItem(this.key());
      return true;
    } catch {
      return false;
    }
  },
};
