// URL arguments `?open=` (with `roles`, `title`, `basis`, `color`) and `?server=` (docs/contracts/url-args-viewer-ui.md
// §1a, §1b; docs/contracts/url-args.md): pure parsing, the server allowlist and the precedence between arguments. The app's side (dialogs, the open path, the
// Kernel connect panel) is state/urlArgs.svelte.ts. Nothing here reads the page or the network.

import { checkAddress } from '../../packages/anndata-zarr/src/address';

/** At most NOTE_NAMES names, each cut to NOTE_NAME_CHARS characters, then "and N more". */
export const NOTE_NAMES = 5;
export const NOTE_NAME_CHARS = 40;
export function listed(names: string[]): string {
  const cut = (n: string) => ([...n].length > NOTE_NAME_CHARS ? `${[...n].slice(0, NOTE_NAME_CHARS - 1).join('')}…` : n);
  const shown = names.slice(0, NOTE_NAMES).map(cut).join(', ');
  return names.length > NOTE_NAMES ? `${shown} and ${names.length - NOTE_NAMES} more` : shown;
}

/** The words (designer's spec, docs/contracts/url-args-viewer-ui.md). */
export const URL_ARGS_TEXT = {
  openTitle: 'Open this dataset?',
  sizeUnknown: 'Size unknown',
  /** "From " + the host (monospace in the dialog) */
  from: 'From ',
  cancel: 'Cancel',
  open: 'Open',
  close: 'Close',
  onlyHttps: 'Only https addresses can be opened',
  cantReach: (host: string, detail: string) => `Can't reach ${host} · ${detail}`,
  /** a request refused by the browser (no CORS, a redirect under a link, no answer): the URL tab's check's words */
  blocked: 'Blocked or no answer · server must allow this site (CORS)',
  /** a link's address answered with a redirect, from a host not in REDIRECT_HOSTS */
  redirects: 'Redirects elsewhere · use the direct address',
  /** a followed redirect ended on an address that isn't https or is a blocked host */
  redirectBlocked: 'Redirects to a blocked address',
  /** a Zarr address, after Open: neither key answered (the embed's wording, SPEC §2.6 not-zarr) */
  notZarr: 'Not a Zarr store · no zarr.json or .zmetadata at this address',
  /** a Zarr v3 store without consolidated metadata (the URL tab's words) */
  noConsolidated: 'No consolidated metadata · write with sclab.io.write_web_zarr',
  /** a check that got no answer in time */
  noAnswer: 'No answer',
  serverTitle: 'Connect to this server?',
  /** after the host (monospace): "<host> isn't on this site's list · it would receive your data and files" */
  notListed: " isn't on this site's list · it would receive your data and files",
  continue: 'Continue',
  httpsRemote: 'Use an https address for remote servers',
  tokenHint: 'Paste the token or the whole line the server printed',
  // the link's roles, title, basis and color (designer's spec, HANDOFF "?open= with roles, title, basis, color")
  /** the dialog's muted line: "Layer roles · X: log-normalized · raw: raw counts" (layer names in monospace, the step's
   *  role names in lower case) */
  rolesLead: 'Layer roles',
  /** after Open, every role of the link accepted and nothing else to choose: the toast and its button */
  rolesSet: 'Layer roles set from the link',
  change: 'Change',
  /** a role the data contradicts: its row's note in the Layer roles table */
  roleRefused: (role: string, layer: string, reason: string) => `${role} doesn't fit ${layer} · ${reason}`,
  /** a basis, color or layer the dataset lacks (the view links' note) */
  notInDataset: (names: string[]) => `Not in this dataset: ${listed(names)}`,
  /** an address on a host the reader refuses (the viewer's words, viewer/text.ts) */
  blockedHost: (host: string) => `Can't show data from ${host} · this host is blocked`,
  /** a link longer than LINK_MAX characters: refused (Close only) */
  tooLong: 'Link too long · at most 8,000 characters',
  /** more than one `open` (several datasets in one link come later): the dialog's muted line, n = the `open`s */
  onlyFirst: (n: number) => `Only the first of ${n} datasets opens for now`,
  /** `roles`, `basis` or `color` not valid (dropped): one note once the dataset is open, as notInDataset */
  ignored: (params: string[]) => `Ignored from the link: ${params.join(', ')}`,
};

/** The dialog's title line: a title longer than this is cut, the whole text in its tooltip (designer's spec). */
export const TITLE_SHOWN = 80;

// ---------------------------------------------------------------- hosts

/** A hostname without IPv6 brackets, lower case. */
const bare = (h: string) => h.trim().toLowerCase().replace(/^\[(.*)\]$/, '$1');

/** This machine: 127.0.0.0/8, localhost, ::1. */
export function isLocalHost(hostname: string): boolean {
  const h = bare(hostname);
  return h === 'localhost' || h === '::1' || /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(h);
}

/** One allowlist entry: a hostname ("kernel.example.org"), with a port ("kernel.example.org:8443"), a wildcard for
 *  subdomains ("*.example.org": any name under it, not the name itself), an IPv6 address bare or in brackets
 *  ("2001:db8::1", "[2001:db8::1]:8888"), or an address ("https://kernel.example.org/"): its host. */
interface HostRule {
  host: string;
  port: string;
  wild: boolean;
}

function ruleOf(entry: string): HostRule | null {
  let e = entry.trim().toLowerCase();
  if (!e) return null;
  if (e.includes('://')) {
    try {
      const u = new URL(e);
      return { host: bare(u.hostname), port: u.port, wild: false };
    } catch {
      return null;
    }
  }
  e = e.replace(/\/.*$/, '');
  let host = e;
  let port = '';
  const v6 = e.match(/^\[([^\]]+)\](?::(\d+))?$/);
  if (v6) [host, port] = [v6[1], v6[2] ?? ''];
  else if ((e.match(/:/g) ?? []).length === 1) [host, port] = e.split(':');
  // more than one colon, no brackets: a bare IPv6 address (no port)
  if (port && !/^\d+$/.test(port)) return null;
  const wild = host.startsWith('*.');
  if (wild) host = host.slice(2);
  if (!host || /[\s*/?#@]/.test(host)) return null;
  return { host, port, wild };
}

/** The deploy's list (VITE_SCLAB_SERVER_HOSTS: comma- or space-separated entries, empty by default). */
export function serverHostList(value: string | undefined | null): string[] {
  return (value ?? '')
    .split(/[\s,]+/)
    .map((s) => s.trim())
    .filter((s) => !!ruleOf(s));
}

/** The address's host is on the list: same hostname (case ignored) or under a "*." entry; an entry's port, when it has
 *  one, must match (the scheme's default port when the address has none). */
export function hostListed(u: URL, list: readonly string[]): boolean {
  const host = bare(u.hostname);
  const port = u.port || (u.protocol === 'https:' ? '443' : u.protocol === 'http:' ? '80' : '');
  return list.some((entry) => {
    const r = ruleOf(entry);
    if (!r) return false;
    if (r.port && r.port !== port) return false;
    return r.wild ? host.endsWith(`.${r.host}`) : host === r.host;
  });
}

// ---------------------------------------------------------------- ?server=

export type ServerArg =
  /** local, or on the deploy's list: the Kernel connect panel, prefilled */
  | { kind: 'listed'; address: string; host: string }
  /** another https host: "Connect to this server?" first */
  | { kind: 'other'; address: string; host: string }
  /** http to a host not on this machine: refused */
  | { kind: 'http'; address: string; host: string }
  /** not a server address: ignored */
  | { kind: 'bad' };

/**
 * `?server=<address>`: its base URL (the printed page, `lab` or `tree`, dropped; query and fragment dropped, so a
 * `token` in it goes and is never used) and what the app does with it. No scheme: http for this machine, else https.
 */
export function parseServerArg(value: string, list: readonly string[]): ServerArg {
  const v = value.trim();
  if (!v) return { kind: 'bad' };
  let u: URL;
  try {
    const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(v) ? v : `${isLocalHost(v.split(/[/?#]/)[0].replace(/:\d+$/, '')) ? 'http' : 'https'}://${v}`;
    u = new URL(withScheme);
  } catch {
    return { kind: 'bad' };
  }
  if ((u.protocol !== 'http:' && u.protocol !== 'https:') || !u.hostname || u.username || u.password) return { kind: 'bad' };
  const path = u.pathname.replace(/(?:^|\/)(?:lab|tree)\/?$/, '/').replace(/\/?$/, '/');
  const address = `${u.origin}${path}`;
  const host = u.host;
  if (isLocalHost(u.hostname)) return { kind: 'listed', address, host };
  if (u.protocol === 'http:') return { kind: 'http', address, host };
  return { kind: hostListed(u, list) ? 'listed' : 'other', address, host };
}

// ---------------------------------------------------------------- ?open=

/** What an `?open` address is, from its text alone: an .h5ad or 10x .h5 file; a Zarr store (its path ends in .zarr);
 *  or maybe a Zarr store (any other https address: decided after Open by looking for zarr.json or .zmetadata). */
export type OpenFormat = 'file' | 'zarr' | 'maybe-zarr';

export type OpenArg =
  /** `fileUrl`, `fileName`: a maybe-Zarr address read as a file when no store is found there (the whole address, its
   *  query kept; its name from the last meaningful segment, `fileNameOf`) */
  | { kind: 'ok'; url: string; name: string; host: string; format: OpenFormat; fileUrl?: string; fileName?: string }
  | { kind: 'refuse'; text: string };

/** A path's last segment (trailing slashes ignored), decoded when it can be; "/" and "\" (from %2F, %5C) made "_". */
function lastSegment(path: string): string {
  const seg = path.split('/').filter(Boolean).pop() ?? '';
  let out = seg;
  try {
    out = decodeURIComponent(seg);
  } catch {
    // kept as written
  }
  return out.replace(/[\\/]/g, '_');
}

/** Path segments that say how a file is served, not what it is (Zenodo's `/files/<name>/content`, `/download`, ...):
 *  skipped when an address without a file type is named. */
const SERVE_SEGMENTS = new Set(['content', 'download', 'downloads', 'raw', 'view', 'file', 'files', 'dl', 'get', 'media', 'blob', 'data', 'api']);

/** A name with a file type: ends in a dot and 1–10 letters or digits ("abc.h5ad", "x.zip"; not "abc", "v1."). */
const HAS_TYPE = /\.[A-Za-z0-9]{1,10}$/;

/** The name of a file at an address whose path has no file type (an API's download link): the last segment that names
 *  an .h5ad or .h5, else the last one that isn't a serving word (`SERVE_SEGMENTS`), else the host; ".h5ad" added when
 *  it has no file type (the file is read as an .h5ad). */
export function fileNameOf(u: URL): string {
  const base = meaningfulSegment(u);
  return /\.(h5ad|h5)$/i.test(base) ? base : `${base}.h5ad`;
}

/** The segment that names what an address serves: the last one naming an .h5ad or .h5, else the last one that isn't a
 *  serving word (`SERVE_SEGMENTS`), else the host. Decoded when it can be; "/" and "\" made "_". */
function meaningfulSegment(u: URL): string {
  const segs = u.pathname.split('/').filter(Boolean).map((seg) => {
    try {
      return decodeURIComponent(seg);
    } catch {
      return seg;
    }
  });
  const rev = [...segs].reverse();
  const base = rev.find((seg) => /\.(h5ad|h5)$/i.test(seg)) ?? rev.find((seg) => !SERVE_SEGMENTS.has(seg.toLowerCase())) ?? u.hostname;
  return base.replace(/[\\/]/g, '_');
}

/** `?open=<https URL>`: an https address, else the refusal's words. An .h5ad or 10x .h5 file keeps its query (a
 *  download link's); a Zarr store (or maybe one) is its origin and path only, every key read under it. Its name: the
 *  path's last segment (the host for a bare host); maybe a Zarr store at a path with a serving word, one without a
 *  file type named as a file (`fileNameOf`: ".h5ad" added). Maybe a Zarr store: also the whole address and a file name, for
 *  when no store is found there (an API's download link: read as an .h5ad file). */
export function parseOpenArg(value: string): OpenArg {
  const v = value.trim();
  let u: URL | null = null;
  try {
    u = new URL(v);
  } catch {
    u = null;
  }
  if (!u || u.protocol !== 'https:' || !u.hostname) return { kind: 'refuse', text: URL_ARGS_TEXT.onlyHttps };
  if (/\.(h5ad|h5)$/i.test(u.pathname)) return { kind: 'ok', url: u.href, name: lastSegment(u.pathname), host: u.host, format: 'file' };
  const format: OpenFormat = /\.zarr\/*$/i.test(u.pathname) ? 'zarr' : 'maybe-zarr';
  const last = lastSegment(u.pathname);
  // maybe a Zarr store: named by its last segment, unless the path has a serving word ("content", "download"), wherever
  // it sits ("/abc/download", "/download/abc"), and that segment says how it is served or has no file type: then most
  // likely an API's download link, a file, named as one (".h5ad" added). "/stores/atlas" keeps "atlas".
  const served = u.pathname.split('/').some((seg) => SERVE_SEGMENTS.has(seg.toLowerCase()));
  const name = format === 'maybe-zarr' && served && (SERVE_SEGMENTS.has(last.toLowerCase()) || !HAS_TYPE.test(last)) ? fileNameOf(u) : last || u.host;
  const base = { kind: 'ok' as const, url: `${u.origin}${u.pathname}`, name, host: u.host, format };
  return format === 'zarr' ? base : { ...base, fileUrl: u.href, fileName: fileNameOf(u) };
}

/** A link's download that failed (worker.ts download): in the link check's words, its host only, never the address
 *  (a signed query, a token in its path). `status`: the HTTP status it answered; none: refused by the browser (a
 *  redirect under a link, no CORS) or no answer. `why`: said instead (a refused redirect's words). */
export function linkDownloadError(url: string, status?: number, why?: string): { type: 'LinkUnreachable'; message: string } {
  let host = '';
  try {
    host = new URL(url).host;
  } catch {
    // not an address: no host to name
  }
  return { type: 'LinkUnreachable', message: URL_ARGS_TEXT.cantReach(host || 'the server', why ?? (status ? `HTTP ${status}` : URL_ARGS_TEXT.blocked)) };
}

// ---------------------------------------------------------------- the link's roles, title, basis, color

/** A user's address (the URL tab; not the deploy's own example files), downloaded by the worker as it was checked
 *  (picker headOrFirstByte): never with this site's cookies or address, past the cache. */
export const PUBLIC_GET: RequestInit = { credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store' };

/** A link's address (`?open`): as PUBLIC_GET, and no redirect (a redirect to a private host would get past
 *  linkHostRefusal), but for the hosts in REDIRECT_HOSTS (linkGet); the checks (headOrFirstByte, checkZarr), the
 *  download and a Zarr's reads (the worker). */
export const LINK_GET: RequestInit = { ...PUBLIC_GET, redirect: 'error' };

/** The hosts a link's redirects are followed from (https only; the host itself or a subdomain): their file addresses
 *  answer with a redirect, to a signed CDN address. The kernel's list is the same (kernel.py REDIRECT_HOSTS;
 *  tests/py/test_url_redirects.py compares them). */
export const REDIRECT_HOSTS: readonly string[] = Object.freeze(['huggingface.co', 'figshare.com', 'zenodo.org', 'github.com']);

/** Whether a redirect from `url` is followed. */
export function mayRedirect(url: string): boolean {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' && REDIRECT_HOSTS.some((h) => u.hostname === h || u.hostname.endsWith(`.${h}`));
  } catch {
    return false;
  }
}

/** LINK_GET for `url`: its redirect followed when the host is listed (then followedResponse on the answer). */
export const linkGet = (url: string): RequestInit => (mayRedirect(url) ? { ...LINK_GET, redirect: 'follow' } : LINK_GET);

/** A link's redirect refused; `message`: its words (no address in them). */
export class LinkRedirectError extends Error {
  constructor(message: string = URL_ARGS_TEXT.redirectBlocked) {
    super(message);
    this.name = 'LinkRedirectError';
  }
}

/** `fetch`, as far as a link's requests use it. */
export type LinkAsk = (url: string, init: RequestInit) => Promise<Response>;

/** One request for a link's address (`?open`'s Python reads; `#src=`, the embed's and the viewer's) under the redirect
 *  rule, whatever `init` asks: followed for a listed host (then followedResponse on the answer), `redirect: 'error'`
 *  for any other (an answer that says it was redirected there all the same is refused). */
export async function linkRequest(f: LinkAsk, url: string, init: RequestInit, blocked: readonly string[] = []): Promise<Response> {
  const follow = mayRedirect(url);
  const res = await f(url, { ...init, redirect: follow ? 'follow' : 'error' });
  if (!follow && res.redirected) {
    void res.body?.cancel().catch(() => {});
    throw new LinkRedirectError(URL_ARGS_TEXT.redirects);
  }
  return followedResponse(res, url, blocked);
}

/** `f` under linkRequest, and an unlisted host's failed request asked once more, nothing followed (answersRedirect),
 *  to say a redirect in its words (LinkRedirectError). `#src=`'s fetch: the embed's and the viewer's reader, the
 *  `.h5ad` size check, the viewer's worker guard. `blocked`: the deploy's hosts, for the final address too. */
export function redirectFetch(f: LinkAsk, blocked: readonly string[] = []): LinkAsk {
  return async (url, init) => {
    try {
      return await linkRequest(f, url, init, blocked);
    } catch (e) {
      // a timeout or a view left (the signal): not asked again
      if (e instanceof LinkRedirectError || mayRedirect(url) || init.signal?.aborted) throw e;
      if (await answersRedirect(() => f(url, { ...init, redirect: 'manual' }))) throw new LinkRedirectError(URL_ARGS_TEXT.redirects);
      throw e;
    }
  };
}

/** The answer to a link's request for `url`, as the app and Python see it. A listed host's answer must be of type
 *  "cors", the browser's own: one a service worker built anew (an older one, still in control right after an update)
 *  reads as not redirected wherever it came from, so it is refused unread. Redirected (a listed host): the final
 *  address must be https and pass the host check, else the body is canceled unread and LinkRedirectError; the answer
 *  is then given under `url`, so the final address (a signed CDN query) reaches no message, record or log. The browser
 *  shows only the final address: an earlier hop can't be checked. */
export function followedResponse(res: Response, url: string, blocked: readonly string[] = []): Response {
  const refuse = (why?: string): never => {
    void res.body?.cancel().catch(() => {});
    throw new LinkRedirectError(why);
  };
  if (mayRedirect(url) && res.type !== 'cors') refuse(URL_ARGS_TEXT.blocked);
  if (!res.redirected) return res;
  if (linkHostRefusal(res.url, blocked) !== null) refuse();
  const out = new Response(res.body, { status: res.status, statusText: res.statusText, headers: res.headers });
  Object.defineProperties(out, { url: { value: url }, type: { value: res.type } });
  return out;
}

/** After a link's request failed: did the address answer with a redirect? `ask` sends it again with
 *  `redirect: 'manual'` (nothing followed; the browser shows an opaque answer). */
export async function answersRedirect(ask: () => Promise<Response>): Promise<boolean> {
  try {
    const res = await ask();
    void res.body?.cancel().catch(() => {});
    return res.type === 'opaqueredirect' || (res.status >= 300 && res.status < 400);
  } catch {
    return false;
  }
}

/** A link's `.h5ad` download stops past this many bytes (TooLarge), whatever its HEAD said: Pyodide's memory (4 GiB)
 *  can't hold more. */
export const LINK_MAX_BYTES = 4 * 1024 ** 3;

/** An `?open` address the reader would refuse (the embed's check: a public host name, not an IP literal, localhost,
 *  a private-network suffix or a wildcard DNS service, no user or password): the refusal's words, else null. Before
 *  any request. `blocked`: the deploy's hosts besides the reader's list. */
export function linkHostRefusal(url: string, blocked: readonly string[] = []): string | null {
  const c = checkAddress(url, blocked);
  if (c.ok || c.why === 'not-zarr') return null;
  return URL_ARGS_TEXT.blockedHost(c.host || url);
}

/** A whole link longer than this is refused (the portal checks its links against it). */
export const LINK_MAX = 8000;
/** A `title`'s characters (more are cut, "…" the last of them). */
export const TITLE_MAX = 120;
/** A layer name's characters in `roles`, a basis's or color's. */
export const NAME_MAX = 256;
/** Entries in `roles`. */
export const ROLES_MAX = 64;
/** The role names a link may use (the app's: Raw counts, Log-normalized, Scaled, Ignore). */
export const LINK_ROLES = ['counts', 'lognorm', 'scaled', 'ignore'] as const;
export type LinkRole = (typeof LINK_ROLES)[number];

/** One dataset of a link: `open` and the `roles` / `title` that follow it (before the next `open`). */
export interface OpenRequest {
  open: string;
  /** `roles=X:lognorm,raw:counts`, in the link's order; null: none, or not valid (`notes` says why) */
  roles: [string, LinkRole][] | null;
  /** plain text, at most TITLE_MAX characters; null: none */
  title: string | null;
}

/** Plain text: control characters and runs of white space made one space, trimmed. */
const plain = (v: string) =>
  v
    .replace(/\p{Cf}+/gu, '') // format characters: bidi overrides and isolates, zero-width, BOM
    .replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

/** `roles`: `layer:role` pairs, comma-separated (the layer name is what comes before the last colon). Null when any
 *  pair is malformed, a role isn't the app's, a layer comes twice, more than one is Raw counts, or there are more than
 *  ROLES_MAX pairs or a name longer than NAME_MAX. */
export function parseRoles(value: string): [string, LinkRole][] | null {
  const out: [string, LinkRole][] = [];
  const parts = value.split(',');
  if (parts.length > ROLES_MAX) return null;
  for (const part of parts) {
    const i = part.lastIndexOf(':');
    if (i <= 0) return null;
    const layer = part.slice(0, i).trim();
    const role = part.slice(i + 1).trim().toLowerCase();
    if (!layer || layer.length > NAME_MAX || plain(layer) !== layer || !(LINK_ROLES as readonly string[]).includes(role)) return null;
    if (out.some(([l]) => l === layer)) return null;
    out.push([layer, role as LinkRole]);
  }
  if (out.filter(([, r]) => r === 'counts').length > 1) return null;
  return out;
}

/** Plain text of at most `max` characters, a longer one cut with "…" (counted in them); '' when empty. */
export function shortText(value: string, max: number): string {
  // (a lone surrogate can't be written into an address)
  const c = [...plain(value.replace(/\p{Cs}+/gu, ''))];
  return c.length > max ? `${c.slice(0, max - 1).join('').trimEnd()}…` : c.join('');
}

/** `title`: plain text, at most TITLE_MAX characters; null when empty. Never markup: shown as text. */
export function parseTitle(value: string): string | null {
  return shortText(value, TITLE_MAX) || null;
}

/** Whether a dataset's name says more than the file name of its address (`.zarr` / `.h5ad` aside): a link made for
 *  it then carries `title=`. */
export function titleDiffers(title: string, fileName: string): boolean {
  const bare = (v: string) => v.replace(/\.(zarr|h5ad)$/i, '');
  return bare(title) !== bare(fileName);
}

/** `basis`, `color`: a plain name of at most NAME_MAX characters, else null (ignored). */
export function parseName(value: string | null): string | null {
  if (value === null) return null;
  const t = value.trim();
  return t && t.length <= NAME_MAX && plain(t) === t ? t : null;
}

/** The dataset arguments of a link, read in order: each `open` gathers the `roles` and `title` after it (the first of
 *  each; before any `open` they are dropped); `basis` and `color` (the first plot) and `then` (a hint for later, e.g.
 *  `merge`) are the link's. Only the first `open` opens for now (the dialog says how many there were). `refuse`: the
 *  whole link is refused (longer than LINK_MAX). `ignored`: the parameters dropped for the dataset that opens (not
 *  valid, or `roles` before any `open`), in the order roles, basis, color: one note once it is open. `notes`: what was
 *  dropped and why (the log and tests). */
export interface LinkArgs {
  opens: OpenRequest[];
  basis: string | null;
  color: string | null;
  then: string | null;
  refuse: string | null;
  ignored: string[];
  notes: string[];
}

export function readLinkArgs(search: string, linkLength = search.length): LinkArgs {
  const q = new URLSearchParams(search);
  const opens: OpenRequest[] = [];
  const notes: string[] = [];
  const bad = new Set<string>();
  let cur: (OpenRequest & { had: Set<string> }) | null = null;
  for (const [k, v] of q) {
    if (k === 'open') {
      cur = { open: v, roles: null, title: null, had: new Set() };
      opens.push(cur);
    } else if (k === 'roles' || k === 'title') {
      if (!cur) {
        notes.push(`${k} before open: dropped`);
        if (k === 'roles') bad.add(k);
        continue;
      }
      if (cur.had.has(k)) {
        notes.push(`${k} twice: the first kept`);
        continue;
      }
      cur.had.add(k);
      if (k === 'roles') {
        cur.roles = parseRoles(v);
        if (!cur.roles) {
          notes.push('roles not valid: dropped');
          if (cur === opens[0]) bad.add(k);
        }
      } else cur.title = parseTitle(v);
    }
  }
  const basis = parseName(q.get('basis'));
  const color = parseName(q.get('color'));
  for (const [k, v] of [['basis', basis], ['color', color]] as const)
    if (q.has(k) && v === null) {
      notes.push(`${k} not valid: dropped`);
      bad.add(k);
    }
  if (opens.length > 1) notes.push(`${opens.length} datasets: the first opens`);
  return {
    opens: opens.map(({ open, roles, title }) => ({ open, roles, title })),
    basis,
    color,
    then: parseName(q.get('then')),
    refuse: linkLength > LINK_MAX ? URL_ARGS_TEXT.tooLong : null,
    ignored: ['roles', 'basis', 'color'].filter((k) => bad.has(k)),
    notes,
  };
}

// ---------------------------------------------------------------- reading the address

export interface AddressArgs {
  /** `?open=`'s value (the first), null when absent or overruled by `?demo=` */
  open: string | null;
  /** the dataset arguments (`open` with its `roles` and `title`, `basis`, `color`, `then`); null when `?open` is absent
   *  or overruled by `?demo=` */
  link: LinkArgs | null;
  /** `?server=`'s value, null when absent */
  server: string | null;
  /** the query left once the arguments read here are gone ("" or "?…"); `demo` stays for its own reader */
  rest: string;
}

/**
 * The arguments of an address's query and the query without them. Precedence (docs/contracts/url-args.md): `?demo=` wins over
 * `?open=` (one dataset per address; `?open` is then dropped unread); `?server=` is independent of both, and its dialog
 * comes before `?open`'s; a view link (`#v=1&view=…`) applies after the dataset opens. A top-level `token` goes with
 * `?server` and is never read.
 */
export function readAddressArgs(search: string, linkLength = search.length): AddressArgs {
  const q = new URLSearchParams(search);
  const demo = q.has('demo');
  const open = q.has('open') ? (q.get('open') ?? '') : null;
  const server = q.has('server') ? (q.get('server') ?? '') : null;
  const link = open !== null && !demo ? readLinkArgs(search, linkLength) : null;
  // the dataset arguments go with ?open (read or dropped with it)
  if (open !== null) for (const k of ['open', 'roles', 'title', 'basis', 'color', 'then']) q.delete(k);
  if (server !== null) {
    q.delete('server');
    q.delete('token');
  }
  const rest = q.toString();
  return { open: demo ? null : open, link, server, rest: rest ? `?${rest}` : '' };
}
