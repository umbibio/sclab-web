// Pin to Views in the viewer: this browser only. The pinned views of a dataset are kept in localStorage under
// `sclab.viewer.views.<dataset id>` (sclab's view specs, as the full app writes them into the file); a dataset by address
// (`#src=`) under `sclab.viewer.views.src.<hash of the address without its query>`, so each address has its own. Never
// sent anywhere, never written to the data. Storage off: they last the page.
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

/** An address as the pins' key reads it: without its query and fragment (a signature changes each time) and trailing
 *  slashes, the host in lower case. */
export function pinsAddress(url: string): string {
  try {
    const u = new URL(url);
    return `${u.origin}${u.pathname.replace(/\/+$/, '')}`;
  } catch {
    return url.replace(/[?#].*$/, '').replace(/\/+$/, '');
  }
}

/** A short hash of a string (FNV-1a, two seeds): the address itself stays out of the key. */
function hash(s: string): string {
  let a = 0x811c9dc5;
  let b = 0x01000193;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    a = Math.imul(a ^ c, 0x01000193);
    b = Math.imul(b ^ c, 0x85ebca6b);
  }
  return (a >>> 0).toString(16).padStart(8, '0') + (b >>> 0).toString(16).padStart(8, '0');
}

/** The key every `#src=` dataset shared before each address had its own. */
const SHARED_SRC = `${PINS_KEY}src`;

export const viewerPins = {
  key(id = viewerMode.dataset?.id ?? ''): string {
    if (id === 'src' && viewerMode.src) return `${PINS_KEY}src.${hash(pinsAddress(viewerMode.src))}`;
    return `${PINS_KEY}${id}`;
  },
  /** The shared `#src=` pins (they don't say which address they came from) go to the first address read, once. */
  migrate(): void {
    const s = store();
    const key = this.key();
    if (!s || key === SHARED_SRC || !key.startsWith(`${SHARED_SRC}.`)) return;
    try {
      const old = s.getItem(SHARED_SRC);
      if (old === null || s.getItem(key) !== null) return;
      s.setItem(key, old); // first: a full storage keeps the old key
      s.removeItem(SHARED_SRC);
    } catch {
      // storage refused: the old key stays for the next visit
    }
  },
  /** The dataset's pinned views in this browser ([] when none or unreadable). */
  read(): ViewSpec[] {
    if (!viewerMode.dataset) return [];
    this.migrate();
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
