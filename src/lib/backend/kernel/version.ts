// Versions across the npm / PyPI line: the app is npm semver (0.1.0-dev.17), the Python package and sclab are PEP 440
// (0.1.0.dev17). Only the forms these projects use are parsed: N(.N)*, a/b/rc pre-releases, .postN, .devN, +local.

/** The kernel protocol of sclab_web.kernel this app speaks (hello().protocol). */
export const PROTOCOL = 1;

/** The oldest sclab the app works with: the pin of scripts/build-pyodide.mjs (and pyproject's dependency). */
export const MIN_SCLAB = '0.5.0.dev114';

export interface Pep440 {
  release: number[];
  pre: ['a' | 'b' | 'rc', number] | null;
  post: number | null;
  dev: number | null;
}

const PRE: Record<string, 'a' | 'b' | 'rc'> = { a: 'a', alpha: 'a', b: 'b', beta: 'b', c: 'rc', rc: 'rc', pre: 'rc', preview: 'rc' };

/** A PEP 440 (or npm semver) version; null for anything else. The local part (+…) is dropped. */
export function parseVersion(v: string): Pep440 | null {
  const s = v.trim().toLowerCase().replace(/^v/, '').split('+')[0];
  const m = s.match(/^(\d+(?:\.\d+)*)(?:[-_.]?(alpha|beta|preview|pre|rc|a|b|c)[-_.]?(\d*))?(?:[-_.]?post[-_.]?(\d*))?(?:[-_.]?dev[-_.]?(\d*))?$/);
  if (!m) return null;
  return {
    release: m[1].split('.').map(Number),
    pre: m[2] ? [PRE[m[2]], Number(m[3] || 0)] : null,
    post: m[4] !== undefined ? Number(m[4] || 0) : null,
    dev: m[5] !== undefined ? Number(m[5] || 0) : null,
  };
}

/** '0.1.0-dev.17' -> '0.1.0.dev17' (the app's version as the Python package writes it); null if unparsable. */
export function toPep440(v: string): string | null {
  const p = parseVersion(v);
  if (!p) return null;
  return (
    p.release.join('.') +
    (p.pre ? `${p.pre[0]}${p.pre[1]}` : '') +
    (p.post != null ? `.post${p.post}` : '') +
    (p.dev != null ? `.dev${p.dev}` : '')
  );
}

/** packaging's order: X.devN < XaN < XbN < XrcN < X < X.postN; a .devN sorts before what it leads to. */
function key(p: Pep440, len: number): number[] {
  const rel = [...p.release, ...Array(Math.max(0, len - p.release.length)).fill(0)];
  const pre = p.pre ? [{ a: 0, b: 1, rc: 2 }[p.pre[0]], p.pre[1]] : p.post == null && p.dev != null ? [-1, 0] : [3, 0];
  const post = p.post != null ? p.post : -1;
  const dev = p.dev != null ? p.dev : Infinity;
  return [...rel, ...pre, post, dev];
}

/** <0, 0, >0 like a comparator; NaN when either can't be parsed. */
export function compareVersions(a: string, b: string): number {
  const pa = parseVersion(a);
  const pb = parseVersion(b);
  if (!pa || !pb) return NaN;
  const len = Math.max(pa.release.length, pb.release.length);
  const ka = key(pa, len);
  const kb = key(pb, len);
  for (let i = 0; i < ka.length; i++) if (ka[i] !== kb[i]) return ka[i] < kb[i] ? -1 : 1;
  return 0;
}

/** The same version, whichever form each is written in ('0.1.0-dev.17' and '0.1.0.dev17'). */
export function sameVersion(a: string | null | undefined, b: string | null | undefined): boolean {
  return !!a && !!b && compareVersions(a, b) === 0;
}

/** The kernel environment's package manager (sclab_web.pkgmgr): what installs into it. */
export interface PackageManager {
  kind: 'uv' | 'conda' | 'pixi' | 'pip' | 'none';
  exe?: string | null;
  prefix?: string;
  reason?: string;
}

/** What sclab_web.kernel's hello() returns. */
export interface Hello {
  protocol: number | string;
  sclab_web: string;
  sclab: string | null;
  python: string;
  package_manager?: PackageManager;
  /** the Jupyter root as the kernel sees it (absolute): the folder contents paths are relative to */
  root?: string;
  /** the server culls idle kernels after `idle` s (sclab_web.server puts it in the kernels' environment); null: off */
  cull?: { idle: number; interval: number } | null;
}

/** Can the app use this kernel package as it is: the same protocol and the app's own version? */
export function compatible(h: Hello | null | undefined, appVersion: string): boolean {
  return !!h && String(h.protocol) === String(PROTOCOL) && sameVersion(h.sclab_web, appVersion);
}

/** sclab is at least MIN_SCLAB (an unparsable version passes: a local build). */
export function sclabOk(v: string): boolean {
  const c = compareVersions(v, MIN_SCLAB);
  return Number.isNaN(c) || c >= 0;
}
