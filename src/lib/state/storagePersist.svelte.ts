// Persistent storage (navigator.storage.persist): asks the browser to keep this site's storage under pressure, so the
// dataset copies and restore points (OPFS) and the runtime cache aren't evicted. Asked after boot, never nagging:
// Chrome and Safari decide without a prompt (asked again each load, it may be granted later); Firefox prompts, so it
// is asked at most once on a device. The answer is kept here for Settings → Storage (no UI shows it yet).
import { browser } from './browser';

const ASKED = 'sclab.persistAsked';

function askedBefore(): boolean {
  try {
    return localStorage.getItem(ASKED) === '1';
  } catch {
    return false;
  }
}

function markAsked() {
  try {
    localStorage.setItem(ASKED, '1');
  } catch {
    /* storage off: asked again next time */
  }
}

class StoragePersist {
  /** true: persistent; false: best effort (the browser may evict it); null: not known (no API, or not asked yet) */
  persisted = $state<boolean | null>(null);

  /** Ask once (see above); the result lands in `persisted`. */
  async request(): Promise<void> {
    const sm = typeof navigator !== 'undefined' ? navigator.storage : undefined;
    if (!sm?.persisted) return;
    try {
      if (await sm.persisted()) {
        this.persisted = true;
        return;
      }
      this.persisted = false;
      if (!sm.persist || (browser === 'firefox' && askedBefore())) return;
      markAsked();
      this.persisted = await sm.persist();
    } catch {
      /* not allowed here (opaque origin, storage off) */
    }
  }
}

export const storagePersist = new StoragePersist();
