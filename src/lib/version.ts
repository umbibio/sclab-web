// The app's version against the deployed one (HANDOFF "Version label and update notice"): semver order, which address
// this page is (live, pinned, or a plain build), and when to look at the deployed version file. No state, no DOM: the
// store (state/appVersion.svelte.ts) passes the page's URLs, the clock, the timers and the document in.

type Ident = number | string;
interface Semver {
  core: [number, number, number];
  pre: Ident[];
}

const SEMVER = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/;

/** "0.1.0-dev.10" → its parts; null if not semver. Build metadata (+...) is ignored. */
export function parseSemver(v: string): Semver | null {
  const m = SEMVER.exec(String(v ?? '').trim());
  if (!m) return null;
  const pre = m[4] ? m[4].split('.').map((p) => (/^\d+$/.test(p) ? Number(p) : p)) : [];
  if (pre.some((p) => p === '')) return null;
  return { core: [Number(m[1]), Number(m[2]), Number(m[3])], pre };
}

/** Semver precedence: <0, 0 or >0 (0.1.0-dev.9 < 0.1.0-dev.10 < 0.1.0). Unparsable versions compare equal (0). */
export function compareVersions(a: string, b: string): number {
  const x = parseSemver(a);
  const y = parseSemver(b);
  if (!x || !y) return 0;
  for (let i = 0; i < 3; i++) if (x.core[i] !== y.core[i]) return x.core[i] - y.core[i];
  // a release is above its prereleases
  if (!x.pre.length || !y.pre.length) return (x.pre.length ? -1 : 0) + (y.pre.length ? 1 : 0);
  for (let i = 0; i < Math.min(x.pre.length, y.pre.length); i++) {
    const p = x.pre[i];
    const q = y.pre[i];
    if (p === q) continue;
    // numbers below words; numbers by value, words by ASCII
    if (typeof p === 'number' && typeof q === 'number') return p - q;
    if (typeof p === 'number') return -1;
    if (typeof q === 'number') return 1;
    return p < q ? -1 : 1;
  }
  return x.pre.length - y.pre.length;
}

/** `v` is a valid version above `than`. */
export const isNewer = (v: string | null | undefined, than: string): boolean => !!v && !!parseSemver(v) && !!parseSemver(than) && compareVersions(v, than) > 0;

/** The live address as configured: a full URL, or a path ("/index.html") on this page's own origin, so one build serves
 *  as the live address on several hosts (each host's root, its pinned copies under it). '' without one. */
export function resolveLive(live: string | null | undefined, origin: string): string {
  if (!live) return '';
  if (!live.startsWith('/') || live.startsWith('//')) return live;
  try {
    return new URL(live, origin).href;
  } catch {
    return '';
  }
}

/** A page's or deploy's base URL as origin + folder ("https://h/o/r/branch/pages/"): a trailing file name (index.html)
 *  goes, a last segment without a dot is a folder; query and hash go. '' if not a URL. */
export function baseOf(url: string): string {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return '';
  }
  let path = u.pathname;
  if (!path.endsWith('/')) {
    const last = path.slice(path.lastIndexOf('/') + 1);
    path = last.includes('.') ? path.slice(0, path.length - last.length) : `${path}/`;
  }
  return `${u.origin}${path}`;
}

/** plain: no live address configured (dev server, the kernel build, other hosts): the label only · live: this page is
 *  the live address · pinned: a live address is configured and this page's base differs from it (a version's own
 *  copy). */
export type AddressKind = 'plain' | 'live' | 'pinned';

export function addressKind(live: string | null | undefined, ownBase: string): AddressKind {
  const l = live ? baseOf(live) : '';
  if (!l) return 'plain';
  return baseOf(ownBase) === l ? 'live' : 'pinned';
}

/** The live address: on load, every 30 min, and on return after more than 10 min hidden. */
export const CHECK_EVERY_MS = 30 * 60_000;
export const HIDDEN_RECHECK_MS = 10 * 60_000;

export interface VisibilityDoc {
  readonly hidden: boolean;
  addEventListener(type: 'visibilitychange', fn: () => void): void;
  removeEventListener(type: 'visibilitychange', fn: () => void): void;
}

export interface ScheduleDeps {
  check: () => void;
  now: () => number;
  setInterval: (fn: () => void, ms: number) => unknown;
  clearInterval: (h: unknown) => void;
  doc: VisibilityDoc | null;
}

/** Start the checks for an address: live: now, every 30 min, and when the page shows again after more than 10 min
 *  hidden · pinned: once, now · plain: never. Returns stop. */
export function scheduleChecks(kind: AddressKind, d: ScheduleDeps): () => void {
  if (kind === 'plain') return () => {};
  d.check();
  if (kind === 'pinned') return () => {};
  const timer = d.setInterval(d.check, CHECK_EVERY_MS);
  let hiddenAt: number | null = d.doc?.hidden ? d.now() : null;
  const onVis = () => {
    if (d.doc?.hidden) {
      hiddenAt ??= d.now();
      return;
    }
    const was = hiddenAt;
    hiddenAt = null;
    if (was != null && d.now() - was > HIDDEN_RECHECK_MS) d.check();
  };
  d.doc?.addEventListener('visibilitychange', onVis);
  return () => {
    d.clearInterval(timer);
    d.doc?.removeEventListener('visibilitychange', onVis);
  };
}
