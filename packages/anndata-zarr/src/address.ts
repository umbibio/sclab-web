// Which addresses the reader requests at all: https, a public host name. No IP literal (v4 in any of the forms the URL
// parser normalizes, v6), no localhost, no single-label name, no special-use or private-network suffix, no user or
// password, nothing under the well-known wildcard DNS services (DEFAULT_BLOCKED). A name that resolves to a private
// address can't be told from the browser (DNS rebinding, or any name someone points at 10.x): the blocklist only
// stops the services made for that; browsers' own private-network checks cover the rest.

export type AddressCheck =
  | { ok: true; url: URL; host: string }
  | { ok: false; why: 'no-src' | 'not-https' | 'blocked' | 'not-zarr' | 'bad'; host: string };

/** Suffixes that never name a public host (RFC 6761, 6762, 8375, 9476 and common private-network names). */
const PRIVATE_SUFFIXES = ['localhost', 'local', 'localdomain', 'internal', 'intranet', 'lan', 'home', 'home.arpa', 'corp', 'private', 'test', 'example', 'invalid', 'onion', 'alt', 'arpa'];

/**
 * Always blocked, with every subdomain: public names that resolve to loopback or private addresses by design, so a
 * page could point the embed at a reader's own machine or network with an address that passes every other check.
 * Each checked on 2026-12-27 (an A query through a public DNS-over-HTTPS resolver) and in the service's own docs:
 *  - nip.io, sslip.io, xip.io, traefik.me: `<any IP>.<service>` resolves to that IP (`10.0.0.1.nip.io` → 10.0.0.1);
 *    xip.io no longer answers but was the original, and its name could answer again (nip.io, sslip.io, traefik.me
 *    project pages);
 *  - localtest.me, lvh.me, localho.st, lacolhost.com, localhost.direct, local.gd, backname.io: every subdomain →
 *    127.0.0.1 (localtest.me's readme, localhost.direct's page; the others by their answers);
 *  - 1u.ms, rbndr.us: DNS rebinding services (an answer that switches between a public and a private address per
 *    query; 1u.ms's docs, taviso/rbndr on GitHub);
 *  - svc: Kubernetes service names (`<service>.<namespace>.svc`, `svc.cluster.local`), never public.
 * Left out: localhost.run and the like (tunnels to public addresses), and names that no longer resolve to a private
 * address (vcap.me, fuf.me).
 */
export const DEFAULT_BLOCKED: readonly string[] = Object.freeze([
  'nip.io',
  'sslip.io',
  'xip.io',
  'traefik.me',
  'localtest.me',
  'lvh.me',
  'localho.st',
  'lacolhost.com',
  'localhost.direct',
  'local.gd',
  'backname.io',
  '1u.ms',
  'rbndr.us',
  'svc',
]);

/** Whether `hostname` (as the URL parser gives it: lower case, punycode) is a public host name. */
export function isPublicHost(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/\.$/, '');
  if (!h || h.startsWith('[') || h.includes(':')) return false; // IPv6 literal
  const labels = h.split('.');
  if (labels.length < 2 || labels.some((l) => !l)) return false; // single label ("intranet"), empty label
  if (/^[0-9]+$/.test(labels[labels.length - 1])) return false; // an IPv4 literal (the parser normalized it) or a numeric TLD
  if (/^0x[0-9a-f]*$/i.test(labels[labels.length - 1])) return false;
  for (const s of PRIVATE_SUFFIXES) if (h === s || h.endsWith('.' + s)) return false;
  return /^[a-z0-9.-]+$/.test(h); // after punycode: letters, digits, hyphens
}

/** `host` is in `blocked` (exact, or a subdomain of an entry). */
export function isBlocked(host: string, blocked: readonly string[]): boolean {
  const h = host.toLowerCase().replace(/\.$/, '');
  return blocked.some((b) => {
    const x = b.trim().toLowerCase().replace(/\.$/, '');
    return !!x && (h === x || h.endsWith('.' + x));
  });
}

/** The embed's check 1 (SPEC.md §2.6), without a request: present, https, a public host not blocked (DEFAULT_BLOCKED
 *  and `blocked`), not an .h5ad / .h5 address. `host` is the address's host (with its port) for the messages, '' when it has none. */
export function checkAddress(raw: string | null | undefined, blocked: readonly string[] = []): AddressCheck {
  const s = (raw ?? '').trim();
  if (!s) return { ok: false, why: 'no-src', host: '' };
  let u: URL;
  try {
    u = new URL(s);
  } catch {
    return { ok: false, why: 'bad', host: '' };
  }
  const host = u.host;
  if (u.protocol !== 'https:') return { ok: false, why: 'not-https', host };
  if (u.username || u.password) return { ok: false, why: 'bad', host };
  if (!isPublicHost(u.hostname) || isBlocked(u.hostname, DEFAULT_BLOCKED) || isBlocked(u.hostname, blocked)) return { ok: false, why: 'blocked', host };
  if (/\.h5(ad)?\/?$/i.test(u.pathname)) return { ok: false, why: 'not-zarr', host };
  u.hash = '';
  u.search = '';
  return { ok: true, url: u, host };
}

/** The store's base address without a trailing slash: keys are appended as `${base}/${key}`. */
export const storeBase = (u: URL): string => u.href.replace(/\/+$/, '');
