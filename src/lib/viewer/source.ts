// The viewer tier's dataset by address (sclab-web-mockups/embed-viewer/SPEC.md §3.1): `#src=<address>` (the query as a
// fallback, as the embed reads it), checked before anything is fetched: the app's `?open` rules (https only,
// urlArgs.ts parseOpenArg) and the embed's address guard (public hosts only, the blocked list; anndata-zarr
// checkAddress). A Zarr store opens at once in JavaScript (Python later, §3.10); an `.h5ad` is asked first (it is a
// download); anything else is refused with the viewer's words. Pure: no page, no network.
import { checkAddress } from '../../../packages/anndata-zarr/src/index';
import { cleanValue, KEYS, readParams } from '../../embed/params';
import { LinkRedirectError, URL_ARGS_TEXT, mayRedirect, parseOpenArg, parseRoles, parseTitle, redirectFetch, type LinkAsk, type LinkRole } from '../urlArgs';
import { isSigned, queryOf, withoutQuery } from './signed';
import { VIEWER_TEXT as T } from './text';

export type SrcChoice =
  /** no `src`: the configuration's own datasets */
  | { kind: 'none' }
  /** a Zarr store (its path ends in .zarr, or any other https address: read as Zarr, refused if it isn't). `url`: the
   *  store's address without its query; `query`: the query, added to each request ('' for none) */
  | ({ kind: 'zarr'; url: string; host: string; name: string; query: string } & Shown)
  /** an `.h5ad`: "Open this dataset?" first, then Python (today's flow). `url`: the address with its query */
  | ({ kind: 'h5ad'; url: string; host: string; name: string } & Shown)
  /** refused before any request */
  | { kind: 'refused'; text: string; host: string };

interface Shown {
  /** signed (signed.ts, SPEC §3.12): opens, but nothing links, embeds or writes its query */
  signed: boolean;
  /** what the app shows and writes for it: without its query when signed */
  shown: string;
  /** the link's `title=`: the dataset's displayed name in place of its file name (`name` stays the app's own) */
  title?: string;
}

/** Names that are the viewer's own after `src` in a fragment (the embed's, a view link's, the app's). */
const OWN = new Set<string>([...KEYS, 'v', 'view', 'dataset', 'embed', 'py', 'roles']);

/** The `&`-part at `i` is the viewer's own, so an address written as is ends before it. `name` only as a view link's
 *  (`name=…&v=1&view=…`): an address's own query may have one. */
const endsSrc = (parts: string[], i: number) => {
  const key = parts[i].split('=')[0];
  return OWN.has(key) || (key === 'name' && parts.slice(i + 1).some((p) => p.startsWith('view=')));
};

/** `src` of a fragment or query whose address is written as is, with a query of its own (`#src=https://h/a.h5ad?
 *  X-Amz-…&X-Amz-Signature=…`): the `&`-parts after it that aren't the viewer's own belong to the address, kept as
 *  written (a signature's `%2B` stays encoded). undefined when the value has no `?` of its own (readParams' stands). */
function srcWithQuery(raw: string): string | undefined {
  const parts = raw.replace(/^[#?]/, '').split('&');
  const at = parts.findIndex((p) => p.startsWith('src='));
  if (at < 0) return undefined;
  let v = parts[at].slice(4);
  if (!v.includes('?')) return undefined;
  for (let i = at + 1; i < parts.length && !endsSrc(parts, i); i++) v += `&${parts[i]}`;
  return cleanValue('src', v);
}

/** A signed address given in the query (`?src=…`): where it moves to, the fragment (SPEC §3.12: it stays in the
 *  fragment, never sent to a server), with the query left without it (its own `&`-parts too). null: nothing to move
 *  (a fragment `src`, no `src`, not signed). The page replaces its address with it before anything is read. */
export function signedSearchSrc(hash: string, search: string): { search: string; hash: string } | null {
  if (hash.includes('src=') || !search.includes('src=')) return null;
  const src = srcOf('', search);
  if (src === undefined || !isSigned(src)) return null;
  const parts = search.replace(/^\?/, '').split('&');
  const at = parts.findIndex((p) => p.startsWith('src='));
  let end = at + 1;
  if (parts[at].includes('?')) while (end < parts.length && !endsSrc(parts, end)) end++;
  const rest = [...parts.slice(0, at), ...parts.slice(end)].filter(Boolean);
  const h = hash.replace(/^#/, '');
  return { search: rest.length ? `?${rest.join('&')}` : '', hash: `#src=${src}${h ? `&${h}` : ''}` };
}

/** The `src` of an address (fragment first, then the query), bounded and cleaned as the embed's parameters; an address
 *  with a query of its own keeps it (srcWithQuery). */
export function srcOf(hash: string, search: string): string | undefined {
  const own = hash.includes('src=') ? srcWithQuery(hash) : search.includes('src=') ? srcWithQuery(search) : undefined;
  return own ?? readParams(hash, search).params.src;
}

/** The `title` of an address (fragment first, then the query), as plain text (urlArgs.ts parseTitle). */
export const titleOf = (hash: string, search: string): string | undefined => readParams(hash, search).params.title;

const shownOf = (url: string): Shown => {
  const signed = isSigned(url);
  return { signed, shown: signed ? withoutQuery(url) : url };
};

/** The link's layer roles (`roles=`, viewer-first-slice.md §1.6; the fragment, the query as a fallback): the pairs (null:
 *  none, or not valid: `bad`), and the fragment's part as written, which the address keeps. `?open`'s grammar. */
export function rolesOf(hash: string, search: string): { pairs: [string, LinkRole][] | null; bad: boolean; fragment: string } {
  const part = (s: string) => s.replace(/^[#?]/, '').split('&').find((p) => p.startsWith('roles='));
  const own = part(hash);
  const given = own ?? part(search);
  if (given === undefined) return { pairs: null, bad: false, fragment: '' };
  const value = new URLSearchParams(given).get('roles') ?? '';
  const pairs = value ? parseRoles(value) : null;
  return { pairs, bad: !pairs, fragment: pairs && own ? own : '' };
}

/** `name` without a trailing `.zarr` / `.h5ad` (the dataset's name as the app gives it). */
const stem = (name: string) => name.replace(/\.(zarr|h5ad)$/i, '') || name;

/** What `src` is and whether it may be read here (`blocked`: the deploy's hosts besides the reader's own list;
 *  `title`: the link's `title=`, the displayed name only). */
export function chooseSrc(src: string | undefined, blocked: readonly string[] = [], title?: string): SrcChoice {
  const c = chooseAddress(src, blocked);
  const t = title === undefined ? null : parseTitle(title);
  return t && (c.kind === 'zarr' || c.kind === 'h5ad') ? { ...c, title: t } : c;
}

function chooseAddress(src: string | undefined, blocked: readonly string[]): SrcChoice {
  if (src === undefined) return { kind: 'none' };
  const o = parseOpenArg(src);
  if (o.kind === 'refuse') return { kind: 'refused', text: o.text, host: '' };
  // the embed's guard: public host names only (no IP literal, localhost, wildcard DNS), not on the blocked lists
  const c = checkAddress(o.url, blocked);
  if (!c.ok && c.why === 'blocked') return { kind: 'refused', text: T.blockedHost(o.host), host: o.host };
  if (o.format === 'file') {
    // checkAddress looks at the host before the file type: here it said not-zarr, so the host passed
    if (!/\.h5ad$/i.test(new URL(o.url).pathname) || (!c.ok && c.why !== 'not-zarr')) return { kind: 'refused', text: T.unsupported, host: o.host };
    return { kind: 'h5ad', url: o.url, host: o.host, name: stem(o.name), ...shownOf(o.url) };
  }
  if (!c.ok) return { kind: 'refused', text: c.why === 'not-zarr' ? T.unsupported : T.blockedHost(o.host), host: o.host };
  // the reader and Python read the store at its address without the query; the query is added to each request
  const raw = new URL(src.trim());
  return { kind: 'zarr', url: c.url.href, host: c.host, name: stem(o.name), query: queryOf(raw.href), ...shownOf(raw.href) };
}

/** An `.h5ad`'s size for the cap, from one HEAD (or a one-byte range): bytes, 0 when not reported; why it can't be
 *  reached otherwise (`final`: a redirect that isn't followed). No cookies, no referrer; redirects as a link's (urlArgs
 *  redirectFetch; `blocked`: the deploy's hosts). A listed host's file address answers with a signed address that may
 *  take GET only, so there any failed HEAD is asked again as the range. */
export async function headSize(url: string, f: LinkAsk = (u, i) => fetch(u, i), blocked: readonly string[] = []): Promise<{ ok: true; bytes: number } | { ok: false; detail: string; final?: boolean }> {
  const init: RequestInit = { credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store' };
  const ask = redirectFetch(f, blocked);
  const listed = mayRedirect(url);
  try {
    let r: Response | null = null;
    try {
      r = await ask(url, { ...init, method: 'HEAD' });
    } catch (e) {
      if (!listed || e instanceof LinkRedirectError) throw e;
    }
    if (!r || r.status === 405 || r.status === 501 || (listed && !r.ok)) {
      r = await ask(url, { ...init, headers: { Range: 'bytes=0-0' } });
      // the headers are all we need (a server that ignores the range sends the file)
      void r.body?.cancel().catch(() => {});
    }
    if (!r.ok) return { ok: false, detail: `${r.status} ${r.statusText || 'Error'}` };
    // a 206's Content-Length is the range's own: the file's size is in Content-Range only, which a cross-origin page
    // can't read unless the server exposes it (not CORS-safelisted)
    const n = Number(r.status === 206 ? r.headers.get('Content-Range')?.split('/')[1] : r.headers.get('Content-Length'));
    return { ok: true, bytes: n > 0 ? n : 0 };
  } catch (e) {
    if (e instanceof LinkRedirectError) return { ok: false, detail: e.message, final: e.message !== URL_ARGS_TEXT.blocked };
    return { ok: false, detail: URL_ARGS_TEXT.blocked };
  }
}

export { H5AD_MAX_BYTES } from './limits';
