// Packages (docs/contracts/packages-memory.md §1): the rows of the Packages list from packages.list's features. Pure (no
// stores, no DOM): unit-tested in node.
import type { PackageFeature, PackageVersion } from './backend/protocol.ts';
import { EXTRAS } from './serverSetup/pins.ts';

/** PEP 503 name: "scikit_image" -> "scikit-image" */
const canon = (name: string) => name.toLowerCase().replace(/[-_.]+/g, '-');
/** "scrublet>=0.2.3" -> "scrublet" */
const reqName = (req: string) => canon(req.split(/[<>=!~[;\s]/)[0]);

/** The feature's own package: named like the feature, else its first. */
export function ownPackage(f: Pick<PackageFeature, 'feature' | 'packages'>): PackageVersion | undefined {
  return f.packages.find((p) => canon(p.name) === canon(f.feature)) ?? f.packages[0];
}

/** What a feature enables: server setup's note for the sclab extra that installs its package ("Doublet detection ·
 *  scrublet"), else the steps that use it ("Doublet detection · Attach metadata"), else ''. */
export function featureNote(f: Pick<PackageFeature, 'feature' | 'packages' | 'used_by'>): string {
  const own = ownPackage(f);
  const extra = own && EXTRAS.find((x) => x.packages.some((p) => reqName(p) === canon(own.name)));
  if (extra) return extra.uses.replace(/:\s+/, ' · ');
  return [...new Set(f.used_by.map((u) => u.title))].join(' · ');
}

/** Installed (also installed but waiting for a kernel restart) or Available. */
export function featureGroups<T extends Pick<PackageFeature, 'installed'> & { status?: string }>(fs: T[]): { installed: T[]; available: T[] } {
  const isIn = (f: T) => (f.status ? f.status === 'installed' || f.status === 'restart' : f.installed);
  return { installed: fs.filter(isIn), available: fs.filter((f) => !isIn(f)) };
}

/** The bundle's optional features as packages.list gives them, from its manifest (`optional`) and lock: for the Browser
 *  list while another backend is in use and Python in this browser never ran. Nothing is installed there. */
export function bundleFeatures(
  optional: Record<string, { packages: string[]; bytes: number }>,
  lock: Record<string, { version: string }>,
): PackageFeature[] {
  const ver = (n: string) => lock[n]?.version ?? lock[canon(n)]?.version ?? Object.entries(lock).find(([k]) => canon(k) === canon(n))?.[1].version ?? null;
  return Object.entries(optional).map(([feature, o]) => ({
    feature,
    packages: o.packages.map((name) => ({ name, version: ver(name) })),
    bytes: o.bytes,
    installed: false,
    used_by: [],
  }));
}
