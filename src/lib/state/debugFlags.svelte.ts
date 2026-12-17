// Debug-only tools, hidden from the normal app. `?debug=<names>` (comma-separated; `umap`: the UMAP explorer) is read
// once at startup, the address bar cleaned of it (the rest of the query and the fragment stay, as for ?demo), and
// remembered for the tab's session (sessionStorage): a reload keeps the tools, a new tab doesn't. `?debug=` or
// `?debug=off` turns them off. Unknown names are ignored.

export const DEBUG_FLAGS = ['umap'] as const;
export type DebugFlag = (typeof DEBUG_FLAGS)[number];

const KEY = 'sclab-web.debug';

type Loc = Pick<Location, 'pathname' | 'search' | 'hash'>;
type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

/** The known flags in `v` ("umap", "umap,other"), in order, once each. */
export function parseFlags(v: string | null | undefined): DebugFlag[] {
  const out: DebugFlag[] = [];
  for (const s of (v ?? '').split(',')) {
    const f = s.trim().toLowerCase() as DebugFlag;
    if (DEBUG_FLAGS.includes(f) && !out.includes(f)) out.push(f);
  }
  return out;
}

const session = (): Store | null => {
  try {
    return typeof sessionStorage === 'undefined' ? null : sessionStorage;
  } catch {
    return null; // storage blocked: the flags last until a reload
  }
};

class DebugFlags {
  flags = $state<DebugFlag[]>([]);

  has(f: DebugFlag): boolean {
    return this.flags.includes(f);
  }

  /** Startup: `?debug=` of the address (cleaned from it) or, without one, what this tab had. */
  start(loc: Loc | undefined = typeof location !== 'undefined' ? location : undefined, store: Store | null = session()) {
    const q = new URLSearchParams(loc?.search ?? '');
    if (loc && q.has('debug')) {
      this.flags = parseFlags(q.get('debug'));
      q.delete('debug');
      const rest = q.toString();
      try {
        history.replaceState(history.state, '', `${loc.pathname}${rest ? `?${rest}` : ''}${loc.hash}`);
      } catch {
        // a sandboxed page: the argument stays, it was read
      }
      try {
        if (this.flags.length) store?.setItem(KEY, this.flags.join(','));
        else store?.removeItem(KEY);
      } catch {
        // storage full or blocked: this page keeps them
      }
      return;
    }
    try {
      this.flags = parseFlags(store?.getItem(KEY));
    } catch {
      this.flags = [];
    }
  }
}

export const debugFlags = new DebugFlags();
