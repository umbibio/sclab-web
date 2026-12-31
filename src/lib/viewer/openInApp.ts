// The viewer's "Open in sclab ↗" (layouts/specs/viewer-first-slice.md §4): the full app's `?open=` link of the dataset,
// with the layer roles and the view in front. Pure. The app's address comes from the build (VITE_SCLAB_APP_URL; none:
// no button), never from the code.
import type { LinkRole } from '../urlArgs';
import { srcValue } from './mode';

/** A longer link drops the selection, then the view. */
export const APP_LINK_MAX = 8000;

/** The build's app address: an http(s) folder URL without query or fragment, else '' (no button). */
export function appAddress(raw: unknown): string {
  if (typeof raw !== 'string' || !raw.trim()) return '';
  try {
    const u = new URL(raw.trim());
    if ((u.protocol !== 'https:' && u.protocol !== 'http:') || u.username || u.password || u.search || u.hash) return '';
    return u.href.replace(/\/+$/, '');
  } catch {
    return '';
  }
}

/** `roles=`'s value: the Layers picks whose kind fits (plot and test with: log-normalized; raw counts), else the
 *  link's own roles; '' none. A layer name with a comma can't be written. */
export function rolesValue(picks: { layer: string | null; fits: boolean; role: LinkRole }[], own: readonly [string, LinkRole][]): string {
  const chosen = picks.filter((p) => p.layer && p.fits).map((p): [string, LinkRole] => [p.layer!, p.role]);
  return (chosen.length ? chosen : own)
    .filter(([name]) => !name.includes(','))
    .map(([name, role]) => `${name}:${role}`)
    .join(',');
}

/** `<app>/?open=<address>[&title=…][&roles=…]#v=1&view=…`, at most APP_LINK_MAX characters. `views`: the view's
 *  fragments to try in order (with the selection, without it). */
export function appLink(o: { app: string; open: string; title?: string; roles?: string; views?: (string | null)[] }): string {
  const q = [`open=${srcValue(o.open)}`, ...(o.title ? [`title=${encodeURIComponent(o.title)}`] : []), ...(o.roles ? [`roles=${srcValue(o.roles)}`] : [])];
  const base = `${o.app}/?${q.join('&')}`;
  for (const v of o.views ?? []) if (v && base.length + v.length + 1 <= APP_LINK_MAX) return `${base}#${v}`;
  return base;
}
